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
	"math"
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
	level    string // what became of asking the DLT daemon for aapd's verbose log
	probe    map[string]interface{}
	aapd     []string            // the latest navigation lines of Android Auto's receiver (DLT app AAPD), whatever they say
	found    map[string]*Finding // by source: the latest line of each
	order    []string
	rules    *Rules
	rulesSrc string
	match    *regexp.Regexp
	levels   map[string]int // the levels asked of the DLT daemon now
	dltConn  net.Conn
	fwd      func(src, text string)
	up       *uprobes
	fwdN     int
	fwdT     int64
}

func newInside() *inside {
	r := defaultRules()
	return &inside{found: map[string]*Finding{}, dltState: "…", jrnState: "…", rules: r, rulesSrc: "built-in",
		match: regexp.MustCompile(r.DLT.Match), levels: map[string]int{}}
}

func (in *inside) add(src, text string) {
	in.mu.Lock()
	defer in.mu.Unlock()
	in.lines++
	if fwdMatch(in.rules.DLT.Forward, src) && in.match.MatchString(text) {
		// at once to the app (at most 50 lines a second)
		now := time.Now().Unix()
		if now != in.fwdT {
			in.fwdT, in.fwdN = now, 0
		}
		if in.fwd != nil && in.fwdN < 50 {
			in.fwdN++
			go in.fwd(src, text)
		}
	}
	if strings.HasPrefix(src, "dlt AAPD/") && in.match.MatchString(text) {
		l := src[9:] + ": " + text
		if len(l) > 400 {
			l = l[:400]
		}
		in.aapd = append(in.aapd, l)
		if len(in.aapd) > 30 {
			in.aapd = in.aapd[len(in.aapd)-30:]
		}
	}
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
	return map[string]interface{}{"ev": "inside", "procs": in.procs, "dlt": in.dltState, "journal": in.jrnState, "lines": in.lines, "found": list, "probe": in.probe, "aapd": append([]string(nil), in.aapd...), "level": in.level,
		"rules": fmt.Sprintf("v%d %s", in.rules.Version, in.rulesSrc), "uprobes": in.up.status()}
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
// payload). Verbose messages are decoded argument by argument (strings, integers, floats, booleans: 0.9.1 in the car
// showed aapd's "stepsSize = , destinationsAddressSize =" with the numbers missing); others give their strings as
// they are.
func dltText(m []byte) (src, text string, ok bool) {
	if len(m) < 4 {
		return "", "", false
	}
	htyp := m[0]
	var bo binary.ByteOrder = binary.LittleEndian
	if htyp&0x02 != 0 {
		bo = binary.BigEndian
	}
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
	verbose, noar := false, 0
	if htyp&0x01 != 0 { // extended header: MSIN, NOAR, APID, CTID
		if len(m) < p+10 {
			return "", "", false
		}
		verbose, noar = m[p]&0x01 != 0, int(m[p+1])
		src = "dlt " + strings.TrimRight(string(m[p+2:p+6]), "\x00") + "/" + strings.TrimRight(string(m[p+6:p+10]), "\x00")
		p += 10
	}
	if p > len(m) {
		return "", "", false
	}
	if verbose {
		if t, ok := dltArgs(m[p:], noar, bo); ok {
			return src, t, t != ""
		}
	}
	parts := printable.FindAll(m[p:], -1)
	var s []string
	for _, x := range parts {
		s = append(s, string(x))
	}
	return src, strings.Join(s, " "), len(s) > 0
}

// dltArgs: the verbose arguments of a DLT payload, joined by spaces (AUTOSAR DLT type info).
func dltArgs(b []byte, n int, bo binary.ByteOrder) (string, bool) {
	var out []string
	for i := 0; i < n; i++ {
		if len(b) < 4 {
			return "", false
		}
		ti := bo.Uint32(b)
		b = b[4:]
		tyle := ti & 0x0f
		size := map[uint32]int{1: 1, 2: 2, 3: 4, 4: 8, 5: 16}[tyle]
		if ti&0x800 != 0 && ti&(0x10|0x20|0x40|0x80|0x200|0x400) != 0 { // VARI: a name (and for numbers a unit) first
			if len(b) < 2 {
				return "", false
			}
			nl := int(bo.Uint16(b))
			ul := 0
			if ti&(0x20|0x40|0x80) != 0 {
				if len(b) < 4 {
					return "", false
				}
				ul = int(bo.Uint16(b[2:]))
				b = b[2:]
			}
			b = b[2:]
			if len(b) < nl+ul {
				return "", false
			}
			b = b[nl+ul:]
		}
		switch {
		case ti&0x200 != 0 || ti&0x400 != 0: // string / raw
			if len(b) < 2 {
				return "", false
			}
			l := int(bo.Uint16(b))
			b = b[2:]
			if len(b) < l {
				return "", false
			}
			v := b[:l]
			b = b[l:]
			if ti&0x400 != 0 {
				out = append(out, fmt.Sprintf("%x", v))
			} else {
				out = append(out, strings.TrimRight(string(v), "\x00"))
			}
		case ti&0x10 != 0: // bool
			if len(b) < 1 {
				return "", false
			}
			out = append(out, fmt.Sprint(b[0] != 0))
			b = b[1:]
		case ti&(0x20|0x40) != 0: // signed / unsigned
			if size == 0 || size > 8 || len(b) < size {
				return "", false
			}
			var u uint64
			switch size {
			case 1:
				u = uint64(b[0])
			case 2:
				u = uint64(bo.Uint16(b))
			case 4:
				u = uint64(bo.Uint32(b))
			case 8:
				u = bo.Uint64(b)
			}
			if ti&0x20 != 0 {
				sh := uint(64 - 8*size)
				out = append(out, fmt.Sprint(int64(u<<sh)>>sh))
			} else {
				out = append(out, fmt.Sprint(u))
			}
			b = b[size:]
		case ti&0x80 != 0: // float
			if size != 4 && size != 8 || len(b) < size {
				return "", false
			}
			if size == 4 {
				out = append(out, fmt.Sprint(math.Float32frombits(bo.Uint32(b))))
			} else {
				out = append(out, fmt.Sprint(math.Float64frombits(bo.Uint64(b))))
			}
			b = b[size:]
		default:
			return "", false
		}
	}
	return strings.Join(out, " "), true
}

// applyLevels: ask the DLT daemon for the rules' levels, and the default back for those the rules dropped (in.mu held).
func (in *inside) applyLevels() {
	want := in.rules.DLT.Levels
	c := in.dltConn
	if c == nil {
		return
	}
	var said []string
	for a := range in.levels {
		if _, ok := want[a]; !ok {
			c.Write(dltSetLevel(a, -1))
			delete(in.levels, a)
		}
	}
	for a, l := range want {
		if in.levels[a] != l {
			if _, err := c.Write(dltSetLevel(a, int8(l))); err != nil {
				continue
			}
			in.levels[a] = l
		}
		said = append(said, fmt.Sprintf("%s=%d", a, l))
	}
	sort.Strings(said)
	if len(said) > 0 {
		in.level = "asked " + strings.Join(said, " ")
	} else {
		in.level = "default levels"
	}
	asked := map[string]int{}
	for a, l := range in.levels {
		asked[a] = l
	}
	atExit("dlt", func() {
		if c2, err := net.DialTimeout("tcp", "127.0.0.1:3490", time.Second); err == nil {
			for a := range asked {
				c2.Write(dltSetLevel(a, -1))
			}
			time.Sleep(200 * time.Millisecond)
			c2.Close()
		}
	})
}

// setRules: new rules, from the app or the state folder.
func (in *inside) setRules(r *Rules, src string) {
	in.mu.Lock()
	in.rules, in.rulesSrc = r, src
	in.match = regexp.MustCompile(r.DLT.Match)
	in.applyLevels()
	in.mu.Unlock()
	in.up.apply(r.Uprobes)
}

// dltSetLevel: a DLT control request "set_log_level" (service 0x01) for every context of one application (an empty
// context id means all of them); level -1 gives the default back.
func dltSetLevel(apid string, level int8) []byte {
	id := func(s string) []byte { return []byte(s + "\x00\x00\x00\x00")[:4] }
	pl := make([]byte, 4)
	binary.LittleEndian.PutUint32(pl, 0x01)
	pl = append(pl, id(apid)...)
	pl = append(pl, 0, 0, 0, 0)
	pl = append(pl, byte(level))
	pl = append(pl, []byte("remo")...)
	ext := append([]byte{0x16, 0}, id("HUDT")...)
	ext = append(ext, id("CTRL")...)
	h := []byte{0x25, 0, 0, 0}
	h = append(h, id("HUDT")...)
	m := append(append(h, ext...), pl...)
	binary.BigEndian.PutUint16(m[2:], uint16(len(m)))
	return m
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
		// aapd logs its navigation at its default level only as "stepsSize = …"; ask for what the rules say (verbose,
		// 6, for AAPD) while this service runs, and give the default back when it stops
		in.mu.Lock()
		in.dltConn = c
		in.levels = map[string]int{}
		in.applyLevels()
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
		in.dltConn = nil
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
	in := d.in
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
