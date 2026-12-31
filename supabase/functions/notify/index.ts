// Розсилає чергу сповіщень (push_outbox) на телефони. GET віддає публічний ключ для підписки.
// Викликати може будь-хто: функція лише відправляє те, що вже в черзі, і нічого не показує.
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

// Ключі створюються самі під час першого виклику й лежать у таблиці, доступній лише серверу
async function keys(): Promise<{ public_key: string; private_key: string }> {
  const read = async () => { const r = await sb.from("push_keys").select("public_key,private_key").maybeSingle(); if (r.error) throw r.error; return r.data; };
  const k = await read(); if (k) return k;
  const n = webpush.generateVAPIDKeys();
  const r = await sb.from("push_keys").upsert({ id: true, public_key: n.publicKey, private_key: n.privateKey }, { ignoreDuplicates: true });
  if (r.error) throw r.error;
  return (await read())!;
}

Deno.serve(async (req) => {
  try {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    const k = await keys();
    if (req.method === "GET") return json({ key: k.public_key });
    if (req.method !== "POST") return json({ error: "Метод не підтримується" }, 405);
    const { data, error } = await sb.rpc("push_claim"); if (error) throw error;
    await Promise.all((data as { sub: string; endpoint: string; p256dh: string; auth: string; kind: string; title: string; body: string }[]).map(async (x) => {
      try {
        const d = webpush.generateRequestDetails({ endpoint: x.endpoint, keys: { p256dh: x.p256dh, auth: x.auth } }, JSON.stringify({ kind: x.kind, title: x.title, body: x.body }),
          { TTL: 86400, urgency: "high", vapidDetails: { subject: "https://bugsbuuny111-arch.github.io/Recruit/", publicKey: k.public_key, privateKey: k.private_key } });
        const r = await fetch(d.endpoint, { method: "POST", headers: d.headers as Record<string, string>, body: new Uint8Array(d.body), redirect: "error", signal: AbortSignal.timeout(10000) });
        await r.body?.cancel();
        // Застосунок видалили або вимкнули сповіщення: телефон прибираємо
        if (r.status === 404 || r.status === 410) await sb.from("push_subscriptions").delete().eq("id", x.sub);
        else if (!r.ok) console.error("push", r.status);
      } catch (e) { console.error("push", (e as Error).message); }
    }));
    return json({ ok: true });
  } catch (e) {
    console.error(e);
    return json({ error: "Помилка сервера" }, 500);
  }
});
