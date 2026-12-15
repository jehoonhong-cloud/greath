// node test/members.test.js
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, normName, normRegNo, checkJoin, checkDecision } from '../src/members.js';

const h = await hashPassword('correct horse 1');
assert.ok(h.startsWith('pbkdf2$100000$'));
assert.equal(await verifyPassword('correct horse 1', h), true);
assert.equal(await verifyPassword('wrong', h), false);
assert.equal(await verifyPassword('x', 'garbage'), false);
assert.notEqual(await hashPassword('same'), await hashPassword('same')); // 소금이 매번 다름

assert.equal(normName(' 이 세현 '), '이세현');
assert.equal(normRegNo('제11500-2017-00077호'), normRegNo('11500-2017-00077'));

const office = { id: 1, ceo: '이세현', status: '영업중' };
const img = 'data:image/jpeg;base64,AAAA';
const good = {
  applicant_name: '이세현', phone: '010-1234-5678', email: 'a@b.kr', password: '0123456789', consent: true,
  docs: [{ kind: '등록증', data: img }, { kind: '사업자등록증', data: img }],
};
assert.deepEqual(checkJoin(good, office), []);
assert.ok(checkJoin({ ...good, applicant_name: '김철수' }, office).some((e) => e.includes('대표 공인중개사 본인')));
assert.ok(checkJoin({ ...good, docs: [{ kind: '등록증', data: img }] }, office).some((e) => e.includes('사업자등록증')));
assert.ok(checkJoin({ ...good, docs: [{ kind: '등록증', data: 'data:text/html;base64,AA' }, { kind: '사업자등록증', data: img }] }, office).some((e) => e.includes('등록증 사진')));
assert.ok(checkJoin({ ...good, consent: false }, office).some((e) => e.includes('동의')));
assert.ok(checkJoin({ ...good, password: 'short' }, office).some((e) => e.includes('10자')));
assert.ok(checkJoin(good, { ...office, status: '휴업' }).some((e) => e.includes('영업 중')));
assert.deepEqual(checkJoin(good, null), ['사무소를 찾을 수 없어요']);

const all = { reg_no_match: true, ceo_match: true, biz_match: true, phone_verified: true };
assert.deepEqual(checkDecision({ decision: '승인', checks: all }), []);
assert.ok(checkDecision({ decision: '승인', checks: { ...all, phone_verified: false } })[0].includes('phone_verified'));
assert.deepEqual(checkDecision({ decision: '거절' }), []);
assert.ok(checkDecision({ decision: '뭐' }).length);

console.log('members tests ok');
