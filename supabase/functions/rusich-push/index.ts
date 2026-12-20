import webpush from "npm:web-push@3.6.7";
import { createClient } from "jsr:@supabase/supabase-js@2";

const base = Deno.env.get("SUPABASE_URL")!;
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const headers = { apikey: service, Authorization: "Bearer " + service, "Content-Type": "application/json" };
const cors = {
  "Access-Control-Allow-Origin": "https://ilya20012026.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-rusich-dispatch",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
async function db(path: string, method = "GET", body?: unknown, extra: Record<string,string> = {}) {
  const res = await fetch(base + "/rest/v1/" + path, {
    method, headers: { ...headers, ...extra }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error("Database request failed: " + res.status);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}
function publishableKey(): string | null {
  const legacy = Deno.env.get("SUPABASE_ANON_KEY");
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
    return typeof keys.default === "string" ? keys.default : null;
  } catch { return null; }
}
async function authorizedEmployee(req: Request, requestedId: string): Promise<boolean> {
  const match = (req.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
  const key = publishableKey();
  if (!match || !key) return false;
  const client = createClient(base, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await client.auth.getUser(match[1]);
  if (error || !data.user) return false;
  const access = (await db("rusich_app_access?select=employee_id,active&user_id=eq." + encodeURIComponent(data.user.id)))[0];
  return !!access?.active && String(access.employee_id || "") === requestedId;
}
function validEndpoint(value: unknown): value is string {
  try {
    if (typeof value !== "string" || value.length > 2048) return false;
    const url = new URL(value);
    const host = url.hostname;
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      (host === "fcm.googleapis.com" ||
       (host === "jmt17.google.com" && /^\/fcm\/send\/[A-Za-z0-9_:\-]+$/.test(url.pathname) && !url.search && !url.hash) ||
       host.endsWith(".push.apple.com") ||
       host === "updates.push.services.mozilla.com" || host.endsWith(".notify.windows.com"));
  } catch { return false; }
}
async function dispatch() {
  const config = (await db("rusich_push_config?id=eq.main&select=*"))[0];
  if (!config) throw new Error("Push is not configured");
  webpush.setVapidDetails("mailto:admin@rusich.example", config.public_key, config.private_key);
  const queue = await db("rpc/rusich_push_claim", "POST", {});
  let delivered = 0;
  for (const item of queue) {
    const subs = await db("rusich_push_subscriptions?employee_id=eq." + encodeURIComponent(item.employee_id) + "&select=*");
    const done: string[] = item.payload.delivered || [];
    let failed = false;
    for (const sub of subs) {
      if (done.includes(sub.endpoint)) continue;
      if (!validEndpoint(sub.endpoint)) continue;
      try {
        await webpush.sendNotification(sub.subscription, JSON.stringify({
          title: item.payload.title, body: item.payload.body, link: item.payload.link,
        }), { TTL: 3600, timeout: 10000 });
        done.push(sub.endpoint);
        delivered++;
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          await db("rusich_push_subscriptions?endpoint=eq." + encodeURIComponent(sub.endpoint), "DELETE");
        } else failed = true;
      }
    }
    if (failed) {
      await db("rusich_push_queue?id=eq." + item.id, "PATCH", {
        payload: { ...item.payload, delivered: done }, locked_until: null,
        available_at: new Date(Date.now() + 60000 * Math.min(item.attempts, 10)).toISOString(),
      });
    } else await db("rusich_push_queue?id=eq." + item.id, "DELETE");
  }
  return { delivered };
}
Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  try {
    const input = await req.json();
    const config = (await db("rusich_push_config?id=eq.main&select=public_key,dispatch_secret"))[0];
    if (!config) return reply({ error: "Push is not configured" }, 503);
    if (input.action === "key") return reply({ publicKey: config.public_key });
    if (input.action === "dispatch") {
      if (req.headers.get("x-rusich-dispatch") !== config.dispatch_secret) return reply({ error: "Forbidden" }, 403);
      return reply(await dispatch());
    }
    if (input.action === "selftest") {
      if (req.headers.get("x-rusich-dispatch") !== config.dispatch_secret) return reply({ error: "Forbidden" }, 403);
      const keys = webpush.generateVAPIDKeys();
      webpush.setVapidDetails("mailto:admin@rusich.example", keys.publicKey, keys.privateKey);
      const clientKeys = webpush.generateVAPIDKeys();
      const auth = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
      const request = webpush.generateRequestDetails({
        endpoint: "https://fcm.googleapis.com/fcm/send/selftest",
        keys: { p256dh: clientKeys.publicKey, auth },
      }, "test");
      return reply({ encrypted: !!request.body });
    }
    if (!["subscribe", "unsubscribe", "test"].includes(input.action)) return reply({ error: "Unknown action" }, 400);
    const employee = String(input.employeeId || "");
    if (!employee || employee.length > 100) return reply({ error: "invalid_employee" }, 400);
    if (!await authorizedEmployee(req, employee)) return reply({ error: "auth_required" }, 401);
    if (!await db("rpc/rusich_push_allow_attempt", "POST", { p_employee: employee })) return reply({ error: "Too many attempts" }, 429);
    const sub = input.subscription;
    if (!validEndpoint(sub?.endpoint)) {
      let host = "";
      try { host = new URL(String(sub?.endpoint || "")).hostname; } catch { /* invalid URL */ }
      return reply({ error: "unsupported_push_service", host }, 400);
    }
    if (typeof sub?.keys?.p256dh !== "string" || typeof sub?.keys?.auth !== "string")
      return reply({ error: "invalid_subscription" }, 400);
    if (input.action === "test") {
      const saved = await db("rusich_push_subscriptions?endpoint=eq." + encodeURIComponent(sub.endpoint) +
        "&employee_id=eq." + encodeURIComponent(employee) + "&select=subscription");
      if (!saved[0]) return reply({ error: "subscription_not_registered" }, 404);
      webpush.setVapidDetails("mailto:admin@rusich.example", config.public_key,
        (await db("rusich_push_config?id=eq.main&select=private_key"))[0].private_key);
      try {
        await webpush.sendNotification(saved[0].subscription, JSON.stringify({
          title: "Проверка уведомлений РУСИЧЪ", body: "Тестовое push-уведомление",
          testId: typeof input.testId === "string" && /^[a-f0-9-]{36}$/.test(input.testId) ? input.testId : undefined,
        }), { TTL: 120, timeout: 10000 });
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode || 0;
        if (status === 404 || status === 410) {
          await db("rusich_push_subscriptions?endpoint=eq." + encodeURIComponent(sub.endpoint) +
            "&employee_id=eq." + encodeURIComponent(employee), "DELETE");
          return reply({ error: "subscription_expired" }, 410);
        }
        return reply({ error: "push_delivery_failed", providerStatus: status }, 502);
      }
      return reply({ ok: true });
    }
    if (input.action === "unsubscribe") {
      await db("rusich_push_subscriptions?endpoint=eq." + encodeURIComponent(sub.endpoint) + "&employee_id=eq." + encodeURIComponent(employee), "DELETE");
    } else {
      await db("rusich_push_subscriptions?on_conflict=endpoint", "POST", {
        endpoint: sub.endpoint, employee_id: employee, subscription: sub, updated_at: new Date().toISOString(),
      }, { Prefer: "resolution=merge-duplicates" });
    }
    return reply({ ok: true });
  } catch {
    return reply({ error: "Push request failed" }, 500);
  }
});
