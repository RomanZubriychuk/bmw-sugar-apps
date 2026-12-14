// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Zakhar Vityk
//
// rules.go - what to read inside the unit, as data rather than code, so it can change without a new release: the
// HUD Turn app fetches data/hud_turn/rules.json from the repository (or uses the copy it ships) and hands it over
// with {"cmd":"rules","rules":{...}}. The service keeps the last rules in its state folder for the next start.
//
//	{"version": 3,
//	 "dlt": {"levels": {"AAPD": 6},             // log level asked of the DLT daemon per application while it runs
//	         "forward": ["AAPD/*", "HMI/NAVI"],  // APID/CTID ("*" = any) whose lines go to the app at once
//	         "match": "(?i)navig|maneuver"},     // ... when they match this (RE2)
//	 "uprobes": [{"name": "nav", "file": "/usr/lib/libX.so", "symbol": "_ZN…", "offset": 0,
//	              "fetch": "a=+0(%di):x64 s=+0(+8(%di)):string", "max": 20}]}
//
// Only these declarative things are accepted: no commands, no paths outside the unit's program folders, fetch
// arguments of a fixed alphabet, at most 8 uprobes. Levels go back to the default and uprobes are removed when the
// rules drop them and when the service stops.
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"syscall"
)

// Rules: see the top of the file.
type Rules struct {
	Version int `json:"version"`
	DLT     struct {
		Levels  map[string]int `json:"levels"`
		Forward []string       `json:"forward"`
		Match   string         `json:"match"`
	} `json:"dlt"`
	Uprobes []Uprobe `json:"uprobes"`
}

// Uprobe: one function in a program or library whose arguments the kernel reads at each call (tracefs uprobe_events).
type Uprobe struct {
	Name   string `json:"name"`
	File   string `json:"file"`
	Symbol string `json:"symbol"`
	Offset int64  `json:"offset"`
	Fetch  string `json:"fetch"`
	Max    int    `json:"max"` // events per second passed on, default 20
}

// navMatch: the lines worth passing on when the rules name none
const navMatch = `(?i)navig|maneuver|manoeuvre|turn|step|distance|cue|road|lane|roundabout|destination|guid`

const defaultRulesJSON = `{"version": 1,
 "dlt": {"levels": {"AAPD": 6}, "forward": ["AAPD/*", "HMI/NAVI"]},
 "uprobes": [], "parse": [{"note": "the app's, left alone here"}]}`

var (
	reApid    = regexp.MustCompile(`^[A-Za-z0-9_\-]{1,4}$`)
	reFwd     = regexp.MustCompile(`^[A-Za-z0-9_\-*]{1,4}/[A-Za-z0-9_\-*]{1,4}$`)
	reName    = regexp.MustCompile(`^[a-z][a-z0-9_]{0,23}$`)
	reFetch   = regexp.MustCompile(`^[A-Za-z0-9_%+\-():=.,\[\] ]{0,400}$`)
	reSymbol  = regexp.MustCompile(`^[A-Za-z0-9_.$@]{1,300}$`)
	progDirs  = []string{"/usr/bin/", "/usr/lib/", "/usr/lib64/", "/lib/", "/lib64/", "/opt/", "/usr/sbin/"}
	cleanMu   sync.Mutex
	cleanups  = map[string]func(){}
	sigOnce   sync.Once
	ruleCheck = fmt.Errorf
)

// checkRules: the rules if they hold only what is allowed.
func checkRules(r *Rules) error {
	for a, l := range r.DLT.Levels {
		if !reApid.MatchString(a) || l < -1 || l > 6 {
			return ruleCheck("dlt level %q %d", a, l)
		}
	}
	for _, f := range r.DLT.Forward {
		if !reFwd.MatchString(f) {
			return ruleCheck("dlt forward %q", f)
		}
	}
	if _, err := regexp.Compile(r.DLT.Match); err != nil {
		return ruleCheck("dlt match: %v", err)
	}
	if len(r.Uprobes) > 8 {
		return ruleCheck("more than 8 uprobes")
	}
	for _, u := range r.Uprobes {
		ok := false
		for _, p := range progDirs {
			if strings.HasPrefix(u.File, p) {
				ok = true
			}
		}
		if !ok || strings.Contains(u.File, "..") || !reName.MatchString(u.Name) || !reFetch.MatchString(u.Fetch) ||
			(u.Symbol != "" && !reSymbol.MatchString(u.Symbol)) || u.Offset < 0 {
			return ruleCheck("uprobe %q", u.Name)
		}
	}
	return nil
}

// fwdMatch: whether "dlt APID/CTID" is one of the forward patterns.
func fwdMatch(pats []string, src string) bool {
	s := strings.TrimPrefix(src, "dlt ")
	i := strings.IndexByte(s, '/')
	if i < 0 {
		return false
	}
	a, c := s[:i], s[i+1:]
	for _, p := range pats {
		j := strings.IndexByte(p, '/')
		pa, pc := p[:j], p[j+1:]
		if (pa == "*" || pa == a) && (pc == "*" || pc == c) {
			return true
		}
	}
	return false
}

func parseRules(b []byte) (*Rules, error) {
	r := &Rules{}
	if err := json.Unmarshal(b, r); err != nil {
		return nil, err
	}
	if r.DLT.Match == "" {
		r.DLT.Match = navMatch
	}
	if err := checkRules(r); err != nil {
		return nil, err
	}
	return r, nil
}

func defaultRules() *Rules {
	r, err := parseRules([]byte(defaultRulesJSON))
	if err != nil {
		panic(err)
	}
	return r
}

// loadRules: the rules kept from the last run, else the built-in ones.
func loadRules(state string) (*Rules, string) {
	b, err := os.ReadFile(filepath.Join(state, "rules.json"))
	if err == nil {
		if r, err := parseRules(b); err == nil {
			return r, "saved"
		}
	}
	return defaultRules(), "built-in"
}

func saveRules(state string, r *Rules) {
	b, _ := json.MarshalIndent(r, "", " ")
	os.MkdirAll(state, 0o755)
	os.WriteFile(filepath.Join(state, "rules.json"), b, 0o644)
}

// atExit: f runs when the service is stopped (SIGTERM / SIGINT); the same key replaces the earlier one.
func atExit(key string, f func()) {
	cleanMu.Lock()
	if f == nil {
		delete(cleanups, key)
	} else {
		cleanups[key] = f
	}
	cleanMu.Unlock()
	sigOnce.Do(func() {
		sig := make(chan os.Signal, 1)
		signal.Notify(sig, syscall.SIGTERM, syscall.SIGINT)
		go func() {
			<-sig
			cleanMu.Lock()
			for _, f := range cleanups {
				f()
			}
			cleanMu.Unlock()
			os.Exit(0)
		}()
	})
}
