package main

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"
	"tailscale.com/types/key"
)

const name = "desk.example.test"

func testRequest(method, path string) *http.Request {
	r := httptest.NewRequest(method, path, strings.NewReader("{}"))
	r.Host = name
	r.Header.Set("Origin", "https://"+name)
	r.Header.Set("X-Desk", "1")
	return r
}

func TestRoutes(t *testing.T) {
	for _, path := range []string{"/", "/api/library", "/api/state", "/asset/local-a?project=main", "/app.js", "/private.js"} {
		if !permitted(testRequest("GET", path), name) {
			t.Error(path)
		}
	}
	for _, path := range []string{"/api/backup", "/backup/a", "/api/backups", "/api/private", "/api/exit", "/api/restore?confirm=yes", "/api/suggest", "/api/folder", "/api/preview", "/api/%73ave"} {
		for _, verb := range []string{"POST", "GET"} {
			if permitted(testRequest(verb, path), name) {
				t.Error(path)
			}
		}
	}
	for i, mutate := range []func(*http.Request){
		func(r *http.Request) { r.Header.Add("Origin", "https://other.test") },
		func(r *http.Request) { r.Header.Set("Origin", "https://other.test") },
		func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") },
		func(r *http.Request) { r.Header.Del("X-Desk") },
		func(r *http.Request) { r.Host = "localhost" },
		func(r *http.Request) { r.ContentLength = 17 << 20 },
		func(r *http.Request) { r.Header.Set("Upgrade", "websocket") },
		func(r *http.Request) { r.TransferEncoding = []string{"chunked"} },
	} {
		r := testRequest("POST", "/api/save")
		mutate(r)
		if permitted(r, name) {
			t.Error(i)
		}
	}
}

func examplePeer() (tailcfg.Node, *ipnstate.Status) {
	ip := netip.MustParseAddr("100.80.40.10")
	pub := key.NewNode().Public()
	const owner = tailcfg.UserID(7)
	n := tailcfg.Node{StableID: "device", ID: 2, User: owner, Key: pub, Addresses: []netip.Prefix{netip.PrefixFrom(ip, 32)}}
	st := &ipnstate.Status{BackendState: "Running", Self: &ipnstate.PeerStatus{UserID: owner, ID: "desk"},
		Peer: map[key.NodePublic]*ipnstate.PeerStatus{pub: {ID: n.StableID, NodeID: n.ID, PublicKey: pub, UserID: owner,
			InNetworkMap: true, TailscaleIPs: []netip.Addr{ip}}}}
	return n, st
}

func TestLiveMembership(t *testing.T) {
	n, st := examplePeer()
	now := time.Now()
	addr := "100.80.40.10:4001"
	for _, flag := range []bool{false, true} {
		n.MachineAuthorized = flag
		if msg := verifyPeer(n.User, addr, &n, st, now); msg != "" {
			t.Fatal(msg)
		}
	}
	for _, other := range []string{"", "100.80.40.11:4001", "127.0.0.1:4001"} {
		if verifyPeer(n.User, other, &n, st, now) == "" {
			t.Fatal("unverified address")
		}
	}
	for i, change := range []func(*ipnstate.PeerStatus){
		func(p *ipnstate.PeerStatus) { p.ID = "another" },
		func(p *ipnstate.PeerStatus) { p.NodeID++ },
		func(p *ipnstate.PeerStatus) { p.UserID++ },
		func(p *ipnstate.PeerStatus) { p.InNetworkMap = false },
		func(p *ipnstate.PeerStatus) { p.PublicKey = key.NewNode().Public() },
		func(p *ipnstate.PeerStatus) { p.Expired = true },
		func(p *ipnstate.PeerStatus) { p.KeyExpiry = &now },
		func(p *ipnstate.PeerStatus) { p.TailscaleIPs = nil },
		func(p *ipnstate.PeerStatus) { p.ShareeNode = true },
		func(p *ipnstate.PeerStatus) { p.AltSharerUserID = 21 },
	} {
		n, st := examplePeer()
		change(st.Peer[n.Key])
		if verifyPeer(n.User, addr, &n, st, now) == "" {
			t.Fatalf("invalid peer %d", i)
		}
	}
	st.Peer[n.Key].Expired = true
	if !status(st).Expired["device"] || !strings.Contains(verifyPeer(n.User, addr, &n, st, now), "过期") {
		t.Fatal("expiry hidden")
	}
	delete(st.Peer, n.Key)
	if verifyPeer(n.User, addr, &n, st, now) == "" || verifyPeer(n.User, addr, &n, nil, now) == "" {
		t.Fatal("missing map")
	}
}

func TestPolicyAndProxy(t *testing.T) {
	path := filepath.Join(t.TempDir(), "access.json")
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Desk-Remote") != "1" || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" || r.Header.Get("X-Forwarded-For") != "" || r.Header.Get("Origin") != "http://"+r.Host || r.Header.Get("X-Desk") != "1" {
			t.Error("incorrect header isolation")
		}
		data, _ := io.ReadAll(r.Body)
		if string(data) != "{}" {
			t.Error("body")
		}
		w.WriteHeader(204)
	}))
	defer upstream.Close()
	good, st := examplePeer()
	owner := good.User
	var node *tailcfg.Node
	handler := gateway(name, owner, func(context.Context, string) (*tailcfg.Node, *ipnstate.Status) { return node, st }, path, proxy(upstream.URL, new(atomic.Bool)))
	check := func(code int) {
		t.Helper()
		r := testRequest("POST", "/api/save")
		r.RemoteAddr = "100.80.40.10:2345"
		for _, k := range []string{"Authorization", "Cookie", "X-Forwarded-For", "X-Desk-Remote"} {
			r.Header.Set(k, "untrusted")
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, r)
		if rec.Code != code || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("unexpected result %d want %d", rec.Code, code)
		}
	}
	set := func(value string) {
		if err := os.WriteFile(path, []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
	}
	node = &good
	check(403)
	for _, cfg := range []string{"{", "{}", "{\"Enabled\":false,\"Allowed\":{\"device\":\"test\"}}"} {
		set(cfg)
		check(403)
	}
	set("{\"Enabled\":true,\"Allowed\":{\"device\":\"test\"}}")
	check(204)
	node = nil
	check(403)
	for _, change := range []func(*tailcfg.Node){
		func(n *tailcfg.Node) { n.User++ }, func(n *tailcfg.Node) { n.Tags = []string{"tag:other"} },
		func(n *tailcfg.Node) { n.IsJailed = true }, func(n *tailcfg.Node) { n.Expired = true },
		func(n *tailcfg.Node) { n.Addresses = nil }, func(n *tailcfg.Node) { n.Sharer = 1 },
		func(n *tailcfg.Node) { n.KeyExpiry = time.Now().Add(-time.Hour) },
		func(n *tailcfg.Node) { n.Key = key.NewNode().Public() },
		func(n *tailcfg.Node) { n.StableID = "other" }, func(n *tailcfg.Node) { n.UnsignedPeerAPIOnly = true },
	} {
		x := good
		change(&x)
		node = &x
		check(403)
	}
	node = &good
	check(204)
	set("{\"Enabled\":true,\"Allowed\":{}}")
	check(403)
}

func TestLoginDomain(t *testing.T) {
	for _, url := range []string{"http://login.tailscale.com", "https://login.tailscale.com.invalid", "https://other@login.tailscale.com"} {
		if status(&ipnstate.Status{BackendState: "NeedsLogin", AuthURL: url}).Login != "" {
			t.Error("bad login domain")
		}
	}
}
