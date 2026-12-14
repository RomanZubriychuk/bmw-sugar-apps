#!/usr/bin/env python3
"""Reads HUD Turn's QR report (and any kit QR log) back from photos.

    pip install zxing-cpp pillow
    python3 tools/hud_turn/qr_decode.py photo1.jpg [photo2.jpg ...] > report.txt

Each code: "MGULOG2 d<dictionary> <head> <page>/<pages>\\n" then raw deflate (the kit's dictionary
kit/runtime/qrlog-dict-<n>.txt). Lines with "+<seconds> " get their time back from the line before.
A photo may hold several codes; the same code seen twice is read once. Pages are printed in order, the oldest last
page first (page 1 has the newest lines), and missing pages are named.
"""
import os
import re
import sys
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
KIT = os.path.join(HERE, '..', '..', 'kit', 'runtime')


def inflate(data, d):
    zd = b''
    if d != '0':
        with open(os.path.join(KIT, 'qrlog-dict-%s.txt' % d), 'rb') as f:
            zd = f.read()
    o = zlib.decompressobj(-15, zdict=zd) if zd else zlib.decompressobj(-15)
    return (o.decompress(data) + o.flush()).decode('utf-8', 'replace')


def abs_times(text):
    out, last = [], None
    for l in text.split('\n'):
        m = re.match(r'^(\d\d):(\d\d):(\d\d) (.*)$', l)
        r = re.match(r'^\+(\d+) (.*)$', l)
        if m:
            last = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3))
            out.append(l)
        elif r and last is not None:
            last += int(r.group(1))
            out.append('%02d:%02d:%02d %s' % (last // 3600 % 24, last // 60 % 60, last % 60, r.group(2)))
        else:
            out.append(l)
    return '\n'.join(out)


def parse(raw):
    """(head, page, pages, text) of one code's bytes, or None."""
    i = raw.find(b'\n')
    if i < 0 or not raw.startswith(b'MGULOG'):
        return None
    top = raw[:i].decode('utf-8', 'replace').split(' ')
    m = re.match(r'^(\d+)/(\d+)$', top[-1])
    d = top[1][1:] if len(top) > 1 and top[1].startswith('d') else '0'
    if not m:
        return None
    return ' '.join(top[2:-1]), int(m.group(1)), int(m.group(2)), abs_times(inflate(raw[i + 1:], d))


def codes_in(path):
    import zxingcpp
    from PIL import Image, ImageOps
    img = Image.open(path)
    img = ImageOps.exif_transpose(img).convert('L')
    found = []
    for im in (img, ImageOps.autocontrast(img), img.resize((img.width // 2, img.height // 2))):
        for r in zxingcpp.read_barcodes(im):
            if r.format == zxingcpp.BarcodeFormat.QRCode and r.bytes not in found:
                found.append(r.bytes)
        if found:
            break
    return found


def main(paths):
    pages, heads = {}, set()
    for p in paths:
        for raw in codes_in(p):
            got = parse(bytes(raw))
            if not got:
                print('# %s: a code that is not a QR log' % p, file=sys.stderr)
                continue
            head, n, of, text = got
            heads.add((head, of))
            pages[n] = text
        print('# %s: %d code(s)' % (p, len(codes_in(p))), file=sys.stderr)
    of = max([o for _, o in heads] or [0])
    for h, o in sorted(heads):
        print('# %s, %d page(s)' % (h, o))
    missing = [n for n in range(1, of + 1) if n not in pages]
    if missing:
        print('# missing pages: %s' % ' '.join(map(str, missing)))
    for n in sorted(pages, reverse=True):
        print('# -- page %d' % n)
        print(pages[n])


if __name__ == '__main__':
    main(sys.argv[1:])
