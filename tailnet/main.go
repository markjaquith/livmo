package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"tailscale.com/client/tailscale/apitype"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"
	"tailscale.com/tsnet"
)

type status struct {
	State   string `json:"state"`
	URL     string `json:"url,omitempty"`
	AuthURL string `json:"authURL,omitempty"`
	owner   tailcfg.UserID
}

type lookup func(context.Context) (*ipnstate.Status, error)

func current(ctx context.Context, get lookup, login bool) status {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	st, err := get(ctx)
	if err != nil || st == nil {
		return status{State: "Unavailable"}
	}
	s := status{State: st.BackendState}
	switch s.State {
	case "NeedsLogin", "NoState":
		if login && strings.HasPrefix(st.AuthURL, "https://login.tailscale.com/") {
			s.AuthURL = st.AuthURL
		}
	case "Running":
		if st.Self == nil || st.Self.IsTagged() || st.Self.UserID <= 0 {
			return status{State: "NeedsOwner"}
		}
		if st.CurrentTailnet == nil || !st.CurrentTailnet.MagicDNSEnabled {
			return status{State: "NeedsMagicDNS"}
		}
		name := strings.TrimSuffix(st.Self.DNSName, ".")
		if name == "" || !slices.Contains(st.CertDomains, name) {
			return status{State: "NeedsHTTPS"}
		}
		s.URL = "https://" + name
		s.owner = st.Self.UserID
	}
	return s
}

type whoIs func(context.Context, string) (*apitype.WhoIsResponse, error)

func isOwner(r *http.Request, owner tailcfg.UserID, identify whoIs) bool {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	peer, err := identify(ctx, r.RemoteAddr)
	return err == nil && owner > 0 && peer != nil && peer.Node != nil &&
		!peer.Node.IsTagged() && peer.Node.User == owner &&
		peer.UserProfile != nil && peer.UserProfile.ID == owner
}

func proxy(target *url.URL, token string, get lookup, identify whoIs) http.Handler {
	p := &httputil.ReverseProxy{
		Transport: &http.Transport{ResponseHeaderTimeout: time.Minute},
		ErrorLog:  log.New(io.Discard, "", 0),
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			pr.Out.Host = pr.In.Host
			h := pr.Out.Header
			for key := range h {
				if strings.HasPrefix(key, "X-Forwarded-") || strings.HasPrefix(key, "Tailscale-") || key == "X-Real-Ip" {
					h.Del(key)
				}
			}
			pr.Out.Trailer = nil
			if origin := pr.In.Header.Values("Origin"); len(origin) != 0 {
				h["Origin"] = origin
			}
			h.Set("X-Livmo-Proxy-Token", token)
			h.Set("X-Forwarded-Host", pr.Out.Host)
			h.Set("X-Forwarded-Proto", "https")
		},
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		st := current(r.Context(), get, false)
		name := strings.TrimPrefix(st.URL, "https://")
		if name == "" || !isOwner(r, st.owner, identify) {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}
		if r.TLS == nil || !strings.EqualFold(r.TLS.ServerName, name) ||
			!strings.EqualFold(strings.TrimSuffix(r.Host, ":443"), name) {
			http.Error(w, "Misdirected Request", http.StatusMisdirectedRequest)
			return
		}
		r.Host = name
		p.ServeHTTP(w, r)
	})
}

func validate(hostname, upstream, token string) (*url.URL, error) {
	if !regexp.MustCompile(`^[a-zA-Z0-9_+/=-]{32,256}$`).MatchString(token) {
		return nil, errors.New("LIVMO_PROXY_TOKEN must be a random token (32–256 base64 or base64url characters)")
	}
	target, err := url.Parse(upstream)
	if err != nil || upstream != "http://127.0.0.1:"+target.Port() {
		return nil, errors.New("expected --upstream http://127.0.0.1:<port>")
	}
	if port, err := strconv.ParseUint(target.Port(), 10, 16); err != nil || port == 0 {
		return nil, errors.New("invalid upstream port")
	}
	if !regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`).MatchString(hostname) {
		return nil, errors.New("invalid node hostname")
	}
	return target, nil
}

func serve(ctx context.Context, dir, hostname, upstream, token string) error {
	target, err := validate(hostname, upstream, token)
	if err != nil {
		return err
	}
	lock, err := os.Open(".")
	if err != nil {
		return err
	}
	defer lock.Close()
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		return errors.New("cannot lock node state; is the helper already running?")
	}
	for _, key := range []string{"TS_AUTHKEY", "TS_AUTH_KEY", "TS_CLIENT_SECRET", "TS_CLIENT_ID", "TS_ID_TOKEN", "TS_CONTROL_URL", "TSNET_FORCE_LOGIN"} {
		os.Unsetenv(key)
	}
	node := &tsnet.Server{Dir: dir, Hostname: hostname, UserLogf: func(string, ...any) {}}
	client, err := node.LocalClient()
	if err != nil {
		return errors.New("could not start tsnet node")
	}
	defer node.Close()
	get := client.StatusWithoutPeers
	if info, err := os.Lstat(socket); err == nil && info.Mode()&os.ModeSocket != 0 {
		os.Remove(socket)
	}
	local, err := net.Listen("unix", socket)
	if err != nil {
		return err
	}
	defer local.Close()
	errs := make(chan error, 2)
	go func() { errs <- serveStatus(ctx, local, get) }()
	// Keep onboarding available before authentication. ListenTLS calls Up
	// and waits for login; Listen only registers the tailnet listener.
	ln, err := node.Listen("tcp", ":443")
	if err != nil {
		return errors.New("could not listen on the tailnet")
	}
	defer ln.Close()
	srv := &http.Server{
		Handler:           proxy(target, token, get, client.WhoIs),
		ReadHeaderTimeout: 70 * time.Second, IdleTimeout: time.Minute,
		ErrorLog: log.New(io.Discard, "", 0),
		TLSConfig: &tls.Config{
			MinVersion: tls.VersionTLS12,
			GetCertificate: func(hi *tls.ClientHelloInfo) (*tls.Certificate, error) {
				if !strings.EqualFold("https://"+hi.ServerName, current(hi.Context(), get, false).URL) {
					return nil, errors.New("unknown server name")
				}
				return client.GetCertificate(hi)
			},
		},
	}
	defer srv.Close()
	go func() { errs <- srv.ServeTLS(ln, "", "") }()
	select {
	case <-ctx.Done():
		return nil
	case <-errs:
		return errors.New("helper listener stopped")
	}
}

const socket = "livmo.sock"

func serveStatus(ctx context.Context, ln net.Listener, get lookup) error {
	for {
		conn, err := ln.Accept()
		if err != nil {
			return err
		}
		conn.SetDeadline(time.Now().Add(5 * time.Second))
		var cmd string
		if json.NewDecoder(io.LimitReader(conn, 64)).Decode(&cmd) == nil && (cmd == "login" || cmd == "status") {
			json.NewEncoder(conn).Encode(current(ctx, get, cmd == "login"))
		}
		conn.Close()
	}
}

func query(cmd string, out io.Writer) error {
	conn, err := net.DialTimeout("unix", socket, time.Second)
	if err != nil {
		return errors.New("helper unavailable")
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(6 * time.Second))
	var s status
	if json.NewEncoder(conn).Encode(cmd) != nil || json.NewDecoder(conn).Decode(&s) != nil {
		return errors.New("could not read helper status")
	}
	if cmd != "login" {
		s.AuthURL = ""
	}
	return json.NewEncoder(out).Encode(s)
}

func privateDir(path string, create bool) (string, error) {
	if path == "" {
		return "", errors.New("--state-dir is required")
	}
	dir, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	if create {
		if err := os.MkdirAll(dir, 0700); err != nil {
			return "", err
		}
	}
	info, err := os.Lstat(dir)
	if err != nil {
		return "", err
	}
	if !info.IsDir() || info.Mode().Perm() != 0700 || info.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		return "", errors.New("state directory must be owned by this user, mode 0700, and not a symlink")
	}
	return dir, nil
}

func run(args []string) error {
	if len(args) == 0 || !slices.Contains([]string{"serve", "login", "status"}, args[0]) {
		return errors.New("usage: livmo-tailnet serve|status|login --state-dir DIR")
	}
	cmd := args[0]
	flags := flag.NewFlagSet(cmd, flag.ContinueOnError)
	path := flags.String("state-dir", "", "private tsnet state directory")
	var hostname, upstream string
	if cmd == "serve" {
		flags.StringVar(&hostname, "hostname", "livmo", "requested node name")
		flags.StringVar(&upstream, "upstream", "", "loopback HTTP origin")
	}
	if err := flags.Parse(args[1:]); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("unexpected argument")
	}
	dir, err := privateDir(*path, cmd == "serve")
	if err != nil {
		return err
	}
	// Keep the socket path short even under long macOS data directories.
	if err := os.Chdir(dir); err != nil {
		return err
	}
	if cmd != "serve" {
		return query(cmd, os.Stdout)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return serve(ctx, dir, hostname, upstream, os.Getenv("LIVMO_PROXY_TOKEN"))
}

func main() {
	syscall.Umask(0077)
	log.SetOutput(io.Discard)
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
