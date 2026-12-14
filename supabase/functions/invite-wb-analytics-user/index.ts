import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const APP_URL = "https://ilya20012026.github.io/jewelry/?wb_analytics_invite=1";
const APP_ORIGIN = "https://ilya20012026.github.io";
const ALLOWED_ORIGINS = new Set([
  APP_ORIGIN,
  "http://localhost:8765",
  "http://127.0.0.1:8765",
]);

function keyFromEnvironment(pluralName: string, legacyName: string): string | null {
  const legacy = Deno.env.get(legacyName);
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get(pluralName) || "{}");
    return typeof keys.default === "string" ? keys.default : null;
  } catch {
    return null;
  }
}

function makeCorsHeaders(origin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : APP_ORIGIN,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function jsonResponse(body: Record<string, unknown>, status: number, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function isExistingAccountError(error: { code?: string; message?: string } | null): boolean {
  const code = String(error?.code || "").toLowerCase();
  const message = String(error?.message || "").toLowerCase();
  return code === "email_exists" || /already\s+(registered|exists)|user\s+already/i.test(message);
}

Deno.serve(async (request: Request): Promise<Response> => {
  const origin = request.headers.get("origin") || "";
  const cors = makeCorsHeaders(origin);
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return jsonResponse({ code: "ORIGIN_NOT_ALLOWED" }, 403, cors);
  }
  if (request.method !== "POST") return jsonResponse({ code: "METHOD_NOT_ALLOWED" }, 405, cors);

  const authorization = request.headers.get("authorization") || "";
  const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch) return jsonResponse({ code: "AUTH_REQUIRED" }, 401, cors);

  let email = "";
  try {
    const body = await request.json();
    email = String(body?.email || "").trim().toLowerCase();
  } catch {
    return jsonResponse({ code: "INVALID_BODY" }, 400, cors);
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return jsonResponse({ code: "INVALID_EMAIL" }, 400, cors);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKey = keyFromEnvironment("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const secretKey = keyFromEnvironment("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !publishableKey || !secretKey) {
    return jsonResponse({ code: "SERVER_CONFIGURATION_ERROR" }, 500, cors);
  }

  const authOptions = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: authOptions,
    global: { headers: { Authorization: authorization } },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser(tokenMatch[1]);
  if (userError || !userData.user) return jsonResponse({ code: "AUTH_REQUIRED" }, 401, cors);

  const { data: access, error: accessError } = await userClient
    .from("wb_analytics_access")
    .select("access_role")
    .eq("user_id", userData.user.id)
    .maybeSingle();
  if (accessError) return jsonResponse({ code: "ACCESS_CHECK_FAILED" }, 503, cors);
  if (access?.access_role !== "owner") return jsonResponse({ code: "OWNER_REQUIRED" }, 403, cors);

  const adminClient = createClient(supabaseUrl, secretKey, { auth: authOptions });
  const { data: inviteData, error: inviteError } = await adminClient.auth.admin.inviteUserByEmail(email, {
    redirectTo: APP_URL,
  });

  if (!inviteError && inviteData.user) {
    const { error: grantError } = await adminClient.from("wb_analytics_access").upsert({
      user_id: inviteData.user.id,
      email,
      access_role: "viewer",
      granted_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
    if (grantError) return jsonResponse({ code: "INVITE_SENT_ACCESS_PENDING" }, 502, cors);
    return jsonResponse({ status: "invited" }, 200, cors);
  }

  if (isExistingAccountError(inviteError)) {
    const { error: grantError } = await userClient.rpc("wb_grant_analytics_access", { target_email: email });
    if (grantError?.message?.includes("OWNER_PROTECTED")) {
      return jsonResponse({ code: "ALREADY_OWNER" }, 409, cors);
    }
    if (grantError) return jsonResponse({ code: "ACCESS_GRANT_FAILED" }, 400, cors);
    return jsonResponse({ status: "granted_existing" }, 200, cors);
  }

  return jsonResponse({ code: "INVITE_FAILED" }, 502, cors);
});
