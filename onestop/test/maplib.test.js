import assert from 'node:assert/strict';
import {
  normalizeSeoulRow, isVisible, utmkToWgs84, wgs84ToUtmk, distanceM, adActive, cleanSelfTags,
  checkAdText, reviewSummary, arrangeList, receiptHash, withinMonths,
  diffOffices, checkAddrGu, viewBox, MAX_HALF, MAX_MISSING,
} from '../src/maplib.js';

// 서울시 landBizInfo 실제 응답 한 줄 (2026-12-13 샘플)
const row = { SYS_REG_NO: '116802023000127', SGG_CD: '11680', STDG_CD: '1168011400', CGG_CD: '강남구', LGL_DONG_NM: '일원동', ADDR: '서울특별시 강남구 일원로 43 1층[1호](일원동)', REST_BRKR_INFO: '11680-2023-00099', MDT_BSNS_NM: '정주원', BZMN_CONM: '개포이안공인중개사사무소', TELNO: '02-538-7800,02-561-0808', STTS_SE: '영업중', ROAD_CD: '116803122009', BMNO: '00043', BSNO: '00000' };
const o = normalizeSeoulRow(row);
assert.equal(o.name, '개포이안공인중개사사무소');
assert.equal(o.tel, '02-538-7800');
assert.equal(o.bld_mnnm, '43'); assert.equal(o.bld_slno, '0'); assert.equal(o.udrt_yn, '0');
assert.equal(normalizeSeoulRow({ ...row, ADDR: '서울특별시 강남구 강남대로 지하 396' }).udrt_yn, '1');
assert.ok(isVisible(o)); assert.ok(!isVisible({ ...o, status: '휴업' }));

// UTM-K 왕복 오차 1m 미만
for (const p of [{ lat: 37.5601, lon: 126.8255 }, { lat: 35.1796, lon: 129.0756 }, { lat: 33.4996, lon: 126.5312 }]) {
  const u = wgs84ToUtmk(p.lat, p.lon);
  const back = utmkToWgs84(u.x, u.y);
  assert.ok(distanceM(p, back) < 1, `왕복 오차 ${distanceM(p, back)}m`);
}
// 원점: (1000000, 2000000) = 북위 38도, 동경 127.5도
const origin = utmkToWgs84(1000000, 2000000);
assert.ok(Math.abs(origin.lat - 38) < 1e-9 && Math.abs(origin.lon - 127.5) < 1e-9);
// 서울시청 근처 UTM-K 값이 서울 안에 떨어지는지
const cityHall = utmkToWgs84(953900, 1952000);
assert.ok(distanceM(cityHall, { lat: 37.5663, lon: 126.9779 }) < 300, JSON.stringify(cityHall));

assert.ok(adActive({ start_date: '2026-12-01', end_date: '2026-12-14' }, '2026-12-14'));
assert.ok(!adActive({ start_date: '2026-12-01', end_date: '2026-12-14' }, '2026-12-15'));
assert.ok(!adActive(null, '2026-12-15'));

assert.deepEqual(cleanSelfTags(['오피스텔 전월세', '아파트 매매', '전문가', '상가·사무실', '토지']), ['오피스텔 전월세', '아파트 매매', '상가·사무실']);
assert.deepEqual(checkAdText('마곡 1위 추천 사무소'), ['1위', '추천']);

const rv = [
  { status: '게시', contract_month: '2026-10', property_type: '오피스텔', deal_type: '월세', score_accuracy: 5, score_manner: 4, score_local: 5 },
  { status: '게시', contract_month: '2026-08', property_type: '오피스텔', deal_type: '전세', score_accuracy: 3, score_manner: 4, score_local: 4 },
  { status: '게시', contract_month: '2026-01', property_type: '아파트', deal_type: '매매', score_accuracy: 4, score_manner: 5, score_local: 3 },
  { status: '게시', contract_month: '2025-06', property_type: '빌라', deal_type: '전세', score_accuracy: 1, score_manner: 1, score_local: 1 },
  { status: '확인 대기', contract_month: '2026-11', property_type: '아파트', deal_type: '매매', score_accuracy: 1, score_manner: 1, score_local: 1 },
  { status: '제외', contract_month: '2026-11', property_type: '아파트', deal_type: '매매', score_accuracy: 5, score_manner: 5, score_local: 5 },
];
const s = reviewSummary(rv, '2026-12-13');
assert.equal(s.count, 3, '게시 상태 + 최근 12개월만 셈');
assert.deepEqual(s.fields[0], { label: '오피스텔 전월세', count: 2 });
assert.equal(s.buildings, undefined, '건물 태그는 공개 안 함');
assert.deepEqual(s.scores, { accuracy: 4, manner: 4.3, local: 4 });
assert.ok(withinMonths('2025-12', '2026-12-13')); assert.ok(!withinMonths('2025-11', '2026-12-13')); assert.ok(!withinMonths('2027-01', '2026-12-13'));
const h1 = await receiptHash('11500-2017-00077', '2026-11-02', '1234 5678');
assert.equal(h1, await receiptHash('11500201700077', '2026-11-02', '12345678'), '공백·하이픈 차이는 같은 영수증');
assert.notEqual(h1, await receiptHash('11500-2017-00077', '2026-11-02', '12345679'));
assert.ok(isVisible({ status: '확인 중' }), '수집 누락은 숨기지 않음');
assert.equal(reviewSummary([]).scores.accuracy, null);

const center = { lat: 37.5601, lon: 126.8255 };
const offices = [
  { id: 1, lat: 37.5700, lon: 126.8255, ad: { start_date: '2026-12-01', end_date: '2026-12-31' } },
  { id: 2, lat: 37.5602, lon: 126.8255, ad: null },
  { id: 3, lat: 37.5650, lon: 126.8255, ad: { start_date: '2026-12-01', end_date: '2026-12-31' } },
  { id: 4, lat: 37.5610, lon: 126.8255, ad: { start_date: '2026-12-01', end_date: '2026-12-31' } },
  { id: 5, lat: null, lon: null, ad: null },
];
const { ads, list } = arrangeList(offices, center, '2026-12-13');
assert.deepEqual(ads.map((x) => x.id), [4, 3], '광고 칸은 가까운 광고 최대 2곳');
assert.deepEqual(list.map((x) => x.id), [2, 4, 3, 1, 5], '전체 목록은 광고와 상관없이 가까운 순');
console.log('지도 테스트 통과');

// ---- 서울 전체: 바뀐 곳만 쓰기 ----
{
  const a = { ...o, sys_reg_no: 'A' }, b = { ...o, sys_reg_no: 'B' }, c = { ...o, sys_reg_no: 'C' };
  const d = diffOffices([a, b, c], [a, { ...b, tel: '02-000-0000' }, { ...o, sys_reg_no: 'D' }]);
  assert.deepEqual(d.changed.map((x) => x.sys_reg_no), ['B', 'D']);
  assert.deepEqual(d.missing, ['C']);
  assert.equal(d.missing_skipped, false);
  // 같은 내용이면 아무것도 안 씀
  assert.equal(diffOffices([a, b], [a, b]).changed.length, 0);
  // 휴업 중이던 곳이 목록에서 빠져도 '확인 중'으로 바꾸지 않음
  assert.equal(diffOffices([{ ...c, status: '휴업' }], []).missing.length, 0);
  // 한꺼번에 너무 많이 빠지면(공공데이터 쪽 문제) 건드리지 않음
  const many = Array.from({ length: MAX_MISSING + 1 }, (_, i) => ({ ...o, sys_reg_no: `M${i}` }));
  assert.equal(diffOffices(many, []).missing_skipped, true);
}
assert.equal(checkAddrGu({ ...o, addr: '서울특별시 강남구 도산대로 225', gu: '강서구' }).status, '주소 확인 필요');
assert.equal(checkAddrGu(o).status, '영업중');
assert.equal(checkAddrGu({ ...o, gu: '강서구', status: '휴업' }).status, '휴업');
// ---- 지도에 보이는 범위 ----
{
  const fb = { lat: 37.56, lon: 126.82 };
  const v = viewBox({ s: '37.55', w: '126.81', n: '37.57', e: '126.83', lat: '37.56', lon: '126.82' }, fb);
  assert.ok(Math.abs(v.s - 37.55) < 1e-9 && Math.abs(v.e - 126.83) < 1e-9);
  // 아주 넓게 보면 가운데 기준으로 줄임
  const wide = viewBox({ s: '37.0', w: '126.0', n: '38.0', e: '128.0', lat: '37.5', lon: '127.0' }, fb);
  assert.ok(Math.abs((wide.n - wide.s) / 2 - MAX_HALF.lat) < 1e-9 && Math.abs((wide.e - wide.w) / 2 - MAX_HALF.lon) < 1e-9);
  assert.ok(Math.abs(wide.center.lat - 37.5) < 1e-9);
  // 값이 없거나 이상하면 기본 위치
  const none = viewBox({ s: 'x' }, fb);
  assert.equal(none.center.lat, fb.lat);
  assert.ok(none.s < fb.lat && none.n > fb.lat);
}
console.log('서울 전체 갱신·범위 테스트 통과');
