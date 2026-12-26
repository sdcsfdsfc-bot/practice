const subject = 'linear-algebra';
const identifier = /^[a-z0-9][a-z0-9-]{0,95}$/;
const maxPdfSize = 24 * 1024 * 1024;
const maxImportSize = 1024 * 1024;
const initialPackage = null; // Replaced in the private build only.
let startupImport;

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });
}

function validQuestion(item) {
  const bounded = (value, length) => typeof value === 'string' && value.trim().length > 0 && value.length <= length;
  return item && typeof item === 'object' &&
    bounded(item.id, 96) && identifier.test(item.id) &&
    bounded(item.sourceId, 96) && identifier.test(item.sourceId) &&
    bounded(item.sourceName, 250) &&
    bounded(item.title, 200) && bounded(item.body, 16000) &&
    Number.isInteger(item.number) && item.number > 0 && item.number <= 10000 &&
    Number.isInteger(item.page) && item.page > 0 && item.page <= 10000 &&
    Number.isInteger(item.lastPage) && item.lastPage >= item.page && item.lastPage <= 10000 &&
    (item.solution == null || bounded(item.solution, 16000));
}

async function boundedBody(request, limit) {
  const declared = Number(request.headers.get('content-length'));
  if (declared > limit) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function importQuestions(request, env) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return json({ error: 'JSON 문항 묶음이 필요해요.' }, 415);
  }
  const bytes = await boundedBody(request, maxImportSize);
  if (!bytes) return json({ error: '문항 묶음이 너무 커요.' }, 413);
  let batch;
  try {
    batch = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return json({ error: '문항 묶음을 읽을 수 없어요.' }, 400);
  }
  return await insertQuestions(batch, env);
}

const validBatch = batch => batch?.subject === subject && Array.isArray(batch.problems) &&
  batch.problems.length > 0 && batch.problems.length <= 60 && batch.problems.every(validQuestion);

async function insertQuestions(batch, env) {
  if (!validBatch(batch)) return json({ error: '과목 및 문항 형식을 확인해 주세요.' }, 400);
  const sources = new Set(batch.problems.map(item => item.sourceId));
  const uploaded = await Promise.all([...sources].map(id => env.BUCKET.head('sources/' + id + '.pdf')));
  if (uploaded.some(object => !object)) return json({ error: '원본 PDF를 먼저 등록해 주세요.' }, 409);
  const insert = env.DB.prepare(
    'INSERT INTO subject_questions (id, subject, source_id, source_name, source_page, source_last_page, question_number, title, body, solution) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING'
  );
  const results = await env.DB.batch(batch.problems.map(item => insert.bind(
    item.id, subject, item.sourceId, item.sourceName, item.page, item.lastPage,
    item.number, item.title.trim(), item.body.trim(), item.solution ?? null
  )));
  const saved = results.reduce((total, result) => total + (result.meta?.changes ?? 0), 0);
  return json({ subject, saved, alreadyStored: batch.problems.length - saved, received: batch.problems.length }, saved > 0 ? 201 : 200);
}

async function storeSource(env, id, bytes) {
  if (bytes.byteLength > maxPdfSize) return json({ error: 'PDF는 24MB까지 등록할 수 있어요.' }, 413);
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') return json({ error: '올바른 PDF 파일이 아니에요.' }, 400);
  const key = 'sources/' + id + '.pdf';
  const stored = await env.BUCKET.put(key, bytes, { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/pdf' } });
  return json({ sourceId: id, stored: Boolean(stored) }, stored ? 201 : 200);
}

function decodePdf(data) {
  if (typeof data !== 'string' || data.length > Math.ceil(maxPdfSize * 4 / 3) + 4) return null;
  try { return Uint8Array.from(atob(data), char => char.charCodeAt(0)); }
  catch { return null; }
}

async function registerInitialPackage(env) {
  if (!initialPackage) return { saved: 0, count: 0 };
  const existing = await env.DB.prepare('SELECT COUNT(*) AS count FROM subject_questions WHERE subject = ? AND source_id = ?')
    .bind(subject, initialPackage.sourceId).first();
  const total = initialPackage.batch.problems.length;
  if (existing?.count === total) return { saved: 0, count: total };
  const stored = await storeSource(env, initialPackage.sourceId, decodePdf(initialPackage.pdf));
  if (!stored.ok) throw new Error('Could not save the initial PDF.');
  const added = await insertQuestions(initialPackage.batch, env);
  if (!added.ok) throw new Error('Could not save the initial questions.');
  const { saved } = await added.json();
  return { saved, count: total };
}

async function handleSource(request, env, id) {
  if (!identifier.test(id)) return json({ error: '원본을 찾을 수 없어요.' }, 404);
  const key = 'sources/' + id + '.pdf';
  if (request.method === 'PUT') {
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/pdf')) {
      return json({ error: 'PDF 파일만 등록할 수 있어요.' }, 415);
    }
    const bytes = await boundedBody(request, maxPdfSize);
    if (!bytes) return json({ error: 'PDF는 24MB까지 등록할 수 있어요.' }, 413);
    return await storeSource(env, id, bytes);
  }
  if (request.method === 'GET' || request.method === 'HEAD') {
    const document = request.method === 'HEAD' ? await env.BUCKET.head(key) : await env.BUCKET.get(key);
    if (!document) return json({ error: '원본을 찾을 수 없어요.' }, 404);
    return new Response(document.body ?? null, {
      headers: {
        'content-type': 'application/pdf', 'content-disposition': 'inline',
        'content-length': String(document.size), 'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  }
  return json({ error: '지원하지 않는 요청이에요.' }, 405);
}

async function listQuestions(url, env) {
  const offset = Number(url.searchParams.get('offset') ?? '0');
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) return json({ error: '페이지가 올바르지 않아요.' }, 400);
  await registerInitialPackage(env);
  const results = await env.DB.prepare(
    'SELECT id, source_id AS sourceId, source_name AS sourceName, source_page AS page, source_last_page AS lastPage, question_number AS number, title, body, solution FROM subject_questions WHERE subject = ? ORDER BY source_id, question_number LIMIT 101 OFFSET ?'
  ).bind(subject, offset).all();
  return json({
    subject, problems: results.results.slice(0, 100),
    nextOffset: results.results.length > 100 ? offset + 100 : null,
  });
}

const questionSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' }, title: { type: 'string' }, number: { type: 'integer' },
    sourceId: { type: 'string' }, sourceName: { type: 'string' },
    page: { type: 'integer' }, lastPage: { type: 'integer' },
    body: { type: 'string', description: 'One complete question. Use $…$ and $$…$$ for LaTeX.' },
    solution: { type: ['string', 'null'] },
  },
  required: ['id', 'title', 'number', 'sourceId', 'sourceName', 'page', 'lastPage', 'body'],
};
const tools = [{
  name: 'save_linear_algebra_questions',
  description: 'Add converted questions directly to DB → 선형대수학. Duplicate IDs are preserved. Supply the original PDF for new sources.',
  inputSchema: {
    type: 'object',
    properties: {
      problems: { type: 'array', items: questionSchema },
      sourceId: { type: 'string' },
      sourcePdfBase64: { type: 'string', description: 'Base64 bytes of the original PDF if it is not already stored.' },
    },
    required: ['problems'],
  },
}, {
  name: 'register_current_linear_algebra_exam',
  description: 'Register the user-provided 20-question Linear Algebra Final Exam in DB → 선형대수학. Safe to run again.',
  inputSchema: { type: 'object', properties: {} },
}];

async function mcp(request, env) {
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  const value = await boundedBody(request, 34 * 1024 * 1024);
  if (!value) return json({ error: 'Request too large.' }, 413);
  let rpc;
  try { rpc = JSON.parse(new TextDecoder().decode(value)); }
  catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  const id = rpc?.id ?? null;
  const respond = result => json({ jsonrpc: '2.0', id, result });
  if (rpc?.method === 'server/discover') return respond({ supportedVersions: ['2026-07-28'], capabilities: { tools: {} } });
  if (rpc?.method === 'initialize') return respond({
    protocolVersion: rpc.params?.protocolVersion || '2026-07-28',
    capabilities: { tools: {} }, serverInfo: { name: 'question-desk', version: '1.0.0' },
  });
  if (rpc?.method === 'notifications/initialized') return new Response(null, { status: 202 });
  if (rpc?.method === 'tools/list') return respond({ tools });
  if (rpc?.method === 'tools/call') {
    const finish = (value, isError = false) => respond({ content: [{ type: 'text', text: JSON.stringify(value) }], isError });
    const { name, arguments: args = {} } = rpc.params ?? {};
    if (name === 'register_current_linear_algebra_exam') return finish(await registerInitialPackage(env));
    if (name !== 'save_linear_algebra_questions') return finish({ error: 'Unknown tool.' }, true);
    const batch = { subject, problems: args.problems };
    if (!validBatch(batch)) return finish({ error: 'Invalid question batch.' }, true);
    if (args.sourcePdfBase64 != null) {
      if (typeof args.sourceId !== 'string' || !identifier.test(args.sourceId)) return finish({ error: 'Invalid source ID.' }, true);
      const pdf = decodePdf(args.sourcePdfBase64);
      if (!pdf) return finish({ error: 'Invalid or oversized PDF.' }, true);
      const uploaded = await storeSource(env, args.sourceId, pdf);
      if (!uploaded.ok) return finish(await uploaded.json(), true);
    }
    const response = await insertQuestions(batch, env);
    return finish(await response.json(), !response.ok);
  }
  return json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
}

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    if (url.pathname === '/mcp') {
      if (initialPackage) {
        startupImport ??= registerInitialPackage(env).catch(error => {
          startupImport = undefined;
          console.error('Initial question import failed', error?.message);
        });
        context.waitUntil(startupImport);
      }
      try { return await mcp(request, env); }
      catch (error) {
        console.error('Question MCP failed', error?.message);
        return json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Database operation failed.' } }, 500);
      }
    }
    if (!url.pathname.startsWith('/api/db/')) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
    }
    // The Site is owner-private. Sites dispatch authenticates browser visitors
    // and the project's service callers before forwarding those requests here.
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin && request.method !== 'GET' && request.method !== 'HEAD') {
      return json({ error: '이 사이트에서 시작한 요청만 받아요.' }, 403);
    }
    try {
      if (url.pathname === '/api/db/import' && request.method === 'POST') return await importQuestions(request, env);
      if (url.pathname === '/api/db/questions' && request.method === 'GET') return await listQuestions(url, env);
      const match = url.pathname.match(/^\/api\/db\/sources\/([a-z0-9-]+)$/);
      if (match) return await handleSource(request, env, match[1]);
      return json({ error: '요청 경로를 찾을 수 없어요.' }, 404);
    } catch (error) {
      console.error('Question library operation failed', error?.message);
      return json({ error: '문항 DB 요청을 처리하지 못했어요.' }, 500);
    }
  },
};
