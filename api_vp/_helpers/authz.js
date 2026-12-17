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
const { LANDOWNER_KEYS } = require('./scrub');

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

// Removes landowner fields from one record, and from records nested in it
// (GET /pools/visit/:id nests {both: {mapped, visit}}), each judged on its
// own owner fields. A joined visit+pool record is judged per part.
function scrubLandownerObject(o, c) {
    if (Array.isArray(o)) { o.forEach(x => scrubLandownerObject(x, c)); return; }
    if (!ownsVisit(o, c)) VISIT_LANDOWNER_KEYS.forEach(k => { delete o[k]; });
    if (!ownsPool(o, c)) MAPPED_LANDOWNER_KEYS.forEach(k => { delete o[k]; });
    for (const v of Object.values(o)) if (v && typeof v === 'object') scrubLandownerObject(v, c);
}

// Landowner contact details on the public JSON routes. Admins see them all;
// whoever entered a visit (or mapped a pool) sees that record's; everyone
// else gets them removed. Accepts a pg result ({rows}), an array, or a
// single row, and edits the rows in place.
async function scrubLandownerForCaller(req, items) {
    const c = await optionalCaller(req);
    if (c && c.isAdmin) return items;
    const rows = Array.isArray(items) ? items
        : (items && Array.isArray(items.rows)) ? items.rows
        : (items && typeof items === 'object') ? [items] : [];
    rows.forEach(r => { if (r && typeof r === 'object') scrubLandownerObject(r, c); });
    return items;
}

module.exports = { caller, optionalCaller, requireAdmin, adminOnly, sameName, ownsVisit, ownsPool, scrubLandownerForCaller };
