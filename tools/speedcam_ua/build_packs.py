#!/usr/bin/env python3
"""Builds the camera packs the app ships and downloads: apps/speedcam_ua/packs/<code>.json + index.json.

    python3 tools/speedcam_ua/build_packs.py                 # everything: Ukraine + Europe + USA
    python3 tools/speedcam_ua/build_packs.py --only ua,pl    # some packs
    python3 tools/speedcam_ua/build_packs.py --offline       # Ukraine only, from data/speedcam_ua/cameras.json

Sources
    ua      the official list of the Patrol Police (data/speedcam_ua/cameras.json, tools/speedcam_ua/import_cameras.py)
    Europe  OpenStreetMap, nodes highway=speed_camera, one Overpass query per country
    USA     OpenStreetMap, one Overpass query and one pack per state (ISO 3166-2 of the state's area)
Overpass is often busy: a run reads the packs read longest ago first and stops starting queries after --minutes;
--fresh-days skips the ones read recently, so the workflow's runs on the days after finish the set.
OpenStreetMap data (c) OpenStreetMap contributors, ODbL 1.0: the packs built from it are under the ODbL too.

A pack is a JSON array: [meta, row, row, ...], row = [id, lat, lon, limit km/h or null, label, direction deg or null].
Many cameras carry no limit. In Europe the roads beside them are read too, and in the countries of ROAD_LIMITS such a
camera takes its road's limit when that is clear (road_limit()). The row then goes on: 1 if the limit is the road's else 0,
the road's bearing 0-179 (only where it is clear; not from OpenStreetMap's camera direction, which mappers use both ways).
index.json lists every pack with its count, bounding box, date and sha256, for the app's update. A pack whose
rows did not change keeps its date (no churn in git); "checked" is always today's. A failed query leaves the pack
as it was; a query that suddenly finds nothing where there were more than 20 cameras is not trusted either.

Runs every two weeks on GitHub (.github/workflows/camera-packs.yml); needs only Python 3 (no packages).
"""
import argparse, csv, datetime, hashlib, json, math, os, re, sys, time, urllib.parse, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from countries import all_packs  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
OUT = os.path.join(ROOT, 'apps', 'speedcam_ua', 'packs')
UA_JSON = os.path.join(ROOT, 'data', 'speedcam_ua', 'cameras.json')
OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter',
            'https://overpass-api.de/api/interpreter']
UA_AGENT = 'speedcam-packs/1.0'
OSM_NOTE = 'OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)'
MPH = 1.609344


# Where a camera takes its road's limit: on at least 10 cameras that carry one, the road said the same for 88 % or more
# (December 2026; left out for that: al, ad, ba, bg, cy, gr, hr, li, me, si).
ROAD_LIMITS = set('at be ch cz de dk ee es fi fr gb hu ie is it lt lu lv md mk mt nl no pl pt ro rs se sk'.split())
FAR_DEG = 0.1           # a road segment longer than this is a mapping mistake
ROAD_M = 30             # a road this near can be the camera's
SAME_M = 12             # roads this much farther than the nearest one can be the camera's as well
STRAIGHT_DEG = 25       # segments turning less than this are one course
SECTION_MIN_M = 300     # an average speed section shorter than this is left out
SECTION_NEAR_M = 40     # a section's cameras stand this near to its road
OWN_M = 50              # an official camera this near to a mapped one is the same
OTHER_M = 300           # ... and one this far from any is missing in OpenStreetMap
SLOWEST_KMH = 15        # a section's limit below this is a mapping mistake
START_M = 100           # a camera this near to a section's start is its first one


def query_country(iso):
    """A country's speed cameras, its average speed sections and the roads beside the cameras."""
    return ('[out:json][timeout:240];'
            'area["ISO3166-1"="%s"][admin_level=2][boundary=administrative]->.c;'
            'node(area.c)[highway=speed_camera]->.s;.s out qt;'
            'rel(area.c)[enforcement=average_speed]->.r;.r out geom;way(r.r);out tags;'
            'way(around.s:%d)[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street)(_link)?$"];'
            'out tags geom qt;' % (iso, ROAD_M))


def query_state(iso2):
    """The speed cameras of one US state (ISO 3166-2, e.g. US-CA)."""
    return ('[out:json][timeout:180];'
            'area["ISO3166-2"="%s"][admin_level=4][boundary=administrative]->.s;'
            'node(area.s)[highway=speed_camera];out qt;' % iso2)


KEEP_SHARE = 0.7        # a pack left with less than this share of its cameras is a partial answer rather than news
ACCEPT_FEWER = [False]
DEADLINE = [None]       # time.time() after which no new query starts (the workflow's time limit)


def overpass(q, log, fixture=None):
    if fixture is not None:
        return fixture(q)
    body = urllib.parse.urlencode({'data': q}).encode()
    last = None
    for attempt in range(3):
        if DEADLINE[0] and time.time() > DEADLINE[0]:
            raise RuntimeError('out of time')
        url = OVERPASS[attempt % len(OVERPASS)]
        try:
            req = urllib.request.Request(url, data=body, headers={'User-Agent': UA_AGENT})
            out = json.loads(urllib.request.urlopen(req, timeout=260).read().decode('utf-8'))
            # a query Overpass gave up on still answers 200, with a remark and no (or partial) elements
            if re.search(r'error|timed out|out of memory', str(out.get('remark', '')), re.I):
                raise RuntimeError('Overpass: ' + str(out['remark'])[:80])
            return out
        except Exception as e:  # noqa: BLE001 - any network / server error: try the next server, later
            last = e
            log('  %s: %s, again in %d s' % (url, e, 20 * (attempt + 1)))
            time.sleep(20 * (attempt + 1))
    raise RuntimeError('Overpass failed: %s' % last)


def limit_kmh(tags):
    m = re.match(r'^\s*(\d+(?:\.\d+)?)\s*(mph)?', tags.get('maxspeed', ''))
    if not m:
        return None
    v = float(m.group(1)) * (MPH if m.group(2) else 1)
    return round(v, 1) if m.group(2) else int(round(v))


def no_mph_sign(kmh):
    """A limit no mph sign shows (a bare "50" in OpenStreetMap, read as km/h): better none than a wrong one."""
    return kmh is not None and abs(kmh / MPH - 5 * round(kmh / MPH / 5)) > 0.3


def segment_m(lat, lon, a, b):
    """Metres from a point to the segment a-b."""
    kx, ky = 111320 * math.cos(math.radians(lat)), 111320
    ax, ay, bx, by = (a['lon'] - lon) * kx, (a['lat'] - lat) * ky, (b['lon'] - lon) * kx, (b['lat'] - lat) * ky
    dx, dy = bx - ax, by - ay
    t = max(0, min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) if dx or dy else 0
    return math.hypot(ax + t * dx, ay + t * dy)


def road_grid(elements):
    """The roads' segments by 0.001 degree cell: {(cell, cell): [(a, b, tags)]}."""
    grid = {}
    for e in elements:
        if e.get('type') != 'way':
            continue
        pts = [p for p in e.get('geometry', []) if p]
        for a, b in zip(pts, pts[1:]):
            if max(abs(a['lat'] - b['lat']), abs(a['lon'] - b['lon'])) > FAR_DEG:
                continue
            for i in range(int(min(a['lat'], b['lat']) * 1000) - 1, int(max(a['lat'], b['lat']) * 1000) + 2):
                for j in range(math.floor(min(a['lon'], b['lon']) * 1000) - 1, math.floor(max(a['lon'], b['lon']) * 1000) + 2):
                    grid.setdefault((i, j), []).append((a, b, e.get('tags', {})))
    return grid


def roads_at(grid, lat, lon):
    """The road segments a camera can belong to: [(a, b, tags)]."""
    near = [(segment_m(lat, lon, a, b), a, b, t) for a, b, t in grid.get((int(lat * 1000), math.floor(lon * 1000)), [])]
    near = [r for r in near if r[0] <= ROAD_M]
    first = min(r[0] for r in near) if near else 0
    return [r[1:] for r in near if r[0] <= first + SAME_M]


def road_course(segments):
    """The bearing, 0 to 179, of the road a camera stands at; None at a junction or a bend."""
    course = [math.degrees(math.atan2((b['lon'] - a['lon']) * math.cos(math.radians(a['lat'])), b['lat'] - a['lat'])) % 180
              for a, b, t in segments]
    if not course or any(STRAIGHT_DEG < abs(c - course[0]) < 180 - STRAIGHT_DEG for c in course):
        return None
    return round(course[0]) % 180


def road_limit(segments):
    """The limit of the road a camera stands at; None when the roads there disagree, one has no limit or it varies."""
    roads = [t for a, b, t in segments]
    if not roads or any(t.get('maxspeed:variable', 'no') != 'no' for t in roads):
        return None
    limits = {limit_kmh(t) for t in roads}
    return limits.pop() if len(limits) == 1 else None


def along(path, lat, lon):
    """The point of a path [(lat, lon)] nearest to a place: (metres away, metres along it)."""
    best, done = None, 0
    for a, b in zip(path, path[1:]):
        pa, pb = {'lat': a[0], 'lon': a[1]}, {'lat': b[0], 'lon': b[1]}
        n, d = segment_m(a[0], a[1], pb, pb), segment_m(lat, lon, pa, pb)
        s = done + min(n, math.sqrt(max(0, segment_m(lat, lon, pa, pa) ** 2 - d ** 2)))
        if best is None or d < best[0]:
            best = (d, s)
        done += n
    return best


def path_m(path):
    return sum(segment_m(a[0], a[1], {'lat': b[0], 'lon': b[1]}, {'lat': b[0], 'lon': b[1]}) for a, b in zip(path, path[1:]))


def cut(path, lo, hi):
    """The piece of a path between two distances along it."""
    out, done = [], 0
    for a, b in zip(path, path[1:]):
        n = segment_m(a[0], a[1], {'lat': b[0], 'lon': b[1]}, {'lat': b[0], 'lon': b[1]})
        f, t = max(0, (lo - done) / n if n else 0), min(1, (hi - done) / n if n else 0)
        if f < t:
            ends = [(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k) for k in (f, t)]
            out += ends[1:] if out else ends
        done += n
    return out


def thin(path, tolerance=6):
    """The path without the points that change it by less than the tolerance, metres."""
    if len(path) < 3:
        return path
    a, b = ({'lat': p[0], 'lon': p[1]} for p in (path[0], path[-1]))
    far, i = max((segment_m(p[0], p[1], a, b), i) for i, p in enumerate(path[1:-1], 1))
    return thin(path[:i + 1])[:-1] + thin(path[i:]) if far > tolerance else [path[0], path[-1]]


def joined(ways):
    """Ways that share ends, put together: the separate paths."""
    ways, out = [list(w) for w in ways if len(w) > 1], []
    while ways:
        path, i = ways.pop(0), 0
        while i < len(ways):
            w = ways[i]
            if path[0] in (w[0], w[-1]) and path[-1] not in (w[0], w[-1]):
                path.reverse()
            if path[-1] in (w[0], w[-1]):
                path += (w if w[0] == path[-1] else w[::-1])[1:]
                ways.pop(i)
                i = 0
            else:
                i += 1
        out.append(path)
    return out


def section_rows(elements, cameras):
    """The average speed sections, and a camera where one starts and none is mapped.

    A section: ['s<relation>-<n>', null, null, limit, label, null, 1 if the limit is the road's, 1 if measured only in
    the path's direction, [ids of its cameras], [lat, lon, lat, lon, ...]]. It runs between its outermost cameras, else
    from "from" to "to", else over all its road. One without a road in OpenStreetMap is left out.
    """
    tags, out, seen = {}, [], set()
    for e in elements:
        if e.get('type') == 'way':
            tags[e['id']] = e.get('tags', {})
    for e in elements:
        if e.get('type') != 'relation' or e.get('tags', {}).get('enforcement') != 'average_speed' or e['id'] in seen:
            continue
        seen.add(e['id'])
        parts = [m for m in e['members'] if m['type'] == 'way' and m['role'] in ('section', '') and m.get('geometry')]
        spots = {k: [(m['lat'], m['lon']) for m in e['members'] if m['type'] == 'node' and m['role'] == k and 'lat' in m] for k in ('from', 'to', 'device')}
        roads = [tags.get(m['ref'], {}) for m in parts]
        limits = {limit_kmh(t) for t in roads}
        said = e['tags'].get('maxspeed', '')
        if said.isdigit() and any('mph' in t.get('maxspeed', '') for t in roads):
            said += ' mph'
        own, road = limit_kmh({'maxspeed': said}), limits.pop() if len(limits) == 1 else None
        if own is not None and own < SLOWEST_KMH:
            own = None
        limit = road or own
        names = {t.get('ref') or t.get('name') for t in roads} - {None}
        label = (e['tags'].get('name') or (names.pop() if len(names) == 1 else '') or '')[:48]
        paths = joined([(p['lat'], p['lon']) for p in m['geometry'] if p] for m in parts)
        for n, path in enumerate(paths):
            on = {k: [s for d, s in (along(path, *p) for p in spots[k]) if d <= SECTION_NEAR_M] for k in spots}
            lo, hi, directed, ends_known = 0, path_m(path), 0, len(paths) == 1
            if on['from'] and on['to'] and min(on['from']) != max(on['to']):
                a, b = on['from'][0], on['to'][0]
                directed, lo, hi, ends_known = 1, min(a, b), max(a, b), True
            if len(on['device']) > 1 and max(on['device']) - min(on['device']) >= SECTION_MIN_M:
                lo, hi, ends_known = min(on['device']), max(on['device']), True
            if hi - lo < SECTION_MIN_M:
                continue
            path = [(round(p[0], 5), round(p[1], 5)) for p in thin(cut(path, lo, hi))]
            if directed and a > b:
                path.reverse()
            key = 's%d-%d' % (e['id'], n)
            cams = ['o%d' % m['ref'] for m in e['members'] if m['type'] == 'node' and m['role'] == 'device']
            from_road = 1 if limit is not None and own != limit else 0
            starts = [(path[0], path[1])] + ([] if directed else [(path[-1], path[-2])])
            for i, (p, q) in enumerate(starts if ends_known else []):
                at = {'lat': p[0], 'lon': p[1]}
                if any(abs(c[1] - p[0]) < 0.01 and segment_m(c[1], c[2], at, at) < START_M for c in cameras + out if c[1] is not None):
                    continue
                cams.append('a%d-%d-%d' % (e['id'], n, i))
                out.append([cams[-1], p[0], p[1], limit, label, None, from_road, road_course([(at, {'lat': q[0], 'lon': q[1]}, {})])])
            out.append([key, None, None, limit, label, None, from_road, directed, cams, [v for p in path for v in p]])
    return out


def direction(tags):
    m = re.match(r'^\s*(\d{1,3})\s*$', tags.get('direction', ''))
    return int(m.group(1)) % 360 if m else None


def osm_rows(elements, limits=True):
    """Overpass output (nodes, then area + ids per region) -> {region key: (region tags, [rows])}; key None: no region.
    limits: a camera without a limit takes its road's."""
    nodes, region_of, regions, cur = {}, {}, {}, None
    roads = road_grid(elements)
    for e in elements:
        if e.get('type') == 'area':
            cur = e.get('id')
            regions[cur] = e.get('tags', {})
        elif e.get('type') == 'node' and 'lat' in e:
            if cur is None:
                nodes[e['id']] = e
            else:
                region_of.setdefault(e['id'], cur)
        elif e.get('type') == 'node' and cur is not None:
            region_of.setdefault(e['id'], cur)
    out, seen = {}, set()
    for nid, e in sorted(nodes.items()):
        t = e.get('tags', {})
        if t.get('disused') == 'yes' or t.get('highway') != 'speed_camera':
            continue
        key = (round(e['lat'], 5), round(e['lon'], 5))
        if key in seen:
            continue
        seen.add(key)
        rid = region_of.get(nid)
        rt = regions.get(rid, {})
        rname = rt.get('name:en') if rt.get('ISO3166-2', '').startswith('US-') else rt.get('name') or rt.get('name:en')
        what = t.get('name') or t.get('ref') or ''
        label = ' · '.join(x for x in (what, rname) if x)[:48] or 'OSM %d' % nid
        row = ['o%d' % nid, round(e['lat'], 6), round(e['lon'], 6), limit_kmh(t), label, direction(t)]
        beside = roads_at(roads, e['lat'], e['lon'])
        course = road_course(beside)
        from_road = limits and 'maxspeed' not in t and road_limit(beside) is not None
        if from_road:
            row[3] = road_limit(beside)
        if from_road or course is not None:
            row += [1 if from_road else 0] + ([] if course is None else [course])
        out.setdefault(rid, (rt, []))[1].append(row)
    return out


def ua_rows():
    src = json.load(open(UA_JSON, encoding='utf-8'))
    rows = []
    for c in src['cameras']:
        label = ('%s, км %s' % (c['road'], c['km'])) if c.get('road') else '%s, %s' % (re.sub(r'^м\.\s*', '', c['region']), c['place'])
        rows.append(['u%d' % c['id'], c['lat'], c['lon'], c['limit'], label, None])
    return rows, src['meta']


def bbox(rows):
    if not rows:
        return None
    return [min(r[1] for r in rows), min(r[2] for r in rows), max(r[1] for r in rows), max(r[2] for r in rows)]


FR_DATASET = 'https://www.data.gouv.fr/api/1/datasets/liste-des-radars-fixes-en-france/'
FR_CSV = os.path.join(os.path.dirname(UA_JSON), 'fr_radars.csv')
FR_SOURCE = "Ministère de l'Intérieur, Liste des radars fixes en France (data.gouv.fr)"

SMALL = {'ad', 'mc', 'sm', 'li', 'mt', 'xk', 'is', 'me', 'ba', 'al', 'md', 'mk', 'cy', 'lu'}


def fr_official(log, offline=False):
    """France's own list of fixed cameras (Ministry of the Interior, Licence Ouverte 2.0), the last copy when the site does not answer."""
    if not offline:
        try:
            get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': UA_AGENT}), timeout=60).read()
            files = [r for r in json.loads(get(FR_DATASET).decode('utf-8'))['resources'] if r['format'] == 'csv']
            text = get(max(files, key=lambda r: r['last_modified'])['url']).decode('cp1252').replace('\r\n', '\n')
            if len(fr_cameras(text)) < 1000:
                raise ValueError('too few cameras')
            with open(FR_CSV, 'w', encoding='utf-8', newline='\n') as f:
                f.write(text)
        except Exception as e:  # noqa: BLE001
            log('  fr: the official list: %s, the last copy used' % e)
    return fr_cameras(open(FR_CSV, encoding='utf-8').read())


def fr_cameras(text):
    """[(number, lat, lon, limit or None)] of the speed cameras in European France. ETD: the limit given is often the lorries'."""
    out = []
    for r in csv.DictReader(text.splitlines(), delimiter=';'):
        r = {k.strip(): v for k, v in r.items()}
        kind, lat, lon = r['Type de radar'], float(r['Latitude']), float(r['Longitude'])
        if kind in ('ETFR', 'ETPN') or not (41 < lat < 51.5 and -6 < lon < 10):
            continue
        out.append((r['Numéro de radar'], lat, lon, int(r['VMA']) if r['VMA'].isdigit() and kind != 'ETD' else None))
    return out


def add_official(rows, cameras):
    """The official cameras OpenStreetMap lacks, and their limit where it has none: how many of each."""
    grid, added, filled = {}, 0, 0
    for r in rows:
        grid.setdefault((int(r[1] * 50), int(r[2] * 50)), []).append(r)
    for number, lat, lon, limit in cameras:
        at = {'lat': lat, 'lon': lon}
        near = [(segment_m(r[1], r[2], at, at), i, r) for i, r in enumerate(
            r for a in (-1, 0, 1) for b in (-1, 0, 1) for r in grid.get((int(lat * 50) + a, int(lon * 50) + b), []))]
        near = sorted(near)[:1]
        if not near or near[0][0] >= OTHER_M:
            rows.append(['f' + number, round(lat, 6), round(lon, 6), limit, '', None])
            added += 1
        elif near[0][0] < OWN_M and limit and (near[0][2][3] is None or near[0][2][6:7] == [1]):
            near[0][2][3] = limit
            if len(near[0][2]) > 6:
                near[0][2][6] = 0
            filled += 1
    return added, filled


def write_pack(p, rows, source, license_, today, log, fetched=None):
    path = os.path.join(OUT, p['code'] + '.json')
    old = None
    try:
        old = json.load(open(path, encoding='utf-8'))
    except (OSError, ValueError):
        pass
    old_rows = old[1:] if old else None
    if p['units'] == 'mph':
        rows = [r[:3] + [None] + r[4:] if no_mph_sign(r[3]) else r for r in rows]
    rows = sorted(rows, key=lambda r: r[0])
    cameras = [r for r in rows if r[1] is not None]
    had = len([r for r in old_rows or [] if r[1] is not None])
    if had > 20 and len(cameras) < KEEP_SHARE * had and not ACCEPT_FEWER[0]:
        log('::warning::%s: %d cameras where there were %d, the old pack kept (right? run with --accept-fewer)' % (p['code'], len(cameras), had))
        return None
    updated = old[0].get('updated') if old_rows is not None and old_rows == rows else today
    meta = dict(p, source=source, license=license_, updated=updated, count=len(cameras), bbox=bbox(cameras))
    if fetched:
        meta['fetched'] = fetched
    if old and old[0] == meta and old_rows == rows:
        return meta
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write('[' + json.dumps(meta, ensure_ascii=False, sort_keys=True))
        for r in rows:
            f.write(',\n' + json.dumps(r, ensure_ascii=False))
        f.write(']\n')
    return meta


def write_index(today):
    packs = {}
    for p in all_packs():
        path = os.path.join(OUT, p['code'] + '.json')
        if not os.path.isfile(path):
            continue
        raw = open(path, 'rb').read()
        meta = json.loads(raw.decode('utf-8'))[0]
        packs[p['code']] = {k: meta.get(k) for k in ('iso', 'name', 'en', 'uk', 'group', 'units', 'legal', 'count', 'bbox', 'updated', 'fetched', 'source')}
        packs[p['code']].update(sha256=hashlib.sha256(raw).hexdigest(), bytes=len(raw))
    index = {'schema': 1, 'checked': today, 'packs': packs}
    with open(os.path.join(OUT, 'index.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(index, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write('\n')
    return index


def fetched_on(code):
    """The date a pack was last read from OpenStreetMap ('' if never)."""
    try:
        return json.load(open(os.path.join(OUT, code + '.json'), encoding='utf-8'))[0].get('fetched') or ''
    except (OSError, ValueError, IndexError):
        return ''


def build(only=None, offline=False, fixture=None, log=print, today=None, pause=5, fresh_days=0):
    """Ukraine, then the OpenStreetMap packs, the longest-unread first; a pack read less than fresh_days ago is
    skipped (the workflow runs on several days in a row and goes on where the last run stopped)."""
    today = today or datetime.date.today().isoformat()
    os.makedirs(OUT, exist_ok=True)
    packs = [p for p in all_packs() if not only or p['code'] in only or (p['group'] == 'us' and 'us' in only)]
    failed = []
    if any(p['code'] == 'ua' for p in packs):
        rows, meta = ua_rows()
        write_pack(next(p for p in packs if p['code'] == 'ua'), rows, meta['source'], 'official list of the National Police of Ukraine', meta['fetched'], log)
        log('ua: %d cameras (patrolpolice.gov.ua, %s)' % (len(rows), meta['fetched']))
    if offline:
        return write_index(today), failed
    limit = (datetime.date.fromisoformat(today) - datetime.timedelta(days=fresh_days)).isoformat() if fresh_days else None
    osm = [p for p in packs if p['group'] in ('eu', 'us')]
    osm.sort(key=lambda p: fetched_on(p['code']))
    for p in osm:
        if limit and fetched_on(p['code']) > limit:
            continue
        try:
            q = query_state(p['iso']) if p['group'] == 'us' else query_country(p['iso'])
            elements = overpass(q, log, fixture).get('elements', [])
            got = osm_rows(elements, p['code'] in ROAD_LIMITS)
            rows = [r for k in got for r in got[k][1]]
            if not rows and p['code'] not in SMALL and p['group'] == 'eu':
                raise RuntimeError('no cameras at all: not trusted')
            source, license_ = 'OpenStreetMap (Overpass)', OSM_NOTE
            if p['code'] == 'fr':
                log('fr: %d cameras added from the official list, %d limits' % add_official(rows, fr_official(log, fixture is not None)))
                source, license_ = source + '; ' + FR_SOURCE, license_ + '; Licence Ouverte 2.0'
            rows += section_rows(elements, rows)
            name = p['en'] if p['group'] == 'us' else p['name']
            for r in rows:
                if not r[4] or r[4].startswith('OSM '):
                    r[4] = name
                elif p['group'] == 'us' and name not in r[4]:
                    r[4] = (r[4] + ' · ' + name)[:48]
            if write_pack(p, rows, source, license_, today, log, fetched=today):
                log('%s: %d cameras' % (p['code'], len(rows)))
            else:
                failed.append(p['code'])
        except Exception as e:  # noqa: BLE001
            failed.append(p['code'])
            log('%s: FAILED %s (pack kept)' % (p['code'], e))
        time.sleep(pause)
    return write_index(today), failed


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--only', help='comma-separated pack codes (us = every state)')
    ap.add_argument('--offline', action='store_true', help='Ukraine only, no network')
    ap.add_argument('--minutes', type=float, default=0, help='start no new query after this many minutes (0: no limit)')
    ap.add_argument('--fresh-days', type=int, default=0, help='skip packs read from OpenStreetMap fewer days ago than this')
    ap.add_argument('--accept-fewer', action='store_true', help='take packs that lost more than 30%% of their cameras')
    a = ap.parse_args()
    ACCEPT_FEWER[0] = a.accept_fewer
    if a.minutes:
        DEADLINE[0] = time.time() + a.minutes * 60
    index, failed = build(set(a.only.split(',')) if a.only else None, a.offline, fresh_days=a.fresh_days)
    print('index: %d packs, %d cameras; failed: %s' % (len(index['packs']), sum(p['count'] or 0 for p in index['packs'].values()), ', '.join(failed) or 'none'))
    # some packs failing is normal for a busy Overpass (they are kept, the next run tries them first)


if __name__ == '__main__':
    main()
