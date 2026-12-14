// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Zakhar Vityk
//
// catalog.go - which SOME/IP services to catch, from the unit's interface catalog
// (/etc/oap/someip/someip-interfaces.json): the cluster's guidance services (RICServiceGuidance*, where the navigation
// and the phone projection send the manoeuvres: ric_setManeuverData ...), the projection managers and the route box.
package main

import (
	"encoding/json"
	"os"
	"regexp"
	"strconv"
	"strings"
)

// Svc is a service to catch, with its methods' / events' names by id.
type Svc struct {
	ID      uint16
	Iface   string
	Short   string
	Members map[uint16]string
}

var wantRe = regexp.MustCompile(`(?i)ricserviceguidance|androidautoprojected|carplaymanager|guidanceeventlist|^guidance$`)

func num(v interface{}) (uint16, bool) {
	switch x := v.(type) {
	case float64:
		return uint16(x), x >= 0 && x < 65536
	case string:
		n, err := strconv.ParseUint(strings.TrimSpace(x), 0, 32)
		return uint16(n), err == nil && n < 65536
	case map[string]interface{}:
		for _, k := range []string{"id", "methodId", "eventId"} {
			if n, ok := num(x[k]); ok {
				return n, true
			}
		}
	}
	return 0, false
}

func entriesOf(part interface{}) map[string]map[string]interface{} {
	out := map[string]map[string]interface{}{}
	switch p := part.(type) {
	case map[string]interface{}:
		for k, v := range p {
			if m, ok := v.(map[string]interface{}); ok {
				out[k] = m
			}
		}
	case []interface{}:
		for _, v := range p {
			if m, ok := v.(map[string]interface{}); ok {
				if n, ok := m["name"].(string); ok {
					out[n] = m
				}
			}
		}
	}
	return out
}

// LoadServices reads the catalog; re overrides which interfaces (by short name).
func LoadServices(path string, re *regexp.Regexp) (map[uint16]*Svc, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var db map[string]interface{}
	if err := json.Unmarshal(b, &db); err != nil {
		return nil, err
	}
	return servicesOf(db, re), nil
}

func servicesOf(db map[string]interface{}, re *regexp.Regexp) map[uint16]*Svc {
	if re == nil {
		re = wantRe
	}
	out := map[uint16]*Svc{}
	ifs, _ := db["interfaces"].(map[string]interface{})
	for name, v := range ifs {
		d, ok := v.(map[string]interface{})
		if !ok {
			continue
		}
		short := name[strings.LastIndex(name, ".")+1:]
		if !re.MatchString(short) {
			continue
		}
		var sid uint16
		found := false
		for _, k := range []string{"serviceID", "serviceId", "service_id", "id", "someipServiceID"} {
			if n, ok := num(d[k]); ok {
				sid, found = n, true
				break
			}
		}
		if !found {
			continue
		}
		s := &Svc{ID: sid, Iface: name, Short: short, Members: map[uint16]string{}}
		for _, part := range []string{"methods", "events", "broadcasts", "fields"} {
			for mn, m := range entriesOf(d[part]) {
				if part == "fields" {
					for _, k := range []string{"getter", "setter", "notifier"} {
						if id, ok := num(m[k]); ok {
							s.Members[id] = mn + "." + k
						}
					}
					continue
				}
				if id, ok := num(m); ok {
					s.Members[id] = mn
				}
			}
		}
		out[sid] = s
	}
	return out
}
