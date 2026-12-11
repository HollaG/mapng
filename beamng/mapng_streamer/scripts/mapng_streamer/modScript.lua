-- MapNG streamer (docs/streaming/README.md). Run by the game's mod manager once the mod is mounted; 'manual' keeps the
-- extension loaded across levels, and the mod manager loads every 'manual' extension after the modScripts
-- (BeamNG.Earth scripts/beamng_earth/modScript.lua:1-4 notes the same). It does nothing outside a streamed MapNG level.
setExtensionUnloadMode('mapng_streamer', 'manual')
