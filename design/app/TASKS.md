# Tasks

State on 2026-12-25. "Built" means: in the code, covered by automatic tests, and looked at in a browser on a phone and a laptop size.

## 1. Built

| Part | Content |
| --- | --- |
| Delegate app | Today, agenda, session, pass, Say hello, my places, breakfast, check-out, My Weave, feedback, votes and questions, messages, guide, help, my merchandise, my shift; works without a connection |
| OC | Now, scan, arrivals, people, rooms, buses, meals, help, incidents, agenda, messages, stage, roster, run sheet, merchandise, Google Sheets, settings |
| Leaders | Bus: check passes and count. Room: report a problem |
| Website | Shop, megalive vouchers, "Merchandise" in the admin |
| Running it | Container, pipeline, canary with automatic way back, uptime check, backup and restore drill |

## 2. Before the first deployment

| # | Task | Who |
| --- | --- | --- |
| T1 | Deploy the website backend with migrations 038 to 040, then run `db-role.sh` | Tech |
| T2 | Fill in the environment file of the app on the server: database, mail, push keys, spreadsheet, bank account | Tech, Finance |
| T3 | Create the spreadsheet of the app and share it with the service account | OC Dele |
| T4 | Address of the app, tunnel route, repository variable `APP_DEPLOY_ENABLED` | Tech |
| T5 | Protect the branch `main`; name the person who approves a production release | Owner |

## 3. Not tested yet

These need real accounts or devices.

| # | Task | By |
| --- | --- | --- |
| T6 | Notifications on a real iPhone and a real Android phone | G4 |
| T7 | Sign-in mail in real inboxes, spam folder included | G4 |
| T8 | A real Google spreadsheet, with several people editing at once | G4 |
| T9 | Camera scanning at the gate: dark hall, scratched name card, 100 people | G5 |
| T10 | Load: 300 phones opening at once, two merch desks, a voucher round | G5 |
| T11 | Usability rounds with five to eight people of each kind | G5 |
| T12 | Restore of a backup on the server | G5 |

| T16 | Moments on real phones: camera on iPhone (Safari and home screen) and Android, large and HEIC photos, weak signal | G4 |
| T17 | Size of the backup with photos: plan for about 1 GB, and check the free disk on the server | G5 |
| T18 | Chat on real phones: the keyboard on iPhone and Android, Vietnamese typing, notices on the locked screen, 250 people at the same time | G4 |

## 4. Before the shop opens

| # | Task | Who |
| --- | --- | --- |
| T13 | Final items, photos, sizes and prices in the website catalogue; the names of the items are the same in the app | Promotion, Finance |
| T14 | One real order with a small transfer, confirmed and cancelled | Finance |
| T15 | Repository variable `STORE_OPEN` | Owner |

Decisions still needed from the OC are in [SCOPE.md](SCOPE.md), section 9.
