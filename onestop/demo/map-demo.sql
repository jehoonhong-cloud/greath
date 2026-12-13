-- 로컬 시연용 예시 데이터. 운영 DB에 넣지 말 것. (npm run db:map-demo)
-- '예시' 사무소는 가짜이고, 좌표도 시연용 대략값이에요. 실제 목록은 /api/map/sync 로 서울시 공공데이터에서 받아요.
DELETE FROM reviews; DELETE FROM ad_contracts; DELETE FROM office_profiles; DELETE FROM offices WHERE sys_reg_no LIKE 'DEMO-%';
INSERT INTO offices (sys_reg_no, reg_no, name, ceo, tel, addr, sgg_cd, gu, dong, status, lat, lon) VALUES
 ('DEMO-GILBEOT', '11500-2017-00077', '길벗공인중개사사무소', '이세현', '02-6225-3719', '서울특별시 강서구 마곡중앙로 59-17, 408호', '11500', '강서구', '마곡동', '영업중', 37.5608, 126.8262),
 ('DEMO-01', '예시-0001', '예시공인중개사사무소 하나', '예시 대표', '', '서울특별시 강서구 마곡동 (예시 주소)', '11500', '강서구', '마곡동', '영업중', 37.5622, 126.8291),
 ('DEMO-02', '예시-0002', '예시공인중개사사무소 둘', '예시 대표', '', '서울특별시 강서구 마곡동 (예시 주소)', '11500', '강서구', '마곡동', '영업중', 37.5589, 126.8231),
 ('DEMO-03', '예시-0003', '예시공인중개사사무소 셋', '예시 대표', '', '서울특별시 강서구 발산동 (예시 주소)', '11500', '강서구', '내발산동', '영업중', 37.5585, 126.8370),
 ('DEMO-04', '예시-0004', '예시공인중개사사무소 넷', '예시 대표', '', '서울특별시 강서구 가양동 (예시 주소)', '11500', '강서구', '가양동', '영업중', 37.5650, 126.8380),
 ('DEMO-05', '예시-0005', '예시공인중개사사무소 다섯 (광고 예시)', '예시 대표', '', '서울특별시 강서구 마곡동 (예시 주소)', '11500', '강서구', '마곡동', '영업중', 37.5640, 126.8240),
 ('DEMO-06', '예시-0006', '예시공인중개사사무소 여섯 (휴업)', '예시 대표', '', '서울특별시 강서구 마곡동 (예시 주소)', '11500', '강서구', '마곡동', '휴업', 37.5600, 126.8300);
INSERT INTO office_profiles (office_id, self_tags, intro, hours, affiliate)
 SELECT id, '["오피스텔 전월세","상가·사무실 월세"]', '마곡 업무지구 오피스텔과 사무실 전월세를 주로 다뤄요. 건축물대장으로 면적과 용도를 먼저 확인해 드려요.', '평일 9:30~18:30, 토 10:00~15:00', 1 FROM offices WHERE sys_reg_no = 'DEMO-GILBEOT';
INSERT INTO office_profiles (office_id, self_tags, intro, hours, affiliate)
 SELECT id, '["아파트 매매"]', '(예시) 광고 사무소 소개글이 여기에 나와요.', '평일 10:00~19:00', 0 FROM offices WHERE sys_reg_no = 'DEMO-05';
INSERT INTO office_profiles (office_id, self_tags) SELECT id, '["빌라 전세"]' FROM offices WHERE sys_reg_no = 'DEMO-03';
INSERT INTO ad_contracts (office_id, plan, start_date, end_date) SELECT id, '관계사', '2026-12-01', '2027-12-31' FROM offices WHERE sys_reg_no = 'DEMO-GILBEOT';
INSERT INTO ad_contracts (office_id, plan, start_date, end_date) SELECT id, '2주 무료 체험', '2026-12-10', '2026-12-24' FROM offices WHERE sys_reg_no = 'DEMO-05';
INSERT INTO reviews (office_id, author_area, property_type, deal_type, building_name, contract_month, score_accuracy, score_manner, score_local, body, verified_at, status, owner_reply)
 SELECT id, '마곡동 손님(예시)', '오피스텔', '월세', '예시타워', '2026-10', 5, 4, 5, '(예시 후기) 관리비 포함 항목을 계약 전에 표로 정리해 주셨어요.', datetime('now'), '게시', '(예시 답글) 감사합니다.' FROM offices WHERE sys_reg_no = 'DEMO-01';
INSERT INTO reviews (office_id, author_area, property_type, deal_type, building_name, contract_month, score_accuracy, score_manner, score_local, body, verified_at, status)
 SELECT id, '가양동 손님(예시)', '오피스텔', '전세', '예시타워', '2026-08', 3, 4, 4, '(예시 후기) 설명은 친절했는데 입주일 안내가 한 번 바뀌었어요.', datetime('now'), '게시' FROM offices WHERE sys_reg_no = 'DEMO-01';
INSERT INTO reviews (office_id, author_area, property_type, deal_type, contract_month, score_accuracy, score_manner, score_local, body, verified_at, status)
 SELECT id, '발산동 손님(예시)', '빌라', '전세', '2026-11', 4, 5, 4, '(예시 후기) 등기부 확인을 같이 봐 주셨어요.', datetime('now'), '게시' FROM offices WHERE sys_reg_no = 'DEMO-03';
