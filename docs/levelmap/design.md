# The level map (M key): design

Branch `claude/earth-map`, from `ef0da9a`. Asked for by the user on 2026-12-15: "implement the same Map as beamng
earth (including supporting routing and all the features it supports)", "we prepare it in mapng and it's
self-contained".

## Why

The game's own big map (`freeroam_bigMapMode`) is a camera looking down on the loaded scene. A streamed MapNG level
loads only what is near the car and has no TerrainBlock under the rest (its ground is models), so the M map shows
nothing away from the car. A large unstreamed level shows the scene, but has no search and no route longer than the
game's planner reaches.

BeamNG.Earth (MIT; `TecnaGamer/BeamNG.Earth`, `mod/beamng_earth/lua/ge/extensions/beamngEarth/settings.lua`
`redirectBigMap`, `ui/ui-vue/mods/beamngEarth/EarthMap.vue`, `gps.lua`) replaces that map in its own levels with a 2D
map page of its own, drawn from map pictures, with GPS routing that drives the game's own route arrows. Its pictures
and routes come from its companion server (OSRM, map tiles) while the game runs.

MapNG has no server while the game runs. So the same map is **prepared at export** and carried inside the level:
the export already has the satellite picture, the OSM roads and the points of interest. Nothing is downloaded at
export (the rule "downloads happen at Generate" holds) and nothing is downloaded in game.

## What is built where

```
 MapNG export (browser / desktop runner)                         the level zip
 ─────────────────────────────────────────                       ─────────────────────────────────────────────
 ex.texBlob (base texture, north-up, the level's square) ──────▶ levels/<L>/mapng_map/sat/<z>/<x>_<y>.jpg
   services/levelMapTiles.js: a 256 px JPEG pyramid               (one pyramid per export; per chunk in a chunked
                                                                    level, under chunks/<key>/mapng_map/sat/)
 exportTerrainData.osmFeatures
   roads (highway=*) ─┐
   railways ──────────┤ services/levelMapData.js buildLevelMapPart ─▶ part (in memory; part.json per chunk)
   fuel, business,   ─┤   world metres, clipped to the core box
   tag objects        │   heights from the drivable DecalRoads
 ex.decalRoads ───────┘   (bridge: highest, tunnel: lowest)

 one part, or every chunk's part (chunkMerge)
   finishLevelMap(parts) ────────────────────────────────────────▶ levels/<L>/mapng_map/map.json    (header)
     joins nodes by position (0.1 m) across seams                   levels/<L>/mapng_map/roads.json  (drawing)
     contracts chains into edges with their geometry                levels/<L>/mapng_map/graph.json  (routing)
                                                                    levels/<L>/mapng_map/places.json (search)
 beamng/mapng_levelmap (Lua + Vue UI), scoped by content hash ───▶ lua/ge/extensions/mapng<id>/levelmap.lua
   scripts/levelmap/buildLevelMapMod.mjs                            lua/ge/extensions/mapng<id>/routecore.lua
   -> services/levelMapModFiles.generated.js                        scripts/mapng<id>_levelmap/modScript.lua
                                                                    ui/ui-vue/mods/mapng<id>_levelmap/*.vue|js
```

## In game

```
   M key / pause menu "Map"                     UI (Vue route  mapng<id>LevelMap)
   freeroam_bigMapMode.toggleBigMap ──┐         ┌──────────────────────────────────────────────────┐
   freeroam_bigMapMode.enterBigMap  ──┼─▶ levelmap.lua toggleMap() ─▶ ui_router.navigate(route)    │
   (swapped only in a level whose     │   pauses the game while open │ canvas: picture tiles, roads,   │
    mapng_map/map.json names this     │                              │ route, stops, player, POIs      │
    build; career keeps its own)      │   uiState() every 0.5 s ◀────│ poll: player x,y,heading,speed  │
                                      │   uiRoute(points) ◀──────────│ click: go here / add stop        │
                                      │   uiTeleport(x,y) ◀──────────│ right-click menu: teleport       │
                                      │   bigMap actions (pad) ─────▶│ guihooks 'MapngLevelMapInput'    │
                                      │                              └──────────────────────────────────┘
                                      ▼
   routecore.lua: A* over graph.json (time = length / speed, one-ways, private roads x5)
   GPS loop (1 s): where the car is on the route ─▶ core_groundMarkers.setPath(pins ahead)
       pins every 250 m up to the lookahead (1500 m; 600 m in a streamed level, whose road graph is the
       loaded window only); off the route by 120 m: planned again (at most every 20 s); within 40 m of a
       stop: the next stop, or arrived.
```

The game's planner fills in between the pins on its own road graph, so the arrows, the navigation app and the
minimap's route line are the game's own. The route drawn on the map is ours, the whole way.

## Coordinates

Level metres: x east, y north, 0 at the level's centre (the scene's). A chunked level's parts are moved by the
chunk's `offsetM` and heights by its `dz`, as everything else in `services/chunkMerge.js`. Latitude and longitude
for the readout come from the level's four corners (`map.json` `corners`), bilinear; a turned map is a rectangle in
its own frame, so its corners carry the turn.

```
        corners.nw ───────────── corners.ne        y
            │      level box          │            ▲
            │   (-W/2, +H/2)..(+W/2)  │            │
            │       0,0 = centre      │            └──▶ x
        corners.sw ───────────── corners.se
```

## Picture pyramid

z = 0 is the base texture's own pixels; each z halves them; 256 px tiles; the last z fits in one tile. A 16 km
level at 2 m/px (8192 px): z 0..5, 1,365 tiles, about 25-40 MB of JPEG. The map picks the finest z whose pixels
are at least 1/1.5 of a screen pixel (mapmath.js tilesFor); a tile still loading is left out until it arrives (a
coarser stand-in is a possible later improvement).

## Files

| file | holds |
|---|---|
| `map.json` | version, the build id of the map mod, level box, corners (lat/lon), pictures (box, size, levels), counts, streamed or not, attribution |
| `roads.json` | `names[]`, `lines[]`: `[class, name index, x0, y0, x1, y1, ...]` in decimetres; railways as class `rail` |
| `graph.json` | `nodes` `[x, y, z, ...]` dm; `edges` stride 7 `[a, b, length dm, time ds, flags, class, name]` (flags 1: one-way a to b, 2: private / gated); `geom[i]`: the points between a and b, dm |
| `places.json` | `[kind, name, x, y]`: streets (one per name and place), fuel, charging, bus stops, named businesses and buildings |

## What is left out, and why

- **Live air traffic, other players (BeamMP), the 3D map, online search:** they need BeamNG.Earth's server or the
  internet while driving. Backlog.
- **Routes past the level's edge:** the level is the world.
- **Street-style pictures:** the street and dark styles draw the vector roads on a plain ground; no land-use fill.

## Decisions (the user, 2026-12-15)

- **The level map gets prepared in MapNG and is self-contained:** everything the map needs (pictures, roads, routing
  graph, places, the mod itself) is made at export and put in the level's zip; nothing is downloaded in the game. Why:
  the stock M map is blank wherever a streamed level has not loaded, and BeamNG.Earth's approach (its own map page on
  M) fixes that, but its data comes from its server at run time.
- **Built on its own branch (`claude/earth-map`, from ef0da9a) for Astra to review and merge**, alongside Codex's
  uncommitted streaming work. Conflicts are expected only at the hook points (exportBeamNGLevel.js, chunkMerge.js,
  the export option's files).
- **Left out:** live air traffic, BeamMP players, the 3D map and online search (they need a server or the internet).

## How it was checked, and what is still owed

- Node tests (`tests/levelMap.test.mjs`): classes, routing facts, clipping, heights, the graph's joins, contraction,
  one-way direction and costs, seams between chunks, the chunk merger's files, the pyramid, the mod build's
  scoping, the page's arithmetic and its words in seven languages.
- LuaJIT tests (`tests/levelMapLua.test.mjs`): the Lua compiles; routing on a graph the export makes (snap, fastest
  route, one-way streets, private roads, stops, pins, projection); the extension with the engine faked (M taken over
  in its own level only, given back in career and on leaving, pause while open, route, GPS pins, stop reached,
  arrival, reroute when off the route, teleport onto the road).
- **In the game, 2026-12-15** (a streamed level of one 3.5 km chunk from the Kaki Bukit project, exported with this
  branch's runner; BeamNG 0.40):
  - The extension activated in its level and took over M; M opened the page and closed it; the game paused while open.
  - Satellite pictures lined up with the roads (also checked on a plot of the zip's tiles and roads.json).
  - The page opened centred on the car.
  - Search found "Sunrise Way / Avenue / Drive / Lane", nearest first.
  - "Go here" planned 434 m along the right carriageway (graph read in 0.02 s, route in 0 ms).
  - The game's blue arrows ran along the road, and its navigation app showed the distance.
  - Teleport put the car on the road; arrival cleared the route and the arrows.
  - Street style and the bus-stop layer were seen.
- **Found and fixed in the game:**
  - Lua's empty table arrives in the page as `{}`, not `[]` (the page stopped drawing).
  - The page opened on the whole level, not the car.
  - The game's bottom bar and corner icons covered the route panel and the style buttons.
  - The page could close without telling Lua (a UI reload), leaving the game paused: the extension now resumes
    after 3 s without the page's poll.
  - A street kept in pieces showed twice in search.
- **In the game, 2026-12-15, the full level** (the whole 16 km Kaki Bukit project streamed, 25 chunks; exported in
  42 min, 4.4 GB; map data 28 MB of roads, an 18 MB graph of 54,248 edges, 18,540 places):
  - The 25 chunk parts joined: pictures and roads line up across every seam (a plot of the zip's files), and the
    graph runs across them.
  - M opens on the car; zoomed out, the whole level shows.
  - An 18 km route across three chunks: graph read in 0.54 s (once), planned in 21 ms.
  - The arrows run on across a seam; past it, the distance left fell by the distance moved, with no reroute.
  - Put on a road off the route, it planned again (15.8 km in 16 ms).
- **Found and fixed on the full level:**
  - A chunk at the level's edge is not square, and its picture was placed as if it were: the bottom row of chunks
    drawn 1.5 km north of its place, and tiles past the box's edge asked for (404s in the log).
  - Zoomed out past the level it became a speck; now it stops just past the whole level.
  - Fuel and charging icons piled into one blot over a city; now one an 18 px cell.
  - Roads drawn a class at a time without a pass over all of them per class.
- **Seen, not the map:** the streamer's terrain composer failed after each teleport
  (`streamcore.lua:238`): an older MapNG level in the mods folder ships the streamer at the same unscoped path
  (`lua/ge/extensions/mapng/`) and won. Codex's streamer work (not yet on this branch's base) scopes that folder.
- **Owed:**
  - A level made whole.
  - The pad's moves.
  - Rerouting while driving.
  - The dark style.
- **Combined local build (codex.24).** The same two chunk exports feed both paths:

  ```text
  chunk roads + pictures -> map parts -> one routing graph and two satellite tile sets
  chunk models + roads   -> stream cells -> nearby scenery, collision and bridge paint
  ```

  Tested in BeamNG with 140 JPEG tiles and 6,176 graph edges. Satellite, street and dark
  styles displayed the route. The graph loaded in 0.05 s and a 3,639 m route took 4 ms.
  Teleporting along the route into the second chunk left 1,204 m, with arrows visible,
  no damage and zero streamer errors. This checks a teleport, not continuous driving.
  The full 16 km result above is from the separate map branch.
