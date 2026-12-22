#!/usr/bin/env python3
"""The MGU Store's build step for this repo (mgu-repo.json), run on the head unit itself:

    1. finds where this unit's firmware publishes the car's position: every field and event in the SOME/IP catalog
       (/etc/oap/someip/someip-interfaces.json) whose data type has a latitude and a longitude member, ranked
       (car / current / position names up, destinations, POIs and route lists down);
    2. adds the best ones to apps/<id>/app.json "signals" (each "_optional", read-only) and lists them in
       apps/<id>/position_candidates.js for the app (position.js watches them all and uses the one that moves);
    3. the same for the speed limit the car shows itself (sign recognition, the map's limit): fields and events whose
       name or members say "speed limit", "traffic sign", "SLI", "KAFAS"..., listed in apps/<id>/limit_candidates.js
       (car_limit.js), for an app that has that file;
    4. for an app with guidance_candidates.js (HUD Turn): the navigation's route box (GuidanceEventList, SOME/IP
       0xFB1B, the next manoeuvres) and its guidance state, listed in apps/<id>/guidance_candidates.js;
    5. runs the App Kit's build (kit/tools/build.py) as usual;
    6. for an app with "internet": true in app.json, says so in the built package ("mguInternet"): the unit gives apps no
       internet otherwise.

Off the car (no catalog) step 1 finds nothing and the app is built without position sources.
    python3 tools/store_build.py speedcam_ua            # as the Store calls it
    python3 tools/store_build.py --scan [catalog.json]  # only print what step 1 finds
    python3 tools/store_build.py --scan-limits [catalog.json]  # only print what step 3 finds
    python3 tools/store_build.py --scan-guidance [catalog.json]  # only print what step 4 finds
"""
import gzip, io, json, os, re, subprocess, sys, tarfile, time

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
CATALOG = os.environ.get('MGU_SOMEIP_CATALOG', '/etc/oap/someip/someip-interfaces.json')
MAX_CANDIDATES = 6
MAX_LIMITS = 8
MAX_GUIDANCE = 8

LAT = re.compile(r'(^|[^a-z])lat(itude)?([^a-z]|$)|latitude|wgs84lat', re.I)
LON = re.compile(r'(^|[^a-z])(lon|lng)(gitude)?([^a-z]|$)|longitude|wgs84lon', re.I)
GOOD = re.compile(r'position|location|ccp|gnss|gps|geo|current|ownpos|carpos|vehiclepos|matched|ego|coordinate', re.I)
BAD = re.compile(r'dest|poi|route|maneuver|manoeuvre|search|address|favo|history|weather|charg|parking|traffic|'
                 r'geofence|lastmile|waypoint|stopover|contact|photo|picture|sms|calendar|tile|map(?!matched)|camera|'
                 r'event|incident|hazard|warning|share|send|import|export|request|set[A-Z]', re.I)


def words(name):
    return re.sub(r'([a-z0-9])([A-Z])', r'\1 \2', name).replace('_', ' ').lower()


def is_lat(n):
    w = words(n)
    return bool(LAT.search(w)) and 'lateral' not in w and 'relat' not in w and 'plate' not in w and 'translat' not in w


def is_lon(n):
    w = words(n)
    return bool(LON.search(w)) and 'longitudinal' not in w and 'long ' not in w + ' '


def leaves(db, ref, path, depth, out, seen):
    """(path, member name, in_array) for every member reachable from datatype ref."""
    types = db.get('datatypes') or {}
    d = types.get(ref) if isinstance(ref, str) else None
    if not isinstance(d, dict) or depth > 6 or (ref, depth) in seen:
        return
    seen.add((ref, depth))
    t = d.get('type')
    if t in ('struct', 'union'):
        members, dd, guard = [], d, 0
        while isinstance(dd, dict) and guard < 8:
            members = list(dd.get('members') or []) + members
            dd = types.get(dd.get('extends')) if dd.get('extends') else None
            guard += 1
        for m in members:
            if not isinstance(m, dict):
                continue
            name = m.get('name') or ''
            out.append((path, name, '[]' in path))
            leaves(db, m.get('dataRef'), path + '.' + name, depth + 1, out, seen)
    elif t == 'typedef':
        leaves(db, d.get('dataRef') or d.get('baseType'), path, depth, out, seen)
    elif t == 'array':
        leaves(db, d.get('elementDataRef'), path + '[]', depth + 1, out, seen)


def refs_in(entry):
    """Every dataRef-like value inside a field / event definition (its value, or its arguments)."""
    found = []

    def walk(x, depth):
        if depth > 5:
            return
        if isinstance(x, dict):
            for k, v in x.items():
                if k in ('dataRef', 'elementDataRef') and isinstance(v, str):
                    found.append(v)
                elif isinstance(v, (dict, list)):
                    walk(v, depth + 1)
        elif isinstance(x, list):
            for v in x:
                walk(v, depth + 1)
    walk(entry, 0)
    return found


def entries(part):
    if isinstance(part, dict):
        return [(k, v) for k, v in part.items() if isinstance(v, dict)]
    if isinstance(part, list):
        return [(e.get('name'), e) for e in part if isinstance(e, dict) and e.get('name')]
    return []


def has_id(x):
    return isinstance(x, dict) and bool(x.get('id', 1))


def scan(db):
    found = []
    inst_ids = db.get('instanceIDs') or {}
    for iface, d in (db.get('interfaces') or {}).items():
        if not isinstance(d, dict):
            continue
        insts = inst_ids.get(iface)
        names = [k for k, v in insts.items() if v is not None] if isinstance(insts, dict) else []
        if not names:
            continue
        inst = next((n for n in ('Main_Instance', '1', 'Inst1', 'Front') if n in names), names[0])
        for kind, part in (('field', 'fields'), ('event', 'events'), ('event', 'broadcasts')):
            for name, e in entries(d.get(part)):
                lv = []
                for r in refs_in(e):
                    leaves(db, r, '', 0, lv, set())
                by_parent = {}
                for p, n, arr in lv:
                    s = by_parent.setdefault(p, [False, False, arr])
                    s[0] = s[0] or is_lat(n)
                    s[1] = s[1] or is_lon(n)
                pairs = [p for p, s in by_parent.items() if s[0] and s[1]]
                if not pairs:
                    continue
                path = min(pairs, key=len)
                score = 50
                text = iface + '.' + name + ' ' + path
                if GOOD.search(text):
                    score += 30
                if re.search(r'current|ccp|ownpos|carpos|vehicleposition|egopos|matched', text, re.I):
                    score += 25
                if BAD.search(name) or BAD.search(path) or BAD.search(iface.split('.')[-1]):
                    score -= 120
                if re.search(r'navigation|positioning|gnss|location', iface, re.I):
                    score += 15
                if '[]' in path:
                    score -= 60
                score -= 3 * path.count('.')
                if kind == 'field':
                    notif, getter = has_id(e.get('notifier')), has_id(e.get('getter'))
                    if not notif and not getter:
                        continue
                    score += 20 if notif else 5
                    mode = ('r' if getter else '') + ('s' if notif else '')
                else:
                    notif, getter, mode = True, False, ''
                    score += 10
                found.append({'iface': iface, 'inst': inst, 'name': name, 'kind': kind, 'path': path or '.',
                              'poll': kind == 'field' and not notif, 'mode': mode, 'score': score})
    found.sort(key=lambda c: -c['score'])
    return found


GUIDE_IFACE = re.compile(r'guidance ?event ?list|route ?box|(^|\s)guidance$|guidance ?info|maneuver|manoeuvre|next ?turn|turn ?by ?turn', re.I)
GUIDE_LIST = re.compile(r'event ?list|guidance ?events?|route ?box|maneuver|manoeuvre|next ?turn|turn ?list|events$|next ?intersection', re.I)
GUIDE_STATE = re.compile(r'guidance ?state|guiding ?provider', re.I)
GUIDE_BAD = re.compile(r'voice|speech|announce|tts|setting|config|request|simulat|demo|tile|poi|search|history|lane ?guid|charg', re.I)
GUIDE_IDS = (0xFB1B, 0xFB1A)


def service_id(d):
    for k in ('serviceID', 'serviceId', 'service_id', 'id', 'someipServiceID'):
        v = d.get(k) if isinstance(d, dict) else None
        if isinstance(v, int):
            return v
        if isinstance(v, str):
            try:
                return int(v, 0)
            except ValueError:
                pass
    return None


def guide_instance(insts):
    """The route box's instance (0x0080 on the cars seen), else the usual names, else the first."""
    names = [k for k, v in insts.items() if v is not None]
    for k in names:
        v = insts[k]
        try:
            n = v if isinstance(v, int) else int(str(v), 0)
        except ValueError:
            n = None
        if n == 0x80:
            return k
    return next((n for n in ('Main_Instance', '1', 'Inst1') if n in names), names[0] if names else None)


def scan_guidance(db):
    """The route box (role "list") and whether the navigation guides (role "state"): best first."""
    found = []
    inst_ids = db.get('instanceIDs') or {}
    for iface, d in (db.get('interfaces') or {}).items():
        if not isinstance(d, dict):
            continue
        insts = inst_ids.get(iface)
        inst = guide_instance(insts) if isinstance(insts, dict) else None
        if not inst:
            continue
        iw = words(iface.split('.')[-1])
        sid = service_id(d)
        by_id = sid in GUIDE_IDS
        if not by_id and not GUIDE_IFACE.search(iw):
            continue
        for kind, part in (('field', 'fields'), ('event', 'events'), ('event', 'broadcasts')):
            for name, e in entries(d.get(part)):
                nw = words(name)
                if GUIDE_BAD.search(nw):
                    continue
                if GUIDE_STATE.search(nw):
                    role, score = 'state', 40
                elif GUIDE_LIST.search(nw):
                    role, score = 'list', 100        # named like the box's events (guidanceEventList)
                elif sid == 0xFB1B:
                    # another member of the route box's service (registeredViews, viewsChanged: which screens the box
                    # serves, not its events; seen in the car 2026-12-14): watched, but after the named ones
                    role, score = 'list', 20 if re.search(r'view|regist|client', nw) else 60
                else:
                    continue
                if by_id:
                    score += 60
                if re.search(r'event ?list', iw):
                    score += 30
                if kind == 'field':
                    notif, getter = has_id(e.get('notifier')), has_id(e.get('getter'))
                    if not notif and not getter:
                        continue
                    score += 15 if notif else 0
                    mode = ('r' if getter else '') + ('s' if notif else '')
                else:
                    mode = ''
                    score += 10
                found.append({'iface': iface, 'inst': inst, 'name': name, 'kind': kind, 'path': '.', 'role': role,
                              'poll': kind == 'field' and not notif, 'mode': mode, 'score': score})
    found.sort(key=lambda c: -c['score'])
    return found


PROJ_IFACE = re.compile(r'android ?auto ?projected|car ?play ?manager|ric ?service ?guidance', re.I)


def projection_members(db):
    """Every member of the phone projection managers and of the cluster's guidance service (RICServiceGuidance*,
    where the navigation sends its manoeuvres by a call: ric_setManeuverData, seen in the car 2026-12-14), with a
    method's argument types, for the diagnostics page."""
    out = []
    for iface, d in (db.get('interfaces') or {}).items():
        short = iface.split('.')[-1]
        if not isinstance(d, dict) or not PROJ_IFACE.search(words(short)):
            continue
        sid = service_id(d)
        for kind, part in (('F', 'fields'), ('E', 'events'), ('E', 'broadcasts'), ('M', 'methods')):
            for name, e in entries(d.get(part)):
                extra = ''
                if kind == 'M':
                    a = method_args(db, e)
                    extra = '(' + ','.join(x['type'] for x in a['in']) + ')'
                elif kind == 'F':
                    extra = '=' + str(e.get('dataRef') or '?')
                out.append('%s%s.%s:%s%s' % (short, '' if sid is None else '#%X' % sid, name, kind, extra))
    return out[:90]


def guidance_members(db):
    """Every member of the route box's and the guidance's services (0xFB1B, 0xFB1A), for the app's diagnostics page."""
    out = []
    for iface, d in (db.get('interfaces') or {}).items():
        if not isinstance(d, dict) or service_id(d) not in GUIDE_IDS:
            continue
        short = iface.split('.')[-1]
        for kind, part in (('F', 'fields'), ('E', 'events'), ('E', 'broadcasts'), ('M', 'methods')):
            for name, e in entries(d.get(part)):
                out.append('%s.%s:%s' % (short, name, kind))
    return out[:80]


def skeleton(db, ref, depth=0):
    """A value of a catalog datatype to call with: "$VIEW" for a string (the app puts a view's name there), 0, true,
    [one element] for an array, {members} for a struct."""
    types = db.get('datatypes') or {}
    if not isinstance(ref, str) or depth > 8:
        return {}
    d = types.get(ref)
    if not isinstance(d, dict):
        low = ref.lower()
        if 'string' in low or 'utf' in low or 'char' in low:
            return '$VIEW'
        if low in ('boolean', 'bool'):
            return True
        if re.match(r'^(u?int\d*|uint|int|float|double|byte|u?short|u?long)$', low):
            return 0
        return 0 if re.search(r'int|num|count|id$', low) else '$VIEW'
    t = (d.get('type') or '').lower()
    if t == 'typedef':
        return skeleton(db, d.get('dataRef') or d.get('baseType'), depth + 1)
    if t in ('enum', 'enumeration'):
        items = d.get('items')
        if isinstance(items, dict) and items:
            v = list(items.values())[0]
            return v if isinstance(v, int) else 0
        return 0
    if t == 'array':
        return [skeleton(db, d.get('elementDataRef'), depth + 1)]
    if t in ('struct', 'union'):
        members, dd, guard = [], d, 0
        while isinstance(dd, dict) and guard < 8:
            members = list(dd.get('members') or []) + members
            dd = types.get(dd.get('extends')) if dd.get('extends') else None
            guard += 1
        out = {}
        for m in members:
            if isinstance(m, dict) and m.get('name'):
                out[m['name']] = arg_value(db, m, depth + 1)
        return out
    if t in ('string', 'bytebuffer'):
        return '$VIEW'
    if t in ('boolean', 'bool'):
        return True
    return 0


def arg_value(db, a, depth=0):
    """An argument's (or a struct member's) value: its datatype's skeleton, in an array when it is declared one."""
    if a.get('elementDataRef'):
        return [skeleton(db, a['elementDataRef'], depth + 1)]
    v = skeleton(db, a.get('dataRef') or a.get('type'), depth)
    if any(re.search(r'array', str(k), re.I) and a[k] for k in a if k not in ('dataRef', 'name')):
        v = [v]
    return v


def type_name(db, a):
    t = a.get('dataRef') or a.get('elementDataRef') or a.get('type') or '?'
    return str(t) + ('[]' if a.get('elementDataRef') or any(re.search(r'array', str(k), re.I) and a[k] for k in a if k not in ('dataRef', 'name')) else '')


def method_args(db, m):
    """(in, out) argument lists [{name, type, value}] of a catalog method, whatever the keys are called."""
    res = {'in': [], 'out': []}
    for k, v in (m.items() if isinstance(m, dict) else []):
        if not isinstance(v, list):
            continue
        side = 'out' if re.search(r'out|ret|resp|reply', k, re.I) else 'in' if re.search(r'in|arg|param|req', k, re.I) else None
        if not side:
            continue
        for a in v:
            if isinstance(a, dict) and a.get('name'):
                res[side].append({'name': a['name'], 'type': type_name(db, a), 'value': arg_value(db, a)})
    return res


def guidance_methods(db):
    """The read-like methods of the route box's service (getViewContent, queryContent ...): {iface, inst, methods}."""
    inst_ids = db.get('instanceIDs') or {}
    for iface, d in (db.get('interfaces') or {}).items():
        if not isinstance(d, dict) or service_id(d) != 0xFB1B:
            continue
        insts = inst_ids.get(iface)
        inst = guide_instance(insts) if isinstance(insts, dict) else None
        out = {}
        for name, m in entries(d.get('methods')):
            if re.match(r'(get|query)', name, re.I):
                a = method_args(db, m)
                a['raw'] = json.dumps(m, separators=(',', ':'))[:300]
                out[name] = a
        # the views' names: registeredViews' type, for the call's string argument
        return {'iface': iface, 'inst': inst, 'methods': out}
    return None


# Where else the turns may come from when the route box stays empty: the phone's navigation (Android Auto / CarPlay
# guiding, the BMW's own guidance INACTIVE, seen in the car 2026-12-14) still reaches the BMW HUD, so some other
# service carries it. Members named like a turn, in services named like projection, the HUD, the cluster or navigation.
TURN_IFACE = re.compile(r'android|carplay|car ?play|projection|smartphone|mirror|head ?up|hud|kombi|cluster|instrument|'
                        r'navi|guidance|route|maneuver|manoeuvre|turn|arrow|pfeil', re.I)
TURN_MEMBER = re.compile(r'maneuver|manoeuvre|turn|arrow|pfeil|guidance|next ?(street|road|intersection|junction)|'
                         r'distance ?to ?(next|maneuver|turn)|nav(igation)? ?(info|status|event|data|state)|route ?info|lane', re.I)
TURN_BAD = re.compile(r'voice|speech|announce|tts|setting|config|enabled|popup|simulat|demo|tile|poi|search|history|charg|'
                      r'speed ?cam|traffic ?(sign|light)', re.I)
MAX_PROBES = 12


def scan_turn_sources(db):
    """(watched candidates, every match's name for the page): members named like a turn outside 0xFB1B / 0xFB1A."""
    found, names = [], []
    inst_ids = db.get('instanceIDs') or {}
    for iface, d in (db.get('interfaces') or {}).items():
        if not isinstance(d, dict) or service_id(d) in GUIDE_IDS:
            continue
        iw = words(iface.split('.')[-1])
        whole = words(iface)
        in_iface = bool(TURN_IFACE.search(iw))
        insts = inst_ids.get(iface)
        inst = guide_instance(insts) if isinstance(insts, dict) else None
        for kind, part in (('F', 'fields'), ('E', 'events'), ('E', 'broadcasts'), ('M', 'methods')):
            for name, e in entries(d.get(part)):
                nw = words(name)
                if not TURN_MEMBER.search(nw) or TURN_BAD.search(nw):
                    continue
                score = 50 + (30 if in_iface else 0) + (40 if re.search(r'android|carplay|car play|projection|smartphone', whole) else 0) \
                    + (25 if re.search(r'maneuver|manoeuvre|turn|arrow|pfeil', nw) else 0) + (15 if re.search(r'hud|head up|kombi|cluster', whole) else 0)
                names.append((score, '%s.%s:%s' % (iface.split('.')[-1], name, kind)))
                if kind == 'M' or not inst:
                    continue
                role = 'state' if re.search(r'active|available', nw) else 'probe'
                if kind == 'F':
                    notif, getter = has_id(e.get('notifier')), has_id(e.get('getter'))
                    if not notif and not getter:
                        continue
                    mode = ('r' if getter else '') + ('s' if notif else '')
                    found.append({'iface': iface, 'inst': inst, 'name': name, 'kind': 'field', 'path': '.', 'role': role,
                                  'poll': not notif, 'mode': mode, 'score': score})
                else:
                    found.append({'iface': iface, 'inst': inst, 'name': name, 'kind': 'event', 'path': '.', 'role': 'probe',
                                  'poll': False, 'mode': '', 'score': score})
    found.sort(key=lambda c: -c['score'])
    names.sort(key=lambda x: -x[0])
    return found, [n for _, n in names][:60]


LIMIT = re.compile(r'speed ?limit(?!er)|speedlim(?!iter)|tempo ?limit|v ?max\b|max(imum)? ?speed|legal ?speed|allowed ?speed|permitted ?speed|'
                   r'traffic ?sign|road ?sign|sign ?recogn|verkehrszeichen|\bsli|kafas|\btsr\b', re.I)
LIMIT_BAD = re.compile(r'limiter|set ?limit|user ?limit|offset|toler|threshold|config|setting|request|route|search|poi|history|tile|'
                       r'dest|charg|battery|trailer|tire|tyre|wiper|seat|volume|audio|media|zoom|scale|download|'
                       r'acc ?speed|cruise|set ?speed|desired|target|warn ?level|hmi ?setting|display ?setting', re.I)


def scan_limits(db):
    """Fields and events that look like the speed limit the car shows: best first."""
    found = []
    inst_ids = db.get('instanceIDs') or {}
    for iface, d in (db.get('interfaces') or {}).items():
        if not isinstance(d, dict):
            continue
        insts = inst_ids.get(iface)
        names = [k for k, v in insts.items() if v is not None] if isinstance(insts, dict) else []
        if not names:
            continue
        inst = next((n for n in ('Main_Instance', '1', 'Inst1', 'Front') if n in names), names[0])
        iw = words(iface.split('.')[-1])
        for kind, part in (('field', 'fields'), ('event', 'events'), ('event', 'broadcasts')):
            for name, e in entries(d.get(part)):
                nw = words(name)
                lv = []
                for r in refs_in(e):
                    leaves(db, r, '', 0, lv, set())
                members = [(p + '.' + n) for p, n, arr in lv if LIMIT.search(words(n))]
                in_name, in_iface = bool(LIMIT.search(nw)), bool(LIMIT.search(iw))
                if not in_name and not members:
                    continue
                score = 10 + (60 if in_name else 0) + (30 if in_iface else 0) + (25 if members else 0)
                path = min(members, key=len) if members else '.'
                if '[]' in path:
                    score -= 40
                if LIMIT_BAD.search(nw) or LIMIT_BAD.search(words(path)) or LIMIT_BAD.search(iw):
                    score -= 100
                if re.search(r'driver ?assist|adas|kafas|camera|guidance|navigation|vehicle|cluster|hud', iw):
                    score += 10
                if kind == 'field':
                    notif, getter = has_id(e.get('notifier')), has_id(e.get('getter'))
                    if not notif and not getter:
                        continue
                    score += 20 if notif else 5
                    mode = ('r' if getter else '') + ('s' if notif else '')
                else:
                    notif, mode = True, ''
                    score += 10
                found.append({'iface': iface, 'inst': inst, 'name': name, 'kind': kind, 'path': path,
                              'poll': kind == 'field' and not notif, 'mode': mode, 'score': score})
    found.sort(key=lambda c: -c['score'])
    return found


def apply(app_id, cands, note, fname='position_candidates.js',
          why='the car position for camera warnings (found on this unit by tools/store_build.py)', what='a latitude and a longitude',
          extra=None):
    adir = os.path.join(ROOT, 'apps', app_id)
    spec_path = os.path.join(adir, 'app.json')
    spec = json.load(open(spec_path, encoding='utf-8'))
    sig = spec.setdefault('signals', {})
    for c in cands:
        e = sig.setdefault(c['iface'], {})
        if not isinstance(e, dict):
            continue
        e.setdefault('_optional', why)
        if c['inst'] != '1':
            e['_instances'] = c['inst']
        if c['kind'] == 'field':
            e[c['name']] = c['mode']
        else:
            b = e.setdefault('_broadcasts', [])
            if c['name'] not in b:
                b.append(c['name'])
    with open(spec_path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(spec, f, ensure_ascii=False, indent=2)
        f.write('\n')
    keep = ('iface', 'inst', 'name', 'kind', 'path', 'poll', 'score', 'role')
    body = {'list': [dict((k, c[k]) for k in keep if k in c) for c in cands], 'note': note,
            'built': time.strftime('%Y-%m-%d', time.gmtime())}
    if extra:
        body.update(extra)
    with open(os.path.join(adir, fname), 'w', encoding='utf-8', newline='\n') as f:
        f.write("'use strict';\n// Written by tools/store_build.py on the car from its interface catalog: the fields and events with %s.\n" % what)
        f.write('module.exports = %s;\n' % json.dumps(body, indent=1))


def spec_of(app_id):
    with open(os.path.join(ROOT, 'apps', app_id, 'app.json'), encoding='utf-8') as f:
        return json.load(f)


def ask_internet(tgz):
    """Marks the built package "mguInternet": true; everything else in it stays as it is."""
    with tarfile.open(tgz) as src:
        files = [(m, src.extractfile(m).read() if m.isfile() else None) for m in src.getmembers()]
    with gzip.GzipFile(tgz, 'wb', mtime=0) as gz, tarfile.open(fileobj=gz, mode='w') as out:
        for m, data in files:
            if m.name == 'package/package.json':
                data = json.dumps(dict(json.loads(data.decode('utf-8')), mguInternet=True), indent=2).encode('utf-8')
                m.size = len(data)
            out.addfile(m, io.BytesIO(data) if data is not None else None)


def load_catalog(path):
    if not os.path.isfile(path):
        return None
    try:
        return json.load(open(path, encoding='utf-8'))
    except (OSError, ValueError):
        return None


def main():
    args = sys.argv[1:]
    if args and args[0] == '--scan-limits':
        db = load_catalog(args[1] if len(args) > 1 else CATALOG)
        if db is None:
            sys.exit('no catalog at ' + (args[1] if len(args) > 1 else CATALOG))
        for c in scan_limits(db)[:30]:
            print('%4d  %s.%s  [%s %s%s] inst %s at %s' % (c['score'], c['iface'], c['name'], c['kind'], c['mode'] or 'event',
                                                          ' poll' if c['poll'] else '', c['inst'], c['path']))
        return
    if args and args[0] == '--scan-guidance':
        db = load_catalog(args[1] if len(args) > 1 else CATALOG)
        if db is None:
            sys.exit('no catalog at ' + (args[1] if len(args) > 1 else CATALOG))
        for c in scan_guidance(db)[:30]:
            print('%4d  %-5s %s.%s  [%s %s] inst %s' % (c['score'], c['role'], c['iface'], c['name'], c['kind'], c['mode'] or 'event', c['inst']))
        print('projection / cluster guidance members:')
        for n in projection_members(db):
            print('  ' + n)
        print('other turn-like members:')
        for n in scan_turn_sources(db)[1]:
            print('  ' + n)
        print(json.dumps(guidance_methods(db), indent=1))
        return
    if args and args[0] == '--scan':
        db = load_catalog(args[1] if len(args) > 1 else CATALOG)
        if db is None:
            sys.exit('no catalog at ' + (args[1] if len(args) > 1 else CATALOG))
        for c in scan(db)[:30]:
            print('%4d  %s.%s  [%s %s%s] inst %s at %s' % (c['score'], c['iface'], c['name'], c['kind'], c['mode'] or 'event',
                                                          ' poll' if c['poll'] else '', c['inst'], c['path']))
        return
    app_ids = [a for a in args if not a.startswith('-')]
    db = load_catalog(CATALOG)
    for app_id in app_ids:
        if not os.path.exists(os.path.join(ROOT, 'apps', app_id, 'position_candidates.js')):
            continue
        if db is None:
            print('store_build: no interface catalog at %s: building %s without position sources' % (CATALOG, app_id))
            continue
        if os.path.exists(os.path.join(ROOT, 'apps', app_id, 'position.disable')):
            print('store_build: %s: position.disable is there: building without position sources' % app_id)
            continue
        try:
            found = scan(db)
            cands = [c for c in found if c['score'] > 0][:MAX_CANDIDATES]
            note = '%d of %d candidates on this unit' % (len(cands), len(found)) if found else 'no field with latitude + longitude in this unit\'s catalog'
            apply(app_id, cands, note)
            print('store_build: %s: %s' % (app_id, note))
            for c in cands:
                print('  %4d %s.%s (%s, %s) %s' % (c['score'], c['iface'], c['name'], c['kind'], c['inst'], c['path']))
        except Exception as e:      # never block the build: the app still installs, without positions
            print('store_build: position scan failed: %s' % e)
    for app_id in app_ids:
        if db is None or not os.path.exists(os.path.join(ROOT, 'apps', app_id, 'limit_candidates.js')):
            continue
        if os.path.exists(os.path.join(ROOT, 'apps', app_id, 'limit.disable')):
            print('store_build: %s: limit.disable is there: building without the car\'s speed limit' % app_id)
            continue
        try:
            found = scan_limits(db)
            cands = [c for c in found if c['score'] > 0][:MAX_LIMITS]
            note = '%d of %d candidates on this unit' % (len(cands), len(found)) if found else 'no speed-limit field in this unit\'s catalog'
            apply(app_id, cands, note, 'limit_candidates.js',
                  'the speed limit the car shows, so the HUD does not show it twice (found on this unit by tools/store_build.py)',
                  'a speed limit or a traffic sign')
            print('store_build: %s: car speed limit: %s' % (app_id, note))
            for c in cands:
                print('  %4d %s.%s (%s, %s) %s' % (c['score'], c['iface'], c['name'], c['kind'], c['inst'], c['path']))
        except Exception as e:      # never block the build: the app still installs, showing its own limit
            print('store_build: speed-limit scan failed: %s' % e)
    for app_id in app_ids:
        if db is None or not os.path.exists(os.path.join(ROOT, 'apps', app_id, 'guidance_candidates.js')):
            continue
        try:
            found = scan_guidance(db)
            lists = [c for c in found if c['role'] == 'list'][:MAX_GUIDANCE]
            states = [c for c in found if c['role'] == 'state'][:2]
            probes, probe_names = scan_turn_sources(db)
            cands = lists + states + probes[:MAX_PROBES]
            note = '%d of %d candidates on this unit' % (len(cands), len(found) + len(probes)) if found or probes else 'no route box in this unit\'s catalog'
            gm = guidance_methods(db)
            apply(app_id, cands, note, 'guidance_candidates.js',
                  'the navigation\'s next manoeuvre for the HUD arrow (found on this unit by tools/store_build.py)',
                  'the navigation\'s route box (next manoeuvres) and guidance state', {'members': guidance_members(db), 'calls': gm, 'probes': probe_names, 'projection': projection_members(db)})
            if gm and gm['methods'] and gm['inst']:
                # the route box's content is read by a call on some firmware (getViewContent), not sent: allow the calls
                spec_path = os.path.join(ROOT, 'apps', app_id, 'app.json')
                spec = json.load(open(spec_path, encoding='utf-8'))
                e = spec.setdefault('signals', {}).setdefault(gm['iface'], {})
                e.setdefault('_optional', 'the navigation\'s route box, read by a call')
                if gm['inst'] != '1':
                    e['_instances'] = gm['inst']
                ms = e.setdefault('_methods', [])
                for n in gm['methods']:
                    if n not in ms:
                        ms.append(n)
                with open(spec_path, 'w', encoding='utf-8', newline='\n') as f:
                    json.dump(spec, f, ensure_ascii=False, indent=2)
                    f.write('\n')
                print('store_build: %s: route box calls: %s' % (app_id, ', '.join(gm['methods'])))
            print('store_build: %s: guidance: %s' % (app_id, note))
            for c in cands:
                print('  %4d %s %s.%s (%s, %s)' % (c['score'], c['role'], c['iface'], c['name'], c['kind'], c['inst']))
        except Exception as e:      # never block the build: the app still installs, with its test mode
            print('store_build: guidance scan failed: %s' % e)
    build = os.path.join(ROOT, 'kit', 'tools', 'build.py')
    code = subprocess.call([sys.executable, build] + args)
    if code == 0 and '--preview-only' not in args:
        for app_id in app_ids:
            spec = spec_of(app_id)
            if spec.get('internet'):
                ask_internet(os.path.join(ROOT, 'dist', '%s@%s.tgz' % (app_id, spec['version'])))
    sys.exit(code)


if __name__ == '__main__':
    main()
