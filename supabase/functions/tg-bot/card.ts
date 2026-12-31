// Картинка вакансії 1080×1080. Фони, малюнки, шрифти й рушій лежать у папці bot/ сайту.
// deno-lint-ignore no-explicit-any
type Any = any;
const SITE = "https://bugsbuuny111-arch.github.io/Recruit/bot/";
const load = async (f: string) => { const r = await fetch(SITE + f, { signal: AbortSignal.timeout(10000) }); if (!r.ok) throw new Error(f + ": " + r.status); return new Uint8Array(await r.arrayBuffer()); };

const STORE = ["warehouse", "truck", "shelves", "pallet"];
// Перше, що підійшло за назвою; решта — склад. Другий такий самий тип бере інший малюнок і фон
const KINDS: [RegExp, string[]][] = [[/навантаж|вилоч|udt|wózk|форкліфт/i, ["forklift"]], [/холод|мороз|chłod|mroź/i, ["cold"]], [/сортув|sortow/i, ["sorting", "pallet", "truck", "shelves"]], [/пекар|хліб|piekar/i, ["bread"]], [/кондит|солод|торт|cukier/i, ["cake"]],
  [/авто|машин|samoch|motor/i, ["car"]], [/пласт|plast/i, ["plastic"]], [/волокн|скло|текстил|włók|szk/i, ["spool"]], [/nestl|харч|їж|м.яс|молоч|spoż/i, ["food"]], [/вироб|завод|фабрик|produk|fabry|оператор/i, ["factory"]]];
const BASE: Record<string, number> = { warehouse: 0, forklift: 3, cold: 1, sorting: 2, bread: 6, cake: 7, car: 2, plastic: 5, spool: 1, food: 4, factory: 3 };
export function look(v: Any, all: Any[]) {
  const arts = (x: Any) => KINDS.find(([r]) => r.test(x.title))?.[1] || STORE, a = arts(v), n = all.filter((x) => arts(x) === a).reverse().findIndex((x) => x.id === v.id);
  return { art: a[Math.max(n, 0) % a.length], bg: (BASE[a[0]] + Math.max(n, 0) * 5) % 8 };
}

let res: Promise<Any> | null = null;
const setup = () => res ??= (async () => {
  const [lib, wasm, a, b, j] = await Promise.all([import("npm:@resvg/resvg-wasm@2.6.2"), load("resvg.wasm"), load("Inter-SemiBold.otf"), load("Inter-Bold.otf"), load("art.json")]);
  await lib.initWasm(wasm);
  return { Resvg: lib.Resvg, fonts: [a, b], ...JSON.parse(new TextDecoder().decode(j)) };
})().catch((e) => { res = null; throw e; });
const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
const esc = (v: unknown) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, " ").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const T = (x: number, y: number, s: string, z: number, f = "#04124f", b = 700) => `<text x="${x}" y="${y}" font-family="Inter" font-weight="${b}" font-size="${z}" fill="${f}">${esc(s)}</text>`;
const money = (n: Any) => (+n % 1 ? (+n).toFixed(2) : String(+n)).replace(".", ",");
const pill = (x: number, y: number, w: number, h: number) => `<rect x="${x}" y="${y + 7}" width="${w}" height="${h}" rx="30" fill="#5674d8" fill-opacity=".13"/><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="30" fill="url(#chip)" stroke="#fff" stroke-opacity=".9" stroke-width="2"/>`;
const dot = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" fill-opacity=".55" stroke="#fff" stroke-width="2"/>`;
const PIN = "M0-17a13 13 0 0 1 13 13c0 9-13 21-13 21s-13-12-13-21a13 13 0 0 1 13-13zm0 8a5 5 0 1 0 0 10a5 5 0 0 0 0-10z", HOME = "M0-18L20-1h-5v18H5V5h-10v12h-10V-1h-5z", SEND = "M20-20L-22-3l14 6l5 17l7-11l8 6z";

export async function draw(v: Any, art: string, bg: number): Promise<Uint8Array> {
  const R = await setup(), back = b64(await load(`bg${bg}.jpg`));
  const tw = (s: string, z: number, b: string) => [...s].reduce((a, c) => a + (R.w[b][c] ?? .65), 0) * z;
  const wrap = (s: string, z: number, max: number, b: string) => { const out: string[] = []; let l = ""; for (const w of s.trim().split(/\s+/)) { const t = l ? l + " " + w : w; if (l && tw(t, z, b) > max) { out.push(l); l = w; } else l = t; } return [...out, l]; };
  const clip = (s: string, z: number, max: number, b: string) => { if (tw(s, z, b) <= max) return s; const c = [...s]; while (c.length > 1 && tw(c.join("") + "…", z, b) > max) c.pop(); return c.join("").trimEnd() + "…"; };
  const chip = (x: number, w: number, clock: boolean, s: string) => {
    const m = w - 112; let z = 30, l: string[] = [];
    for (; z >= 21; z--) { l = wrap(s, z, m, "SemiBold"); if (l.length <= (z > 27 ? 1 : z > 23 ? 2 : 3) && l.every((t) => tw(t, z, "SemiBold") <= m)) break; }
    if (l.length > 3) l = [l[0], l[1], l[2] + "…"]; z = Math.max(z, 21);
    const y0 = 710 - (l.length - 1) * z * .6 + z * .36;
    return pill(x, 656, w, 108) + dot(x + 52, 710, 33) + (clock ? `<g transform="translate(${x + 52} 710)" fill="none" stroke="#2f74f0" stroke-width="5" stroke-linecap="round"><circle r="18"/><path d="M0-10V1l8 5"/></g>` : `<path transform="translate(${x + 52} 710)" fill="#2f74f0" d="${HOME}"/>`) + l.map((t, i) => T(x + 98, y0 + i * z * 1.2, clip(t, z, m, "SemiBold"), z, "#04124f", 600)).join("");
  };
  let z = 70, l: string[] = []; for (; z >= 36; z -= 2) { l = wrap(v.title, z, 478, "Bold"); if (345 + l.length * z * 1.13 <= 555 && l.every((t) => tw(t, z, "Bold") <= 478)) break; }
  z = Math.max(z, 36); if (l.length > 5) l = [...l.slice(0, 4), l[4] + "…"];
  let cz = 36; while (cz > 24 && tw(v.city, cz, "SemiBold") > 600) cz--;
  const city = clip(v.city.trim(), cz, 600, "SemiBold"), rate = [v.rate_min, v.rate_max].filter((x) => x != null).map(money).join("–") + " zł", home = v.housing ? v.housing_details ? (/^\d/.test(v.housing_details) ? "Житло: " : "") + v.housing_details : "Житло є" : "Без житла";
  const chips: [boolean, string][] = v.schedule ? [[true, v.schedule], [false, home]] : [[false, home]], cta = "Тисніть кнопку нижче", bx = 540 - tw(cta, 42, "Bold") / 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1080" height="1080" viewBox="0 0 1080 1080">${R.defs}<image width="1080" height="1080" xlink:href="data:image/jpeg;base64,${back}"/>
  <ellipse cx="775" cy="622" rx="185" ry="50" fill="url(#sh)"/>${R.art[art]}
  ${pill(162, 238, tw(city, cz, "SemiBold") + 122, 76) + dot(202, 276, 28)}<path transform="translate(202 277)" fill="#2f74f0" fill-rule="evenodd" d="${PIN}"/>${T(246, 276 + cz * .36, city, cz, "#04124f", 600)}
  ${l.map((t, i) => T(166, 345 + z * .86 + i * z * 1.13, clip(t, z, 478, "Bold"), z)).join("")}
  ${rate !== " zł" ? T(166, 626, rate, 58, "#1f5fee") + T(178 + tw(rate, 58, "Bold"), 626, "/год " + v.rate_type, 30, "#3c4f92", 600) : ""}
  ${chips.map((c, i) => chip(162 + i * 386, chips.length > 1 ? 370 : 560, ...c)).join("")}
  <circle cx="${bx - 22}" cy="848" r="34" fill="#fff" fill-opacity=".22"/><path transform="translate(${bx - 24} 850) scale(.95)" fill="#fff" d="${SEND}"/>${T(bx + 36, 863, cta, 42, "#fff")}</svg>`;
  const r = new R.Resvg(svg, { fitTo: { mode: "width", value: 800 }, font: { fontBuffers: R.fonts, defaultFontFamily: "Inter", loadSystemFonts: false } }), img = r.render(), png = img.asPng();
  img.free(); r.free(); return png;
}
