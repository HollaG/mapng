// Scene records that span chunks are staged until their level-wide files can be written.

/** A group's folder: the items file of SimGroup `name` listed in `path` (the game's level format: a folder per group). */
export const childItemsPath = (path, name) => path.replace(/items\.level\.json$/, `${name}/items.level.json`);

/**
 * The scene files and group lines a streamed level keeps: those with something in them. files: Map path -> { groups:
 * Set of SimGroup names listed there, solid: how many other objects stay there (roads and everything streamed not
 * counted) }. A group lives when its folder holds something or a living group; a file is written when it does. Returns
 * { liveFiles: Set of paths, deadGroups: Set of `${path}\n${name}`, dropped }. (A streamed 16 km level kept 68,078 empty
 * folders, and each load waited 337 s for the game's road map: in game 2026-12-12.)
 */
export function liveGroups(files) {
  const memo = new Map();
  const live = (path) => {
    if (memo.has(path)) return memo.get(path);
    memo.set(path, false);           // (a cycle is dead, not endless)
    const f = files.get(path);
    let alive = !!f && f.solid > 0;
    if (f) for (const g of f.groups) if (live(childItemsPath(path, g))) alive = true;
    memo.set(path, alive);
    return alive;
  };
  const liveFiles = new Set(); const deadGroups = new Set(); let dropped = 0;
  for (const path of files.keys()) if (live(path)) liveFiles.add(path);
  for (const [path, f] of files) {
    for (const g of f.groups) if (!live(childItemsPath(path, g))) { deadGroups.add(`${path}\n${g}`); dropped++; }
  }
  return { liveFiles, deadGroups, dropped };
}

export function createChunkSceneStaging(scratch, putStream) {
  const items = new Map();
  const decals = new Map();
  let decalHeader;
  let hasDecals = false;
  const joined = new Map();
  let droppedGroups = 0;
  // Every staged DecalRoad, packed: its two ends (x, y, z, width), drivability, and where its line is in the scratch.
  // A record of objects per road held ~1 GB of the export's heap by chunk 150 of a 49 km level (~1.75 M roads); packed,
  // 100 bytes a road. Only roads with an end near another chunk's end become records, at the join (roads()).
  // (F: x0 y0 z0 w0 x1 y1 z1 w1 drivability offset; U: material chunk flags file length. The offset into the staged
  // geometry is a double: the road geometry of a 49 km level is 2.35 GiB, and a 32-bit offset would wrap past 4 GiB
  // and read another road's line)
  const NF = 10; const NU = 5;
  let F = new Float64Array(NF * 4096); let U = new Uint32Array(NU * 4096); let roadCount = 0;
  const materialIds = new Map(); const materialList = [];
  const chunkIds = new Map(); const chunkList = [];
  const fileIds = new Map(); const fileList = [];
  const idOf = (map, list, v) => { let id = map.get(v); if (id === undefined) { id = list.length; list.push(v); map.set(v, id); } return id; };
  const num = (v) => (v === undefined || v === null ? NaN : Number(v));
  function packRoad(o, ref) {
    if ((roadCount + 1) * NF > F.length) {
      const f = new Float64Array(F.length * 2); f.set(F); F = f;
      const u = new Uint32Array(U.length * 2); u.set(U); U = u;
    }
    const i = roadCount++; const a = o.nodes[0]; const b = o.nodes[o.nodes.length - 1];
    for (let k = 0; k < 4; k++) { F[i * NF + k] = num(a[k]); F[i * NF + 4 + k] = num(b[k]); }
    F[i * NF + 8] = num(o.drivability);
    U[i * NU] = idOf(materialIds, materialList, o.material);
    U[i * NU + 1] = idOf(chunkIds, chunkList, String(o.name).split('_c').at(-1));
    U[i * NU + 2] = (o.oneWay === undefined ? 0 : 1) | (o.oneWay ? 2 : 0) | (o.overObjects ? 4 : 0);
    F[i * NF + 9] = ref.offset;
    U[i * NU + 3] = idOf(fileIds, fileList, ref.file); U[i * NU + 4] = ref.length;
    return i;
  }
  const refOf = (i) => ({ file: fileList[U[i * NU + 3]], offset: F[i * NF + 9], length: U[i * NU + 4] });
  const endOf = (i, at) => {
    const out = []; for (let k = 0; k < 4; k++) { const v = F[i * NF + at * 4 + k]; out.push(Number.isNaN(v) ? undefined : v); }
    while (out.length && out[out.length - 1] === undefined) out.pop();
    return out;
  };
  let records = null;   // road index -> its record, once roads() has run

  function addItems(path, objects, dedupe) {
    let entry = items.get(path);
    if (!entry) {
      entry = { groups: new Set(), names: new Set(), solid: 0 };
      items.set(path, entry);
    }
    function* lines() {
      for (const o of objects) {
        if (o.class === 'SimGroup') { if (typeof o.name === 'string') entry.names.add(o.name); }
        else if (o.class !== 'DecalRoad') entry.solid++;
        if (dedupe && o.class === 'SimGroup' && typeof o.name === 'string') {
          if (entry.groups.has(o.name)) { droppedGroups++; continue; }
          entry.groups.add(o.name);
        }
        if (dedupe && o.class === 'DecalRoad' && Array.isArray(o.nodes) && o.nodes.length >= 2) {
          yield `@${packRoad(o, scratch.append('road geometry', JSON.stringify(o)))}`;
        } else yield JSON.stringify(o);
      }
    }
    scratch.appendLines(path, lines());
  }

  /**
   * The roads joinSeamRoads must see, as [{ o: { name, material, oneWay, drivability, nodes: [first, last] }, chunk,
   * ref }]: every road with an end within `near` m (in plan) of another chunk's road end of the same material, which
   * is every road that can be joined or counted as a step at a seam (joinSeamRoads' own tests are narrower). The rest
   * are written as built.
   */
  function roads(near = 0.3) {
    const n = roadCount * 2; const B = 2 ** 20; const half = 2 ** 19;
    const cell = (v) => Math.floor(v / near);
    const keyOf = (cx, cy) => (cx + half) * B + (cy + half);
    const keys = new Float64Array(n);
    for (let e = 0; e < n; e++) { const o = (e >> 1) * NF + (e & 1) * 4; keys[e] = keyOf(cell(F[o]), cell(F[o + 1])); }
    const order = new Uint32Array(n); for (let e = 0; e < n; e++) order[e] = e;
    order.sort((p, q) => keys[p] - keys[q]);
    const sorted = new Float64Array(n); for (let k = 0; k < n; k++) sorted[k] = keys[order[k]];
    const lower = (key) => { let lo = 0; let hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < key) lo = m + 1; else hi = m; } return lo; };
    const keep = new Uint8Array(roadCount);
    for (let e = 0; e < n; e++) {
      const i = e >> 1; const o = i * NF + (e & 1) * 4; const x = F[o]; const y = F[o + 1];
      const cx = cell(x); const cy = cell(y);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const key = keyOf(cx + dx, cy + dy);
        for (let k = lower(key); k < n && sorted[k] === key; k++) {
          const f = order[k]; const j = f >> 1;
          if (j === i || U[j * NU + 1] === U[i * NU + 1] || U[j * NU] !== U[i * NU]) continue;
          const p = j * NF + (f & 1) * 4; const ddx = F[p] - x; const ddy = F[p + 1] - y;
          if (ddx * ddx + ddy * ddy <= near * near) { keep[i] = 1; keep[j] = 1; }
        }
      }
    }
    records = new Map(); const out = [];
    for (let i = 0; i < roadCount; i++) {
      if (!keep[i]) continue;
      const flags = U[i * NU + 2]; const dr = F[i * NF + 8]; const ref = refOf(i);
      const r = {
        o: {
          name: JSON.parse(scratch.read(ref)).name, material: materialList[U[i * NU]],
          overObjects: !!(flags & 4), oneWay: flags & 1 ? !!(flags & 2) : undefined, drivability: Number.isNaN(dr) ? undefined : dr,
          nodes: [endOf(i, 0), endOf(i, 1)],
        },
        chunk: chunkList[U[i * NU + 1]], ref,
      };
      records.set(i, r); out.push(r);
    }
    return out;
  }

  const roadGeometry = {
    read: (r) => JSON.parse(scratch.read(r.ref)),
    replace(r, o, nodes) {
      o.nodes = nodes;
      if (Array.isArray(o.position)) o.position = nodes[0].slice(0, 3);
      r.ref = scratch.append('road geometry', JSON.stringify(o));
      r.o.nodes = [nodes[0], nodes.at(-1)];
    },
  };

  function addDecals(d, move) {
    if (!hasDecals) { decalHeader = d.header; hasDecals = true; }
    for (const [material, rows] of Object.entries(d.instances || {})) {
      if (!decals.has(material)) decals.set(material, `decal material ${decals.size}`);
      scratch.appendLines(decals.get(material), (function* () {
        for (const row of rows) yield JSON.stringify(move(row));
      })());
    }
  }

  async function* decalParts() {
    yield `{\n  "header": ${JSON.stringify(decalHeader ?? {})},\n  "instances": {`;
    let separator = '';
    // Object.keys follows the same ordering as the in-memory instances object.
    for (const material of Object.keys(Object.fromEntries(decals))) {
      yield `${separator}\n    ${JSON.stringify(material)}: [`;
      separator = ',';
      let rowSeparator = '';
      for await (const row of scratch.lines(decals.get(material))) {
        yield `${rowSeparator}\n      ${row}`;
        rowSeparator = ',';
      }
      yield rowSeparator ? '\n    ]' : ']';
    }
    yield `${separator ? '\n  ' : ''}}\n}\n`;
  }

  function addJoined(kind, data, keys) {
    let entry = joined.get(kind);
    if (!entry) {
      const meta = { ...data };
      entry = { meta, lists: new Map(keys.map((key) => [key, 0])) };
      for (const key of keys) delete meta[key];
      joined.set(kind, entry);
    }
    for (const key of keys) {
      scratch.appendLines(`${kind}/${key}`, (function* () {
        for (const item of data[key]) yield JSON.stringify(item);
      })());
      entry.lists.set(key, entry.lists.get(key) + data[key].length);
    }
  }

  async function writeJoined(path, kind, update, caps = {}) {
    const entry = joined.get(kind);
    if (!entry) return null;
    update(entry.meta);
    async function* parts() {
      yield JSON.stringify(entry.meta).slice(0, -1);
      let separator = Object.keys(entry.meta).length ? ',' : '';
      for (const [key, count] of entry.lists) {
        yield `${separator}${JSON.stringify(key)}:[`;
        separator = ',';
        const kept = Math.min(count, caps[key] ?? count);
        const step = count / kept;
        let index = 0; let emitted = 0;
        for await (const line of scratch.lines(`${kind}/${key}`)) {
          if (index++ !== Math.floor(emitted * step) || emitted >= kept) continue;
          yield (emitted++ ? ',' : '') + line;
        }
        yield ']';
      }
      yield '}';
    }
    await putStream(path, parts());
    for (const key of entry.lists.keys()) scratch.remove(`${kind}/${key}`);
    return Object.fromEntries(entry.lists);
  }

  return {
    addItems, addDecals, addJoined, writeJoined,
    droppedGroups: () => droppedGroups,
    roadCount: () => roadCount,
    roads,
    roadGeometry,
    // (divertRoad(object): a streamed level's roads go to its stream package, services/streamPackage.js, not the scene)
    // (a streamed level, divertRoad given: the groups left empty once every road and object went to the stream are
    // dropped, liveGroups; returns how many)
    async writeScene(levelName, removed, divertRoad = null) {
      const prune = divertRoad ? liveGroups(new Map([...items].map(([p, e]) => [p, { groups: e.names, solid: e.solid }]))) : null;
      async function* lines(path) {
        for await (const line of scratch.lines(path)) {
          if (!line.startsWith('@')) {
            if (prune && line.includes('"SimGroup"')) {
              const o = JSON.parse(line);
              if (o.class === 'SimGroup' && prune.deadGroups.has(`${path}\n${o.name}`)) continue;
            }
            yield line + '\n';
            continue;
          }
          {
            const i = Number(line.slice(1)); const road = records?.get(i);
            const text = !road ? scratch.read(refOf(i)) : removed.has(road.o) ? null : scratch.read(road.ref);
            if (text === null) continue;
            if (divertRoad) { divertRoad(JSON.parse(text)); continue; }
            yield text + '\n';
          }
        }
      }
      for (const path of items.keys()) {
        if (prune && !prune.liveFiles.has(path)) {
          // (its roads still go to the stream)
          for await (const _ of lines(path)) { /* nothing stays */ }
        } else await putStream(path, lines(path));
        scratch.remove(path);
      }
      scratch.remove('road geometry');
      if (hasDecals) {
        await putStream(`levels/${levelName}/main.decals.json`, decalParts());
        for (const key of decals.values()) scratch.remove(key);
      }
      return prune ? prune.dropped : 0;
    },
  };
}
