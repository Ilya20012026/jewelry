import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';

let handler;
const testEnv = { SUPABASE_URL: 'https://example.test', SUPABASE_SERVICE_ROLE_KEY: 'service', OPENAI_API_KEY: 'test-key', RUSICH_GITHUB_TOKEN: 'github-test' };
globalThis.Deno = {
  env: { get: name => testEnv[name] },
  serve: fn => { handler = fn; }
};
const source = await readFile(new URL('../supabase/functions/rusich-assistant/index.ts', import.meta.url), 'utf8');
await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
const originalFetch = globalThis.fetch;
const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
function mockServer(grant = 'owner', extra = () => undefined) {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const result = extra(String(url), options);
    if (result) return result;
    if (String(url).includes('/auth/v1/user')) return json({ id: 'owner-id' });
    if (String(url).includes('rusich_app_access')) return json(grant ? [{ active: true, access_role: grant }] : []);
    return json([]);
  };
  return calls;
}
async function invoke(body, token = 'user-token') {
  return handler(new Request('https://example.test/functions/v1/rusich-assistant', {
    method: 'POST', headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }));
}
test('anonymous and viewer cannot read assistant data or create actions', async () => {
  try {
    let calls = mockServer('viewer');
    assert.equal((await invoke({ action: 'inbox' }, '')).status, 403);
    assert.equal(calls.length, 0);
    assert.equal((await invoke({ action: 'confirm', proposal: { kind: 'task', title: 'x' } })).status, 403);
    assert.ok(!calls.some(c => c.url.includes('/tasks')));
  } finally { globalThis.fetch = originalFetch; }
});
test('owner status is verified server-side', async () => {
  try {
    const calls = mockServer();
    const response = await invoke({ action: 'status' });
    assert.deepEqual(await response.json(), { configured: true, provider: 'openai', model: 'gpt-4.1-mini', name: '' });
    assert.ok(calls[0].url.includes('/auth/v1/user'));
    assert.ok(calls[1].url.includes('rusich_app_access'));
  } finally { globalThis.fetch = originalFetch; }
});
test('invalid reminder cannot be written and code requests never execute', async () => {
  try {
    const calls = mockServer();
    assert.equal((await invoke({ action: 'confirm', proposal: { kind: 'reminder', title: 'Test', due_at: '2000-01-01T10:00:00Z' } })).status, 400);
    assert.ok(!calls.some(c => c.url.includes('rusich_ai_reminders')));
    const r = await invoke({ action: 'confirm', request_id: '123e4567-e89b-12d3-a456-426614174000',
      proposal: { kind: 'code', title: 'Change', details: 'Review' } });
    assert.equal(r.status, 200);
    assert.ok(calls.some(c => c.url.includes('rpc/rusich_ai_confirm')));
    assert.ok(!calls.some(c => c.url.includes('/tasks')));
  } finally { globalThis.fetch = originalFetch; }
});
test('chat only sends projected source fields to OpenAI', async () => {
  try {
    let round = 0;
    const calls = mockServer('owner', (url, options) => {
      if (url.includes('rusich_ai_allow_call')) return json(true);
      if (url.includes('/employees?')) return json([{ id: '1', name: 'Анна', role: 'admin', pin: 'secret-pin' }]);
      if (url.includes('api.openai.com')) {
        round++;
        return json(round === 1 ? { output: [{ type: 'function_call', call_id: 'c1', name: 'read_data',
          arguments: JSON.stringify({ source: 'employees', from: '', to: '', offset: 0, limit: 10 }) }] }
          : { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Готово' }] }] });
      }
    });
    const r = await invoke({ action: 'chat', question: 'Кто работает?' });
    assert.equal((await r.json()).answer, 'Готово');
    const requests = calls.filter(c => c.url.includes('api.openai.com'));
    assert.equal(requests.length, 2);
    assert.ok(!JSON.stringify(requests).includes('secret-pin'));
  } finally { globalThis.fetch = originalFetch; }
});
test('Cloudflare Workers AI uses its account endpoint and keeps app data server-side', async () => {
  const saved = { ...testEnv };
  try {
    delete testEnv.OPENAI_API_KEY;
    testEnv.AI_PROVIDER = 'cloudflare';
    testEnv.CLOUDFLARE_API_TOKEN = 'cloudflare-test-token';
    testEnv.CLOUDFLARE_ACCOUNT_ID = '1234567890abcdef1234567890abcdef';
    let round = 0;
    const calls = mockServer('owner', (url, options) => {
      if (url.includes('rusich_ai_allow_call')) return json(true);
      if (url.includes('/accounts/1234567890abcdef1234567890abcdef/ai/v1/responses')) {
        round++;
        assert.equal(new Headers(options.headers).get('authorization'), 'Bearer cloudflare-test-token');
        const request = JSON.parse(options.body);
        assert.equal(request.model, '@cf/openai/gpt-oss-20b');
        assert.equal(request.store, false);
        return json(round === 1 ? { output: [{ type: 'function_call', call_id: 'cf1', name: 'read_data',
          arguments: JSON.stringify({ source: 'products', from: '', to: '', offset: 0, limit: 10 }) }] }
          : { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Товаров два' }] }] });
      }
      if (url.includes('/rest/v1/products?')) return json([{ id: '1', name: 'Крест', pin: 'secret-pin' }]);
    });
    const response = await invoke({ action: 'chat', question: 'Сколько изделий?' });
    assert.equal((await response.json()).answer, 'Товаров два');
    const requests = calls.filter(c => c.url.includes('/ai/v1/responses'));
    assert.equal(requests.length, 2);
    assert.ok(!JSON.stringify(requests).includes('secret-pin'));
  } finally {
    for (const key of Object.keys(testEnv)) delete testEnv[key];
    Object.assign(testEnv, saved);
    globalThis.fetch = originalFetch;
  }
});
test('confirmed code changes create a draft PR in the designated repository only', async () => {
  try {
    const calls = mockServer('owner', (url, options) => {
      if (url.includes('rpc/rusich_ai_confirm')) return json({ ok: true });
      if (url.includes('api.github.com')) {
        if (url.includes('/pulls?')) return json([]);
        if (url.includes('/git/ref/heads/main')) return json({ object: { sha: 'main-sha' } });
        if (url.includes('/contents/') && options.method === 'PUT') return json({});
        if (url.includes('/contents/') || url.includes('/git/ref/heads/assistant/')) return json({}, 404);
        if (url.includes('/pulls')) return json({ html_url: 'https://github.com/Ilya20012026/jewelry/pull/1' });
        return json({});
      }
    });
    const r = await invoke({ action: 'confirm', request_id: '123e4567-e89b-12d3-a456-426614174000',
      proposal: { kind: 'code', title: 'New screen', details: 'Review', path: 'src/features/new-screen.js',
        base_sha: '', content: 'console.log("hello");' } });
    assert.equal(r.status, 200);
    assert.match((await r.json()).note, /Черновик PR создан/);
    const pr = calls.find(c => c.url.endsWith('/pulls') && c.options.method === 'POST');
    assert.equal(JSON.parse(pr.options.body).draft, true);
    assert.ok(calls.filter(c => c.url.includes('api.github.com')).every(c => c.url.startsWith('https://api.github.com/repos/Ilya20012026/jewelry/')));
    assert.ok(!calls.some(c => c.url.includes('/merge')));
  } finally { globalThis.fetch = originalFetch; }
});
test('protected code paths are rejected before contacting GitHub', async () => {
  try {
    const calls = mockServer();
    const r = await invoke({ action: 'confirm', request_id: '123e4567-e89b-12d3-a456-426614174000',
      proposal: { kind: 'code', title: 'Change auth', path: 'src/features/employees.js', content: 'x' } });
    assert.equal(r.status, 400);
    assert.ok(!calls.some(c => c.url.includes('api.github.com') || c.url.includes('rpc/rusich_ai_confirm')));
  } finally { globalThis.fetch = originalFetch; }
});
