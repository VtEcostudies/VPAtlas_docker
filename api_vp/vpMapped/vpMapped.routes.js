const express = require('express');
const router = express.Router();
const routes = require('../_helpers/routes');
const convert = require('json-2-csv');
const service = require('./vpMapped.service');
const fs = require('fs');
const { scrubEmails, scrubPublicRow } = require('../_helpers/scrub');
const { requireAdmin, scrubPrivateForCaller } = require('../_helpers/authz');

// routes NOTE: routes with names for same method (ie. GET) must be above routes
// for things like /:id, or they are missed/skipped.
router.get('/csv', getCsv);
router.get('/geojson', getGeoJson);
router.get('/shapefile', getShapeFile);
router.get('/columns', getColumns);
router.get('/routes', getRoutes);
router.get('/count', getCount);
router.get('/stats', getStats);
router.get('/overview', getOverview);
router.get('/', getAll);
router.get('/page/:page', getPage);
router.get('/:id', getById);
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

function getCount(req, res, next) {
  console.log('vpMapped.routes | getCount');
    service.getCount(req.query)
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getStats(req, res, next) {
    console.log('vpMapped.routes | getStats');
    service.getStats(req.query)
        .then(stats => res.json(stats))
        .catch(err => next(err));
}

function getOverview(req, res, next) {
    service.getOverview(req.query)
        .then(items => scrubPrivateForCaller(req, items))
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getAll(req, res, next) {
    service.getAll(req.query)
        .then(items => scrubPrivateForCaller(req, items))
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getPage(req, res, next) {
    console.log('getPage req.query', req.query);
    service.getPage(req.params.page, req.query)
        .then(items => scrubPrivateForCaller(req, items))
        .then(items => res.json(items))
        .catch(err => next(err));
}

function getById(req, res, next) {
    service.getById(req.params.id)
        //.then(item => item ? res.json(item) : res.sendStatus(404))
        .then(async item => {
          if (!item) return res.sendStatus(404);
          await scrubPrivateForCaller(req, item);
          res.json(item);
        })
        .catch(err => next(err));
}

function getCsv(req, res, next) {
    console.log('vpMapped.routes | getCsv', req.query);
    service.getAll(req.query)
        .then(items => {
            if (items.rows) {
              // Public endpoint: no landowner contact details, no emails.
              items.rows.forEach(scrubPublicRow);
              convert.json2csv(items.rows, (err, csv) => {
                if (err) return next(err);
                if (req.query.download) {
                      var file = csv;
                      res.setHeader('Content-disposition', 'attachment; filename=vp_mapped.csv');
                      res.setHeader('Content-type', 'text/csv');
                      res.send(file); //res.send not res.json
                } else {
                  res.send(csv);
                }
              }, { emptyFieldValue: '' });
            }
            else {res.json(items);}
        })
        .catch(err => next(err));
}

/*
  Here's how to use http to query same param for list of values:

  http://localhost:4000/visit/geojson?mappedPoolStatus|NOT IN=Confirmed&mappedPoolStatus|NOT IN=Probable
  http://localhost:4000/visit/geojson?mappedPoolStatus|IN=Confirmed&mappedPoolStatus|IN=Probable
*/
function getGeoJson(req, res, next) {
    console.log('vpMapped.routes::getGeoJson | req.query:', req.query);
    console.log('vpMapped.routes::getGeoJson | req.user:', req.user);

    var statusParam = req.query.mappedPoolStatus || req.query['mappedPoolStatus|IN'] || req.query['mappedPoolStatus|NOT IN'];

    if (!statusParam && (!req.user || (req.user && req.user.userrole != 'admin'))) {
      req.query['mappedPoolStatus|NOT IN'] = [ 'Eliminated', 'Duplicate' ];
    }

    service.getGeoJson(req.query)
        .then(items => {
            if (items.rows && items.rows[0].geojson) {
              // Public endpoint — strip any email-shaped value from every
              // feature's properties (mappedLandownerEmail, plus any user
              // column whose value happens to be an email address).
              scrubEmails(items.rows[0].geojson);
              if (req.query.download) {
                    var file = JSON.stringify(items.rows[0].geojson);
                    res.setHeader('Content-disposition', 'attachment; filename=vp_mapped.geojson');
                    res.setHeader('Content-type', 'application/json');
                    res.send(file); //res.send not res.json
              } else {res.json(items.rows[0].geojson);}
            }
            else {res.json(items);}
        })
        .catch(err => next(err));
}

function getShapeFile(req, res, next) {
    console.log('vpMapped.routes::getShapeFile | req.query:', req.query);
    //console.log('vpMapped.routes::getShapeFile | req.user:', req.user);
    //console.log('vpMapped.routes::getShapeFile | req.dbUser:', req.dbUser);

    var statusParam = req.query.mappedPoolStatus || req.query['mappedPoolStatus|IN'] || req.query['mappedPoolStatus|NOT IN'];
    var excludeHidden = 0;

    if (!statusParam && (!req.dbUser || (req.dbUser && req.dbUser.userrole != 'admin'))) {
        excludeHidden = 1;
    }

    service.getShapeFile(req.query, excludeHidden)
        .then(shpObj => {
            let fileSpec = `${process.cwd()}/${shpObj.all}`;
            console.log('vpMapped.routes::getShapeFile result', process.cwd(), shpObj.all);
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
            console.log('vpMapped.routes::getShapeFile ERROR | ret:', ret);
            let errs = ''; Object.keys(ret.error).map(key => {errs += ret.error[key];})
            let err = new Error(errs);
            console.log('vpMapped.routes::getShapeFile ERROR | Constructed error object:', err);
            next(err);
        })
    }

// POST /pools/mapped — admin only: "Add Pool (no visit)" in the app. New
// pools that come with a visit go through POST /pools/visit/new instead.
// Without a pool ID the next NEW#### is assigned: 'NEW*' tells the
// generate_new_pool_id trigger to pick it. The pool is credited to the
// admin unless the body names someone else.
async function create(req, res, next) {
    const c = requireAdmin(req, res, 'add pools');
    if (!c) return;
    const autoId = !req.body.mappedPoolId;
    if (autoId) req.body.mappedPoolId = 'NEW*';
    if (!req.body.mappedByUser) req.body.mappedByUser = c.username;
    if (!req.body.mappedObserverUserName) req.body.mappedObserverUserName = req.body.mappedByUser;
    // The trigger takes max(NEW#)+1, so two admins saving at the same
    // moment can collide; an assigned ID is simply retried.
    for (let attempt = 1; ; attempt++) {
        try {
            return res.json(await service.create({ ...req.body }));
        } catch (err) {
            if (err.code == 23505 && err.constraint == 'vpmapped_pkey') {
                if (autoId && attempt < 3) continue;
                err.name = 'UniquenessConstraintViolation';
                err.message = `Pool ID '${req.body.mappedPoolId}' is already taken. Please choose a different Pool ID.`;
            }
            return next(err);
        }
    }
}

// PUT /pools/mapped/:id — admin only (Edit Pool is admin-only in the app).
function update(req, res, next) {
    if (!requireAdmin(req, res, 'edit pools')) return;
    service.update(req.params.id, req.body)
        .then((item) => res.json(item))
        .catch(err => {
            if (err.code == 23505 && err.constraint == 'vpmapped_pkey') {
                err.name = 'UniquenessConstraintViolation';
                err.message = `Pool ID '${req.body.mappedPoolId}' is already taken. Please choose a different Pool ID.`;
            }
            next(err);
        });
}

// DELETE /pools/mapped/:id — admin only, and only once nothing points at
// the pool: its visits, surveys and reviews have to be deleted (or moved
// with Reassign) first, so deleting a pool never silently wipes field data.
async function _delete(req, res, next) {
    if (!requireAdmin(req, res, 'delete pools')) return;
    try {
        let id = req.params.id;
        let b = await service.getDeleteBlockers(id);
        if (!b) return res.sendStatus(404);
        if (b.visits || b.surveys || b.reviews) {
            let parts = [];
            if (b.visits)  parts.push(`${b.visits} visit${b.visits === 1 ? '' : 's'}`);
            if (b.surveys) parts.push(`${b.surveys} survey${b.surveys === 1 ? '' : 's'}`);
            if (b.reviews) parts.push(`${b.reviews} review${b.reviews === 1 ? '' : 's'}`);
            return res.status(409).json({
                name: 'ConflictError',
                message: `Pool ${id} still has ${parts.join(', ')}. Delete those first, or mark the pool Duplicate or Eliminated instead.`,
                ...b
            });
        }
        await service.delete(id);
        res.json({ mappedPoolId: id });
    } catch (err) { next(err); }
}
