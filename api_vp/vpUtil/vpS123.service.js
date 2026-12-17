const fetch = require('node-fetch')
const apiUrl = 'https://services1.arcgis.com/d3OaJoSAh2eh6OA9/ArcGIS/rest/services';

module.exports = {
    getData,
    getAttachments,
    getDirectAttachment,        //query attachments directly attached to Surveys, ie. attachments to featureId==0
    getRepeatAttachments,       //query attachments to repeatTables
    getFeatureAttachmentInfo,   //hits ${srvId}/FeatureServer/${fetId}/${objId}/attachments; returns the InfoObjs the visit/survey upsert paths expect
    getRelationships,           //discover the [{id, relatedTableId, name}] list from FeatureServer/0?f=pjson, cached per serviceId
    getAllRepeatAttachments,    //every attachment on every repeat table of a service, in a few bulk requests
    attachmentUrl,              //the URL we store for an attachment (vpvisit_photos/vpsurvey_photos dedupe on it)
    s123Bool                    //a Survey123 yes/no answer as true, false, or null when unanswered
  };

/*
  Survey123 yes/no questions arrive as text. The visit form's Fish question
  uses codes 'true'/'false', some older submissions say 'Yes'/'No', and an
  unanswered question is null. The original import used !!value, which made
  every non-empty answer (including 'false' and 'No') true.
  Unanswered stays null: "not answered" is not "no".
*/
function s123Bool(v) {
  if (v === true || v === false) return v;
  if (v === null || v === undefined) return null;
  const s = String(v).trim().toLowerCase();
  if (['true', 'yes', 'y', '1'].includes(s)) return true;
  if (['false', 'no', 'n', '0'].includes(s)) return false;
  return null;
}

function attachmentUrl(srvId, layerId, objId, attId) {
  return `${apiUrl}/${srvId}/FeatureServer/${layerId}/${objId}/attachments/${attId}`;
}

// =============================================================================
// RELATIONSHIP DISCOVERY
// -----------------------------------------------------------------------------
// FeatureServer/0's relationships[] tells us how `relationshipId` (used by
// queryRelatedRecords on layer 0) maps to `relatedTableId` (the actual repeat-
// table layer that holds the records AND their attachments). For VPSurvey the
// two happen to be equal (1==1, 2==2, …, 7==7). For VPVisit they are NOT —
// the visit service's relationship IDs start at 9 (9→1, 10→2, …, 16→8). The
// old hard-coded "loop 1..maximumFeatureId" worked for surveys by luck and
// silently fetched zero attachments for every visit.
//
// Cache per serviceId so we only hit the metadata endpoint once per process.
// =============================================================================
const _relationshipCache = {};

function getRelationships(srvId) {
  return new Promise((resolve, reject) => {
    if (!srvId) return reject({ message: 'Please provide an S123 serviceId' });
    if (_relationshipCache[srvId]) return resolve(_relationshipCache[srvId]);
    const url = `${apiUrl}/${srvId}/FeatureServer/0?f=pjson`;
    fetch(url)
      .then(res => res.json())
      .then(json => {
        if (json.error) {
          console.log('vpS123.service::getRelationships | ERROR', json.error);
          return reject(json.error);
        }
        const rels = (json.relationships || []).map(r => ({
          id: r.id,
          relatedTableId: r.relatedTableId,
          name: r.name
        }));
        _relationshipCache[srvId] = rels;
        console.log(`vpS123.service::getRelationships | ${srvId} → ${rels.length} relationships`,
          rels.map(r => `${r.id}->${r.relatedTableId}(${r.name})`).join(', '));
        resolve(rels);
      })
      .catch(err => reject(err));
  });
}

/*
https://services1.arcgis.com/d3OaJoSAh2eh6OA9/ArcGIS/rest/services/
service_fae86d23c46e403aa0dae67596be6073
/FeatureServer/
0/ <-featureId
1 <-objectId
?f=pjson
*/
function getData(qry) {
  console.log('vpS123.service::getData | query', qry);
  var srvId = qry.serviceId?qry.serviceId:''; //test: 'service_e4f2a9746905471a9bb0d7a2d3d2c2a1'; //VPMonDataSheet
  var fetId = qry.featureId?qry.featureId:0; //S123 parent services, for getting data, have featureId==0 (we hope!)
  var objId = qry.objectId?qry.objectId:0;
  var args = 'f=pjson';

  return new Promise((resolve, reject) => {
    if (!srvId) reject({message:'Please provide an S123 serviceId'});
    if (!objId) reject({message:'Please provide an S123 objectId'});
    const url = `${apiUrl}/${srvId}/FeatureServer/${fetId}/${objId}?${args}`;
    console.log('vpS123.service::getData | NOTICE', url);
    fetch(url)
      .then(res => res.json()) //this step is necessary when using fetch. without it, result is garbage.
      .then(json => {
        if (json.error) {
          json.error.hint = json.error.message;
          json.error.objectId = objId;
          json.error.dataUrl = url;
          json.error.detail = json.error.details;
          console.log('vpS123.service::getData | ERROR', json);
          reject(json.error);
        } else {
          json.feature.attributes.dataUrl = url;
          console.log('vpS123.service::getData | SUCCESS', json.feature.attributes);
          resolve(json.feature.attributes);
        }
      })
      .catch(err => {
        console.log('vpS123.service::getData | ERROR', err.message);
        reject(err);
      })
  });
}
/*
Get attachments made directly to a survey feature's object.

https://services1.arcgis.com/d3OaJoSAh2eh6OA9/ArcGIS/rest/services/
service_fae86d23c46e403aa0dae67596be6073/
FeatureServer/[1,2,3,4,5,6,7,{8}]/
queryAttachments
?globalIds=8686c8e5-546d-486c-a85f-836554992a64
&returnUrl=true
&f=pjson

Finding attachments to repeatTables using globalIds DOES NOT WORK.

When an attachment is to a feature itself, use this function. You can use
globalId or objectId to query attachments.
*/
function getDirectAttachment (qry={}) {
  var srvId = qry.serviceId?qry.serviceId:''; //test: "service_e4f2a9746905471a9bb0d7a2d3d2c2a1"; //VPMonDataSheet
  var fetId = qry.featureId?qry.featureId:''; //S123 attachments can be on featureLayers with values > 0
  var objId = qry.objectId?qry.objectId:'';
  var gblId = qry.globalId?qry.globalId:'';//test: "8686c8e5-546d-486c-a85f-836554992a64";
  var args = '&returnUrl=true&f=pjson';

  return new Promise((resolve, reject) => {
    if (!srvId) reject({message:'Please provide an S123 serviceId'});
    if (!fetId) reject({message:'Please provide an S123 featureId'});
    if (!objId && !gblId) reject({message:'Please provide an S123 objectId or globalId'});
    const url = `${apiUrl}/${srvId}/FeatureServer/${fetId}/queryAttachments?objectIds=${objId}&globalIds=${gblId}&${args}`;
    console.log('vpS123.service::getDirectAttachment | URL', url);
    fetch(url)
      .then(res => res.json()) //this step is necessary when using fetch. without it, result is garbage.
      .then(json => {
        if (json.error) { //successful http query, incorrect query structure (eg. req attach from featureLayer==0 for service having none)
          json.error.hint = url;
          json.error.detail = json.error.details;
          console.log('vpS123.service::getDirectAttachment | ERROR', json);
          reject(json.error);
        } else {
          if (json.attachmentGroups.length) { //there are attachments
            console.log('vpS123.service::getDirectAttachment | SUCCESS', json.attachmentGroups);
            resolve(json.attachmentGroups);
          } else {
            console.log('vpS123.service::getDirectAttachment | NOT FOUND', json.attachmentGroups);
            reject({message:`No attachments found for ${gblId?"globalId:"+gblId:"objectId:"+objId}`, hint:url});
          }
        }
      })
      .catch(err => {
        console.log('vpS123.service::getDirectAttachment | ERROR', err.message);
        reject(err);
      })
  });
}

/*
Get repeatTable objectIds for a parentObjectId and a featureId using 'queryRelatedRecords'.

https://services1.arcgis.com/d3OaJoSAh2eh6OA9/ArcGIS/rest/services/service_71386df693ec4db8868d7a7c64c50761/FeatureServer/0
/queryRelatedRecords
?objectIds=1 <--the parent survey objectId
&relationshipId=8 <--the repeatTable featureId
&f=pjson

Sample result for parentObjectid==3 having 2 attachment objects:
{
  "fields" : [],
  "relatedRecordGroups" : [
    {
      "objectId" : 3,
      "relatedRecords" : [
        {"attributes" : {"objectid" : 4}}
        {"attributes" : {"objectid" : 5}}
      ]
    }
  ]
}
*/
function getRepeatAttachments (qry={}) {
  var srvId = qry.serviceId?qry.serviceId:''; //test: "service_e4f2a9746905471a9bb0d7a2d3d2c2a1"; //VPMonDataSheet
  // `fetId` is the relationshipId on FeatureServer/0 used by queryRelatedRecords.
  var fetId = qry.featureId?qry.featureId:'';
  // `atchLayerId` is the actual FeatureServer layer the related records (and
  // their attachments) live on. For VPSurvey it equals the relationshipId; for
  // VPVisit it does NOT — so the caller must pass it explicitly when the two
  // diverge. If absent, fall back to fetId (preserves the old behavior for
  // services where they match).
  var atchLayerId = (qry.attachmentLayerId !== undefined && qry.attachmentLayerId !== null && qry.attachmentLayerId !== '')
    ? qry.attachmentLayerId
    : fetId;
  var objId = qry.objectId?qry.objectId:'';
  var args = 'f=pjson';

  return new Promise((resolve, reject) => {
    if (!srvId) reject({message:'Please provide an S123 serviceId'});
    if (!fetId) reject({message:'Please provide an S123 featureId'});
    if (!objId) reject({message:'Please provide an S123 objectId'});
    const url = `${apiUrl}/${srvId}/FeatureServer/0/queryRelatedRecords?objectIds=${objId}&relationshipId=${fetId}&${args}`;
    console.log('vpS123.service::getRepeatAttachments | URL', url);
    fetch(url)
      .then(res => res.json()) //this step is necessary when using fetch. without it, result is garbage.
      .then(async json => {
        if (json.error) { //successful http query, incorrect query structure (eg. req attach from featureLayer==0 for service having none)
          json.error.hint = url;
          json.error.detail = json.error.details;
          console.log(`vpS123.service::getRepeatAttachments | ERROR | parentObjectId:${objId} | relationshipId:${fetId}`, json);
          reject(json.error);
        } else {
          if (json.relatedRecordGroups && json.relatedRecordGroups.length) { //there are attachments
            const pObjId = json.relatedRecordGroups[0].objectId;
            const relRec = json.relatedRecordGroups[0].relatedRecords;
            var arrIds = []; //array of related objectIds
            for (i=0; i<relRec.length; i++) {
              arrIds.push(relRec[i].attributes.objectid);
            }
            console.log(`vpS123.service::getRepeatAttachments | SUCCESS | parentObjectId:${pObjId} | relationshipId:${fetId} | atchLayerId:${atchLayerId} | objectIds:`, arrIds);
            var arrInfo = [];
            for (let i=0; i<arrIds.length; i++) { //with await, here, the for entire for loop blocks until it's done
              // Attachments live on the related TABLE layer, not the relationship id.
              await getFeatureAttachmentInfo(srvId, atchLayerId, arrIds[i])
                .then(infos => {
                  arrInfo = arrInfo.concat(infos); //we expect an array of attachment infos
                })
                .catch(err => {console.log(err);})
            } //...which allows the resolve, below, to return an array of attachmentInfos
            resolve({parentObjectId:pObjId,featureId:fetId,attachmentLayerId:atchLayerId,objectIds:arrIds,attachmentInfos:arrInfo});
          } else {
            console.log('vpS123.service::getRepeatAttachments | NOT FOUND', json.relatedRecordGroups);
            reject({message:`No related records found for parentObjectId:${objId} | relationshipId:${fetId}`, hint:url});
          }
        }
      })
      .catch(err => {
        console.log(`vpS123.service::getRepeatAttachments | try-catch ERROR | parentObjectId:${objId} | relationshipId:${fetId}`, err.message);
        reject(err);
      })
  });
}

function getAttachments(req) {
  return getRepeatAttachments(req);
}

/*
{
  "attachmentInfos" : [
    {
      "id" : 1,
      "globalId" : "cca5310b-2155-42e9-8e10-3d871a4b9702",
      "parentGlobalId" : "17cc4b55-612a-48da-8dc3-7394d5ca165b",
      "name" : "055DF978-8366-4AD1-9662-DCE74D5BC2CE.jpeg",
      "contentType" : "image/jpeg",
      "size" : 855368,
      "keywords" : "surveyPhotoSpecies.POOL",
      "exifInfo" : null
    }
  ]
}
*/
function getFeatureAttachmentInfo(srvId, fetId, objId) {
  return new Promise((resolve, reject) => {
    const url = `${apiUrl}/${srvId}/FeatureServer/${fetId}/${objId}/attachments?f=pjson`;
    console.log('vpS123.service::getFeatureAttachmentInfo | URL', url);
    fetch(url)
      .then(res => res.json()) //this step is necessary when using fetch. without it, result is garbage.
      .then(json => {
        if (json.error) { //successful http query, incorrect query structure (eg. req attach from featureLayer==0 for service having none)
          json.error.hint = url;
          json.error.detail = json.error.details;
          console.log('vpS123.service::getFeatureAttachmentInfo | ERROR', json);
          reject(json.error);
        } else {
          var arr = json.attachmentInfos;
          for (i=0; i<arr.length; i++) { //iterate over infos
            arr[i].url = attachmentUrl(srvId, fetId, objId, arr[i].id);
            arr[i].featureServerId = fetId;
          }
          console.log(`vpS123.service::getFeatureAttachmentInfo | FOUND ${arr.length} attachmentInfos`, arr);
          resolve(arr);
        }
      })
      .catch(err => {
        console.log(`vpS123.service::getFeatureAttachmentInfo | try-catch ERROR`, err.message);
        reject(err);
      })
  });
}

/*
  Every attachment on every repeat table of a service, without walking the
  parent features one by one. Per repeat table: one query for its records'
  parentglobalid (which parent visit/survey a record belongs to) and one
  queryAttachments for all of its attachments. ~16 requests for VPVisit,
  however many submissions there are.

  Returns [{ tableId, relationshipName, recordObjectId, parentGlobalId,
             id, name, contentType, size, keywords, url }]
  parentGlobalId is lower-case without braces, to match a uuid column cast
  to text.
*/
async function getAllRepeatAttachments(srvId) {
  if (!srvId) throw { message: 'Please provide an S123 serviceId' };
  const rels = await getRelationships(srvId);
  const out = [];
  for (const rel of rels) {
    const layer = `${apiUrl}/${srvId}/FeatureServer/${rel.relatedTableId}`;
    const records = await _pagedQuery(`${layer}/query?where=1%3D1&outFields=*&returnGeometry=false`, 'features');
    const parentOf = {};
    for (const r of records) {
      const a = r.attributes || {};
      const oidKey = Object.keys(a).find(k => k.toLowerCase() === 'objectid');
      const pgKey = Object.keys(a).find(k => k.toLowerCase() === 'parentglobalid');
      if (oidKey && pgKey && a[pgKey]) parentOf[a[oidKey]] = String(a[pgKey]).toLowerCase().replace(/[{}]/g, '');
    }
    const groups = await _pagedQuery(`${layer}/queryAttachments?definitionExpression=1%3D1`, 'attachmentGroups');
    for (const g of groups) {
      for (const info of (g.attachmentInfos || [])) {
        out.push({
          tableId: rel.relatedTableId,
          relationshipName: rel.name,
          recordObjectId: g.parentObjectId,
          parentGlobalId: parentOf[g.parentObjectId] || null,
          id: info.id,
          name: info.name,
          contentType: info.contentType,
          size: info.size,
          keywords: info.keywords,
          url: attachmentUrl(srvId, rel.relatedTableId, g.parentObjectId, info.id)
        });
      }
    }
  }
  return out;
}

// ArcGIS caps each response (maxRecordCount) and says so with
// exceededTransferLimit; page with resultOffset until it stops.
async function _pagedQuery(baseUrl, key) {
  const all = [];
  for (let offset = 0, page = 0; page < 100; page++) {
    const url = `${baseUrl}&resultOffset=${offset}&f=json`;
    const json = await fetch(url).then(res => res.json());
    if (json.error) {
      json.error.hint = url;
      throw json.error;
    }
    const items = json[key] || [];
    all.push(...items);
    if (!json.exceededTransferLimit || !items.length) break;
    offset += items.length;
  }
  return all;
}
