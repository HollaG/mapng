# Streamed levels: how to build one and test it (Windows 11)

**Grass and frame timing trial, codex.17.** The supplied level enables ground cover. For a fresh
export, leave trees and ground cover enabled in What to build. Streaming uses the hidden terrain
layers to place grass and the ground tiles to draw the grass texture. If the manifest has no
GroundCover definitions, changing grassShare cannot bring them back. To compare coverage in the
trial level, park and use `mapng5f027ddcfe37_streamer.set('grassShare', 0)` in GE Lua, then restore
the default with `mapng5f027ddcfe37_streamer.set('grassShare', 0.2)`. Let the scene settle before
measuring. The separate 450 m DecalRoad cap stays in effect.

**Road distance trial, codex.16.** Baked road tiles load at 700 m. The remaining live DecalRoads
load at 450 m and unload beyond 545 m. To restore the previous distance in this build, use
`mapng98b954c8b283_streamer.set('decalRoadRadiusM', 700)` in GE Lua. Use 450 to switch back.
The cap cannot extend the road group radius. Allow for the unload buffer when comparing views.

**Building trial, codex.15.** Skip the superseded .14 experiment. The supplied ZIP is ready to drive. Use one level ZIP
at a time and restart BeamNG between builds. Compare with .12 using the same vehicle, camera and
traffic setting. Both use the same streamer and scenery distances. Drive away from spawn and back.
Watch for missing facades, sudden changes in distant buildings and long pauses when entering a new
area. No console command is needed. The .13 split-mesh checkpoint is optional for troubleshooting.

**Building trial, codex.13.** The map uses the .12 streamer and distances. Only 28 building assets
and their references change. Activate one ZIP at a time. Check close walls and the transition to distant
buildings on the same route. Compare first visits separately from repeat drives.

**Queue trial, codex.12.** Use only one comparison ZIP at a time. Both .11 and .12 start with
shorter scenery distances. Drive the same stretch with the same vehicle and camera, starting with
traffic off. Look for late road surfaces and buildings after turns. No console command is needed.
For the traffic comparison, repeat on .12 with the usual traffic count, keeping the graphics settings
fixed. Compare ten-second summaries while moving. The .12 extension is `mapng35c54ef82f30_streamer`.

**Scenery trial, codex.11.** The supplied comparison map starts with shorter scenery distances.
New exports start with the standard distances. Keep one copy active. Try the same bus route with
traffic off first. For a distance comparison, park, run `mapng071288e3df77_streamer.near(false)`
in GE Lua, let the queues drain and repeat with the same camera and traffic. Use `.near(true)` to
restore shorter distances. Later builds may use another extension name. The ten-second summary shows
the active traffic count, scenery mode, FPS, percentage of frames at or below 25 ms, simulation time
and available engine phase timings. The engine's reported phases can overlap.

**Bridges and sidewalks, 0.3.11-codex.10.** Activate one copy of the level. Start with traffic off.
Use the same bus, route and camera for both passes. After scenery settles, drive for a minute through
a bridge and check the deck transitions. Repeat with the previous traffic count. No console commands
are required. The ten-second summaries include average FPS, streamer time, Render time if available,
simulation seconds and wall seconds. A pause or manual slow motion can also lower the time ratio.

**Opaque asphalt trial, 0.3.11-codex.9.** Activate only this copy. Check the lane lines at spawn and
run `mapng88db0b0e9b35_streamer.probe('roads')` while parked with traffic off. Close the console. After
the 20-second pass finishes, drive normally. Check for missing paint, surface gaps, flicker at junctions
and transitions onto bridges. The previous result was 74 frames over 100 ms during the parked pass.

**Ground markings, 0.3.11-codex.8.** With only the new map enabled, load at the same spawn with traffic
off. Stay parked, run `mapngdd802176f499_streamer.probe('roads')` in GE Lua and close the console.
The 20-second pass starts after the queues drain. Compare the `probe roads last` line with the previous
road pass. Drive with normal streaming after `probe ended`. Look for missing paint, flickering at crossings,
reversed chevrons and gaps in dashed lines. Later Lua builds may use another extension name.

**Parked diagnostic, 0.3.11-codex.6 (2026-12-13).** Activate only one copy of the map. Load with traffic
off, stay parked and run `mapng9d01efe33fab_streamer.probe()` in GE Lua (use the logged extension name for
other builds). Close the console. After initial queues settle, forest, roads and TSStatic models each get
20 seconds. The console also accepts one group, e.g. `.probe('roads')`. Driving or `.probe('off')` cancels
the test. Normal streaming resumes automatically. Look for `probe forest last`, `probe roads last` and
`probe models last` in beamng.log. Check work counts before attributing hitches to a group.

**Binary tile trial, 0.3.11-codex.5 (2026-12-13).** Use the same streamed export settings as codex.4.
The export log lists binary tile counts and DAE fallbacks per chunk. Keep only one copy of the level active.
With traffic off, check ground surfaces, walls and distant buildings before repeating the same drive.
Compare moving hitches, the queue counts and any shape loading errors. Bridges and fallback tiles can still
log COLLADA imports. No console settings or level overrides are needed.

A streamed level is a MapNG level built in pieces whose content BeamNG loads round your car as you drive, instead of
all at once, so a whole city can be played. How it works and why: [design.md](design.md).

**Status (2026-12-10, night): a prototype, tried in BeamNG by the user on the sample level.** Found in game and fixed
since: the block never moved (the car fell through at its edge), traffic spawned before the road graph and crashed
(`traffic.lua:476`), freezes of 0.2-0.5 s about every second while driving (grass at full count, traffic, and
causes the streamer now logs). The fixes follow BeamNG.Earth's own (design.md section 12); none of them has run in the
game yet. If streaming still stutters, the load-all export (section 5) is the fallback.

## What you need

- From `desktop/release/` in the repo checkout (not in git), built 2026-12-10 from release/streaming:
  - `MapNG-0.3.11-stream.5-windows-portable.zip`: the MapNG desktop app with the "Streamed level" option (off: the
    ordinary load-all export, with the release/enhance-map fixes merged).
  - `mapng_stream_sample_holland_1m.zip`: a ready-made streamed level to test the streamer before exporting
    anything: Holland Village / Farrer Road / the PIE, 2.56 x 2.56 km at 1 m/px, made by MapNG's own Generate and
    Export from real OpenStreetMap data (51 k nodes, 45 bridges), satellite ground and the app's default elevation
    (coarse here: Singapore has no lidar in Mapterhorn).
  - `mapng_loadall_sample_holland_1m.zip`: the same area exported the ordinary way (Streamed level off: everything
    loaded at once), level `sg_holland_flat_1m`: drive the same roads in both to compare (install one at a time).
  - The standalone `mapng_streamer.zip` uses the legacy manifest. Re-export a level under a fresh name to use
    the build-specific streamer. Each new ZIP includes the Lua it needs.
- BeamNG.drive as you have it (MapNG is checked against 0.40), nothing else from MapNG in the mods folder for the test (the official test levels are
  fine). Free disk: about 1 GB for the small test level; ~30 GB for Singapore at 2 m/px; 60-100 GB at 1 m/px (your C:
  drive is nearly full: check `Documents\BeamNG.drive\` 's drive first, or move the user folder).

## 1. Install the app (portable)

1. Unzip `MapNG-<version>-windows-portable.zip` to a folder of its own, e.g. `C:\MapNG-stream\` (not over your
   installed MapNG; this one does not update itself).
2. Run `MapNG.exe` in that folder. Windows may warn that the app is unsigned: "More info", "Run anyway".

## 2a. Quickest first look: the sample level

Put `mapng_stream_sample_holland_1m.zip` in `Documents\BeamNG.drive\<version>\mods\`, start BeamNG, load
"sg_holland_1m" from the level list and do tests 1-4 below. Remove it from the mods folder afterwards.

## 2. Make a small streamed level of your own

1. Setup step: switch to **Advanced**. Under **Limits** tick **Streamed level (experimental)**.
   (Ground as models switches on by itself for these levels.)
2. **What to build**: as you like; for Singapore turn footbridges off as usual.
3. Pick a place you know well with hills, a bridge and a few streets; area **4096 px at 2 m/px** (about 8 km), one
   tile. Elevation: the usual (not USGS). With the option on, any map bigger than 2048 px is built in pieces of
   2048 px (Generate says "Chunk n of m").
4. Generate, then Export as usual. The export report says `stream:` on its lines: how many ground cells, objects and
   trees went into the stream package.
5. Install: put the level's zip in `Documents\BeamNG.drive\<version>\mods\` (MapNG's Install button does this).
   Nothing else to install: the streamer is inside the zip.

## 3. The tests (in this order)

Look for `active extension` in the game log. Check that there is one active build for the level and that its
road group radius is 700 m, with a separate 450 m cap for DecalRoads. Replace `mapng_streamer` in the examples below with the exact logged name, such as
`mapng0123456789ab_streamer`. Older installed levels can still register the unversioned name.

Open the console with the `~` key for the commands. `mapng_streamer.status()` prints what the streamer is doing:
block swaps, their times (`lastSwapMs`, `lastWriteMs`), collision rebuilds (`lastReloadMs`), objects and trees loaded,
the queue, errors. After each test, copy `status()`'s output and `Documents\BeamNG.drive\<version>\beamng.log`
(search it for `mapngStreamer`) into your report.

1. **Does it load and is the ground solid?** Load the level. Expected: you spawn on the ground; buildings and roads
   appear round you within a few seconds. Drive 200 m. Look for: falling through the ground (the physics block
   did not load: risk 1 in design.md), roads missing, doubled or flickering (risk 2), `E` lines from
   `mapngStreamer` in the log (risk 3: "bytes ... expected (a text-mode read?)").
2. **The block follows you.** Drive straight for 3 km at 80 km/h. `status()` should show `swaps` rising every
   ~10-15 s and `errors` 0. You should never fall through the ground at the block's edge.
3. **Hitches.** Drive the same 3 km at 50, 100 and 150 km/h. The streamer logs every frame over 100 ms
   (`mapngStreamer` W lines: what it did the frame before, the engine's own phases of that frame, and whether the
   game ran a full Lua garbage collection) and every 10 s a `last 10 s:` line (frames, the worst, how many over
   33 / 50 / 100 ms, the engine's worst "Ticking"). `mapng_streamer.hitches()` prints the last 50. Send those lines.
   The budget can be changed live: `mapng_streamer.set('budgetMs', 1)` or `3`.
   While driving at 1 m/s or faster, the 2 ms budget and single new shape limit apply even when the queue
   exceeds 200. The trial limits ordinary creates and deletes to eight each per frame. A Render phase over
   33 ms after scene work gives those queues and forest updates a frame off. Terrain and collision updates
   can still run. Watch the ten-second summaries for persistent queue growth and check for missing scenery.
   The speed-based loading rule follows BeamNG.Earth's core.lua and governor.lua. The render threshold and
   batch sizes are MapNG experiments.
4. **Collision near you.** Drive into a building, onto a bridge, along a kerb; at 150 km/h too (collision is turned
   on 14 s ahead). A wall you drive through is a bug: note where.
5. **Seams and far distances.** Drive across a chunk edge (every 3.6 km at 2 m/px) on a road and off it: no step, no
   gap. Then drive to a corner of the level, 4+ km from the middle, and look for shaking of the car or the
   camera (float precision; for Singapore it matters past ~16 km).
6. **Memory.** In the Task Manager: BeamNG.drive's memory after loading, and after 10 minutes of driving. It should
   level off, not keep climbing.
7. **Road projection.** Under Setup → Limits, enable Streamed level and export once with **Draw roads on
   terrain** off (the default). Export the same area under another name with the switch on. Compare hitches on
   the same route and inspect a bridge, a tunnel and a terrain swap. The second export keeps object projection
   on roads already marked for structures, including approaches. The export log counts both road groups.
8. **Grass** (GroundCover on the hidden ground, as BeamNG.Earth): a fifth of the export's count by default (at full
   count it froze the game ~800 ms every second while driving). `mapng_streamer.set('grassShare', 0)` removes it,
   `0.5` or `1` brings more back: note the stutter at each.
9. **AI traffic**: with traffic chosen at level start, the streamer holds it until its first road graph and then
   starts it (the log says "traffic held" and "traffic started on the road graph"); cars that reach the edge of the
   physics ground are put back on the roads round you. Note whether cars drive the streamed roads, any error, and
   the stutter with traffic against without (`gameplay_traffic.deleteVehicles()` in the console removes them).

To see the hidden physics ground: `mapng_streamer.showBlock(true)` (and `false` to hide it again).
Radii: `mapng_streamer.setRadius('ground', 2000)`, `('building', 1200)`, `('forest', 600)`.
To isolate scene changes, set both `budgetMs` and `loadingBudgetMs` to zero after loading. Stay inside the
loaded terrain because the physics block also stops. Restore 2 and 8 respectively to resume. Avoid user-folder
settings files and in-place reloads.

## 4. Then Singapore

Once the small level passes tests 1-6:

1. 2 m/px: your usual 49 km Singapore area (3 x 3 tiles of 8192 px), footbridges off, **Streamed level** on. Export
   as before (the chunks are the same work as the merged level's; the stream package adds little time).
2. Tests 1-6 again, plus: load time, and a long drive (Woodlands to Marina Bay) watching memory.
3. Rebase (only if test 5 showed shaking far from the middle): `mapng_streamer.set('rebaseM', 14000)`. Each rebase
   reloads everything round the car (a pause of a second or more); vehicles' recovery points move with them, AI
   traffic and trailers are not handled yet.
4. 1 m/px: the same area at 1 m (the block is then 1 km wide and moves twice as often).

## 5. The load-all export (no streaming), the fallback

Leave **Streamed level** off: the app makes the ordinary chunked level, every object loaded at once, with the
other session's fixes (every chunk road joined at the seams; the export's memory staged on disk). Checked here on the
same Holland Village area: 305 s, 429.8 MB, 0 lint errors (its "off the terrain" warnings are the lint reading the
small anchor terrain of a ground-as-models level, not a fault). Its memory in the game grows with the area: build
the part of Singapore your PC holds (the 49 km export took 20 GB while loading) and grow it from there.

## What to send back

`status()` output, the `mapngStreamer` lines of `beamng.log`, the export's report (`export_report.md` in the level),
screenshots of anything wrong with where you were (`status().block` and your position), and the numbers from tests
3 and 6.

## Rebuilding the pieces (developers)

- Streamer mod zip: `node scripts/streaming/buildStreamerMod.mjs --zip desktop/release/mapng_streamer.zip` (also
  regenerates services/streamerModFiles.generated.js, which every streamed level carries).
- A test level without the app: `node scripts/streaming/syntheticChunked.mjs --stream --scratch --px 3584 --mpp 1
  --chunk 2048 --overlap 256 [--heights file.f32]` (heights from `scripts/streaming/fetchHeights.mjs`), checked with
  `node scripts/streaming/checkPackage.mjs <zip>`; a drive with the engine faked:
  `luajit tests/lua/sim.lua <unzipped dir> <level> "x0,y0;x1,y1" --trace t.ndjson`; pictures:
  `python3 scripts/streaming/plotStream.py <unzipped dir> <level> t.ndjson <out dir>`.
