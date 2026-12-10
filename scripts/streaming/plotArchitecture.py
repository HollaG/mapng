#!/usr/bin/env python3
"""The streamed level's architecture as a picture (docs/streaming/img/architecture.png).
  python3 scripts/streaming/plotArchitecture.py <out.png>"""
import sys
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch

fig, ax = plt.subplots(figsize=(13, 7.2), dpi=110)
ax.set_xlim(0, 13); ax.set_ylim(0, 7.2); ax.axis('off')
def box(x, y, w, h, text, fc):
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle='round,pad=0.05', fc=fc, ec='#333333', lw=1))
    ax.text(x + w / 2, y + h / 2, text, ha='center', va='center', fontsize=8.5, wrap=True)
def arrow(x0, y0, x1, y1, text=''):
    ax.annotate('', xy=(x1, y1), xytext=(x0, y0), arrowprops=dict(arrowstyle='->', lw=1.3, color='#333333'))
    if text: ax.text((x0 + x1) / 2, (y0 + y1) / 2 + 0.12, text, ha='center', fontsize=7.5, color='#333333')
ax.text(0.2, 6.9, 'MapNG (desktop app, at export)', fontsize=11, weight='bold')
ax.text(7.0, 6.9, 'BeamNG.drive (at play, every frame)', fontsize=11, weight='bold')
box(0.2, 5.4, 2.6, 1.1, 'Generate: the level cut in\nchunks of 2048 px\n(256 px overlap; cache only)', '#e8f0fb')
box(0.2, 3.9, 2.6, 1.1, 'each chunk exported as now\n(ground as models, seams\nblended to its neighbours)', '#e8f0fb')
box(3.3, 3.9, 3.2, 2.6, 'chunk merge, stream mode\n(chunkMerge.js + streamPackage.js)\n\n- level-wide objects -> scene\n- objects, roads (joined at seams)\n  -> 512 m cells, with bounds, kind\n- forest items -> 512 m cells\n- final heights + layers\n  -> 256 px height cells\n- start block -> terrain.ter', '#fff4dc')
box(0.2, 0.4, 6.3, 3.0, 'level zip  levels/<L>/\n\nmain/ (sky, sun, water plane, spawn, the TerrainBlock)\nchunks/<key>/ (models, textures: as a merged level)\nstream/manifest.json  (frame, cells, height encoding, radii)\nstream/ground/g_i_j.bin  (u16 heights + u8 layers, rows from the south)\nstream/objects/o_i_j.ndjson  (one object a line: __b bounds, __k kind)\nstream/forest/f_i_j.ndjson\n+ lua/ge/extensions/mapng/*.lua, scripts/mapng_streamer/modScript.lua', '#eef7e8')
arrow(1.5, 5.4, 1.5, 5.0); arrow(2.8, 4.45, 3.3, 4.45); arrow(4.9, 3.9, 4.9, 3.4)
box(7.0, 5.4, 2.7, 1.1, 'car position + velocity\n(getPlayerVehicle)\nevery frame', '#fbe8e8')
box(10.1, 5.4, 2.7, 1.1, 'plan every 0.25 s:\ncells in reach, objects\nin / out of their radius', '#fbe8e8')
box(7.0, 3.4, 2.7, 1.6, 'physics block\n1024² hidden TerrainBlock\ncomposed from 16 cells,\na cell a step; swap by\nterrainFile + postApply', '#f3e8fb')
box(10.1, 3.4, 2.7, 1.6, 'work queue, 2 ms a frame\n(8 ms filling): delete,\nread cell, collision on/off,\ncreate nearest first,\nforest pool', '#f3e8fb')
box(7.0, 1.3, 2.7, 1.6, 'be:reloadCollision\nthrottled: 6 s, 1 s urgent,\n30 s deletes only\n(colliders near the car only)', '#e8fbf3')
box(10.1, 1.3, 2.7, 1.6, 'map.reset() navgraph\nfrom the roads loaded,\nevery 10 s at most\nrebase (off by default)', '#e8fbf3')
arrow(9.7, 5.95, 10.1, 5.95); arrow(11.45, 5.4, 11.45, 5.0); arrow(8.35, 5.4, 8.35, 5.0, '')
arrow(11.45, 3.4, 11.45, 2.9); arrow(10.1, 4.2, 9.7, 3.0); arrow(6.5, 1.9, 7.0, 4.0, 'reads (io.open rb)')
fig.savefig(sys.argv[1], bbox_inches='tight')
print('wrote', sys.argv[1])
