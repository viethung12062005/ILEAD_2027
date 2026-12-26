# ILEAD 2027 onsite app: specification index

Status: version for trial, 2026-12-25. Everything runs locally; nothing is deployed. How to run it: [app/README.md](../../app/README.md).

| Document | Answers |
| --- | --- |
| [BUSINESS_ANALYSIS.md](BUSINESS_ANALYSIS.md) | Why, for whom, how the conference runs, which rules the app must obey |
| [SCOPE.md](SCOPE.md) | What is in and out for each OC team, who owns each fact, gaps, order of work |
| [OPERATIONS.md](OPERATIONS.md) | How the OC runs the event with the app and console |
| [INFORMATION_NEEDS.md](INFORMATION_NEEDS.md) | What a delegate needs to know, and when |
| [DESIGN.md](DESIGN.md), [ARCHITECTURE.md](ARCHITECTURE.md) | Screens and tokens; technical structure |
| [RELEASE.md](RELEASE.md) | How a change reaches people: tests, canary, experiments, freeze, way back |
| [CHAT_AND_ASSISTANT.md](CHAT_AND_ASSISTANT.md) | What delegates ask, how the chat works and why, and when an assistant may open |
| [TASKS.md](TASKS.md) | What is built, what is open, and who has to act |
| [REQUIREMENTS.md](REQUIREMENTS.md) | What the app must do, for whom, and how each item is accepted |

Labels used everywhere:
- **[S]** sourced: stated in a project document, the backend code or the IGNITE test app.
- **[P]** proposed: our recommendation, not yet approved by the owner.
- **[O]** open: a decision or fact is missing (section "Open decisions").

## Delivery gates

Conference: 27 to 31 January 2027. The OD content map puts the toolkit launch around 20 January [S]. Work backwards from that date. Dates below are [P]; they are set by approvals, data readiness and tests with real people.

| Gate | Date | Exit condition | Owner |
| --- | --- | --- | --- |
| G1 Specification | 26 Dec | Scope and decisions D1 to D10 answered or explicitly deferred | Owner, OC Dele |
| G2 Flows and wireframes | 29 Dec | User flow, screen list and wireframes approved screen by screen | Owner |
| G3 Visual design | 2 Jan | Mobile screens and OC console approved against the ILEAD brand | Owner |
| G4 Core build on staging | 13 Jan | All Must items pass automated tests with synthetic people | Tech |
| G5 User test | 14 to 17 Jan | At least 15 people (full, half, IDG, faci, OC scanner) finish the test script on their own iPhone or Android; no open Sev 1 or 2 | Tech, OC Dele |
| G6 Data freeze v1 | 18 Jan | Room, bus, tribe, track and agenda imported with zero blocking errors | OC Dele, AM, CXP |
| G7 Launch | 20 Jan | Invitations sent in waves: OC, then one LC, then everybody | OC Dele |
| G8 Venue rehearsal | 26 Jan (Day 0) | Check-in, breakfast and offline drills run on the real network | OC, Tech |
| G9 Code freeze | 25 Jan | Only Sev 1 fixes afterwards; content changes stay possible | Tech |
| G10 Closure | 14 Feb | Report, data deletion, transition notes | Owner |

If G4 slips, Should and Later items are dropped first. Must items are never traded for them.

## Open decisions

Defaults apply if there is no answer by the gate.

| ID | Decision | Default [P] | Needed from | Gate |
| --- | --- | --- | --- | --- |
| D1 | Is the app the official source, and who publishes agenda changes? | Yes. AM owns agenda content, one OC Dele publisher per shift | Owner, AM, OC Dele | G1 |
| D2 | OCIP access. An earlier decision keeps OCIP out of the backend and admin. | OCIP uses the app as a delegate. OC shares the missing-people list with them. No LC view | Owner | G1 |
| D3 | What people see about each other | Name and LC of the same room, bus and tribe. Phone numbers only for support contacts who agreed | Owner, OC Dele | G1 |
| D4 | Breakfast: who orders, menu, vendor cutoff, minimum order, unclaimed meals | Closes at 12:00 the day before, configurable per day | Venue, OC Logistics | G2 |
| D5 | Venue Wi-Fi, 4G strength per area and power at the gates | Assume unreliable; core reading and scanning work offline | Venue | G2 |
| D6 | Sign-in method | One-time code by e-mail, plus an OC-issued activation code | Owner | G2 |
| D7 | Celebration Night guests: meals, breakfast, arrival window, on-the-spot payment | Entry only; no breakfast, no room | OC F&L, OC Event | G2 |
| D8 | Which expansion modules ship at launch | Tier 1 only; Tier 2 behind switches | Owner | G1 |
| D9 | Are late, absent and lost-key consequences applied, and by whom? | App records facts only, never fines | OC Dele, OC F&L | G2 |
| D10 | Retention of attendance, health notes, photos and messages | Health notes 7 days, other personal data 30 days after the event (photos: deleted on 2 March 2027) | Owner | G2 |

## Decisions made

| ID | Decision | Date |
| --- | --- | --- |
| A1 | The app backend is a separate service with its own deployment. It shares the PostgreSQL database with the website backend, owns its own schema, and can only read registration data. | 2026-12-24, owner |
| A4 | The app and Google Sheets run side by side during the whole event, with a two-way sync. No cutover. | 2026-12-24, owner |
| A5 | Merchandise opens on the website without rounds; megalive voucher campaigns are built. All Plus features are built too. | 2026-12-24, owner |
| A3 | Merchandise handover and onsite sales are managed in the app. Website orders stay in the website. | 2026-12-24, owner |
| A2 | Same repository. All app code lives in `app/` (`web`, `api`, `shared`). | 2026-12-24, owner |

## Source conflicts to resolve

| ID | Conflict | Effect |
| --- | --- | --- |
| C1 | MISS is 19:00 to 21:30 in the event plan; the agenda starts night activities at 19:45, after dinner at 18:45 | Reminder times and dinner |
| C2 | ABDC and Culture Night share the evening of Day 3; the journey research advises against a crowded night | Rehearsal, dress code, energy |
| C3 | Hall opens 8:00 on Day 2 and 8:30 on Days 3 and 4 | Check-in windows must be set per day |
| C4 | Round 2 and Extra Round dates differ between `PLAN.md` (23 to 27 Dec, 9 to 10 Jan) and `RESEARCH.md` (25 to 29 Dec, 1 to 5 Jan) | When the final participant list exists |
| C5 | The agenda draft carries a July date on Day 5 and mentions Hanoi | Import must validate dates and places |
| C6 | Agenda tracks (6), commission tracks (13) and registration functions are three different lists | A mapping is needed before anybody can see a personal agenda |
| C7 | WLL, ABDC and night-activity tabs are still empty | Those flows are specified from IGNITE practice only |

## Limits of the evidence

- IGNITE app usage was never measured (its tracking sheet is empty), so there is no adoption baseline.
- The IGNITE test app was viewed as a facilitator. The OC scanner, real push and offline behaviour were not observed.
- Some IGNITE and earlier ILEAD workspaces were readable only in part.
- Few regular delegates were interviewed (about three). The 164-answer survey is about expectations, not app use.
