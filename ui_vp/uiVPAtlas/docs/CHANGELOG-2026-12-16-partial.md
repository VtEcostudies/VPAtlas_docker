# Changelog — Snapshot 2026-12-16 (partial)

Partial day's work; additional changes may land later under a follow-up 2026-12-16 changelog.

## v3.5.400

### Email addresses no longer in the app's public data feeds

- **What was wrong.** The data feeds behind Explore and the pool, visit, survey and review pages could be read by anyone, signed in or not. They carried about 280 distinct email addresses:
  - VPMon observers, who are recorded by email: every observer on every survey, in the main Explore feed and the survey feeds.
  - People whose VPAtlas username is an email address: as visit submitter or observer, pool mapper, survey submitter, reviewer or QA person.
  - `/survey/observers` listed all 266 VPMon observers' addresses. Nothing in the app uses it.

  The downloads were already clean (v3.5.390, v3.5.393, v3.5.397); these are the feeds the pages themselves load.
- **The fix.** Unless you're an admin, these feeds no longer contain email addresses. A field holding one is left out, an address typed into a comment shows as "[email redacted]", and a VPMon observer appears as the same id the VPMon download uses (their user id, or an anonymous key). `/survey/observers` is admin-only. [api_vp/_helpers/authz.js](api_vp/_helpers/authz.js)
- **What you still see.**
  - **Admins:** everything, as before.
  - **Your own username:** still shown on your records, if it's an email address, so **Mine** in Explore still finds your older records.
  - **Records you entered:** returned as stored, so your edit forms load and save them intact. For a survey that includes your co-observers' emails.
- **On a survey page,** observers whose emails you can't see are listed as Observer 1, Observer 2, and their counts are unchanged. [explore/survey_view.html](ui_vp/uiVPAtlas/explore/survey_view.html)
- **Routes covered.** `/pools`, its overview and review lists, the visit and mapped lists, overviews and summary, `/review`, and every survey read (list, by id, by pool, summary, and the survey form's `/survey/field/:id`). [api_vp/vpPools/vpPools.routes.js](api_vp/vpPools/vpPools.routes.js), [api_vp/vpVisit/vpVisit.routes.js](api_vp/vpVisit/vpVisit.routes.js), [api_vp/vpMapped/vpMapped.routes.js](api_vp/vpMapped/vpMapped.routes.js), [api_vp/vpSurvey/vpSurvey.routes.js](api_vp/vpSurvey/vpSurvey.routes.js), [api_vp/vpSurvey/vpSurvey.field.routes.js](api_vp/vpSurvey/vpSurvey.field.routes.js)

### Testing

- [test_stack.sh](test_stack.sh) checks that the overview, review and survey feeds carry no email address for anonymous callers or another signed-in user, that `/survey/observers` refuses anonymous callers, and that a survey's submitter and admins still get its observers' emails while the public gets observer ids.

### Service worker / build

- `manifest.json` 3.5.399 → 3.5.400 via `node sw-build.js patch`. No `urlsToCache.js` change. **API rebuild required.**

## v3.5.399

### Survey123 visits — photos

- **The request.** "VPVisit S123 data ingestion incomplete — photos not uploading" (Project Priorities 2025-27).
- **What was wrong.** Visits imported from the Survey123 visit form before 2026-05-26 came in without their photos. The importer asked Survey123 for the wrong photo tables, and every request failed without an error. The May fix only helped visits imported after it: importing an older visit again stops at "already imported" before reaching its photos. On prod data, 175 imported visits were missing 436 photos.
- **The fix.** The admin **Survey123 Visit Import** page has a new **Import Missing Photos** button. It reads every photo in the Survey123 service at once (a few seconds), adds the ones whose visit is in VPAtlas, and skips photos already imported, so it's safe to click again. It reports how many photos it added and how many belong to visits not imported yet; those arrive when the visits are loaded. [admin/s123_visit_import.html](ui_vp/uiVPAtlas/admin/s123_visit_import.html), [api_vp/vpVisit/vpVisit.s123.service.js](api_vp/vpVisit/vpVisit.s123.service.js), [api_vp/vpUtil/vpS123.service.js](api_vp/vpUtil/vpS123.service.js)
- **Re-importing photos no longer fails.** Loading a visit's photos a second time used to fail on the first photo already there. Photos already imported are now skipped (or refreshed, with **Overwrite**).
- **After deploying.** An admin clicks **Import Missing Photos** once. The photos then show on each visit's page like any other.

### Survey123 visits — "Were fish observed?"

- **The request.** "Fish? question binary data not handled correctly" (Project Priorities 2025-27).
- **What was wrong.** Survey123 sends the answer as text. Until February 2026 the import treated any answer as "yes", "No" included, so 33 visits whose observer answered No are recorded as fish present. Since then, a skipped question has been recorded as "No", a "no fish" the observer never gave (209 visits).
- **The fix.** The import now reads Yes / No / not answered, and accepts "Yes" and "No" as well as Survey123's true/false codes. Migration 032 corrects the stored answers from Survey123's own records: the 33 become "No", and the 209 unanswered become blank, which the visit page shows as no fish answer rather than "No". [db_migrate/migrations/032_fix_s123_visit_fish.sql](db_migrate/migrations/032_fix_s123_visit_fish.sql)
- **Not corrected: 22 visits from 2022.** They came from an earlier Survey123 form that no longer exists, so their answers can't be checked. All 22 say fish present, none records a fish count or size, and the same import bug applied, so many are probably "No".

### Survey123 import pages — no longer public

- **What was wrong.** The import pages' data feeds could be read without signing in. The visit feed returned whole visit records, landowner details included. The survey feed returned contributors' email addresses (323 of them). Nothing in the app linked to them outside the admin pages.
- **The fix.** All Survey123 import feeds, visit and survey, now need an admin sign-in, like the imports themselves. [api_vp/vpVisit/vpVisit.routes.js](api_vp/vpVisit/vpVisit.routes.js), [api_vp/vpSurvey/vpSurvey.routes.js](api_vp/vpSurvey/vpSurvey.routes.js), [api_vp/_helpers/authz.js](api_vp/_helpers/authz.js)

### Testing

- [test_stack.sh](test_stack.sh) checks that the Survey123 feeds refuse anonymous callers (401) and non-admins (403) but serve admins, that non-admins can't run the photo import, and that yes/no answers convert to true / false / blank.

### Service worker / build

- `manifest.json` 3.5.398 → 3.5.399 via `node sw-build.js patch`. No `urlsToCache.js` change. **API rebuild required**; migration 032 runs automatically.

## v3.5.398

### Maps — 2023 statewide lidar layers

- **The request.** Add the 2023 statewide lidar (DEM, DSM, hillshade) as basemaps (K. Tolan, 2026-01-07 and 2026-09-24). In February it was only available as preliminary cloud-optimized GeoTIFFs. VCGI now publishes it as ready-made map services built from the same data, so the maps use those.
- **The DSM layer was blank.** VCGI retired the service behind **VCGI Lidar DSM**, so choosing it showed no imagery. It now shows the 2023 surface hillshade, which includes trees and buildings.
- **Renamed so the year is visible.** The three lidar layers are now **VCGI Lidar 2023 DEM Hillshade** (bare ground), **VCGI Lidar 2023 DSM Hillshade** (surface) and **VCGI Lidar 2023 Slope**. The DEM and Slope layers already showed 2023 data. A map that was left on one of the old names opens on its renamed layer.
- **Faster, and reusable offline.** The two hillshades now load as ready-made map tiles instead of a new image drawn for every pan and zoom. Tiles you've viewed online are kept by the app's map cache, so they also show offline. Detail goes to zoom 19; zooming in further enlarges those tiles. Slope is still drawn per view, as VCGI offers no tiles for it. [js/map_common.js](ui_vp/uiVPAtlas/js/map_common.js)

### Service worker / build

- `manifest.json` 3.5.397 → 3.5.398 via `node sw-build.js patch`. No `urlsToCache.js` change.

## v3.5.397

### Visit export — who submitted each visit

- **The request.** "The VPVisit exports don't include the username of who submitted the visit" (K. Tolan, 2026-09-24). The export could be *filtered* by username but didn't show it.
- **The change.** The public visit export now has two more fields, in every format: the GeoJSON (`/visit/geojson`), the shapefile, and the OGC map service that ArcGIS layers read.
  - `visitUserName`: who submitted the visit. Shapefile field `VISUSENAME`.
  - `visitObserverUserName`: who made the observations, where recorded separately. Blank on most visits. Shapefile field `VISOBUSNAM`.
- **Email addresses are never published.** Some accounts use an email address as their username, and Survey123 imports wrote emails into both fields, about 8% of visits. Any value containing an email address is published as blank. That's why these fields were left out originally. What's left is the name the app already shows on every public visit page; for older and imported visits that's sometimes a person's full name rather than an account name. [api_vp/_schema/field_rules.js](api_vp/_schema/field_rules.js), [api_vp/_schema/column_expr.js](api_vp/_schema/column_expr.js)
- **Documented everywhere.** Both fields and the email rule appear on the visit field list (`/schema/visit`), in the API docs (`/docs`), and in the shapefile field list. The OGC service shows the same descriptions. [api_vp/_schema/visit.json](api_vp/_schema/visit.json)
- **For ArcGIS layers built on the visit export.** The 108 existing fields are unchanged. The two new ones appear when a layer is next refreshed from the export.
- **Server.** Migration 031 rebuilds the published visit view with the two fields. The deploy scripts now restart the OGC service after every deploy, because it only reads view definitions when it starts; without the restart it would keep serving the old field list. [db_migrate/migrations/031_publish_visit_usernames.sql](db_migrate/migrations/031_publish_visit_usernames.sql), [deploy/deploy-dev.sh](deploy/deploy-dev.sh), [deploy/deploy-prod.sh](deploy/deploy-prod.sh)

### Testing

- [test_stack.sh](test_stack.sh) checks that `/visit/geojson` carries both fields, names at least some visits, and has no value containing an email address. The existing schema checks confirm the export, the OGC view and the shapefile names still agree (now 110 visit fields).

### Service worker / build

- `manifest.json` 3.5.396 → 3.5.397 via `node sw-build.js patch` (changelog only on the app side). No `urlsToCache.js` change. **API rebuild required**; migration 031 runs automatically; restart `ogc_vp` afterwards (the deploy scripts now do this).

## v3.5.396

### Admins — add a pool without a visit

- **The request.** "Add ability to add pools without a visit" (K. Tolan, 2026-09-24). Until now the only way to add a pool was to submit a visit to it.
- **Where.** Three ways in, all admin-only:
  - The Explore menu (☰) has **Add Pool (no visit)…**. The form's map opens on the area Explore was showing.
  - With no pool selected, the Explore side pane has **Pool only** beside the new-pool button. For admins, that button now reads **New Pool + Visit** to tell the two apart.
  - In Pool Finder, a long-press on the map offers admins **Pool only** as well as **Pool + Visit**, and the form opens with the pin already placed.

  [explore/index.html](ui_vp/uiVPAtlas/explore/index.html), [explore/js/pool_summary.js](ui_vp/uiVPAtlas/explore/js/pool_summary.js), [survey/find_pool.html](ui_vp/uiVPAtlas/survey/find_pool.html)
- **The form.** Click the map to place the pool, choose how it was found (Mapped Method), and save. The pool gets the next `NEW####` ID, is credited to you, and you land on its page. Existing pools show as small dots, and clicking one places the pin there. If the spot is within 50 m of an existing pool, you're asked to confirm, since it's probably the same pool. Saving needs a connection; offline, the form says so and saves nothing. [explore/pool_create.html](ui_vp/uiVPAtlas/explore/pool_create.html)
- **Why it didn't work before.** The form behind the admin's Edit Pool button had an "add" mode that nothing linked to, and it couldn't have worked: it sent no pool ID, and its Mapped Method choices (GPS, Heads-up Digitizing, Other) aren't values the database accepts. The choices now match the database: Aerial imagery, CIR imagery, LiDAR, LiDAR + NDWI, NDWI, Known pool, Visit, Survey.
- **Edit Pool shows the method.** Because of that mismatch, **Edit Pool** showed "--" for Mapped Method on almost every pool. It now shows the pool's actual method. Older values the dropdowns don't list (e.g. uncertainty "Certain") are shown instead of blanked. The map's zoom-to-pin button no longer covers its **+** zoom button.
- **Server.** Adding a pool directly (`POST /pools/mapped`) is now admin-only. Before, any signed-in user could. With no pool ID it assigns the next `NEW####`, and if two admins save at the same instant it tries the next number. New pools added with a visit are unchanged. [api_vp/vpMapped/vpMapped.routes.js](api_vp/vpMapped/vpMapped.routes.js)

### Testing

- [test_stack.sh](test_stack.sh): a non-admin adding a pool is refused (403). An admin adding one without an ID gets a `NEW####` pool credited to them, which the test then deletes.

### Service worker / build

- `manifest.json` 3.5.395 → 3.5.396 via `node sw-build.js patch`. No `urlsToCache.js` change (`/explore/pool_create.html` was already precached). **API rebuild required.**

## v3.5.395

### Landowner details no longer public in the app's data feeds

- **The gap.** v3.5.393 removed landowner contact details from the public CSV downloads, but the data feeds behind the app's own pages still returned them to anyone who asked, signed in or not. The feeds that leaked:
  - Visit details, a pool's visit list, and the visit list (`/pools/visit/...`, `/visit/...`): the landowner name, phone, email and address entered on a visit.
  - The combined pool feeds that Explore loads (`/pools`, `/pools/poolId/...`, `/pools/visitId/...`): the same visit details.
  - Mapped-pool details (`/pools/mapped/...`): the landowner columns stored on a mapped pool.
  - The review list (`/review`): the visit details again, about 700 visits' worth with no filter.
- **The fix.** These feeds now check who is asking. Admins see every landowner detail. The person who submitted or observed a visit sees that visit's landowner details, and whoever mapped a pool sees that pool's. Everyone else, including signed-out visitors, gets the records without them. The app already sent your sign-in with these requests, so nothing changes for the people entitled to see the details: the Landowner card on the visit page and the visit edit form work as before for them. [api_vp/_helpers/authz.js](api_vp/_helpers/authz.js), [api_vp/vpVisit/vpVisit.routes.js](api_vp/vpVisit/vpVisit.routes.js), [api_vp/vpPools/vpPools.routes.js](api_vp/vpPools/vpPools.routes.js), [api_vp/vpMapped/vpMapped.routes.js](api_vp/vpMapped/vpMapped.routes.js), [api_vp/vpReview/vpReview.routes.js](api_vp/vpReview/vpReview.routes.js)
- **Editing stays safe.** If the visit edit form ever opens a visit without its landowner details, it now leaves the stored details alone when you save, unless you type new ones. That can happen, for example, when the visit was cached while you were signed out. [survey/visit_create.html](ui_vp/uiVPAtlas/survey/visit_create.html)
- **Already-downloaded copies.** Explore keeps a copy of the pool data on each device. Copies downloaded before this change still hold the landowner details until Explore next refreshes its data, or until **Reset App** on the profile page clears them.
- **Not covered here.** Several of these feeds still carry *observers'* account email addresses (not landowners'). Some pages use those addresses to recognise your own records, so removing them needs its own change.

### Testing

- [test_stack.sh](test_stack.sh) finds a visit and a mapped pool with landowner details. It checks that each of these feeds returns none of them to a signed-out caller or to another signed-in user, and that an admin still gets them.

### Service worker / build

- `manifest.json` 3.5.394 → 3.5.395 via `node sw-build.js patch`. No `urlsToCache.js` change. **API rebuild required.**

## v3.5.394

### Admins — delete pools, visits and surveys; edit anyone's visit

- **The request.** "Admin needs the ability to delete pools/visits/surveys, and edit visits" (K. Tolan, project priorities 2025–27).
- **Delete buttons you can see.** Delete already sat in the ⋮ menu on the visit page, but that menu only appears on phones, so on a desktop browser there was no way to delete anything. The visit, pool and survey pages now show a red **Delete** button in the header on desktop, and the same item in the ⋮ menu on phones. The survey page didn't have an actions bar or ⋮ menu at all; it has both now. [explore/visit_view.html](ui_vp/uiVPAtlas/explore/visit_view.html), [explore/pool_view.html](ui_vp/uiVPAtlas/explore/pool_view.html), [explore/survey_view.html](ui_vp/uiVPAtlas/explore/survey_view.html)
- **Visits.** Admins can delete any visit, including reviewed ones. Before, deleting a reviewed visit failed, because its review still pointed at it. Now the visit's reviews are deleted with it, all at once, and the confirmation says so first. Owners can still delete their own visits until they're reviewed. After the delete, an admin removing someone else's visit lands on the pool page; owners go back to their visit list. [api_vp/vpVisit/vpVisit.service.js](api_vp/vpVisit/vpVisit.service.js)
- **Pools.** Only admins can delete a pool, and only an empty one. If a pool still has visits, surveys or reviews, the server refuses and says how many of each, so nothing is lost by mistake. For a pool that turns out to be a duplicate or not a pool, setting its status to Duplicate or Eliminated is still usually better than deleting it. [api_vp/vpMapped/vpMapped.routes.js](api_vp/vpMapped/vpMapped.routes.js)
- **Surveys.** Admins can delete a monitoring survey; its observer counts, macroinvertebrate rows, years and photos go with it. Only the person who submitted a survey can edit it, as before. [api_vp/vpSurvey/vpSurvey.service.js](api_vp/vpSurvey/vpSurvey.service.js)
- **Editing a visit as an admin.** **Edit Visit** now appears on every visit page for admins, labelled *Edit Visit (admin)* in the phone menu. The visit stays credited to the person who submitted and observed it. Before, saving would have handed it to whoever saved it. [api_vp/vpVisit/vpVisit.routes.js](api_vp/vpVisit/vpVisit.routes.js), [survey/visit_create.html](ui_vp/uiVPAtlas/survey/visit_create.html)
- **One way to delete.** All three pages use the same confirm-and-delete step. Offline, it says nothing was deleted and doesn't try. If the server refuses, it shows the server's reason. [js/record_delete.js](ui_vp/uiVPAtlas/js/record_delete.js)

### Server — permission checks on every change

- **The gap.** While building this, it turned out the server let *any* signed-in user change records that weren't theirs, whatever the app showed them. They could edit or delete any pool, edit or delete any survey, edit any visit, add, edit or delete reviews, add photos to any visit, run the Survey123 imports, and bulk-upload visits or surveys. The app only hid the buttons.
- **The fix.** The server now checks who is asking on every change:
  - Pools: admins edit and delete.
  - Visits: the owner or an admin edits or adds photos. Deleting is as described above.
  - Surveys: the submitter edits; admins delete.
  - Reviews: admins only.
  - Survey123 imports and bulk uploads: admins only.
  - Everyone else gets a plain "Only admins can…" or "You can only…" message.
  - Roles come from the user database on each request, so a demoted admin loses access right away.
  [api_vp/_helpers/authz.js](api_vp/_helpers/authz.js), [api_vp/vpSurvey/vpSurvey.authz.js](api_vp/vpSurvey/vpSurvey.authz.js), [api_vp/vpReview/vpReview.routes.js](api_vp/vpReview/vpReview.routes.js), [api_vp/vpSurvey/vpSurvey.routes.js](api_vp/vpSurvey/vpSurvey.routes.js), [api_vp/vpSurvey/vpSurvey.field.routes.js](api_vp/vpSurvey/vpSurvey.field.routes.js)
- **Saving one field.** Saving an edit that changed exactly one field through the server (rather than the full form) failed with a database error. It works now. [api_vp/vpVisit/vpVisit.service.js](api_vp/vpVisit/vpVisit.service.js), [api_vp/vpMapped/vpMapped.service.js](api_vp/vpMapped/vpMapped.service.js), [api_vp/vpSurvey/vpSurvey.service.js](api_vp/vpSurvey/vpSurvey.service.js), [api_vp/vpReview/vpReview.service.js](api_vp/vpReview/vpReview.service.js)

### Testing

- [test_stack.sh](test_stack.sh) signs in a second, non-admin test user. It checks that this user is refused (403) when editing or deleting the admin test user's visit and pool, adding photos to that visit, deleting a survey, adding a review, running a Survey123 import, and bulk-uploading. It also checks that an admin can't delete a pool that still has a visit (409).

### Service worker / build

- `manifest.json` 3.5.393 → 3.5.394 via `node sw-build.js patch`. `urlsToCache.js`: added `/js/record_delete.js`. **API rebuild required.**

## v3.5.393

### Explore — Download My Data

- **The request.** "Add option under hamburger menu for users to download their own data. Requested by private ecologists to ensure they're willing to use VPAtlas as a data repo for their own work" (K. Tolan, 2026-09-24).
- **The change.** Every signed-in user now has **Download My Data…** in the Explore menu (☰), under My Visits and Tracks. It shows how many of your records VPAtlas holds, then downloads them as one ZIP file: `pools_mapped.csv` (pools you mapped), `atlas_visits.csv` (Atlas Visits you submitted), `monitoring_surveys.csv` (Monitoring Surveys you submitted or were an observer on), `photos.csv` (links to the photos on those), and a `README.txt` explaining them. Files you have no records for are left out. [explore/js/download_dialog.js](ui_vp/uiVPAtlas/explore/js/download_dialog.js), [explore/index.html](ui_vp/uiVPAtlas/explore/index.html), [js/api.js](ui_vp/uiVPAtlas/js/api.js)
- **What's in it.** The columns match the public downloads, so files from different people combine cleanly. Unlike the public downloads, it includes the landowner contact details you entered on your own pools and visits; the dialog and README say to keep the file private. Other people's email addresses are still removed, and survey observers are user ids, as in the public survey download. Each visit is one row, carrying its latest review (the public visit file repeats a visit once per review).
- **Only your own.** The download requires being signed in, and the server always uses the signed-in account; there's no way to ask for someone else's data. One ZIP rather than several CSVs because phones handle a single download far better.
- **Offline.** The item needs a network connection; offline it says so instead of opening the dialog.

### Public downloads — landowner details and emails removed

- **The gap.** Three public CSV downloads still carried personal information, although January's request to retract landowner details from downloads looked done (K. Tolan, 2026-01-07). The Atlas Visit CSV (`/pools/visit/csv`, also served at `/visit/csv`) included the landowner name, email, phone and address entered on about 700 visits, plus 1,880 email addresses in all. The review CSV (`/review/csv`) carried the same visit landowner details through its join, plus 2,016 emails. The mapped-pool CSV (`/pools/mapped/csv`) had 208 emails and 4 landowner names. The GeoJSON and shapefile downloads were already clean.
- **The fix.** Every row of those three CSVs now goes through one shared scrub: landowner contact fields (the visit's landowner record and the mapped pool's landowner columns) are dropped, and every email is removed, as the GeoJSON downloads already did. The landowner *permission* flags (`visitLandownerPermission`, `visitUserIsLandowner`, `mappedLandownerPermission`) stay; they hold no contact details. [api_vp/_helpers/scrub.js](api_vp/_helpers/scrub.js), [api_vp/vpVisit/vpVisit.routes.js](api_vp/vpVisit/vpVisit.routes.js), [api_vp/vpMapped/vpMapped.routes.js](api_vp/vpMapped/vpMapped.routes.js), [api_vp/vpReview/vpReview.routes.js](api_vp/vpReview/vpReview.routes.js)
- **Blank cells, not "null".** These three CSVs now write missing values as empty cells, like the survey CSV, instead of the text `null`.
- **Still open.** The JSON endpoint behind the pool page's visit list (`/pools/visit/pool/<poolId>`) still returns visit landowner details to anyone. It feeds app pages, so fixing it needs care and will follow separately. *(Fixed in v3.5.395, along with the other app data feeds.)*

### Testing

- [test_stack.sh](test_stack.sh) now checks that the public visit, mapped and review CSVs contain no emails or landowner contact columns, and that `/mydata/summary` and `/mydata/zip` refuse requests without a sign-in.

### Service worker / build

- `manifest.json` 3.5.392 → 3.5.393 via `node sw-build.js patch`. No `urlsToCache.js` change (no new client files). **API rebuild required:** new `/mydata` routes ([api_vp/vpMyData/](api_vp/vpMyData/)), a small ZIP writer on Node's built-in zlib ([api_vp/_helpers/zip.js](api_vp/_helpers/zip.js)), and the CSV scrub.

## v3.5.392

### Explore — admins can filter the map by user

- **The request.** "Allow to filter the map by username was a feature in the old version, but not the updated website", suggested to sit under Zoom to Lat/Long in the menu since average users won't need it (K. Tolan, 2026-09-24).
- **The change.** Admins get a new **Filter by User…** item in the Explore menu (☰), right below Zoom to Lat/Lon. It lists every user linked to a pool, with how many pools each is linked to; type to narrow the list, then tap a name. The map, pool list and summary then show only the pools that user mapped, visited (as the submitter or the named observer), or monitored. It combines with the other filters (town, status, Visited, and so on). [explore/index.html](ui_vp/uiVPAtlas/explore/index.html), [explore/js/url_state.js](ui_vp/uiVPAtlas/explore/js/url_state.js)
- **Seeing and clearing it.** While it's on, a **User: name** chip shows in the filter row; its × (or Clear All) turns it off, as does **Clear Filter** in the dialog. The summary pane names the user too ("… linked to user name"), and the menu item shows the current name. The filter is saved with your other filters and goes in the page URL as `user=`, so an admin can share a filtered view with another admin. [explore/js/filter_bar.js](ui_vp/uiVPAtlas/explore/js/filter_bar.js), [explore/js/pool_summary.js](ui_vp/uiVPAtlas/explore/js/pool_summary.js)
- **Admin-only.** Non-admins don't see the menu item, and a saved or shared user filter is ignored for them.
- **Matching.** Exact username, ignoring case, like the old site's User box. Some visit observers are recorded as full names rather than usernames ("Ken Minck"); those appear in the list as written.

### Explore — "Mine" finds pools visited by several people

- **The bug.** The pool list merges each pool's visits and surveys into one row, and that merge kept only the first visit's user. On the 155 pools visited by more than one person, **Mine** found the pool only if your visit happened to come first. **The fix.** The merge now keeps every user linked to the pool, and Mine and Filter by User both use that full list. [explore/js/pool_list.js](ui_vp/uiVPAtlas/explore/js/pool_list.js), [explore/js/url_state.js](ui_vp/uiVPAtlas/explore/js/url_state.js)
- **When it takes effect.** Pool data already saved on a device keeps working as before until it next refreshes: automatically when the pool counts change, or right away with **Refresh Pool Data** in the menu. No forced re-download.

### Documentation

- Closed out the 2026-12-14 changelog (dropped `-partial`).

### Service worker / build

- `manifest.json` 3.5.391 → 3.5.392 via `node sw-build.js patch`. `urlsToCache.js` adds `/docs/CHANGELOG-2026-12-16-partial.md` and uses the final name for 2026-12-14. UI rebuild only.
