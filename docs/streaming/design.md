# Streamed levels: design

Status 2026-12-10: a working prototype on branch `release/streaming`. The export side and the streamer's logic are
tested here (numbers below); **nothing has run in BeamNG yet**. The first step on the user's PC is the feasibility
test in [README.md](README.md).

Goal (the user, 2026-12-10): the whole of Singapore playable in BeamNG.drive at MapNG quality, footbridges off, road
bridges and overpasses on, loaded round the car as it drives, as BeamNG.Earth streams the Earth; 2 m/px first,
1 m/px the aim. A local companion server is allowed if it helps.

![architecture](img/architecture.png)

## 1. What the references say (read in their code)

Every engine fact here is from BeamNG.Earth's source (MIT, github.com/TecnaGamer/BeamNG.Earth at 56840f1; paths
below are under `mod/beamng_earth/lua/ge/extensions/beamngEarth/`), which its authors measured in game. BeamNG's own
Lua is not in this container: nothing here was checked against the game's files or in the game.

| Topic | What BeamNG.Earth does | Where |
|---|---|---|
| Ground physics | One runtime TerrainBlock, re-imported round the car. Not drawn in its "mesh" mode: `setRenderEnabled(false)`, "a render-disabled TerrainBlock stays fully collidable" | terrain.lua:1-9, core.lua:8-10 |
| Moving the block | Swap in a new `.ter`: `setField('terrainFile', ...)` + `postApply()`, new file name each time (the engine skips a name it already has). ~11 ms for 512², and "collision follows by the next frame with no reloadCollision", against importMaps (~20 ms) + reloadCollision (~10 ms Lua + a ~20 ms physics frame) | terrain.lua:589-631 |
| Block size | 1024 samples; at 1 m since 2026-11-01 (a 1 km block), 2 m before; centres on a 128 m (1 km block) or 256 m (2 km block) grid | lattice.lua:26-34 |
| Collidable area | (N-1) squares: the last row and column are not ground | lattice.lua:9-11 |
| Height encoding | h = zBase + q maxHeight / 65536, one encoding so the same height is the same q in every block | lattice.lua:12-14 |
| Follow rule | 1024² at 2 m: prepare at 300 m off centre, commit at 450 m, hard at 700 m, 4 s lookahead | follow.lua:30-40 |
| Far ground | TSStatic, `collisionType` None (out of the collision rebuild), `dynamic` true: a static object added redraws the sun's cached shadow map (~6 ms), 10-20 times a second while streaming ("a pulse in the game's flow") | farfield.lua:449-466 |
| TSStatic colliders | Collide only after `be:reloadCollision()` (asynchronous, ~1.8 ms Lua); its cost grows with every colliding triangle loaded: 20 ms, 56 ms at 1.1 M collision vertices; so at most every 6 s, deletes far behind up to 30 s, urgent ones (reached within 6 s) after 1 s; collision only within 320-2000 m (14 s of driving) | roads.lua:16-17, 89-125 |
| Creating objects | `createObject('TSStatic')`, `setField` shapeName / collisionType / decalType / dynamic, `setPosition`, `registerObject('')`, group `addObject` | roads.lua:864-889 |
| Roads | `createObject('DecalRoad')`, fields, `registerObject('')`, `insertNodeNoRegen` per node, `regenerate()`; ~0.45 ms per 100 nodes; they render on the hidden block and re-clip when it moves | roads.lua:1-6, 933-942 |
| Trees | Small Forests from a pool, never deleted ("deleting a Forest whose items are in the physics' static collision hung the game"); one big Forest of 240 k items ran at 30-42 fps against 71; items colliding only within 200 m (non-colliding copies of the item types); `createNewItem(type, matrix, scale)`, `removeItem` | trees.lua:62-73, 1045-1066, 1279, 1294-1295 |
| Frame budget | A small steady budget (2 ms, ramped; 8 ms while loading), heavy work isolated in its own frame: the engine smooths dt, and runs of slow frames make the simulation run slow then fast | governor.lua:1-24, 42-44 |
| AI roads | `map.reset(nodes)`; `map.reset()` with no graph rebuilds one from the level; then `be:queueAllObjectLua('mapmgr.requestMap()')` | navgraph.lua:1-10, 657, 682 |
| Rebase | Every vehicle by `setClusterPosRelRot(-1, x, y, z, q)`, its recovery points and AI map data moved in its own Lua; float32 steps 0.98 mm up to 16,384 m from the origin and double past it, so 15 km | rebase.lua:17-19, 99-160 |
| Files | `io.open(path, 'rb'/'wb')` for binary (the game's readFile / writeFile open text mode) | baretrees.lua:430-444 |
| Mod layout | `scripts/<mod>/modScript.lua` calls `setExtensionUnloadMode('<ext>', 'manual')`; the extension in `lua/ge/extensions/` | scripts/beamng_earth/modScript.lua:1-12 |

BeamNG.Earth builds its meshes live in a Python/Rust server and only pre-bakes road plans and inputs
(tools/bake_area.py, server/bnwt.py). MapNG has every chunk's finished content already: the streamer needs no server.

## 2. What MapNG already makes (read in its code)

- A big level is built in **chunks** of 2048 px with 256 px overlap; each keeps its 1792 px core
  (services/chunkLayout.js:13-14, 22-53), is generated from the cache and exported on its own, its ground eased
  onto its finished neighbours' along the seams (services/chunkedExport.js `seamBlendFor`), then **merged**: every
  object moved by the chunk's offset, its assets under `chunks/<key>/`, roads cut at a seam joined again
  (services/chunkMerge.js `createChunkMerger`, `joinSeamRoads`).
- A chunk's **ground is models** (chunkedExport.js:169 `groundAsModels: true`): TSStatic tiles of 256 squares
  (groundMesh.js:24), within 5 cm of every height sample (groundMesh.js:25), each with a collision copy that the
  roads lie on (beamngGroundModels.js:176-185); the level's TerrainBlock is only a small flat anchor
  (beamngStageTerrain.js:538-548).
- So a merged chunked level is already mostly what a streamer needs: TSStatic tiles with their own shapes,
  DecalRoads, forest items, in level coordinates. What it lacks: (1) knowing which object is where without loading
  it, (2) the ground's heights as a physics block, (3) the game loading only part of it.

## 3. Architecture (the choices, and why)

1. **Physics ground: one hidden TerrainBlock, moved by `.ter` swap**, as BeamNG.Earth. A swap needs no collision
   rebuild; the alternative, the ground models colliding, would put ~0.3 M collision triangles a km² (measured
   below, at 1 m/px) into every `be:reloadCollision`, which already cost BeamNG.Earth 56 ms at 1.1 M vertices.
2. **Drawn ground: MapNG's own ground models**, render-only (`collisionType None`, `dynamic`). They exist already,
   carry MapNG's ground look, and the physics block is built from the *same* heights: measured below, the two agree to
   1 mm. Drawing the block instead would need a per-block base texture (MapNG's terrain materials paint from a
   texture the size of the level, osmTerrainMaterials.js:1398-1451), which only a server could compose fast.
3. **The block's `.ter` is composed in the game, in Lua**, from the package's height cells (16 cells of 256 px
   make a 1024² block), a cell a step within the frame budget, then written to `/temp/mapng_stream/` and swapped. No
   server: pre-baking a `.ter` for every block position would take (block / step)² times the heights' size (~27 GB
   for Singapore at 2 m), and composing 16 cells is cheap (LuaJIT, ffi).
4. **Block size 1024 samples** at any resolution down to 1 m/px (2 km at 2 m, 1 km at 1 m), as BeamNG.Earth runs at
   1 m (lattice.lua:26-27): a swap's cost grows with the samples (11 ms at 512², terrain.lua:589), so 2048² at 1 m
   would cost ~16x a 512² one each move. The block moves on the cell grid when the car is a fifth of its width off
   centre, at once when within 0.15 of its width of the edge (follow.lua's 1 km block commits at 192 m).
5. **Objects in 512 m cells, each with its bounds**: the export reads every model's bounds as it writes it, so the
   game decides per object, without opening the model, whether it is in reach. Radii per kind (manifest `radii`):
   ground 3 km, buildings 1.8 km, bridges 800 m, roads 1.5 km, trees 900 m, props 600 m, lights 450 m.
10. **The AI's road graph as BeamNG.Earth keeps it** (2026-12-10, after the first in-game test: `map.reset()` with no
   graph, which makes the game parse every road in the scene, took 416-440 ms on the 2.6 km sample, every ~10 s while
   driving). The streamer builds the graph itself from MapNG's nav roads (drivable DecalRoads with lanes, speed limit,
   one-way) within 1.1 km of the car, a slice a frame (BeamNG.Earth navgraph.lua:1450-1475), and hands it to
   `map.reset(nodes)` every 400 m of driving (its WINDOW_M and spacing, navgraph.lua:3, 38-39), with its apply sequence
   (signals reset, no UI map message, the node table kept, vehicles told, minimap reset: navgraph.lua:627-690). Nodes:
   road ends, junctions (points two roads share), bends over 10 degrees, else one every 25 m (a node every 2 m made
   44 k within 1.1 km); loose ends joined within 2 m. Sample level: 4,651 nodes, 92 % in one network, built in 83 ms
   (LuaJIT, this container) over ~570 slices. The cost of `map.reset(nodes)` itself is measured in game
   (`status().stats.navMs`).
9. **Grass as BeamNG.Earth does it** (the user, 2026-12-10): the game's own GroundCover, which grows on the hidden,
   render-disabled TerrainBlock by its layer map (groundcover.lua:1-4). The streamed block carries MapNG's terrain
   layers (Grass, Lawn, DirtGrass...), so a streamed level gets the GroundCover objects a normal MapNG terrain level
   gets (beamngVegetation.js buildGroundCoverObjects), level-wide, and no grass clumps at all: no grass on disk, no
   grass density to choose. Every block move drops the GroundCover's cells; the streamer calls
   `flushGroundCoverGrids()` in the same tick so they are made again before the frame is drawn, which needs CPU
   placement (`useNewPlacement` 1, `useNewPlacementGpu` 0, set at export; groundcover.lua:9-19, 60, 150-154). The
   price is one slower frame per block move, growing with the element count (BeamNG.Earth: +15 ms at its shares,
   +30 ms near stock ones, groundcover.lua:53-55): `grassShare` scales the counts. A rebase makes the GroundCover
   objects again from the definitions the manifest keeps (groundcover.lua `M.rebuild`).
   (Before this, a chunked level's grass was Forest clumps: in a real 2.6 km level 1.09 million, 97 % of its forest
   items, a million live at once in the fake-engine drive. The streamer still reads a `grass` layer if a level has
   one: `stream/grass/`, 150 m.)
6. **Collision only near the car**: buildings, bridges, sidewalks, rails, props start render-only and get their own
   collision type when within their collide radius (350 m; bridges 800 m; or 14 s of driving), with one throttled
   `be:reloadCollision` for many changes (roads.lua's rules).
7. **Everything level-wide stays in the level**: sky, sun, water plane, spawn, signals, sites, decals
   (`main.decals.json`), the forest item types. A streamed level still loads as a normal level; only its content
   comes later.
8. **The streamer ships inside the level ZIP.** BeamNG overlays mounted mods. The build script hashes the Lua
   sources and uses the first 12 hex digits for both `mapng<id>_streamer` and `stream/manifest-<id>.json`.
   Two builds have separate imports and each one checks only its own manifest. Levels with identical Lua can
   share a single extension. The standalone mod still reads legacy `stream/manifest.json` exports.

## 4. Data format

All in the level zip, beside the usual level files. Level frame: global pixel (gx east, gy south from the level's NW
corner) is at x = x0 + gx mpp, y = yTop - gy mpp; heights are level z (the first chunk's lowest height is 0, as in a
merged level).

- `levels/<L>/stream/manifest-<id>.json` (legacy builds use `manifest.json`): `format` "mapng-stream", `version` 1, `frame` {W, H, mpp, x0, yTop},
  `ground` {cellPx, dir, cells (keys), zMin, zMax, blockPx, squareSize, zBase, maxHeight, materials, start {gx0,
  gy0, position}}, `objects` {cellM 512, x0, y0, dir, forestDir, cells {"i_j": {o, f, ext}}}, `radii`, `spawn`,
  `counts`.
- `stream/ground/g_<ci>_<cj>.bin`: a 256 x 256 cell (ci east, cj south): `MNGC`, u16 version, u16 px, f32 zMin,
  f32 zStep, u16 heights (rows from the **south**, as a `.ter`), u8 terrain layers (255 = hole: tunnel mouths and
  outside the level's shape). 196,624 bytes. Heights quantised per cell (zStep = range / 65535: under 3 mm for 186 m).
- `stream/objects/o_<i>_<j>.ndjson`: one object a line, as in `items.level.json`, in level coordinates, plus `__b`
  (bounds [x0, y0, z0, x1, y1, z1]) and `__k` (kind). Cell by the middle of the bounds; `ext` says how far its
  objects reach past the cell.
- `stream/forest/f_<i>_<j>.ndjson`: forest items as in `*.forest4.json` (type, pos, rotationMatrix, scale), grass
  clumps (`mapng_grass_*` types) left out:
- `stream/grass/r_<i>_<j>.ndjson`: the grass clumps, in 128 m cells (manifest `grass` {cellM, x0, y0, dir, cells
  {key: count}}).
- `art/terrains/terrain.ter`: the physics block over the spawn (1024², the level-wide encoding), so the car spawns
  on real ground before the streamer runs; the level's TerrainBlock points at it with `squareSize` = mpp.

Code: services/streamPackage.js (format, cells, composer, manifest), services/chunkMerge.js (`stream` option),
services/chunkedExport.js (`options.streamPackage`), beamng/mapng_streamer (the game side).

## 5. Loading and unloading

![a drive](img/drive.png)

Every frame (mapng/streamer.lua `onUpdate`): the car's position and velocity; the block wanted where the car will be
in 4 s; every 0.25 s the plan (cells in reach, each object in or out of its radius with 10 % + 50 m hysteresis,
collision on or off); then the work queue within the budget (2 ms a frame, 8 ms while filling or standing):
deletes, the block's next cell, one object cell read, collision changes, creates nearest first, the nearest
forest cell's items. A collision rebuild when due; a navgraph rebuild at most every 10 s once the roads near the car
are in.

Numbers from the fake-engine drive above (tests/lua/sim.lua: object creation costs nothing there, so this is what the
streamer asks of the game, not what the game does), 3.6 km at 1 m/px, 120 km/h, ~11 km: 35 block swaps (one per
~330 m), the car never closer than 306 m to the block's edge, up to 2,274 objects at once (1,500 of them road
pieces), 5,217 made and all deleted again, 16,406 tree items in and out, 57 collision rebuilds (one per ~7 s),
36 navgraph rebuilds.

![top view](img/top.png)

## 6. Memory and disk for the whole of Singapore

Measured (2026-12-10, the 3.6 km 1 m/px test level, scripts/streaming/syntheticChunked.mjs; its houses and roads are
made up and sparser than Singapore's, its heights Mapterhorn's smooth z12, and its textures are stubs):

| Part | MB / km² (unzipped) |
|---|---|
| ground models (drawn + collision copy, 0.62 M triangles / km²) | 21.7 |
| buildings | 3.2 |
| height cells | 3.0 |
| object lines | 0.7 |
| forest lines | 0.05 |

The user's real 49 km export at 2 m/px (2026-12-09) was ~24 GB zipped for 2,512 km² (~9.6 MB/km²).

- **Disk**: at 2 m/px about what the merged level is (~24 GB) plus the height cells (~1.9 GB at 2 m: 0.75 MB/km²).
  At 1 m/px the ground models and textures are ~4x (more samples), buildings and roads the same: an estimate of
  50-90 GB. To measure on the user's PC with the real export (README, test 6).
- **RAM / VRAM in game** is set by what is in reach, not the level's size: ground within 3 km is ~28 km² (at 1 m
  ~8.8 M drawn triangles plus the collision copies), buildings within 1.8 km ~10 km², roads within 1.5 km ~7 km².
  At the measured rates that is ~0.6-0.8 GB of model data; with real textures and Singapore's denser buildings,
  estimate 2-4 GB of VRAM and 4-8 GB of RAM: within the user's 32 GB. The ground radius is the lever (it can be cut
  to 2 km in `stream/settings.json` or the console).
- The block: a 1024² `.ter` is 3 MB; ~4 MB of height cells are held round it.

## 7. Seams, roads and bridges across chunks

- **Ground**: chunks blend their ground onto their finished neighbours' (chunkedExport.js `seamBlendFor`), so the
  models meet; a ground cell lies in one chunk's core (cell 256 px divides the 1792 px core), and the block is
  composed from cells, so the physics ground has no seams at all.
- **Roads**: cut at chunk edges by the export and joined again by the merge (`joinSeamRoads`, 110 joins in the test
  level), then put in the cell of the joined road's middle. A road is loaded by its bounds, so a long one is loaded
  as soon as any part of it is in reach.
- **Bridges**: a bridge is its own TSStatic(s) with its own bounds (`bridge_<key>`, `_deck`), loaded within 2.5 km
  and colliding within 800 m or 14 s of driving. A bridge cut by a chunk edge is two models, each loaded by its own
  bounds: they come in together in practice (both in reach) but are not tied. Footbridges are switched off in
  MapNG's "What to build" as usual (the user's choice).
- **Tunnels**: holes in the height cells (layer 255) where the export made them; the tunnel's models are objects
  like the rest (kind `tunnel` for Zones and Portals).

## 8. Rebase

Singapore's square is 49 km: up to ~24.5 km from the level's centre along an axis (34 km at a corner), where float32
steps are 1.95-3.9 mm (BeamNG.Earth rebase.lua:17-19 keeps under 16,384 m). The streamer has a translation-only
rebase (`rebaseM`, off by default): every object and tree made again in the new frame, vehicles moved with
`setClusterPosRelRot`, their recovery points moved in their own Lua (rebase.lua:99-160, translation only). Not yet
moved: the AI's map data, trailers' couplings (rebase.lua:133-160 and 187-245 handle these), the camera in free mode, and the
level's own objects (sky, water plane, decals, signals) which would need the same shift. Test drive first without it
(README test 5) to see whether 2-4 mm steps are visible; turn it on only if they are.

## 9. Risks and open questions (each a test in README.md)

1. **The swap on a level's own TerrainBlock.** BeamNG.Earth creates its block in Lua and imports once before it
   swaps (terrain.lua:591-594: "only after a first importMaps"). Here the level's TerrainBlock loads the start
   block's `.ter` and the streamer swaps that. Untested. Fallback: create a block in Lua as terrain.lua:402-427.
2. **Roads drawn twice or not at all**: roads over objects lie on the ground models' collision copy, and a hidden
   TerrainBlock now lies at the same heights; DecalRoads also draw on a hidden block (roads.lua:3-4). Switches:
   `roadsOverObjects`, `groundDecalType`.
3. **Binary reads from a zipped mod**: `io.open(..., 'rb')` on a `/levels/...` path inside a zip is how BeamNG.Earth
   reads files in its own folders, not inside zips; the streamer checks every cell's length and logs an error if a
   text-mode read shortened it.
4. **Hitches**: a block swap at 1024² (BeamNG.Earth: ~11 ms at 512², so ~40 ms expected), a collision rebuild
   (20-56 ms), first use of a material, `map.reset()` on a big graph (unmeasured). Measure each (`status()`).
5. **Decals** (`main.decals.json`) stay level-wide: for the whole of Singapore that may be many; to count.
6. **The ground models' collision copy** doubles the ground's memory; it is kept because the roads lie on it. If
   roads on the hidden block look right (risk 2), a later export can leave it out (~-45 % ground memory).
7. **AI traffic** sees only the roads loaded (1.5 km): it may turn at the edge of its graph, as BeamNG.Earth saw
   (navgraph.lua:17-31).
8. **Sites** (`city.sites.json`) and **signals** are level-wide and capped (3,000 parking spots, chunkMerge.js:24).

## 10. Feasibility test plan (the user's PC: Windows 11, 32 GB)

In [README.md](README.md): install, a small level first (5 km, 2 m/px), then the measurements: load time, frame
times while driving at 50 / 100 / 150 km/h, block swap and collision rebuild times from `mapng_streamer.status()`,
memory from the task manager, a drive across a chunk seam and a bridge, the road switches, rebase at 20+ km; then the
whole of Singapore at 2 m/px, then 1 m/px.

## 10b. Grass (decided 2026-12-10: as BeamNG.Earth)

GroundCover on the hidden block (section 3, point 9). To measure in the game: the frame of a block move with the grass
(`status().stats.lastSwapMs`, and the FPS graph), and `mapng_streamer.set('grassShare', 0.5)` against 1.

## 11. What was tested here, and what was not

Tested in this container (2026-12-10):
- `npm test`: all pass, including tests/streamPackage.test.mjs (cells, composer, `.ter`, bounds, kinds, packager,
  streamed merge) and tests/streamerLua.test.mjs (the Lua compiles under LuaJIT 2.1; its block corner and `.ter`
  equal the JS ones byte for byte; a drive with the engine faked).
- scripts/streaming/checkPackage.mjs on a 2 km 2 m/px and a 3.6 km 1 m/px export (real chunk size, the desktop's
  disk-staged merge): the physics cells within 1 mm of every drawn ground vertex (2.1 M at 1 m), the start block
  within one height step of its cells, every object with bounds and kind.

- **MapNG's real Generate and Export** (scripts/streaming/realChunked.mjs: services/terrain.js fetchTerrainData,
  chunked, then exportBeamNGLevel with streamPackage, the desktop runner's shims), on real Singapore OSM (Holland
  Village / Farrer Road, 51 k nodes, 45 bridges, from the OSM API: Overpass was down) and the app's default elevation
  and satellite sources, 2.56 km at 1 m/px in 4 chunks of 2048 px: 4 min 21 s, 444 MB; 19,361 objects (8,579
  roads, 3,273 buildings, 23 bridges), 21,872 trees and props, 1.09 million grass clumps, 100 ground cells. The
  physics cells within 0.4 mm of 2.5 M drawn ground vertices; MapNG's level lint (scripts/lintLevel.mjs, now reading
  a streamed level's objects and forest too) 0 errors, 0 warnings over all 21,075 objects and 1.1 M forest items; a
  fake-engine drive: 0 errors, up to 13,047 objects (8,304 roads) and 51,305 forest + grass items at once, 672
  colliding. One road step of 1.04 m at a chunk seam (Farrer Road), from the chunked export itself, not the stream.
- **LuaJIT timings** (tests/lua/bench.lua, this container's CPU): a 1024² block composed in 3.1 ms (2048²: 10.5 ms),
  its .ter bytes 0.4 ms; with the JIT off a cell took 15 ms, so the composer now works in slices of 32 rows (1.3 ms
  the slowest step with no JIT); the plan's distance tests 1.3 ms for 50,000 objects.
- **Edge cases** in the fake-engine drive: a teleport across the level, a rebase every 600 m (10 rebases, every object
  at its place in the new frame), 80 m/s (the car never under 204 m from the 1 km block's edge), a cell file cut
  short (one error naming it, a hole, the drive goes on).

Not tested (needs the game): everything the engine does. Section 9's risks, the look, the frame times, memory,
collision, AI, the rebase, and the streamer's fake-engine assumptions (that object creation and deletion work as
BeamNG.Earth's code shows).

## 12. In game (2026-12-10) and what BeamNG.Earth does about hitches

The user's drives on the Holland Village sample (1 m/px, 2.56 km) showed freezes of 0.2-0.5 s as felt (0.8-1.9 s by
the frame timer) about every second while driving, none while parked. The streamer's own hitch log
(`mapng_streamer.hitches()`, a `last 10 s:` line in beamng.log) then separated the causes:

| Seen in game | Cause | Fix (BeamNG.Earth's, read in its code) |
|---|---|---|
| `streamcore.lua:234` "bad argument #1 to '__add' (invalid C type)" from the first block move; the block never moved; the car fell through the ground at its edge | the game's LuaJIT refuses pointer arithmetic on an `ffi.new` array (BeamNG.Earth: "pointer arithmetic on cdata fails" under the sandbox, ARCHITECTURE.md probes) | arithmetic on a cast pointer only; the block step in its own pcall |
| 10 traffic cars spawned at level load, "no road network exists"; freezes at low speed gone after `gameplay_traffic.deleteVehicles()` | freeroam spawns traffic before the first road graph; the graph reached past the physics block | traffic held at level start and started after the first graph (navgraph.lua:1072-1116, 1268-1274, core.lua:3733-3738); the graph clipped to the block less 60 m (navgraph.lua:16) and made again at each block move; AI cars near the block's edge respawned (navgraph.lua:45-47, guard 880-990) |
| `traffic.lua:476` getNextSpawnPoint nil | the traffic's cached node table emptied by map.reset | the node table that was in the map before our first graph kept and refilled (navgraph.lua:672-678, research §2.7.2) |
| freezes after frames where the streamer did nothing | not yet named; candidates below | the hitch line now names the engine's phases of that frame (Engine.Debug.getLastPerformanceMetrics, frameprofile.lua:52-56) and whether a full Lua garbage collection ran |
| ~800 ms every second with full grass; mostly clean with `grassShare 0` | GroundCover regenerating its cells round the moving camera (CPU placement) | grass at a fifth of the export's count by default (BeamNG.Earth's shares are 0.05-0.25: groundcover.lua:46-60) |

What BeamNG.Earth found costs the engine's own time, unseen by a Lua budget, and what the streamer now does about each:
- **The game's full Lua garbage collection** (gcpace.lua:4-17, read from the game's machine code): whenever GE Lua's
  heap passes 1.33x its size after the last full collection the whole heap is marked and swept in one frame, 100-310
  ms. Streaming makes garbage fast (decoded cells, road graphs, block bytes). Ported as `mapng/gcpace.lua` (MIT,
  attributed): the incremental collector stepped before the trigger, a collection provoked while paused.
- **Deferred engine work for new objects** (governor.lua:56-62, 426-436): new shapes, materials and textures cost
  the next frame's "Ticking" 50-250 ms. Ported: the Ticking after a frame of ours beyond 2 ms is a debt (50 ms at
  most) paid from the next frames' budgets before new work; new shapes one a frame (trees.lua:1305-1316); Forest
  items 250 a frame, removed over several frames (trees.lua:128-132).
- **First loads of forest shapes** (trees.lua:1772-1790): a type's first item costs the engine's tick 10-200 ms;
  every forest item type of the level is now loaded under the loading screen, one item each 1.5 km under the spawn
  (39 types in the Holland sample).
- **Shadow map redraws**: a static object added redraws the sun's cached shadow map (~6 ms), and many a second made a
  "pulse" (farfield.lua:455-459): TSStatics are made `dynamic` (already so).
- **DecalRoads** re-clip on every terrain change, ~37 us each (engine-limits-and-worldgen.md §0); BeamNG.Earth makes
  them within 640 m (roads.lua, lod-research.md §2). Ours fade out by 400 m but were made to 1.5 km (~8,600): capped
  at 700 m (`radiusCaps`), 7,900 objects at most at once instead of 12,600 in the fake drive over the sample.
- **`.dae` parsing**: a runtime `.dae` is parsed on the main thread, 415 ms for 131 k triangles (ARCHITECTURE.md
  probes); BeamNG.Earth writes binary `.cdae` and keeps meshes to 5-13 k triangles per 256 m building tile. Ours are
  `.dae` XML: buildings 3.4 MB on average per cell, the largest 38.7 MB; ground tiles 2.5 MB. The game converts each
  to a `.cdae` cache on first use ("Importing COLLADA"), so a first visit pays.
- **Grass and frame scheduling (codex.17).** Use the biome's Grass and Lawn detail colour on
  streamed model tiles at 0.32 strength with detail normals at 0.45. The chunk colour image still
  provides the large-scale variation. An explicit ground-cover exclusion suppresses billboards.
  Stop queue work once a terrain swap finishes, keep urgent collision reloads eligible, and defer
  navigation work on swap or collision-reload frames. Keep the old driving and filling budgets.
- **Decal distance (codex.16).** DecalRoad objects and baked TSStatic tiles share a road group.
  Use the full group radius to select cells and groups, then cap only DecalRoads when planning,
  rechecking delayed creates and rechecking delayed deletes. The safety buffer applies to the
  effective radius. Navigation still gets its original records, including navigation-only roads.
- **Building meshes (2026-12-14, codex.15).** The .13 checkpoint split large close meshes within
  a single shape. The .14 experiment kept them intact. BeamNG 0.40.6 caches showed indices up to
  104,943, but each draw group stayed inside a single 65,536-vertex window. Keep the .13 split so
  every mesh fits, preserving triangle order, materials, detail sizes and a shared distant model.
  A building generated with only a close detail keeps that cutoff at index zero without extra collision.
  For all 11 available game caches the triangles grouped by material and detail matched to millimetre
  precision including winding. Ground and infrastructure retain their earlier checks.
- **Pending objects (2026-12-14, codex.12).** Each moving planning pass sorts the entire creation
  queue. Score objects beyond 100 m by averaging current distance with the smaller of current and
  predicted distance, floored at 100 m. Project velocity two seconds ahead, capped at 80 m. Inside
  100 m use current distance only. On stopping, restore nearest-first order. Keep the same load,
  collision and removal tests and per-frame caps. The projection never requests additional objects.
- **Planning and distances (2026-12-14, codex.11).** Group visual records by kind within each loaded cell.
  The union of the original boxes is a conservative rejection test. Revisit groups with queued or live
  objects until their removals finish. Navigation takes the positive-drivability DecalRoad subset,
  including AI-only records. The optional nearScenery manifest flag and near(boolean) console switch
  cap lights at 240 m, props at 450 m, wires at 600 m, buildings at 1,250 m, water at 1,600 m,
  bridges at 1,750 m and ground at 1,850 m. These are experimental distances. The switch saves and
  restores the current loads. A lower load radius can reduce how far ahead collision is available.
- **Deck markings (codex.22).** Match the translated deck triangles to the height of the
  solved paint nodes. A failed sample keeps the complete original projected road.

  ```text
  Plan      before: live stripe across deck | after: same stripe split at tile boundaries
  Section   paint edge   +20 mm       +20 mm   paint edge
                         / deck triangles /
             lower crossing excluded by height
  Asphalt   live approach | textured deck (no overlay) | live exit
  AI        original road nodes and widths all the way across
  ```

  Only asphalt deck tops qualify. A projected asphalt decal can hide the mesh paint, so
  keep its rendering only on the approach and exit. Retain the full navigation record.

- **Bridge arrival (2026-12-15, codex.21).** Keep the deck and its collision mesh together
  from initial creation. The road projection follows at the existing DecalRoad cap.

  ```text
  Approach      1,750 m             800 m                 450 m
  Old near      visual bridge  ->   enable collision  ->  paint sometimes missing
  New                               solid bridge      ->  asphalt and lane lines
  Section                           deck + collision      paint on deck
  ```

  This trades distant visibility for reliable projection on the tested approach. Older
  manifests retain their saved distances.

- **Streamed asphalt bridges (2026-12-15, codex.19).** Keep the projected road and markings.
  Give the top its own tileable asphalt when every part carries an asphalt road. This provides
  a visible surface if projection fails. It does not recover missing projected paint.

  ```text
  Road material -> original deck part or solver edge via road segment -> deck top
  Plan       before and after    parapet | lane / markings / lane | parapet
  Section    before              concrete [concrete under decal] concrete
             after               concrete [asphalt under decal]  concrete
             both                         same collision mesh
  ```

- **Railway shapes (2026-12-14, codex.18).** Generated tracks use the same split as bridges.
  The original scene transform and rail distances apply to each part.

  ```text
  Before, plan     [----------- one track DAE -----------]
  After, plan      [ CDAE 1 ][ CDAE 2 ][ CDAE 3 ][ CDAE 4 ]
  Section, both       steel     steel
                     ==== sleepers ====
                    /______ballast______\
                    ---- collision ------   when supplied
  No collision detail or unsupported geometry -> keep original DAE
  ```

- **Bridge and sidewalk shapes (2026-12-14, codex.10).** The merge converts generated infrastructure DAEs
  into binary shapes with a 12,000-triangle cap per detail. Long shapes split by triangle centre along
  the longest horizontal axis. Each detail is partitioned independently. Each part retains the source
  transform and uses the union of its visible and collision bounds for streaming. Fallbacks keep their DAE.
  The largest sample bridge matched all 172,924 visible and 172,924 collision triangles after decoding.
  The streamer compares dtSim with the existing wall timer. One-second intervals below 90% report FPS
  and the ratio. Ten-second summaries also include time with zero simulation delta.
- **Streamed asphalt (2026-12-13, codex.9).** Ground asphalt uses a level-local opaque material referencing
  the installed game's textures. The render order follows [BeamNG.Earth's opaque asphalt approach](https://github.com/TecnaGamer/BeamNG.Earth/blob/main/mod/beamng_earth/lua/ge/extensions/beamngEarth/roads.lua#L343-L351).
  `streamAsphalt.js` clips each section to terrain triangles and carries texture coordinates across cuts.
  Asphalt sits 3 mm above the higher terrain split. Visual ground simplification, transparent paint rendering
  and overlapping asphalt at junctions still need in-game checks. Projected roads and unsupported bends
  retain their decals. The original drivable records for baked asphalt and ground-level invisible roads
  carry `__navOnly`. The planner skips them and the graph builder still reads them via `allRecs()`.
- **Streamed markings (2026-12-13, codex.8).** After road joining, `services/streamMarkings.js` converts
  ground-level lines, crossings, gutters, edges and ground chevrons into 256 m tiles. Each quad belongs
  to the tile containing its centre. Adjacent tiles share their boundary vertices and texture distance.
  The [Earth road mesh writer](https://github.com/TecnaGamer/BeamNG.Earth/blob/main/server/roadmesh.py)
  inspired the ribbons. The exporter samples both edges against the stored ground cells and subdivides
  where either triangle centre or the shared diagonal midpoint falls outside 4–45 mm above the higher
  terrain split. Missing ground, tight turns and failed checks retain the entire decal. Projection onto
  objects, positive drivability and loops also keep the source road. The non-colliding TSStatics use the
  road radius and diagnostic group. The engine's draw order and slopes between samples need visual checks.
- **Parked diagnostic (2026-12-13, codex.6).** Each phase moves the loading focus 400 m along X toward
  the map centre and back at 40 m/s. The car stays put. Forest includes forest items and any grass cells.
  Roads use the road kind. Models use non-road TSStatics. Object tests use records already in memory.
  The probe defers terrain moves, collision reloads and graph updates. On transition the next group replans
  from live IDs. Pending forest work waits until normal streaming resumes. The test does not reproduce
  camera movement or interactions between groups. Count actual work in each phase before comparing frames.
- **Binary tile trial (2026-12-13, codex.5).** After chunk material renaming, `streamCdae.js` compiles
  generated building and ground DAEs into uncompressed [v31 shapes](https://documentation.beamng.com/modding/file_formats/cdae/).
  Each visible mesh occupies its original detail size. Collision occupies the negative detail. A tile with
  unsupported features retains its DAE. The original trial capped meshes at 65,535 vertices. The merge records bounds for each
  successful write, so scene records can be resolved at finish regardless of ZIP order. No streamer changes.
  Compared with the [Earth writer](https://github.com/TecnaGamer/BeamNG.Earth/blob/main/server/cdae.py)
  and decoded engine caches for one building and one ground tile. The triangle sets per material and positions
  match. The engine can order triangles differently and round UVs, tangents and collision normals differently.
- **Smaller models in a streamed level (2026-12-11):** a streamed chunk now cuts its ground models to 128 squares
  (`STREAM_GROUND_TILE`) and its buildings and sidewalks to 128 m tiles (`STREAM_MODEL_TILE_M`), a quarter of the
  area; a level loaded whole is unchanged. Measured on 16 km of central Singapore at 2 m/px (8192 px, 25 chunks),
  triangles per model, before -> after (img/model-sizes-sg16km.png, scripts/streaming/plotModelSizes.py):

  | Kind | Models | Median | 99th pct | Largest | Over 100 k |
  |---|---|---|---|---|---|
  | Ground | 1,369 -> 4,096 | 64.5 k -> 28.4 k | 159 k -> 42.7 k | 165 k -> 45.5 k | 407 -> 0 |
  | Buildings | 4,426 -> 11,506 | 11.0 k -> 4.1 k | 100 k -> 46.9 k | 322 k -> 161 k | 45 -> 8 |
  | Sidewalks | 2,417 -> 8,290 | 13.8 k -> 3.6 k | 48.5 k -> 19.0 k | 94 k -> 44.7 k | 0 -> 0 |

  At ~3.2 ms per 1,000 triangles the worst ground model's first show falls from ~520 ms to ~145 ms. Total triangles
  are the same; the export took 66.6 min instead of 63, peak memory 11.6 GB instead of 10.6, zip 4.31 GB instead
  of 4.24. Still large: the 8 building tiles over 100 k (single big buildings or dense blocks; a tile cannot split a
  building) and a few bridges and tracks (largest 154 k and 127 k), not tiled yet. Not yet checked in the game.
- **BeamNG.Earth is not hitch-free either**: its own validation notes a 993 ms worst frame the Lua timings did not
  explain (STABILITY_VALIDATION.md:60-61) and "Lua / Ticking hitches at 100 mph" (ROADMAP.md:112); traffic is off by
  default there (settings / navgraph.lua:1075).

The load-all (non-streamed) chunked export stays as it was and is the fallback: with the merge of release/enhance-map
(every chunk road staged for the seam join) it exported the same Holland Village area in 305 s, 429.8 MB, 0 lint errors.

## Driving performance checkpoint

```text
Seam     stop line in A ---- | ---- lamp in B   -> A emits both, B skips that head
Before   all signals -> empty graph -> reset discards signals
After    stream/signals.json -> local graph ready -> nearby signals + phase controllers -> late heads
Radii    car ---- 300 m projected decals ---- 450 m terrain decals ---- 700 m baked tiles
Before   invisible deck road -> navigation + projected object
After    invisible deck road -> navigation only
Plan     side view  approach ___/=========\___ approach
                    live ends   deck paint    live ends
         top view   live ----|=============|---- live
```

Only bake a continuous, verified part of a marking. Keep the original when there is no safe split.
Measure graph reset separately from signal setup. Skip optional GC pacing on expensive frames.
Keep a bounded driving trace outside the level so signal errors cannot evict the drive.

## 13. Road names at load (2026-12-15)

**The cause of the 5-7 minute load.** A streamed level keeps its road names as zones in `city.sites.json` (the 16 km
Kaki Bukit level: 33,745 zones, 3,000 parking spots). The game loads them at `gameplay_city.onClientStartMission` ->
`sitesManager.loadSites` -> `sites:onDeserialized` -> `sortedList:onDeserialized`, which calls `create(name)` for each
entry, and `create` sorts the whole list each time (`lua/ge/extensions/gameplay/util/sortedList.lua`): about n^2/2
entries sorted. Codex measured it with six alternating Freeroam loads of the same zip: 383 s on average with the zones,
4.5 s with them skipped; 312-445 s of each slow load was inside the city-sites loader.

**The fix: one sort.** `create` already takes a `skipSort` argument; the game's own loader does not pass it.
`lua/ge/extensions/mapng/zoneload.lua` replaces `sortedList.onDeserialized` while a streamed MapNG level loads: each
entry is created with `skipSort`, numbered in file order (`sortOrder`), and the list is sorted once. The result is the
game's own list: its per-insertion sort leaves entry k at `sortOrder` k (each new object starts at 999999, so sorts
last). Checked in game on the 16 km level's zones (first 3,000): the same order, names, vertices and old-id map as
the game's loader (ids taken relative: the game's id counter is global); 2.8 s -> 0.6 s for those 3,000, and 6.1 s
for all 33,745. Codex's in-game benchmark of the same method: 18.8 s per load (from 383 s), all 33,745 zones in
order, 1,985 sampled street-name lookups unchanged.

**In game, 2026-12-15 (0.40.6).** A fresh two-chunk streamed export (`mapng_zones_test1`, Kaki Bukit, 3,758 zones,
3,000 parking spots) loaded through `freeroam_freeroam.startFreeroamByName` as the menu does: the streamer installed
the loader before the level, zones took 803 ms (the game's loader on the same file: 4,073 ms), the game's loader was
back at world-ready, and the whole load took about 8 s. The loaded zones were the game's list exactly; the street at
the car read as before. The 16 km Kaki Bukit level (an older export, the module installed by hand for that load):
ready 32 s after the start (from 314-447 s), 33,745 zones, sites 6.9 s.

**Scope.** The streamer installs it at `onClientPreStartMission` when the level is its own streamed level (the
manifest check that holds traffic), and removes it at `onWorldReadyState(2)` and `onClientEndMission`, so editors and
other levels keep the game's function. The replacement lives on the game's shared sortedList class; with several
MapNG builds mounted the first to install it owns it and only the owner removes it. If the class is not what the
module expects, it changes nothing and the level loads the slow way (logged). Tests: `tests/zoneLoad.test.mjs`
(LuaJIT: the same list as a per-insertion sort, install and removal, a second build, the streamer's hooks).

**Not changed:** the parking-spot checks in `sites:finalizeSites` (8-10 s of the 18 s), the zones themselves, the
load-all export (no stream manifest, so its levels load the game's way).


## 14. Building LOD plan (2026-12-16, proposed)

```text
Plan     camera ---- 650 m -------- 1,200 m -------- 1,800 m
Today    |         building tiles with native detail levels    |
Trial    | near detail | simpler shapes | selected silhouettes |
Section  | doors, roofs| roof outlines   | skyline             |
Physics  | existing collision range | no new collision meshes |
```

1. Count the existing CDAE detail levels, triangles and loaded tiles on the test route.
   Inspect the source of the lite geometry and verify native detail transitions in BeamNG.
   Compare BeamNG.Earth's approach before adding any new runtime logic.
2. Start with a distance-only trial to measure the gain available at the cost of the skyline.
   Test one change at a time. Try the existing native detail levels first. Treat the distances
   above as hypotheses, measuring from tile bounds and accounting for projected screen size.
3. If warranted, simplify distant geometry at export. Keep roof height, footprint, colour and
   prominent silhouettes. Drop small facade and roof details first. Use general size criteria.
   Keep the close geometry, materials, collision, graph and non-streamed behaviour intact.
4. Compare fixed camera views and moving passes in both directions. Check missing landmarks,
   popping, seams, duplicate meshes, collision and memory after revisits. Reject changes that
   trade fewer draws for worse hitches. Ship only after repeatable gains and visual review.

## 15. Four-kilometre investigation plan (2026-12-16)

```text
Same 4,000 m square at 2 m/px, same source replay and bridge options
  A  normal export       -> all assets present
  B  streamed export     -> 1,800 m building radius
  C  same streamed ZIP   ->   650 m building radius only
```

- Use the same expressway and nearby urban streets. Confirm the footprint, route, asset counts
  and settings before driving. Account for packaging differences such as mesh formats, roads,
  navigation and vegetation. A vs B measures the whole export mode, not Lua overhead alone.
- Load in Freeroam, record the engine load time separately from scenery settling, keep the same
  graphics, camera, vehicle and ten traffic vehicles. Use a common start, heading, speed limit
  and finish line. Match the route geographically if graph node IDs differ. Check traffic count,
  damage, route completion and focus. Keep interrupted trials separate.
- Repeat passes, distinguishing first visits from revisits. Report moving FPS, long frames over
  100 ms, simulation time vs wall time, RAM, VRAM and sampled CPU and GPU utilisation. Use
  equivalent frame instrumentation in every mode. Record concurrent work and sampling limits.
- Compare B vs C for building cost and A vs B for net streaming cost. Check the skyline before
  choosing a radius. The target is sustained 40–60 FPS with road names, markings and signals.
  This investigation changes no generator defaults.

## 16. Four-kilometre results (2026-12-16, 0.41.0, builds .28)

Same 2.1 km of expressway (CTE southbound, y 6775 to 4700), a fixed timed line at 115 km/h, ten traffic vehicles with
car-to-car contact off, BeamNG in front. Data: outputs/four-km-benchmark.csv, views: outputs/four-km-views.jpg.

| | Not streamed | Streamed, 1,800 m | Streamed, 650 m |
|---|---:|---:|---:|
| Passes | 3 | 5 | 3 |
| Average FPS | 87.4 | 47.0 | 63.5 |
| Worst 1 % of frames, FPS | 62.0 | 14.5 | 17.6 |
| Frames over 50 ms per pass | 0 | 60-73 | 27-33 |
| Frames over 100 ms per pass | 0 | 0-2 | 0-1 |
| Load, first / second | 126 s / 54 s | 11 s / 5 s | same zip |

- Parked on the flyover, streamed: 70 FPS; streamer script off 73; buildings hidden 141; ground hidden 84; props 86.
  The script is not the standing cost, the buildings are. Streamed has 762 building models in 1,542 objects, normal
  284 in 1,064. Not proven: that the finer split is the cause. Normal keeps the full skyline and is still faster.
- Moving costs normal nothing (85 parked, 87 driving); streamed falls from 63-70 to 47: loading work while driving.
- Streaming follows the car, so free-camera views far from it understate what a driver sees at 650 m.
- Defects found. Both modes: the CTE southbound bridge b002 starts about 0.45 m above the road (x -5607, y 4656);
  the AI road link at (-5639, 6205) leads from the flyover to a slip road about 5 m lower. Streamed only: the
  flyover's centre divider (b015) is missing; a road graph rebuild drops a vehicle's scripted AI path.

## 17. Streamed buildings are static (2026-12-16, .29)

**Cause of the standing cost in section 16.** Not the finer split: the same 447 building tiles round the flyover cost
almost nothing made by hand (122 FPS parked; none at all 121) and 5 ms a frame made by the streamer (73), same picture.
Tested one field at a time: `dynamic = 1` is all of it (76 FPS); nightEmissive and collision cost nothing. 256 m tiles,
as DAE or CDAE, were no faster than 128 m ones. The field came from BeamNG.Earth (farfield.lua:456-461): a static
object made or removed redraws the sun's cached shadows, ~20 ms here. It counts only when the object is made.

**Change:** `cfg.staticKinds = { building = true }`: buildings are made static, the rest stays dynamic. Same 2.1 km drive:

| | FPS | Median frame | Over 33 ms a pass | Over 50 ms a pass |
|---|---:|---:|---:|---:|
| All dynamic (before), 7 passes | 46-47 | 19 ms | 237-266 | 60-73 |
| All static, 5 passes | 63-70 | 11 ms | 314-457 | 78-97 |
| Buildings static, patched .28, 3 passes | 66-69 | 11 ms | 251-282 | 63-86 |
| Buildings static, fresh .29 export, 3 passes | 65-68 | 11 ms | 254-298 | 85-134 |
| All dynamic, .29, same session, 2 passes | 49-52 | 18 ms | 221-222 | 75 |

Open: stutter is not better, and on the .29 export the frames over 50 ms rose, mostly in Lua time (50-81 a pass
against 12 for the control in the same session). The cause is not known. Not yet driven on the 16 km level.
Data: outputs/buildings-fix-benchmark.csv; views: outputs/buildings-fix-views.jpg.
