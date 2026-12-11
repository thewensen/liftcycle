#!/usr/bin/env python3
"""Generate the LiftCycle logo options (SVGs) and the comparison board HTML.
Run: python3 design/logo/build.py   (needs fontTools + brotli). Render: node design/logo/shoot.mjs
"""
import math, os
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen

HERE = os.path.dirname(os.path.abspath(__file__))
FONTS = os.path.join(HERE, '../../src/assets/fonts')
INK, PAPER, VERD, MINT, LILAC_L, LILAC_D, DEEP = '#131311', '#F4F0E8', '#0E6B63', '#62C8B8', '#5C529E', '#B3A9EC', '#10302C'


def n(x):
    s = f'{x:.1f}'.rstrip('0').rstrip('.')
    return '0' if s in ('-0', '') else s


def pt(cx, cy, r, deg):
    a = math.radians(deg)
    return cx + r * math.sin(a), cy - r * math.cos(a)


def arc(cx, cy, r, w, a0, a1, **kw):
    """Round-capped arc; a0..a1 are the VISIBLE ends (caps included), clockwise from 12 o'clock."""
    cap = math.degrees(w / 2 / r)
    a0, a1 = a0 + cap, a1 - cap
    x0, y0 = pt(cx, cy, r, a0)
    x1, y1 = pt(cx, cy, r, a1)
    large = 1 if a1 - a0 > 180 else 0
    at = f'stroke="{kw["c"]}"'
    if kw.get('op', 1) != 1: at += f' stroke-opacity="{kw["op"]}"'
    if kw.get('dash'): at += f' stroke-dasharray="{kw["dash"]}"'
    return (f'<path d="M{n(x0)} {n(y0)}A{n(r)} {n(r)} 0 {large} 1 {n(x1)} {n(y1)}" fill="none" {at} '
            f'stroke-width="{n(w)}" stroke-linecap="round"/>')


# ---------- font -> outlines ----------
def load(w):
    f = TTFont(os.path.join(FONTS, f'barlow-semi-condensed-latin-{w}-normal.woff2'))
    return f, f.getGlyphSet(), f.getBestCmap()


def glyph_path(gs, name, x, y, s):
    pen = SVGPathPen(gs, ntos=lambda v: n(v))
    gs[name].draw(TransformPen(pen, (s, 0, 0, -s, x, y)))
    return pen.getCommands()


def gbounds(gs, name):
    bp = BoundsPen(gs); gs[name].draw(bp); return bp.bounds


# ---------- option geometry (icon space 512, centre 256) ----------
# Each option returns (svg_elements, extent_from_centre) for colours c and scale k about (cx,cy).
def slots(vis0, vis1, count, gap):
    """Split visible range vis0..vis1 into count slots with `gap` degrees between."""
    span = (vis1 - vis0 - gap * (count - 1)) / count
    return [(vis0 + i * (span + gap), vis0 + i * (span + gap) + span) for i in range(count)]


def opt_a(cx, cy, k, d):
    r, w, wn = 148 * k, 54 * k, 62 * k
    s = slots(16, 344, 5, 8)
    c = d['A']
    parts = [arc(cx, cy, r, w, *s[0], c=c['done']), arc(cx, cy, r, w, *s[1], c=c['done']),
             arc(cx, cy, r, wn, *s[2], c=c['now']), arc(cx, cy, r, w, *s[3], c=c['done'], op=0.4),
             arc(cx, cy, r, w, *s[4], c=c['deload'])]
    return parts, (148 + 31) * k


def opt_b(cx, cy, k, d):
    r, w = 150 * k, 66 * k
    c = d['B']
    parts = [arc(cx, cy, r, w, 14, 246, c=c['done']), arc(cx, cy, r, w, 258, 346, c=c['now'])]
    return parts, (150 + 33) * k


def opt_c(cx, cy, k, d):
    r, w = 172 * k, 46 * k
    c = d['C']
    parts = [arc(cx, cy, r, w, 20, 340, c=c['ring'])]
    # Barlow Semi Condensed 700 "L", optically centred
    f, gs, cm = load(700)
    b = gbounds(gs, cm[ord('L')])
    h = 200 * k
    s = h / (b[3] - b[1])
    gw = (b[2] - b[0]) * s
    x = cx - gw / 2 - b[0] * s + 4 * k  # nudge right: the L's weight sits left
    y = cy + h / 2 + b[1] * s + 0
    parts.append(f'<path d="{glyph_path(gs, cm[ord("L")], x, y, s)}" fill="{c["glyph"]}"/>')
    return parts, (172 + 23) * k


OPTS = {
    'a-ring': dict(fn=opt_a, key='A', title='A. Cadence Ring, simplified',
                   tile={'light': VERD, 'dark': INK}),
    'b-arc': dict(fn=opt_b, key='B', title='B. Two-tone arc',
                  tile={'light': PAPER, 'dark': INK}),
    'c-numeral': dict(fn=opt_c, key='C', title='C. Numeral in the arc',
                      tile={'light': INK, 'dark': DEEP}),
}

COL = {  # per mode, per option, per role
    'light': {
        'A': dict(done=PAPER, now='#A6EBDD', deload=LILAC_D),
        'B': dict(done=INK, now=VERD),
        'C': dict(ring=MINT, glyph=PAPER),
    },
    'dark': {
        'A': dict(done=PAPER, now=MINT, deload=LILAC_D),
        'B': dict(done=PAPER, now=MINT),
        'C': dict(ring=MINT, glyph=PAPER),
    },
}
# Mark on a plain page (no tile): light page = paper bg, dark page = ink bg
MARK = {
    'light': {'A': dict(done=INK, now=VERD, deload=LILAC_L), 'B': dict(done=INK, now=VERD),
              'C': dict(ring=VERD, glyph=INK)},
    'dark': {'A': dict(done=PAPER, now=MINT, deload=LILAC_D), 'B': dict(done=PAPER, now=MINT),
             'C': dict(ring=MINT, glyph=PAPER)},
}


def svg(vb, body, extra=''):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {vb} {vb}"{extra}>{body}</svg>'


def make_icon(o, mode, maskable=False):
    parts, ext = o['fn'](256, 256, 1, {o['key']: COL[mode][o['key']]})
    k = 1.0
    if maskable:  # keep everything inside the 40% safe-zone radius with a margin
        k = min(1.0, 190 / ext)
        parts, ext = o['fn'](256, 256, k, {o['key']: COL[mode][o['key']]})
        assert ext <= 204.8, ext
    rx = 0 if maskable else 112
    return svg(512, f'<rect width="512" height="512" rx="{rx}" fill="{o["tile"][mode]}"/>' + ''.join(parts)), ext * (1 if not maskable else 1)


def make_mark(o, mode):
    _, ext = o['fn'](48, 48, 1, {o['key']: MARK[mode][o['key']]})
    k = 45 / ext
    parts, _ = o['fn'](48, 48, k, {o['key']: MARK[mode][o['key']]})
    return svg(96, ''.join(parts))


def make_lockup(o, mode):
    # mark (48 box) + "lıftcycle" in Barlow Semi Condensed 600 with an accent dot
    f, gs, cm = load(600)
    _, ext = o['fn'](24, 24, 1, {o['key']: MARK[mode][o['key']]})
    k = 22 / ext
    mark, _ = o['fn'](24, 24, k, {o['key']: MARK[mode][o['key']]})
    ink = INK if mode == 'light' else PAPER
    acc = VERD if mode == 'light' else MINT
    size = 50
    s = size / 1000
    trk = 0.5
    names = [cm[ord(ch)] if ch != 'i' else cm[0x131] for ch in 'liftcycle']
    xb = gbounds(gs, cm[ord('x')])
    lb = gbounds(gs, cm[ord('l')])
    xh, asc = xb[3] * s, lb[3] * s
    base = 24 + xh / 2 + 1  # centre x-height band on the mark centre
    x = 24 + 24 + 8
    d = ''
    dot = None
    for ch, nm in zip('liftcycle', names):
        d += glyph_path(gs, nm, x, base, s)
        if ch == 'i':
            b = gbounds(gs, nm)
            stem = (b[2] - b[0]) * s
            dot = (x + (b[0] + b[2]) / 2 * s, base - xh - stem * 0.78, stem * 0.62)
        x += gs[nm].width * s + trk
    width = n(x - trk + 2)
    body = (f'<g transform="translate(1 1) scale(1)">{"".join(mark)}</g>'
            if False else ''.join(mark).replace('<path', '<path', 1))
    out = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} 48">{body}'
           f'<path d="{d}" fill="{ink}"/><circle cx="{n(dot[0])}" cy="{n(dot[1])}" r="{n(dot[2])}" fill="{acc}"/></svg>')
    return out


def write(path, s):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'w').write(s)


def main():
    for slug, o in OPTS.items():
        for mode in ('light', 'dark'):
            write(f'{HERE}/{slug}/icon-{mode}.svg', make_icon(o, mode)[0])
            write(f'{HERE}/{slug}/icon-maskable-{mode}.svg', make_icon(o, mode, True)[0])
            write(f'{HERE}/{slug}/mark-{mode}.svg', make_mark(o, mode))
            write(f'{HERE}/{slug}/lockup-{mode}.svg', make_lockup(o, mode))
    print('ok')


if __name__ == '__main__':
    main()
