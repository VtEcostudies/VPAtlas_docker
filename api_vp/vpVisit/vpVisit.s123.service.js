const db = require('_helpers/db_postgres');
const { normalizeVisit } = require('_helpers/normalize_values');
const query = db.query;
const pgUtil = require('_helpers/db_pg_util');
const fetch = require('node-fetch');
const vpS123Util = require('vpUtil/vpS123.service');
const moment = require('moment');
const config = require('../config_s123.json');
var staticColumns = []; //all tables' columns in a single 1D array
var tableColumns = []; //each table's columns by table name

const defaultServiceId = config.survey123.vpvisit.serviceId; //"service_b9c42b1cd7994b3a80ff4a57806b96b9"
//subsquent, replaced: 'service_71386df693ec4db8868d7a7c64c50761'
//original VPVisit DataSheet serviceId: service_71386df693ec4db8868d7a7c64c50761
const defaultFeatureId = 0;
const maximumFeatureId = 8;
const attachFeatureIds = {1:'WOFR',2:'SPSA',3:'JESA',4:'BSSA',5:'FASH',6:'FNC',7:'OTHER',8:'POOL'};

module.exports = {
    getData,
    getServices,
    getUploads,
    getUpsertData,
    getAttachments,
    getUpsertAttachments,
    getUpsertAll,
    importMissingPhotos
};

//file scope list of vpvisit table columns retrieved on app startup (see 'getColumns()' below)
const tables = [
  "vpvisit",
  "vpvisit_photos",
  "vptown"
];
for (i=0; i<tables.length; i++) {
  pgUtil.getColumns(tables[i], staticColumns) //run it once on init: to create the array here. also diplays on console.
    .then(res => {
      tableColumns[res.tableName] = res.tableColumns;
      return res;
    })
    .catch(err => {console.log(`vpVisit.service.pg.pgUtil.getColumns | table:${tables[i]} | error: `, err.message);});
}

/* Get a list of serviceIds with MAX objectId and updatedAt from vpvisit */
function getServices(req) {
  const where = pgUtil.whereClause(req.query, staticColumns, "AND");
  let text = `SELECT MAX("visitObjectId") AS "visitObjectId", MAX("updatedAt") AS "visitUpdatedAt", "visitServiceId" 
  FROM vpvisit 
  WHERE "visitServiceId" IS NOT NULL
  ${where.text} --AND "visitServiceId"='service_b9c42b1cd7994b3a80ff4a57806b96b9'
  GROUP BY "visitServiceId"
  ORDER BY MAX("updatedAt")`;
  
  return query(text, where.values);
}

/* Get a list of uploads for a serviceId(s) from vpvisit */
function getUploads(req) {
  const where = pgUtil.whereClause(req.query, staticColumns, "AND");
  let text = `SELECT *,
  (ARRAY(SELECT "visitPhotoUrl" FROM vpvisit_photos WHERE "visitPhotoVisitId"="visitId")) AS photos 
  FROM vpvisit 
  WHERE "visitServiceId" IS NOT NULL
  ${where.text} --AND "visitServiceId"='service_b9c42b1cd7994b3a80ff4a57806b96b9'
  ORDER BY "updatedAt" DESC
  `;
  
  return query(text, where.values);
}

function getData(req) {
  return new Promise((resolve, reject) => {
    if (!req.query.serviceId) {req.query.serviceId = defaultServiceId;}
    vpS123Util.getData(req.query)
      .then(jsonData => {
        console.log('vpVisit.s123.service::getData | SUCCESS', jsonData);
        resolve(jsonData);
      })
      .catch(err => {
        console.log('vpVisit.s123.service::getData | ERROR', err.message);
        reject(err);
      });
    });
}

/*
  You MUST parseInt on string values used to control for-loops!!!
*/
function getUpsertAll(req) {
  abort = 0; //always start this way
  return new Promise(async (resolve, reject) => {
    var offset = req.query.offset?parseInt(req.query.offset):1; //you MUST parseInt on string values used to control for-loops!!!
    var limit = req.query.limit?parseInt(req.query.limit):1; //you MUST parseInt on string values used to control for-loops!!!
    var stop = offset + limit;
    var sucs = [], errs = []; counts = {};
    for (z=offset; z<stop; z++) {
      req.query.featureId = 0;
      req.query.objectId = z;
      if (abort) {
        break;
      } else {
        await getUpsertData(req)
          .then(res => {
            //console.log('vpVisit.s123.service::getupsertAll | RESULTS', res);
            sucs.push(res);
          })
          .catch(err => {
            console.log('vpVisit.s123.service::getupsertAll | ERROR | err.message:', err.message, err);
            errs.push(err);
          });
      }//end else
    }
    counts.success = sucs.length;
    counts.errors = errs.length;
    counts.target = limit;
    counts.total = z - offset;
    counts.aborted = abort;
    console.log('vpVisit.s123.service::getupsertAll | RESULTS |', counts);
    resolve({counts:counts, results:sucs, errors:errs})
  });
}

function getUpsertData(req) {
  return new Promise((resolve, reject) => {
    if (!req.query.serviceId) {req.query.serviceId = defaultServiceId;}
    vpS123Util.getData(req.query)
      .then(jsonData => {
        upsertVisit(req, jsonData)
          .then(res => {resolve(res);})
          .catch(err => {reject(err);})
      })
      .catch(err => {
        console.log('vpVisit.s123.service::getUpsertData | ERROR', err.message);
        reject(err);
      });
    });
}

/*
 INSERT or UPDATE VPVisit data from S123 VPVisit Data Sheet
*/
function upsertVisit(req, jsonData) {
  var update = 0;
  return new Promise((resolve, reject) => {
    try {
      if (req.query) {update = req.query.update === 'true';}
      var colum = null;
      var visitColumns = [];
      jsonData = fixJsonColumnsData(jsonData);
      jsonData.visitServiceId = req.query.serviceId; //serviceId is passed with request from UI or set from default
      Object.keys(jsonData).forEach(colum => {
        if (tableColumns['vpvisit'].includes(colum)) visitColumns.push(colum);
      });
      //console.log('vpvisit header', visitColumns);
      var valArr = [];
      var visitRow = {}; //single object of colum:value pairs for one insert row into vpVisit
      var value = null; //temporary local var to hold values for scrubbing
      if (!jsonData.visitPoolId && !jsonData.visitPoolMapped) {jsonData.visitPoolId='NEW*';}
      Object.keys(jsonData).forEach(colum => { //iterate over keys in jsonData object (column names)
        value = jsonData[colum];
        if ('' === value) {value = null;} //convert empty strings to null
        if (typeof value === 'string') {value = value.trim();}
        if (`${Number(value)}` === value) {value = Number(value);} //convert string number to numbers (MUST USE '===' or it converts bool to int!!!
        if ('visitLandowner' == colum) {
          if (typeof value != 'object') {
            value = {'name': value};
          }
        }
        if (tableColumns['vpvisit'].includes(colum)) {visitRow[colum]=value;}
      });
      valArr.push(visitRow);
      var columns = [];
      var query = null;
      //https://stackoverflow.com/questions/37300997/multi-row-insert-with-pg-promise
      columns = new db.pgp.helpers.ColumnSet(visitColumns, {table: 'vpvisit'});
      query = db.pgp.helpers.insert(valArr, columns);
      if (update) {
        query += `
        ON CONFLICT ON CONSTRAINT "unique_visitGlobalId"
        DO UPDATE SET ("${visitColumns.join('","')}")=(EXCLUDED."${visitColumns.join('",EXCLUDED."')}")`;
      }
      query += ' RETURNING "visitId","visitPoolId","visitGlobalId","visitObjectId","visitDataUrl","createdAt"!="updatedAt" AS updated ';
      console.log('vpVisit.s123.service::upsertVisit | query', query); //verbatim query with values for testing
      console.log('vpVisit.s123.service::upsertVisit | columns', columns);
      console.log('vpVisit.s123.service::upsertVisit | values', valArr);
    } catch (err) {
      err.globalId = jsonData.globalid;
      err.objectId = jsonData.objectid;
      err.dataUrl = jsonData.dataUrl;
      console.log('vpVisit.s123.service::upsertVisit | try-catch ERROR', err.message);
      reject(err);
    }
    db.pgpDb.many(query) //'many' for expected return values
      .then(res_data => {
        //to-do: create a for loop to handle multiple visit inserts
        req.query.visitId = res_data[0].visitId;
        req.query.globalId = res_data[0].visitGlobalId; //This is not needed to find repeatTable attachments.
        req.query.objectId = res_data[0].visitObjectId; //This is the objectId of the parent visit. Use it to find repeatTable attachments.
        getUpsertAttachments(req)
          .then(res_atch => {
            console.log('getUpsertAttachments AFTER getUpsertData | DOUBLE SUCCESS:', {data:res_data[0],attachments:res_atch});
            resolve({data:res_data[0],attachments:res_atch});
          })
          .catch(err_atch => {
            console.log('getUpsertAttachments AFTER getUpsertData | MIXED RESULTS:', {data:res_data[0],attachments:err_atch});
            resolve({data:res_data[0],attachments:err_atch});
          })
      })
      .catch(err => {
        err.globalId = jsonData.globalid;
        err.objectId = jsonData.objectid;
        err.dataUrl = jsonData.dataUrl;
        err.hint = err.message; //err.message here does not percolate on return
        console.log('vpVisit.s123.service::upsertVisit | pgpDb ERROR', err.message, err.dataUrl);
        reject(err);
      }); //end pgpDb
  }); //end Promise
}

function fixJsonColumnsData(jsonData) {
    jsonData["visitGlobalId"]=jsonData["globalid"]; //S123 global ID returned from API
    jsonData["visitObjectId"]=jsonData["objectid"]; //S123 object ID requested and returned from API
    jsonData["visitDataUrl"]=jsonData["dataUrl"]; //S123 data URL constructed within our query to ESRI
    jsonData["visitPoolId"]=jsonData["visitPoolId"];
    jsonData["visitUserName"]=jsonData["visitUsername"];
    jsonData["visitObserverUserName"]=jsonData["visitObserverUserName"]?jsonData["visitObserverUserName"]:jsonData["visitUsername"];
    jsonData["visitLongitude"]=jsonData["longitude"];
    jsonData["visitLatitude"]=jsonData["latitude"];
    jsonData["visitDate"]=moment(jsonData["visitDateFormat"]).format("YYYY-MM-DD");
    //jsonData["visitPoolMapped"]=jsonData["visitmapped"].includes('unmapped')?false:true; //custom field not in db to catch NEW* pools
    jsonData["visitPoolMapped"]=jsonData["visitmapped"].toLowerCase()=='true'; //custom field not in db. updated to have true/false value
    jsonData["visitLocatePool"]=jsonData["visitlocated"];
    jsonData["visitCertainty"]=jsonData["visitCertainty"];
    jsonData["visitNavMethod"]=jsonData["visitNavMethod"];
    jsonData["visitNavMethodOther"]=jsonData["visitNavMethod_other"];
    jsonData["visitDirections"]=jsonData["visitdirections"];
    jsonData["visitLocationComments"]=jsonData["visitComments"];
    jsonData["visitVernalPool"]=jsonData["visitVernalPool"];
    jsonData["visitPoolType"]=jsonData["visitPoolType"];
    jsonData["visitPoolTypeOther"]=jsonData["visitPoolType_other"];
    jsonData["visitInletType"]=jsonData["visitInletType"];
    jsonData["visitOutletType"]=jsonData["visitOutletType"];
    jsonData["visitForestUpland"]=jsonData["visitForestUpland"];
    jsonData["visitForestCondition"]=jsonData["visitForestCondition"];
    jsonData["visitHabitatAgriculture"]=Boolean(Number(jsonData["visitHabAgriculture"]));
    jsonData["visitHabitatLightDev"]=Boolean(Number(jsonData["visitHabitatLightDev"]));
    jsonData["visitHabitatHeavyDev"]=Boolean(Number(jsonData["visitHabitatHeavyDev"]));
    jsonData["visitHabitatPavedRd"]=Boolean(Number(jsonData["visitHabitatPavedRd"]));
    jsonData["visitHabitatDirtRd"]=Boolean(Number(jsonData["visitHabitatDirtRd"]));
    jsonData["visitHabitatPowerline"]=Boolean(Number(jsonData["visitHabitatPowerline"]));
    jsonData["visitHabitatOther"]=jsonData["visitHabitatOther"];
    jsonData["visitMaxDepth"]=jsonData["visitMaxDepth"];
    jsonData["visitWaterLevelObs"]=jsonData["visitWaterLevelObs"];
    jsonData["visitMaxWidth"]=jsonData["visitMaxWidth"];
    jsonData["visitMaxLength"]=jsonData["visitMaxLength"];
    jsonData["visitPoolTrees"]=jsonData["visitPoolTrees"];
    jsonData["visitPoolShrubs"]=jsonData["visitPoolShrubs"];
    jsonData["visitPoolEmergents"]=jsonData["visitPoolEmergents"];
    jsonData["visitPoolFloatingVeg"]=jsonData["visitPoolFloatingVeg"];
    jsonData["visitSubstrate"]=jsonData["visitSubstrate"];
    jsonData["visitSubstrateOther"]=jsonData["visitSubstrate_other"];
    jsonData["visitDisturbDumping"]=Boolean(Number(jsonData["visitDisturbDumping"]));
    jsonData["visitDisturbSiltation"]=Boolean(Number(jsonData["visitDisturbSiltation"]));
    jsonData["visitDisturbVehicleRuts"]=Boolean(Number(jsonData["visitDisturbVehicleRuts"]));
    jsonData["visitDisturbRunoff"]=Boolean(Number(jsonData["visitDisturbRunoff"]));
    jsonData["visitDisturbDitching"]=Boolean(Number(jsonData["visitDisturbDitching"]));
    jsonData["visitDisturbOther"]=jsonData["visitDisturbOther"];
    jsonData["visitWoodFrogAdults"]=jsonData["visitWoodFrogAdults"]+0;
    jsonData["visitWoodFrogLarvae"]=jsonData["visitWoodFrogLarvae"]+0;
    jsonData["visitWoodFrogEgg"]=jsonData["visitWoodFrogEgg"]+0;
    jsonData["visitWoodFrogEggHow"]=jsonData["visitWoodFrogEggHow"];
    jsonData["visitSpsAdults"]=jsonData["visitSpsAdults"]+0;
    jsonData["visitSpsLarvae"]=jsonData["visitSpsLarvae"]+0;
    jsonData["visitSpsEgg"]=jsonData["visitSpsEgg"]+0;
    jsonData["visitSpsEggHow"]=jsonData["visitSpsEggHow"];
    jsonData["visitJesaAdults"]=jsonData["visitJesaAdults"]+0;
    jsonData["visitJesaLarvae"]=jsonData["visitJesaLarvae"]+0;
    jsonData["visitJesaEgg"]=jsonData["visitJesaEgg"]+0;
    jsonData["visitJesaEggHow"]=jsonData["visitJesaEggHow"];
    jsonData["visitBssaAdults"]=jsonData["visitBssaAdults"]+0;
    jsonData["visitBssaLarvae"]=jsonData["visitBssaLarvae"]+0;
    jsonData["visitBssaEgg"]=jsonData["visitBssaEgg"]+0;
    jsonData["visitBssaEggHow"]=jsonData["visitBssaEggHow"];
    jsonData["visitFairyShrimp"]=jsonData["visitFairyShrimp"]+0;
    jsonData["visitFingerNailClams"]=jsonData["visitFingernailClam"]+0;
    jsonData["visitSpeciesOtherName"]=jsonData["visitOther"];
    jsonData["visitSpeciesComments"]=jsonData["visitMiscNotes"];
    jsonData["visitFish"] = vpS123Util.s123Bool(jsonData["visitFish"]); //'true'/'Yes' → true, 'false'/'No' → false, unanswered → null
    jsonData["visitFishCount"]=jsonData["visitFishCount"];
    jsonData["visitFishSize"]=jsonData["FishSize"];
    jsonData["visitFishSizeSmall"]=jsonData["visitFishSizeSmall"];
    jsonData["visitFishSizeMedium"]=jsonData["visitFishSizeMedium"];
    jsonData["visitFishSizeLarge"]=jsonData["visitFishSizeLarge"];
    /*
      Last step before the row is written: reconcile every controlled-vocabulary
      answer to its canonical spelling, and resolve visitLocatePool's seven
      spellings of three states to a nullable boolean.

      Survey123 is the origin of most of the drift migration 023 had to clean
      up -- it sends multi-select answers JSON-array-wrapped ('["Leaf litter"]'),
      and its own option labels have diverged from the VPAtlas form's over time
      ("Prior knowledge of site" against "Prior Knowledge"). Every one of those
      lands in a column the visit form matches with an exact string comparison,
      so an unreconciled value opens the form with the answer missing.

      Normalising here rather than at read time means the database itself stays
      clean and every consumer -- form, GeoJSON, shapefile, OGC -- inherits it.
    */
    normalizeVisit(jsonData);

    return jsonData;
}

/*
https://services1.arcgis.com/d3OaJoSAh2eh6OA9/ArcGIS/rest/services/service_71386df693ec4db8868d7a7c64c50761/
FeatureServer/[1,2,3,4,5,6,7,8]/
queryAttachments
?objectIds=1&globalIds=&returnUrl=true&f=pjson

To get attachments for a VPVisit
- required: objectId from the parent Visit
- optional: featureId of featureServer to limit results to a single repeatTable
  - featureId == [1, 2, 3, ...8] for VPVisit

Without a featureId, getAttachments loops over all featureIds for VPVisit.
*/
function getAttachments(req) {
  return new Promise(async (resolve, reject) => {
    var parentId = 0, atchArr = [], atchErr = [];
    if (!req.query.serviceId) {req.query.serviceId = defaultServiceId;}

    // Discover the service's actual relationships at runtime. For VPVisit the
    // relationshipId range is 9..16 (mapping to repeat-table layers 1..8),
    // NOT 1..8 — Esri started numbering at 9 for this service for whatever
    // reason. The hard-coded "loop 1..maximumFeatureId" was silently returning
    // zero attachments for every visit because the queryRelatedRecords call
    // for relationshipId=1..8 errored with "Unable to perform query." Using
    // the discovered list works for any service layout, visit or survey.
    var rels = [];
    try {
      rels = await vpS123Util.getRelationships(req.query.serviceId);
    } catch (err) {
      console.log('vpVisit.s123.service::getAttachments | getRelationships ERROR', err.message || err);
      atchErr.push(`getRelationships: ${err.message || err}`);
    }

    // Caller can still scope to a single relationship via req.query.featureId.
    if (req.query.featureId) {
      rels = rels.filter(r => Number(r.id) === Number(req.query.featureId));
    }

    for (var i = 0; i < rels.length; i++) {
      var rel = rels[i];
      req.query.featureId = rel.id;                       // relationshipId on layer 0
      req.query.attachmentLayerId = rel.relatedTableId;   // the actual table layer that owns the records + attachments
      await vpS123Util.getRepeatAttachments(req.query)
        .then(jsonParent => {
          parentId = jsonParent.parentObjectId;
          // Re-tag featureServerId to the relatedTableId so attachFeatureIds
          // (keyed 1..8) resolves to the right species code in upsertAttachments.
          (jsonParent.attachmentInfos || []).forEach(a => { a.featureServerId = rel.relatedTableId; });
          atchArr = atchArr.concat(jsonParent.attachmentInfos);
          console.log(`vpVisit.s123.service::getAttachments | rel ${rel.id} (${rel.name}) -> table ${rel.relatedTableId}: ${(jsonParent.attachmentInfos||[]).length} attachments`);
        })
        .catch(err => {
          console.log(`vpVisit.s123.service::getAttachments | rel ${rel.id} (${rel.name}) ERROR`, err.message);
          atchErr.push(err.message);
        });
    }

    console.log('vpVisit.s123.service::getAttachments | ERRORS', atchErr);
    console.log('vpVisit.s123.service::getAttachments | RESULTS', `${atchArr.length} attachments for parentObjectId=${parentId}`);
    resolve({ parentObjectId: parentId, attachmentInfos: atchArr });
  }); //end promise
}

function getUpsertAttachments(req) {
  return new Promise((resolve, reject) => {
    if (!req.query.objectId && !req.query.globalId && !req.query.visitId) {
      reject({message:`visitId and vistitObjectId and visitGlobalId missing. Cannot upsert attachments without at least one.`});
    };
    getVisitIdFromS123Id(req.query)
      .then(visitId => {
        req.query.visitId = visitId;
        if (!req.query.serviceId) {req.query.serviceId = defaultServiceId;}
        getAttachments(req)
          .then(jsonParent => { //this getAttachments now retruns an array of attachmentInfos within a parent object
            console.log('vpVisit.s123.service::getUpsertAttachments | SUCCESS', jsonParent);
            upsertAttachments(req, jsonParent)
              .then(res => {resolve(res);})
              .catch(err => {reject(err);})
          })
          .catch(err => {
            console.log('vpVisit.s123.service::getUpsertS123Attachments | ERROR', err.message);
            reject(err);
          });
      })
      .catch(err => {
        reject({message:`No parent visit in database. Cannot upsert attachments for parent objectId ${req.query.objectId} or globalId ${req.query.globalId}`});
      })
    }); //end promise
}

function getVisitIdFromS123Id(qry) {
  return new Promise((resolve, reject) => {
    if (qry.visitId > 0) {
      console.log('getVisitIdFromS123Id | INPUT visitId:', qry.visitId);
      resolve(qry.visitId);
    } else if (qry.objectId) {
      query(`SELECT "visitId" FROM vpvisit WHERE "visitObjectId"=$1`, [qry.objectId])
        .then(res => {
          const id = res.rowCount?res.rows[0].visitId:0;
          console.log('getVisitIdFromS123Id | INPUT objectId:', qry.objectId, ' | RESULT:', res.rowCount?res.rows[0].visitId:0);
          if (id) {resolve(id);}
          else {reject(0);}
        })
        .catch(err => {
          console.log('getVisitIdFromS123Id | ERROR:', err.message);
          resolve(0);
       });
    } else if (qry.globalId) {
      query(`SELECT "visitId" FROM vpvisit WHERE "visitGlobalId"=$1`, [qry.globalId])
        .then(res => {
          const id = res.rowCount?res.rows[0].visitId:0;
          console.log('getVisitIdFromS123Id | INPUT globalId:', qry.globalId, ' | RESULT:', res.rowCount?res.rows[0].visitId:0);
          if (id) {resolve(id);}
          else {reject(0);}
        })
        .catch(err => {
          console.log('getVisitIdFromS123Id | ERROR:', err.message);
          resolve(0);
       });
     } else {
       console.log('getVisitIdFromS123Id | ERROR: visitId, objectId, or globalId not found in request object.');
       reject(0);
     }//end else
   }); //end promise
}

/*
  INSERT or UPDATE an array of attachmentInfos for a single visitId into the new
  table vpvisit_photos.
*/
function upsertAttachments(req, jsonParent) {
  var update = 0;
  return new Promise((resolve, reject) => {
    if (!req.query.visitId) {reject({message:'visitId required to Upsert attachments.'})}
    try {
      // The UI sends update=false as the string 'false'; only 'true' overwrites.
      if (req.query) {update = String(req.query.update) === 'true';}
      //const typeArr = ['WOFR','SPSA','JESA','BLSA','BSSA','FASH','CDFY','FNC','OTHER','POOL'];
      var valArr = [];
      var jsonArr = jsonParent.attachmentInfos;
      console.log('upsertAttachments | jsonArr', jsonArr);
      for (i=0; i<jsonArr.length; i++) { //iterate over jsonData objects in jsonArray
        var photoRow = {}; //single object of colum:value pairs for one insert row into vpvisit_photos
        photoRow['visitPhotoVisitId']=req.query.visitId;
        photoRow['visitPhotoUrl']=jsonArr[i].url;
        photoRow['visitPhotoName']=jsonArr[i].name;
        photoRow['visitPhotoSpecies']=attachFeatureIds[jsonArr[i].featureServerId]; //we set this now for each attachmentInfo in vpS123.service::getFeatureAttachmentInfo(...)
/*
        var type = 'UNKNOWN';
        var keyw = jsonArr[i].keywords.toUpperCase();
        for (j=0; j<typeArr.length; j++) {
          type = keyw.includes(typeArr[j])?typeArr[j]:'UNKNOWN';
        }
        photoRow['visitPhotoSpecies']=type;
*/
        valArr.push(photoRow);
      } //end for loop

      // Nothing to insert: short-circuit. pg-promise's helpers.insert() throws
      // on empty input ("Cannot generate an INSERT from an empty array"), which
      // before this guard surfaced as a "MIXED RESULTS" rejection on every
      // visit that simply had no attachments — hiding the no-op behind what
      // looked like a generic failure.
      if (!valArr.length) {
        console.log('vpVisit.s123.service::upsertAttachments | no attachments to insert for visitId', req.query.visitId);
        resolve([]);
        return;
      }
      var columns = [];
      var query = null;
      var photoColumns = tableColumns['vpvisit_photos']; //make a copy so it can be altered in case of UPDATE, below.
      //https://stackoverflow.com/questions/37300997/multi-row-insert-with-pg-promise
      columns = new db.pgp.helpers.ColumnSet(photoColumns, {table: 'vpvisit_photos'});
      query = db.pgp.helpers.insert(valArr, columns);
      // Photos already imported are skipped (or refreshed, with update), so
      // importing a visit's photos again never fails on a duplicate.
      query += update
        ? `
        ON CONFLICT ON CONSTRAINT "vpvisit_photos_unique_visitId_species_url"
        DO UPDATE SET ("${photoColumns.join('","')}")=(EXCLUDED."${photoColumns.join('",EXCLUDED."')}")`
        : ` ON CONFLICT ON CONSTRAINT "vpvisit_photos_unique_visitId_species_url" DO NOTHING`;
      query += ' RETURNING *';
      console.log('vpVisit.s123.service::upsertAttachments | query', query); //verbatim query with values for testing
      //console.log('vpVisit.s123.service::upsertAttachments | columns', columns);
      //console.log('vpVisit.s123.service::upsertAttachments | values', valArr);
      db.pgpDb.any(query) //'any': DO NOTHING returns no row for a photo already there
        .then(res => {
          console.log('vpVisit.s123.service::upsertAttachments | pgpDb SUCCESS', res);
          resolve(res);
        })
        .catch(err => {
          console.log('vpVisit.s123.service::upsertAttachments| pgpDb ERROR', err.message);
          reject(err);
        }); //end pgpDb
    } catch (err) {
      console.log('vpVisit.s123.service::upsertAttachments | try-catch ERROR', err.message);
      reject(err);
    }
  }); //end Promise
}

/*
  Import every Survey123 photo whose visit is in VPAtlas but whose photo isn't.

  Visits imported before 2026-05-26 never got their photos: the importer
  asked for repeat-table relationships 1..8, the visit service numbers them
  9..16, and every request failed quietly. Importing a visit again doesn't
  help either, since an existing visit stops the import before the photo
  step. This reads all of the service's photos in bulk (vpS123.service
  getAllRepeatAttachments) and adds the missing ones. The URL is built the
  same way as the per-visit import's, so photos already there are skipped
  by the unique (visitId, species, url) constraint. Safe to run any time.
*/
async function importMissingPhotos(req) {
  const serviceId = req.query.serviceId || defaultServiceId;
  const atts = await vpS123Util.getAllRepeatAttachments(serviceId);
  const visits = await query(`SELECT "visitId", "visitGlobalId"::text AS gid FROM vpvisit WHERE "visitGlobalId" IS NOT NULL`);
  const visitOf = {};
  visits.rows.forEach(r => { visitOf[r.gid.toLowerCase()] = r.visitId; });

  const rows = [], notImported = new Set();
  let unlinked = 0;
  for (const a of atts) {
    const species = attachFeatureIds[a.tableId];
    if (!a.parentGlobalId || !species) { unlinked++; continue; }
    const visitId = visitOf[a.parentGlobalId];
    if (!visitId) { notImported.add(a.parentGlobalId); continue; }
    rows.push({ visitPhotoVisitId: visitId, visitPhotoSpecies: species, visitPhotoUrl: a.url, visitPhotoName: a.name });
  }

  let added = [];
  if (rows.length) {
    const cs = new db.pgp.helpers.ColumnSet(['visitPhotoVisitId', 'visitPhotoSpecies', 'visitPhotoUrl', 'visitPhotoName'], { table: 'vpvisit_photos' });
    added = await db.pgpDb.any(db.pgp.helpers.insert(rows, cs)
      + ' ON CONFLICT ON CONSTRAINT "vpvisit_photos_unique_visitId_species_url" DO NOTHING'
      + ' RETURNING "visitPhotoVisitId", "visitPhotoSpecies", "visitPhotoUrl"');
  }
  const result = {
    serviceId,
    photosInSurvey123: atts.length,
    photosForImportedVisits: rows.length,
    added: added.length,
    alreadyImported: rows.length - added.length,
    visitsGivenPhotos: new Set(added.map(r => r.visitPhotoVisitId)).size,
    photosForVisitsNotImported: atts.length - rows.length - unlinked,
    visitsNotImported: notImported.size,
    unlinked
  };
  console.log('vpVisit.s123.service::importMissingPhotos |', result);
  return result;
}

/*
  Original Visit Photo Attachment Update, to update vpvisit table single-photo columns.
  This is deprecated and was not designed to use the VPVisit repeatTable S123 services.

  Inserting one photo from S123 feature API like this:
  https://services1.arcgis.com/d3OaJoSAh2eh6OA9/ArcGIS/rest/services/service_71386df693ec4db8868d7a7c64c50761/FeatureServer/8/5/attachments?f=pjson
  {
    "attachmentInfos" : [
      {
        "id" : 5,
        "globalId" : "660111a9-7f53-4e61-8eb7-92e8153df02d",
        "parentGlobalId" : "ddcb3d24-e116-41a1-8a3e-7978a4508670",
        "name" : "visitPhotoSpecies.POOL-20220320-130145.jpg",
        "contentType" : "image/jpeg",
        "size" : 208128,
        "keywords" : "visitPhotoSpecies.POOL",
        "exifInfo" : null
      }
    ]
  }
  But we don't get an explicit URL. So: vpS123.service constructs a URL from featureId and objectIds of attachments.
  */
function updateVisitAttachment(req, jsonArr) {
  return new Promise((resolve, reject) => {
    if (!req.query.visitId) {reject({message:'visitId required to Update attachments.'})}
    try {
      const typeArr = ['WOFR','SPSA','JESA','BLSA','FASH','CDFY','CLAM','OTHER','POOL'];
      var valArr = [];
      console.log('updateAttachment | jsonArr', jsonArr);
//      for (i=0; i<jsonArr.length; i++) { //iterate over objects in jsonArr
        var jsonInfo = jsonArr[i];
        var photoRow = {}; //single object of colum:value pairs for one insert row into vpvisit_photos
        photoRow['visitId']=req.query.visitId;
        var type = 'UNKNOWN';
        var keyw = jsonInfo.keywords.toUpperCase();
        for (j=0; j<typeArr.length; j++) {
          type = keyw.includes(typeArr[j])?typeArr[j]:'UNKNOWN';
        }
        switch(type) {
          case 'POOL':
            photoRow['visitPoolPhoto']=jsonInfo.url;
            break;
          case 'WOFR':
            photoRow['visitWoodFrogPhoto']=jsonInfo.url;
            break;
          case 'SPSA':
            photoRow['visitSpsPhoto']=jsonInfo.url;
            break;
          case 'JESA':
            photoRow['visitJesaPhoto']=jsonInfo.url;
            break;
          case 'BLSA':
            photoRow['visitBssaPhoto']=jsonInfo.url;
            break;
          case 'FASH':
            photoRow['visitFairyShrimpPhoto']=jsonInfo.url;
            break;
          case 'CLAM':
            photoRow['visitFingerNailClamsPhoto']=jsonInfo.url;
            break;
          case 'OTHER':
          case 'UNKNOWN':
            photoRow['visitSpeciesOtherPhoto']=jsonInfo.url;
            break;
        } //end switch
/*
        valArr.push(photoRow);
      } //end for loop
*/
      var columns = [];
      var query = null;
      var photoColumns = tableColumns['vpvisit']; //make a copy so it can be altered in case of UPDATE, below.
      //https://stackoverflow.com/questions/37300997/multi-row-insert-with-pg-promise
      columns = new db.pgp.helpers.ColumnSet(photoColumns, {table: 'vpvisit'});
      query = db.pgp.helpers.update(valArr, columns);
      query += ' RETURNING "visitId", ';
      console.log('vpVisit.s123.service::updateAttachment | query', query); //verbatim query with values for testing
      //console.log('vpVisit.s123.service::updateAttachment | columns', columns);
      //console.log('vpVisit.s123.service::updateAttachment | values', valArr);
      db.pgpDb.many(query) //'many' for expected return values
        .then(res => {
          console.log('vpVisit.s123.service::updateAttachment | pgpDb SUCCESS', res);
          resolve(res);
        })
        .catch(err => {
          console.log('vpVisit.s123.service::updateAttachment | pgpDb ERROR', err.message);
          reject(err);
        }); //end pgpDb
    } catch (err) {
      console.log('vpVisit.s123.service::updateAttachment | try-catch ERROR', err.message);
      reject(err);
    }
  }); //end Promise
}
