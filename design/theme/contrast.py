#!/usr/bin/env python3
"""WCAG contrast + muscle-colour distinctness check. Usage: python3 contrast.py  (reads tokens.css next to it)."""
import re, sys, itertools, pathlib
css = pathlib.Path(__file__).with_name('tokens.css').read_text()
def block(start):
    i = css.index(start); j = css.index('{', i); d = 1; k = j + 1
    while d:
        d += {'{':1,'}':-1}.get(css[k],0); k += 1
    return css[j+1:k-1]
def vars_(b): return dict(re.findall(r'--([a-z0-9-]+):(#[0-9A-Fa-f]{6})', b))
light = vars_(block(':root{')); dark = vars_(block(':root[data-theme="dark"]'))
def lin(c): c/=255; return c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4
def rgb(h): return [int(h[i:i+2],16) for i in (1,3,5)]
def L(h): r,g,b=map(lin,rgb(h)); return .2126*r+.7152*g+.0722*b
def cr(a,b): x,y=sorted((L(a),L(b)),reverse=True); return (x+.05)/(y+.05)
def lab(h):
    r,g,b=map(lin,rgb(h)); X=(.4124*r+.3576*g+.1805*b)/.95047; Y=.2126*r+.7152*g+.0722*b; Z=(.0193*r+.1192*g+.9505*b)/1.08883
    f=lambda t: t**(1/3) if t>.008856 else 7.787*t+16/116
    return 116*f(Y)-16,500*(f(X)-f(Y)),200*(f(Y)-f(Z))
def sim(h,m):
    c=[lin(x) for x in rgb(h)]; o=[sum(m[i][j]*c[j] for j in range(3)) for i in range(3)]
    return '#'+''.join('%02x'%round(255*(12.92*v if v<=.0031308 else 1.055*max(0,min(1,v))**(1/2.4)-.055)) for v in map(lambda v:max(0,min(1,v)),o))
DEUT=[[.367,.861,-.228],[.280,.673,.047],[-.012,.043,.969]]; PROT=[[.152,1.053,-.205],[.115,.786,.099],[-.004,-.048,1.052]]
def de(a,b): return sum((x-y)**2 for x,y in zip(lab(a),lab(b)))**.5
muscles=['chest','back','shoulders','biceps','triceps','quads','hamstrings','glutes','calves']
text_pairs=[('text','bg'),('text','surface'),('text','surface-2'),('text-2','bg'),('text-2','surface'),('text-2','surface-2'),('text-3','surface'),
 ('accent','bg'),('accent','surface'),('accent','accent-soft'),('accent-ink','accent'),('accent-hi','surface'),
 ('go','surface'),('go','go-soft'),('warn','surface'),('warn','warn-soft'),('danger','surface'),('danger','danger-soft'),
 ('light','surface'),('light','light-soft'),('text','light-soft'),('text','warn-soft'),('text','danger-soft'),('text','go-soft'),('text','accent-soft')]
ui_pairs=[('line-strong','bg'),('line-strong','surface'),('accent','surface'),('accent','surface-2'),('go','surface'),('warn','surface'),('danger','surface'),('light','surface'),
 ('c1','surface'),('c2','surface'),('c3','surface'),('c4','surface'),('c5','surface')]+[('m-'+m,'surface') for m in muscles]
fail=0
for name,P in (('LIGHT',light),('DARK',dark)):
    print(f'== {name}')
    for a,b in text_pairs:
        r=cr(P[a],P[b]); need=3.0 if a=='text-3' else 4.5; ok=r>=need; fail+=not ok
        print(f'  text {a:10s} on {b:11s} {r:5.2f}  {"ok" if ok else "FAIL (<%.1f)"%need}')
    for a,b in ui_pairs:
        r=cr(P[a],P[b]); ok=r>=3; fail+=not ok
        print(f'  ui   {a:10s} on {b:11s} {r:5.2f}  {"ok" if ok else "FAIL (<3)"}')
    for label,fn in (('normal',lambda h:h),('deuteranopia',lambda h:sim(h,DEUT)),('protanopia',lambda h:sim(h,PROT))):
        d=sorted((de(fn(P['m-'+a]),fn(P['m-'+b])),a,b) for a,b in itertools.combinations(muscles,2))
        print(f'  muscle dE76 min ({label}): '+', '.join(f'{x:.0f} {a}/{b}' for x,a,b in d[:3]))
print('FAILURES:',fail); sys.exit(1 if fail else 0)
