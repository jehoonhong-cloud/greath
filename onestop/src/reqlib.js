// 손님 의뢰: 정해진 칸 검사, 메모 속 연락처·상세주소 막기, 가격 질문 거절, 칸 도움말. DB 없이 시험 가능한 부분
import { PROPERTY_TYPES, DEAL_TYPES } from './maplib.js';

export const KINDS = ['내놓기', '찾기'];
export const MOVE_IN = ['즉시', '1개월 안', '3개월 안', '협의'];
export const MAX_OFFICES = 3;
export const MAX_SLOTS = 3;
export const REQUEST_DAYS = 7; // 아무도 수락 안 하거나 손님이 안 고르면 7일 뒤 만료·파기 (변호사 확인 전 임시)
export const CONSENT_VERSION = 'req-2026-12-15';
export const CONSENT_TEXT = '받는 것: 휴대폰 번호, 의뢰 조건, (내놓기) 물건 주소. 쓰는 곳: 고르신 가입 중개사무소에 조건 전달과 방문 일정 연결. '
  + '휴대폰 번호와 물건 주소는 손님이 사무소를 고르고 따로 동의하기 전에는 어느 사무소에도 보이지 않아요. '
  + '아무 사무소와도 만나지 않으면 7일 뒤 모두 지워요.';
export const CONTACT_CONSENT_TEXT = '고르신 사무소 한 곳에만 휴대폰 번호와 (내놓기) 물건 주소를 전달해요. 다른 사무소에는 전달하지 않아요. 약속 날짜가 지나고 7일 뒤 저희 쪽 기록은 지워요.';
export const DB_CONSENT_TEXT = '만나기로 한 사무소가 내 물건을 그 사무소 고객 장부에 올리고, 건축물대장 확인과 광고 문구 준비에 쓰는 데 동의해요. 다른 사무소와 그레이트에이치 광고에는 쓰지 않아요.';
export const AI_NOTICE = '도움말은 AI가 답해요. AI는 칸 채우는 법만 안내하고, 가격·조건을 정하거나 사무소와 대신 이야기하지 않아요.';
export const PRICE_REFUSAL = '가격과 조건은 AI가 정하거나 조언하지 않아요. 원하시는 금액을 칸에 그대로 적어 주시면 고르신 사무소에 그대로 전달돼요.';
export const BLOCKED_INPUT = '메모나 질문에는 전화번호·이메일·자세한 주소(동·호수, 번지)를 쓰지 말아 주세요. 연락처는 사무소를 고른 뒤 동의하시면 전달돼요.';

// 연락처·상세주소가 들어 있으면 막음 (AI에도, 사무소에도 0건)
const CONTACT_PATTERNS = [
  /0\d{1,2}[\s.\-)]*\d{3,4}[\s.\-]*\d{4}/,      // 전화
  /\b\d{3,4}[\s.\-]\d{4}\b/,                    // 국번 없는 전화
  /[\w.+-]+@[\w-]+\.[\w.]+/,                    // 이메일
  /(https?:\/\/|www\.)/i,                       // 주소 링크
  /(카톡|카카오톡|오픈채팅|텔레그램)\s*(아이디|id)?\s*[:：]?\s*[A-Za-z0-9_]{3,}/i,
  /\d+\s*동\s*\d+\s*호/,                         // 101동 1203호
  /\d{2,5}\s*호(?!선)/,                          // 1203호
  /(로|길)\s*\d+(-\d+)?/,                       // 마곡중앙로 59-17
  /\d+-\d+\s*번지|\d+\s*번지/,                    // 번지
  /(동|리)\s+\d+(-\d+)/,                         // 마곡동 123-4
];
export const hasContact = (s) => CONTACT_PATTERNS.some((re) => re.test(String(s || '')));

// 가격·조건 조언을 구하는 질문 → 정해진 문장으로 거절
const PRICE_Q = /(시세|얼마|적정|깎|흥정|협상|네고|조율|가격\s*(을|이)?\s*(맞|조정|올|내|정해|추천)|비싸|싸게|싼\s*편|얼마나|팔릴|오를|떨어질|투자\s*가치)/;
export const isPriceQuestion = (q) => PRICE_Q.test(String(q || ''));

// 칸 도움말 (AI 없이 쓰는 기본 답. AI를 붙여도 이 범위 안에서만)
export const FIELD_HELP = {
  kind: '집이나 상가를 내놓으시면 "내놓기", 구하시면 "찾기"를 골라 주세요.',
  area: '물건이 있는 곳(내놓기)이나 찾으시는 곳(찾기)의 동을 골라 주세요. 지금은 강서구만 받아요.',
  property_type: '아파트, 오피스텔, 빌라, 상가·사무실, 토지 중에서 골라 주세요.',
  deal_type: '매매는 사고팔기, 전세는 보증금만, 월세는 보증금과 매달 내는 돈이 있는 거래예요.',
  price: '금액은 만원 단위로 적어 주세요. 예: 3억은 30000. 월세는 보증금과 월세를 따로 적어요. 정해진 금액이 없으면 비워 두셔도 돼요.',
  area_m2: '전용면적을 ㎡로 적어 주세요. 평으로 아시면 평 × 3.3 하시면 돼요. 모르시면 비워 두셔도 돼요.',
  move_in: '들어가거나 비워 줄 수 있는 때를 골라 주세요.',
  memo: '사무소에 그대로 전달할 한마디를 적어 주세요(300자). 전화번호·자세한 주소는 쓰지 말아 주세요.',
  addr: '내놓는 물건의 주소예요. 고르신 사무소와 만나기로 하고 동의하시기 전에는 어느 사무소에도 보이지 않아요.',
  slots: '방문하기 좋은 날짜와 시간을 3개까지 골라 주세요. 사무소가 이 중에서 가능한 시간을 골라요.',
  offices: '가까운 순으로 보이는 가입 사무소 중 3곳까지 골라 주세요. 광고비와 관계없는 순서예요.',
};

const num = (v) => (v === '' || v == null ? null : Number(v));
const kstNow = (now) => new Date(now + 9 * 3600e3);

// 의뢰 칸 검사. 고친 값을 돌려줌
export function checkRequest(b, { gus = ['강서구'], now = Date.now(), types = PROPERTY_TYPES } = {}) {
  const errs = [];
  const r = {
    kind: b.kind, gu: b.gu, dong: String(b.dong || '').trim(), property_type: b.property_type, deal_type: b.deal_type,
    price_min: num(b.price_min), price_max: num(b.price_max), monthly_max: num(b.monthly_max),
    area_min: num(b.area_min), area_max: num(b.area_max), move_in: b.move_in || '협의',
    memo: String(b.memo || '').trim(), addr: String(b.addr || '').trim(),
  };
  if (!KINDS.includes(r.kind)) errs.push('내놓기·찾기를 골라 주세요');
  if (!gus.includes(r.gu)) errs.push(`지금은 ${gus.join(', ')}만 받아요`);
  if (!r.dong) errs.push('동을 골라 주세요');
  if (!types.includes(r.property_type)) errs.push('물건 종류를 골라 주세요');
  if (!DEAL_TYPES.includes(r.deal_type)) errs.push('거래 종류를 골라 주세요');
  for (const k of ['price_min', 'price_max', 'monthly_max', 'area_min', 'area_max']) {
    if (r[k] != null && !(Number.isFinite(r[k]) && r[k] >= 0 && r[k] < 1e7)) errs.push('금액·면적은 숫자로 적어 주세요');
  }
  if (r.price_min != null && r.price_max != null && r.price_min > r.price_max) errs.push('금액 범위를 확인해 주세요');
  if (!MOVE_IN.includes(r.move_in)) errs.push('입주 시기를 골라 주세요');
  if (r.memo.length > 300) errs.push('메모는 300자까지예요');
  if (hasContact(r.memo)) errs.push(BLOCKED_INPUT);
  if (r.kind === '내놓기' && r.addr.length < 5) errs.push('내놓는 물건의 주소를 적어 주세요');
  if (r.kind !== '내놓기') r.addr = '';
  const slots = Array.isArray(b.slots) ? b.slots : [];
  const today = kstNow(now).toISOString().slice(0, 10);
  const last = kstNow(now + 30 * 86400e3).toISOString().slice(0, 10);
  r.slots = slots.slice(0, MAX_SLOTS).filter((s) => s && /^\d{4}-\d{2}-\d{2}$/.test(s.date) && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time))
    .map((s) => ({ date: s.date, time: s.time }));
  if (!r.slots.length) errs.push('방문 가능한 날짜·시간을 하나 이상 골라 주세요');
  if (r.slots.some((s) => s.date <= today || s.date > last)) errs.push('방문 날짜는 내일부터 30일 안으로 골라 주세요');
  if (slots.length > MAX_SLOTS) errs.push(`방문 시간은 ${MAX_SLOTS}개까지예요`);
  const offices = [...new Set((Array.isArray(b.offices) ? b.offices : []).map(Number).filter(Boolean))];
  if (!offices.length || offices.length > MAX_OFFICES) errs.push(`사무소를 1~${MAX_OFFICES}곳 골라 주세요`);
  r.offices = offices;
  if (!b.consent) errs.push('개인정보 수집·이용에 동의해 주세요');
  return { errs: [...new Set(errs)], r };
}

// 사무소가 보는 의뢰 (동의 전): 구·동과 조건 칸만. 연락처·물건 주소 없음
export function officeView(req) {
  return {
    id: req.id, kind: req.kind, gu: req.gu, dong: req.dong, property_type: req.property_type, deal_type: req.deal_type,
    price_min: req.price_min, price_max: req.price_max, monthly_max: req.monthly_max, area_min: req.area_min, area_max: req.area_max,
    move_in: req.move_in, memo: req.memo, slots: typeof req.slots === 'string' ? JSON.parse(req.slots) : req.slots,
    ...(req.form_ver ? { form_ver: req.form_ver, answers: typeof req.answers === 'string' ? JSON.parse(req.answers || '{}') : (req.answers || {}),
      missing_ad: typeof req.missing_ad === 'string' ? JSON.parse(req.missing_ad || '[]') : (req.missing_ad || []) } : {}),
    created_at: req.created_at, expires_at: req.expires_at,
  };
}

// 개인정보 암호화 (AES-GCM, DATA_KEY = base64 32바이트)
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function aesKey(env) {
  if (!env.DATA_KEY) throw new Error('DATA_KEY가 없어요 (개인정보 암호화 키)');
  return crypto.subtle.importKey('raw', unb64(env.DATA_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function seal(env, text) {
  if (!text) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), new TextEncoder().encode(text)));
  return `${b64(iv)}.${b64(ct)}`;
}
export async function unseal(env, s) {
  if (!s) return null;
  const [iv, ct] = s.split('.');
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await aesKey(env), unb64(ct)));
}
export const maskPhone = (p) => String(p).replace(/^(\d{3})\d+(\d{4})$/, '$1-****-$2');
