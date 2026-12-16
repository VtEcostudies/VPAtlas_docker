/*
  vpSurvey.authz.js — who may edit a Monitoring Survey. Shared by
  PUT /survey/:id and PUT /survey/field/:id.

  The survey's owner (its submitting user, matched by account id or
  account email: the same rule as the survey page's Edit button) or an
  admin. The app only offers Edit to the owner; admins pass here so the
  API never refuses them something the database lets them do anyway.
*/
const service = require('./vpSurvey.service');
const { caller, sameName } = require('../_helpers/authz');

// Sends 401/403/404 and resolves false when the caller may not edit.
async function canEditSurvey(req, res) {
    const c = caller(req);
    if (!c) { res.status(401).json({ name: 'UnauthorizedError', message: 'Sign in to edit a survey.' }); return false; }
    const row = await service.getOwner(parseInt(req.params.id));
    if (!row) { res.sendStatus(404); return false; }
    if (c.isAdmin || row.surveyUserId === c.id || sameName(row.surveyUserEmail, c.email)) return true;
    res.status(403).json({ name: 'ForbiddenError', message: 'You can only edit surveys you submitted.' });
    return false;
}

module.exports = { canEditSurvey };
