// 중개사 지도 API: 공개(손님용) + 관리(토큰 필요) + 매일 갱신
import {
  SEOUL_URL, JUSO_COORD_URL, normalizeSeoulRow, coordParams, utmkToWgs84, isVisible, diffOffices, checkAddrGu, viewBox, OFFICE_FIELDS,
  adActive, cleanSelfTags, checkAdText, reviewSummary, arrangeList, receiptHash, withinMonths, PROPERTY_TYPES, DEAL_TYPES,
} from './maplib.js';
import { membersOn, memberOfficeIds } from './members.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export const todayKst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const SEOUL_PREFIX = '11'; // 서울 시군구 코드 앞자리
const MAX_LIST = 800; // 한 번에 보내는 사무소 수
const DEFAULT_CENTER = { lat: 37.5601, lon: 126.8255 }; // 마곡중앙로 일대

// 후기는 법 확인 전까지 닫아 둠. MAP_REVIEWS=on 일 때만 공개 화면·API에 나옴
export const reviewsOn = (env) => env.MAP_REVIEWS === 'on';
export const DISCLOSURE = '광고 자리는 그레이트에이치에 광고비를 냈거나 무료 체험 중인 사무소예요. 광고는 가까운 순 목록 순서에 영향을 주지 않아요. '
  + '길벗공인중개사사무소는 그레이트에이치 대표가 소유한 중개사무소이고, 광고 자리 규칙은 다른 사무소와 똑같이 적용해요. '
  + '사무소 정보는 서울은 서울시 부동산 중개업소 공공데이터로 매일, 다른 지역은 국토교통부 부동산중개업정보(브이월드)로 갱신해요. 틀린 정보는 각 사무소 카드의 수정 요청으로 알려 주세요.';

async function loadOffices(env, box) {
  const today = todayKst();
  const { lat, lon } = box.center;
  const [offices, profiles, ads, reviews, members] = await Promise.all([
    // 지도에 보이는 범위 안에서 가운데와 가까운 순으로 최대 MAX_LIST곳 (위경도 색인으로 범위만 읽음)
    env.DB.prepare(`SELECT id, reg_no, name, ceo, tel, addr, sgg_cd, gu, dong, status, lat, lon, synced_at FROM offices
                     WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? AND status IN ('영업중', '확인 중')
                     ORDER BY (lat - ?) * (lat - ?) + (lon - ?) * (lon - ?) LIMIT ?`)
      .bind(box.s, box.n, box.w, box.e, lat, lat, lon, lon, MAX_LIST).all(),
    env.DB.prepare('SELECT * FROM office_profiles').all(),
    env.DB.prepare('SELECT * FROM ad_contracts WHERE start_date <= ? AND end_date >= ?').bind(today, today).all(),
    env.DB.prepare(`SELECT office_id, property_type, deal_type, contract_month, score_accuracy, score_manner, score_local, status
                      FROM reviews WHERE status = '게시'`).all(),
    memberOfficeIds(env),
  ]);
  const prof = new Map(profiles.results.map((p) => [p.office_id, p]));
  const ad = new Map(ads.results.map((a) => [a.office_id, a]));
  const rv = new Map();
  for (const r of reviews.results) (rv.get(r.office_id) || rv.set(r.office_id, []).get(r.office_id)).push(r);
  return offices.results.filter(isVisible).map((o) => {
    const p = prof.get(o.id) || {};
    const a = ad.get(o.id) || null;
    const isAd = adActive(a, today);
    return {
      ...o,
      tel: p.tel_override || o.tel,
      self_tags: p.self_tags ? JSON.parse(p.self_tags) : [],
      affiliate: !!p.affiliate,
      // 참여(가입) 사무소 표시: 돈과 무관, 목록 순서·광고 칸에 영향 없음
      member: members.has(o.id),
      ad: isAd ? { start_date: a.start_date, end_date: a.end_date } : null,
      // 사진·소개글·영업시간은 광고 사무소만
      profile: isAd ? { intro: p.intro || '', hours: p.hours || '', photo_url: p.photo_url || '' } : null,
      reviews: reviewSummary(rv.get(o.id) || [], today),
    };
  });
}

// ---- 공개 API (로그인 없이) ----
export async function handleMapPublic(req, env, url) {
  const p = url.pathname;
  if (p === '/api/map/offices' && req.method === 'GET') {
    const box = viewBox(Object.fromEntries(url.searchParams), DEFAULT_CENTER);
    const [offices, meta] = await Promise.all([
      loadOffices(env, box),
      env.DB.prepare(`SELECT v FROM map_meta WHERE k = 'last_sync'`).first().catch(() => null),
    ]);
    return json({
      ...arrangeList(offices, box.center, todayKst()), center: DEFAULT_CENTER, box, more: offices.length >= MAX_LIST,
      checked_at: meta?.v || null, disclosure: DISCLOSURE, reviews_on: reviewsOn(env), members_on: membersOn(env),
    });
  }
  if (!reviewsOn(env) && /^\/api\/map\/(offices\/\d+\/reviews|reviews\/\d+\/report)$/.test(p)) {
    return json({ error: '후기는 아직 열지 않았어요' }, 404);
  }
  const m = p.match(/^\/api\/map\/offices\/(\d+)\/reviews$/);
  if (m && req.method === 'GET') {
    const r = await env.DB.prepare(
      `SELECT id, author_area, property_type, deal_type, contract_month, score_accuracy, score_manner, score_local,
              body, owner_reply, status FROM reviews WHERE office_id = ? AND status IN ('게시', '임시 가림') ORDER BY id DESC LIMIT 50`,
    ).bind(Number(m[1])).all();
    // 건물명·계약월은 작성자를 알아볼 수 있어 공개하지 않음. 최근 12개월 후기만
    const today = todayKst();
    return json(r.results.filter((x) => withinMonths(x.contract_month, today)).map(({ contract_month, ...x }) => (
      x.status === '임시 가림' ? { id: x.id, status: x.status, body: '권리침해 신고가 접수돼 잠시 가려 둔 후기예요' } : x)));
  }
  const rp = p.match(/^\/api\/map\/reviews\/(\d+)\/report$/);
  if (rp && req.method === 'POST') {
    const b = await req.json();
    if (!b.reason) return json({ error: '신고 이유를 골라 주세요' }, 400);
    await env.DB.prepare('INSERT INTO review_reports (review_id, reason, reporter) VALUES (?, ?, ?)')
      .bind(Number(rp[1]), String(b.reason).slice(0, 200), String(b.reporter || '').slice(0, 100)).run();
    return json({ ok: true });
  }
  if (p === '/api/map/requests' && req.method === 'POST') {
    const b = await req.json();
    if (!['수정', '삭제'].includes(b.kind) || !b.body) return json({ error: '요청 종류와 내용을 넣어 주세요' }, 400);
    await env.DB.prepare('INSERT INTO office_requests (office_id, kind, body, contact) VALUES (?, ?, ?, ?)')
      .bind(b.office_id ? Number(b.office_id) : null, b.kind, String(b.body).slice(0, 1000), String(b.contact || '').slice(0, 100)).run();
    return json({ ok: true });
  }
  return null;
}

// ---- 공공데이터 갱신 ----
// 서울시 목록 전체를 1,000줄씩 받아(외부 호출 약 26번) 이전과 비교해 바뀐 사무소만 저장
export async function syncOffices(env) {
  if (!env.SEOUL_API_KEY) throw new Error('SEOUL_API_KEY가 없어요 (서울 열린데이터광장 인증키)');
  const get = async (s, e) => {
    const r = await fetch(`${SEOUL_URL}/${encodeURIComponent(env.SEOUL_API_KEY)}/json/landBizInfo/${s}/${e}/`);
    const j = await r.json();
    const body = j.landBizInfo;
    if (!body) throw new Error(`서울시 API 오류: ${j?.RESULT?.MESSAGE || r.status}`);
    return body;
  };
  const first = await get(1, 1000);
  let rows = first.row || [];
  const total = Number(first.list_total_count || 0);
  for (let s = 1001; s <= total; s += 1000) rows = rows.concat((await get(s, s + 999)).row || []);
  const incoming = rows.map(normalizeSeoulRow).filter((o) => o.sgg_cd.startsWith(SEOUL_PREFIX) && o.sys_reg_no).map(checkAddrGu);
  if (incoming.length < total * 0.9) throw new Error(`서울시 목록이 덜 왔어요 (${incoming.length}/${total})`);
  const existing = await env.DB.prepare(
    `SELECT sys_reg_no, ${OFFICE_FIELDS.join(', ')} FROM offices WHERE sgg_cd LIKE '${SEOUL_PREFIX}%'`,
  ).all();
  const { changed, missing, missing_skipped } = diffOffices(existing.results, incoming);
  const stmt = env.DB.prepare(
    `INSERT INTO offices (sys_reg_no, reg_no, name, ceo, tel, addr, sgg_cd, gu, dong, status, adm_cd, rn_mgt_sn, udrt_yn, bld_mnnm, bld_slno, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(sys_reg_no) DO UPDATE SET reg_no = excluded.reg_no, name = excluded.name, ceo = excluded.ceo, tel = excluded.tel,
       status = excluded.status, synced_at = excluded.synced_at,
       lat = CASE WHEN offices.addr = excluded.addr THEN offices.lat END,
       lon = CASE WHEN offices.addr = excluded.addr THEN offices.lon END,
       addr = excluded.addr, sgg_cd = excluded.sgg_cd, gu = excluded.gu, adm_cd = excluded.adm_cd, rn_mgt_sn = excluded.rn_mgt_sn,
       udrt_yn = excluded.udrt_yn, bld_mnnm = excluded.bld_mnnm, bld_slno = excluded.bld_slno, dong = excluded.dong`,
  );
  const batches = [];
  for (let i = 0; i < changed.length; i += 50) {
    batches.push(changed.slice(i, i + 50).map((o) => stmt.bind(
      o.sys_reg_no, o.reg_no, o.name, o.ceo, o.tel, o.addr, o.sgg_cd, o.gu, o.dong, o.status,
      o.adm_cd, o.rn_mgt_sn, o.udrt_yn, o.bld_mnnm, o.bld_slno,
    )));
  }
  // 이번 목록에서 빠진 사무소는 바로 숨기지 않고 '확인 중'으로 (수집 누락일 수 있음)
  const gone = env.DB.prepare(`UPDATE offices SET status = '확인 중' WHERE sys_reg_no = ?`);
  if (!missing_skipped) for (let i = 0; i < missing.length; i += 50) batches.push(missing.slice(i, i + 50).map((id) => gone.bind(id)));
  batches.push([env.DB.prepare(
    `INSERT INTO map_meta (k, v, updated_at) VALUES ('last_sync', ?, datetime('now'))
     ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at`,
  ).bind(todayKst())]);
  for (const b of batches) await env.DB.batch(b);
  return {
    total_seoul: total, seoul_offices: incoming.length, open: incoming.filter(isVisible).length,
    changed: changed.length, marked_check: missing_skipped ? 0 : missing.length, missing_skipped,
  };
}

// 좌표 없는 사무소를 한 번에 limit곳씩 (무료 요금제 외부 호출 50번 제한)
// after가 있으면 그 번호 다음부터 차례로(처음 한꺼번에 채울 때), 없으면 무작위로 골라
// 좌표를 못 찾는 곳이 앞을 계속 막지 않게 함
export async function geocodeMissing(env, limit = 40, after = null) {
  if (!env.JUSO_COORD_KEY) throw new Error('JUSO_COORD_KEY가 없어요 (도로명주소 좌표제공 API 키)');
  const base = `SELECT * FROM offices WHERE lat IS NULL AND status = '영업중' AND rn_mgt_sn != ''`;
  const r = after != null
    ? await env.DB.prepare(`${base} AND id > ? ORDER BY id LIMIT ?`).bind(after, limit).all()
    : await env.DB.prepare(`${base} ORDER BY RANDOM() LIMIT ?`).bind(limit).all();
  let ok = 0;
  const failed = [];
  // 도로명주소 API는 짧은 시간에 연달아 부르면 거절해요 ("짧은 시간동안 다량의 주소검색 요청") → 호출 사이에 쉬기
  const gap = Number(env.JUSO_COORD_GAP_MS || 400);
  for (const [i, o] of r.results.entries()) {
    if (i > 0 && gap > 0) await new Promise((wake) => setTimeout(wake, gap));
    try {
      const res = await fetch(`${JUSO_COORD_URL}?${coordParams(o, env.JUSO_COORD_KEY)}`);
      const j = await res.json();
      const c = j?.results?.juso?.[0];
      if (!c?.entX) throw new Error(j?.results?.common?.errorMessage || '좌표 없음');
      const { lat, lon } = utmkToWgs84(Number(c.entX), Number(c.entY));
      await env.DB.prepare('UPDATE offices SET lat = ?, lon = ? WHERE id = ?').bind(lat, lon, o.id).run();
      ok++;
    } catch (e) {
      failed.push({ id: o.id, name: o.name, error: e.message });
    }
  }
  const left = await env.DB.prepare(`SELECT COUNT(*) AS n FROM offices WHERE lat IS NULL AND status = '영업중'`).first();
  const last = r.results.length ? r.results[r.results.length - 1].id : null;
  return { geocoded: ok, failed, left: left.n, checked: r.results.length, last_id: last };
}

// ---- 관리 API (토큰 필요) ----
export async function handleMapAdmin(req, env, url) {
  const p = url.pathname;
  if (p === '/api/map/sync' && req.method === 'POST') return json(await syncOffices(env));
  if (p === '/api/map/geocode' && req.method === 'POST') {
    // 처음 한꺼번에 채울 때는 Mac에서 limit을 늘려 부름 (배포 환경은 외부 호출 한도 때문에 기본 40)
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 40, 1), 300);
    const after = url.searchParams.get('after');
    return json(await geocodeMissing(env, limit, after == null ? null : Number(after)));
  }
  if (p === '/api/map/admin/offices' && req.method === 'GET') {
    const q = `%${url.searchParams.get('q') || ''}%`;
    const r = await env.DB.prepare('SELECT id, name, ceo, reg_no, addr, status, lat, lon FROM offices WHERE name LIKE ? OR addr LIKE ? ORDER BY name LIMIT 30').bind(q, q).all();
    return json(r.results);
  }
  const pm = p.match(/^\/api\/map\/offices\/(\d+)\/(profile|ads)$/);
  if (pm && req.method === 'POST') {
    const id = Number(pm[1]);
    const b = await req.json();
    if (pm[2] === 'profile') {
      const bad = checkAdText(b.intro);
      if (bad.length) return json({ error: `소개글에 쓸 수 없는 말이 있어요: ${bad.join(', ')}` }, 400);
      await env.DB.prepare(
        `INSERT INTO office_profiles (office_id, self_tags, intro, hours, photo_url, tel_override, affiliate) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(office_id) DO UPDATE SET self_tags = excluded.self_tags, intro = excluded.intro, hours = excluded.hours,
           photo_url = excluded.photo_url, tel_override = excluded.tel_override, affiliate = excluded.affiliate, updated_at = datetime('now')`,
      ).bind(id, JSON.stringify(cleanSelfTags(b.self_tags)), b.intro || '', b.hours || '', b.photo_url || '', b.tel_override || null, b.affiliate ? 1 : 0).run();
      return json({ ok: true });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.start_date || '') || !/^\d{4}-\d{2}-\d{2}$/.test(b.end_date || '')) return json({ error: '시작일·종료일을 YYYY-MM-DD로 넣어 주세요' }, 400);
    await env.DB.prepare('INSERT INTO ad_contracts (office_id, plan, start_date, end_date) VALUES (?, ?, ?, ?)')
      .bind(id, b.plan || '', b.start_date, b.end_date).run();
    return json({ ok: true });
  }
  // 중개보수 영수증을 확인한 후기 등록 (영수증 원본은 저장하지 않고 중복검사 값만)
  if (p === '/api/map/reviews' && req.method === 'POST') {
    const b = await req.json();
    if (!PROPERTY_TYPES.includes(b.property_type) || !DEAL_TYPES.includes(b.deal_type)) return json({ error: '매물 종류와 거래 종류를 골라 주세요' }, 400);
    const office = await env.DB.prepare('SELECT reg_no FROM offices WHERE id = ?').bind(Number(b.office_id)).first();
    if (!office) return json({ error: '사무소를 찾을 수 없어요' }, 400);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.receipt_pay_date || '') || !b.receipt_approval_no) return json({ error: '영수증 결제일(YYYY-MM-DD)과 승인번호를 넣어 주세요' }, 400);
    const cm = b.receipt_pay_date.slice(0, 7);
    if (!withinMonths(cm, todayKst())) return json({ error: '최근 12개월 안의 거래만 후기를 받아요' }, 400);
    const hash = await receiptHash(office.reg_no, b.receipt_pay_date, b.receipt_approval_no);
    if (await env.DB.prepare('SELECT id FROM reviews WHERE receipt_hash = ?').bind(hash).first()) return json({ error: '이미 후기가 등록된 영수증이에요' }, 400);
    const sc = ['score_accuracy', 'score_manner', 'score_local'].map((k) => Number(b[k]));
    if (sc.some((v) => !(v >= 1 && v <= 5))) return json({ error: '점수는 1~5로 넣어 주세요' }, 400);
    const r = await env.DB.prepare(
      `INSERT INTO reviews (office_id, author_area, property_type, deal_type, building_name, contract_month, receipt_hash,
         score_accuracy, score_manner, score_local, body, verified_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), '게시')`,
    ).bind(Number(b.office_id), b.author_area || '손님', b.property_type, b.deal_type, b.building_name || null, cm, hash, ...sc, String(b.body || '').slice(0, 1000)).run();
    return json({ id: r.meta.last_row_id });
  }
  const rv = p.match(/^\/api\/map\/reviews\/(\d+)$/);
  if (rv && req.method === 'PATCH') {
    const b = await req.json();
    if (b.status && !['게시', '임시 가림', '제외', '반려'].includes(b.status)) return json({ error: '상태 값이 올바르지 않아요' }, 400);
    // 임시 가림은 최대 30일
    const hidden = b.status === '임시 가림' ? new Date(Date.now() + 9 * 3600e3 + 30 * 86400e3).toISOString().slice(0, 10) : null;
    await env.DB.prepare('UPDATE reviews SET status = COALESCE(?, status), hidden_until = ?, owner_reply = COALESCE(owner_reply, ?) WHERE id = ?')
      .bind(b.status || null, hidden, b.owner_reply || null, Number(rv[1])).run();
    return json({ ok: true });
  }
  if (p === '/api/map/admin/inbox' && req.method === 'GET') {
    const [reports, requests] = await Promise.all([
      env.DB.prepare('SELECT * FROM review_reports WHERE result IS NULL ORDER BY id DESC LIMIT 50').all(),
      env.DB.prepare('SELECT * FROM office_requests ORDER BY id DESC LIMIT 50').all(),
    ]);
    const expired = await env.DB.prepare(`SELECT id, office_id, hidden_until FROM reviews WHERE status = '임시 가림' AND hidden_until < ?`).bind(todayKst()).all();
    return json({ reports: reports.results, requests: requests.results, hidden_expired: expired.results });
  }
  return null;
}

// 매일 새벽 3시(KST): 목록 갱신 / 15분마다: 좌표 채우기
// 임시 가림 30일이 지난 후기는 자동으로 되돌리지 않고 관리 화면에서 사람이 결정
export async function scheduled(event, env) {
  if (event.cron === '0 18 * * *') {
    if (env.SEOUL_API_KEY) await syncOffices(env);
  } else if (env.JUSO_COORD_KEY) {
    await geocodeMissing(env);
  }
}
