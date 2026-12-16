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
function response(body: Record<string, unknown>, status: number, origin: string) {
  return new Response(JSON.stringify(body), { status, headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : APP_ORIGIN,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  }});
}
function validEmail(email: string) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
async function sendCredentialSetupLink(email: string, url: string, apiKey: string): Promise<boolean> {
  try {
    const result = await fetch(`${url}/auth/v1/recover?redirect_to=${encodeURIComponent(APP_URL)}`, {
      method: "POST",
      headers: { apikey: apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    return result.ok;
  } catch { return false; }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") || "";
  if (req.method === "OPTIONS") return response({ ok: true }, 200, origin);
  if (origin && !ALLOWED_ORIGINS.has(origin)) return response({ code: "ORIGIN_NOT_ALLOWED" }, 403, origin);
  if (req.method !== "POST") return response({ code: "METHOD_NOT_ALLOWED" }, 405, origin);

  const authorization = req.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return response({ code: "AUTH_REQUIRED" }, 401, origin);
  const emailKey = keyFromEnvironment("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const secretKey = keyFromEnvironment("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  const url = Deno.env.get("SUPABASE_URL");
  if (!emailKey || !secretKey || !url) return response({ code: "SERVER_CONFIGURATION_ERROR" }, 500, origin);

  const authOptions = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
  const userClient = createClient(url, emailKey, {
    auth: authOptions,
    global: { headers: { Authorization: authorization } },
  });
  const { data: userResult, error: userError } = await userClient.auth.getUser(match[1]);
  if (userError || !userResult.user) return response({ code: "AUTH_REQUIRED" }, 401, origin);

  const { data: inviter, error: inviterError } = await userClient.from("rusich_app_access")
    .select("access_role,active").eq("user_id", userResult.user.id).maybeSingle();
  if (inviterError) return response({ code: "ACCESS_CHECK_FAILED" }, 503, origin);
  if (!inviter?.active || !["owner", "manager"].includes(inviter.access_role)) {
    return response({ code: "MANAGER_REQUIRED" }, 403, origin);
  }

  let email = "", employeeId = "";
  try {
    const body = await req.json();
    email = String(body?.email || "").trim().toLowerCase();
    employeeId = String(body?.employee_id || "").trim();
  } catch { return response({ code: "INVALID_BODY" }, 400, origin); }
  if (!validEmail(email)) return response({ code: "INVALID_EMAIL" }, 400, origin);
  if (!employeeId || employeeId.length > 100) return response({ code: "INVALID_EMPLOYEE" }, 400, origin);

  const admin = createClient(url, secretKey, { auth: authOptions });
  const { data: employee, error: employeeError } = await admin.from("employees")
    .select("id,name,role").eq("id", employeeId).maybeSingle();
  if (employeeError) return response({ code: "EMPLOYEE_LOOKUP_FAILED" }, 503, origin);
  if (!employee) return response({ code: "EMPLOYEE_NOT_FOUND" }, 404, origin);
  const elevated = employee.role === "admin";
  if (elevated && inviter.access_role !== "owner") return response({ code: "OWNER_REQUIRED_FOR_MANAGER" }, 403, origin);

  const { data: employeeAccess, error: employeeAccessError } = await admin.from("rusich_app_access")
    .select("user_id,email,active,username").eq("employee_id", employeeId).maybeSingle();
  if (employeeAccessError) return response({ code: "ACCESS_LOOKUP_FAILED" }, 503, origin);
  if (employeeAccess?.active) {
    if (employeeAccess.email !== email) return response({ code: "EMPLOYEE_ALREADY_LINKED" }, 409, origin);
    if (!employeeAccess.username) {
      const sent = await sendCredentialSetupLink(email, url, emailKey);
      return sent
        ? response({ status: "setup_sent", email, employee: employee.name }, 200, origin)
        : response({ code: "INVITE_FAILED" }, 502, origin);
    }
    return response({ status: "already_linked", email, employee: employee.name }, 200, origin);
  }
  const { data: emailAccess, error: emailAccessError } = await admin.from("rusich_app_access")
    .select("user_id,employee_id,active").eq("email", email).maybeSingle();
  if (emailAccessError) return response({ code: "ACCESS_LOOKUP_FAILED" }, 503, origin);
  if (emailAccess?.active) return response({ code: "EMAIL_ALREADY_AUTHORIZED" }, 409, origin);

  let userId = "";
  let invited = false;
  const { data: invite, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: APP_URL,
    data: { rusich_invited_employee: employeeId },
  });
  if (!inviteError && invite.user) {
    userId = invite.user.id;
    invited = true;
  } else if (String(inviteError?.code || "").toLowerCase() === "email_exists" || /already\s+(registered|exists)|user\s+already/i.test(String(inviteError?.message || ""))) {
    // Existing Auth accounts may be linked without sending them a duplicate invite.
    for (let page = 1; page <= 20 && !userId; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) return response({ code: "USER_LOOKUP_FAILED" }, 503, origin);
      userId = data.users.find(user => String(user.email || "").toLowerCase() === email)?.id || "";
      if (data.users.length < 1000) break;
    }
    if (!userId) return response({ code: "USER_LOOKUP_FAILED" }, 503, origin);
  } else {
    const msg = String(inviteError?.message || "").toLowerCase();
    const rateLimited = Number((inviteError as { status?: number } | null)?.status) === 429 || /rate.?limit|too many|smtp|email.*send/i.test(msg);
    return response({ code: rateLimited ? "EMAIL_DELIVERY_LIMIT" : "INVITE_FAILED" }, 502, origin);
  }

  const { error: saveError } = await admin.from("rusich_app_access").upsert({
    user_id: userId,
    email,
    employee_id: employeeId,
    access_role: elevated ? "manager" : "employee",
    active: true,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (saveError) return response({ code: "INVITE_SENT_ACCESS_PENDING" }, 502, origin);
  if (!invited) {
    const sent = await sendCredentialSetupLink(email, url, emailKey);
    if (!sent) return response({ code: "INVITE_FAILED" }, 502, origin);
  }
  return response({ status: invited ? "invited" : "setup_sent", email, employee: employee.name }, 200, origin);
});
