#!/usr/bin/env python3
"""Builds the competition medians and percentiles in src/engine/ranks.ts.

Source: OpenPowerlifting (https://gitlab.com/openpowerlifting/opl-data), whose meet data is public domain.
  git clone --depth 1 --filter=blob:none --sparse https://gitlab.com/openpowerlifting/opl-data.git opl
  cd opl && git sparse-checkout set meet-data/usapl meet-data/apu meet-data/cpu
  python3 scripts/build-lift-standards.py opl

Raw (no supportive kit) results from drug-tested federations in the US, Australia and Canada. Each lifter counts
once per lift, at their best for their size. Known ages outside 18-49 and youth or teen divisions are left out.
"""
import csv
import glob
import statistics
import sys

FEDS = ('usapl', 'apu', 'cpu')
YOUNG = ('youth', 'teen', 'hs', 'sub-junior', '-y', '-t')
BINS = {'M': range(60, 131, 10), 'F': range(50, 111, 10)}
PCTS = (1, 2, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 99)


def number(x):
    try:
        return float(x or 0)
    except ValueError:
        return 0.0


def quantile(xs, p):
    i = (len(xs) - 1) * p / 100
    a = int(i)
    return xs[a] + (xs[min(a + 1, len(xs) - 1)] - xs[a]) * (i - a)


def interpolate(table, bw):
    keys = sorted(table)
    bw = min(max(bw, keys[0]), keys[-1])
    for a, b in zip(keys, keys[1:]):
        if bw <= b:
            return table[a] + (table[b] - table[a]) * (bw - a) / (b - a)


best = {}
for fed in FEDS:
    for path in glob.glob(f'{sys.argv[1]}/meet-data/{fed}/**/entries.csv', recursive=True):
        with open(path, encoding='utf8') as f:
            for r in csv.DictReader(f):
                bw, age = number(r.get('BodyweightKg')), number(r.get('Age'))
                if r.get('Equipment') != 'Raw' or r.get('Place') == 'DQ' or r.get('Sex') not in BINS or bw < 40:
                    continue
                if (age and not 18 <= age < 50) or (not age and any(x in (r.get('Division') or '').lower() for x in YOUNG)):
                    continue
                for lift in ('Squat', 'Bench', 'Deadlift'):
                    kg = number(r.get(f'Best3{lift}Kg'))
                    key = (r['Sex'], lift, r['Name'])
                    score = kg / bw ** 0.66
                    if kg > 0 and (key not in best or score > best[key][0]):
                        best[key] = (score, kg, bw)

for sex, bins in BINS.items():
    for lift in ('Squat', 'Bench', 'Deadlift'):
        rows = [(kg, bw) for (s, l, _), (_, kg, bw) in best.items() if s == sex and l == lift]
        medians, top = {}, 0
        for b in bins:
            top = max(top, round(statistics.median(kg for kg, bw in rows if b - 5 <= bw < b + 5)))
            medians[b] = top  # a heavier lifter is never held to less
        shares = sorted(kg / interpolate(medians, bw) for kg, bw in rows if bins[0] - 5 <= bw < bins[-1] + 5)
        print(sex, lift, len(rows), 'lifters', list(medians.values()), [round(quantile(shares, p), 2) for p in PCTS])
