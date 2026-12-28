package main

import (
	"bytes"
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"

	"tailscale.com/client/tailscale/apitype"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"
	"tailscale.com/types/views"
)

const name = "livmo-2.example.ts.net"

func TestConfig(t *testing.T) {
	token := strings.Repeat("ab", 32)
	const upstream = "http://127.0.0.1:9595"
	if _, err := validate("livmo", upstream, token); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"", "short", token + "\r\n"} {
		if _, err := validate("livmo", upstream, bad); err == nil {
			t.Fatal("accepted invalid token")
		}
	}
	for _, bad := range []string{"http://example.com:9595", "http://127.0.0.1:99999", upstream + "@example.com:80", upstream + "/path"} {
		if _, err := validate("livmo", bad, token); err == nil {
			t.Fatalf("accepted %s", bad)
		}
	}
}

func running(context.Context) (*ipnstate.Status, error) {
	return &ipnstate.Status{
		BackendState:   "Running",
		CurrentTailnet: &ipnstate.TailnetStatus{MagicDNSEnabled: true},
		Self:           &ipnstate.PeerStatus{DNSName: name + ".", UserID: 42},
		CertDomains:    []string{name},
	}, nil
}

func ownerPeer(context.Context, string) (*apitype.WhoIsResponse, error) {
	return &apitype.WhoIsResponse{
		Node:        &tailcfg.Node{User: 42},
		UserProfile: &tailcfg.UserProfile{ID: 42},
	}, nil
}

func TestOwnerOnly(t *testing.T) {
	for _, tc := range []string{"tagged self", "unknown self", "missing self", "tagged peer", "other user", "unknown peer", "missing node", "missing profile", "profile mismatch", "node mismatch", "lookup failure", "no response"} {
		t.Run(tc, func(t *testing.T) {
			st, _ := running(t.Context())
			peer, err := ownerPeer(t.Context(), "")
			switch tc {
			case "tagged self":
				tags := views.SliceOf([]string{"tag:server"})
				st.Self.Tags = &tags
			case "unknown self":
				st.Self.UserID = 0
			case "missing self":
				st.Self = nil
			case "tagged peer":
				peer.Node.Tags = []string{"tag:device"}
			case "other user":
				peer.Node.User, peer.UserProfile.ID = 43, 43
			case "unknown peer":
				peer.Node.User, peer.UserProfile.ID = 0, 0
			case "missing node":
				peer.Node = nil
			case "missing profile":
				peer.UserProfile = nil
			case "profile mismatch":
				peer.UserProfile.ID = 43
			case "node mismatch":
				peer.Node.User = 43
			case "lookup failure":
				err = context.DeadlineExceeded
			case "no response":
				peer = nil
			}
			get := func(context.Context) (*ipnstate.Status, error) { return st, nil }
			r := httptest.NewRequest("GET", "https://"+name+"/", nil)
			r.RemoteAddr = "100.64.0.7:42123"
			r.Header.Set("X-Forwarded-For", "100.64.0.1")
			r.Header.Set("Tailscale-User-Login", "owner")
			identify := func(_ context.Context, addr string) (*apitype.WhoIsResponse, error) {
				if addr != r.RemoteAddr {
					t.Fatalf("WhoIs address: %q", addr)
				}
				return peer, err
			}
			w := httptest.NewRecorder()
			proxy(nil, "secret", get, identify).ServeHTTP(w, r)
			if w.Code != http.StatusForbidden {
				t.Fatalf("status %d", w.Code)
			}
		})
	}
}

func TestProxyPOST(t *testing.T) {
	for _, origin := range []string{"https://" + name, "https://other.example"} {
		t.Run(origin, func(t *testing.T) {
			up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				body, err := io.ReadAll(r.Body)
				if err != nil || string(body) != "key=value" || r.Method != "POST" || r.RequestURI != "/submit?x=1" || r.Host != name {
					t.Errorf("unexpected POST: %v %s %s %s %q", err, r.Method, r.RequestURI, r.Host, body)
				}
				for k, want := range map[string]string{"Origin": origin, "X-Livmo-Proxy-Token": "secret", "X-Forwarded-Host": name, "X-Forwarded-Proto": "https", "Cookie": "session=abc"} {
					if got := r.Header.Values(k); len(got) != 1 || got[0] != want {
						t.Errorf("%s = %v", k, got)
					}
				}
				for _, k := range []string{"Forwarded", "X-Forwarded-For", "X-Forwarded-Port", "X-Real-IP", "Tailscale-User-Login"} {
					if r.Header.Get(k) != "" {
						t.Errorf("leaked %s", k)
					}
				}
				w.WriteHeader(http.StatusCreated)
			}))
			defer up.Close()
			target, _ := url.Parse(up.URL)
			r := httptest.NewRequest("POST", "https://"+name+":443/submit?x=1", strings.NewReader("key=value"))
			r.TLS.ServerName = name
			r.Header.Set("Origin", origin)
			r.Header.Set("Cookie", "session=abc")
			r.Header.Set("Connection", "X-Livmo-Proxy-Token, Origin")
			for _, k := range []string{"Forwarded", "X-Forwarded-For", "X-Forwarded-Port", "X-Real-IP", "Tailscale-User-Login", "X-Forwarded-Host", "X-Forwarded-Proto", "X-Livmo-Proxy-Token"} {
				r.Header.Add(k, "spoof")
				r.Header.Add(k, "spoof2")
			}
			w := httptest.NewRecorder()
			proxy(target, "secret", running, ownerPeer).ServeHTTP(w, r)
			if w.Code != 201 {
				t.Fatalf("status %d", w.Code)
			}
		})
	}
}

func TestWrongDestination(t *testing.T) {
	for _, pair := range [][2]string{{name, "other.example"}, {"other.example", name}, {name + ":8443", name}, {"livmo", name}} {
		r := httptest.NewRequest("GET", "https://"+pair[0]+"/", nil)
		r.TLS.ServerName = pair[1]
		w := httptest.NewRecorder()
		proxy(nil, "secret", running, ownerPeer).ServeHTTP(w, r)
		if w.Code != 421 {
			t.Errorf("%v accepted", pair)
		}
	}
}

func TestStatus(t *testing.T) {
	st, _ := running(t.Context())
	get := func(context.Context) (*ipnstate.Status, error) { return st, nil }
	if s := current(t.Context(), get, false); s.URL != "https://"+name {
		t.Fatal(s)
	}
	st.CertDomains = []string{"other.example"}
	if s := current(t.Context(), get, false); s.State != "NeedsHTTPS" || s.URL != "" {
		t.Fatal(s)
	}
	st.CurrentTailnet.MagicDNSEnabled = false
	if s := current(t.Context(), get, false); s.State != "NeedsMagicDNS" || s.URL != "" {
		t.Fatal(s)
	}
}

func TestLocalEnrollment(t *testing.T) {
	t.Chdir(t.TempDir())
	ln, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	const link = "https://login.tailscale.com/a/example"
	go serveStatus(t.Context(), ln, func(context.Context) (*ipnstate.Status, error) {
		return &ipnstate.Status{BackendState: "NeedsLogin", AuthURL: link}, nil
	})
	for cmd, want := range map[string]string{"status": `{"state":"NeedsLogin"}`, "login": `{"state":"NeedsLogin","authURL":"` + link + `"}`} {
		var out bytes.Buffer
		if err := query(cmd, &out); err != nil || strings.TrimSpace(out.String()) != want {
			t.Errorf("bad %s response: %v", cmd, err)
		}
	}
}

func TestPrivateState(t *testing.T) {
	t.Chdir(t.TempDir())
	if _, err := privateDir("state", true); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("state", "alias"); err != nil {
		t.Fatal(err)
	}
	if _, err := privateDir("alias", false); err == nil {
		t.Fatal("accepted symlink")
	}
	if err := os.Chmod("state", 0755); err != nil {
		t.Fatal(err)
	}
	if _, err := privateDir("state", true); err == nil {
		t.Fatal("accepted public directory")
	}
}
