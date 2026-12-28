# Livmo tailnet helper

From the repository root, run `make -C tailnet test build` with Go 1.27.4+
or automatic Go toolchain downloads enabled. The Makefile disables tsnet log
uploads. Tests use synthetic node status, a Unix socket and a loopback HTTP
server. They do not start a Tailscale node.

## Supervisor contract

Generate 32 random bytes with a cryptographic RNG at each launch, encode as
hex or base64url, and pass the same `LIVMO_PROXY_TOKEN` in the environment
of the helper and Livmo. Never put it in arguments or logs. The helper checks
length and alphabet; the supervisor supplies randomness. Bind Livmo to
`127.0.0.1:9595` and verify the token before trusting proxy headers.

```sh
build/livmo-tailnet serve --hostname livmo --state-dir "$dataDir/tailscale" --upstream http://127.0.0.1:9595
```

This foreground command starts a dedicated persistent tsnet node. It uses
neither the host Tailscale daemon nor Funnel. Stop with SIGTERM or SIGINT.
Use a trusted private data directory. The helper creates its state directory
with mode 0700, requires the same owner and permissions on reuse, and locks
it while running. Protect the entire directory as a credential. Reuse it
across releases to keep the same node identity.

Access is owner-only. Enroll Livmo with the same Tailscale user that owns
your client devices. For every HTTP request the embedded node calls `WhoIs`
on the connection's remote address. Both the peer node's user ID and its
profile ID must match Livmo's nonzero Tailscale user ID. Tagged devices,
other users, missing identity information and lookup failures are denied.
Forwarded headers and login names have no role in this decision.

## Local CLI

Run as the same user while `serve` is running. Both commands query a private
Unix socket and write one JSON object to stdout. No proxy token is needed.
An unavailable socket or invalid directory exits nonzero.
The helper starts the local socket before registering the tailnet listener,
so enrollment is available while the node is waiting for authentication.

```sh
build/livmo-tailnet status --state-dir "$dataDir/tailscale"
build/livmo-tailnet login --state-dir "$dataDir/tailscale"
```

- `status` returns e.g. `{"state":"NeedsLogin"}`. Only explicit `login`
  includes `authURL` when available. Show this sensitive URL directly to
  the local operator. Never log, persist or expose it through the web app.
  Retry if the link is still being generated. `NeedsMachineAuth` requires
  approval by a tailnet administrator.
- `NeedsMagicDNS` or `NeedsHTTPS` indicates missing DNS or certificate
  configuration. Enable MagicDNS and HTTPS certificates in the tailnet.
  Certificate issuance publishes the node DNS name in certificate
  transparency logs. Restrict access to TCP 443 with tailnet policy.
- `NeedsOwner` means the node is tagged or lacks a known user ID. HTTPS
  remains unavailable until the node has an untagged user identity.
- `{"state":"Running","url":"https://livmo-2.example.ts.net"}` reports the
  actual assigned origin. Certificate issuance happens on first connection;
  status does not probe TLS or upstream health. Other states such as
  `Starting`, `NoState` and `Unavailable` have no serving URL.

The helper checks SNI and Host against the node's own certificate-eligible
DNS name, sets Host and `X-Forwarded-Host` to that name, sets
`X-Forwarded-Proto: https`, and replaces `X-Livmo-Proxy-Token`. The app
should reconstruct the authenticated public origin for browser POST checks.
The original Origin header passes through unchanged.
