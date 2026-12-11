#!/usr/bin/env python3
"""Build the comparison boards (HTML) from the generated SVGs. Run after build.py, then node shoot.mjs."""
import os, re
HERE = os.path.dirname(os.path.abspath(__file__))
INK, PAPER = '#131311', '#F4F0E8'
OPT = [('a-ring', 'A', 'Cadence Ring, simplified', '5 week segments, fatter strokes, ink "now" week, solid lilac deload'),
       ('b-arc', 'B', 'Two-tone arc', 'One long arc (done) plus one verdigris segment (now), gap at 12'),
       ('c-numeral', 'C', 'Numeral in the arc', 'Barlow "L" inside an open arc: the live rest-timer language')]


def svg(path, w=None, cls='', style=''):
    s = open(os.path.join(HERE, path)).read()
    a = f' class="{cls}"' if cls else ''
    if w: a += f' width="{w}" height="{w}"'
    if style: a += f' style="{style}"'
    return s.replace('<svg ', f'<svg{a} ', 1)


def lockup_cur(mode):
    c = INK if mode == 'light' else PAPER
    acc = '#0E6B63' if mode == 'light' else '#62C8B8'
    m = svg('current/mark.svg', 48).replace('<svg', f'<svg style="color:{c};--accent:{acc}"', 1)
    w = svg('current/wordmark.svg').replace('<svg', f'<svg style="color:{c};height:48px;width:auto"', 1)
    return f'<span class="lk">{m}{w}</span>'


def lockup(slug, mode):
    return svg(f'{slug}/lockup-{mode}.svg', style='height:48px;width:auto')


APPS = [('Mail', '#3B7DD8', 'c'), ('Notes', '#E8B93C', 'l'), ('Maps', '#4FA66B', 't'), ('Photos', '#D9644A', 'f'),
        ('Clock', '#2A2A2E', 'c'), ('Music', '#C2395A', 't'), ('Camera', '#6B6F78', 'c'), ('Wallet', '#1F8A7A', 'l')]


def glyph(g):
    if g == 'c': return '<circle cx="14" cy="14" r="6" fill="#fff" fill-opacity=".92"/>'
    if g == 't': return '<path d="M14 6l8 14H6z" fill="#fff" fill-opacity=".92"/>'
    if g == 'l': return '<rect x="7" y="8" width="14" height="12" rx="2" fill="#fff" fill-opacity=".92"/>'
    return '<path d="M8 8h12M8 14h12M8 20h8" stroke="#fff" stroke-width="3" stroke-linecap="round"/>'


def generic(i):
    nm, col, g = APPS[i]
    return (f'<div class="app"><svg viewBox="0 0 28 28" class="gi"><rect width="28" height="28" rx="6.4" fill="{col}"/>{glyph(g)}</svg>'
            f'<span>{nm}</span></div>')


def phone(slug, mode, cur=False):
    icon = svg(('current/icon.svg' if cur else f'{slug}/icon-{mode}.svg'), cls='gi')
    cells = [generic(i) for i in range(4)] + [generic(4), icon and f'<div class="app">{icon}<span class="me">LiftCycle</span></div>', generic(5), generic(6)] + [generic(7), generic(0), generic(1), generic(2)]
    dock = ''.join(generic(i).replace('<span>', '<span hidden>') for i in (3, 5, 6, 7))
    return f'<div class="phone {mode}"><div class="notch"></div><div class="grid">{"".join(cells)}</div><div class="dock">{dock}</div></div>'


def sizes(slug, mode, cur=False, big=(16, 32, 48, 192)):
    out = ''
    for s in big:
        ic = svg('current/icon.svg' if cur else f'{slug}/icon-{mode}.svg', s)
        out += f'<figure>{ic}<figcaption>{s}</figcaption></figure>'
    return f'<div class="sizes {mode}">{out}</div>'


CSS = '''
@font-face{font-family:'Instrument Sans';font-weight:400 700;src:url(../../src/assets/fonts/instrument-sans-latin-wght-normal.woff2)}
@font-face{font-family:'Barlow Semi Condensed';font-weight:600;src:url(../../src/assets/fonts/barlow-semi-condensed-latin-600-normal.woff2)}
@font-face{font-family:'Barlow Semi Condensed';font-weight:700;src:url(../../src/assets/fonts/barlow-semi-condensed-latin-700-normal.woff2)}
*{box-sizing:border-box}body{margin:0;background:#F4F0E8;color:#131311;font:14px/1.4 'Instrument Sans',sans-serif;padding:32px}
h1{font:700 30px 'Barlow Semi Condensed';margin:0 0 4px}h2{font:700 22px 'Barlow Semi Condensed';margin:0}
.sub{color:#5a574d;margin:0 0 20px}.note{color:#5a574d;font-size:13px}
.row{display:grid;grid-template-columns:200px 1fr;gap:20px;padding:22px 0;border-top:1px solid #DDD5C5}
.cells{display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start}
.card{border-radius:20px;padding:20px;display:flex;flex-direction:column;gap:14px;align-items:flex-start;justify-content:center}
.card.light{background:#F4F0E8;border:1px solid #DDD5C5}.card.dark{background:#131311;border:1px solid #35342C}
.lk{display:inline-flex;align-items:center;gap:8px}
.icons{display:flex;gap:14px;align-items:flex-end}
.sizes{display:flex;gap:14px;align-items:flex-end}.sizes figure{margin:0;display:flex;flex-direction:column;align-items:center;gap:6px}
.sizes figcaption{font:600 11px 'Instrument Sans';opacity:.6}.dark{color:#F4F0E8}
.phone{width:230px;height:420px;border-radius:34px;padding:34px 14px 14px;position:relative;display:flex;flex-direction:column;justify-content:space-between;border:5px solid #2b2a26}
.phone.light{background:linear-gradient(160deg,#E9DFCB,#D5DDD3)}.phone.dark{background:linear-gradient(160deg,#25241F,#161a19);color:#F4F0E8}
.notch{position:absolute;top:8px;left:50%;width:60px;height:14px;margin-left:-30px;border-radius:9px;background:#0b0b0a}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px 6px}.app{display:flex;flex-direction:column;align-items:center;gap:4px;font-size:9.5px}
.gi{width:46px;height:46px;display:block}.app span.me{font-weight:700}
.dock{display:flex;justify-content:space-around;background:rgba(255,255,255,.28);border-radius:22px;padding:10px 4px}.dark .dock{background:rgba(255,255,255,.1)}
.lab{font:700 12px 'Instrument Sans';letter-spacing:.06em;text-transform:uppercase;opacity:.55}
.cur{opacity:.9}
.mask{position:relative;width:192px;height:192px;overflow:hidden}.mask svg{display:block;width:192px;height:192px}
.mask .circ{position:absolute;inset:0;border-radius:50%;box-shadow:0 0 0 400px rgba(244,240,232,.8);}
.mask .safe{position:absolute;left:10%;top:10%;width:80%;height:80%;border-radius:50%;border:1.5px dashed #B0263A}
.masks{display:flex;gap:18px;align-items:center}.big{display:flex;gap:24px;align-items:flex-end;flex-wrap:wrap}
'''


def page(body, w):
    return f'<!doctype html><meta charset="utf-8"><title>Logo options</title><style>{CSS}body{{width:{w}px}}</style>{body}'


def overview():
    rows = ''
    items = [('current', '', 'Current (live)', 'Fraunces wordmark, 6-segment ring on #10302C tile', True)] + [(s, k, t, d, False) for s, k, t, d in OPT]
    for slug, key, title, desc, cur in items:
        def lk(m):
            return lockup_cur(m) if cur else lockup(slug, m)
        icon = lambda m, s: svg('current/icon.svg' if cur else f'{slug}/icon-{m}.svg', s)
        rows += f'''<div class="row"><div><h2>{(key + '. ') if key else ''}{title.split('. ')[-1]}</h2><p class="note">{desc}</p></div>
<div class="cells">
<div class="card light"><span class="lab">Lockup light</span>{lk('light')}<div class="sizes light">{''.join(f'<figure>{icon("light", s)}<figcaption>{s}</figcaption></figure>' for s in (16, 32, 48))}</div></div>
<div class="card dark"><span class="lab">Lockup dark</span>{lk('dark')}<div class="sizes dark">{''.join(f'<figure>{icon("dark", s)}<figcaption>{s}</figcaption></figure>' for s in (16, 32, 48))}</div></div>
<div class="card light"><span class="lab">Icon light / dark 192</span><div class="icons">{icon("light", 128)}{icon("dark", 128) if not cur else icon("dark", 128)}</div></div>
{phone(slug, 'light', cur)}{phone(slug, 'dark', cur)}
</div></div>'''
    return page(f'<h1>LiftCycle logo options</h1><p class="sub">Warm paper #F4F0E8, warm ink #131311, verdigris #0E6B63 / #62C8B8, lilac for deload. Barlow Semi Condensed wordmark.</p>{rows}', 1700)


def detail(slug, key, title, desc):
    def lk(m): return lockup(slug, m)
    def mk(m, s): return svg(f'{slug}/mark-{m}.svg', s)
    def ic(m, s, mask=False): return svg(f'{slug}/icon-{"maskable-" if mask else ""}{m}.svg', s)
    maskrow = ''
    for m in ('light', 'dark'):
        maskrow += f'<div class="mask">{ic(m, 192, True)}<div class="circ"></div><div class="safe"></div></div>'
        maskrow += f'<div class="mask" style="border-radius:22%;overflow:hidden">{ic(m, 192, True)}</div>'
    body = f'''<h1>{key}. {title}</h1><p class="sub">{desc}</p>
<div class="cells">
<div class="card light"><span class="lab">Mark + lockup, light</span>{mk('light', 96)}{lk('light')}</div>
<div class="card dark"><span class="lab">Mark + lockup, dark</span>{mk('dark', 96)}{lk('dark')}</div>
</div>
<div class="row" style="grid-template-columns:1fr"><div class="cells">
<div class="card light"><span class="lab">Sizes light 16 / 32 / 48 / 192</span>{sizes(slug, 'light')}</div>
<div class="card dark"><span class="lab">Sizes dark</span>{sizes(slug, 'dark')}</div>
</div></div>
<div class="big"><div class="card light"><span class="lab">512</span>{ic('light', 300)}</div><div class="card dark"><span class="lab">512 dark</span>{ic('dark', 300)}</div>
<div class="card light"><span class="lab">Maskable: circle mask with dashed 80% safe zone, then squircle mask</span><div class="masks">{maskrow}</div></div></div>
<div class="row" style="grid-template-columns:1fr"><div class="cells">{phone(slug, 'light')}{phone(slug, 'dark')}</div></div>'''
    return page(body, 1500)


if __name__ == '__main__':
    open(f'{HERE}/board-options.html', 'w').write(overview())
    for slug, key, title, desc in OPT:
        open(f'{HERE}/board-{slug}.html', 'w').write(detail(slug, key, title, desc))
    print('boards ok')
