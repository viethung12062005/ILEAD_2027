# App architecture

## 1. Shape

```
phone (PWA) --https--> app container: web files and
     \---- /api/app ---> app/api (same image) --- schema "app" (read, write)
                                 |                 \-- view app_participant_source (read only)
                                 \-- OC login check --> website backend
```

| Part | Choice | Reason |
| --- | --- | --- |
| Web | React 19, Vite, TypeScript, plain CSS tokens | Same skills as the website, small bundle |
| API | Node 24, TypeScript run directly, `node:http`, `pg` | Same runtime as the backend, no build step |
| Shared | `app/shared`: types and pure rules | The scanner offline and the server decide with the same code |
| Data | Existing PostgreSQL 17, schema `app` | Decision A1 |

## 2. Boundary with the website

- `backend/migrations/038_app_participant_source.sql` publishes a view with only the columns the app needs. It has no phone, ID number, health note or amount.
- The production database user of the app gets `SELECT` on that view and full rights on schema `app`, nothing else.
- PostgreSQL refuses to drop a column that the view uses, so a breaking change in the website fails in CI, not at the venue.
- Neither side imports the other's code.

## 3. Identity

- Delegates: one-time code by e-mail, or an activation code from the OC. The session is an HttpOnly cookie; the database keeps only its hash.
- OC: website admin account, checked by the website backend, then an app session of 18 hours. An operator who is already signed in keeps scanning when the website backend is down. Scan volunteers get the `scan` duty on their own app account and never need an admin account.
- Two QR values per person. The **pass** value opens gates and is only for OC scanners. The **hello** value is for other delegates and opens nothing, so scanning a new friend never gives away a breakfast.

## 4. Data on the phone

1. `GET /api/app/bootstrap` returns everything one person may see, with an ETag.
2. The phone keeps the last answer and renders from it. It asks again when opened and every 45 seconds while visible.
3. Writes go to an outbox first, keyed by what they change, and are repeated until the server answers. A refusal is shown to the person, never swallowed.
4. The service worker stores only the app files. Personal data is removed at sign-out.
5. Chat does not wait for the 45 seconds: while the app is on the screen, one open line (`GET /api/app/stream`) brings each message. Without the line the phone asks for changes as before. Reasons and limits are in [CHAT_AND_ASSISTANT.md](CHAT_AND_ASSISTANT.md), section 3.
6. Rows that are the same for everybody (agenda, contacts, flags, albums) are read once for all phones and kept in the memory of the API for 2 seconds. A write through the same process drops them at once; the other copy of the server sees it within those 2 seconds.

## 5. Scanning without a network

The device downloads names, committees and hashed pass values, then judges with `shared/verdict.ts`. Each scan has its own id, so repeating a send is safe. The server keeps the earliest record; a second breakfast pickup from another device is marked as a conflict.

## 6. Publishing a change

`preview` calculates moved items, people affected and overlaps. `publish` runs in one transaction with the version the publisher saw: update, snapshot, message, audit. An older version is refused with 409.

## 7. Mail, push and Sheets

- Mail: the sign-in code only, through Resend or SMTP. Without credentials the OC issues activation codes.
- Push: a short notice; the text is read in the app. Without VAPID keys messages arrive while the app is open.
- Sheets: a spreadsheet of the app's own, shared with the service account, never the one of the website. Rules in [SCOPE.md](SCOPE.md), section 3. In development a folder of CSV files stands in for it (`APP_SHEET_DIR`).

At the start the log says which of these are off. None of them is needed for reading, scanning or publishing.

## 8. Deployment

One image holds the API and the built web files, so both always have the same version. Two copies run side by side for a gradual release; the path of a change, the database rules and the way back are in [RELEASE.md](RELEASE.md). Tasks still open are in [TASKS.md](TASKS.md).
