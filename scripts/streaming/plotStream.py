#!/usr/bin/env python3
"""Diagrams of a streamed level's package and a drive across it (docs/streaming/design.md).

  python3 scripts/streaming/plotStream.py <extracted level root> <level> <trace.ndjson> <out dir> [--title text]

Writes <out>/top.png (the package from above: ground cells, object bounds by kind, the physics block at each swap
along the drive, the load radii round the car's last position) and <out>/drive.png (what was loaded along the drive,
from tests/lua/sim.lua --trace).
"""
import json, os, sys, glob
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Rectangle, Circle

root, level, trace_path, out = sys.argv[1:5]
title = sys.argv[sys.argv.index('--title') + 1] if '--title' in sys.argv else level
base = os.path.join(root, 'levels', level, 'stream')
man = json.load(open(os.path.join(base, 'manifest.json')))
fr = man['frame']; g = man['ground']; ob = man['objects']
mpp, x0, ytop = fr['mpp'], fr['x0'], fr['yTop']
cpx = g['cellPx']; n = g['blockPx']
os.makedirs(out, exist_ok=True)

COLORS = {'ground': '#b8c4a0', 'building': '#c0504d', 'road': '#404040', 'bridge': '#7f3fbf', 'sidewalk': '#999999',
          'rail': '#8c6d31', 'tunnel': '#2a7ab0', 'water': '#4aa3df', 'wire': '#bbbbbb', 'light': '#e6b800', 'prop': '#e377c2',
          'other': '#17becf'}
trace = [json.loads(l) for l in open(trace_path) if l.strip()]

fig, ax = plt.subplots(figsize=(11, 10), dpi=110)
# ground cells
for key in g['cells']:
    ci, cj = map(int, key.split('_'))
    xa = x0 + ci * cpx * mpp; yb = ytop - (cj * cpx + cpx - 1) * mpp
    ax.add_patch(Rectangle((xa, yb), cpx * mpp, cpx * mpp, fill=False, lw=0.3, ec='#9aa58a'))
# objects: bounds (roads as their box, ground models faint)
seen = set()
for f in sorted(glob.glob(os.path.join(base, 'objects', 'o_*.ndjson'))):
    for line in open(f):
        o = json.loads(line); b = o['__b']; k = o['__k']
        c = COLORS.get(k, '#17becf')
        if k == 'ground':
            ax.add_patch(Rectangle((b[0], b[1]), b[3] - b[0], b[4] - b[1], fill=True, fc=c, alpha=0.18, ec='none'))
        elif k == 'road' and 'nodes' in o:
            ax.plot([p[0] for p in o['nodes']], [p[1] for p in o['nodes']], color=c, lw=0.8, label=None if k in seen else k)
        else:
            ax.add_patch(Rectangle((b[0], b[1]), b[3] - b[0], b[4] - b[1], fill=False, lw=0.6, ec=c, label=None if k in seen else k))
        seen.add(k)
# forest items (a sample)
fx, fy = [], []
for f in sorted(glob.glob(os.path.join(base, 'forest', 'f_*.ndjson'))):
    for i, line in enumerate(open(f)):
        if i % 3: continue
        it = json.loads(line); fx.append(it['pos'][0]); fy.append(it['pos'][1])
ax.scatter(fx, fy, s=2, c='#2ca02c', label='trees (every 3rd)')
# the route and the block at each swap
ax.plot([t['x'] for t in trace], [t['y'] for t in trace], color='#1f77b4', lw=2, label='drive')
blocks = []
for t in trace:
    b = (t['gx0'], t['gy0'])
    if t['gx0'] is not None and (not blocks or blocks[-1] != b): blocks.append(b)
for i, (gx0, gy0) in enumerate(blocks):
    xa = x0 + gx0 * mpp; yb = ytop - (gy0 + n - 1) * mpp
    ax.add_patch(Rectangle((xa, yb), (n - 1) * mpp, (n - 1) * mpp, fill=False, lw=1.4, ls='--', ec='#ff7f0e', alpha=0.4 + 0.6 * (i + 1) / len(blocks),
                           label='physics block (each swap)' if i == 0 else None))
# radii round the last position
last = trace[-1]
for k, r in man['radii'].items():
    if k in ('ground', 'building', 'road', 'forest') and r.get('load'):
        ax.add_patch(Circle((last['x'], last['y']), r['load'], fill=False, lw=1, ls=':', ec=COLORS.get(k, '#2ca02c')))
        ax.annotate(f"{k} {r['load']} m", (last['x'] + r['load'] * 0.71, last['y'] + r['load'] * 0.71), fontsize=8, color=COLORS.get(k, '#2ca02c'))
ax.plot([last['x']], [last['y']], marker='^', ms=10, color='#1f77b4')
ax.annotate('car (end of drive)', (last['x'], last['y']), xytext=(8, -14), textcoords='offset points', fontsize=9)
W = fr['W'] * mpp; H = fr['H'] * mpp
pad = max(W, H) * 0.15
ax.set_xlim(-W / 2 - pad, W / 2 + pad); ax.set_ylim(-H / 2 - pad, H / 2 + pad)
ax.set_aspect('equal'); ax.set_xlabel('x east (m, level frame)'); ax.set_ylabel('y north (m)')
ax.set_title(f'{title}: the stream package from above\n{len(g["cells"])} ground cells of {cpx} px ({cpx * mpp:.0f} m), objects in {ob["cellM"]} m cells; physics block {n} samples ({n * mpp:.0f} m)')
ax.legend(loc='upper left', fontsize=8, ncol=2)
fig.tight_layout(); fig.savefig(os.path.join(out, 'top.png')); plt.close(fig)

# the drive
t = [p['t'] for p in trace]
kinds = sorted({k for p in trace for k in p['kinds']})
fig, axs = plt.subplots(3, 1, figsize=(11, 8.5), dpi=110, sharex=True)
for k in kinds:
    axs[0].plot(t, [p['kinds'].get(k, 0) for p in trace], label=k, color=COLORS.get(k))
axs[0].plot(t, [p['solid'] for p in trace], label='colliding TSStatics', color='black', ls='--')
axs[0].set_ylabel('objects in the scene'); axs[0].legend(fontsize=8, ncol=4)
axs[1].plot(t, [p['items'] for p in trace], color='#2ca02c', label='forest items')
axs[1].set_ylabel('forest items'); axs[1].legend(fontsize=8)
axs[2].step(t, [p['swaps'] for p in trace], where='post', label='block swaps')
axs[2].step(t, [p['reloads'] for p in trace], where='post', label='collision rebuilds')
axs[2].step(t, [p['nav'] for p in trace], where='post', label='navgraph rebuilds')
axs[2].set_ylabel('count so far'); axs[2].set_xlabel('time (s; the engine faked: tests/lua/sim.lua)'); axs[2].legend(fontsize=8)
fig.suptitle(f'{title}\na drive with the engine faked: what the streamer asks of the game, not what the game does', fontsize=10)
fig.tight_layout(); fig.savefig(os.path.join(out, 'drive.png')); plt.close(fig)
print('wrote', os.path.join(out, 'top.png'), os.path.join(out, 'drive.png'))
