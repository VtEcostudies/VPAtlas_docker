# Changelog — Snapshot 2026-12-14

## v3.5.391

### Explore — pool search zooms instead of filtering ("Zoom only")

- **The request.** "Default to 'Zoom only' when searching for a pool so that surrounding pools are also visible once zoomed in" (K. Tolan, 2026-09-24). The old VPAtlas had this option; the new Explore page always filtered the map and list down to the searched pool.
- **The change.** A new **Zoom only** checkbox sits next to the Pool search box and is on by default. With it on, picking a pool from the suggestions, or typing a full pool ID and pressing Enter, selects that pool and zooms the map to it. The pool's details open in the right pane, and every other pool stays on the map. A partial ID plus Enter still filters to the matching pools, as before. Turn the checkbox off to get the old behavior back; the choice is remembered. [explore/js/filter_bar.js](ui_vp/uiVPAtlas/explore/js/filter_bar.js), [explore/index.html](ui_vp/uiVPAtlas/explore/index.html), [explore/js/map.js](ui_vp/uiVPAtlas/explore/js/map.js), [explore/js/url_state.js](ui_vp/uiVPAtlas/explore/js/url_state.js)
- **When it can't zoom.** If the pool is hidden by other filters (town, status, Visited/Monitored, and so on), the search falls back to filtering to that pool, so the Pool token shows why it isn't on the map. On a phone the map tab stays open, since the point is to see the pools around it.

### Service worker / build

- `manifest.json` 3.5.390 → 3.5.391 via `node sw-build.js patch`. No `urlsToCache.js` change. UI rebuild only.

## v3.5.390

### VPMon data download — observer emails replaced by ids

- **The gap.** The VPMon survey CSV (Explore → Download → Monitoring Surveys, `/survey/csv`) still contained both observers' email addresses: 1,845 cells across 1,250 surveys. VPMon data users asked for them to be replaced with user IDs or other non-email identifiers (K. Tolan, 2026-01-07).
- **The fix.** Each observer slot's email is replaced by `surveyAmphibObsId`. That is the observer's VPAtlas user id if the email belongs to a registered user, otherwise a stable anonymous key (`anon-` plus 10 hex characters). The same observer gets the same id in every row and every download, so results can still be grouped by observer. The anonymous key is keyed to a server secret, so it can't be turned back into an email. Every other email in the record is removed as before. The survey GeoJSON gets the same ids; until now its emails were removed with nothing put in their place. [api_vp/_helpers/survey_public.js](api_vp/_helpers/survey_public.js), [api_vp/vpSurvey/vpSurvey.routes.js](api_vp/vpSurvey/vpSurvey.routes.js)

### VPMon data download — egg-mass NAs stay NA

- **The request.** "For VPMon data export, treat egg mass NAs as NAs, don't force 0s" (K. Tolan, 2026-09-24).
- **What was forcing 0s.** Three places. (1) The Survey123 form writes 0 into every egg-mass count, including the observer-2 slot on single-observer surveys. Those slots exported as an observer who saw zero of everything. (2) The database couldn't store a blank count: the columns were `NOT NULL DEFAULT 0`, and the trigger that copies Survey123 data into them turned every missing value into 0. (3) VPAtlas's own survey form saved a blank box as 0.
- **The fix in the download.** An observer slot with no observer, no start/stop times and only 0 or blank counts is empty, and its counts now export as NA. That is about 424 observer-2 slots. Zeros inside a real observer's record are left as 0: the source data can't distinguish a real zero there from an untouched form default. To fix that going forward, the Survey123 form's count questions would need to stop defaulting to 0. [api_vp/_helpers/survey_public.js](api_vp/_helpers/survey_public.js)
- **Blank cells, not "null".** The survey CSV now writes missing values as empty cells, which R, pandas and Excel read as NA. Before, it wrote the literal text `null`, which they read as a string.
- **The fix in the database.** [Migration 030](db_migrate/migrations/030_amphib_egg_counts_allow_na.sql) lets the eight egg-mass count columns hold NA and removes the trigger's `COALESCE(..., 0)`. It also backfills NA wherever the original Survey123 record had no value (19 rows). The egg-mass totals the API computes (`sumAmphib`) now add up whatever was recorded and are NA only when every count is NA. [api_vp/vpSurvey/vpSurvey.service.js](api_vp/vpSurvey/vpSurvey.service.js), [api_vp/vpPools/vpPools.service.js](api_vp/vpPools/vpPools.service.js)
- **The fix in the survey form.** A blank egg-mass box is now saved as NA. The boxes show "–" instead of a "0" placeholder, and a line under each egg-mass section says to enter 0 for "looked, saw none". [survey/survey_create.html](ui_vp/uiVPAtlas/survey/survey_create.html)
- **Survey view.** NA counts show as "–" instead of 0. The observer mean is taken over the observers who recorded that species. [explore/survey_view.html](ui_vp/uiVPAtlas/explore/survey_view.html)

### Service worker / build

- `manifest.json` 3.5.389 → 3.5.390 via `node sw-build.js patch`. No `urlsToCache.js` change. **API rebuild required**: migration 030 runs automatically.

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
