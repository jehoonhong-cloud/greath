// 로컬 끝까지 시험 (4번 작업): 만남 확정 뒤 손님 동의 → 고른 사무소만 원스톱 매물로 가져오기 → 광고 준비, 찾기는 안 됨, 기한 파기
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
const offs = (await call('/api/map/admin/offices?q=' + encodeURIComponent('예시공인중개사사무소'), { token: ADMIN })).j;
const A = offs.find((o) => o.name.endsWith('하나')).id, B = offs.find((o) => o.name.endsWith('둘')).id;
const ta = await login(A), tb = await login(B);
const day = (n) => new Date(Date.now() + 9 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
const slot = { date: day(4), time: '10:00' };
const mine = async (token, rid) => (await call('/api/office/requests', { token })).j.find((x) => x.id === rid);

async function matched(phone, kind, offices, pick) {
  await post('/api/req/phone/start', { phone });
  const code = (await outbox()).find((m) => m.kind === '인증').body.match(/\d{6}/)[0];
  const phone_token = (await post('/api/req/phone/verify', { phone, code })).j.phone_token;
  const r = (await post('/api/req', { kind, gu: '강서구', dong: '마곡동', property_type: '아파트', deal_type: '매매', price_min: 90000, price_max: 95000,
    move_in: '협의', memo: '급매 아님', addr: kind === '내놓기' ? '서울 강서구 마곡동 777-7 시험아파트 101동 202호' : '',
    slots: [slot], offices: offices.map(([o]) => o), consent: true, phone, phone_token })).j;
  const t = new URL(r.result_url).searchParams.get('t');
  for (const [, tok] of offices) {
    const d = await mine(tok, r.id);
    await post(`/api/office/requests/${d.delivery_id}/answer`, { decision: '수락', slot: `${slot.date} ${slot.time}` }, tok);
  }
  assert.equal((await post('/api/req/choose', { t, office_id: pick, consent_contact: true })).status, 200);
  return { id: r.id, t };
}

// 내놓기: A와 만남 확정
const q3 = await matched('010-7777-3333', '내놓기', [[A, ta], [B, tb]], A);
const a3 = await mine(ta, q3.id), b3 = await mine(tb, q3.id);
assert.equal(a3.db_consent, false);
assert.equal((await post(`/api/office/requests/${a3.delivery_id}/import`, {}, ta)).status, 403); ok('손님 동의 전에는 가져오기 막힘');
assert.equal((await post(`/api/office/requests/${b3.delivery_id}/import`, {}, tb)).status, 400); ok('고르지 않은 B는 가져오기 못 함');
assert.equal((await post(`/api/office/requests/${a3.delivery_id}/import`, {}, tb)).status, 404); ok('B가 A 의뢰 번호로 가져오기 막힘');
assert.equal((await call('/api/req/result?t=' + q3.t)).j.can_db_consent, true); ok('결과 링크에 장부 등록 동의 칸');
assert.equal((await post('/api/req/consent-db', { t: q3.t })).status, 400); ok('체크 없이 동의 안 됨');
assert.equal((await post('/api/req/consent-db', { t: q3.t, consent_db: true })).status, 200);
assert.equal((await post('/api/req/consent-db', { t: q3.t, consent_db: true })).status, 200);
assert.equal(db(`SELECT COUNT(*) AS n FROM consents WHERE request_id = ${q3.id} AND kind = '고객 DB·광고 준비' AND office_id = ${A}`)[0].n, 1); ok('장부 등록 동의는 A에만 한 번 기록');
assert.equal((await outbox()).filter((m) => m.kind === 'DB 동의').length, 1); ok('A에 동의 알림 한 번');
assert.equal((await mine(ta, q3.id)).db_consent, true);
const im = await post(`/api/office/requests/${a3.delivery_id}/import`, {}, ta);
assert.equal(im.status, 200, JSON.stringify(im.j)); ok('A가 원스톱 매물로 가져옴');
assert.equal((await post(`/api/office/requests/${a3.delivery_id}/import`, {}, ta)).status, 409); ok('두 번 가져오기 막힘');
const listA = (await call('/api/inquiries', { token: ta })).j;
const got = listA.find((x) => x.id === im.j.property_id);
assert.ok(got && got.road_addr.includes('시험아파트') && got.phone === '01077773333'); ok('A 원스톱 목록에 주소·번호 들어감');
assert.ok(!(await call('/api/inquiries', { token: tb })).j.some((x) => String(x.road_addr).includes('시험아파트'))); ok('B 목록에는 없음');
assert.ok(db(`SELECT consent_note FROM customers WHERE id = ${im.j.customer_id}`)[0].consent_note.includes('AI 비서')); ok('고객 장부에 동의 근거 남음');
const ad = await post(`/api/properties/${im.j.property_id}/ads`, { channels: ['blog'] }, ta);
assert.equal(ad.status, 200); assert.ok(ad.j[0].body.includes('예시공인중개사사무소 하나')); ok('가져온 매물로 A 광고 문구 준비');
assert.equal((await post(`/api/properties/${im.j.property_id}/ads`, { channels: ['blog'] }, tb)).status, 404); ok('B는 그 매물 광고 못 만듦');
assert.equal((await mine(ta, q3.id)).imported_property_id, im.j.property_id); ok('받은 의뢰 화면에 가져온 표시');

// 찾기는 장부 등록·가져오기 없음
const q4 = await matched('010-7777-4444', '찾기', [[A, ta]], A);
assert.equal((await call('/api/req/result?t=' + q4.t)).j.can_db_consent, false);
assert.equal((await post('/api/req/consent-db', { t: q4.t, consent_db: true })).status, 400); ok('찾기 의뢰는 장부 등록 동의 없음');
assert.equal((await post(`/api/office/requests/${(await mine(ta, q4.id)).delivery_id}/import`, {}, ta)).status, 400); ok('찾기 의뢰는 가져오기 안 됨');

// 기한 파기: 우리 쪽 기록만 지우고, 손님 동의로 사무소 장부에 들어간 매물은 사무소 것
db(`UPDATE requests SET expires_at = datetime('now', '-1 minute') WHERE id IN (${q3.id}, ${q4.id})`);
db(`INSERT INTO member_sessions (token_hash, member_id, expires_at) VALUES ('old-session', 1, datetime('now', '-1 day'))`);
await post('/api/admin/req/purge', {}, ADMIN);
assert.equal(db(`SELECT COUNT(*) AS n FROM request_private WHERE request_id IN (${q3.id}, ${q4.id})`)[0].n, 0); ok('기한 뒤 의뢰 쪽 번호·주소 지움');
assert.ok((await call('/api/inquiries', { token: ta })).j.some((x) => x.id === im.j.property_id)); ok('A가 동의 받아 가져온 매물은 남음');
assert.equal(db(`SELECT COUNT(*) AS n FROM member_sessions WHERE token_hash = 'old-session'`)[0].n, 0); ok('끝난 로그인 기록 지움');

console.log(`\n원스톱 연결·파기 ${passed}개 통과`);
