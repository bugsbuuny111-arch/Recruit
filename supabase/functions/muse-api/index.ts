// «Рекрут» — API для Muse. Авторизація: Authorization: Bearer rk_…
// Телефони, месенджери, прізвища й нотатки кандидатів назовні не віддаються (RODO).
import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b, null, 1), { status: s, headers: { "Content-Type": "application/json; charset=utf-8" } });
class Bad extends Error { constructor(public status: number, m: string) { super(m); } }
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
const must = (r: { data: unknown; error: { message: string; code?: string } | null }) => {
  if (r.error) {
    const c = r.error.code || "";
    if (c === "23503") throw new Bad(400, "Вакансію, агенцію або кандидата з таким id не знайдено");
    if (c.startsWith("22") || c.startsWith("23")) throw new Bad(400, "Неправильні дані: " + r.error.message);
    throw r.error;
  }
  return r.data;
};
async function sha256(s: string) {
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...b].map(x => x.toString(16).padStart(2, "0")).join("");
}

type F = "text" | "long" | "num" | "day" | "link" | "bool" | "int" | "web" | "tr" | "id" | "time" | "date" | string[];
const SHARED = ["agencies", "vacancies"]; // тут показуємо ще й mine: чи створив запис власник ключа
const T: Record<string, { out: string; order: string; fields: Record<string, F>; req: string[]; write: string[] }> = {
  agencies: {
    out: "id,name,commission_amount,commission_amount_max,commission_type,payout_condition,payout_day,invoice_required,contact_name,contact_link,is_active,owner_id", order: "name",
    fields: { name: "text", commission_amount: "num", commission_amount_max: "num", commission_type: ["netto", "gross"], payout_condition: ["14d", "30d", "split_14_30", "hourly"], payout_day: "day", invoice_required: "bool", contact_name: "text", contact_link: "link", is_active: "bool" },
    req: ["name"], write: ["POST", "PATCH"] },
  vacancies: {
    out: "id,title,city,agency_id,rate_min,rate_max,rate_type,schedule,contract,housing,housing_details,couples,conditions,details,image_url,tr,in_bot,description,status,created_at,owner_id", order: "created_at",
    fields: { title: "text", city: "text", agency_id: "id", rate_min: "num", rate_max: "num", rate_type: ["netto", "brutto"], schedule: "text", contract: ["zlecenie", "o_prace", "tymczasowa", "b2b"], housing: "bool", housing_details: "text", couples: ["yes", "no"], conditions: "long", details: "long", image_url: "web", tr: "tr", in_bot: "bool", description: "long", status: ["active", "paused", "closed"] },
    req: ["title", "city"], write: ["POST", "PATCH"] },
  candidates: {
    out: "id,full_name,city,status,vacancy_id,agency_id,start_date,end_date,source,phone,consent_at,created_at", order: "created_at",
    fields: { full_name: "text", phone: "text", messenger: "text", city: "text", vacancy_id: "id", agency_id: "id", status: ["new", "contacted", "ready", "submitted", "hired", "left", "rejected"], start_date: "date", end_date: "date", notes: "long" },
    req: ["full_name"], write: ["POST", "PATCH"] },
  publications: {
    out: "id,vacancy_id,group_name,group_url,post_text,status,planned_at,published_at,status_at,post_url,comments_count,reactions_count,stats_at", order: "planned_at",
    fields: { vacancy_id: "id", group_name: "text", group_url: "text", post_text: "long", planned_at: "time", status: ["planned", "moderation", "published", "rejected", "skipped"], status_at: "time", published_at: "time", post_url: "web", comments_count: "int", reactions_count: "int", feedback: "long" },
    req: ["vacancy_id", "group_name"], write: ["POST", "PATCH"] },
  conversations: {
    out: "id,person_name,chat_url,vacancy_id,publication_id,candidate_id,status,last_at,created_at", order: "created_at",
    fields: { person_name: "text", chat_url: "web", vacancy_id: "id", publication_id: "id", status: ["new", "talking", "waiting", "done", "declined"], last_message: "long", summary: "long" },
    req: ["person_name", "chat_url"], write: ["POST", "PATCH"] },
  commissions: { out: "id,candidate_id,agency_id,amount,currency,status,due_date,paid_at", order: "created_at", fields: {}, req: [], write: [] },
};
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function clean(t: string, body: Row, create: boolean): Row {
  const d = T[t], o: Row = {};
  for (const [k, f] of Object.entries(d.fields)) {
    if (!(k in body)) continue;
    const v = body[k];
    if (v === null || v === "") { if (d.req.includes(k) || Array.isArray(f) || f === "bool") throw new Bad(400, k + " не може бути порожнім"); o[k] = null; continue; }
    if (Array.isArray(f)) { if (!f.includes(v)) throw new Bad(400, `${k}: ${f.join(" | ")}`); o[k] = v; }
    else if (f === "num") { const n = Number(v); if (!isFinite(n) || n < 0) throw new Bad(400, k + " має бути числом"); o[k] = n; }
    else if (f === "int") { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 1e9) throw new Bad(400, k + " має бути цілим числом"); o[k] = n; }
    else if (f === "web") { const s = String(v).trim(); if (!/^https?:\/\//i.test(s) || s.length > 500) throw new Bad(400, k + " має починатися з https://"); o[k] = s; }
    else if (f === "tr") { // переклади: лише три мови й текстові поля
      if (typeof v !== "object" || Array.isArray(v)) throw new Bad(400, k + " має бути об’єктом {pl, ru, en}");
      const r: Row = {}, max: Record<string, number> = { title: 200, city: 200, schedule: 200, housing_details: 200, conditions: 5000, details: 5000 };
      for (const [l, g] of Object.entries(v as Row)) {
        if (!["pl", "ru", "en"].includes(l) || !g || typeof g !== "object" || Array.isArray(g)) throw new Bad(400, k + ": мови pl | ru | en, у кожній об’єкт із полями");
        r[l] = {}; for (const [n, s] of Object.entries(g as Row)) { if (!Object.hasOwn(max, n) || typeof s !== "string") throw new Bad(400, `${k}.${l}: ${Object.keys(max).join(" | ")}`); if (s.trim()) r[l][n] = s.trim().slice(0, max[n]); }
      }
      o[k] = r; }
    else if (f === "day") { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 31) throw new Bad(400, k + " має бути числом від 1 до 31"); o[k] = n; }
    else if (f === "link") { const s = String(v).trim().slice(0, 500); if (!/^(https?|viber|tg):\/\//i.test(s)) throw new Bad(400, k + " має починатися з https://, viber:// або tg://"); o[k] = s; }
    else if (f === "bool") { if (typeof v !== "boolean") throw new Bad(400, k + ": true | false"); o[k] = v; }
    else if (f === "id") { if (!UUID.test(String(v))) throw new Bad(400, k + " має бути id"); o[k] = v; }
    else if (f === "date") { const s = String(v); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s) throw new Bad(400, k + " має бути датою РРРР-ММ-ДД"); o[k] = s; }
    else if (f === "time") { const n = Date.parse(String(v)); if (isNaN(n)) throw new Bad(400, k + " має бути ISO 8601, напр. 2027-01-05T18:00:00+01:00"); o[k] = new Date(n).toISOString(); }
    else { const s = String(v).trim().slice(0, f === "long" ? 5000 : 200); if (k === "group_url" && !/^https?:\/\//i.test(s)) throw new Bad(400, "group_url має починатися з https://"); if (!s && d.req.includes(k)) throw new Bad(400, k + " обов’язковий"); o[k] = s; }
  }
  if (create) for (const k of d.req) if (!o[k]) throw new Bad(400, k + " обов’язковий");
  if (!Object.keys(o).length) throw new Bad(400, "Немає полів для запису. Доступні: " + Object.keys(d.fields).join(", "));
  return o;
}
const view = (t: string, r: Row, U: string): Row => {
  if (SHARED.includes(t)) { const { owner_id, ...x } = r; return { ...x, mine: owner_id === U }; }
  if (t === "conversations") { const { person_name, chat_url, ...x } = r; return { ...x, first_name: String(person_name).trim().split(/\s+/)[0], has_chat: !!chat_url }; }
  if (t !== "candidates") return r;
  const { full_name, phone, consent_at, ...x } = r;
  return { ...x, first_name: String(full_name).trim().split(/\s+/)[0], has_phone: !!phone, has_consent: !!consent_at };
};

Deno.serve(async (req) => {
  try {
    const url = new URL(req.url), m = req.method;
    const seg = url.pathname.replace(/^.*?\/muse-api/, "").split("/").filter(Boolean);
    const tok = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!/^rk_[0-9a-f]{48}$/.test(tok)) throw new Bad(401, "Потрібен ключ: Authorization: Bearer rk_…");
    const key = must(await sb.from("api_keys").select("id,owner_id").eq("key_hash", await sha256(tok)).maybeSingle()) as Row | null;
    if (!key) throw new Bad(401, "Ключ недійсний або відкликаний");
    const U = key.owner_id as string;
    await sb.from("api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", key.id);

    const me = must(await sb.from("team_members").select("team_id").eq("user_id", U).maybeSingle()) as Row | null;
    const team = me ? (must(await sb.from("team_members").select("user_id").eq("team_id", me.team_id)) as Row[]).map(x => x.user_id as string) : [U];
    // Усі дані спільні для команди; ключ особистий

    if (!seg.length) {
      if (m !== "GET") throw new Bad(405, "Метод не підтримується");
      const n = async (t: string, col: string, vals: string[]) => { const r = await sb.from(t).select("id", { count: "exact", head: true }).in("owner_id", team).in(col, vals); if (r.error) throw r.error; return r.count; };
      return json({ app: "Рекрут", active_vacancies: await n("vacancies", "status", ["active"]), candidates_in_work: await n("candidates", "status", ["new", "contacted", "ready"]), planned_posts: await n("publications", "status", ["planned"]), open_conversations: await n("conversations", "status", ["new", "talking", "waiting"]),
        endpoints: Object.entries(T).map(([t, d]) => ({ path: "/" + t, methods: ["GET", ...d.write], fields: d.fields, required: d.req })) });
    }
    const t = seg[0], d = Object.hasOwn(T, t) ? T[t] : null;
    if (!d || seg.length > 2) throw new Bad(404, "Невідомий шлях. GET / — список можливостей");
    const id = seg[1];
    if (id && !UUID.test(id)) throw new Bad(404, "Запис не знайдено");
    if (m === "GET") {
      if (id) {
        const r = must(await sb.from(t).select(d.out).in("owner_id", team).eq("id", id).maybeSingle()) as Row | null;
        if (!r) throw new Bad(404, "Запис не знайдено");
        return json(view(t, r, U));
      }
      let q = sb.from(t).select(d.out).in("owner_id", team).order(d.order, { ascending: d.order !== "created_at" }).limit(200);
      const st = url.searchParams.get("status");
      if (st && t !== "agencies") q = q.eq("status", st);
      return json((must(await q) as Row[]).map(r => view(t, r, U)));
    }
    if (!d.write.includes(m) || (m === "POST") === !!id) throw new Bad(405, "Метод не підтримується");
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Bad(400, "Тіло має бути JSON-об’єктом");
    const o = clean(t, body, m === "POST");
    if (t === "candidates" && o.status === "submitted") o.submitted_at = new Date().toISOString();
    if (t === "candidates" && o.status && o.status !== "left" && !("end_date" in o)) o.end_date = null;
    if (t === "publications") { // дату статусу ставить тригер post_status
      if ("comments_count" in o || "reactions_count" in o) o.stats_at = new Date().toISOString();
    }
    // Та сама розмова вдруге: оновлюємо наявний запис, а не створюємо копію
    if (t === "conversations" && m === "POST") {
      const r = must(await sb.from(t).update(o).in("owner_id", team).eq("chat_url", o.chat_url).select(d.out).maybeSingle()) as Row | null;
      if (r) return json(view(t, r, U));
    }
    if (m === "POST") return json(view(t, must(await sb.from(t).insert({ ...o, owner_id: U }).select(d.out).single()) as Row, U), 201);
    const r = must(await sb.from(t).update(o).in("owner_id", team).eq("id", id).select(d.out).maybeSingle()) as Row | null;
    if (!r) throw new Bad(404, "Запис не знайдено");
    return json(view(t, r, U));
  } catch (e) {
    if (e instanceof Bad) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Помилка сервера" }, 500);
  }
});
