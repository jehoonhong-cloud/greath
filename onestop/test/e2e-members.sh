#!/bin/sh
# 로컬 끝까지 시험 (가짜 예시 사무소, 새 임시 DB). 운영 DB·.dev.vars 안 씀
set -e
cd "$(dirname "$0")/.."
STATE=$(mktemp -d /tmp/onestop-e2e.XXXXXX)
PORT=8799
echo "임시 DB: $STATE"

# 1) 예전 구조 DB에 고객·매물이 있는 상태에서 이전(migration)이 잘 되는지
if git cat-file -e 20cf250:onestop/schema.sql 2>/dev/null; then git show 20cf250:onestop/schema.sql > "$STATE/old-schema.sql"; fi
npx wrangler d1 execute greath-onestop --local --persist-to "$STATE" --file="$STATE/old-schema.sql" >/dev/null
npx wrangler d1 execute greath-onestop --local --persist-to "$STATE" --file=demo/map-demo.sql >/dev/null
npx wrangler d1 execute greath-onestop --local --persist-to "$STATE" --command="INSERT INTO customers (name, phone) VALUES ('예전 손님', '01099998888'); INSERT INTO properties (customer_id, road_addr) VALUES (1, '예전 길벗 매물');" >/dev/null
npx wrangler d1 execute greath-onestop --local --persist-to "$STATE" --file=migrations/0001_members.sql >/dev/null
npx wrangler d1 execute greath-onestop --local --persist-to "$STATE" --file=schema.sql >/dev/null
npx wrangler d1 execute greath-onestop --local --persist-to "$STATE" --json --command="SELECT (SELECT office_id FROM properties WHERE road_addr='예전 길벗 매물') AS moved, (SELECT id FROM offices WHERE sys_reg_no='DEMO-GILBEOT') AS gilbeot" | grep -E '"(moved|gilbeot)"'
# 시험 화면용으로 예전 매물은 지움 (관리자 목록 비교를 단순하게)
npx wrangler d1 execute greath-onestop --local --persist-to "$STATE" --command="DELETE FROM properties; DELETE FROM customers;" >/dev/null

# 2) 서버 띄우고 끝까지 시험
KEY="$(openssl rand -base64 32)"
npx wrangler dev --local --port $PORT --persist-to "$STATE" --var ADMIN_TOKEN:testadmin --var MEMBERS_ON:on --var REQUESTS_ON:on --var SMS_MODE:mock --var DATA_KEY:"$KEY" >"$STATE/dev.log" 2>&1 &
DEV=$!
trap 'kill $DEV 2>/dev/null' EXIT
for i in $(seq 1 40); do curl -s "http://localhost:$PORT/api/map/offices" >/dev/null 2>&1 && break; sleep 0.5; done
node test/e2e-members.mjs "http://localhost:$PORT"
node test/e2e-requests.mjs "http://localhost:$PORT" "$STATE"
node test/e2e-flow.mjs "http://localhost:$PORT" "$STATE"
node test/e2e-onestop.mjs "http://localhost:$PORT" "$STATE"

# 3) 2단계 양식 켜고 같은 DB로 다시 띄워 시험
kill $DEV 2>/dev/null || true; wait $DEV 2>/dev/null || true
npx wrangler dev --local --port $PORT --persist-to "$STATE" --var ADMIN_TOKEN:testadmin --var MEMBERS_ON:on --var REQUESTS_ON:on --test-scheduled --var FORMS_ON:on --var FILL_MODE:mock --var SMS_MODE:mock --var DATA_KEY:"$KEY" >"$STATE/dev2.log" 2>&1 &
DEV=$!
for i in $(seq 1 40); do curl -s "http://localhost:$PORT/api/map/offices" >/dev/null 2>&1 && break; sleep 0.5; done
node test/e2e-forms.mjs "http://localhost:$PORT" "$STATE"
node test/e2e-ads.mjs "http://localhost:$PORT" "$STATE"
# 화면 사진 (선택): UI_SHOTS=1
if [ -n "$UI_SHOTS" ]; then node test/ui-shots.mjs "http://localhost:$PORT" /tmp/onestop-shots testadmin; fi
