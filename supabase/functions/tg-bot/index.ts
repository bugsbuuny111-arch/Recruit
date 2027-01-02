// Telegram-бот для кандидатів. Вакансії й відгуки — та сама база, що й у застосунку.
// Токен лежить у секреті TELEGRAM_BOT_TOKEN. POST приймаємо лише з підписом, який знає тільки Telegram.
// Стать і вік навмисно не питаємо: відбір за ними в Польщі — дискримінація. Лише підтвердження «мені є 18».
import { createClient } from "jsr:@supabase/supabase-js@2";
import { a, ads } from "./ads.ts";
import { draw, look } from "./card.ts";
import { key, KM, list, name as cityName, near } from "./city.ts";
import { mini } from "./mini.ts";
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
const APP = "https://bugsbuuny111-arch.github.io/Recruit/app.html"; // міні-застосунок
const home = (u: Any) => [[{ text: t(u).open, web_app: { url: APP } }], [btn(t(u).find, "find")], [btn(t(u).alerts, "subs")], [btn(t(u).contact, "contact")], [btn(t(u).mine, "mine"), btn(t(u).lang, "lang")], ...(u.adv?.on || u.adv?.mine ? [[btn(a(u).menu, "p:home")]] : [])];
const rate = (v: Any, h: string) => v.rate_min == null && v.rate_max == null ? "" : `${[v.rate_min, v.rate_max].filter((x) => x != null).map((x) => String(+x).replace(".", ",")).join("–")} zł/${h} ${v.rate_type}`;
const cut = (s: string, n: number) => s.length > n ? s.slice(0, n).trimEnd() + "…" : s;
const DEAL: Record<string, string> = { zlecenie: "umowa zlecenie", o_prace: "umowa o pracę", tymczasowa: "praca tymczasowa", b2b: "B2B" };
// «Житло агенції 800 zł» пишемо як є, без «Житло: Житло…»
const house = (v: Any, x: Any) => { const s = esc(cut(String(v.housing_details || x.given).trim().replace(/\.$/, ""), 120)); return !v.housing ? x.nohouse : /^(житло|mieszkanie|zakwaterowanie|жиль|housing)/i.test(s) ? s : `${x.housing}: ${s}`; };
// Вакансія мовою людини. Чого не перекладено, лишається оригіналом; сховане в оригіналі не показуємо й тут. Тип роботи, відстань і картинку рахуємо з оригіналу
const TRF = ["title", "city", "schedule", "housing_details", "conditions", "details"];
const loc = (v: Any, x: Any): Any => { const s = v.tr?.[LANGS.find(([l]) => TX[l] === x)?.[0] || "uk"]; return s ? { ...v, ...Object.fromEntries(TRF.filter((f) => v[f] && s[f]).map((f) => [f, s[f]])) } : v; };
const noted = (v: Any, x: Any) => { const s = v.tr?.[LANGS.find(([l]) => TX[l] === x)?.[0] || "uk"]; return TRF.some((f) => v[f] && !s?.[f]) ? x.note : ""; }; // «описи поки українською» — лише там, де це правда
const mineIn = (l: Any[], all: Any[], x: Any) => l.map((m) => { const v = all.find((y) => y.title === m.title && y.city === m.city), w = v && loc(v, x); return w ? { ...m, title: w.title, city: w.city } : m; });
const far = (n: number) => n ? ` (≈${n} km)` : "";
// Суцільний опис розкладаємо на пункти: по рядках і реченнях. Скорочення («вул. Довга») не рвемо
const points = (s: string) => String(s).split(/\n+|(?<=[\p{L}\d)°%]{3}[.!?])\s+(?=[\p{Lu}\d])/u).map((y) => y.replace(/^[\s•*–—-]+/, "").trim()).filter(Boolean).map((y) => "• " + esc(y)).join("\n");
// Коротка картка: лише факти, кожен своїм рядком. Розгорнута: ще умови й опис пунктами
const card = (v: Any, x: Any, n = 0, open = false) => {
  v = loc(v, x);
  const no = [!v.schedule && x.sched, !DEAL[v.contract] && x.contract].filter(Boolean).join(", ").toLowerCase();
  const facts = [`<b>${esc(v.title)}</b>\n`, `📍 ${esc(v.city)}${far(n)}`, rate(v, x.hour) && `💰 ${esc(rate(v, x.hour))}`, `🏠 ${house(v, x)}`, v.schedule && `🕒 ${esc(open ? v.schedule : cut(v.schedule, 120))}`,
    DEAL[v.contract] && `📄 ${DEAL[v.contract]}`, v.couples === "yes" && x.pairs, no && `❔ ${no[0].toUpperCase() + no.slice(1)}: ${x.ask}`, v.by_name && `🤝 ${x.partner}: ${esc(v.by_name)}`].filter(Boolean).join("\n");
  return !open ? facts : [facts, v.conditions && `<b>${x.terms}</b>\n${points(v.conditions)}`, v.details ? `<b>${x.about}</b>\n${points(v.details)}` : x.nodetails].filter(Boolean).join("\n\n");
};
// Тип роботи беремо з назви: перше, що підійшло
const KIND: [string, RegExp][] = [["lift", /навантажувач|вилоч|udt|wózk|форкліфт/i], ["food", /пекар|хліб|piekar|кондит|солод|cukier|nestl|харч|м.яс|молоч|spoż/i], ["prod", /вироб|завод|фабрик|пласт|волокн|produk|fabry|оператор|зварюв/i], ["store", /склад|сортув|комплект|логіст|пакув|chłod|magaz|sortow/i]];
const kindOf = (v: Any) => KIND.find(([, r]) => r.test(v.title))?.[0] || "other";
const sign = (v: Any, art: string, bg: number) => sha(["card", TOKEN, CARD, v.id, art, bg, v.title, v.city, v.rate_min, v.rate_max, v.rate_type, v.schedule, v.housing, v.housing_details].join("|"));
const CARD = 1; // збільш, коли зміниться вигляд картинки
const pairNote = (v: Any, u: Any) => u.data.who === "pair" && !v.couples ? "\n\n" + t(u).pairsAsk : "";
const cardRows = (v: Any, x: Any, open: boolean) => [[btn(x.apply, "a:" + v.id)], [open ? btn(x.less, "u:" + v.id) : btn(x.more, "d:" + v.id)]];
// «Детальніше» розгортає опис у тому самому повідомленні, решта кнопок лишається
async function toggle(u: Any, msg: Any, v: Any, open: boolean) {
  const x = t(u), id = u.tg_id, photo = !!msg?.photo, had = msg?.reply_markup?.inline_keyboard as Any[][] | undefined, seen = !!had?.flat().some((b) => /^m:/.test(b.callback_data || ""));
  const text = card(v, x, seen ? km(v, u.data) : 0, open) + pairNote(v, u), size = text.replace(/<[^>]*>/g, "").replace(/&(amp|lt|gt);/g, "_").length;
  const rows = had ? had.map((r) => r.map((b) => /^[du]:/.test(b.callback_data || "") ? cardRows(v, x, open)[1][0] : b)) : cardRows(v, x, open);
  const apart = async () => show(u, await say(id, text, rows));
  if (!msg?.message_id || !msg.date || (photo && size > 1024)) return apart(); // під картинку Telegram пускає до 1024 знаків
  const o = { chat_id: id, message_id: msg.message_id, parse_mode: "HTML", reply_markup: { inline_keyboard: rows } };
  try { await tg(photo ? "editMessageCaption" : "editMessageText", photo ? { ...o, caption: text } : { ...o, text, link_preview_options: { is_disabled: true } }); }
  catch (e) { if (!/not modified/.test((e as Error).message)) await apart(); } // старе повідомлення вже не змінити
}
async function sendCard(u: Any, v: Any, all: Any[], head = "", more: Any[][] = [], n = 0, own?: Any[][]): Promise<Any> {
  const x = t(u), id = u.tg_id, note = own ? "" : pairNote(v, u), rows = own || [...cardRows(v, x, false), ...(head ? [[btn(x.alerts, "subs")]] : more)], h = head && head + "\n\n";
  try {
    const send = (photo: string) => tg("sendPhoto", { chat_id: id, photo, caption: h + card(v, x, n) + note, parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
    // Уже надіслану картинку Telegram пам’ятає за file_id, тож удруге не вантажимо
    const via = async (k: string, url: string) => {
      const have = must(await sb.rpc("bot_card", { p_key: k })) as string | null;
      const fresh = async () => { const m = await send(url), f = m.photo?.at(-1)?.file_id; if (f) must(await sb.rpc("bot_card", { p_key: k, p_file: f })); return m; };
      return have ? await send(have).catch(fresh) : await fresh();
    };
    if (v.ad) all = [v]; // картинка партнера не залежить від решти вакансій
    if (v.look === "text") return await say(id, h + card(v, x, n, !!own) + note, rows);
    if (v.look === "own" && v.photo) return await send(v.photo);
    // На готовій картинці текст українською, тому іншими мовами шлемо чисте фото з bot/v/foto/
    const pic = x === TX.uk ? v.image_url : v.image_url?.replace(/^(https:\/\/bugsbuuny111-arch\.github\.io\/Recruit\/bot\/v\/)([\w-]+\.jpg)$/, "$1foto/$2");
    if (pic) try { return await via(await sha(["img", TOKEN, pic].join("|")), pic); }
    catch (e) { const m = (e as Error).message || ""; if (!/: 400 /.test(m)) throw e; console.error("image", m); } // посилання не відкрилося — малюємо самі
    const { art, bg } = look(v, all), k = await sign(v, art, bg);
    return await via(k, `${Deno.env.get("SUPABASE_URL")}/functions/v1/tg-bot?card=${v.id}&k=${k}`);
  } catch (e) { console.error("card", (e as Error).message || e); return say(id, h + card(v, x, n) + note, rows); } // без картинки, але з вакансією
}
// Малюємо лише за адресою, яку склав сам бот: k залежить від токена
async function picture(id: string, k: string) {
  let all = await vacancies(), v = all.find((x) => x.id === id);
  if (!v || v.ad) { v = must(await sb.rpc("bot_ad_pic", { p_ad: id })); if (!v?.title) return json({ error: "Немає" }, 404); all = [v]; } // оголошення партнера можна малювати ще до публікації
  const { art, bg } = look(v, all);
  if (k !== await sign(v, art, bg)) return json({ error: "Немає доступу" }, 401);
  return new Response(await draw(v, art, bg) as Any, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } }); // адреса змінюється разом із картинкою
}

// Картинка для міні-застосунку: готова, фото партнера або намальована. Ключ прив’язаний до самої картинки
const shotKey = (v: Any) => sha(["shot", TOKEN, v.id, v.photo].join("|"));
async function picUrl(v: Any, all: Any[]) {
  const me = `${Deno.env.get("SUPABASE_URL")}/functions/v1/tg-bot`;
  if (v.look === "text") return null; if (v.image_url) return v.image_url;
  if (v.look === "own") return v.photo ? `${me}?shot=${v.id}&k=${await shotKey(v)}` : null;
  const { art, bg } = look(v, v.ad ? [v] : all); return `${me}?card=${v.id}&k=${await sign(v, art, bg)}`;
}
async function file(photo: string, head: Any) {
  const f = await tg("getFile", { file_id: photo }), r = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${f.file_path}`, { signal: AbortSignal.timeout(20000) }); if (!r.ok) return json({ error: "Немає" }, 404);
  return new Response(r.body, { headers: { ...head, "Content-Type": "image/jpeg" } });
}
async function shot(id: string, k: string) {
  const v = /^[0-9a-f-]{36}$/.test(id) && (await vacancies()).find((y) => y.id === id && y.photo); if (!v || k !== await shotKey(v)) return json({ error: "Немає" }, 404);
  return file(v.photo, { ...CORS, "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" });
}
// Картинка оголошення партнера для перевірки в застосунку: ключ знає лише команда
async function preview(id: string, k: string) {
  if (!/^[0-9a-f-]{36}$/.test(id) || !/^[0-9a-f-]{36}$/.test(k)) return json({ error: "Немає" }, 404);
  const v = must(await sb.rpc("bot_ad_pic", { p_ad: id, p_key: k })), head = { ...CORS, "Cache-Control": "private, max-age=600", "X-Content-Type-Options": "nosniff" }; if (!v) return json({ error: "Немає" }, 404);
  if (v.look === "ours") { const { art, bg } = look(v, [v]); return new Response(await draw(v, art, bg) as Any, { headers: { ...head, "Content-Type": "image/png" } }); }
  if (v.look !== "own" || !v.photo) return json({ error: "Немає" }, 404);
  return file(v.photo, head);
}

const vacancies = async (): Promise<Any[]> => must(await sb.rpc("bot_jobs")); // свої й партнерські
// data.scr — номер живого екрана. Умови пошуку змінюються, а він лишається
const save = async (u: Any, o: Any) => { if (o.data && !("scr" in o.data) && u.data?.scr) o = { ...o, data: { ...o.data, scr: u.data.scr } }; Object.assign(u, o); must(await sb.from("bot_users").update(o).eq("tg_id", u.tg_id)); };
// Шукаємо разом з околицями: Варшава = і Żabia Wola за 31 км
const cities = (l: Any[]) => list(l.map((v) => v.city));
const inCity = (v: Any, d: Any) => !d.city || near(v.city, d.name || d.city) != null;
const km = (v: Any, d: Any) => d.city ? near(v.city, d.name || d.city) ?? 0 : 0;
// У чаті один живий екран (меню, питання, список або картка): новий з’являється — попередній зникає
async function show(u: Any, m: Any) {
  const old = u.data?.scr, id = m?.message_id; if (!id || id === old) return m;
  await save(u, { data: { ...u.data, scr: id } });
  if (old) await tg("deleteMessage", { chat_id: u.tg_id, message_id: old }).catch(() => tg("editMessageReplyMarkup", { chat_id: u.tg_id, message_id: old })).catch(() => {}); // старше за 48 годин не стерти — прибираємо хоч кнопки
  return m;
}
async function ask(u: Any, text: string, rows: Any[][]) {
  const m = u.msg;
  if (m?.message_id && m.date && !m.photo) try { await tg("editMessageText", { chat_id: u.tg_id, message_id: m.message_id, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: rows } }); return show(u, m); } catch (e) { if (/not modified/.test((e as Error).message)) return show(u, m); }
  return show(u, await say(u.tg_id, text, rows));
}
const pairUp = (b: Any[]) => { const rows: Any[][] = []; for (let i = 0; i < b.length; i += 2) rows.push(b.slice(i, i + 2)); return rows; };
const askLang = (u: Any) => ask(u, "Оберіть мову • Wybierz język\nВыберите язык • Choose a language", pairUp(LANGS.map(([k, n]) => btn(n, "l:" + k))));
async function askCity(u: Any) {
  const x = t(u), l = await vacancies();
  if (u.data.sub) { // підписатися можна й на місто, де вакансій зараз немає
    const cs = cities(l).slice(0, 30);
    await save(u, { step: "city", data: { sub: true, list: cs.map((c) => c.name) } });
    return ask(u, x.askcity, [...pairUp(cs.map((c, i) => btn(c.name, "c:" + i))), [btn(x.anycity, "c:all")], [btn(x.back, "subs")]]);
  }
  if (!l.length) { await save(u, { step: "" }); return ask(u, x.none, [[btn(x.sub, "subadd")], [btn(x.back, "home")]]); }
  const cs = cities(l).slice(0, 30);
  await save(u, { step: "city", data: { list: cs.map((c) => c.name) } });
  return ask(u, x.city, [...cs.flatMap((c, i) => c.around ? [[btn(`${c.name} ${x.around} (${c.n})`, "c:" + i)]] : []), ...pairUp(cs.flatMap((c, i) => c.around ? [] : [btn(`${c.name} (${c.n})`, "c:" + i)])), [btn(`${x.cities} (${l.length})`, "c:all")], [btn(x.back, "home")]]);
}
// Один тип роботи в місті — питати нічого: back веде тоді одразу до міст
async function askKind(u: Any, back = false) {
  const x = t(u), n = new Map<string, number>();
  if (u.data.sub) return ask(u, chosen(u, 1) + x.kind, [...pairUp(Object.entries(x.kinds).map(([k, s]) => btn(s, "k:" + k))), [btn(x.any, "k:all")], [btn(x.back, "subadd")]]);
  for (const v of await vacancies()) if (inCity(v, u.data)) n.set(kindOf(v), (n.get(kindOf(v)) || 0) + 1);
  if (n.size < 2) { if (back) return askCity(u); await save(u, { data: { ...u.data, kind: "" } }); return askWho(u); }
  return ask(u, chosen(u, 1) + x.kind, [...pairUp(Object.entries(x.kinds).filter(([k]) => n.has(k)).map(([k, s]) => btn(`${s} (${n.get(k)})`, "k:" + k))), [btn(x.any, "k:all")], [btn(x.back, "find")]]);
}
// Над питанням видно, що вже вибрано
const chosen = (u: Any, n: number) => { const f = ofData(u.data); return `📍 <b>${label({ city: f.city, kind: n > 1 && f.kind, pair: n > 2 && f.pair, housing: n > 3 && f.housing }, t(u))}</b>\n\n`; };
const askWho = (u: Any) => ask(u, chosen(u, 2) + t(u).who, [[btn(t(u).solo, "w:solo"), btn(t(u).pair, "w:pair")], [btn(t(u).back, "b:kind")]]);
const askHouse = (u: Any) => ask(u, chosen(u, 3) + t(u).house, [[btn(t(u).yes, "h:yes"), btn(t(u).no, "h:no")], [btn(t(u).back, "b:who")]]);
const askWhen = (u: Any) => ask(u, chosen(u, 4) + t(u).when, [[btn(t(u).now, "s:now")], [btn(t(u).w2, "s:2w")], [btn(t(u).later, "s:later")], [btn(t(u).back, "b:house")]]);
// Підписки: «Łódź • 📦 Склад • 🏠 Житло»
const fits = (v: Any, f: Any) => (!f.kind || kindOf(v) === f.kind) && (!f.housing || v.housing) && (!f.pair || v.couples !== "no");
const label = (s: Any, x: Any) => [s.city ? `${s.city} + ${KM} km` : x.anycity.slice(3), s.kind && x.kinds[s.kind], s.housing && "🏠 " + x.housing, s.pair && "👫 " + x.forpair].filter(Boolean).map(esc).join(" • ");
const ofData = (d: Any) => ({ city: d.city ? d.name || d.city : "", kind: d.kind || "", housing: d.housing === "yes", pair: d.who === "pair" });
async function subscribe(u: Any) {
  const x = t(u), f = ofData(u.data), r = must(await sb.rpc("bot_sub_add", { p_tg: u.tg_id, p_city: f.city, p_key: key(f.city), p_kind: f.kind, p_housing: f.housing, p_pair: f.pair }));
  const { sub, ...data } = u.data; await save(u, { step: "", data });
  return ask(u, r === "ok" ? x.subok(label(f, x)) : x.sublimit, [[btn(x.alerts, "subs")], [sub ? btn(x.find, "find") : btn(x.list, "res")], [btn(x.menu0, "home")]]);
}
async function subs(u: Any, head = "") {
  const x = t(u), l = must(await sb.rpc("bot_sub_list", { p_tg: u.tg_id })) as Any[], h = head && head + "\n\n";
  return ask(u, h + (l.length ? `<b>${x.subs}</b>\n\n` + l.map((s, i) => `${i + 1}. ${label(s, x)}`).join("\n") : x.nosubs),
    [...pairUp(l.map((s, i) => btn(`🗑 ${i + 1}. ${cut(s.city || x.anycity.slice(3), 20)}`, "x:" + s.id))), ...(l.length < 5 ? [[btn(x.add, "subadd")]] : []), ...(l.length > 1 ? [[btn(x.off, "suboff")]] : []), [btn(x.back, "home")]]);
}
// Контакти рекрутера з карток «Пошта» і «Viber» у застосунку. Telegram — той самий номер, що й Viber
const PAGE = "https://bugsbuuny111-arch.github.io/Recruit/kontakt.html#"; // кнопки Telegram не відкривають viber: і mailto:
async function reach() {
  const r = ((must(await sb.rpc("bot_contacts")) as Any[]) || [])[0] || {}, d = String(r.phone || "").replace(/\D/g, "").replace(/^00/, ""), n = d.length === 9 ? "48" + d : d;
  const phone = n.length > 9 && n.length < 16 ? n : "", mail = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(r.mail || "") ? r.mail : "";
  return { phone, mail };
}
async function contacts(u: Any) {
  const x = t(u), { phone, mail } = await reach(), url = (text: string, to: string) => [{ text, url: to }], q = "&l=" + langOf(u);
  if (!phone && !mail) return ask(u, x.nocontact, [[btn(x.back, "home")]]);
  return ask(u, [`<b>${x.where}</b>\n`, phone && `📱 +${phone} (Telegram, Viber)`, mail && `✉️ ${esc(mail)}`].filter(Boolean).join("\n"),
    [...(phone ? [url("✈️ Telegram", `https://t.me/+${phone}?text=${encodeURIComponent(x.hi)}`), url("💜 Viber", `${PAGE}viber=${phone}${q}`)] : []), ...(mail ? [url("✉️ " + x.mail, `${PAGE}mail=${encodeURIComponent(mail)}${q}`)] : []), [btn(x.back, "home")]]);
}
// Рядок списку: назва, ставка, місце й житло. Решта — у картці, тому всі рядки однакові
const line = (o: Any, i: number, x: Any, n = 0, v = loc(o, x)) => `<b>${i + 1}. ${esc(cut(v.title, 60))}</b>\n${[rate(v, x.hour) && "💰 " + esc(rate(v, x.hour)), `📍 ${esc(cut(v.city, 40))}${far(n)}  •  ${v.housing ? "🏠 " + x.housing : x.nohouse}`].filter(Boolean).join("\n")}`;
// Кнопки з номерами зі списку, до чотирьох у ряд
const nums = (l: Any[], act: string, from = 0) => { const b = l.map((v, i) => btn(String(from + i + 1), act + v.id)), w = b.length > 4 && b.length < 7 ? 3 : 4, rows: Any[][] = []; for (let i = 0; i < b.length; i += w) rows.push(b.slice(i, i + w)); return rows; };

// Розсилка: нові вакансії підписникам і тихе нагадування раз на тиждень. Викликати може будь-хто, бо кожне повідомлення йде лише раз
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function run() {
  const h = +new Date().toLocaleString("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", hour12: false }); if (h < 9 || h > 19) return;
  const t0 = Date.now(), due = (must(await sb.rpc("bot_due")) as Any[]).map((r) => r.vacancy_id), all = await vacancies(), fresh = all.filter((v) => due.includes(v.id));
  for (let after = 0;;) {
    const people = must(await sb.rpc("bot_audience", { p_after: after })) as Any[]; if (!people.length) break;
    for (const p of people) {
      if (Date.now() - t0 > 90000) return; // решту надішле наступний виклик
      after = p.tg_id;
      const u = { ...p, data: {} }, x = t(u), hit = (l: Any[]) => l.filter((v) => p.subs.some((f: Any) => (!f.city || near(v.city, f.city) != null) && fits(v, f)));
      const want = hit(fresh).map((v) => v.id); let ids: string[] = [];
      try {
        if (want.length) ids = (must(await sb.rpc("bot_claim", { p_tg: p.tg_id, p_ids: want })) as Any[]).map((r) => r.vacancy_id);
        const l = fresh.filter((v) => ids.includes(v.id));
        if (l.length === 1) await sendCard(u, l[0], all, x.new1);
        else if (l.length) await say(p.tg_id, `${x.newn}: ${l.length}\n\n${l.slice(0, 10).map((v, i) => line(v, i, x)).join("\n\n")}\n\n👇 ${x.tap}`, [...nums(l.slice(0, 10), "o:"), [btn(x.alerts, "subs")]]);
        else if (p.remind && must(await sb.rpc("bot_remind", { p_tg: p.tg_id }))) {
          const now = hit(all).slice(0, 5);
          await say(p.tg_id, `${x.remind(p.subs.map((s: Any) => label(s, x)).join("\n"))}\n\n${now.length ? x.have + "\n\n" + now.map((v, i) => line(v, i, x)).join("\n\n") : x.quiet(all.length)}`,
            [...nums(now, "o:"), ...(now.length ? [] : [[btn(x.find, "find")]]), [btn(x.still, "still")], [btn(x.off, "suboff")]], { disable_notification: true });
        } else continue;
        await wait(60); // Telegram пускає близько 30 повідомлень за секунду
      } catch (e) {
        const m = (e as Error).message || String(e); console.error("alert", m);
        if (/: (403|400 Bad Request: chat not found)/.test(m)) { must(await sb.rpc("bot_sub_del", { p_tg: p.tg_id })); continue; } // бота заблокували
        if (ids.length) must(await sb.rpc("bot_unclaim", { p_tg: p.tg_id, p_ids: ids }));
        if (/: 429 /.test(m)) return; // забагато повідомлень: продовжимо за 5 хвилин
      }
    }
  }
  if (due.length) must(await sb.rpc("bot_done", { p_ids: due }));
}
// Повідомлення рекрутера із застосунку. Викликати може будь-хто: текст уже в базі, і кожен іде лише раз
async function send() {
  const l = must(await sb.rpc("bot_outbox")) as Any[]; if (!l.length) return;
  const cfg = must(await sb.from("bot_config").select("admin_name").maybeSingle()), all = l.some((m) => m.vacancy_id) ? await vacancies() : [];
  const done = async (id: string, error?: string) => must(await sb.rpc("bot_sent_msg", error ? { p_id: id, p_error: error } : { p_id: id }));
  for (const m of l) {
    const u = { tg_id: m.tg_id, lang: m.lang, data: {} }, x = t(u), v = all.find((y) => y.id === m.vacancy_id), head = `${MARK} <b>${x.from}</b> (${esc(cfg?.admin_name)})`;
    try {
      if (!m.body && !v) { await done(m.id, "fail"); continue; } // вакансію встигли закрити
      await say(m.tg_id, `${head}\n\n${m.ask ? x.askphone : m.body ? esc(m.body) : x.offer}\n\n<i>${x.answer}</i>`, undefined, m.ask ? { reply_markup: { keyboard: [[{ text: x.send, request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } } : {});
      if (v) await sendCard(u, v, all).catch((e) => console.error("offer", (e as Error).message)); // текст уже дійшов, удруге не шлемо
      await done(m.id); await wait(60);
    } catch (e) {
      const s = (e as Error).message || String(e); console.error("send", s);
      if (/: (403|400 Bad Request: chat not found)/.test(s)) { await done(m.id, "blocked"); must(await sb.rpc("bot_sub_del", { p_tg: m.tg_id })); }
      else if (/: 400 /.test(s)) await done(m.id, "fail"); // решту повторить розклад
    }
  }
}
const MARK = "💬";
// Відповідь людини рекрутеру. null: листування ще не було
async function hear(u: Any, msg: Any): Promise<unknown> {
  const x = t(u), own = msg.contact?.user_id === u.tg_id && msg.contact.phone_number, body = String(msg.text || (own ? "📱 +" + String(own).replace(/\D/g, "") : "")).trim();
  const r = must(await sb.rpc("bot_hear", { p_tg: u.tg_id, p_body: body || null }));
  if (r === "none") return null;
  if (own && r !== "limit") { await save(u, { phone: "+" + String(own).replace(/\D/g, "") }); return say(u.tg_id, x.passed, undefined, { reply_markup: { remove_keyboard: true } }); }
  return r === "ask" ? say(u.tg_id, x.onlytext) : r === "limit" ? say(u.tg_id, x.slow) : r === "first" ? say(u.tg_id, x.passed) : true;
}
const found = (u: Any, all: Any[]) => { const d = u.data; return all.filter((v) => inCity(v, d) && fits(v, ofData(d)))
  .sort((a, b) => (d.who === "pair" ? +(b.couples === "yes") - +(a.couples === "yes") : 0) || km(a, d) - km(b, d) || +!!a.ad - +!!b.ad); }; // на однаковій відстані свої вище
const PER = 6;
async function results(u: Any, at = 0) {
  const x = t(u), d = u.data, l = found(u, await vacancies()), head = `📍 <b>${label(ofData(d), x)}</b>\n`;
  await save(u, { step: "" });
  const end = [[btn(x.sub, "sub")], [btn(x.change, "b:when")], [btn(x.again, "find"), btn(x.menu0, "home")]];
  if (!l.length) return ask(u, `${head}\n${x.empty}`, [end[0], ...(d.city ? [[btn(x.cities, "c:any")]] : []), ...end.slice(1)]);
  const last = Math.ceil(l.length / PER) - 1, p = Math.min(Math.floor(at / PER), last), from = p * PER, part = l.slice(from, from + PER);
  const turn = last ? [[btn("⬅️", "m:" + (p ? p - 1 : last) * PER), btn(`${p + 1} / ${last + 1}`, "m:" + from), btn("➡️", "m:" + (p < last ? p + 1 : 0) * PER)]] : [];
  return ask(u, `${head}${x.found}: ${l.length}\n\n${part.map((v, i) => line(v, from + i, x, km(v, d))).join("\n\n")}\n\n👇 ${x.tap}${part.some((v) => noted(v, x)) ? `\n<i>${x.note}</i>` : ""}`, [...nums(part, "v:", from), ...turn, ...end]);
}
// Картка зі списку замінює список; стрілки гортають, «До списку» повертає на ту саму сторінку
async function openCard(u: Any, id: string) {
  const x = t(u), all = await vacancies(), v = all.find((y) => y.id === id); if (!v) return ask(u, x.closed, [[btn(x.list, "res")], [btn(x.menu0, "home")]]);
  const l = found(u, all), i = l.findIndex((y) => y.id === id), n = l.length;
  const nav = i >= 0 && n > 1 ? [[btn("⬅️", "v:" + l[(i + n - 1) % n].id), btn(`${i + 1} / ${n}`, "m:" + i), btn("➡️", "v:" + l[(i + 1) % n].id)]] : [];
  return show(u, await sendCard(u, v, all, "", [...nav, [btn(x.list, "m:" + Math.max(i, 0))]], i < 0 ? 0 : km(v, u.data)));
}
// Веде до відгуку: згода → ім’я → телефон → готово
async function apply(u: Any, cfg: Any): Promise<unknown> {
  const x = t(u), id = u.data.want; if (!id) return askCity(u);
  if (u.data.wad) return applyAd(u, id);
  if (!u.consent_at) {
    await save(u, { step: "consent" });
    return say(u.tg_id, x.consent(esc(cfg.admin_name), esc(cfg.admin_contact)), [[btn(x.agree, "yes")], [btn(x.refuse, "no")]]);
  }
  if (!u.name && u.ad_name) await save(u, { name: u.ad_name, phone: u.phone || u.ad_phone }); // уже називалися, коли відгукувалися партнеру
  if (!u.name) { await save(u, { step: "name" }); return say(u.tg_id, x.name); }
  if (!u.phone) {
    await save(u, { step: "phone" });
    return say(u.tg_id, x.phone, undefined, phoneKeys(x));
  }
  return applied(u, must(await sb.rpc("bot_apply", { p_tg: u.tg_id, p_vacancy: id })), x.ok);
}
const phoneKeys = (x: Any) => ({ reply_markup: { keyboard: [[{ text: x.send, request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
// Відгук на оголошення партнера: згода саме йому, дані в нашу базу кандидатів не потрапляють
async function applyAd(u: Any, id: string): Promise<unknown> {
  const x = t(u), v = (await vacancies()).find((y) => y.id === id && y.ad); if (!v) return applied(u, "closed", "");
  if (u.data.adok !== id) { await save(u, { step: "consent" }); return say(u.tg_id, a(u).consent(esc(v.by_name), esc(v.by_mail)), [[btn(x.agree, "yes")], [btn(x.refuse, "no")]]); }
  if (!u.ad_name && !u.name) { await save(u, { step: "name" }); return say(u.tg_id, x.name); }
  if (!u.ad_phone && !u.phone) { await save(u, { step: "phone" }); return say(u.tg_id, x.phone, undefined, phoneKeys(x)); }
  const r = await AD.rpc("apply", { p_tg: u.tg_id, p_ad: id });
  await applied(u, r, a(u).applied); if (r === "ok") await AD.flush();
}
async function applied(u: Any, r: string, thanks: string) {
  const x = t(u), { want: _w, wad: _a, adok: _k, on, ...data } = u.data, done = r === "ok" || r === "dup";
  // Картка, на яку відгукнулися, лишається в чаті з позначкою
  if (done && on) { await tg("editMessageReplyMarkup", { chat_id: u.tg_id, message_id: on, reply_markup: { inline_keyboard: [[btn(x.sent, "mine")]] } }).catch(() => {}); if (data.scr === on) data.scr = null; }
  await save(u, { step: "", data });
  const text: Record<string, string> = { ok: thanks, dup: x.dup, closed: x.closed, limit: x.limit };
  if (r === "ok") await say(u.tg_id, text.ok, undefined, { reply_markup: { remove_keyboard: true } }); else await say(u.tg_id, text[r] || x.fail);
  u.msg = null; return ask(u, x.what, [[btn(x.list, "res")], [btn(x.mine, "mine")], [btn(x.menu0, "home")]]);
}

const AD = ads({ sb, tg, sha, must, esc, btn, say, save, ask, show, sendCard, t, wait, cut, APP });
const MINI = mini({ loc, noted, mineIn, sb, tg, must, esc, save, vacancies, kindOf, picUrl, reach, AD, TOKEN, json });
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
  const id = from.id, [cfg, adv] = await Promise.all([sb.from("bot_config").select("admin_name,admin_contact,enabled").maybeSingle().then(must), AD.rpc("info", { p_tg: from.id })]); u.adv = adv;
  const text = String(msg.text || "").trim(), cmd = q ? "" : text.split(/[\s@]/)[0].toLowerCase(), act = q ? String(q.data || "") : "";

  const x = t(u);

  // Видалення даних працює завжди, навіть коли бота вимкнено
  if (cmd === "/delete") return say(id, x.del + (adv.mine ? a(u).delmine : ""), [[btn(x.delyes, "del")], [btn(x.cancel, "home")]]);
  if (act === "del") { const lead = await AD.rpc("forget", { p_tg: id }), had = must(await sb.rpc("bot_forget", { p_tg: id })); if (lead) await AD.flush(); return say(id, had ? x.gone : x.gone0, undefined, { reply_markup: { remove_keyboard: true } }); }
  if (!cfg?.enabled) return say(id, x.soon);

  if (cmd === "/lang" || act === "lang" || (cmd === "/start" && !u.lang)) { await save(u, { step: "" }); return askLang(u); }
  if (/^l:(uk|pl|ru|en)$/.test(act)) { await save(u, { lang: act.slice(2), step: "" }); return ask(u, t(u).hello, home(u)); }
  if (cmd === "/start" || act === "home") { await save(u, { step: "" }); return ask(u, x.hello, home(u)); }
  if (cmd === "/ads") return AD.main(u);
  if (act.startsWith("p:")) return AD.act(u, act);
  if (cmd === "/jobs" || act === "find") { u.data = { ...u.data, sub: false }; return askCity(u); }
  if (cmd === "/alerts" || act === "subs") { await save(u, { step: "", data: { ...u.data, sub: false } }); return subs(u); }
  if (cmd === "/contact" || act === "contact") { await save(u, { step: "" }); return contacts(u); }
  if (act === "subadd") { u.data = { ...u.data, sub: true }; return askCity(u); }
  if (act === "sub") return subscribe(u);
  if (act === "subcity") { const c = u.data.typed; if (!c) return ask(u, x.old, home(u)); await save(u, { step: "", data: { sub: true, city: key(c), name: c } }); return askKind(u); }
  if (act === "suboff") { must(await sb.rpc("bot_sub_del", { p_tg: id })); return ask(u, x.offok, home(u)); }
  if (act === "still") return ask(u, x.stillok, home(u));
  if (/^x:[0-9a-f-]{36}$/.test(act)) { must(await sb.rpc("bot_sub_del", { p_tg: id, p_id: act.slice(2) })); return subs(u); }
  if (/^o:[0-9a-f-]{36}$/.test(act)) { const all = await vacancies(), v = all.find((y) => y.id === act.slice(2)); return v ? show(u, await sendCard({ ...u, data: {} }, v, all, "", [[btn(x.alerts, "subs")], [btn(x.menu0, "home")]])) : ask(u, x.closed, home(u)); }
  if (/^v:[0-9a-f-]{36}$/.test(act)) return openCard(u, act.slice(2));
  if (act === "res") return results(u);
  if (cmd === "/my" || act === "mine") {
    const l = mineIn(must(await sb.rpc("bot_mine", { p_tg: id })) as Any[], await vacancies(), x);
    return ask(u, l.length ? `<b>${x.my}</b>\n\n` + l.map((a, i) => `<b>${i + 1}. ${esc(a.title)}</b>\n${a.city ? `📍 ${esc(a.city)}  •  ` : ""}${x.st[a.status] || x.st.new}`).join("\n\n") : x.nomy, [[btn(x.find, "find")], [btn(x.menu0, "home")]]);
  }
  if (act.startsWith("c:")) {
    if (act === "c:any") { await save(u, { data: { ...u.data, city: "" } }); return results(u); }
    const name = act === "c:all" ? "" : (u.data.list || [])[+act.slice(2)]; if (name === undefined) return askCity(u);
    await save(u, { step: "", data: { ...u.data, city: key(name), name } }); return askKind(u);
  }
  if (/^k:(all|store|lift|prod|food|other)$/.test(act)) { await save(u, { data: { ...u.data, kind: act === "k:all" ? "" : act.slice(2) } }); return askWho(u); }
  if (act === "w:solo" || act === "w:pair") { await save(u, { data: { ...u.data, who: act.slice(2) } }); return askHouse(u); }
  if (act === "h:yes" || act === "h:no") { await save(u, { data: { ...u.data, housing: act.slice(2) } }); return u.data.sub ? subscribe(u) : askWhen(u); }
  if (/^s:(now|2w|later)$/.test(act)) { await save(u, { data: { ...u.data, start: act.slice(2) } }); return results(u); }
  if (act === "b:kind") return askKind(u, true);
  if (act === "b:who") return askWho(u);
  if (act === "b:house") return askHouse(u);
  if (act === "b:when") return askWhen(u);
  if (/^m:\d{1,4}$/.test(act)) return results(u, +act.slice(2));
  if (/^a:[0-9a-f-]{36}$/.test(act)) { const wad = (await vacancies()).some((y) => y.ad && y.id === act.slice(2)); await save(u, { data: { ...u.data, want: act.slice(2), wad, on: msg?.message_id || null } }); return apply(u, cfg); }
  if (/^[du]:[0-9a-f-]{36}$/.test(act)) {
    const v = (await vacancies()).find((x) => x.id === act.slice(2)); if (!v) return ask(u, x.closed, home(u));
    return toggle(u, msg, v, act[0] === "d");
  }
  if (act === "yes" && u.step === "consent" && u.data.wad) {
    const v = (await vacancies()).find((y) => y.id === u.data.want && y.ad);
    if (v && msg?.message_id) await tg("editMessageText", { chat_id: id, message_id: msg.message_id, text: `${a(u).consent(esc(v.by_name), esc(v.by_mail))}\n\n<b>${x.agreed}</b>`, parse_mode: "HTML" }).catch(() => {});
    await save(u, { data: { ...u.data, adok: u.data.want } }); return apply(u, cfg);
  }
  if (act === "yes" && u.step === "consent") {
    if (msg?.message_id) await tg("editMessageText", { chat_id: id, message_id: msg.message_id, text: `${x.consent(esc(cfg.admin_name), esc(cfg.admin_contact))}\n\n<b>${x.agreed}</b>`, parse_mode: "HTML" }).catch(() => {});
    await save(u, { consent_at: new Date().toISOString() }); return apply(u, cfg); }
  if (act === "no") { await save(u, { step: "" }); return ask(u, x.refused, [[btn(x.list, "res")], [btn(x.menu0, "home")]]); }
  if (act) return ask(u, x.old, home(u));

  // Відповідь саме на повідомлення рекрутера важливіша за будь-яке питання бота
  if (String(msg.reply_to_message?.text || "").startsWith(MARK) && await hear(u, msg)) return;
  if (u.step.startsWith("ad:") && !text.startsWith("/")) return AD.text(u, msg);
  if (u.step === "city" && text) {
    const l = await vacancies(), c = cities(l), typed = text.replace(/\s+/g, " "), name = cityName(typed), k = key(name), real = /^\p{L}[\p{L} .'’()-]{1,39}$/u.test(typed);
    const hit = c.find((y) => y.k === k) || (real && l.some((v) => near(v.city, name) != null) ? { k, name } : undefined) || (k.length > 2 ? c.find((y) => y.k.startsWith(k)) : undefined);
    if (!hit && !real) return say(id, u.data.sub ? x.badcity : x.nocity(esc(cut(text, 40))), u.data.sub ? [] : [[btn(x.cities, "c:all")]]);
    if (!hit && !u.data.sub) { await save(u, { data: { ...u.data, typed: name } }); return ask(u, x.nocity(esc(name)), [[btn(x.subcity(name), "subcity")], [btn(x.cities, "c:all")]]); }
    await save(u, { step: "", data: { ...u.data, city: hit?.k || k, name: hit?.name || name } }); return askKind(u);
  }
  if (u.step === "name" && text) {
    const name = text.replace(/\s+/g, " "); if (name.length < 2 || name.length > 80 || !/\p{L}{2}/u.test(name) || /[\d<>@/]/.test(name)) return say(id, x.badname);
    await save(u, u.data.wad ? { ad_name: name } : { name }); return apply(u, cfg);
  }
  if (u.step === "phone") {
    // Чужий контакт не приймаємо: номер має належати тому, хто пише
    if (msg.contact && msg.contact.user_id !== id) return say(id, x.alien);
    const raw = String(msg.contact?.phone_number || text), n = raw.replace(/\D/g, "").replace(/^00/, "");
    if (n.length < 9 || n.length > 15 || /\p{L}/u.test(raw)) return say(id, x.badphone);
    const phone = "+" + (n.length === 9 ? "48" + n : n); await save(u, u.data.wad ? { ad_phone: phone } : { phone }); return apply(u, cfg);
  }
  if (!text.startsWith("/") && await hear(u, msg)) return;
  return ask(u, x.menu, home(u));
}

// Під’єднує бота до Telegram. Повторний виклик нічого не ламає, тож робимо це, коли застосунок питає про стан
let ready: Promise<string> | null = null;
const connect = () => ready ??= (async () => {
  const me = await tg("getMe");
  await tg("setWebhook", { url: Deno.env.get("SUPABASE_URL") + "/functions/v1/tg-bot", secret_token: await hook(), allowed_updates: ["message", "callback_query"] });
  const cmds = (l: keyof typeof TX) => ["jobs", "alerts", "my", "contact", "lang", "delete"].map((command, i) => ({ command, description: TX[l].cmd[i] }));
  await Promise.all([tg("setMyCommands", { commands: cmds("uk") }), ...LANGS.map(([l]) => tg("setMyCommands", { commands: cmds(l), language_code: l }))]);
  // Синя кнопка біля поля вводу відкриває міні-застосунок. Команди лишаються: їх видно після «/»
  await tg("setChatMenuButton", { menu_button: { type: "web_app", text: TX.uk.open0, web_app: { url: APP } } }).catch((e) => console.error((e as Error).message));
  return me.username as string;
})().catch((e) => { ready = null; throw e; });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (!TOKEN) return json({ ok: false, reason: "token" }, req.method === "GET" ? 200 : 401);
  const p = new URL(req.url).searchParams;
  if (req.method === "GET" && p.has("card")) { try { return await picture(p.get("card")!, p.get("k") || ""); } catch (e) { console.error("card", (e as Error).message); return json({ error: "Помилка" }, 500); } }
  if (req.method === "GET" && p.has("shot")) { try { return await shot(p.get("shot")!, p.get("k") || ""); } catch (e) { console.error("shot", (e as Error).message); return json({ error: "Помилка" }, 500); } }
  if (req.method === "POST" && p.has("app")) { try { return await MINI(req); } catch (e) { console.error("app", (e as Error).message || e); return json({ error: "Помилка" }, 500); } }
  if (req.method === "GET" && p.has("ad")) { try { return await preview(p.get("ad")!, p.get("k") || ""); } catch (e) { console.error("preview", (e as Error).message); return json({ error: "Помилка" }, 500); } }
  if (req.method === "GET") { try { return json({ ok: true, username: await connect() }); } catch (e) { console.error((e as Error).message); return json({ ok: false, reason: "telegram" }); } }
  if (req.method === "POST" && (p.has("run") || p.has("send"))) { // відповідаємо одразу, розсилка йде далі
    const job = (p.has("send") ? Promise.allSettled([send(), AD.flush()]).then((l) => { for (const r of l) if (r.status === "rejected") console.error("send", r.reason?.message || r.reason); }) : run()).catch((e) => console.error("run", (e as Error).message || e)), rt = (globalThis as Any).EdgeRuntime;
    if (rt?.waitUntil) rt.waitUntil(job); else await job;
    return json({ ok: true });
  }
  if (req.method !== "POST" || req.headers.get("x-telegram-bot-api-secret-token") !== await hook()) return json({ error: "Немає доступу" }, 401);
  let up: Any = null;
  try { up = await req.json(); await handle(up); }
  catch (e) { console.error((e as Error).message || e); const id = up?.message?.chat?.id || up?.callback_query?.from?.id; if (id) await say(id, t({ code: (up?.message || up?.callback_query)?.from?.language_code?.slice(0, 2) }).fail).catch(() => {}); }
  return json({ ok: true }); // інакше Telegram повторюватиме те саме повідомлення
});
