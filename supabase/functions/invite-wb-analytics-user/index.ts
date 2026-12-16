const APP_ORIGIN = "https://ilya20012026.github.io";

Deno.serve(req => {
  const origin = req.headers.get("origin") || APP_ORIGIN;
  const headers = {
    "Access-Control-Allow-Origin": origin === APP_ORIGIN ? origin : APP_ORIGIN,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "Vary": "Origin",
  };
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  return new Response(JSON.stringify({ code: "RETIRED", message: "Используйте приглашение сотрудника из приложения РУСИЧЪ." }), {
    status: 410,
    headers,
  });
});
