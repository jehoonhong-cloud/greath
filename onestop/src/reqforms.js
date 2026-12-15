// 2단계: 물건 종류별 양식을 손님 의뢰와 사무소 화면에 붙이는 부분 (FORMS_ON=on 일 때만)
import { requestsOn } from './requests.js';
import {
  FIELDS, FORMS_GROUPS, REQ_TYPES, BASE_VERSION, buildForm, checkAnswers, checkOverride, renderAnswers,
  MAX_EXTRA_PER_OFFICE, MAX_EXTRA_TOTAL, BASE_FORMS,
} from './forms.js';
import { seal, unseal } from './reqlib.js';
import { fillFromAddress, searchJuso, cleanJuso, mockFetcher, underLimit, signFill, verifySrc } from './fill.js';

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
  const chk = checkAnswers(form, await verifySrc(env, b.answers || {}, b.fill_sig || {}), b.extra || {});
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

// 손님: 주소 찾기 → 공공 API로 칸 미리 채우기 (2단계 A). 내놓기 의뢰에서만 씀
export async function handleFillPublic(req, env, url, ipHash) {
  const p = url.pathname;
  if (p !== '/api/req/addr' && p !== '/api/req/fill') return null;
  if (!formsOn(env)) return json({ error: 'not found' }, 404);
  const mock = env.FILL_MODE === 'mock';
  const fetcher = mock ? mockFetcher() : fetch;
  if (mock) env = { ...env, JUSO_SEARCH_KEY: 'mock', DATA_GO_KR_BLDG_KEY: 'mock', VWORLD_API_KEY: 'mock' };
  if (!(await underLimit(env, ipHash))) return json({ error: '조회가 많아요. 잠시 뒤 다시 하시거나 직접 적어 주세요' }, 429);
  if (p === '/api/req/addr' && req.method === 'GET') {
    const q = String(url.searchParams.get('q') || '').trim();
    if (q.length < 2 || q.length > 60) return json({ error: '주소를 2자 이상 적어 주세요' }, 400);
    try { return json(await searchJuso(env, q, fetcher)); }
    catch { return json({ error: '지금은 주소 찾기가 안 돼요. 주소를 직접 적어 주세요', list: [] }, 503); }
  }
  if (p === '/api/req/fill' && req.method === 'POST') {
    const b = await req.json().catch(() => ({}));
    const juso = cleanJuso(b.juso);
    if (!juso) return json({ error: '주소를 목록에서 골라 주세요' }, 400);
    if (!REQ_TYPES.includes(b.type)) return json({ error: '물건 종류를 골라 주세요' }, 400);
    const short = (v) => String(v || '').replace(/\s/g, '').slice(0, 12);
    if (/[^0-9A-Za-z가-힣\-]/.test(short(b.dong) + short(b.ho))) return json({ error: '동·호는 숫자와 글자로만 적어 주세요' }, 400);
    const r = await fillFromAddress(env, { juso, type: b.type, dong: short(b.dong), ho: short(b.ho) }, { fetcher });
    // 손님 화면용: 실패 이유는 쉬운 말로만
    return json({ answers: r.answers, fill_sig: await signFill(env, r.answers), show: r.show, area_m2: r.area_m2, missing_note: r.failed.some((f) => f.src !== 'apt') ? '일부는 공공 자료에서 못 찾았어요. 아는 만큼 적어 주세요.' : '' });
  }
  return json({ error: 'not found' }, 404);
}
