# Remote-sensing pool ingest

Loads a batch of LiDAR / CIR / NDWI-derived **potential** pools from a GeoJSON
file into `vpmapped`. Every batch so far has come from VCGI.

**New files go in [`data_to_ingest/`](data_to_ingest/).** Once a file is loaded
on production, move it to [`data_ingested/`](data_ingested/). The README in
`data_to_ingest/` records the status of each file.

| Batch (`mappedSource`) | IDs | Count | Loaded |
|---|---|---|---|
| `New_VPs_March17_2026.geojson` | LDR1 – LDR8116 | 8116 | Mar 2026 (old one-off scripts, `VPAtlas_orig/VPAtlas-postgres-db/upgrade/db.17/`) |
| `lidar_pools/new_vps_14Dec2026.geojson` | LDR8117 – LDR9706 (37 gaps) | 1553 | Dec 2026 (this tool): biologist-deduplicated; replaces `new_vps_12Dec2026.geojson` (1590). Local dev only so far |

## Input file

A GeoJSON `FeatureCollection` of `Point`s in WGS84 lon/lat (CRS84 / EPSG:4326),
each with:

- `poolId`: `LDR<number>`, unique, and continuing on from the last batch
- `MapMethod`: a `vp_mapped_method` enum value (`LiDAR`, `LiDAR_NDWI`, `CIR`,
  `NDWI`, …). If VCGI starts using a new method, add it to the enum first
  (`ALTER TYPE vp_mapped_method ADD VALUE 'X';`).

## Procedure

```bash
# 1. Dry run on local dev. Nothing is committed. Read the report.
./db_pool_ingest/ingest_pools.sh db_pool_ingest/data_to_ingest/new_vps_DDMonYYYY.geojson --date YYYY-MM-DD

# 2. Commit on local dev, then check /explore at localhost:8090.
./db_pool_ingest/ingest_pools.sh db_pool_ingest/data_to_ingest/new_vps_DDMonYYYY.geojson --date YYYY-MM-DD --apply

# 3. On the server, after a git pull (and copying the GeoJSON over if it isn't in git):
#    dry run first, then --apply. Use --container db_vp_prod for production,
#    which needs an explicit "deploy to prod" OK (see CLAUDE.md).
./db_pool_ingest/ingest_pools.sh db_pool_ingest/data_to_ingest/new_vps_DDMonYYYY.geojson --date YYYY-MM-DD --container db_vp_prod

# 4. Once it's on prod: move the file to data_ingested/ and update its README row.
```

`--date` sets `mappedDateText`. Use the date VCGI delivered the file.
`mappedSource` defaults to the file name, and that is how a batch is identified
later. Keep the file name unchanged across environments so the batch is
identified the same way everywhere.

### What it checks

Run by [`geojson_to_csv.py`](geojson_to_csv.py) before anything reaches the
database:
- Every feature is a Point, inside a Vermont bounding box (this catches swapped
  lat/lon and projected coordinates), with an `LDR<n>` ID and a method.
- There are no duplicate IDs in the file.

Run in the database, in one transaction ([`ingest_pools.sql`](ingest_pools.sql)):
- **Aborts** if a method isn't in the enum, or if a pool ID already exists from
  a *different* source (a real ID collision).
- **Skips** IDs already loaded from the *same* source, so a re-run is harmless.
- **Reports** new points within `--near-metres` (default 15) of an existing
  pool, broken down by that pool's status, and pairs of new points that close to
  each other. Add `--exclude-near` to leave those points out of the load.
- Inserts the rows. The vpmapped triggers set the geometry, town and user ID.
  It then reports missing geometry, points that fall outside any town, and a
  count per county, all **before** the commit or rollback.

Without `--apply`, all of the above runs, including the real insert, and is
then rolled back.

### Undo a batch

```bash
./db_pool_ingest/ingest_pools.sh --rollback --source new_vps_DDMonYYYY.geojson          # dry run
./db_pool_ingest/ingest_pools.sh --rollback --source new_vps_DDMonYYYY.geojson --apply
```

This deletes by `mappedSource` + `mappedByUser`. It refuses if any pool in the
batch already has a visit, review or survey.

### Connecting

The default is `docker exec -i db_vp psql -U postgres -d vpatlas`. Use
`--container NAME` to pick another container on the same host. Use `--direct`
to run the host's `psql` with `PGHOST`/`PGPORT`/`PGUSER`/`PGPASSWORD`/`PGDATABASE`
set, e.g. through the SSH tunnel.

### After loading

Nothing else needs to change. The explore app's `/pools` cache compares a
stats fingerprint that includes the total pool count. When the count changes,
clients refetch on their next online freshness check. Do not bump cache keys.
