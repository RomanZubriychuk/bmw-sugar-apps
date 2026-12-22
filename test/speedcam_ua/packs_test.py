#!/usr/bin/env python3
"""tools/speedcam_ua/build_packs.py with a made-up Overpass: python3 test/speedcam_ua/packs_test.py"""
import json, os, shutil, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'tools', 'speedcam_ua'))
import build_packs as bp  # noqa: E402
import release_index  # noqa: E402

n = 0


def ok(c, m):
    global n
    if not c:
        print('FAIL ' + m)
        sys.exit(1)
    n += 1
    print('ok   ' + m)


def fake(q):
    if '"ISO3166-1"="PL"' in q:
        return {'elements': [
            {'type': 'node', 'id': 11, 'lat': 52.2297, 'lon': 21.0122, 'tags': {'highway': 'speed_camera', 'maxspeed': '50'}},
            {'type': 'node', 'id': 12, 'lat': 50.0647, 'lon': 19.945, 'tags': {'highway': 'speed_camera', 'ref': 'A4', 'direction': '275'}},
            {'type': 'node', 'id': 13, 'lat': 50.0647, 'lon': 19.945, 'tags': {'highway': 'speed_camera'}},           # same place: dropped
            {'type': 'node', 'id': 14, 'lat': 51.0, 'lon': 17.0, 'tags': {'highway': 'speed_camera', 'disused': 'yes'}},
        ]}
    if '"ISO3166-2"="US-CA"' in q:
        return {'elements': [{'type': 'node', 'id': 21, 'lat': 34.05, 'lon': -118.24, 'tags': {'highway': 'speed_camera', 'maxspeed': '35 mph'}}]}
    if '"ISO3166-2"="US-NY"' in q:
        return {'elements': [{'type': 'node', 'id': 22, 'lat': 40.71, 'lon': -74.0, 'tags': {'highway': 'speed_camera', 'maxspeed': '25 mph', 'name': 'Broadway'}}]}
    if '"ISO3166-1"="DE"' in q:
        raise RuntimeError('Overpass busy')
    if '"ISO3166-1"="IT"' in q:
        return {'remark': 'runtime error: Query timed out in "query" at line 1 after 240 seconds.', 'elements': []}
    return {'elements': []}


def cam(i, lat, lon, **tags):
    return {'type': 'node', 'id': i, 'lat': lat, 'lon': lon, 'tags': dict(tags, highway='speed_camera')}


def road(i, lat, **tags):
    # an east-west road along this latitude; 0.0001 degrees of latitude = 11 m
    return {'type': 'way', 'id': i, 'tags': tags, 'geometry': [{'lat': lat, 'lon': -1.51}, {'lat': lat, 'lon': -1.49}]}


def fake_gb(q):
    ok('way(around.s:30)' in q, 'gb: the roads beside the cameras are asked for')
    return {'elements': [
        cam(31, 52.9, -1.5), cam(32, 52.9, -1.501, maxspeed='30 mph'), road(1, 52.9, maxspeed='40 mph'),
        cam(38, 52.9, -1.502, maxspeed='Variable'), cam(33, 52.91, -1.5), road(2, 52.91, maxspeed='30 mph'), road(3, 52.91005, maxspeed='50 mph'),
        cam(34, 52.92, -1.5), road(4, 52.92),
        cam(35, 52.93, -1.5), road(5, 52.93, maxspeed='70 mph', **{'maxspeed:variable': 'yes'}),
        cam(39, 52.96, -1.5), road(9, 52.96, maxspeed='30 mph'), {'type': 'way', 'id': 10, 'tags': {'maxspeed': '30 mph'}, 'geometry': [{'lat': 52.95, 'lon': -1.5}, {'lat': 52.97, 'lon': -1.5}]},
        cam(36, 52.94, -1.5), road(6, 52.9405, maxspeed='30 mph'),
        cam(37, 52.95, -1.5), road(7, 52.95, maxspeed='30 mph'), road(8, 52.9502, maxspeed='60 mph'),
    ]}


tmp = tempfile.mkdtemp()
bp.OUT = tmp
logs = []
index, failed = bp.build({'ua', 'pl', 'de', 'us'}, fixture=fake, log=logs.append, today='2026-12-01', pause=0)
pl = json.load(open(os.path.join(tmp, 'pl.json'), encoding='utf-8'))
ok(pl[0]['code'] == 'pl' and pl[0]['count'] == 2 and pl[0]['legal'] == 'ok' and 'ODbL' in pl[0]['license'], 'pl pack: 2 cameras (a duplicate and a disused one dropped), ODbL')
row = {r[0]: r for r in pl[1:]}
ok(row['o11'][3] == 50 and row['o11'][4] == 'Polska' and row['o12'][4] == 'A4' and row['o12'][5] == 275 and pl[0]['fetched'] == '2026-12-01',
   'pl rows: limit, label (the name or ref, else the country), direction; the date it was read')
ca = json.load(open(os.path.join(tmp, 'us-ca.json'), encoding='utf-8'))
ok(ca[0]['units'] == 'mph' and ca[1][3] == 56.3 and ca[1][4] == 'California', 'us-ca: 35 mph kept as 56.3 km/h, state as label')
ok(bp.no_mph_sign(50) and bp.no_mph_sign(30) and not any(bp.no_mph_sign(round(k * 1.609344, 1)) for k in range(5, 85, 5)) and not bp.no_mph_sign(None), 'a limit no mph sign shows is told apart')
ok(failed == ['de'] and not os.path.exists(os.path.join(tmp, 'de.json')), 'a failed country is reported and no pack is written')
ua = json.load(open(os.path.join(tmp, 'ua.json'), encoding='utf-8'))
ok(ua[0]['count'] > 400 and ua[1][0].startswith('u'), 'ua pack from the police list (%d)' % ua[0]['count'])
ny = json.load(open(os.path.join(tmp, 'us-ny.json'), encoding='utf-8'))
ok(ny[1][4] == 'Broadway · New York', 'us-ny: the name and the state as label')
ok(index['packs']['pl']['sha256'] and index['packs']['us-ny']['count'] == 1 and index['checked'] == '2026-12-01', 'index: sha256, counts, checked')

# the next month, nothing changed: dates stay, only "checked" moves; a country that finds nothing keeps its cameras
before = json.load(open(os.path.join(tmp, 'pl.json'), encoding='utf-8'))
index2, _ = bp.build({'pl'}, fixture=fake, log=logs.append, today='2027-01-01', pause=0)
after = json.load(open(os.path.join(tmp, 'pl.json'), encoding='utf-8'))
ok(after[1:] == before[1:] and index2['packs']['pl']['updated'] == '2026-12-01' and after[0]['fetched'] == '2027-01-01' and index2['checked'] == '2027-01-01',
   'unchanged cameras: same rows, same date; only the read date and "checked" move')
calls = []
bp.build({'pl', 'us'}, fixture=lambda q: calls.append(q) or fake(q), log=logs.append, today='2027-01-05', pause=0, fresh_days=20)
ok(not any('"PL"' in q for q in calls) and any('US-CA' in q for q in calls), 'fresh-days: a pack read 4 days ago is skipped, the rest are read')
fake_pl_empty = lambda q: {'elements': []} if '"PL"' in q else fake(q)  # noqa: E731
big = [pl[0]] + [['o%d' % i, 50 + i / 1000, 20, None, 'x', None] for i in range(30)]
json.dump(big, open(os.path.join(tmp, 'pl.json'), 'w'))
bp.build({'pl'}, fixture=fake_pl_empty, log=logs.append, today='2027-02-01', pause=0)
ok(len(json.load(open(os.path.join(tmp, 'pl.json')))) == 31, 'a query that suddenly finds nothing does not wipe 30 cameras')
few = lambda q: {'elements': [{'type': 'node', 'id': i, 'lat': 50 + i / 1000, 'lon': 20, 'tags': {'highway': 'speed_camera'}} for i in range(20)]}  # noqa: E731
_, fewer = bp.build({'pl'}, fixture=few, log=logs.append, today='2027-02-01', pause=0)
ok(fewer == ['pl'] and len(json.load(open(os.path.join(tmp, 'pl.json')))) == 31 and any('::warning::pl: 20 cameras where there were 30' in x for x in logs), 'a third of the cameras gone: the old pack kept, with a warning')
bp.ACCEPT_FEWER[0] = True
bp.build({'pl'}, fixture=few, log=logs.append, today='2027-02-01', pause=0)
bp.ACCEPT_FEWER[0] = False
ok(json.load(open(os.path.join(tmp, 'pl.json')))[0]['count'] == 20, '--accept-fewer takes it')
release_index.main('c' * 40, os.path.join(tmp, 'release.json'))
rel = json.load(open(os.path.join(tmp, 'release.json'), encoding='utf-8'))
ok(rel.pop('commit') == 'c' * 40 and rel == json.load(open(release_index.INDEX, encoding='utf-8')), 'the released index: the same, with its commit')
# a 200 answer with a "timed out" remark is a failure, not an empty country
import urllib.request as ur  # noqa: E402
class Resp:  # noqa: E302
    def read(self):
        return json.dumps(fake('"ISO3166-1"="IT"')).encode()
orig = ur.urlopen
ur.urlopen = lambda *a, **k: Resp()
bp.time.sleep = lambda s: None
try:
    bp.overpass(bp.query_country('IT'), logs.append)
    ok(False, 'remark')
except RuntimeError as e:
    ok('Overpass failed' in str(e), 'an Overpass "timed out" remark counts as a failure')
ur.urlopen = orig
bp.build({'gb'}, fixture=fake_gb, log=logs.append, today='2026-12-22', pause=0)
gb = {r[0]: r for r in json.load(open(os.path.join(tmp, 'gb.json'), encoding='utf-8'))[1:]}
ok(gb['o31'][3] == 64.4 and gb['o31'][6] == 1 and gb['o31'][7] == 90, 'road limit: a camera without one takes its road\'s, and says so; the road\'s bearing')
ok(gb['o32'][3] == 48.3 and gb['o32'][6] == 0, 'road limit: the camera\'s own limit wins')
ok(all(gb[k][3] is None and gb[k][6:7] != [1] for k in ('o33', 'o34', 'o35', 'o36', 'o38')),
   'road limit: none when the camera says "Variable", the roads disagree, the road has none, it varies or it is too far')
ok(gb['o37'][3] == 48.3, 'road limit: the nearest road wins over one clearly farther')
ok(gb['o39'][3] == 48.3 and len(gb['o39']) == 7 and len(gb['o36']) == 6, 'road course: none at a junction or away from a road')

# France: the official list adds what the map lacks and the limits it has not
FR = '''Numéro de radar;Type de radar;Date de mise en service;VMA ;Latitude; Longitude
1;ETT;x;80;+48.0;+2.0
2;ETD;x;80;+48.1;+2.0
3;ETFR;x;50;+48.2;+2.0
4;ETT;x;NA;+48.3;+2.0
5;ETT;x;90;-21.1;+55.5
6;ETT;x;70;+48.401;+2.0'''
cams = [['o1', 48.0001, 2.0, None, 'A', None], ['o6', 48.4, 2.0, None, 'B', None]]
ok(bp.add_official(cams, bp.fr_cameras(FR)) == (2, 1) and cams[0][3] == 80, 'France: the camera on the map takes the official limit')
ok([r[:4] for r in cams[2:]] == [['f2', 48.1, 2.0, None], ['f4', 48.3, 2.0, None]] and cams[1][3] is None, 'France: missing cameras added, not red lights, overseas or one 110 m off; a lorry limit is not used')

# a country left out of ROAD_LIMITS keeps "no limit"; a road segment across half a country is ignored
cam = {'type': 'node', 'id': 1, 'lat': 45.0, 'lon': 16.0, 'tags': {'highway': 'speed_camera'}}
road = lambda lon: {'type': 'way', 'id': 2, 'tags': {'highway': 'primary', 'maxspeed': '80'}, 'geometry': [{'lat': 45.0, 'lon': 15.99}, {'lat': 45.0, 'lon': lon}]}
one = lambda els, limits: bp.osm_rows(els, limits)[None][1][0]
ok(one([cam, road(16.01)], True)[3] == 80 and one([cam, road(16.01)], False)[3] is None, 'the road limit only where the country is trusted')
ok(one([cam, road(19.0)], True)[3] is None, 'a road segment of 200 km is not a road')

# average speed sections: between the outer cameras, in the direction driven; its first camera added when not mapped
line = lambda *lons: [{'lat': 52.0, 'lon': x} for x in lons]
node = lambda i, role, lon: {'type': 'node', 'ref': i, 'role': role, 'lat': 52.0, 'lon': lon}
way = lambda i, *lons: {'type': 'way', 'ref': i, 'role': 'section', 'geometry': line(*lons)}
rel = lambda i, members, **t: {'type': 'relation', 'id': i, 'tags': dict(t, enforcement='average_speed'), 'members': members}
SEC = [{'type': 'way', 'id': 1, 'tags': {'maxspeed': '50 mph', 'ref': 'A1'}}, {'type': 'way', 'id': 2, 'tags': {'maxspeed': '50 mph', 'ref': 'A1'}},
       rel(1, [way(1, 0.0, 0.01), way(2, 0.03, 0.02, 0.01), node(5, 'device', 0.025), node(6, 'device', 0.005), node(7, 'from', 0.026), node(8, 'to', 0.004)], maxspeed='50'),
       rel(2, [way(1, 0.1, 0.12)], maxspeed='4 mph'), rel(3, [way(1, 0.2, 0.202)]), rel(4, [node(9, 'from', 0.3), node(10, 'to', 0.32)])]
got = {r[0]: r for r in bp.section_rows(SEC, [['o6', 52.0, 0.005]])}
s1 = got['s1-0']
ok(s1[3] == 80.5 and s1[4] == 'A1' and s1[6] == 0 and s1[7] == 1 and s1[9] == [52.0, 0.025, 52.0, 0.005], 'section: between its cameras, from "from" to "to", its limit in mph')
ok(s1[8] == ['o5', 'o6', 'a1-0-0'] and got['a1-0-0'][1:4] == [52.0, 0.025, 80.5] and got['a1-0-0'][7] == 90, 'section: its first camera, which no map has')
ok(got['s2-0'][3] == 80.5 and got['s2-0'][7] == 0 and 'a2-0-1' in got, 'section: without "from" and "to" both ways, a wrong limit replaced by the road\'s')
ok('s3-0' not in got and not any(k.startswith(('s4', 'a4')) for k in got), 'section: too short, or without a road: left out')
shutil.rmtree(tmp)
print('packs: %d checks passed' % n)
