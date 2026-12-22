import assert from 'node:assert/strict';
import { LEGAL_JIMOK, legalJimok, landAreaM2, landHold, checkLandPatch, landAnswersToCols, isLandProperty, LAND_HOLD_SPEC, LAND_HOLD_MISSING } from '../src/landlib.js';
import { splitReady } from '../src/adlib.js';
import { answersToProperty } from '../src/forms.js';

assert.equal(LEGAL_JIMOK.length, 28); assert.equal(new Set(LEGAL_JIMOK).size, 28);
assert.equal(legalJimok(' 대 '), '대'); assert.equal(legalJimok('대지'), null); assert.equal(legalJimok('밭인듯'), null); assert.equal(legalJimok('기타'), null);
assert.equal(landAreaM2('330.5'), 330.5); assert.equal(landAreaM2('1,200㎡'), 1200); assert.equal(landAreaM2(99.999), 100);
for (const bad of ['30평', '약 100', '', '0', '-5', null, undefined, NaN, 0, 'abc']) assert.equal(landAreaM2(bad), null, String(bad));

const land = { id: 1, unit_purps: '토지', road_addr: '서울 강서구 시험로 1', jimok: '대', land_area_m2: 330.5 };
assert.ok(isLandProperty(land)); assert.ok(!isLandProperty({ unit_purps: '아파트', main_purps: '토지' }));
// 한방 확인 전: 값이 다 있어도 묶음에서 뺌
assert.deepEqual(landHold(land), { hold: LAND_HOLD_SPEC, missing: [] });
// 확인 뒤: 지목·면적 있으면 통과, 없거나 틀리면 '필수 칸 누락'
assert.equal(landHold(land, true), null);
assert.deepEqual(landHold({ ...land, jimok: '대지', land_area_m2: null }, true), { hold: LAND_HOLD_MISSING, missing: ['지목', '토지 면적'] });
assert.equal(landHold({ unit_purps: '아파트' }), null);

// 묶음: 토지는 항상 held, 상태 표시 붙음 (스위치와 무관한 순수 함수)
const office = { name: '하나', addr: '서울', tel: '02-1', reg_no: '1', ceo: '홍' };
const s = splitReady([land], office);
assert.equal(s.ready.length, 0); assert.equal(s.held[0].hold, LAND_HOLD_SPEC);
const s2 = splitReady([{ ...land, land_area_m2: null }], office, true);
assert.equal(s2.held[0].hold, LAND_HOLD_MISSING); assert.deepEqual(s2.held[0].missing, ['토지 면적']);

// 수정 화면 검사
assert.deepEqual(checkLandPatch({ jimok: '대', land_area_m2: '120' }), []);
assert.deepEqual(checkLandPatch({ jimok: '', land_area_m2: '' }), []); // 지우기 허용
assert.equal(checkLandPatch({ jimok: '대지' }).length, 1);
assert.equal(checkLandPatch({ land_area_m2: '30평' }).length, 1);
assert.equal(checkLandPatch({ land_area_m2: 0 }).length, 1);

// 가져오기: 의뢰 답 → 매물 칸. '기타' 지목·문장 면적은 빈칸
const v = (o) => (k) => (o[k] ? o[k].v : null);
assert.deepEqual(landAnswersToCols(v({ jimok: { v: '대' }, land_area: { v: 330.5 }, zoning: { v: '제2종일반주거지역' }, road: { v: '세로한면(가)' } })),
  { jimok: '대', land_area_m2: 330.5, zoning: '제2종일반주거지역', road_side: '세로한면(가)' });
assert.deepEqual(landAnswersToCols(v({ jimok: { v: '기타' }, land_area: { v: '30평' } })), {});
const ap = answersToProperty({ jimok: { v: '전' }, land_area: { v: 500 } });
assert.equal(ap.jimok, '전'); assert.equal(ap.land_area_m2, 500);
assert.deepEqual(answersToProperty({ rooms: { v: 3 } }), { rooms: 3 }); // 토지 아닌 답엔 토지 칸 안 생김
console.log('landlib tests ok');
