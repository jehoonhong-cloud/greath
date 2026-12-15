// 로컬 끝까지 시험 (2단계 D): 사무소 광고 프로그램 칸 맞추기·매일 묶음(CSV)·무료 2개월
// e2e-forms.mjs 다음에, 같은 서버·같은 DB로 실행 (FORMS_ON=on, --test-scheduled)
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { freeUntil } from '../src/adlib.js';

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
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await r.arrayBuffer()); // BOM 그대로 확인
  let j = null; try { j = JSON.parse(text); } catch { /* csv */ }
  return { status: r.status, j, text, type: r.headers.get('content-type') || '' };
}
const post = (path, body, token) => call(path, { method: 'POST', body, token });
const patch = (path, body, token) => call(path, { method: 'PATCH', body, token });
const login = async (o) => (await post('/api/login', { email: `o${o}@test.kr`, password: 'pw-0123456789' })).j.token;

const offs = (await call('/api/map/admin/offices?q=' + encodeURIComponent('공인중개사사무소'), { token: ADMIN })).j;
const A = offs.find((o) => o.name.endsWith('하나')).id, B = offs.find((o) => o.name.endsWith('둘')).id;
const ta = await login(A), tb = await login(B);

// 무료 기간: 승인일부터 2개월, 사무소별로 DB에 저장
const me = (await call('/api/me', { token: ta })).j;
assert.ok(me.free_from && me.free_until); assert.equal(me.free_until, freeUntil(me.free_from, 2)); ok('승인일부터 무료 2개월이 저장됨');
const mrow = db(`SELECT free_from, free_until FROM members WHERE office_id = ${A} AND status = '승인'`)[0];
assert.equal(mrow.free_until, me.free_until); ok('무료 기간 시작·끝이 회원 줄에 있음');
assert.equal(db(`SELECT COUNT(*) AS n FROM members WHERE status = '거절' AND free_until IS NOT NULL`)[0].n, 0); ok('거절된 신청엔 무료 기간 없음');

// 칸 틀: 처음엔 한방 표준안
let t = (await call('/api/office/ad-template', { token: ta })).j;
assert.equal(t.template.program, '한방'); assert.equal(t.template.standard, true); assert.equal(t.recommended, '한방');
assert.deepEqual(t.template.columns.slice(0, 4).map((c) => c.header), ['공개', '상태', '매물종류', '구분']); assert.ok(!t.std.some((s) => /전화|연락|이름|내부/.test(s.label))); ok('처음엔 한방 목록 칸 순서, 손님 연락처·내부 메모 칸은 없음');

// 다른 프로그램: 엑셀 첫 줄을 붙여 넣으면 칸 맞춤
const hdr = '﻿거래구분\t매물종류\t도로명주소\t동\t호\t층\t전용면적\t매매가\t방향\t단지명\t우리메모';
const mp = await post('/api/office/ad-template/map', { text: hdr }, ta);
assert.equal(mp.status, 200);
const byH = Object.fromEntries(mp.j.columns.map((c) => [c.header, c.key]));
assert.deepEqual([byH['거래구분'], byH['매물종류'], byH['도로명주소'], byH['동'], byH['호'], byH['층'], byH['전용면적'], byH['매매가'], byH['방향'], byH['단지명'], byH['우리메모']],
  ['deal_type', 'kind', 'road_addr', 'dong_nm', 'ho_nm', 'floor', 'excl_area', 'price', 'direction', 'bld_nm', null]); ok('붙여 넣은 칸 이름을 자동으로 맞춤 (모르는 칸은 비워 둠)');
assert.equal((await post('/api/office/ad-template/map', { text: '' }, ta)).status, 400); ok('빈 첫 줄은 거절');
const dupCols = mp.j.columns.map((c) => (c.header === '단지명' ? { ...c, key: 'price' } : c));
const dup = await post('/api/office/ad-template', { program: '네모', columns: dupCols }, ta);
assert.equal(dup.status, 400); assert.ok(dup.j.error.includes('매매가')); ok('같은 항목을 두 칸에 넣으면 거절');
const sv = await post('/api/office/ad-template', { program: '네모', columns: mp.j.columns }, ta);
assert.equal(sv.status, 200); assert.equal(sv.j.template.program, '네모'); assert.equal(sv.j.template.standard, false); ok('A가 네모 양식으로 저장');
assert.equal((await call('/api/office/ad-template', { token: tb })).j.template.standard, true); ok('B는 여전히 표준안 (사무소별로 따로)');

// 묶음: 광고 필수 칸이 빠진 매물은 다음으로
const pid = db(`SELECT id FROM properties WHERE office_id = ${A} AND bld_nm = '마곡시험타워' ORDER BY id DESC LIMIT 1`)[0].id;
let pend = (await call('/api/office/ad-batches', { token: ta })).j;
assert.equal(pend.keep_days, 7); assert.equal(pend.batch_hour, 6);
db(`UPDATE offices SET tel = '02-0000-0000' WHERE id = ${A}`); // 시험 사무소에 대표 전화 (광고 필수)
let r1 = await post('/api/office/ad-batches/run', {}, ta);
assert.equal(r1.status, 200);
const h = r1.j.held.find((x) => x.id === pid);
assert.deepEqual(h?.missing, ['방향', '관리비'], JSON.stringify(h)); ok('방향·관리비 빠진 매물은 묶지 않고 빠진 칸을 알려 줌');
assert.equal(db(`SELECT COUNT(*) AS n FROM ad_sent WHERE property_id = ${pid}`)[0].n, 0); ok('빠진 매물은 보냄 기록 없음');

// 채우면 다음 묶음에 들어감
assert.equal((await patch(`/api/properties/${pid}`, { direction: '남향', maintenance_fee: 25, dong_nm: '=1+2' }, ta)).status, 200);
const r2 = await post('/api/office/ad-batches/run', {}, ta);
assert.equal(r2.status, 200); assert.ok(r2.j.count >= 1 && r2.j.id, JSON.stringify({ r1: r1.j, r2: r2.j })); assert.ok(!r2.j.held.some((x) => x.id === pid)); ok('빠진 칸을 채우니 다음 묶음에 들어감');
const csv = await call(`/api/office/ad-batches/${r2.j.id}/csv`, { token: ta });
assert.equal(csv.status, 200); assert.ok(csv.type.startsWith('text/csv'));
assert.ok(csv.text.startsWith('﻿거래구분,매물종류,도로명주소,동,호,층,전용면적,매매가,방향,단지명,우리메모\r\n')); ok('파일 첫 줄이 A 사무소 프로그램 칸 이름 (엑셀 한글 깨짐 방지 BOM)');
const line = csv.text.split('\r\n').find((l) => l.includes('마곡시험타워'));
assert.ok(line && line.includes('남향') && line.endsWith(',')); ok('매물 줄에 방향·단지명이 들어가고 모르는 칸은 빈칸');
const sheetSafe = db(`SELECT csv FROM ad_batches WHERE id = ${r2.j.id}`)[0].csv;
assert.ok(!/(^|,)=/m.test(sheetSafe) && line.includes(",'=1+2,")); ok('= 로 시작하는 값은 엑셀 수식으로 안 열림');
const r3 = await post('/api/office/ad-batches/run', {}, ta);
assert.equal(r3.j.count, 0); ok('이미 묶은 매물은 다시 안 묶음');
assert.equal((await call(`/api/office/ad-batches/${r2.j.id}/csv`, { token: tb })).status, 404); ok('B는 A 묶음 파일을 못 받음');
const list = (await call('/api/office/ad-batches', { token: ta })).j.list;
assert.ok(list.find((x) => x.id === r2.j.id && x.kind === '바로' && x.has_file)); ok('묶음 목록에 보임');
assert.ok(!(await call('/api/office/ad-batches', { token: tb })).j.list.some((x) => x.id === r2.j.id)); ok('B 목록엔 A 묶음 없음');

// 자동 묶음은 하루 한 번
db(`INSERT INTO ad_batches (office_id, day, kind, program, count, csv) VALUES (${B}, '2000-01-01', '자동', '한방', 0, 'x')`);
assert.throws(() => db(`INSERT INTO ad_batches (office_id, day, kind, program, count, csv) VALUES (${B}, '2000-01-01', '자동', '한방', 0, 'x')`)); ok('자동 묶음은 사무소별 하루 한 번');

// 7일 지난 파일은 지움 (15분 cron)
db(`UPDATE ad_batches SET created_at = datetime('now', '-8 days') WHERE id = ${r2.j.id}`);
const cr = await fetch(BASE + '/__scheduled?cron=' + encodeURIComponent('*/15 * * * *'));
assert.equal(cr.status, 200);
let gone = null;
for (let i = 0; i < 20; i++) { gone = db(`SELECT csv FROM ad_batches WHERE id = ${r2.j.id}`)[0].csv; if (gone === null) break; await new Promise((res) => setTimeout(res, 300)); }
assert.equal(gone, null); ok('7일 지난 묶음 파일은 지움');
assert.equal(db(`SELECT count FROM ad_batches WHERE id = ${r2.j.id}`)[0].count, r2.j.count); ok('묶음 기록(건수)은 남음');
assert.equal((await call(`/api/office/ad-batches/${r2.j.id}/csv`, { token: ta })).status, 410);
assert.ok(!(await call('/api/office/ad-batches', { token: ta })).j.list.some((x) => x.id === r2.j.id)); ok('지운 파일은 못 받고 목록에서도 빠짐');

// 표준안으로 되돌리기
const rs = await post('/api/office/ad-template/reset', {}, ta);
assert.equal(rs.j.template.standard, true); ok('한방 표준안으로 되돌리기');

// 근처 실거래 (사무소 참고용만)
assert.equal((await patch(`/api/properties/${pid}`, { pnu: '1150010500107770007', jibun_addr: '서울특별시 강서구 마곡동 777-7 마곡시험타워', unit_purps: '아파트', deal_type: '매매' }, ta)).status, 200);
const dl = await call(`/api/properties/${pid}/deals`, { token: ta });
assert.equal(dl.status, 200, dl.text); assert.equal(dl.j.kind, '아파트'); assert.equal(dl.j.count, 12); assert.equal(dl.j.dong, '마곡동');
assert.ok(dl.j.items.every((x) => x.dong === '마곡동' && !x.cancelled)); assert.ok(dl.j.note.includes('손님 화면·광고에는 안 나가요')); ok('사무소는 같은 법정동 최근 6개월 실거래를 봄 (해제 거래 제외)');
assert.equal((await call(`/api/properties/${pid}/deals`, { token: tb })).status, 404); ok('다른 사무소 매물의 실거래는 못 봄');
assert.notEqual((await call(`/api/properties/${pid}/deals`)).status, 200); ok('로그인 없이는 못 봄');
// 손님 의뢰에서 가져온 매물(주소 코드 없음): 도로명으로 한 번 찾아 저장한 뒤 조회
db(`INSERT INTO properties (office_id, customer_id, road_addr, unit_purps, deal_type, price) SELECT office_id, customer_id, '서울특별시 강서구 시험로 1 (마곡동, 시험타워)', '아파트', '매매', 1 FROM properties WHERE id = ${pid}`);
const np = db(`SELECT id FROM properties WHERE office_id = ${A} ORDER BY id DESC LIMIT 1`)[0].id;
const dl2 = await call(`/api/properties/${np}/deals`, { token: ta });
assert.equal(dl2.status, 200, dl2.text); assert.equal(dl2.j.count, 12);
const saved = db(`SELECT pnu, jibun_addr FROM properties WHERE id = ${np}`)[0];
assert.ok(/^11500/.test(saved.pnu) && saved.jibun_addr.includes('마곡동')); ok('주소 코드 없는 매물은 도로명으로 찾아 저장하고 조회');
db(`DELETE FROM properties WHERE id = ${np}`);
const csv2 = await call(`/api/office/ad-batches/${(await post('/api/office/ad-batches/run', {}, ta)).j.id || 0}/csv`, { token: ta });
assert.ok(!/90000|70000|실거래/.test(csv2.text)); ok('광고 묶음 파일엔 실거래 값이 없음');
console.log(`2단계 광고 묶음 시험 ${passed}개 통과`);
