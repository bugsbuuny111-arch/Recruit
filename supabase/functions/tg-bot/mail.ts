// Лист із робочої пошти (картка «Пошта» в застосунку) через Gmail. Пароль застосунку Google лежить у секреті GMAIL_APP_PASSWORD
import nodemailer from "npm:nodemailer@6.9.16";
export type Sent = "ok" | "nokey" | "auth" | "fail";
export async function sendMail(from: string, to: string, subject: string, text: string): Promise<Sent> {
  const pass = (Deno.env.get("GMAIL_APP_PASSWORD") || "").replace(/\s/g, "");
  if (!pass || !from) return "nokey";
  // Порти 25 і 587 сервер не пускає, 465 працює
  const post = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: from, pass }, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000 });
  try { await post.sendMail({ from: { name: "Rekrutacja", address: from }, to: { name: "", address: to }, subject, text }); return "ok"; }
  catch (e) { const x = e as { code?: string; responseCode?: number }; console.error("mail", x.code || "", x.responseCode || ""); return x.code === "EAUTH" ? "auth" : "fail"; } // адрес у журнал не пишемо
  finally { post.close(); }
}
