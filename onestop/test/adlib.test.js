// 2단계 D 시험: 광고 프로그램 틀·CSV·묶음 나누기·무료 기간
import assert from 'node:assert/strict';
import { parseHeaderRow, autoMap, checkTemplate, standardTemplate, csvCell, toCsv, splitReady, isBatchTime, freeUntil, kstDay, STD } from '../src/adlib.js';

// 엑셀 첫 줄 붙여 넣기 → 자동 짝
const hs = parseHeaderRow('﻿매물번호\t거래구분\t매물종류\t소재지\t동\t호수\t단지명\t해당층\t총층수\t전용면적(㎡)\t매매가/보증금(만원)\t월세\t관리비\t방개수\t화장실수\t방향\t주차대수\t준공일\t입주가능일\t담당자\t특징\n2줄은 무시');
assert.equal(hs.length, 21);
const m = autoMap(hs);
const k = Object.fromEntries(m.map((x) => [x.header, x.key]));
assert.equal(k['거래구분'], 'deal_type'); assert.equal(k['소재지'], 'jibun_addr'); assert.equal(k['호수'], 'ho_nm');
assert.equal(k['전용면적(㎡)'], 'excl_area'); assert.equal(k['매매가/보증금(만원)'], 'price'); assert.equal(k['화장실수'], 'baths');
assert.equal(k['준공일'], 'use_apr_day'); assert.equal(k['담당자'], null); assert.equal(k['특징'], 'ad_desc'); assert.equal(k['동'], 'dong_nm');
assert.equal(new Set(m.filter((x) => x.key).map((x) => x.key)).size, m.filter((x) => x.key).length); // 한 항목은 한 칸에만
assert.deepEqual(parseHeaderRow('a,b, c ,'), ['a', 'b', 'c']);

// 짝 검사
assert.ok(checkTemplate({ program: '한방', columns: [] }).errs.length);
assert.ok(checkTemplate({ columns: [{ header: '가격', key: 'price' }, { header: '금액', key: 'price' }] }).errs[0].includes('같은 항목'));
const ct = checkTemplate({ program: '없는것', columns: [{ header: ' 가격 ', key: 'price' }, { header: '모름', key: 'hack' }] });
assert.deepEqual(ct.errs, []); assert.equal(ct.t.program, '기타'); assert.equal(ct.t.columns[1].key, null); assert.equal(ct.t.columns[0].header, '가격');
assert.equal(standardTemplate().columns.length, STD.length); assert.equal(standardTemplate().program, '한방');

// CSV: BOM, 수식 막기, 따옴표
assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`); assert.equal(csvCell('+1'), "'+1"); assert.equal(csvCell('@a'), "'@a");
assert.equal(csvCell('a,b'), '"a,b"'); assert.equal(csvCell(null), ''); assert.equal(csvCell(84.97), '84.97');
const p = { id: 7, deal_type: '매매', main_purps: '아파트', road_addr: '서울 강서구 시험로 1', jibun_addr: '마곡동 777-7', dong_nm: '', ho_nm: '701', bld_nm: '시험타워',
  floor: '7', grnd_flr_cnt: 15, excl_area: 84.97, price: 90000, maintenance_fee: 20, rooms: 3, baths: 2, direction: '남향', parking_cnt: 120, use_apr_day: '20150310',
  move_in: '협의', memo: '집주인 010-1234-5678 비밀', ad_desc: '=cmd' };
const csv = toCsv({ columns: [{ header: '번호', key: 'id' }, { header: '가격', key: 'price' }, { header: '담당자', key: null }, { header: '설명', key: 'ad_desc' }] }, [p]);
assert.ok(csv.startsWith('﻿번호,가격,담당자,설명\r\n7,90000,,\'=cmd\r\n'));
assert.ok(!toCsv(standardTemplate(), [p]).includes('010-1234')); // 내부 메모·손님 번호는 안 나감

// 광고 필수 칸 빠지면 다음 묶음으로
const office = { name: '하나', addr: '서울', tel: '02-1', reg_no: '1', ceo: '홍' };
const s1 = splitReady([p, { ...p, id: 8, direction: '' }], office);
assert.deepEqual(s1.ready.map((x) => x.id), [7]); assert.equal(s1.held[0].id, 8); assert.ok(s1.held[0].missing.includes('방향'));

// 06:00 한국 시각 = 21:00 UTC
assert.ok(isBatchTime(new Date('2026-12-15T21:05:00Z'))); assert.ok(!isBatchTime(new Date('2026-12-15T21:20:00Z'))); assert.ok(!isBatchTime(new Date('2026-12-15T06:00:00Z')));
assert.equal(kstDay(new Date('2026-12-15T21:05:00Z')), '2026-12-16');

// 무료 2개월: 승인일부터
assert.equal(freeUntil('2026-12-15 08:00:00'), '2027-02-15 08:00:00');
assert.equal(freeUntil('2026-12-31 08:00:00'), '2027-02-28 08:00:00');
assert.equal(freeUntil('2026-12-15 08:00:00', 3), '2027-03-15 08:00:00');
console.log('adlib tests ok');
