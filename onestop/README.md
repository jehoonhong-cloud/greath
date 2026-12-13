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
