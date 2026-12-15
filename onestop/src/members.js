// 중개사 회원: 가입 신청(서류 사진) → 관리자 승인 → 로그인. 사무소별로 고객·매물 데이터를 나눔.
// 1단계 비공개 시험용. MEMBERS_ON=on 일 때만 가입·로그인이 열림.

import { FREE_MONTHS_DEFAULT, freeUntil } from './adlib.js';
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export const membersOn = (env) => env.MEMBERS_ON === 'on';

// 중개사 무료 기간: 승인일부터 BROKER_FREE_MONTHS개월 (기본 2). 사무소별 시작·끝을 DB에 저장
export function freeRange(env, decision, now = new Date()) {
  if (decision !== '승인') return [null, null];
  const months = Math.min(12, Math.max(0, parseInt(env.BROKER_FREE_MONTHS ?? FREE_MONTHS_DEFAULT, 10) || 0));
  const from = now.toISOString().slice(0, 19).replace('T', ' ');
  return [from, freeUntil(from, months)];
}

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));

// 비밀번호: PBKDF2-SHA256 (Workers는 반복 100,000번까지)
const PBKDF2_ITER = 100000;
export async function hashPassword(pw, saltHex) {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITER }, key, 256);
  return `pbkdf2$${PBKDF2_ITER}$${hex(salt)}$${hex(bits)}`;
}
export async function verifyPassword(pw, stored) {
  const [kind, , salt, want] = String(stored || '').split('$');
  if (kind !== 'pbkdf2' || !salt || !want) return false;
  const got = (await hashPassword(pw, salt)).split('$')[3];
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}
export const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

// 이름·등록번호 비교용: 공백·기호 빼고
export const normName = (s) => String(s || '').replace(/[\s·.()]/g, '');
export const normRegNo = (s) => String(s || '').replace(/[^0-9A-Za-z가-힣]/g, '').replace(/^제|호$/g, '');
export const normPhone = (s) => String(s || '').replace(/[^0-9]/g, '');

export const DOC_KINDS = ['등록증', '사업자등록증'];
const MAX_DOC_CHARS = 2_000_000; // data URL 길이(약 1.5MB 사진). 화면에서 줄여 보냄
export const APPROVE_CHECKS = ['reg_no_match', 'ceo_match', 'biz_match', 'phone_verified'];

// 가입 신청 검사 (DB 없이 확인 가능한 부분)
export function checkJoin(b, office) {
  const errs = [];
  if (!office) return ['사무소를 찾을 수 없어요'];
  if (office.status !== '영업중') errs.push('영업 중인 사무소만 가입할 수 있어요');
  if (!b.applicant_name || normName(b.applicant_name) !== normName(office.ceo)) errs.push('1단계는 등록된 대표 공인중개사 본인만 가입할 수 있어요');
  if (!/^01\d{8,9}$/.test(normPhone(b.phone))) errs.push('휴대폰 번호를 확인해 주세요');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(b.email || ''))) errs.push('이메일을 확인해 주세요');
  if (String(b.password || '').length < 10) errs.push('비밀번호는 10자 이상으로 정해 주세요');
  if (!b.consent) errs.push('개인정보 수집·이용에 동의해 주세요');
  const docs = Array.isArray(b.docs) ? b.docs : [];
  for (const k of DOC_KINDS) {
    const d = docs.find((x) => x && x.kind === k);
    if (!d || !/^data:image\/(jpeg|png|webp);base64,/.test(String(d.data || ''))) errs.push(`${k} 사진을 올려 주세요`);
    else if (d.data.length > MAX_DOC_CHARS) errs.push(`${k} 사진이 너무 커요`);
  }
  return errs;
}

// 관리자 승인: 네 가지 확인을 모두 체크해야 승인
export function checkDecision(b) {
  if (!['승인', '거절'].includes(b.decision)) return ['승인 또는 거절을 골라 주세요'];
  if (b.decision === '승인') {
    const miss = APPROVE_CHECKS.filter((k) => !(b.checks && b.checks[k] === true));
    if (miss.length) return [`확인하지 않은 항목이 있어요: ${miss.join(', ')}`];
  }
  return [];
}

// 관리자(길벗) 계정이 쓰는 사무소 번호: ADMIN_OFFICE_ID > 대표 소유 표시 사무소 > 등록번호
export async function adminOfficeId(env) {
  if (env.ADMIN_OFFICE_ID) return Number(env.ADMIN_OFFICE_ID);
  const aff = await env.DB.prepare('SELECT office_id FROM office_profiles WHERE affiliate = 1 ORDER BY office_id LIMIT 1').first().catch(() => null);
  if (aff) return aff.office_id;
  const want = normRegNo(env.OFFICE_REG_NO);
  if (want) {
    const r = await env.DB.prepare('SELECT id, reg_no FROM offices WHERE reg_no LIKE ?').bind(`%${want.slice(-5)}%`).all();
    const hit = r.results.find((o) => normRegNo(o.reg_no) === want);
    if (hit) return hit.id;
  }
  return null;
}

// 요청한 사람이 누구인지: 관리 비밀번호 → 관리자(길벗 사무소), 로그인 토큰 → 그 사무소 회원
export async function whoIs(req, env) {
  const h = req.headers.get('authorization') || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  // 배포 환경은 ADMIN_TOKEN이 맞을 때만, 로컬(LOCAL_DEV=1, ADMIN_TOKEN 없음)은 토큰 없이 부를 때만 관리자
  if (env.ADMIN_TOKEN ? tok === env.ADMIN_TOKEN : (env.LOCAL_DEV === '1' && !tok)) {
    return { role: 'admin', office_id: await adminOfficeId(env) };
  }
  if (!tok || !membersOn(env)) return null;
  const s = await env.DB.prepare(
    `SELECT s.member_id, m.office_id, m.status FROM member_sessions s JOIN members m ON m.id = s.member_id
      WHERE s.token_hash = ? AND s.expires_at > datetime('now')`,
  ).bind(await sha256(tok)).first();
  if (!s || s.status !== '승인') return null;
  return { role: 'member', office_id: s.office_id, member_id: s.member_id };
}

// 광고 문구에 들어가는 사무소 정보 (회원은 공공데이터 + 본인 정정 전화)
export async function officeInfo(env, who) {
  if (who.role === 'admin' && env.OFFICE_NAME) {
    return { name: env.OFFICE_NAME, addr: env.OFFICE_ADDR, tel: env.OFFICE_TEL, reg_no: env.OFFICE_REG_NO, ceo: env.OFFICE_CEO };
  }
  const o = await env.DB.prepare(
    `SELECT o.name, o.addr, o.reg_no, o.ceo, COALESCE(p.tel_override, o.tel) AS tel FROM offices o
       LEFT JOIN office_profiles p ON p.office_id = o.id WHERE o.id = ?`,
  ).bind(who.office_id).first();
  return o || {};
}

const SESSION_DAYS = 30;

// ---- 공개(로그인 없이): 가입 신청, 로그인 ----
export async function handleMembersPublic(req, env, url) {
  const p = url.pathname;
  if (!/^\/api\/(join|login|logout)/.test(p)) return null;
  if (!membersOn(env)) return json({ error: '아직 가입을 받지 않아요' }, 404);
  const jm = p.match(/^\/api\/join\/office\/(\d+)$/);
  if (jm && req.method === 'GET') {
    const o = await env.DB.prepare('SELECT id, name, ceo, reg_no, addr, status FROM offices WHERE id = ?').bind(Number(jm[1])).first();
    if (!o) return json({ error: '사무소를 찾을 수 없어요' }, 404);
    const joined = await env.DB.prepare(`SELECT 1 FROM members WHERE office_id = ? AND status = '승인'`).bind(o.id).first();
    return json({ ...o, joined: !!joined });
  }
  if (p === '/api/join' && req.method === 'POST') {
    const b = await req.json();
    const office = await env.DB.prepare('SELECT id, name, ceo, reg_no, status FROM offices WHERE id = ?').bind(Number(b.office_id)).first();
    const errs = checkJoin(b, office);
    if (errs.length) return json({ error: errs.join(' / ') }, 400);
    if (await env.DB.prepare(`SELECT 1 FROM members WHERE office_id = ? AND status = '승인'`).bind(office.id).first()) {
      return json({ error: '이미 가입된 사무소예요. 로그인해 주세요' }, 400);
    }
    const pending = await env.DB.prepare(`SELECT COUNT(*) AS n FROM members WHERE office_id = ? AND status = '대기'`).bind(office.id).first();
    if (pending.n >= 3) return json({ error: '이 사무소는 확인 중인 신청이 있어요. 승인을 기다려 주세요' }, 400);
    const email = String(b.email).trim().toLowerCase();
    if (await env.DB.prepare(`SELECT 1 FROM members WHERE email = ? AND status IN ('대기', '승인')`).bind(email).first()) {
      return json({ error: '이미 신청한 이메일이에요' }, 400);
    }
    const r = await env.DB.prepare(
      `INSERT INTO members (office_id, applicant_name, phone, email, pw_hash, consent_at, status) VALUES (?, ?, ?, ?, ?, datetime('now'), '대기')`,
    ).bind(office.id, String(b.applicant_name).trim(), normPhone(b.phone), email, await hashPassword(String(b.password))).run();
    const id = r.meta.last_row_id;
    for (const k of DOC_KINDS) {
      const d = b.docs.find((x) => x.kind === k);
      await env.DB.prepare('INSERT INTO member_docs (member_id, kind, data) VALUES (?, ?, ?)').bind(id, k, d.data).run();
    }
    return json({ ok: true, id, message: '가입 신청을 받았어요. 서류를 확인하고 사무소 전화로 신청 사실을 확인한 뒤 승인해 드려요' });
  }
  if (p === '/api/login' && req.method === 'POST') {
    const b = await req.json();
    const m = await env.DB.prepare(`SELECT id, pw_hash, status FROM members WHERE email = ? ORDER BY id DESC LIMIT 1`)
      .bind(String(b.email || '').trim().toLowerCase()).first();
    if (!m || !(await verifyPassword(String(b.password || ''), m.pw_hash))) return json({ error: '이메일 또는 비밀번호가 맞지 않아요' }, 401);
    if (m.status !== '승인') return json({ error: m.status === '대기' ? '아직 가입 확인 중이에요' : '가입이 승인되지 않았어요' }, 403);
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    await env.DB.prepare(`INSERT INTO member_sessions (token_hash, member_id, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`)
      .bind(await sha256(token), m.id).run();
    await env.DB.prepare(`DELETE FROM member_sessions WHERE expires_at <= datetime('now')`).run();
    return json({ token });
  }
  if (p === '/api/logout' && req.method === 'POST') {
    const h = req.headers.get('authorization') || '';
    if (h.startsWith('Bearer ')) await env.DB.prepare('DELETE FROM member_sessions WHERE token_hash = ?').bind(await sha256(h.slice(7).trim())).run();
    return json({ ok: true });
  }
  return null;
}

// ---- 관리자만: 가입 신청 확인·승인 ----
export async function handleMembersAdmin(req, env, url, who) {
  const p = url.pathname;
  if (!p.startsWith('/api/admin/members')) return null;
  if (who.role !== 'admin') return json({ error: '관리자만 볼 수 있어요' }, 403);
  if (p === '/api/admin/members' && req.method === 'GET') {
    const st = url.searchParams.get('status') || '대기';
    const r = await env.DB.prepare(
      `SELECT m.id, m.office_id, m.applicant_name, m.phone, m.email, m.status, m.created_at, m.decided_at, m.decision_note,
              o.name AS office_name, o.ceo AS office_ceo, o.reg_no AS office_reg_no, o.addr AS office_addr, o.tel AS office_tel,
              (SELECT COUNT(*) FROM member_docs d WHERE d.member_id = m.id) AS docs
         FROM members m JOIN offices o ON o.id = m.office_id WHERE m.status = ? ORDER BY m.id DESC LIMIT 100`,
    ).bind(st).all();
    return json(r.results);
  }
  const dm = p.match(/^\/api\/admin\/members\/(\d+)\/docs$/);
  if (dm && req.method === 'GET') {
    const r = await env.DB.prepare('SELECT kind, data FROM member_docs WHERE member_id = ?').bind(Number(dm[1])).all();
    return json(r.results);
  }
  const cm = p.match(/^\/api\/admin\/members\/(\d+)\/decision$/);
  if (cm && req.method === 'POST') {
    const b = await req.json();
    const errs = checkDecision(b);
    if (errs.length) return json({ error: errs.join(' / ') }, 400);
    const id = Number(cm[1]);
    const m = await env.DB.prepare('SELECT id, office_id, status FROM members WHERE id = ?').bind(id).first();
    if (!m) return json({ error: '신청을 찾을 수 없어요' }, 404);
    if (m.status !== '대기') return json({ error: '이미 처리한 신청이에요' }, 400);
    if (b.decision === '승인' && await env.DB.prepare(`SELECT 1 FROM members WHERE office_id = ? AND status = '승인'`).bind(m.office_id).first()) {
      return json({ error: '이 사무소는 이미 승인된 회원이 있어요' }, 400);
    }
    const note = JSON.stringify({ checks: b.checks || {}, note: String(b.note || '').slice(0, 300) });
    // 서류 사진은 승인·거절 뒤 바로 지움 (확인 결과만 남김)
    await env.DB.batch([
      env.DB.prepare(`UPDATE members SET status = ?, decided_at = datetime('now'), decision_note = ?, free_from = ?, free_until = ? WHERE id = ?`)
        .bind(b.decision, note, ...freeRange(env, b.decision), id),
      env.DB.prepare('DELETE FROM member_docs WHERE member_id = ?').bind(id),
    ]);
    return json({ ok: true });
  }
  return null;
}

// 지도에 '참여' 표시할 사무소 (승인된 회원이 있는 곳). 돈과 무관, 순서에 영향 없음
export async function memberOfficeIds(env) {
  if (!membersOn(env)) return new Set();
  const r = await env.DB.prepare(`SELECT DISTINCT office_id FROM members WHERE status = '승인'`).all().catch(() => ({ results: [] }));
  return new Set(r.results.map((x) => x.office_id));
}
