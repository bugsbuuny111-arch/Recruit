# Rekrutacja

Особиста CRM рекрутера: вакансії, кандидати, пости для Facebook-груп і комісії. PWA з українським інтерфейсом, дані в Supabase.

- `index.html` — увесь застосунок
- `sw.js`, `manifest.webmanifest`, іконки — встановлення на телефон
- `muse.md` — інструкція для Muse
- `supabase/migrations` — таблиці й правила доступу (RLS)
- `supabase/functions/muse-api` — API для Muse, вхід за ключем `rk_…`

Сайт працює з GitHub Pages: гілка `main`, папка `/ (root)`.

У коді лише публічний ключ Supabase. Ключі `service_role`, `sb_secret_…` і `rk_…` сюди не додавати.
