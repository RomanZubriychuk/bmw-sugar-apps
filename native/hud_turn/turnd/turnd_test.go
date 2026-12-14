// SPDX-License-Identifier: MIT
package main

import (
	"encoding/binary"
	"encoding/json"
	"testing"
)

func someipMsg(svc, method uint16, payload []byte) []byte {
	b := make([]byte, 16)
	binary.BigEndian.PutUint16(b[0:], svc)
	binary.BigEndian.PutUint16(b[2:], method)
	binary.BigEndian.PutUint32(b[4:], uint32(8+len(payload)))
	b[12], b[13] = 1, 1
	return append(b, payload...)
}

func frame(proto byte, data []byte) []byte {
	eth := make([]byte, 14)
	binary.BigEndian.PutUint16(eth[12:], 0x8100)
	vlan := []byte{0, 0x45, 0x08, 0x00}
	ip := make([]byte, 20)
	ip[0] = 0x45
	ip[9] = proto
	copy(ip[12:], []byte{160, 48, 199, 16})
	copy(ip[16:], []byte{160, 48, 199, 34})
	var l4 []byte
	if proto == 17 {
		l4 = make([]byte, 8)
		binary.BigEndian.PutUint16(l4[0:], 30501)
		binary.BigEndian.PutUint16(l4[2:], 30509)
	} else {
		l4 = make([]byte, 20)
		binary.BigEndian.PutUint16(l4[0:], 30501)
		binary.BigEndian.PutUint16(l4[2:], 30509)
		l4[12] = 5 << 4
	}
	body := append(l4, data...)
	binary.BigEndian.PutUint16(ip[2:], uint16(20+len(body)))
	out := append(eth, vlan...)
	out = append(out, ip...)
	return append(out, body...)
}

func TestUDP(t *testing.T) {
	two := append(someipMsg(0x1234, 0x0001, []byte{1, 2, 3}), someipMsg(0x1234, 0x8002, []byte{9})...)
	s, ok := parseFrame(frame(17, two))
	if !ok || s.Proto != "udp" || s.Src != "160.48.199.16:30501" {
		t.Fatalf("frame: %+v %v", s, ok)
	}
	ms := NewStreams().Feed(s)
	if len(ms) != 2 || ms[0].Method != 1 || string(ms[0].Payload) != "\x01\x02\x03" || ms[1].Method != 0x8002 {
		t.Fatalf("msgs: %+v", ms)
	}
}

func TestTCPSplit(t *testing.T) {
	m := someipMsg(0xABCD, 0x0005, make([]byte, 3000))
	st := NewStreams()
	s1, _ := parseFrame(frame(6, m[:1400]))
	s2, _ := parseFrame(frame(6, append(m[1400:], someipMsg(0xABCD, 6, []byte{7})...)))
	if got := st.Feed(s1); len(got) != 0 {
		t.Fatal("half a message came out")
	}
	got := st.Feed(s2)
	if len(got) != 2 || len(got[0].Payload) != 3000 || got[1].Method != 6 {
		t.Fatalf("joined: %d", len(got))
	}
}

func TestNotSomeip(t *testing.T) {
	s, _ := parseFrame(frame(17, []byte("GET / HTTP/1.1\r\nHost: x\r\n\r\n")))
	if ms := NewStreams().Feed(s); len(ms) != 0 {
		t.Fatal("http read as SOME/IP")
	}
}

func TestSD(t *testing.T) {
	e := make([]byte, 16)
	e[0] = 1
	binary.BigEndian.PutUint16(e[4:], 0xFB30)
	binary.BigEndian.PutUint16(e[6:], 1)
	p := append([]byte{0xC0, 0, 0, 0, 0, 0, 0, 16}, e...)
	o := parseSD(p)
	if len(o) != 1 || o[0].Service != 0xFB30 {
		t.Fatalf("%+v", o)
	}
}

func TestCatalog(t *testing.T) {
	var db map[string]interface{}
	json.Unmarshal([]byte(`{"interfaces":{
	 "de.bmw.hmi.RICServiceGuidance":{"serviceId":64304,"methods":{"ric_setManeuverData":{"id":3},"ric_setManeuverListData":{"id":"0x0004"}}},
	 "de.bmw.hmi.RICServiceGuidanceEnh":{"serviceId":"0xFB31","methods":[{"name":"ric_transManeuverData","id":1}]},
	 "de.bmw.x.PoiSearch":{"serviceId":2,"fields":{"a":{"getter":{"id":1}}}}}}`), &db)
	s := servicesOf(db, nil)
	if len(s) != 2 || s[0xFB30].Members[3] != "ric_setManeuverData" || s[0xFB30].Members[4] != "ric_setManeuverListData" || s[0xFB31].Members[1] != "ric_transManeuverData" {
		t.Fatalf("%+v", s)
	}
	d := &daemon{svcs: s, clients: map[*client]bool{}, seen: map[uint16]uint64{}, offers: map[string]string{},
		members: map[string]*member{}, lastMsgs: map[string]map[string]interface{}{}}
	d.handle(Msg{Service: 0xFB30, Method: 3, Payload: []byte{1, 2}})
	d.handle(Msg{Service: 0xFB30, Method: 3, Payload: []byte{1, 2}})
	d.handle(Msg{Service: 2, Method: 1})
	ev := d.lastMsgs["RICServiceGuidance.ric_setManeuverData"]
	if d.matched != 2 || ev == nil || ev["hex"] != "0102" || d.members["RICServiceGuidance.ric_setManeuverData"].n != 2 {
		t.Fatalf("handle: %d %+v", d.matched, ev)
	}
}
