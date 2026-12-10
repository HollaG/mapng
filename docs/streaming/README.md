# Streamed levels: how to build one and test it (Windows 11)

A streamed level is a MapNG level built in pieces whose content BeamNG loads round your car as you drive, instead of
all at once, so a whole city can be played. How it works and why: [design.md](design.md).

**Status (2026-12-10): a prototype. It has never run in BeamNG.** Everything the export makes was checked here, and
the streamer's logic was run with the game faked; what the game itself does with it is what these tests find out.
Expect the first run to show problems: each test below says what to look at and what to send back.

## What you need

- From `desktop/release/` in the repo checkout (not in git), built 2026-12-10 from release/streaming:
  - `MapNG-0.3.11-stream.3-windows-portable.zip`: the MapNG desktop app with the "Streamed level" option.
  - `mapng_stream_sample_holland_1m.zip`: a ready-made streamed level to test the streamer before exporting
    anything: Holland Village / Farrer Road / the PIE, 2.56 x 2.56 km at 1 m/px, made by MapNG's own Generate and
    Export from real OpenStreetMap data (51 k nodes, 45 bridges), satellite ground and the app's default elevation
    (coarse here: Singapore has no lidar in Mapterhorn).
  - `mapng_streamer.zip`: the streamer as a mod of its own. You do not need it (every streamed level carries its own
    copy); it is for updating the streamer without exporting the level again.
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
3. **Hitches.** Drive the same 3 km at 50, 100 and 150 km/h with the frame time shown (BeamNG's FPS display,
   ctrl+shift+F). Note stutters and whether they line up with swaps or rebuilds (`lastSwapMs`, `lastReloadMs`). The
   budget can be changed live: `mapng_streamer.set('budgetMs', 1)` or `3`.
4. **Collision near you.** Drive into a building, onto a bridge, along a kerb; at 150 km/h too (collision is turned
   on 14 s ahead). A wall you drive through is a bug: note where.
5. **Seams and far distances.** Drive across a chunk edge (every 3.6 km at 2 m/px) on a road and off it: no step, no
   gap. Then drive to a corner of the level, 4+ km from the middle, and look for shaking of the car or the
   camera (float precision; for Singapore it matters past ~16 km).
6. **Memory.** In the Task Manager: BeamNG.drive's memory after loading, and after 10 minutes of driving. It should
   level off, not keep climbing.
7. **Roads switch** (only if test 1 showed road problems): in the console
   `mapng_streamer.set('roadsOverObjects', false)`, `mapng_streamer.set('groundDecalType', 'None')`,
   `mapng_streamer.reload()`, and look again. Note which looks right.
8. **Grass** (GroundCover on the hidden ground, as BeamNG.Earth): grass on lawns and verges, none on roads; when the
   block moves (every ~300-500 m) watch for a blink of the grass or a stutter. `mapng_streamer.set('grassShare', 0.5)`
   halves it (and `1` back): note whether the stutter changes.
9. **AI traffic** (optional): start traffic from the radial menu; note whether cars drive the streamed roads, and any
   stutter every ~10 s (the navgraph rebuild, `status().stats.navMs`). `mapng_streamer.set('navgraph', false)`
   turns it off.

To see the hidden physics ground: `mapng_streamer.showBlock(true)` (and `false` to hide it again).
Radii: `mapng_streamer.setRadius('ground', 2000)`, `('building', 1200)`, `('forest', 600)`.
Settings can also go in the level, as `levels/<name>/stream/settings.json`:
`{ "cfg": { "budgetMs": 3 }, "radii": { "ground": { "load": 2000 } } }`.

## 4. Then Singapore

Once the small level passes tests 1-6:

1. 2 m/px: your usual 49 km Singapore area (3 x 3 tiles of 8192 px), footbridges off, **Streamed level** on. Export
   as before (the chunks are the same work as the merged level's; the stream package adds little time).
2. Tests 1-6 again, plus: load time, and a long drive (Woodlands to Marina Bay) watching memory.
3. Rebase (only if test 5 showed shaking far from the middle): `mapng_streamer.set('rebaseM', 14000)`. Each rebase
   reloads everything round the car (a pause of a second or more); vehicles' recovery points move with them, AI
   traffic and trailers are not handled yet.
4. 1 m/px: the same area at 1 m (the block is then 1 km wide and moves twice as often).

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
