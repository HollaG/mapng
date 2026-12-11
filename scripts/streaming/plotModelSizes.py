# Triangles per model in a streamed level, before and after a change: how long the game's main thread is held when
# the streamer first shows each model (~3 ms per 1,000 triangles, BeamNG.Earth's probe: 415 ms for 131 k).
# Input: JSON rows [kind, bytes, triangles, nodes, path] per .dae (scratch: read from the level zip).
# Usage: python3 plotModelSizes.py before.json [after.json] out.png
import json, sys
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

args = sys.argv[1:]
out = args.pop()
runs = [(p, json.load(open(p))) for p in args]
kinds = ['ground', 'bld', 'sidewalks']
labels = {'ground': 'Ground', 'bld': 'Buildings', 'sidewalks': 'Sidewalks'}
MS_PER_KTRI = 415 / 131.072
colors = ['#8a8f98', '#2f6fdb']

fig, axes = plt.subplots(1, 3, figsize=(13, 4.2), sharey=False)
for ax, k in zip(axes, kinds):
    for i, (name, rows) in enumerate(runs):
        t = sorted(r[2] for r in rows if r[0] == k)
        if not t:
            continue
        n = len(t)
        ys = [100 * (j + 1) / n for j in range(n)]
        tag = 'before' if i == 0 else 'after'
        ax.plot([v / 1000 for v in t], ys, color=colors[i % 2], lw=2,
                label=f'{tag}: {n} models, median {t[n // 2] / 1000:.0f} k, max {t[-1] / 1000:.0f} k')
    ax.axvline(13, color='#c4c4c4', lw=1, ls='--')
    ax.text(13, 50, ' BeamNG.Earth\n tiles ≤ 13 k', fontsize=8, color='#666')
    ax.set_title(labels[k])
    ax.set_xlabel('triangles per model (thousands)')
    sec = ax.secondary_xaxis('top', functions=(lambda x: x * MS_PER_KTRI, lambda m: m / MS_PER_KTRI))
    sec.set_xlabel('first-show time (ms, est.)', fontsize=8)
    ax.grid(alpha=0.25)
    ax.legend(fontsize=8, loc='lower right')
axes[0].set_ylabel('% of models at or below')
fig.suptitle('Streamed level, 16 km of central Singapore at 2 m/px: model sizes', fontsize=11)
fig.tight_layout()
fig.savefig(out, dpi=130)
print(out)
