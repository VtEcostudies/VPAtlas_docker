#!/usr/bin/env python3
"""
Validate a remote-sensing pool GeoJSON and emit CSV for ingest_pools.sh.

Input: a FeatureCollection of Point features, each with properties
  poolId     e.g. "LDR8117"   (required, unique within the file)
  MapMethod  e.g. "LiDAR"     (required; must be a vp_mapped_method value —
                               the database checks that, not this script)

Output (stdout): CSV rows  pool_id,method,lon,lat  (no header), coordinates
rounded to 8 decimals to match vpmapped's numeric(11,8).

Exits non-zero with every problem listed on stderr if anything is wrong, so
nothing reaches the database from a malformed file.

Usage: python3 -I geojson_to_csv.py <file.geojson> [--id-prefix LDR]
"""

import csv
import json
import re
import sys

# Generous Vermont bounding box. The DB trigger does the precise town lookup;
# this only catches swapped lat/lon or projected (non-degree) coordinates.
LAT_MIN, LAT_MAX = 42.70, 45.05
LON_MIN, LON_MAX = -73.45, -71.45

OK_CRS = {
    'urn:ogc:def:crs:OGC:1.3:CRS84',
    'urn:ogc:def:crs:OGC::CRS84',
    'urn:ogc:def:crs:EPSG::4326',
    'EPSG:4326',
}


def main(argv):
    args = argv[1:]
    prefix = 'LDR'
    if '--id-prefix' in args:
        i = args.index('--id-prefix')
        prefix = args[i + 1]
        del args[i:i + 2]
    if len(args) != 1:
        sys.stderr.write(__doc__)
        return 2
    path = args[0]

    with open(path, encoding='utf-8') as f:
        data = json.load(f)

    errors = []
    if data.get('type') != 'FeatureCollection':
        errors.append(f"top-level type is {data.get('type')!r}, expected FeatureCollection")

    crs = (data.get('crs') or {}).get('properties', {}).get('name')
    if crs is not None and crs not in OK_CRS:
        errors.append(f"CRS {crs!r} is not WGS84 lon/lat; reproject to EPSG:4326 first")

    id_re = re.compile(rf'^{re.escape(prefix)}[0-9]+$')
    seen = {}
    rows = []
    for n, feat in enumerate(data.get('features') or [], start=1):
        props = feat.get('properties') or {}
        geom = feat.get('geometry') or {}
        pid = props.get('poolId')
        method = props.get('MapMethod')
        where = f"feature {n} ({pid or 'no poolId'})"

        if not isinstance(pid, str) or not id_re.match(pid):
            errors.append(f"{where}: poolId {pid!r} doesn't match {prefix}<number>")
        elif pid in seen:
            errors.append(f"{where}: duplicate poolId, also feature {seen[pid]}")
        else:
            seen[pid] = n
        if not isinstance(method, str) or not method.strip():
            errors.append(f"{where}: missing MapMethod")

        if geom.get('type') != 'Point':
            errors.append(f"{where}: geometry type {geom.get('type')!r}, expected Point")
            continue
        coords = geom.get('coordinates') or []
        if len(coords) < 2:
            errors.append(f"{where}: missing coordinates")
            continue
        lon, lat = float(coords[0]), float(coords[1])
        if not (LAT_MIN <= lat <= LAT_MAX and LON_MIN <= lon <= LON_MAX):
            errors.append(f"{where}: lon/lat {lon}, {lat} is outside Vermont")
            continue

        rows.append((pid, (method or '').strip(), f'{lon:.8f}', f'{lat:.8f}'))

    if not rows and not errors:
        errors.append('no features found')

    if errors:
        sys.stderr.write(f'{path}: {len(errors)} problem(s):\n')
        for e in errors[:50]:
            sys.stderr.write(f'  - {e}\n')
        if len(errors) > 50:
            sys.stderr.write(f'  ... and {len(errors) - 50} more\n')
        return 1

    w = csv.writer(sys.stdout, lineterminator='\n')
    w.writerows(rows)
    sys.stderr.write(f'{path}: {len(rows)} valid point features\n')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
