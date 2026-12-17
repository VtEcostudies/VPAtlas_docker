/*
  authz.js — who is calling, and are they allowed.

  express-jwt leaves the decoded token on req.user ({ sub, role, iat });
  jwt.js's isRevoked puts the caller's current vpuser row on req.dbUser.
  Roles come from req.dbUser, i.e. the database now, so an admin who has
  been demoted loses admin rights immediately rather than when their
  token expires.

  Only meaningful on routes that are NOT in jwt.js's public list: on the
  public GET routes express-jwt doesn't run and both are undefined.
*/

const jsonwebtoken = require('jsonwebtoken');
const config = require('../config');
const userService = require('../users/vpUser.service.pg');
const { LANDOWNER_KEYS, looksLikeEmail, redactEmbeddedEmails } = require('./scrub');
const { observerId } = require('./survey_public');
const db = require('./db_postgres');

function caller(req) {
    const u = req.dbUser;
    if (!u || u.id == null) return null;
    return {
        id: Number(u.id),
        username: u.username || null,
        email: u.email || null,
        isAdmin: u.userrole === 'admin',
    };
}

// The caller on a PUBLIC route, where express-jwt doesn't run: the app
// sends its token on every GET, so if one comes and verifies, look the user
// up the same way jwt.js does. No token, a bad one, or an unknown user →
// null (an anonymous caller), never an error: these routes stay public.
async function optionalCaller(req) {
    if (req.dbUser) return caller(req);
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
    if (!m || config.disableLogins) return null;
    try {
        const p = jsonwebtoken.verify(m[1], config.secret, { algorithms: ['HS256'] });
        if (!p || !p.sub) return null;
        req.dbUser = await userService.getById(p.sub);
        return caller(req);
    } catch (e) {
        return null;
    }
}

// Sends 401/403 and returns null unless the caller is an admin.
function requireAdmin(req, res, what = 'do that') {
    const c = caller(req);
    if (!c) { res.status(401).json({ name: 'UnauthorizedError', message: `Sign in to ${what}.` }); return null; }
    if (!c.isAdmin) { res.status(403).json({ name: 'ForbiddenError', message: `Only admins can ${what}.` }); return null; }
    return c;
}

// Route middleware form of requireAdmin. Put it before any multer
// middleware so a refused upload never reaches the disk.
// Works on public GET routes too: optionalCaller verifies the token there,
// since express-jwt didn't.
function adminOnly(what) {
    return async (req, res, next) => {
        await optionalCaller(req);
        if (requireAdmin(req, res, what)) next();
    };
}

// Case-insensitive string equality, ignoring blanks.
function sameName(a, b) {
    return !!(a && b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase());
}

// The person who submitted or observed a visit. Ids first; usernames for
// legacy rows written before visits carried user ids.
function ownsVisit(row, c) {
    return !!(row && c) && (row.visitUserId === c.id || row.visitObserverUserId === c.id
        || sameName(row.visitUserName, c.username) || sameName(row.visitObserverUserName, c.username));
}

// The person who mapped a pool.
function ownsPool(row, c) {
    return !!(row && c) && (row.mappedUserId === c.id || sameName(row.mappedByUser, c.username));
}

const VISIT_LANDOWNER_KEYS = LANDOWNER_KEYS.filter(k => k.startsWith('visit'));
const MAPPED_LANDOWNER_KEYS = LANDOWNER_KEYS.filter(k => k.startsWith('mapped'));

// The person who submitted a survey -- the same test canEditSurvey uses,
// plus the username, for rows that carry only that.
function ownsSurvey(row, c) {
    return !!(row && c) && (row.surveyUserId === c.id || sameName(row.surveyUserEmail, c.email)
        || sameName(row.surveyUserName, c.username) || sameName(row.surveyUserLogin, c.username));
}

// A value that is the caller's own username or email address.
function isOwnValue(v, c) {
    return !!c && (sameName(v, c.username) || sameName(v, c.email));
}

// Which record a field belongs to, by its name. Joined rows (/pools, /review)
// carry several records' fields side by side; each part is judged on its own.
// Review fields are only ever an admin's.
function partOf(key) {
    for (const p of ['visit', 'mapped', 'survey', 'review']) if (key.startsWith(p)) return p;
    return null;
}

/*
  Edits one record in place for a non-admin caller.
  - Landowner contact details: removed unless the caller entered the
    visit / mapped the pool.
  - Email addresses: a field whose value is an email is removed, and emails
    inside text are replaced with "[email redacted]". Some accounts use an
    email address as their username, and VPMon observers are recorded by
    email. A VPMon observer's email is replaced by the id the VPMon download
    uses (their user id, or an anonymous key), so pages can still tell
    observers apart.
  Kept as stored: the caller's own username / email wherever it appears
  (Explore's "Mine" matches old records by name), and every field of a
  record the caller entered, so their edit forms load and save it intact.
  Ownership passes down to nested values: a survey's observer slots
  (surveyAmphibJson, amphib[]) belong to the survey, and /pools/visit/:id's
  {both: {mapped, visit}} parts are judged on their own fields.
*/
function scrubPrivateObject(o, c, ctx, inherited) {
    const own = {
        visit:  !!(inherited && inherited.visit)  || ownsVisit(o, c),
        mapped: !!(inherited && inherited.mapped) || ownsPool(o, c),
        survey: !!(inherited && inherited.survey) || ownsSurvey(o, c),
        review: false,
    };
    if (!own.visit) VISIT_LANDOWNER_KEYS.forEach(k => { delete o[k]; });
    if (!own.mapped) MAPPED_LANDOWNER_KEYS.forEach(k => { delete o[k]; });
    const anyOwn = own.visit || own.mapped || own.survey;
    const scrubString = x => (typeof x === 'string' && x.includes('@') ? redactEmbeddedEmails(x) : x);

    for (const k of Object.keys(o)) {
        const part = partOf(k);
        const kept = part ? own[part] : anyOwn;
        const v = o[k];
        if (Array.isArray(v)) {
            const arr = kept ? v : v.filter(x => !(looksLikeEmail(x) && !isOwnValue(x, c))).map(scrubString);
            arr.forEach(x => { if (x && typeof x === 'object') scrubPrivateObject(x, c, ctx, own); });
            o[k] = arr;
        } else if (v && typeof v === 'object') {
            scrubPrivateObject(v, c, ctx, own);
        } else if (!kept && typeof v === 'string' && v.includes('@')) {
            if (looksLikeEmail(v)) {
                if (isOwnValue(v, c)) continue;
                if (k === 'surveyAmphibObsEmail' && o.surveyAmphibObsId == null) {
                    o.surveyAmphibObsId = observerId(v, ctx.observerIds || new Map());
                }
                delete o[k];
            } else {
                const r = redactEmbeddedEmails(v);
                if (r !== v) o[k] = r;
            }
        }
    }
}

// VPMon observer email -> user id, loaded only for responses with surveys.
async function observerIdMap() {
    const res = await db.query(`SELECT id, LOWER(email) AS email FROM vpuser WHERE email IS NOT NULL`);
    return new Map(res.rows.map(r => [r.email, r.id]));
}

// Private values on the public JSON routes: landowner contact details and
// email addresses (see scrubPrivateObject). Admins see everything. Accepts a
// pg result ({rows}), an array, or a single row, and edits the rows in place.
async function scrubPrivateForCaller(req, items) {
    const c = await optionalCaller(req);
    if (c && c.isAdmin) return items;
    const rows = Array.isArray(items) ? items
        : (items && Array.isArray(items.rows)) ? items.rows
        : (items && typeof items === 'object') ? [items] : [];
    const ctx = {};
    if (rows.some(r => r && (r.surveyAmphibJson || r.amphib))) ctx.observerIds = await observerIdMap();
    rows.forEach(r => { if (r && typeof r === 'object') scrubPrivateObject(r, c, ctx); });
    return items;
}

module.exports = { caller, optionalCaller, requireAdmin, adminOnly, sameName, ownsVisit, ownsPool, ownsSurvey, scrubPrivateForCaller };
