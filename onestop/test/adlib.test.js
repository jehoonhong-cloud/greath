// 2단계 D 시험: 광고 프로그램 틀·CSV·묶음 나누기·무료 기간
import assert from 'node:assert/strict';
import { parseHeaderRow, autoMap, checkTemplate, standardTemplate, csvCell, toCsv, splitReady, isBatchTime, freeUntil, kstDay, STD, HANBANG_COLS, jibunParts, hanbangKind } from '../src/adlib.js';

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
assert.equal(standardTemplate().program, '한방');
// 기본 틀 = 한방 매물관리 목록 칸 순서 (12/15 화면)
assert.deepEqual(standardTemplate().columns.map((c) => c.header), ['공개', '상태', '매물종류', '구분', '면적1', '면적2', '면적3', '법정동', '번지', '건물명', '동', '호', '층', '매매가', '보증금', '월/연세', '융자금', '매물특징', '매물설명', '비공개메모']);
assert.ok(HANBANG_COLS.every((c) => c.key === null || STD.some((x) => x.key === c.key)));
// 한방 첫 줄을 붙여 넣으면 한방 칸으로 짝 (층 = 해당/전체, 구분 = 거래)
const hb = autoMap(parseHeaderRow('공개\t상태\t매물종류\t구분\t면적1\t면적2\t면적3\t법정동(행정동)\t번지\t건물명\t동\t호\t층\t매매가\t보증금\t월/연세\t융자금\t매물특징\t매물설명\t비공개메모'), '한방');
assert.deepEqual(hb.map((x) => x.key), HANBANG_COLS.map((c) => c.key));
assert.deepEqual(jibunParts('서울특별시 강서구 마곡동 799-9 마곡그랑트윈타워'), { dong: '마곡동', bunji: '799-9' });
assert.deepEqual(jibunParts('경기도 양평군 양서면 대심리 산 12'), { dong: '대심리', bunji: '산12' });
assert.deepEqual(jibunParts(''), { dong: '', bunji: '' });
assert.equal(hanbangKind('상가 점포'), '상가점포'); assert.equal(hanbangKind('상가 건물'), '상업용건물'); assert.equal(hanbangKind('지식산업센터'), '지식산업센터');

// CSV: BOM, 수식 막기, 따옴표
assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`); assert.equal(csvCell('+1'), "'+1"); assert.equal(csvCell('@a'), "'@a");
assert.equal(csvCell('a,b'), '"a,b"'); assert.equal(csvCell(null), ''); assert.equal(csvCell(84.97), '84.97');
const p = { id: 7, deal_type: '매매', main_purps: '아파트', road_addr: '서울 강서구 시험로 1', jibun_addr: '마곡동 777-7', dong_nm: '', ho_nm: '701', bld_nm: '시험타워',
  floor: '7', grnd_flr_cnt: 15, excl_area: 84.97, price: 90000, maintenance_fee: 20, rooms: 3, baths: 2, direction: '남향', parking_cnt: 120, use_apr_day: '20150310',
  move_in: '협의', memo: '집주인 010-1234-5678 비밀', ad_desc: '=cmd' };
const csv = toCsv({ columns: [{ header: '번호', key: 'id' }, { header: '가격', key: 'price' }, { header: '담당자', key: null }, { header: '설명', key: 'ad_desc' }] }, [p]);
assert.ok(csv.startsWith('﻿번호,가격,담당자,설명\r\n7,90000,,\'=cmd\r\n'));
const hcsv = toCsv(standardTemplate(), [p]);
assert.ok(!hcsv.includes('010-1234')); // 내부 메모·손님 번호는 안 나감
assert.equal(hcsv.split('\r\n')[1], ",정상,아파트,매매,,84.97,,마곡동,777-7,시험타워,,701,7/15,90000,0,0,,'=cmd,'=cmd,원스톱 매물 7");
const rent = toCsv(standardTemplate(), [{ ...p, deal_type: '월세', price: 4000, monthly_rent: 300, ad_desc: '주 출입구 옆\n필로티 야장 가능' }]).split('\r\n')[1];
assert.ok(rent.includes(',월세,') && rent.includes(',0,4000,300,') && rent.includes(',주 출입구 옆,"주 출입구 옆\n필로티 야장 가능",'));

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
