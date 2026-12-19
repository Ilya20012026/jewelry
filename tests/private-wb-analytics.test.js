const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const elements = {};
const context = vm.createContext({
  console,
  escapeHtml: value => String(value ?? ''),
  document: { getElementById: id => elements[id] || null },
});
vm.runInContext(fs.readFileSync(require.resolve('../src/features/private-wb-analytics.js'), 'utf8'), context);

function clientWith({ session = null, grant = null, error = null } = {}) {
  const queriedTables = [];
  return {
    queriedTables,
    auth: { getSession: async () => ({ data: { session }, error: null }) },
    from(table) {
      queriedTables.push(table);
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({ data: grant, error }),
      };
    },
  };
}

test('private WB analytics requires a Supabase Auth session before any table lookup', async () => {
  const sb = clientWith();
  const result = await context.getWbAnalyticsAuthorization(sb);
  assert.equal(result.authorized, false);
  assert.equal(result.reason, 'sign_in');
  assert.deepEqual(sb.queriedTables, []);
});

test('an authenticated user without an explicit allowlist row is denied', async () => {
  const sb = clientWith({ session: { user: { id: 'user-1' } } });
  const result = await context.getWbAnalyticsAuthorization(sb);
  assert.equal(result.authorized, false);
  assert.equal(result.reason, 'not_granted');
  assert.deepEqual(sb.queriedTables, ['rusich_app_access']);
});

test('only a user with an explicit allowlist row is accepted', async () => {
  const session = { user: { id: 'user-1', email: 'owner@example.test' } };
  const sb = clientWith({ session, grant: { active:true, user_id: 'user-1', email: 'owner@example.test', access_role: 'owner' } });
  const result = await context.getWbAnalyticsAuthorization(sb);
  assert.equal(result.authorized, true);
  assert.equal(result.accessRole, 'owner');
  assert.equal(result.session, session);
  assert.deepEqual(sb.queriedTables, ['rusich_app_access']);
});

test('inactive account never receives analytics even with a legacy owner role',async()=>{
  const sb=clientWith({session:{user:{id:'user-1'}},grant:{active:false,access_role:'owner'}});
  const auth=await context.getWbAnalyticsAuthorization(sb);
  assert.equal(auth.authorized,false);
  assert.deepEqual(sb.queriedTables,['rusich_app_access']);
});
test('employee uses unified analytics without access-management controls',()=>{
  elements.wb_analytics_auth_panel={innerHTML:''};
  context.renderWbAnalyticsAuthPanel({authorized:true,accessRole:'employee',session:{user:{email:'employee@example.test'}}});
  assert.match(elements.wb_analytics_auth_panel.innerHTML,/Сотрудник/);
  assert.doesNotMatch(elements.wb_analytics_auth_panel.innerHTML,/Выдать доступ|<button/);
});
test('owner sees their unified role, without a second WB login',()=>{
  elements.wb_analytics_auth_panel={innerHTML:''};
  context.renderWbAnalyticsAuthPanel({authorized:true,accessRole:'owner',session:{user:{email:'owner@example.test'}}});
  assert.match(elements.wb_analytics_auth_panel.innerHTML,/Руководитель/);
  assert.doesNotMatch(elements.wb_analytics_auth_panel.innerHTML,/type="password"|<button/);
});

test('allowlist query errors fail closed', async () => {
  const sb = clientWith({ session: { user: { id: 'user-1' } }, error: new Error('schema unavailable') });
  await assert.rejects(context.getWbAnalyticsAuthorization(sb), /schema unavailable/);
  assert.deepEqual(sb.queriedTables, ['rusich_app_access']);
});

test('private finance renderer does not query finance tables without a session', async () => {
  const sb = clientWith();
  await context.renderPrivateWbFinance(sb, '2026-12-01', '2026-12-14');
  assert.deepEqual(sb.queriedTables, []);
});

test('private finance and buyer inbox tables are not queried for a signed-in but unapproved user', async () => {
  const sb = clientWith({ session: { user: { id: 'user-without-grant' } } });
  await context.renderPrivateWbFinance(sb, '2026-12-01', '2026-12-14');
  assert.deepEqual(sb.queriedTables, ['rusich_app_access']);
});

test('owner migration keeps anonymous roles revoked and gates reads by explicit grant', () => {
  const migration = fs.readFileSync(require.resolve('../supabase/migrations/20261214_enable_private_wb_analytics_owner_auth.sql'), 'utf8');
  assert.match(migration, /revoke all on public\.wb_analytics_access from public, anon, authenticated/i);
  assert.match(migration, /grant select on public\.wb_analytics_access to authenticated/i);
  assert.match(migration, /user_id = auth\.uid\(\)/i);
  assert.match(migration, /grant select on public\.%I to authenticated/i);
  assert.match(migration, /exists \(select 1 from public\.wb_analytics_access a where a\.user_id = auth\.uid\(\)\)/i);
  assert.doesNotMatch(migration, /grant\s+select\s+on\s+public\.%I\s+to\s+anon/i);
  assert.match(migration, /'wb_customer_service_records'/);
  assert.match(migration, /'wb_buyer_chat_event_digests'/);
});

test('access management migration bootstraps one owner and restricts grant operations to owner RPCs', () => {
  const migration = fs.readFileSync(require.resolve('../supabase/migrations/20261215_manage_wb_analytics_access.sql'), 'utf8');
  assert.match(migration, /grant_count <> 1/);
  assert.match(migration, /set access_role = 'owner'/);
  assert.match(migration, /security definer[\s\S]*set search_path = pg_catalog, public/i);
  for (const fn of ['wb_list_analytics_access', 'wb_grant_analytics_access', 'wb_revoke_analytics_access']) {
    assert.match(migration, new RegExp(`function public\\.${fn}\\(`));
    assert.match(migration, new RegExp(`grant execute on function public\\.${fn}\\(`));
  }
  assert.match(migration, /raise exception 'OWNER_REQUIRED'/);
  assert.match(migration, /raise exception 'ACCOUNT_NOT_FOUND'/);
  assert.match(migration, /raise exception 'OWNER_PROTECTED'/);
  assert.match(migration, /revoke all on public\.wb_analytics_access from public, anon, authenticated/i);
  assert.doesNotMatch(migration, /grant\s+select\s+on\s+public\.wb_analytics_access\s+to\s+anon/i);
});

test('unified employee invite checks current session, active manager and elevated role before issuing invitation',()=>{
  const fn=fs.readFileSync(require.resolve('../supabase/functions/invite-rusich-employee/index.ts'),'utf8');
  const user=fn.indexOf('auth.getUser(match[1])');
  const active=fn.indexOf('!inviter?.active');
  const elevated=fn.indexOf('elevated && inviter.access_role !== "owner"');
  assert.match(fn,/!\["owner", "manager"\].includes\(inviter.access_role\)/);
  assert.ok(user>=0 && active>user && elevated>active && fn.indexOf('admin.inviteUserByEmail')>elevated);
});
test('retired WB invitation cannot send mail and app uses the server employee workflow',()=>{
  const old=fs.readFileSync(require.resolve('../supabase/functions/invite-wb-analytics-user/index.ts'),'utf8');
  const app=fs.readFileSync(require.resolve('../src/features/app-auth.js'),'utf8');
  assert.match(old,/status: 410/);
  assert.doesNotMatch(old,/inviteUserByEmail/);
  assert.match(app,/functions\.invoke\('invite-rusich-employee'/);
  assert.doesNotMatch(app,/SUPABASE_(?:SERVICE_ROLE_KEY|SECRET_KEY|SECRET_KEYS)|invite-wb-analytics-user/);
});

test('buyer records and chat messages stay behind the same private read gate', () => {
  const migration = fs.readFileSync(require.resolve('../supabase/migrations/20261214_add_private_wb_customer_records.sql'), 'utf8');
  assert.match(migration, /alter table public\.wb_customer_service_records enable row level security/i);
  assert.match(migration, /revoke all on public\.wb_customer_service_records from public, anon, authenticated/i);
  assert.match(migration, /alter table public\.wb_buyer_chat_event_digests enable row level security/i);
  assert.match(migration, /revoke all on public\.wb_buyer_chat_event_digests from public, anon, authenticated/i);
});

test('item rating metrics are private and readable only through the owner allowlist', () => {
  const migration = fs.readFileSync(require.resolve('../supabase/migrations/20261214_add_wb_item_rating.sql'), 'utf8');
  assert.match(migration, /alter table public\.wb_seller_rating_snapshots enable row level security/i);
  assert.match(migration, /alter table public\.wb_item_rating_metrics enable row level security/i);
  assert.match(migration, /revoke all on public\.wb_seller_rating_snapshots, public\.wb_item_rating_metrics from public, anon, authenticated/i);
  assert.match(migration, /grant select on public\.wb_seller_rating_snapshots, public\.wb_item_rating_metrics to authenticated/i);
  assert.match(migration, /a\.user_id = auth\.uid\(\)/i);
  assert.doesNotMatch(migration, /grant select on public\.wb_seller_rating_snapshots, public\.wb_item_rating_metrics to anon/i);
});

test('new WB operational tables remain private behind the Auth allowlist', () => {
  const migration = fs.readFileSync(require.resolve('../supabase/migrations/20261214_z_add_wb_inventory_fbw_and_return_claims.sql'), 'utf8');
  for (const table of ['wb_stock_history', 'wb_fbw_supplies', 'wb_fbw_supply_items', 'wb_return_claims']) {
    assert.match(migration, new RegExp(`'${table}'`));
  }
  assert.match(migration, /revoke all on public\.%I from public, anon, authenticated/i);
  assert.match(migration, /grant select on public\.%I to authenticated/i);
  assert.match(migration, /grant all on public\.%I to service_role/i);
  assert.match(migration, /a\.user_id = auth\.uid\(\)/i);
  assert.doesNotMatch(migration, /grant\s+select\s+on\s+public\.%I\s+to\s+anon/i);
});

test('new WB tables are not queried until the owner allowlist is verified', async () => {
  const sb = clientWith({ session: { user: { id: 'user-without-grant' } } });
  await context.renderPrivateWbFinance(sb, '2026-12-01', '2026-12-14');
  assert.deepEqual(sb.queriedTables, ['rusich_app_access']);
});
