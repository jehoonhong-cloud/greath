// 로컬 끝까지 시험 (2번 작업): 손님 의뢰 → 휴대폰 인증(모의 문자) → 동의 → 사무소 고르기 → 결과 링크 → 취소·7일 파기
// e2e-members.mjs 다음에 같은 서버로 실행 (A·B 사무소가 승인된 상태)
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

const offices = (await call('/api/map/admin/offices?q=' + encodeURIComponent('예시공인중개사사무소'), { token: ADMIN })).j;
const id = (end) => offices.find((o) => o.name.endsWith(end)).id;
const A = id('하나'), B = id('둘'), C = id('셋');

// 양식 준비
const meta = (await call('/api/req/meta')).j;
assert.ok(meta.consent_text.includes('7일') && meta.ai_notice.includes('AI')); ok('동의 문구·AI 안내 나옴');
assert.ok((await call('/api/req/areas?gu=강서구')).j.includes('마곡동')); ok('강서구 동 목록');
assert.equal((await call('/api/req/areas?gu=마포구')).status, 400); ok('받지 않는 구는 거절');
const near = (await call('/api/req/offices?gu=강서구&dong=마곡동')).j.map((o) => o.id);
assert.ok(near.includes(A) && near.includes(B)); ok('가입 사무소 A·B가 고를 목록에 있음');
assert.ok(!near.includes(C)); ok('가입 안 한 사무소는 목록에 없음');

// AI 도움말 (키 없음 → 정해진 도움말)
assert.equal((await post('/api/req/help', { question: '이 집 시세가 얼마예요?' })).j.source, 'rule'); ok('가격 질문은 정해진 문장으로 거절');
assert.equal((await post('/api/req/help', { question: '010-1234-5678로 연락 주세요' })).j.source, 'blocked'); ok('연락처가 든 질문은 막고 기록 안 함');
assert.ok((await post('/api/req/help', { field: 'area_m2', question: '전용면적이 뭐예요' })).j.answer.includes('㎡')); ok('칸 도움말');
assert.equal(db("SELECT COUNT(*) AS n FROM help_logs WHERE question LIKE '%010%'")[0].n, 0); ok('연락처 질문은 기록에 없음');

// 휴대폰 인증 (모의 문자)
const phone = '010-5555-7777';
assert.equal((await post('/api/req/phone/start', { phone: '02-123-4567' })).status, 400); ok('휴대폰이 아니면 거절');
assert.equal((await post('/api/req/phone/start', { phone })).status, 200); ok('인증번호 모의 발송');
assert.equal((await post('/api/req/phone/start', { phone })).status, 429); ok('1분 안에 다시 받기 막힘');
const [B_TOKEN] = [(await post('/api/login', { email: `o${B}@test.kr`, password: 'pw-0123456789' })).j.token];
assert.equal((await call('/api/admin/req/outbox', { token: B_TOKEN })).status, 403); ok('회원은 문자함 못 봄');
const outbox = (await call('/api/admin/req/outbox', { token: ADMIN })).j;
assert.equal(outbox[0].to_masked, '010-****-7777'); ok('문자함에는 가린 번호만');
const code = outbox[0].body.match(/\d{6}/)[0];
assert.equal((await post('/api/req/phone/verify', { phone, code: code === '000000' ? '111111' : '000000' })).status, 400); ok('틀린 번호 거절');
const phone_token = (await post('/api/req/phone/verify', { phone, code })).j.phone_token;
assert.ok(phone_token); ok('인증 성공');

// 의뢰
const tomorrow = new Date(Date.now() + 9 * 3600e3 + 2 * 86400e3).toISOString().slice(0, 10);
const base = {
  kind: '내놓기', gu: '강서구', dong: '마곡동', property_type: '오피스텔', deal_type: '월세', price_min: 1000, monthly_max: 80,
  move_in: '1개월 안', memo: '남향, 반려동물 가능', addr: '서울 강서구 마곡동 999-9 시험빌딩 1203호',
  slots: [{ date: tomorrow, time: '14:00' }], offices: [A, B], consent: true, phone, phone_token,
};
assert.equal((await post('/api/req', { ...base, phone_token: 'x' })).status, 400); ok('인증 없으면 거절');
assert.equal((await post('/api/req', { ...base, phone: '010-0000-1111' })).status, 400); ok('인증한 번호와 다르면 거절');
assert.equal((await post('/api/req', { ...base, memo: '010-5555-7777 로 전화 주세요' })).status, 400); ok('메모에 연락처 막힘');
assert.equal((await post('/api/req', { ...base, offices: [A, C] })).status, 400); ok('가입 안 한 사무소는 못 고름');
assert.equal((await post('/api/req', { ...base, consent: false })).status, 400); ok('동의 없으면 거절');
const sub = await post('/api/req', base);
assert.equal(sub.status, 200, JSON.stringify(sub.j)); ok('의뢰 접수');
assert.equal((await post('/api/req', base)).status, 400); ok('인증 한 번에 의뢰 한 건');

// 저장 모양: 연락처·주소는 암호문만
const row = db(`SELECT r.*, p.phone_enc, p.addr_enc FROM requests r JOIN request_private p ON p.request_id = r.id WHERE r.id = ${sub.j.id}`)[0];
const raw = JSON.stringify(row);
assert.ok(!raw.includes('5555') && !raw.includes('시험빌딩')); ok('DB에 번호·주소 원문 없음');
assert.equal(db(`SELECT COUNT(*) AS n FROM deliveries WHERE request_id = ${sub.j.id}`)[0].n, 2); ok('고른 두 사무소에 전달 줄 생김');
assert.equal(db(`SELECT COUNT(*) AS n FROM consents WHERE request_id = ${sub.j.id} AND kind = '수집·이용'`)[0].n, 1); ok('동의 기록 남음');

// 결과 링크
const t = new URL(sub.j.result_url).searchParams.get('t');
const res = await call('/api/req/result?t=' + t);
assert.equal(res.j.offices.length, 2); ok('결과 링크에서 두 사무소 상태 보임');
assert.ok(!JSON.stringify(res.j).includes('5555') && !JSON.stringify(res.j).includes('시험빌딩')); ok('결과 화면에도 번호·주소 없음');
assert.equal((await call('/api/req/result?t=' + 'a'.repeat(48))).status, 404); ok('가짜 링크는 안 열림');
assert.equal((await post('/api/req/cancel', { t })).status, 200); ok('손님이 취소');
assert.equal((await call('/api/req/result?t=' + t)).status, 404); ok('취소 뒤 링크 닫힘');
assert.equal(db(`SELECT COUNT(*) AS n FROM request_private WHERE request_id = ${sub.j.id}`)[0].n, 0); ok('취소하면 번호·주소 지움');

// 7일 만료 파기
const ph2 = '010-6666-8888';
await post('/api/req/phone/start', { phone: ph2 });
const code2 = (await call('/api/admin/req/outbox', { token: ADMIN })).j[0].body.match(/\d{6}/)[0];
const tok2 = (await post('/api/req/phone/verify', { phone: ph2, code: code2 })).j.phone_token;
const sub2 = (await post('/api/req', { ...base, kind: '찾기', addr: '', phone: ph2, phone_token: tok2 })).j;
db(`UPDATE requests SET expires_at = datetime('now', '-1 minute') WHERE id = ${sub2.id}`);
assert.equal((await post('/api/admin/req/purge', {}, ADMIN)).j.purged, 1); ok('기한 지난 의뢰 1건 파기');
const gone = db(`SELECT status, memo, phone_hash FROM requests WHERE id = ${sub2.id}`)[0];
assert.equal(gone.status, '만료'); assert.equal(gone.memo, null); assert.equal(gone.phone_hash, 'deleted'); ok('만료되면 메모·번호 흔적 지움');
assert.equal(db(`SELECT COUNT(*) AS n FROM deliveries WHERE request_id = ${sub2.id} AND status = '만료'`)[0].n, 2); ok('전달 줄도 만료');

console.log(`\n의뢰 ${passed}개 통과`);
