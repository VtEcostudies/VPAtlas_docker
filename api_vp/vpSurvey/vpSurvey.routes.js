const express = require('express');
const router = express.Router();
const routes = require('../_helpers/routes');
const convert = require('json-2-csv');
const service = require('./vpSurvey.service');
const s123svc = require('./vpSurvey.s123.service');
const photoSvc = require('./vpSurveyPhoto.service');
const multer = require('multer');
const upFile = multer({ dest: 'vpsurvey/uploads/' });
const fs = require('fs');
const { scrubEmails } = require('../_helpers/scrub');
const { publicSurvey } = require('../_helpers/survey_public');
const { requireAdmin, adminOnly, scrubPrivateForCaller } = require('../_helpers/authz');
const { canEditSurvey } = require('./vpSurvey.authz');

// routes NOTE: routes with names for same method (ie. GET) must be above routes
// for things like /:id, or they are missed/skipped.
router.get('/csv', getCsv);
router.get('/geojson', getGeoJson);
router.get('/shapefile', getShapeFile);
router.get('/columns', getColumns);
router.get('/routes', getRoutes);
router.get('/count', getCount);
router.get('/poolids', getPoolIds); //get surveyed pool ids
router.get('/types', getTypes); //get pool-survey types
// Every VPMon observer's email address; nothing in the app reads it.
router.get('/observers', adminOnly('list survey observers'), getObservers);
router.get('/years', getYears); //get pool-survey years
router.get('/summary', getSummary);
router.get('/', getAll);
// Survey123 reads are admin tools too: uploads returns whole rows, landowner
// details and contributor emails included, and s123 proxies raw submissions.
router.get('/s123', adminOnly('view Survey123 imports'), getS123);
router.get('/s123/attachments', adminOnly('view Survey123 imports'), getS123attachments);
router.get('/s123/services', adminOnly('view Survey123 imports'), getS123Services);
router.get('/s123/uploads', adminOnly('view Survey123 imports'), getS123Uploads);
router.get('/:id', getById);
router.get('/:id/photos', getPhotos);
router.get('/pool/:poolId', getByPoolId);
//router.get('/upload/history', getUploadHistory);
// Survey123 imports and bulk CSV uploads are admin tools (admin/s123_*.html).
router.post('/s123', adminOnly('run Survey123 imports'), postS123);
router.post('/s123/attachments', adminOnly('run Survey123 imports'), postS123Attachments);
router.post('/s123/all', adminOnly('run Survey123 imports'), postS123All);
router.post('/s123/abort', adminOnly('run Survey123 imports'), postS123Abort);
router.post('/upload', adminOnly('bulk-upload surveys'), upFile.single('surveyUploadFile'), upload);
router.post('/', create);
router.put('/:id', update);
router.delete('/:id', _delete);

module.exports = router;

function getColumns(req, res, next) {
    service.getColumns()
        .then(columns => res.json(columns))
        .catch(err => next(err));
}

function getRoutes(req, res, next) {
    res.json(routes(router));
}

function getS123(req, res, next) {
    s123svc.getData(req)
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getS123Services(req, res, next) {
    s123svc.getServices(req)
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getS123Uploads(req, res, next) {
    s123svc.getUploads(req)
        .then(items => res.json(items))
        .catch(err => next(err));
}

function postS123(req, res, next) {
    s123svc.getUpsertData(req)
        .then(items => res.json(items))
        .catch(err => next(err));
}

function postS123All(req, res, next) {
    s123svc.getUpsertAll(req)
        .then(items => res.json(items))
        .catch(err => next(err));
}

function postS123Abort(req, res, next) {
    s123svc.abortAll(req)
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getS123attachments(req, res, next) {
    s123svc.getAttachments(req)
        .then(items => res.json(items))
        .catch(err => next(err));
}

function postS123Attachments(req, res, next) {
    s123svc.getUpsertAttachments(req)
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getCount(req, res, next) {
    service.getCount(req.query)
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getSummary(req, res, next) {
    service.getSummary()
        .then(items => scrubPrivateForCaller(req, items))
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getPoolIds(req, res, next) {
    service.getPoolIds(req.query)
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getTypes(req, res, next) {
    service.getTypes(req.query)
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getObservers(req, res, next) {
    service.getObservers(req.query)
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getYears(req, res, next) {
    service.getYears(req.query)
        .then(items => res.json(items))
        .catch(err => next(err));
}

// Public JSON reads pass through scrubPrivateForCaller: no email addresses
// (VPMon observers become ids) except for admins and the survey's submitter.
function getAll(req, res, next) {
    service.getAll(req.query)
        .then(items => scrubPrivateForCaller(req, items))
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getById(req, res, next) {
    service.getById(req.params.id)
        .then(item => item ? scrubPrivateForCaller(req, item.rows).then(rows => res.json(rows)) : res.sendStatus(404))
        .catch(err => next(err));
}

function getByPoolId(req, res, next) {
    service.getByPoolId(req.params.poolId)
        .then(item => item ? scrubPrivateForCaller(req, item.rows).then(rows => res.json(rows)) : res.sendStatus(404))
        .catch(err => next(err));
}

async function getCsv(req, res, next) {
    console.log('vpSurvey.routes | getCsv', req.query);
    try {
        const [items, idMap] = await Promise.all([service.getAll(req.query), service.getObserverIdMap()]);
        if (!items.rows) return res.json(items);
        // Public download: observer emails become user ids / anonymous keys,
        // empty observer slots export egg-mass counts as NA, and every other
        // email is scrubbed. See _helpers/survey_public.js.
        items.rows.forEach(row => publicSurvey(row, idMap));
        // emptyFieldValue: write null as an empty cell (read as NA by R,
        // pandas and Excel) instead of json-2-csv's default literal "null".
        convert.json2csv(items.rows, (err, csv) => {
            if (err) return next(err);
            if (req.query.download) {
                res.setHeader('Content-disposition', 'attachment; filename=vp_survey.csv');
                res.setHeader('Content-type', 'text/csv');
            }
            res.send(csv); //res.send not res.json
        }, { emptyFieldValue: '' });
    } catch (err) { next(err); }
}

/*
  Here's how to use http to query same param for list of values:

  http://localhost:4000/survey/geojson?mappedPoolStatus|NOT IN=Confirmed&mappedPoolStatus|NOT IN=Probable
  http://localhost:4000/survey/geojson?mappedPoolStatus|IN=Confirmed&mappedPoolStatus|IN=Probable
*/
function getGeoJson(req, res, next) {
  console.log('vpSurvey.routes::getGeoJson | req.query:', req.query);
  console.log('vpSurvey.routes::getGeoJson | req.user:', req.user);

  var statusParam = req.query.mappedPoolStatus || req.query['mappedPoolStatus|IN'] || req.query['mappedPoolStatus|NOT IN'];

  if (!statusParam && (!req.user || (req.user && req.user.userrole != 'admin'))) {
    req.query['mappedPoolStatus|NOT IN'] = [ 'Eliminated', 'Duplicate' ];
  }

    Promise.all([service.getGeoJson(req.query), service.getObserverIdMap()])
        .then(([items, idMap]) => {
            if (items.rows && items.rows[0].geojson) {
              // Public endpoint — same shaping as the CSV: observer emails
              // become ids, empty observer slots export NA egg-mass counts
              // (_helpers/survey_public.js), then strip every other email
              // (surveyUserEmail, mappedLandownerEmail, usernames that are
              // email addresses).
              (items.rows[0].geojson.features || []).forEach(f => publicSurvey(f.properties, idMap));
              scrubEmails(items.rows[0].geojson);
              if (req.query.download) {
                    var file = JSON.stringify(items.rows[0].geojson);
                    res.setHeader('Content-disposition', 'attachment; filename=vp_survey.geojson');
                    res.setHeader('Content-type', 'application/json');
                    res.send(file); //res.send not res.json
              } else {res.json(items.rows[0].geojson);}
            }
            else {res.json(items);}
        })
        .catch(err => next(err));
}

function getShapeFile(req, res, next) {
    console.log('vpSurvey.routes::getShapeFile | req.query:', req.query);
    console.log('vpSurvey.routes::getShapeFile | req.user:', req.user);

    var statusParam = req.query.mappedPoolStatus || req.query['mappedPoolStatus|IN'] || req.query['mappedPoolStatus|NOT IN'];
    var excludeHidden = 0;

    if (!statusParam && (!req.dbUser || (req.dbUser && req.dbUser.userrole != 'admin'))) {
        excludeHidden = 1;
    }

    service.getShapeFile(req.query, excludeHidden)
        .then(shpObj => {
            let fileSpec = `${process.cwd()}/${shpObj.all}`;
            console.log('vpSurvey.routes::getShapeFile result', process.cwd(), shpObj.all);
            if (req.query.download) {
                res.setHeader('Content-disposition', `attachment; filename=${shpObj.filename}`);
                res.setHeader('Content-type', 'application/x-tar');
                res.download(fileSpec); //res.sendFile does the same
            } else {
                fs.readFile(fileSpec, (err, data) => {
                    if (err) {next(err);}
                    else {
                        res.setHeader('Content-type', 'application/x-tar');
                        res.send(data);
                    }
                })
            }
        })
        .catch(ret => {
            console.log('vpSurvey.routes::getShapeFile ERROR | ret:', ret);
            let errs = ''; Object.keys(ret.error).map(key => {errs += ret.error[key]; errs += '|';})
            let err = new Error(errs);
            console.log('vpSurvey.routes::getShapeFile ERROR | Constructed error object:', err);
            next(err);
        })
}

function create(req, res, next) {
    console.log(`create req.body:`);
    console.dir(req.body);
    service.create(req.body)
        .then((item) => {res.json(item);})
        .catch(err => {
            console.log('vpSurvey.routes.create | error: ' , err);
            next(err);
        });
}


async function update(req, res, next) {
    try { if (!(await canEditSurvey(req, res))) return; } catch (err) { return next(err); }
    console.log('vpSurvey.routes.update', req.body);
    service.update(req.params.id, req.body)
        .then((item) => {res.json(item);})
        .catch(err => {
            console.log('vpSurvey.routes.update | error: ' , err);
            if (err.code == 23505 && err.constraint == 'vpSurvey_pkey') {
                err.name = 'UniquenessConstraintViolation';
                err.message = `Review ID '${req.body.reviewId}' is already taken. Please choose a different Review ID.`;
            }
            next(err);
        });
}

// DELETE /survey/:id — admin only.
function _delete(req, res, next) {
    if (!requireAdmin(req, res, 'delete surveys')) return;
    let id = parseInt(req.params.id);
    if (!id) return res.status(400).json({ message: 'invalid survey id' });
    service.deleteSurvey(id)
        .then(r => r.surveysDeleted ? res.json(r) : res.sendStatus(404))
        .catch(err => next(err));
}

function upload(req, res, next) {
    console.log('vpSurvey.routes::upload() | req.file:', req.file);
    console.log('vpSurvey.routes::upload() | req.body', req.body);
    console.log('vpSurvey.routes::upload() | req.query', req.query);
    service.upload(req)
        .then((item) => {res.json(item);})
        .catch(err => {
            console.log('vpSurvey.routes::upload() | error: ', err.code, '|', err.message, '|', err.detail);
            next(err);
        });
}

function getUploadHistory(req, res, next) {
    uploads.history(req.query)
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getPhotos(req, res, next) {
    photoSvc.getBySurveyId(req.params.id)
        .then(result => res.json(result.rows || []))
        .catch(err => next(err));
}
