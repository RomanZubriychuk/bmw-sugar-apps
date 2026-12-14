// SPDX-License-Identifier: MIT
package main

import (
	"net"
	"os"
	"testing"
	"time"
)

func TestRules(t *testing.T) {
	r := defaultRules()
	if r.DLT.Levels["AAPD"] != 6 || !fwdMatch(r.DLT.Forward, "dlt AAPD/CIEV") || !fwdMatch(r.DLT.Forward, "dlt HMI/NAVI") || fwdMatch(r.DLT.Forward, "dlt HMI/MEDI") {
		t.Fatal("default rules")
	}
	bad := []string{
		`{"dlt":{"levels":{"AAPD":9}}}`,
		`{"dlt":{"forward":["AAPD"]}}`,
		`{"dlt":{"match":"("}}`,
		`{"uprobes":[{"name":"x","file":"/tmp/evil.so","fetch":""}]}`,
		`{"uprobes":[{"name":"x","file":"/usr/lib/../../tmp/a.so","fetch":""}]}`,
		`{"uprobes":[{"name":"x","file":"/usr/bin/aapd","fetch":"a=%di; rm -rf /"}]}`,
		`{"uprobes":[{"name":"X Y","file":"/usr/bin/aapd","fetch":""}]}`,
	}
	for _, b := range bad {
		if _, err := parseRules([]byte(b)); err == nil {
			t.Fatal("accepted", b)
		}
	}
	good := `{"version":3,"dlt":{"levels":{"AAPD":6,"HMI":5},"forward":["AAPD/*"],"match":"(?i)turn"},
	  "uprobes":[{"name":"nav","file":"/usr/lib/libNmeAndroidAuto.so","symbol":"_ZN3gal3navEv","fetch":"a=+0(%di):x64 s=+0(+8(%di)):string"}]}`
	r2, err := parseRules([]byte(good))
	if err != nil || r2.Version != 3 || len(r2.Uprobes) != 1 {
		t.Fatal(err)
	}
	dir := t.TempDir()
	saveRules(dir, r2)
	if r3, src := loadRules(dir); src != "saved" || r3.Version != 3 {
		t.Fatal(src)
	}
	if _, src := loadRules(dir + "/none"); src != "built-in" {
		t.Fatal(src)
	}
	// the levels go to the DLT daemon, and the dropped one back to the default
	a, b := net.Pipe()
	got := make(chan []byte, 10)
	go func() {
		for {
			buf := make([]byte, 64)
			n, err := b.Read(buf)
			if err != nil {
				return
			}
			got <- buf[:n]
		}
	}()
	in := newInside()
	in.dltConn = a
	in.applyLevels()
	m := <-got
	if string(m[22:26]) != "AAPD" || m[30] != 6 {
		t.Fatalf("% x", m)
	}
	r4, _ := parseRules([]byte(`{"version":4,"dlt":{"levels":{},"forward":["AAPD/*"],"match":"turn"}}`))
	go in.setRules(r4, "app")
	select {
	case m = <-got:
		if string(m[22:26]) != "AAPD" || m[30] != 0xff {
			t.Fatalf("% x", m)
		}
	case <-time.After(time.Second):
		t.Fatal("no default level")
	}
	a.Close()
}

func TestUprobeParts(t *testing.T) {
	n, args, ok := parseTrace(`            aapd-2736  [001] d...  1234.567890: nav: (0x7f1234567890) a=0x10 s="Naukova"`)
	if !ok || n != "nav" || args != `a=0x10 s="Naukova"` {
		t.Fatal(n, args)
	}
	libc := ""
	for _, p := range []string{"/lib/x86_64-linux-gnu/libc.so.6", "/usr/lib/x86_64-linux-gnu/libc.so.6", "/lib64/libc.so.6", "/lib/aarch64-linux-gnu/libc.so.6"} {
		if _, err := os.Stat(p); err == nil {
			libc = p
		}
	}
	if libc == "" {
		t.Skip("no libc to look into")
	}
	off, err := fileOffset(libc, "malloc", 0)
	if err != nil || off <= 0 {
		t.Fatal(off, err)
	}
	if _, err := fileOffset(libc, "no_such_symbol", 0); err == nil {
		t.Fatal("found a missing symbol")
	}
	if off, _ := fileOffset(libc, "", 0x1234); off != 0x1234 {
		t.Fatal(off)
	}
}
