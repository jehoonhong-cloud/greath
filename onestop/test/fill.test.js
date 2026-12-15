// 2단계 A 시험: 가짜 공공 API 응답으로 주소 → 칸 채우기 (바깥 접속 없음)
import assert from 'node:assert/strict';
import { signFill, verifySrc, fillFromAddress, titleToAnswers, landToAnswers, landRows, jimokOf, customerShow, pickKapt, aptSummary, aptRows } from '../src/fill.js';
import { buildForm, checkAnswers } from '../src/forms.js';

const env = { DATA_KEY: Buffer.alloc(32, 7).toString('base64'), DATA_GO_KR_BLDG_KEY: 'test-key', VWORLD_API_KEY: 'vw-key' };
const juso = { admCd: '1150010500', lnbrMnnm: '777', lnbrSlno: '7', mtYn: '0', roadAddr: '서울특별시 강서구 시험로 1', bdNm: '시험타워' };
const memCache = () => { const m = new Map(); return { m, get: async (k) => m.get(k) || null, put: async (k, v) => { m.set(k, v); } }; };
const ok = (j) => ({ ok: true, status: 200, text: async () => JSON.stringify(j), json: async () => j });
const wrap = (item) => ({ response: { header: { resultCode: '00' }, body: { items: { item }, totalCount: 1 } } });
const TITLE = [{ mainAtchGbCdNm: '주건축물', bldNm: '시험타워', dongNm: '', mainPurpsCdNm: '공동주택', grndFlrCnt: '15', ugrndFlrCnt: '2', useAprDay: '20150310',
  indrAutoUtcnt: '120', oudrAutoUtcnt: '10', rideUseElvtCnt: '2', hhldCnt: '98', platArea: '1500.5', totArea: '12000' }];
const EXPOS = [
  { hoNm: '701호', dongNm: '', exposPubuseGbCdNm: '전유', area: '84.97', flrNoNm: '7층', mainPurpsCdNm: '아파트' },
  { hoNm: '701호', dongNm: '', exposPubuseGbCdNm: '공용', area: '30.1', flrNoNm: '7층' },
];
const LAND = { landCharacteristicss: { field: [{ stdrYear: '2026', lndcgrCodeNm: '임야', lndpclAr: '3305.8', prposArea1Nm: '계획관리지역', prposArea2Nm: '지정되지않음', roadSideCodeNm: '세로한면(가)', pblntfPclnd: '150000' }] } };

const APT_LIST = [{ kaptCode: 'A10000001', kaptName: '시험타워' }, { kaptCode: 'A10000002', kaptName: '마곡엠밸리7단지' }];
const APT_BASS = { response: { header: { resultCode: '00' }, body: { item: { kaptCode: 'A10000001', kaptName: '시험타워', kaptdaCnt: '98', kaptDongCnt: '1', codeHeatNm: '개별난방', codeHallNm: '계단식', kaptUsedate: '20150310' } } } };
const APT_DTL = { response: { header: { resultCode: '00' }, body: { item: { kaptCode: 'A10000001', kaptdPcnt: '20', kaptdPcntu: '110', kaptdEcnt: '2' } } } };
function fakeFetch(log, { fail = false, title = TITLE } = {}) {
  return async (url) => {
    log.push(url);
    if (fail) return { ok: false, status: 503, text: async () => 'busy' };
    if (url.includes('getLegaldongAptList4')) return ok(wrap(APT_LIST));
    if (url.includes('getAphusBassInfoV5')) return ok(APT_BASS);
    if (url.includes('getAphusDtlInfoV5')) return ok(APT_DTL);
    if (url.includes('getBrTitleInfo')) return ok(wrap(title));
    if (url.includes('getBrExposPubuseAreaInfo')) return ok(wrap(url.includes('hoNm=701&') || url.endsWith('hoNm=701') ? EXPOS : []));
    if (url.includes('getLandCharacteristics')) return ok(LAND);
    throw new Error('예상 못 한 주소 ' + url);
  };
}

// 아파트 호까지
let log = [];
const cache = memCache();
const now = new Date('2026-12-15T03:00:00Z');
let r = await fillFromAddress(env, { juso, type: '아파트', ho: '701' }, { fetcher: fakeFetch(log), cache, now });
assert.equal(r.answers.total_floor.v, 15); assert.equal(r.answers.total_floor.src, 'bldg');
assert.equal(r.answers.use_apr_day.v, '2015.03.10'); assert.equal(r.answers.parking.v, 130); assert.equal(r.answers.elevator.v, '예');
assert.equal(r.answers.floor.v, '7'); assert.equal(r.area_m2, 84.97); assert.equal(r.answers.bld_nm.v, '시험타워');
assert.deepEqual(r.show.items.map((x) => x.label), ['건물 이름', '호', '층', '전용면적', '사용승인 연도']);
assert.ok(r.show.note.includes('실제와 다를 수 있어요')); assert.equal(r.show.checked_on, '2026-12-15');
assert.ok(!JSON.stringify(r.show).match(/공시|가격|소유/)); assert.equal(r.failed.length, 0);
assert.equal(log.length, 5); assert.ok(log.some((u) => u.includes('bjdCode=1150010500')) && log.some((u) => u.includes('kaptCode=A10000001')));
assert.deepEqual(r.apt, { name: '시험타워', households: 98, dong_cnt: 1, heating: '개별난방', corridor: '계단식', use_date: '2015.03.10', parking: 130, elevator: 2 });
assert.equal(r.answers.parking.src, 'bldg'); // 대장 값이 있으면 대장 우선
assert.ok(!JSON.stringify(r.show).includes('난방')); // 단지 정보는 손님 화면에 안 보임

// 대장에 주차·승강기가 비면 단지 정보로 채움 (출처 표시)
const T2 = [{ ...TITLE[0], indrAutoUtcnt: '0', oudrAutoUtcnt: '0', rideUseElvtCnt: '0' }];
r = await fillFromAddress(env, { juso, type: '아파트' }, { fetcher: fakeFetch([], { title: T2 }), cache: memCache(), now });
assert.deepEqual(r.answers.parking, { v: 130, src: 'apt' }); assert.deepEqual(r.answers.elevator, { v: '예', src: 'apt' });
assert.deepEqual(checkAnswers(buildForm('내놓기', '아파트'), r.answers, {}).open.parking, { v: 130, src: 'apt' });
// 빌라는 단지 조회 안 함
log = [];
await fillFromAddress(env, { juso, type: '빌라' }, { fetcher: fakeFetch(log), cache: memCache(), now });
assert.ok(!log.some((u) => u.includes('Apt')));
// 단지 이름: 딱 하나일 때만 고름
assert.equal(pickKapt(APT_LIST, ['시험타워아파트']).kaptCode, 'A10000001');
assert.equal(pickKapt([{ kaptName: '마곡엠밸리7단지' }, { kaptName: '마곡엠밸리6단지' }], ['마곡엠밸리']), null);
assert.equal(pickKapt(APT_LIST, ['']), null);
assert.equal(aptRows(APT_BASS).length, 1); assert.deepEqual(aptSummary({}, {}), {});

// 같은 주소 다시: 보관본 사용, 바깥 조회 0번. 보관 열쇠에 주소가 보이지 않고 내용도 암호문
log = [];
r = await fillFromAddress(env, { juso, type: '아파트', ho: '701' }, { fetcher: fakeFetch(log), cache, now });
assert.equal(log.length, 0); assert.equal(r.answers.floor.v, '7');
for (const [k, v] of cache.m) { assert.match(k, /^[0-9a-f]{64}$/); assert.ok(!JSON.stringify(v).includes('1150010500')); }

// 채운 값은 양식 검사를 통과하고, 단지 이름은 암호화 쪽으로
const form = buildForm('내놓기', '아파트');
const c = checkAnswers(form, r.answers, {});
assert.deepEqual(c.errs, []); assert.ok(c.priv.bld_nm && !c.open.bld_nm);
assert.ok(c.missing_ad.includes('rooms') && !c.missing_ad.includes('total_floor')); // 빠진 칸만 손님에게 물음

// 없는 호: 실패로 알리고 나머지는 채움
r = await fillFromAddress(env, { juso, type: '아파트', ho: '999' }, { fetcher: fakeFetch([]), cache: memCache(), now });
assert.equal(r.answers.total_floor.v, 15); assert.ok(r.failed[0].why.includes('999')); assert.equal(r.answers.floor, undefined);

// 서버 오류·키 없음: 빈 칸으로 돌려줌 (손님이 직접 적음)
r = await fillFromAddress(env, { juso, type: '빌라' }, { fetcher: fakeFetch([], { fail: true }), cache: memCache(), now });
assert.deepEqual(r.answers, {}); assert.equal(r.failed[0].src, 'bldg');
r = await fillFromAddress({ ...env, DATA_GO_KR_BLDG_KEY: '' }, { juso, type: '빌라' }, { fetcher: fakeFetch([]), cache: memCache(), now });
assert.equal(r.failed[0].why, '키 없음');

// 토지
log = [];
r = await fillFromAddress(env, { juso, type: '토지' }, { fetcher: fakeFetch(log), cache: memCache(), now });
assert.equal(r.answers.jimok.v, '임야'); assert.equal(r.answers.land_area.v, 3305.8); assert.equal(r.answers.zoning.v, '계획관리지역');
assert.equal(r.answers.road.v, '세로한면(가)'); assert.ok(log[0].includes('pnu=1150010500107770007') && log[0].includes('domain=greath-onestop.greath.workers.dev'));
assert.ok(!JSON.stringify(r).includes('150000')); // 공시지가는 안 가져옴
assert.ok(checkAnswers(buildForm('내놓기', '토지'), r.answers, {}).errs.length === 0);
r = await fillFromAddress({ ...env, VWORLD_API_KEY: '' }, { juso, type: '토지' }, { fetcher: fakeFetch([]), cache: memCache(), now });
assert.equal(r.failed[0].why, '키 없음');

// 작은 함수들
assert.equal(jimokOf('공장용지'), '공장용지'); assert.equal(jimokOf('주차장'), '기타'); assert.equal(jimokOf(''), null);
assert.equal(landRows({ a: { b: [{ lndcgrCodeNm: '대', stdrYear: '2025' }, { lndcgrCodeNm: '전', stdrYear: '2026' }] } })[0].lndcgrCodeNm, '전');
assert.deepEqual(titleToAnswers(null), {}); assert.deepEqual(landToAnswers(null), {});
assert.equal(customerShow({}).items.length, 0);
// 출처 서명: 가져온 값만 출처 유지, 고친 값·지어낸 출처는 뗌
const ans = { total_floor: { v: 15, src: 'bldg' }, use_apr_day: { v: '2015.03.10', src: 'bldg' } };
const sig = await signFill(env, ans);
let v = await verifySrc(env, { ...ans, rooms: 3 }, sig);
assert.equal(v.total_floor.src, 'bldg'); assert.equal(v.rooms, 3);
v = await verifySrc(env, { total_floor: { v: 20, src: 'bldg' }, parking: { v: 999, src: 'bldg' } }, sig);
assert.equal(v.total_floor, 20); assert.equal(v.parking, 999);
v = await verifySrc({ ...env, DATA_KEY: Buffer.alloc(32, 9).toString('base64') }, ans, sig);
assert.equal(v.use_apr_day, '2015.03.10');
console.log('fill tests ok');
