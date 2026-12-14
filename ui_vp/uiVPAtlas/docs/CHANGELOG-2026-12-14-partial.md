# Changelog — Snapshot 2026-12-14 (partial)

Partial day's work; additional changes may land later under a follow-up 2026-12-14 changelog.

## v3.5.389

### Visit form — egg masses "Est / Count"

- **The gap.** The visit form saved the egg-mass Est/Count flag as `Estimate` / `Count`. The standard values, used everywhere else and in the published data, are `Estimated` / `Counted`. The API corrects the spelling when it saves a visit, except for a visit that also creates a new pool. So two recent new-pool visits were stored as `Estimate` for all four species: 3151 (NEW1542, 2026-09-05) and 3155 (NEW1543, 2026-12-10). The server smoke tests flagged them.
- **The fix.** The form now sends `Estimated` / `Counted`. A visit saved with an older offline draft still gets the standard spelling. [survey/visit_create.html](ui_vp/uiVPAtlas/survey/visit_create.html)
- **Also fixed: counted visits opened as "Est".** When an existing visit was opened for editing, the toggle was restored before its saved value was loaded, so it always showed **Est**. It now shows **Count** for counted visits, including the 932 stored as `Counted`. [survey/visit_create.html](ui_vp/uiVPAtlas/survey/visit_create.html)

### API

- **New-pool visits are now normalized.** `POST /pools/visit/new` (a visit that also creates its pool) now normalizes the visit's controlled-vocabulary fields before saving, like regular visit create and update already did. [api_vp/vpVisit/vpVisitNew.service.js](api_vp/vpVisit/vpVisitNew.service.js)

### Database

- **Migration 029** rewrites any leftover `Estimate` / `Count` egg-mass values to `Estimated` / `Counted`. On prod that's the two visits above. Running it again changes nothing. [db_migrate/migrations/029_normalize_egghow_from_new_pool_visits.sql](db_migrate/migrations/029_normalize_egghow_from_new_pool_visits.sql)

### Documentation

- **Closed out the 2026-12-13 changelog.** `CHANGELOG-2026-12-13-partial.md` → `CHANGELOG-2026-12-13.md`. Its entries already covered that day's user-visible change, the 2021-22 leaf-off basemap.

### Service worker / build

- `manifest.json` 3.5.388 → 3.5.389 via `node sw-build.js patch`. `urlsToCache.js` adds `/docs/CHANGELOG-2026-12-14-partial.md` and uses the final name for 2026-12-13. API rebuild required (`vpVisitNew.service.js`).
