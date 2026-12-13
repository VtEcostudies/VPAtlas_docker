# Data to ingest

Put new pool data files here when they arrive, for example VCGI's LiDAR or
NDWI deliveries. **Keep the file name exactly as delivered.** The ingest uses
it as the batch's `mappedSource` in the database, which is how a batch is
identified and rolled back later.

Once a file is loaded **on production**, move it to
[`../data_ingested/`](../data_ingested/) and update both tables below.

| File | What it is | Status |
|---|---|---|
| `new_vps_12Dec2026.geojson` | 1,590 new potential-pool points, LDR8117–LDR9706 (LiDAR, LiDAR+NDWI, CIR, NDWI) | Loaded on **local dev** 2026-12-13. Awaiting biologist review of 45 points within 40 m of existing pools (`LiDAR_Dec2026_pools_near_existing.xlsx`, in this folder; it goes to `data_ingested/` with the batch). Not on dev.vpatlas.org or prod. |
| `LiDAR_Polygons_March2_2026.geojson` | 7,635 pool-outline polygons (`poolId`, `DetectionMethod`) for pools that already exist: 5,996 LDR, plus MLS, SDF, KWN, NEW and others | **Never ingested.** The target would be `vpmapped."mappedPoolBorder"`, which is empty for every pool today. 2 IDs (NEW1371, NEW1464) aren't in the database. `ingest_pools.sh` only loads points, so outlines need a separate step. |

Load points with [`../ingest_pools.sh`](../ingest_pools.sh). See
[`../README.md`](../README.md).

# Already ingested: `../data_ingested/`

| File | What it is | Loaded |
|---|---|---|
| `New_VPs_March17_2026.geojson` | 8,116 potential-pool points, LDR1–LDR8116 | Mar 2026, with the one-off `VPAtlas_orig/VPAtlas-postgres-db/upgrade/db.17/` scripts. Copied here from `VPAtlas_orig/VPAtlas-node-api/vcgiMapData/other_geoJSON/`. |
