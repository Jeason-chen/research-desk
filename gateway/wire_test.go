//go:build integration

// Run a local control server and two ephemeral nodes with synthetic data.
// Use an isolated temporary TLS trust root. No production identity is used.
package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"tailscale.com/ipn/ipnstate"
	"tailscale.com/net/netns"
	"tailscale.com/tailcfg"
	"tailscale.com/tsnet"
	"tailscale.com/tstest/integration"
	"tailscale.com/tstest/integration/testcontrol"
	"tailscale.com/types/logger"
)

func TestIsolated(t *testing.T) {
	for _, k := range []string{"TS_AUTHKEY", "TS_CLIENT_ID", "TS_CLIENT_SECRET", "TSNET_FORCE_LOGIN", "TSNET_AUTHKEY"} {
		t.Setenv(k, "")
	}
	netns.SetEnabled(false)
	defer netns.SetEnabled(true)
	ctx, stop := context.WithTimeout(context.Background(), 50*time.Second)
	defer stop()
	ctl := &testcontrol.Server{AllNodesSameUser: true, DERPMap: integration.RunDERPAndSTUN(t, logger.Discard, "127.0.0.1"), DNSConfig: &tailcfg.DNSConfig{Proxied: true}, MagicDNSDomain: "lab.test", Logf: logger.Discard}
	ctl.HTTPTestServer = httptest.NewUnstartedServer(ctl)
	ctl.HTTPTestServer.Start()
	defer ctl.HTTPTestServer.Close()
	launch := func(name string) *tsnet.Server {
		s := &tsnet.Server{Dir: t.TempDir(), ControlURL: ctl.HTTPTestServer.URL, Hostname: name, Ephemeral: true, UserLogf: logger.Discard, Logf: logger.Discard}
		t.Cleanup(func() { s.Close() })
		if _, err := s.Up(ctx); err != nil {
			t.Fatal(err)
		}
		return s
	}
	hub, peer := launch("hub"), launch("peer")
	lc, _ := hub.LocalClient()
	pc, _ := peer.LocalClient()
	ps, _ := pc.Status(ctx)
	hs, _ := lc.Status(ctx)
	if hs.Self.UserID != ps.Self.UserID {
		t.Fatal("different test users")
	}
	ln, err := hub.Listen("tcp", ":443")
	if err != nil {
		t.Fatal(err)
	}
	policy := filepath.Join(t.TempDir(), "access.json")
	actual := identity(lc)
	who := func(ctx context.Context, addr string) (*tailcfg.Node, *ipnstate.Status) {
		node, st := actual(ctx, addr)
		// Remote records can omit the local authorization flag.
		if node != nil {
			node.MachineAuthorized = false
		}
		return node, st
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Desk-Remote") != "1" {
			t.Error("missing remote marker")
		}
		w.Write([]byte("synthetic"))
	}))
	defer upstream.Close()
	var loaded atomic.Bool
	handler := gateway("example.com", hs.Self.UserID, who, policy, proxy(upstream.URL, &loaded))
	test := httptest.NewUnstartedServer(handler)
	test.Listener.Close()
	test.Listener = ln
	test.StartTLS()
	defer test.Close()
	roots := x509.NewCertPool()
	roots.AddCert(test.Certificate())
	tr := &http.Transport{DialContext: peer.Dial, TLSClientConfig: &tls.Config{ServerName: "example.com", RootCAs: roots}}
	client := &http.Client{Transport: tr}
	defer tr.CloseIdleConnections()
	time.Sleep(1500 * time.Millisecond)
	check := func(code int) {
		t.Helper()
		for _, ip := range hs.TailscaleIPs {
			req, err := http.NewRequestWithContext(ctx, "GET", "https://"+net.JoinHostPort(ip.String(), "443")+"/api/library", nil)
			if err != nil {
				t.Fatal(err)
			}
			req.Host = "example.com"
			resp, err := client.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			content, _ := io.ReadAll(resp.Body)
			if resp.StatusCode != code || code == 200 && string(content) != "synthetic" {
				t.Fatal(resp.StatusCode, code)
			}
			t.Log("HTTPS over two embedded nodes, IP bits", ip.BitLen(), resp.StatusCode)
		}
	}
	check(403)
	if loaded.Load() {
		t.Fatal("denied request reached library")
	}
	policyText, _ := json.Marshal(map[string]any{"Enabled": true, "Allowed": map[string]string{string(ps.Self.ID): "peer"}})
	if err := os.WriteFile(policy, policyText, 0600); err != nil {
		t.Fatal(err)
	}
	check(200)
	if !loaded.Load() {
		t.Fatal("missing library response marker")
	}
	if err := os.WriteFile(policy, []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	check(403)
}
