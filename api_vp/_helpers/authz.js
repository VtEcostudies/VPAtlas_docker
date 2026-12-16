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

// Sends 401/403 and returns null unless the caller is an admin.
function requireAdmin(req, res, what = 'do that') {
    const c = caller(req);
    if (!c) { res.status(401).json({ name: 'UnauthorizedError', message: `Sign in to ${what}.` }); return null; }
    if (!c.isAdmin) { res.status(403).json({ name: 'ForbiddenError', message: `Only admins can ${what}.` }); return null; }
    return c;
}

// Route middleware form of requireAdmin. Put it before any multer
// middleware so a refused upload never reaches the disk.
function adminOnly(what) {
    return (req, res, next) => { if (requireAdmin(req, res, what)) next(); };
}

// Case-insensitive string equality, ignoring blanks.
function sameName(a, b) {
    return !!(a && b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase());
}

module.exports = { caller, requireAdmin, adminOnly, sameName };
