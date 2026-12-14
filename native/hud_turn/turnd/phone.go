// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Zakhar Vityk
//
// phone.go - the turns from the phone itself: Android Auto's guidance never leaves the head unit (seen 2026-12-14), but
// Google Maps and Waze keep a navigation notification on the phone ("200 m · Turn right onto ..."). This connects to
// the phone's adbd (USB, or Wi-Fi port 5555: the same ways and the same key as DeX Drive, whose phone has already
// allowed it) and reads those notifications with `dumpsys notification --noredact` every second. Read-only.
package main

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// NavPkgs: the navigation apps whose notifications are read.
var NavPkgs = []string{"com.google.android.apps.maps", "com.waze"}

// Notif is one navigation notification's texts.
type Notif struct {
	Pkg   string            `json:"pkg"`
	Texts map[string]string `json:"texts"` // android.title, android.text, android.subText, android.bigText, ...
	Raw   string            `json:"raw"`   // its record, short, for the page while the layout is new
}

var recRe = regexp.MustCompile(`NotificationRecord\(0x[0-9a-f]+: pkg=(\S+)`)
var extraRe = regexp.MustCompile(`^\s*(android\.[A-Za-z.]+)=(?:String|SpannableString|SpannedString|CharSequence|[A-Za-z]+) \((.*)\)\s*$`)

// parseNotifs: the navigation apps' notifications in a dumpsys notification output.
func parseNotifs(out string) []Notif {
	var res []Notif
	var cur *Notif
	var raw []string
	flush := func() {
		if cur != nil && len(cur.Texts) > 0 {
			r := strings.Join(raw, "\n")
			if len(r) > 3000 {
				r = r[:3000]
			}
			cur.Raw = r
			res = append(res, *cur)
		}
		cur, raw = nil, nil
	}
	for _, l := range strings.Split(out, "\n") {
		if m := recRe.FindStringSubmatch(l); m != nil {
			flush()
			for _, p := range NavPkgs {
				if m[1] == p {
					cur = &Notif{Pkg: p, Texts: map[string]string{}}
				}
			}
			continue
		}
		if cur == nil {
			continue
		}
		if len(raw) < 80 {
			raw = append(raw, strings.TrimSpace(l))
		}
		if m := extraRe.FindStringSubmatch(l); m != nil {
			k := m[1]
			if k == "android.title" || k == "android.text" || k == "android.subText" || k == "android.bigText" || k == "android.infoText" ||
				k == "android.summaryText" || k == "android.title.big" || k == "android.conversationTitle" {
				if _, seen := cur.Texts[k]; !seen {
					cur.Texts[k] = m[2]
				}
			}
		}
	}
	flush()
	return res
}

// aoaAdb: an Android device in accessory mode with ADB (Android Auto over USB).
func aoaAdb(vendor, product string) bool {
	return vendor == "18d1" && (product == "2d01" || product == "2d03" || product == "2d05")
}

// phoneLoop keeps a line to the phone and reports its navigation notifications (on change, and every 5 s).
func (d *daemon) phoneLoop(state string) {
	keyPath := "/var/opt/dex-drive-data/adbkey" // DeX Drive's: the phone already trusts it
	if _, err := os.Stat(keyPath); err != nil {
		keyPath = filepath.Join(state, "adbkey")
	}
	var lastScan time.Time
	for {
		key, _, err := LoadOrCreateKey(keyPath, "BMW-iDrive@hud-turn")
		if err != nil {
			d.phone("error", "key: "+err.Error(), "")
			time.Sleep(10 * time.Second)
			continue
		}
		var t Transport
		for _, u := range FindUsbAdb("/sys/bus/usb/devices") {
			// only a phone in Android Auto's accessory mode (Google's 18d1:2d01/03/05, wired AA running): otherwise
			// the USB ADB stays free for DeX Drive
			base := filepath.Base(u.SysPath)
			dev := filepath.Join(filepath.Dir(u.SysPath), base[:strings.Index(base, ":")])
			if !aoaAdb(readSys(dev, "idVendor"), readSys(dev, "idProduct")) {
				continue
			}
			if tt, err := OpenUsb(u); err == nil {
				t = tt
				break
			}
		}
		if t == nil {
			files := []string{"/var/opt/dex-drive-data/phone-ip", "/var/opt/dex-drive-data/phone-ip.auto", filepath.Join(state, "phone-ip")}
			c, addr := dialPhone("auto", files, "/proc/net/arp")
			if c == nil && time.Since(lastScan) > 30*time.Second {
				lastScan = time.Now()
				addrs, names := ownNets()
				c, addr = dialAny(scanTargets(addrs, names, "5555"), 400*time.Millisecond)
			}
			if c != nil {
				t = &streamTransport{rw: c, name: "tcp " + addr}
				os.MkdirAll(state, 0o700)
				os.WriteFile(filepath.Join(state, "phone-ip"), []byte(addr+"\n"), 0o600)
			}
		}
		if t == nil {
			d.phone("searching", "no phone: USB debugging, or ADB over Wi-Fi on port 5555 (adb tcpip 5555)", "")
			time.Sleep(3 * time.Second)
			continue
		}
		d.phone("connecting", t.Name(), "")
		conn, err := Handshake(t, key, 60*time.Second, func() { d.phone("auth", "allow USB debugging on the phone (Always allow)", t.Name()) })
		if err != nil {
			t.Close()
			d.phone("error", err.Error(), t.Name())
			time.Sleep(3 * time.Second)
			continue
		}
		d.phone("connected", conn.Model(), t.Name())
		d.readNotifs(conn)
		conn.Close()
		time.Sleep(2 * time.Second)
	}
}

func (d *daemon) readNotifs(conn *Conn) {
	last := ""
	lastT := time.Time{}
	for {
		select {
		case <-conn.Done():
			d.phone("error", "the phone went away", "")
			return
		default:
		}
		out, err := conn.Shell("dumpsys notification --noredact", 8*time.Second)
		if err != nil {
			d.phone("error", "dumpsys: "+err.Error(), "")
			return
		}
		ns := parseNotifs(out)
		key := ""
		for _, n := range ns {
			for k, v := range n.Texts {
				key += n.Pkg + k + v
			}
		}
		if key != last || time.Since(lastT) > 5*time.Second {
			last, lastT = key, time.Now()
			list := make([]interface{}, 0, len(ns))
			for _, n := range ns {
				list = append(list, n)
			}
			d.broadcast(map[string]interface{}{"ev": "nav", "list": list, "t": time.Now().UnixNano() / 1e6})
		}
		time.Sleep(time.Second)
	}
}

func (d *daemon) phone(state, msg, via string) {
	d.mu.Lock()
	same := d.phoneSt["state"] == state && d.phoneSt["msg"] == msg
	d.phoneSt = map[string]interface{}{"ev": "phone", "state": state, "msg": msg, "via": via}
	ev := d.phoneSt
	d.mu.Unlock()
	if !same {
		d.broadcast(ev)
	}
}
