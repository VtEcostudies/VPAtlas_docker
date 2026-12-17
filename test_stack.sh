#!/bin/bash
# test_stack.sh - VPAtlas Docker stack smoke tests
#
# Run before any deployment to verify all services are healthy.
# Usage: ./test_stack.sh
#
# Exit codes:
#   0 = all tests passed
#   1 = one or more tests failed

COMPOSE_FILE="docker-compose-vpatlas.yml"
API_URL="http://localhost:4010"
UI_URL="http://localhost:8090"

PASSED=0
FAILED=0
TOTAL=0

# Colors (if terminal supports them)
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
NC='\033[0m' # No Color

pass() {
    PASSED=$((PASSED + 1))
    TOTAL=$((TOTAL + 1))
    echo -e "  ${GREEN}PASS${NC}  $1"
}

fail() {
    FAILED=$((FAILED + 1))
    TOTAL=$((TOTAL + 1))
    echo -e "  ${RED}FAIL${NC}  $1"
    if [ -n "$2" ]; then echo "        $2"; fi
}

section() {
    echo ""
    echo -e "${YELLOW}--- $1 ---${NC}"
}

# =============================================================================
section "Container Health"
# =============================================================================

# db_vp is running and healthy
status=$(docker inspect --format='{{.State.Health.Status}}' db_vp 2>/dev/null)
if [ "$status" = "healthy" ]; then
    pass "db_vp container is healthy"
else
    fail "db_vp container health: $status" "Expected 'healthy'"
fi

# api_vp is running
if docker ps --format '{{.Names}}' | grep -q "^api_vp$"; then
    pass "api_vp container is running"
else
    fail "api_vp container is not running"
fi

# ui_vp is running
if docker ps --format '{{.Names}}' | grep -q "^ui_vp$"; then
    pass "ui_vp container is running"
else
    fail "ui_vp container is not running"
fi

# db_migrate_vp exited successfully (one-shot)
exit_code=$(docker inspect --format='{{.State.ExitCode}}' db_migrate_vp 2>/dev/null)
if [ "$exit_code" = "0" ]; then
    pass "db_migrate_vp exited with code 0"
else
    fail "db_migrate_vp exit code: $exit_code" "Expected 0"
fi

# =============================================================================
section "Database"
# =============================================================================

# PostGIS extension loaded
result=$(docker exec db_vp psql -U postgres -d vpatlas -t -c "SELECT 1 FROM pg_extension WHERE extname='postgis';" 2>/dev/null | tr -d ' ')
if [ "$result" = "1" ]; then
    pass "PostGIS extension is loaded"
else
    fail "PostGIS extension not found"
fi

# Core tables exist
for table in vpmapped vpvisit vpreview vpsurvey vpuser vptown vpcounty; do
    result=$(docker exec db_vp psql -U postgres -d vpatlas -t -c "SELECT 1 FROM information_schema.tables WHERE table_name='$table';" 2>/dev/null | tr -d ' ')
    if [ "$result" = "1" ]; then
        pass "Table '$table' exists"
    else
        fail "Table '$table' not found"
    fi
done

# Data present in key tables
pool_count=$(docker exec db_vp psql -U postgres -d vpatlas -t -c "SELECT count(*) FROM vpmapped;" 2>/dev/null | tr -d ' ')
if [ "$pool_count" -gt 0 ] 2>/dev/null; then
    pass "vpmapped has $pool_count rows"
else
    fail "vpmapped is empty or inaccessible"
fi

user_count=$(docker exec db_vp psql -U postgres -d vpatlas -t -c "SELECT count(*) FROM vpuser;" 2>/dev/null | tr -d ' ')
if [ "$user_count" -gt 0 ] 2>/dev/null; then
    pass "vpuser has $user_count rows"
else
    fail "vpuser is empty or inaccessible"
fi

# =============================================================================
section "API Endpoints"
# =============================================================================

# API is listening
http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$API_URL/vtinfo/counties" 2>/dev/null)
if [ "$http_code" = "200" ]; then
    pass "GET /vtinfo/counties returns 200"
else
    fail "GET /vtinfo/counties returned $http_code" "Expected 200"
fi

# Mapped pools endpoint
http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 "$API_URL/pools/mapped/count" 2>/dev/null)
if [ "$http_code" = "200" ]; then
    pass "GET /pools/mapped/count returns 200"
else
    fail "GET /pools/mapped/count returned $http_code"
fi

# Pool data returns expected count
api_count=$(curl -s --max-time 10 "$API_URL/pools/mapped/count" 2>/dev/null | grep -o '"count":"[0-9]*"' | grep -o '[0-9]*')
if [ "$api_count" -gt 0 ] 2>/dev/null; then
    pass "API reports $api_count mapped pools"
    # Cross-check with DB
    if [ "$api_count" = "$pool_count" ]; then
        pass "API count matches DB count ($pool_count)"
    else
        fail "API count ($api_count) != DB count ($pool_count)"
    fi
else
    fail "API pool count is empty or invalid"
fi

# Towns endpoint
http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$API_URL/vtinfo/towns" 2>/dev/null)
if [ "$http_code" = "200" ]; then
    pass "GET /vtinfo/towns returns 200"
else
    fail "GET /vtinfo/towns returned $http_code"
fi

# Visits endpoint
http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 "$API_URL/pools/visit" 2>/dev/null)
if [ "$http_code" = "200" ]; then
    pass "GET /pools/visit returns 200"
else
    fail "GET /pools/visit returned $http_code"
fi

# Reviews endpoint (bare /review requires auth; /review/1 is public per jwt.js)
http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 "$API_URL/review" 2>/dev/null)
if [ "$http_code" = "200" ] || [ "$http_code" = "401" ]; then
    pass "GET /review returns $http_code (401=auth required, 200=public)"
else
    fail "GET /review returned $http_code" "Expected 200 or 401"
fi

# Survey endpoint
http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 "$API_URL/survey" 2>/dev/null)
if [ "$http_code" = "200" ]; then
    pass "GET /survey returns 200"
else
    fail "GET /survey returned $http_code"
fi

# Public VPMon downloads must not carry email addresses (observers are
# exported as user ids / anon- keys; _helpers/survey_public.js), and the CSV
# writes missing values as empty cells, not the text "null".
for fmt in csv geojson; do
    body=$(curl -s --max-time 60 "$API_URL/survey/$fmt" 2>/dev/null)
    n_email=$(printf '%s' "$body" | grep -oE '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z.]{2,}' | wc -l)
    if [ -z "$body" ]; then
        fail "GET /survey/$fmt returned an empty body"
    elif [ "$n_email" -eq 0 ]; then
        pass "/survey/$fmt contains no email addresses"
    else
        fail "/survey/$fmt contains $n_email email address(es)" "Public download must export observer ids, not emails"
    fi
done
n_null=$(curl -s --max-time 60 "$API_URL/survey/csv" 2>/dev/null | grep -oE '(^|,)null(,|$)' | wc -l)
if [ "$n_null" -eq 0 ]; then
    pass "/survey/csv writes missing values as empty cells, not \"null\""
else
    fail "/survey/csv has $n_null literal \"null\" cells" "Expected emptyFieldValue: '' in vpSurvey.routes getCsv"
fi

# Public visit / mapped / review CSVs: no emails and no landowner contact
# columns (scrubPublicRow in _helpers/scrub.js). The visit and review CSVs
# used to carry the visitLandowner JSONB — names, emails, phones, addresses.
for ep in pools/visit/csv pools/mapped/csv review/csv; do
    body=$(curl -s --max-time 120 "$API_URL/$ep" 2>/dev/null)
    if [ -z "$body" ]; then
        fail "GET /$ep returned an empty body"
        continue
    fi
    n_email=$(printf '%s' "$body" | grep -oE '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z.]{2,}' | wc -l)
    n_owner=$(printf '%s' "$body" | head -1 | grep -oiE 'Landowner(Name|Email|Phone|Address|Info|Town|Zip5|StateAbbrev)' | wc -l)
    if [ "$n_email" -eq 0 ] && [ "$n_owner" -eq 0 ]; then
        pass "/$ep has no emails or landowner contact columns"
    else
        fail "/$ep leaks: $n_email email(s), $n_owner landowner contact column(s)" "Public CSV routes must scrubPublicRow each row"
    fi
done

# "Download My Data" is the caller's own records: never without a token.
for ep in mydata/summary mydata/zip; do
    http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 "$API_URL/$ep" 2>/dev/null)
    if [ "$http_code" = "401" ]; then
        pass "GET /$ep without token returns 401"
    else
        fail "GET /$ep without token returned $http_code" "Expected 401 — personal data route must require auth"
    fi
done

# Auth endpoint (should return 400 without credentials, not 500)
http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 -X POST -H "Content-Type: application/json" -d '{}' "$API_URL/users/authenticate" 2>/dev/null)
if [ "$http_code" = "400" ] || [ "$http_code" = "401" ]; then
    pass "POST /users/authenticate returns $http_code (auth rejection, not crash)"
else
    fail "POST /users/authenticate returned $http_code" "Expected 400 or 401"
fi

# Protected endpoint without token (should return 401)
http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 -X POST -H "Content-Type: application/json" -d '{}' "$API_URL/pools/mapped" 2>/dev/null)
if [ "$http_code" = "401" ]; then
    pass "POST /pools/mapped without token returns 401"
else
    fail "POST /pools/mapped without token returned $http_code" "Expected 401"
fi

# =============================================================================
section "UI Static Assets"
# =============================================================================

# Explore index
http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$UI_URL/explore/" 2>/dev/null)
if [ "$http_code" = "200" ]; then
    pass "GET /explore/ returns 200"
else
    fail "GET /explore/ returned $http_code"
fi

# Config.js is generated
http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$UI_URL/js/config.js" 2>/dev/null)
if [ "$http_code" = "200" ]; then
    pass "GET /js/config.js returns 200"
else
    fail "GET /js/config.js returned $http_code"
fi

# Config.js contains appConfig
config_content=$(curl -s --max-time 5 "$UI_URL/js/config.js" 2>/dev/null)
if echo "$config_content" | grep -q "appConfig"; then
    pass "config.js contains appConfig object"
else
    fail "config.js does not contain appConfig"
fi

# Auth pages
for page in login.html register.html reset.html; do
    http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$UI_URL/explore/$page" 2>/dev/null)
    if [ "$http_code" = "200" ]; then
        pass "GET /explore/$page returns 200"
    else
        fail "GET /explore/$page returned $http_code"
    fi
done

# Pool pages (explore)
for page in pool_view.html pool_create.html visit_list.html; do
    http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$UI_URL/explore/$page" 2>/dev/null)
    if [ "$http_code" = "200" ]; then
        pass "GET /explore/$page returns 200"
    else
        fail "GET /explore/$page returned $http_code"
    fi
done

# Survey pages
for page in visit_create.html survey_create.html; do
    http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$UI_URL/survey/$page" 2>/dev/null)
    if [ "$http_code" = "200" ]; then
        pass "GET /survey/$page returns 200"
    else
        fail "GET /survey/$page returned $http_code"
    fi
done

# List pages
for page in survey_list.html; do
    http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$UI_URL/explore/$page" 2>/dev/null)
    if [ "$http_code" = "200" ]; then
        pass "GET /explore/$page returns 200"
    else
        fail "GET /explore/$page returned $http_code"
    fi
done

# Admin pages
for page in profile.html users_admin.html review_list.html; do
    http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$UI_URL/admin/$page" 2>/dev/null)
    if [ "$http_code" = "200" ]; then
        pass "GET /admin/$page returns 200"
    else
        fail "GET /admin/$page returned $http_code"
    fi
done

# Survey sub-app
for page in find_pool.html survey_main.html; do
    http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$UI_URL/survey/$page" 2>/dev/null)
    if [ "$http_code" = "200" ]; then
        pass "GET /survey/$page returns 200"
    else
        fail "GET /survey/$page returned $http_code"
    fi
done

# JS modules
for js in api.js auth.js storage.js utils.js modal.js map.js pool_list.js pool_summary.js filter_bar.js url_state.js; do
    http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$UI_URL/explore/js/$js" 2>/dev/null)
    if [ "$http_code" = "200" ]; then
        pass "GET /explore/js/$js returns 200"
    else
        fail "GET /explore/js/$js returned $http_code"
    fi
done

# Shared libraries
for lib in bootstrap_5.2.3.min.js leaflet_1.9.4.js resource_manager.js app.js idb-keyval_6.esm.js; do
    http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$UI_URL/js/$lib" 2>/dev/null)
    if [ "$http_code" = "200" ]; then
        pass "GET /js/$lib returns 200"
    else
        fail "GET /js/$lib returned $http_code"
    fi
done

# CSS files
for css in bootstrap_5.2.3.min.css leaflet_1.9.4.css font-awesome_6.6.0.all.min.css map.css; do
    http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$UI_URL/css/$css" 2>/dev/null)
    if [ "$http_code" = "200" ]; then
        pass "GET /css/$css returns 200"
    else
        fail "GET /css/$css returned $http_code"
    fi
done

# Root redirect
http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 -L "$UI_URL/" 2>/dev/null)
if [ "$http_code" = "200" ]; then
    pass "GET / redirects to /explore/ (200)"
else
    fail "GET / returned $http_code after redirect"
fi

# =============================================================================
section "Authenticated API Tests"
# =============================================================================

# Create test user directly in DB (bypasses email verification)
TEST_USER="__test_e2e_$$"
TEST_EMAIL="${TEST_USER}@test.local"
TEST_PASS="test_pass_123"

# Generate bcrypt hash inside API container and insert test user
TEST_HASH=$(docker exec api_vp node -e "require('bcryptjs').hash('${TEST_PASS}', 10).then(h => process.stdout.write(h))" 2>/dev/null)

docker exec db_vp psql -U postgres -d vpatlas -q -c \
  "INSERT INTO vpuser (username, email, hash, firstname, lastname, status, userrole)
   VALUES ('${TEST_USER}', '${TEST_EMAIL}', '${TEST_HASH}', 'Test', 'User', 'confirmed', 'admin')
   ON CONFLICT DO NOTHING;" 2>/dev/null

# Authenticate
AUTH_RESPONSE=$(curl -s --max-time 5 -X POST \
  -H "Content-Type: application/json" \
  -d "{\"username\":\"${TEST_USER}\",\"password\":\"${TEST_PASS}\"}" \
  "$API_URL/users/authenticate" 2>/dev/null)

TOKEN=$(echo "$AUTH_RESPONSE" | python3 -c "import sys,json; print(json.load(sys.stdin).get('token',''))" 2>/dev/null)

if [ -n "$TOKEN" ] && [ "$TOKEN" != "" ]; then
    pass "Test user authenticated (got JWT)"
else
    fail "Test user authentication failed" "$AUTH_RESPONSE"
fi

AUTH_HEADER="Authorization: Bearer ${TOKEN}"

if [ -n "$TOKEN" ] && [ "$TOKEN" != "" ]; then

    # --- POST /pools/mapped (create pool) ---
    CREATE_POOL_RESP=$(curl -s --max-time 10 -X POST \
      -H "Content-Type: application/json" \
      -H "$AUTH_HEADER" \
      -d "{
        \"mappedPoolId\": \"__TEST_POOL_$$\",
        \"mappedLatitude\": 44.26,
        \"mappedLongitude\": -72.57,
        \"mappedPoolStatus\": \"Potential\",
        \"mappedMethod\": \"Visit\",
        \"mappedByUser\": \"${TEST_USER}\",
        \"mappedDateText\": \"2026-01-01\",
        \"mappedObserverUserName\": \"${TEST_USER}\"
      }" "$API_URL/pools/mapped" 2>/dev/null)

    CREATED_POOL=$(echo "$CREATE_POOL_RESP" | python3 -c "
import sys, json
data = json.load(sys.stdin)
rows = data.get('rows', [data]) if isinstance(data, dict) else data
print(rows[0].get('mappedPoolId', '') if rows else '')" 2>/dev/null)

    if [ "$CREATED_POOL" = "__TEST_POOL_$$" ]; then
        pass "POST /pools/mapped creates pool ($CREATED_POOL)"
    else
        fail "POST /pools/mapped failed" "$CREATE_POOL_RESP"
    fi

    # --- POST /pools/visit (create visit for existing pool) ---
    CREATE_VISIT_RESP=$(curl -s --max-time 10 -X POST \
      -H "Content-Type: application/json" \
      -H "$AUTH_HEADER" \
      -d "{
        \"visitPoolId\": \"__TEST_POOL_$$\",
        \"visitDate\": \"2026-01-01\",
        \"visitLatitude\": 44.26,
        \"visitLongitude\": -72.57,
        \"visitUserName\": \"${TEST_USER}\",
        \"visitObserverUserName\": \"${TEST_USER}\"
      }" "$API_URL/pools/visit" 2>/dev/null)

    CREATED_VISIT_ID=$(echo "$CREATE_VISIT_RESP" | python3 -c "
import sys, json
data = json.load(sys.stdin)
rows = data.get('rows', [data]) if isinstance(data, dict) else data
print(rows[0].get('visitId', '') if rows else '')" 2>/dev/null)

    if [ -n "$CREATED_VISIT_ID" ] && [ "$CREATED_VISIT_ID" != "" ]; then
        pass "POST /pools/visit creates visit (visitId=$CREATED_VISIT_ID)"
    else
        fail "POST /pools/visit failed" "$CREATE_VISIT_RESP"
    fi

    # --- POST /pools/visit/new (atomic pool+visit creation) ---
    NEW_POOL_VISIT_RESP=$(curl -s --max-time 10 -X POST \
      -H "Content-Type: application/json" \
      -H "$AUTH_HEADER" \
      -d "{
        \"visitDate\": \"2026-01-01\",
        \"visitLatitude\": 44.50,
        \"visitLongitude\": -72.80,
        \"visitUserName\": \"${TEST_USER}\",
        \"visitObserverUserName\": \"${TEST_USER}\"
      }" "$API_URL/pools/visit/new" 2>/dev/null)

    NEW_POOL_ID=$(echo "$NEW_POOL_VISIT_RESP" | python3 -c "
import sys, json
data = json.load(sys.stdin)
print(data.get('mappedPoolId', ''))" 2>/dev/null)

    NEW_VISIT_ID=$(echo "$NEW_POOL_VISIT_RESP" | python3 -c "
import sys, json
data = json.load(sys.stdin)
print(data.get('visitId', ''))" 2>/dev/null)

    if [ -n "$NEW_POOL_ID" ] && [ -n "$NEW_VISIT_ID" ] && [ "$NEW_POOL_ID" != "" ] && [ "$NEW_VISIT_ID" != "" ]; then
        pass "POST /pools/visit/new creates pool ($NEW_POOL_ID) + visit ($NEW_VISIT_ID)"
    else
        fail "POST /pools/visit/new failed" "$NEW_POOL_VISIT_RESP"
    fi

    # --- PUT /pools/visit/:id (update visit) ---
    if [ -n "$CREATED_VISIT_ID" ] && [ "$CREATED_VISIT_ID" != "" ]; then
        UPDATE_RESP=$(curl -s --max-time 10 -X PUT \
          -H "Content-Type: application/json" \
          -H "$AUTH_HEADER" \
          -d "{\"visitObserverUserName\": \"${TEST_USER}_updated\"}" \
          "$API_URL/pools/visit/$CREATED_VISIT_ID" 2>/dev/null)

        UPDATE_OK=$(echo "$UPDATE_RESP" | python3 -c "
import sys, json
data = json.load(sys.stdin)
rows = data.get('rows', [data]) if isinstance(data, dict) else data
print('ok' if rows else '')" 2>/dev/null)

        if [ "$UPDATE_OK" = "ok" ]; then
            pass "PUT /pools/visit/$CREATED_VISIT_ID updates visit"
        else
            fail "PUT /pools/visit/$CREATED_VISIT_ID failed" "$UPDATE_RESP"
        fi
    fi

    # --- Permissions: a signed-in non-admin can't change other people's records ---
    PLAIN_USER="__test_e2e_u_$$"
    docker exec db_vp psql -U postgres -d vpatlas -q -c \
      "INSERT INTO vpuser (username, email, hash, firstname, lastname, status, userrole)
       VALUES ('${PLAIN_USER}', '${PLAIN_USER}@test.local', '${TEST_HASH}', 'Test', 'Plain', 'confirmed', 'user')
       ON CONFLICT DO NOTHING;" 2>/dev/null
    PLAIN_TOKEN=$(curl -s --max-time 5 -X POST -H "Content-Type: application/json" \
      -d "{\"username\":\"${PLAIN_USER}\",\"password\":\"${TEST_PASS}\"}" \
      "$API_URL/users/authenticate" 2>/dev/null \
      | python3 -c "import sys,json; print(json.load(sys.stdin).get('token',''))" 2>/dev/null)

    # expect_code <token> <METHOD> <path> <expected http code> [json body]
    expect_code() {
        local code
        code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 -X "$2" \
          -H "Authorization: Bearer $1" -H "Content-Type: application/json" \
          ${5:+-d "$5"} "$API_URL/$3" 2>/dev/null)
        if [ "$code" = "$4" ]; then
            pass "$2 /$3 → $4"
        else
            fail "$2 /$3 returned $code, expected $4" "Write routes must check who is calling (api_vp/_helpers/authz.js)"
        fi
    }

    if [ -n "$PLAIN_TOKEN" ]; then
        if [ -n "$CREATED_VISIT_ID" ]; then
            expect_code "$PLAIN_TOKEN" PUT    "pools/visit/$CREATED_VISIT_ID"        403 '{"visitPoolMapper":"x"}'
            expect_code "$PLAIN_TOKEN" DELETE "pools/visit/$CREATED_VISIT_ID"        403
            expect_code "$PLAIN_TOKEN" POST   "pools/visit/$CREATED_VISIT_ID/photos" 403
        fi
        expect_code "$PLAIN_TOKEN" POST   "pools/mapped"                403 '{"mappedLatitude":44.2,"mappedLongitude":-72.5,"mappedMethod":"Aerial"}'
        expect_code "$PLAIN_TOKEN" PUT    "pools/mapped/__TEST_POOL_$$" 403 '{"mappedComments":"x"}'
        expect_code "$PLAIN_TOKEN" DELETE "pools/mapped/__TEST_POOL_$$" 403
        expect_code "$PLAIN_TOKEN" DELETE "survey/0"                    403
        expect_code "$PLAIN_TOKEN" POST   "review"                      403 '{}'
        expect_code "$PLAIN_TOKEN" POST   "survey/s123/all"             403 '{}'
        expect_code "$PLAIN_TOKEN" POST   "pools/visit/upload"          403
        expect_code "$PLAIN_TOKEN" POST   "pools/visit/s123/attachments/all" 403 '{}'
        # Survey123 reads return whole rows (landowners, contributor emails).
        expect_code "$PLAIN_TOKEN" GET    "pools/visit/s123/uploads"    403
        expect_code "$PLAIN_TOKEN" GET    "survey/s123/uploads"         403
    else
        fail "Non-admin test user authentication failed" "permission checks skipped"
    fi
    expect_code "" GET "visit/s123/uploads"           401
    expect_code "" GET "pools/visit/s123/services"    401
    expect_code "" GET "pools/visit/s123?objectId=1"  401
    expect_code "" GET "survey/s123/uploads"          401
    expect_code "" GET "survey/s123/services"         401
    expect_code "$TOKEN" GET "pools/visit/s123/services" 200

    # Survey123 yes/no answers: 'false'/'No' must not become true, and an
    # unanswered question stays null (vpUtil/vpS123.service.js s123Bool).
    s123bool=$(docker exec api_vp node -e "
      const { s123Bool } = require('/opt/api/vpUtil/vpS123.service');
      const cases = [['true',true],['Yes',true],['false',false],['No',false],[null,null],['',null],[' no ',false]];
      const bad = cases.filter(([v, want]) => s123Bool(v) !== want);
      process.stdout.write(bad.length ? 'FAIL ' + JSON.stringify(bad) : 'OK');" 2>&1)
    if [ "$s123bool" = "OK" ]; then
        pass "Survey123 yes/no answers read as true / false / unanswered"
    else
        fail "Survey123 yes/no conversion" "$s123bool"
    fi

    # --- Landowner contact details on public JSON: admins and the record's own
    # observer/mapper only. Anonymous and other signed-in users get none.
    LO_VISIT=$(docker exec db_vp psql -U postgres -d vpatlas -tAc \
      "SELECT \"visitId\"||'|'||\"visitPoolId\" FROM vpvisit WHERE \"visitLandowner\"::text ~ '[A-Za-z0-9]{3}' ORDER BY \"visitId\" DESC LIMIT 1" 2>/dev/null)
    LO_POOL=$(docker exec db_vp psql -U postgres -d vpatlas -tAc \
      "SELECT \"mappedPoolId\" FROM vpmapped WHERE coalesce(\"mappedLandownerName\",'')||coalesce(\"mappedLandownerEmail\",'')||coalesce(\"mappedLandownerPhone\",'') <> '' ORDER BY \"updatedAt\" DESC NULLS LAST LIMIT 1" 2>/dev/null)
    # landowner_values <token or empty> <path> → count of non-empty landowner fields
    landowner_values() {
        curl -s --max-time 120 ${1:+-H "Authorization: Bearer $1"} "$API_URL/$2" 2>/dev/null | python3 -c '
import sys, json
keys = {"visitLandowner","mappedLandownerInfo","mappedLandownerName","mappedLandownerAddress","mappedLandownerTown",
        "mappedLandownerStateAbbrev","mappedLandownerZip5","mappedLandownerPhone","mappedLandownerEmail"}
n = 0
def walk(o):
    global n
    if isinstance(o, dict):
        for k, v in o.items():
            if k in keys and v not in (None, "", {}, []): n += 1
            walk(v)
    elif isinstance(o, list):
        for x in o: walk(x)
try: walk(json.load(sys.stdin))
except Exception: n = -1
print(n)'
    }
    if [ -n "$LO_VISIT" ]; then
        LO_VID=${LO_VISIT%%|*}; LO_PID=${LO_VISIT#*|}
        for ep in "pools/visit/$LO_VID" "pools/visit/pool/$LO_PID" "visit/pool/$LO_PID" "pools/visit?visitPoolId=$LO_PID" \
                  "pools/poolId/$LO_PID" "pools/visitId/$LO_VID" "pools?mappedPoolId=$LO_PID" "review?reviewVisitId=$LO_VID" \
                  ${LO_POOL:+"pools/mapped/$LO_POOL"} ${LO_POOL:+"pools/mapped?mappedPoolId=$LO_POOL"}; do
            n_anon=$(landowner_values "" "$ep"); n_user=$(landowner_values "$PLAIN_TOKEN" "$ep")
            if [ "$n_anon" = "0" ] && [ "$n_user" = "0" ]; then
                pass "/$ep: no landowner details for anonymous or other users"
            else
                fail "/$ep leaks landowner details (anonymous: $n_anon, other user: $n_user)" "Public JSON routes must pass rows through scrubPrivateForCaller (api_vp/_helpers/authz.js)"
            fi
        done
        n_admin=$(landowner_values "$TOKEN" "pools/visit/$LO_VID")
        if [ "${n_admin:-0}" -ge 1 ] 2>/dev/null; then
            pass "Admins still see visit landowner details (/pools/visit/$LO_VID)"
        else
            fail "Admin got no landowner details from /pools/visit/$LO_VID" "Admins and the visit's observer must still see them (visit_view, visit edit form)"
        fi
    else
        pass "No visit with landowner details in this DB — landowner scrub checks skipped"
    fi

    # --- Email addresses on public JSON: some usernames are emails, and VPMon
    # observers are recorded by email. Admins and a record's own submitter see
    # them; anonymous callers and other users get none (VPMon observers become
    # ids). api_vp/_helpers/authz.js scrubPrivateForCaller.
    # email_values <token or empty> <path> → count of values that are or contain an email
    email_values() {
        curl -s --max-time 180 ${1:+-H "Authorization: Bearer $1"} "$API_URL/$2" 2>/dev/null | python3 -c '
import sys, json, re
EM = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
n = 0
def walk(o):
    global n
    if isinstance(o, dict): [walk(v) for v in o.values()]
    elif isinstance(o, list): [walk(v) for v in o]
    elif isinstance(o, str) and EM.search(o): n += 1
try: walk(json.load(sys.stdin)); print(n)
except Exception: print("ERR")'
    }
    EM_SURVEY=$(docker exec db_vp psql -U postgres -d vpatlas -tAc \
      "SELECT \"surveyId\"||'|'||\"surveyUserId\" FROM vpsurvey WHERE \"surveyAmphibJson\"::text ~ '@' AND \"surveyUserId\" IS NOT NULL ORDER BY \"surveyId\" DESC LIMIT 1" 2>/dev/null)
    EM_SID=${EM_SURVEY%%|*}; EM_SUSER=${EM_SURVEY#*|}
    for ep in "pools/overview" "pools/visit/overview" "pools/mapped/overview" "review" "survey" "survey/summary" \
              ${EM_SID:+"survey/field/$EM_SID"} ${EM_SID:+"survey/$EM_SID"}; do
        n_anon=$(email_values "" "$ep"); n_user=$(email_values "$PLAIN_TOKEN" "$ep")
        if [ "$n_anon" = "0" ] && [ "$n_user" = "0" ]; then
            pass "/$ep: no email addresses for anonymous or other users"
        else
            fail "/$ep leaks email addresses (anonymous: $n_anon, other user: $n_user)" "Public JSON routes must pass rows through scrubPrivateForCaller (api_vp/_helpers/authz.js)"
        fi
    done
    expect_code "" GET "survey/observers" 401
    if [ -n "$EM_SID" ]; then
        # The submitter's survey edit form loads from /survey/field/:id and
        # saves the observer emails back: they must arrive intact.
        OWNER_TOKEN=$(docker exec api_vp node -e "const c=require('./config'); process.stdout.write(require('jsonwebtoken').sign({sub:${EM_SUSER}}, c.secret, {expiresIn:'5m'}))" 2>/dev/null)
        n_owner=$(email_values "$OWNER_TOKEN" "survey/field/$EM_SID")
        n_admin=$(email_values "$TOKEN" "survey/field/$EM_SID")
        obs_ids=$(curl -s --max-time 20 "$API_URL/survey/field/$EM_SID" | python3 -c "import sys,json; d=json.load(sys.stdin); print(sum(1 for o in d.get('amphib',[]) if o.get('surveyAmphibObsId') is not None))" 2>/dev/null)
        if [ "${n_owner:-0}" -ge 1 ] 2>/dev/null && [ "${n_admin:-0}" -ge 1 ] 2>/dev/null && [ "${obs_ids:-0}" -ge 1 ] 2>/dev/null; then
            pass "Survey $EM_SID: submitter and admins get observer emails; the public gets observer ids"
        else
            fail "Survey $EM_SID observer emails (submitter: $n_owner, admin: $n_admin, public observer ids: $obs_ids)" "Submitter/admin must see emails (edit form); public must see surveyAmphibObsId"
        fi
    fi

    # Admin "Add Pool (no visit)": no ID given → the next NEW#### is assigned,
    # credited to the admin. Removed again straight away.
    AUTO_RESP=$(curl -s --max-time 10 -X POST -H "Content-Type: application/json" -H "$AUTH_HEADER" \
      -d '{"mappedLatitude":44.31,"mappedLongitude":-72.61,"mappedMethod":"Aerial","mappedDateText":"2026-01-01","mappedPoolStatus":"Potential"}' \
      "$API_URL/pools/mapped" 2>/dev/null)
    AUTO_POOL=$(echo "$AUTO_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); print((d.get('rows') or [{}])[0].get('mappedPoolId',''))" 2>/dev/null)
    if [[ "$AUTO_POOL" =~ ^NEW[0-9]+$ ]]; then
        AUTO_BY=$(docker exec db_vp psql -U postgres -d vpatlas -tAc "SELECT \"mappedByUser\" FROM vpmapped WHERE \"mappedPoolId\"='$AUTO_POOL'" 2>/dev/null)
        if [ "$AUTO_BY" = "$TEST_USER" ]; then
            pass "POST /pools/mapped without an ID assigns $AUTO_POOL, credited to the admin"
        else
            fail "POST /pools/mapped assigned $AUTO_POOL but mappedByUser is '$AUTO_BY'" "Expected $TEST_USER"
        fi
        curl -s -X DELETE -H "$AUTH_HEADER" "$API_URL/pools/mapped/$AUTO_POOL" >/dev/null 2>&1
    else
        fail "POST /pools/mapped without an ID failed" "$AUTO_RESP"
    fi

    # An admin can't delete a pool that still has a visit: 409, nothing removed.
    if [ -n "$CREATED_VISIT_ID" ]; then
        expect_code "$TOKEN" DELETE "pools/mapped/__TEST_POOL_$$" 409
    fi

    # --- Cleanup: delete test data ---
    # Delete visits first (FK constraint), then pools, then user
    if [ -n "$CREATED_VISIT_ID" ] && [ "$CREATED_VISIT_ID" != "" ]; then
        curl -s -X DELETE -H "$AUTH_HEADER" "$API_URL/pools/visit/$CREATED_VISIT_ID" >/dev/null 2>&1
    fi
    if [ -n "$NEW_VISIT_ID" ] && [ "$NEW_VISIT_ID" != "" ]; then
        curl -s -X DELETE -H "$AUTH_HEADER" "$API_URL/pools/visit/$NEW_VISIT_ID" >/dev/null 2>&1
    fi
    if [ -n "$NEW_POOL_ID" ] && [ "$NEW_POOL_ID" != "" ]; then
        curl -s -X DELETE -H "$AUTH_HEADER" "$API_URL/pools/mapped/$NEW_POOL_ID" >/dev/null 2>&1
    fi
    curl -s -X DELETE -H "$AUTH_HEADER" "$API_URL/pools/mapped/__TEST_POOL_$$" >/dev/null 2>&1

fi

# Always clean up test user from DB
docker exec db_vp psql -U postgres -d vpatlas -q -c \
  "DELETE FROM vpuser WHERE username IN ('${TEST_USER}', '__test_e2e_u_$$');" 2>/dev/null

# =============================================================================
section "Cross-Service Integration"
# =============================================================================

# UI can reach API: config.js is written at container start from ui_vp's
# API_PORT (entrypoint.sh), so compare against that, not a fixed number.
# Local stack: 4010. dev.vpatlas.org: 443 (API behind nginx on HTTPS).
expected_port=$(docker exec ui_vp printenv API_PORT 2>/dev/null)
expected_port="${expected_port:-4010}"
api_port=$(curl -s --max-time 5 "$UI_URL/js/config.js" 2>/dev/null | grep -o "appConfig.api.port = [0-9]*" | head -1 | grep -o '[0-9]*')
if [ "$api_port" = "$expected_port" ]; then
    pass "config.js API port is $api_port (ui_vp API_PORT)"
else
    fail "config.js API port is '$api_port'" "Expected $expected_port (ui_vp's API_PORT; see ui_vp/entrypoint.sh)"
fi

# GeoJSON endpoint returns features (used by map)
geojson_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 30 "$API_URL/pools/mapped/geojson" 2>/dev/null)
if [ "$geojson_code" = "200" ]; then
    pass "GET /pools/mapped/geojson returns 200 (map data)"
else
    fail "GET /pools/mapped/geojson returned $geojson_code"
fi

# =============================================================================
section "Published schema contract (dictionary ↔ views ↔ formats)"
# =============================================================================
# The six public feature outputs -- /mapped/geojson, /mapped/shapefile,
# ogc.mapped_pools and the three visit equivalents -- agree only because all of
# them are generated from one field dictionary per group. Nothing fails loudly
# when that stops being true; it surfaces later as a downstream schema review
# reporting that the published layers no longer match. This gates a deploy on it.
schema_out=$(docker exec api_vp node /opt/api/_schema/schema.test.js 2>&1)
if [ $? -eq 0 ]; then
    pass "Dictionary, canonical views and shapefile names agree"
else
    fail "Published schema contract broken" "$(echo "$schema_out" | grep FAIL | head -5)"
fi

# Field sets identical across GeoJSON and the OGC collection, per group.
for grp in mapped visit; do
    want=$(curl -s --max-time 30 "$API_URL/schema/$grp" | python3 -c "import sys,json;print(json.load(sys.stdin)['x-fieldCount'])" 2>/dev/null)
    got=$(curl -s --max-time 60 "$API_URL/$grp/geojson" | python3 -c "import sys,json;d=json.load(sys.stdin);print(len(d['features'][0]['properties']))" 2>/dev/null)
    if [ -n "$want" ] && [ "$want" = "$got" ]; then
        pass "/$grp/geojson publishes all $want dictionary fields"
    else
        fail "/$grp/geojson field count $got != dictionary $want"
    fi
done

# Usernames publish on visits (K. Tolan 2026-09-24), but never an email address:
# some accounts use one as their username (field_rules.js EMAIL_REDACTED).
uname=$(curl -s --max-time 60 "$API_URL/visit/geojson" | python3 -c "
import sys,json
p=[f['properties'] for f in json.load(sys.stdin)['features']]
has=all('visitUserName' in x and 'visitObserverUserName' in x for x in p)
named=sum(1 for x in p if x.get('visitUserName'))
emails=sum(1 for x in p for k in ('visitUserName','visitObserverUserName') if x.get(k) and '@' in x[k])
print(f'{int(has)} {named} {emails}')" 2>/dev/null)
read u_has u_named u_emails <<<"$uname"
if [ "$u_has" = "1" ] && [ "${u_named:-0}" -gt 0 ] && [ "$u_emails" = "0" ]; then
    pass "/visit/geojson publishes usernames ($u_named visits named), no email addresses"
else
    fail "/visit/geojson usernames: present=$u_has named=$u_named emails=$u_emails" "Expected both fields, names present, zero values containing @"
fi

# The visit form keeps its own copy of the value-equivalence map, because it runs
# in the browser and cannot require the server module. This is what stops the two
# from silently diverging -- which is the whole failure mode being guarded here.
equiv_json=$(curl -s --max-time 10 "$API_URL/schema/vocabularies" 2>/dev/null)
form_html=$(curl -s --max-time 10 "$UI_URL/survey/visit_create.html" 2>/dev/null)
equiv_pairs=$(echo "$equiv_json" | python3 -c "
import sys,json
try:
    d=json.load(sys.stdin)['equivalents']
except Exception:
    sys.exit(0)
for field,m in d.items():
    for k,v in m.items(): print(f'{k}:{v}')
" 2>/dev/null)
if [ -z "$equiv_pairs" ]; then
    fail "Could not read /schema/vocabularies equivalents"
else
    missing=""
    while IFS= read -r pair; do
        k="${pair%%:*}"; v="${pair##*:}"
        echo "$form_html" | grep -q "'$k': '$v'" || missing="$missing $k->$v"
    done <<< "$equiv_pairs"
    if [ -z "$missing" ]; then
        pass "visit form value-equivalence map matches the server"
    else
        fail "visit form missing equivalence pairs:$missing"
    fi
fi

# Field sizes must be discoverable, not inferred. A consumer that has to guess a
# string width picks 4000, which is what inflated the published ArcGIS layers.
for grp in mapped visit; do
    sizes=$(curl -s --max-time 20 "$API_URL/schema/$grp" | python3 -c "
import sys,json
d=json.load(sys.stdin)['properties']
strings=[k for k,v in d.items() if 'string' in v.get('type',[])]
sized=[k for k in strings if 'maxLength' in d[k]]
ext=[k for k,v in d.items() if 'x-dbfWidth' in v or 'x-precision' in v]
print(f'{len(sized)}/{len(strings)}/{len(ext)}/{len(d)}')
" 2>/dev/null)
    sized="${sizes%%/*}"; rest="${sizes#*/}"; total_str="${rest%%/*}"
    if [ -n "$sizes" ] && [ "$sized" = "$total_str" ] && [ "$sized" != "0" ]; then
        pass "/schema/$grp publishes maxLength on all $sized string fields"
    else
        fail "/schema/$grp string fields missing maxLength ($sizes)"
    fi
done

# OGC API - Features Part 5 schema resource, served by us because
# pg_featureserv implements none and publishes no field lengths of its own.
for coll in ogc.mapped_pools ogc.pool_visits; do
    role=$(curl -s --max-time 20 "$API_URL/schema/ogc/$coll" | python3 -c "
import sys,json
d=json.load(sys.stdin)
print(d['properties']['geom'].get('x-ogc-role',''))
" 2>/dev/null)
    if [ "$role" = "primary-geometry" ]; then
        pass "Part 5 schema for $coll declares its primary geometry"
    else
        fail "Part 5 schema for $coll malformed (geom role '$role')"
    fi
done

# The Part 5 schema resource must be DISCOVERABLE, not merely present. Without
# the link relation a conforming client has no reason to believe it exists.
for coll in ogc.mapped_pools ogc.pool_visits; do
    has=$(curl -s --max-time 20 -H 'Accept: application/json' "$API_URL/ogcproxy/collections/$coll" | python3 -c "
import sys,json
d=json.load(sys.stdin)
print('yes' if any('rel/ogc/1.0/schema' in l.get('rel','') for l in d.get('links',[])) else 'no')
" 2>/dev/null)
    if [ "$has" = "yes" ]; then
        pass "$coll advertises its Part 5 schema link"
    else
        fail "$coll missing the Part 5 schema link relation"
    fi
done

conf=$(curl -s --max-time 20 -H 'Accept: application/json' "$API_URL/ogcproxy/conformance" | grep -c "ogcapi-features-5/1.0/conf/schemas" 2>/dev/null)
if [ "$conf" = "1" ]; then
    pass "/conformance declares the Part 5 schemas class"
else
    fail "/conformance missing the Part 5 schemas conformance class"
fi

# The browse page must offer a route to the schema too -- a link relation is no
# use to a person reading the collection in a browser.
if curl -s --max-time 20 "http://localhost:9010/collections/ogc.mapped_pools.html" 2>/dev/null | grep -q "SCHEMA"; then
    pass "OGC collection browse page links to the schema"
else
    fail "OGC collection browse page has no schema link (template override missing?)"
fi

# Data definitions are reachable and unauthenticated.
for path in /schema /schema/vocabularies /schema/mapped /schema/visit/shapefile /schema/visit/arcgis /schema/ogc/ogc.mapped_pools /openapi.json /docs; do
    code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 "$API_URL$path" 2>/dev/null)
    if [ "$code" = "200" ]; then
        pass "GET $path returns 200"
    else
        fail "GET $path returned $code"
    fi
done

# =============================================================================
section "Offline deliverability (urlsToCache.js → ui_vp)"
# =============================================================================
# Runtime complement to sw-validate.js (build-time graph check). Every URL
# listed in urlsToCache.js must return HTTP 200 + non-empty body from the
# running ui_vp container; otherwise the SW install fails offline and a
# field volunteer hits "Unavailable Offline" on first visit. Standalone
# script is committed alongside sw-build/sw-validate; we just delegate.
if BASE="$UI_URL" ./ui_vp/uiVPAtlas/test-offline-serve.sh > /tmp/offline_serve_out.$$ 2>&1; then
    summary=$(tail -1 /tmp/offline_serve_out.$$)
    pass "All precached URLs deliverable ($summary)"
else
    fail "Some precached URLs are not deliverable" "$(tail -20 /tmp/offline_serve_out.$$)"
fi
rm -f /tmp/offline_serve_out.$$

# =============================================================================
# SUMMARY
# =============================================================================
echo ""
echo "=============================================="
echo -e "  ${GREEN}Passed: $PASSED${NC}  ${RED}Failed: $FAILED${NC}  Total: $TOTAL"
echo "=============================================="

if [ $FAILED -gt 0 ]; then
    echo -e "  ${RED}STACK NOT READY FOR DEPLOYMENT${NC}"
    exit 1
else
    echo -e "  ${GREEN}ALL TESTS PASSED - READY FOR DEPLOYMENT${NC}"
    exit 0
fi
