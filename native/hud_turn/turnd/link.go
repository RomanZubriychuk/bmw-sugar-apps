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
			d.link("searching", "not found · "+linkWhy(), "")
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

// wifiNeighbours: the unit's neighbours on its Wi-Fi (not the car's own networks), from /proc/net/arp.
func wifiNeighbours(path string) []string {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var out []string
	for i, l := range strings.Split(string(b), "\n") {
		f := strings.Fields(l)
		if i == 0 || len(f) < 6 || f[2] == "0x0" {
			continue
		}
		ip := net.ParseIP(f[0])
		if ip == nil || carNet(ip.To4(), f[5]) {
			continue
		}
		out = append(out, f[0]+"@"+f[5])
	}
	return out
}

// linkWhy: where it looked, for the page: the unit's Wi-Fi networks and how each Wi-Fi neighbour answers on 47123 and 5555
// (refused = the phone is there but nothing listens; timeout = blocked or not there).
func linkWhy() string {
	addrs, names := ownNets()
	var nets []string
	for i, a := range addrs {
		if ip := a.IP.To4(); ip != nil && !carNet(ip, names[i]) {
			nets = append(nets, names[i]+" "+a.String())
		}
	}
	var nb []string
	for _, n := range wifiNeighbours("/proc/net/arp") {
		ip := n[:strings.Index(n, "@")]
		nb = append(nb, n+" 47123:"+probe(net.JoinHostPort(ip, linkPort), 500*time.Millisecond)+" 5555:"+probe(net.JoinHostPort(ip, "5555"), 500*time.Millisecond))
	}
	if len(nets) == 0 {
		nets = []string{"no Wi-Fi network"}
	}
	if len(nb) == 0 {
		nb = []string{"no Wi-Fi neighbours"}
	}
	return "nets: " + strings.Join(nets, ", ") + " · neighbours: " + strings.Join(nb, ", ")
}
