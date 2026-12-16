/*
    pool_summary.js - Right tri-pane: scope-aware + data-type-aware summary

    Shows context-appropriate summary based on:
    1. Data type: All, Visited, Monitored, Mine, Review
    2. Geo scope: State, County, Town (from filter tokens)
    3. Pool selection: full detail when a specific pool is clicked

    All summaries are computed from the same filtered rows that drive the
    pool list and map — ensuring all three panes always agree.
*/
import { fetchMappedPoolById, fetchMappedPoolStats, fetchVisitsByPool, fetchVisitPhotos, fetchSurveysByPool, fetchReviews } from '/js/api.js';
import { getPoolById, getVisitsByPoolId, getSurveysByPoolId } from '/js/pool_data_cache.js';
import { isOnline } from '/js/net_status.js';
import { getUser } from '/js/auth.js';
import { formatDate, escapeHtml } from './utils.js';
import { getLocalVisitCount } from '/survey/js/visit_queue_ui.js';
import { filters, getCurrentScope, activeUserFilter } from './url_state.js';
import { getMapFilters } from './map.js';
import { prefetchParcelsNear, getParcelBySPAN, getCachedParcels } from '/js/parcels.js';
import { openPhotoLightbox } from '/js/photo_lightbox.js';

var summaryContainer = null;
var summaryTitle = null;

export function initSummary(containerId, titleId) {
    summaryContainer = document.getElementById(containerId);
    summaryTitle = document.getElementById(titleId);
}

// =============================================================================
// SCOPE + DATA-TYPE SUMMARY (no pool selected)
// =============================================================================
export async function showScopeSummary(poolRows) {
    if (!summaryContainer) return;
    let scope = getCurrentScope();
    let dataType = filters.dataType || 'All';

    // Build title from scope + data type
    let scopeLabel;
    switch (scope.type) {
        case 'town': scopeLabel = Array.isArray(scope.value) ? scope.value.join(', ') : scope.value; break;
        case 'county': scopeLabel = Array.isArray(scope.value) ? scope.value.join(', ') : scope.value; break;
        default: scopeLabel = 'Vermont';
    }
    let dataLabel = dataType !== 'All' ? ` — ${dataType}` : '';
    let userName = activeUserFilter();
    if (userName) dataLabel += ` — ${escapeHtml(userName)}`;

    if (summaryTitle) {
        summaryTitle.innerHTML = `<h5>${scopeLabel}${dataLabel}</h5>`;
    }

    let html = `<div class="pool-summary-card">`;

    // Description of what's being shown
    let desc = describeCurrentView(scope, dataType, poolRows);
    html += `<p style="font-size:14px; color:var(--text-secondary);">${desc}</p>`;

    // Stats from the filtered rows (these match the list exactly)
    if (poolRows && poolRows.length) {
        html += renderStatsFromRows(poolRows, dataType);
    } else {
        html += `<p style="color:var(--text-muted);">No pools match the current filters.</p>`;
    }

    // If state-level "All" view, also show global stats from the API
    if (scope.type === 'state' && dataType === 'All' && !userName) {
        try {
            let stats = await fetchMappedPoolStats();
            if (stats.rows && stats.rows[0]) {
                let s = stats.rows[0];
                html += `<div style="margin-top:10px; padding-top:8px; border-top:1px solid #eee;">
                    <h6 style="font-size:13px; color:var(--text-secondary);">Database Totals</h6>`;
                html += renderStatsTable({
                    'All Pools (incl. Dup/Elim)': s.total_data,
                    'Potential': s.potential,
                    'Probable': s.probable,
                    'Confirmed': s.confirmed,
                    'Visited': s.visited,
                    'Monitored': s.monitored,
                });
                html += `</div>`;
            }
        } catch(err) {}
    }

    html += `<p style="margin-top:10px; font-size:13px; color:var(--text-muted);">Select a pool from the list or map for details.</p>`;

    // "+ New Pool" button for logged-in users (a new pool with its first
    // visit). Admins also get "Pool only", which maps a pool with no visit.
    let user = await getUser();
    if (user) {
        let admin = user.userrole === 'admin';
        html += `<div style="margin-top:12px; padding-top:10px; border-top:1px solid #eee; display:flex; flex-wrap:wrap; gap:8px;">
            <a href="/survey/visit_create.html" class="summary-link" style="font-size:14px; padding:6px 14px;"${admin ? ' title="A new pool with its first visit"' : ''}>
                <i class="fa fa-plus" style="margin-right:4px;"></i> New Pool${admin ? ' + Visit' : ''}
            </a>
            ${admin ? `<a href="/explore/pool_create.html" class="summary-link" style="font-size:14px; padding:6px 14px;" title="Map a pool without a visit (admin)">
                <i class="fa fa-map-pin" style="margin-right:4px;"></i> Pool only
            </a>` : ''}
        </div>`;
    }

    html += `</div>`;
    summaryContainer.innerHTML = html;
}

function describeCurrentView(scope, dataType, rows) {
    let count = rows ? rows.length : 0;

    // Geographic scope
    let geoDesc = scope.type === 'state' ? 'Statewide'
        : `in ${Array.isArray(scope.value) ? scope.value.join(', ') : scope.value}`;

    // "Pools near me" qualifier — when the radius filter is active,
    // surface it in the narrative so the user can read off how much
    // the list/map has been narrowed by location. Replaces "Statewide"
    // outright (the radius IS the geo); appended with " and " when a
    // town/county filter is also on.
    if (filters.nearMeKm > 0 && filters.nearMeOrigin) {
        let km = Number(filters.nearMeKm);
        let kmStr = Number.isFinite(km) ? (Math.round(km * 10) / 10).toString() : String(filters.nearMeKm);
        let near = `within ${kmStr} km of my GPS location`;
        geoDesc = (scope.type === 'state') ? near : `${geoDesc} and ${near}`;
    }

    // Status — derived from the CHIP STATE (`getMapFilters().statusVisible`),
    // not from whichever statuses happen to be present in the visible rows.
    // Symmetric with the data-presence gating below: the narrative should
    // reflect what the user selected, regardless of what data falls into
    // the current scope. The previous row-content approach silently
    // dropped "Confirmed" from the narrative whenever the current scope
    // contained zero Confirmed pools, even though the Confirmed chip was
    // on — confusing.
    let statusDesc = '';
    let allStatuses = ['Potential', 'Probable', 'Confirmed', 'Duplicate', 'Eliminated'];
    let mfStatus = (getMapFilters && getMapFilters().statusVisible) || {};
    let activeStatuses = allStatuses.filter(s => mfStatus[s] !== false);
    if (activeStatuses.length && activeStatuses.length < allStatuses.length) {
        statusDesc = activeStatuses.join(', ');
    }

    // Data-presence suffix — list what kinds of data the visible rows
    // contain, joined with Oxford-comma + "or". Each row is checked
    // INDEPENDENTLY (not mutex by highest level): a monitored pool has
    // both a visit and a survey, so both names appear in the suffix.
    //
    // GATED by the level-chip state (`getMapFilters().levelVisible`):
    // the chips have OR semantics for inclusion, which means a
    // visited-AND-reviewed pool stays visible when only `Visited` is on,
    // even though `Reviewed` is off. Without the gate, that row's
    // `reviewId` would leak "Reviews" into the suffix despite the user
    // having explicitly turned the Reviewed chip OFF. Suffix should
    // mirror the user's stated intent: only name categories whose chip
    // is on AND for which at least one row has data.
    //
    // "Mapped" pools — no visit, no survey, no review — are the default
    // state and intentionally omitted ("with [nothing]" is just noise).
    let dataPresence = [];
    if (rows && rows.length) {
        let lv = (getMapFilters && getMapFilters().levelVisible) || {};
        let anyVisit = false, anySurvey = false, anyReview = false;
        rows.forEach(r => {
            if (r.visitId || r._hasVisit)   anyVisit  = true;
            if (r.surveyId || r._hasSurvey) anySurvey = true;
            if (r.reviewId || r._hasReview) anyReview = true;
        });
        if (anyVisit  && lv['visited']   !== false) dataPresence.push('Atlas Visits');
        if (anySurvey && lv['monitored'] !== false) dataPresence.push('Monitoring Surveys');
        if (anyReview && lv['reviewed']  !== false) dataPresence.push('Reviews');
    }
    function joinOr(arr) {
        if (arr.length === 0) return '';
        if (arr.length === 1) return arr[0];
        if (arr.length === 2) return `${arr[0]} or ${arr[1]}`;
        return arr.slice(0, -1).join(', ') + ', or ' + arr[arr.length - 1];
    }

    // Trailing suffix. Mine / Review have chip-specific phrasing that
    // describes WHY the rows were included (not just what's in them);
    // they take priority over the data-presence list. Everything else
    // — All, Visited, Monitored data-type chips, the orthogonal
    // Reviewed level chip — gets the "with …" enumeration.
    let suffix = '';
    if (dataType === 'Mine')         suffix = 'associated with your account';
    else if (dataType === 'Review')  suffix = 'needing review';
    else if (dataPresence.length)    suffix = `with ${joinOr(dataPresence)}`;

    // Build: "[count] [statusAdj] pools [geo] [suffix]"
    //   → "114 Potential pools Statewide with Atlas Visits, Monitoring Surveys, or Reviews"
    //   → "8 pools in Stowe with Atlas Visits"
    //   → "12 pools Statewide associated with your account"
    let parts = [count.toLocaleString()];
    if (statusDesc) parts.push(statusDesc);
    parts.push('pools');
    parts.push(geoDesc);
    if (suffix) parts.push(suffix);
    // Admin "Filter by user" narrows on top of everything above.
    let userName = activeUserFilter();
    if (userName) parts.push(`${suffix ? 'and ' : ''}linked to user ${escapeHtml(userName)}`);

    return parts.join(' ');
}

// Compute summary stats from the filtered rows
function renderStatsFromRows(rows, dataType) {
    let counts = { Potential: 0, Probable: 0, Confirmed: 0, Duplicate: 0, Eliminated: 0 };
    let withVisits = 0;
    let withSurveys = 0;
    let withReviews = 0;

    rows.forEach(r => {
        let status = r.poolStatus || r.mappedPoolStatus || '';
        if (counts[status] !== undefined) counts[status]++;
        if (r.visitId || r._hasVisit) withVisits++;
        if (r.surveyId || r._hasSurvey) withSurveys++;
        if (r.reviewId || r._hasReview) withReviews++;
    });

    let stats = { 'Pools Shown': rows.length };

    // Always show status breakdown
    if (counts.Confirmed) stats['Confirmed'] = counts.Confirmed;
    if (counts.Probable) stats['Probable'] = counts.Probable;
    if (counts.Potential) stats['Potential'] = counts.Potential;
    if (counts.Duplicate) stats['Duplicate'] = counts.Duplicate;
    if (counts.Eliminated) stats['Eliminated'] = counts.Eliminated;

    // Show cross-cutting counts depending on data type
    if (dataType === 'All') {
        stats['With Visits'] = withVisits;
        stats['With Surveys'] = withSurveys;
    } else if (dataType === 'Visited') {
        stats['Also Monitored'] = withSurveys;
        stats['Reviewed'] = withReviews;
    } else if (dataType === 'Monitored') {
        stats['Also Visited'] = withVisits;
    } else if (dataType === 'Review') {
        stats['Visited (no review)'] = rows.length;
    }

    return renderStatsTable(stats);
}

function renderStatsTable(stats) {
    let html = `<table class="summary-stats-table">`;
    for (let [label, value] of Object.entries(stats)) {
        if (value === undefined || value === null) continue;
        let val = Number(value);
        html += `<tr><td class="stat-label">${label}</td><td class="stat-value">${val.toLocaleString()}</td></tr>`;
    }
    html += `</table>`;
    return html;
}

// =============================================================================
// POOL DETAIL (pool selected)
// =============================================================================
export async function showPoolSummary(poolId, onBack = null) {
    if (!summaryContainer) return;

    if (summaryTitle) {
        summaryTitle.innerHTML = `<a href="#" id="summary_back" title="Back to summary" style="display:flex; align-items:center; gap:8px; text-decoration:none; color:inherit; cursor:pointer;">
            <i class="fa fa-arrow-left" style="font-size:14px; color:var(--primary-color);"></i>
            <h5 style="margin:0;">Pool ${poolId}</h5>
        </a>`;
        let backBtn = document.getElementById('summary_back');
        if (backBtn) backBtn.addEventListener('click', (e) => { e.preventDefault(); if (onBack) onBack(); });
    }
    summaryContainer.innerHTML = '<div style="padding:10px;"><i class="fa fa-spinner fa-spin"></i> Loading...</div>';

    try {
        let data;
        try { data = await fetchMappedPoolById(poolId); }
        catch(e) { data = await getPoolById(poolId); }
        let pool = data.rows ? data.rows[0] : data;

        if (!pool) {
            summaryContainer.innerHTML = '<div style="padding:10px;">Pool not found.</div>';
            return;
        }

        let html = `<div class="pool-summary-card">`;

        html += `<table class="summary-stats-table">
            <tr><td class="stat-label">Pool ID</td><td class="stat-value">${pool.mappedPoolId || poolId}</td></tr>
            <tr><td class="stat-label">Status</td><td class="stat-value">${pool.poolStatus || pool.mappedPoolStatus || ''}</td></tr>
            <tr><td class="stat-label">Town</td><td class="stat-value">${pool.townName || pool.mappedTownName || ''}</td></tr>
            <tr><td class="stat-label">County</td><td class="stat-value">${pool.countyName || pool.mappedCountyName || ''}</td></tr>
            <tr><td class="stat-label">Method</td><td class="stat-value">${pool.mappedMethod || ''}</td></tr>
            <tr><td class="stat-label">Confidence</td><td class="stat-value">${pool.mappedConfidence || ''}</td></tr>
            <tr><td class="stat-label">Observer</td><td class="stat-value">${pool.mappedObserverUserName || ''}</td></tr>
            <tr><td class="stat-label">Date</td><td class="stat-value">${formatDate(pool.mappedDateText || pool.mappedDate)}</td></tr>`;
        if (pool.mappedLatitude && pool.mappedLongitude) {
            html += `<tr><td class="stat-label">Location</td><td class="stat-value">${Number(pool.mappedLatitude).toFixed(5)}, ${Number(pool.mappedLongitude).toFixed(5)}</td></tr>`;
        }
        if (pool.mappedComments) {
            html += `<tr><td class="stat-label">Comments</td><td class="stat-value">${pool.mappedComments}</td></tr>`;
        }
        html += `</table>`;

        // Landowner info from parcel layer
        let lat = parseFloat(pool.mappedLatitude || pool.latitude);
        let lng = parseFloat(pool.mappedLongitude || pool.longitude);
        if (!isNaN(lat) && !isNaN(lng)) {
            html += await renderParcelInfo(lat, lng);
        }

        // Check if user can add monitoring surveys (admin/monitor + pool already monitored)
        let user = await getUser();
        let isMonitor = user && (user.userrole === 'admin' || user.userrole === 'monitor');
        let surveyData = null;
        try { surveyData = await fetchSurveysByPool(poolId); }
        catch(err) { try { surveyData = await getSurveysByPoolId(poolId); } catch(e) {} }
        let surveyRows = surveyData ? (surveyData.rows || (Array.isArray(surveyData) ? surveyData : [])) : [];
        let canSurvey = isMonitor && surveyRows.length > 0;

        html += `<div style="margin:8px 0; display:flex; gap:8px; flex-wrap:wrap;">
            <a href="pool_view.html?poolId=${poolId}" class="summary-link">Full Detail</a>
            <a href="/survey/find_pool.html?poolId=${poolId}" class="summary-link">Find Pool</a>
            <a href="/survey/visit_create.html?poolId=${poolId}" class="summary-link">+ Atlas Visit</a>
            ${canSurvey ? `<a href="/survey/survey_create.html?poolId=${poolId}" class="summary-link">+ Monitoring Survey</a>` : ''}
        </div>`;
        html += `</div>`;

        // Visits
        let visitRows = [];
        try {
            let visits;
            try { visits = await fetchVisitsByPool(poolId); }
            catch(e) { visits = await getVisitsByPoolId(poolId); }
            visitRows = visits.rows || (Array.isArray(visits) ? visits : []);
            if (visitRows.length) {
                // Which of these visits have been reviewed? Reviews have no
                // offline cache, so this is an OPTIONAL enhancement: gate on
                // isOnline() and swallow any failure — offline just means no
                // review tags, never an error (see the OFFLINE contract).
                let reviewByVisit = new Map();   // visitId → { reviewId, qaDate }
                try {
                    if (await isOnline()) {
                        let rev = await fetchReviews(`reviewPoolId=${poolId}`);
                        for (let r of (rev.rows || [])) {
                            let vid = r.reviewVisitId || r.reviewVisitIdLegacy;
                            if (vid != null && !reviewByVisit.has(vid)) {
                                reviewByVisit.set(vid, { reviewId: r.reviewId, qaDate: r.reviewQADate });
                            }
                        }
                    }
                } catch (e) { /* offline / hiccup → no review tags, no error */ }

                html += `<div class="summary-section"><h6>Visits (${visitRows.length})</h6>`;
                visitRows.slice(0, 10).forEach(v => {
                    let rv = reviewByVisit.get(v.visitId);
                    // Show the QA date (most useful at a glance) plus the
                    // review id. e.g. "📋 qa:2024-06-12 #2515".
                    let reviewedTag = rv
                        ? ` <span style="font-size:11px; color:var(--primary-color); white-space:nowrap;" title="Reviewed — review #${rv.reviewId}${rv.qaDate ? ', QA ' + formatDate(rv.qaDate) : ''}"><i class="fa fa-clipboard-check"></i> ${rv.qaDate ? 'qa:' + formatDate(rv.qaDate) + ' ' : ''}#${rv.reviewId}</span>`
                        : '';
                    html += `<a href="visit_view.html?visitId=${v.visitId}" class="summary-list-item" style="text-decoration:none; color:inherit;">
                        <span>${formatDate(v.visitDate)}${reviewedTag}</span>
                        <span>${v.visitObserverUserName || v.visitUserName || ''}</span>
                    </a>`;
                });
                if (visitRows.length > 10) {
                    html += `<div class="summary-list-item" style="color:var(--text-muted);">+${visitRows.length - 10} more</div>`;
                }
                html += `</div>`;
            }
        } catch(err) {}

        // Photos from most recent visit only (Pool & Vegetation types)
        if (visitRows.length) {
            try {
                // Sort by date desc to find the most recent visit
                let sorted = [...visitRows].sort((a, b) =>
                    (b.visitDate || '').localeCompare(a.visitDate || '')
                );
                let latest = sorted[0];
                let photos = await fetchVisitPhotos(latest.visitId).catch(() => []);
                let arr = Array.isArray(photos) ? photos : [];
                // Show pool/vegetation photos (not species-specific)
                let poolPhotos = arr.filter(p =>
                    p && (p.visitPhotoSpecies === 'Pool' || p.visitPhotoSpecies === 'Vegetation')
                );
                if (poolPhotos.length) {
                    let apiBase = (typeof appConfig !== 'undefined' && appConfig.api && appConfig.api.fqdn) || '';
                    html += `<div class="summary-section"><h6><i class="fa fa-camera" style="margin-right:4px;"></i>Latest Visit Photos <span style="font-weight:normal; color:var(--text-muted); font-size:12px;">(visit #${latest.visitId} — ${formatDate(latest.visitDate)})</span></h6>`;
                    html += `<div style="display:flex; flex-wrap:wrap; gap:6px;">`;
                    poolPhotos.forEach(p => {
                        let url = p.visitPhotoUrl.startsWith('http') ? p.visitPhotoUrl : apiBase + p.visitPhotoUrl;
                        html += `<button type="button" class="ps-photo-thumb" data-src="${url}" data-label="${p.visitPhotoSpecies}" title="${p.visitPhotoSpecies}" style="padding:0; border:1px solid #ddd; border-radius:4px; background:none; cursor:pointer; line-height:0;">
                            <img src="${url}" alt="${p.visitPhotoSpecies}" style="width:80px; height:80px; object-fit:cover; border-radius:4px; display:block;">
                        </button>`;
                    });
                    html += `</div></div>`;
                }
            } catch(err) {}
        }

        // Local (unsaved) visits
        try {
            let localCounts = await getLocalVisitCount(poolId);
            if (localCounts.total > 0) {
                let label = localCounts.pending > 0
                    ? `${localCounts.total} local (${localCounts.pending} pending upload)`
                    : `${localCounts.total} local`;
                html += `<div class="summary-section">
                    <div style="display:flex; align-items:center; gap:6px; font-size:13px; color:#e65100;">
                        <i class="fa fa-inbox"></i> ${label}
                    </div>
                    <div id="local_visits_${poolId}" style="margin-top:4px;"></div>
                </div>`;
            }
        } catch(err) {}

        // Surveys (already fetched above for canSurvey check)
        try {
            if (surveyRows.length) {
                html += `<div class="summary-section"><h6>Surveys (${surveyRows.length})</h6>`;
                surveyRows.slice(0, 10).forEach(s => {
                    html += `<a href="survey_view.html?surveyId=${s.surveyId}" class="summary-list-item" style="text-decoration:none; color:inherit;">
                        <span>${formatDate(s.surveyDate)}</span>
                        <span>${s.surveyTypeName || ''}</span>
                        <span>${s.surveyUserLogin || ''}</span>
                    </a>`;
                });
                if (surveyRows.length > 10) {
                    html += `<div class="summary-list-item" style="color:var(--text-muted);">+${surveyRows.length - 10} more</div>`;
                }
                html += `</div>`;
            }
        } catch(err) {}

        summaryContainer.innerHTML = html;

        // Wire photo thumbnail clicks → lightbox
        summaryContainer.querySelectorAll('.ps-photo-thumb').forEach(el => {
            el.addEventListener('click', () => {
                openPhotoLightbox({ src: el.dataset.src, label: el.dataset.label });
            });
        });

        // Render local visit queue into its container (after innerHTML is set)
        let localContainer = document.getElementById(`local_visits_${poolId}`);
        if (localContainer) {
            let { renderVisitQueue } = await import('/survey/js/visit_queue_ui.js');
            await renderVisitQueue(localContainer, { poolId, showHeader: false, compact: true });
        }

    } catch(err) {
        summaryContainer.innerHTML = `<div style="padding:10px; color:var(--danger-color);">
            Error loading pool: ${err.message || 'Unknown error'}</div>`;
    }
}

// =============================================================================
// PARCEL / LANDOWNER INFO
// =============================================================================

/** Find parcel at lat/lng from cache, or fetch nearby parcels first */
async function renderParcelInfo(lat, lng) {
    // Try to find parcel in cache via point-in-polygon
    let parcel = findParcelAtPoint(lng, lat);

    // If not cached, fetch parcels near this pool and try again
    if (!parcel) {
        try {
            await prefetchParcelsNear(lat, lng);
            parcel = findParcelAtPoint(lng, lat);
        } catch (e) {}
    }

    if (!parcel) return '';

    let p = parcel.properties || {};
    let ownerName = [p.OWNER1, p.OWNER2].filter(Boolean).join(', ');
    let html = `<div class="summary-section" style="margin-top:8px; padding-top:8px; border-top:1px solid #eee;">
        <h6 style="font-size:13px; color:var(--text-secondary);"><i class="fa fa-home" style="margin-right:4px;"></i>Landowner</h6>
        <table class="summary-stats-table">`;
    if (ownerName) html += `<tr><td class="stat-label">Owner</td><td class="stat-value">${ownerName}</td></tr>`;
    if (p.E911ADDR) html += `<tr><td class="stat-label">Address</td><td class="stat-value">${p.E911ADDR}</td></tr>`;
    if (p.TNAME || p.TOWN) html += `<tr><td class="stat-label">Town</td><td class="stat-value">${p.TNAME || p.TOWN}</td></tr>`;
    if (p.ACRESGL) html += `<tr><td class="stat-label">Acres</td><td class="stat-value">${p.ACRESGL.toFixed(1)}</td></tr>`;
    html += `</table></div>`;
    return html;
}

/** Ray-casting point-in-polygon against all cached parcels */
function findParcelAtPoint(x, y) {
    let parcels = getCachedParcels();
    for (let feature of parcels) {
        if (pointInFeature(x, y, feature)) return feature;
    }
    return null;
}

function pointInFeature(x, y, feature) {
    let geom = feature.geometry;
    if (!geom) return false;
    if (geom.type === 'Polygon') {
        return pointInRings(x, y, geom.coordinates);
    } else if (geom.type === 'MultiPolygon') {
        for (let poly of geom.coordinates) {
            if (pointInRings(x, y, poly)) return true;
        }
    }
    return false;
}

function pointInRings(x, y, rings) {
    let ring = rings[0];
    if (!ring || ring.length < 3) return false;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        let xi = ring[i][0], yi = ring[i][1];
        let xj = ring[j][0], yj = ring[j][1];
        if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) {
            inside = !inside;
        }
    }
    return inside;
}
