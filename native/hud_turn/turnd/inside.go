// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Zakhar Vityk
//
// inside.go - where Android Auto's turns show up inside the head unit (2026-12-14: they never travel the network, but
// BMW draws them on the HUD, so the unit's own AA receiver has them). Read-only look-outs, for the diagnostics page:
//   - the processes whose names look like projection / navigation / the cluster (which is the AA receiver);
//   - the unit's logs: the DLT daemon (TCP 3490 on the unit, the usual GENIVI log bus) and the systemd journal, every
//     line that names a turn, a manoeuvre or a distance, with the application / context that wrote it.
//
// What is found decides how the next version reads the turns.
package main

import (
	"bufio"
	"encoding/binary"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

var turnWords = regexp.MustCompile(`(?i)maneuver|manoeuvre|next ?turn|turn ?(event|side|angle|number|detail)|roundabout|navigationstatus|navigation_?state|nav_?status|distance ?to|distance_?meters|time_?to|road ?name|guidance ?(event|info|data)|instruction|ric_?set|setmaneuver`)
var procWords = regexp.MustCompile(`(?i)aap|android|auto|gal|proj|carplay|mirror|nav|guid|hud|ric|kombi|cluster|ipc|instrument`)

// Finding is one log line that names a turn.
type Finding struct {
	Src  string `json:"src"` // "dlt APID/CTID" or "journal <unit>"
	Text string `json:"text"`
	N    int    `json:"n"`
	T    int64  `json:"t"`
}

type inside struct {
	mu       sync.Mutex
	procs    []string
	dltState string
	jrnState string
	lines    int
	probe    map[string]interface{}
	found    map[string]*Finding // by source: the latest line of each
	order    []string
}

func newInside() *inside {
	return &inside{found: map[string]*Finding{}, dltState: "…", jrnState: "…"}
}

func (in *inside) add(src, text string) {
	in.mu.Lock()
	defer in.mu.Unlock()
	in.lines++
	if !turnWords.MatchString(text) {
		return
	}
	if len(text) > 400 {
		text = text[:400]
	}
	f := in.found[src]
	if f == nil {
		if len(in.found) >= 40 {
			return
		}
		f = &Finding{Src: src}
		in.found[src] = f
		in.order = append(in.order, src)
	}
	f.Text, f.T = text, time.Now().UnixNano()/1e6
	f.N++
}

// event: what the page shows.
func (in *inside) event() map[string]interface{} {
	in.mu.Lock()
	defer in.mu.Unlock()
	list := []*Finding{}
	for _, k := range in.order {
		c := *in.found[k]
		list = append(list, &c)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].T > list[j].T })
	return map[string]interface{}{"ev": "inside", "procs": in.procs, "dlt": in.dltState, "journal": in.jrnState, "lines": in.lines, "found": list, "probe": in.probe}
}

// scanProcs: the names (and pids) of the processes that look like projection, navigation or the cluster.
func scanProcs() []string {
	var out []string
	ds, _ := filepath.Glob("/proc/[0-9]*/comm")
	for _, f := range ds {
		b, err := os.ReadFile(f)
		if err != nil {
			continue
		}
		name := strings.TrimSpace(string(b))
		if procWords.MatchString(name) {
			out = append(out, name+"/"+filepath.Base(filepath.Dir(f)))
		}
	}
	sort.Strings(out)
	if len(out) > 60 {
		out = out[:60]
	}
	return out
}

var printable = regexp.MustCompile(`[\x20-\x7e]{4,}`)

// dltText: an id and the readable text of one DLT message (standard header, optional extended header, then the
// payload, whose strings are taken as they are: verbose arguments or not).
func dltText(m []byte) (src, text string, ok bool) {
	if len(m) < 4 {
		return "", "", false
	}
	htyp := m[0]
	p := 4
	if htyp&0x04 != 0 {
		p += 4 // ECU id
	}
	if htyp&0x08 != 0 {
		p += 4 // session id
	}
	if htyp&0x10 != 0 {
		p += 4 // timestamp
	}
	src = "dlt"
	if htyp&0x01 != 0 { // extended header: MSIN, NOAR, APID, CTID
		if len(m) < p+10 {
			return "", "", false
		}
		src = "dlt " + strings.TrimRight(string(m[p+2:p+6]), "\x00") + "/" + strings.TrimRight(string(m[p+6:p+10]), "\x00")
		p += 10
	}
	if p > len(m) {
		return "", "", false
	}
	parts := printable.FindAll(m[p:], -1)
	var s []string
	for _, x := range parts {
		s = append(s, string(x))
	}
	return src, strings.Join(s, " "), len(s) > 0
}

// splitDLT: the DLT messages in a TCP stream (each starts with its standard header; its length is big-endian).
func splitDLT(b []byte) (msgs [][]byte, rest []byte) {
	for len(b) >= 4 {
		// a serial header ("DLS\x01") may come first
		if b[0] == 'D' && len(b) >= 4 && string(b[:4]) == "DLS\x01" {
			b = b[4:]
			continue
		}
		l := int(binary.BigEndian.Uint16(b[2:4]))
		if l < 4 || b[0]&0xE0 == 0 && b[0]&0x01 == 0 && l > 65000 {
			return msgs, nil
		}
		if len(b) < l {
			return msgs, b
		}
		msgs = append(msgs, b[:l])
		b = b[l:]
	}
	return msgs, b
}

func (in *inside) dltLoop() {
	for {
		c, err := net.DialTimeout("tcp", "127.0.0.1:3490", 2*time.Second)
		if err != nil {
			in.mu.Lock()
			in.dltState = "no DLT daemon on 3490: " + dialError(err)
			in.mu.Unlock()
			time.Sleep(30 * time.Second)
			continue
		}
		in.mu.Lock()
		in.dltState = "connected"
		in.mu.Unlock()
		buf := make([]byte, 0, 1<<20)
		tmp := make([]byte, 65536)
		n := 0
		for {
			c.SetReadDeadline(time.Now().Add(5 * time.Minute))
			k, err := c.Read(tmp)
			if err != nil {
				break
			}
			buf = append(buf, tmp[:k]...)
			msgs, rest := splitDLT(buf)
			for _, m := range msgs {
				if src, text, ok := dltText(m); ok {
					in.add(src, text)
				}
				n++
			}
			buf = append(buf[:0], rest...)
			if len(buf) > 1<<20 {
				buf = buf[:0]
			}
			in.mu.Lock()
			in.dltState = fmt.Sprintf("connected · %d messages", n)
			in.mu.Unlock()
		}
		c.Close()
		in.mu.Lock()
		in.dltState = "lost, again in 10 s"
		in.mu.Unlock()
		time.Sleep(10 * time.Second)
	}
}

var jrnLine = regexp.MustCompile(`^\S+\s+\S+\s+\S+\s+\S+\s+([^:\[]+)(?:\[\d+\])?:\s?(.*)$`)

func (in *inside) journalLoop() {
	for {
		path, err := exec.LookPath("journalctl")
		if err != nil {
			in.mu.Lock()
			in.jrnState = "no journalctl"
			in.mu.Unlock()
			return
		}
		cmd := exec.Command(path, "-f", "-n", "0", "-o", "short")
		out, err := cmd.StdoutPipe()
		if err == nil {
			err = cmd.Start()
		}
		if err != nil {
			in.mu.Lock()
			in.jrnState = "journalctl: " + err.Error()
			in.mu.Unlock()
			time.Sleep(60 * time.Second)
			continue
		}
		in.mu.Lock()
		in.jrnState = "following"
		in.mu.Unlock()
		sc := bufio.NewScanner(out)
		sc.Buffer(make([]byte, 64*1024), 1<<20)
		for sc.Scan() {
			l := sc.Text()
			src := "journal"
			if m := jrnLine.FindStringSubmatch(l); m != nil {
				src, l = "journal "+strings.TrimSpace(m[1]), m[2]
			}
			// our own service and the Store's build of this app (its catalog probe names "paManeuverDetails")
			if strings.HasPrefix(src, "journal hud-turn-d") || strings.Contains(l, "hud_turn") || strings.Contains(l, "hud-turn") {
				continue
			}
			in.add(src, l)
		}
		cmd.Wait()
		in.mu.Lock()
		in.jrnState = "ended, again in 10 s"
		in.mu.Unlock()
		time.Sleep(10 * time.Second)
	}
}

func (d *daemon) insideLoop() {
	in := newInside()
	in.procs = scanProcs()
	go in.dltLoop()
	go in.journalLoop()
	go func() {
		for {
			p := probeUnit()
			in.mu.Lock()
			in.probe = p
			in.mu.Unlock()
			time.Sleep(2 * time.Minute)
		}
	}()
	for range time.Tick(3 * time.Second) {
		d.broadcast(in.event())
		d.mu.Lock()
		d.insideEv = in.event()
		d.mu.Unlock()
	}
}
