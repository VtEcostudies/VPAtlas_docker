/*
  survey_public.js — shape VPMon survey records for public download
  (GET /survey/csv and GET /survey/geojson).

  Two jobs, both requested by VPMon data users (K. Tolan):

  1. Observer emails → identifiers (2026-01-07 request #2).
     Each observer slot in surveyAmphibJson carries surveyAmphibObsEmail.
     It is replaced, in the same position, by surveyAmphibObsId:
       - the observer's VPAtlas user id when the email belongs to a
         registered user;
       - otherwise a stable anonymous key, 'anon-' + the first 10 hex chars
         of HMAC-SHA256(apiSecret, lower-cased email).
     The same person gets the same id in every row of every download, so
     analysts can still group by observer. The anonymous key cannot be
     turned back into an email without the server secret (a plain hash
     could be, by hashing a list of candidate addresses). If apiSecret is
     ever rotated, the anonymous keys change with it.

  2. Egg-mass NA (2026-09-24 request #7).
     Survey123's form writes 0 into every egg-mass count, including the
     observer-2 slot on single-observer surveys. A slot with no observer
     (no email, no user id), no start/stop times and nothing but 0 or blank
     counts is empty: its counts are exported as null (NA). Zeros inside a
     real observer's record are left alone: there they may be real zeros,
     and the source data can't tell them apart from untouched defaults.

  scrubEmails() runs afterwards as a backstop for every other field
  (surveyUserEmail, landowner emails, usernames that are email addresses,
  emails typed into notes).
*/
const crypto = require('crypto');
const config = require('../config');
const { scrubEmails } = require('./scrub');

const COUNT_KEYS = [
    'surveyAmphibEdgeWOFR', 'surveyAmphibEdgeSPSA', 'surveyAmphibEdgeJESA', 'surveyAmphibEdgeBLSA',
    'surveyAmphibInteriorWOFR', 'surveyAmphibInteriorSPSA', 'surveyAmphibInteriorJESA', 'surveyAmphibInteriorBLSA',
];
const TIME_KEYS = [
    'surveyAmphibEdgeStart', 'surveyAmphibEdgeStop',
    'surveyAmphibInteriorStart', 'surveyAmphibInteriorStop',
];

// Survey123 sends an empty email as null, '' or the literal string 'null'.
function cleanEmail(e) {
    if (typeof e !== 'string') return null;
    const t = e.trim();
    return (t === '' || t.toLowerCase() === 'null') ? null : t;
}

const isBlank = v => v === null || v === undefined || v === '';

function isEmptySlot(slot) {
    return !cleanEmail(slot.surveyAmphibObsEmail)
        && !slot.surveyAmphibObsId
        && TIME_KEYS.every(k => isBlank(slot[k]))
        && COUNT_KEYS.every(k => isBlank(slot[k]) || Number(slot[k]) === 0);
}

function anonKey(email) {
    return 'anon-' + crypto.createHmac('sha256', String(config.secret))
        .update(email.toLowerCase()).digest('hex').slice(0, 10);
}

// userIdByEmail: Map of lower-cased email → vpuser.id
function observerId(email, userIdByEmail) {
    const e = cleanEmail(email);
    if (!e) return null;
    return userIdByEmail.get(e.toLowerCase()) ?? anonKey(e);
}

// Rebuild one observer slot: email → id in the same key position (keeps the
// CSV column order stable), counts → null when the slot is empty.
function publicSlot(slot, userIdByEmail) {
    if (!slot || typeof slot !== 'object') return slot;
    const empty = isEmptySlot(slot);
    const out = {};
    let placedId = false;
    for (const [k, v] of Object.entries(slot)) {
        if (k === 'surveyAmphibObsEmail') {
            out.surveyAmphibObsId = slot.surveyAmphibObsId ?? observerId(v, userIdByEmail);
            placedId = true;
        } else if (k === 'surveyAmphibObsId') {
            if (!placedId) { out.surveyAmphibObsId = v; placedId = true; }
        } else {
            out[k] = (empty && COUNT_KEYS.includes(k)) ? null : v;
        }
    }
    if (!placedId) out.surveyAmphibObsId = null;
    return out;
}

// Mutates and returns one survey record (a CSV row, or a GeoJSON feature's
// properties).
function publicSurvey(rec, userIdByEmail) {
    if (!rec || typeof rec !== 'object') return rec;
    let aj = rec.surveyAmphibJson;
    if (typeof aj === 'string') { try { aj = JSON.parse(aj); } catch (e) { aj = null; } }
    if (aj && typeof aj === 'object') {
        const out = {};
        for (const [slotKey, slot] of Object.entries(aj)) out[slotKey] = publicSlot(slot, userIdByEmail);
        rec.surveyAmphibJson = out;
    }
    return scrubEmails(rec);
}

module.exports = { publicSurvey, isEmptySlot, anonKey, observerId };
