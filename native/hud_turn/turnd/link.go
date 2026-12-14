// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Zakhar Vityk
//
// link.go - the turns from HUD Turn Link, the small app on the phone (native/hud_turn/android): it serves the Google
// Maps / Waze navigation notifications as JSON lines on TCP port 47123 over the Wi-Fi of wireless Android Auto. No
// USB debugging needed, nothing to redo after the phone restarts. Found like the phone's ADB: the address that
// worked last, the unit's neighbours, then every address of its own Wi-Fi networks (a /24 around each).
package main

import (
	"bufio"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const linkPort = "47123"

func (d *daemon) linkLoop(state string) {
	var lastScan time.Time
	saved := filepath.Join(state, "link-ip")
	for {
		var cands []string
		if b, err := os.ReadFile(saved); err == nil {
			cands = append(cands, strings.TrimSpace(string(b)))
		}
		for _, ip := range arpNeighbours("/proc/net/arp") {
			cands = append(cands, net.JoinHostPort(ip, linkPort))
		}
		c, addr := dialAny(cands, 700*time.Millisecond)
		if c == nil && time.Since(lastScan) > 15*time.Second {
			lastScan = time.Now()
			addrs, names := ownNets()
			c, addr = dialAny(scanTargets(addrs, names, linkPort), 400*time.Millisecond)
		}
		if c == nil {
			d.link("searching", "HUD Turn Link not found on the car's Wi-Fi", "")
			time.Sleep(3 * time.Second)
			continue
		}
		os.MkdirAll(state, 0o700)
		os.WriteFile(saved, []byte(addr+"\n"), 0o600)
		d.link("connected", "", addr)
		d.readLink(c, addr)
		c.Close()
		d.link("searching", "lost "+addr, "")
		time.Sleep(time.Second)
	}
}

// readLink passes the app's "nav" lines on; the app repeats its state every 2 s, so 10 s of silence is a lost link.
func (d *daemon) readLink(c net.Conn, addr string) {
	r := bufio.NewScanner(c)
	r.Buffer(make([]byte, 64*1024), 1<<20)
	for {
		c.SetReadDeadline(time.Now().Add(10 * time.Second))
		if !r.Scan() {
			return
		}
		var ev map[string]interface{}
		if json.Unmarshal(r.Bytes(), &ev) != nil {
			continue
		}
		switch ev["ev"] {
		case "hello":
			v, _ := ev["version"].(string)
			d.link("connected", "HUD Turn Link "+v, addr)
		case "nav":
			ev["via"] = "link"
			d.broadcast(ev)
		}
	}
}

func (d *daemon) link(state, msg, via string) {
	d.mu.Lock()
	same := d.linkSt["state"] == state && d.linkSt["msg"] == msg
	d.linkSt = map[string]interface{}{"ev": "link", "state": state, "msg": msg, "via": via}
	ev := d.linkSt
	d.mu.Unlock()
	if !same {
		d.broadcast(ev)
	}
}
