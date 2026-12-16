/*
    filter_bar.js - Filter bar with token/chip pattern for VPAtlas

    Selected filters appear as removable tokens below the filter inputs.
    Town/county selectors support type-ahead filtering of the dropdown list
    and multi-select (each selection adds a token).

    Token pattern adapted from CSWG BeeWiki beewiki-filters.js.
*/
import { filters, putUserState, buildSearchTerm, DEFAULT_STATUSES, DATA_TYPES, activeUserFilter } from './url_state.js';
import { escapeHtml } from './utils.js';
import { fetchTowns, fetchCounties, fetchPools, fetchMappedPoolStats } from '/js/api.js';
import { getUser } from '/js/auth.js';
import { GPSMonitor } from '/survey/js/gps_monitor.js';
import { getPinnedPoolId, clearPin } from './pool_list.js';

// Re-render tokens whenever the pin changes. pool_list dispatches
// 'explore:pin-changed' on every pin mutation (user click, programmatic
// clear, etc.) — this keeps the "Find Pool <id>" chip in sync without
// pool_list having to know filter_bar exists.
document.addEventListener('explore:pin-changed', () => renderTokens());

var onFilterChange = null;
var onPoolZoom = null;      // see initFilterBar opts
var findPoolId = null;      // text → canonical pool ID, or null
var typeaheadTimer = null;
var allTowns = [];
var allCounties = [];

// "Near me" live tracking — single GPSMonitor instance, lifecycle tied to the
// near-me checkbox. Coordinates with the map's GPSMonitor via the shared
// BroadcastChannel, so only one tab actually calls watchPosition.
var nearMeGps = null;
const NEAR_ME_MOVE_THRESHOLD_M = 15;

function distMeters(a, b) {
    const R = 6371000;
    const toRad = (d) => d * Math.PI / 180;
    let dLat = toRad(b.lat - a.lat);
    let dLng = toRad(b.lng - a.lng);
    let s = Math.sin(dLat / 2) ** 2 +
            Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
}

// =============================================================================
// INIT
// =============================================================================
// opts.onPoolZoom(poolId) → boolean: select the pool and zoom the map to
// it without filtering anything out. Returns false when the pool has no
// marker on the map (hidden by other filters); the search then falls back
// to filtering to that pool.
// opts.findPoolId(text) → the canonical ID of the pool whose ID equals text
// (case-insensitive), or null.
export function initFilterBar(filterCallback, opts = {}) {
    onFilterChange = filterCallback;
    onPoolZoom = opts.onPoolZoom || null;
    findPoolId = opts.findPoolId || null;

    const container = document.getElementById('filter_container');
    if (!container) return;

    container.innerHTML = `
        <div id="filter-bar" class="filter-bar">
            <!-- Primary data-type buttons -->
            <div id="data-type-buttons" class="data-type-group"></div>

            <!-- Pool ID search -->
            <div style="position:relative; flex-shrink:1; min-width:0;">
                <input type="text" id="filter_pool_id"
                    placeholder="Pool..." autocomplete="off"
                    class="filter-input" style="width:100%; max-width:120px; padding-right:24px;">
                <button id="filter_pool_id_clear" class="input-clear-btn" style="display:none;">&times;</button>
                <div id="pool_id_suggestions" class="dropdown-suggestions"></div>
            </div>
            <label id="pool-zoom-toggle" class="data-type-btn" style="display:flex; align-items:center; gap:4px; cursor:pointer;"
                title="On: searching for a pool zooms the map to it and keeps nearby pools visible. Off: show only the matching pool(s).">
                <input type="checkbox" id="filter_pool_zoom_only" style="width:auto; margin:0; accent-color:var(--primary-color);">
                <span style="font-size:12px;">Zoom only</span>
            </label>

            <!-- Town type-ahead -->
            <div style="position:relative; flex-shrink:1; min-width:0;">
                <input type="text" id="filter_town"
                    placeholder="Town..." autocomplete="off"
                    class="filter-input" style="width:100%; max-width:110px;">
                <div id="town_suggestions" class="dropdown-suggestions"></div>
            </div>

            <!-- County type-ahead -->
            <div style="position:relative; flex-shrink:1; min-width:0;">
                <input type="text" id="filter_county"
                    placeholder="County..." autocomplete="off"
                    class="filter-input" style="width:100%; max-width:110px;">
                <div id="county_suggestions" class="dropdown-suggestions"></div>
            </div>

            <!-- Status dropdown — hidden, now controlled by map layer toggles -->
            <div id="status-filter" style="position:relative; display:none;">
                <label id="status-label" class="filter-dropdown-btn">
                    Status <i class="fa fa-caret-down"></i>
                </label>
                <div id="status-panel" class="dropdown-panel"></div>
            </div>

            <!-- Indicator Species toggle -->
            <label id="indicator-toggle" class="data-type-btn" style="display:flex; align-items:center; gap:4px; cursor:pointer;">
                <input type="checkbox" id="filter_indicator" style="width:auto; margin:0; accent-color:var(--primary-color);">
                <span style="font-size:12px;">Indicator Spp</span>
            </label>

            <!-- Near-me radius filter (uses GPS). Full-height stepper +/-
                 buttons step the radius by 0.5 km on each tap. -->
            <label id="near-me-toggle" class="data-type-btn near-me-stepper" title="Show only pools within a radius of your GPS location">
                <span class="near-me-checkbox">
                    <input type="checkbox" id="filter_near_me" style="width:auto; margin:0; accent-color:var(--primary-color);">
                    <span>Near me</span>
                </span>
                <button type="button" id="filter_near_me_minus" class="near-me-step" disabled aria-label="Decrease radius">&minus;</button>
                <span id="filter_near_me_value" class="near-me-value">5 km</span>
                <button type="button" id="filter_near_me_plus" class="near-me-step" disabled aria-label="Increase radius">+</button>
            </label>
        </div>

        <!-- Active filter tokens (rendered into row 3 if available, else here) -->
        <div id="filter-tokens" class="filter-tokens"></div>
    `;

    // Pool ID type-ahead
    setupPoolIdSearch();

    // Town type-ahead (multi-select)
    setupTypeAhead('filter_town', 'town_suggestions', () => allTowns, (name) => {
        if (!filters.townNames.includes(name)) {
            filters.townNames.push(name);
            putUserState(1, { townNames: filters.townNames });
            document.getElementById('filter_town').value = '';
            renderTokens();
            applyFilters();
        }
    });

    // County type-ahead (multi-select)
    setupTypeAhead('filter_county', 'county_suggestions', () => allCounties, (name) => {
        if (!filters.countyNames.includes(name)) {
            filters.countyNames.push(name);
            putUserState(1, { countyNames: filters.countyNames });
            document.getElementById('filter_county').value = '';
            renderTokens();
            applyFilters();
        }
    });

    // Data-type buttons (All, Visited, Monitored, Mine, Review)
    populateDataTypeButtons();

    // Status checkboxes
    populateStatusOptions();

    // Indicator species toggle
    let indicatorCb = document.getElementById('filter_indicator');
    if (indicatorCb) {
        indicatorCb.checked = !!filters.hasIndicator;
        indicatorCb.addEventListener('change', () => {
            filters.hasIndicator = indicatorCb.checked;
            putUserState(1, { hasIndicator: indicatorCb.checked });
            applyFilters();
        });
    }

    // Near-me radius toggle. Activating prompts the browser for GPS, captures
    // a one-shot fix as the filter origin, then triggers a refresh. The
    // +/- stepper buttons (0.5 km per tap) are enabled only while the toggle
    // is on.
    let nearCb = document.getElementById('filter_near_me');
    let nearMinus = document.getElementById('filter_near_me_minus');
    let nearPlus = document.getElementById('filter_near_me_plus');
    let nearValue = document.getElementById('filter_near_me_value');
    // Step size is value-dependent so the stepper feels responsive at small
    // radii and doesn't take 50 taps to get to 50 km:
    //   below  5 km → 0.5 km steps
    //    5–15 km    → 1 km steps
    //   above 15 km → 5 km steps
    // Asymmetric so a click at a boundary lands in the next band cleanly
    // (e.g. + at 5 km → 6 km; − at 5 km → 4.5 km).
    const NEAR_MIN_KM = 0.5;
    const NEAR_MAX_KM = 200;
    function nearStepUpSize(km) {
        if (km < 5) return 0.5;
        if (km < 15) return 1;
        return 5;
    }
    function nearStepDownSize(km) {
        if (km <= 5) return 0.5;
        if (km <= 15) return 1;
        return 5;
    }
    let pendingKm = filters.nearMeKm > 0 ? filters.nearMeKm : 5;

    function fmtKm(km) {
        let s = (Math.round(km * 10) / 10).toString();
        return `${s} km`;
    }
    function paintNear() {
        if (nearValue) nearValue.textContent = fmtKm(pendingKm);
        let on = !!nearCb.checked;
        if (nearMinus) nearMinus.disabled = !on || pendingKm <= NEAR_MIN_KM + 1e-6;
        if (nearPlus)  nearPlus.disabled  = !on || pendingKm >= NEAR_MAX_KM - 1e-6;
    }

    if (nearCb && nearMinus && nearPlus && nearValue) {
        nearCb.checked = !!(filters.nearMeKm > 0 && filters.nearMeOrigin);
        paintNear();

        // Start live GPS tracking. Resolves on the first fix; rejects on
        // permission denial or timeout. Subsequent fixes update the origin
        // in-place and re-apply filters when the user has moved past the
        // jitter threshold.
        function startNearMeTracking({ silent = false } = {}) {
            return new Promise((resolve, reject) => {
                if (nearMeGps) { resolve(); return; }
                nearMeGps = new GPSMonitor();
                let firstFix = true;
                let timeoutId = silent ? null : setTimeout(() => {
                    stopNearMeTracking();
                    reject(new Error('Timed out waiting for GPS fix.'));
                }, 20000);

                nearMeGps.on('position', (pos) => {
                    let newOrigin = { lat: pos.lat, lng: pos.lng };
                    if (firstFix) {
                        firstFix = false;
                        if (timeoutId) clearTimeout(timeoutId);
                        filters.nearMeOrigin = newOrigin;
                        filters.nearMeKm = pendingKm;
                        putUserState(1, { nearMeOrigin: filters.nearMeOrigin, nearMeKm: filters.nearMeKm });
                        renderTokens();
                        applyFilters();
                        resolve();
                        return;
                    }
                    if (!filters.nearMeOrigin) return;
                    if (distMeters(filters.nearMeOrigin, newOrigin) < NEAR_ME_MOVE_THRESHOLD_M) return;
                    filters.nearMeOrigin = newOrigin;
                    applyFilters();
                });
                nearMeGps.on('status', (s) => {
                    if (s.denied) {
                        if (timeoutId) clearTimeout(timeoutId);
                        stopNearMeTracking();
                        if (firstFix) reject(new Error('GPS permission denied.'));
                    }
                });
                nearMeGps.on('error', (err) => {
                    console.warn('Near-me GPS error:', err && err.message);
                    if (firstFix) {
                        if (timeoutId) clearTimeout(timeoutId);
                        stopNearMeTracking();
                        reject(new Error(err && err.message || 'GPS error'));
                    }
                });
                nearMeGps.start();
            });
        }

        function stopNearMeTracking() {
            if (nearMeGps) {
                try { nearMeGps.stop(); } catch (_) {}
                nearMeGps = null;
            }
        }

        nearCb.addEventListener('change', async () => {
            if (nearCb.checked) {
                if (!navigator.geolocation) {
                    alert('Geolocation is not available on this device.');
                    nearCb.checked = false;
                    paintNear();
                    return;
                }
                let labelEl = nearCb.parentElement.querySelector('span');
                let prevLabel = labelEl.textContent;
                labelEl.textContent = 'Locating…';
                nearCb.disabled = true;
                try {
                    await startNearMeTracking();
                } catch (err) {
                    console.warn('Near-me GPS failed:', err);
                    alert('Could not get your GPS location: ' + (err.message || err.code));
                    nearCb.checked = false;
                } finally {
                    labelEl.textContent = prevLabel;
                    nearCb.disabled = false;
                    paintNear();
                }
            } else {
                stopNearMeTracking();
                filters.nearMeKm = 0;
                filters.nearMeOrigin = null;
                putUserState(1, { nearMeKm: 0, nearMeOrigin: null });
                renderTokens();
                applyFilters();
                paintNear();
            }
        });

        // Auto-resume live tracking when near-me was persisted on from a
        // previous session. The map's GPS button is also auto-clicked from
        // index.html in that case; both GPSMonitor instances coordinate via
        // the shared BroadcastChannel, so only one watchPosition runs.
        if (nearCb.checked) {
            startNearMeTracking({ silent: true }).catch((err) => {
                console.warn('Near-me auto-resume failed:', err && err.message);
            });
        }

        // Stepper buttons: change radius live (no re-prompt for GPS). The
        // pendingKm value is what we'll use the next time the toggle activates.
        function step(direction) {
            return (e) => {
                // The stepper buttons live inside a <label>, so a click there
                // would normally toggle the checkbox. Stop that.
                e.preventDefault();
                e.stopPropagation();
                if (!nearCb.checked) return;
                let delta = direction > 0 ? nearStepUpSize(pendingKm) : -nearStepDownSize(pendingKm);
                pendingKm = Math.max(NEAR_MIN_KM, Math.min(NEAR_MAX_KM, pendingKm + delta));
                // Round to one decimal so floating-point noise doesn't bleed in.
                pendingKm = Math.round(pendingKm * 10) / 10;
                filters.nearMeKm = pendingKm;
                putUserState(1, { nearMeKm: pendingKm });
                paintNear();
                renderTokens();
                applyFilters();
            };
        }
        nearMinus.addEventListener('click', step(-1));
        nearPlus.addEventListener('click', step(+1));
    }

    // Load reference data
    loadTowns();
    loadCounties();

    // Close dropdowns on outside click
    document.addEventListener('click', (e) => {
        document.querySelectorAll('.dropdown-suggestions, .dropdown-panel').forEach(el => {
            if (!el.parentElement.contains(e.target)) el.style.display = 'none';
        });
    });

    // Listen for map boundary clicks to toggle filters
    document.addEventListener('map:town-click', (e) => {
        let name = e.detail.name;
        if (!name) return;
        // Toggle: if already filtered, remove; otherwise add
        if (filters.townNames.includes(name)) {
            filters.townNames = filters.townNames.filter(n => n !== name);
        } else {
            filters.townNames.push(name);
        }
        putUserState(1, { townNames: filters.townNames });
        renderTokens();
        applyFilters();
    });

    document.addEventListener('map:county-click', (e) => {
        let name = e.detail.name;
        if (!name) return;
        if (filters.countyNames.includes(name)) {
            filters.countyNames = filters.countyNames.filter(n => n !== name);
        } else {
            filters.countyNames.push(name);
        }
        putUserState(1, { countyNames: filters.countyNames });
        renderTokens();
        applyFilters();
    });

    // Render initial tokens from loaded filters. Also surface the input
    // clear-X when a persisted poolIdSearch is restored, so the user has
    // a one-tap way to remove it (without this the X stays hidden until
    // they type something into the input).
    if (filters.poolIdSearch) {
        document.getElementById('filter_pool_id').value = filters.poolIdSearch;
        document.getElementById('filter_pool_id_clear').style.display = 'block';
    }
    renderTokens();
}

// =============================================================================
// DATA-TYPE BUTTONS (All, Visited, Monitored, Mine, Review)
// =============================================================================
async function populateDataTypeButtons() {
    let container = document.getElementById('data-type-buttons');
    if (!container) return;

    let user = await getUser();
    let stats = null;
    try {
        let res = await fetchMappedPoolStats();
        if (res.rows && res.rows[0]) stats = res.rows[0];
    } catch(err) {}

    let buttonDefs = [
        { value: 'All',       label: 'All',       count: stats?.total,     show: true },
        // Visited/Monitored now handled by map layer control
        { value: 'Mine',      label: 'Mine',      count: null,             show: !!user },
        { value: 'Review',    label: 'Review',    count: null,             show: user && user.userrole === 'admin' },
    ];

    buttonDefs.forEach(def => {
        if (!def.show) return;
        let btn = document.createElement('button');
        btn.className = 'data-type-btn' + (filters.dataType === def.value ? ' active' : '');
        btn.dataset.value = def.value;
        let countStr = def.count != null ? ` (${Number(def.count).toLocaleString()})` : '';
        btn.textContent = def.label + countStr;
        btn.addEventListener('click', () => {
            filters.dataType = def.value;
            putUserState(1, { dataType: def.value });
            // Update active state
            container.querySelectorAll('.data-type-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            applyFilters();
        });
        container.appendChild(btn);
    });
}

// =============================================================================
// POOL ID SEARCH (type-ahead with ILIKE)
// =============================================================================
function setupPoolIdSearch() {
    let input = document.getElementById('filter_pool_id');
    let clearBtn = document.getElementById('filter_pool_id_clear');
    let sugBox = document.getElementById('pool_id_suggestions');

    input.addEventListener('input', () => {
        let val = input.value.trim();
        clearBtn.style.display = val ? 'block' : 'none';
        clearTimeout(typeaheadTimer);
        if (val.length >= 2) {
            typeaheadTimer = setTimeout(() => fetchPoolSuggestions(val, sugBox), 300);
        } else {
            sugBox.style.display = 'none';
        }
    });

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            sugBox.style.display = 'none';
            // Zoom-only mode: an exact pool ID zooms to that pool. Anything
            // else (a partial ID) filters, as before.
            if (zoomToPoolOnly(input.value.trim())) return;
            // Free-text submit → substring match (poolIdExact: false).
            // The user picks exact-match by clicking a suggestion from the
            // dropdown; typing-then-Enter intentionally widens.
            filters.poolIdSearch = input.value.trim();
            filters.poolIdExact = false;
            putUserState(1, { poolIdSearch: filters.poolIdSearch, poolIdExact: false });
            renderTokens();
            applyFilters();
        }
    });

    clearBtn.addEventListener('click', () => {
        input.value = '';
        clearBtn.style.display = 'none';
        sugBox.style.display = 'none';
        filters.poolIdSearch = '';
        filters.poolIdExact = false;
        putUserState(1, { poolIdSearch: '', poolIdExact: false });
        renderTokens();
        // Don't re-fit the map after clearing a pool ID — the user usually
        // wants to keep looking at the same area, not jump to bounds of all
        // pools again.
        applyFilters({ noZoom: true });
    });

    let zoomOnlyCb = document.getElementById('filter_pool_zoom_only');
    if (zoomOnlyCb) {
        zoomOnlyCb.checked = filters.poolIdZoomOnly !== false;
        zoomOnlyCb.addEventListener('change', () => {
            filters.poolIdZoomOnly = zoomOnlyCb.checked;
            putUserState(1, { poolIdZoomOnly: filters.poolIdZoomOnly });
        });
    }
}

// "Zoom only" pool search (K. Tolan request, 2026-09-24 #6): select the pool
// and zoom the map to it, leaving surrounding pools visible, instead of
// filtering everything else out. Returns true when it handled the search.
// Any pool-ID filter left over from an earlier search is cleared first, and
// the zoom waits for that re-render so the pool's marker exists.
function zoomToPoolOnly(text) {
    if (!text || filters.poolIdZoomOnly === false || !onPoolZoom || !findPoolId) return false;
    let poolId = findPoolId(text);
    if (!poolId) return false;          // not an exact pool ID → caller filters
    if (filters.poolIdSearch) {
        filters.poolIdSearch = '';
        filters.poolIdExact = false;
        putUserState(1, { poolIdSearch: '', poolIdExact: false });
        renderTokens();
        let fallback = () => { if (!onPoolZoom(poolId)) filterToPool(poolId); };
        applyFilters({ noZoom: true, afterRender: fallback });
        return true;
    }
    return onPoolZoom(poolId);
}

function filterToPool(poolId) {
    filters.poolIdSearch = poolId;
    filters.poolIdExact = true;
    putUserState(1, { poolIdSearch: poolId, poolIdExact: true });
    renderTokens();
    applyFilters();
}

async function fetchPoolSuggestions(text, sugBox) {
    try {
        let data = await fetchPools(`mappedPoolId|ILIKE=%${text}%&limit=15`);
        let rows = data.rows || [];
        if (!rows.length) {
            sugBox.innerHTML = '<div class="suggestion-empty">No matches</div>';
            sugBox.style.display = 'block';
            return;
        }
        let seen = new Set();
        let html = '';
        rows.forEach(row => {
            let id = row.poolId || row.mappedPoolId || '';
            let town = row.townName || '';
            if (id && !seen.has(id)) {
                seen.add(id);
                html += `<div class="suggestion-item" data-value="${id}">
                    <strong>${id}</strong> <span style="color:#888; font-size:12px;">${town}</span>
                </div>`;
            }
        });
        sugBox.innerHTML = html;
        sugBox.style.display = 'block';
        sugBox.querySelectorAll('.suggestion-item').forEach(item => {
            item.addEventListener('click', () => {
                let val = item.dataset.value;
                document.getElementById('filter_pool_id').value = val;
                document.getElementById('filter_pool_id_clear').style.display = 'block';
                sugBox.style.display = 'none';
                if (zoomToPoolOnly(val)) return;
                // Picking a specific pool from the suggestion list → exact
                // match. Otherwise a chosen "SDF123" would also leave
                // SDF1234, SDF1235, etc. on the map/list because the
                // downstream filter does substring containment.
                filters.poolIdSearch = val;
                filters.poolIdExact = true;
                putUserState(1, { poolIdSearch: val, poolIdExact: true });
                renderTokens();
                applyFilters();
            });
        });
    } catch(err) {
        sugBox.style.display = 'none';
    }
}

// =============================================================================
// GENERIC TYPE-AHEAD (for town/county multi-select)
// =============================================================================
function setupTypeAhead(inputId, sugBoxId, getListFn, onSelectFn) {
    let input = document.getElementById(inputId);
    let sugBox = document.getElementById(sugBoxId);

    function setHighlighted(idx) {
        let items = sugBox.querySelectorAll('.suggestion-item');
        if (!items.length) return;
        if (idx < 0) idx = items.length - 1;
        if (idx >= items.length) idx = 0;
        items.forEach((it, i) => it.classList.toggle('highlighted', i === idx));
        // Scroll the highlighted item into view if it's outside the visible area
        let active = items[idx];
        if (active) active.scrollIntoView({ block: 'nearest' });
    }

    function getHighlightedIdx() {
        let items = [...sugBox.querySelectorAll('.suggestion-item')];
        return items.findIndex(it => it.classList.contains('highlighted'));
    }

    input.addEventListener('input', () => {
        let val = input.value.trim().toLowerCase();
        if (val.length < 1) { sugBox.style.display = 'none'; return; }
        let list = getListFn();
        let matches = list.filter(name => name.toLowerCase().includes(val)).slice(0, 15);
        if (!matches.length) {
            sugBox.innerHTML = '<div class="suggestion-empty">No matches</div>';
            sugBox.style.display = 'block';
            return;
        }
        sugBox.innerHTML = matches.map(name =>
            `<div class="suggestion-item" data-value="${name}">${name}</div>`
        ).join('');
        sugBox.style.display = 'block';
        sugBox.querySelectorAll('.suggestion-item').forEach(item => {
            item.addEventListener('click', () => {
                sugBox.style.display = 'none';
                onSelectFn(item.dataset.value);
            });
            // Mouse hover updates the highlight for visual consistency
            item.addEventListener('mouseenter', () => {
                sugBox.querySelectorAll('.suggestion-item').forEach(i => i.classList.remove('highlighted'));
                item.classList.add('highlighted');
            });
        });
    });

    input.addEventListener('keydown', (e) => {
        let visible = sugBox.style.display === 'block';
        if (e.key === 'ArrowDown') {
            if (!visible) return;
            e.preventDefault();
            setHighlighted(getHighlightedIdx() + 1);
        } else if (e.key === 'ArrowUp') {
            if (!visible) return;
            e.preventDefault();
            setHighlighted(getHighlightedIdx() - 1);
        } else if (e.key === 'Escape') {
            sugBox.style.display = 'none';
        } else if (e.key === 'Enter') {
            e.preventDefault();
            let items = sugBox.querySelectorAll('.suggestion-item');
            if (!items.length) return;
            let idx = getHighlightedIdx();
            let target = idx >= 0 ? items[idx] : items[0];
            sugBox.style.display = 'none';
            onSelectFn(target.dataset.value);
        }
    });

    input.addEventListener('focus', () => {
        if (input.value.trim().length >= 1) input.dispatchEvent(new Event('input'));
    });
}

// =============================================================================
// STATUS CHECKBOXES
// =============================================================================
function populateStatusOptions() {
    let panel = document.getElementById('status-panel');
    let allStatuses = ['Potential', 'Probable', 'Confirmed', 'Duplicate', 'Eliminated'];

    allStatuses.forEach(status => {
        let label = document.createElement('label');
        label.className = 'dropdown-check-label';
        let cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.name = 'pool_status';
        cb.value = status;
        cb.checked = filters.poolStatuses.includes(status);
        cb.addEventListener('change', () => {
            filters.poolStatuses = Array.from(
                document.querySelectorAll('input[name="pool_status"]:checked')
            ).map(c => c.value);
            putUserState(1, { poolStatuses: filters.poolStatuses });
            renderTokens();
            applyFilters();
        });
        label.appendChild(cb);
        label.appendChild(document.createTextNode(' ' + status));
        panel.appendChild(label);
    });

    // Quick-select buttons
    let btnDiv = document.createElement('div');
    btnDiv.className = 'dropdown-quick-btns';
    ['All', 'Default'].forEach(btnLabel => {
        let btn = document.createElement('button');
        btn.textContent = btnLabel;
        btn.className = 'dropdown-quick-btn';
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            let targets = btnLabel === 'All' ? allStatuses : DEFAULT_STATUSES;
            document.querySelectorAll('input[name="pool_status"]').forEach(cb => {
                cb.checked = targets.includes(cb.value);
            });
            filters.poolStatuses = [...targets];
            putUserState(1, { poolStatuses: filters.poolStatuses });
            renderTokens();
            applyFilters();
        });
        btnDiv.appendChild(btn);
    });
    panel.appendChild(btnDiv);

    // Toggle panel
    document.getElementById('status-filter').addEventListener('click', (e) => {
        e.stopPropagation();
        let isOpen = panel.style.display === 'block';
        document.querySelectorAll('.dropdown-panel').forEach(p => p.style.display = 'none');
        panel.style.display = isOpen ? 'none' : 'block';
    });
}

// =============================================================================
// LOAD REFERENCE DATA
// =============================================================================
async function loadTowns() {
    try {
        let data = await fetchTowns();
        allTowns = (data.rows || []).map(r => r.townName || r.town_name || r.name).filter(Boolean).sort();
    } catch(err) { console.warn('filter_bar.js: towns load failed', err); }
}

async function loadCounties() {
    try {
        let data = await fetchCounties();
        allCounties = (data.rows || []).map(r => r.countyName || r.county_name || r.name).filter(Boolean).sort();
    } catch(err) { console.warn('filter_bar.js: counties load failed', err); }
}

// =============================================================================
// RENDER FILTER TOKENS
// =============================================================================
function renderTokens() {
    // Prefer the shared row-3 container if the explore page provides it
    let container = document.getElementById('filter_tokens_row') || document.getElementById('filter-tokens');
    if (!container) return;

    let tokens = [];

    if (filters.poolIdSearch) {
        tokens.push({ key: 'poolIdSearch', label: 'Pool', value: filters.poolIdSearch });
    }
    filters.townNames.forEach(name => {
        tokens.push({ key: 'townName', value: name, label: 'Town' });
    });
    filters.countyNames.forEach(name => {
        tokens.push({ key: 'countyName', value: name, label: 'County' });
    });
    if (filters.nearMeKm > 0 && filters.nearMeOrigin) {
        tokens.push({ key: 'nearMe', value: `${filters.nearMeKm} km`, label: 'Near me' });
    }
    // Admin "Filter by user" (explore menu) — empty unless enabled for an admin.
    if (activeUserFilter()) {
        tokens.push({ key: 'userName', value: activeUserFilter(), label: 'User' });
    }
    // Pinned-for-PoolFinder chip — separate from the map halo / hamburger
    // shortcut, so the user has an obvious one-tap way to clear it from
    // the same row as the rest of the active filter chips.
    let pinned = getPinnedPoolId();
    if (pinned) {
        tokens.push({ key: 'pinnedPool', value: pinned, label: 'Find Pool' });
    }
    // Status chips now driven by map layer control, not shown here

    if (!tokens.length) {
        container.innerHTML = '';
        return;
    }

    let html = tokens.map(t => {
        let removeData = t.key === 'townName' ? `data-remove-town="${t.value}"`
            : t.key === 'countyName' ? `data-remove-county="${t.value}"`
            : t.key === 'poolStatus' ? `data-remove-status="${t.value}"`
            : `data-remove-key="${t.key}"`;
        return `<span class="filter-token"><span class="filter-token-label">${t.label}: <strong>${escapeHtml(t.value)}</strong></span><button class="filter-token-remove" ${removeData} title="Remove">&times;</button></span>`;
    }).join('');

    // Clear all button if multiple tokens
    if (tokens.length > 1) {
        html += `<button class="filter-token-clear-all" id="clear_all_filters">Clear All</button>`;
    }

    container.innerHTML = html;

    // Wire remove handlers
    container.querySelectorAll('.filter-token-remove').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            let noZoom = false;
            if (btn.dataset.removeTown) {
                filters.townNames = filters.townNames.filter(n => n !== btn.dataset.removeTown);
                putUserState(1, { townNames: filters.townNames });
            } else if (btn.dataset.removeCounty) {
                filters.countyNames = filters.countyNames.filter(n => n !== btn.dataset.removeCounty);
                putUserState(1, { countyNames: filters.countyNames });
            } else if (btn.dataset.removeKey === 'poolIdSearch') {
                filters.poolIdSearch = '';
                filters.poolIdExact = false;
                document.getElementById('filter_pool_id').value = '';
                document.getElementById('filter_pool_id_clear').style.display = 'none';
                putUserState(1, { poolIdSearch: '', poolIdExact: false });
                // Clearing pool ID shouldn't yank the map back to all-pool
                // bounds — same rationale as the input X handler.
                noZoom = true;
            } else if (btn.dataset.removeStatus) {
                filters.poolStatuses = filters.poolStatuses.filter(s => s !== btn.dataset.removeStatus);
                document.querySelectorAll('input[name="pool_status"]').forEach(cb => {
                    cb.checked = filters.poolStatuses.includes(cb.value);
                });
                putUserState(1, { poolStatuses: filters.poolStatuses });
            } else if (btn.dataset.removeKey === 'nearMe') {
                filters.nearMeKm = 0;
                filters.nearMeOrigin = null;
                let cb = document.getElementById('filter_near_me');
                if (cb) {
                    cb.checked = false;
                    // Refresh stepper button enable state via change-event flow.
                    cb.dispatchEvent(new Event('change'));
                }
                putUserState(1, { nearMeKm: 0, nearMeOrigin: null });
            } else if (btn.dataset.removeKey === 'userName') {
                putUserState(1, { userName: '' });
            } else if (btn.dataset.removeKey === 'pinnedPool') {
                // pool_list owns the pin state; clearPin() handles state +
                // row UI + onPinDeselect callback (which clears the map
                // halo) + persistence. It also dispatches
                // 'explore:pin-changed' which re-runs renderTokens() —
                // skip the bottom of this handler to avoid a double render.
                clearPin();
                applyFilters();
                return;
            }
            renderTokens();
            applyFilters({ noZoom });
        });
    });

    let clearAll = document.getElementById('clear_all_filters');
    if (clearAll) {
        clearAll.addEventListener('click', () => {
            filters.poolIdSearch = '';
            filters.poolIdExact = false;
            filters.townNames = [];
            filters.countyNames = [];
            filters.userName = '';
            filters.poolStatuses = [...DEFAULT_STATUSES];
            document.getElementById('filter_pool_id').value = '';
            document.getElementById('filter_pool_id_clear').style.display = 'none';
            document.querySelectorAll('input[name="pool_status"]').forEach(cb => {
                cb.checked = DEFAULT_STATUSES.includes(cb.value);
            });
            putUserState(1, {});
            renderTokens();
            applyFilters();
        });
    }
}

// Admin "Filter by user" from the explore menu. '' clears it.
export function setUserFilter(name) {
    putUserState(1, { userName: String(name || '').trim() });
    renderTokens();
    applyFilters();
}

// =============================================================================
// APPLY
// =============================================================================
function applyFilters(opts) {
    if (onFilterChange) onFilterChange(filters, opts || {});
}
