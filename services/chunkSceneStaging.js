// Scene records that span chunks are staged until their level-wide files can be written.
export function createChunkSceneStaging(scratch, putStream) {
  const items = new Map();
  const decals = new Map();
  let decalHeader;
  let hasDecals = false;
  const joined = new Map();
  let droppedGroups = 0;
  let unstagedRoads = 0;

  // (mayJoin(o): whether a DecalRoad could be one half of a road cut at a seam, so must stay open to joinSeamRoads.
  // Every staged road held a record in memory to the end: a 49 km level's ~1.3 M made ~1 GB of the export's heap by
  // chunk 150. A road that cannot join is written as it is, with no record; no test given: every road is staged)
  function addItems(path, objects, dedupe, mayJoin = null) {
    let entry = items.get(path);
    if (!entry) {
      entry = { groups: new Set(), roads: [] };
      items.set(path, entry);
    }
    function* lines() {
      for (const o of objects) {
        if (dedupe && o.class === 'SimGroup' && typeof o.name === 'string') {
          if (entry.groups.has(o.name)) { droppedGroups++; continue; }
          entry.groups.add(o.name);
        }
        if (dedupe && o.class === 'DecalRoad' && Array.isArray(o.nodes) && o.nodes.length >= 2 && (!mayJoin || mayJoin(o))) {
          const ref = scratch.append('road geometry', JSON.stringify(o));
          entry.roads.push({
            o: { name: o.name, material: o.material, oneWay: o.oneWay, drivability: o.drivability, nodes: [o.nodes[0], o.nodes.at(-1)] },
            chunk: String(o.name).split('_c').at(-1),
            ref,
          });
          yield `@${entry.roads.length - 1}`;
        } else {
          if (dedupe && o.class === 'DecalRoad') unstagedRoads++;
          yield JSON.stringify(o);
        }
      }
    }
    scratch.appendLines(path, lines());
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
    unstagedRoads: () => unstagedRoads,
    roads: () => [...items.values()].flatMap(({ roads }) => roads),
    roadGeometry,
    // (divertRoad(object): a streamed level's roads go to its stream package, services/streamPackage.js, not the scene)
    async writeScene(levelName, removed, divertRoad = null) {
      async function* lines(path, roads) {
        for await (const line of scratch.lines(path)) {
          if (!line.startsWith('@')) yield line + '\n';
          else {
            const road = roads[Number(line.slice(1))];
            if (removed.has(road.o)) continue;
            if (divertRoad) { divertRoad(JSON.parse(scratch.read(road.ref))); continue; }
            yield scratch.read(road.ref) + '\n';
          }
        }
      }
      for (const [path, { roads }] of items) {
        await putStream(path, lines(path, roads));
        scratch.remove(path);
      }
      scratch.remove('road geometry');
      if (hasDecals) {
        await putStream(`levels/${levelName}/main.decals.json`, decalParts());
        for (const key of decals.values()) scratch.remove(key);
      }
    },
  };
}
