// 2단계 D: 사무소별 광고 프로그램 틀 저장, 매일 06:00 묶음(CSV), 사무소 화면용 API
// 묶음은 사무소가 자기 광고 프로그램에 직접 올리는 자료. 우리가 대신 올리지 않음 (광고는 중개사 명의로 중개사가)
import { formsOn } from './reqforms.js';
import { officeInfo, memberOfficeIds, adminOfficeId } from './members.js';
import {
  STD, PROGRAMS, RECOMMENDED_PROGRAM, BATCH_KEEP_DAYS, BATCH_HOUR_KST, parseHeaderRow, autoMap, checkTemplate, standardTemplate,
  toCsv, splitReady, isBatchTime, kstDay,
} from './adlib.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export async function loadTemplate(env, officeId) {
  const row = await env.DB.prepare('SELECT program, columns, updated_at FROM office_ad_templates WHERE office_id = ?').bind(officeId).first();
  return row ? { program: row.program, standard: false, columns: JSON.parse(row.columns), updated_at: row.updated_at } : standardTemplate();
}

// 아직 묶음에 안 들어간 매물 → 광고 필수 칸이 다 있는 것만 묶음. 빠진 건 다음에
export async function makeBatch(env, officeId, who, kind = '자동', now = new Date()) {
  const props = (await env.DB.prepare(
    `SELECT * FROM properties WHERE office_id = ? AND status IN ('접수', '광고중')
       AND id NOT IN (SELECT property_id FROM ad_sent WHERE office_id = ?) ORDER BY id LIMIT 500`,
  ).bind(officeId, officeId).all()).results;
  const office = await officeInfo(env, who);
  const { ready, held } = splitReady(props, office);
  if (!ready.length) return { count: 0, held };
  const t = await loadTemplate(env, officeId);
  const day = kstDay(now);
  const ins = await env.DB.prepare(
    'INSERT OR IGNORE INTO ad_batches (office_id, day, kind, program, count, held, csv) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(officeId, day, kind, t.program, ready.length, JSON.stringify(held), toCsv(t, ready)).run();
  if (ins.meta.changes !== 1) return { count: 0, held, duplicate: true };
  const id = ins.meta.last_row_id;
  await env.DB.batch(ready.map((p) => env.DB.prepare('INSERT OR IGNORE INTO ad_sent (office_id, property_id, batch_id) VALUES (?, ?, ?)').bind(officeId, p.id, id)));
  return { id, count: ready.length, held };
}

// 15분 cron에서 부름: 06:00(한국 시각) 자동 묶음, 7일 지난 묶음 파일 지움
export async function runAdBatches(env, now = new Date()) {
  if (!formsOn(env)) return 0;
  await env.DB.prepare(`UPDATE ad_batches SET csv = NULL WHERE csv IS NOT NULL AND created_at < datetime('now', ?)`).bind(`-${BATCH_KEEP_DAYS} days`).run();
  if (!isBatchTime(now)) return 0;
  const admin = await adminOfficeId(env).catch(() => null);
  const ids = new Set([...(await memberOfficeIds(env)), ...(admin ? [admin] : [])]);
  let n = 0;
  for (const id of ids) {
    const r = await makeBatch(env, id, { role: id === admin ? 'admin' : 'member', office_id: id }, '자동', now).catch(() => ({ count: 0 }));
    if (r.count) n++;
  }
  return n;
}

export async function handleOfficeAds(req, env, url, who) {
  const p = url.pathname;
  if (!p.startsWith('/api/office/ad-')) return null;
  if (!formsOn(env)) return json({ error: 'not found' }, 404);
  if (!who.office_id) return json({ error: '사무소가 정해지지 않았어요' }, 400);
  const oid = who.office_id;
  if (p === '/api/office/ad-template' && req.method === 'GET') {
    return json({ template: await loadTemplate(env, oid), programs: PROGRAMS, recommended: RECOMMENDED_PROGRAM, std: STD.map((c) => ({ key: c.key, label: c.label })), batch_hour: BATCH_HOUR_KST });
  }
  if (p === '/api/office/ad-template/map' && req.method === 'POST') {
    const b = await req.json().catch(() => ({}));
    const headers = parseHeaderRow(b.text);
    if (!headers.length) return json({ error: '엑셀 첫 줄(칸 이름)을 붙여 넣어 주세요' }, 400);
    return json({ columns: autoMap(headers, PROGRAMS.includes(b.program) ? b.program : '') });
  }
  if (p === '/api/office/ad-template' && req.method === 'POST') {
    const { errs, t } = checkTemplate(await req.json().catch(() => ({})));
    if (errs.length) return json({ error: errs.join(' / ') }, 400);
    await env.DB.prepare(
      `INSERT INTO office_ad_templates (office_id, program, columns, updated_at) VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(office_id) DO UPDATE SET program = excluded.program, columns = excluded.columns, updated_at = excluded.updated_at`,
    ).bind(oid, t.program, JSON.stringify(t.columns)).run();
    return json({ ok: true, template: await loadTemplate(env, oid) });
  }
  if (p === '/api/office/ad-template/reset' && req.method === 'POST') {
    await env.DB.prepare('DELETE FROM office_ad_templates WHERE office_id = ?').bind(oid).run();
    return json({ ok: true, template: standardTemplate() });
  }
  if (p === '/api/office/ad-batches' && req.method === 'GET') {
    const list = (await env.DB.prepare(
      `SELECT id, day, kind, program, count, held, csv IS NOT NULL AS has_file, created_at FROM ad_batches
         WHERE office_id = ? AND created_at > datetime('now', ?) ORDER BY id DESC`,
    ).bind(oid, `-${BATCH_KEEP_DAYS} days`).all()).results.map((x) => ({ ...x, held: JSON.parse(x.held || '[]'), has_file: !!x.has_file }));
    return json({ list, keep_days: BATCH_KEEP_DAYS, batch_hour: BATCH_HOUR_KST });
  }
  if (p === '/api/office/ad-batches/run' && req.method === 'POST') {
    return json(await makeBatch(env, oid, who, '바로'));
  }
  const m = p.match(/^\/api\/office\/ad-batches\/(\d+)\/csv$/);
  if (m && req.method === 'GET') {
    const row = await env.DB.prepare('SELECT day, csv FROM ad_batches WHERE id = ? AND office_id = ?').bind(Number(m[1]), oid).first();
    if (!row) return json({ error: '묶음을 찾을 수 없어요' }, 404);
    if (!row.csv) return json({ error: `${BATCH_KEEP_DAYS}일이 지나 파일을 지웠어요` }, 410);
    return new Response(row.csv, { headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="onestop-${row.day}-${m[1]}.csv"`,
      'cache-control': 'no-store',
    } });
  }
  return json({ error: 'not found' }, 404);
}
