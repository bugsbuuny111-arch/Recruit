// Міні-застосунок у Telegram (сторінка app.html). Ті самі дані й правила, що в чаті: усе йде через функції бази бота.
// Хто пише, дізнаємося лише з підпису Telegram (initData), а не з того, що надіслала сторінка.
import { AX } from "./ads-text.ts";
import { PARSE } from "./ads.ts";
import { key, name as cityName } from "./city.ts";
import { LANGS, langOf, TX } from "./text.ts";
// deno-lint-ignore no-explicit-any
type Any = any;
const enc = (s: string) => new TextEncoder().encode(s);
const hmac = async (k: Uint8Array, s: string) => new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", k as Any, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), enc(s) as Any));
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
export async function whoIs(init: string, token: string, now = Date.now()): Promise<Any> {
  if (typeof init !== "string" || init.length > 8000) return null;
  const p = new URLSearchParams(init), h = p.get("hash") || ""; p.delete("hash");
  const want = hex(await hmac(await hmac(enc("WebAppData"), token), [...p].map(([k, v]) => `${k}=${v}`).sort().join("\n")));
  let diff = h.length ^ want.length; for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ (h.charCodeAt(i) || 0);
  const at = Number(p.get("auth_date")) * 1000;
  if (diff || !at || now - at > 24 * 36e5) return null; // підпис діє добу
  try { const u = JSON.parse(p.get("user") || ""); return Number.isSafeInteger(u.id) && !u.is_bot ? u : null; } catch { return null; }
}

export function mini({ loc, noted, mineIn, sb, tg, must, esc, save, vacancies, kindOf, picUrl, reach, AD, TOKEN, json }: Any) {
  const rpc = async (f: string, o: Any) => must(await sb.rpc(f, o));
  const cut = (v: unknown, n: number) => String(v ?? "").slice(0, n);
  async function state(u: Any, cfg: Any, adv: Any) {
    const l = langOf(u), x = TX[l], y = AX[l], id = u.tg_id;
    const [jobs, mine, subs, to, me, cab] = await Promise.all([vacancies(), rpc("bot_mine", { p_tg: id }), rpc("bot_sub_list", { p_tg: id }), reach(), adv.on || adv.mine ? AD.rpc("me", { p_tg: id }) : null, adv.mine ? AD.rpc("cab", { p_tg: id }) : null]);
    const order = (o: Any) => o && { no: o.no, name: o.name, email: o.email, firm: o.firm, price: o.price, days: o.days, status: o.status, until: o.until };
    return {
      lang: l, langs: LANGS, name: u.name || u.ad_name || "", phone: u.phone || u.ad_phone || "", agreed: !!u.consent_at, contact: to, mine: mineIn(mine, jobs, x),
      jobs: await Promise.all(jobs.map(async (o: Any, _i: number, _l: Any, v = loc(o, x)) => ({ id: v.id, place: o.city, note: noted(o, x), title: v.title, city: v.city, rate_min: v.rate_min, rate_max: v.rate_max, rate_type: v.rate_type, schedule: v.schedule, contract: v.contract, housing: v.housing, housing_details: v.housing_details, couples: v.couples, conditions: v.conditions, details: v.details, ad: !!v.ad, by: v.by_name, mail: v.by_mail, kind: kindOf(o), pic: await picUrl(o, jobs) }))),
      subs: (subs || []).map((s: Any) => ({ id: s.id, city: s.city, kind: s.kind, housing: s.housing, pair: s.pair })),
      // Готові тексти бота, щоб не перекладати їх удруге. Імена в них уже екрановано
      tx: { kinds: x.kinds, any: x.any, st: x.st, consent: x.consent(esc(cfg.admin_name), esc(cfg.admin_contact)), adconsent: y.consent("{n}", "{e}"), ok: x.ok, adok: y.applied, dup: x.dup, closed: x.closed, limit: x.limit, badname: y.badname, badphone: x.badphone, badcity: x.badcity, sublimit: x.sublimit, del: x.del, gone: x.gone0, note: x.note, hi: x.hi },
      adv: me && {
        on: adv.on, price: adv.price, days: adv.days, promo: adv.promo, left: adv.left, blik: me.open?.status === "new" ? adv.blik : null, payee: me.open?.status === "new" ? adv.payee : null, open: order(me.open), access: order(me.access), last: order(me.last), people: cab?.people || [], pays: cab?.pays || [],
        ads: me.ads.map((a: Any) => ({ id: a.id, status: a.status, approved: a.approved, note: a.note, leads: a.leads, title: a.title, city: a.city, rate_min: a.rate_min, rate_max: a.rate_max, rate_type: a.rate_type, schedule: a.schedule, contract: a.contract, housing: a.housing, housing_details: a.housing_details, couples: a.couples, details: a.details, look: a.look, photo: !!a.photo })),
        tx: { st: y.st, f: y.f, looks: y.looks, bad: y.bad, rules: y.rules("{n}", "{e}", "{p}", 30), q: y.q, bademail: y.bademail, badfirm: y.badfirm, badcode: y.badcode, slow: y.slow, oldcode: y.oldcode, nomail: y.nomail, noaccess: y.noaccess, empty: y.empty, inreview: y.inreview, recheck: y.recheck, delq: y.delq, delmine: y.delmine, unsure: y.unsure, over: y.over, notyet: y.notyet },
      },
    };
  }
  const phoneOf = (s: unknown) => { const raw = cut(s, 40), n = raw.replace(/\D/g, "").replace(/^00/, ""); return n.length < 9 || n.length > 15 || /\p{L}/u.test(raw) ? null : "+" + (n.length === 9 ? "48" + n : n); };
  const UU = /^[0-9a-f-]{36}$/;

  // Повертає код відповіді: ok або причину, яку сторінка покаже словами
  async function act(u: Any, b: Any, adv: Any): Promise<Any> {
    const id = u.tg_id, k = b.act, sid = UU.test(b.id || "") ? b.id : null;
    if (k === "lang") { if (LANGS.some(([l]) => l === b.lang)) await save(u, { lang: b.lang }); return "ok"; }
    if (!u.lang) await save(u, { lang: langOf(u) });
    if (k === "apply") {
      const v = (await vacancies()).find((y: Any) => y.id === sid); if (!v) return "closed";
      const name = cut(b.name, 100).replace(/\s+/g, " ").trim(), phone = phoneOf(b.phone);
      if (name.length < 2 || name.length > 80 || !/\p{L}{2}/u.test(name) || /[\d<>@/]/.test(name)) return "badname"; if (!phone) return "badphone";
      if (b.agree !== true && (v.ad || !u.consent_at)) return "agree";
      const data = { ...u.data, ...(["now", "2w", "later"].includes(b.start) ? { start: b.start } : {}), who: b.pair === true ? "pair" : "solo", housing: b.housing === true ? "yes" : "no" };
      if (v.ad) {
        await save(u, { ad_name: name, ad_phone: phone, data: { ...data, adok: v.id } });
        const r = await AD.rpc("apply", { p_tg: id, p_ad: v.id }); const { adok: _k, ...rest } = u.data; await save(u, { data: rest }); if (r === "ok") await AD.flush(); return r;
      }
      await save(u, { name, phone, data, ...(u.consent_at ? {} : { consent_at: new Date().toISOString() }) });
      return rpc("bot_apply", { p_tg: id, p_vacancy: v.id });
    }
    if (k === "sub") {
      const typed = cut(b.city, 60).replace(/\s+/g, " ").trim(); if (typed && !/^\p{L}[\p{L} .'’()-]{1,39}$/u.test(typed)) return "badcity";
      const city = typed ? cityName(typed) : ""; return await rpc("bot_sub_add", { p_tg: id, p_city: city, p_key: key(city), p_kind: Object.hasOwn(TX.uk.kinds, b.kind || "") ? b.kind : "", p_housing: b.housing === true, p_pair: b.pair === true }) === "ok" ? "ok" : "sublimit";
    }
    if (k === "unsub") { if (sid) await rpc("bot_sub_del", { p_tg: id, p_id: sid }); return "ok"; }
    if (k === "forget") { const lead = await AD.rpc("forget", { p_tg: id }); await rpc("bot_forget", { p_tg: id }); if (lead) await AD.flush(); return "gone"; }

    // ── Рекрутерам ──
    if (!adv.on && !adv.mine) return "closed";
    if (k === "order" || k === "profile") {
      const name = cut(b.name, 100).replace(/\s+/g, " ").trim(), firm = cut(b.firm, 100).replace(/\s+/g, " ").trim(), email = cut(b.email, 130).trim();
      if (!PARSE.name(name)) return "badname"; if (!PARSE.email(email)) return "bademail"; if (firm && !PARSE.firm(firm)) return "badfirm"; if (k === "profile") return AD.rpc("profile", { p_tg: id, p_name: name, p_email: email, p_firm: firm || null });
      if (b.agree !== true) return "agree";
      return AD.rpc("order", { p_tg: id, p_name: name, p_email: email, p_firm: firm || null });
    }
    if (k === "lead") return sid ? AD.rpc("lead", { p_tg: id, p_lead: sid, p_state: cut(b.state, 10) }) : "closed";
    if (k === "paid") return AD.rpc("paid", { p_tg: id });
    if (k === "cancel") { await AD.rpc("cancel", { p_tg: id }); return "ok"; }
    if (k === "mail") { const e = cut(b.email, 130).trim(); if (!PARSE.email(e)) return "bademail"; const r = await AD.rpc("mail", { p_tg: id, p_email: e }); if (r === "ok") await AD.flush(); return r === "limit" ? "nomail" : r; }
    if (k === "code") { const r = await AD.code(u, cut(b.code, 40)); return ({ bad: "badcode", limit: "slow", old: "oldcode" } as Any)[r] || r; }
    if (k === "ad") { // уся анкета оголошення разом
      const patch: Any = {}, f = b.ad || {};
      for (const n of ["title", "city", "rate", "schedule", "details"]) { const p = PARSE[n](cut(f[n], 3000)); if (!p) return "bad:" + n; Object.assign(patch, p); }
      if (!["netto", "brutto"].includes(f.rate_type) || !["zlecenie", "o_prace", "tymczasowa", "b2b"].includes(f.contract) || !["text", "own", "ours"].includes(f.look)) return "empty";
      const hd = f.housing === true && cut(f.housing_details, 300).trim(), h = hd ? PARSE.housing_details(hd) : { housing_details: null }; if (!h) return "bad:housing_details";
      Object.assign(patch, h, { rate_type: f.rate_type, contract: f.contract, look: f.look, housing: f.housing === true, couples: f.couples === "yes" || f.couples === "no" ? f.couples : null });
      const me = await AD.rpc("me", { p_tg: id }), had = sid && me.ads.find((a: Any) => a.id === sid); if (sid && !had) return "closed";
      if (f.look === "own") { const pic = b.photo ? await upload(id, b.photo) : had?.photo; if (!pic) return "bad:photo"; patch.photo = pic; }
      const ad = sid || await AD.rpc("new", { p_tg: id }); if (!ad) return "noaccess";
      if (await AD.rpc("set", { p_tg: id, p_ad: ad, p_patch: patch }) !== "ok") return "closed";
      const r = await AD.rpc("send", { p_tg: id, p_ad: ad }); return r;
    }
    if (k === "addo" && sid && ["on", "off", "del"].includes(b.what)) { const r = await AD.rpc("do", { p_tg: id, p_ad: sid, p_act: b.what }); return r; }
    return "closed";
  }
  // Фото зберігає сам Telegram: надсилаємо його людині в чат, беремо номер файлу й одразу прибираємо
  async function upload(id: number, s: string): Promise<string | null> {
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]{100,2800000})$/.exec(s); if (!m) return null;
    const f = new FormData(); f.set("chat_id", String(id)); f.set("disable_notification", "true"); f.set("photo", new Blob([Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))], { type: "image/jpeg" }), "foto.jpg");
    const j = await (await fetch(`https://api.telegram.org/bot${TOKEN}/sendPhoto`, { method: "POST", body: f, signal: AbortSignal.timeout(30000) })).json();
    if (!j.ok) { console.error("photo", j.error_code, j.description); return null; }
    await tg("deleteMessage", { chat_id: id, message_id: j.result.message_id }).catch(() => {});
    return j.result.photo?.at(-1)?.file_id || null;
  }

  return async (req: Request) => {
    const b = await req.json().catch(() => null), who = b && await whoIs(b.init, TOKEN); if (!who) return json({ error: "auth" }, 401);
    const username = /^[A-Za-z0-9_]{3,40}$/.test(who.username || "") ? who.username : null;
    const user = async () => Object.assign(must(await sb.from("bot_users").upsert({ tg_id: who.id, username }).select("*").single()), { code: String(who.language_code || "").slice(0, 2) });
    let u = await user();
    const [cfg, adv] = await Promise.all([sb.from("bot_config").select("admin_name,admin_contact,enabled").maybeSingle().then(must), AD.rpc("info", { p_tg: who.id })]);
    if (!cfg?.enabled) return json({ off: true, lang: langOf(u) });
    const r = b.act ? await act(u, b, adv) : "ok"; if (r === "gone") u = { tg_id: who.id, data: {}, lang: u.lang, code: u.code };
    return json({ r, me: await state(u, cfg, b.act ? await AD.rpc("info", { p_tg: who.id }) : adv) });
  };
}
