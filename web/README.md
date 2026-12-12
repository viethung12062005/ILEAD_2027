# ILEAD 2027 web

Vite + React site, deployed on Cloudflare Pages. One URL serves two audiences: visitors in Vietnam see the Vietnam delegate version of /register, everyone else sees the international delegate (IDG) version. There is no switch between them, and the other audience's data is never sent to the browser.

## How the audience is decided

1. The Pages Function `functions/api/[[path]].ts` proxies every `/api/*` request to the backend (`BACKEND_ORIGIN`).
2. It deletes any `X-Region`, `X-Region-Ts`, `X-Region-Sig` the client sent, then sets them from Cloudflare's `request.cf.country` (`vn` for VN, otherwise `intl`), signed with HMAC-SHA256 (`REGION_SECRET`) over `<region>.<unix seconds>`.
3. The backend verifies the signature and answers `GET /api/registration/config` with `region` and only that audience's data. The web app (`src/region.ts`, `useRegion()`) renders from that answer.
4. Proxied responses carry `Cache-Control: private, no-store`. If `BACKEND_ORIGIN` or `REGION_SECRET` is missing, the Function answers 503 and never forwards unsigned.

The proxied setup needs `VITE_API_URL` empty at build time (same origin): `VITE_API_URL= npm run build`. A non-empty `VITE_API_URL` still works for dev or staging builds that talk to a backend directly, but then no region is signed.

## Pages secrets

Set per Cloudflare Pages project (staging and production are separate projects, and `BACKEND_ORIGIN` differs between them; `REGION_SECRET` must equal the backend's value for that environment):

```
npx wrangler pages secret put REGION_SECRET --project-name <pages-project>
npx wrangler pages secret put BACKEND_ORIGIN --project-name <pages-project>   # e.g. https://api.example.com, no trailing slash
```

Never set `ALLOW_REGION_OVERRIDE` on a deployed project.

## Run locally with the Function

```
cp .dev.vars.example .dev.vars        # gitignored; edit the placeholders
VITE_API_URL= npm run build
npx wrangler pages dev dist --port 8788 --compatibility-date=2024-11-01
```

`.dev.vars` sets `BACKEND_ORIGIN` (a local backend, for example `http://127.0.0.1:8787`), `REGION_SECRET` (the same value the backend uses) and `ALLOW_REGION_OVERRIDE=true`. Locally the country may come from your own IP, so use the override to pick an audience.

## Preview both audiences

- With `wrangler pages dev` (the built site): send the override as a header, for example `curl -H 'X-Dev-Region: vn' http://localhost:8788/api/registration/config`, or append `?as=vn` to an `/api` URL. The built site itself never sends it.
- With `npm run dev` (Vite, development only): open `http://localhost:5173/register?as=vn` or `?as=intl`. The choice is kept in `sessionStorage` for the tab and sent as `X-Dev-Region` (the Function) and `X-Region` (a backend run directly with `NODE_ENV=development`). This code is guarded by `import.meta.env.DEV` and is not in production builds.
- Registration forms show only when `VITE_REGISTRATION_OPEN=true` (see `.env.development.local`).
