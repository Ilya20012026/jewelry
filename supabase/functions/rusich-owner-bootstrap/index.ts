import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const APP_URL = "https://ilya20012026.github.io/jewelry/";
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
function response(origin: string) {
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: {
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
  if (req.method === "OPTIONS") return response(origin);
  if (origin && !ALLOWED_ORIGINS.has(origin)) return new Response(null, { status: 403 });
  if (req.method !== "POST") return new Response(null, { status: 405 });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKey = keyFromEnvironment("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const secretKey = keyFromEnvironment("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !publishableKey || !secretKey) return new Response(null, { status: 503 });

  try {
    const rawBody = await req.text();
    if (rawBody.length > 4096) return response(origin);
    const email = String(JSON.parse(rawBody)?.email || "").trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return response(origin);

    const forwarded = req.headers.get("x-forwarded-for") || "";
    const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || forwarded.split(",").at(-1) || "unknown").trim().slice(0, 128);
    const admin = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const [emailKey, ipKey] = await Promise.all([
      digest(`owner-bootstrap:${email}`, secretKey), digest(`owner-bootstrap-ip:${ip}`, secretKey),
    ]);
    const { data: withinLimit, error: limitError } = await admin.rpc("rusich_auth_allow_and_record_email_request", {
      p_email_key: emailKey, p_ip_key: ipKey,
    });
    if (limitError || withinLimit !== true) return response(origin);

    const { data: owner, error } = await admin.from("rusich_app_access")
      .select("user_id").eq("email", email).eq("access_role", "owner").eq("active", true).is("username", null).maybeSingle();
    if (error || !owner?.user_id) return response(origin);

    // Recovery links work for this one-time setup without leaving ordinary
    // email magic-link sign-in enabled for the team.
    await fetch(`${supabaseUrl}/auth/v1/recover?redirect_to=${encodeURIComponent(APP_URL)}`, {
      method: "POST", headers: { apikey: publishableKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    return response(origin);
  } catch {
    return response(origin);
  }
});
