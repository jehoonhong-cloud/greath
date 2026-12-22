-- 원스톱 매물 광고 프로그램 DB (Cloudflare D1 / SQLite)

-- 고객·매물은 사무소(office_id = offices.id)별로 나눔. 이미 있는 운영 DB는 migrations/0001_members.sql 로 칸을 더함
CREATE TABLE IF NOT EXISTS customers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id     INTEGER,           -- 이 고객을 받은 사무소
  name          TEXT NOT NULL,
  phone         TEXT NOT NULL,
  consent_at    TEXT,              -- 개인정보 수집·이용 동의 시각 (통화 중 구두 동의 기록)
  consent_note  TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
DROP INDEX IF EXISTS ux_customers_phone;  -- 예전: 전화번호 하나에 고객 하나(사무소 구분 없음)
CREATE UNIQUE INDEX IF NOT EXISTS ux_customers_office_phone ON customers(office_id, phone);

CREATE TABLE IF NOT EXISTS properties (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id       INTEGER,         -- 이 매물을 받은 사무소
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
  -- 토지 (0002)
  jimok           TEXT,            -- 지목 (법정 28종만)
  land_area_m2    REAL,            -- 토지 면적(㎡)
  zoning          TEXT,            -- 용도지역
  road_side       TEXT,            -- 도로 접함
  memo            TEXT,            -- 내부 메모(광고에 안 나감)
  status          TEXT NOT NULL DEFAULT '접수', -- 접수 / 광고중 / 거래완료 / 취소
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_properties_customer ON properties(customer_id);
CREATE INDEX IF NOT EXISTS ix_properties_office ON properties(office_id, id);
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

-- ===== 중개사 지도 =====
-- 서울시 부동산 중개업소 정보(landBizInfo)에서 매일 갱신
CREATE TABLE IF NOT EXISTS offices (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  sys_reg_no  TEXT NOT NULL UNIQUE,   -- 서울시 시스템등록번호
  reg_no      TEXT,                   -- 중개사무소 등록번호
  name        TEXT NOT NULL,
  ceo         TEXT,                   -- 대표 공인중개사
  tel         TEXT,
  addr        TEXT,
  sgg_cd      TEXT,
  gu          TEXT,
  dong        TEXT,
  status      TEXT,                   -- 영업중 / 휴업 / 폐업 ...
  adm_cd      TEXT, rn_mgt_sn TEXT, udrt_yn TEXT, bld_mnnm TEXT, bld_slno TEXT,
  lat         REAL,
  lon         REAL,
  synced_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
-- 구 코드 색인은 쓰지 않아 뺌 (무료 요금제 쓰기 양 절약). 지도는 위경도 색인으로 범위만 읽음
DROP INDEX IF EXISTS ix_offices_sgg;
CREATE INDEX IF NOT EXISTS ix_offices_geo ON offices(lat, lon);

-- 지도 갱신 기록 (마지막 확인일 등)
CREATE TABLE IF NOT EXISTS map_meta (
  k TEXT PRIMARY KEY,
  v TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 사장님이 직접 쓰는 소개 (광고 고객만 사진·소개글 노출)
CREATE TABLE IF NOT EXISTS office_profiles (
  office_id   INTEGER PRIMARY KEY REFERENCES offices(id),
  self_tags   TEXT,                   -- JSON 배열, 최대 3개 (예: ["오피스텔 전월세"])
  intro       TEXT,
  hours       TEXT,
  photo_url   TEXT,
  tel_override TEXT,                  -- 사무소 본인이 정정한 번호 (매일 갱신이 덮어쓰지 않음)
  affiliate   INTEGER NOT NULL DEFAULT 0, -- 1 = 그레이트에이치 대표 소유 사무소 (길벗부동산)
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 지도 광고 계약
CREATE TABLE IF NOT EXISTS ad_contracts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id   INTEGER NOT NULL REFERENCES offices(id),
  plan        TEXT,                   -- 2주 무료 체험 / 25만+지도 / 45만 / 79만
  start_date  TEXT NOT NULL,          -- YYYY-MM-DD
  end_date    TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_ads_office ON ad_contracts(office_id);

-- 중개보수 영수증 확인 후기 (영수증 원본은 저장하지 않고 중복검사 값만)
CREATE TABLE IF NOT EXISTS reviews (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id       INTEGER NOT NULL REFERENCES offices(id),
  author_area     TEXT,               -- 예: 마곡동 손님
  property_type   TEXT NOT NULL,      -- 아파트 / 오피스텔 / 빌라 / 상가·사무실 / 토지
  deal_type       TEXT NOT NULL,      -- 매매 / 전세 / 월세
  building_name   TEXT,               -- 내부 기록용, 공개 안 함
  contract_month  TEXT NOT NULL,      -- YYYY-MM (계약 후 1년 안에만 작성, 공개 안 함)
  receipt_hash    TEXT UNIQUE,        -- 사무소 등록번호+결제일+승인번호의 SHA-256 (같은 영수증 재사용 방지)
  score_accuracy  INTEGER NOT NULL CHECK (score_accuracy BETWEEN 1 AND 5), -- 중개보수·계약 절차를 미리 설명받았나요
  score_manner    INTEGER NOT NULL CHECK (score_manner BETWEEN 1 AND 5),
  score_local     INTEGER NOT NULL CHECK (score_local BETWEEN 1 AND 5),
  body            TEXT NOT NULL,
  verified_at     TEXT,               -- 거래 확인 시각
  status          TEXT NOT NULL DEFAULT '확인 대기', -- 확인 대기 / 게시 / 임시 가림 / 제외(대가 확인 등, 비공개) / 반려
  hidden_until    TEXT,               -- 임시조치 종료일 (최대 30일)
  owner_reply     TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_reviews_office ON reviews(office_id, status);

CREATE TABLE IF NOT EXISTS review_reports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  review_id   INTEGER NOT NULL REFERENCES reviews(id),
  reason      TEXT NOT NULL,          -- 욕설 / 개인정보 / 사실과 다름 / 권리침해
  reporter    TEXT,
  result      TEXT,
  notified_at TEXT,                   -- 신청인·작성자에게 조치를 알린 시각 (정보통신망법 44조의2)
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 정보 수정·삭제 요청 (사무소 본인)
CREATE TABLE IF NOT EXISTS office_requests (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id   INTEGER REFERENCES offices(id),
  kind        TEXT NOT NULL,          -- 수정 / 삭제
  body        TEXT NOT NULL,
  contact     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== 중개사 회원 (1단계 비공개 시험, MEMBERS_ON=on 일 때만 열림) =====
-- 가입 신청: 대표 공인중개사 본인만. 서류 사진(등록증·사업자등록증)은 승인·거절 뒤 바로 지움
CREATE TABLE IF NOT EXISTS members (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id      INTEGER NOT NULL REFERENCES offices(id),
  applicant_name TEXT NOT NULL,
  phone          TEXT NOT NULL,
  email          TEXT NOT NULL,
  pw_hash        TEXT NOT NULL,        -- PBKDF2-SHA256
  consent_at     TEXT NOT NULL,        -- 개인정보 수집·이용 동의 시각
  status         TEXT NOT NULL DEFAULT '대기', -- 대기 / 승인 / 거절
  decided_at     TEXT,
  decision_note  TEXT,                 -- 관리자 확인 항목(JSON)
  free_from      TEXT,                 -- (2단계) 무료 기간 시작 = 승인일
  free_until     TEXT,                 -- (2단계) 무료 기간 끝 (BROKER_FREE_MONTHS, 기본 2개월)
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_members_office ON members(office_id, status);
CREATE INDEX IF NOT EXISTS ix_members_email ON members(email);

CREATE TABLE IF NOT EXISTS member_docs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id),
  kind        TEXT NOT NULL,            -- 등록증 / 사업자등록증
  data        TEXT NOT NULL,            -- 사진(data URL). 처리 뒤 삭제
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 로그인 (토큰 원문은 저장하지 않고 SHA-256만)
CREATE TABLE IF NOT EXISTS member_sessions (
  token_hash  TEXT PRIMARY KEY,
  member_id   INTEGER NOT NULL REFERENCES members(id),
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== 손님 의뢰 (2번 작업). REQUESTS_ON=on 일 때만 쓰임 =====
-- 조건 칸만 평문. 휴대폰 번호·물건 주소는 request_private 에 암호화(DATA_KEY)해서 따로
CREATE TABLE IF NOT EXISTS requests (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kind          TEXT NOT NULL,              -- 내놓기 / 찾기
  gu            TEXT NOT NULL,
  dong          TEXT NOT NULL,
  property_type TEXT NOT NULL,
  deal_type     TEXT NOT NULL,
  price_min     INTEGER, price_max INTEGER, monthly_max INTEGER,  -- 만원
  area_min      REAL, area_max REAL,                             -- ㎡
  move_in       TEXT,
  memo          TEXT,                       -- 손님 글 그대로 (연락처·상세주소는 막음, AI에 안 보냄)
  slots         TEXT NOT NULL DEFAULT '[]', -- 방문 가능 시간 JSON (최대 3개)
  form_ver      INTEGER,                    -- (2단계) 기본 양식 판. NULL = 1단계 의뢰
  answers       TEXT,                       -- (2단계) 종류별 칸 답 JSON {칸:{v,src}} (주소를 알 수 있는 값은 빼고)
  missing_ad    TEXT,                       -- (2단계) 광고 필수인데 빈 칸 JSON
  status        TEXT NOT NULL DEFAULT '접수', -- 접수 / 만남 확정 / 만료 / 취소
  phone_hash    TEXT NOT NULL,
  result_hash   TEXT NOT NULL UNIQUE,       -- 일회용 결과 링크(해시만 저장)
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_requests_status ON requests(status, expires_at);
CREATE INDEX IF NOT EXISTS ix_requests_phone ON requests(phone_hash, status);

CREATE TABLE IF NOT EXISTS request_private (
  request_id INTEGER PRIMARY KEY,
  phone_enc  TEXT NOT NULL,
  addr_enc   TEXT,
  answers_enc TEXT                -- (2단계) 주소를 알 수 있는 답(단지·건물 이름, 대장 원본) 암호화
);

-- 동의 기록: 손님 수집·이용 / (3번) 연락처 전달 / (4번) 고객 DB·광고 준비
CREATE TABLE IF NOT EXISTS consents (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  subject    TEXT NOT NULL,                -- 손님 / 중개사
  request_id INTEGER,
  office_id  INTEGER,
  kind       TEXT NOT NULL,
  version    TEXT NOT NULL,
  at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_consents_req ON consents(request_id);

-- 의뢰 → 사무소 전달 (3번 작업에서 전달·수락·약속)
CREATE TABLE IF NOT EXISTS deliveries (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id  INTEGER NOT NULL,
  office_id   INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT '전달 전', -- 전달 전 / 전달 / 수락 / 거절 / 만료 / 선택됨 / 안 고름
  sent_at     TEXT, answered_at TEXT,
  slot        TEXT,                          -- 사무소가 고른 방문 시간
  note        TEXT,
  imported_property_id INTEGER,              -- (4번) 손님 동의 뒤 원스톱 매물로 가져온 번호
  office_form_ver INTEGER,                   -- (2단계) 손님이 볼 때 이 사무소 양식 판
  extra_answers TEXT,                        -- (2단계) 이 사무소 추가 질문의 답 JSON (이 사무소에만 보임)
  ask_later   TEXT,                          -- (2단계) 못 물은 질문·빈 필수 칸 → 상담 때 확인
  UNIQUE (request_id, office_id)
);
CREATE INDEX IF NOT EXISTS ix_deliveries_office ON deliveries(office_id, status);

CREATE TABLE IF NOT EXISTS phone_codes (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  phone_hash     TEXT NOT NULL,
  ip_hash        TEXT,
  code_hash      TEXT NOT NULL,
  expires_at     TEXT NOT NULL,
  attempts       INTEGER NOT NULL DEFAULT 0,
  verified_hash  TEXT,
  verified_until TEXT,
  used           INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_phone_codes_phone ON phone_codes(phone_hash, created_at);
CREATE INDEX IF NOT EXISTS ix_phone_codes_ip ON phone_codes(ip_hash, created_at);
CREATE INDEX IF NOT EXISTS ix_phone_codes_verified ON phone_codes(verified_hash);

-- 모의 문자함: SMS_MODE=mock 이면 실제로 안 보내고 여기만 (하루 뒤 지움)
CREATE TABLE IF NOT EXISTS sms_outbox (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  to_masked  TEXT NOT NULL,
  body       TEXT NOT NULL,
  kind       TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- AI 도움말 질문 기록 (CHAT_KEEP_DAYS, 기본 7일 뒤 지움). 연락처가 든 질문은 남기지 않음
CREATE TABLE IF NOT EXISTS help_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  field      TEXT,
  question   TEXT,
  answer     TEXT,
  source     TEXT,
  ip_hash    TEXT,                       -- AI 요금 막기: 접속 주소마다 하루 20번까지만 AI 답
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- (2단계) 사무소별 양식 덮어쓰기. 판마다 한 줄, 고치면 새 판 (예전 의뢰는 그 판으로 다시 보임)
CREATE TABLE IF NOT EXISTS office_forms (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id  INTEGER NOT NULL,
  version    INTEGER NOT NULL,
  base_ver   INTEGER NOT NULL,
  spec       TEXT NOT NULL,            -- {hide:[칸], require:[칸], extra:[{id,label,type,options,kinds,types}]}
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (office_id, version)
);

-- 2단계 A: 공공 API 보관본 (24시간). 열쇠는 HMAC(주소 안 보임), 내용은 암호화, 시각은 1시간 단위
CREATE TABLE IF NOT EXISTS api_cache (
  k    TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  hour TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_api_cache_hour ON api_cache(hour);
-- 손님 주소 조회 수 (접속 주소 해시, 1시간 단위)
CREATE TABLE IF NOT EXISTS fill_log (
  ip_hash TEXT NOT NULL,
  hour    TEXT NOT NULL,
  n       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip_hash, hour)
);

-- (2단계 D) 사무소별 광고 프로그램 칸 틀. 없으면 한방 표준안
CREATE TABLE IF NOT EXISTS office_ad_templates (
  office_id  INTEGER PRIMARY KEY,
  program    TEXT NOT NULL,             -- 한방 / 네모 / 직방 / 다방 / 기타
  columns    TEXT NOT NULL,             -- [{header, key}] JSON. key 없으면 빈 칸
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- (2단계 D) 전날 접수 매물 묶음(CSV). 사무소가 받아서 자기 프로그램에 직접 올림. 파일은 7일 뒤 지움
CREATE TABLE IF NOT EXISTS ad_batches (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id  INTEGER NOT NULL,
  day        TEXT NOT NULL,             -- 한국 날짜
  kind       TEXT NOT NULL,             -- 자동 / 바로
  program    TEXT NOT NULL,
  count      INTEGER NOT NULL,
  held       TEXT,                      -- 광고 필수 칸이 빠져 다음으로 미룬 매물 [{id, addr, missing}]
  csv        TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_ad_batches_office ON ad_batches(office_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ad_batches_auto ON ad_batches(office_id, day) WHERE kind = '자동';

-- (2단계 D) 이미 묶음에 넣은 매물 (두 번 안 넣음)
CREATE TABLE IF NOT EXISTS ad_sent (
  office_id   INTEGER NOT NULL,
  property_id INTEGER NOT NULL,
  batch_id    INTEGER NOT NULL,
  PRIMARY KEY (office_id, property_id)
);
