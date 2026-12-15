// 손님 의뢰 단위 시험: 연락처 막기, 가격 질문 거절, 칸 검사, 사무소용 보기, 암호화
import assert from 'node:assert/strict';
import { hasContact, isPriceQuestion, checkRequest, officeView, seal, unseal, maskPhone } from '../src/reqlib.js';

// 연락처·상세주소는 막고, 보통 글은 통과
for (const s of ['010-1234-5678', '01012345678', '연락은 010 1234 5678로', 'me@test.kr', 'www.abc.com', '101동 1203호', '1203호',
  '마곡중앙로 59-17', '123-4번지', '카톡 아이디: hong123']) assert.ok(hasContact(s), s);
for (const s of ['남향 선호, 역에서 가까우면 좋아요', '반려견 있어요', '2호선 근처', '30평대', '3월 입주 희망', '방 3개']) assert.ok(!hasContact(s), s);

// 가격 조언 질문은 거절 대상
for (const s of ['이 집 시세가 얼마예요?', '얼마에 내놓아야 해요', '가격 깎을 수 있을까요', '적정 가격 알려줘', '비싸게 팔 수 있나요']) assert.ok(isPriceQuestion(s), s);
for (const s of ['전용면적이 뭐예요', '월세 칸은 어떻게 적어요', '입주 시기는 뭘 고르나요']) assert.ok(!isPriceQuestion(s), s);

// 칸 검사
const now = Date.parse('2026-12-15T03:00:00Z');
const good = {
  kind: '찾기', gu: '강서구', dong: '마곡동', property_type: '아파트', deal_type: '전세', price_max: 50000, move_in: '3개월 안',
  memo: '남향 선호', slots: [{ date: '2026-12-20', time: '14:00' }], offices: [1, 2], consent: true,
};
assert.deepEqual(checkRequest(good, { now }).errs, []);
assert.equal(checkRequest(good, { now }).r.addr, '');
assert.ok(checkRequest({ ...good, memo: '010-1111-2222로 전화' }, { now }).errs.length);
assert.ok(checkRequest({ ...good, gu: '마포구' }, { now }).errs.length);
assert.ok(checkRequest({ ...good, consent: false }, { now }).errs.length);
assert.ok(checkRequest({ ...good, offices: [1, 2, 3, 4] }, { now }).errs.length);
assert.ok(checkRequest({ ...good, offices: [] }, { now }).errs.length);
assert.ok(checkRequest({ ...good, slots: [{ date: '2026-12-15', time: '14:00' }] }, { now }).errs.length, '오늘은 안 됨');
assert.ok(checkRequest({ ...good, slots: [{ date: '2027-02-01', time: '14:00' }] }, { now }).errs.length, '30일 넘으면 안 됨');
assert.ok(checkRequest({ ...good, price_min: 9, price_max: 1 }, { now }).errs.length);
assert.ok(checkRequest({ ...good, kind: '내놓기' }, { now }).errs.length, '내놓기는 주소 필요');
assert.deepEqual(checkRequest({ ...good, kind: '내놓기', addr: '서울 강서구 마곡동 1-1' }, { now }).errs, []);
assert.deepEqual(checkRequest({ ...good, offices: [2, 2, 1] }, { now }).r.offices, [2, 1]);

// 사무소가 보는 칸에는 연락처·주소·전화 해시가 없음
const v = officeView({ id: 1, ...good, slots: JSON.stringify(good.slots), phone_hash: 'x', result_hash: 'y', addr: 'z' });
for (const k of ['phone', 'phone_hash', 'result_hash', 'addr', 'offices', 'consent']) assert.ok(!(k in v), k);

// 암호화: 저장 값에 원문 없음, 되돌리면 같음
const env = { DATA_KEY: Buffer.from(new Uint8Array(32).fill(7)).toString('base64') };
const s = await seal(env, '01012345678');
assert.ok(!s.includes('01012345678'));
assert.equal(await unseal(env, s), '01012345678');
assert.equal(maskPhone('01012345678'), '010-****-5678');

// 스위치가 꺼져 있으면 손님 의뢰·사무소 의뢰 길이 모두 닫힘 (DB를 건드리지 않음)
const { handleRequestsPublic, handleOfficeRequests, requestsOn } = await import('../src/requests.js');
for (const off of [{}, { MEMBERS_ON: 'on' }, { REQUESTS_ON: 'on' }]) {
  assert.equal(requestsOn(off), false);
  for (const path of ['/api/req/meta', '/api/req', '/api/req/phone/start']) {
    const r = await handleRequestsPublic(new Request('http://x' + path, { method: 'POST' }), off, new URL('http://x' + path));
    assert.equal(r.status, 404, path);
  }
  const o = await handleOfficeRequests(new Request('http://x/api/office/requests'), off, new URL('http://x/api/office/requests'), { role: 'admin', office_id: 1 });
  assert.equal(o.status, 404);
}
assert.equal(await handleRequestsPublic(new Request('http://x/api/map/offices'), {}, new URL('http://x/api/map/offices')), null);

console.log('requests tests ok');
