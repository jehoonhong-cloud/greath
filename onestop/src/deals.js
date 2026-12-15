// 국토부 실거래가 (RTMS 11종): 중개사 참고용만.
// 손님 화면·손님 결과 링크·광고 문구·광고 묶음 파일에는 절대 넣지 않음 (사무소 로그인 화면에서만 부름)
import { cached, d1Cache } from './fill.js';
import { jibunParts } from './adlib.js';

const BASE = 'https://apis.data.go.kr/1613000';
const P = (s) => `RTMSDataSvc${s}/getRTMSDataSvc${s}`;
export const RTMS = Object.freeze({
  apt: { 매매: P('AptTradeDev'), 임대: P('AptRent'), 이름: '아파트' },
  rh: { 매매: P('RHTrade'), 임대: P('RHRent'), 이름: '연립·다세대' },
  sh: { 매매: P('SHTrade'), 임대: P('SHRent'), 이름: '단독·다가구' },
  offi: { 매매: P('OffiTrade'), 임대: P('OffiRent'), 이름: '오피스텔' },
  land: { 매매: P('LandTrade'), 이름: '토지' },
  nrg: { 매매: P('NrgTrade'), 이름: '상업업무용' },
  silv: { 매매: P('SilvTrade'), 이름: '아파트 분양권' },
});
export const DEAL_MONTHS = 6;

// 매물 종류(손님 양식 이름이나 대장 용도) → 실거래 묶음
export function rtmsKind(type) {
  const t = String(type || '').replace(/\s+/g, '');
  if (!t) return null;
  if (t.includes('분양권')) return 'silv';
  if (t.includes('오피스텔')) return 'offi';
  if (t.includes('아파트')) return 'apt';
  if (/빌라|연립|다세대/.test(t)) return 'rh';
  if (/단독|다가구/.test(t)) return 'sh';
  if (/토지|대지|임야|^답$|^전$|공장용지|잡종지/.test(t)) return 'land';
  if (/상가|점포|사무|오피스|지식산업|복합|상업|업무|근린|판매|소매|음식|숙박|의료|교육/.test(t)) return 'nrg';
  return null;
}
export function rtmsPath(kind, deal) {
  const k = RTMS[kind];
  if (!k) return null;
  return deal === '매매' ? k.매매 : ['전세', '월세', '단기'].includes(deal) ? k.임대 || null : null;
}
export function recentMonths(now = new Date(), n = DEAL_MONTHS) {
  const k = new Date(now.getTime() + 9 * 3600e3);
  const out = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

// 응답: JSON이든 XML이든 item 목록으로
export function rtmsRows(text) {
  const s = String(text || '').trim();
  if (s.startsWith('{')) {
    const j = JSON.parse(s);
    const code = j?.response?.header?.resultCode;
    if (code && !['00', '000'].includes(code)) throw new Error(j.response.header.resultMsg || '응답 오류');
    const it = j?.response?.body?.items?.item ?? j?.response?.body?.items ?? [];
    return (Array.isArray(it) ? it : it && typeof it === 'object' ? [it] : []);
  }
  const code = (s.match(/<resultCode>\s*([^<]*)<\/resultCode>/) || [])[1];
  if (/<OpenAPI_ServiceResponse>/.test(s) || (code && !['00', '000'].includes(code.trim()))) {
    throw new Error(((s.match(/<(?:resultMsg|returnAuthMsg)>([^<]*)</) || [])[1] || '응답 오류').trim());
  }
  return [...s.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, body]) => {
    const o = {};
    for (const [, tag, v] of body.matchAll(/<([A-Za-z0-9_]+)>([^<]*)<\/\1>/g)) o[tag] = v.trim();
    return o;
  });
}
const man = (v) => {
  const n = parseInt(String(v ?? '').replace(/[,\s]/g, ''), 10);
  return Number.isFinite(n) ? n : null;
};
const numf = (...vs) => {
  for (const v of vs) { const n = parseFloat(String(v ?? '').replace(/,/g, '')); if (Number.isFinite(n) && n > 0) return n; }
  return null;
};
const pad = (v) => String(v ?? '').padStart(2, '0');
export function normDeal(it) {
  return {
    ymd: it.dealYear ? `${it.dealYear}.${pad(it.dealMonth)}.${pad(it.dealDay)}` : '',
    dong: (it.umdNm || '').trim(),
    name: (it.aptNm || it.offiNm || it.mhouseNm || '').trim() || null,
    area: numf(it.excluUseAr, it.buildingAr, it.totalFloorAr, it.dealArea),
    floor: it.floor ? String(it.floor).trim() : null,
    price: man(it.dealAmount),
    deposit: man(it.deposit),
    monthly: man(it.monthlyRent),
    use: (it.buildingUse || it.houseType || it.jimok || '').trim() || null,
    build_year: it.buildYear ? String(it.buildYear) : null,
    cancelled: !!String(it.cdealType || '').trim(),
  };
}
const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const nk = (s) => String(s || '').replace(/[\s()·\-]/g, '').replace(/(아파트|오피스텔|빌라)$/, '');
// 같은 법정동만, 해제된 거래 빼고, 최근 순. 같은 단지·건물 이름이면 표시
export function pickDeals(rows, { dong, name, deal }) {
  const want = nk(name);
  const list = rows.map(normDeal)
    .filter((d) => !d.cancelled && (!dong || d.dong === dong))
    .filter((d) => (deal === '월세' ? d.monthly > 0 : deal === '전세' ? !d.monthly : true))
    .map((d) => ({ ...d, same: !!(want && d.name && nk(d.name) === want) }))
    .sort((a, b) => (a.ymd < b.ymd ? 1 : a.ymd > b.ymd ? -1 : 0));
  const amount = (d) => (deal === '매매' ? d.price : d.deposit);
  const per = list.filter((d) => d.area && amount(d)).map((d) => Math.round(amount(d) / d.area * 10) / 10);
  const same = list.filter((d) => d.same);
  return {
    count: list.length,
    same_count: same.length,
    median_per_m2: per.length ? median(per.map((x) => x * 10)) / 10 : null, // 만원/㎡
    items: [...same.slice(0, 10), ...list.filter((d) => !d.same)].slice(0, 20),
  };
}

async function rtmsCall(env, fetcher, path, lawd, ymd) {
  const k = env.DATA_GO_KR_BLDG_KEY || '';
  if (!k) throw new Error('키 없음');
  const q = new URLSearchParams({ LAWD_CD: lawd, DEAL_YMD: ymd, numOfRows: '1000', pageNo: '1' });
  const r = await fetcher(`${BASE}/${path}?serviceKey=${k.includes('%') ? k : encodeURIComponent(k)}&${q}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return rtmsRows(await r.text());
}

// 매물 한 건의 근처 실거래 (사무소 화면 전용)
export async function dealsForProperty(env, prop, { fetcher = fetch, cache = d1Cache(env), now = new Date() } = {}) {
  const kind = rtmsKind(prop.unit_purps || prop.main_purps);
  const deal = prop.deal_type || '매매';
  const path = rtmsPath(kind, deal);
  const lawd = String(prop.pnu || '').slice(0, 5);
  const { dong } = jibunParts(prop.jibun_addr);
  const base = { kind: kind ? RTMS[kind].이름 : null, deal, months: DEAL_MONTHS, dong: dong || null,
    note: `국토부 실거래가 신고 자료(최근 ${DEAL_MONTHS}개월, 같은 법정동, 해제 거래 제외)예요. 사무소 참고용이고 손님 화면·광고에는 안 나가요.` };
  if (!path) return { ...base, unsupported: true, reason: kind ? `${RTMS[kind].이름}은 ${deal} 실거래 자료가 없어요` : '이 종류는 실거래 자료를 고를 수 없어요' };
  if (!/^\d{5}$/.test(lawd)) return { ...base, unsupported: true, reason: '주소 코드가 없어 조회할 수 없어요. 주소를 다시 찾아 저장해 주세요' };
  const rows = [];
  let failed = 0;
  for (const ym of recentMonths(now)) {
    try { rows.push(...(await cached(env, cache, ['rtms', path, lawd, ym], () => rtmsCall(env, fetcher, path, lawd, ym)))); }
    catch { failed++; }
  }
  if (failed === DEAL_MONTHS) return { ...base, unsupported: true, reason: '지금은 실거래가 조회가 안 돼요. 잠시 뒤 다시 해 주세요' };
  return { ...base, failed_months: failed, ...pickDeals(rows, { dong, name: prop.bld_nm, deal }) };
}

// 시험용 가짜 응답 (FILL_MODE=mock)
export function mockRtmsFetcher() {
  const xml = (items) => `<?xml version="1.0" encoding="UTF-8"?><response><header><resultCode>000</resultCode><resultMsg>OK</resultMsg></header><body><items>${
    items.map((o) => `<item>${Object.entries(o).map(([k, v]) => `<${k}>${v}</${k}>`).join('')}</item>`).join('')}</items></body></response>`;
  return async (url) => {
    const u = new URL(url);
    const ym = u.searchParams.get('DEAL_YMD');
    const y = ym.slice(0, 4), m = String(Number(ym.slice(4)));
    let items = [];
    if (url.includes('AptTradeDev')) {
      items = [
        { aptNm: '시험타워', umdNm: '마곡동', excluUseAr: '84.97', floor: '7', dealAmount: '90,000', dealYear: y, dealMonth: m, dealDay: '3', buildYear: '2015', cdealType: '' },
        { aptNm: '옆단지', umdNm: '마곡동', excluUseAr: '59.9', floor: '3', dealAmount: '70,000', dealYear: y, dealMonth: m, dealDay: '9', buildYear: '2016', cdealType: '' },
        { aptNm: '시험타워', umdNm: '마곡동', excluUseAr: '84.97', floor: '9', dealAmount: '1', dealYear: y, dealMonth: m, dealDay: '5', cdealType: 'O' },
        { aptNm: '남의동네', umdNm: '가양동', excluUseAr: '84', floor: '2', dealAmount: '60,000', dealYear: y, dealMonth: m, dealDay: '1', cdealType: '' },
      ];
    } else if (url.includes('NrgTrade')) {
      items = [{ umdNm: '마곡동', buildingUse: '제2종근린생활', buildingAr: '44.16', floor: '1', dealAmount: '50,000', dealYear: y, dealMonth: m, dealDay: '2', cdealType: '' }];
    }
    const t = xml(items);
    return { ok: true, status: 200, text: async () => t };
  };
}
