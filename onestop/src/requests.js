// 손님 의뢰 (2번 작업): 휴대폰 인증 → 의뢰 양식·동의 → 가입 사무소 1~3곳 고르기 → 일회용 결과 링크
// REQUESTS_ON=on 이고 MEMBERS_ON=on 일 때만 열림. 문자는 SMS_MODE=mock(기본)이면 실제로 보내지 않고 sms_outbox에만 남김.
import { PROPERTY_TYPES, DEAL_TYPES, distanceM } from './maplib.js';
import { membersOn, memberOfficeIds, adminOfficeId, sha256, normPhone, officeInfo } from './members.js';
import {
  KINDS, MOVE_IN, MAX_OFFICES, REQUEST_DAYS, CONSENT_VERSION, CONSENT_TEXT, AI_NOTICE, PRICE_REFUSAL, BLOCKED_INPUT,
  FIELD_HELP, hasContact, isPriceQuestion, checkRequest, officeView, seal, unseal, maskPhone, CONTACT_CONSENT_TEXT, DB_CONSENT_TEXT,
} from './reqlib.js';
import { formsOn, prepareAnswers, officeAnswers, sealAnswers, unsealAnswers, handleFormsPublic, handleOfficeForm, handleFillPublic } from './reqforms.js';
import { REQ_TYPES, FORMS_GROUPS, answersToProperty } from './forms.js';
export { handleOfficeForm };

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

// 사무소 알림: 방식(이메일+웹푸시 / 문자)은 사용자가 정한 뒤 붙임. 지금은 모의 문자함에 사무소 번호로만 남김
export async function notifyOffice(env, officeId, body, kind) {
  await env.DB.prepare('INSERT INTO sms_outbox (to_masked, body, kind) VALUES (?, ?, ?)').bind(`사무소 #${officeId}`, body, kind).run();
}
async function officeContact(env, officeId) {
  const own = await adminOfficeId(env).catch(() => null);
  return officeInfo(env, { role: own === officeId ? 'admin' : 'member', office_id: officeId });
}

// AI 도움말: 가격 질문·연락처는 AI에 보내지 않음. 키가 없으면 정해진 도움말
async function helpAnswer(env, field, question, aiAllowed = true) {
  const q = String(question || '').trim().slice(0, 200);
  if (q && hasContact(q)) return { answer: BLOCKED_INPUT, source: 'blocked', keep: false };
  if (q && isPriceQuestion(q)) return { answer: PRICE_REFUSAL, source: 'rule', keep: true, q };
  const base = FIELD_HELP[field] || '칸마다 옆의 물음표를 누르면 채우는 법을 알려 드려요.';
  if (!q || !env.ANTHROPIC_API_KEY || !aiAllowed) return { answer: base, source: 'fixed', keep: !!q, q };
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
      gus: reqGus(env), kinds: KINDS, property_types: formsOn(env) ? REQ_TYPES : PROPERTY_TYPES, deal_types: DEAL_TYPES, move_in: MOVE_IN,
      forms_on: formsOn(env), ...(formsOn(env) ? { groups: FORMS_GROUPS } : {}),
      max_offices: MAX_OFFICES, request_days: REQUEST_DAYS, consent_version: CONSENT_VERSION, consent_text: CONSENT_TEXT,
      ai_notice: AI_NOTICE, help: FIELD_HELP, sms_mock: (env.SMS_MODE || 'mock') === 'mock',
    });
  }
  const fp = await handleFormsPublic(req, env, url, async (gu, dong) => (await nearbyMembers(env, gu, dong)).map((o) => o.id));
  if (fp) return fp;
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
    const iph = await sha256('ip:' + ip(req));
    const used = await env.DB.prepare(`SELECT COUNT(*) AS n FROM help_logs WHERE ip_hash = ? AND source = 'ai' AND created_at > datetime('now', '-1 day')`)
      .bind(iph).first();
    const a = await helpAnswer(env, String(b.field || ''), b.question, (used?.n || 0) < 20);
    if (a.keep && a.q) {
      await env.DB.prepare('INSERT INTO help_logs (field, question, answer, source, ip_hash) VALUES (?, ?, ?, ?, ?)')
        .bind(String(b.field || '').slice(0, 30), a.q, a.answer, a.source, iph).run();
    }
    return json({ answer: a.answer, source: a.source });
  }

  if (!env.DATA_KEY) return json({ error: '아직 의뢰를 받을 준비가 안 됐어요 (암호화 키 없음)' }, 503);
  const fl = await handleFillPublic(req, env, url, await sha256('ip:' + ip(req)));
  if (fl) return fl;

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
    const { errs, r } = checkRequest(b, { gus: reqGus(env), types: formsOn(env) ? REQ_TYPES : PROPERTY_TYPES });
    if (errs.length) return json({ error: errs.join(' / '), errors: errs }, 400);
    const allowed = new Set((await nearbyMembers(env, r.gu, r.dong)).map((o) => o.id));
    if (r.offices.some((id) => !allowed.has(id))) return json({ error: '고를 수 없는 사무소가 있어요' }, 400);
    // (2단계) 물건 종류별 양식 답. 광고 필수 칸이 비어도 접수는 됨
    let fa = null;
    if (formsOn(env)) {
      fa = await prepareAnswers(env, r, b);
      if (fa.errs.length) return json({ error: fa.errs.join(' / '), errors: fa.errs }, 400);
    }
    // 같은 번호로 진행 중인 의뢰는 3건까지
    const open = await env.DB.prepare(`SELECT COUNT(*) AS n FROM requests WHERE phone_hash = ? AND status = '접수'`).bind(v.phone_hash).first();
    if ((open?.n || 0) >= 3) return json({ error: '진행 중인 의뢰가 3건이에요. 끝난 뒤에 새로 맡겨 주세요' }, 400);

    const token = randomToken();
    const ins = await env.DB.prepare(
      `INSERT INTO requests (kind, gu, dong, property_type, deal_type, price_min, price_max, monthly_max, area_min, area_max,
         move_in, memo, slots, phone_hash, result_hash, expires_at, form_ver, answers, missing_ad)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', ?), ?, ?, ?)`,
    ).bind(r.kind, r.gu, r.dong, r.property_type, r.deal_type, r.price_min, r.price_max, r.monthly_max, r.area_min, r.area_max,
      r.move_in, r.memo, JSON.stringify(r.slots), v.phone_hash, await sha256(token), `+${REQUEST_DAYS} days`,
      fa ? fa.form.base_version : null, fa ? JSON.stringify(fa.open) : null, fa ? JSON.stringify(fa.missing_ad) : null).run();
    const id = ins.meta.last_row_id;
    await env.DB.batch([
      env.DB.prepare('INSERT INTO request_private (request_id, phone_enc, addr_enc, answers_enc) VALUES (?, ?, ?, ?)')
        .bind(id, await seal(env, normPhone(b.phone)), await seal(env, r.addr), fa ? await sealAnswers(env, fa.priv) : null),
      env.DB.prepare(`INSERT INTO consents (subject, request_id, kind, version) VALUES ('손님', ?, '수집·이용', ?)`).bind(id, CONSENT_VERSION),
      env.DB.prepare('UPDATE phone_codes SET used = 1 WHERE id = ?').bind(v.id),
      ...r.offices.map((oid) => env.DB.prepare(
        `INSERT INTO deliveries (request_id, office_id, status, sent_at, office_form_ver, extra_answers, ask_later)
         VALUES (?, ?, '전달', datetime('now'), ?, ?, ?)`).bind(id, oid,
        fa ? (fa.form.office_versions[oid] ?? 0) : null,
        fa && fa.extra[oid] ? JSON.stringify(fa.extra[oid]) : null,
        fa && fa.askLater[oid]?.length ? JSON.stringify(fa.askLater[oid]) : null)),
    ]);
    for (const oid of r.offices) {
      await notifyOffice(env, oid, `[그레이트에이치] 새 손님 의뢰: ${r.dong} ${r.property_type} ${r.deal_type} (${r.kind}). 원스톱에서 수락·거절해 주세요.`, '새 의뢰');
    }
    const link = `${url.origin}/r.html?t=${token}`;
    await sendSms(env, b.phone, `[그레이트에이치] 의뢰가 접수됐어요. 사무소 답은 여기서 보세요: ${link}`, '접수');
    return json({ ok: true, id, result_token: token, result_url: link });
  }

  if (p === '/api/req/result' && req.method === 'GET') {
    const row = await requestByToken(env, url.searchParams.get('t'));
    if (!row) return json({ error: '링크가 맞지 않거나 기간이 끝났어요' }, 404);
    const d = (await env.DB.prepare(
      `SELECT d.office_id, o.name, d.status, d.slot, d.note FROM deliveries d JOIN offices o ON o.id = d.office_id WHERE d.request_id = ? ORDER BY d.id`,
    ).bind(row.id).all()).results;
    for (const x of d) {
      if (x.status === '선택됨') { const c = await officeContact(env, x.office_id); x.contact = { name: c.name, tel: c.tel, addr: c.addr }; }
    }
    const dbc = await hasDbConsent(env, row.id, d.find((x) => x.status === '선택됨')?.office_id);
    return json({ request: { ...officeView(row), status: row.status }, offices: d, contact_consent_text: CONTACT_CONSENT_TEXT,
      db_consent_text: DB_CONSENT_TEXT, db_consent: dbc, can_db_consent: row.kind === '내놓기' && row.status === '만남 확정' && !dbc });
  }
  if (p === '/api/req/choose' && req.method === 'POST') {
    const b = await req.json();
    const row = await requestByToken(env, b.t);
    if (!row) return json({ error: '링크가 맞지 않거나 기간이 끝났어요' }, 404);
    if (!b.consent_contact) return json({ error: '연락처 전달에 동의해 주세요' }, 400);
    const d = await env.DB.prepare(`SELECT * FROM deliveries WHERE request_id = ? AND office_id = ? AND status = '수락'`)
      .bind(row.id, Number(b.office_id)).first();
    if (!d) return json({ error: '수락한 사무소만 고를 수 있어요' }, 400);
    // 한 의뢰에 확정은 한 번만 (동시에 눌러도 하나만 통과)
    const upd = await env.DB.prepare(
      `UPDATE requests SET status = '만남 확정', expires_at = datetime(max(datetime('now'), ?), '+7 days') WHERE id = ? AND status = '접수'`,
    ).bind(`${d.slot.slice(0, 10)} 23:59:59`, row.id).run();
    if (upd.meta.changes !== 1) return json({ error: '이미 만날 사무소를 고르셨어요' }, 409);
    await env.DB.batch([
      env.DB.prepare(`UPDATE deliveries SET status = '선택됨', answered_at = COALESCE(answered_at, datetime('now')) WHERE id = ?`).bind(d.id),
      env.DB.prepare(`UPDATE deliveries SET status = '안 고름' WHERE request_id = ? AND id <> ? AND status IN ('전달', '수락')`).bind(row.id, d.id),
      env.DB.prepare(`INSERT INTO consents (subject, request_id, office_id, kind, version) VALUES ('손님', ?, ?, '연락처 전달', ?)`)
        .bind(row.id, d.office_id, CONSENT_VERSION),
    ]);
    const c = await officeContact(env, d.office_id);
    const priv = await env.DB.prepare('SELECT phone_enc FROM request_private WHERE request_id = ?').bind(row.id).first();
    await notifyOffice(env, d.office_id, `[그레이트에이치] 손님이 만나기로 했어요: ${d.slot}. 원스톱에서 연락처를 확인해 주세요.`, '만남 확정');
    if (priv) await sendSms(env, await unseal(env, priv.phone_enc), `[그레이트에이치] ${c.name}와 ${d.slot}에 만나기로 했어요. 전화 ${c.tel || ''}`, '만남 확정');
    return json({ ok: true, office: { name: c.name, tel: c.tel, addr: c.addr }, slot: d.slot });
  }
  // (4번) 내놓기 손님: 만날 사무소가 고객 장부·광고 준비에 쓰는 데 따로 동의
  if (p === '/api/req/consent-db' && req.method === 'POST') {
    const b = await req.json();
    const row = await requestByToken(env, b.t);
    if (!row) return json({ error: '링크가 맞지 않거나 기간이 끝났어요' }, 404);
    if (row.kind !== '내놓기' || row.status !== '만남 확정') return json({ error: '사무소와 만나기로 한 내놓기 의뢰만 동의할 수 있어요' }, 400);
    if (!b.consent_db) return json({ error: '동의 칸을 체크해 주세요' }, 400);
    const chosen = await env.DB.prepare(`SELECT office_id FROM deliveries WHERE request_id = ? AND status = '선택됨'`).bind(row.id).first();
    if (!chosen) return json({ error: '만날 사무소가 없어요' }, 400);
    if (!(await hasDbConsent(env, row.id, chosen.office_id))) {
      await env.DB.prepare(`INSERT INTO consents (subject, request_id, office_id, kind, version) VALUES ('손님', ?, ?, '고객 DB·광고 준비', ?)`)
        .bind(row.id, chosen.office_id, CONSENT_VERSION).run();
      await notifyOffice(env, chosen.office_id, '[그레이트에이치] 손님이 물건을 고객 장부에 올리는 데 동의했어요. 원스톱에서 가져올 수 있어요.', 'DB 동의');
    }
    return json({ ok: true });
  }
  if (p === '/api/req/cancel' && req.method === 'POST') {
    const b = await req.json();
    const row = await requestByToken(env, b.t);
    if (!row) return json({ error: '링크가 맞지 않거나 기간이 끝났어요' }, 404);
    const chosen = await env.DB.prepare(`SELECT office_id, slot FROM deliveries WHERE request_id = ? AND status = '선택됨'`).bind(row.id).first();
    await purgeRequest(env, row.id, '취소');
    if (chosen) await notifyOffice(env, chosen.office_id, `[그레이트에이치] 손님이 ${chosen.slot} 약속을 취소했어요.`, '취소');
    return json({ ok: true });
  }
  return json({ error: 'not found' }, 404);
}

async function hasDbConsent(env, requestId, officeId) {
  if (!officeId) return false;
  return !!(await env.DB.prepare(`SELECT 1 FROM consents WHERE request_id = ? AND office_id = ? AND kind = '고객 DB·광고 준비'`)
    .bind(requestId, officeId).first());
}

async function requestByToken(env, t) {
  if (!t || !/^[0-9a-f]{48}$/.test(t)) return null;
  return env.DB.prepare(`SELECT * FROM requests WHERE result_hash = ? AND status IN ('접수', '만남 확정') AND expires_at > datetime('now')`).bind(await sha256(t)).first();
}

// 의뢰를 끝내며 개인정보를 지움: 연락처·주소·메모·방문 시간. 통계용 칸(구·동·종류·거래)만 남김
export async function purgeRequest(env, id, status) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM request_private WHERE request_id = ?').bind(id),
    env.DB.prepare(`UPDATE requests SET status = ?, memo = NULL, slots = '[]', phone_hash = 'deleted', result_hash = 'deleted-' || id,
                      price_min = NULL, price_max = NULL, monthly_max = NULL, area_min = NULL, area_max = NULL,
                      answers = NULL, missing_ad = NULL WHERE id = ?`).bind(status, id),
    env.DB.prepare(`UPDATE deliveries SET status = CASE WHEN status IN ('전달 전', '전달', '수락') THEN '만료' ELSE status END, note = NULL,
                      extra_answers = NULL, ask_later = NULL WHERE request_id = ?`).bind(id),
  ]);
}

// 15분마다: 7일 지난 의뢰 파기, 인증번호·모의 문자·도움말 기록 정리
export async function purgeExpired(env) {
  const due = (await env.DB.prepare(`SELECT id, status FROM requests WHERE status IN ('접수', '만남 확정') AND expires_at < datetime('now') LIMIT 200`).all()).results;
  for (const r of due) await purgeRequest(env, r.id, r.status === '만남 확정' ? '끝남' : '만료');
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM phone_codes WHERE created_at < datetime('now', '-1 day')`),
    env.DB.prepare(`DELETE FROM sms_outbox WHERE created_at < datetime('now', '-1 day')`),
    env.DB.prepare(`DELETE FROM help_logs WHERE created_at < datetime('now', ?)`).bind(`-${keepDays(env)} days`),
    env.DB.prepare(`DELETE FROM member_sessions WHERE expires_at < datetime('now')`),
    // 승인·거절 안 된 채 30일 지난 가입 서류 사진도 지움
    env.DB.prepare(`DELETE FROM member_docs WHERE created_at < datetime('now', '-30 days')`),
    // 공공 API 보관본은 24시간, 조회 수 기록은 하루
    env.DB.prepare(`DELETE FROM api_cache WHERE hour < strftime('%Y-%m-%dT%H', 'now', '-24 hours')`),
    env.DB.prepare(`DELETE FROM fill_log WHERE hour < strftime('%Y-%m-%dT%H', 'now', '-1 day')`),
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

// ---- 중개사(회원·관리자 사무소): 받은 의뢰 보기, 수락(시간 고르기)·거절 ----
export async function handleOfficeRequests(req, env, url, who) {
  if (!url.pathname.startsWith('/api/office/requests')) return null;
  if (!requestsOn(env)) return json({ error: 'not found' }, 404);
  if (!who.office_id) return json({ error: '사무소가 정해지지 않았어요' }, 400);
  if (url.pathname === '/api/office/requests' && req.method === 'GET') {
    const rows = (await env.DB.prepare(
      `SELECT d.id AS delivery_id, d.status AS my_status, d.slot AS my_slot, d.note AS my_note, d.sent_at, d.imported_property_id,
              d.extra_answers, d.ask_later, r.*
         FROM deliveries d JOIN requests r ON r.id = d.request_id
        WHERE d.office_id = ? ORDER BY d.id DESC LIMIT 100`,
    ).bind(who.office_id).all()).results;
    const out = [];
    for (const r of rows) {
      const v = { ...officeView(r), status: r.status, delivery_id: r.delivery_id, my_status: r.my_status, my_slot: r.my_slot, my_note: r.my_note,
        imported_property_id: r.imported_property_id > 0 ? r.imported_property_id : null };
      delete v.answers; delete v.missing_ad;
      const fa = officeAnswers(r, who.office_id);
      if (fa) v.form = fa;
      // 손님이 이 사무소를 고르고 연락처 전달에 동의한 뒤에만 번호·물건 주소가 보임
      if (r.my_status === '선택됨' && r.status === '만남 확정') {
        const priv = await env.DB.prepare('SELECT phone_enc, addr_enc, answers_enc FROM request_private WHERE request_id = ?').bind(r.id).first();
        if (priv) {
          v.customer = { phone: await unseal(env, priv.phone_enc), addr: await unseal(env, priv.addr_enc) };
          const pa = await unsealAnswers(env, priv.answers_enc);
          if (pa.bld_nm) v.customer.bld_nm = pa.bld_nm.v;
        }
        v.db_consent = await hasDbConsent(env, r.id, who.office_id);
      }
      out.push(v);
    }
    return json(out);
  }
  // (4번) 손님이 고객 DB·광고 준비에 동의한 내놓기 의뢰 → 이 사무소 원스톱 매물로 한 번 가져오기
  const im = url.pathname.match(/^\/api\/office\/requests\/(\d+)\/import$/);
  if (im && req.method === 'POST') {
    const d = await env.DB.prepare(
      `SELECT d.*, r.kind, r.status AS rstatus, r.deal_type, r.price_min, r.price_max, r.monthly_max, r.answers, r.form_ver,
              r.property_type, r.area_min, r.area_max, r.move_in
         FROM deliveries d JOIN requests r ON r.id = d.request_id WHERE d.id = ? AND d.office_id = ?`,
    ).bind(Number(im[1]), who.office_id).first();
    if (!d) return json({ error: '의뢰를 찾을 수 없어요' }, 404);
    if (d.status !== '선택됨' || d.rstatus !== '만남 확정' || d.kind !== '내놓기') return json({ error: '만나기로 한 내놓기 의뢰만 가져올 수 있어요' }, 400);
    if (!(await hasDbConsent(env, d.request_id, who.office_id))) return json({ error: '손님이 고객 장부 등록에 아직 동의하지 않았어요' }, 403);
    const priv = await env.DB.prepare('SELECT phone_enc, addr_enc, answers_enc FROM request_private WHERE request_id = ?').bind(d.request_id).first();
    if (!priv) return json({ error: '기한이 지나 손님 정보가 지워졌어요' }, 409);
    const lock = await env.DB.prepare('UPDATE deliveries SET imported_property_id = -1 WHERE id = ? AND imported_property_id IS NULL').bind(d.id).run();
    if (lock.meta.changes !== 1) return json({ error: '이미 가져왔어요' }, 409);
    try {
    const phone = await unseal(env, priv.phone_enc);
    await env.DB.prepare(
      `INSERT INTO customers (office_id, name, phone, consent_at, consent_note) VALUES (?, ?, ?, datetime('now'), ?)
       ON CONFLICT(office_id, phone) DO UPDATE SET consent_at = excluded.consent_at, consent_note = excluded.consent_note`,
    ).bind(who.office_id, `AI 비서 손님 #${d.request_id}`, phone, `AI 비서 의뢰 #${d.request_id}: 고객 장부·광고 준비 동의 (${CONSENT_VERSION})`).run();
    const cust = await env.DB.prepare('SELECT id FROM customers WHERE office_id = ? AND phone = ?').bind(who.office_id, phone).first();
    // (2단계) 손님이 적은 종류별 칸도 매물 칸으로 (대장 확인은 원스톱에서 다시)
    const extraCols = d.form_ver ? answersToProperty(JSON.parse(d.answers || '{}'), await unsealAnswers(env, priv.answers_enc)) : {};
    // 손님이 고른 종류·입주 시기, 면적(대장으로 채워 최소=최대일 때만 전용면적으로)도 함께. 원스톱에서 대장으로 다시 확인
    const base = {
      unit_purps: d.property_type || null,
      excl_area: d.area_min != null && d.area_min === d.area_max ? d.area_min : null,
      move_in: d.move_in || null,
    };
    for (const k of Object.keys(base)) if (base[k] === null || k in extraCols) delete base[k];
    const cols = ['office_id', 'customer_id', 'road_addr', 'deal_type', 'price', 'monthly_rent', ...Object.keys(base), ...Object.keys(extraCols)];
    const vals = [who.office_id, cust.id, await unseal(env, priv.addr_enc), d.deal_type, d.price_max ?? d.price_min, d.monthly_max, ...Object.values(base), ...Object.values(extraCols)];
    const res = await env.DB.prepare(
      `INSERT INTO properties (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    ).bind(...vals).run();
    const pid = res.meta.last_row_id;
    await env.DB.prepare('UPDATE deliveries SET imported_property_id = ? WHERE id = ?').bind(pid, d.id).run();
    return json({ ok: true, property_id: pid, customer_id: cust.id });
    } catch (e) {
      await env.DB.prepare('UPDATE deliveries SET imported_property_id = NULL WHERE id = ? AND imported_property_id = -1').bind(d.id).run();
      throw e;
    }
  }
  const m = url.pathname.match(/^\/api\/office\/requests\/(\d+)\/answer$/);
  if (m && req.method === 'POST') {
    const b = await req.json();
    const d = await env.DB.prepare(
      `SELECT d.*, r.slots, r.status AS rstatus, r.expires_at > datetime('now') AS live FROM deliveries d JOIN requests r ON r.id = d.request_id
        WHERE d.id = ? AND d.office_id = ?`,
    ).bind(Number(m[1]), who.office_id).first();
    if (!d) return json({ error: '의뢰를 찾을 수 없어요' }, 404);
    if (d.rstatus !== '접수' || !d.live) return json({ error: '이미 끝난 의뢰예요' }, 409);
    if (!['수락', '거절'].includes(b.decision)) return json({ error: '수락·거절을 골라 주세요' }, 400);
    const note = String(b.note || '').trim().slice(0, 200);
    if (hasContact(note)) return json({ error: '메모에 연락처·주소는 쓸 수 없어요. 만나기로 정해지면 손님 번호가 보여요.' }, 400);
    let slot = null;
    if (b.decision === '수락') {
      const slots = JSON.parse(d.slots || '[]').map((x) => `${x.date} ${x.time}`);
      if (!slots.includes(b.slot)) return json({ error: '손님이 고른 시간 중 하나를 골라 주세요' }, 400);
      slot = b.slot;
    }
    // 답은 한 번만 (두 번 눌러도 하나만)
    const upd = await env.DB.prepare(
      `UPDATE deliveries SET status = ?, slot = ?, note = ?, answered_at = datetime('now') WHERE id = ? AND office_id = ? AND status = '전달'`,
    ).bind(b.decision, slot, note || null, d.id, who.office_id).run();
    if (upd.meta.changes !== 1) return json({ error: '이미 답한 의뢰예요' }, 409);
    if (b.decision === '수락') {
      const priv = await env.DB.prepare('SELECT phone_enc FROM request_private WHERE request_id = ?').bind(d.request_id).first();
      const c = await officeContact(env, who.office_id);
      if (priv) await sendSms(env, await unseal(env, priv.phone_enc), `[그레이트에이치] ${c.name}가 ${slot} 방문을 수락했어요. 받은 링크에서 만날 사무소를 골라 주세요.`, '수락');
    }
    return json({ ok: true });
  }
  return json({ error: 'not found' }, 404);
}
