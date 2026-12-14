# Changelog — Snapshot 2026-12-13 (partial)

Partial day's work; additional changes may land later under a follow-up 2026-12-13 changelog.

## v3.5.388

### Maps — 2021-22 leaf-off imagery basemap

- **The request.** Kevin Tolan (VPAtlas Project Priorities 2025-27, F&W grant) asked for the statewide 2021-2022 30 cm leaf-off imagery, published by VCGI as `STATEWIDE_2021-2022_30cm_LeafOFF_4Band.tif`, a cloud-optimized GeoTIFF.
- **New basemap: "VCGI Leaf-Off 2021-22".** It's in the base-layer picker on every map: Explore, pool/visit/survey views, the visit form, pool create and review pages. The imagery is crisper and higher-contrast than the newer flights, and the bare canopy makes it easier to pick out pools.
- **How it's served.** We don't decode the 463 GB COG in the browser. The layer uses VCGI's own pre-tiled Web Mercator caches of the same flights: `IMG_VCGI_CLR2021_WM_CACHE` covers eastern Vermont and `IMG_VCGI_CLR2022_WM_CACHE` covers western Vermont. A side-by-side render confirmed they are the same pixels as the COG. The two are stacked as one layer. Their edge tiles are transparent, so the ~18 km overlap shows no seam. Each half is bounded to its service extent, so the browser never requests tiles outside a year's coverage. Tiles are cached for offline use like the other VCGI basemaps. [js/map_common.js](ui_vp/uiVPAtlas/js/map_common.js)
- **Renamed: "VCGI Leaf-Off" → "VCGI Leaf-Off (latest)".** That layer is VCGI's "Best of Color" mosaic. Today it is the 2024 flight, so the old name sat ambiguously next to the new 2021-22 layer. If you had "VCGI Leaf-Off" selected, your map still opens on the same imagery: saved settings map the old name to the new one. [js/map_common.js](ui_vp/uiVPAtlas/js/map_common.js), [explore/js/map.js](ui_vp/uiVPAtlas/explore/js/map.js)

### Documentation

- **Closed out the 2026-09-04 changelog.** `CHANGELOG-2026-09-04-partial.md` → `CHANGELOG-2026-09-04.md` (missed roll-over). Its entries already covered every change that shipped that day.

### Service worker / build

- `manifest.json` 3.5.387 → 3.5.388 via `node sw-build.js patch`. `urlsToCache.js`: adds `/docs/CHANGELOG-2026-12-13-partial.md` and renames the 2026-09-04 entry to its final name. No new client-side code files. UI rebuild only; no API change.
