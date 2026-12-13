// Cloudflare Worker: 원스톱 매물 광고 API + 관리 화면
import {
  JUSO_URL, BLDG_URL, CHANNELS, jusoToKey, simplifyJuso, items,
  pickTitle, normalizeTitle, exclusiveArea, buildAd,
} from './lib.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

function office(env) {
  return {
    name: env.OFFICE_NAME, addr: env.OFFICE_ADDR, tel: env.OFFICE_TEL,
    reg_no: env.OFFICE_REG_NO, ceo: env.OFFICE_CEO,
  };
}

function authorized(req, env) {
  // 배포 환경에서는 ADMIN_TOKEN이 없으면 모두 거부 (고객 정보 보호). 로컬은 .dev.vars에 LOCAL_DEV=1
  if (!env.ADMIN_TOKEN) return env.LOCAL_DEV === '1';
  const h = req.headers.get('authorization') || '';
  return h === `Bearer ${env.ADMIN_TOKEN}`;
}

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
    bun: key.bun, ji: key.ji, numOfRows: '1000', pageNo: '1', _type: 'json', ...extra,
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
      return { raw: text, list: items(j) };
    } catch (e) {
      lastErr = e;
      await new Promise((res) => setTimeout(res, 400 * (attempt + 1)));
    }
  }
  // 정부 서버 오류는 '건물 없음'과 구분해서 알림
  throw new Error(`건축물대장 서버 오류(${op}): ${lastErr.message}. 잠시 뒤 다시 조회해 주세요`);
}

async function lookupBuilding(env, juso, dongNm, hoNm) {
  const key = jusoToKey(juso);
  const title = await bldg(env, 'getBrTitleInfo', key);
  const warnings = [];
  const raws = [{ source: 'getBrTitleInfo', payload: title.raw }];
  const mains = title.list.filter((t) => t.mainAtchGbCdNm !== '부속건축물');
  if (mains.length > 1 && !dongNm) warnings.push(`이 지번에 건물이 ${mains.length}동 있어요. 동을 넣고 다시 조회해 주세요`);
  const info = normalizeTitle(pickTitle(title.list, dongNm));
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
    const extra = { hoNm: String(hoNm).replace(/호$/, '') };
    if (dongNm) extra.dongNm = String(dongNm).replace(/동$/, '');
    let expos = await bldg(env, 'getBrExposPubuseAreaInfo', key, extra);
    // 대장 표기가 '804호', '701동'처럼 접미사가 붙은 경우가 있어 한 번 더 시도
    if (!expos.list.length) {
      const extra2 = { hoNm: `${extra.hoNm}호` };
      if (extra.dongNm) extra2.dongNm = `${extra.dongNm}동`;
      expos = await bldg(env, 'getBrExposPubuseAreaInfo', key, extra2);
    }
    // 그래도 없으면 필터 없이 받아서 후보 이름을 보여 줌
    if (!expos.list.length) expos = await bldg(env, 'getBrExposPubuseAreaInfo', key);
    raws.push({ source: 'getBrExposPubuseAreaInfo', payload: expos.raw });
    unit = exclusiveArea(expos.list, hoNm, dongNm);
  }
  const building = { ...info };
  if (unit && !unit.error) Object.assign(building, unit);
  return { key, building, unit, warnings, raws, titleCount: title.list.length };
}

const PROPERTY_FIELDS = [
  'road_addr', 'jibun_addr', 'pnu', 'dong_nm', 'ho_nm', 'bld_nm', 'main_purps', 'structure', 'tot_area', 'excl_area',
  'grnd_flr_cnt', 'ugrnd_flr_cnt', 'use_apr_day', 'parking_cnt', 'elevator_cnt', 'hhld_cnt', 'deal_type', 'price',
  'monthly_rent', 'maintenance_fee', 'floor', 'direction', 'rooms', 'baths', 'move_in', 'memo',
  'unit_purps', 'parking_note', 'ad_desc',
];

async function saveInquiry(env, body) {
  const c = body.customer || {};
  if (!c.name || !c.phone) throw new Error('손님 이름과 연락처를 넣어 주세요');
  if (!c.consent) throw new Error('개인정보 수집 동의를 받았는지 체크해 주세요');
  const phone = String(c.phone).replace(/[^0-9]/g, '');
  await env.DB.prepare(
    `INSERT INTO customers (name, phone, consent_at, consent_note) VALUES (?, ?, datetime('now'), ?)
     ON CONFLICT(phone) DO UPDATE SET name = excluded.name`,
  ).bind(c.name, phone, c.consent_note || '통화 중 구두 동의').run();
  const cust = await env.DB.prepare('SELECT id FROM customers WHERE phone = ?').bind(phone).first();
  const p = body.property || {};
  const cols = PROPERTY_FIELDS.filter((k) => p[k] !== undefined && p[k] !== '');
  const res = await env.DB.prepare(
    `INSERT INTO properties (customer_id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`,
  ).bind(cust.id, ...cols.map((k) => p[k])).run();
  const propertyId = res.meta.last_row_id;
  for (const r of body.raws || []) {
    await env.DB.prepare('INSERT INTO building_raw (property_id, source, payload) VALUES (?, ?, ?)')
      .bind(propertyId, r.source, r.payload).run();
  }
  return { customer_id: cust.id, property_id: propertyId };
}

async function makeAds(env, propertyId, channels) {
  const p = await env.DB.prepare('SELECT * FROM properties WHERE id = ?').bind(propertyId).first();
  if (!p) throw new Error('매물을 찾을 수 없어요');
  const out = [];
  for (const ch of channels) {
    if (!CHANNELS[ch]) continue;
    const ad = buildAd(ch, p, office(env));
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
    if (!authorized(req, env)) return json({ error: '로그인이 필요해요' }, 401);
    try {
      if (url.pathname === '/api/address' && req.method === 'GET') {
        return json(await searchAddress(env, url.searchParams.get('q') || ''));
      }
      if (url.pathname === '/api/building' && req.method === 'POST') {
        const b = await req.json();
        return json(await lookupBuilding(env, b.juso, b.dong_nm, b.ho_nm));
      }
      if (url.pathname === '/api/inquiries' && req.method === 'POST') {
        return json(await saveInquiry(env, await req.json()));
      }
      if (url.pathname === '/api/inquiries' && req.method === 'GET') {
        const r = await env.DB.prepare(
          `SELECT p.id, p.road_addr, p.dong_nm, p.ho_nm, p.main_purps, p.deal_type, p.price, p.monthly_rent, p.status,
                  p.created_at, c.name, c.phone
             FROM properties p JOIN customers c ON c.id = p.customer_id ORDER BY p.id DESC LIMIT 100`,
        ).all();
        return json(r.results);
      }
      const pm = url.pathname.match(/^\/api\/properties\/(\d+)$/);
      if (pm && req.method === 'PATCH') {
        const p = await req.json();
        const cols = PROPERTY_FIELDS.filter((k) => p[k] !== undefined);
        if (cols.length) {
          await env.DB.prepare(`UPDATE properties SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`)
            .bind(...cols.map((k) => (p[k] === '' ? null : p[k])), Number(pm[1])).run();
        }
        return json({ ok: true });
      }
      const m = url.pathname.match(/^\/api\/properties\/(\d+)\/(ads|status)$/);
      if (m && req.method === 'POST') {
        const b = await req.json();
        if (m[2] === 'ads') return json(await makeAds(env, Number(m[1]), b.channels || []));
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
};
