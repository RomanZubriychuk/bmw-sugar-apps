#!/usr/bin/env python3
"""Road tiles for HUD Turn from OpenStreetMap: one file per 1 x 1 degree cell, read in the car by apps/hud_turn/roads.js.

    python3 tools/hud_turn/build_roads.py ukraine-latest.osm.pbf out/        # any file pyosmium reads (.pbf, .osm)
    python3 tools/hud_turn/build_roads.py --bbox 44,22,53,41 in.pbf out/      # only cells inside lat0,lon0,lat1,lon1

What is kept: ways with highway = motorway ... residential, living_street, the *_link roads, unclassified and
service roads named or tagged as a roundabout (the rest of service roads, tracks, paths are left out), with their
name, class, oneway and junction=roundabout. In the GitHub workflow the extract is filtered by osmium-tool first.

A cell file `r<lat>_<lon>.bin` (lat, lon: its south-west corner, whole degrees; e.g. r49_24.bin), little-endian:

    'HTR1' | u16 version 1 | i16 lat0 | i16 lon0 | u16 grid (G) | u32 names offset | u32 names length (deflated)
    G*G x (u32 offset, u32 length): each sub-tile (1/G degree square, row by row from the south-west), deflated:
        u32 ways | per way: u32 id (low 32 bits of the OSM id) | u8 class | u8 flags | u32 name (0xffffffff none)
                        | u16 points | points: u32 x, u32 y (1e-6 degree from the cell's corner: x east, y north)
    names: UTF-8, deflated, one per line, the way's name index is its line

A way goes into every sub-tile its bounding box touches (whole), so a reader dedupes by id. Two ways meet where they
share a point: the same OSM node has the same coordinates in both.
flags: 1 oneway (as drawn), 2 oneway against the drawing (oneway=-1), 4 roundabout, 8 a link road.
Classes: 1 motorway, 2 trunk, 3 primary, 4 secondary, 5 tertiary, 6 unclassified, 7 residential, 8 living street,
9 service. index.json beside the cells: {cells: {"49_24": {file, size, sha256, ways}}, built, source}.
(c) OpenStreetMap contributors, ODbL 1.0: the tiles are a derived database under the same licence.
"""
import hashlib, json, math, os, struct, sys, time, zlib

CLASS = {'motorway': 1, 'trunk': 2, 'primary': 3, 'secondary': 4, 'tertiary': 5, 'unclassified': 6,
         'residential': 7, 'living_street': 8, 'service': 9}
GRID = 20
VERSION = 1


def classify(tags):
    hw = tags.get('highway')
    if not hw:
        return None
    link = hw.endswith('_link')
    base = hw[:-5] if link else hw
    c = CLASS.get(base)
    if c is None:
        return None
    if c == 9 and not (tags.get('name') or tags.get('junction') in ('roundabout', 'circular')):
        return None
    if tags.get('area') == 'yes' or tags.get('access') in ('private', 'no'):
        return None
    flags = 0
    ow = tags.get('oneway')
    rb = tags.get('junction') in ('roundabout', 'circular')
    if ow in ('yes', 'true', '1') or (rb and ow != 'no') or (c == 1 and ow != 'no'):
        flags |= 1
    elif ow == '-1':
        flags |= 2
    if rb:
        flags |= 4
    if link:
        flags |= 8
    return c, flags


class Cells:
    def __init__(self, bbox):
        self.bbox = bbox
        self.cells = {}         # (lat0, lon0) -> {'tiles': {(r, c): [way bytes]}, 'ways': n}
        self.names = {}         # (lat0, lon0) -> {name: index}

    def add(self, wid, cls, flags, name, pts):
        lats = [p[0] for p in pts]
        lons = [p[1] for p in pts]
        if self.bbox and (max(lats) < self.bbox[0] or min(lats) > self.bbox[2] or max(lons) < self.bbox[1] or min(lons) > self.bbox[3]):
            return
        done = set()
        for la in range(math.floor(min(lats)), math.floor(max(lats)) + 1):
            for lo in range(math.floor(min(lons)), math.floor(max(lons)) + 1):
                key = (la, lo)
                if key in done:
                    continue
                done.add(key)
                cell = self.cells.setdefault(key, {'tiles': {}, 'ways': 0})
                names = self.names.setdefault(key, {})
                ni = 0xFFFFFFFF
                if name:
                    ni = names.setdefault(name, len(names))
                # whole way, coordinates from this cell's corner (may run past it: u32 with an offset of 1 degree)
                xs = [int(round((p[1] - lo + 1) * 1e6)) for p in pts]
                ys = [int(round((p[0] - la + 1) * 1e6)) for p in pts]
                if min(xs) < 0 or min(ys) < 0 or max(xs) >= 2 ** 32 or max(ys) >= 2 ** 32:
                    continue
                body = struct.pack('<IBBIH', wid & 0xFFFFFFFF, cls, flags, ni, len(pts)) + b''.join(struct.pack('<II', x, y) for x, y in zip(xs, ys))
                r0 = max(0, int(math.floor((min(lats) - la) * GRID)))
                r1 = min(GRID - 1, int(math.floor((max(lats) - la) * GRID)))
                c0 = max(0, int(math.floor((min(lons) - lo) * GRID)))
                c1 = min(GRID - 1, int(math.floor((max(lons) - lo) * GRID)))
                if r1 < 0 or c1 < 0 or r0 >= GRID or c0 >= GRID:
                    continue
                for r in range(r0, r1 + 1):
                    for c in range(c0, c1 + 1):
                        cell['tiles'].setdefault((r, c), []).append(body)
                cell['ways'] += 1

    def write(self, out):
        os.makedirs(out, exist_ok=True)
        index = {}
        for (la, lo), cell in sorted(self.cells.items()):
            names = sorted(self.names[(la, lo)].items(), key=lambda kv: kv[1])
            nblob = zlib.compress('\n'.join(n.replace('\n', ' ') for n, _ in names).encode('utf-8'), 9)
            head_len = 4 + 2 + 2 + 2 + 2 + 4 + 4
            idx_len = GRID * GRID * 8
            blobs, offs, pos = [], [], head_len + idx_len
            for r in range(GRID):
                for c in range(GRID):
                    ways = cell['tiles'].get((r, c))
                    if not ways:
                        offs.append((0, 0))
                        continue
                    b = zlib.compress(struct.pack('<I', len(ways)) + b''.join(ways), 9)
                    offs.append((pos, len(b)))
                    blobs.append(b)
                    pos += len(b)
            head = b'HTR1' + struct.pack('<HhhHII', VERSION, la, lo, GRID, pos, len(nblob))
            data = head + b''.join(struct.pack('<II', o, l) for o, l in offs) + b''.join(blobs) + nblob
            name = 'r%d_%d.bin' % (la, lo)
            with open(os.path.join(out, name), 'wb') as f:
                f.write(data)
            index['%d_%d' % (la, lo)] = {'file': name, 'size': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'ways': cell['ways']}
        with open(os.path.join(out, 'index.json'), 'w') as f:
            json.dump({'version': VERSION, 'built': time.strftime('%Y-%m-%d', time.gmtime()), 'grid': GRID,
                       'source': '(c) OpenStreetMap contributors, ODbL 1.0', 'cells': index}, f, indent=1, sort_keys=True)
        return index


def build(src, out, bbox=None):
    import osmium

    cells = Cells(bbox)

    class H(osmium.SimpleHandler):
        def way(self, w):
            tags = {t.k: t.v for t in w.tags}
            k = classify(tags)
            if not k:
                return
            try:
                pts = [(n.lat, n.lon) for n in w.nodes]
            except osmium.InvalidLocationError:
                return
            if len(pts) < 2 or len(pts) > 65535:
                return
            cells.add(w.id, k[0], k[1], tags.get('name') or tags.get('ref') or '', pts)

    H().apply_file(src, locations=True, idx='flex_mem')
    return cells.write(out)


def main():
    args = sys.argv[1:]
    bbox = None
    if args and args[0] == '--bbox':
        bbox = [float(x) for x in args[1].split(',')]
        args = args[2:]
    if len(args) != 2:
        sys.exit(__doc__)
    t0 = time.time()
    index = build(args[0], args[1], bbox)
    print('%d cells, %d ways, %.1f MB in %.0f s' % (len(index), sum(c['ways'] for c in index.values()),
                                                     sum(c['size'] for c in index.values()) / 1e6, time.time() - t0))


if __name__ == '__main__':
    main()
