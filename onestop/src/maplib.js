// 중개사 지도: 공공데이터 정리, 좌표 변환, 후기 집계, 광고 표시 규칙

export const SEOUL_URL = 'http://openapi.seoul.go.kr:8088';
export const JUSO_COORD_URL = 'https://business.juso.go.kr/addrlink/addrCoordApi.do';

export const PROPERTY_TYPES = ['아파트', '오피스텔', '빌라', '상가·사무실', '토지'];
export const DEAL_TYPES = ['매매', '전세', '월세'];
export const MAX_SELF_TAGS = 3;
export const MAX_AD_SLOTS = 2;
// 광고 자리에 쓰면 안 되는 말 (순위·인증 오해)
export const BANNED_AD_WORDS = ['1위', '추천', '인증', '최고', '보장', '공식'];

// 서울시 landBizInfo 한 줄 → offices 표의 한 줄
export function normalizeSeoulRow(r) {
  const addr = String(r.ADDR || '').trim();
  return {
    sys_reg_no: String(r.SYS_REG_NO || '').trim(),
    reg_no: String(r.REST_BRKR_INFO || '').trim(),
    name: String(r.BZMN_CONM || '').trim(),
    ceo: String(r.MDT_BSNS_NM || '').trim(),
    tel: String(r.TELNO || '').split(',')[0].trim(),
    addr,
    sgg_cd: String(r.SGG_CD || '').trim(),
    gu: String(r.CGG_CD || '').trim(),
    dong: String(r.LGL_DONG_NM || '').trim(),
    status: String(r.STTS_SE || '').trim(),
    adm_cd: String(r.STDG_CD || '').trim(),
    rn_mgt_sn: String(r.ROAD_CD || '').trim(),
    bld_mnnm: String(Number(r.BMNO || 0)),
    bld_slno: String(Number(r.BSNO || 0)),
    udrt_yn: /(?:로|길)\s*지하\s*\d/.test(addr) ? '1' : '0',
  };
}

// 지도에 보일 사무소인지: 영업중 + 이번 수집에서 빠져 '확인 중'인 곳 (휴·폐업이 확인된 곳만 숨김)
export function isVisible(office) {
  return office.status === '영업중' || office.status === '확인 중';
}

// 도로명주소 좌표제공 API 파라미터
export function coordParams(o, key) {
  return new URLSearchParams({
    confmKey: key, admCd: o.adm_cd, rnMgtSn: o.rn_mgt_sn, udrtYn: o.udrt_yn,
    buldMnnm: o.bld_mnnm, buldSlno: o.bld_slno, resultType: 'json',
  });
}

// ---- UTM-K(EPSG:5179, GRS80) ↔ WGS84 ----
const A = 6378137;
const F = 1 / 298.257222101;
const E2 = F * (2 - F);
const EP2 = E2 / (1 - E2);
const K0 = 0.9996;
const LAT0 = (38 * Math.PI) / 180;
const LON0 = (127.5 * Math.PI) / 180;
const FE = 1000000;
const FN = 2000000;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

function meridian(phi) {
  return A * ((1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256) * phi
    - ((3 * E2) / 8 + (3 * E2 ** 2) / 32 + (45 * E2 ** 3) / 1024) * Math.sin(2 * phi)
    + ((15 * E2 ** 2) / 256 + (45 * E2 ** 3) / 1024) * Math.sin(4 * phi)
    - ((35 * E2 ** 3) / 3072) * Math.sin(6 * phi));
}
const M0 = meridian(LAT0);

export function wgs84ToUtmk(lat, lon) {
  const phi = rad(lat);
  const N = A / Math.sqrt(1 - E2 * Math.sin(phi) ** 2);
  const T = Math.tan(phi) ** 2;
  const C = EP2 * Math.cos(phi) ** 2;
  const Aa = (rad(lon) - LON0) * Math.cos(phi);
  const M = meridian(phi);
  const x = FE + K0 * N * (Aa + ((1 - T + C) * Aa ** 3) / 6 + ((5 - 18 * T + T ** 2 + 72 * C - 58 * EP2) * Aa ** 5) / 120);
  const y = FN + K0 * (M - M0 + N * Math.tan(phi) * (Aa ** 2 / 2 + ((5 - T + 9 * C + 4 * C ** 2) * Aa ** 4) / 24
    + ((61 - 58 * T + T ** 2 + 600 * C - 330 * EP2) * Aa ** 6) / 720));
  return { x, y };
}

export function utmkToWgs84(x, y) {
  const M = M0 + (y - FN) / K0;
  const mu = M / (A * (1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256));
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const phi1 = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu)
    + ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu)
    + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu)
    + ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const s = Math.sin(phi1);
  const c = Math.cos(phi1);
  const C1 = EP2 * c ** 2;
  const T1 = Math.tan(phi1) ** 2;
  const N1 = A / Math.sqrt(1 - E2 * s ** 2);
  const R1 = (A * (1 - E2)) / (1 - E2 * s ** 2) ** 1.5;
  const D = (x - FE) / (N1 * K0);
  const lat = phi1 - ((N1 * Math.tan(phi1)) / R1) * (D ** 2 / 2
    - ((5 + 3 * T1 + 10 * C1 - 4 * C1 ** 2 - 9 * EP2) * D ** 4) / 24
    + ((61 + 90 * T1 + 298 * C1 + 45 * T1 ** 2 - 252 * EP2 - 3 * C1 ** 2) * D ** 6) / 720);
  const lon = LON0 + (D - ((1 + 2 * T1 + C1) * D ** 3) / 6
    + ((5 - 2 * C1 + 28 * T1 - 3 * C1 ** 2 + 8 * EP2 + 24 * T1 ** 2) * D ** 5) / 120) / c;
  return { lat: deg(lat), lon: deg(lon) };
}

// 두 지점 거리(m)
export function distanceM(a, b) {
  const R = 6371000;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// 오늘 광고 중인지 (YYYY-MM-DD 문자열 비교)
export function adActive(ad, today) {
  return !!ad && ad.start_date <= today && today <= ad.end_date;
}

// 사장님 소개 태그: 정해진 분야만, 최대 3개
export function cleanSelfTags(tags) {
  const ok = new Set();
  for (const t of tags || []) {
    const [p, d] = String(t).split(' ');
    if (PROPERTY_TYPES.includes(p) && (!d || DEAL_TYPES.includes(d) || d === '전월세')) ok.add(d ? `${p} ${d}` : p);
  }
  return [...ok].slice(0, MAX_SELF_TAGS);
}

// 광고 소개글 검사: 순위·인증 표현 금지
export function checkAdText(text) {
  return BANNED_AD_WORDS.filter((w) => String(text || '').includes(w));
}

// 최근 12개월 안에 계약한 거래인지 (YYYY-MM)
export function withinMonths(contractMonth, today, months = 12) {
  const [y, m] = String(contractMonth || '').split('-').map(Number);
  if (!y || !m) return false;
  const diff = (Number(today.slice(0, 4)) - y) * 12 + (Number(today.slice(5, 7)) - m);
  return diff >= 0 && diff <= months;
}

// 영수증으로 확인된 최근 12개월 후기만 모아서 분야 태그와 항목별 점수 계산
// 건물명은 작성자를 알아볼 수 있어 공개 집계에 쓰지 않음
export function reviewSummary(reviews, today) {
  const ok = reviews.filter((r) => r.status === '게시' && (!today || withinMonths(r.contract_month, today)));
  const byField = {};
  const score = { accuracy: 0, manner: 0, local: 0 };
  for (const r of ok) {
    const deal = r.deal_type === '매매' ? '매매' : '전월세';
    const label = `${r.property_type} ${deal}`;
    byField[label] = (byField[label] || 0) + 1;
    score.accuracy += r.score_accuracy;
    score.manner += r.score_manner;
    score.local += r.score_local;
  }
  const n = ok.length;
  const avg = (v) => (n ? Math.round((v / n) * 10) / 10 : null);
  return {
    count: n,
    fields: Object.entries(byField).sort((a, b) => b[1] - a[1]).map(([label, count]) => ({ label, count })),
    scores: { accuracy: avg(score.accuracy), manner: avg(score.manner), local: avg(score.local) },
  };
}

// 목록 순서: 광고 칸(가까운 광고 최대 2곳) + 가까운 순 전체 목록. 광고는 점수·순서에 영향 없음
export function arrangeList(offices, center, today) {
  const withDist = offices.map((o) => ({ ...o, distance_m: o.lat != null ? Math.round(distanceM(center, o)) : null }));
  const byDist = (a, b) => (a.distance_m ?? 1e12) - (b.distance_m ?? 1e12);
  const ads = withDist.filter((o) => adActive(o.ad, today)).sort(byDist).slice(0, MAX_AD_SLOTS);
  const list = [...withDist].sort(byDist);
  return { ads, list };
}

// 영수증 재사용을 막는 중복검사 값 (사무소 등록번호 + 결제일 + 승인번호). 영수증 원본은 저장하지 않음
export async function receiptHash(regNo, payDate, approvalNo) {
  const raw = [regNo, payDate, approvalNo].map((v) => String(v || '').replace(/\s|-/g, '')).join('|');
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---- 서울 전체 갱신: 바뀐 사무소만 쓰기 (무료 요금제는 하루 쓰기 양이 정해져 있음) ----
export const OFFICE_FIELDS = ['reg_no', 'name', 'ceo', 'tel', 'addr', 'sgg_cd', 'gu', 'dong', 'status', 'adm_cd', 'rn_mgt_sn', 'udrt_yn', 'bld_mnnm', 'bld_slno'];
// 한 번에 이보다 많이 사라지면 공공데이터 쪽 문제로 보고 '확인 중'으로 바꾸지 않음
export const MAX_MISSING = 500;
export function diffOffices(existing, incoming) {
  const old = new Map(existing.map((o) => [o.sys_reg_no, o]));
  const changed = incoming.filter((o) => {
    const e = old.get(o.sys_reg_no);
    return !e || OFFICE_FIELDS.some((k) => String(e[k] ?? '') !== String(o[k] ?? ''));
  });
  const ids = new Set(incoming.map((o) => o.sys_reg_no));
  const missing = existing.filter((e) => e.status === '영업중' && !ids.has(e.sys_reg_no)).map((e) => e.sys_reg_no);
  return { changed, missing, missing_skipped: missing.length > MAX_MISSING };
}

// 구 코드는 이 구인데 주소가 다른 구인 곳(이전 후 미정리 등)은 '주소 확인 필요'로 두고 지도에서 숨김
export function checkAddrGu(o) {
  return o.gu && !o.addr.includes(o.gu) && o.status === '영업중' ? { ...o, status: '주소 확인 필요' } : o;
}

// 지도에 보이는 범위. 너무 넓으면 가운데 기준으로 줄여서 한 번에 읽는 양을 제한
export const MAX_HALF = { lat: 0.03, lon: 0.04 }; // 대략 가로세로 6~7km
export function viewBox(q, fallback) {
  const num = (k) => (q[k] === undefined || q[k] === null || q[k] === '' ? NaN : Number(q[k]));
  const [s, w, n, e] = ['s', 'w', 'n', 'e'].map(num);
  const hasBox = [s, w, n, e].every(Number.isFinite) && n > s && e > w;
  let lat = num('lat'); let lon = num('lon');
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    lat = hasBox ? (s + n) / 2 : fallback.lat;
    lon = hasBox ? (w + e) / 2 : fallback.lon;
  }
  const hl = hasBox ? Math.min((n - s) / 2, MAX_HALF.lat) : MAX_HALF.lat / 2;
  const ho = hasBox ? Math.min((e - w) / 2, MAX_HALF.lon) : MAX_HALF.lon / 2;
  const cl = hasBox ? Math.min(Math.max(lat, s), n) : lat;
  const co = hasBox ? Math.min(Math.max(lon, w), e) : lon;
  return { center: { lat: cl, lon: co }, s: cl - hl, n: cl + hl, w: co - ho, e: co + ho };
}
