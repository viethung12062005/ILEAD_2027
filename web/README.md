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

## The shop

`/store` shows a notice until the site is built with `VITE_STORE_OPEN=true` (GitHub Environment variable `STORE_OPEN`, set separately in the `staging` and `production` environments; the deploy workflows pass it to the build and it defaults to `false`). Before opening it, set the final items, prices, photos (`image`, a path under `public/`) and sizes in `backend/src/catalog.js`, and check that `SITE_URL`, the bank account and outgoing mail are configured on the backend.

- Code: `src/Store.tsx`, `src/shop.ts`, `src/store.css`; the OC side is "Merchandise" in `/admin` (`src/admin/Merch.tsx`): orders for `orders.manage`, confirming a transfer for `payments.manage`, voucher campaigns (one shared code with a fixed quantity, launched from the web during a live stream) for `vouchers.manage` (Admin and OC Promo). In the shop a buyer types the code in the order slip; the quantity is taken when the order is made and given back if it runs out, is cancelled or rejected.
- Ordering needs no account. A voucher does: the visitor gets a sign-in link by e-mail (`/#verify=<key>`), which works once for 15 minutes; the page takes the key out of the address before anything else runs. The session is kept in `localStorage` for up to 30 days.
- The basket and the last five orders of the device are kept in `localStorage`, so a reload keeps the payment details on screen. While the shop is open, `/store` can be opened directly, unlike the other pages.
- The page reads the voucher round every 30 seconds and at the moment a round opens or closes. Countdowns follow the server's clock.
- An item without a photo shows a neutral drawing and the page says that it is not the final design.
