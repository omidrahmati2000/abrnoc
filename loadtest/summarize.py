#!/usr/bin/env python3
"""Summarise loadtest/results/<label>/log-<R>.txt + stats-<R>.txt (written by run-steps.sh) into one table."""
import re, sys, glob
lab = sys.argv[1]
def val(txt, name, stat):
    m = re.search(re.escape(name) + r'\.*:.*?' + re.escape(stat) + r'=([\d.]+)(µs|ms|s)?', txt)
    if not m: return float('nan')
    v = float(m.group(1)); u = m.group(2)
    return v / 1000 if u == 'µs' else v * 1000 if u == 's' else v
print(f"{'R':>4} {'req/s':>6} {'read p95':>9} {'write p95':>10} {'fail %':>7} {'orders':>7} {'api cpu avg/max':>16} {'db cpu avg/max':>15}")
for f in sorted(glob.glob(f'results/{lab}/log-*.txt'), key=lambda x: int(re.findall(r'log-(\d+)', x)[0])):
    R = int(re.findall(r'log-(\d+)', f)[0]); t = open(f).read()
    rps = re.search(r'http_reqs\.*:\s+\d+\s+([\d.]+)/s', t); fail = re.search(r'http_req_failed\.*:\s+([\d.]+)%', t)
    closed = re.search(r'orders_closed\.*:\s+(\d+)', t)
    a, d = [], []
    for l in open(f'results/{lab}/stats-{R}.txt'):
        p = l.split()
        if len(p) >= 2: (a if '-api-' in p[0] else d).append(float(p[1].strip('%')))
    print(f"{R:>4} {float(rps.group(1)):6.0f} {val(t,'{ kind:read }','p(95)'):7.0f}ms {val(t,'{ kind:write }','p(95)'):8.0f}ms {float(fail.group(1)):7.2f} {int(closed.group(1)) if closed else 0:>7} {sum(a)/len(a):7.0f}/{max(a):<7.0f} {sum(d)/len(d):6.0f}/{max(d):<6.0f}")
