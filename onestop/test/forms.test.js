import assert from 'node:assert/strict';
import {
  FIELDS, FORMS_GROUPS, REQ_TYPES, groupOf, BASE_FORMS, BASE_VERSION, buildForm, checkAnswers, checkOverride,
  renderAnswers, answersToProperty, isBannedQuestion, MAX_EXTRA_TOTAL, COARSE,
} from '../src/forms.js';
import { PROPERTY_TYPES } from '../src/maplib.js';

// 사용자가 말한 종류가 모두 있음
for (const t of ['아파트', '오피스텔(주거)', '빌라', '단독·다가구', '상가 점포', '사무실', '지식산업센터', '상가 건물', '복합 건물', '토지']) {
  assert.ok(REQ_TYPES.includes(t), t);
  assert.ok(PROPERTY_TYPES.includes(COARSE[t]), `지도 종류로 묶임: ${t}`);
}
assert.equal(groupOf('지식산업센터'), '비주거');
assert.equal(groupOf('없는종류'), null);

// 모든 판·묶음의 칸이 사전에 있음
for (const v of Object.keys(BASE_FORMS)) for (const g of Object.keys(FORMS_GROUPS)) for (const k of ['내놓기', '찾기']) {
  for (const f of BASE_FORMS[v][g][k]) assert.ok(FIELDS[f], `${v}/${g}/${k}/${f}`);
}
// 발행한 판은 고칠 수 없음
assert.throws(() => { 'use strict'; BASE_FORMS[1].새 = 1; });

// 시행령 17조의2 ② 건축물 광고 필수: 층수·사용승인일·방향·방/욕실·주차·관리비
const apt = buildForm('내놓기', '아파트');
const adKeys = apt.fields.filter((f) => f.ad).map((f) => f.key).sort();
assert.deepEqual(adKeys, ['baths', 'direction', 'floor', 'maint_fee', 'parking', 'rooms', 'total_floor', 'use_apr_day'].sort());
const land = buildForm('내놓기', '토지');
assert.deepEqual(land.fields.filter((f) => f.ad).map((f) => f.key).sort(), ['jimok', 'land_area']);
// 찾기는 광고 필수 없음
assert.equal(buildForm('찾기', '아파트').fields.filter((f) => f.ad).length, 0);
// 종류별 칸: 권리금은 상가 점포만, 대출은 주거만
assert.ok(buildForm('내놓기', '상가 점포').fields.some((f) => f.key === 'premium'));
assert.ok(!buildForm('내놓기', '사무실').fields.some((f) => f.key === 'premium'));
assert.ok(buildForm('내놓기', '빌라').fields.some((f) => f.key === 'loan_ok'));
assert.ok(!buildForm('내놓기', '오피스텔(업무)').fields.some((f) => f.key === 'loan_ok'));
// 상가 건물은 방·욕실이 광고 필수 아님, 다가구 건물은 필수
assert.ok(!buildForm('내놓기', '상가 건물').fields.find((f) => f.key === 'rooms').ad);
assert.ok(buildForm('내놓기', '다가구 건물').fields.find((f) => f.key === 'rooms').ad);
assert.equal(buildForm('내놓기', '없는종류'), null);

// 광고 필수가 비어도 접수는 됨 → missing_ad로만 표시
let a = checkAnswers(apt, { floor: '5', rooms: 3 });
assert.deepEqual(a.errs, []);
assert.ok(a.missing_ad.includes('direction') && a.missing_ad.includes('baths'));
assert.equal(a.open.rooms.v, 3);
// 접수 필수: 토지 찾기의 쓰려는 용도
a = checkAnswers(buildForm('찾기', '토지'), {});
assert.ok(a.errs.some((e) => e.includes('쓰려는 용도')));
a = checkAnswers(buildForm('찾기', '토지'), { use_plan: '건축' });
assert.deepEqual(a.errs, []);
// 잘못된 값·연락처
assert.ok(checkAnswers(apt, { rooms: '셋' }).errs.length);
assert.ok(checkAnswers(apt, { direction: '위' }).errs.length);
assert.ok(checkAnswers(apt, { options: '010-1234-5678로 연락' }).errs.length);
// 건물 이름은 주소를 알 수 있어 따로(암호화 대상)
a = checkAnswers(apt, { bld_nm: '마곡엠밸리 7단지', rooms: 3 });
assert.equal(a.open.bld_nm, undefined);
assert.equal(a.priv.bld_nm.v, '마곡엠밸리 7단지');
// 출처 기록: 대장에서 온 값
a = checkAnswers(apt, { total_floor: { v: 15, src: 'bldg' }, parking: { v: 1.2, src: '아무거나' } });
assert.equal(a.open.total_floor.src, 'bldg');
assert.equal(a.open.parking.src, 'user');

// 사무소 덮어쓰기
let o = checkOverride({ hide: ['pets', 'direction'], require: ['options', 'pets'], extra: [
  { label: '애완견 크기는?', type: 'text' },
  { label: '연락 가능한 전화번호', type: 'text' },
  { label: '정확한 동 호수', type: 'text' },
  { label: '주차 몇 대 필요?', type: 'choice', options: ['1대', '2대'] },
  { label: '보기 하나', type: 'choice', options: ['a'] },
] });
assert.ok(o.errs.some((e) => e.includes('숨길 수 없어요')));
assert.ok(!o.o.hide.includes('direction'));
assert.ok(o.o.hide.includes('pets'));
assert.deepEqual(o.o.require, ['options']); // 숨긴 칸은 필수로 못 함
assert.equal(o.o.extra.length, 2);
assert.ok(o.errs.some((e) => e.includes('전화번호')));
assert.ok(o.errs.some((e) => e.includes('동 호수')));
assert.ok(isBannedQuestion('주민번호 앞자리') && isBannedQuestion('이메일') && !isBannedQuestion('입주 희망 날짜'));
assert.ok(checkOverride({ extra: Array.from({ length: 6 }, (_, i) => ({ label: `질문${i}` })) }).errs.some((e) => e.includes('5개')));

// 여러 사무소: 모두 숨긴 칸만 숨김, 추가 질문 손님당 8개·고르게
const ov = (id, hide, n) => ({ office_id: id, version: 1, o: checkOverride({ hide, extra: Array.from({ length: n }, (_, i) => ({ label: `사무소${id} 질문${i + 1}` })) }).o });
let form = buildForm('내놓기', '아파트', { overrides: [ov(1, ['pets', 'options'], 5), ov(2, ['pets'], 5), ov(3, [], 5)] });
assert.ok(form.fields.some((f) => f.key === 'options')); // 2·3번이 안 숨김
assert.ok(form.fields.some((f) => f.key === 'pets'));   // 3번이 안 숨김
form = buildForm('내놓기', '아파트', { overrides: [ov(1, ['pets'], 5), ov(2, ['pets'], 5), ov(3, ['pets'], 5)] });
assert.ok(!form.fields.some((f) => f.key === 'pets'));
assert.equal(form.extra.length, MAX_EXTRA_TOTAL);
const cnt = (id) => form.extra.filter((q) => q.office_id === id).length;
assert.ok(Math.max(cnt(1), cnt(2), cnt(3)) - Math.min(cnt(1), cnt(2), cnt(3)) <= 1); // 고르게
assert.equal(form.skipped.length, 15 - MAX_EXTRA_TOTAL);
// 추가 질문 답은 그 사무소에만, 연락처 차단
a = checkAnswers(form, { rooms: 2 }, { 'o1.x1': '네', 'o2.x1': '아니요', 'o3.x1': '010 1234 5678' });
assert.ok(a.errs.includes(a.errs.find((e) => e.includes('전화번호'))));
a = checkAnswers(form, {}, { 'o1.x1': '네', 'o2.x1': '아니요' });
assert.deepEqual(Object.keys(a.extra).sort(), ['1', '2']);
assert.equal(a.extra[1]['o2.x1'], undefined);

// 판 복원: 저장된 답을 그 판으로 다시 보여 줌
const shown = renderAnswers('내놓기', '아파트', 1, { rooms: { v: 3, src: 'user' }, total_floor: { v: 15, src: 'bldg' } });
assert.deepEqual(shown.map((x) => x.key), ['total_floor', 'rooms']);
assert.equal(shown[0].src, 'bldg');
assert.equal(BASE_VERSION, 1);

// 원스톱 매물 칸으로
assert.equal(answersToProperty({ households: { v: 8 } }).hhld_cnt, 8, '가구 수는 매물 hhld_cnt로');
assert.deepEqual(answersToProperty({ rooms: { v: 3 }, maint_fee: { v: 15 }, direction: { v: '남' } }, { bld_nm: { v: 'A' } }),
  { rooms: 3, direction: '남', maintenance_fee: 15, bld_nm: 'A' });

console.log('forms tests ok');
