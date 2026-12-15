-- 운영 DB(이미 고객·매물이 있는 DB)에 사무소 구분 칸을 더함. 한 번만, schema.sql 보다 먼저 실행.
-- 1) 백업: wrangler d1 export greath-onestop --remote --output=backup-before-members.sql
-- 2) 이 파일: wrangler d1 execute greath-onestop --remote --file=migrations/0001_members.sql
-- 3) 회원 표: wrangler d1 execute greath-onestop --remote --file=schema.sql (CREATE IF NOT EXISTS 라 기존 표는 그대로)

ALTER TABLE customers ADD COLUMN office_id INTEGER;
ALTER TABLE properties ADD COLUMN office_id INTEGER;

-- 지금까지 쌓인 고객·매물은 모두 길벗공인중개사사무소 것 (등록번호 11500-2017-00077)
UPDATE customers SET office_id = (SELECT id FROM offices WHERE replace(reg_no, '-', '') LIKE '%11500201700077%' ORDER BY id LIMIT 1)
  WHERE office_id IS NULL;
UPDATE properties SET office_id = (SELECT id FROM offices WHERE replace(reg_no, '-', '') LIKE '%11500201700077%' ORDER BY id LIMIT 1)
  WHERE office_id IS NULL;

DROP INDEX IF EXISTS ux_customers_phone;
CREATE UNIQUE INDEX IF NOT EXISTS ux_customers_office_phone ON customers(office_id, phone);
CREATE INDEX IF NOT EXISTS ix_properties_office ON properties(office_id, id);
