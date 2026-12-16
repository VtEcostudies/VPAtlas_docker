/*
  /mydata — the signed-in user's own records ("Download My Data" in the
  explore menu). Not in jwt.js's public list, so every request needs a
  valid token. express-jwt leaves the token payload on req.user; jwt.js's
  isRevoked puts the caller's vpuser row on req.dbUser. There is no way
  to ask for someone else's data: the user is always the token's own.

  GET /mydata/summary  → { mapped, visits, surveys, photos } counts
  GET /mydata/zip      → vpatlas_<username>_<YYYYMMDD>.zip of CSVs + README
*/
const express = require('express');
const router = express.Router();
const convert = require('json-2-csv');
const service = require('./vpMyData.service');
const { zipBuffer } = require('../_helpers/zip');

router.get('/summary', getSummary);
router.get('/zip', getZip);

module.exports = router;

// The caller's vpuser row, or null (and a 401 sent).
function requireUser(req, res) {
    const u = req.dbUser;
    if (u && u.id != null && req.user && String(req.user.sub) === String(u.id)) return u;
    res.status(401).json({ message: 'Sign in to download your data.' });
    return null;
}

// Public base URL of this API, for absolute photo links. nginx terminates
// TLS in front of us, so trust its forwarded proto/host when present.
function baseUrl(req) {
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
    return `${proto}://${host}`;
}

function stamp(d = new Date()) {
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

async function getSummary(req, res, next) {
    const me = requireUser(req, res);
    if (!me) return;
    try {
        res.json(await service.getSummary(me));
    } catch (err) { next(err); }
}

const FILES = [
    { key: 'mapped',  name: 'pools_mapped.csv',       what: 'pools you mapped' },
    { key: 'visits',  name: 'atlas_visits.csv',       what: 'Atlas Visits you submitted' },
    { key: 'surveys', name: 'monitoring_surveys.csv', what: 'Monitoring Surveys you submitted or were an observer on' },
    { key: 'photos',  name: 'photos.csv',             what: 'links to the photos on those visits and surveys' },
];

function readme(user, data, when) {
    const who = user.handle || user.username;
    const lines = [
        'VPAtlas: your data',
        '==================',
        '',
        `Account: ${who}`,
        `Downloaded: ${when.toISOString()}`,
        '',
        'Files:',
        ...FILES.map(f => data[f.key].length
            ? `  ${f.name.padEnd(24)} ${String(data[f.key].length).padStart(6)} rows: ${f.what}`
            : `  (no ${f.what}; no file)`),
        '',
        'Notes:',
        '  - Columns match the public VPAtlas downloads, so files from different',
        '    people combine cleanly.',
        '  - Landowner contact details you entered are included here. The public',
        '    downloads leave them out. Please keep this file private.',
        '  - Other people\'s email addresses are removed. Survey observers are',
        '    identified by surveyAmphibObsId: a VPAtlas user id for registered',
        '    users (yours is ' + user.id + '), or a stable "anon-" key otherwise.',
        '  - A blank cell means no value was recorded. In monitoring surveys a',
        '    blank egg-mass count is NA (not counted); 0 means counted, none seen.',
        '  - photos.csv lists photo links; open them in a browser to save the images.',
        '',
        'VPAtlas is run by the Vermont Center for Ecostudies: https://vpatlas.org',
        '',
    ];
    return lines.join('\r\n');
}

async function getZip(req, res, next) {
    const me = requireUser(req, res);
    if (!me) return;
    try {
        const when = new Date();
        const data = await service.getAllData(me, baseUrl(req));
        const files = [{ name: 'README.txt', data: readme(me, data, when) }];
        for (const f of FILES) {
            if (!data[f.key].length) continue;
            files.push({ name: f.name, data: await convert.json2csvAsync(data[f.key], { emptyFieldValue: '' }) });
        }
        const who = String(me.handle || me.username || `user${me.id}`).replace(/[^A-Za-z0-9._-]+/g, '_');
        const filename = `vpatlas_${who}_${stamp(when)}.zip`;
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('Cache-Control', 'no-store');
        res.send(zipBuffer(files, when));
    } catch (err) { next(err); }
}
