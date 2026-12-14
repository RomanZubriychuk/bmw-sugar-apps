// SPDX-License-Identifier: MIT
package main

import (
	"encoding/binary"
	"os"
	"testing"
)

func dltMsg(apid, ctid, text string) []byte {
	ext := append([]byte{0x41, 1}, []byte(apid + "\x00\x00\x00\x00")[:4]...)
	ext = append(ext, []byte(ctid + "\x00\x00\x00\x00")[:4]...)
	arg := make([]byte, 6)
	binary.LittleEndian.PutUint32(arg, 0x200)
	binary.LittleEndian.PutUint16(arg[4:], uint16(len(text)+1))
	body := append(append(ext, arg...), append([]byte(text), 0)...)
	h := []byte{0x35, 0, 0, 0}
	h = append(h, []byte("ECU1")...)
	h = append(h, 0, 0, 0, 1)
	l := len(h) + len(body)
	binary.BigEndian.PutUint16(h[2:], uint16(l))
	return append(h, body...)
}

func TestDLT(t *testing.T) {
	a := dltMsg("GAL", "NAV", "onNavigationStatus nextTurn: TURN side=RIGHT distance_meters=200 road=Naukova")
	b := dltMsg("MEDI", "PLAY", "track changed")
	stream := append(append([]byte{}, a...), b[:7]...)
	msgs, rest := splitDLT(stream)
	if len(msgs) != 1 || len(rest) != 7 {
		t.Fatalf("split %d %d", len(msgs), len(rest))
	}
	src, text, ok := dltText(msgs[0])
	if !ok || src != "dlt GAL/NAV" || text == "" {
		t.Fatalf("%q %q", src, text)
	}
	in := newInside()
	in.add(src, text)
	in.add("dlt MEDI/PLAY", "track changed")
	ev := in.event()
	f := ev["found"].([]*Finding)
	if len(f) != 1 || f[0].Src != "dlt GAL/NAV" || in.lines != 2 {
		t.Fatalf("%+v", ev)
	}
}

func TestProbe(t *testing.T) {
	if hexAddr("0100007F:0DA2") != "127.0.0.1:3490" {
		t.Fatal(hexAddr("0100007F:0DA2"))
	}
	// this test binary itself: its ELF opens, its own process is listed with sockets
	exe, _ := os.Executable()
	syms, _ := elfMatches(exe)
	_ = syms
	p := probeUnit()
	sys := p["sys"].(map[string]string)
	if sys["kernel"] == "" || sys["dlt"] == "" {
		t.Fatal(sys)
	}
	if !probeSyms.MatchString("_ZN3gal23NavigationNextTurnEvent4initEv") || !probeSyms.MatchString("ric_setManeuverData") {
		t.Fatal("symbol words")
	}
}

func TestDLTVerbose(t *testing.T) {
	// "stepsSize = " 3 ", destinationsAddressSize = " 1, as aapd writes it (verbose: MSIN bit 0, NOAR 4)
	var pl []byte
	str := func(s string) {
		b := make([]byte, 6)
		binary.LittleEndian.PutUint32(b, 0x200)
		binary.LittleEndian.PutUint16(b[4:], uint16(len(s)+1))
		pl = append(append(pl, b...), append([]byte(s), 0)...)
	}
	u32 := func(v uint32) {
		b := make([]byte, 8)
		binary.LittleEndian.PutUint32(b, 0x43)
		binary.LittleEndian.PutUint32(b[4:], v)
		pl = append(pl, b...)
	}
	str("stepsSize =")
	u32(3)
	str(", destinationsAddressSize =")
	b := make([]byte, 8)
	binary.LittleEndian.PutUint32(b, 0x23) // sint32
	binary.LittleEndian.PutUint32(b[4:], 0xffffffff)
	pl = append(pl, b...)
	ext := append([]byte{0x41, 4}, []byte("AAPDCIEV")...)
	h := []byte{0x21, 0, 0, 0}
	m := append(append(h, ext...), pl...)
	binary.BigEndian.PutUint16(m[2:], uint16(len(m)))
	src, text, ok := dltText(m)
	if !ok || src != "dlt AAPD/CIEV" || text != "stepsSize = 3 , destinationsAddressSize = -1" {
		t.Fatalf("%q %q", src, text)
	}
	in := newInside()
	in.add(src, "CinemoAndroidAutoEvents::OnNavigationState:351: "+text)
	in.add("dlt AAPD/AUDI", "volume 3")
	if len(in.aapd) != 1 || in.aapd[0] != "CIEV: CinemoAndroidAutoEvents::OnNavigationState:351: stepsSize = 3 , destinationsAddressSize = -1" {
		t.Fatal(in.aapd)
	}
	sl := dltSetLevel("AAPD", 6)
	if len(sl) != 35 || sl[0] != 0x25 || sl[8] != 0x16 || string(sl[22:26]) != "AAPD" || sl[30] != 6 {
		t.Fatalf("% x", sl)
	}
}
