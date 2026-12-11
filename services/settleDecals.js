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
 * How far a node may come down onto the ground. Up, always: a path the terrain steps buried. Down, only this far: the
 * ground falls away from a path laid on it where it was dug out, a river's bed, a cutting, room under a deck, and the
 * path's end at the water's edge was taken 16 m down into the Singapore River's bed (Boat Quay, 2026-12-11).
 */
export const SETTLE_MAX_FALL_M = 1;

/**
 * Settle every decal marked `__settle` (non-enumerable, set by the path builder) onto the ground: each node's height
 * becomes drapeAt(x, y) + lift (but at most maxFall below where it was), drapeAt in the same heights as the nodes (over the terrain's minimum). groups: the
 * decal-road scene tree (SimGroups with __items). Returns { decals, nodes, moved (over 5 cm), up, down (the largest
 * rise and fall, metres), over05 (nodes moved more than 0.5 m), held (nodes stopped maxFall down, the ground further below), worstUp, worstDown ({ name, x, y, from, to }: where) }.
 */
export function settleOntoGround(groups, drapeAt, { lift = SETTLE_LIFT_M, maxFall = SETTLE_MAX_FALL_M } = {}) {
  const stats = { decals: 0, nodes: 0, moved: 0, up: 0, down: 0, over05: 0, held: 0, worstUp: null, worstDown: null };
  const walk = (items) => {
    for (const d of items || []) {
      if (Array.isArray(d?.__items)) walk(d.__items);
      if (!d?.__settle || !Array.isArray(d.nodes)) continue;
      stats.decals++;
      for (const n of d.nodes) {
        const g = drapeAt(n[0], n[1]);
        if (!Number.isFinite(g)) continue;
        let z = g + lift;
        if (z < n[2] - maxFall) { z = n[2] - maxFall; stats.held++; }
        const dz = z - n[2];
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
