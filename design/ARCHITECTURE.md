# ILEAD 2027 architecture decisions

Date: 2026-12-09. Replaces the hosting and backend proposal in `PLAN.md` section 6.

## Goals

- Free to run for about 250 delegates and about 1,000 uploaded files.
- Deploys come from GitHub, and each one needs the owner's approval; keep CI/CD as simple as possible.
- One backend code base (monolith), not a set of functions.

## Stack

```
Cloudflare Pages (web) -> Cloud Run (backend) -> Supabase Postgres
                                  |
                                  +-> Cloudflare R2 (uploads)
```

| Part | Choice | Reason |
| --- | --- | --- |
| Web | Vite React static site on Cloudflare Pages (Direct Upload of `web/dist`) | Free, works with the private repository |
| Backend | Node monolith in one Docker container on Google Cloud Run | Free tier covers this scale; the container can move to Railway without code changes |
| Database | Supabase Postgres, Singapore | Table editor and CSV export for the organisers |
| Uploads | Cloudflare R2, private bucket, signed URLs | 10 GB free; Supabase Storage free is only 1 GB |
| Email | Resend (100 per day on the free plan) | Needs a verified domain |

Cloud Run is the recommended host; Railway Hobby (USD 5 per month) is the fallback if a card on Google Cloud is not wanted.

## Repository and delivery

- Private repository `viethung12062005/ILEAD_2027`: `web/` and `backend/`.
- `main` is production. Work happens on branches and merges through pull requests.
- CI runs on pull requests, only for the part that changed: web build, backend tests.
- CD never starts on its own. The owner starts one `Deploy` workflow by hand; that click is the approval.
  GitHub's required-reviewer rule is not available for private repositories on the Free plan.
- `Deploy` compares `main` with the last deployed commit of each part (tags `deployed-web`, `deployed-backend`)
  and deploys only what changed: web with `wrangler pages deploy`, backend with `gcloud run deploy`.
  An input can force `web`, `backend` or `both`.
- Cloudflare Pages is a Direct Upload project, so it has no automatic Git deploys.

## Backend

- Start from the previous Node backend (about 1,300 lines of source with API tests).
- Replace SQLite with Postgres (all queries are in `service.js`; calls become async).
- Add file upload: at most 5 MB per file, type checks, images compressed in the browser first.
- Voucher and deal slots are claimed atomically in the database.

## Payment mail

Approval and payment mail are separate admin actions. A confirmed payment-mail request sends the same VietQR template to Vietnam and IDG registrations and records the sender and time. Individual Vietnam packages and IDG Early Bird pricing can be edited before sending; group packages remain locked. Paid registrations or registrations with proof record price differences as manual adjustments.

## Security and data

- Secrets live in the host's variables, never in the repository. `VITE_*` values are public.
- ID photos and payment proofs are private; only admins get short-lived links.
- Scheduled job: back up the database and keep the free Supabase project active.
- Set a budget alert on Google Cloud (it warns, it does not cap spending).

## Domain

Preferred name `ileadvietnam.com` (availability not checked). Web on the apex domain, backend on `api.`.

## Open items

- Domain purchase; email sending depends on it.
- The OC confirms bank transfers manually after sending the VietQR payment mail.
- Whether adding R2 requires a payment method on the Cloudflare account (not verified).
- `web/Dockerfile` and `web/nginx.conf.template` are unused on Cloudflare Pages; remove them later.
