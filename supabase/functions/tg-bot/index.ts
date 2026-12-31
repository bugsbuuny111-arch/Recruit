// Telegram-бот для кандидатів. Вакансії й відгуки — та сама база, що й у застосунку.
// Токен лежить у секреті TELEGRAM_BOT_TOKEN. POST приймаємо лише з підписом, який знає тільки Telegram.
// Стать і вік навмисно не питаємо: відбір за ними в Польщі — дискримінація. Лише підтвердження «мені є 18».
import { createClient } from "jsr:@supabase/supabase-js@2";
import { draw, look } from "./card.ts";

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
const HOME = [[btn("🔎 Шукаю вакансію", "find")], [btn("📋 Мої відгуки", "mine")]];
const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const rate = (v: Any) => v.rate_min == null && v.rate_max == null ? "" : `${[v.rate_min, v.rate_max].filter((x) => x != null).map((x) => String(+x).replace(".", ",")).join("–")} zł/год ${v.rate_type}`;
const cut = (s: string, n: number) => s.length > n ? s.slice(0, n).trimEnd() + "…" : s;
const card = (v: Any) => [`<b>${esc(v.title)}</b>`, `📍 ${esc(v.city)}`, rate(v) && `💰 ${esc(rate(v))}`, v.schedule && `🕒 ${esc(v.schedule)}`,
  `🏠 ${v.housing ? "Житло: " + esc(v.housing_details || "надається") : "Без житла"}`, v.couples === "yes" && "👫 Беруть пари", v.conditions && `⚙️ ${esc(cut(v.conditions, 600))}`].filter(Boolean).join("\n");
// Під картинкою лише те, чого на ній немає
const caption = (v: Any) => [`<b>${esc(v.title)}</b> • ${esc(v.city)}`, v.couples === "yes" && "👫 Беруть пари", v.conditions && `⚙️ ${esc(cut(v.conditions, 300))}`].filter(Boolean).join("\n");
const sign = (v: Any, art: string, bg: number) => sha(["card", TOKEN, CARD, v.id, art, bg, v.title, v.city, v.rate_min, v.rate_max, v.rate_type, v.schedule, v.housing, v.housing_details].join("|"));
const CARD = 1; // збільш, коли зміниться вигляд картинки
const pairNote = (v: Any, pair: boolean) => pair && !v.couples ? "\n\n👫 Чи беруть пари, уточнимо для вас." : "";
const cardRows = (v: Any, open: boolean) => [[btn("✅ Відгукнутися", "a:" + v.id)], [open ? btn("🔼 Згорнути", "u:" + v.id) : btn("📖 Детальніше", "d:" + v.id)]];
// «Детальніше» розгортає опис у тому самому повідомленні, щоб не гортати чат
async function toggle(id: number, msg: Any, v: Any, open: boolean, pair: boolean) {
  const photo = !!msg?.photo, full = card(v) + pairNote(v, pair) + "\n\n" + (v.details ? `<b>Детальніше</b>\n${esc(v.details)}` : "Решту розповість рекрутер: відгукніться, і він зв’яжеться з вами.");
  const text = open ? full : (photo ? caption(v) : card(v)) + pairNote(v, pair), size = text.replace(/<[^>]*>/g, "").replace(/&(amp|lt|gt);/g, "_").length;
  if (!msg?.message_id || !msg.date || (photo && size > 1024)) return say(id, full, cardRows(v, false).slice(0, 1)); // під картинку Telegram пускає до 1024 знаків
  const o = { chat_id: id, message_id: msg.message_id, parse_mode: "HTML", reply_markup: { inline_keyboard: cardRows(v, open) } };
  try { await tg(photo ? "editMessageCaption" : "editMessageText", photo ? { ...o, caption: text } : { ...o, text, link_preview_options: { is_disabled: true } }); }
  catch (e) { if (!/not modified/.test((e as Error).message)) await say(id, full, cardRows(v, false).slice(0, 1)); } // старе повідомлення вже не змінити
}
async function sendCard(id: number, v: Any, all: Any[], pair: boolean) {
  const note = pairNote(v, pair), rows = cardRows(v, false);
  try {
    const { art, bg } = look(v, all), k = await sign(v, art, bg);
    const have = must(await sb.rpc("bot_card", { p_key: k })) as string | null;
    const send = (photo: string) => tg("sendPhoto", { chat_id: id, photo, caption: caption(v) + note, parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
    const fresh = async () => { const m = await send(`${Deno.env.get("SUPABASE_URL")}/functions/v1/tg-bot?card=${v.id}&k=${k}`), f = m.photo?.at(-1)?.file_id; if (f) must(await sb.rpc("bot_card", { p_key: k, p_file: f })); };
    if (have) await send(have).catch(fresh); else await fresh();
  } catch (e) { console.error("card", (e as Error).message || e); await say(id, card(v) + note, rows); } // без картинки, але з вакансією
}
// Малюємо лише за адресою, яку склав сам бот: k залежить від токена
async function picture(id: string, k: string) {
  const all = await vacancies(), v = all.find((x) => x.id === id); if (!v) return json({ error: "Немає" }, 404);
  const { art, bg } = look(v, all);
  if (k !== await sign(v, art, bg)) return json({ error: "Немає доступу" }, 401);
  return new Response(await draw(v, art, bg) as Any, { headers: { "Content-Type": "image/png" } });
}
const STATUS: Record<string, string> = { new: "отримано", contacted: "на зв’язку", ready: "готуємо до передачі", submitted: "передано роботодавцю", hired: "працюєте", left: "завершено", rejected: "завершено" };

const vacancies = async (): Promise<Any[]> => must(await sb.rpc("bot_vacancies"));
const save = async (u: Any, o: Any) => { Object.assign(u, o); must(await sb.from("bot_users").update(o).eq("tg_id", u.tg_id)); };
function cities(l: Any[]) {
  const m = new Map<string, { name: string; n: number }>();
  for (const v of l) { const k = key(v.city), c = m.get(k); m.set(k, { name: c?.name || v.city.trim(), n: (c?.n || 0) + 1 }); }
  return [...m].map(([k, c]) => ({ k, ...c })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, "uk"));
}
async function askCity(u: Any) {
  const l = await vacancies();
  if (!l.length) { await save(u, { step: "" }); return say(u.tg_id, "Зараз немає відкритих вакансій. Зазирніть трохи пізніше 🙂"); }
  const cs = cities(l).slice(0, 30), b = cs.map((c, i) => btn(`${c.name} (${c.n})`, "c:" + i)), rows: Any[][] = [];
  for (let i = 0; i < b.length; i += 2) rows.push(b.slice(i, i + 2));
  await save(u, { step: "city", data: { list: cs.map((c) => c.k) } });
  return say(u.tg_id, "У якому місті шукаєте роботу? Виберіть зі списку або напишіть назву.", [...rows, [btn("🌍 Усі міста", "c:all")]]);
}
const askWho = (u: Any) => say(u.tg_id, "Шукаєте роботу для себе чи для пари?", [[btn("🙋 Для себе", "w:solo"), btn("👫 Для пари", "w:pair")]]);
async function results(u: Any, from = 0) {
  const d = u.data, all = await vacancies(), l = all.filter((v) => (!d.city || key(v.city) === d.city) && (d.housing !== "yes" || v.housing) && (d.who !== "pair" || v.couples !== "no"))
    .sort((a, b) => d.who === "pair" ? +(b.couples === "yes") - +(a.couples === "yes") : 0);
  if (!l.length) return say(u.tg_id, "За цими умовами зараз нічого немає.", [...(d.city ? [[btn("🌍 Показати всі міста", "c:any")]] : []), [btn("🔎 Почати пошук знову", "find")]]);
  if (!from) await say(u.tg_id, `Знайшлося вакансій: ${l.length}`);
  for (const v of l.slice(from, from + 5)) await sendCard(u.tg_id, v, all, d.who === "pair");
  return from + 5 < l.length ? say(u.tg_id, `Ще вакансій: ${l.length - from - 5}`, [[btn("⬇️ Показати ще", "m:" + (from + 5))], [btn("🔎 Новий пошук", "find")]]) : say(u.tg_id, "Це всі вакансії за вашими умовами.", [[btn("🔎 Новий пошук", "find")], [btn("📋 Мої відгуки", "mine")]]);
}
// Веде до відгуку: згода → ім’я → телефон → готово
async function apply(u: Any, cfg: Any): Promise<unknown> {
  const id = u.data.want; if (!id) return askCity(u);
  if (!u.consent_at) {
    await save(u, { step: "consent" });
    return say(u.tg_id, `Щоб відгукнутися, потрібна ваша згода.\n\nВаші ім’я, телефон, ім’я в Telegram і відповіді оброблятиме <b>${esc(cfg.admin_name)}</b> (контакт: ${esc(cfg.admin_contact)}), щоб підібрати роботу, і передасть роботодавцю або агенції, яка веде вакансію.\n\nДані потрібні лише для працевлаштування. Згода добровільна. Переглянути, виправити чи видалити дані можна будь-коли: напишіть /delete або на контакт вище. Поскаржитися можна до UODO.`,
      [[btn("✅ Погоджуюсь, мені є 18 років", "yes")], [btn("Не погоджуюсь", "no")]]);
  }
  if (!u.name) { await save(u, { step: "name" }); return say(u.tg_id, "Як вас звати? Напишіть ім’я та прізвище."); }
  if (!u.phone) {
    await save(u, { step: "phone" });
    return say(u.tg_id, "Залиште номер телефону: натисніть кнопку внизу або напишіть його з кодом країни, наприклад +48 500 600 700.", undefined, { reply_markup: { keyboard: [[{ text: "📱 Надіслати мій номер", request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
  }
  const r = must(await sb.rpc("bot_apply", { p_tg: u.tg_id, p_vacancy: id }));
  const { want: _w, ...data } = u.data; await save(u, { step: "", data });
  const text: Record<string, string> = { ok: "Дякуємо! Відгук отримано ✅\nРекрутер зв’яжеться з вами.", dup: "Ви вже відгукнулися на цю вакансію. Рекрутер зв’яжеться з вами.", closed: "Цю вакансію щойно закрили. Подивіться інші.", limit: "Сьогодні відгуків уже багато. Спробуйте завтра." };
  if (r === "ok") await say(u.tg_id, text.ok, undefined, { reply_markup: { remove_keyboard: true } }); else await say(u.tg_id, text[r] || "Щось пішло не так. Спробуйте ще раз.");
  return say(u.tg_id, "Що далі?", HOME);
}

async function handle(up: Any) {
  const q = up.callback_query, msg = up.message || q?.message, from = q?.from || msg?.from;
  if (!from || from.is_bot || msg?.chat?.type !== "private") return;
  const username = /^[A-Za-z0-9_]{3,40}$/.test(from.username || "") ? from.username : null;
  let u = must(await sb.from("bot_users").select("*").eq("tg_id", from.id).maybeSingle());
  if (!u) u = must(await sb.from("bot_users").upsert({ tg_id: from.id, username }).select("*").single());
  if (up.update_id <= u.last_update) return; // Telegram повторив те саме повідомлення
  await save(u, { last_update: up.update_id, username });
  if (q) await tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
  const id = from.id, cfg = must(await sb.from("bot_config").select("admin_name,admin_contact,enabled").maybeSingle());
  const text = String(msg.text || "").trim(), cmd = q ? "" : text.split(/[\s@]/)[0].toLowerCase(), act = q ? String(q.data || "") : "";

  // Видалення даних працює завжди, навіть коли бота вимкнено
  if (cmd === "/delete") return say(id, "Видалити ваші дані? Анкету в боті зітремо одразу, а рекрутер отримає запит видалити вашу картку.", [[btn("🗑 Так, видалити", "del")], [btn("Скасувати", "home")]]);
  if (act === "del") { const had = must(await sb.rpc("bot_forget", { p_tg: id })); return say(id, had ? "Анкету видалено, згоду відкликано. Запит на видалення картки передано рекрутеру." : "Ваші дані видалено.", undefined, { reply_markup: { remove_keyboard: true } }); }
  if (!cfg?.enabled) return say(id, "Бот скоро запрацює. Зазирніть пізніше 🙂");

  if (cmd === "/start" || act === "home") { await save(u, { step: "" }); return say(id, "Вітаємо! 👋\nТут можна знайти роботу в Польщі й відгукнутися за хвилину.", HOME); }
  if (cmd === "/jobs" || act === "find") return askCity(u);
  if (cmd === "/my" || act === "mine") {
    const l = must(await sb.rpc("bot_mine", { p_tg: id })) as Any[];
    return say(id, l.length ? "<b>Ваші відгуки</b>\n\n" + l.map((x) => `• ${esc([x.title, x.city].filter(Boolean).join(", "))}: ${STATUS[x.status] || "отримано"}`).join("\n") : "Ви ще не відгукувалися на вакансії.", HOME);
  }
  if (act.startsWith("c:")) {
    if (act === "c:any") { await save(u, { data: { ...u.data, city: "" } }); return results(u); }
    const city = act === "c:all" ? "" : (u.data.list || [])[+act.slice(2)]; if (city === undefined) return askCity(u);
    await save(u, { step: "", data: { city } }); return askWho(u);
  }
  if (act === "w:solo" || act === "w:pair") { await save(u, { data: { ...u.data, who: act.slice(2) } }); return say(id, "Чи потрібне житло від роботодавця?", [[btn("🏠 Так", "h:yes"), btn("Ні", "h:no")]]); }
  if (act === "h:yes" || act === "h:no") { await save(u, { data: { ...u.data, housing: act.slice(2) } }); return say(id, "Коли можете почати?", [[btn("Одразу", "s:now")], [btn("Протягом 2 тижнів", "s:2w")], [btn("Пізніше", "s:later")]]); }
  if (/^s:(now|2w|later)$/.test(act)) { await save(u, { data: { ...u.data, start: act.slice(2) } }); return results(u); }
  if (/^m:\d{1,4}$/.test(act)) return results(u, +act.slice(2));
  if (/^a:[0-9a-f-]{36}$/.test(act)) { await save(u, { data: { ...u.data, want: act.slice(2) } }); return apply(u, cfg); }
  if (/^[du]:[0-9a-f-]{36}$/.test(act)) {
    const v = (await vacancies()).find((x) => x.id === act.slice(2)); if (!v) return say(id, "Цю вакансію вже закрили. Подивіться інші.", HOME);
    return toggle(id, msg, v, act[0] === "d", u.data.who === "pair");
  }
  if (act === "yes" && u.step === "consent") { await save(u, { consent_at: new Date().toISOString() }); return apply(u, cfg); }
  if (act === "no") { await save(u, { step: "" }); return say(id, "Гаразд, нічого не зберегли. Вакансії можна дивитися й без цього.", HOME); }
  if (act) return say(id, "Ця кнопка вже не діє. Почнімо спочатку.", HOME);

  if (u.step === "city" && text) {
    const c = cities(await vacancies()), k = key(text), hit = c.find((x) => x.k === k) || (k.length > 2 ? c.find((x) => x.k.startsWith(k)) : undefined);
    if (!hit) return say(id, `У місті «${esc(cut(text, 40))}» зараз немає вакансій. Напишіть інше місто або подивіться всі.`, [[btn("🌍 Усі міста", "c:all")]]);
    await save(u, { step: "", data: { city: hit.k } }); return askWho(u);
  }
  if (u.step === "name" && text) {
    const name = text.replace(/\s+/g, " "); if (name.length < 2 || name.length > 80 || !/\p{L}{2}/u.test(name) || /[\d<>@/]/.test(name)) return say(id, "Напишіть, будь ласка, лише ім’я та прізвище.");
    await save(u, { name }); return apply(u, cfg);
  }
  if (u.step === "phone") {
    // Чужий контакт не приймаємо: номер має належати тому, хто пише
    if (msg.contact && msg.contact.user_id !== id) return say(id, "Це чужий контакт. Надішліть, будь ласка, свій номер.");
    const raw = String(msg.contact?.phone_number || text), n = raw.replace(/\D/g, "").replace(/^00/, "");
    if (n.length < 9 || n.length > 15 || /\p{L}/u.test(raw)) return say(id, "Не схоже на номер. Приклад: +48 500 600 700.");
    await save(u, { phone: "+" + (n.length === 9 ? "48" + n : n) }); return apply(u, cfg);
  }
  return say(id, "Виберіть, що зробити:", HOME);
}

// Під’єднує бота до Telegram. Повторний виклик нічого не ламає, тож робимо це, коли застосунок питає про стан
let ready: Promise<string> | null = null;
const connect = () => ready ??= (async () => {
  const me = await tg("getMe");
  await tg("setWebhook", { url: Deno.env.get("SUPABASE_URL") + "/functions/v1/tg-bot", secret_token: await hook(), allowed_updates: ["message", "callback_query"] });
  await tg("setMyCommands", { commands: [{ command: "jobs", description: "Шукаю вакансію" }, { command: "my", description: "Мої відгуки" }, { command: "delete", description: "Видалити мої дані" }] });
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
  catch (e) { console.error((e as Error).message || e); const id = up?.message?.chat?.id || up?.callback_query?.from?.id; if (id) await say(id, "Щось пішло не так. Спробуйте ще раз: /start").catch(() => {}); }
  return json({ ok: true }); // інакше Telegram повторюватиме те саме повідомлення
});
