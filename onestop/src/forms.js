// 2단계: 물건 종류별 상담 양식 (칸 사전 → 기본 양식 판 → 사무소 덮어쓰기 판). DB 없이 시험 가능한 부분
// 근거: 공인중개사법 시행령 17조의2 ② 인터넷 표시·광고 명시사항(ad), 중개대상물 확인·설명서 Ⅰ주거 Ⅱ비주거 Ⅲ토지 구분
import { hasContact, BLOCKED_INPUT } from './reqlib.js';
import { landAnswersToCols } from './landlib.js';

export const FORMS_GROUPS = {
  주거: ['아파트', '오피스텔(주거)', '빌라', '단독·다가구'],
  비주거: ['상가 점포', '사무실', '지식산업센터', '오피스텔(업무)'],
  건물: ['상가 건물', '복합 건물', '다가구 건물'],
  토지: ['토지'],
};
export const REQ_TYPES = Object.values(FORMS_GROUPS).flat();
export const groupOf = (type) => Object.keys(FORMS_GROUPS).find((g) => FORMS_GROUPS[g].includes(type)) || null;
export const LAND_CATEGORIES = ['대', '전', '답', '임야', '공장용지', '잡종지', '기타'];
const DIRS = ['남', '남동', '남서', '동', '서', '북', '북동', '북서'];
const YN = ['예', '아니요', '모름'];

// 지도·1단계 종류(PROPERTY_TYPES)로 묶을 때
export const COARSE = {
  아파트: '아파트', '오피스텔(주거)': '오피스텔', '오피스텔(업무)': '오피스텔', 빌라: '빌라', '단독·다가구': '빌라',
  '상가 점포': '상가·사무실', 사무실: '상가·사무실', 지식산업센터: '상가·사무실', '상가 건물': '상가·사무실', '복합 건물': '상가·사무실', '다가구 건물': '빌라',
  토지: '토지',
};

// 칸 사전. type: num | text | choice | yn. src: bldg(건축물대장) | land(토지특성) | user
// ad: 내놓기 광고 필수(숨길 수 없음). intake: 접수 필수(비면 접수 안 됨). private: 주소를 알 수 있는 값(암호화 저장)
export const FIELDS = {
  // ---- 내놓기 ----
  bld_nm:      { label: '단지·건물 이름', type: 'text', src: 'bldg', private: true },
  floor:       { label: '해당 층', type: 'text', ad: true, help: '예: 5, 지하1, 1~2' },
  total_floor: { label: '총 층수(지상)', type: 'num', unit: '층', src: 'bldg', ad: true },
  use_apr_day: { label: '사용승인일', type: 'text', src: 'bldg', ad: true, help: '대장 기준. 모르시면 비워 두세요' },
  rooms:       { label: '방 수', type: 'num', unit: '개', ad: true },
  baths:       { label: '욕실 수', type: 'num', unit: '개', ad: true },
  toilet:      { label: '화장실', type: 'choice', options: ['내부', '공용', '없음'] },
  direction:   { label: '방향', type: 'choice', options: DIRS, ad: true, help: '거실(주된 공간) 기준' },
  parking:     { label: '주차 대수', type: 'num', unit: '대', src: 'bldg', ad: true },
  maint_fee:   { label: '관리비(월)', type: 'num', unit: '만원', ad: true, help: '없으면 0' },
  maint_incl:  { label: '관리비에 들어가는 것', type: 'text', help: '예: 수도, 인터넷' },
  elevator:    { label: '엘리베이터', type: 'yn', src: 'bldg' },
  pets:        { label: '반려동물', type: 'choice', options: ['가능', '불가', '협의'] },
  options:     { label: '옵션', type: 'text', help: '예: 에어컨, 냉장고, 세탁기' },
  loan_ok:     { label: '전세자금대출 가능', type: 'yn' },
  tenant:      { label: '지금 세입자 있음', type: 'yn' },
  plat_area:   { label: '대지 면적', type: 'num', unit: '㎡', src: 'bldg' },
  tot_area:    { label: '연면적', type: 'num', unit: '㎡', src: 'bldg' },
  ugrnd_floor: { label: '지하 층수', type: 'num', unit: '층', src: 'bldg' },
  main_purps:  { label: '주용도', type: 'text', src: 'bldg' },
  households:  { label: '가구 수', type: 'num', unit: '가구', src: 'bldg' },
  cur_biz:     { label: '지금 업종', type: 'text' },
  premium:     { label: '권리금', type: 'choice', options: ['있음', '없음', '협의'] },
  biz_limit:   { label: '업종 제한', type: 'text', help: '관리규약 등으로 안 되는 업종' },
  power_kw:    { label: '전기 용량', type: 'num', unit: 'kW' },
  ceiling_m:   { label: '층고', type: 'num', unit: 'm' },
  kic_biz:     { label: '입주 가능 업종', type: 'text', help: '지식산업센터 입주 자격' },
  freight_elev:{ label: '화물 엘리베이터', type: 'yn' },
  rent_status: { label: '임대 현황', type: 'text', help: '공실 수 등. 금액은 사무소와 상담 때' },
  zoning:      { label: '용도지역', type: 'text', src: 'land' },
  jimok:       { label: '지목', type: 'choice', options: LAND_CATEGORIES, src: 'land', ad: true },
  land_area:   { label: '토지 면적', type: 'num', unit: '㎡', src: 'land', ad: true },
  road:        { label: '도로 접함', type: 'text', src: 'land', help: '예: 6m 도로에 접함' },
  factory_ok:  { label: '공장 등록 가능', type: 'yn' },
  // ---- 찾기 ----
  want_floor:  { label: '원하는 층', type: 'choice', options: ['상관없음', '1층', '저층', '중층', '고층'] },
  min_rooms:   { label: '방 최소', type: 'num', unit: '개' },
  min_baths:   { label: '욕실 최소', type: 'num', unit: '개' },
  want_dir:    { label: '원하는 방향', type: 'choice', options: ['상관없음', ...DIRS] },
  need_parking:{ label: '주차 필요', type: 'yn' },
  max_maint:   { label: '관리비 상한(월)', type: 'num', unit: '만원' },
  max_age:     { label: '지은 지 몇 년까지', type: 'num', unit: '년' },
  need_loan:   { label: '전세자금대출 필요', type: 'yn' },
  need_pets:   { label: '반려동물 있음', type: 'yn' },
  need_elev:   { label: '엘리베이터 필요', type: 'yn' },
  biz:         { label: '하려는 업종', type: 'text' },
  max_premium: { label: '권리금 상한', type: 'num', unit: '만원' },
  want_toilet: { label: '내부 화장실 필요', type: 'yn' },
  want_jimok:  { label: '원하는 지목', type: 'choice', options: ['상관없음', ...LAND_CATEGORIES] },
  use_plan:    { label: '쓰려는 용도', type: 'choice', options: ['건축', '농사', '공장·창고', '주차·야적', '기타'] },
  need_road:   { label: '도로 접한 땅만', type: 'yn' },
};
for (const k of Object.keys(FIELDS)) FIELDS[k].src = FIELDS[k].src || 'user';
for (const o of Object.values(FIELDS)) Object.freeze(o);
Object.freeze(FIELDS);

const PRIVATE_KEYS = Object.keys(FIELDS).filter((k) => FIELDS[k].private);

// 기본 양식 판. 발행한 판은 고치지 않고 새 판을 더함 (예전 의뢰는 그 판으로 다시 보여 줌)
// [묶음][내놓기|찾기] = 칸 순서. 종류별 예외는 only
export const BASE_FORMS = Object.freeze({
  1: Object.freeze({
    주거: {
      내놓기: ['bld_nm', 'floor', 'total_floor', 'rooms', 'baths', 'direction', 'use_apr_day', 'parking', 'maint_fee', 'maint_incl', 'elevator', 'options', 'pets', 'loan_ok', 'tenant', 'plat_area', 'households'],
      찾기: ['min_rooms', 'min_baths', 'want_floor', 'want_dir', 'need_parking', 'need_elev', 'max_maint', 'max_age', 'need_loan', 'need_pets'],
    },
    비주거: {
      내놓기: ['bld_nm', 'floor', 'total_floor', 'direction', 'use_apr_day', 'parking', 'maint_fee', 'toilet', 'elevator', 'cur_biz', 'premium', 'biz_limit', 'power_kw', 'ceiling_m', 'kic_biz', 'freight_elev', 'tenant'],
      찾기: ['biz', 'want_floor', 'want_toilet', 'need_parking', 'max_maint', 'max_premium', 'need_elev'],
    },
    건물: {
      내놓기: ['bld_nm', 'main_purps', 'total_floor', 'ugrnd_floor', 'plat_area', 'tot_area', 'use_apr_day', 'direction', 'parking', 'elevator', 'households', 'rent_status', 'zoning', 'maint_fee', 'rooms', 'baths'],
      찾기: ['biz', 'max_age', 'need_parking', 'need_elev'],
    },
    토지: {
      내놓기: ['jimok', 'land_area', 'zoning', 'road', 'factory_ok'],
      찾기: ['use_plan', 'want_jimok', 'need_road'],
    },
    // 종류별: 이 종류에만 쓰는 칸 / 빼는 칸 / 접수 필수
    only: {
      'plat_area': ['단독·다가구', '상가 건물', '복합 건물', '다가구 건물'],
      'households': ['단독·다가구', '다가구 건물'],
      'premium': ['상가 점포'], 'cur_biz': ['상가 점포', '사무실', '지식산업센터'], 'biz_limit': ['상가 점포'],
      'kic_biz': ['지식산업센터'], 'freight_elev': ['지식산업센터'], 'power_kw': ['상가 점포', '지식산업센터'], 'ceiling_m': ['지식산업센터', '상가 점포'],
      'max_premium': ['상가 점포'], 'loan_ok': ['아파트', '오피스텔(주거)', '빌라', '단독·다가구'],
      'need_loan': ['아파트', '오피스텔(주거)', '빌라', '단독·다가구'],
    },
    intake: { 찾기: { '상가 점포': ['biz'], 지식산업센터: ['biz'], 토지: ['use_plan'] } },
    // 건물 통째는 상가·사무 위주면 방·욕실이 없을 수 있어 광고 필수에서 뺌(다가구 건물은 필수)
    ad_off: { 'rooms': ['상가 건물', '복합 건물'], 'baths': ['상가 건물', '복합 건물'], 'direction': [] },
  }),
});
const deepFreeze = (o) => { Object.values(o).forEach((v) => v && typeof v === 'object' && deepFreeze(v)); return Object.freeze(o); };
deepFreeze(BASE_FORMS);
export const BASE_VERSION = Math.max(...Object.keys(BASE_FORMS).map(Number));

// 연락처·주민번호·상세주소를 묻는 사무소 질문은 저장 안 함
const BANNED_Q = /(전화|휴대폰|핸드폰|연락처|번호를?\s*(남|적)|이메일|메일|카톡|카카오|주민|생년월일|신분증|계좌|주소|동\s*호|호수|번지|집\s*위치)/;
export const isBannedQuestion = (label) => BANNED_Q.test(String(label || ''));
export const MAX_EXTRA_PER_OFFICE = 5;
export const MAX_EXTRA_TOTAL = 8;
const EXTRA_TYPES = ['text', 'choice', 'num', 'yn'];

// 사무소 덮어쓰기 검사: {hide:[칸], require:[칸], extra:[{id,label,type,options}]}. 고친 값과 오류를 돌려줌
export function checkOverride(o, { version = BASE_VERSION } = {}) {
  const errs = [];
  const base = BASE_FORMS[version];
  const all = new Set();
  for (const g of Object.keys(FORMS_GROUPS)) for (const k of ['내놓기', '찾기']) base[g][k].forEach((f) => all.add(f));
  const hide = [...new Set((o?.hide || []).filter((k) => all.has(k)))];
  const adHidden = hide.filter((k) => FIELDS[k].ad);
  if (adHidden.length) errs.push(`광고에 꼭 들어가는 칸은 숨길 수 없어요: ${adHidden.map((k) => FIELDS[k].label).join(', ')}`);
  const require = [...new Set((o?.require || []).filter((k) => all.has(k) && !hide.includes(k)))];
  const extra = [];
  const rawExtra = Array.isArray(o?.extra) ? o.extra : [];
  if (rawExtra.length > MAX_EXTRA_PER_OFFICE) errs.push(`추가 질문은 ${MAX_EXTRA_PER_OFFICE}개까지예요`);
  rawExtra.slice(0, MAX_EXTRA_PER_OFFICE).forEach((q, i) => {
    const label = String(q?.label || '').trim().slice(0, 60);
    if (!label) return;
    if (isBannedQuestion(label) || hasContact(label)) { errs.push(`연락처·주민번호·상세주소는 물을 수 없어요: "${label}"`); return; }
    const type = EXTRA_TYPES.includes(q.type) ? q.type : 'text';
    const options = type === 'choice' ? [...new Set((q.options || []).map((x) => String(x).trim().slice(0, 20)).filter(Boolean))].slice(0, 8) : undefined;
    if (type === 'choice' && (!options || options.length < 2)) { errs.push(`고르기 질문은 보기가 2개 이상 필요해요: "${label}"`); return; }
    const kinds = (q.kinds || ['내놓기', '찾기']).filter((k) => k === '내놓기' || k === '찾기');
    const types = (q.types || []).filter((t) => REQ_TYPES.includes(t));
    extra.push({ id: `x${i + 1}`, label, type, ...(options ? { options } : {}), kinds: kinds.length ? kinds : ['내놓기', '찾기'], types });
  });
  return { errs: [...new Set(errs)], o: { version, hide: adHidden.length ? hide.filter((k) => !FIELDS[k].ad) : hide, require, extra } };
}

const fieldOut = (k, extraProps = {}) => {
  const f = FIELDS[k];
  return { key: k, label: f.label, type: f.type, unit: f.unit, options: f.options, help: f.help, src: f.src, ...extraProps };
};

// 기본 양식 + (선택) 고른 사무소들의 덮어쓰기 → 손님에게 보여 줄 양식
// overrides: [{office_id, version(사무소 판), o:{hide,require,extra}}]
export function buildForm(kind, type, { version = BASE_VERSION, overrides = [] } = {}) {
  const base = BASE_FORMS[version];
  const g = groupOf(type);
  if (!base || !g || !base[g][kind]) return null;
  const keys = base[g][kind].filter((k) => !base.only[k] || base.only[k].includes(type));
  const intake = new Set((base.intake[kind] || {})[type] || []);
  const adReq = (k) => kind === '내놓기' && FIELDS[k].ad && !(base.ad_off[k] || []).includes(type);
  // 여러 사무소가 고르면: 모든 사무소가 숨긴 칸만 숨김, 한 곳이라도 필수면 '필수 표시'(접수는 막지 않음)
  const hiddenByAll = keys.filter((k) => overrides.length && overrides.every((ov) => (ov.o?.hide || []).includes(k)));
  const officeReq = new Set(overrides.flatMap((ov) => ov.o?.require || []));
  const fields = keys.filter((k) => !hiddenByAll.includes(k) || adReq(k)).map((k) => fieldOut(k, {
    ad: adReq(k), intake: intake.has(k), office_required: officeReq.has(k),
  }));
  // 추가 질문 합치기: 사무소당 5개, 손님당 8개. 넘치면 사무소별로 번갈아 하나씩(고르게)
  const per = overrides.map((ov) => ({
    office_id: ov.office_id, version: ov.version,
    qs: (ov.o?.extra || []).filter((q) => q.kinds.includes(kind) && (!q.types.length || q.types.includes(type))).slice(0, MAX_EXTRA_PER_OFFICE),
  }));
  const extra = [];
  const skipped = [];
  for (let round = 0; round < MAX_EXTRA_PER_OFFICE; round++) {
    for (const p of per) {
      const q = p.qs[round];
      if (!q) continue;
      if (extra.length < MAX_EXTRA_TOTAL) extra.push({ key: `o${p.office_id}.${q.id}`, office_id: p.office_id, label: q.label, type: q.type, options: q.options });
      else skipped.push({ office_id: p.office_id, label: q.label });
    }
  }
  return {
    kind, type, group: g, base_version: version,
    office_versions: Object.fromEntries(overrides.map((ov) => [ov.office_id, ov.version])),
    fields, extra, skipped,
  };
}

function cleanValue(f, v) {
  if (v === undefined || v === null || v === '') return { v: null };
  if (f.type === 'num') {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 1e7) return { err: `${f.label}은 숫자로 적어 주세요` };
    return { v: n };
  }
  if (f.type === 'choice') return f.options.includes(String(v)) ? { v: String(v) } : { err: `${f.label}을 골라 주세요` };
  if (f.type === 'yn') return YN.includes(String(v)) ? { v: String(v) } : { err: `${f.label}을 골라 주세요` };
  const s = String(v).trim().slice(0, 60);
  if (hasContact(s)) return { err: BLOCKED_INPUT };
  return { v: s };
}

// 손님 답 검사. answers = {칸: 값 또는 {v, src}}, extra = {'o3.x1': 값}
// 돌려줌: open(사무소에 보이는 값), priv(암호화할 값), extra(사무소별), missing_ad(광고 필수 빈 칸), errs
export function checkAnswers(form, answers = {}, extraAns = {}) {
  const errs = [];
  const open = {};
  const priv = {};
  const missing_ad = [];
  for (const f of form.fields) {
    const raw = answers[f.key];
    const given = raw && typeof raw === 'object' ? raw.v : raw;
    const src = raw && typeof raw === 'object' && ['bldg', 'land', 'apt'].includes(raw.src) ? raw.src : 'user';
    const c = cleanValue(FIELDS[f.key], given);
    if (c.err) { errs.push(c.err); continue; }
    if (c.v === null) {
      if (f.intake) errs.push(`${f.label}을 적어 주세요`);
      if (f.ad) missing_ad.push(f.key);
      continue;
    }
    (FIELDS[f.key].private ? priv : open)[f.key] = { v: c.v, src };
  }
  const extra = {};
  for (const q of form.extra) {
    const c = cleanValue({ label: q.label, type: q.type, options: q.options }, extraAns[q.key]);
    if (c.err) { errs.push(c.err); continue; }
    if (c.v === null) continue;
    (extra[q.office_id] = extra[q.office_id] || {})[q.key] = { label: q.label, v: c.v };
  }
  return { errs: [...new Set(errs)], open, priv, extra, missing_ad };
}

// 저장된 답을 그 의뢰가 쓴 판으로 다시 보여 줌 (판이 바뀌어도 깨지지 않음)
export function renderAnswers(kind, type, version, open = {}) {
  const form = buildForm(kind, type, { version });
  if (!form) return [];
  return form.fields.filter((f) => open[f.key]).map((f) => ({
    key: f.key, label: f.label, value: open[f.key].v, unit: f.unit || '', src: open[f.key].src,
  })).concat(Object.keys(open).filter((k) => !form.fields.some((f) => f.key === k) && FIELDS[k])
    .map((k) => ({ key: k, label: FIELDS[k].label, value: open[k].v, unit: FIELDS[k].unit || '', src: open[k].src })));
}

// 원스톱 매물 칸으로 옮기기 (사무소가 가져올 때)
export function answersToProperty(open = {}, priv = {}) {
  const v = (k) => (open[k] ? open[k].v : priv[k] ? priv[k].v : null);
  const out = {
    floor: v('floor'), rooms: v('rooms'), baths: v('baths'), direction: v('direction'),
    maintenance_fee: v('maint_fee'), parking_cnt: v('parking'), grnd_flr_cnt: v('total_floor'), use_apr_day: v('use_apr_day'),
    bld_nm: v('bld_nm'), main_purps: v('main_purps'), tot_area: v('tot_area'), ugrnd_flr_cnt: v('ugrnd_floor'),
    hhld_cnt: v('households'),
  };
  Object.assign(out, landAnswersToCols(v)); // 토지 칸 (0002): 법정 지목·㎡ 숫자만, 아니면 빈칸
  return Object.fromEntries(Object.entries(out).filter(([, x]) => x !== null && x !== undefined));
}

export const PRIVATE_FIELD_KEYS = PRIVATE_KEYS;
