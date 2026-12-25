# ILEAD 2027 onsite app

Phone app for delegates and the OC, with its own API. Specification: [design/app](../design/app/README.md).

| Folder | Content |
| --- | --- |
| `web` | React app, installable, works without a connection. OC screens are in `web/src/oc` |
| `api` | Node API, runs TypeScript directly. `migrations` belong to the schema `app` |
| `shared` | Types and rules used by both, for example the verdict of a scan |
| `e2e` | Pictures of every screen, the offline check, the Moments check and the chat check, for development |
| `scripts` | Migration rules and smoke test used by the pipeline |

## Run it

Needs Node 24 and the database of the website backend (`docker compose up -d db` in `backend`, port 5433).

```
cd app
npm install
npm run seed     # creates ilead_app_dev and fills it with invented people; deletes what was there
npm run dev      # API on 8090, app on http://localhost:5190
```

| Sign in as | How |
| --- | --- |
| Delegate | `full@`, `half1@`, `half2@`, `idg@`, `night@` or `faci1@example.com`. The code is printed in the terminal |
| OC | "OC sign-in" with `oc` and `demo-only`. Exists in development only |

Dates: Guide, "Test clock" (development only) sets the time of the conference, for example 28 January 2027, 09:10.

## Check it

```
npm run typecheck && npm test    # tests need the database; each file uses its own
npx eslint app                   # from the root of the repository
node e2e/shots.mjs               # see the head of the file
node e2e/photos.mjs              # Moments from end to end with a pretend camera
node e2e/chat.mjs                # Chat of a room with two people and the OC
```

## Configuration

`api/src/platform/config.ts` reads the environment; `infra/oci/runtime/app/scripts/bootstrap-app.sh` lists every variable. Production refuses to start without `APP_DATABASE_URL` and `WEBSITE_API_URL`. Mail, push, Google Sheets and the transfer QR are optional, and the app says at the start which ones are off.

## Rules

- A migration only adds. The version before must keep working with the new schema; the pipeline checks both.
- The app reads the website's data through views and never writes to it.
- No personal data in code, seeds, tests or logs. Invented people use `@example.com`.
