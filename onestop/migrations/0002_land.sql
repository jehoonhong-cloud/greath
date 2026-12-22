-- 0002 토지 매물 칸 (2자 토론 12-19 A안). 0001과 따로 반영. 칸만 더하고 아무것도 지우지 않음.
-- 순서(운영): 백업 → 0001 → schema.sql → 0002 → 스위치 켜기. 새 DB는 schema.sql 만 (이미 칸이 있음 → 0002 실행하지 않음)
-- 1) 백업: wrangler d1 export greath-onestop --remote --output=backup-before-0002.sql
-- 2) 이 파일: wrangler d1 execute greath-onestop --remote --file=migrations/0002_land.sql
-- 되돌리기: 스위치만 끔. 칸과 데이터는 지우지 않음 (묶음의 토지 차단은 스위치와 상관없이 계속 걸림)

ALTER TABLE properties ADD COLUMN jimok TEXT;          -- 지목 (법정 28종만)
ALTER TABLE properties ADD COLUMN land_area_m2 REAL;   -- 토지 면적(㎡)
ALTER TABLE properties ADD COLUMN zoning TEXT;         -- 용도지역
ALTER TABLE properties ADD COLUMN road_side TEXT;      -- 도로 접함
