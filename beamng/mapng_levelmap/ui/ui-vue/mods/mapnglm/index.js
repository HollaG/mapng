// MapNG level map: the map page as a route of its own (the game's ui/ui-vue/mods/README.md "Standalone routes"),
// opened by levelmap.lua (M and the pause menu's Map in a MapNG level). After BeamNG.Earth's index.js (MIT).
// 'mapnglm' is this build's own name (scripts/levelmap/buildLevelMapMod.mjs): each MapNG build registers its own.
import { useBridge } from "@/bridge"

const { lua } = useBridge()
const SOURCE = "mapnglm.routes"
let registered = false

async function routes() {
  const LevelMap = (await import("./LevelMap.vue")).default
  return [{
    path: "/mapnglm-map",
    name: "mapnglmMap",
    component: LevelMap,
    meta: { luaRoute: { title: "Map", backTarget: "play" } },
  }]
}

const toLuaRoutes = (records) => records.map(r => ({ name: r.name, path: r.path, meta: r.meta }))

export async function onLoad() {
  try {
    const list = await routes()
    window.bngRoutes.add([{ path: SOURCE, routes: list }])
    const result = await lua.extensions.ui_router_routeManager.registerModRoutes(SOURCE, toLuaRoutes(list))
    if (!result?.success) {
      window.bngRoutes.remove([SOURCE])
      console.error("MapNG level map: the map route was not registered", result?.errors)
      return
    }
    registered = true
  } catch (e) {
    console.error("MapNG level map: loading failed", e)
  }
}

export async function onUnload() {
  if (!registered) return
  registered = false
  try {
    window.bngRoutes.remove([SOURCE])
    await lua.extensions.ui_router_routeManager.unregisterModRoutes(SOURCE, { fallbackRoute: "play" })
  } catch (e) {
    console.error("MapNG level map: unloading failed", e)
  }
}
