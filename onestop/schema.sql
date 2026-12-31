-- 원스톱 매물 광고 프로그램 DB (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS customers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  phone         TEXT NOT NULL,
  consent_at    TEXT,              -- 개인정보 수집·이용 동의 시각 (통화 중 구두 동의 기록)
  consent_note  TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_customers_phone ON customers(phone);

CREATE TABLE IF NOT EXISTS properties (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id     INTEGER NOT NULL REFERENCES customers(id),
  road_addr       TEXT,
  jibun_addr      TEXT,
  pnu             TEXT,            -- 19자리: 시군구5+법정동5+대지/산1+본번4+부번4
  dong_nm         TEXT,            -- 동 (아파트·오피스텔)
  ho_nm           TEXT,            -- 호
  -- 건축물대장 자동 입력
  bld_nm          TEXT,
  main_purps      TEXT,            -- 주용도
  structure       TEXT,
  tot_area        REAL,            -- 연면적(㎡)
  excl_area       REAL,            -- 전용면적(㎡, 전유부)
  grnd_flr_cnt    INTEGER,
  ugrnd_flr_cnt   INTEGER,
  use_apr_day     TEXT,            -- 사용승인일 YYYYMMDD
  parking_cnt     INTEGER,
  elevator_cnt    INTEGER,
  hhld_cnt        INTEGER,
  -- 사장님 입력
  deal_type       TEXT,            -- 매매 / 전세 / 월세 / 단기
  price           INTEGER,         -- 매매가 또는 보증금(만원)
  monthly_rent    INTEGER,         -- 월세(만원)
  maintenance_fee INTEGER,         -- 관리비(만원)
  floor           TEXT,            -- 해당 층
  direction       TEXT,            -- 방향 (기준: 거실 등)
  rooms           INTEGER,
  baths           INTEGER,
  move_in         TEXT,            -- 입주가능일 (즉시 / 협의 / 날짜)
  unit_purps      TEXT,            -- 호실 용도(전유부). 광고 종류는 이 값 우선
  parking_note    TEXT,            -- 예: 단지 전체
  ad_desc         TEXT,            -- 광고에 들어가는 설명
  memo            TEXT,            -- 내부 메모(광고에 안 나감)
  status          TEXT NOT NULL DEFAULT '접수', -- 접수 / 광고중 / 거래완료 / 취소
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_properties_customer ON properties(customer_id);
CREATE INDEX IF NOT EXISTS ix_properties_pnu ON properties(pnu);

-- 공공데이터 응답 원본 (언제 기준 정보였는지 증빙)
CREATE TABLE IF NOT EXISTS building_raw (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  source      TEXT NOT NULL,       -- getBrTitleInfo / getBrExposPubuseAreaInfo
  payload     TEXT NOT NULL,
  fetched_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ads (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id  INTEGER NOT NULL REFERENCES properties(id),
  channel      TEXT NOT NULL,      -- naver / hanbang / nemo / zigbang / dabang / daangn / blog / instagram
  body         TEXT NOT NULL,
  check_ok     INTEGER NOT NULL,   -- 법정 표시사항 검사 통과 여부
  check_missing TEXT,
  status       TEXT NOT NULL DEFAULT '준비', -- 준비 / 게시 / 내림
  posted_at    TEXT,
  posted_url   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_ads_property ON ads(property_id);
