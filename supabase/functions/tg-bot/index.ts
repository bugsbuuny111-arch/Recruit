// Telegram-бот для кандидатів. Вакансії й відгуки — та сама база, що й у застосунку.
// Токен лежить у секреті TELEGRAM_BOT_TOKEN. POST приймаємо лише з підписом, який знає тільки Telegram.
// Стать і вік навмисно не питаємо: відбір за ними в Польщі — дискримінація. Лише підтвердження «мені є 18».
import { createClient } from "jsr:@supabase/supabase-js@2";
import { draw, look } from "./card.ts";
import { LANGS, langOf, TX } from "./text.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const TOKEN = (Deno.env.get("TELEGRAM_BOT_TOKEN") || "").trim();
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
// deno-lint-ignore no-explicit-any
type Any = any;

const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, "0")).join("");
const hook = () => sha("webhook:" + TOKEN);
async function tg(method: string, body: Any = {}): Promise<Any> {
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(method === "sendPhoto" ? 30000 : 10000) });
  const j = await r.json();
  if (!j.ok) throw new Error(`${method}: ${j.error_code} ${j.description}`); // адресу з токеном у журнал не пишемо
  return j.result;
}
const must = (r: Any) => { if (r.error) throw r.error; return r.data; };

const esc = (v: unknown) => String(v ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
const btn = (text: string, data: string) => ({ text, callback_data: data });
const say = (id: number, text: string, rows?: Any[][], extra: Any = {}) => tg("sendMessage", { chat_id: id, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...(rows ? { reply_markup: { inline_keyboard: rows } } : {}), ...extra });
const t = (u: Any) => TX[langOf(u)];
const home = (u: Any) => [[btn(t(u).find, "find")], [btn(t(u).mine, "mine")], [btn(t(u).lang, "lang")]];
const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const rate = (v: Any, h: string) => v.rate_min == null && v.rate_max == null ? "" : `${[v.rate_min, v.rate_max].filter((x) => x != null).map((x) => String(+x).replace(".", ",")).join("–")} zł/${h} ${v.rate_type}`;
const cut = (s: string, n: number) => s.length > n ? s.slice(0, n).trimEnd() + "…" : s;
const DEAL: Record<string, string> = { zlecenie: "umowa zlecenie", o_prace: "umowa o pracę", tymczasowa: "praca tymczasowa", b2b: "B2B" };
const house = (v: Any, x: Any) => v.housing ? `${x.housing}: ${esc(v.housing_details || x.given)}` : x.nohouse;
// Усі цифри текстом: так вакансії легко порівняти, не розглядаючи картинку
const card = (v: Any, x: Any, n = 600) => [`<b>${esc(v.title)}</b>`, `📍 ${esc(v.city)}`, rate(v, x.hour) && `💰 ${esc(rate(v, x.hour))}`, `🕒 ${x.sched}: ${esc(v.schedule || x.ask)}`,
  `📄 ${x.contract}: ${DEAL[v.contract] || x.ask}`, `🏠 ${house(v, x)}`, v.couples === "yes" && x.pairs, v.conditions && `⚙️ ${esc(cut(v.conditions, n))}`].filter(Boolean).join("\n");
// Тип роботи беремо з назви: перше, що підійшло
const KIND: [string, RegExp][] = [["lift", /навантажувач|вилоч|udt|wózk|форкліфт/i], ["food", /пекар|хліб|piekar|кондит|солод|cukier|nestl|харч|м.яс|молоч|spoż/i], ["prod", /вироб|завод|фабрик|пласт|волокн|produk|fabry|оператор|зварюв/i], ["store", /склад|сортув|комплект|логіст|пакув|chłod|magaz|sortow/i]];
const kindOf = (v: Any) => KIND.find(([, r]) => r.test(v.title))?.[0] || "other";
const sign = (v: Any, art: string, bg: number) => sha(["card", TOKEN, CARD, v.id, art, bg, v.title, v.city, v.rate_min, v.rate_max, v.rate_type, v.schedule, v.housing, v.housing_details].join("|"));
const CARD = 1; // збільш, коли зміниться вигляд картинки
const pairNote = (v: Any, u: Any) => u.data.who === "pair" && !v.couples ? "\n\n" + t(u).pairsAsk : "";
const cardRows = (v: Any, x: Any, open: boolean) => [[btn(x.apply, "a:" + v.id)], [open ? btn(x.less, "u:" + v.id) : btn(x.more, "d:" + v.id)]];
// «Детальніше» розгортає опис у тому самому повідомленні, щоб не гортати чат
async function toggle(u: Any, msg: Any, v: Any, open: boolean) {
  const x = t(u), id = u.tg_id, photo = !!msg?.photo, full = card(v, x) + pairNote(v, u) + "\n\n" + (v.details ? `<b>${x.details}</b>\n${esc(v.details)}` : x.nodetails);
  const text = open ? full : card(v, x, photo ? 300 : 600) + pairNote(v, u), size = text.replace(/<[^>]*>/g, "").replace(/&(amp|lt|gt);/g, "_").length;
  const apart = () => say(id, full, cardRows(v, x, false).slice(0, 1));
  if (!msg?.message_id || !msg.date || (photo && size > 1024)) return apart(); // під картинку Telegram пускає до 1024 знаків
  const o = { chat_id: id, message_id: msg.message_id, parse_mode: "HTML", reply_markup: { inline_keyboard: cardRows(v, x, open) } };
  try { await tg(photo ? "editMessageCaption" : "editMessageText", photo ? { ...o, caption: text } : { ...o, text, link_preview_options: { is_disabled: true } }); }
  catch (e) { if (!/not modified/.test((e as Error).message)) await apart(); } // старе повідомлення вже не змінити
}
async function sendCard(u: Any, v: Any, all: Any[]) {
  const x = t(u), id = u.tg_id, note = pairNote(v, u), rows = cardRows(v, x, false);
  try {
    const { art, bg } = look(v, all), k = await sign(v, art, bg);
    const have = must(await sb.rpc("bot_card", { p_key: k })) as string | null;
    const send = (photo: string) => tg("sendPhoto", { chat_id: id, photo, caption: card(v, x, 300) + note, parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
    const fresh = async () => { const m = await send(`${Deno.env.get("SUPABASE_URL")}/functions/v1/tg-bot?card=${v.id}&k=${k}`), f = m.photo?.at(-1)?.file_id; if (f) must(await sb.rpc("bot_card", { p_key: k, p_file: f })); };
    if (have) await send(have).catch(fresh); else await fresh();
  } catch (e) { console.error("card", (e as Error).message || e); await say(id, card(v, x) + note, rows); } // без картинки, але з вакансією
}
// Малюємо лише за адресою, яку склав сам бот: k залежить від токена
async function picture(id: string, k: string) {
  const all = await vacancies(), v = all.find((x) => x.id === id); if (!v) return json({ error: "Немає" }, 404);
  const { art, bg } = look(v, all);
  if (k !== await sign(v, art, bg)) return json({ error: "Немає доступу" }, 401);
  return new Response(await draw(v, art, bg) as Any, { headers: { "Content-Type": "image/png" } });
}

const vacancies = async (): Promise<Any[]> => must(await sb.rpc("bot_vacancies"));
const save = async (u: Any, o: Any) => { Object.assign(u, o); must(await sb.from("bot_users").update(o).eq("tg_id", u.tg_id)); };
function cities(l: Any[]) {
  const m = new Map<string, { name: string; n: number }>();
  for (const v of l) { const k = key(v.city), c = m.get(k); m.set(k, { name: c?.name || v.city.trim(), n: (c?.n || 0) + 1 }); }
  return [...m].map(([k, c]) => ({ k, ...c })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, "uk"));
}
// Питання пошуку змінюють одне повідомлення, щоб чат не розростався
async function ask(u: Any, text: string, rows: Any[][]) {
  const m = u.msg;
  if (m?.message_id && m.date && !m.photo) try { return await tg("editMessageText", { chat_id: u.tg_id, message_id: m.message_id, text, parse_mode: "HTML", reply_markup: { inline_keyboard: rows } }); } catch (e) { if (/not modified/.test((e as Error).message)) return; }
  return say(u.tg_id, text, rows);
}
const pairUp = (b: Any[]) => { const rows: Any[][] = []; for (let i = 0; i < b.length; i += 2) rows.push(b.slice(i, i + 2)); return rows; };
const askLang = (u: Any) => ask(u, "Оберіть мову • Wybierz język\nВыберите язык • Choose a language", pairUp(LANGS.map(([k, n]) => btn(n, "l:" + k))));
async function askCity(u: Any) {
  const x = t(u), l = await vacancies();
  if (!l.length) { await save(u, { step: "" }); return ask(u, x.none, [[btn(x.back, "home")]]); }
  const cs = cities(l).slice(0, 30);
  await save(u, { step: "city", data: { list: cs.map((c) => c.k) } });
  return ask(u, x.city, [...pairUp(cs.map((c, i) => btn(`${c.name} (${c.n})`, "c:" + i))), [btn(x.cities, "c:all")], [btn(x.back, "home")]]);
}
// Один тип роботи в місті — питати нічого: back веде тоді одразу до міст
async function askKind(u: Any, back = false) {
  const x = t(u), n = new Map<string, number>();
  for (const v of await vacancies()) if (!u.data.city || key(v.city) === u.data.city) n.set(kindOf(v), (n.get(kindOf(v)) || 0) + 1);
  if (n.size < 2) { if (back) return askCity(u); await save(u, { data: { ...u.data, kind: "" } }); return askWho(u); }
  return ask(u, x.kind, [...pairUp(Object.entries(x.kinds).filter(([k]) => n.has(k)).map(([k, s]) => btn(`${s} (${n.get(k)})`, "k:" + k))), [btn(x.any, "k:all")], [btn(x.back, "find")]]);
}
const askWho = (u: Any) => ask(u, t(u).who, [[btn(t(u).solo, "w:solo"), btn(t(u).pair, "w:pair")], [btn(t(u).back, "b:kind")]]);
const askHouse = (u: Any) => ask(u, t(u).house, [[btn(t(u).yes, "h:yes"), btn(t(u).no, "h:no")], [btn(t(u).back, "b:who")]]);
const askWhen = (u: Any) => ask(u, t(u).when, [[btn(t(u).now, "s:now")], [btn(t(u).w2, "s:2w")], [btn(t(u).later, "s:later")], [btn(t(u).back, "b:house")]]);
async function results(u: Any, from = 0) {
  const x = t(u), d = u.data, all = await vacancies(), l = all.filter((v) => (!d.city || key(v.city) === d.city) && (!d.kind || kindOf(v) === d.kind) && (d.housing !== "yes" || v.housing) && (d.who !== "pair" || v.couples !== "no"))
    .sort((a, b) => d.who === "pair" ? +(b.couples === "yes") - +(a.couples === "yes") : 0);
  const end = [[btn(x.change, "b:when")], [btn(x.again, "find")]];
  if (!l.length) return ask(u, x.empty, [...(d.city ? [[btn(x.cities, "c:any")]] : []), ...end]);
  // Короткий список для порівняння, далі картки
  const line = (v: Any, i: number) => `${i + 1}. <b>${esc(cut(v.title, 60))}</b>, ${esc(cut(v.city, 40))}\n${[rate(v, x.hour), v.schedule && cut(v.schedule, 60), v.housing ? "🏠 " + cut(v.housing_details || x.given, 60) : x.nohouse].filter(Boolean).map(esc).join(" • ")}`;
  if (!from) await ask(u, `${x.found}: ${l.length}${x.note ? "\n" + x.note : ""}\n\n${l.slice(0, 15).map(line).join("\n\n")}`, []);
  for (const v of l.slice(from, from + 5)) await sendCard(u, v, all);
  return from + 5 < l.length ? say(u.tg_id, `${x.left}: ${l.length - from - 5}`, [[btn(x.next, "m:" + (from + 5))], ...end]) : say(u.tg_id, x.all, [...end, [btn(x.mine, "mine")]]);
}
// Веде до відгуку: згода → ім’я → телефон → готово
async function apply(u: Any, cfg: Any): Promise<unknown> {
  const x = t(u), id = u.data.want; if (!id) return askCity(u);
  if (!u.consent_at) {
    await save(u, { step: "consent" });
    return say(u.tg_id, x.consent(esc(cfg.admin_name), esc(cfg.admin_contact)), [[btn(x.agree, "yes")], [btn(x.refuse, "no")]]);
  }
  if (!u.name) { await save(u, { step: "name" }); return say(u.tg_id, x.name); }
  if (!u.phone) {
    await save(u, { step: "phone" });
    return say(u.tg_id, x.phone, undefined, { reply_markup: { keyboard: [[{ text: x.send, request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
  }
  const r = must(await sb.rpc("bot_apply", { p_tg: u.tg_id, p_vacancy: id }));
  const { want: _w, ...data } = u.data; await save(u, { step: "", data });
  const text: Record<string, string> = { ok: x.ok, dup: x.dup, closed: x.closed, limit: x.limit };
  if (r === "ok") await say(u.tg_id, text.ok, undefined, { reply_markup: { remove_keyboard: true } }); else await say(u.tg_id, text[r] || x.fail);
  return say(u.tg_id, x.what, home(u));
}

async function handle(up: Any) {
  const q = up.callback_query, msg = up.message || q?.message, from = q?.from || msg?.from;
  if (!from || from.is_bot || msg?.chat?.type !== "private") return;
  const username = /^[A-Za-z0-9_]{3,40}$/.test(from.username || "") ? from.username : null;
  let u = must(await sb.from("bot_users").select("*").eq("tg_id", from.id).maybeSingle());
  if (!u) u = must(await sb.from("bot_users").upsert({ tg_id: from.id, username }).select("*").single());
  if (up.update_id <= u.last_update) return; // Telegram повторив те саме повідомлення
  await save(u, { last_update: up.update_id, username });
  Object.assign(u, { msg: q?.message, code: String(from.language_code || "").slice(0, 2) }); // лише в пам’яті, у базу не пишемо
  if (q) await tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
  const id = from.id, cfg = must(await sb.from("bot_config").select("admin_name,admin_contact,enabled").maybeSingle());
  const text = String(msg.text || "").trim(), cmd = q ? "" : text.split(/[\s@]/)[0].toLowerCase(), act = q ? String(q.data || "") : "";

  const x = t(u);

  // Видалення даних працює завжди, навіть коли бота вимкнено
  if (cmd === "/delete") return say(id, x.del, [[btn(x.delyes, "del")], [btn(x.cancel, "home")]]);
  if (act === "del") { const had = must(await sb.rpc("bot_forget", { p_tg: id })); return say(id, had ? x.gone : x.gone0, undefined, { reply_markup: { remove_keyboard: true } }); }
  if (!cfg?.enabled) return say(id, x.soon);

  if (cmd === "/lang" || act === "lang" || (cmd === "/start" && !u.lang)) { await save(u, { step: "" }); return askLang(u); }
  if (/^l:(uk|pl|ru|en)$/.test(act)) { await save(u, { lang: act.slice(2), step: "" }); return ask(u, t(u).hello, home(u)); }
  if (cmd === "/start" || act === "home") { await save(u, { step: "" }); return ask(u, x.hello, home(u)); }
  if (cmd === "/jobs" || act === "find") return askCity(u);
  if (cmd === "/my" || act === "mine") {
    const l = must(await sb.rpc("bot_mine", { p_tg: id })) as Any[];
    return say(id, l.length ? `<b>${x.my}</b>\n\n` + l.map((a) => `• ${esc([a.title, a.city].filter(Boolean).join(", "))}: ${x.st[a.status] || x.st.new}`).join("\n") : x.nomy, home(u));
  }
  if (act.startsWith("c:")) {
    if (act === "c:any") { await save(u, { data: { ...u.data, city: "" } }); return results(u); }
    const city = act === "c:all" ? "" : (u.data.list || [])[+act.slice(2)]; if (city === undefined) return askCity(u);
    await save(u, { step: "", data: { ...u.data, city } }); return askKind(u);
  }
  if (/^k:(all|store|lift|prod|food|other)$/.test(act)) { await save(u, { data: { ...u.data, kind: act === "k:all" ? "" : act.slice(2) } }); return askWho(u); }
  if (act === "w:solo" || act === "w:pair") { await save(u, { data: { ...u.data, who: act.slice(2) } }); return askHouse(u); }
  if (act === "h:yes" || act === "h:no") { await save(u, { data: { ...u.data, housing: act.slice(2) } }); return askWhen(u); }
  if (/^s:(now|2w|later)$/.test(act)) { await save(u, { data: { ...u.data, start: act.slice(2) } }); return results(u); }
  if (act === "b:kind") return askKind(u, true);
  if (act === "b:who") return askWho(u);
  if (act === "b:house") return askHouse(u);
  if (act === "b:when") return askWhen(u);
  if (/^m:\d{1,4}$/.test(act)) return results(u, +act.slice(2));
  if (/^a:[0-9a-f-]{36}$/.test(act)) { await save(u, { data: { ...u.data, want: act.slice(2) } }); return apply(u, cfg); }
  if (/^[du]:[0-9a-f-]{36}$/.test(act)) {
    const v = (await vacancies()).find((x) => x.id === act.slice(2)); if (!v) return say(id, x.closed, home(u));
    return toggle(u, msg, v, act[0] === "d");
  }
  if (act === "yes" && u.step === "consent") { await save(u, { consent_at: new Date().toISOString() }); return apply(u, cfg); }
  if (act === "no") { await save(u, { step: "" }); return say(id, x.refused, home(u)); }
  if (act) return say(id, x.old, home(u));

  if (u.step === "city" && text) {
    const c = cities(await vacancies()), k = key(text), hit = c.find((y) => y.k === k) || (k.length > 2 ? c.find((y) => y.k.startsWith(k)) : undefined);
    if (!hit) return say(id, x.nocity(esc(cut(text, 40))), [[btn(x.cities, "c:all")]]);
    await save(u, { step: "", data: { ...u.data, city: hit.k } }); return askKind(u);
  }
  if (u.step === "name" && text) {
    const name = text.replace(/\s+/g, " "); if (name.length < 2 || name.length > 80 || !/\p{L}{2}/u.test(name) || /[\d<>@/]/.test(name)) return say(id, x.badname);
    await save(u, { name }); return apply(u, cfg);
  }
  if (u.step === "phone") {
    // Чужий контакт не приймаємо: номер має належати тому, хто пише
    if (msg.contact && msg.contact.user_id !== id) return say(id, x.alien);
    const raw = String(msg.contact?.phone_number || text), n = raw.replace(/\D/g, "").replace(/^00/, "");
    if (n.length < 9 || n.length > 15 || /\p{L}/u.test(raw)) return say(id, x.badphone);
    await save(u, { phone: "+" + (n.length === 9 ? "48" + n : n) }); return apply(u, cfg);
  }
  return say(id, x.menu, home(u));
}

// Під’єднує бота до Telegram. Повторний виклик нічого не ламає, тож робимо це, коли застосунок питає про стан
let ready: Promise<string> | null = null;
const connect = () => ready ??= (async () => {
  const me = await tg("getMe");
  await tg("setWebhook", { url: Deno.env.get("SUPABASE_URL") + "/functions/v1/tg-bot", secret_token: await hook(), allowed_updates: ["message", "callback_query"] });
  const cmds = (l: keyof typeof TX) => ["jobs", "my", "lang", "delete"].map((command, i) => ({ command, description: TX[l].cmd[i] }));
  await Promise.all([tg("setMyCommands", { commands: cmds("uk") }), ...LANGS.map(([l]) => tg("setMyCommands", { commands: cmds(l), language_code: l }))]);
  return me.username as string;
})().catch((e) => { ready = null; throw e; });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (!TOKEN) return json({ ok: false, reason: "token" }, req.method === "GET" ? 200 : 401);
  const p = new URL(req.url).searchParams;
  if (req.method === "GET" && p.has("card")) { try { return await picture(p.get("card")!, p.get("k") || ""); } catch (e) { console.error("card", (e as Error).message); return json({ error: "Помилка" }, 500); } }
  if (req.method === "GET") { try { return json({ ok: true, username: await connect() }); } catch (e) { console.error((e as Error).message); return json({ ok: false, reason: "telegram" }); } }
  if (req.method !== "POST" || req.headers.get("x-telegram-bot-api-secret-token") !== await hook()) return json({ error: "Немає доступу" }, 401);
  let up: Any = null;
  try { up = await req.json(); await handle(up); }
  catch (e) { console.error((e as Error).message || e); const id = up?.message?.chat?.id || up?.callback_query?.from?.id; if (id) await say(id, t({ code: (up?.message || up?.callback_query)?.from?.language_code?.slice(0, 2) }).fail).catch(() => {}); }
  return json({ ok: true }); // інакше Telegram повторюватиме те саме повідомлення
});
