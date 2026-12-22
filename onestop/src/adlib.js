// 2단계 D: 광고 프로그램별 틀 + 다음날 한 번에 올릴 묶음(CSV). 순수 함수 모음
// - 우리 표준 칸(STD)을 두고, 사무소가 쓰는 프로그램의 엑셀 첫 줄(칸 이름)을 붙여 넣으면 자동으로 짝을 맞춤
// - 한방은 권장(필수 아님). 기본 틀 = 한방 매물관리 목록(엑셀저장) 칸 순서 (12/15 사장님이 보낸 화면 기준)
// - 손님 번호·이름·내부 메모는 묶음에 넣지 않음
import { adFacts, checkRequired } from './lib.js';
import { landHold, HANBANG_LAND_SPEC_CONFIRMED } from './landlib.js';

export const FREE_MONTHS_DEFAULT = 2;
export const BATCH_HOUR_KST = 6;
export const BATCH_KEEP_DAYS = 7;
export const PROGRAMS = ['한방', '네모', '직방', '다방', '기타'];
export const RECOMMENDED_PROGRAM = '한방';

const cut = (v, n) => (v === null || v === undefined ? v : String(v).slice(0, n));
// 한방 매물종류 이름: 화면에서 확인한 것(사무실·상가점포·상업용건물)만 바꾸고, 나머지는 띄어쓰기만 뺌
const HB_KIND = { '상가 점포': '상가점포', 상가: '상가점포', 오피스: '사무실', '상가 건물': '상업용건물', '오피스텔(주거)': '오피스텔', '오피스텔(업무)': '오피스텔' };
export const hanbangKind = (k) => (k ? HB_KIND[k] || String(k).replace(/\s+/g, '') : '');
// 지번주소에서 법정동(동·리·가)과 번지
export function jibunParts(addr) {
  const m = String(addr || '').match(/(\S+(?:동|리|가)\d*)\s+(산\s*)?(\d+(?:-\d+)?)(?:\s|$)/);
  return m ? { dong: m[1], bunji: (m[2] ? '산' : '') + m[3] } : { dong: '', bunji: '' };
}
const floorTotal = (p) => (p.floor || p.grnd_flr_cnt ? `${p.floor ?? ''}/${p.grnd_flr_cnt ?? ''}` : '');

// 표준 칸: key, 이름, 매물에서 값 꺼내기, 비슷한 이름들(자동 짝 맞추기용)
export const STD = [
  { key: 'id', label: '매물번호', get: (p) => p.id, syn: ['번호', '관리번호', '매물id'] },
  { key: 'deal_type', label: '거래', get: (p) => p.deal_type, syn: ['거래종류', '거래구분', '거래유형', '거래형태'] },
  { key: 'kind', label: '종류', get: (p) => p.unit_purps || p.main_purps, syn: ['매물종류', '물건종류', '매물유형', '중개대상물종류'] },
  { key: 'road_addr', label: '도로명주소', get: (p) => p.road_addr, syn: ['도로명', '주소'] },
  { key: 'jibun_addr', label: '지번주소', get: (p) => p.jibun_addr, syn: ['지번', '소재지'] },
  { key: 'dong_nm', label: '동', get: (p) => p.dong_nm, syn: ['동명'], exact: true },
  { key: 'ho_nm', label: '호', get: (p) => p.ho_nm, syn: ['호수', '호실'], exact: true },
  { key: 'bld_nm', label: '건물명', get: (p) => p.bld_nm, syn: ['단지명', '아파트명', '건물이름'] },
  { key: 'floor', label: '해당층', get: (p) => p.floor, syn: ['층', '해당층수'] },
  { key: 'grnd_flr_cnt', label: '지상층수', get: (p) => p.grnd_flr_cnt, syn: ['총층', '총층수', '지상층', '건물층수'] },
  { key: 'ugrnd_flr_cnt', label: '지하층수', get: (p) => p.ugrnd_flr_cnt, syn: ['지하층'] },
  { key: 'excl_area', label: '전용면적', get: (p) => p.excl_area, syn: ['전용', '전용면적㎡', '면적'] },
  { key: 'price', label: '매매가·보증금(만원)', get: (p) => p.price, syn: ['가격', '매매가', '보증금', '매매가보증금', '금액', '매물가'] },
  { key: 'monthly_rent', label: '월세(만원)', get: (p) => p.monthly_rent, syn: ['월세', '월임대료', '임대료', '월차임'] },
  { key: 'maintenance_fee', label: '관리비(만원)', get: (p) => p.maintenance_fee, syn: ['관리비'] },
  { key: 'rooms', label: '방수', get: (p) => p.rooms, syn: ['방', '방개수', '룸수'] },
  { key: 'baths', label: '욕실수', get: (p) => p.baths, syn: ['욕실', '화장실', '화장실수'] },
  { key: 'direction', label: '방향', get: (p) => p.direction, syn: ['향'] },
  { key: 'parking_cnt', label: '주차대수', get: (p) => p.parking_cnt, syn: ['주차', '주차가능대수'] },
  { key: 'use_apr_day', label: '사용승인일', get: (p) => p.use_apr_day, syn: ['준공일', '사용승인', '준공년도', '사용승인일자'] },
  { key: 'move_in', label: '입주가능일', get: (p) => p.move_in, syn: ['입주일', '입주', '입주가능'] },
  { key: 'main_purps', label: '주용도', get: (p) => p.main_purps, syn: ['건축물용도', '용도'] },
  { key: 'ad_desc', label: '매물설명', get: (p) => cut(p.ad_desc, 1000), syn: ['설명', '상세설명', '특징'] },
  // ---- 한방 목록 칸 (12/15 화면) ----
  { key: 'hb_status', label: '상태(정상)', get: () => '정상', syn: [], exact: true },
  { key: 'hb_kind', label: '매물종류(한방식)', get: (p) => hanbangKind(p.unit_purps || p.main_purps), syn: [] },
  { key: 'bjd_nm', label: '법정동', get: (p) => jibunParts(p.jibun_addr).dong, syn: ['법정동행정동', '읍면동'] },
  { key: 'bunji', label: '번지', get: (p) => jibunParts(p.jibun_addr).bunji, syn: ['지번번호', '본번부번'] },
  { key: 'floor_total', label: '층(해당/전체)', get: (p) => floorTotal(p), syn: ['층총층'] },
  { key: 'sale_price', label: '매매가(만원)', get: (p) => (p.deal_type === '매매' ? p.price : 0), syn: [], exact: true },
  { key: 'deposit', label: '보증금(만원)', get: (p) => (p.deal_type && p.deal_type !== '매매' ? p.price : 0), syn: ['현보증금'], exact: true },
  { key: 'rent_or_0', label: '월/연세(만원)', get: (p) => p.monthly_rent ?? 0, syn: ['월세금', '현월세금', '월연세'], exact: true },
  { key: 'ad_feature', label: '매물특징(40자)', get: (p) => cut(String(p.ad_desc || '').split(/\r?\n/)[0], 40), syn: ['주요내용', '한줄특징'] },
  { key: 'ref_memo', label: '원스톱 매물번호(비공개메모 칸)', get: (p) => (p.id ? `원스톱 매물 ${p.id}` : ''), syn: ['비공개메모'] },
];
export const STD_KEYS = STD.map((c) => c.key);

// 한방 목록 칸 순서 그대로 (공개·면적1·면적3·융자금은 중개사가 확인해 채움 → 빈 칸)
export const HANBANG_COLS = Object.freeze([
  ['공개', null], ['상태', 'hb_status'], ['매물종류', 'hb_kind'], ['구분', 'deal_type'], ['면적1', null], ['면적2', 'excl_area'], ['면적3', null],
  ['법정동', 'bjd_nm'], ['번지', 'bunji'], ['건물명', 'bld_nm'], ['동', 'dong_nm'], ['호', 'ho_nm'], ['층', 'floor_total'],
  ['매매가', 'sale_price'], ['보증금', 'deposit'], ['월/연세', 'rent_or_0'], ['융자금', null], ['매물특징', 'ad_feature'], ['매물설명', 'ad_desc'], ['비공개메모', 'ref_memo'],
].map(([header, key]) => Object.freeze({ header, key })));

const norm = (s) => String(s || '').toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '').replace(/[\s·/_\-.:]/g, '').replace(/(만원|㎡|m2|원)$/g, '');

// 엑셀 첫 줄(탭·쉼표 구분) → 칸 이름 목록
export function parseHeaderRow(text) {
  const line = String(text || '').replace(/^﻿/, '').split(/\r?\n/).find((l) => l.trim()) || '';
  const parts = line.includes('\t') ? line.split('\t') : line.split(',');
  return parts.map((x) => x.trim().replace(/^"|"$/g, '')).filter(Boolean).slice(0, 80).map((x) => x.slice(0, 40));
}

// 칸 이름 → 표준 칸 (같은 이름 먼저, 그다음 비슷한 이름). 못 맞추면 null(빈 칸으로 나감)
export function autoMap(headers, program = '') {
  const used = new Set();
  return headers.map((h) => {
    const n = norm(h);
    if (program === '한방') {
      const hb = HANBANG_COLS.find((c) => norm(c.header) === n);
      if (hb) { if (hb.key && !used.has(hb.key)) { used.add(hb.key); return { header: h, key: hb.key }; } if (!hb.key) return { header: h, key: null }; }
    }
    const hit = STD.find((c) => !used.has(c.key) && (norm(c.label) === n || c.syn.some((s) => norm(s) === n)))
      || STD.find((c) => !used.has(c.key) && !c.exact && n.length >= 2 && [c.label, ...c.syn].some((s) => norm(s).length >= 2 && (n.includes(norm(s)) || norm(s).includes(n))));
    if (hit) used.add(hit.key);
    return { header: h, key: hit ? hit.key : null };
  });
}

// 사무소가 고친 짝 검사
export function checkTemplate(b) {
  const errs = [];
  const program = PROGRAMS.includes(b?.program) ? b.program : '기타';
  const cols = Array.isArray(b?.columns) ? b.columns.slice(0, 80) : [];
  if (!cols.length) errs.push('칸 이름을 한 개 이상 넣어 주세요');
  const out = cols.map((c) => ({ header: String(c?.header || '').trim().slice(0, 40), key: STD_KEYS.includes(c?.key) ? c.key : null }))
    .filter((c) => c.header);
  const dup = out.filter((c) => c.key).map((c) => c.key).filter((k, i, a) => a.indexOf(k) !== i);
  if (dup.length) errs.push(`같은 항목이 두 칸에 있어요: ${[...new Set(dup)].map((k) => STD.find((c) => c.key === k).label).join(', ')}`);
  return { errs, t: { program, columns: out } };
}
export const standardTemplate = () => ({ program: RECOMMENDED_PROGRAM, standard: true, columns: HANBANG_COLS.map((c) => ({ ...c })) });

// CSV 한 칸: 엑셀 수식으로 읽히는 값 막기(= + - @ 탭으로 시작하면 ' 붙임), 따옴표 처리
export function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCsv(template, props) {
  const lines = [template.columns.map((c) => csvCell(c.header)).join(',')];
  for (const p of props) {
    lines.push(template.columns.map((c) => csvCell(c.key ? STD.find((x) => x.key === c.key).get(p) : '')).join(','));
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}

// 묶음에 넣을지: 광고 필수 칸이 다 있어야 넣음. 빠지면 다음 묶음으로 (채워지면 그때 들어감)
// 토지: 한방 규격 확인 전 '규격 확인 대기', 확인 뒤 지목·㎡ 면적 없으면 '필수 칸 누락' (스위치와 상관없이 항상)
export function splitReady(props, office, landConfirmed = HANBANG_LAND_SPEC_CONFIRMED) {
  const ready = [];
  const held = [];
  for (const p of props) {
    const lh = landHold(p, landConfirmed);
    if (lh) { held.push({ id: p.id, addr: p.road_addr || p.jibun_addr || '', missing: lh.missing, hold: lh.hold }); continue; }
    const { ok, missing } = checkRequired(adFacts(p, office));
    if (ok) ready.push(p); else held.push({ id: p.id, addr: p.road_addr || p.jibun_addr || '', missing });
  }
  return { ready, held };
}

// 06:00(한국 시각) 묶음 시각인지. 매 15분 cron에서 부름
export function isBatchTime(now = new Date(), hourKst = BATCH_HOUR_KST) {
  const k = new Date(now.getTime() + 9 * 3600e3);
  return k.getUTCHours() === hourKst && k.getUTCMinutes() < 15;
}
export const kstDay = (now = new Date()) => new Date(now.getTime() + 9 * 3600e3).toISOString().slice(0, 10);

// 무료 기간: 승인일부터 N개월 (사무소별 시작·끝을 DB에 저장)
export function freeUntil(fromIso, months = FREE_MONTHS_DEFAULT) {
  const d = new Date(fromIso.replace(' ', 'T') + (fromIso.endsWith('Z') ? '' : 'Z'));
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months);
  if (d.getUTCDate() !== day) d.setUTCDate(0); // 1/31 + 1개월 → 2월 말일
  return d.toISOString().slice(0, 19).replace('T', ' ');
}
