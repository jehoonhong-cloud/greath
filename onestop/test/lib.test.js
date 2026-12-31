import assert from 'node:assert/strict';
import { jusoToKey, items, pickTitle, normalizeTitle, exclusiveArea, buildAd, priceText } from '../src/lib.js';

const juso = { roadAddr: '서울특별시 강서구 마곡중앙로 59-17 (마곡동)', jibunAddr: '서울특별시 강서구 마곡동 757', admCd: '1150010500', lnbrMnnm: '757', lnbrSlno: '0', mtYn: '0' };
const key = jusoToKey(juso);
assert.deepEqual(key, { sigunguCd: '11500', bjdongCd: '10500', platGbCd: '0', bun: '0757', ji: '0000', pnu: '1150010500107570000' });
assert.equal(jusoToKey({ ...juso, mtYn: '1', lnbrSlno: '3' }).pnu, '1150010500207570003');

const one = { response: { header: { resultCode: '00' }, body: { items: { item: { bldNm: 'A', totArea: '100' } } } } };
assert.equal(items(one).length, 1);
assert.equal(items({ response: { body: { items: '' } } }).length, 0);

const titles = [
  { bldNm: '류마타워Ⅱ', dongNm: '', mainAtchGbCdNm: '주건축물', mainPurpsCdNm: '업무시설', strctCdNm: '철근콘크리트구조', totArea: '25000.5', grndFlrCnt: '10', ugrndFlrCnt: '4', useAprDay: '20170630', indrMechUtcnt: '0', indrAutoUtcnt: '210', oudrAutoUtcnt: '5', rideUseElvtCnt: '6', emgenUseElvtCnt: '2', hhldCnt: '0' },
  { bldNm: '경비실', mainAtchGbCdNm: '부속건축물', totArea: '30' },
];
const b = normalizeTitle(pickTitle(titles));
assert.equal(b.main_purps, '업무시설'); assert.equal(b.parking_cnt, 215); assert.equal(b.elevator_cnt, 8);

const expos = [
  { hoNm: '408', flrNoNm: '4층', exposPubuseGbCdNm: '전유', area: '45.12' },
  { hoNm: '408', flrNoNm: '4층', exposPubuseGbCdNm: '공용', area: '30.5' },
  { hoNm: '409', exposPubuseGbCdNm: '전유', area: '50' },
];
assert.deepEqual(exclusiveArea(expos, '408호'), { excl_area: 45.12, common_area: 30.5, floor: '4층', unit_purps: '' });
const apt = [
  { dongNm: '701동', hoNm: '804호', exposPubuseGbCdNm: '전유', area: '84.79', flrNoNm: '8층', mainPurpsCdNm: '공동주택' },
  { dongNm: '702동', hoNm: '804호', exposPubuseGbCdNm: '전유', area: '59.9' },
  { dongNm: 'A', hoNm: 'A-101', exposPubuseGbCdNm: '전유', area: '20' },
];
assert.ok(exclusiveArea(apt, '804').dongs, '동 없으면 동 요청');
assert.equal(exclusiveArea(apt, '804', '701').excl_area, 84.79);
assert.equal(exclusiveArea(apt, '804', '701').unit_purps, '공동주택');
assert.deepEqual(exclusiveArea(apt, '101').candidates, ['A-101']);
assert.equal(normalizeTitle({ indrAutoUtcnt: '0' }).parking_cnt, null);

assert.equal(priceText({ deal_type: '매매', price: 35000 }), '매매 3억 5,000만원');
assert.equal(priceText({ deal_type: '월세', price: 1000, monthly_rent: 80 }), '보증금 1,000만원 / 월 80만원');

const office = { name: '길벗공인중개사사무소', reg_no: '제11500-2017-00077호', ceo: '이세현', addr: '서울 강서구 마곡중앙로 59-17, 408호', tel: '02-6225-3719' };
const p = { road_addr: juso.roadAddr, ...b, excl_area: 45.12, deal_type: '월세', price: 1000, monthly_rent: 80, maintenance_fee: 15, floor: '4층', direction: '남향(창 기준)', rooms: 1, baths: 1, move_in: '즉시', ad_desc: '마곡나루역 도보 5분', memo: '내부메모-광고금지', parking_note: '건물 전체' };
for (const ch of ['naver', 'daangn', 'blog', 'instagram']) {
  const ad = buildAd(ch, p, office);
  assert.equal(ad.check_ok, true, ch + ' missing ' + ad.missing);
  assert.ok(!ad.body.includes('내부메모'), '내부 메모는 광고에 안 나감');
  if (ch === 'blog') console.log(ad.body);
}
const bad = buildAd('naver', { ...p, direction: '', maintenance_fee: null }, { ...office, tel: '' });
assert.deepEqual(bad.missing, ['중개사무소 연락처', '방향', '관리비']);
assert.ok(buildAd('naver', { ...p, excl_area: null }, office).missing.includes('면적'), '연면적을 매물 면적으로 쓰지 않음');
assert.equal(pickTitle([{ dongNm: '701동', totArea: '1' }, { dongNm: '702동', totArea: '2' }], '799'), null, '없는 동은 대신하지 않음');
assert.equal(pickTitle([{ dongNm: '701동', totArea: '1' }, { dongNm: '702동', totArea: '2' }], '701').dongNm, '701동');
assert.equal(normalizeTitle({ dongNm: ' ' }).dong_nm, '');
const sale = buildAd('blog', { ...p, deal_type: '매매', price: 100000 }, office).body.split('\n')[0];
assert.ok(!sale.includes('매매 매매'), sale);
console.log('\n모든 테스트 통과');
