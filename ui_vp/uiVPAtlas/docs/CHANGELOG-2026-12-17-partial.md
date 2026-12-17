# Changelog — Snapshot 2026-12-17 (partial)

Partial day's work; additional changes may land later under a follow-up 2026-12-17 changelog.

## v3.5.401

### Visit upload — a real connection check

- **What was wrong.** **Upload** on the visit form, and the **Upload** buttons in a pool's saved-visits list, asked the browser whether it was online. On a captive portal, dead Wi-Fi or a signal too weak to use, browsers answer yes. The upload then failed and showed a red "upload failed" error, although the visit was safely saved on the phone.
- **The fix.** Both now use the app's own connection check (`isOnline()`), which confirms the server can actually be reached, as the offline rules require. With no usable connection, the visit is saved on the device and an amber note says so; no upload is tried. [survey/visit_create.html](ui_vp/uiVPAtlas/survey/visit_create.html), [survey/js/visit_sync.js](ui_vp/uiVPAtlas/survey/js/visit_sync.js)
- **Signal lost during an upload.** If the connection drops partway through, the note now says the server couldn't be reached and the visit is saved on this device, instead of a red error. A real refusal from the server (for example, a missing pool ID or an expired sign-in) still shows in red with the server's reason.
- **An uploaded visit could be put back to draft.** The form saves as you type, half a second after your last edit. If Upload was confirmed within that half second, the late save marked the visit "draft" again, even after it uploaded, so it was offered for upload a second time (a possible duplicate). The late save now checks first and leaves a completed or uploaded visit alone. [survey/visit_create.html](ui_vp/uiVPAtlas/survey/visit_create.html)
- **Upload all** in a pool's saved-visits list says once that there's no connection, instead of once per visit.
- **New shared check.** `isNetworkError()` in [js/net_status.js](ui_vp/uiVPAtlas/js/net_status.js) tells a connection failure (including Safari's "Load failed" and the service worker's offline reply) from a server refusal.

### Documentation

- The 2026-12-16 changelog is final.

### Service worker / build

- `manifest.json` 3.5.400 → 3.5.401 via `node sw-build.js patch`. `urlsToCache.js` adds `/docs/CHANGELOG-2026-12-17-partial.md` and uses the final name for 2026-12-16. UI rebuild only.
