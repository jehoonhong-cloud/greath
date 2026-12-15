// 로컬 끝까지 시험: 가입 → 승인 → 로그인 → 사무소별 데이터 분리
// 실행: sh test/e2e-members.sh  (가짜 예시 사무소만 씀, 운영 DB 안 건드림)
import assert from 'node:assert/strict';

const BASE = process.argv[2] || 'http://localhost:8799';
const ADMIN = 'testadmin';
const img = 'data:image/jpeg;base64,' + Buffer.from('fake').toString('base64');
let passed = 0;
const ok = (name) => { passed++; console.log('  ✓', name); };

async function call(path, { method = 'GET', token, body } = {}) {
  const r = await fetch(BASE + path, {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, j: await r.json().catch(() => null) };
}
const join = (office_id, extra = {}) => call('/api/join', { method: 'POST', body: {
  office_id, applicant_name: '예시 대표', phone: '010-0000-000' + office_id % 10, email: `o${office_id}@test.kr`,
  password: 'pw-0123456789', consent: true, docs: [{ kind: '등록증', data: img }, { kind: '사업자등록증', data: img }], ...extra } });
const allChecks = { reg_no_match: true, ceo_match: true, biz_match: true, phone_verified: true };

const offices = (await call('/api/map/admin/offices?q=' + encodeURIComponent('예시공인중개사사무소'), { token: ADMIN })).j;
const A = offices.find((o) => o.name.endsWith('하나')).id;
const B = offices.find((o) => o.name.endsWith('둘')).id;

// 가입 신청 검사
assert.equal((await join(A, { applicant_name: '김철수' })).status, 400); ok('대표가 아닌 이름은 거절');
assert.equal((await join(A, { docs: [{ kind: '등록증', data: img }] })).status, 400); ok('서류 하나 빠지면 거절');
assert.equal((await join(A, { consent: false })).status, 400); ok('동의 없으면 거절');
const ja = await join(A); assert.equal(ja.status, 200, JSON.stringify(ja.j)); ok('A 사무소 가입 신청');
const jb = await join(B); assert.equal(jb.status, 200); ok('B 사무소 가입 신청');
assert.equal((await call('/api/login', { method: 'POST', body: { email: `o${A}@test.kr`, password: 'pw-0123456789' } })).status, 403); ok('승인 전 로그인 막힘');

// 승인
assert.equal((await call(`/api/admin/members/${ja.j.id}/decision`, { method: 'POST', token: ADMIN, body: { decision: '승인', checks: { ...allChecks, phone_verified: false } } })).status, 400); ok('전화 확인 안 하면 승인 안 됨');
assert.equal((await call(`/api/admin/members/${ja.j.id}/docs`, { token: ADMIN })).j.length, 2); ok('승인 전 서류 2장 보임');
assert.equal((await call(`/api/admin/members/${ja.j.id}/decision`, { method: 'POST', token: ADMIN, body: { decision: '승인', checks: allChecks } })).status, 200); ok('A 승인');
assert.equal((await call(`/api/admin/members/${ja.j.id}/docs`, { token: ADMIN })).j.length, 0); ok('승인 뒤 서류 사진 지워짐');
await call(`/api/admin/members/${jb.j.id}/decision`, { method: 'POST', token: ADMIN, body: { decision: '승인', checks: allChecks } });
assert.equal((await join(A, { email: 'other@test.kr' })).status, 400); ok('이미 가입된 사무소는 다시 신청 안 됨');

// 로그인
const login = async (o) => (await call('/api/login', { method: 'POST', body: { email: `o${o}@test.kr`, password: 'pw-0123456789' } })).j.token;
assert.equal((await call('/api/login', { method: 'POST', body: { email: `o${A}@test.kr`, password: 'wrong-password' } })).status, 401); ok('틀린 비밀번호 거절');
const ta = await login(A), tb = await login(B);
assert.equal((await call('/api/me', { token: ta })).j.office_id, A); ok('A 로그인은 A 사무소');
assert.equal((await call('/api/me', { token: 'not-a-token' })).status, 401); ok('가짜 토큰 거절');

// 사무소별 데이터 분리
const inquiry = (token, addr) => call('/api/inquiries', { method: 'POST', token, body: {
  customer: { name: '시험 손님', phone: '010-1111-2222', consent: true }, property: { road_addr: addr, deal_type: '월세', price: 1000, monthly_rent: 50 } } });
const pa = (await inquiry(ta, 'A사무소 매물')).j.property_id;
const pb = (await inquiry(tb, 'B사무소 매물')).j.property_id;
const pg = (await inquiry(ADMIN, '길벗 매물')).j.property_id;
assert.ok(pa && pb && pg); ok('같은 손님 번호도 사무소마다 따로 저장');
const list = async (t) => (await call('/api/inquiries', { token: t })).j.map((r) => r.road_addr);
assert.deepEqual(await list(ta), ['A사무소 매물']); ok('A는 A 매물만 봄');
assert.deepEqual(await list(tb), ['B사무소 매물']); ok('B는 B 매물만 봄');
assert.deepEqual(await list(ADMIN), ['길벗 매물']); ok('관리자(길벗)는 길벗 매물만 봄');
assert.equal((await call(`/api/properties/${pa}`, { method: 'PATCH', token: tb, body: { price: 1 } })).status, 404); ok('B가 A 매물 고치기 막힘');
assert.equal((await call(`/api/properties/${pa}/ads`, { method: 'POST', token: tb, body: { channels: ['naver'] } })).status, 404); ok('B가 A 매물 광고 만들기 막힘');
assert.equal((await call(`/api/properties/${pa}/status`, { method: 'POST', token: tb, body: { status: '취소' } })).status, 404); ok('B가 A 매물 상태 바꾸기 막힘');
const ads = (await call(`/api/properties/${pa}/ads`, { method: 'POST', token: ta, body: { channels: ['blog'] } })).j;
assert.ok(ads[0].body.includes('예시공인중개사사무소 하나')); ok('A 광고 문구에 A 사무소 이름');

// 권한
assert.equal((await call('/api/map/sync', { method: 'POST', token: ta })).status, 403); ok('회원은 지도 관리 못 함');
assert.equal((await call('/api/admin/members', { token: ta })).status, 403); ok('회원은 가입 신청 목록 못 봄');

// 지도 참여 표시
const map = (await call('/api/map/offices?lat=37.5601&lon=126.8255')).j;
const all = [...map.list];
assert.equal(map.members_on, true);
assert.equal(all.find((o) => o.id === A).member, true); ok('지도에서 A는 참여 표시');
assert.equal(all.filter((o) => o.member).length, 2); ok('참여 표시는 승인된 두 곳만');

await call('/api/logout', { method: 'POST', token: ta });
assert.equal((await call('/api/me', { token: ta })).status, 401); ok('로그아웃 뒤 토큰 무효');

console.log(`\n${passed}개 통과`);
