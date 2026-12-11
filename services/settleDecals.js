// Decals laid on the ground before the terrain steps were done, settled onto the finished ground.
//
// The path builder (beamngPedestrian.js) draws footpaths, cycleways, service roads and pedestrian streets at the
// ground's height when the roads are laid. The terrain steps after it change that ground: the structure solver grades
// the service roads in its graph and the ground is shaped to its profile, sidewalks and junctions are graded. Those
// decals have no road of their own in the solver's graph (applySolvedHeights never moves them), so they kept the old
// height: on a steep slope the ground ended 1-9 m over them, the paths buried (Kent Ridge, Singapore, 2026-12-11; seen
// first as 4-7 m steps at a chunk seam, the next chunk having laid its side on this one's finished ground).

/** How high a settled decal sits over the ground: as the path builder lays it (geoToWorldPoint's zOffset). */
export const SETTLE_LIFT_M = 0.1;

/**
 * Settle every decal marked `__settle` (non-enumerable, set by the path builder) onto the ground: each node's height
 * becomes drapeAt(x, y) + lift, drapeAt in the same heights as the nodes (over the terrain's minimum). groups: the
 * decal-road scene tree (SimGroups with __items). Returns { decals, nodes, moved (over 5 cm), up, down (the largest
 * rise and fall, metres), over05 (nodes moved more than 0.5 m), worstUp, worstDown ({ name, x, y, from, to }: where) }.
 */
export function settleOntoGround(groups, drapeAt, { lift = SETTLE_LIFT_M } = {}) {
  const stats = { decals: 0, nodes: 0, moved: 0, up: 0, down: 0, over05: 0, worstUp: null, worstDown: null };
  const walk = (items) => {
    for (const d of items || []) {
      if (Array.isArray(d?.__items)) walk(d.__items);
      if (!d?.__settle || !Array.isArray(d.nodes)) continue;
      stats.decals++;
      for (const n of d.nodes) {
        const g = drapeAt(n[0], n[1]);
        if (!Number.isFinite(g)) continue;
        const z = g + lift; const dz = z - n[2];
        stats.nodes++;
        if (Math.abs(dz) > 0.05) stats.moved++;
        if (Math.abs(dz) > 0.5) stats.over05++;
        if (dz > stats.up) { stats.up = dz; stats.worstUp = { name: d.name, x: n[0], y: n[1], from: n[2], to: z }; }
        if (-dz > stats.down) { stats.down = -dz; stats.worstDown = { name: d.name, x: n[0], y: n[1], from: n[2], to: z }; }
        n[2] = z;
      }
      if (Array.isArray(d.position) && d.nodes.length) d.position = [d.nodes[0][0], d.nodes[0][1], d.nodes[0][2]];
    }
  };
  walk(groups);
  return stats;
}
