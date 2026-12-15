// 실거래가(사무소 참고용) 시험
import assert from 'node:assert/strict';
import { rtmsKind, rtmsPath, recentMonths, rtmsRows, normDeal, pickDeals, dealsForProperty, mockRtmsFetcher, RTMS } from '../src/deals.js';

// 종류 → 자료 묶음 (11종 모두 쓰임)
assert.equal(rtmsKind('아파트'), 'apt'); assert.equal(rtmsKind('오피스텔(주거)'), 'offi'); assert.equal(rtmsKind('빌라'), 'rh'); assert.equal(rtmsKind('다세대주택'), 'rh');
assert.equal(rtmsKind('단독·다가구'), 'sh'); assert.equal(rtmsKind('토지'), 'land'); assert.equal(rtmsKind('상가 점포'), 'nrg'); assert.equal(rtmsKind('지식산업센터'), 'nrg');
assert.equal(rtmsKind('제2종근린생활시설'), 'nrg'); assert.equal(rtmsKind('사무실'), 'nrg'); assert.equal(rtmsKind(''), null); assert.equal(rtmsKind('아파트 분양권'), 'silv');
assert.equal(rtmsPath('apt', '월세'), 'RTMSDataSvcAptRent/getRTMSDataSvcAptRent'); assert.equal(rtmsPath('nrg', '월세'), null); assert.equal(rtmsPath('land', '매매'), 'RTMSDataSvcLandTrade/getRTMSDataSvcLandTrade');
assert.equal(Object.values(RTMS).reduce((n, k) => n + (k.매매 ? 1 : 0) + (k.임대 ? 1 : 0), 0), 11);
assert.deepEqual(recentMonths(new Date('2026-12-15T03:00:00Z'), 3), ['202612', '202611', '202610']);
assert.deepEqual(recentMonths(new Date('2027-01-31T20:00:00Z'), 2), ['202702', '202701']); // 한국 시각 기준

// XML·JSON 모두 읽음, 오류 응답은 실패로
assert.deepEqual(rtmsRows('<response><header><resultCode>000</resultCode></header><body><items><item><aptNm>가</aptNm><dealAmount> 1,000</dealAmount></item></items></body></response>'), [{ aptNm: '가', dealAmount: '1,000' }]);
assert.deepEqual(rtmsRows(JSON.stringify({ response: { header: { resultCode: '000' }, body: { items: { item: { aptNm: '나' } } } } })), [{ aptNm: '나' }]);
assert.throws(() => rtmsRows('<OpenAPI_ServiceResponse><cmmMsgHeader><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg></cmmMsgHeader></OpenAPI_ServiceResponse>'));
assert.throws(() => rtmsRows('<response><header><resultCode>03</resultCode><resultMsg>NO DATA</resultMsg></header></response>'));
const d = normDeal({ aptNm: '시험타워', umdNm: '마곡동', excluUseAr: '84.97', dealAmount: '90,000', dealYear: '2026', dealMonth: '9', dealDay: '3', cdealType: ' ' });
assert.equal(d.ymd, '2026.09.03'); assert.equal(d.price, 90000); assert.equal(d.area, 84.97); assert.equal(d.cancelled, false);
assert.equal(normDeal({ deposit: '4,000', monthlyRent: '300' }).monthly, 300);

// 사무소 매물 한 건: 같은 법정동, 해제 거래 빼고, 같은 단지 먼저
const prop = { pnu: '1150010500107770007', jibun_addr: '서울특별시 강서구 마곡동 777-7 시험타워', bld_nm: '시험타워 아파트', unit_purps: '아파트', deal_type: '매매' };
const env = { DATA_GO_KR_BLDG_KEY: 'k', DATA_KEY: btoa('x'.repeat(32)) };
const memCache = () => { const m = new Map(); return { get: async (k) => m.get(k) || null, put: async (k, v) => { m.set(k, v); } }; };
let urls = [];
const f = mockRtmsFetcher();
const spy = async (u) => { urls.push(u); return f(u); };
const r = await dealsForProperty(env, prop, { fetcher: spy, cache: memCache(), now: new Date('2026-12-15T03:00:00Z') });
assert.equal(urls.length, 6); assert.ok(urls.every((u) => u.includes('LAWD_CD=11500') && u.includes('AptTradeDev')));
assert.equal(r.count, 12); assert.equal(r.same_count, 6); assert.ok(r.items[0].same); assert.ok(!r.items.some((x) => x.dong !== '마곡동' || x.cancelled));
assert.equal(r.failed_months, 0); assert.ok(r.note.includes('손님 화면·광고에는 안 나가요'));
assert.ok(r.median_per_m2 > 1000 && r.median_per_m2 < 1200);
// 상가 월세는 자료 없음 → 이유만
const r2 = await dealsForProperty(env, { ...prop, unit_purps: '상가 점포', deal_type: '월세' }, { fetcher: spy, cache: memCache() });
assert.equal(r2.unsupported, true); assert.ok(r2.reason.includes('상업업무용'));
// 주소 코드 없으면 조회 안 함
urls = [];
const r3 = await dealsForProperty(env, { ...prop, pnu: null }, { fetcher: spy, cache: memCache() });
assert.equal(r3.unsupported, true); assert.equal(urls.length, 0);
// 다 실패하면 안내
const r4 = await dealsForProperty(env, prop, { fetcher: async () => ({ ok: false, status: 500, text: async () => '' }), cache: memCache() });
assert.equal(r4.unsupported, true); assert.ok(r4.reason.includes('잠시 뒤'));
// 상가 매매
const r5 = await dealsForProperty(env, { ...prop, unit_purps: '상가 점포', bld_nm: null }, { fetcher: spy, cache: memCache(), now: new Date('2026-12-15T03:00:00Z') });
assert.equal(r5.kind, '상업업무용'); assert.equal(r5.count, 6);
// 월세: 월세 있는 거래만 / 전세: 월세 0만
const rows = [{ umdNm: '마곡동', deposit: '1,000', monthlyRent: '50', dealYear: '2026', dealMonth: '1', dealDay: '1' }, { umdNm: '마곡동', deposit: '30,000', monthlyRent: '0', dealYear: '2026', dealMonth: '1', dealDay: '2' }];
assert.equal(pickDeals(rows, { dong: '마곡동', deal: '월세' }).count, 1); assert.equal(pickDeals(rows, { dong: '마곡동', deal: '전세' }).count, 1);
console.log('deals tests ok');
