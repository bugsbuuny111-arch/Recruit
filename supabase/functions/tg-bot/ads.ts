// Оголошення інших рекрутерів: замовлення, код, анкета оголошення, відгуки. Правила й ліміти тримає база (bot_ad_…)
import { AX } from "./ads-text.ts";
import { sendMail } from "./mail.ts";
import { langOf } from "./text.ts";
import { name as cityName } from "./city.ts";
// deno-lint-ignore no-explicit-any
type Any = any;
export const a = (u: Any) => AX[langOf(u)];
const DEALS: [string, string][] = [["zlecenie", "umowa zlecenie"], ["o_prace", "umowa o pracę"], ["tymczasowa", "praca tymczasowa"], ["b2b", "B2B"]];
const STEPS = ["title", "city", "rate", "rate_type", "schedule", "contract", "housing", "housing_details", "couples", "details", "look", "photo"];
const ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // без схожих 0/O, 1/I/L
const LINK = /https?:|www\.|t\.me|@\w{4}/i, MAIL = /^[\w.+-]{1,64}@[\w-]+(\.[\w-]+)+$/;
// Перевірка відповідей, спільна для чату й міні-застосунку. null — не підходить
const line1 = (s: string) => s.trim().replace(/\s+/g, " ");
export const PARSE: Record<string, (s: string) => Any> = {
  name: (s) => /^\p{L}[\p{L}.'’ -]+ [\p{L}.'’ -]*\p{L}$/u.test(s) && s.length <= 80 || null,
  email: (s) => MAIL.test(s) && s.length <= 120 || null,
  firm: (s) => s.length > 1 && s.length <= 80 && !LINK.test(s) || null,
  title: (r) => { const s = line1(r); return s.length < 3 || s.length > 100 || LINK.test(s) || !/\p{L}{3}/u.test(s) ? null : { title: s }; },
  city: (r) => { const s = line1(r); return /^\p{L}[\p{L} .'’()-]{1,59}$/u.test(s) ? { city: /\(/.test(s) ? s : cityName(s) } : null; },
  rate: (r) => {
    const n = (line1(r).replace(/,(?=\d)/g, ".").match(/\d+(\.\d{1,2})?/g) || []).map(Number);
    return n.length < 1 || n.length > 2 || n.some((y) => y < 10 || y > 500) || (n.length === 2 && n[1] < n[0]) ? null : { rate_min: n[0], rate_max: n[1] ?? null };
  },
  schedule: (r) => { const s = line1(r); return s.length < 3 || s.length > 200 || LINK.test(s) ? null : { schedule: s }; },
  housing_details: (r) => { const s = line1(r); return s.length < 2 || s.length > 120 || LINK.test(s) ? null : { housing_details: s }; },
  details: (r) => { const s = r.trim(); return s.length < 20 || s.length > 2000 || LINK.test(s) ? null : { details: s }; },
};
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const day = (d: string) => new Date(d).toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw", day: "2-digit", month: "2-digit", year: "numeric" });
const mask = (e: string) => { const [n, d] = String(e || "").split("@"); return d ? `${n.slice(0, 2)}***@${d}` : ""; };

export function ads({ sb, tg, sha, must, esc, btn, say, save, ask, show, sendCard, t, wait, cut, APP }: Any) {
  const rpc = async (f: string, o: Any) => must(await sb.rpc("bot_ad_" + f, o));
  const own = (u: Any) => rpc("me", { p_tg: u.tg_id });
  const pairs = (b: Any[]) => { const r: Any[][] = []; for (let i = 0; i < b.length; i += 2) r.push(b.slice(i, i + 2)); return r; };
  const cab = (x: Any) => [{ text: x.cab, web_app: { url: APP + "?cab" } }]; // особистий кабінет у міні-застосунку
  const menu0 = (u: Any) => [btn(t(u).menu0, "home")];
  const money = (n: Any) => String(+n).replace(".", ",");

  async function main(u: Any, head = "", at = 0) {
    const x = a(u), me = await own(u), o = me.access, h = head && head + "\n\n";
    await save(u, { step: "" });
    if (!o && me.open) return order(u, me.open, head);
    if (!o && !me.ads.length) return u.adv.on ? ask(u, h + x.intro(money(u.adv.price), u.adv.days, u.adv.promo, u.adv.left), [[btn(x.order, "p:order")], menu0(u)]) : ask(u, h + t(u).old, [menu0(u)]);
    // Оголошень може бути скільки завгодно, тож гортаємо по 10
    const P = 10, last = Math.max(0, Math.ceil(me.ads.length / P) - 1), p = Math.min(Math.max(0, at || 0), last), from = p * P, part = me.ads.slice(from, from + P);
    const turn = last ? [[btn("⬅️", "p:home:" + (p ? p - 1 : last)), btn(`${p + 1} / ${last + 1}`, "p:home:" + p), btn("➡️", "p:home:" + (p < last ? p + 1 : 0))]] : [];
    const list = part.map((v: Any, i: number) => `<b>${from + i + 1}. ${esc(cut(v.title || x.noname, 60))}</b>${v.city ? `, ${esc(v.city)}` : ""}\n${x.st[v.status]}${v.leads ? `  •  ${x.leads}: ${v.leads}` : ""}`).join("\n\n");
    const near = o?.until && Date.parse(o.until) - Date.now() < 10 * 864e5;
    return ask(u, `${h}<b>${x.title}</b>\n${!o ? x.over : o.until ? x.until(day(o.until)) : x.notyet}\n\n${list || x.none}`,
      [...pairs(part.map((v: Any, i: number) => btn(`${from + i + 1}. ${cut(v.title || x.noname, 22)}`, "p:ad:" + v.id))), ...turn, cab(x), ...(o ? [[btn(x.add, "p:new")]] : []), ...(me.open ? [[btn(x.resume, "p:pay")]] : u.adv.on && (!o || near) ? [[btn(x.renew, "p:order")]] : []), menu0(u)]);
  }
  async function order(u: Any, o: Any, head = "") {
    const x = a(u), h = head && head + "\n\n", no = String(o.no), e = esc(mask(o.email)), back = [menu0(u)];
    if (o.status === "claimed") return ask(u, h + x.wait(no, e), back);
    if (o.status === "paid") { await save(u, { step: "ad:code" }); return ask(u, h + x.code(e), [[btn(x.remail, "p:mail")], ...back]); }
    if (!u.adv.on) return ask(u, h + t(u).soon, [[btn(x.cancel, "p:cancel")], ...back]);
    return ask(u, h + x.pay(money(o.price), esc(u.adv.blik), esc(u.adv.payee || ""), no, o.days) + e + ".", [[btn(x.paid, "p:paid")], [btn(x.edit, "p:order"), btn(x.cancel, "p:cancel")], ...back]);
  }
  const field = (u: Any, id: string, f: string, one: boolean) => save(u, { step: "ad:" + f, data: { ...u.data, ad: id, one } });
  async function question(u: Any, f: string) {
    const x = a(u), y = t(u), id = u.data.ad, b = (s: string, v: string) => btn(s, `p:s:${f}:${v}`);
    const rows: Any[][] = f === "rate_type" ? [[b("netto", "netto"), b("brutto", "brutto")]] : f === "contract" ? pairs(DEALS.map(([k, n]) => b(n, k))) : f === "housing" ? [[b(y.yes, "yes"), b(y.no, "no")]] : f === "housing_details" ? [[b(x.skip, "skip")]]
      : f === "couples" ? [[b("👫 " + y.yes.slice(3), "yes"), b(y.no, "no")], [b(x.unsure, "skip")]] : f === "look" ? Object.entries(x.looks).map(([k, n]) => [b(n as string, k)]) : [];
    return ask(u, x.q[f], [...rows, [btn(y.back, u.data.one ? "p:ad:" + id : "p:home")]]);
  }
  // Зберегли відповідь: далі наступне питання, а під час правки одного поля — одразу перегляд
  async function put(u: Any, f: string, patch: Any) {
    const id = u.data.ad; if (!id || await rpc("set", { p_tg: u.tg_id, p_ad: id, p_patch: patch }) !== "ok") return main(u, t(u).old);
    const inner = (f === "rate") || (f === "housing" && patch.housing) || (f === "look" && patch.look === "own");
    if (u.data.one && !inner) return view(u, id);
    let i = STEPS.indexOf(f) + 1; if (STEPS[i] === "housing_details" && f === "housing" && !patch.housing) i++;
    if (i >= STEPS.length || (f === "look" && patch.look !== "own")) return view(u, id);
    await save(u, { step: "ad:" + STEPS[i] }); return question(u, STEPS[i]);
  }
  async function view(u: Any, id: string, head = "") {
    const x = a(u), me = await own(u), v = me.ads.find((y: Any) => y.id === id); if (!v) return main(u);
    const { ad: _a, one: _o, ...data } = u.data; await save(u, { step: "", data });
    const s = v.status, B = (n: string, k: string) => btn(n, `p:${k}:${id}`);
    const top = [head, `${x.st[s]}${v.leads ? `  •  ${x.leads}: ${v.leads}` : ""}`, s === "fix" && v.note && `<b>${x.why}:</b> ${esc(v.note)}`, x.preview].filter(Boolean).join("\n");
    const rows = [...(s === "draft" || s === "fix" ? [[B(x.send, "send")]] : []), ...(s === "off" && v.approved ? [[B(x.on, "on")]] : []), [B(x.change, "edit"), ...(s === "live" ? [B(x.off, "off")] : [B(x.del, "del")])], [btn(x.mine, "p:home")]];
    if (!v.title || !v.city || !v.look) return ask(u, `${x.st[s]}: <b>${esc(v.title || x.noname)}</b>\n\n${x.empty}`, rows.slice(1));
    return show(u, await sendCard(u, v, [v], top, [], 0, rows));
  }

  async function act(u: Any, s: string): Promise<unknown> {
    const x = a(u), [, k, p, v] = s.split(":"), id = p, uuid = /^[0-9a-f-]{36}$/.test(p || "");
    if (k === "home") return main(u, "", +p);
    if (k === "pay") { const o = (await own(u)).open; return o ? order(u, o) : main(u); }
    if (k === "order") {
      if (!u.adv.on) return main(u);
      const me = await own(u); if (me.open && me.open.status !== "new") return order(u, me.open);
      await save(u, { step: "ad:name", data: { ...u.data, o: {} } });
      const l = me.last; return ask(u, x.name, [...(l?.name && l.email ? [[btn(`👤 ${cut(l.name, 40)}`, "p:same")]] : []), [btn(t(u).back, "p:home")]]);
    }
    if (k === "same") { const l = (await own(u)).last; if (!l?.email) return main(u); await save(u, { step: "", data: { ...u.data, o: { name: l.name, email: l.email, firm: l.firm } } }); return rules(u); }
    if (k === "nofirm" && u.data.o) { await save(u, { step: "", data: { ...u.data, o: { ...u.data.o, firm: null } } }); return rules(u); }
    if (k === "ok") {
      const o = u.data.o; if (!o?.name || !o.email) return main(u);
      await rpc("order", { p_tg: u.tg_id, p_name: o.name, p_email: o.email, p_firm: o.firm || null });
      const { o: _o, ...data } = u.data; await save(u, { step: "", data }); return act(u, "p:pay");
    }
    if (k === "paid") { await rpc("paid", { p_tg: u.tg_id }); return act(u, "p:pay"); }
    if (k === "cancel") { await rpc("cancel", { p_tg: u.tg_id }); return main(u, x.cancelled); }
    if (k === "mail") { await save(u, { step: "ad:mail" }); return ask(u, x.email, [[btn(t(u).back, "p:pay")]]); }
    if (k === "new") { const n = await rpc("new", { p_tg: u.tg_id }); if (!n) return main(u, x.noaccess); await field(u, n, "title", false); return question(u, "title"); }
    if (k === "s" && u.step === "ad:" + p) {
      const P: Record<string, Any> = { rate_type: /^(netto|brutto)$/.test(v) && { rate_type: v }, contract: DEALS.some(([d]) => d === v) && { contract: v }, housing: { housing: v === "yes" }, housing_details: { housing_details: null }, couples: { couples: v === "skip" ? null : v === "yes" ? "yes" : "no" }, look: x.looks[v] && { look: v } };
      return P[p] ? put(u, p, P[p]) : main(u);
    }
    if (k === "f" && x.f[p] && /^[0-9a-f-]{36}$/.test(v || "")) { await field(u, v, p, true); return question(u, p); }
    if (!uuid) return main(u);
    if (k === "ad") return view(u, id);
    if (k === "edit") { const y = (await own(u)).ads.find((z: Any) => z.id === id); return y ? ask(u, y.status === "live" || y.status === "off" ? x.recheck : x.change, [...pairs(Object.entries(x.f).map(([f, n]) => btn(n as string, `p:f:${f}:${id}`))), [btn(t(u).back, "p:ad:" + id)]]) : main(u); }
    if (k === "del") return ask(u, x.delq, [[btn(x.dely, "p:dely:" + id)], [btn(t(u).cancel, "p:ad:" + id)]]);
    if (k === "dely") { await rpc("do", { p_tg: u.tg_id, p_ad: id, p_act: "del" }); return main(u); }
    const say1 = (r: string) => ({ noaccess: x.noaccess, empty: x.empty } as Record<string, string>)[r] || "";
    if (k === "send") { const r = await rpc("send", { p_tg: u.tg_id, p_ad: id }); return r === "ok" ? main(u, x.inreview) : r === "empty" ? view(u, id, x.empty) : main(u, say1(r)); }
    if (k === "off" || k === "on") return main(u, say1(await rpc("do", { p_tg: u.tg_id, p_ad: id, p_act: k })));
    return main(u);
  }
  function rules(u: Any) {
    const x = a(u), o = u.data.o; return ask(u, x.rules(esc(o.name + (o.firm ? ", " + o.firm : "")), esc(o.email), money(u.adv.price), u.adv.days), [[btn(x.agree, "p:ok")], [btn(x.edit, "p:order")], [btn(t(u).back, "p:home")]]);
  }
  const code = async (u: Any, text: string) => { const c = norm(text); return c.length !== 10 ? "bad" : await rpc("code", { p_tg: u.tg_id, p_hash: await sha("ad:" + c) }); };
  async function enter(u: Any, text: string) {
    const x = a(u), r = await code(u, text);
    return r === "ok" ? main(u, x.codeok) : r === "no" ? main(u) : say(u.tg_id, r === "limit" ? x.slow : r === "old" ? x.oldcode : x.badcode);
  }
  // Текст або фото у відповідь на питання
  async function text(u: Any, msg: Any): Promise<unknown> {
    const x = a(u), f = u.step.slice(3), raw = String(msg.text || "").trim(), one = raw.replace(/\s+/g, " "), no = (s: string) => say(u.tg_id, s);
    if (f === "code") return enter(u, raw);
    if (f === "name") { if (!PARSE.name(one)) return no(x.badname); await save(u, { step: "ad:email", data: { ...u.data, o: { ...u.data.o, name: one } } }); return ask(u, x.email, [[btn(t(u).back, "p:order")]]); }
    if (f === "email" || f === "mail") {
      if (!PARSE.email(one)) return no(x.bademail);
      if (f === "mail") { const r = await rpc("mail", { p_tg: u.tg_id, p_email: one }); await save(u, { step: "ad:code" }); if (r === "ok") { await ask(u, x.remailed(esc(mask(one))), [menu0(u)]); return flush(); } return r === "limit" ? no(x.nomail) : main(u); }
      await save(u, { step: "ad:firm", data: { ...u.data, o: { ...u.data.o, email: one } } }); return ask(u, x.firm, [[btn(x.skip, "p:nofirm")], [btn(t(u).back, "p:order")]]);
    }
    if (f === "firm") { if (!PARSE.firm(one)) return no(x.badfirm); await save(u, { step: "", data: { ...u.data, o: { ...u.data.o, firm: one } } }); return rules(u); }
    if (f === "photo") { const id = msg.photo?.at(-1)?.file_id; return id ? put(u, f, { photo: id }) : no(x.bad.photo); }
    if (PARSE[f]) { const p = PARSE[f](raw); return p ? put(u, f, p) : no(x.bad[f]); }
    return question(u, f); // тут відповідають кнопкою
  }

  // ── Черга повідомлень партнерам. Кожне йде один раз, невдале повторює розклад ──
  async function flush() {
    const l = ((must(await sb.rpc("bot_ad_outbox")) as Any[]) || []).map((r) => r.m); if (!l.length) return;
    let from: string | null = null;
    const mail = async () => from ??= String((((must(await sb.rpc("bot_contacts")) as Any[]) || [])[0] || {}).mail || "").trim();
    const done = (id: number, e?: string) => rpc("done", e ? { p_id: id, p_error: e } : { p_id: id });
    for (const m of l) {
      const u = { tg_id: m.tg_id, lang: m.lang, data: {} }, x = a(u), go = (s: string, rows: Any[][]) => say(m.tg_id, s, rows), mine = [btn(x.mine, "p:home")];
      try {
        if (m.kind === "test") { const s = await mail(); await rpc("mailed", { p_order: null, p_state: await sendMail(s, s, "Rekrutacja: перевірка пошти", "Пошта працює. З цієї адреси бот надсилатиме рекрутерам коди для оголошень.") }); await done(m.id); continue; }
        if (m.kind === "code") {
          const code = [...crypto.getRandomValues(new Uint8Array(40))].filter((b) => b < 248).slice(0, 10).map((b) => ALPHA[b % 31]).join("");
          if (!m.email || !await rpc("hash", { p_order: m.order_id, p_hash: await sha("ad:" + code) })) { await done(m.id, "skip"); continue; }
          const r = await sendMail(await mail(), m.email, x.subject, x.mail(m.name.split(" ")[0], `${code.slice(0, 5)}-${code.slice(5)}`, String(m.no)));
          await rpc("mailed", { p_order: m.order_id, p_state: r }); await done(m.id, r === "ok" ? undefined : r);
          if (r === "ok" && m.tg_id) { const old = must(await sb.from("bot_users").select("*").eq("tg_id", m.tg_id).maybeSingle()); if (old) await save(old, { step: "ad:code" }); await go(x.sent(esc(mask(m.email))), [[btn(x.remail, "p:mail")]]).catch((e: Error) => console.error("ad", e.message)); }
          continue;
        }
        if (!m.tg_id) { await done(m.id, "skip"); continue; }
        if (m.kind === "unpaid") await go(x.unpaid(String(m.no)), [[btn(x.resume, "p:pay")], [btn(t(u).contact, "contact")]]);
        else if (m.kind === "live") await go(x.live(esc(m.title), day(m.until)), [mine]);
        else if (m.kind === "fix") await go(x.fix(esc(m.title), esc(m.note)), [[btn(x.change, "p:edit:" + m.ad_id)], mine]);
        else if (m.kind === "soon") await go(x.soon(day(m.until)), [[btn(x.renew, "p:order")], mine]);
        else if (m.kind === "ended") await go(x.ended, [[btn(x.renew, "p:order")], mine]);
        else if (m.kind === "erase") await go(x.erase(esc(m.data.name), esc(m.data.phone), esc(m.data.title)), []);
        else if (m.kind === "lead" && m.lead) {
          const p = m.lead, i = p.info || {}, info = [i.start, i.who === "pair" && "pair", i.housing === "yes" && "yes"].filter(Boolean).map((k) => x.info[k as string]).filter(Boolean).join(", ");
          await go(`${x.lead}\n${esc(m.title)}, ${esc(m.city)}\n\n👤 <b>${esc(p.name)}</b>\n📱 ${esc(p.phone)}${p.username ? `\n✈️ @${esc(p.username)}` : ""}${info ? `\nℹ️ ${info}` : ""}\n🌐 ${p.lang || "uk"}\n\n<i>${x.leadnote}</i>`, [[{ text: x.write, url: p.username ? `https://t.me/${p.username}` : `https://t.me/${p.phone}` }], cab(x)]);
        }
        await done(m.id); await wait(60);
      } catch (e) {
        const s = (e as Error).message || String(e); console.error("ad", m.kind, s);
        if (/: (403|400) /.test(s)) await done(m.id, "blocked").catch(() => {});
      }
    }
  }
  return { main, act, text, flush, rpc, code };
}
