/*
  vpMyData.service.js — a signed-in user's own records, for "Download My
  Data" (explore menu). Requested so private ecologists can use VPAtlas as
  the repository for their own field work and still get it all back out.

  What counts as "yours":
    - Mapped pools you mapped                    vpmapped."mappedUserId"
    - Atlas Visits you submitted                 vpvisit."visitUserId"
    - Monitoring Surveys you submitted OR were
      an observer on (by account id or email)    vpsurvey."surveyUserId",
                                                 vpsurvey_amphib observer
    - Photos attached to those visits/surveys

  Rows reuse the same queries as the public CSV downloads so the columns
  match. The difference is privacy handling:
    - Landowner contact details are KEPT on your own pools and visits:
      you entered them. The public downloads drop them.
    - Every other email is still removed (reviewers, other observers), and
      survey observers are ids, exactly as in the public survey CSV. Values
      equal to your own username/email are kept: they're yours.
*/
const db = require('_helpers/db_postgres');
const query = db.query;
const mappedSvc = require('../vpMapped/vpMapped.service');
const visitSvc = require('../vpVisit/vpVisit.service');
const surveySvc = require('../vpSurvey/vpSurvey.service');
const { scrubPublicRow, LANDOWNER_KEYS } = require('../_helpers/scrub');
const { publicSurvey } = require('../_helpers/survey_public');

module.exports = { getSummary, getAllData };

// Surveys the user submitted or observed.
async function surveyIds(user) {
    const res = await query(`
        SELECT "surveyId" AS id FROM vpsurvey WHERE "surveyUserId" = $1
        UNION
        SELECT "surveyAmphibSurveyId" FROM vpsurvey_amphib
         WHERE "surveyAmphibObsId" = $1
            OR ($2 <> '' AND LOWER("surveyAmphibObsEmail") = LOWER($2))`,
        [user.id, user.email || '']);
    return res.rows.map(r => r.id).filter(id => id != null);
}

async function getSummary(user) {
    const sids = await surveyIds(user);
    const res = await query(`
        SELECT
          (SELECT COUNT(*) FROM vpmapped WHERE "mappedUserId" = $1)::int AS mapped,
          (SELECT COUNT(*) FROM vpvisit  WHERE "visitUserId"  = $1)::int AS visits,
          ((SELECT COUNT(*) FROM vpvisit_photos p JOIN vpvisit v ON v."visitId" = p."visitPhotoVisitId"
             WHERE v."visitUserId" = $1)
         + (SELECT COUNT(*) FROM vpsurvey_photos WHERE "surveyPhotoSurveyId" = ANY($2::int[])))::int AS photos`,
        [user.id, sids]);
    return { ...res.rows[0], surveys: sids.length };
}

// Public scrub, but keep the user's own landowner entries and any value
// that is the user's own username/email. Preserves column order.
function ownRow(row, user) {
    const mine = new Set([user.username, user.email, user.handle]
        .filter(Boolean).map(s => String(s).trim().toLowerCase()));
    const order = Object.keys(row);
    const keep = {};
    for (const k of order) {
        const v = row[k];
        if (LANDOWNER_KEYS.includes(k) || (typeof v === 'string' && mine.has(v.trim().toLowerCase()))) keep[k] = v;
    }
    scrubPublicRow(row);
    const out = {};
    for (const k of order) {
        if (k in keep) out[k] = keep[k];
        else if (k in row) out[k] = row[k];
    }
    return out;
}

async function photoRows(user, sids, baseUrl) {
    const res = await query(`
        SELECT 'visit' AS "photoOf", v."visitPoolId" AS "poolId", p."visitPhotoVisitId" AS "visitId",
               NULL::integer AS "surveyId", p."visitPhotoSpecies" AS "photoSubject",
               p."visitPhotoName" AS "photoName", p."visitPhotoUrl" AS "photoUrl"
          FROM vpvisit_photos p JOIN vpvisit v ON v."visitId" = p."visitPhotoVisitId"
         WHERE v."visitUserId" = $1
        UNION ALL
        SELECT 'survey', s."surveyPoolId", NULL, p."surveyPhotoSurveyId", p."surveyPhotoSpecies",
               p."surveyPhotoName", p."surveyPhotoUrl"
          FROM vpsurvey_photos p JOIN vpsurvey s ON s."surveyId" = p."surveyPhotoSurveyId"
         WHERE p."surveyPhotoSurveyId" = ANY($2::int[])
         ORDER BY 1, 2, 3, 4`,
        [user.id, sids]);
    // App-uploaded photos are stored as /photos/... on this API.
    return res.rows.map(r => ({
        ...r,
        photoUrl: (r.photoUrl && r.photoUrl.startsWith('/')) ? baseUrl + r.photoUrl : r.photoUrl
    }));
}

// The visit CSV query LEFT JOINs vpreview, so a visit reviewed twice comes
// back twice. In a personal archive that reads as a duplicate visit: keep
// one row per visit, carrying its newest review (review ids only grow).
function oneRowPerVisit(rows) {
    const best = new Map();
    for (const r of rows) {
        const cur = best.get(r.visitId);
        if (!cur || (Number(r.reviewId) || 0) > (Number(cur.reviewId) || 0)) best.set(r.visitId, r);
    }
    return rows.filter(r => best.get(r.visitId) === r);
}

// Everything, as row arrays keyed by file.
async function getAllData(user, baseUrl) {
    const id = String(user.id);
    const sids = await surveyIds(user);
    const [mapped, visits, surveys, observerIds, photos] = await Promise.all([
        mappedSvc.getAll({ mappedUserId: id }),
        visitSvc.getCsv({ visitUserId: id }),
        sids.length ? surveySvc.getAll({ surveyId: sids.map(String) }) : { rows: [] },
        surveySvc.getObserverIdMap(),
        photoRows(user, sids, baseUrl),
    ]);
    return {
        mapped:  mapped.rows.map(r => ownRow(r, user)),
        visits:  oneRowPerVisit(visits.rows).map(r => ownRow(r, user)),
        surveys: surveys.rows.map(r => publicSurvey(r, observerIds)),
        photos,
    };
}
