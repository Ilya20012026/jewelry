import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const APP_ORIGIN = "https://ilya20012026.github.io";
const ALLOWED_ORIGINS = new Set([APP_ORIGIN, "http://localhost:8765", "http://127.0.0.1:8765"]);

function keyFromEnvironment(plural: string, legacy: string): string | null {
  const old = Deno.env.get(legacy);
  if (old) return old;
  try {
    const keys = JSON.parse(Deno.env.get(plural) || "{}");
    return typeof keys.default === "string" ? keys.default : null;
  } catch { return null; }
}
function json(body: Record<string, unknown>, status: number, origin: string) {
  return new Response(JSON.stringify(body), { status, headers: {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : APP_ORIGIN,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin",
  }});
}
async function digest(value: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") || "";
  if (req.method === "OPTIONS") return json({ ok: true }, 200, origin);
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json({ error: "REQUEST_FAILED" }, 403, origin);
  if (req.method !== "POST") return json({ error: "REQUEST_FAILED" }, 405, origin);
  if (Number(req.headers.get("content-length") || "0") > 4096) return json({ error: "REQUEST_FAILED" }, 413, origin);

  let username = "", password = "";
  try {
    const rawBody = await req.text();
    if (rawBody.length > 4096) return json({ error: "LOGIN_FAILED" }, 400, origin);
    const body = JSON.parse(rawBody);
    username = String(body?.username || "").trim().normalize("NFC").toLowerCase();
    password = String(body?.password || "");
  } catch { return json({ error: "LOGIN_FAILED" }, 400, origin); }
  if (!/^[\p{L}\p{N}._-]{3,32}$/u.test(username) || password.length > 128 || !password) return json({ error: "LOGIN_FAILED" }, 400, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKey = keyFromEnvironment("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const secretKey = keyFromEnvironment("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !publishableKey || !secretKey) return json({ error: "SERVICE_UNAVAILABLE" }, 503, origin);

  try {
    const forwarded = req.headers.get("x-forwarded-for") || "";
    const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || forwarded.split(",").at(-1) || "unknown").trim().slice(0, 128);
    const [userBucket, ipBucket] = await Promise.all([
      digest(`username:${username}`, secretKey), digest(`ip:${ip}`, secretKey),
    ]);
    const admin = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data: allowed, error: rateError } = await admin.rpc("rusich_auth_check_attempt", {
      p_user_key: userBucket, p_ip_key: ipBucket,
    });
    if (rateError) return json({ error: "SERVICE_UNAVAILABLE" }, 503, origin);
    if (allowed !== true) return json({ error: "RATE_LIMITED" }, 429, origin);

    const { data: access, error: lookupError } = await admin.from("rusich_app_access")
      .select("user_id,email,active,username").eq("username", username).maybeSingle();
    if (lookupError) return json({ error: "SERVICE_UNAVAILABLE" }, 503, origin);
    const email = access?.active && access?.username ? access.email : `invalid-${userBucket.slice(0, 24)}@invalid.local`;

    // Keep the real email lookup and Auth password grant on the server. The
    // browser receives only the resulting session after both account and
    // allowlist checks pass.
    const authResponse = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST", headers: { apikey: publishableKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const session = await authResponse.json().catch(() => null);
    if (!authResponse.ok || !access?.active || !access.username || !session?.user?.id || session.user.id !== access.user_id || !session.access_token || !session.refresh_token) {
      await admin.rpc("rusich_auth_record_failure", { p_user_key: userBucket, p_ip_key: ipBucket });
      return json({ error: "LOGIN_FAILED" }, 401, origin);
    }
    return json({ access_token: session.access_token, refresh_token: session.refresh_token }, 200, origin);
  } catch {
    return json({ error: "SERVICE_UNAVAILABLE" }, 503, origin);
  }
});
