#!/bin/bash
# =============================================================================
# ingest_pools.sh — load a batch of remote-sensing (LiDAR/CIR/NDWI) potential
# pools from a GeoJSON file into vpmapped.
#
# Dry run by default: the whole batch is staged, checked, inserted and
# validated inside one transaction that is then ROLLED BACK. Add --apply to
# commit. Re-running a batch that's already loaded is harmless (its IDs are
# skipped). See README.md for the full procedure.
#
# Usage:
#   ./ingest_pools.sh <file.geojson> --date YYYY-MM-DD [options]
#   ./ingest_pools.sh --rollback --source <mappedSource> [--apply] [conn opts]
#
# Options:
#   --date YYYY-MM-DD   mappedDateText for the batch (required for ingest)
#   --source NAME       mappedSource (default: the GeoJSON file name)
#   --mapped-by NAME    mappedByUser (default: VCGI_RemoteSensing)
#   --id-prefix P       required poolId prefix (default: LDR)
#   --near-metres N     proximity report radius (default: 15)
#   --exclude-near      skip new points within --near-metres of an existing pool
#   --apply             COMMIT (otherwise dry run, rolled back)
#   --rollback          remove the batch named by --source instead of loading
#
# Connection (default: docker exec into the db_vp container):
#   --container NAME    container to exec into (e.g. db_vp_prod on the server)
#   --direct            use the host's psql with PGHOST/PGPORT/PGUSER/
#                       PGPASSWORD/PGDATABASE (e.g. through the SSH tunnel)
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SQL_FILE="$SCRIPT_DIR/ingest_pools.sql"

GEOJSON=""
MAPPED_DATE=""
SOURCE=""
MAPPED_BY="VCGI_RemoteSensing"
ID_PREFIX="LDR"
NEAR_M=15
EXCLUDE_NEAR=false
APPLY=false
MODE=ingest
CONTAINER="${CONTAINER:-db_vp}"
DB_USER="${DB_USER:-postgres}"
DB_NAME="${DB_NAME:-vpatlas}"
DIRECT=false

die() { echo "ERROR: $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
    case "$1" in
        --date)         MAPPED_DATE="$2"; shift 2 ;;
        --source)       SOURCE="$2"; shift 2 ;;
        --mapped-by)    MAPPED_BY="$2"; shift 2 ;;
        --id-prefix)    ID_PREFIX="$2"; shift 2 ;;
        --near-metres|--near-meters) NEAR_M="$2"; shift 2 ;;
        --exclude-near) EXCLUDE_NEAR=true; shift ;;
        --apply)        APPLY=true; shift ;;
        --rollback)     MODE=rollback; shift ;;
        --container)    CONTAINER="$2"; shift 2 ;;
        --direct)       DIRECT=true; shift ;;
        -h|--help)      sed -n '2,32p' "$0"; exit 0 ;;
        -*)             die "unknown option $1" ;;
        *)              [ -z "$GEOJSON" ] || die "only one GeoJSON file at a time"
                        GEOJSON="$1"; shift ;;
    esac
done

[[ "$NEAR_M" =~ ^[0-9]+(\.[0-9]+)?$ ]] || die "--near-metres must be a number"

if [ "$MODE" = ingest ]; then
    [ -n "$GEOJSON" ] || die "GeoJSON file required (see --help)"
    [ -f "$GEOJSON" ] || die "no such file: $GEOJSON"
    [[ "$MAPPED_DATE" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || die "--date YYYY-MM-DD required"
    [ -n "$SOURCE" ] || SOURCE="$(basename "$GEOJSON")"
else
    [ -n "$SOURCE" ] || die "--rollback needs --source <mappedSource>"
fi

if $DIRECT; then
    PSQL=(psql -X -q)
    TARGET="${PGHOST:-localhost}:${PGPORT:-5432}/${PGDATABASE:-?}"
else
    PSQL=(docker exec -i "$CONTAINER" psql -X -q -U "$DB_USER" -d "$DB_NAME")
    TARGET="container $CONTAINER, db $DB_NAME"
fi

# Print one marked section (--@@NAME up to the next --@@) of the SQL file.
section() { awk -v s="--@@$1" '$0==s{on=1;next} /^--@@/{on=0} on' "$SQL_FILE"; }

psql_vars() {
    # psql variable values are literal text after \set; quoting happens in
    # the SQL via :'name', so no shell-side escaping is involved.
    printf '\\set source %s\n'       "$(printf '%s' "$SOURCE"    | sed "s/'/''/g; s/^/'/; s/$/'/")"
    printf '\\set mapped_by %s\n'    "$(printf '%s' "$MAPPED_BY" | sed "s/'/''/g; s/^/'/; s/$/'/")"
    printf '\\set mapped_date %s\n'  "$MAPPED_DATE"
    printf '\\set near_m %s\n'       "$NEAR_M"
    printf '\\set exclude_near %s\n' "$EXCLUDE_NEAR"
    printf '\\set apply %s\n'        "$APPLY"
}

echo "=== VPAtlas pool ingest: $MODE $( $APPLY && echo '(APPLY — will commit)' || echo '(dry run)' ) ==="
echo "Target:      $TARGET"
echo "Source:      $SOURCE"
echo "Mapped by:   $MAPPED_BY"
[ "$MODE" = ingest ] && echo "Mapped date: $MAPPED_DATE" && echo "File:        $GEOJSON"
echo

if [ "$MODE" = rollback ]; then
    { psql_vars; section ROLLBACK; } | "${PSQL[@]}"
    exit $?
fi

CSV="$(mktemp)"
trap 'rm -f "$CSV"' EXIT
python3 -I "$SCRIPT_DIR/geojson_to_csv.py" --id-prefix "$ID_PREFIX" "$GEOJSON" > "$CSV"

{
    psql_vars
    section STAGE
    cat "$CSV"
    printf '\\.\n'
    section CHECK
} | "${PSQL[@]}"
