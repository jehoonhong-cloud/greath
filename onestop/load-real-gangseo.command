#!/bin/zsh
# 중개사 지도: 강서구 실제 중개사무소를 내 Mac(로컬)에만 불러와서 확인하는 스크립트.
# 운영 사이트에는 아무것도 올리지 않아요. 키 값은 화면에 나오지 않아요.
cd "${0:A:h}" || exit 1
ENVF="$HOME/.config/hj-keys/greath.env"
PORT=8788

for k in SEOUL_API_KEY JUSO_COORD_KEY; do
  if ! grep -q "^$k=." "$ENVF" 2>/dev/null; then
    echo "$k 가 아직 없어요. ~/.config/hj-keys/add_key.command 로 넣어 주세요."
    exit 1
  fi
done

# 로컬용 비밀값 파일 (.dev.vars, git에 안 올라감)
umask 077
{ echo "LOCAL_DEV=1"; grep -E '^(SEOUL_API_KEY|JUSO_COORD_KEY|DATA_GO_KR_BLDG_KEY|JUSO_SEARCH_KEY)=' "$ENVF"; } > .dev.vars

[ -e node_modules ] || ln -s ../../onestop-test/onestop/node_modules node_modules

echo "로컬 DB 준비 중..."
npx wrangler d1 execute greath-onestop --local --file=schema.sql >/dev/null 2>&1 || { echo "로컬 DB 준비 실패"; exit 1; }

npx wrangler dev --local --port $PORT > /tmp/agentmap-dev.log 2>&1 &
DEV=$!
trap "kill $DEV 2>/dev/null" EXIT INT TERM
for i in {1..40}; do curl -s -o /dev/null "http://localhost:$PORT/map.html" && break; sleep 1; done

echo "서울시 중개업소 목록 받는 중 (1~2분)..."
SYNC=$(curl -s -m 300 -X POST "http://localhost:$PORT/api/map/sync")
echo "목록 결과: $SYNC"
echo "$SYNC" | grep -q '"saved"' || { echo "목록 받기 실패. 로그: /tmp/agentmap-dev.log"; exit 1; }

echo "지도 위치(좌표) 채우는 중..."
FAILED_TOTAL=0
while true; do
  R=$(curl -s -m 300 -X POST "http://localhost:$PORT/api/map/geocode")
  G=$(echo "$R" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(`${j.geocoded} ${j.left} ${j.failed.length}`)}catch{console.log("ERR")}})')
  [ "$G" = "ERR" ] && { echo "좌표 채우기 오류: $R"; break; }
  set -- ${=G}
  echo "  이번에 $1곳 채움, 남은 곳 $2곳"
  FAILED_TOTAL=$3
  [ "$1" = "0" ] && break
  [ "$2" = "0" ] && break
done
[ "$FAILED_TOTAL" != "0" ] && echo "좌표를 못 찾은 곳: $FAILED_TOTAL곳 (주소 정보가 부족한 곳)"

echo ""
echo "완료. 브라우저에서 지도를 열어요: http://localhost:$PORT/map.html"
echo "이 창을 닫으면 지도도 꺼져요."
open "http://localhost:$PORT/map.html"
wait $DEV
