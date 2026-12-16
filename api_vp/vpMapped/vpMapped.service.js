const db = require('_helpers/db_postgres');
const query = db.query;
const pgUtil = require('_helpers/db_pg_util');
const common = require('_helpers/db_common');
const shapeFile = require('_helpers/db_shapefile').shapeFile;
const propertiesSql = require('_helpers/geojson_props').propertiesSql;
const { geojsonSelect, shapefileSelect } = require('_schema/select_list');
var staticColumns = [];

module.exports = {
    getColumns,
    getCount,
    getStats,
    getOverview,
    getAll,
    getPage,
    getById,
    getGeoJson,
    getShapeFile,
    create,
    update,
    delete: _delete,
    getDeleteBlockers
};

//file scope list of vpmapped table columns retrieved on app startup (see 'getColumns()' below)
const tables = [
  "vpmapped",
  "vptown",
  "vpcounty",
  "vpuser"
];
for (i=0; i<tables.length; i++) {
  pgUtil.getColumns(tables[i], staticColumns) //run it once on init: to create the array here. also diplays on console.
    .then(res => {return res;})
    .catch(err => {console.log(`vpMapped.service.pg.pgUtil.getColumns | table:${tables[i]} | error: `, err.message);});
}

function getColumns() {
    return new Promise((resolve, reject) => {
      console.log(`vpMapped.service.pg.getColumns | staticColumns:`, staticColumns);
      resolve(staticColumns);
    });
}

async function getCount(params={}) {
    var where = pgUtil.whereClause(params, staticColumns);
    const text = `select count(*) from vpmapped ${where.text};`;
    console.log(text, where.values);
    return await query(text, where.values);
}

//TO-DO: filter out non-display pools for non-admin users
//maybe do this by having roles available here, filtering queries based on role.
async function getStats(params={"username":null}) {
    if ('null' == params.username || !params.username) {params.username='unknownnobodyperson';}
    console.log('getStats | params.username=', params.username);
    const text = `
select
(select count("mappedPoolId") from vpmapped) as total_data,
(select count("mappedPoolId") from vpmapped where "mappedPoolStatus"!='Eliminated' AND "mappedPoolStatus"!='Duplicate'
) as total,
(select count("mappedPoolId") from vpmapped where "mappedPoolStatus"='Potential') as potential,
(select count("mappedPoolId") from vpmapped where "mappedPoolStatus"='Probable') as probable,
(select count("mappedPoolId") from vpmapped where "mappedPoolStatus"='Confirmed') as confirmed,
(select count("mappedPoolId") from vpmapped where "mappedPoolStatus"='Duplicate') as duplicate,
(select count("mappedPoolId") from vpmapped where "mappedPoolStatus"='Eliminated') as eliminated,
-- Pools needing review: any visit with NO review at all, OR any visit
-- whose newest review's reviewQADate is older than the visit's
-- lastEditedAt (per-visit re-review rule). Mirrors the client filter in
-- explore/js/url_state.js case 'Review' so the fingerprint moves on
-- BOTH add-first-review AND edit-after-review events. lastEditedAt is
-- NULL until a user edits a visit through the app (migration 016), so
-- legacy/imported visits are correctly NOT flagged.
(select count(distinct v."visitPoolId") from vpvisit v
inner join vpmapped m on m."mappedPoolId"=v."visitPoolId"
left join (
    select "reviewVisitId", max("reviewQADate") as max_qa
    from vpreview group by "reviewVisitId"
) r on r."reviewVisitId"=v."visitId"
where r."reviewVisitId" IS NULL
   OR (v."lastEditedAt" IS NOT NULL AND v."lastEditedAt"::date > r.max_qa)
) as review,
(select count(distinct("visitPoolId")) from vpvisit
inner join vpmapped on vpmapped."mappedPoolId"=vpvisit."visitPoolId"
where "mappedPoolStatus"!='Eliminated' AND "mappedPoolStatus"!='Duplicate'
) as visited,
(select count(distinct("surveyPoolId")) from vpsurvey
inner join vpmapped on "mappedPoolId"="surveyPoolId"
) as monitored,
(select count(distinct("mappedPoolId")) from vpmapped
left join vpvisit on "mappedPoolId"="visitPoolId"
left join vpsurvey on "mappedPoolId"="surveyPoolId"
where "mappedUserId"=(SELECT id from vpuser WHERE username='${params.username}')
OR "visitUserId"=(SELECT id from vpuser WHERE username='${params.username}')
OR "surveyUserId"=(SELECT id from vpuser WHERE username='${params.username}')
) as mine;`;
    return await query(text); //this can't work with a multi-command statement. results are returned per-command.

    /*
      Here's how it must be done if using the view 'pool_stats'. instead of in-lining values as above to this:
      where "mappedByUser"=current_setting('params.username')
      OR "visitUserName"=current_setting('params.username')
    */
    /*
    const text = `SET params.username = ${params.username}; SELECT * from pool_stats;`;
    var res = await query(text);
    console.log(res[1].rows);
    return {"rowCount":res[1].rowCount, "rows":res[1].rows};
    */
}

async function getOverview(params={}) {
    var where = pgUtil.whereClause(params, staticColumns);
    const text = `
SELECT
"townId",
"townName",
"countyName",
"mappedPoolId" AS "poolId",
"mappedPoolStatus" AS "poolStatus",
SPLIT_PART(ST_AsLatLonText("mappedPoolLocation", 'D.DDDDDD'), ' ', 1) AS latitude,
SPLIT_PART(ST_AsLatLonText("mappedPoolLocation", 'D.DDDDDD'), ' ', 2) AS longitude,
"mappedPoolId",
"mappedPoolStatus",
"mappedByUser",
"mappedMethod",
"mappedConfidence",
"mappedObserverUserName",
"mappedLandownerPermission",
"createdAt",
"updatedAt"
FROM vpmapped
LEFT JOIN vptown ON "mappedTownId"="townId"
LEFT JOIN vpcounty ON "govCountyId"="townCountyId"
${where.text};`;
    console.log(text, where.values);
    return await query(text, where.values);
}

async function getAll(params={}) {
    console.log('vpmapped.service::getAll | ', staticColumns);
    var where = pgUtil.whereClause(params, staticColumns);
    const text = `
SELECT
"townId",
"townName",
"countyName",
"mappedPoolId" AS "poolId",
"mappedPoolStatus" AS "poolStatus",
SPLIT_PART(ST_AsLatLonText("mappedPoolLocation", 'D.DDDDDD'), ' ', 1) AS latitude,
SPLIT_PART(ST_AsLatLonText("mappedPoolLocation", 'D.DDDDDD'), ' ', 2) AS longitude,
vpmapped.*,
vpmapped."createdAt" AS "mappedCreatedAt",
vpmapped."updatedAt" AS "mappedUpdatedAt"
FROM vpmapped
LEFT JOIN vptown ON "mappedTownId"="townId"
LEFT JOIN vpcounty ON "govCountyId"="townCountyId"
LEFT JOIN vpuser ON "mappedUserId"=id
${where.text};`;
    console.log(text, where.values);
    return await query(text, where.values);
}

async function getPage(page, params={}) {
    page = Number(page) ? Number(page) : 1;
    const pageSize = Number(params.pageSize) ? Number(params.pageSize) : 10;
    const offset = (page-1) * pageSize;
    var orderClause = '';
    if (params.orderBy) {
        var col = params.orderBy.split("|")[0];
        var dir = params.orderBy.split("|")[1]; dir = dir ? dir : '';
        orderClause = `order by "${col}" ${dir}`;
    }
    var where = pgUtil.whereClause(params, staticColumns); //whereClause filters output against vpmapped.columns
    const text = `
SELECT (SELECT count(*) from vpmapped ${where.text}),
"townId",
"townName",
"countyName",
"mappedPoolId" AS "poolId",
"mappedPoolStatus" AS "poolStatus",
SPLIT_PART(ST_AsLatLonText("mappedPoolLocation", 'D.DDDDDD'), ' ', 1) AS latitude,
SPLIT_PART(ST_AsLatLonText("mappedPoolLocation", 'D.DDDDDD'), ' ', 2) AS longitude,
vpmapped.*,
"createdAt" AS "mappedCreatedAt",
"updatedAt" AS "mappedUpdatedAt"
FROM vpmapped
LEFT JOIN vptown ON "mappedTownId"="townId"
LEFT JOIN vpcounty ON "govCountyId"="townCountyId"
${where.text} ${orderClause}
offset ${offset} limit ${pageSize};`;
    console.log(text, where.values);
    return await query(text, where.values);
}

async function getById(id) {
    const text = `
SELECT
"townId",
"townName",
"countyName",
"mappedPoolId" AS "poolId",
"mappedPoolStatus" AS "poolStatus",
"createdAt" AS "mappedCreatedAt",
"updatedAt" AS "mappedUpdatedAt",
SPLIT_PART(ST_AsLatLonText("mappedPoolLocation", 'D.DDDDDD'), ' ', 1) AS latitude,
SPLIT_PART(ST_AsLatLonText("mappedPoolLocation", 'D.DDDDDD'), ' ', 2) AS longitude,
vpmapped.*
FROM vpmapped
LEFT JOIN vptown ON "mappedTownId"="townId"
LEFT JOIN vpcounty ON "govCountyId"="townCountyId"
WHERE "mappedPoolId"=$1;`
    return await query(text, [id]);
}

/*
  Column list feeding the public /mapped/geojson properties object. Boolean to
  0/1, ISO-8601 UTC dates and dropping the nested mappedPoolLocation are handled
  by _helpers/geojson_props, shared with /visit/geojson so the two endpoints
  cannot drift apart on typing again.
*/
// Canonical column list, built from _schema/mapped.json -- the same dictionary
// that generates ogc.mapped_pools and the shapefile alias list.
const MAPPED_PROPS = geojsonSelect('mapped');

async function getGeoJson(params={}) {
    console.log('vpMapped.service | getGeoJson |', params);
    //console.log('vpMapped.service | getGeoJson |', staticColumns);
    var where = pgUtil.whereClause(params, staticColumns);
    where.pretty = JSON.stringify(params).replace(/\"/g,'');
    const sql = `
    SELECT
      row_to_json(fc) as geojson
      FROM (
        SELECT
    		'FeatureCollection' AS type,
    		'Vermont Vernal Pool Atlas - Mapped Pools' AS name,
        'WHERE ${where.pretty}' AS filter,
        --The CRS type below causes importing this dataset into GIS software to fail.
        --The default GeoJSON CRS is WGS84, which is what we have.
        --'{ "type": "name", "properties": { "name": "urn:ogc:def:crs:EPSG::3857" } }'::json as crs,
        array_to_json(array_agg(f)) AS features
        FROM (
            SELECT
              'Feature' AS type,
              ST_AsGeoJSON(m."mappedPoolLocation")::json as geometry,
              ${propertiesSql(MAPPED_PROPS)} AS properties
            FROM vpmapped m
            LEFT JOIN vptown   t ON m."mappedTownId" = t."townId"
            LEFT JOIN vpcounty c ON t."townCountyId" = c."govCountyId"
            LEFT JOIN vpuser   u ON m."mappedUserId" = u.id
            ${where.text}
        ) AS f
      ) AS fc`;
    console.log('vpMapped.service | getGeoJson |', where.text, where.values);
    return await query(sql, where.values);
}

/*
  For shapeFiles, we allow the usual db columns as query parameters. In addition, 
  we require req.query.authUser, passed from the UI, to be used in the filesystem
  to save a unique version of the downlaod for this user (to handle simultaneity).
*/
async function getShapeFile(params={}, excludeHidden=1) {
  var where = pgUtil.whereClause(params, staticColumns, 'AND');
  where.pretty = JSON.stringify(params).replace(/\"/g,'');
  where.combined = where.text;
  where.values.map((val, idx) => {
    console.log('vpMapped.service::getShapeFile | WHERE values', val, idx);
    where.combined = where.combined.replace(`$${idx+1}`, `'${val}'`)
  })
  console.log('vpMapped.service::getShapeFile | WHERE', where);
  // Same dictionary as the GeoJSON and OGC outputs, aliased to DBF's 10-character
  // field-name limit. Geometry comes last; pgsql2shp finds it by type.
  let qry = `SELECT
${shapefileSelect('mapped')},
  m."mappedPoolLocation" AS geom
  FROM vpmapped m
  LEFT JOIN vptown   t ON m."mappedTownId" = t."townId"
  LEFT JOIN vpcounty c ON t."townCountyId" = c."govCountyId"
  LEFT JOIN vpuser   u ON m."mappedUserId" = u.id
  WHERE TRUE
  ${where.combined}
  `;
  if (excludeHidden) {qry += ` AND m."mappedPoolStatus" NOT IN ('Duplicate', 'Eliminated')`}
  return await shapeFile(qry, params.authUser, 'vpmapped')
}

async function create(body) {
    var queryColumns = pgUtil.parseColumns(body, 1, [], staticColumns);
    text = `insert into vpmapped (${queryColumns.named}) values (${queryColumns.numbered}) returning "mappedPoolId"`;
    console.log(text, queryColumns.values);
    return await query(text, queryColumns.values);
}

async function update(id, body) {
    console.log(`vpMapped.service.update | before pgUtil.parseColumns`, staticColumns);
    var queryColumns = pgUtil.parseColumns(body, 2, [id], staticColumns);
    text = `update vpmapped set (${queryColumns.named}) = ROW(${queryColumns.numbered}) where "mappedPoolId"=$1 returning "mappedPoolId"`;
    console.log(text, queryColumns.values);
    return await query(text, queryColumns.values);
}

async function _delete(id) {
    return await query(`delete from vpmapped where "mappedPoolId"=$1;`, [id]);
}

// What still points at a pool. vpvisit / vpsurvey / vpreview reference
// vpmapped with no ON DELETE, so a pool with any of them can't be deleted
// (and an admin shouldn't wipe field data by deleting a pool anyway).
// NULL means the pool doesn't exist.
async function getDeleteBlockers(id) {
    const res = await query(`
        SELECT "mappedPoolId",
          (SELECT COUNT(*) FROM vpvisit  WHERE "visitPoolId"  = m."mappedPoolId")::int AS visits,
          (SELECT COUNT(*) FROM vpsurvey WHERE "surveyPoolId" = m."mappedPoolId")::int AS surveys,
          (SELECT COUNT(*) FROM vpreview WHERE "reviewPoolId" = m."mappedPoolId")::int AS reviews
        FROM vpmapped m WHERE "mappedPoolId" = $1`, [id]);
    return res.rowCount ? res.rows[0] : null;
}
