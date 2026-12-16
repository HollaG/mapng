# MapNG open items

Last reviewed: 2026-12-15 (road-name zones: the 6-minute load fixed in code; streaming: codex_streaming-fixes under test, dev ahead of main; **0.3.10 is Latest**, published 2026-12-04 01:42 UTC; release/enhance-map: chunked overview from its chunks)

The short "now" board: current work, what waits on someone, and checks owed on shipped work. The other tracking
files: `refs/output/backlog.md` holds everything wanted later, by area; `refs/output/releases.md` what shipped;
`refs/output/history.md` finished narratives; `refs/output/decisions.md` choices made and why. Items move between
these files; they are never copied.

**"H > X"** below means `refs/output/history.md`, section "Moved from open items, 2026-11-25", sub-section X. That
is where each item's full text, numbers and file names now live.

## Start here (a new session, 2026-11-30)

`docs/handoff.md` is from 0.3.7 and out of date except its "Traps" and "Useful places"; this section is the start.

1. **0.3.10 is published** (2026-12-04 01:42 UTC, Latest, tag v0.3.10 at 01ba2a9; refs/output/releases.md). Before it,
   **0.3.9** (2026-11-30 22:46 UTC, Latest, tag v0.3.9 at 96f4526; refs/output/releases.md): the 3D
   preview and 3D model export of a turned area (found by the user after 0.3.8, published 21:25 UTC the same day).
   Owed: the Windows installers of 0.3.8 and 0.3.9 not run; the GLB / DAE export of a turned area not looked at
   (shared code fixed); the turned 2D preview's zoom fix and the Game Texture default not seen on Windows.
2. **Official test levels re-uploaded 2026-11-30** (manifest 2026-11-30a, from 76c9785; all five checked through
   mapng.com by checksum; lint clean; the sidewalk level's offline check still names the stairs model, backlog 10).
   **Now: the buildings plan** (`refs/output/buildings-plan.md`, agreed 2026-11-30): steps 1, 2 and 2b on dev, seen in
   the game on the user's Cadiz Street level (area `cadiz`). Next: step 3, the texture pack. Owed: the other two
   reference streets, a street-level look, frame rate, the sweep, the release page.
3. **The user's list of 2026-11-30, not started, in the order proposed to them** (they have not confirmed the order):
   - a turned backdrop (backlog area 6: the files and what "done" means), then turned tile groups, uploads and levels
     in pieces (`refs/output/rotation-plan.md`);
   - the open review findings below, as a batch;
   - Fizz_Mechanic's structure points and the joins in levels built in pieces ("Carried from 0.3.7" under Now).
4. **Next version:** nothing started. The desktop version is 0.3.10; the next test build is 0.3.11-dev.1 (ask first).
5. **Cost:** the user asked on 2026-11-30 to keep usage down: no subagents unless they ask, short Discord reads (the
   last 10 messages), one item at a time.

## Branch state

- **main = dev** at 01ba2a9 (2026-12-04): **v0.3.10 published** as Latest (refs/output/releases.md). Since dev.10:
  the website's Generate out of memory said plainly (reports MR-APA89Q, MR-ZSGHPD), version, update page, sitemap.
  Reports of 2026-12-01 to 03 (18, scratch/reports/r1203) all read: the rest answered by earlier fixes or by design
  (the website's size limit). Owed: the release's Windows installer and portable build not run here; the user's
  installer run. The desktop version is 0.3.10; the next test build is 0.3.11-dev.1 (ask first).
- **Sidewalks with no kerb join the road** (.splatplays 2026-12-04; decision 2026-12-04, explicit no-kerb only): on dev,
  services/kerblessSidewalks.js; test level plot 8,3 (checked in game, top view and heights). Official test levels not
  re-uploaded yet (ask first). splat_armadale is a new test area
  (scratch/levelprobe/data, not in the sweep matrix yet).
- **Pedestrian streets paved to their building walls** (2026-12-04, St. George Street's bare strips along the shop
  fronts): on dev, services/pedestrianFill.js; seen in game 2026-12-05 (scratch/swarea/staug/6_, 7_st_george_*after.jpg).
  Owed: a test-level scene.
- **Sidewalks on bridge approaches** (tester list; 2026-12-05): sidewalk streets go up and down with their approach to
  the deck, the fill and wing walls composed out past their sidewalks within 40 m of a deck (terrainCompose.js
  approachWalk, eased in from junctions), a node put back to its laid height where the ground at its sidewalk's outer edge
  could not follow (another road beside, a mapped sidewalk past the fill). Test level: sidewalk level plot 3,6; in game
  scratch/swarea/ramp/ (before/after), sections scratch/swarea/run/sect_*.png. Left: the deck itself carries no sidewalks
  on a sidewalk=both bridge (both before and after); a sidewalk=separate bridge's mapped footways float up to 4 m off the
  ground along its ramps (unchanged by this, plot 3,6 east); the wing wall's top is a 5 m concrete slab where the
  sidewalk meets the deck end.
- **Corner ends at crosswalks** (St. Augustine shots 2026-12-04): a mapped sidewalk ends in a wedge and the curb strip
  stops square short of it (scratch/swarea/run/corner63.png); cause not traced yet.
- Next by the user's word: back to sidewalks, roads, bridges and tunnels (the sidewalk pedestrian-area scoping is in
  backlog area 2, scratch/swarea).
- **Sweep matrix:** 147/147 on 7c10a300 (2026-12-03; the 399-cell --all run identical too), every number the same as the morning run. Baselines from
  2026-11-30. The --all run's areas outside that set: axen@t30/untouched (lint: tunnels but no Zone) and gt_tignes
  (mh/ready bumps 29 -> 32, t30/noshape creases 71 -> 160) fail the same on 3bc4d941: older than today's work, to
  look at.
- Tests: 1713 pass. Official paths audit clean on game 0.40.6.0 (2026-12-03).
- Official test levels: manifest **2026-12-03a** (from 01ba2a9, uploaded 2026-12-04, checked by checksum through
  mapng.com).
- Mods folder: only the user's levels (verona_way, pacetti_road, RC2K packs); no test levels.
- No dev servers or background jobs left running.

## Now: streamed driving smoothness (2026-12-16, branch codex_streaming-fixes)

- **Done:** buildings are made static, 47 -> 65-69 FPS on the 4 x 4 km drive (docs/streaming/design.md, sections 16-17).
- **Long frames while driving:** 85-134 over 50 ms a 75 s pass on the .29 export, none non-streamed. First look: Lua
  time on those frames. Done means: fewer than before the change, on the 4 km and the 16 km level.
- **Ctrl+L loses the streamer:** after a Lua reload the extension does not come back ("extension unavailable": the mods
  are not mounted yet), so the next level has no scenery streaming and loads road names the slow way (320 s, 16 km).
- **CTE southbound bridge b002** starts ~0.45 m above the road (x -5607, y 4656); both export modes.
- **AI road link at (-5639, 6205)** leads from the CTE flyover to a slip road ~5 m lower; both export modes.
- **Flyover centre divider (bridge b015)** missing in the streamed export only.
- **Windows packaging** stops in desktop/scripts/stage.mjs with npm 11.4.2: its lock file lists the canvas packages of
  other systems (ideallyInert, not installed) and the package check refuses them. The .29 export ran from the bundled
  runner without a packaged app.

## Now: the level's own map on M, with search and routing (2026-12-15, branch claude/earth-map)

- **Source:** the user, 2026-12-15: the M map is blank where a streamed level has not loaded; build BeamNG.Earth's
  map (MIT) into MapNG, prepared at export and self-contained, on its own branch for Astra to review and merge.
- **Status:** built and unit-tested (node and LuaJIT); seen working in the game on a one-chunk streamed level
  (2026-12-15: M, pictures, search, route, arrows, arrival, teleport). Default on (Setup: "In-game map with search
  and routing"). Claude also checked 25 streamed chunks. Local codex.24 combines aea9d91 with
  the scoped streamer and deck paint. A two-chunk export showed all three map styles, a 3.64 km
  route across the seam and working arrows after teleport. Owed: a whole level, the pad and
  driving off route with the combined build (docs/levelmap/design.md).
- **Where:** `docs/levelmap/design.md` (design, file formats, decisions, checks owed); `services/levelMapData.js`,
  `levelMapTiles.js`, `levelMapMerge.js`, `beamngStageLevelMap.js`; `beamng/mapng_levelmap/` (Lua and the UI page);
  `scripts/levelmap/buildLevelMapMod.mjs`; `tests/levelMap*.test.mjs`.
- **Done means:** a fresh small level and a streamed one checked in the game (M opens the page, pictures line up,
  search, a route's arrows to arrival, the pad), then merged into release/enhance-map.

## Now: a chunked level's overview built from its chunks (2026-12-09, branch release/enhance-map)

- **Source:** the user's 49.152 km Singapore export (1.436, 103.786; 3 x 3 tiles of 8192 px at 2 m/px, 196 chunks), run
  in a cloud container (15.7 GB RAM) on 2026-12-09. All 196 chunks of Generate ran at 1-2 GB; the overview step
  after them was killed by the kernel at ~13 GB RSS, so Export never started.
- **Measured:** the overview step alone (scratch/overview-mem/before.png; probe in the session's scratchpad): 1,778,279
  map features (650,822 buildings, 640,050 trees and woods, 355,477 roads), JS heap to 4.7 GB at the map data,
  355,503 roads smoothed into the 12 m/px preview, 11 minutes painting textures, 11.4 GB peak, 16.8 min in all.
- **Decision (user, 2026-12-09):** build the overview's map data from the chunks (Option 2), not skip the previews.
  To be copied to refs/output/decisions.md (not in the cloud checkout).
- **Done (on release/enhance-map):** services/overviewFromChunks.js collects from each chunk as it is generated:
  exact counts (by type, map points, What to build tag counts; each feature once, by the core that holds its
  anchor) and a thinned set to draw (tunnels at full detail, main roads, railways and coast cut at the core and
  simplified to half an overview pixel, water and land use areas two overview pixels or more). The overview's
  Generate takes that set as `presetOsmFeatures` (services/terrain.js): nothing fetched again. The export panel
  and What to build read `overviewStats` where the overview has it. Tests: tests/overviewFromChunks.test.mjs.
- **Measured after (2026-12-09):** the 49 km Generate's overview step 3.5 min and 7.6 GB at its peak (was 16.8 min,
  9.2 GB alone; killed at ~13 GB in the app); the 196 chunks before it about 2 GB. Plot:
  scratch/overview-mem/after.png (plot_gen2.py). The export held 5.5-6.6 GB through chunk 20 (it was then killed
  by the container's memory limit while the test suite ran beside it).
- **Export memory estimate for chunked levels:** it priced the whole level as one export (226 GB for this one);
  now one chunk's pixels and the fullest chunk's map points (overviewStats.chunkMapPointsMax), via
  estimateChunkedExportMemory (services/memoryEstimate.js).
- **Grass in a chunked level (found 2026-12-09):** every chunk applied the level's 1.5 M grass-clump cap again
  and planted its overlap too: 204 M clumps by chunk 137 of 196, 38 GB of staged scene data; the export died with
  the disk full (54 GB free at the start), and parsing each chunk's 1.5 M lines in the merge drove the memory peaks
  (10-11 GB). Fixed: services/chunkedExport.js spreads the cap over the level as a density
  (options.grassClumpMaxPerM2), services/beamngStageObjects.js plants only the chunk's core. Tests in
  tests/grassClumps.test.mjs and tests/chunkedGenerate.test.mjs.
- **Export memory that glibc keeps (2026-12-10).** The 49 km export's runner climbed ~40 MB a chunk; malloc_trim on
  the live runner (chunk 45) took it from 6.5 to 5.1 GB, so most of the climb is freed memory glibc holds (dynamic
  mmap threshold, per-thread arenas). desktop/main.js glibcMallocEnv sets MALLOC_ARENA_MAX / MMAP_THRESHOLD_ /
  TRIM_THRESHOLD_ for runners on Linux. Owed: the full test suite once run 4 ends (only the desktop tests ran beside
  it); a shorter export with and without the settings, RSS graphed; Windows' own figure on the user's PC. Smaller,
  later: staged DecalRoad records in chunkSceneStaging: packed, below.
  - Staged roads (932940a): every road staged, packed in typed arrays (~100 B a road, ~170 MB for 1.75 M against
    ~1 GB of records); at the join only roads with an end within 0.3 m of another chunk's end of the same material
    become records (1.75 M roads sorted and matched in ~6 s). Same output as the in-memory merge
    (tests/chunkScratch.test.mjs). The offset into the staged geometry is now a double (2026-12-11): 49 km staged
    2.35 GiB of road geometry, and the 32-bit offset would have wrapped past 4 GiB (a ~1.4x larger area).
  - Correction (2026-12-11): e641c96 was NOT a regression. The seam check (scratchpad seamcheck2.py) took each road's
    chunk from its name, but a joined road keeps its first piece's name (Jalan Gemilang 3/2 s1 "_c7_3" runs 3985 ->
    4344 m, across the seam at 4096): its 5,946 "lone pairs" are ordinary segment splits inside one chunk. Run 6's level
    report (export_report.md) reads: 1,771,390 roads staged, 42,250 looked at, 20,576 pairs
    joined, 1,249 junction ends left, 194 steps over 0.5 m (worst 9.98 m: West Coast Highway and a service road at
    x 512 / -10240). Run 5 left the same 1,750,814 roads (its zip is gone). The "roads built past core" note was the same
    misreading. Check seams from export_report.md.
  - Run 6 (932940a, 2026-12-11; two earlier tries lost to container restarts): all 196 chunks, export peak ~11.1 GB
    of 12 GB, woodlands_square.zip 24.2 GB; same roads as run 5.
  - Run 5 (2026-12-10, both fixes, no live trims) finished all 196 chunks: export peak 10.1 GB of 12 GB, RSS
    flat ~6 GB through chunk 120, 7-8 GB in the dense centre; woodlands_square.zip 24.2 GB, 376,350 files.
  - Run 4 lost at chunk 152 of 196 (07:00 UTC): a gdb-injected malloc_trim, killed by its timeout, left glibc's arena
    lock held and every thread waited on it. Never inject calls into a live runner; the settings above replace it.
- **Standing (user, 2026-12-10): every code change that is re-exported ships a fresh Windows 11 x64 portable build**
  with all dependencies copied in (never symlinked node_modules; check the asar holds fs-extra and matches the last
  good listing), sent before the re-run.
- **Decision (user, 2026-12-11, evening): streaming is back on.** Earlier the same day the user had shelved it
  (scope then: grid-able cells and large regions in chunks). Why: an 8192 px load-all level of central Singapore
  (1.5 GB) takes unacceptably long to load, and a dense 16 km map at 2 m/px cannot be exported in one go on a normal PC
  (measured 2026-12-11: killed at 13.4 GB a third of the way through, laying sidewalks; 350 k features, 3.1 M map
  points, 100 k roads). release/streaming merged into release/enhance-map. Owed for refs/output/decisions.md (not in the
  cloud checkout).
- **Seam steps in a chunked level (found 2026-12-11; roads named differently per chunk fixed, path steps open).** Run 6's export_report.md: 194 road ends at one
  place and up to 9.98 m apart in height. Worst: West Coast Highway viaduct (bridge=viaduct, layer=2) at the 6_11 /
  7_11 seam (level x 512, y -17600): 6_11 leaves it at ~13 m, 7_11 lays it flat at 19.5 m. Not seen with chunks
  6_11 and 7_11 alone; reproduced (5.3 m, 7_11 flat at 19.0 m) with cols 6-8 x rows 10-11: the northern chunk's
  hand-on changes 7_11's solve. Repro: generateJob/exportJob from the app's cache with a small footprint (session
  scratchpad repro/). Plot: wch_section.png.
  - Cause (found with an edge dump of 7_11's graph): before solving, mergeLinearRoadSegments chains consecutive OSM
    ways into one road that keeps its first member's id, and which member comes first depends on the ways' order in
    each chunk. 6_11 named the eastbound carriageway 479542556, 7_11 named it 94904691; the seam lookup matched one
    id, found nothing and 7_11 solved the viaduct alone.
  - Fix: graph edges and tunnel parts carry every member way id (segWayIds, roadNetwork.js); seamRoadsOut hands them
    on and seamRoadLookup.at matches on any shared id. Test: tests/chunkSeamRoads.test.mjs ("a road chained from
    several OSM ways ...").
  - Checked on the 6-chunk repro (2026-12-11): the viaduct's five 5.3 m steps are gone (both carriageways run
    straight through x 512); steps over 0.5 m went 20 -> 15, seam joins 921 -> 926. Plot: scratchpad
    plots/seam_before_after.png.
  - Path decals buried by later ground shaping (found 2026-12-11): FIXED in a7b0e49 + 627239e. The path builder's
    on-ground decals (footpaths, cycleways, service roads, pedestrian streets; not bridges, tunnels, flush stretches)
    are marked __settle and set onto the finished ground before a chunk's seam blend (services/settleDecals.js): up
    any distance, down at most 1 m (uncapped, Boat Quay's promenade end went 16 m into the river's bed). 6-chunk
    repro at 627239e: steps over 0.5 m 20 -> 9, the cycleway steps gone, Boat Quay's end at 7.7 m beside 8.5 m.
    Largest rises per chunk 5-12 m (the Kent Ridge cycleway the most). Owed: an in-game look (user, on Windows) at
    Kent Ridge's paths and service roads, the viaduct at x 512, Boat Quay; a scene in scripts/coverage for a path
    beside a graded service road on a steep slope.
  - Still open: two gutter steps of 5.7-5.8 m at x 512 (y -14468, -16806). Likely the same cause (gutters laid along
    the road edge before the shaping); not yet checked.
- **Streamed levels: a prototype on branch release/streaming (user, 2026-12-10; started 2026-12-10).** Goal: the
  whole of Singapore playable (footbridges off) at MapNG quality, loaded round the car as BeamNG.Earth streams the
  Earth; 2 m/px first, 1 m/px the aim; a local server allowed (not needed: see the design). Where: docs/streaming/
  design.md (architecture, format, budgets, risks, every BeamNG.Earth fact with its file:line at 56840f1) and
  README.md (install, the feasibility tests); services/streamPackage.js, chunkMerge.js `stream`, chunkedExport.js
  `streamPackage`; beamng/mapng_streamer (the Lua, carried in every streamed level's zip); Setup > Limits
  "Streamed level" (7 languages), which also builds any map over 2048 px in chunks (App.vue, chunkFromSide).
  - Done here: package writer + tests; streamer Lua (LuaJIT: compiles, its .ter equals the JS one byte for byte, a
    drive with the engine faked: tests/lua/sim.lua); a 3.6 km 1 m/px export of a Bukit Timah patch at real chunk size
    (Mapterhorn z12 heights, made-up streets; 58 s, 1.4 GB peak): physics cells within 1 mm of 2.1 M drawn ground
    vertices (scripts/streaming/checkPackage.mjs); plots docs/streaming/img/.
  - 2026-12-10, more here: MapNG's real Generate + Export on real Singapore OSM (Holland Village, OSM API; Overpass
    down), 2.56 km at 1 m/px: cells within 0.4 mm of the drawn ground, lint clean (lintLevel now reads streamed
    objects), grass split into its own 150 m layer (live forest items 1.08 M -> 51 k), composer sliced for a Lua with no
    JIT; edge cases (teleport, rebase, 80 m/s, a cut cell file) pass.
  - Decision (user, 2026-12-10): grass as BeamNG.Earth does it: the game's GroundCover on the hidden TerrainBlock's
    layers, flushGroundCoverGrids at every block move, no grass clumps in a streamed level (design.md 3.9, 10b). To
    copy into refs/output/decisions.md (not in the cloud container). Seen: a 1.04 m road step at a seam on Farrer Road (the chunked export's, not the stream's).
  - In game (user, 2026-12-10, the Holland sample): it loads and draws; ~6 GB. Found and fixed (design.md section
    12): the block composer failed in the game's LuaJIT (the car fell at the block's edge); traffic spawned before the
    road graph (traffic.lua:476 crash, and the low-speed freezes: gone with traffic deleted); full grass froze ~800 ms
    a second. Ported from BeamNG.Earth: traffic held until the first graph, the graph clipped to the block, an edge
    guard, Lua garbage pacing (gcpace, MIT), the engine-Ticking debt, new-shape and Forest caps, roads to 700 m, grass
    at 0.2. Still open: freezes after frames where the streamer did nothing at 55+ km/h; the hitch line now names the
    engine phase and any full Lua collection. None of the fixes has run in the game yet.
  - Waiting on the user: a drive with stream.5 / the patched sample, sending the `mapngStreamer` hitch and `last 10 s`
    lines, with and without traffic. Fallback if streaming stays choppy: the load-all export of a part of Singapore
    (README section 5; checked here on Holland Village, 429.8 MB, 0 lint errors).
  - Done 2026-12-11 (cloud): a streamed chunk's ground, building and sidewalk models cut to a quarter of the area
    (128 squares / 128 m); on 16 km of central Singapore the largest ground model fell from 165 k to 46 k triangles,
    none over 50 k (design.md section 12, img/model-sizes-sg16km.png). Not yet driven in the game.
  - In game 2026-12-12 (user, 0.3.11-stream.1, 16 km streamed, Kaki Bukit): loads in under 10 min, still freezes
    0.5-1.9 s about every second while moving at 20-50 km/h, none parked. Streamer Lua stays under 170 ms; frames
    that make a ground or building model cost only 100-160 ms. The long ones: (a) every frame removing 250 forest
    items (1-1.9 s each, 6,500 items in 10 s); (b) "nothing" frames about 1 s apart at steady speed, most of them
    right next to an "Importing COLLADA" line (first-visit .dae to .cdae conversion), some with neither (grass is
    the suspect: the prototype's grass froze ~800 ms a second). Asked the user for three one-change runs: the same
    road twice, grassShare 0, forestItemsPerFrame 5000.
  - User's tests 2026-12-12: second pass smooth until new road; grassShare 0 no change; forestItemsPerFrame 5000 removed
    14,445 trees with a 49 ms worst frame (forest ruled out). A building .dae import inside the streamer's step took
    under 170 ms, so the import alone is not the 1-2 s. Lead (BeamNG.Earth server/cdae.py:532-583, measured on
    Windows): the engine builds each collision mesh in time ~quadratic in its triangles (51.2k tris 3.8 s; as 16
    meshes 0.09 s) and degenerates on axis-aligned grids (32k 1.1-1.4 s; jittered 1 mm: 11 ms). Our building and
    sidewalk tiles carry one Colmesh of all their triangles (ground has none in a streamed level). Asked the user to
    drive with building/sidewalk collision off (setRadius collide false) to confirm; fix if so: collision in small
    meshes, moved off the lattice by 1 mm.
  - Collision test (user, 2026-12-12: building and sidewalk collide off): no change, so collision is not it. New in
    that log: near-standstill (2-4 km/h) frames of 0.5-1 s after deleting a single object ("deleted 1"), and the long
    frames after "made DecalRoad N". Lead: every streamed DecalRoad is overObjects (it raycasts down onto the ground
    models' and other shapes' collision meshes), so adding or removing a shape under the roads may make the engine
    re-clip them. Asked for a drive with roadsOverObjects false + groundDecalType None + reload (roads on the hidden
    TerrainBlock, as BeamNG.Earth), and for Engine.Debug.getLastPerformanceMetrics (the hitch line shows no engine
    split on the user's game). The settings.json route for that test stuck the load (user folder files merge into
    the level); the road switch is to come as its own export instead.
  - Load time (user, 2026-12-12, kaki_bukit 16 km): 7 min on the loading screen. The level itself loads in 10 s; the
    rest was the game's navgraph build ("Waiting for navgraph" 705 s -> "Navgraph loaded" 1042 s), and with traffic
    on, traffic waited for it in the player step (401 s). Lead: the 68,078 empty SimGroups the stream leaves behind
    (holland sample: 1,717, loads at once). Done in code: a streamed level drops the folders left empty
    (chunkSceneStaging liveGroups), the streamer logs its start steps and first frame, the frame timer no longer
    carries over between levels, and says when traffic cannot be held. The installed 0.40.6 freeroam.lua still
    defines spawningOptionsHelper and the editor calls Engine.Debug.getLastPerformanceMetrics. Check both under the
    matching streamer. The user's re-export and load are still needed to measure the folder fix.
    **Cause found (Codex, 2026-12-15) and fixed in code (claude/fast-zones):** the 33,745 road-name zones in
    city.sites.json; the game's sortedList sorts the whole list after each one. Six alternating Freeroam loads of the
    16 km level: 383 s on average with the zones, 4.5 s without (outputs/freeroam-zone-benchmark.csv); one sort at
    the end: 18.8 s with every name kept (outputs/one-sort-benchmark.csv). The streamer now loads the level's sites
    that way (zoneload.lua, design.md section 13). In game: a fresh two-chunk export loads its 3,758 zones in 0.8 s
    (game: 4.1 s), the same list; the 16 km level with the module loaded by hand: ready in 32 s. Owed: a fresh 16 km export.
  - **codex_streaming-fixes (2026-12-13, Windows portable 0.3.11-codex.1).** The Holland sample overrode the
    other level's Lua. Its summary lacked the engine timing suffix and its 1,500 m road radius predicted all
    8,723 objects made at spawn. New exports scope the extension, imports and manifest by Lua build. Check for
    one active extension and a 700 m road radius in the log. The first 137 s of driving had 85 frames of at
    least 500 ms. Later, after switching to the camera, the block failed at streamcore.lua:238 (pointer addition).
    The new array composer matched the exporter byte for byte on a 512 m shift of the installed map in LuaJIT.
    Queued deletions are capped at 24 per frame. Turning both budgets to zero pauses scene work. Compare the
    optional terrain road setting off and on, check that blocks move, and measure driving hitches in game.
    These game checks are outstanding. The local Windows sandbox blocked the desktop runner IPC test (spawn EPERM).
  - **Generation cache (2026-12-13, codex_streaming-fixes, 0.3.11-codex.2).** Two 4096 px exports shared
    identical generation records even though the second requested streaming. Streaming now affects both cache
    checks and both stream switches invalidate the previous export. The desktop runner rejected an unchunked
    request without writing a ZIP. Check a fresh generation in the desktop app and confirm its manifest in game.
  - **Driving hitches (2026-12-13, codex_streaming-fixes, 0.3.11-codex.4).** On the streamed 8 km drive,
    213 of the 214 moving hitches listing Render spent over half the frame there. A queue over 200 previously
    raised both budget and shape allowance while moving. Above 1 m/s the trial caps ordinary spawns and
    removals at eight each, with one new shape. Render above 33 ms after scene work defers those queues and
    forest work for one frame. The summary logs queue lengths and cumulative recovery frames. Compare the same
    route on a fresh export for hitches, scenery falling behind and terrain swap errors. On the next 8 km map,
    scenery fell behind at highway speed. Ten of eleven moving hitches of at least 250 ms involved new shapes.
  - **Binary tiles (2026-12-13, codex_streaming-fixes, 0.3.11-codex.5).** Streamed ground and building
    shapes use v31 CDAE when supported. Same scheduler as codex.4. Compare the same drive for model load
    stalls, rendering, queues and any missing surfaces or collision. Direct loading worked on 0.40.6.
    The user reported similar stutters. A full pause made driving smooth and stopped scene changes in the log.
  - **Parked diagnostic (2026-12-13, codex.6).** Three isolated passes over the same virtual route.
    In game, the roads pass recorded 71 frames over 100 ms, models five and forest zero. On the codex.7
    repeat drive, three ten-second intervals contained 17 frames over 100 ms with roads paused and 121
    with road updates active. The stretches differed in speed and scene work.
  - **Ground markings (2026-12-13, codex.8).** On the streamed comparison map, 106,681 decorative
    DecalRoads became 843 render-only tiles. Raised paint and any strips that failed the terrain checks
    kept their decals. The user saw asphalt and arrows but no lane lines. The road probe logged 74 frames
    over 100 ms in 20 seconds (previously 71). The logs showed marking shapes being created.
  - **Asphalt tiles (2026-12-13, codex.9).** The trial bakes ground asphalt into opaque meshes and skips
    spawning navigation-only roads. The user confirmed lane markings returned. The parked roads test
    recorded zero frames above 100 ms. Moving hitches included three bridge imports exceeding 250 ms.
  - **Queue trial (2026-12-14, codex.12).** Reorder pending objects as the car turns. On a synthetic
    6.4 km out-and-back at 40 m/s and 20 frames/s, summing the number waiting within 500 m after
    each frame gave 12,311 on .11 and 1,369 on .12. Nearest pending object went from 152 to 230 m.
    Peak queue stayed at 471. Both passed eight block swaps without bad navigation links or missing
    objects after settling. The fake clock enforces frame counts but cannot model engine stalls or FPS.
    Compare the same bus route with traffic off and then on. No automatic traffic changes.
  - **Full .28 checkpoint (2026-12-16, 0.41.0).** 25 chunks, 17,347 saved inputs, no downloads,
    6,998,620,918 bytes. All 10,027 heads reference valid signals. All 17 previous seam failures
    have linked heads within 1 mm. Verified four in game on the two-chunk export, including the same
    head lit red then green. The 16 km Freeroam loads took 16.745, 11.360 and 11.803 s,
    with 33,745 zones and zero map-node errors. First observed empty create queues 38–46 s after
    request at 5 s polling. Two southbound expressway passes through y=6200 with ten traffic vehicles
    averaged 27.0 and 27.5 FPS. One hitch per pass (110 and 104 ms, Render 84 and 82 ms).
    On .26 with ten vehicles the 450 m controls had 11 and 14 hitches vs 1 and 0 at 300 m.
    Automated runs levelled off near 30 FPS even stationary. Recheck foreground FPS on this machine.
    Plain grey patches visible at the test junction. No claim that AI obeys every phase.
    Tests: 1,829 pass with Windows Node 26 and LuaJIT. Node 24 redirect-guard exit failure unchanged.
  - **Streaming checks (.26 to .28, 2026-12-16, BeamNG 0.41).** .26 replayed 25 chunks from 17,347
    saved inputs. Three Freeroam loads logged 17.622, 11.856 and 14.789 s. Each kept all 33,745
    zones. Scenery queues took longer to empty. No map-node errors on those loads. Light heads now
    link directly from streamed IDs. On the test route the 62-signal refresh fell from 322 ms
    to 9.6 ms. Saw green and amber on the same head. Overlapping phase starts count towards
    the maximum end time. .27 reduces only projected decal range to 300 m. Longer no-traffic
    route trials on .26 with that temporary cap had 1, 0 and 2 hitches over 100 ms versus 4 and 4
    on 450 m controls. One interrupted run excluded. The .27 fresh drive stopped early with
    22 hitches and the repeat finished with none. Cold streaming and steady FPS remain open.
    The full .26 ZIP had 17 of 10,026 signal heads across a chunk seam from the owning stop line.
    .28 keeps heads with their signal and stops projecting two non-drivable invisible fragments.
  - **Driving checkpoint (.25, 2026-12-15, codex_streaming-fixes).** The .20 drive log was truncated.
    Last 200 s outside paused windows averaged 26.9 FPS at 99.7% sim speed with ten traffic vehicles.
    Of 13 hitches above 100 ms, the largest two included a terrain swap plus LuaGC and a graph rebuild.
    .25 times map.reset separately and skips optional GC steps during swaps, resets and signal setup.
    The drive trace in /temp/mapng_stream/drive.log batches summaries, vehicle names and hitches.
    The .24 two-chunk ZIP had 1,427 light heads with unsuffixed signal references. Chunk merging now
    renames both sides. Streamed levels defer signals until the graph is ready and relink arriving heads.
    Invisible navigation strips stay virtual. Partial end baking keeps one projected remainder.
    Check visible light cycles, AI stops, graph transitions and bridge paint in BeamNG 0.41 after the update.
    Compare shadows at the same camera before changing defaults. Keep the three 16 km loads as a separate test.
  - **Generator deck paint (codex.23, 2026-12-15).** Match full lane strips against translated
    asphalt deck triangles. Keep incomplete lines live. In .22 projected asphalt hid the new paint.
    In .23 use the deck texture over matching stretches, retaining approach decals and full nav paths.
    Fresh 3.6 km test section baked 76 lines, kept 152 projected, and replaced parts of 49 surfaces.
    Both carriageways showed paint in game. No-traffic AI run through y=6200 averaged 77.5 FPS,
    13 hitches over 100 ms. Smaller footprint, 62 missing satellite tiles. Retest on a full export.
  - **Projected roads (2026-12-15).** Repeated the route below, filtering live DecalRoads by
    overObjects in memory. Terrain-only G/L had zero hitches over 100 ms at 63.1/63.9 FPS.
    Projected-only H had 32. Projected line materials alone I had 20, remaining projected roads
    alone J had six. Normal roads without forest K had 36. Baked tiles stayed enabled. Filters
    removed after each pass. Next test baking projected lines on solved deck geometry, keeping
    original navigation and fallbacks where the underlying structure cannot be identified.
  - **Render hitches (2026-12-15).** Six AI runs in .20 with the .21 bridge distance, no traffic.
    Same southbound route from (-5722, 6776), waypoint -112578_120317_8, speed limit 34 m/s.
    Compare one-second samples above 10 km/h through y=6200, before the terrain swap.
    Normal runs A/E had 34/29 hitches over 100 ms at 48.2/48.7 FPS. Pausing roads B gave zero
    at 69.4 FPS. Deferring all object deletions C gave seven at 62.6 FPS. A 300 m decal cap D
    gave 23 at 52.1 FPS. Suppressing live DecalRoads alone F gave zero at 69.1 FPS with baked
    roads still streaming. Diagnostic only. Keep road surfaces and markings, isolate which live
    decal families trigger stalls before changing the exporter. Settings restored.
  - **Bridge projection (codex.21, 2026-12-15).** A fresh .20 export selected asphalt on 663
    of 900 binary deck parts. With a fixed camera on a paired span and no traffic, the 1,750 m
    near setting left the base visible without lines after a staged approach. Enabling collision
    early by itself did not restore them. Recreating the bridges nearby and then the roads did.
    At 700 m twice and 800 m once the approach showed asphalt and paint. A continuous AI approach
    at 800 m also showed both at 94 km/h. The AI took damage. No collision fix claimed.
    New manifests load bridges at their existing 800 m collision radius. Check distant pop-in
    and other crossings. Tested live by setting the radius in .20, not a full .21 export.
  - **Solver bridge correction (codex.20, 2026-12-15).** The first 177 decks exported with .19
    selected no asphalt. The v2 solver replaces deck parts after the original material choice.
    Match the replacement edge to its road by segment, including zero. Regression test passed.
    Verify the deck counts in a fresh solver export, then check in game.
  - **Bridge surface fallback (codex.19, 2026-12-15).** Streamed decks with asphalt on all parts
    use the game's tileable asphalt as a base under projected decals. The material retains the
    concrete ground type. The generated road identifies the deck, and decoded test meshes including
    collision match the original geometry. Still check colour, lane paint and approaches in game.
    This does not diagnose why the projection disappeared.
  - **Initial navigation (2026-12-15).** The .17 level had seven main scene files, an empty
    map.json segments table, and 6,169 signal instances. After the 329 s gap, the navgraph callback
    logged success and 6,169 signal assignment errors followed. The game's trafficSignals.lua logs
    the wait on mission start and success on the callback. That interval can include other work.
    Measure entry to map.loadMap and the callback separately before blaming graph generation.
  - **Railway conversion (codex.18, 2026-12-14).** On the 16 km drive in .17 the four longest
    logged hitches (493–565 ms) loaded track DAEs. The new streamed merge splits generated tracks
    like bridges. Offline merge with all 219 original railway files and test scene records produced
    312 binary parts and one unchanged sleeper without collision. All references resolved and the
    independent reader counted 2,572,384 triangles including the fallback, matching the input.
    Measure cold loads on a fresh export. The rendering stalls remain a separate issue.
  - **16 km drive (codex.17).** No traffic or ground cover. Of 684 samples, 494 focused moving
    intervals above 10 km/h with no paused frames averaged 73.7 FPS and 98.8% simulation speed.
    Engine VRAM peaked at 3.62 GB. Render led 122 of 145 logged hitches. Loading took 336 s,
    including a 329 s wait for the navgraph. White concrete decks reported. On a sampled span,
    projected asphalt and deck bounds overlap and the deck accepts collision decals. Verify
    projection visually before changing road geometry or materials.
  - **Grass and timing (codex.17, 2026-12-14).** The source export listed groundCover in
    contentOff. The comparison level enables five native covers. Saved export options are unchanged.
    Added Grass/Lawn detail colour and softer normals on streamed ground tiles, verified in the game
    after terrain swaps. Defer navigation on collision-reload and terrain-swap frames. Keep urgent
    collision reloads eligible. Live test with ten pickups over 49.45 s: moving samples averaged
    58.7 FPS and 98.6% simulation speed. Worst frame 89 ms, no frames over 100 ms, one swap, no
    navigation overlap with collision reloads or terrain swaps. Background cap temporarily disabled
    and restored. Earlier comparison used foreground and a slightly different traffic run. AI damage
    in both tests. No causal improvement claimed.
  - **Long drive (codex.17, 2026-12-14).** 8 km level, grass share 0.2, ten traffic vehicles,
    background cap temporarily off. Over 624 s the AI needed three recoveries and sustained damage.
    Excluding five seconds after each recovery, 421 one-second samples above 10 km/h averaged
    53.3 FPS and 100% simulation speed. Four fell below 40 FPS, three during navigation updates
    and one during a terrain swap (119 ms worst frame). Five swaps, five navigation updates, no
    overlap with swaps or collision reloads, no streamer errors. Engine VRAM started at 3.82 GB,
    peaked at 4.18 and ended at 4.10. This does not establish long-term eviction. At a fixed
    viewpoint with 7,480 loaded objects, 15 s each with grass on/off/on gave 46.3/44.3/42.1 FPS.
    No clear gain from disabling grass. Test a fresh 16 km export separately. The older archive
    still projects road markings and uses Collada, so its density is not representative.
  - **Decal cap (codex.16, 2026-12-14).** Keep baked tiles at 700 m. In four focused, settled
    free-camera passes on the same 500 m arc, 700/450/450/700 m decal caps gave 27/12/9/26 frames
    >=100 ms, worst 342/185/192/340 ms. Each started with 77 baked tiles. Spot checks at spawn and
    above the arc showed nearby markings. Check distant pop-in during a drive. Keep .15 for rollback.
    At a fixed camera, with automatic streaming paused, adding and removing one off-camera test decal
    six times per variant traced the cost to the material/priority pair. With 582 decals live, median
    peak frame in the removal observation window was 114–118 ms on two geometries with m_line_white/1,
    24–25 ms with m_road_asphalt_edge_grass/9, 7 ms with either swapped priority. Lua deletion calls
    took at most 0.1 ms in this comparison. Consistent with a shared render batch update, internal
    engine mechanism unconfirmed. Do not change priorities without checking overlap and layering.
  - **Free-camera stress test (2026-12-14, codex.15).** BeamNG 0.40.6, two 300 s clockwise laps
    of a 2,380 m radius circle at z=79 m, near scenery, focused, no vehicles. The camera fallback
    reports zero speed so its loading budget differs from driving. 32 swaps per lap, zero missing
    cells or streamer errors. Lap averages 94.5 and 92.0 FPS mask 127 and 117 frames >=100 ms.
    Same ten seconds (59–69 s into each lap) fell to 19.9 and 17.0 FPS. On repeat, 30 of 41 stalls
    reported Render >=100 ms, none logged new shapes. RAM ended at 6.08 then 6.15 GB, engine VRAM at 2.82 then 3.08 GB.
    A longer drive is still needed to assess retention. Collision investigation deferred.
    Follow-up control at 59–69 s: 10 s per pass, same focused camera path, in order paused,
    active, active, paused. Both budgets zero held creation/deletion/swaps at zero. Paused: 199.9
    and 172.0 FPS, no hitches. Active: 41.4 and 55.7 FPS, 27 and 25 hitches. The latter had no swap
    or road graph update. Initial object counts 3,005/3,005/3,222/3,225. The visible set diverges
    during movement. Temporary isolation on the same arc: 0 long frames with forest only (2,280
    adds and 6,442 removals), 25 with objects and reloads disabled, 25 with two reloads. Decals
    alone reproduced 23 stalls. Other objects alone had zero. Grouping 277 decal deletions into
    eight frames cut the stall count from 24 to 8 but increased the worst from 330 to 354 ms.
    At simulated 60 km/h with the driving work cap, changing only DecalRoads gave 40 and 41 stalls,
    other objects zero. With 700/450/450/700 m road loads the decal-only passes gave 42/6/4/43
    stalls in 30 s each. Full free-camera streaming at 179 km/h for 10 s each gave 24/11/11/25
    stalls, worst 340/191/200/345 ms. Restored 700 m and original budgets after testing.
    The radius also affects baked road tiles. Check for pop-in and preserve
    lane markings and bridge surfaces before changing defaults.
  - **Live drive (2026-12-14, codex.15, BeamNG.drive 0.40.6).** Level load 33 s. On the same
    approximately 410 m section near spawn, the city bus averaged 88.4 FPS with no traffic and
    51.2 FPS with ten AI pickups (34 s each, orbit camera, 60 km/h limit). Three ten-second windows
    with traffic ran at 97% simulation speed, worst frame 62 ms. Traffic setup stalled separately.
    Both CBV warnings recurred. The bus recorded damage near the same junction on both runs, with no
    component identified. The Covet completed both short passes cleanly but took damage farther along
    an initial longer route. Investigate clearance before treating either route as a clean drive.
    This was a warmed route, with no .12 comparison or long-drive memory test.
  - **Building comparison (codex.15, 2026-12-14).** Use .15 against .12, with identical Lua and
    distances. All 39 remaining building DAEs on this map converted, retaining 1,996,897 triangles.
    Verify appearance, collision, first-visit hitches and repeat-drive FPS. .13 split 28 shapes.
    Skip .14 because its draw groups can cross the vertex boundaries seen in engine caches.
    .15 keeps each mesh under 65,536 vertices and preserves 11 close-only details.
    Check the .9 material and primitive CBV overflow warnings again. At spawn the near profile requests
    10,646 primitive groups across compiled shapes versus 18,777 at standard distances, including
    collision and alternate details. These counts do not measure occupied GPU slots. Leave traffic
    and LOD distances unchanged until the drive.
  - **Infrastructure and bus drive (2026-12-14, codex.10).** Streamed bridges and sidewalks use CDAE
    parts with at most 12,000 triangles per detail. Check bridge collisions, steps and deck transitions
    in game. Target 40–60 FPS. Before the bus spawned in codex.9, ten-second windows without scene work
    averaged 107 FPS before ten AI vehicles and 16 FPS after. Repeat with the same bus and camera, traffic
    off first, then traffic on. Check the new simulation/wall time ratio and queue sizes.
  - Video memory (2026-12-13): the user's non-streamed 16 km export (4.0 GB) ran out of RAM, then of VRAM (10 GB
    card). Estimate from the 16 km stream export's models (scratchpad dae_stats_after.json, rendered share from a
    2 km sample): ~136 M rendered triangles, ~200 M vertices, roughly 8-10 GB of mesh on the GPU (buildings ~60 %,
    ground models ~15-25 %). Streamed at the default radii that is ~4 % (buildings 1.8 km) to ~10 % (ground 3 km) of
    it, if the engine frees what the streamer deletes. Checked (user, 2026-12-13, free camera over 5+ km of the
    streamed kaki_bukit, no car): GPU memory stayed within ~500 MB of the start (6.9 GB): the run fit the 10 GB card. This alone
    does not establish whether every deleted mesh was released. Flying fast outran the building loading (expected at its budget).
  - BeamNG.Earth's answers to the same stutter (refs/BeamNG.Earth-main/docs/ARCHITECTURE.md probes and "Roads as
    meshes"): Collada is parsed on the main thread (131 k tris: 415 ms; keep render tiles <= ~8 k tris, .cdae later);
    DecalRoads re-clip when the terrain changes (3,740 roads: 140-148 ms a block move, their "massive lag spikes"),
    so roads became render-only mesh tiles; heavy preparation runs in a separate process, the game only spawns ready
    pieces in ~2 ms slices. Ours: buildings up to 161 k tris a tile, ground median 28 k, thousands of DecalRoads.
  - Backlog for streaming: split oversized shapes for binary export, tile long bridges and tracks (largest
    154 k / 127 k triangles); mark the
    DecalRoads that lie on decks so the rest can draw on the hidden block with overObjects off, as BeamNG.Earth's roads
    do (engine-probes.md P1: it re-clips by itself, no object raycasts); the game's "bindless ... cbv array exhausted
    (8192 slots)" warnings with ~11 k streamed objects (cost unknown: watch the hitch lines' Render phase).
  - Later: rebase is translation-only and off (AI map data, trailers, level-wide objects not moved); decals stay
    level-wide; the ground models' collision copy could go if roads draw right on the hidden block.
- **Owed:** the full 49 km Export again with the grass fix (in progress in the cloud session); the line on the 0.3.11 release page once its draft exists; a look at a chunked level's 2D and 3D preview and
  the What to build counts in the app.

## Now: nightly planet updates and the dead man's switch (2026-12-04)

- **Nightly planet tile update** (decision 2026-12-04, on the user's PC). Code on dev 4405c758 + 97e2f0ef:
  scripts/planet/nightly.py, scripts/planet/windows/, worker-planet-ops/ (deployed by hand). Task Scheduler
  "MapNG planet nightly" 01:00 daily (wakes the PC), runs ~/osm-planet/live/run-nightly.sh from the worktree
  ~/osm-planet/live/code (move it to a new commit with `git -C ~/osm-planet/live/code checkout --detach <sha>`).
  Planet planet-261130.osm.pbf in ~/osm-planet/live (md5 OK). First nights: seed split, then a full build (no
  uploads until every block is built), then all 63 groups uploaded (~9 h at 40 Mbit/s), then the rotation.
  Morning email 13:00 UTC (mapng-planet-ops); status in R2 ops/planet/status.json and the admin dashboard card.
  - 2026-12-05: the first real night stopped 1 s in (bare `node` not on Task Scheduler's PATH, in the weekly
    handoff refresh, which the dry run skips). Fixed in 4e8f82ee, worktree moved to it; the seed split starts on
    the night of 2026-12-05/06, so every later step is a night late.
  - Public page mapng.com/planet.html: the nightly job now writes osm/planet-progress.json every 5 min (stage,
    blocks, regions on the new snapshot); the page reads each region's live date from the planet manifest. Needs
    main for the new page; until then the frozen 2026-11-12 file stays so the old page isn't confused.
  - Checks owed: the first nights' log (~/osm-planet/live/nightly.log); disk at the first rotation night (planet
    update writes a second 96 GB copy: about 65 GB left on C: at that moment); compare a rebuilt group with live OSM
    (scripts/planet/compareTiles.mjs) before trusting the rotation.
  - Waiting on the user: Windows Update active hours over the night.
- **Dead man's switch** (decision 2026-12-04). mapng-dms Worker deployed (daily 15:00 UTC); guide source
  refs/output/dms/handoff.md, built and uploaded by scripts/dms/build.mjs (weekly by the nightly job).
  - Live on main 12a53dbd; CONTACT_TO and GITHUB_TOKEN set (2026-12-04).
  - Waiting on the user: the [FILL IN] parts of the guide;
    GitHub's account successor setting and a Discord co-admin (their own accounts).
  - The desktop app shows the notice from the next release on.

## Done on dev since v0.3.8-dev.8 (2026-11-30)

From three read-only reviews of the 0.3.6 / 0.3.7 work (`0514745~1..v0.3.7`, about 7,500 added lines), the 17 reports
of 2026-11-25 to 30 (R2 `crash-reports/`) and the user's list. Each finding was read again before it was touched.

- GeoTIFF export placed by the map's bounds (every tile of a map got the same spot; wrong size off 1 m/px); one asset
  export at a time (`exportGeoTiff.js`, `ExportPanel.vue`).
- Exit ramps and long slip roads: each merge worked out on its own piece (`mergingLinks.js` linkPiece / roadPiece).
- Levels in pieces: seam road pins match a way the footprint clip cut (`chunkSeamRoads.js`); merged files written as
  bytes in parts (report MR-6YXDBM: 49 km, 784 pieces, "Invalid string length" at the last write).
- Desktop: Generate after Modify fetches afresh when the level's saved data is gone (reports MR-KFYN7E, MR-8HP2RY);
  the test-level download handles a failed write (`desktop/main.js`).
- A picture canvas without memory is said as out of memory (report MR-EVAS7R).
- A damaged .shp no longer spins; road mode's open roundabout arc never wraps; fastHypot in the sidewalk grading.
- A bridge's deck moves with a placed road (structures level scene "placed bridge", seen in game).
- Left-hand traffic: two-way lane lines, mapped lane widths, lane-change lines and turn arrows (`markingLaneCounts`
  leftHand; roads level scene O; the asia region's roads level built and seen in game).
- The Surrounding tiles download one tile at a time: the likely cause of recklessandfeckless's crash with the backdrop
  on (not reproduced, no size or build given; `scratch/verify-pw/e2e_surround.mjs`). Ask the reporter if it still
  happens.

**Open, from the reviews (not started):**
- A placed way in a tunnel is drawn off its tube (the decal is shifted, the tube is built from the way's own line by
  the tunnel builder). The bridge half of this is fixed: the deck's line moves with the road (structures level scene
  "placed bridge", seen in game 2026-11-30).
- Carriageway splits keep one plan per way: a carriageway that leaves one split and arrives at another loses one end
  (`carriagewaySplits.js` plans.set / tapers.set).
- A width taper carries the lane lines onto the next piece in that piece's own node order, wrong where the two ways run
  opposite and the lanes are not symmetric (`findWidthTapers` mapOffset / dividerOnto: `sign` is not used there).
- `laneCounts` ignores `lanes:both_ways`, and takes a link with no oneway tag for two-way (`lanePlacement.js`).
- Level tunnel plan: an underground fork is read as a portal, ways of different `layer` never chain, `zAt` answers by
  position alone (`levelTunnelPlan.js`; levels in pieces, tunnels over 100 m cut by a piece's grid).
- Road mode across the antimeridian: the corridor's box is a plain min / max of longitudes (`roadCorridor.js`).
- Level-crossing barriers can stand in a neighbouring track's bed (two tracks 4 m apart, `levelCrossingBarriers.js`).
- A path crossing one rail edge twice gets one pad; two paths within 2 m share the first one's width (`railTrack.js`).
- A skipped release stops later test-build offers (`desktop/updater.js` check()).
- Open-roof posts across a canopy's driveways (`beamngBuildings.js` buildOpenRoof); the merging-link search has no
  spatial index (`mergingLinks.js`, slow on a freeway-heavy area); a level named with `mapng_ground_` breaks its
  chunk references (`chunkMerge.js` rename).

**Reports with nothing to fix here:** five "still running when the page closed" (the user left); two website exports
and one Generate out of memory at 16384 (told so); MR-5JTN9C Generate at 16384 with 5.4 GB free (native out of
memory); MR-23SJBF access violation at 16384 on 0.3.6 and two crashes without a log or dump (MR-TFFCZK on
0.3.8-dev.1 "a small area in Latvia", MR-3DVBKW): nothing to go on.

## Left from the review of the 0.3.8 work (2026-11-29)

- **A turned backdrop** (switched off for turned maps in 33151d5; backlog area 6).
- **Modify on a turned level:** run on the Linux and Windows builds of 0.3.8-dev.9, 0.3.8 and 0.3.9 (2026-11-30): the
  angle comes back and the level exports again.
- All the in-game looks owed from that review were done on 2026-11-29.

## Now (0.3.8)

A new session starts with `docs/handoff.md` ("Work list").

- **Sidewalk fixes (0.3.8 target; the user chose all three, 2026-11-26).** Their St. Augustine level
  (`scratch/stagsw/`: user_level.zip, area `st_aug_sw` from its own map data, tools/ for extract, curb check, back
  heights, sections, corner plots, Mapillary fetch; photos in mapillary/). Three faults:
  - (3) **back edges flush: on dev 796e139.** Edges over 10 cm proud 72 % -> 19 %; sections `sect_king.png`, game
    `backedge_game_before_after.jpg`; sweep no failing cell. On the 0.3.8 draft page.
  - (2) **verge between road and a mapped sidewalk: on dev ce9a180.** With (3) the sidewalk sits flush with its verge;
    town roads' edge blends are asphalt into grass only (no random dirt), concrete roads have no blend. Ponce de Leon
    Blvd before/after `verge_game_before_after.jpg`. Left: a grey strip there from the terrain paint under the verge
    (the base texture's road width, not a decal); the sidewalk 8 cm under the uncurbed trunk road.
  - (1) **corners: on dev 6430ad6.** Rounded corners keep clear of every road (the 1.5 m lean of 00608b7 put a curb
    in King St.'s lane, the user's screenshot); where none fits and only the corner's own two streets are in the way, the
    corner is paved square to the curb (clearing the raster's overreach in it, 2 m back over the sidewalks' ends), never
    round a roundabout or with a road's centre line inside it (val_disere). The export log counts them (St. Augustine
    508: 498 rounded, 8 square, 2 open). Checked against the user's photo of the Lightner Museum corner: the real one is a
    wider apron to the planting beds; ours is a sidewalk-wide L (a wider apron would be a further step, not started).
  - **Scenes: sidewalk test level plot 7,1** (side street jogging into a crossroads, two-width T with a square corner,
    concrete trunk with a mapped sidewalk), checked in game. Official test levels re-uploaded 2026-11-26 (manifest
    2026-11-26b, from 7565a3d), all five checked through mapng.com.
  - Found on the way, not sidewalk work: a hole in the road surface where a street's width steps at a junction (the
    two-width T, 7 to 13 m); St. Augustine's grey strip under Ponce de Leon's verge is the terrain paint.
  Joins "sidewalks at banks and the water", the sidewalk order of 2026-11-24 and the stairs model (backlog 10).
- **v0.3.8-dev.1 cut 2026-11-27 (6e8d5f8)**, the user's go-ahead: the St. Augustine sidewalk fixes (back edges, verges,
  corners, courtyard mesh 4eadc23, set-back verges 334b05c, shore edge 5271c23), markings on placed roads d551ff0,
  joint shift 87db1e0, width:lanes:start/end 1da6525, service roads in nav 12d9231, tagged widths to 2.5 m f0d7888
  (sweep baselines for w_barcelona and dev_pilchowice re-recorded, accepted by the user). Test levels not re-uploaded
  yet (roads G/I/J/K, sidewalks "set back"): ask first.
- **Parking per way** (thecoachtoma 2026-11-27, his report pramon_s_pr, area `toma_parking`): done eedc9e9 (after
  dev.1). **Smoothing between roads** (his screenshot `scratch/discord/2026-11-27/smoothing_0224.png`, "road by road
  instead of the local road layout"; and a wish to level road and sidewalk together): asked for a report of a small area
  like the parking one; goes with the smoothing follow-ups.
- **Trenches beside roads raised above a generation-time bench (own tests, Latvia, 2026-11-27; likely Toma's
  smoothing lumps).** Five hilly Latvian areas on 30 m (`lv_sigulda`, `lv_cesis`, `lv_sabile`, `lv_gaizins`,
  `lv_sigulda03`); only Sabile shows it: 26 uphill-side samples with a trench > 0.5 m, deepest 0.97 m, all on Meža iela
  (secondary, down the Abava valley at up to ~14% on 30 m), plus a junction centre 0.54 m low (Kandavas / Talsu / Meža)
  and 7 creases. Cause: on coarse data main roads keep their class grade (profileSolve `allowedRise`, secondary ~11.6%),
  so the export bridges the concave stretch up to 1.4 m above ground, and its side slopes stop at the bench the
  generation step (`smoothRoadsInHeightmap`) cut under the old line, leaving that bench as a trench; each road's corridor
  ends at its own edge, so junctions dip. RAW (export shaping only) has none (deepest 0.22 m). Fix to design: side slopes
  run out to the ground outside the generation bench (or the bench re-graded to the export profile), and junction
  corridors blended as one envelope. Tools: `scratch/kaunas/` rough.py, ditch.py (trench count), sections.py,
  longsec.py, junction_view.py; plots in `scratch/kaunas/lv/`.
- **Simple 3D Buildings (building:part) not read at all** (thecoachtoma 2026-11-27, test file
  `scratch/discord/2026-11-27/toma_s3db/test.osm`, OSM2World render beside it): parts not fetched (overpassQuery wayKeys)
  nor typed (osm.js). Waiting on the user's buildings plan (with lominsax's Blender addon idea; local generation, no mesh
  downloads). OSM2World (LGPL) for comparison and ideas only.
- **MapNG-only tags (thecoachtoma 2026-11-27):** `mng_flat=true` on an area (flatten the whole polygon, e.g. a
  parking lot) and `mng_no_lane_smoothing=true` on a way (no width taper, e.g. a square parking bay). Needs the user's
  call on a tag namespace (outside OSM: tagging for the renderer if uploaded; fine in a local file).
- **Smoke check's intermittent 404:** a Mapterhorn z17 tile over the app's Flagstaff start (no lidar there); upstream,
  harmless; the smoke script could ignore /api/mapterhorn 404s.
- **From thecoachtoma 2026-11-27:** his service roads with sidewalk=left came out bare; the code builds them since 0.3.7
  (on level ground, pieces of 8 m+). Waiting on his way ID or coordinates to see which rule dropped them.
- **Discord feedback after 0.3.7 (2026-11-26), in the order agreed** (the user: "proceed with your recommendations"):
  1. **Stop lines and zebra crossings ignore placement** (thecoachtoma): done d551ff0 (centred on the drawn road;
     roads scene G has a zebra; checked in game on his Savanoriu area).
  2. **A sideways shift at a joint does not blend** (thecoachtoma, screenshot + satellite in
     `scratch/discord/2026-11-26/`): the left lane ends as a right lane begins, same width, the road steps sideways with
     grass at the step; the taper only starts on a width change. Done 87db1e0 (shift-only taper; roads scene I).
  3. **`width:lanes:start` / `:end`**: done 1da6525 (roads scene J); squeezed on divided roads mapped on their median
     edge until 7ac9047 (the twin fit reads placement now; thecoachtoma's Pramonės pr., area `tsm_pr`).
  4. **A guide to manual improvements** (Splatplays): how to tag OSM or fix a level after export. Scope and place the user's.
  5. **Road mode: more points along the road** (glitter_shitter): done (waypoints: click on to extend, drag to re-route,
     double-click to remove; a click never replaces the road). scratch/verify-pw/e2e_road_via.mjs.
  6. **"Surrounding tiles" and "include backdrop" together crashed a computer** (recklessandfeckless): to reproduce
     (which build, web or desktop, map size).
- **Placed roads in the ground + placement=transition** (thecoachtoma, Discord 2026-11-27; his roundabout area
  `tsm_rb`, plots `scratch/transition/`). Done 2026-11-27: the ground's materials (and so the grass foliage) painted
  where placed roads are built; transition ways joined to their neighbours' drawn roads (services/placedRoads.js), the
  neighbours no longer eased into them; roads test level scene G. Open: an in-game look at his roundabout, the north
  spot where four pieces meet.
- **Done 2026-11-28/29, in test builds dev.4 to dev.7** (thecoachtoma, glitter_shitter): turned maps' material layer,
  land cover, canopy grid, backdrop water (f293088, the user's Daytona level); spawn points in road mode (d58f514);
  twin fit and placement (7ac9047); lane dividers from change:lanes (bba3050, roads scene M); turn lanes full width
  to a crossing road (f10c245, area `tsm_sav`, roads scene N, seen in game by the user).
- **Waiting on thecoachtoma:** which arrow he means by "merge arrows drawn as opposite turn arrows" (merge values paint
  nothing; the arrow at his spot is the next way's `left||`, placed "from the way's own line"); an area for the parking
  + left_of / right_of inconsistency; what he wants from Relation:connectivity (backlog area 2).
- **Turned areas (0.3.8 target).** thecoachtoma's rotated box; plan `refs/output/rotation-plan.md`, scope one tile
  (decided 2026-11-27). Status 2026-11-27: on dev (d3fae10 + the 2D preview commit): map handle + angle field, Generate,
  OSM clip, export, sky turned (checked in game: sun 30 degrees off at a 30 degree turn), 2D preview overlays, 3D preview checked; web
  end-to-end `scratch/verify-pw/e2e_turned.mjs` (Kaunas 512 m at 30 degrees, every road check zero); test exporter
  `ANGLE`/`TURN_SIZE`. In test builds since dev.3; the user's Daytona level (2048 m, 37 degrees) looked right in game after f293088. Open (and the review's points 1, 3, 4, 7 above):
  - spawn heading, map screen picture and minimap on a turned level, looked at on purpose;
  - desktop end-to-end (the job carries generationOptions, untested);
  - a turned scene in the synthetic test levels (they are north-up by build: needs a turned coverage export);
  - later: tile groups, uploads, levels in pieces.
- **Carried from 0.3.7** (`docs/handoff.md`): Fizz_Mechanic's remaining points (road-to-bridge/tunnel joins, lake
  galleries, the dam's tunnel box, bridge width: needs the place); long bridges in levels built in pieces; slip roads
  at the outer lane (five points); Mesh Road joins and hairpins; the ride-alongs. Toma's notes of 2026-11-24 (a)
  road smoothing beside another ground road, (b) smoothing under paths (backlog area 1).
- **Left from the 0.3.7 street work** (backlog): Toma's Kaunas junctions once his placement edits are on OSM; painted
  asphalt not tapered at a lane gain; the painter assumes right-hand traffic for two-way placement:forward/backward;
  the 16 m Savanoriu piece widens over a short run.

## Housekeeping after 0.3.7

- Dependabot: open alerts on vite (1 high, 7 medium, 1 low) and esbuild (dev tools, not in the app) and minimatch in
  /desktop (medium). Left for after 0.3.7.
- The user: run the signed Windows installer (not run here since 0.3.6).

## Smaller open points from the moved sections

Each was open when its section moved. Detail in the H section named.

- **Test levels:** the other four regions; a test that fails when a tag lacks a plot (`docs/handoff.md`). The
  sidewalk level as a sweep area; the trunk's narrow median (plot 6,3) shows no jersey barrier (check if still
  open). H > Now: the sidewalk test level.
- **Levels in pieces (chunked):** paths and service roads jump where one piece has an open tunnel cutting and its
  neighbour has ground over it; a street on a lid over a tunnel trench on a join can dip (Frederiks gate); no real
  mountain tunnel built end to end yet; a long bridge or tunnel reaching more than 128 m past its piece's core is
  cut. H > Priority list (items 3 and 7), H > Now: review of last week's work, H > Now: tiles in step 1.
- **Chunked on desktop:** downloads saved with the project (Modify), memory measured, the 23 km road end to end in
  game; the per-chunk prefetch at Generate runs the whole Generate (a downloads-only pass would halve it).
  H > Now: tiles in step 1. (Check if still open.)
- **Tiles plan:** step 4 (speed for big shapes); the stats page's batch counters. `refs/output/tiles-plan.md`;
  H > Now: tiles in step 1. (Check if still open.)
- **Code review leftovers:** no test runs a two-chunk export and merge, the corridor against the real bounds, or a
  share round trip; the seam blend skips silently on a size mismatch; 16384 is written in three places. H > Now:
  review of last week's work. Map-frame leftovers: `refs/output/map-frame-plan.md`. (Check if still open.)
- **Shaped levels:** not looked at: the big map's picture in the game's own map view; a plain square ground-model
  level's rim. H > Priority list (item 5).
- **App look checks:** the progress card during a real desktop export, and the "export complete" window and report
  dialog; the thumbnail on the game's level list screen (preview.png itself checked); an anchor at a free point (if
  wanted) and an export with the anchor off tile 1, in game. H > Now: the user's dev notes.
- **Memory:** the website export's peak never measured on a dense city (the 15,000-road warning comes from the
  reports alone); window out-of-memory reports MR-SGQTD6 and MR-VYQGBY have no log. H > Priority list (item 9),
  H > Now: reports since 2026-11-22, H > Now: crash reports.
- **Sidewalk drift traced to three causes;** Amsterdam Centraal's clusters listed, not sectioned. H > Priority list
  (item 10).
- **Fizz 0.3.5, beyond the handoff's list:** [11] and [14] not matched to a gallery; the other eight galleries not
  exported one by one; [05] a road that narrows, [07] a wall too wide; [18] the dam's dark face in normal mode; [15]
  small bridges solid underneath; sidewalk slabs tilted at a roundabout; wing walls at a city's tall approach (naldo)
  not seen in game; Zion's "spikes near structures" 0 -> 927 not checked in pictures; a road level's picture in game.
  H > Fizz_Mechanic's feedback on 0.3.5.
- **Fizz 0.3.3, still listed:** 2.4 (cliff beside a covered bore, t001's south portal, side opening); 2.8 Rue de la
  Poste lifted by a driveway apex pin; item 4's road points (1.1, 1.3, 1.6, 1.8, 4.3, 4.4, 9.2, 9.3; check 1.2,
  1.5); 4.2 a building over a portal; 3.5 and 2.7 to look at; item 8's Mesh Road points; 5.1 single objects in the
  World Editor; regional looks for the Andes and Colorado (backlog). H > Fizz_Mechanic's 0.3.3 list. (Check which
  are still open; much of it overlaps the handoff's Fizz item.)
- **Before 0.3.5 leftovers:** hairpin arms whose surfaces touch (a sheer step); steep cut/fill faces on hillsides;
  the road levelling at Generate reaches the export as "survey"; road edges on steep ground (relax the seam);
  sidewalk tilt with shaping off; more jagged-edge examples wanted from the user. H > Before 0.3.5. (Check if still
  open.)
- **The user:** ran the signed Windows installer of 0.3.8-dev.9 on 2026-11-30 ("the installer works"). The
  installers of the 0.3.8 and 0.3.9 releases themselves have not been run. H > Priority list.
- **Toma (LAZ uploads):** check the gap fill on a dev build; a two-sided outlier filter and Kriging left for later.
  H > Before 0.3.5.
- **The user (optional):** a second update key pair, so the first can be retired (its public half into
  `UPDATE_KEYS`). H > Now: security pass 2026-11-23.
- **The user:** post the draft answers to Fizz (`scratch/fizz033/replies_draft.md`), and tell Toma and
  thecoachtoma what is on dev (never post to Discord ourselves). (Check if still open.)
- **The user:** brokenbraincells_ asked (2026-11-20) whether the Game texture paints real tileable materials.
  (Check if still open.)
- **A BeamNG developer:** whether dev.7 ends the console errors and the low frame rate on a lake-country level.
- **A BeamNG developer:** whether `utcOffset` reads right (it tested correct in game here).
- **The tester who asked about smooth roads:** what he makes of Mesh Roads.
- **Questions for the project owner:**
  - A Performance / Balanced / Quality preset (needs measuring on more than one PC first; backlog area 9, "Export
    quality for weaker PCs").
  - System specs optional in reports, plus the CPU model.
  - Geo data back in Basic mode.
  - Removing the old `osm/` archives from storage.
  - The Base Texture size behind a 2:36 Generate; what was seen with the desktop comparison report; the map size
    where the blend slider lagged.
- **Reminder, 2028-11-16:** the Azure secret `mapng-client-secret` expires; replace it and `AZURE_CLIENT_SECRET`
  before then, or Windows tag builds fail. H > Now: security pass 2026-11-23.

- **Car parks and tree sizes** (thecoachtoma, Discord 2026-12-03, report algirdo_g, area `toma_algirdo`; the user
  2026-12-03): stone car parks paved like squares (`plazas.js isPavedLot`); paved car parks are the terrain's asphalt
  paint with their aisle decals dropped inside (nav roads kept, `beamngPedestrian.js outsideLots`), no aisles and no
  satellite grain painted in them in the game texture (`carParks.js`, `osmTexture.js`, `satelliteDetailStrip.js`
  value 2; unpaved car parks alike, wheel stops instead of lines (`beamngParking.js buildWheelStops`, the game's `s_curb_module`), `surface=unpaved` gravel; coverage scene `paintedLots`); trees sized from height=* / diameter_crown=* (`beamngTrees.js fitMappedSize`). Mesh slabs for every car
  park were tried and taken out the same day (too many triangles; decision in refs/output/decisions.md). Checked in
  game on St. Augustine (`scratch/discord/2026-12-03/staug_lots/game_paint_*.jpg`) and the coverage scene `pavedLots`.
  Open: bare ground where an OSM car park outline stops short of the street (the aisle decal bridges it, as before).
- **Dependabot security check fails** (seen 2026-12-03 on e3486789 and 3bc4d941): `security_update_not_possible`, an
  alert whose fix Dependabot cannot apply by itself; builds and deploys are unaffected. Open: read the alert in the
  repo's Security tab and update the package by hand (lock file rule: commit package-lock.json).
- **Grass on model ground** (glitter_shitter, Discord 2026-12-03: a road-mode level had no 3D grass; road mode and
  several tiles always export model ground). Forest clumps from the GroundCover types, on by default for model
  ground (`services/grassClumps.js`; decision 2026-12-03; measurements in backlog "ground as models"). Open:
  - a coverage scene on model ground with Lawn, Grass and DirtGrass side by side (owed under the test-levels rule);
  - thinner than a terrain level from above, above all on DirtGrass; a higher budget on small maps could close it;
  - the model ground's own material looks pale and sandy beside the terrain's grass detail on the same layer;
  - checked on one fast PC only; a weaker GPU wants a look.

## Checks owed on shipped work

1. "Extremely heavy" card, the Mapterhorn base tile and the new size selector looked at in the running app.
2. The new 3D model rows (Area, Tiles, Point spacing) in all seven languages.
3. The two sweep areas BeamNG developers exported (dev_szczyrk, dev_pilchowice, added 2026-11-16) have baselines
   recorded as they are, not looked at in game: the dam area shows ground through a deck at 3 places and 5 spikes
   on the coarse survey with Ready to drive, and 4 spikes on the fine one.
4. Amsterdam Centraal after the river-width fix (2026-11-16): the station's island is back on its surveyed ground,
   and the ground now comes through the raised decks in far more places (Mapterhorn Ready 42 -> 323, 30 m Ready
   11 -> 63; baselines re-recorded). Not looked at in game. In 2D (2026-11-16, scratch/devareas/amc_comb.png) the worst
   spots are the road ramps diving under the station: the export cuts the two carriageways to -3 m where the survey
   has one gentle ramp down to about +1 m, and leaves a ridge at +5 m under the deck between them (b019). Needs the
   structure solver looked at for a tunnel approach beside a deck; not fixed.
5. tychonas on GPXZ (30 m there, not lidar): the centre street is still held to its class grade in a trench up to
   6 m deep with toothed sides. By design on coarse data; on the 1 m lidar it follows the hill (checked in game
   2026-11-16). A small deck fragment at the map's east edge (500, -338) is a mess of slabs.
6. Security pass: the Windows build with fuses not started on Windows; on mapng.com, `/admin` carries the content
   policy and Cloudflare's injected script takes its nonce. H > Now: security pass 2026-11-23. (Check if still
   open.)

- **Buildings and the texture pack (2026-11-30 to 12-01, on main since 6d8120e, no release yet).** Status and open points:
  `refs/output/buildings-plan.md` (status log). Draft notes: `refs/output/release-notes-0.3.10.md`.
  - Live since 2026-12-01: pack on R2 (`building-textures/`), route `/api/building-textures/…` on main (6d8120e),
    the choice in the export panel; checked in a browser on mapng.com. No release cut: the desktop app gets it
    with the next version (a test build first: ask).
  - Checks owed: Leeds and tychonas with the pack; frame rate on a dense tile; the desktop app end to end (download
    into the app's data folder, export) on a test build; the pack's 2K quality in game; sizes of the paving sets.
  - Left in the user's mods folder for looking: `cadiz_street_new_roofs.zip`, `cadiz_street_textures.zip`.
  - Test build v0.3.10-dev.2 (2026-12-01): Linux and Windows portable pass at 1K and 2K; waiting on the user's
    run of the signed Windows installer.
  - **thecoachtoma, building parts, 2026-12-01 evening** (on dev.3): "a bug with complex buildings ... you never render
    an outline", a building mapped as a `type=building` relation (outline + 7 parts), his file and micro export in
    `scratch/discord/2026-12-01/toma_parts/`. Two things: (1) **his parts are local JOSM edits, not uploaded**
    (negative ids; 4,411 new and 730k edited elements in his kaunas.osm), so his export, read from the live servers,
    had no parts at all and the server's outline (building=yes, 13 nodes): MapNG can only build them from his file
    loaded in the app, or once uploaded. (2) From his file, MapNG left 6 of the 7 parts out: the large L-shaped part's
    vertex middle lies outside the outline, so it matched no outline, and the rest covered under half. Fixed on dev:
    relation membership ties parts to their outline (osm.js tags `mapng:building_rel`), and a part is matched by a
    point surely inside it. His building now: 7 parts in place of the outline (`parts_plan.png`). The user says he
    had loaded his own file when he reported it. Seen in game from his file: the parts built, the outline not; they
    first took a wall and roof each, now one look for the building (`ingame_parts_mixed.jpg`,
    `ingame_parts_one_look.jpg`); the commercial part still differs from the residential ones (its own class).
 the sweep matrix first (147 cells, no regression,
    `scratch/sweep/matrix_2026-12-01b.log`). Adds to dev.2: thecoachtoma's two road fixes, building parts, the
    Open Source rename and credits, the failed-download notice, one copy of the pack in levels built in pieces.
    Not run on dev.3: the end-to-end checks on the Linux and Windows builds; the user's installer run.
  - On dev after dev.2 (not in a build, not on main): the pack's download state under its choice with "Try again"
    (2aea8f6, checked in a browser with the route failing, then serving); the pack's textures once at the root of a
    level built in pieces (a83360f, checked by merging one export as two pieces; not loaded in the game).
  - Done 2026-12-01: Leeds and tychonas looked at with the pack; the choice renamed (Native / Open Source 1k / 2k)
    with credit links; building parts (Simple 3D Buildings) read and checked (thecoachtoma's file, Potsdamer
    Platz, the previews, a scene in the coverage test level). Official test levels re-uploaded 2026-12-01 (version 2026-12-01b, live): the building-in-parts scene and roads scene J3.

- **thecoachtoma, Game texture overriding mapped grass (Discord 2026-12-02).** Done on dev: small or narrow mapped
  areas painted as mapped by default, "Ground under mapped areas: Map only" in the panel (seven languages, saved with
  the session). Pictures `scratch/discord/2026-12-02/toma_grass/compare.jpg`. Checked in game 2026-12-02 on toma_parts (before / default / map only: `game_compare_close.jpg`). Not checked: the desktop
  runner reading the choice at Generate (it reads the page's settings as the blend does); thresholds on a rural area.
- **thecoachtoma, round paved area outlines (Discord 2026-12-02).** Done on dev: Map data > Round paved area outlines
  (off by default, seven languages, saved with the session); coverage scene at (210, -266), checked in game. Plots
  `scratch/discord/2026-12-02/paved_round/top.png` (his Kaunas file: 28 of 64 paved areas rounded). Desktop app checked
  2026-12-02 (Kaunas, Dainava: 6 areas rounded at 39 corners); walls along an edge follow the curve (847c59d6);
  the user confirmed it in game 2026-12-02 (`edge_line_close.jpg`, the mapped outline drawn over the paving). The effect
  is a few tenths of a metre on finely mapped curves, clear only up close. Full sweep 2026-12-02
  clean (147 cells, choice off), web and desktop e2e passed; in 0.3.10-dev.5.
- **thecoachtoma, Game texture asphalt wider than the roads (Discord 2026-12-02).** Done on dev: pieces with mapped
  widths painted at their own (not the corridor's widest), width:lanes:start/:end narrowing, street parking only when
  assumed (as the export), road ends capped at the narrowest road there. Measured on his area and the roads and
  sidewalks test levels (`scratch/discord/2026-12-02/toma_roadpaint/`: area_*.png, which.py, diff_under.py); checked
  in game. Not checked: desktop app; a sweep (texture only). Waiting on the user: corner cut-off 60 vs 70 degrees and
  skipping symmetric shapes for Round paved area outlines (held).
- **thecoachtoma, park as gravel and a big lawn grey (Discord 2026-12-02).** Done on dev: green areas (grass, park,
  garden, village green, recreation ground...) painted as mapped whatever their size, areas inside them too, other land
  cover and grass painted largest first; commercial / retail / industrial concrete turned lawn where the satellite
  shows green (the user's note); export report line for the ground setting. Areas `toma_perkaso`, `toma_kalnieciai`;
  checked in game. Not checked: the commercial lawns in a real export (the test export has no satellite classes;
  unit test only), desktop app.
- **thecoachtoma, mapped trees dropped (Discord 2026-12-02).** Done on dev: every natural=tree point built (his area
  54 -> 128 of 128); report and log counts; coverage scene at (270, -266). Checked in game. Sweep clean 2026-12-02 (147 cells); in 0.3.10-dev.6.
- **Crash reports, the latest 20 read 2026-12-01 (27 Nov to 1 Dec; copies in `scratch/crash/`).** Already handled:
  MR-6YXDBM, KFYN7E, 8HP2RY, EVAS7R, 5JTN9C (listed above). The rest:
  - **MR-HJ3MPX, RYBVAC, V82NW6 (one computer, 0.3.9, Windows build 26300, 16384 at 4 m): "spawn EPERM".** Windows
    refused to start the app's own node.exe (both programs are validly signed: checked on dev.3). The message said
    nothing useful: now a plain reason in seven languages (security software, Smart App Control, a company policy;
    allow MapNG and resources\node\node.exe), on dev. The person cannot be asked (reports are anonymous).
  - **MR-AH2C65 (website, build 46f58ed = dev.3's code, 3906 px at 10 m, 97 chunks):** the browser could not read
    back a file it held ("NotReadableError"), at chunk 1 of 97. Shown to them as the browser-storage message. Odd
    that it came at the first chunk (not storage running out late): not looked into further. Its log also says the
    export downloaded 3 Mapterhorn tiles the data step should have.
  - **MR-QWHVSD, V8TXGP (website export, 16384 at 1 m), K89EJT (website Generate, 16384):** out of memory, told so;
    the website's limit. **MR-5VV7FB, TVC4JC, JDW9RB:** "too big for the website", by design. **MR-TVAS8R (0.3.8):**
    disk full, told so. **MR-CTHXEN, MNFRCJ, V5PEKQ, JBTN34:** the tab closed while a job ran (no error to fix).
- **Discord, read 2026-12-01 (#general; #bug-reports quiet since August).** New:
  - **thecoachtoma, a bug: lane lines at a road join ignore `width:lanes:start` / `:end`** ("it has a chance to
    ignore them completely and try to do blending ... especially when there's a lane count difference"; his view:
    widths given at start and end are followed whatever else). His picture, micro export and report:
    `scratch/discord/2026-12-01/toma_join/` (Savanorių pr.; the report's log: 8 ways with widths along the way, 2
    joints left square, 2 pieces "narrowed to the next piece of the same road"). His 238 MB kaunas.osm is on the
    message, not fetched. **Fixed on dev 74ce477 (2026-12-01):** the cause was a lane mapped 0 wide at one end
    of a way (it opens or closes along it): a 0 in the list was refused, the way fell back to equal lanes and its
    ends were blended. Now read; and a joint with mapped lane widths on both sides gets no taper of MapNG's own.
    Drawings `out/before_after.jpg` (top view), `out/ingame_after.jpg`; roads test level scene J3. Not run: the
    sweep (needed before main: road output changed).
    **His answer the same day** (to the user's posting of the drawing): "save for the broken lines in that one bit
    it's good", the bit being where the two carriageways part; and, of the lanes, "if mapng just did a straight
    lane width at start -> lane width at end instead of trying to guess work it would be fine" (which the fix
    does). The broken lines: a split's two carriageways cut each other's lane lines along the gore beyond the
    first piece of each. Fixed on dev (the pieces a branch carries on into count as its partners, up to four):
    `out/gore_before_after.jpg`. Left: tiny line stubs (about 0.3 m) at some joints; not seen in game after this
    second fix.
  - **thecoachtoma, wanted most: `change=*`** (the whole key, for solid / double solid / dashed and their mixes on
    the lines; `change:lanes` is read since 0.3.8). And **red cycle paths** by a `colour=red` tag on the way (the
    user answered that colour might be detected from the satellite picture; he wants the tag too, for paths under
    trees or bridges).
  - **lominsax** is making a texture pack (starts 2026-12-02; told: PNG is fine, a permissive licence is needed) and
    grass and earth textures with less visible repeat; says roof tiles look blurry and brick and tile look flat in
    the game even with normal and AO maps. He could not find the pack's textures: he was on 0.3.9.
  - The user's own next big feature, said there: an editor in the app (OSM edits in the 2D preview kept local,
    terrain edits in the 3D preview).
