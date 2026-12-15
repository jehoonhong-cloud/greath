// 2단계: 물건 종류별 양식을 손님 의뢰와 사무소 화면에 붙이는 부분 (FORMS_ON=on 일 때만)
import { requestsOn } from './requests.js';
import {
  FIELDS, FORMS_GROUPS, REQ_TYPES, BASE_VERSION, buildForm, checkAnswers, checkOverride, renderAnswers,
  MAX_EXTRA_PER_OFFICE, MAX_EXTRA_TOTAL, BASE_FORMS,
} from './forms.js';
import { seal, unseal } from './reqlib.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export const formsOn = (env) => requestsOn(env) && env.FORMS_ON === 'on';

// 사무소마다 가장 최근 덮어쓰기 판
export async function latestOverrides(env, officeIds) {
  const out = [];
  for (const id of officeIds) {
    const row = await env.DB.prepare(
      'SELECT version, base_ver, spec FROM office_forms WHERE office_id = ? ORDER BY version DESC LIMIT 1',
    ).bind(id).first();
    out.push({ office_id: id, version: row ? row.version : 0, o: row ? JSON.parse(row.spec) : { hide: [], require: [], extra: [] } });
  }
  return out;
}

// 손님 의뢰에 붙일 답 정리. errs가 있으면 접수 안 함
export async function prepareAnswers(env, r, b) {
  const overrides = await latestOverrides(env, r.offices);
  const form = buildForm(r.kind, r.property_type, { overrides });
  if (!form) return { errs: ['물건 종류를 골라 주세요'] };
  const chk = checkAnswers(form, b.answers || {}, b.extra || {});
  // 사무소별로 상담 때 확인할 것: 그 사무소가 필수로 한 칸 중 빈 것 + 상한 때문에 못 물은 질문
  const askLater = {};
  for (const ov of overrides) {
    const req = (ov.o.require || []).filter((k) => form.fields.some((f) => f.key === k) && !chk.open[k] && !chk.priv[k])
      .map((k) => FIELDS[k].label);
    const skipped = form.skipped.filter((s) => s.office_id === ov.office_id).map((s) => s.label);
    askLater[ov.office_id] = [...req, ...skipped];
  }
  return { form, ...chk, askLater };
}

// 사무소가 보는 답 (자기 추가 질문 답만)
export function officeAnswers(row, officeId) {
  if (!row.form_ver) return null;
  const open = JSON.parse(row.answers || '{}');
  return {
    list: renderAnswers(row.kind, row.property_type, row.form_ver, open),
    missing_ad: JSON.parse(row.missing_ad || '[]').map((k) => FIELDS[k]?.label || k),
    extra: Object.values(JSON.parse(row.extra_answers || '{}')),
    ask_later: JSON.parse(row.ask_later || '[]'),
    office_id: officeId,
  };
}

export async function sealAnswers(env, priv) {
  return Object.keys(priv || {}).length ? seal(env, JSON.stringify(priv)) : null;
}
export async function unsealAnswers(env, s) {
  return s ? JSON.parse(await unseal(env, s)) : {};
}

// 손님: 종류·고른 사무소에 맞춘 양식
export async function handleFormsPublic(req, env, url, allowedIds) {
  if (url.pathname !== '/api/req/form' || req.method !== 'GET') return null;
  if (!formsOn(env)) return json({ error: 'not found' }, 404);
  const kind = url.searchParams.get('kind');
  const type = url.searchParams.get('type');
  const gu = url.searchParams.get('gu');
  const dong = url.searchParams.get('dong');
  const want = [...new Set(String(url.searchParams.get('offices') || '').split(',').map(Number).filter(Boolean))].slice(0, 3);
  const allowed = want.length ? new Set(await allowedIds(gu, dong)) : new Set();
  if (want.some((id) => !allowed.has(id))) return json({ error: '고를 수 없는 사무소가 있어요' }, 400);
  const form = buildForm(kind, type, { overrides: await latestOverrides(env, want) });
  if (!form) return json({ error: '내놓기·찾기와 물건 종류를 골라 주세요' }, 400);
  // 손님 화면엔 사무소별 못 물은 질문 목록은 안 보냄
  const { skipped, ...pub } = form;
  return json({ ...pub, note: '모르는 칸은 비워 두셔도 접수돼요. 사무소가 상담 때 확인해요.' });
}

// 사무소: 내 양식 보기·고치기 (고치면 새 판)
export async function handleOfficeForm(req, env, url, who) {
  if (url.pathname !== '/api/office/form') return null;
  if (!formsOn(env)) return json({ error: 'not found' }, 404);
  if (!who.office_id) return json({ error: '사무소가 정해지지 않았어요' }, 400);
  if (req.method === 'GET') {
    const [cur] = await latestOverrides(env, [who.office_id]);
    const preview = {};
    for (const t of REQ_TYPES) preview[t] = { 내놓기: buildForm('내놓기', t, { overrides: [cur] }), 찾기: buildForm('찾기', t, { overrides: [cur] }) };
    return json({
      base_version: BASE_VERSION, version: cur.version, override: cur.o, groups: FORMS_GROUPS,
      fields: Object.fromEntries(Object.entries(FIELDS).map(([k, f]) => [k, { label: f.label, ad: !!f.ad, src: f.src }])),
      base: Object.fromEntries(Object.keys(FORMS_GROUPS).map((g) => [g, BASE_FORMS[BASE_VERSION][g]])),
      limits: { per_office: MAX_EXTRA_PER_OFFICE, per_customer: MAX_EXTRA_TOTAL }, preview,
    });
  }
  if (req.method === 'POST') {
    const b = await req.json();
    const { errs, o } = checkOverride(b);
    if (errs.length) return json({ error: errs.join(' / '), errors: errs }, 400);
    for (let i = 0; i < 3; i++) {
      const [cur] = await latestOverrides(env, [who.office_id]);
      const r = await env.DB.prepare(
        'INSERT OR IGNORE INTO office_forms (office_id, version, base_ver, spec) VALUES (?, ?, ?, ?)',
      ).bind(who.office_id, cur.version + 1, BASE_VERSION, JSON.stringify(o)).run();
      if (r.meta.changes === 1) return json({ ok: true, version: cur.version + 1, override: o });
    }
    return json({ error: '잠시 뒤 다시 저장해 주세요' }, 409);
  }
  return json({ error: 'not found' }, 404);
}
