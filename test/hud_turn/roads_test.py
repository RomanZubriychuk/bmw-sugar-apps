#!/usr/bin/env python3
"""HUD Turn road tiles: a made-up map built by tools/hud_turn/build_roads.py, then read by apps/hud_turn/roads.js
(test/hud_turn/roads_check.js). Needs pyosmium (pip install osmium).  python3 test/hud_turn/roads_test.py"""
import json, math, os, subprocess, sys, tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
sys.path.insert(0, os.path.join(ROOT, 'tools', 'hud_turn'))
import build_roads  # noqa: E402

LAT0, LON0 = 49.5, 24.5            # a made-up junction in a field
KY = 111195.0
KX = KY * math.cos(math.radians(LAT0))


def ll(x, y):
    """metres east / north of the junction -> lat, lon"""
    return LAT0 + y / KY, LON0 + x / KX


def fixture():
    nodes, ways = {}, []
    nid = [0]

    def node(x, y):
        nid[0] += 1
        nodes[nid[0]] = ll(x, y)
        return nid[0]

    def polar(cx, cy, r, deg):
        return cx + r * math.sin(math.radians(deg)), cy + r * math.cos(math.radians(deg))

    J = node(0, 0)
    # the main road: from 600 m south, through J, on to the roundabout's south point 400 m north
    s = [node(0, -600), node(0, -300), node(0, -100)]
    rc = (0, 420)
    R = 20
    ring_deg = list(range(180, 180 - 360, -15))     # from the south point anticlockwise seen from above
    ring = [node(*polar(rc[0], rc[1], R, d)) for d in ring_deg]
    north_main = [node(0, 150), node(0, 300), ring[0]]
    ways.append((1, s + [J] + north_main, {'highway': 'primary', 'name': 'Main St'}))
    # east: a street at 70 degrees right of north, west: at 100 degrees left
    ways.append((2, [J, node(*polar(0, 0, 60, 70)), node(*polar(0, 0, 160, 70))], {'highway': 'residential', 'name': 'East Ln'}))
    ways.append((3, [J, node(*polar(0, 0, 60, -100)), node(*polar(0, 0, 150, -100))], {'highway': 'residential', 'name': 'West Ln'}))
    # the roundabout, one way anticlockwise, closed
    ways.append((4, ring + [ring[0]], {'highway': 'secondary', 'junction': 'roundabout'}))
    # exits at ring bearings 100 (east-ish), 30 (north-east), -10 (north), -90 (west): angles around the centre
    for wid, deg in ((5, 100), (6, 30), (7, -15), (8, -90)):
        k = min(range(len(ring_deg)), key=lambda i: abs(((ring_deg[i] - deg + 180) % 360) - 180))
        out = [ring[k], node(*polar(rc[0], rc[1], R + 40, ring_deg[k])), node(*polar(rc[0], rc[1], R + 120, ring_deg[k]))]
        ways.append((wid, out, {'highway': 'tertiary', 'name': 'Exit %d' % wid}))
    # a curvy road 1.5 km west: north, a bend of 60 degrees right (radius 150 m), 200 m on to Side St (crossing at
    # right angles: K), 150 m more to its end, where only Stub Rd goes on, 90 degrees right (a T: the road ahead stops)
    cs = [node(-1500, -600), node(-1500, -400)]
    for d in range(10, 61, 10):
        cs.append(node(-1350 - 150 * math.cos(math.radians(d)), -400 + 150 * math.sin(math.radians(d))))
    kx, ky = -1425 + 200 * math.sin(math.radians(60)), -400 + 150 * math.sin(math.radians(60)) + 200 * math.cos(math.radians(60))
    K = node(kx, ky)
    ex, ey = kx + 150 * math.sin(math.radians(60)), ky + 150 * math.cos(math.radians(60))
    E = node(ex, ey)
    ways.append((11, cs + [K, E], {'highway': 'secondary', 'name': 'Curvy Rd'}))
    ways.append((12, [node(*polar(kx, ky, 150, -30)), K, node(*polar(kx, ky, 150, 150))], {'highway': 'residential', 'name': 'Side St'}))
    ways.append((13, [E, node(*polar(ex, ey, 100, 150))], {'highway': 'residential', 'name': 'Stub Rd'}))
    # decoys: a footpath and a private road (left out)
    ways.append((9, [node(-50, -50), node(50, -50)], {'highway': 'footway'}))
    ways.append((10, [node(-50, 50), node(50, 60)], {'highway': 'service', 'access': 'private', 'name': 'Private'}))
    xml = ['<?xml version="1.0"?>', '<osm version="0.6">']
    for i, (la, lo) in nodes.items():
        xml.append('<node id="%d" lat="%.7f" lon="%.7f" version="1"/>' % (i, la, lo))
    for wid, nds, tags in ways:
        xml.append('<way id="%d" version="1">' % wid + ''.join('<nd ref="%d"/>' % n for n in nds)
                   + ''.join('<tag k="%s" v="%s"/>' % kv for kv in tags.items()) + '</way>')
    xml.append('</osm>')
    return '\n'.join(xml)


def main():
    tmp = tempfile.mkdtemp(prefix='hud-roads-')
    src = os.path.join(tmp, 'fixture.osm')
    open(src, 'w').write(fixture())
    out = os.path.join(tmp, 'roads')
    index = build_roads.build(src, out)
    n = 0
    assert list(index) == ['49_24'], index
    assert index['49_24']['ways'] == 11, index       # the footway and the private road left out
    n += 2
    idx = json.load(open(os.path.join(out, 'index.json')))
    assert idx['cells']['49_24']['sha256'] and 'OpenStreetMap' in idx['source']
    n += 1
    r = subprocess.run(['node', os.path.join(ROOT, 'test', 'hud_turn', 'roads_check.js'), out, str(LAT0), str(LON0)], capture_output=True, text=True)
    print(r.stdout.strip())
    if r.returncode:
        print(r.stderr)
        sys.exit(1)
    # the same map built into the app (tools/hud_turn/build_roads_pack.py): read with no downloaded cells
    pack = os.path.join(tmp, 'roads_builtin.pack')
    b = subprocess.run([sys.executable, os.path.join(ROOT, 'tools', 'hud_turn', 'build_roads_pack.py'), '--from', out, '--bbox', '49,24,49,24',
                        '--name', 'Test', '--out', pack], capture_output=True, text=True)
    assert b.returncode == 0 and os.path.exists(pack), b.stderr
    n += 1
    empty = os.path.join(tmp, 'none')
    os.makedirs(empty)
    r = subprocess.run(['node', os.path.join(ROOT, 'test', 'hud_turn', 'roads_check.js'), empty, str(LAT0), str(LON0), pack], capture_output=True, text=True)
    print(r.stdout.strip())
    if r.returncode:
        print(r.stderr)
        sys.exit(1)
    print('roads_test: %d checks passed (and roads_check.js, from the files and from the built-in pack)' % n)


if __name__ == '__main__':
    main()
