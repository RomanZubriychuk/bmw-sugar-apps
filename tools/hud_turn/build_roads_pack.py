#!/usr/bin/env python3
"""The road map built into HUD Turn (apps/hud_turn/roads_builtin.pack): the road tiles of a region, so the exact
junction angles work in a car with no internet. The car's apps have no DNS unless the MGU Store's uplink is on
(QR report 2026-12-15: EAI_AGAIN), so the monthly tiles of the release "roads" never came.

    python3 tools/hud_turn/build_roads_pack.py                       # Western Ukraine from the release "roads"
    python3 tools/hud_turn/build_roads_pack.py --from out/            # from tiles built here (build_roads.py)
    python3 tools/hud_turn/build_roads_pack.py --bbox 47,22,51,27 --name "Західна Україна" --out apps/hud_turn/roads_builtin.pack

--bbox lat0,lon0,lat1,lon1: the cells r<lat>_<lon>.bin with lat0 <= lat <= lat1 and lon0 <= lon <= lon1 (south-west
corners, whole degrees). The default, 47..51 N x 22..27 E, holds the Volyn, Rivne, Lviv, Ternopil, Khmelnytskyi,
Ivano-Frankivsk, Zakarpattia and Chernivtsi regions (about 22 MB). Every cell is checked against the sha256 of the
tiles' index.json. The pack is the kit's data pack (kit/tools/pack_data.py): the cells and an index.json
{region, built, source, cells: {"49_24": {file, size, sha256, ways}}}; apps/hud_turn/roads.js reads it.
(c) OpenStreetMap contributors, ODbL 1.0: the pack is a derived database under the same licence.
"""
import argparse, hashlib, json, os, shutil, sys, tempfile, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, 'kit', 'tools'))
import pack_data  # noqa: E402

RELEASE = 'https://github.com/Zakh294/bmw-sugar-apps/releases/download/roads/'


def read(src, name):
    if src.startswith('http'):
        return urllib.request.urlopen(src + name, timeout=300).read()
    return open(os.path.join(src, name), 'rb').read()


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--from', dest='src', default=RELEASE, help='a folder with index.json and the cells, or the release URL')
    ap.add_argument('--bbox', default='47,22,51,27')
    ap.add_argument('--name', default='Західна Україна')
    ap.add_argument('--out', default=os.path.join(ROOT, 'apps', 'hud_turn', 'roads_builtin.pack'))
    a = ap.parse_args()
    src = a.src if a.src.startswith('http') else os.path.abspath(a.src)
    if src.startswith('http') and not src.endswith('/'):
        src += '/'
    lat0, lon0, lat1, lon1 = [int(v) for v in a.bbox.split(',')]
    index = json.loads(read(src, 'index.json'))
    cells = index.get('cells', index)
    keep = {}
    for key, c in sorted(cells.items()):
        la, lo = [int(v) for v in key.split('_')]
        if lat0 <= la <= lat1 and lon0 <= lo <= lon1:
            keep[key] = c
    if not keep:
        sys.exit('no cells in %s' % a.bbox)
    tmp = tempfile.mkdtemp(prefix='roads-pack-')
    try:
        total = 0
        for key, c in keep.items():
            data = read(src, c['file'])
            if hashlib.sha256(data).hexdigest() != c['sha256']:
                sys.exit('%s: does not match its sha256 in index.json' % c['file'])
            open(os.path.join(tmp, c['file']), 'wb').write(data)
            total += len(data)
            print('  %s %.2f MB' % (c['file'], len(data) / 1e6))
        meta = {'region': a.name, 'bbox': [lat0, lon0, lat1, lon1], 'built': index.get('built'), 'source': index.get('source'), 'cells': keep}
        json.dump(meta, open(os.path.join(tmp, 'index.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        raw, size, _ = pack_data.pack(tmp, a.out)
        print('%s: %d cells, %.1f MB of tiles, pack %.1f MB, built %s' % (os.path.relpath(a.out, ROOT), len(keep), total / 1e6, size / 1e6, index.get('built')))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    main()
