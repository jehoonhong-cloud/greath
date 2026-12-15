// 2단계 A: 손님이 주소(동·호)만 주면 공공 API로 칸을 미리 채움. 빠진 칸만 손님에게 물음
// - 건축물대장(건축HUB): 표제부 → 층수·사용승인일·주차·승강기·세대수·대지/연면적·주용도, 전유공용면적 → 해당 층·전용면적
// - 토지특성(브이월드): 지목·면적·용도지역·도로 접함
// - 가격(실거래가·공시가격)은 여기서 가져오지 않음. 손님 화면에 시세·적정가를 보이지 않는 원칙
// - 결과는 1시간 단위로 24시간 보관. 보관 열쇠는 HMAC, 내용은 암호화 (토론 합의)
// 실패·키 없음·한도 초과면 빈 칸으로 돌려주고 손님이 직접 적음
import { BLDG_URL, items, jusoToKey, pickTitle, normalizeTitle, exclusiveArea, normHo, normDong } from './lib.js';
import { LAND_CATEGORIES, groupOf } from './forms.js';
import { seal, unseal } from './reqlib.js';

export const VWORLD_LAND_URL = 'https://api.vworld.kr/ned/data/getLandCharacteristics';
// 브이월드 키는 서비스 URL(도메인)에 묶임. 운영 기본값은 원스톱 주소
export const VWORLD_DOMAIN = 'greath-onestop.greath.workers.dev';
export const CACHE_HOURS = 24;
export const FILL_PER_HOUR = 20; // 한 접속(IP)당 한 시간 조회 수
export const SRC_LABEL = { bldg: '건축물대장', land: '토지특성(국토교통부)', apt: '공동주택 정보(국토교통부)' };
// 공동주택(아파트 단지) 목록·기본·상세 정보. 서비스 주소는 키 없이 존재 확인함(12/15), 응답 칸 이름은 운영 반영 때 실제 응답으로 다시 확인
export const APT_BASE = 'https://apis.data.go.kr/1613000';
export const APT_LIST = 'AptListService4/getLegaldongAptList4';
export const APT_BASS = 'AptBasisInfoServiceV5/getAphusBassInfoV5';
export const APT_DTL = 'AptBasisInfoServiceV5/getAphusDtlInfoV5';
const APT_TYPES = ['아파트'];
const UNIT_TYPES = ['아파트', '오피스텔(주거)', '오피스텔(업무)', '빌라', '상가 점포', '사무실', '지식산업센터'];

export const hourStamp = (d = new Date()) => d.toISOString().slice(0, 13); // UTC 'YYYY-MM-DDTHH'
const kstDate = (d = new Date()) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
const ymd = (s) => (s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}.${s.slice(4, 6)}.${s.slice(6, 8)}` : s || '');
const val = (v, src) => (v === null || v === undefined || v === '' ? undefined : { v, src });

// 표제부 정리값 → 양식 칸
export function titleToAnswers(t) {
  if (!t) return {};
  const out = {
    bld_nm: val(t.bld_nm, 'bldg'),
    total_floor: val(t.grnd_flr_cnt, 'bldg'),
    ugrnd_floor: val(t.ugrnd_flr_cnt, 'bldg'),
    use_apr_day: val(ymd(t.use_apr_day), 'bldg'),
    parking: val(t.parking_cnt, 'bldg'),
    elevator: t.elevator_cnt == null ? undefined : { v: t.elevator_cnt > 0 ? '예' : '아니요', src: 'bldg' },
    households: val(t.hhld_cnt || null, 'bldg'),
    plat_area: val(t.plat_area || null, 'bldg'),
    tot_area: val(t.tot_area || null, 'bldg'),
    main_purps: val(t.main_purps, 'bldg'),
  };
  return Object.fromEntries(Object.entries(out).filter(([, x]) => x));
}

// 토지특성 한 줄 → 양식 칸
export function jimokOf(name) {
  const n = String(name || '').trim();
  if (LAND_CATEGORIES.includes(n)) return n;
  if (n === '공장' || n === '공장용지') return '공장용지';
  return n ? '기타' : null;
}
export function landToAnswers(r) {
  if (!r) return {};
  const area = Number(r.lndpclAr);
  const out = {
    jimok: val(jimokOf(r.lndcgrCodeNm), 'land'),
    land_area: val(Number.isFinite(area) && area > 0 ? Math.round(area * 100) / 100 : null, 'land'),
    zoning: val([r.prposArea1Nm, r.prposArea2Nm].filter((x) => x && x !== '지정되지않음').join(', '), 'land'),
    road: val(r.roadSideCodeNm, 'land'),
  };
  return Object.fromEntries(Object.entries(out).filter(([, x]) => x));
}
// 브이월드 응답에서 줄 꺼내기 (감싸는 이름이 바뀌어도 lndcgrCodeNm 있는 줄을 찾음)
export function landRows(j) {
  const found = [];
  const walk = (x) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') { if ('lndcgrCodeNm' in x) found.push(x); else Object.values(x).forEach(walk); }
  };
  walk(j);
  return found.sort((a, b) => String(b.stdrYear || '').localeCompare(String(a.stdrYear || '')));
}

// ---- 공동주택 단지 ----
// 응답에서 kaptCode 있는 줄 꺼내기 (items.item 배열 / body.item 한 건 모두)
export function aptRows(j) {
  const found = [];
  const walk = (x) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') { if ('kaptCode' in x) found.push(x); else Object.values(x).forEach(walk); }
  };
  walk(j);
  return found;
}
const nameKey = (s) => String(s || '').replace(/\s|아파트|APT|apt|\(.*?\)|제?\d+단지$/g, '');
// 같은 법정동 단지 목록에서 건물 이름으로 고름. 딱 하나일 때만 (애매하면 안 씀)
export function pickKapt(list, names) {
  const ns = names.map(nameKey).filter((n) => n.length >= 2);
  if (!ns.length) return null;
  const hit = list.filter((x) => { const k = nameKey(x.kaptName); return k && ns.some((n) => k === n || k.includes(n) || n.includes(k)); });
  const exact = hit.filter((x) => ns.includes(nameKey(x.kaptName)));
  const pick = exact.length === 1 ? exact : hit;
  return pick.length === 1 ? pick[0] : null;
}
const num = (...vs) => { for (const v of vs) { const n = Number(v); if (v !== undefined && v !== null && v !== '' && Number.isFinite(n)) return n; } return null; };
// 기본·상세 정보 → 사무소 참고용 단지 요약 (칸 이름이 판마다 조금 달라 여러 이름을 봄)
export function aptSummary(b = {}, d = {}) {
  const pg = num(d.kaptdPcnt), pu = num(d.kaptdPcntu);
  const out = {
    name: b.kaptName || d.kaptName || null,
    households: num(b.kaptdaCnt, b.hoCnt),
    dong_cnt: num(b.kaptDongCnt),
    heating: b.codeHeatNm || null,
    corridor: b.codeHallNm || null,
    use_date: ymd(b.kaptUsedate) || null,
    parking: pg === null && pu === null ? null : (pg || 0) + (pu || 0),
    elevator: num(d.kaptdEcnt),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== null && v !== ''));
}
async function aptCall(env, fetcher, path, params) {
  const k = env.DATA_GO_KR_BLDG_KEY || '';
  if (!k) throw new Error('키 없음');
  const r = await fetcher(`${APT_BASE}/${path}?serviceKey=${k.includes('%') ? k : encodeURIComponent(k)}&${new URLSearchParams({ ...params, _type: 'json' })}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  let j; try { j = JSON.parse(await r.text()); } catch { throw new Error('응답 형식 오류'); }
  const code = j?.response?.header?.resultCode;
  if (code && code !== '00' && code !== '000') throw new Error(j.response.header.resultMsg || '응답 오류');
  return aptRows(j);
}
// 단지 찾기 → 기본·상세. 못 찾으면 null (건축물대장 값만 씀)
export async function aptLookup(env, { bjdCode, names }, { fetcher = fetch, cache = d1Cache(env) } = {}) {
  const list = await cached(env, cache, ['aptlist', bjdCode], () => aptCall(env, fetcher, APT_LIST, { bjdCode, numOfRows: '300', pageNo: '1' }));
  const hit = pickKapt(list, names);
  if (!hit) return null;
  const [b] = await cached(env, cache, ['aptbass', hit.kaptCode], () => aptCall(env, fetcher, APT_BASS, { kaptCode: hit.kaptCode }));
  const [d] = await cached(env, cache, ['aptdtl', hit.kaptCode], () => aptCall(env, fetcher, APT_DTL, { kaptCode: hit.kaptCode })).catch(() => []);
  return aptSummary(b || hit, d || {});
}

// 손님 화면에 보이는 것: 건물 이름·층·호·전용면적·사용승인 연도만. 소유자·가격 없음
export function customerShow({ answers = {}, unit = null, ho = '', dong = '' }, now = new Date()) {
  const items = [];
  const push = (label, v, src) => { if (v !== undefined && v !== null && v !== '') items.push({ label, value: String(v), src: SRC_LABEL[src] }); };
  push('건물 이름', answers.bld_nm?.v, 'bldg');
  if (dong) push('동', dong, 'bldg');
  if (ho) push('호', ho, 'bldg');
  push('층', unit?.floor, 'bldg');
  push('전용면적', unit?.excl_area != null ? `${unit.excl_area}㎡` : null, 'bldg');
  push('사용승인 연도', answers.use_apr_day ? String(answers.use_apr_day.v).slice(0, 4) : null, 'bldg');
  push('지목', answers.jimok?.v, 'land');
  push('토지 면적', answers.land_area ? `${answers.land_area.v}㎡` : null, 'land');
  return { items, checked_on: kstDate(now), note: '공공 자료를 가져온 거예요. 실제와 다를 수 있어요. 다르면 고쳐 적어 주세요.' };
}

// ---- 보관(캐시): 열쇠는 HMAC, 내용은 암호화, 1시간 단위 ----
async function hmacHex(env, text) {
  if (!env.DATA_KEY) throw new Error('DATA_KEY가 없어요');
  const raw = Uint8Array.from(atob(env.DATA_KEY), (c) => c.charCodeAt(0));
  const k = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('fill-cache:' + text)));
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export function d1Cache(env) {
  return {
    async get(key) {
      const row = await env.DB.prepare('SELECT body, hour FROM api_cache WHERE k = ?').bind(key).first();
      if (!row) return null;
      const age = (Date.now() - Date.parse(row.hour + ':00:00Z')) / 3600e3;
      return age < CACHE_HOURS ? JSON.parse(await unseal(env, row.body)) : null;
    },
    async put(key, value) {
      await env.DB.prepare('INSERT OR REPLACE INTO api_cache (k, body, hour) VALUES (?, ?, ?)')
        .bind(key, await seal(env, JSON.stringify(value)), hourStamp()).run();
    },
  };
}
export async function cached(env, cache, parts, load) {
  const k = await hmacHex(env, JSON.stringify(parts));
  const hit = await cache.get(k);
  if (hit) return hit;
  const v = await load();
  await cache.put(k, v);
  return v;
}

// ---- 바깥 조회 (fetcher를 바꿔 끼워 가짜 응답으로 시험) ----
async function bldgCall(env, fetcher, op, key, extra = {}) {
  const k = env.DATA_GO_KR_BLDG_KEY || '';
  if (!k) throw new Error('키 없음');
  const params = new URLSearchParams({ sigunguCd: key.sigunguCd, bjdongCd: key.bjdongCd, platGbCd: key.platGbCd, bun: key.bun, ji: key.ji, numOfRows: '100', pageNo: '1', _type: 'json', ...extra });
  const r = await fetcher(`${BLDG_URL}/${op}?serviceKey=${k.includes('%') ? k : encodeURIComponent(k)}&${params}`);
  const text = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  let j; try { j = JSON.parse(text); } catch { throw new Error('응답 형식 오류'); }
  const h = j?.response?.header;
  if (!h || (h.resultCode && h.resultCode !== '00')) throw new Error(h?.resultMsg || '응답 오류');
  return items(j);
}
async function landCall(env, fetcher, pnu, year) {
  if (!env.VWORLD_API_KEY) throw new Error('키 없음');
  const q = new URLSearchParams({ key: env.VWORLD_API_KEY, domain: env.VWORLD_DOMAIN || VWORLD_DOMAIN, pnu, stdrYear: String(year), format: 'json', numOfRows: '10', pageNo: '1' });
  const r = await fetcher(`${VWORLD_LAND_URL}?${q}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return landRows(await r.json());
}

// 입력: juso(주소 검색 1건), type(물건 종류), dong·ho(선택). 돌려줌: answers(칸 → {v, src}), show(손님 화면), area_m2, failed
export async function fillFromAddress(env, { juso, type, dong = '', ho = '' }, { fetcher = fetch, cache = d1Cache(env), now = new Date() } = {}) {
  const key = jusoToKey(juso);
  const failed = [];
  let answers = {};
  let unit = null;
  let apt = null;
  const g = groupOf(type);
  if (g === '토지') {
    try {
      const y = now.getUTCFullYear();
      let rows = await cached(env, cache, ['land', key.pnu, y], () => landCall(env, fetcher, key.pnu, y));
      if (!rows.length) rows = await cached(env, cache, ['land', key.pnu, y - 1], () => landCall(env, fetcher, key.pnu, y - 1));
      answers = landToAnswers(rows[0]);
      if (!rows.length) failed.push({ src: 'land', why: '자료 없음' });
    } catch (e) { failed.push({ src: 'land', why: e.message }); }
  } else {
    try {
      const list = await cached(env, cache, ['title', key], () => bldgCall(env, fetcher, 'getBrTitleInfo', key));
      const mains = list.filter((t) => t.mainAtchGbCdNm !== '부속건축물');
      const row = mains.length > 1 && dong ? pickTitle(list, dong) : pickTitle(list);
      if (!row) failed.push({ src: 'bldg', why: list.length ? '그 동이 대장에 없어요' : '대장에 없는 주소예요' });
      answers = titleToAnswers(normalizeTitle(row));
      if (mains.length > 1 && !dong) delete answers.total_floor; // 동을 모르면 층수는 묻기
      if (ho && UNIT_TYPES.includes(type) && row) {
        const extra = { hoNm: normHo(ho) };
        if (mains.length > 1 && row.dongNm) extra.dongNm = row.dongNm;
        let ex = await cached(env, cache, ['expos', key, extra], () => bldgCall(env, fetcher, 'getBrExposPubuseAreaInfo', key, extra));
        if (!ex.length) ex = await cached(env, cache, ['expos', key, { ...extra, hoNm: extra.hoNm + '호' }], () => bldgCall(env, fetcher, 'getBrExposPubuseAreaInfo', key, { ...extra, hoNm: extra.hoNm + '호' }));
        const u = exclusiveArea(ex, ho, extra.dongNm ? dong : '');
        if (u.error) failed.push({ src: 'bldg', why: u.error });
        else {
          unit = u;
          answers.floor = { v: String(u.floor || '').replace(/층$/, '').replace(/^지(\d)/, '지하$1'), src: 'bldg' };
          if (!answers.floor.v) delete answers.floor;
        }
      }
    } catch (e) { failed.push({ src: 'bldg', why: e.message }); }
    // 아파트면 공동주택 단지 정보로 주차·승강기 빈칸 보충 (대장 값이 있으면 대장 우선)
    if (APT_TYPES.includes(type) && answers.bld_nm) {
      try {
        apt = await aptLookup(env, { bjdCode: key.sigunguCd + key.bjdongCd, names: [answers.bld_nm.v] }, { fetcher, cache });
        if (apt) {
          if (!answers.parking && apt.parking) answers.parking = { v: apt.parking, src: 'apt' };
          // 대장에 승강기 0(자료 빠짐이 많음)인데 단지 정보엔 있으면 단지 정보로
          if (apt.elevator != null && (!answers.elevator || (answers.elevator.v !== '예' && apt.elevator > 0))) answers.elevator = { v: apt.elevator > 0 ? '예' : '아니요', src: 'apt' };
        } else failed.push({ src: 'apt', why: '단지를 하나로 못 찾음' });
      } catch (e) { failed.push({ src: 'apt', why: e.message }); }
    }
  }
  return {
    apt,
    answers,
    show: customerShow({ answers, unit, ho: ho ? normHo(ho) : '', dong: dong ? normDong(dong) : '' }, now),
    area_m2: unit ? unit.excl_area : answers.land_area?.v ?? null,
    failed,
  };
}

// ---- 손님 주소 찾기 (도로명주소 검색 API) ----
const JUSO_SEARCH = 'https://business.juso.go.kr/addrlink/addrLinkApi.do';
export async function searchJuso(env, q, fetcher = fetch) {
  if (!env.JUSO_SEARCH_KEY) throw new Error('키 없음');
  const u = `${JUSO_SEARCH}?${new URLSearchParams({ confmKey: env.JUSO_SEARCH_KEY, currentPage: '1', countPerPage: '10', keyword: q, resultType: 'json' })}`;
  const j = await (await fetcher(u)).json();
  const c = j?.results?.common;
  if (c && c.errorCode !== '0') throw new Error('주소 검색 오류');
  // 손님 화면엔 주소와 조회용 번호만
  return (j?.results?.juso || []).map((x) => ({ roadAddr: x.roadAddr, jibunAddr: x.jibunAddr, bdNm: x.bdNm || '', admCd: x.admCd, lnbrMnnm: x.lnbrMnnm, lnbrSlno: x.lnbrSlno, mtYn: x.mtYn }));
}
export function cleanJuso(j) {
  const ok = j && /^\d{10}$/.test(String(j.admCd)) && /^\d{1,4}$/.test(String(j.lnbrMnnm)) && /^\d{0,4}$/.test(String(j.lnbrSlno ?? '0')) && ['0', '1'].includes(String(j.mtYn ?? '0'));
  return ok ? { admCd: String(j.admCd), lnbrMnnm: String(j.lnbrMnnm), lnbrSlno: String(j.lnbrSlno || '0'), mtYn: String(j.mtYn ?? '0') } : null;
}

// 시험용 가짜 응답 (FILL_MODE=mock 일 때만, 바깥 접속 없음). 운영에는 이 값을 두지 않음
export function mockFetcher() {
  const wrap = (item) => ({ response: { header: { resultCode: '00' }, body: { items: { item }, totalCount: item.length } } });
  const res = (j) => ({ ok: true, status: 200, text: async () => JSON.stringify(j), json: async () => j });
  return async (url) => {
    if (url.includes('addrLinkApi')) return res({ results: { common: { errorCode: '0' }, juso: [{ roadAddr: '서울특별시 강서구 시험로 1 (마곡동, 시험타워)', jibunAddr: '서울특별시 강서구 마곡동 777-7 시험타워', bdNm: '시험타워', admCd: '1150010500', lnbrMnnm: '777', lnbrSlno: '7', mtYn: '0' }] } });
    if (url.includes('getLegaldongAptList4')) return res(wrap([{ kaptCode: 'A10000001', kaptName: '시험타워' }]));
    if (url.includes('getAphusBassInfoV5')) return res({ response: { header: { resultCode: '00' }, body: { item: { kaptCode: 'A10000001', kaptName: '시험타워', kaptdaCnt: '98', kaptDongCnt: '1', codeHeatNm: '개별난방', codeHallNm: '계단식', kaptUsedate: '20150310' } } } });
    if (url.includes('getAphusDtlInfoV5')) return res({ response: { header: { resultCode: '00' }, body: { item: { kaptCode: 'A10000001', kaptdPcnt: '20', kaptdPcntu: '110', kaptdEcnt: '2' } } } });
    if (url.includes('getBrTitleInfo')) return res(wrap([{ mainAtchGbCdNm: '주건축물', bldNm: '시험타워', dongNm: '', mainPurpsCdNm: '공동주택', grndFlrCnt: '15', ugrndFlrCnt: '2', useAprDay: '20150310', indrAutoUtcnt: '120', rideUseElvtCnt: '2', hhldCnt: '98', platArea: '1500.5', totArea: '12000' }]));
    if (url.includes('getBrExposPubuseAreaInfo')) return res(wrap(/hoNm=701(&|$)/.test(url) ? [{ hoNm: '701호', dongNm: '', exposPubuseGbCdNm: '전유', area: '84.97', flrNoNm: '7층' }] : []));
    if (url.includes('getLandCharacteristics')) return res({ landCharacteristicss: { field: [{ stdrYear: '2026', lndcgrCodeNm: '대', lndpclAr: '330.5', prposArea1Nm: '제2종일반주거지역', roadSideCodeNm: '세로한면(가)' }] } });
    return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
  };
}

// 한 접속당 한 시간 조회 수 (공공 API 한도 보호)
export async function underLimit(env, ipHash) {
  const hour = hourStamp();
  await env.DB.prepare('INSERT INTO fill_log (ip_hash, hour, n) VALUES (?, ?, 1) ON CONFLICT(ip_hash, hour) DO UPDATE SET n = n + 1').bind(ipHash, hour).run();
  const row = await env.DB.prepare('SELECT n FROM fill_log WHERE ip_hash = ? AND hour = ?').bind(ipHash, hour).first();
  return row.n <= FILL_PER_HOUR;
}

// 출처 표시 지키기: 서버가 가져온 값에만 서명. 손님이 고치거나 지어낸 값은 출처를 떼고 '손님이 적음'으로
const sigText = (k, a) => `${k}=${JSON.stringify(a.v)}|${a.src}`;
export async function signFill(env, answers) {
  const out = {};
  for (const [k, a] of Object.entries(answers || {})) out[k] = (await hmacHex(env, 'src:' + sigText(k, a))).slice(0, 32);
  return out;
}
export async function verifySrc(env, answers = {}, sigs = {}) {
  const out = {};
  for (const [k, a] of Object.entries(answers)) {
    if (a && typeof a === 'object' && 'src' in a) {
      const good = typeof sigs[k] === 'string' && sigs[k] === (await hmacHex(env, 'src:' + sigText(k, a))).slice(0, 32);
      out[k] = good ? a : a.v;
    } else out[k] = a;
  }
  return out;
}
