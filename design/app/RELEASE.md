# Release, canary, flags and experiments

Labels [S], [P], [O] as in [README.md](README.md). This file decides how a change reaches phones, how we stop it, and when a test between two versions is worth doing.

## 1. Four tools, four questions

| Tool | Question it answers | Decided by | Unit | Typical time |
| --- | --- | --- | --- | --- |
| Canary | Is the new build safe? | Errors and speed, automatically | Device | 30 to 60 minutes |
| Feature flag | Who may use this function now? | Tech or a duty lead | Person or group | Seconds |
| Wave | Is this group ready to start? | OC Dele | OC, then one committee, then everybody | Days |
| Experiment (A/B) | Which of two good versions helps people more? | A measure fixed in advance | Person or room | Days |

They are never mixed. A canary does not prove that people like a change, and an experiment never carries an unproven build. Release and exposure are separate: new code ships behind a flag that is off, passes the canary, then the flag is opened.

## 2. What is different at a conference

| # | Situation | Consequence |
| --- | --- | --- |
| R1 | Only 200 to 300 people, five days, no second chance | Small numbers. A 5% canary is about 15 phones. An experiment sees only large differences (section 7) |
| R2 | Phones are offline for hours, so old versions stay in use | The API accepts the previous two web versions: fields are only added, never renamed or removed |
| R3 | A phone may hold unsent work: notes, votes, scans | An update never clears the outbox. An older or newer version can read it |
| R4 | People open the app together, at 08:00 and after each change message | Never release in that window. The speed limit is measured at that load |
| R5 | OC scanners work in a queue at a gate | A scanning phone never updates itself during a shift |
| R6 | On iPhone the Home Screen app and Safari are separate places | Guide people to add the app first and sign in second. The release group belongs to a device, not a person |
| R7 | People sit together and compare phones | Different agenda, pass or rules on two phones look like a mistake and create questions at the desk |
| R8 | One database serves both builds | The canary cannot protect against a bad migration or wrong data. Migrations have their own rules (section 5) |
| R9 | Before launch there is almost no real traffic | Silence is not success. Without enough requests the canary uses probes and says so |
| R10 | The same server runs the live registration website | The app has its own proxy, containers, database user and limits |

## 3. Path of a change

```
pull request: types, tests, migration check, scans, terraform, container smoke test
  merge: build one image (arm64), scan, sign the origin, name it by digest
    staging: same script, short steps, smoke test
      approval by a person
        production: backup, start the new slot, canary, promote or go back
```

1. **One image** holds the API and the built web files, so a phone always gets a matching pair. The image tested on staging is the image used in production.
2. Two slots, `blue` and `green`. One is stable, the other is the canary. After promotion the earlier build **stays running**, so going back takes seconds and an open old page still finds its files.
3. The controller runs on the server. If GitHub or the network fails halfway, it still finishes or goes back by itself.
4. Nothing deploys until the repository variable `APP_DEPLOY_ENABLED` is `true`. The uptime check starts with `APP_PROD_LIVE`, set after the first production release.

## 4. Canary

### Rings

| Ring | Who | How |
| --- | --- | --- |
| 0 | Tech and OC testers | Open `/_ring/canary` once on the phone; `/_ring/off` leaves |
| 1 to 3 | A fixed share of devices | Cookie `il_rel`: a random value with no link to a person. The share only grows, so nobody moves back and forth |

Default steps in production [P]: 10% for 10 minutes, 30% for 10 minutes, 60% for 10 minutes, 100% for 15 minutes, then done. 10% is used instead of 5% because 5% of 300 people is too few to learn from.

### Signals and limits

Compared between canary and stable over the same minutes, because load changes through the day and before-and-after comparisons mislead.

| Signal | Go back when |
| --- | --- |
| Container unhealthy or restarted | At once |
| Probe of `/`, `/api/app/ready` and version through the proxy | 3 failures in a row |
| Answers with 5xx | At least 3, above 1%, and above twice the stable rate |
| Speed, 95th percentile | At least 50 requests, above 800 ms, and above 1.5 times stable |
| Errors reported by the web app | At least 5 and above twice the stable rate per request |

**Enough data.** A fault that hits 5% of requests shows at least 3 errors with a chance of 58% after 60 requests and 98% after 150. So each step needs 150 canary requests. If they do not come within three times the step length:

- `LOW_TRAFFIC=probe` (before launch): continue on probes alone; the record says `basis: probes`.
- `LOW_TRAFFIC=hold` (from launch): stay at this share and wait for a person to run `promote` or `abort`.

### States

`starting`, `rolling`, `held`, `done`, `aborted`, `rolled_back`. Public file `/release.json`: `{ "env", "state", "percent", "version", "stable", "basis", "reason", "updatedAt" }`. It holds no personal data and no internal address. GitHub Actions reads it. If `updatedAt` is older than two minutes while `rolling`, the controller has stopped and the workflow calls `abort`.

### Commands on the server

`release.sh <env> start <image> <version> | status | promote | abort [reason] | rollback`. `start` refuses while another release is active; a dead release is aborted first.

## 5. Database

1. Only forward, and only in two steps: first add (the old build still works), and in a later release remove.
2. CI refuses `DROP`, `RENAME`, type changes, `SET NOT NULL`, new constraints, and required columns without a default, unless the line above says `-- contract: <reason>`. A migration that is already on `main` cannot be edited.
3. The tests of the build that is live run against the new schema.
4. A backup is made before each production release. Going back never restores the database; that is a separate decision for data loss only.
5. The app uses its own user `ilead_app`: all rights on schema `app`, read on `public.app_participant_source` and `public.app_merch_order_source`, nothing else. Run `db-role.sh` again after the website migration that creates a view, because it grants only what exists.
6. Timed jobs take a database lock, because two builds run at the same time.

## 6. Updating the phone

1. The new version downloads quietly. The open page keeps its own files.
2. It takes over when the app is next opened, or when it comes back to the front after 30 minutes away, but only if there is no unsent work, no open form and no scanner. Otherwise a small "Update ready" row is shown; tapping it updates.
3. If a file of an old version is missing, the page reloads once by itself and never in a loop.
4. Emergency only: the server can name a lowest allowed version. Older phones then update as soon as their unsent work has been sent.
5. Scanning phones are updated in the shift briefing, not at the gate.

## 7. Experiments

### What we can and cannot learn

Smallest difference that can be seen (two equal groups, 5% false alarm, 80% chance to detect):

| People in total | From 10% | From 30% | From 50% | From 70% |
| --- | --- | --- | --- | --- |
| 100 | +23 points | +27 | +27 | +22 |
| 200 | +15 | +19 | +19 | +16 |
| 300 | +12 | +16 | +16 | +14 |
| 1000 | +6 | +8 | +9 | +8 |

A button color or a small wording change will not show in these numbers. A different time or form of a reminder might. Groups by room or tribe lower the effective number further. So experiments are the exception, and most questions need another method:

| Question | Method |
| --- | --- |
| Can people do it? | Watch 5 to 8 people per round, 14 to 17 January, two rounds with fixes between them |
| Does it work for real groups? | Waves: OC, one committee, everybody |
| Did it reach the goal? | Measures G-1 to G-5 in [BUSINESS_ANALYSIS.md](BUSINESS_ANALYSIS.md) |
| Which of two versions, with a daily event? | Crossover: each person gets A on some days and B on others, so each is compared with themself |
| Which of two versions, one time? | A/B between people, only if a large difference is expected |
| Selling merchandise, voucher page | On the website, where more people come; not in the app |

### Never in an experiment

Agenda content and changes, pass, check-in, breakfast rules and closing time, rooms, buses, safety, health, help answers, fees, merchandise prices, voucher value or chances, privacy choices. Everybody gets the same truth and the same rights.

### Candidates [P]

| ID | Question | Versions | Unit | Main measure | Must not get worse |
| --- | --- | --- | --- | --- | --- |
| X1 | When to ask for daily feedback? | At the last session's end, or 45 minutes later | Person, changing by day | Feedback sent that day (G-4) | Messages turned off |
| X2 | How to invite to My Weave? | A question to answer, or an empty page | Person | One commitment written by 31 January (G-5) | Feedback rate |
| X3 | How to help people add the app before the event? | Steps on the sign-in page, or after signing in | Person, 20 to 26 January | Opened from the Home Screen | Signed in at least once (G-1) |

X1 is the best first one: it repeats daily and supports G-4. One experiment per person at a time. If X1 runs, X2 and X3 use other days.

### Rules

1. Written before the start: question, versions, unit, main measure, one "must not get worse" measure, number of people, end date. After the start only stopping is possible.
2. The server chooses the version from `hash(experiment id, person or room)`, so all devices of a person agree and the canary has no influence.
3. A person counts only after the difference could be seen (exposure).
4. No decision from early numbers. The result page shows counts and the difference with its 95% range. Below the planned number it says "Not enough data" and names no winner.
5. It stops at once on harm, a Sev 1 or 2, or an OC request. Everybody then gets version A.
6. Privacy: only actions the app already stores, no new tracking, no health or committee comparison, results only as totals and never for groups under 10 people. The privacy page says that small comparisons happen.
7. Owner: OC Dele approves the question, Tech runs it. No experiment without a named owner.

## 8. Flags

| Property | Rule |
| --- | --- |
| Levels | `off`, `oc`, `groups` (chosen rooms, tribes, tracks), `on` |
| Source | Known names and safe defaults are in code; the database holds only changes |
| Speed | Phones follow at the next refresh, 45 seconds at most when open and online |
| Offline | The last known value stays |
| Server | The API checks the flag too; hiding a button is not enough |
| Record | Who, when, before, after, reason |
| Core functions | Agenda, pass, scan, messages and help have no flag |
| End | Every flag has a date to be removed |

First flags: `weave`, `hello`, `live`, `lanterns`, `feedback`, `merch`.

## 9. Calendar

| Time (Vietnam) | Allowed |
| --- | --- |
| Until 19 Jan | Any day, `LOW_TRAFFIC=probe` |
| 20 to 24 Jan | Outside 08:00 to 22:00, `LOW_TRAFFIC=hold` |
| From 25 Jan (code freeze G9) to 31 Jan | Only Sev 1 with a written reason, best 23:00 to 05:00. Prefer closing a flag to releasing code |
| Each evening, 27 to 30 Jan | Look at errors, speed and open incidents; no routine release |

The workflow enforces the freeze; an exception needs `freeze_reason`.

## 10. When something is wrong

1. One function fails: close its flag (seconds).
2. The new build fails: `abort` or `rollback` (seconds).
3. The server fails: paper lists, scanners continue offline, restore within 30 minutes (NFR-05).
4. Data is wrong: stop the import or sync, correct through the console, restore only as the last step.

Drills before 26 January: a bad build goes back by itself; rollback by hand; restore of a backup into an empty database; scanners offline during a release.

## 11. Decisions needed [O]

| ID | Decision | Default |
| --- | --- | --- |
| L1 | Who approves production besides Tech | Owner |
| L2 | Run X1 | No, until OC Dele names an owner |
| L3 | Protect `main` (pull request and green checks required) | Recommended; repository owner must switch it on |

## Sources

Google SRE Workbook, [Canarying Releases](https://sre.google/workbook/canarying-releases/): one canary at a time, a representative size and time, same-time comparison. web.dev, [PWA update](https://web.dev/learn/pwa/update). WebKit, [Web Push for Web Apps on iOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). Meta, [Testing products with strong network effects](https://medium.com/@AnalyticsAtMeta/how-meta-tests-products-with-strong-network-effects-96003a056c2c): people influence each other, so groups are used. The numbers in sections 4 and 7 are our own calculation (binomial and two-proportion test).
