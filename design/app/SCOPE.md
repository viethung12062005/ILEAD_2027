# Scope: what the system does for the ILEAD 2027 OC, and what it does not

Status: draft 3, 2026-12-24, with the owner's decisions, after a cross-review from three views (OC duty manager, people served, product owner). Where [OPERATIONS.md](OPERATIONS.md) or [REQUIREMENTS.md](REQUIREMENTS.md) differ, this document wins.

This repository is public. Internal duties, past incidents and venue terms are kept outside it.

## 1. Goal

The goal is not to digitise the OC. It is to make a few shared facts correct and visible to everybody at the same moment, with as little typing as possible. OC members work standing up and look at their phones rarely [P].

## 2. The test for every OC function

1. Is it **live** during the five days, and wrong if it is ten minutes old?
2. Do **delegates or two or more teams** depend on it?
3. Is there **one named role** that will operate it at that moment?
4. Is there a **fallback** when phone, network or person fails?
5. If a sheet or chat already does it well, does moving it remove work?

Any "no" keeps the function out, or behind a switch.

| Group | Meaning |
| --- | --- |
| **Core** | The app does not launch without it |
| **Plus** | Built in the trial version after the core, behind a switch. It never delays the launch |
| **Out** | Not built. It stays where it is today |

## 3. App and Sheets run side by side

Owner's decision, 2026-12-24: the OC keeps working in Google Sheets during the whole event, in parallel with the app. There is no cutover. The sync must therefore make two places behave like one.

| Kind of tab | Tabs | Direction |
| --- | --- | --- |
| **Shared** | Rooms, buses, tribes, tracks, roster, agenda, menus, merchandise stock count | Both ways, per cell |
| **Live** | Arrival, attendance, breakfast, keys, help, incidents, merchandise handover and sales | App to Sheet only; the tab is protected and says so |
| **Website** | Registration, payment, website merchandise orders | Existing website sync; unchanged |
| **Own** | Budget, tax, contracts, vendors, content, planning | Never touched by the app |

Rules for shared tabs:

1. Each row has a stable ID in a protected column. A name is never the key.
2. The app remembers the last value that both sides agreed on. If only one side changed, that change wins and is copied to the other side.
3. If both sides changed the same cell, nothing is overwritten. The app keeps showing its value, the row goes to "Needs attention" with both values, and a person chooses.
4. An invalid value (unknown person, full room, end before start) is not applied. The reason is written in a status column next to the row.
5. A deleted row is never a deletion in the app. It becomes a question in the console.
6. More than 20 changed people in one sync waits for a confirmation, because this is usually a sort or paste mistake.
7. Agenda changes from the Sheet arrive as a draft. Delegates are notified only by "Publish" in the app or console.
8. Sync runs every minute [P] and on demand. The console and the Sheet show the last successful sync. If Google is unreachable, the app continues and catches up.
9. The Sheet holds names and committees. It never holds sign-in codes, QR values, health notes or feedback with names.

## 4. Decisions

### 4.1 Delegation

| Function | Group | Operator | Rule or fallback |
| --- | --- | --- | --- |
| Person list from registrations with a sync report; people added by hand | Core | Data lead | |
| E-mail correction or substitution, chosen explicitly | Core | Data lead | The app never guesses |
| Sign-in code, activation code, replace QR, withdraw | Core | Desk | |
| Search and one-page profile | Core | All OC | |
| **Arrive**: pass, welcome kit, luggage tag | Core | Desk | Does not depend on the room. Fallback: printed list by bus |
| **Key**: handed to the room leader, by floor, in a later time slot | Core | Desk | |
| **Check-out by floor**: key back, luggage, left | Core | Desk | Needed on Day 3 and Day 5. "Left" ends presence |
| Second-half arrivals: expected time, committee, arrived; card with desk contact, meal, luggage and entrance | Core | Desk | The desk stays open until the last expected person is marked |
| Attendance at arrival, two hall openings and evening entry | Core | Scanner | |
| Attendance per track: one typed number | Plus | Room host | |
| Missing list by committee, copied without contact data | Core | Delegation | OCIP receive it in chat and have no access (D2) |
| Presence: "away" and "left" only | Core | Desk | Set by arrival, check-out and incidents; only exceptions are typed |
| Manual check-in and undo, both with a reason | Core | Scanner | |
| Person not on the list: record the name, let in, follow up | Core | Scanner | Not at the evening gate, see 4.3 |
| Exception per person for a night or a meal, with a reason | Core | Data lead | For manual people and corrections that must not change the price |
| Breakfast order, reminder, cutoff, totals, pickup, late change | Core once a supplier is confirmed (D4) | Logistics | Separate cutoff for people still travelling. If off: a fixed card with where, when and diet |
| Lunch and dinner ordering | Out | | Headcount only |
| International guests: buddy and backup, arrival card, address in Vietnamese, WhatsApp link by consent | Core | Guest lead | |
| Departure flight and return bus, flagged to the bus leader | Core | Guest lead | |
| "Copy for WhatsApp" and "Copy for Messenger" on every message, with a link to the exact screen | Core | Publisher | |
| Visa, passport and insurance files | Out | | Sensitive |
| Daily pulse, up to three questions; response by committee | Core | Delegation | The long external form is sent once, on Day 5, without repeated questions |
| "You said, we did", one line a day | Plus | Delegation | |
| Lost and found | Core as a help category | Desk | No catalogue |
| OCIP recruitment, tasks and evaluation | Out | | |

### 4.2 Finance, legality, logistics

| Function | Group | Operator | Rule or fallback |
| --- | --- | --- | --- |
| Room: people, leader, ready or not, "next update at", luggage place | Core | Logistics | |
| Room check on Day 1: "Fine" or "Problem", with photo | Core | Room leader | No answer is shown as "not checked" |
| Meal numbers by meal and diet | Core | Logistics | Suggested by the app, confirmed by a person before it is sent |
| Equipment loan | Out | | One desk, one paper form |
| Merchandise cash closing | Core | Finance | Section 4.9 |
| Purchasing, other stock, budget, reimbursement, tax, registration fees | Out | | Merchandise is the only money recorded in the app |

### 4.3 Event

| Function | Group | Operator | Rule or fallback |
| --- | --- | --- | --- |
| Evening entry including one-night guests | Core | **Delegation** scans, Finance decides payment cases | Only the named door lead can admit an unlisted person |
| One-page view for one-night guests, also by e-mail: pass, entrance, dress, end, re-entry, transport | Core | Event writes | |
| School visit: tribe, bus, place, count | Core | Transport lead | Same function as every bus |
| Dress code, what to bring, call times for performers | Core | Agenda manager | Part of the agenda |
| Vote: one ballot with several categories, closing time, results by OC action | Plus, **first in line** | Event | Fallback: the existing form. Decide two days before the first vote |
| Questions to the stage, lanterns, stage view | Plus | Event | Off until a moderator is named |
| Judge scoring, props, lighting cues, booth passport | Out | | |

### 4.4 Sales and transport

| Function | Group | Operator | Rule or fallback |
| --- | --- | --- | --- |
| Buses: time, place, plate, leader, people, state, count | Core | Transport lead and leaders | The leader reports at departure time; the transport lead decides whether to leave |
| Bulk move; bus cancelled | Core | Transport lead | |
| Vendor told about a change | Core | Publisher | A shift that touches a meal or bus shows the call button and asks "Vendor told" or "Could not reach" **before** publishing |
| Vendors, contracts, partner benefits | Out | | |

### 4.5 Promotion

| Function | Group | Operator | Rule or fallback |
| --- | --- | --- | --- |
| Album link per day | Plus | Promotion | An https link pasted by the OC; delegates see it under Moments, Albums |
| Merchandise: stock, handover, onsite sale, closing | Core, **ready by the rehearsal** and not by the launch | Merch desk | Section 4.9. Owner's decision, 2026-12-24 |
| Moments: photos shared by everybody | Plus | Everybody | Owner's decision, 2026-12-25: visible to all signed-in people at once, no review before or after. The OC deletes a photo when a person in it asks |
| File storage, content calendar | Out | | |

### 4.6 Agenda, content, facilitators

| Function | Group | Operator | Rule or fallback |
| --- | --- | --- | --- |
| Import, edit, difference before publishing, publish, roll back | Core | Agenda manager | |
| Shift with its effect on overlaps, meals, buses and the hall closing time | Core | Agenda manager | |
| Facilitator view: my sessions, room, people expected, brief, "Problem in my session" | Core | OC Content | |
| Session brief in two lines | Core | OC Content | |
| Session material ready or not | Core | OC Content | |
| Slides, session design, certificates | Out | | |

### 4.7 Control

| Function | Group | Operator | Rule or fallback |
| --- | --- | --- | --- |
| **My shift**: station, role, backup, next, reminder 10 minutes before | Core | Every OC member | From the HR map import. Fallback: printed roster |
| Roster by time and station, with empty positions and the night cover | Core | OCP | |
| Important change with "Seen", for the OC members and facilitators concerned | Core | Publisher | One button. The list shows whom to call |
| Needs-attention list | Core | OCP | Only items that somebody can act on |
| Incident log, including missing person and shift notes | Core | OCP, safety | |
| Run sheet with ticks for every task | Plus | Team leads | Unticked tasks would raise false alarms |
| Help queue | Core | On duty | Section 5 |
| Messages: committee, person, group, exclusions, preview, schedule, read count | Core | Publisher | |
| Urgent safety template | Core | OCP or conference manager, without the publisher | Confirmed once more on screen |
| Duties, switches, contacts, audit, print, unsent scans per device, failed jobs, last backup | Core | Tech | |
| Export and deletion of personal data | Core, by 14 February | Tech, owner | |
| OC evaluation, meeting notes, OC chat | Out | | |

### 4.8 The delegate's own experience

| Function | Group | Limit |
| --- | --- | --- |
| Today, agenda, pass, room, bus, tribe, maps, offline use, installation guide | Core | |
| Tomorrow card each evening: first place, clothes, meal, bus | Core | |
| My Weave, the changing sky, private notes | Plus | Private: "Nobody reads this". Never shown on stage; deleted on the stated date |
| Say hello | Plus | Short-lived code, name and committee only, no free text, "Remove" for either side |
| Moments: take a photo, a few words, three reactions, a picture of each own day | Plus | 20 photos in 24 hours for each person; no comments; no notification for each new photo; deleted on 2 March 2027 |
| Chat of my room and of my tribe | Plus | Owner's decision, 2026-12-25: text only, visible at once, no review. The writer deletes their own; the OC sees or removes one message only when a member shows it. Free messages between two people come later. Deleted on 2 March 2027 |
| Notes to other people | Out | Needs a moderator |

The Plus items stay in the trial version because the owner asked for an app with character. They are built after the core works.

### 4.9 Merchandise

Orders made before the event are handed out onsite, and more is sold onsite. Both use the same stock, so they are managed in one place. The website keeps its orders; the app reads the paid ones and never changes them.

Before the event all orders come from the website shop, which opens soon and stays open without order rounds. Orders collected in another way are entered by import, so that one list is complete.

**Megalive vouchers.** During a live stream delegates race for merchandise vouchers that are valid for a short time. This belongs to the website, because orders and payments are there.

- A campaign has a start, an end, a discount (amount or percentage with a cap), an optional minimum, a number of vouchers, and the products it applies to. Values are entered in the website admin, never in this repository.
- "Get voucher" opens at the start by server time. One voucher per signed-in person and campaign. The last one cannot be given twice.
- A voucher is held by the person and cannot be passed on. It has its own expiry; the page shows a countdown.
- It is used when the order is created, and returns to the person if the order expires unpaid while the voucher is still valid.
- One voucher per order; not combined with another promotion. The price is always calculated by the server.
- The admin can start, stop and extend a campaign and sees taken, used and expired vouchers.
- The claim must hold several hundred people pressing within a few seconds.

| Function | Group | Operator | Rule |
| --- | --- | --- | --- |
| Import of orders made outside the website | Core | Merch manager | An unpaid order is shown but cannot be handed over |
| Voucher campaigns and the website shop | Core, **website, first in time** | Promotion | See above |
| Stock count per product and size at the start | Core | Merch manager | Every later change is a movement with a person, time and reason |
| Available = in stock − still owed to paid orders | Core | | Items owed to an order can never be sold by mistake |
| **Hand over**: scan the pass, see the paid items, tick what is given | Core | Merch desk | Partly handed over is possible. A second handover is refused and shows the first one. An order that matches nobody is found by code or name |
| Hand over for a committee: a list, one named receiver | Core | Merch desk | The receiver gives the items to the members; needs no account |
| Collect for a friend | Core | Merch desk | The name of the receiver is recorded |
| **Sell**: choose items, total, cash or bank transfer by QR | Core | Merch desk | Three taps for one item. The buyer's pass is optional. Prices come from the website catalogue at run time, never from this repository |
| Transfer states: shown by the buyer, confirmed by Finance | Core | Merch desk, Finance | The desk does not wait for Finance. Unconfirmed transfers stay on a list |
| Undo, return, size exchange, damaged item, with a reason | Core | Merch manager | Nothing is deleted |
| **Close the shift**: expected cash, counted cash, difference, reason | Core | Merch manager, then Finance | One person hands over, another confirms |
| Report: sold by product and day, by payment method, before the event and onsite, not collected; export | Core | Merch manager, Finance | |
| Delegate view "My merch": ready, collected, desk place and hours; reminder on Day 4 for what is not collected | Core | | |
| Catalogue in the app with "sold out" | Core | | |
| Order ahead in the app, collect at the desk | Plus | Merch desk | Shortens the queue in the breaks |

Limits:

- An unpaid website order has no reserved stock. At the desk it becomes a new sale.
- Selling and handing over need a connection, because two desks share one stock. Without it: a numbered paper list, entered later and marked "entered later".
- A bundle or promotion must be mapped to its items before the stock count.
- Refunds of website orders stay with Finance and the website admin.

### 4.10 Without a phone

These are decisions about people and printing, not software: the pass QR is printed on the name card; the desk shows bus times and agenda changes on paper; room lists stay at the desk; there is a charging point.

## 5. Help requests

The first receiver is whoever the roster shows on duty for that station, otherwise the desk. It is never a fixed person.

| Category | First | Then |
| --- | --- | --- |
| Health and safety, including allergic reactions | **"Call now" rings a staffed number.** Safety, OCP and conference manager are notified together | |
| Room | Desk, or the night contact | Sales, for the venue |
| Food and diet | Desk; guest lead for international guests | Sales, after 5 minutes during a meal |
| Bus and luggage | Transport lead | Sales |
| Problem in my session | OC Content | Agenda manager |
| Lost item | Desk | |
| Payment | Finance | OCP |
| Evening programme | Event | OCP |
| App or sign-in | Desk gives an activation code | Tech |
| Report about a person | Safety | OCP |

The queue shows the waiting time. Automatic escalation by timer is Plus.

## 6. People the system needs

| Role | Needed | Note |
| --- | --- | --- |
| Publisher | 1 per shift, 1 backup | Without one, the app cannot be the official source |
| Data lead | 1 | |
| Transport lead | 1, 1 backup | |
| Desk, normal hours | 1 | |
| Desk, arrival on Day 1 and check-out on Day 5 | 2 or more | |
| Desk on Day 3, 11:00 to 20:30 | 2 and a relief | Not on duty for Culture Night |
| Scanners | 2 per gate | Number to be tested in the trial [P] |
| Merch manager | 1, 1 supporter in breaks | Not a person who also runs the stage |
| Finance, closing the merch cash | 1 | Once a day |
| Evening door lead | 1 | Not from the show team |
| Night cover | 1, with an English speaker reachable | Health, rooms, international guests |
| Tech | 1, 1 backup | |

Test the roster at Day 3, 19:00 to 20:30 first: second-half arrivals and Culture Night happen together.

## 7. Review of what exists

**Kept.** The website admin covers registration, payment, substitution, merchandise orders, mail and reports; none of it is repeated. The app service has sign-in, personal agenda, breakfast, offline scanning, attendance, publishing with rollback, messages, help, tasks, group import and live moments.

**Gaps.**

| # | Gap or fault | Step |
| --- | --- | --- |
| E1 | A malformed address stops the service; one bad scan blocks a batch; OC sign-in shares the website's limit for one address | 1 |
| E2 | Sync can undo a manual withdrawal and guesses between correction and substitution | 1 |
| E3 | Import replaces all groups of one kind for a person, so the return bus removes the outbound bus | 1 |
| E4 | Notices about a change reach people who do not attend | 1 |
| E5 | **An OC login is not a person**: no roster, "Seen" or push is possible. Only two duties exist | 1 |
| E6 | No mail delivery, deployment, scheduler or restore test. Production needs view migration 038 | 1 |
| E7 | No routes for agenda import, manual people, withdraw, replace QR, exceptions, menus, contacts, switches, print, export, deletion | 2 |
| E8 | No capacity check for rooms and buses, or for two beds in one night | 2 |
| E9 | No presence, undo, unlisted person, arrival, key or check-out | 2 |
| E10 | No bus state, leader count, room check | 2 |
| E11 | No roster, "Seen" or incident log | 2 |
| E12 | Agenda edit has a version, but no difference, warning or notice | 2 |
| E13 | Messages cannot target a committee or person, exclude, or be scheduled; quiet hours are not enforced | 2 |
| E14 | Help cannot be taken, reopened or routed | 2 |
| E15 | Votes have no closing time, and starting one closes the others | 7 |
| E16 | No merchandise in the app: needs a read-only view of paid website orders, import of other orders, stock movements, handover, sales, closing, and two duties (`merch`, `finance`) | 6 |
| E17 | The website shop page is closed and there are no voucher campaigns | Own track |
| E18 | No two-way Sheet sync for app data | 2 |
| E19 | No delegate, OC or console screens | 3 to 5 |

**Must requirements that change.**

| Requirement | Change |
| --- | --- |
| FR-033, FR-038 | Lateness and missing people for hall openings, buses and evenings. Tracks have a count only |
| FR-060 | At most three questions instead of four |
| FR-077 | Applies to the Plus group |
| FR-081 (S) | Two states instead of four |
| FR-091 (S) | First of the Plus group |

All other Must requirements stay Core.

State on 2026-12-25: E1 to E19 are built and tested locally. What is left is in [TASKS.md](TASKS.md).

## 8. Order of work

1. Foundation: E1 to E6, staging and mail, with tests.
2. Data and OC service: E7 to E14.
3. Delegate screens and My shift.
4. OC phone: scan, desk, bus leader, help. **First trial with real phones.**
5. Console: people, import, agenda, messages, attention list, print. Load test and offline drill.
6. Merchandise: stock and handover first, then sales and closing. Done by the rehearsal.
7. Plus group, in this order: vote, My Weave and Say hello, "You said, we did", stage questions.
8. Second trial, data check, launch. Launch does not wait for steps 6 and 7.

Own track, in parallel: website shop and voucher campaigns, because sales open before the app.

The console imports are used through scripts until step 5, so that steps 3 and 4 have real data.

## 9. Decisions

Made by the owner on 2026-12-24: app and Sheets run side by side (section 3); merchandise is sold on the website without rounds and opens soon; merchandise vouchers for the megalive (section 4.9); the Plus group is built as well, after the core.

Still needed:

| # | Decision | Recommendation | From |
| --- | --- | --- | --- |
| S2 | Names for publisher, data lead, transport lead, door lead, night cover | Fill in by 5 January | OCP |
| S3 | Breakfast supplier, menu, cutoffs | Confirm by 5 January, else the module stays off | Finance, Sales |
| S4 | Date on which numbers for the venue are frozen | 18 January; names may still change | Delegation |
| S5 | Hall closing time and room access on Day 1 | Confirm in writing | Sales, agenda manager |
| S6 | HR map filled in | 10 January | OCP |
| S7 | QR printed on the name card | Yes; print after the data check, with spare blank cards | Delegation, Promotion |
| S9 | Merch manager, person who closes the cash, bank account for transfers, onsite price list, start and end of sale | Names by 10 January, prices before the stock count | OCP, Promotion, Finance |
