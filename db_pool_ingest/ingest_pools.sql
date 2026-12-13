-- =============================================================================
-- ingest_pools.sql — the database half of ingest_pools.sh. Not run directly.
--
-- ingest_pools.sh streams psql: \set lines, then the "STAGE" part below
-- (ending in COPY ... FROM STDIN), the CSV rows, a "\." line, then the
-- "CHECK + INSERT" part. Everything runs in ONE transaction that ends in
-- COMMIT only when :apply is true, so a dry run exercises the real insert
-- and triggers (town lookup included) and then rolls it all back.
--
-- psql variables (set by the runner):
--   source       mappedSource value; identifies the batch (default: file name)
--   mapped_by    mappedByUser value (VCGI_RemoteSensing)
--   mapped_date  mappedDateText (YYYY-MM-DD)
--   near_m       metres: report new points this close to an existing pool
--   exclude_near true → don't insert those points
--   apply        true → COMMIT, false → ROLLBACK
-- =============================================================================

--@@STAGE
\set ON_ERROR_STOP 1
SET client_min_messages = warning;   -- vpmapped triggers RAISE NOTICE per row
\pset footer off

BEGIN;

CREATE TEMP TABLE ingest_stage (
    pool_id text PRIMARY KEY,
    method  text NOT NULL,
    lon     numeric(11,8) NOT NULL,
    lat     numeric(11,8) NOT NULL,
    geom    geometry(Point,4326)
) ON COMMIT DROP;

COPY ingest_stage (pool_id, method, lon, lat) FROM STDIN WITH (FORMAT csv);
--@@CHECK
UPDATE ingest_stage SET geom = ST_SetSRID(ST_MakePoint(lon, lat), 4326);
CREATE INDEX ON ingest_stage USING gist (geom);
ANALYZE ingest_stage;

\echo
\echo '=== Batch' :'source' '==='
SELECT count(*) AS features_in_file FROM ingest_stage;
SELECT method AS "MapMethod", count(*) AS n FROM ingest_stage GROUP BY 1 ORDER BY 2 DESC;

-- ---- Hard failures: abort the whole transaction --------------------------
DO $$
DECLARE bad text;
BEGIN
    SELECT string_agg(DISTINCT method, ', ') INTO bad
    FROM ingest_stage
    WHERE method NOT IN (SELECT unnest(enum_range(NULL::vp_mapped_method))::text);
    IF bad IS NOT NULL THEN
        RAISE EXCEPTION 'MapMethod value(s) not in vp_mapped_method enum: %. '
            'Add them with ALTER TYPE vp_mapped_method ADD VALUE ... first.', bad;
    END IF;
END $$;

-- An ID already in vpmapped from a DIFFERENT source is a real collision
-- (same ID, different pool). Same source = this batch was loaded before;
-- those rows are skipped so a re-run is harmless.
SELECT count(*) > 0 AS has_collision
FROM ingest_stage s JOIN vpmapped m ON m."mappedPoolId" = s.pool_id
WHERE m."mappedSource" IS DISTINCT FROM :'source' \gset
\if :has_collision
    \echo
    \echo 'ABORT: pool IDs already exist in vpmapped from another source. First few:'
    SELECT s.pool_id, m."mappedSource" AS existing_source, m."mappedByUser"
    FROM ingest_stage s JOIN vpmapped m ON m."mappedPoolId" = s.pool_id
    WHERE m."mappedSource" IS DISTINCT FROM :'source'
    ORDER BY s.pool_id LIMIT 20;
    DO $$ BEGIN RAISE EXCEPTION 'aborted, see list above; nothing changed'; END $$;
\endif

DELETE FROM ingest_stage s USING vpmapped m
WHERE m."mappedPoolId" = s.pool_id;
SELECT count(*) AS to_insert FROM ingest_stage \gset
\echo
\echo 'New pools to insert (IDs not already present):' :to_insert

-- ---- Proximity: possible duplicates of pools already in the atlas --------
-- Index prefilter in degrees (1 m < 1/78000 deg of longitude at VT's
-- northern border), then exact metres on the spheroid.
CREATE TEMP TABLE ingest_near ON COMMIT DROP AS
SELECT DISTINCT ON (s.pool_id)
       s.pool_id, s.method,
       m."mappedPoolId" AS existing_pool, m."mappedMethod" AS existing_method,
       m."mappedPoolStatus" AS existing_status,
       round(ST_Distance(s.geom::geography, m."mappedPoolLocation"::geography)::numeric, 1) AS metres
FROM ingest_stage s
JOIN vpmapped m
  ON ST_DWithin(s.geom, m."mappedPoolLocation", :near_m / 78000.0)
 AND ST_DWithin(s.geom::geography, m."mappedPoolLocation"::geography, :near_m)
ORDER BY s.pool_id, ST_Distance(s.geom::geography, m."mappedPoolLocation"::geography);

\echo
\echo 'New points within' :near_m 'm of an existing pool:'
SELECT existing_status, count(*) AS new_points_near
FROM ingest_near GROUP BY 1 ORDER BY 2 DESC;
SELECT * FROM ingest_near ORDER BY metres, pool_id LIMIT 40;

\echo
\echo 'Pairs of new points within' :near_m 'm of each other:'
SELECT a.pool_id AS pool_a, b.pool_id AS pool_b,
       round(ST_Distance(a.geom::geography, b.geom::geography)::numeric, 1) AS metres
FROM ingest_stage a JOIN ingest_stage b
  ON a.pool_id < b.pool_id
 AND ST_DWithin(a.geom, b.geom, :near_m / 78000.0)
 AND ST_DWithin(a.geom::geography, b.geom::geography, :near_m)
ORDER BY metres LIMIT 40;

\if :exclude_near
    DELETE FROM ingest_stage s USING ingest_near n WHERE n.pool_id = s.pool_id;
    SELECT count(*) AS to_insert FROM ingest_stage \gset
    \echo 'Excluded those near existing pools; now inserting' :to_insert
\endif

-- ---- Insert: triggers set mappedPoolLocation, mappedTownId, mappedUserId --
INSERT INTO vpmapped ("mappedPoolId", "mappedByUser", "mappedDateText",
                      "mappedLatitude", "mappedLongitude", "mappedMethod",
                      "mappedSource", "mappedPoolStatus")
SELECT pool_id, :'mapped_by', :'mapped_date'::date, lat, lon,
       method::vp_mapped_method, :'source', 'Potential'::vp_pool_status_type
FROM ingest_stage
ORDER BY pool_id;

-- ---- Post-insert validation (inside the transaction) -----------------------
\echo
\echo '=== After insert ==='
SELECT count(*) AS inserted,
       count(*) FILTER (WHERE m."mappedPoolLocation" IS NULL) AS missing_geometry,
       count(*) FILTER (WHERE m."mappedTownId" = 0) AS outside_any_town
FROM vpmapped m JOIN ingest_stage s ON s.pool_id = m."mappedPoolId";

SELECT coalesce(c."countyName", '(no town)') AS county, count(*) AS n
FROM vpmapped m
JOIN ingest_stage s ON s.pool_id = m."mappedPoolId"
LEFT JOIN vptown t ON t."townId" = m."mappedTownId" AND m."mappedTownId" > 0
LEFT JOIN vpcounty c ON c."govCountyId" = t."townCountyId"
GROUP BY 1 ORDER BY 2 DESC;

SELECT m."mappedPoolId", m."mappedLatitude", m."mappedLongitude"
FROM vpmapped m JOIN ingest_stage s ON s.pool_id = m."mappedPoolId"
WHERE m."mappedTownId" = 0 ORDER BY 1 LIMIT 20;

SELECT "mappedSource" AS source, count(*) AS rows_in_vpmapped
FROM vpmapped WHERE "mappedSource" = :'source' GROUP BY 1;

\if :apply
    COMMIT;
    \echo
    \echo 'COMMITTED.'
\else
    ROLLBACK;
    \echo
    \echo 'DRY RUN — rolled back, nothing changed. Re-run with --apply to commit.'
\endif
--@@ROLLBACK
-- Removes one batch, by mappedSource + mappedByUser. Refuses if any visit,
-- review or survey already points at one of its pools.
\set ON_ERROR_STOP 1
\pset footer off
BEGIN;

SELECT count(*) AS pools_in_batch FROM vpmapped
WHERE "mappedSource" = :'source' AND "mappedByUser" = :'mapped_by';

SELECT EXISTS (
    SELECT 1 FROM vpmapped m
    WHERE m."mappedSource" = :'source' AND m."mappedByUser" = :'mapped_by'
      AND (EXISTS (SELECT 1 FROM vpvisit  WHERE "visitPoolId"  = m."mappedPoolId")
        OR EXISTS (SELECT 1 FROM vpreview WHERE "reviewPoolId" = m."mappedPoolId")
        OR EXISTS (SELECT 1 FROM vpsurvey WHERE "surveyPoolId" = m."mappedPoolId"))
) AS has_refs \gset
\if :has_refs
    \echo 'ABORT: some pools in this batch already have visits/reviews/surveys:'
    SELECT 'vpvisit' AS tbl, "visitPoolId" AS pool_id FROM vpvisit v
      JOIN vpmapped m ON m."mappedPoolId" = v."visitPoolId"
      WHERE m."mappedSource" = :'source' AND m."mappedByUser" = :'mapped_by'
    UNION ALL
    SELECT 'vpreview', "reviewPoolId" FROM vpreview r
      JOIN vpmapped m ON m."mappedPoolId" = r."reviewPoolId"
      WHERE m."mappedSource" = :'source' AND m."mappedByUser" = :'mapped_by'
    UNION ALL
    SELECT 'vpsurvey', "surveyPoolId" FROM vpsurvey s
      JOIN vpmapped m ON m."mappedPoolId" = s."surveyPoolId"
      WHERE m."mappedSource" = :'source' AND m."mappedByUser" = :'mapped_by'
    LIMIT 20;
    DO $$ BEGIN RAISE EXCEPTION 'aborted, see list above; nothing changed'; END $$;
\endif

DELETE FROM vpmapped
WHERE "mappedSource" = :'source' AND "mappedByUser" = :'mapped_by';

\if :apply
    COMMIT;
    \echo 'COMMITTED — batch removed.'
\else
    ROLLBACK;
    \echo 'DRY RUN — rolled back, nothing removed. Re-run with --apply to commit.'
\endif
