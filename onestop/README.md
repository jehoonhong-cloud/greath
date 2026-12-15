# 원스톱 매물 광고 (1차 버전)

전화 문의 → 주소 검색 → 건축물대장 자동 조회 → 고객 DB 쌓기 → 광고처별 완성본.
첫 사용처: 길벗공인중개사사무소. 계획 문서: https://claude.ai/artifact/Jh4SgYo9N65dN2GEBp75ou

## 구성
- `src/worker.js` Cloudflare Worker API (`/api/address`, `/api/building`, `/api/inquiries`, `/api/properties/:id/ads|status`)
- `src/lib.js` 주소→PNU 변환, 건축물대장 정리, 법정 표시사항 검사, 광고처별 문구
- `public/index.html` 사장님용 화면
- `schema.sql` D1(SQLite) 표: customers, properties, building_raw, ads

## 쓰는 공공 API
- 도로명주소 검색 API `business.juso.go.kr/addrlink/addrLinkApi.do` (JUSO_SEARCH_KEY)
- 국토교통부 건축HUB 건축물대장 `apis.data.go.kr/1613000/BldRgstHubService` — getBrTitleInfo(표제부), getBrExposPubuseAreaInfo(전유공용면적) (DATA_GO_KR_BLDG_KEY)

## 로컬 실행
```
npm i
npm run db:local
# .dev.vars 에 DATA_GO_KR_BLDG_KEY=..., JUSO_SEARCH_KEY=... (커밋 금지)
npm run dev   # http://localhost:8787
npm test
```

## 지켜야 할 것
- 매물 광고 게시는 개업공인중개사 본인 계정에서 본인이 직접 (공인중개사법 제18조의2). 프로그램은 완성본까지만 만든다.
- 법정 표시사항이 빠지면 완성본에 빨간 경고가 뜬다. `wrangler.toml`의 OFFICE_TEL(사무소 전화)은 아직 비어 있다.
- 거래완료·취소로 바꾸면 게시된 광고를 '내림 필요'로 표시한다.

## 중개사 지도 (`/map.html`)
손님용 공개 지도. 주변 중개사무소 전체 + 광고 사무소("광고" 표시) + 거래 확인 후기. 기획안: https://claude.ai/artifact/86fARcy84H2EZxe3Md5Ppf
- `src/maplib.js` 서울시 데이터 정리, UTM-K→위경도 변환, 후기 집계, 광고 칸 규칙(가까운 광고 최대 2곳, 목록 순서와 분리)
- `src/map.js` 공개 API(`GET /api/map/offices`, `GET /api/map/offices/:id/reviews`, 신고·수정 요청) + 관리 API(토큰: sync, geocode, profile, ads, reviews, inbox) + cron
- 데이터: 서울시 부동산 중개업소 정보(landBizInfo, `SEOUL_API_KEY`) → 도로명주소 좌표제공 API(`JUSO_COORD_KEY`)로 위치
- cron: 매일 03:00 KST 목록 갱신, 15분마다 좌표 40곳씩 채우기(무료 요금제 외부 호출 50번 제한)
- 시연: `npm run db:map-demo` 후 `npm run dev` → http://localhost:8787/map.html (예시 사무소는 가짜, 운영 DB에 넣지 말 것)
- 지켜야 할 것: 광고는 항상 "광고" 표시, 점수·순서에 영향 없음, 소개글에 '1위·추천·인증' 금지, 길벗은 "그레이트에이치 대표 소유" 표시. 후기는 중개보수 영수증 확인분만(원본 저장 안 함, 사무소 등록번호+결제일+승인번호 해시로 중복 차단), 최근 12개월만 집계, 건물명·계약월 비공개. 신고 시 임시 가림 최대 30일(자동 복구 안 함, 신청인·작성자 통지). 공공데이터에서 빠진 사무소는 숨기지 않고 "확인 중". 손님 현재 위치는 서버로 보내지 않음
- 확인 필요: 서울시 API가 http·8088 포트라 Cloudflare Worker에서 호출되는지 배포 후 확인

## 중개사 회원 (AI 비서 1단계, 1번 작업)
가입 신청 → 관리자 승인 → 로그인. 고객·매물·광고 문구는 로그인한 사무소 것만 보이고 씀. 계획: /mnt/project-files/greath/중개사AI비서-1단계-개발계획.md
- `src/members.js` 가입 신청 검사, 비밀번호(PBKDF2), 로그인 토큰(SHA-256만 저장, 30일), 관리자 승인(확인 4가지 모두 체크해야 승인), 지도 참여 표시
- 화면: `/join.html?office=사무소번호`(가입 신청), `/login.html`(회원 로그인 + 관리 비밀번호), `/admin-members.html`(관리자 승인)
- 가입은 대표 공인중개사 본인만(지도 공공데이터의 대표 이름과 같아야 함). 등록증·사업자등록증 사진 필수, 승인·거절하면 사진은 바로 지움
- 승인 조건: 등록번호 일치, 대표자 일치, 사업자등록증 일치, 공공데이터의 사무소 전화로 본인 신청 확인 (관리자가 직접)
- 관리 비밀번호(ADMIN_TOKEN)로 들어오면 길벗 사무소(대표 소유 표시 사무소 또는 OFFICE_REG_NO)로 봄. 지도 관리는 관리자만
- 스위치: `MEMBERS_ON=on` 일 때만 가입·로그인·지도 '참여' 표시가 열림. 기본은 꺼짐
- 운영 DB 반영 순서: 백업 → `migrations/0001_members.sql` → `schema.sql` (기존 고객·매물은 길벗 사무소로 옮김)
- 시험: `npm test`, `npm run test:e2e` (가짜 예시 사무소·임시 DB로 가입→승인→로그인→데이터 분리 27개 확인, 예전 DB 이전도 확인)

## 손님 의뢰 (2번 작업, 비공개 시험)

- 켜기: `MEMBERS_ON=on` + `REQUESTS_ON=on` + 비밀값 `DATA_KEY`(base64 32바이트, 번호·주소 암호화). 없으면 `/api/req*` 는 닫혀 있음.
- 화면: `/request.html` (손님 의뢰 양식·휴대폰 인증·동의·도움말), `/r.html?t=…` (일회용 결과 링크, 취소하면 바로 지움).
- 문자: `SMS_MODE=mock`(기본)이면 실제로 안 보내고 관리자 `/api/admin/req/outbox` 에만 남김. 실제 문자 업체는 가입 뒤에 붙임.
- AI 도움말: `ANTHROPIC_API_KEY` 없으면 정해진 칸 설명만. 있으면 `AI_MODEL`(기본 claude-haiku-5-5). 가격 질문·연락처는 AI에 안 보냄.
- 받는 구: `REQ_GU` (기본 강서구). 의뢰는 7일 뒤 15분 cron에서 파기, 도움말 기록은 `CHAT_KEEP_DAYS`(기본 7일).
- 사무소: `/office-requests.html` (받은 의뢰 수락·거절, 확정되면 손님 번호, 손님이 장부 등록에 동의한 내놓기는 원스톱 매물로 가져오기). 손님은 `/r.html` 에서 사무소 고르기·연락처 전달 동의·(내놓기) 장부 등록 동의.
- 사무소 알림 방식(이메일+웹푸시 또는 문자)은 정해지면 붙임. 지금은 모의 문자함에 `사무소 #번호`로 남김.
- 시험: `npm test`, `npm run test:e2e` (가입·분리 27 + 의뢰 35 + 전달·확정 32 + 원스톱 연결 20).
