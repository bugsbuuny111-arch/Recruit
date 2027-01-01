// Порівняння міст: «Лодзь», «Lodz» і «Łódź» — одне й те саме. «Będzieszyn (біля Gdańsk)» підходить і тим, хто шукає в Ґданську.
const CYR: Record<string, string> = { а: "a", б: "b", в: "w", г: "g", ґ: "g", д: "d", е: "e", є: "ie", ё: "io", ж: "z", з: "z", и: "y", і: "i", ї: "i", й: "j", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "ch", ц: "c", ч: "cz", ш: "sz", щ: "szcz", ь: "", ъ: "", ы: "y", э: "e", ю: "iu", я: "ia" };
// Назви, які українською чи російською пишуть не по літерах
const ALIAS: Record<string, string> = Object.fromEntries(([
  ["krakow", "краків краков"], ["rzeszow", "жешув жешов жешів ряшів"], ["lublin", "люблін люблин"], ["wroclaw", "вроцлав вроцлавь"], ["warszawa", "warsaw варшава"], ["gdansk", "данциг гданск"], ["gdynia", "гдиня гдыня"], ["poznan", "познань"],
  ["bydgoszcz", "бидгощ быдгощ бидгощч"], ["szczecin", "щецін щецин"], ["katowice", "катовіце катовице"], ["bialystok", "білосток белосток бялисток"], ["czestochowa", "ченстохова"], ["torun", "торунь"], ["kielce", "кельце"], ["opole", "ополе"],
  ["zielona gora", "зелена гура|зелена гора|зелёна гура|зелёная гура"], ["gorzow wielkopolski", "гожув гожов"], ["radom", "радом"], ["sosnowiec", "сосновець сосновец"], ["gliwice", "глівіце гливице"], ["tarnow", "тарнув тарнов тарнів"],
  ["plock", "плоцьк плоцк"], ["legnica", "легниця легница лєгніца"], ["walbrzych", "валбжих"], ["gniezno", "гнезно гнєзно"], ["legionowo", "легіоново легионово"], ["ciechocinek", "цехоцінек цехоцинек"], ["rawa mazowiecka", "рава мазовецька|рава мазовецкая|рава мазовєцка"],
  ["zabia wola", "жаб'я воля|жабя воля|жабья воля"], ["wiskitki", "віскітки вискитки"], ["radziejowice", "радзейовіце радзеёвице"], ["przykona", "пшикона пшыкона"], ["sokolow", "соколув соколов"],
] as [string, string][]).flatMap(([k, l]) => l.split(l.includes("|") ? "|" : " ").map((x) => [x, k])));
export const key = (s: unknown) => {
  const a = String(s ?? "").trim().toLowerCase().replace(/[’`ʼ]/g, "'").replace(/[\s-]+/g, " ");
  return ALIAS[a] || a.replace(/ł/g, "l").replace(/[\u0400-\u04ff]/g, (c) => CYR[c] ?? c).normalize("NFD").replace(/[\u0300-\u036f']/g, "").trim();
};
/** Ціла назва та її частини: «Chociw (біля Rawa Mazowiecka)» → chociw, rawa mazowiecka */
export const parts = (s: unknown) => [...new Set([key(s), ...String(s ?? "").replace(/(^|[\s(])(біля|коло|около|возле|koło|obok|near)\s/giu, "$1/").split(/[()/,;]/).map(key)])].filter((x) => x.length > 1);
export const inCity = (v: { city: string }, k: string) => !k || parts(v.city).includes(key(k));
/** Для підписки ширше: вистачає спільної частини */
export const nearCity = (v: { city: string }, name: string) => !name || parts(name).some((k) => parts(v.city).includes(k));
