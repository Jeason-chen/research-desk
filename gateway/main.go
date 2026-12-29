// Command desk-private exposes one research desk on the owner's tailnet only.
// stdin belongs to the local desk. EOF ends this node's lifetime.
package main

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"
	"tailscale.com/tsnet"
)

const backend = "http://127.0.0.1:8765"

var asset = regexp.MustCompile("^/(asset/|table/)?[a-zA-Z0-9_.-]+$")

// Only the routes used for reading, editing and document export are reachable.
// Administrative actions, backups and cloud requests stay on the host.
func permitted(r *http.Request, host string) bool {
	if r.Host != host || r.URL.IsAbs() || r.URL.RawPath != "" || len(r.TransferEncoding) > 0 ||
		r.Header.Get("Upgrade") != "" || strings.Contains(r.URL.Path, "..") {
		return false
	}
	path := r.URL.Path
	site := r.Header.Get("Sec-Fetch-Site")
	if site != "" && site != "none" && site != "same-origin" && !(path == "/" && r.Method == "GET" && r.Header.Get("Sec-Fetch-Mode") == "navigate") {
		return false
	}
	switch r.Method {
	case "GET":
		switch path {
		case "/", "/api/state", "/api/library":
			return true
		}
		return asset.MatchString(path)
	case "POST":
		if len(r.Header.Values("Origin")) != 1 || r.Header.Get("Origin") != "https://"+host || r.Header.Get("X-Desk") != "1" ||
			r.ContentLength < 0 || r.ContentLength > 16<<20 {
			return false
		}
		switch path {
		case "/api/save", "/api/suggest-local", "/api/library/upload", "/api/library/delete", "/api/preflight", "/api/export":
			return true
		}
	}
	return false
}

type lookup func(context.Context, string) (*tailcfg.Node, *ipnstate.Status)

func identity(client *local.Client) lookup {
	return func(ctx context.Context, addr string) (*tailcfg.Node, *ipnstate.Status) {
		ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		info, err := client.WhoIs(ctx, addr)
		if err != nil || info == nil || info.Node == nil {
			return nil, nil
		}
		st, err := client.Status(ctx)
		if err != nil {
			return nil, nil
		}
		return info.Node, st
	}
}

func expired(p *ipnstate.PeerStatus, now time.Time) bool {
	return p.Expired || p.KeyExpiry != nil && !p.KeyExpiry.IsZero() && !p.KeyExpiry.After(now)
}

func personal(p *ipnstate.PeerStatus, owner tailcfg.UserID) bool {
	return p != nil && p.InNetworkMap && p.ID != "" && p.UserID == owner &&
		!p.IsTagged() && !p.ShareeNode && p.AltSharerUserID == 0 && len(p.TailscaleIPs) > 0
}

// tsnet admits connections subject to tailnet policy. MachineAuthorized may
// be omitted on remote nodes. Bind WhoIs to a current, directly addressed
// peer before looking up the stable ID in the desk's own allowlist.
func verifyPeer(owner tailcfg.UserID, addr string, n *tailcfg.Node, st *ipnstate.Status, now time.Time) string {
	const unknown = "无法核实访问设备。请确认此设备已连接主机的 Tailscale 账号，再刷新页面。"
	src, err := netip.ParseAddrPort(addr)
	if err != nil || owner == 0 || st == nil || st.BackendState != "Running" || st.Self == nil ||
		st.Self.UserID != owner || st.Self.IsTagged() || expired(st.Self, now) ||
		n == nil || n.User != owner || n.Sharer != 0 || len(n.Tags) > 0 || n.UnsignedPeerAPIOnly ||
		n.IsJailed || n.Key.IsZero() || n.ID == 0 || n.StableID == "" || n.StableID == st.Self.ID {
		return unknown
	}
	p := st.Peer[n.Key]
	ip := src.Addr().Unmap()
	if !personal(p, owner) || p.PublicKey != n.Key || p.ID != n.StableID || p.NodeID != n.ID ||
		!slices.Contains(p.TailscaleIPs, ip) || !slices.Contains(n.Addresses, netip.PrefixFrom(ip, ip.BitLen())) {
		return unknown
	}
	if expired(p, now) || n.Expired || !n.KeyExpiry.IsZero() && !n.KeyExpiry.After(now) {
		return "此设备的 Tailscale 登录已过期。请在该设备重新登录后刷新。"
	}
	return ""
}

func gateway(host string, owner tailcfg.UserID, who lookup, policy string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if !permitted(r, host) {
			http.Error(w, "此操作仅限主机。", http.StatusForbidden)
			return
		}
		node, st := who(r.Context(), r.RemoteAddr)
		if reason := verifyPeer(owner, r.RemoteAddr, node, st, time.Now()); reason != "" {
			http.Error(w, reason, http.StatusForbidden)
			return
		}
		var cfg struct {
			Enabled bool
			Allowed map[string]string
		}
		raw, err := os.ReadFile(policy)
		if err != nil || json.Unmarshal(raw, &cfg) != nil || !cfg.Enabled || len(cfg.Allowed) > 5 {
			http.Error(w, "主机授权配置不可用，请在主机检查私网连接。", http.StatusForbidden)
			return
		}
		if cfg.Allowed[string(node.StableID)] == "" {
			http.Error(w, "请在主机科研台的数据管理页面核对并批准本设备。", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func proxy(backend string, loaded *atomic.Bool) http.Handler {
	target, _ := url.Parse(backend)
	return &httputil.ReverseProxy{
		ModifyResponse: func(r *http.Response) error {
			if r.StatusCode == http.StatusOK && r.Request.URL.Path == "/api/library" {
				loaded.Store(true)
			}
			return nil
		},
		Rewrite: func(p *httputil.ProxyRequest) {
			p.SetURL(target)
			p.Out.Host = target.Host
			p.Out.Header = make(http.Header)
			p.Out.Header.Set("X-Desk-Remote", "1")
			if p.In.Method == "POST" {
				p.Out.Header.Set("Origin", backend)
				p.Out.Header.Set("X-Desk", "1")
			}
		},
		Transport: &http.Transport{Proxy: nil, ResponseHeaderTimeout: 230 * time.Second},
		ErrorLog:  log.New(io.Discard, "", 0),
	}
}

type state struct {
	Phase   string
	Login   string
	Address string
	Devices map[string]string
	Expired map[string]bool
	Loaded  bool
}

func status(st *ipnstate.Status) state {
	v := state{Phase: st.BackendState, Devices: make(map[string]string), Expired: make(map[string]bool)}
	if st.BackendState == "NeedsLogin" {
		if u, err := url.Parse(st.AuthURL); err == nil && u.Scheme == "https" && u.Host == "login.tailscale.com" && u.User == nil {
			v.Login = u.String()
		}
	}
	if st.BackendState != "Running" || st.Self == nil {
		return v
	}
	if st.Self.UserID == 0 || st.Self.IsTagged() {
		v.Phase = "Owner"
		return v
	}
	now := time.Now()
	for _, peer := range st.Peer {
		if personal(peer, st.Self.UserID) {
			v.Devices[string(peer.ID)] = peer.HostName + " · " + peer.TailscaleIPs[0].String()
			if expired(peer, now) {
				v.Expired[string(peer.ID)] = true
			}
		}
	}
	if st.CurrentTailnet == nil || !st.CurrentTailnet.MagicDNSEnabled || len(st.CertDomains) == 0 {
		v.Phase = "DNS"
		return v
	}
	v.Address = "https://" + strings.TrimSuffix(st.CertDomains[0], ".")
	return v
}

func main() {
	go func() { io.Copy(io.Discard, os.Stdin); os.Exit(0) }()
	discard := func(string, ...any) {}
	server := &tsnet.Server{Dir: "node", Hostname: "desk-hub", UserLogf: discard, Logf: discard}
	client, err := server.LocalClient()
	if err != nil {
		os.Exit(1)
	}
	defer server.Close()
	var loaded atomic.Bool
	out := json.NewEncoder(os.Stdout)
	ticker := time.NewTicker(4 * time.Second)
	defer ticker.Stop()
	var address string
	var owner tailcfg.UserID
	for ; ; <-ticker.C {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		st, err := client.Status(ctx)
		cancel()
		if err != nil {
			return
		}
		current := status(st)
		current.Loaded = loaded.Load()
		if address != "" && (current.Address != address || st.Self.UserID != owner) {
			return
		}
		if address == "" && current.Address != "" {
			address, owner = current.Address, st.Self.UserID
			ln, err := server.ListenTLS("tcp", ":443")
			if err != nil {
				return
			}
			app := &http.Server{Handler: gateway(strings.TrimPrefix(address, "https://"), owner, identity(client), "access.json", proxy(backend, &loaded)),
				ReadHeaderTimeout: 15 * time.Second, ReadTimeout: 60 * time.Second, WriteTimeout: 250 * time.Second,
				IdleTimeout: 45 * time.Second, MaxHeaderBytes: 16384, ErrorLog: log.New(io.Discard, "", 0)}
			go func() { app.Serve(ln); os.Exit(1) }()
		}
		if out.Encode(current) != nil {
			return
		}
	}
}
