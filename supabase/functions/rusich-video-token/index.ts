import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { AccessToken } from "npm:livekit-server-sdk@2.20.1";

const APP_ORIGIN = "https://ilya20012026.github.io";
const ROOM_NAME = "rusich-main-hall";
const cors = {
  "Access-Control-Allow-Origin": APP_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Vary": "Origin",
};
function reply(body: Record<string, unknown>, status = 200, origin = "") {
  const allowedOrigin = origin === APP_ORIGIN || origin === "http://localhost:8765" || origin === "http://127.0.0.1:8765";
  return new Response(JSON.stringify(body), { status, headers: {
    ...cors,
    "Access-Control-Allow-Origin": allowedOrigin ? origin : APP_ORIGIN,
    "Content-Type": "application/json; charset=utf-8",
  }});
}
function envKey(group: string, legacy: string) {
  const direct = Deno.env.get(legacy);
  if (direct) return direct;
  try {
    const parsed = JSON.parse(Deno.env.get(group) || "{}");
    return typeof parsed.default === "string" ? parsed.default : "";
  } catch { return ""; }
}
async function rest<T>(path: string, secret: string): Promise<T> {
  const response = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/${path}`, {
    headers: { apikey: secret, Authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("database_unavailable");
  return await response.json() as T;
}
Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") || "";
  if (req.method === "OPTIONS") return reply({ ok: true }, 200, origin);
  if (origin && ![APP_ORIGIN, "http://localhost:8765", "http://127.0.0.1:8765"].includes(origin)) {
    return reply({ error: "REQUEST_DENIED" }, 403, origin);
  }
  if (req.method !== "POST") return reply({ error: "REQUEST_DENIED" }, 405, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const publishable = envKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const service = envKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  const livekitUrl = Deno.env.get("LIVEKIT_URL") || "";
  const livekitKey = Deno.env.get("LIVEKIT_API_KEY") || "";
  const livekitSecret = Deno.env.get("LIVEKIT_API_SECRET") || "";
  if (!supabaseUrl || !publishable || !service) return reply({ error: "SERVICE_UNAVAILABLE" }, 503, origin);
  if (!livekitUrl || !livekitKey || !livekitSecret) return reply({ error: "VIDEO_UNAVAILABLE" }, 503, origin);

  const authorization = req.headers.get("authorization") || "";
  if (!/^Bearer\s+\S+/i.test(authorization)) return reply({ error: "AUTH_REQUIRED" }, 401, origin);
  try {
    const auth = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: publishable, Authorization: authorization },
      signal: AbortSignal.timeout(12000),
    });
    if (!auth.ok) return reply({ error: "AUTH_REQUIRED" }, 401, origin);
    const user = await auth.json();
    if (!user?.id) return reply({ error: "AUTH_REQUIRED" }, 401, origin);

    const accessRows = await rest<Array<{ user_id: string; employee_id: string | null; access_role: string; active: boolean; username: string | null }>>(
      `rusich_app_access?select=user_id,employee_id,access_role,active,username&user_id=eq.${encodeURIComponent(user.id)}&active=eq.true&limit=1`, service,
    );
    const access = accessRows[0];
    if (!access || !["owner", "manager", "employee"].includes(access.access_role) || !access.employee_id) {
      return reply({ error: "APP_ACCESS_REQUIRED" }, 403, origin);
    }

    const employeeRows = await rest<Array<{ name: string | null }>>(
      `employees?select=name&id=eq.${encodeURIComponent(access.employee_id)}&limit=1`, service,
    );
    const displayName = String(employeeRows[0]?.name || access.username || "Сотрудник").trim().slice(0, 80);
    const token = new AccessToken(livekitKey, livekitSecret, {
      identity: String(user.id), name: displayName, ttl: "2h",
    });
    token.addGrant({ roomJoin: true, room: ROOM_NAME, canPublish: true, canSubscribe: true });
    return reply({ server_url: livekitUrl, token: await token.toJwt(), room_name: "Общий зал" }, 200, origin);
  } catch {
    return reply({ error: "VIDEO_UNAVAILABLE" }, 503, origin);
  }
});
