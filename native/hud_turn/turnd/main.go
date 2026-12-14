// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Zakhar Vityk
//
// hud-turn-d - the car side of HUD Turn's live turns from Android Auto, CarPlay and BMW's navigation.
//
// On this unit (BMW X3 G01, iDrive 7, seen 2026-12-14) the phone's guidance never reaches the route box an app can
// read: the navigation and the projection hand the manoeuvres to the instrument cluster as SOME/IP method calls
// (RICServiceGuidance.ric_setManeuverData, ric_setManeuverListData, ric_setLaneGuidingData ...), which no client can
// subscribe to. This service (root, a tool installed by mgu-deploy) watches the unit's network for those messages,
// read-only: an AF_PACKET socket sees every frame on every interface, SOME/IP is taken out of UDP / TCP, and the
// messages of the services the catalog names (catalog.go) go to the HUD Turn app. Nothing is ever sent to the car.
//
// ctl.sock (/run/hud-turn-d/ctl.sock, root:tm_oap_app 0660), JSON lines.
//
//	app -> daemon: {"cmd":"status"}
//	daemon -> app: {"ev":"hello","version":"..","services":[{"id":"0x..","iface":"..","members":N}],"info":{..}}
//	               {"ev":"msg","svc":"0x..","short":"RICServiceGuidance","member":"ric_setManeuverData","method":"0x..",
//	                "type":0,"rc":0,"proto":"tcp","src":"..","dst":"..","len":N,"hex":"..","n":count}
//	               {"ev":"phone","state":"searching|auth|connecting|connected|error","msg":"..","via":".."}
//	               {"ev":"link","state":"searching|connected","msg":"..","via":"ip:47123"} (HUD Turn Link on the phone)
//	               {"ev":"nav","list":[{"pkg":"com.google.android.apps.maps","texts":{"android.title":"..",..},"raw":".."}]}
//	               {"ev":"inside","procs":[..],"dlt":"..","journal":"..","lines":N,"found":[{"src":"dlt APID/CTID","text":"..","n":N}]}
//	               {"ev":"stat","frames":N,"someip":N,"matched":N,"top":[["0x..",N],..],"offers":{"0x..":"ip"},"error":".."}
package main

import (
	"bufio"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"
)

// Version is the tool's version (component.json).
const Version = "0.7.0"

const maxHex = 8192

type member struct {
	last  []byte
	lastT time.Time
	n     int
}

type daemon struct {
	mu       sync.Mutex
	svcs     map[uint16]*Svc
	clients  map[*client]bool
	frames   uint64
	someip   uint64
	matched  uint64
	seen     map[uint16]uint64
	offers   map[string]string
	members  map[string]*member
	lastMsgs map[string]map[string]interface{}
	capErr   string
	info     map[string]interface{}
	sock     string
	group    int
	phoneSt  map[string]interface{}
	linkSt   map[string]interface{}
	insideEv map[string]interface{}
	in       *inside
	state    string
}

type client struct {
	c    net.Conn
	wmu  sync.Mutex
	dead bool
}

func (c *client) send(ev map[string]interface{}) {
	b, err := json.Marshal(ev)
	if err != nil {
		return
	}
	c.wmu.Lock()
	defer c.wmu.Unlock()
	if c.dead {
		return
	}
	c.c.SetWriteDeadline(time.Now().Add(2 * time.Second))
	if _, err := c.c.Write(append(b, '\n')); err != nil {
		c.dead = true
		c.c.Close()
	}
}

func (d *daemon) broadcast(ev map[string]interface{}) {
	d.mu.Lock()
	cs := make([]*client, 0, len(d.clients))
	for c := range d.clients {
		cs = append(cs, c)
	}
	d.mu.Unlock()
	for _, c := range cs {
		c.send(ev)
	}
}

func (d *daemon) hello() map[string]interface{} {
	list := []map[string]interface{}{}
	for _, s := range d.svcs {
		list = append(list, map[string]interface{}{"id": fmt.Sprintf("0x%04X", s.ID), "iface": s.Iface, "members": len(s.Members)})
	}
	sort.Slice(list, func(i, j int) bool { return list[i]["iface"].(string) < list[j]["iface"].(string) })
	return map[string]interface{}{"ev": "hello", "version": Version, "services": list, "info": d.info}
}

func (d *daemon) stat() map[string]interface{} {
	d.mu.Lock()
	defer d.mu.Unlock()
	type kv struct {
		k uint16
		v uint64
	}
	var top []kv
	for k, v := range d.seen {
		top = append(top, kv{k, v})
	}
	sort.Slice(top, func(i, j int) bool { return top[i].v > top[j].v })
	t := [][]interface{}{}
	for i := 0; i < len(top) && i < 12; i++ {
		t = append(t, []interface{}{fmt.Sprintf("0x%04X", top[i].k), top[i].v})
	}
	offers := map[string]string{}
	for k, v := range d.offers {
		offers[k] = v
	}
	return map[string]interface{}{"ev": "stat", "frames": d.frames, "someip": d.someip, "matched": d.matched, "top": t,
		"offers": offers, "error": d.capErr}
}

// handle takes one SOME/IP message: counted; the wanted services' go to the app (the same payload again within
// 2 s only counted).
func (d *daemon) handle(m Msg) {
	d.mu.Lock()
	d.someip++
	d.seen[m.Service]++
	if m.Service == 0xFFFF && m.Method == 0x8100 {
		for _, o := range parseSD(m.Payload) {
			if _, ok := d.svcs[o.Service]; ok {
				d.offers[fmt.Sprintf("0x%04X", o.Service)] = m.Src
			}
		}
		d.mu.Unlock()
		return
	}
	s, ok := d.svcs[m.Service]
	if !ok {
		d.mu.Unlock()
		return
	}
	d.matched++
	name := s.Members[m.Method]
	if name == "" {
		name = fmt.Sprintf("0x%04X", m.Method)
	}
	key := s.Short + "." + name
	mb := d.members[key]
	if mb == nil {
		mb = &member{}
		d.members[key] = mb
	}
	mb.n++
	now := time.Now()
	same := string(mb.last) == string(m.Payload) && now.Sub(mb.lastT) < 2*time.Second
	if same {
		d.mu.Unlock()
		return
	}
	mb.last, mb.lastT = m.Payload, now
	p := m.Payload
	if len(p) > maxHex {
		p = p[:maxHex]
	}
	ev := map[string]interface{}{"ev": "msg", "svc": fmt.Sprintf("0x%04X", m.Service), "short": s.Short, "member": name,
		"method": fmt.Sprintf("0x%04X", m.Method), "type": m.Type, "rc": m.RC, "proto": m.Proto, "src": m.Src, "dst": m.Dst,
		"len": len(m.Payload), "hex": hex.EncodeToString(p), "n": mb.n, "t": now.UnixNano() / 1e6}
	d.lastMsgs[key] = ev
	d.mu.Unlock()
	d.broadcast(ev)
}

func htons(v uint16) uint16 { return v<<8 | v>>8 }

// capture reads every frame on every interface (read-only) until it fails.
func (d *daemon) capture() error {
	fd, err := syscall.Socket(syscall.AF_PACKET, syscall.SOCK_RAW, int(htons(syscall.ETH_P_ALL)))
	if err != nil {
		return err
	}
	defer syscall.Close(fd)
	syscall.SetsockoptInt(fd, syscall.SOL_SOCKET, syscall.SO_RCVBUF, 8<<20)
	lo := -1
	if ifi, err := net.InterfaceByName("lo"); err == nil {
		lo = ifi.Index
	}
	st := NewStreams()
	buf := make([]byte, 262144)
	for {
		n, from, err := syscall.Recvfrom(fd, buf, 0)
		if err != nil {
			if err == syscall.EINTR {
				continue
			}
			return err
		}
		if ll, ok := from.(*syscall.SockaddrLinklayer); ok && ll.Ifindex == lo && ll.Pkttype == syscall.PACKET_OUTGOING {
			continue // the loopback's every packet comes twice
		}
		d.mu.Lock()
		d.frames++
		d.mu.Unlock()
		s, ok := parseFrame(buf[:n])
		if !ok {
			continue
		}
		for _, m := range st.Feed(s) {
			d.handle(m)
		}
	}
}

// discover: what the unit's SOME/IP set-up says about the wanted services, for the app's page (where they run).
func discover(svcs map[uint16]*Svc) map[string]interface{} {
	info := map[string]interface{}{}
	ifs := []string{}
	if list, err := net.Interfaces(); err == nil {
		for _, i := range list {
			addrs, _ := i.Addrs()
			a := []string{}
			for _, x := range addrs {
				a = append(a, x.String())
			}
			ifs = append(ifs, i.Name+" "+strings.Join(a, ","))
		}
	}
	info["ifaces"] = ifs
	var files []string
	for _, g := range []string{"/etc/vsomeip*.json", "/etc/vsomeip/*.json", "/etc/vsomeip/*/*.json", "/etc/commonapi*.ini",
		"/etc/someip*/*.json", "/opt/*/etc/vsomeip*.json", "/opt/*/etc/vsomeip/*.json"} {
		m, _ := filepath.Glob(g)
		files = append(files, m...)
	}
	hits := map[string][]string{}
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil || len(b) > 4<<20 {
			continue
		}
		low := strings.ToLower(string(b))
		for id, s := range svcs {
			re := regexp.MustCompile(fmt.Sprintf(`(0x0*%x\b|"%d")`, id, id))
			if re.MatchString(low) {
				hits[s.Short] = append(hits[s.Short], filepath.Base(f))
			}
		}
	}
	info["configs"] = len(files)
	info["configHits"] = hits
	local, _ := filepath.Glob("/tmp/vsomeip*")
	info["localSockets"] = len(local)
	return info
}

func (d *daemon) serve(c *client) {
	d.mu.Lock()
	d.clients[c] = true
	lasts := []map[string]interface{}{}
	for _, m := range d.lastMsgs {
		lasts = append(lasts, m)
	}
	d.mu.Unlock()
	c.send(d.hello())
	c.send(d.stat())
	d.mu.Lock()
	ps, ls := d.phoneSt, d.linkSt
	d.mu.Unlock()
	if ps != nil {
		c.send(ps)
	}
	if ls != nil {
		c.send(ls)
	}
	d.mu.Lock()
	ie := d.insideEv
	d.mu.Unlock()
	if ie != nil {
		c.send(ie)
	}
	for _, m := range lasts {
		c.send(m)
	}
	r := bufio.NewScanner(c.c)
	for r.Scan() {
		var cmd map[string]interface{}
		if json.Unmarshal(r.Bytes(), &cmd) != nil {
			continue
		}
		if cmd["cmd"] == "rules" {
			b, _ := json.Marshal(cmd["rules"])
			r, err := parseRules(b)
			if err != nil {
				c.send(map[string]interface{}{"ev": "rules", "ok": false, "error": err.Error()})
				continue
			}
			d.in.setRules(r, "app")
			saveRules(d.state, r)
			c.send(map[string]interface{}{"ev": "rules", "ok": true, "version": r.Version})
		}
		if cmd["cmd"] == "status" {
			c.send(d.hello())
			c.send(d.stat())
		}
	}
	d.mu.Lock()
	delete(d.clients, c)
	d.mu.Unlock()
	c.c.Close()
}

func (d *daemon) listen() error {
	os.MkdirAll(filepath.Dir(d.sock), 0o755)
	os.Remove(d.sock)
	l, err := net.Listen("unix", d.sock)
	if err != nil {
		return err
	}
	os.Chown(d.sock, 0, d.group)
	os.Chmod(d.sock, 0o660)
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				time.Sleep(time.Second)
				continue
			}
			go d.serve(&client{c: c})
		}
	}()
	return nil
}

func main() {
	sock := flag.String("sock", "/run/hud-turn-d/ctl.sock", "control socket")
	group := flag.Int("group", 12202, "the apps' group, which may use the socket")
	catalog := flag.String("catalog", "/etc/oap/someip/someip-interfaces.json", "the unit's interface catalog")
	state := flag.String("state", "/var/opt/hud-turn-data", "folder for the ADB key (if DeX Drive's is not there) and the phone's address")
	noPhone := flag.Bool("no-phone", false, "do not look for the phone")
	flag.Parse()
	d := &daemon{clients: map[*client]bool{}, seen: map[uint16]uint64{}, offers: map[string]string{},
		members: map[string]*member{}, lastMsgs: map[string]map[string]interface{}{}, sock: *sock, group: *group, state: *state}
	d.in = newInside()
	d.in.fwd = func(src, text string) {
		d.broadcast(map[string]interface{}{"ev": "dlt", "src": src, "text": text, "t": time.Now().UnixNano() / 1e6})
	}
	d.in.up = newUprobes(func(name, args string) {
		d.broadcast(map[string]interface{}{"ev": "uprobe", "name": name, "text": args, "t": time.Now().UnixNano() / 1e6})
	})
	if r, src := loadRules(*state); r != nil {
		d.in.setRules(r, src)
	}
	svcs, err := LoadServices(*catalog, nil)
	if err != nil {
		fmt.Fprintln(os.Stderr, "catalog:", err)
		svcs = map[uint16]*Svc{}
	}
	d.svcs = svcs
	d.info = discover(svcs)
	if err != nil {
		d.info["catalogError"] = err.Error()
	}
	if err := d.listen(); err != nil {
		fmt.Fprintln(os.Stderr, "listen:", err)
		os.Exit(1)
	}
	fmt.Fprintf(os.Stderr, "hud-turn-d %s: %d services to catch\n", Version, len(svcs))
	go func() {
		for {
			if err := d.capture(); err != nil {
				d.mu.Lock()
				d.capErr = err.Error()
				d.mu.Unlock()
				fmt.Fprintln(os.Stderr, "capture:", err)
			}
			time.Sleep(5 * time.Second)
		}
	}()
	if !*noPhone {
		go d.phoneLoop(*state)
		go d.linkLoop(*state)
	}
	go d.insideLoop()
	for range time.Tick(5 * time.Second) {
		d.broadcast(d.stat())
	}
}
