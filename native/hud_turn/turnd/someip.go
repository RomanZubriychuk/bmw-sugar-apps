// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Zakhar Vityk
//
// someip.go - SOME/IP messages out of captured frames: Ethernet (VLAN) / IPv4 / IPv6 / UDP / TCP, then the
// 16-byte SOME/IP header (service, method, length, client, session, protocol 1, interface version, type, return
// code). TCP streams are put together per connection; a message split over segments waits for the rest.
package main

import (
	"encoding/binary"
	"fmt"
)

// Msg is one SOME/IP message.
type Msg struct {
	Service, Method uint16
	Client, Session uint16
	IfVer, Type, RC byte
	Payload         []byte
	Src, Dst        string
	Proto           string
}

const hdr = 16

// parseMsgs reads the SOME/IP messages one after another in b; rest is an unfinished one at the end (TCP).
func parseMsgs(b []byte) (out []Msg, rest []byte) {
	for len(b) >= hdr {
		l := binary.BigEndian.Uint32(b[4:8])
		if l < 8 || l > 1<<20 || b[12] != 1 {
			return out, nil // not SOME/IP (or lost the stream): drop
		}
		total := int(l) + 8
		if len(b) < total {
			return out, b
		}
		out = append(out, Msg{
			Service: binary.BigEndian.Uint16(b[0:2]), Method: binary.BigEndian.Uint16(b[2:4]),
			Client: binary.BigEndian.Uint16(b[8:10]), Session: binary.BigEndian.Uint16(b[10:12]),
			IfVer: b[13], Type: b[14], RC: b[15], Payload: append([]byte(nil), b[hdr:total]...),
		})
		b = b[total:]
	}
	if len(b) > 0 {
		return out, b
	}
	return out, nil
}

// Seg is a frame's transport payload.
type Seg struct {
	Proto    string // "udp" | "tcp"
	Src, Dst string // ip:port
	Data     []byte
}

// parseFrame finds the UDP / TCP payload in an Ethernet frame (ok false for anything else).
func parseFrame(f []byte) (s Seg, ok bool) {
	if len(f) < 14 {
		return s, false
	}
	et := binary.BigEndian.Uint16(f[12:14])
	p := f[14:]
	for et == 0x8100 || et == 0x88a8 {
		if len(p) < 4 {
			return s, false
		}
		et = binary.BigEndian.Uint16(p[2:4])
		p = p[4:]
	}
	var proto byte
	var src, dst string
	switch et {
	case 0x0800:
		if len(p) < 20 || p[0]>>4 != 4 {
			return s, false
		}
		ihl := int(p[0]&0x0f) * 4
		tot := int(binary.BigEndian.Uint16(p[2:4]))
		if ihl < 20 || len(p) < ihl {
			return s, false
		}
		if binary.BigEndian.Uint16(p[6:8])&0x1fff != 0 {
			return s, false // a later IP fragment
		}
		if tot >= ihl && tot <= len(p) {
			p = p[:tot]
		}
		proto = p[9]
		src = fmt.Sprintf("%d.%d.%d.%d", p[12], p[13], p[14], p[15])
		dst = fmt.Sprintf("%d.%d.%d.%d", p[16], p[17], p[18], p[19])
		p = p[ihl:]
	case 0x86dd:
		if len(p) < 40 {
			return s, false
		}
		pl := int(binary.BigEndian.Uint16(p[4:6]))
		proto = p[6]
		src = fmt.Sprintf("[%x]", p[8:24])
		dst = fmt.Sprintf("[%x]", p[24:40])
		p = p[40:]
		if pl <= len(p) {
			p = p[:pl]
		}
	default:
		return s, false
	}
	switch proto {
	case 17:
		if len(p) < 8 {
			return s, false
		}
		return Seg{"udp", fmt.Sprintf("%s:%d", src, binary.BigEndian.Uint16(p[0:2])), fmt.Sprintf("%s:%d", dst, binary.BigEndian.Uint16(p[2:4])), p[8:]}, true
	case 6:
		if len(p) < 20 {
			return s, false
		}
		off := int(p[12]>>4) * 4
		if off < 20 || len(p) < off {
			return s, false
		}
		return Seg{"tcp", fmt.Sprintf("%s:%d", src, binary.BigEndian.Uint16(p[0:2])), fmt.Sprintf("%s:%d", dst, binary.BigEndian.Uint16(p[2:4])), p[off:]}, true
	}
	return s, false
}

// Streams keeps the unfinished SOME/IP message of each TCP connection (and of a UDP flow, harmless).
type Streams struct {
	pend map[string][]byte
}

func NewStreams() *Streams { return &Streams{pend: map[string][]byte{}} }

// Feed takes a segment and returns the whole messages in it.
func (st *Streams) Feed(s Seg) []Msg {
	if len(s.Data) == 0 {
		return nil
	}
	key := s.Proto + " " + s.Src + ">" + s.Dst
	b := s.Data
	if s.Proto == "tcp" {
		if p, ok := st.pend[key]; ok {
			b = append(p, b...)
			delete(st.pend, key)
		}
	}
	msgs, rest := parseMsgs(b)
	if s.Proto == "tcp" && rest != nil && len(rest) < 1<<20 {
		if len(st.pend) > 256 {
			st.pend = map[string][]byte{}
		}
		st.pend[key] = append([]byte(nil), rest...)
	}
	for i := range msgs {
		msgs[i].Src, msgs[i].Dst, msgs[i].Proto = s.Src, s.Dst, s.Proto
	}
	return msgs
}

// SD: offers of services (entry type 1 = OfferService) in a service discovery message (0xFFFF / 0x8100).
type Offer struct {
	Service, Instance uint16
	Major             byte
	TTL               uint32
}

func parseSD(payload []byte) (offers []Offer) {
	if len(payload) < 8 {
		return nil
	}
	n := int(binary.BigEndian.Uint32(payload[4:8]))
	e := payload[8:]
	if n > len(e) {
		n = len(e)
	}
	for i := 0; i+16 <= n; i += 16 {
		x := e[i : i+16]
		if x[0] != 0x01 {
			continue
		}
		offers = append(offers, Offer{Service: binary.BigEndian.Uint16(x[4:6]), Instance: binary.BigEndian.Uint16(x[6:8]),
			Major: x[8], TTL: binary.BigEndian.Uint32(x[8:12]) & 0xffffff})
	}
	return offers
}
