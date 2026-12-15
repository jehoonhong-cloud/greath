// 로컬 끝까지 시험 (3번 작업): 의뢰 전달 → 사무소 수락(시간)·거절 → 손님이 결과 링크에서 사무소 고르기·연락처 동의 → 만남 확정
// e2e-members.mjs, e2e-requests.mjs 다음에 같은 서버로 실행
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

const offs = (await call('/api/map/admin/offices?q=' + encodeURIComponent('공인중개사사무소'), { token: ADMIN })).j;
const A = offs.find((o) => o.name.endsWith('하나')).id, B = offs.find((o) => o.name.endsWith('둘')).id;
const G = offs.find((o) => o.name.startsWith('길벗')).id;
const ta = await login(A), tb = await login(B);

const day = (n) => new Date(Date.now() + 9 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
const slots = [{ date: day(2), time: '11:00' }, { date: day(3), time: '15:30' }];
async function newRequest(phone, offices) {
  await post('/api/req/phone/start', { phone });
  const code = (await outbox()).find((m) => m.kind === '인증').body.match(/\d{6}/)[0];
  const phone_token = (await post('/api/req/phone/verify', { phone, code })).j.phone_token;
  const r = await post('/api/req', { kind: '찾기', gu: '강서구', dong: '마곡동', property_type: '아파트', deal_type: '전세', price_max: 60000,
    move_in: '3개월 안', memo: '학교 가까운 곳', slots, offices, consent: true, phone, phone_token });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  return { id: r.j.id, t: new URL(r.j.result_url).searchParams.get('t') };
}
const mine = async (token, rid) => (await call('/api/office/requests', { token })).j.find((x) => x.id === rid);

// 전달
const before = (await outbox()).length;
const q1 = await newRequest('010-7777-1111', [A, B, G]);
const sent = (await outbox()).slice(0, (await outbox()).length - before).filter((m) => m.kind === '새 의뢰');
assert.deepEqual(sent.map((m) => m.to_masked).sort(), [`사무소 #${A}`, `사무소 #${B}`, `사무소 #${G}`].sort()); ok('고른 세 사무소에 알림 한 번씩');
assert.ok(!JSON.stringify(sent).includes('7777')); ok('사무소 알림에 손님 번호 없음');
const a1 = await mine(ta, q1.id);
assert.equal(a1.my_status, '전달'); assert.equal(a1.customer, undefined); ok('A는 조건만 보고 번호는 못 봄');
assert.ok(!JSON.stringify(a1).match(/7777|01077771111/)); ok('A가 받은 의뢰 내용에 번호 흔적 없음');
assert.equal((await post(`/api/office/requests/${a1.delivery_id}/answer`, { decision: '거절' }, tb)).status, 404); ok('B가 A 의뢰에 대신 답하기 막힘');
assert.equal((await call('/api/office/requests', { token: 'nope' })).status, 401); ok('로그인 없이 못 봄');

// 수락·거절
const s1 = `${slots[0].date} ${slots[0].time}`;
assert.equal((await post(`/api/office/requests/${a1.delivery_id}/answer`, { decision: '수락', slot: '2030-01-01 10:00' }, ta)).status, 400); ok('손님이 안 고른 시간은 안 됨');
assert.equal((await post(`/api/office/requests/${a1.delivery_id}/answer`, { decision: '수락', slot: s1, note: '02-123-4567로 전화 주세요' }, ta)).status, 400); ok('사무소 메모에 연락처 막힘');
assert.equal((await post(`/api/office/requests/${a1.delivery_id}/answer`, { decision: '수락', slot: s1, note: '학교 근처 매물 2개 있어요' }, ta)).status, 200); ok('A 수락');
assert.equal((await post(`/api/office/requests/${a1.delivery_id}/answer`, { decision: '거절' }, ta)).status, 409); ok('두 번 답하기 막힘');
const b1 = await mine(tb, q1.id);
assert.equal((await post(`/api/office/requests/${b1.delivery_id}/answer`, { decision: '거절' }, tb)).status, 200); ok('B 거절');
assert.equal((await outbox()).filter((m) => m.kind === '수락').length, 1); ok('손님에게 수락 문자 한 번');

// 손님 고르기
const res = (await call('/api/req/result?t=' + q1.t)).j;
assert.equal(res.offices.find((o) => o.office_id === A).note, '학교 근처 매물 2개 있어요'); ok('결과 링크에 A의 한마디·시간');
assert.equal((await post('/api/req/choose', { t: q1.t, office_id: B, consent_contact: true })).status, 400); ok('거절한 사무소는 못 고름');
assert.equal((await post('/api/req/choose', { t: q1.t, office_id: A })).status, 400); ok('연락처 동의 없으면 못 고름');
const ch = await post('/api/req/choose', { t: q1.t, office_id: A, consent_contact: true });
assert.equal(ch.status, 200); assert.equal(ch.j.slot, s1); ok('A와 만남 확정');
assert.equal((await mine(ta, q1.id)).customer.phone, '01077771111'); ok('확정 뒤 A만 손님 번호 봄');
assert.equal((await mine(tb, q1.id)).customer, undefined); ok('B는 계속 못 봄');
const gTok = ADMIN;
const g1 = (await call('/api/office/requests', { token: gTok })).j.find((x) => x.id === q1.id);
assert.equal(g1.my_status, '안 고름'); assert.equal(g1.customer, undefined); ok('답 안 한 길벗은 "안 고름"·번호 없음');
assert.equal((await post(`/api/office/requests/${g1.delivery_id}/answer`, { decision: '수락', slot: s1 }, gTok)).status, 409); ok('확정 뒤 늦은 수락 막힘');
const ob = await outbox();
assert.equal(ob.filter((m) => m.kind === '만남 확정' && m.to_masked === `사무소 #${A}`).length, 1); ok('A에 확정 알림 한 번');
assert.equal(ob.filter((m) => m.kind === '만남 확정' && m.to_masked !== `사무소 #${A}`).length, 1); ok('손님에게 확정 문자 한 번');
assert.equal(ob.filter((m) => m.kind === '만남 확정' && m.to_masked.startsWith('사무소') && m.to_masked !== `사무소 #${A}`).length, 0); ok('다른 사무소에 잘못 간 알림 0건');
assert.equal(db(`SELECT COUNT(*) AS n FROM consents WHERE request_id = ${q1.id} AND kind = '연락처 전달' AND office_id = ${A}`)[0].n, 1); ok('연락처 전달 동의 기록 (A에만)');
assert.ok((await call('/api/req/result?t=' + q1.t)).j.offices.find((o) => o.office_id === A).contact.name); ok('결과 링크에 A 사무소 연락처');

// 동시에 두 사무소를 눌러도 확정은 하나
const q2 = await newRequest('010-7777-2222', [A, B]);
for (const [tok, o] of [[ta, A], [tb, B]]) {
  const d = await mine(tok, q2.id);
  await post(`/api/office/requests/${d.delivery_id}/answer`, { decision: '수락', slot: s1 }, tok);
}
const both = await Promise.all([A, B].map((o) => post('/api/req/choose', { t: q2.t, office_id: o, consent_contact: true })));
assert.equal(both.filter((r) => r.status === 200).length, 1); ok('동시에 눌러도 확정은 한 곳');
assert.equal(db(`SELECT COUNT(*) AS n FROM deliveries WHERE request_id = ${q2.id} AND status = '선택됨'`)[0].n, 1); ok('선택된 사무소 한 곳뿐');

// 확정 뒤 손님 취소 → 사무소에 알림, 번호 지움
assert.equal((await post('/api/req/cancel', { t: q2.t })).status, 200);
const chosen2 = db(`SELECT office_id FROM deliveries WHERE request_id = ${q2.id} AND status = '선택됨'`)[0].office_id;
assert.equal((await outbox()).filter((m) => m.kind === '취소' && m.to_masked === `사무소 #${chosen2}`).length, 1); ok('확정 뒤 취소하면 그 사무소에 알림');
assert.equal((await mine(chosen2 === A ? ta : tb, q2.id)).customer, undefined); ok('취소 뒤 사무소도 번호 못 봄');

// 약속 날 + 7일 지나면 파기
db(`UPDATE requests SET expires_at = datetime('now', '-1 minute') WHERE id = ${q1.id}`);
await post('/api/admin/req/purge', {}, ADMIN);
assert.equal(db(`SELECT status FROM requests WHERE id = ${q1.id}`)[0].status, '끝남'); ok('만남 확정 의뢰도 기한 뒤 파기');
assert.equal((await mine(ta, q1.id)).customer, undefined); ok('파기 뒤 A도 번호 못 봄');
assert.equal((await call('/api/req/result?t=' + q1.t)).status, 404); ok('파기 뒤 결과 링크 닫힘');

console.log(`\n전달·수락·확정 ${passed}개 통과`);
