// 손님 의뢰 (2번 작업): 휴대폰 인증 → 의뢰 양식·동의 → 가입 사무소 1~3곳 고르기 → 일회용 결과 링크
// REQUESTS_ON=on 이고 MEMBERS_ON=on 일 때만 열림. 문자는 SMS_MODE=mock(기본)이면 실제로 보내지 않고 sms_outbox에만 남김.
import { PROPERTY_TYPES, DEAL_TYPES, distanceM } from './maplib.js';
import { membersOn, memberOfficeIds, adminOfficeId, sha256, normPhone } from './members.js';
import {
  KINDS, MOVE_IN, MAX_OFFICES, REQUEST_DAYS, CONSENT_VERSION, CONSENT_TEXT, AI_NOTICE, PRICE_REFUSAL, BLOCKED_INPUT,
  FIELD_HELP, hasContact, isPriceQuestion, checkRequest, officeView, seal, maskPhone,
} from './reqlib.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export const requestsOn = (env) => membersOn(env) && env.REQUESTS_ON === 'on';
const reqGus = (env) => String(env.REQ_GU || '강서구').split(',').map((s) => s.trim()).filter(Boolean);
const keepDays = (env) => Math.max(1, Math.min(90, Number(env.CHAT_KEEP_DAYS) || 7));
const randomToken = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
const phoneHash = (env, phone) => sha256(`phone:${env.DATA_KEY || ''}:${normPhone(phone)}`);
const ip = (req) => req.headers.get('cf-connecting-ip') || 'local';

// 의뢰를 받을 수 있는 사무소: 승인된 회원 사무소 + 우리(길벗) 사무소
async function participatingIds(env) {
  const ids = await memberOfficeIds(env);
  const own = await adminOfficeId(env).catch(() => null);
  if (own) ids.add(own);
  return ids;
}

// 동 안 사무소들의 평균 위치에서 가까운 순. 광고비와 관계없음
export async function nearbyMembers(env, gu, dong) {
  const ids = await participatingIds(env);
  if (!ids.size) return [];
  const rows = (await env.DB.prepare(
    `SELECT id, name, addr, dong, lat, lon FROM offices WHERE gu = ? AND status = '영업중'`,
  ).bind(gu).all()).results;
  const inDong = rows.filter((o) => o.dong === dong && o.lat != null);
  const c = inDong.length
    ? { lat: inDong.reduce((s, o) => s + o.lat, 0) / inDong.length, lon: inDong.reduce((s, o) => s + o.lon, 0) / inDong.length }
    : null;
  return rows.filter((o) => ids.has(o.id))
    .map((o) => ({ id: o.id, name: o.name, addr: o.addr, dong: o.dong, dist_m: c && o.lat != null ? Math.round(distanceM(c, o)) : null }))
    .sort((a, b) => (a.dist_m ?? 1e9) - (b.dist_m ?? 1e9) || a.name.localeCompare(b.name, 'ko'))
    .slice(0, 20);
}

// 문자: 지금은 모의 발송만 (sms_outbox). 실제 업체는 가입 뒤에 붙임
export async function sendSms(env, phone, body, kind) {
  if ((env.SMS_MODE || 'mock') !== 'mock') throw new Error('실제 문자 발송은 아직 연결 전이에요');
  await env.DB.prepare('INSERT INTO sms_outbox (to_masked, body, kind) VALUES (?, ?, ?)').bind(maskPhone(normPhone(phone)), body, kind).run();
}

// AI 도움말: 가격 질문·연락처는 AI에 보내지 않음. 키가 없으면 정해진 도움말
async function helpAnswer(env, field, question) {
  const q = String(question || '').trim().slice(0, 200);
  if (q && hasContact(q)) return { answer: BLOCKED_INPUT, source: 'blocked', keep: false };
  if (q && isPriceQuestion(q)) return { answer: PRICE_REFUSAL, source: 'rule', keep: true, q };
  const base = FIELD_HELP[field] || '칸마다 옆의 물음표를 누르면 채우는 법을 알려 드려요.';
  if (!q || !env.ANTHROPIC_API_KEY) return { answer: base, source: 'fixed', keep: !!q, q };
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: env.AI_MODEL || 'claude-haiku-5-5',
        max_tokens: 300,
        system: '너는 부동산 의뢰 양식의 칸 채우기만 돕는 안내원이다. 한국어로 두세 문장, 쉬운 말로 답한다. '
          + '가격·시세·조건을 정하거나 조언하지 않는다. 중개사무소를 추천하거나 평가하지 않는다. 법률·세금 판단을 하지 않는다. '
          + '연락처나 주소를 묻지도 적지도 않는다. 양식과 관계없는 질문이면 양식 칸에 관한 질문만 도울 수 있다고 답한다. '
          + `지금 칸: ${field || '전체'}. 칸 설명: ${base}`,
        messages: [{ role: 'user', content: q }],
      }),
    });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('').trim();
    // 답에도 연락처·금액 조언이 섞이면 정해진 도움말로 바꿈
    if (!text || hasContact(text) || /\d[\d,.]*\s*(억|천만|만\s*원|원)/.test(text) || isPriceQuestion(text)) return { answer: base, source: 'fixed', keep: true, q };
    return { answer: text.slice(0, 500), source: 'ai', keep: true, q };
  } catch {
    return { answer: base, source: 'fixed', keep: true, q };
  }
}

async function verifiedPhone(env, token) {
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT id, phone_hash FROM phone_codes WHERE verified_hash = ? AND used = 0 AND verified_until > datetime('now')`,
  ).bind(await sha256(token)).first();
  return row;
}

export async function handleRequestsPublic(req, env, url) {
  if (!url.pathname.startsWith('/api/req')) return null;
  if (!requestsOn(env)) return json({ error: 'not found' }, 404);
  const p = url.pathname;

  if (p === '/api/req/meta' && req.method === 'GET') {
    return json({
      gus: reqGus(env), kinds: KINDS, property_types: PROPERTY_TYPES, deal_types: DEAL_TYPES, move_in: MOVE_IN,
      max_offices: MAX_OFFICES, request_days: REQUEST_DAYS, consent_version: CONSENT_VERSION, consent_text: CONSENT_TEXT,
      ai_notice: AI_NOTICE, help: FIELD_HELP, sms_mock: (env.SMS_MODE || 'mock') === 'mock',
    });
  }
  if (p === '/api/req/areas' && req.method === 'GET') {
    const gu = url.searchParams.get('gu') || reqGus(env)[0];
    if (!reqGus(env).includes(gu)) return json({ error: '지금은 받지 않는 구예요' }, 400);
    const r = await env.DB.prepare(
      `SELECT DISTINCT dong FROM offices WHERE gu = ? AND dong IS NOT NULL AND dong <> '' ORDER BY dong`,
    ).bind(gu).all();
    return json(r.results.map((x) => x.dong));
  }
  if (p === '/api/req/offices' && req.method === 'GET') {
    const gu = url.searchParams.get('gu') || reqGus(env)[0];
    if (!reqGus(env).includes(gu)) return json({ error: '지금은 받지 않는 구예요' }, 400);
    return json(await nearbyMembers(env, gu, url.searchParams.get('dong') || ''));
  }
  if (p === '/api/req/help' && req.method === 'POST') {
    const b = await req.json();
    const a = await helpAnswer(env, String(b.field || ''), b.question);
    if (a.keep && a.q) {
      await env.DB.prepare('INSERT INTO help_logs (field, question, answer, source) VALUES (?, ?, ?, ?)')
        .bind(String(b.field || '').slice(0, 30), a.q, a.answer, a.source).run();
    }
    return json({ answer: a.answer, source: a.source });
  }

  if (!env.DATA_KEY) return json({ error: '아직 의뢰를 받을 준비가 안 됐어요 (암호화 키 없음)' }, 503);

  if (p === '/api/req/phone/start' && req.method === 'POST') {
    const b = await req.json();
    const phone = normPhone(b.phone);
    if (!/^01\d{8,9}$/.test(phone)) return json({ error: '휴대폰 번호를 확인해 주세요' }, 400);
    const ph = await phoneHash(env, phone);
    // 번호마다 1분에 1번·하루 5번, 접속 주소마다 하루 20번 (문자 요금 낭비·도용 막기)
    const iph = await sha256('ip:' + ip(req));
    const recent = await env.DB.prepare(
      `SELECT
         SUM(CASE WHEN phone_hash = ?1 AND created_at > datetime('now', '-60 seconds') THEN 1 ELSE 0 END) AS last_min,
         SUM(CASE WHEN phone_hash = ?1 AND created_at > datetime('now', '-1 day') THEN 1 ELSE 0 END) AS last_day,
         SUM(CASE WHEN ip_hash = ?2 AND created_at > datetime('now', '-1 day') THEN 1 ELSE 0 END) AS ip_day
       FROM phone_codes WHERE phone_hash = ?1 OR ip_hash = ?2`,
    ).bind(ph, iph).first();
    if ((recent?.last_min || 0) > 0) return json({ error: '1분 뒤에 다시 받아 주세요' }, 429);
    if ((recent?.last_day || 0) >= 5 || (recent?.ip_day || 0) >= 20) return json({ error: '오늘은 인증번호를 더 보낼 수 없어요' }, 429);
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
    await env.DB.prepare(
      `INSERT INTO phone_codes (phone_hash, ip_hash, code_hash, expires_at) VALUES (?, ?, ?, datetime('now', '+5 minutes'))`,
    ).bind(ph, iph, await sha256(`code:${ph}:${code}`)).run();
    await sendSms(env, phone, `[그레이트에이치] 인증번호 ${code} (5분 안에 입력)`, '인증');
    return json({ ok: true, sms_mock: (env.SMS_MODE || 'mock') === 'mock' });
  }
  if (p === '/api/req/phone/verify' && req.method === 'POST') {
    const b = await req.json();
    const ph = await phoneHash(env, b.phone);
    const row = await env.DB.prepare(
      `SELECT id, code_hash, attempts FROM phone_codes WHERE phone_hash = ? AND verified_hash IS NULL AND expires_at > datetime('now')
        ORDER BY id DESC LIMIT 1`,
    ).bind(ph).first();
    if (!row) return json({ error: '인증번호를 다시 받아 주세요' }, 400);
    if (row.attempts >= 5) return json({ error: '틀린 횟수가 많아요. 인증번호를 다시 받아 주세요' }, 429);
    if ((await sha256(`code:${ph}:${String(b.code || '').trim()}`)) !== row.code_hash) {
      await env.DB.prepare('UPDATE phone_codes SET attempts = attempts + 1 WHERE id = ?').bind(row.id).run();
      return json({ error: '인증번호가 맞지 않아요' }, 400);
    }
    const token = randomToken();
    await env.DB.prepare(`UPDATE phone_codes SET verified_hash = ?, verified_until = datetime('now', '+30 minutes') WHERE id = ?`)
      .bind(await sha256(token), row.id).run();
    return json({ ok: true, phone_token: token });
  }

  if (p === '/api/req' && req.method === 'POST') {
    const b = await req.json();
    const v = await verifiedPhone(env, b.phone_token);
    if (!v || v.phone_hash !== (await phoneHash(env, b.phone))) return json({ error: '휴대폰 인증을 먼저 해 주세요' }, 400);
    const { errs, r } = checkRequest(b, { gus: reqGus(env) });
    if (errs.length) return json({ error: errs.join(' / '), errors: errs }, 400);
    const allowed = new Set((await nearbyMembers(env, r.gu, r.dong)).map((o) => o.id));
    if (r.offices.some((id) => !allowed.has(id))) return json({ error: '고를 수 없는 사무소가 있어요' }, 400);
    // 같은 번호로 진행 중인 의뢰는 3건까지
    const open = await env.DB.prepare(`SELECT COUNT(*) AS n FROM requests WHERE phone_hash = ? AND status = '접수'`).bind(v.phone_hash).first();
    if ((open?.n || 0) >= 3) return json({ error: '진행 중인 의뢰가 3건이에요. 끝난 뒤에 새로 맡겨 주세요' }, 400);

    const token = randomToken();
    const ins = await env.DB.prepare(
      `INSERT INTO requests (kind, gu, dong, property_type, deal_type, price_min, price_max, monthly_max, area_min, area_max,
         move_in, memo, slots, phone_hash, result_hash, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', ?))`,
    ).bind(r.kind, r.gu, r.dong, r.property_type, r.deal_type, r.price_min, r.price_max, r.monthly_max, r.area_min, r.area_max,
      r.move_in, r.memo, JSON.stringify(r.slots), v.phone_hash, await sha256(token), `+${REQUEST_DAYS} days`).run();
    const id = ins.meta.last_row_id;
    await env.DB.batch([
      env.DB.prepare('INSERT INTO request_private (request_id, phone_enc, addr_enc) VALUES (?, ?, ?)')
        .bind(id, await seal(env, normPhone(b.phone)), await seal(env, r.addr)),
      env.DB.prepare(`INSERT INTO consents (subject, request_id, kind, version) VALUES ('손님', ?, '수집·이용', ?)`).bind(id, CONSENT_VERSION),
      env.DB.prepare('UPDATE phone_codes SET used = 1 WHERE id = ?').bind(v.id),
      ...r.offices.map((oid) => env.DB.prepare(`INSERT INTO deliveries (request_id, office_id) VALUES (?, ?)`).bind(id, oid)),
    ]);
    const link = `${url.origin}/r.html?t=${token}`;
    await sendSms(env, b.phone, `[그레이트에이치] 의뢰가 접수됐어요. 사무소 답은 여기서 보세요: ${link}`, '접수');
    return json({ ok: true, id, result_token: token, result_url: link });
  }

  if (p === '/api/req/result' && req.method === 'GET') {
    const row = await requestByToken(env, url.searchParams.get('t'));
    if (!row) return json({ error: '링크가 맞지 않거나 기간이 끝났어요' }, 404);
    const d = await env.DB.prepare(
      `SELECT d.office_id, o.name, d.status, d.slot FROM deliveries d JOIN offices o ON o.id = d.office_id WHERE d.request_id = ? ORDER BY d.id`,
    ).bind(row.id).all();
    return json({ request: { ...officeView(row), status: row.status }, offices: d.results });
  }
  if (p === '/api/req/cancel' && req.method === 'POST') {
    const b = await req.json();
    const row = await requestByToken(env, b.t);
    if (!row) return json({ error: '링크가 맞지 않거나 기간이 끝났어요' }, 404);
    await purgeRequest(env, row.id, '취소');
    return json({ ok: true });
  }
  return json({ error: 'not found' }, 404);
}

async function requestByToken(env, t) {
  if (!t || !/^[0-9a-f]{48}$/.test(t)) return null;
  return env.DB.prepare(`SELECT * FROM requests WHERE result_hash = ? AND status IN ('접수', '만남 확정')`).bind(await sha256(t)).first();
}

// 의뢰를 끝내며 개인정보를 지움: 연락처·주소·메모·방문 시간. 통계용 칸(구·동·종류·거래)만 남김
export async function purgeRequest(env, id, status) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM request_private WHERE request_id = ?').bind(id),
    env.DB.prepare(`UPDATE requests SET status = ?, memo = NULL, slots = '[]', phone_hash = 'deleted', result_hash = 'deleted-' || id,
                      price_min = NULL, price_max = NULL, monthly_max = NULL, area_min = NULL, area_max = NULL WHERE id = ?`).bind(status, id),
    env.DB.prepare(`UPDATE deliveries SET status = CASE WHEN status IN ('전달 전', '전달') THEN '만료' ELSE status END, slot = NULL WHERE request_id = ?`).bind(id),
  ]);
}

// 15분마다: 7일 지난 의뢰 파기, 인증번호·모의 문자·도움말 기록 정리
export async function purgeExpired(env) {
  const due = (await env.DB.prepare(`SELECT id FROM requests WHERE status = '접수' AND expires_at < datetime('now') LIMIT 200`).all()).results;
  for (const r of due) await purgeRequest(env, r.id, '만료');
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM phone_codes WHERE created_at < datetime('now', '-1 day')`),
    env.DB.prepare(`DELETE FROM sms_outbox WHERE created_at < datetime('now', '-1 day')`),
    env.DB.prepare(`DELETE FROM help_logs WHERE created_at < datetime('now', ?)`).bind(`-${keepDays(env)} days`),
  ]);
  return due.length;
}

// 관리자: 모의 문자함 (실제로 나간 문자 없음)
export async function handleRequestsAdmin(req, env, url, who) {
  if (!url.pathname.startsWith('/api/admin/req')) return null;
  if (who.role !== 'admin') return json({ error: '관리자만 쓸 수 있어요' }, 403);
  if (url.pathname === '/api/admin/req/outbox' && req.method === 'GET') {
    return json((await env.DB.prepare('SELECT * FROM sms_outbox ORDER BY id DESC LIMIT 50').all()).results);
  }
  if (url.pathname === '/api/admin/req/purge' && req.method === 'POST') {
    return json({ purged: await purgeExpired(env) });
  }
  return json({ error: 'not found' }, 404);
}
