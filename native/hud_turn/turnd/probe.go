// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Zakhar Vityk
//
// probe.go - a read-only look into the unit's Android Auto receiver (2026-12-14, 0.4.0 in the car: the receiver is the
// process "aapd"; DLT is off, the journal has no turns). What the next version needs to know to read the turns out
// of aapd without the phone:
//   - aapd's program, its libraries and the symbols in them that name the navigation / a turn (the AA protocol has
//     NavigationNextTurnEvent / NavigationNextTurnDistanceEvent; whoever handles them is where the turn can be read);
//   - its sockets: local vsomeip unix sockets, TCP ports;
//   - what the kernel allows: ptrace, uprobe tracing (tracefs), and where the DLT daemon (if any) really is.
//
// Nothing here writes, attaches or stops a process.
package main

import (
	"bufio"
	"debug/elf"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

var probeProcs = regexp.MustCompile(`^(aapd|NavController|cluster-control|carplay)$`)
var probeLibs = regexp.MustCompile(`(?i)aap|gal|android|proj|someip|commonapi|nav|guid|ric|hud|dlt|protobuf`)
var probeSyms = regexp.MustCompile(`(?i)next_?turn|turn_?event|maneuver|manoeuvre|navigation_?status|navigationstatus|nav_?status|turndistance|turn_?distance|roundabout|ric_?set|setmaneuver|instrumentcluster|navigationnextturn`)

// ProcInfo is what the page shows about one process.
type ProcInfo struct {
	Name  string   `json:"name"`
	Pid   int      `json:"pid"`
	Exe   string   `json:"exe"`
	Cmd   string   `json:"cmd"`
	Libs  []string `json:"libs"`  // the interesting ones
	Unix  []string `json:"unix"`  // unix socket paths (or "anon")
	TCP   []string `json:"tcp"`   // local ports, ":30490>160.48.199.34:30509"
	Syms  []string `json:"syms"`  // symbol names that name a turn: "file: name"
	Strs  []string `json:"strs"`  // strings in the program that name a turn
	NSyms int      `json:"nsyms"` // all matches before the cut
}

// probeUnit: the look, done again every minute (aapd restarts with the phone).
func probeUnit() map[string]interface{} {
	sys := map[string]string{}
	sys["kernel"] = readTrim("/proc/sys/kernel/osrelease")
	sys["ptrace"] = readTrim("/proc/sys/kernel/yama/ptrace_scope")
	if sys["ptrace"] == "" {
		sys["ptrace"] = "no yama (root may attach)"
	}
	fsys := readTrim("/proc/filesystems")
	sys["tracefs"] = boolWord(strings.Contains(fsys, "tracefs")) + "/debugfs " + boolWord(strings.Contains(fsys, "debugfs"))
	for _, p := range []string{"/sys/kernel/tracing/uprobe_events", "/sys/kernel/debug/tracing/uprobe_events"} {
		if _, err := os.Stat(p); err == nil {
			sys["uprobe"] = p
		}
	}
	if sys["uprobe"] == "" {
		sys["uprobe"] = "not mounted"
	}
	sys["dlt"] = dltWhere()
	var procs []*ProcInfo
	ds, _ := filepath.Glob("/proc/[0-9]*/comm")
	for _, f := range ds {
		name := readTrim(f)
		if !probeProcs.MatchString(name) {
			continue
		}
		pid, _ := strconv.Atoi(filepath.Base(filepath.Dir(f)))
		procs = append(procs, probeProc(name, pid))
	}
	sort.Slice(procs, func(i, j int) bool { return procs[i].Name < procs[j].Name })
	return map[string]interface{}{"sys": sys, "procs": procs}
}

func boolWord(b bool) string {
	if b {
		return "yes"
	}
	return "no"
}

func readTrim(p string) string {
	b, err := os.ReadFile(p)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

func probeProc(name string, pid int) *ProcInfo {
	base := fmt.Sprintf("/proc/%d/", pid)
	pi := &ProcInfo{Name: name, Pid: pid}
	pi.Exe, _ = os.Readlink(base + "exe")
	pi.Cmd = strings.TrimSpace(strings.Replace(readTrim(base+"cmdline"), "\x00", " ", -1))
	if len(pi.Cmd) > 160 {
		pi.Cmd = pi.Cmd[:160]
	}
	seen := map[string]bool{}
	var libs []string
	if f, err := os.Open(base + "maps"); err == nil {
		sc := bufio.NewScanner(f)
		for sc.Scan() {
			fs := strings.Fields(sc.Text())
			if len(fs) < 6 || !strings.HasPrefix(fs[5], "/") || seen[fs[5]] {
				continue
			}
			seen[fs[5]] = true
			if strings.Contains(fs[5], ".so") {
				libs = append(libs, fs[5])
				if probeLibs.MatchString(filepath.Base(fs[5])) {
					pi.Libs = append(pi.Libs, filepath.Base(fs[5]))
				}
			}
		}
		f.Close()
	}
	// symbols: the program first, then its interesting libraries (AA's own code is in one of them)
	files := []string{pi.Exe}
	for _, l := range libs {
		if probeLibs.MatchString(filepath.Base(l)) {
			files = append(files, l)
		}
	}
	for _, f := range files {
		names, strs := elfMatches(f)
		for _, n := range names {
			pi.NSyms++
			if len(pi.Syms) < 40 {
				pi.Syms = append(pi.Syms, filepath.Base(f)+": "+n)
			}
		}
		for _, s := range strs {
			if len(pi.Strs) < 30 {
				pi.Strs = append(pi.Strs, filepath.Base(f)+": "+s)
			}
		}
	}
	pi.Unix, pi.TCP = sockets(base)
	return pi
}

// elfMatches: the symbols (dynamic and, if not stripped, the full table) and read-only strings of an ELF file that
// name a turn. Big files are read once per minute only when aapd is up, so this stays cheap enough.
func elfMatches(path string) (syms []string, strs []string) {
	f, err := elf.Open(path)
	if err != nil {
		return nil, nil
	}
	defer f.Close()
	seen := map[string]bool{}
	add := func(ss []elf.Symbol) {
		for _, s := range ss {
			if s.Name != "" && !seen[s.Name] && probeSyms.MatchString(s.Name) {
				seen[s.Name] = true
				syms = append(syms, s.Name)
			}
		}
	}
	if ss, err := f.DynamicSymbols(); err == nil {
		add(ss)
	}
	if ss, err := f.Symbols(); err == nil {
		add(ss)
	}
	sort.Strings(syms)
	if sec := f.Section(".rodata"); sec != nil && sec.Size < 64<<20 {
		if b, err := sec.Data(); err == nil {
			got := map[string]bool{}
			for _, m := range printable.FindAll(b, -1) {
				s := string(m)
				if len(s) > 120 {
					s = s[:120]
				}
				if !got[s] && probeSyms.MatchString(s) {
					got[s] = true
					strs = append(strs, s)
				}
			}
		}
	}
	return syms, strs
}

// sockets: the unix socket paths and TCP/UDP endpoints of a process (by the inodes of its fds).
func sockets(base string) (unix []string, tcp []string) {
	inodes := map[string]bool{}
	fds, _ := filepath.Glob(base + "fd/*")
	for _, fd := range fds {
		l, err := os.Readlink(fd)
		if err == nil && strings.HasPrefix(l, "socket:[") {
			inodes[strings.TrimSuffix(strings.TrimPrefix(l, "socket:["), "]")] = true
		}
	}
	anon := 0
	count := map[string]int{}
	if f, err := os.Open("/proc/net/unix"); err == nil {
		sc := bufio.NewScanner(f)
		for sc.Scan() {
			fs := strings.Fields(sc.Text())
			if len(fs) < 7 || !inodes[fs[6]] {
				continue
			}
			if len(fs) >= 8 {
				count[fs[7]]++
			} else {
				anon++
			}
		}
		f.Close()
	}
	for p, n := range count {
		s := p
		if n > 1 {
			s += fmt.Sprintf(" ×%d", n)
		}
		unix = append(unix, s)
	}
	sort.Strings(unix)
	if anon > 0 {
		unix = append(unix, fmt.Sprintf("anon ×%d", anon))
	}
	for _, t := range []string{"tcp", "tcp6", "udp", "udp6"} {
		f, err := os.Open("/proc/net/" + t)
		if err != nil {
			continue
		}
		sc := bufio.NewScanner(f)
		for sc.Scan() {
			fs := strings.Fields(sc.Text())
			if len(fs) < 10 || !inodes[fs[9]] {
				continue
			}
			s := t + " " + hexAddr(fs[1])
			if fs[3] == "0A" {
				s += " LISTEN"
			} else if !strings.HasSuffix(fs[2], ":0000") {
				s += ">" + hexAddr(fs[2])
			}
			tcp = append(tcp, s)
		}
		f.Close()
	}
	sort.Strings(tcp)
	if len(tcp) > 20 {
		tcp = tcp[:20]
	}
	return unix, tcp
}

// hexAddr: "0100007F:0DA2" → "127.0.0.1:3490" (IPv4; IPv6 keeps only the port).
func hexAddr(s string) string {
	i := strings.LastIndex(s, ":")
	if i < 0 {
		return s
	}
	port, _ := strconv.ParseUint(s[i+1:], 16, 16)
	h := s[:i]
	if len(h) == 8 {
		v, _ := strconv.ParseUint(h, 16, 32)
		return fmt.Sprintf("%d.%d.%d.%d:%d", v&0xff, v>>8&0xff, v>>16&0xff, v>>24, port)
	}
	return fmt.Sprintf("[v6]:%d", port)
}

// dltWhere: is there a DLT daemon, and where does it listen (its FIFO / unix socket / TCP port).
func dltWhere() string {
	var out []string
	ds, _ := filepath.Glob("/proc/[0-9]*/comm")
	for _, f := range ds {
		n := readTrim(f)
		if strings.Contains(strings.ToLower(n), "dlt") {
			pid := filepath.Base(filepath.Dir(f))
			_, tcp := sockets("/proc/" + pid + "/")
			var ls []string
			for _, t := range tcp {
				if strings.HasSuffix(t, "LISTEN") {
					ls = append(ls, t)
				}
			}
			out = append(out, n+"/"+pid+" "+strings.Join(ls, ","))
		}
	}
	for _, p := range []string{"/tmp/dlt", "/tmp/dlt-ctrl.sock", "/run/dlt", "/var/run/dlt"} {
		if st, err := os.Stat(p); err == nil {
			out = append(out, p+" "+st.Mode().String())
		}
	}
	if len(out) == 0 {
		return "none"
	}
	return strings.Join(out, " · ")
}
