// Cloudflare Worker: 원스톱 매물 광고 API + 관리 화면
import {
  JUSO_URL, BLDG_URL, CHANNELS, jusoToKey, simplifyJuso, items,
  pickTitle, normalizeTitle, exclusiveArea, buildAd, normDong, normHo,
} from './lib.js';
import { handleMapPublic, handleMapAdmin, scheduled } from './map.js';
import { whoIs, officeInfo, handleMembersPublic, handleMembersAdmin } from './members.js';
import { handleRequestsPublic, handleRequestsAdmin, handleOfficeRequests, handleOfficeForm, purgeExpired, requestsOn } from './requests.js';
import { formsOn } from './reqforms.js';
import { handleOfficeAds, runAdBatches } from './adbatch.js';
import { dealsForProperty, mockRtmsFetcher } from './deals.js';
import { searchJuso, mockFetcher } from './fill.js';
import { checkLandPatch, landHold, landAreaM2 } from './landlib.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

// 로그인: 관리 비밀번호(ADMIN_TOKEN, 길벗 사무소) 또는 승인된 회원 토큰. members.js의 whoIs 참고
// 고객·매물·광고는 모두 로그인한 사무소(office_id) 것만 읽고 씀

async function searchAddress(env, keyword) {
  const u = new URL(JUSO_URL);
  u.search = new URLSearchParams({
    confmKey: env.JUSO_SEARCH_KEY, currentPage: '1', countPerPage: '10', keyword, resultType: 'json',
  });
  const r = await fetch(u);
  const j = await r.json();
  const common = j?.results?.common;
  if (common && common.errorCode !== '0') throw new Error(`주소 검색 오류: ${common.errorMessage}`);
  return (j?.results?.juso || []).map(simplifyJuso);
}

async function bldg(env, op, key, extra = {}) {
  const u = new URL(`${BLDG_URL}/${op}`);
  const params = new URLSearchParams({
    sigunguCd: key.sigunguCd, bjdongCd: key.bjdongCd, platGbCd: key.platGbCd,
    bun: key.bun, ji: key.ji, numOfRows: '100', pageNo: '1', _type: 'json', ...extra,
  });
  // 공공데이터포털 키는 인코딩 키(%가 들어 있음)와 디코딩 키 둘 다 받아 줌
  const k = env.DATA_GO_KR_BLDG_KEY || '';
  u.search = `serviceKey=${k.includes('%') ? k : encodeURIComponent(k)}&${params}`;
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(u);
      const text = await r.text();
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      let j;
      try { j = JSON.parse(text); } catch { throw new Error(`응답 형식 오류: ${text.slice(0, 120)}`); }
      const header = j?.response?.header;
      if (!header || (header.resultCode && header.resultCode !== '00')) throw new Error(header?.resultMsg || '응답 헤더 없음');
      return { raw: text, list: items(j), totalCount: Number(j?.response?.body?.totalCount || 0) };
    } catch (e) {
      lastErr = e;
      await new Promise((res) => setTimeout(res, 400 * (attempt + 1)));
    }
  }
  // 정부 서버 오류는 '건물 없음'과 구분해서 알림
  throw new Error(`건축물대장 서버 오류(${op}): ${lastErr.message}. 잠시 뒤 다시 조회해 주세요`);
}

// 호 목록 전체(getBrExposInfo, 호당 1줄)를 쪽 단위로 모두 받아 후보 표시에만 씀. 동·호 조건은 API가 무시하므로 받은 뒤 거름.
async function allUnits(env, key) {
  const first = await bldg(env, 'getBrExposInfo', key, { pageNo: '1' });
  let list = first.list;
  const pages = Math.min(20, Math.ceil(first.totalCount / 100));
  for (let start = 2; start <= pages; start += 5) {
    const batch = [];
    for (let pg = start; pg < start + 5 && pg <= pages; pg++) batch.push(bldg(env, 'getBrExposInfo', key, { pageNo: String(pg) }));
    for (const r of await Promise.all(batch)) list = list.concat(r.list);
  }
  return { list, complete: first.totalCount <= list.length };
}

async function lookupBuilding(env, juso, dongNm, hoNm) {
  const key = jusoToKey(juso);
  const title = await bldg(env, 'getBrTitleInfo', key);
  const warnings = [];
  const raws = [{ source: 'getBrTitleInfo', payload: title.raw }];
  const mains = title.list.filter((t) => t.mainAtchGbCdNm !== '부속건축물');
  const dongList = [...new Set(mains.map((t) => String(t.dongNm || '').trim()).filter(Boolean))];
  let titleRow = null;
  if (mains.length > 1 && dongNm) {
    titleRow = mains.find((t) => normDong(t.dongNm) === normDong(dongNm));
    if (!titleRow) throw new Error(`${normDong(dongNm)}동은 대장에 없어요. 등록된 동: ${dongList.join(', ')}`);
  } else {
    if (mains.length > 1) warnings.push(`이 지번에 건물이 ${mains.length}동 있어요. 동을 넣고 다시 조회해 주세요 (${dongList.slice(0, 15).join(', ')})`);
    titleRow = pickTitle(title.list);
  }
  const info = normalizeTitle(titleRow);
  // 단지형(여러 동)은 총괄표제부의 주차대수 사용
  if (mains.length > 1) {
    try {
      const recap = await bldg(env, 'getBrRecapTitleInfo', key);
      raws.push({ source: 'getBrRecapTitleInfo', payload: recap.raw });
      const r0 = recap.list[0];
      if (r0) {
        const n = normalizeTitle(r0).parking_cnt;
        if (n) { info.parking_cnt = n; info.parking_note = '단지 전체'; }
      }
    } catch (e) { warnings.push(e.message); }
  } else if (info.parking_cnt) {
    info.parking_note = '건물 전체';
  }
  let unit = null;
  if (hoNm) {
    // API는 대장 표기와 똑같아야 찾음: 동은 표제부의 원문(예: '701동'), 주 건물이 1동이면 동을 보내지 않음
    const base = {};
    if (mains.length > 1 && dongNm && titleRow && titleRow.dongNm) base.dongNm = titleRow.dongNm;
    const ho = normHo(hoNm);
    let expos = { list: [] };
    for (const h of [ho, `${ho}호`]) {
      expos = await bldg(env, 'getBrExposPubuseAreaInfo', key, { ...base, hoNm: h });
      if (expos.list.length) break;
    }
    if (expos.list.length) {
      raws.push({ source: 'getBrExposPubuseAreaInfo', payload: expos.raw });
      unit = exclusiveArea(expos.list, hoNm, base.dongNm ? dongNm : '');
    } else {
      // 없으면 호 목록 전체에서 비슷한 이름을 찾아 후보로 보여 줌 (면적 계산에는 안 씀)
      try {
        const all = await allUnits(env, key);
        const pool = base.dongNm ? all.list.filter((r) => normDong(r.dongNm) === normDong(base.dongNm)) : all.list;
        const candidates = [...new Set(pool.map((r) => String(r.hoNm || '').trim()).filter((h) => h && (/^\d+$/.test(ho) ? (normHo(h).match(/\d+$/) || [])[0] === ho : normHo(h).endsWith(ho))))].slice(0, 10);
        unit = { error: all.complete ? `${hoNm}호가 대장에 없어요` : `${hoNm}호를 찾지 못했어요 (호 목록이 너무 길어 일부만 확인)`, candidates };
      } catch (e) {
        unit = { error: `${hoNm}호를 찾지 못했어요`, candidates: [] };
        warnings.push(e.message);
      }
    }
  }
  const building = { ...info };
  if (unit && !unit.error) Object.assign(building, unit);
  return { key, building, unit, warnings, raws, titleCount: title.list.length, asked: { dong: dongNm || '', ho: hoNm || '' }, needDong: mains.length > 1 && !dongNm };
}

const PROPERTY_FIELDS = [
  'road_addr', 'jibun_addr', 'pnu', 'dong_nm', 'ho_nm', 'bld_nm', 'main_purps', 'structure', 'tot_area', 'excl_area',
  'grnd_flr_cnt', 'ugrnd_flr_cnt', 'use_apr_day', 'parking_cnt', 'elevator_cnt', 'hhld_cnt', 'deal_type', 'price',
  'monthly_rent', 'maintenance_fee', 'floor', 'direction', 'rooms', 'baths', 'move_in', 'memo',
  'unit_purps', 'parking_note', 'ad_desc',
  'jimok', 'land_area_m2', 'zoning', 'road_side', // 토지 (0002 반영 뒤에만 값이 들어옴)
];

async function saveInquiry(env, body, who) {
  const c = body.customer || {};
  if (!c.name || !c.phone) throw new Error('손님 이름과 연락처를 넣어 주세요');
  if (!c.consent) throw new Error('개인정보 수집 동의를 받았는지 체크해 주세요');
  const phone = String(c.phone).replace(/[^0-9]/g, '');
  await env.DB.prepare(
    `INSERT INTO customers (office_id, name, phone, consent_at, consent_note) VALUES (?, ?, ?, datetime('now'), ?)
     ON CONFLICT(office_id, phone) DO UPDATE SET name = excluded.name`,
  ).bind(who.office_id, c.name, phone, c.consent_note || '통화 중 구두 동의').run();
  const cust = await env.DB.prepare('SELECT id FROM customers WHERE office_id = ? AND phone = ?').bind(who.office_id, phone).first();
  const p = body.property || {};
  const landErrs = checkLandPatch(p);
  if (landErrs.length) throw new Error(landErrs.join(' / '));
  if (p.land_area_m2 !== undefined && p.land_area_m2 !== '' && p.land_area_m2 !== null) p.land_area_m2 = landAreaM2(p.land_area_m2);
  const cols = PROPERTY_FIELDS.filter((k) => p[k] !== undefined && p[k] !== '');
  const res = await env.DB.prepare(
    `INSERT INTO properties (office_id, customer_id, ${cols.join(', ')}) VALUES (?, ?, ${cols.map(() => '?').join(', ')})`,
  ).bind(who.office_id, cust.id, ...cols.map((k) => p[k])).run();
  const propertyId = res.meta.last_row_id;
  for (const r of body.raws || []) {
    await env.DB.prepare('INSERT INTO building_raw (property_id, source, payload) VALUES (?, ?, ?)')
      .bind(propertyId, r.source, r.payload).run();
  }
  return { customer_id: cust.id, property_id: propertyId };
}

// 다른 사무소 매물은 없는 것처럼 (번호를 알아도 못 봄)
async function ownProperty(env, id, who) {
  return env.DB.prepare('SELECT * FROM properties WHERE id = ? AND office_id = ?').bind(id, who.office_id).first();
}

async function makeAds(env, propertyId, channels, who) {
  const p = await ownProperty(env, propertyId, who);
  if (!p) throw new Error('매물을 찾을 수 없어요');
  const off = await officeInfo(env, who);
  const out = [];
  for (const ch of channels) {
    if (!CHANNELS[ch]) continue;
    const ad = buildAd(ch, p, off);
    await env.DB.prepare('INSERT INTO ads (property_id, channel, body, check_ok, check_missing) VALUES (?, ?, ?, ?, ?)')
      .bind(propertyId, ch, ad.body, ad.check_ok ? 1 : 0, ad.missing.join(', ')).run();
    out.push(ad);
  }
  return out;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(req) : new Response('not found', { status: 404 });
    try {
      // 중개사 지도: 손님용 공개 API는 로그인 없이
      if (url.pathname.startsWith('/api/map/')) {
        const pub = await handleMapPublic(req, env, url);
        if (pub) return pub;
      }
    } catch (e) {
      return json({ error: e.message }, 400);
    }
    let who;
    try {
      // 중개사 가입 신청·로그인 (MEMBERS_ON=on 일 때만)
      const mp = await handleMembersPublic(req, env, url);
      if (mp) return mp;
      // 손님 의뢰 (REQUESTS_ON=on 일 때만). 로그인 없이, 휴대폰 인증으로
      const rp = await handleRequestsPublic(req, env, url);
      if (rp) return rp;
      who = await whoIs(req, env);
    } catch (e) {
      return json({ error: e.message }, 400);
    }
    if (!who) return json({ error: '로그인이 필요해요' }, 401);
    try {
      if (url.pathname === '/api/me' && req.method === 'GET') {
        const off = await officeInfo(env, who);
        const fr = who.member_id
          ? await env.DB.prepare('SELECT free_from, free_until FROM members WHERE id = ?').bind(who.member_id).first().catch(() => null)
          : null;
        return json({
          role: who.role, office_id: who.office_id, office_name: off.name || '', requests_on: requestsOn(env), forms_on: formsOn(env),
          free_from: fr?.free_from || null, free_until: fr?.free_until || null,
        });
      }
      const ma = await handleMembersAdmin(req, env, url, who);
      if (ma) return ma;
      const ra = await handleRequestsAdmin(req, env, url, who);
      if (ra) return ra;
      const orq = await handleOfficeRequests(req, env, url, who);
      if (orq) return orq;
      const ofm = await handleOfficeForm(req, env, url, who);
      if (ofm) return ofm;
      const oad = await handleOfficeAds(req, env, url, who);
      if (oad) return oad;
      if (url.pathname.startsWith('/api/map/')) {
        // 지도 관리(목록 갱신·광고·후기)는 관리자만
        if (who.role !== 'admin') return json({ error: '관리자만 쓸 수 있어요' }, 403);
        const admin = await handleMapAdmin(req, env, url);
        if (admin) return admin;
      }
      if (!who.office_id) return json({ error: '사무소가 정해지지 않았어요 (관리자 사무소를 찾지 못함)' }, 400);
      if (url.pathname === '/api/address' && req.method === 'GET') {
        return json(await searchAddress(env, url.searchParams.get('q') || ''));
      }
      if (url.pathname === '/api/building' && req.method === 'POST') {
        const b = await req.json();
        return json(await lookupBuilding(env, b.juso, b.dong_nm, b.ho_nm));
      }
      if (url.pathname === '/api/inquiries' && req.method === 'POST') {
        return json(await saveInquiry(env, await req.json(), who));
      }
      if (url.pathname === '/api/inquiries' && req.method === 'GET') {
        const r = await env.DB.prepare(
          `SELECT p.*, c.name, c.phone
             FROM properties p JOIN customers c ON c.id = p.customer_id WHERE p.office_id = ? ORDER BY p.id DESC LIMIT 100`,
        ).bind(who.office_id).all();
        // p.* 로 읽어 0002 전·후 DB 모두 동작. 화면엔 예전 칸 + 토지 묶음 상태(ad_hold)만 내보냄
        const LIST_COLS = ['id', 'road_addr', 'dong_nm', 'ho_nm', 'main_purps', 'deal_type', 'price', 'monthly_rent', 'status', 'created_at', 'name', 'phone'];
        return json(r.results.map((x) => {
          const lh = landHold(x);
          return { ...Object.fromEntries(LIST_COLS.map((k) => [k, x[k]])), ad_hold: lh ? lh.hold : null, ad_hold_missing: lh ? lh.missing : [] };
        }));
      }
      const pm = url.pathname.match(/^\/api\/properties\/(\d+)$/);
      if (pm && req.method === 'PATCH') {
        if (!(await ownProperty(env, Number(pm[1]), who))) return json({ error: '매물을 찾을 수 없어요' }, 404);
        const p = await req.json();
        const landErrs = checkLandPatch(p);
        if (landErrs.length) return json({ error: landErrs.join(' / ') }, 400);
        if (p.land_area_m2 !== undefined && p.land_area_m2 !== '' && p.land_area_m2 !== null) p.land_area_m2 = landAreaM2(p.land_area_m2);
        const cols = PROPERTY_FIELDS.filter((k) => p[k] !== undefined);
        if (cols.length) {
          await env.DB.prepare(`UPDATE properties SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`)
            .bind(...cols.map((k) => (p[k] === '' ? null : p[k])), Number(pm[1])).run();
        }
        return json({ ok: true });
      }
      // 근처 실거래 (사무소 참고용만. 손님 화면·광고·묶음 파일에는 안 나감)
      const dm = url.pathname.match(/^\/api\/properties\/(\d+)\/deals$/);
      if (dm && req.method === 'GET') {
        const prop = await ownProperty(env, Number(dm[1]), who);
        if (!prop) return json({ error: '매물을 찾을 수 없어요' }, 404);
        const mock = env.FILL_MODE === 'mock';
        const e2 = mock ? { ...env, DATA_GO_KR_BLDG_KEY: 'mock' } : env;
        if (!e2.DATA_GO_KR_BLDG_KEY || !e2.DATA_KEY) return json({ error: '실거래가 조회 설정이 아직 안 돼 있어요' }, 503);
        // 손님 의뢰에서 가져온 매물은 주소 코드가 없음 → 도로명으로 한 번 찾아 저장 (비어 있을 때만)
        if (!prop.pnu && prop.road_addr) {
          try {
            const je = mock ? { ...env, JUSO_SEARCH_KEY: 'mock' } : env;
            const [j] = await searchJuso(je, String(prop.road_addr).replace(/\s*\(.*$/, '').slice(0, 60), mock ? mockFetcher() : fetch);
            if (j) {
              prop.pnu = jusoToKey(j).pnu;
              prop.jibun_addr = prop.jibun_addr || j.jibunAddr || null;
              await env.DB.prepare("UPDATE properties SET pnu = ?, jibun_addr = COALESCE(jibun_addr, ?), updated_at = datetime('now') WHERE id = ? AND pnu IS NULL")
                .bind(prop.pnu, prop.jibun_addr, prop.id).run();
            }
          } catch { /* 못 찾으면 아래에서 이유 안내 */ }
        }
        return json(await dealsForProperty(e2, prop, mock ? { fetcher: mockRtmsFetcher() } : {}));
      }
      const m = url.pathname.match(/^\/api\/properties\/(\d+)\/(ads|status)$/);
      if (m && req.method === 'POST') {
        if (!(await ownProperty(env, Number(m[1]), who))) return json({ error: '매물을 찾을 수 없어요' }, 404);
        const b = await req.json();
        if (m[2] === 'ads') return json(await makeAds(env, Number(m[1]), b.channels || [], who));
        await env.DB.prepare(`UPDATE properties SET status = ?, updated_at = datetime('now') WHERE id = ?`).bind(b.status, Number(m[1])).run();
        if (b.status === '거래완료' || b.status === '취소') {
          await env.DB.prepare(`UPDATE ads SET status = '내림 필요' WHERE property_id = ? AND status = '게시'`).bind(Number(m[1])).run();
        }
        return json({ ok: true });
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: e.message }, 400);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(scheduled(event, env));
    // 7일 지난 손님 의뢰 파기 (표가 아직 없으면 건너뜀)
    if (event.cron !== '0 18 * * *') ctx.waitUntil(purgeExpired(env).catch(() => 0));
    // (2단계 D) 매일 06:00(한국 시각) 전날 접수 매물 광고 묶음. FORMS_ON=on 일 때만
    if (event.cron !== '0 18 * * *') ctx.waitUntil(runAdBatches(env).catch(() => 0));
  },
};
