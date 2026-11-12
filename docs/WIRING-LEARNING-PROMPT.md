# Prompt: learn the Prohost Cloud / PMail+ wiring

Copy the block below into a fresh coding session when you need the agent to map this app before changing it. The public GitHub repo `wwwknightappsolutionshub-png/prohostcloud` currently contains only a README. The application source is this monorepo (`Hostnet Panel` locally). Production is expected on a Contabo VPS with aaPanel in front of Nginx; this repo’s checked-in deploy sample is `deploy/nginx-hmail.conf` plus `deploy/hmail-api.service`. Do not invent live hostnames, aaPanel paths, or secrets.

```text
You are learning the Prohost Cloud / PMail+ monorepo before changing it. Do not add features. Report how the pieces connect, with file paths.

Workspace: npm workspaces in package.json — apps/hmail-api, apps/hmail-web, apps/hostnet-web, packages/*.

Products
- PMail+ is the branded webmail UI (apps/hmail-web). It talks to the school-independent mailbox through the API, which uses IMAP/SMTP (Hostinger in the README; provider presets live in the API and the connect wizard).
- Prohost Cloud is the marketing site plus customer panel and platform admin (apps/hostnet-web).
- One Node API (apps/hmail-api, Express) serves both UIs. Vite dev proxies /api to API_PORT (default 4000). hmail-web is port 5173. hostnet-web is port 5174.

Boot
- API: apps/hmail-api/src/app.ts createApp(). Helmet, CORS from env, cookie-parser, JSON limit 10mb, rate limits on login and public writes.
- Mounted prefixes: /api/payments, /api/public, /api/admin, /api/panel, /api/growth, /api/auth, /api/mail, /api/job-hunter, /api/referrals, /api/contacts, /api/addons, /api/platform, /api/features, /api/pwa. Health is separate from those routers.
- Persistence is Prisma (SQLite for local setup, PostgreSQL for the VPS path in the root README). Do not print .env values.

PMail+ UI (apps/hmail-web/src/App.tsx)
- Public: /login and /login/:tenantSlug, /welcome and /welcome/:tenantSlug. /discover redirects to welcome.
- Signed-in shell: / renders BespokeMailShellPage after ProtectedRoute. If the user has no businessVertical, that route renders BusinessVerticalPage instead of the child.
- /mail/production is the production mail workspace (MailPage).
- /career nests CV hub, scanner, builder, apply assist, history, and job-hunter settings.
- /addons is AuthenticatedRoute (signed in, vertical not required).
- Auth state is AuthContext. The browser client is apps/hmail-web/src/api/client.ts. In production the API base is VITE_API_BASE_URL; in dev it is empty so the Vite proxy is used. Cookies are the session, not a token in localStorage (confirm in auth.routes.ts and the client fetch credentials before saying otherwise).
- Mail layout CSS is pages/MailPage.css. HTML mail is constrained by styles/mailContentOverflow.css. Phone and tablet (max-width 1024px) use a bottom nav and a single pane (list or read), not a desktop three-column layout.

Marketing and panel UI (apps/hostnet-web/src/App.tsx)
- Public marketing: /, /use-case, /use-case/demo/:useCaseId, /pmail-launch, /hosting, /hosting/:slug, /addons, /addons/:slug, /blog, /blog/:slug, checkout success/cancel/mock.
- Customer hosting panel: /panel/login and /panel.
- Platform admin: /admin/login and /admin (large shell in pages/admin/AdminDashboard.css).
- Growth studio: /growth and nested onboarding, dashboard, studio, pipeline, chatbot, analytics, automations, optimization, channels, ads-seo, settings. GrowthLayout is the sidebar shell (pages/growth/Growth.css).
- Shared tokens and the .container width live in apps/hostnet-web/src/global.css. Marketing theme is MarketingThemeProvider.

Nginx shape (sample, not proof of the live VPS)
- deploy/nginx-hmail.conf serves apps/hmail-web/dist and proxies /api/ and /health to 127.0.0.1:4000. aaPanel would own the real server block, TLS, and site root. Confirm those on the server before editing them.

What to return
1. A route map for both SPAs and the API prefix each screen calls.
2. Where tenant or mailbox identity is resolved (host, slug, cookie). Fail closed if that is unclear.
3. Which layouts are desktop-only versus phone/tablet, and any grid that can exceed the viewport (fixed minmax tracks, nowrap toolbars, tables without .table-wrap).
4. Do not claim production, Contabo, or aaPanel settings you did not read on the server.
```
