// 로컬 끝까지 시험 (2단계 1·2번): 물건 종류별 양식·사무소별 덮어쓰기·추가 질문 합치기·답 격리·원스톱 가져오기
// FORMS_ON=on 으로 다시 띄운 서버에서, 앞 시험들이 만든 DB 그대로 실행
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';

const BASE = process.argv[2] || 'http://localhost:8799';
const STATE = process.argv[3];
const ADMIN = 'testadmin';
let passed = 0;
const ok = (name) => { passed++; console.log('  ✓', name); };
const db = (sql) => JSON.parse(execSync(`npx wrangler d1 execute greath-onestop --local --persist-to "${STATE}" --json --command="${sql}"`, { encoding: 'utf8' }))[0].results;
async function call(path, { method = 'GET', token, body } = {}) {
  const r = await fetch(BASE + path, {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, j: await r.json().catch(() => null) };
}
const post = (path, body, token) => call(path, { method: 'POST', body, token });
const login = async (o) => (await post('/api/login', { email: `o${o}@test.kr`, password: 'pw-0123456789' })).j.token;
const outbox = async () => (await call('/api/admin/req/outbox', { token: ADMIN })).j;
db('DELETE FROM phone_codes'); // 시험 DB: 하루 인증 한도 초기화

const offs = (await call('/api/map/admin/offices?q=' + encodeURIComponent('공인중개사사무소'), { token: ADMIN })).j;
const A = offs.find((o) => o.name.endsWith('하나')).id, B = offs.find((o) => o.name.endsWith('둘')).id;
const G = offs.find((o) => o.name.startsWith('길벗')).id;
const ta = await login(A), tb = await login(B);

// 켜짐 확인
const meta = (await call('/api/req/meta')).j;
assert.ok(meta.forms_on && meta.property_types.includes('지식산업센터') && meta.property_types.includes('복합 건물')); ok('종류가 10가지 이상으로 늘어남');
assert.equal((await call('/api/me', { token: ta })).j.forms_on, true); ok('사무소 화면에 양식 켜짐 표시');

// 기본 양식
let f = (await call('/api/req/form?kind=내놓기&type=아파트')).j;
assert.equal(f.base_version, 1);
assert.ok(f.fields.find((x) => x.key === 'direction').ad && f.fields.find((x) => x.key === 'maint_fee').ad); ok('아파트 내놓기: 방향·관리비가 광고 필수');
f = (await call('/api/req/form?kind=찾기&type=토지')).j;
assert.ok(f.fields.find((x) => x.key === 'use_plan').intake); ok('토지 찾기: 쓰려는 용도는 접수 필수');
assert.equal((await call('/api/req/form?kind=내놓기&type=우주선')).status, 400); ok('없는 종류 거절');

// 사무소 양식 고치기
let g = (await call('/api/office/form', { token: ta })).j;
assert.equal(g.version, 0); assert.ok(g.base['주거']['내놓기'].includes('rooms')); assert.ok(g.preview['상가 점포'].내놓기.fields.some((x) => x.key === 'premium')); ok('A 양식 처음엔 기본 그대로');
let s = await post('/api/office/form', { hide: ['direction'] }, ta);
assert.equal(s.status, 400); ok('광고 필수 칸 숨기기 막힘');
s = await post('/api/office/form', { extra: [{ label: '손님 연락처 남겨 주세요' }] }, ta);
assert.equal(s.status, 400); ok('연락처 묻는 질문 저장 안 됨');
s = await post('/api/office/form', { hide: ['pets'], require: ['options'], extra: [
  { label: '이사 날짜를 정하셨나요?', type: 'yn' },
  { label: '대출 승계 원하세요?', type: 'yn', kinds: ['내놓기'], types: ['아파트'] },
  { label: 'A 질문3' }, { label: 'A 질문4' }, { label: 'A 질문5' },
] }, ta);
assert.equal(s.status, 200); assert.equal(s.j.version, 1); ok('A 양식 1판 저장');
assert.equal((await post('/api/office/form', { extra: [{ label: 'B 질문1' }, { label: 'B 질문2' }, { label: 'B 질문3' }, { label: 'B 질문4' }, { label: 'B 질문5' }] }, tb)).status, 200);
assert.equal((await post('/api/office/form', { hide: ['pets'], extra: [{ label: 'G 질문1' }, { label: 'G 질문2' }] }, ADMIN)).status, 200); ok('B·길벗 양식 저장');
assert.equal((await call('/api/office/form', { token: tb })).j.override.extra[0].label, 'B 질문1'); ok('B는 자기 양식만 봄');
assert.ok(!JSON.stringify((await call('/api/office/form', { token: tb })).j).includes('A 질문')); ok('B 화면에 A 질문 없음');

// 손님 양식: A·B·길벗 고름 → 추가 질문 8개, 고르게
f = (await call(`/api/req/form?kind=내놓기&type=아파트&gu=강서구&dong=마곡동&offices=${A},${B},${G}`)).j;
assert.equal(f.extra.length, 8); ok('추가 질문 손님당 8개까지');
const per = [A, B, G].map((id) => f.extra.filter((q) => q.office_id === id).length);
assert.ok(Math.max(...per) - Math.min(...per) <= 1 || per[2] === 2); ok('사무소별로 고르게 나눔');
assert.ok(f.fields.some((x) => x.key === 'pets')); ok('B가 안 숨겨서 반려동물 칸은 남음');
const f2 = (await call(`/api/req/form?kind=내놓기&type=아파트&gu=강서구&dong=마곡동&offices=${A},${G}`)).j;
assert.ok(!f2.fields.some((x) => x.key === 'pets')); ok('고른 사무소가 모두 숨기면 칸이 빠짐');
assert.equal(f.skipped, undefined); ok('손님 화면엔 못 물은 질문 목록 안 보냄');
assert.equal((await call(`/api/req/form?kind=내놓기&type=아파트&gu=강서구&dong=마곡동&offices=999999`)).status, 400); ok('목록에 없는 사무소 양식은 못 받음');

// 의뢰 보내기
const day = (n) => new Date(Date.now() + 9 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
const slots = [{ date: day(2), time: '11:00' }];
async function verify(phone) {
  await post('/api/req/phone/start', { phone });
  const code = (await outbox()).find((m) => m.kind === '인증').body.match(/\d{6}/)[0];
  return (await post('/api/req/phone/verify', { phone, code })).j.phone_token;
}
const phone = '010-6060-1212';
const extraKeys = f.extra.map((q) => q.key);
// 주소로 공공 자료 채우기 (FILL_MODE=mock 가짜 응답, 바깥 접속 없음)
const al = await call('/api/req/addr?q=' + encodeURIComponent('시험로 1'));
assert.equal(al.status, 200); assert.equal(al.j[0].bdNm, '시험타워'); ok('손님 주소 찾기');
assert.equal((await post('/api/req/fill', { juso: { admCd: 'x' }, type: '아파트' })).status, 400); ok('목록에 없는 주소 모양은 거절');
const fl = await post('/api/req/fill', { juso: al.j[0], type: '아파트', ho: '701호' });
assert.equal(fl.status, 200, JSON.stringify(fl.j));
assert.equal(fl.j.answers.total_floor.v, 15); assert.equal(fl.j.answers.floor.v, '7'); assert.equal(fl.j.area_m2, 84.97); ok('호까지 넣으면 층·전용면적·총 층수가 채워짐');
assert.deepEqual(fl.j.show.items.map((x) => x.label), ['건물 이름', '호', '층', '전용면적', '사용승인 연도']);
assert.ok(fl.j.show.note.includes('실제와 다를 수 있어요') && !JSON.stringify(fl.j.show).match(/가격|공시|소유/)); ok('손님 화면엔 건물·층·호·면적·연도만, 가격 없음');
const cacheRows = db('SELECT k, body, hour FROM api_cache');
assert.ok(cacheRows.length >= 2 && cacheRows.every((c) => /^[0-9a-f]{64}$/.test(c.k) && !c.body.includes('시험타워') && /^\d{4}-\d\d-\d\dT\d\d$/.test(c.hour))); ok('보관본은 열쇠 HMAC·내용 암호화·1시간 단위');
const n0 = cacheRows.length;
await post('/api/req/fill', { juso: al.j[0], type: '아파트', ho: '701' });
assert.equal(db('SELECT COUNT(*) AS n FROM api_cache')[0].n, n0); ok('같은 주소는 보관본으로 (새 조회 없음)');
const land = await post('/api/req/fill', { juso: al.j[0], type: '토지' });
assert.equal(land.j.answers.jimok.v, '대'); assert.equal(land.j.answers.zoning.v, '제2종일반주거지역'); ok('토지는 지목·용도지역이 채워짐');
const ans = { ...fl.j.answers, bld_nm: '마곡시험타워', rooms: 3, baths: 2, options: '에어컨', parking: { v: 999, src: 'bldg' } };
const extra = Object.fromEntries(extraKeys.map((k, i) => [k, f.extra[i].type === 'yn' ? '예' : `답${i}`]));
const reqBody = { fill_sig: fl.j.fill_sig, kind: '내놓기', gu: '강서구', dong: '마곡동', property_type: '아파트', deal_type: '매매', price_max: 90000, move_in: '협의',
  area_min: fl.j.area_m2, area_max: fl.j.area_m2, memo: '', addr: '서울 강서구 마곡동 777-7 시험타워 701호', slots, offices: [A, B, G], consent: true, phone, answers: ans, extra };
let token = await verify(phone);
assert.equal((await post('/api/req', { ...reqBody, phone_token: token, answers: { ...ans, rooms: '셋' } })).status, 400); ok('숫자 칸에 글자면 거절');
assert.equal((await post('/api/req', { ...reqBody, phone_token: token, extra: { ...extra, [extraKeys[2]]: '010-6060-1212' } })).status, 400); ok('추가 질문 답에 연락처 막힘');
const sub = await post('/api/req', { ...reqBody, phone_token: token });
assert.equal(sub.status, 200, JSON.stringify(sub.j)); ok('광고 필수(방향·관리비 등) 비어도 접수됨');

// 저장 모양
const row = db(`SELECT r.form_ver, r.answers, r.missing_ad, p.answers_enc FROM requests r JOIN request_private p ON p.request_id = r.id WHERE r.id = ${sub.j.id}`)[0];
assert.equal(row.form_ver, 1);
assert.ok(!JSON.stringify(row).includes('마곡시험타워')); ok('단지 이름은 암호문으로만 저장');
assert.ok(JSON.parse(row.missing_ad).includes('direction')); ok('빈 광고 필수 칸 기록');
assert.equal(JSON.parse(row.answers).total_floor.src, 'bldg'); ok('대장에서 온 값은 출처 기록');
assert.equal(JSON.parse(row.answers).parking.v, 999); assert.notEqual(JSON.parse(row.answers).parking.src, 'bldg'); ok('서버가 가져오지 않은 값은 출처 떼고 저장');
const dl = db(`SELECT office_id, office_form_ver, extra_answers, ask_later FROM deliveries WHERE request_id = ${sub.j.id}`);
assert.equal(dl.find((d) => d.office_id === A).office_form_ver, 1); ok('사무소 양식 판 번호 기록');

// 사무소 화면: 자기 추가 답만, 빈 광고 칸·상담 때 확인
const mine = async (tok) => (await call('/api/office/requests', { token: tok })).j.find((x) => x.id === sub.j.id);
const va = await mine(ta), vb = await mine(tb);
assert.ok(va.form.list.some((x) => x.key === 'rooms' && x.value === 3)); ok('A가 종류별 답을 봄');
assert.ok(va.form.missing_ad.includes('방향')); ok('A 화면에 광고 전 채울 칸 표시');
assert.ok(va.form.extra.length >= 2 && va.form.extra.every((x) => x.label.startsWith('A') || x.label.includes('?'))); ok('A는 A 질문 답만 봄');
assert.ok(!JSON.stringify(vb.form).includes('이사 날짜')); ok('B 화면에 A 질문 답 없음');
assert.ok(va.form.ask_later.length >= 1); ok('A가 못 물은 질문은 "상담 때 확인"');
assert.ok(!JSON.stringify(va).includes('마곡시험타워')); ok('확정 전엔 단지 이름 안 보임');

// 판 복원: A가 양식을 또 고쳐도 예전 의뢰는 그대로
assert.equal((await post('/api/office/form', { hide: [], extra: [] }, ta)).j.version, 2);
assert.ok((await mine(ta)).form.extra.length >= 2); ok('A가 양식을 바꿔도 예전 의뢰 답은 그대로');

// 수락 → 손님 선택 → DB 동의 → 원스톱으로 가져오면 칸이 매물로
const s1 = `${slots[0].date} ${slots[0].time}`;
assert.equal((await post(`/api/office/requests/${va.delivery_id}/answer`, { decision: '수락', slot: s1 }, ta)).status, 200);
const t = new URL(sub.j.result_url).searchParams.get('t');
assert.equal((await post('/api/req/choose', { t, office_id: A, consent_contact: true })).status, 200);
assert.equal((await mine(ta)).customer.bld_nm, '마곡시험타워'); ok('확정 뒤 A만 단지 이름 봄');
assert.equal((await post('/api/req/consent-db', { t, consent_db: true })).status, 200);
const im = await post(`/api/office/requests/${va.delivery_id}/import`, {}, ta);
assert.equal(im.status, 200, JSON.stringify(im.j));
const prop = db(`SELECT rooms, baths, floor, grnd_flr_cnt, bld_nm, direction FROM properties WHERE id = ${im.j.property_id}`)[0];
assert.deepEqual([prop.rooms, prop.baths, prop.floor, prop.grnd_flr_cnt, prop.bld_nm, prop.direction], [3, 2, '7', 15, '마곡시험타워', null]); ok('가져온 매물에 방·욕실·층·단지 이름이 들어감');
const prop2 = db(`SELECT unit_purps, excl_area, move_in FROM properties WHERE id = ${im.j.property_id}`)[0];
assert.deepEqual([prop2.unit_purps, prop2.excl_area, prop2.move_in], ['아파트', fl.j.area_m2, '협의']); ok('종류·전용면적·입주 시기도 들어감');
const ad = await post(`/api/properties/${im.j.property_id}/ads`, { channels: ['hanbang'] }, ta);
assert.equal(ad.status, 200); assert.equal(ad.j[0].check_ok, false); ok('방향 비어 있어 한방 광고는 완성 전 표시');

// 찾기: 접수 필수
token = await verify('010-6060-3434');
const fb = { kind: '찾기', gu: '강서구', dong: '마곡동', property_type: '토지', deal_type: '매매', price_max: 50000, move_in: '협의', slots, offices: [B], consent: true, phone: '010-6060-3434' };
assert.equal((await post('/api/req', { ...fb, phone_token: token })).status, 400); ok('토지 찾기: 쓰려는 용도 없으면 거절');
assert.equal((await post('/api/req', { ...fb, phone_token: token, answers: { use_plan: '건축' } })).status, 200); ok('쓰려는 용도 적으면 접수');

// 파기
assert.equal((await post('/api/admin/req/purge', {}, ADMIN)).status, 200);
const t2 = db(`SELECT id FROM requests WHERE kind = '찾기' AND property_type = '토지' ORDER BY id DESC LIMIT 1`)[0].id;
db(`UPDATE requests SET expires_at = datetime('now', '-1 minute') WHERE id = ${t2}`);
await post('/api/admin/req/purge', {}, ADMIN);
const gone = db(`SELECT answers, missing_ad FROM requests WHERE id = ${t2}`)[0];
assert.equal(gone.answers, null); ok('만료되면 종류별 답도 지움');

// 조회 한도: 한 접속당 한 시간 20번
let last = 200, tries = 0;
while (last !== 429 && tries < 30) { last = (await call('/api/req/addr?q=' + encodeURIComponent('시험로 1'))).status; tries++; }
assert.equal(last, 429); ok('주소 조회는 한 시간 20번까지');
console.log(`2단계 양식 끝까지 시험 ${passed}개 통과`);
