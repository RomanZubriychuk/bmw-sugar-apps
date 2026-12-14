// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Zakhar Vityk
//
// uprobe.go - the fallback way into aapd when its log says too little: a kernel uprobe on one of its functions
// (0.9.1 in the car: kernel 4.14, uprobe_events in /sys/kernel/debug/tracing). At each call the kernel reads the
// arguments the rules name (registers, memory behind them, strings) and the service passes them on; the process is
// not attached to, stopped or changed. Everything runs in a tracing instance of its own ("instances/hudturn"), so the
// unit's other tracing is left alone, and is removed when the rules drop it or the service stops. Off until the
// rules list a uprobe.
package main

import (
	"bufio"
	"debug/elf"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

type uprobes struct {
	mu     sync.Mutex
	active map[string]Uprobe
	state  map[string]string
	count  map[string]int
	onLine func(name, text string)
	reader bool
}

func newUprobes(onLine func(name, text string)) *uprobes {
	return &uprobes{active: map[string]Uprobe{}, state: map[string]string{}, count: map[string]int{}, onLine: onLine}
}

// tracingDir: where uprobe_events is.
func tracingDir() string {
	for _, d := range []string{"/sys/kernel/tracing", "/sys/kernel/debug/tracing"} {
		if _, err := os.Stat(d + "/uprobe_events"); err == nil {
			return d
		}
	}
	return ""
}

func writeFile(p, s string, appendMode bool) error {
	fl := os.O_WRONLY
	if appendMode {
		fl |= os.O_APPEND
	} else {
		fl |= os.O_TRUNC
	}
	f, err := os.OpenFile(p, fl, 0)
	if err != nil {
		return err
	}
	_, err = f.WriteString(s + "\n")
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	return err
}

// fileOffset: where a symbol's code is in its file (what uprobe_events wants), from its address and the loadable
// segments; with no symbol the offset is taken as it is.
func fileOffset(path, symbol string, add int64) (int64, error) {
	if symbol == "" {
		return add, nil
	}
	f, err := elf.Open(path)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	var addr uint64
	for _, get := range []func() ([]elf.Symbol, error){f.DynamicSymbols, f.Symbols} {
		ss, _ := get()
		for _, s := range ss {
			if s.Name == symbol && s.Value != 0 {
				addr = s.Value
				break
			}
		}
		if addr != 0 {
			break
		}
	}
	if addr == 0 {
		return 0, fmt.Errorf("no symbol %s", symbol)
	}
	for _, p := range f.Progs {
		if p.Type == elf.PT_LOAD && addr >= p.Vaddr && addr < p.Vaddr+p.Memsz {
			return int64(addr-p.Vaddr+p.Off) + add, nil
		}
	}
	return 0, fmt.Errorf("symbol %s outside the segments", symbol)
}

func (u *uprobes) removeAll(td string) {
	inst := td + "/instances/hudturn"
	for name := range u.active {
		writeFile(inst+"/events/hudturn/"+name+"/enable", "0", false)
		writeFile(td+"/uprobe_events", "-:hudturn/"+name, true)
		delete(u.active, name)
	}
}

// apply: the uprobes of the rules, and no others.
func (u *uprobes) apply(list []Uprobe) {
	if u == nil {
		return
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	td := tracingDir()
	if td == "" {
		if len(list) > 0 {
			u.state = map[string]string{"*": "no uprobe_events (tracefs / debugfs not mounted)"}
		}
		return
	}
	u.removeAll(td)
	u.state = map[string]string{}
	if len(list) == 0 {
		atExit("uprobes", nil)
		return
	}
	inst := td + "/instances/hudturn"
	if err := os.MkdirAll(inst, 0o755); err != nil {
		u.state["*"] = "instance: " + err.Error()
		return
	}
	for _, p := range list {
		off, err := fileOffset(p.File, p.Symbol, p.Offset)
		if err != nil {
			u.state[p.Name] = err.Error()
			continue
		}
		def := fmt.Sprintf("p:hudturn/%s %s:0x%x %s", p.Name, p.File, off, p.Fetch)
		if err := writeFile(td+"/uprobe_events", strings.TrimSpace(def), true); err != nil {
			u.state[p.Name] = "define: " + err.Error()
			continue
		}
		u.active[p.Name] = p
		if err := writeFile(inst+"/events/hudturn/"+p.Name+"/enable", "1", false); err != nil {
			u.state[p.Name] = "enable: " + err.Error()
			continue
		}
		u.state[p.Name] = fmt.Sprintf("on %s:0x%x", filepath.Base(p.File), off)
	}
	atExit("uprobes", func() {
		u.mu.Lock()
		u.removeAll(td)
		u.mu.Unlock()
		os.Remove(inst)
	})
	if !u.reader {
		u.reader = true
		go u.read(inst + "/trace_pipe")
		go func() {
			for range time.Tick(time.Second) {
				u.mu.Lock()
				u.count = map[string]int{}
				u.mu.Unlock()
			}
		}()
	}
}

var traceLine = regexp.MustCompile(`:\s+([a-z][a-z0-9_]*):\s+\(0x[0-9a-f]+\)\s?(.*)$`)

// parseTrace: the probe's name and its arguments from one trace_pipe line.
func parseTrace(l string) (name, args string, ok bool) {
	m := traceLine.FindStringSubmatch(l)
	if m == nil {
		return "", "", false
	}
	return m[1], m[2], true
}

func (u *uprobes) read(pipe string) {
	for {
		f, err := os.Open(pipe)
		if err != nil {
			time.Sleep(10 * time.Second)
			continue
		}
		sc := bufio.NewScanner(f)
		sc.Buffer(make([]byte, 64*1024), 1<<20)
		for sc.Scan() {
			name, args, ok := parseTrace(sc.Text())
			if !ok {
				continue
			}
			u.mu.Lock()
			p, on := u.active[name]
			max := p.Max
			if max <= 0 {
				max = 20
			}
			u.count[name]++
			pass := on && u.count[name] <= max
			u.mu.Unlock()
			if pass && u.onLine != nil {
				u.onLine(name, args)
			}
		}
		f.Close()
		time.Sleep(time.Second)
	}
}

// status: each uprobe's state for the page.
func (u *uprobes) status() []string {
	if u == nil {
		return nil
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	var out []string
	for k, v := range u.state {
		out = append(out, k+": "+v)
	}
	sort.Strings(out)
	return out
}
