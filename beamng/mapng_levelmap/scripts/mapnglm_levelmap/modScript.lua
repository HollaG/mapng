-- MapNG level map (docs/levelmap/design.md). Run by the game's mod manager once the level's zip is mounted; 'manual'
-- keeps the extension loaded across levels, and the mod manager loads every 'manual' extension after the modScripts
-- (as the MapNG streamer, beamng/mapng_streamer/scripts/mapng_streamer/modScript.lua). It does nothing outside a
-- level whose mapng_map/map.json names this build.
setExtensionUnloadMode('mapnglm_levelmap', 'manual')
