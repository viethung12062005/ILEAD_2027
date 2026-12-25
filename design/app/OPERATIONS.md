# Operations plan: how the OC runs ILEAD 2027 with the app

Status: built for trial, 2026-12-25. Revised by [SCOPE.md](SCOPE.md), which wins where they differ (M2 is Plus; M3 is part of M23; M10 has two states; M14 uses typed counts for tracks; M24 is Plus; M28 is in scope; check-out, My shift, "Seen", arrivals and the facilitator view are new). The delegate app is only as good as the data and decisions behind it, so this plan comes before the phone screens.

## 1. Surfaces

| Surface | Device | Purpose | Not for |
| --- | --- | --- | --- |
| Delegate app | Phone | Know, do, connect | Any OC data |
| OC mode `/oc` in the same app | Phone, standing, one hand | Act on the spot: scan, count, tick, answer, report | Bulk edits |
| Console `/oc` on a wide screen | Laptop at the control desk | See everything, plan, import, publish, print | Working at a gate |
| Stage view `/oc/wall/<id>` | Projector | Poll results, chosen question, lanterns | Personal data of any kind |
| Website admin (exists) | Laptop | Registration, payment, substitution, refunds | Onsite work |

The website admin stays the only source for who is registered and paid. The app never writes there.

## 2. Who works with it

Duties are given per person and can be combined. A website `owner` account has all of them; a `dele` account has all except `admin`.

| Duty | Typical person | Can do |
| --- | --- | --- |
| scan | Gate and meal volunteers | Scan, manual check-in with a reason, see the attendance of a checkpoint, tick run sheet tasks |
| people | OC Dele | Find a person, see their profile, issue an activation code, add facilitators and guests, change groups, import lists |
| logistics | OC Logistics | Rooms, keys, buses, meals and menus |
| agenda | Agenda Manager | Edit, shift, publish, roll back |
| messages | OC Dele, Comms | Send and schedule messages, answer help requests |
| stage | OC Event | Polls, questions, lanterns, stage view |
| care | Named first-aid and safety people | Incidents, health notes (D10) |
| merch | Merch desk, merch manager | Hand over, sell, count stock, close the shift |
| finance | OC Finance | Confirm transfers and closed shifts, stock value |
| admin | Owner, Tech | Duties, module switches, audit, contacts, sync |

Leaders (bus, room, tribe) are delegates with one extra view of their own group. They have no OC duty.

## 3. Management functions

MVP = in the version for trial. Next = planned task, not in the MVP.

| # | Area | Function | Phone | Console | MVP |
| --- | --- | --- | --- | --- | --- |
| M1 | Control | Now board: current sessions, arrivals, open help, overdue tasks, unready rooms, late buses, in one "Needs attention" list | Yes | Yes | Yes |
| M2 | Control | Run sheet: tasks with team, owner, place, due time, done | Tick | Edit | Yes |
| M3 | Control | Shift handover note, read by the next shift | Yes | Yes | Yes |
| M4 | People | Search by name, committee, room; profile with groups, state, check-ins, meals, requests | Yes | Yes | Yes |
| M5 | People | Sync from registration, with a result report and a paid-undone warning (BR-03) | | Yes | Yes |
| M6 | People | Add a facilitator, OC member or guest without a registration | | Yes | Yes |
| M7 | People | Activation code; replace a leaked QR; withdraw | Yes | Yes | Yes |
| M8 | People | Import rooms, buses, tribes, tracks with preview and errors per row | | Yes | Yes |
| M9 | People | Package exception per person with a reason (BR-05) | | Yes | Yes |
| M10 | Stay | Room state: occupied, leaving, cleaning, ready. Second-half people see it | Yes | Yes | Yes |
| M11 | Stay | Key: issued to, returned, missing | Yes | Yes | Yes |
| M12 | Transport | Trip: time, place, plate, state (waiting, boarding, left, arrived) | Yes | Yes | Yes |
| M13 | Transport | Head count by the bus leader: aboard, missing, "complete" | Leader | See | Yes |
| M14 | Gates | Checkpoints: arrival, session, bus, breakfast, evening | Scan | See | Yes |
| M15 | Gates | Attendance: on time, late, excused, missing by committee; export without contact data | Yes | Yes | Yes |
| M16 | Gates | Undo a wrong check-in with a reason; review two-phone conflicts | Yes | Yes | Yes |
| M17 | Meals | Menu, opening and cutoff per day; totals by meal and diet | | Yes | Yes |
| M18 | Meals | Remind people who have not answered; change an order after cutoff with a reason | | Yes | Yes |
| M19 | Agenda | Add, edit, shift with affected people and overlaps, publish, roll back | Shift | All | Yes |
| M20 | Messages | Audience with preview count, urgent flag, templates, history, how many have read it | Yes | Yes | Yes |
| M21 | Messages | Schedule and cancel; quiet hours | | Yes | Yes |
| M22 | Help | Queue by category, take, answer, reopen; waiting time | Yes | Yes | Yes |
| M23 | Care | Incident log: what, where, who handles it, severity, closed | Yes | Yes | Yes |
| M24 | Stage | Poll, questions with moderation, lanterns; stage view | Start, stop | All | Yes |
| M25 | Feedback | Response rate, scores, comments without names, "You said, we did" | | Yes | Yes |
| M26 | System | Duties, module switches, contacts, audit log | | Yes | Yes |
| M27 | System | Paper backup: print rooms, buses, attendance, meals | | Yes | Yes |
| M28 | After | Export for the report, then delete personal data (D10) | | Yes | Yes |
| M34 | Photos | Album link of each day; delete a shared photo when a person in it asks (duty messages, care or admin) | Yes | Yes | Yes |
| M35 | Chat | Read and remove one message that a member showed to the OC (in Help requests, duty care). The app has no screen where the OC can read a chat; the switch `chat` turns it off for everybody | Yes | Yes | Yes |
| M29 | Merchandise | Hand over by pass, name or committee; sell; undo, exchange, damaged | Yes | Yes | Yes |
| M30 | Merchandise | Stock, count, bundles, close the shift, transfers for Finance | Yes | Yes | Yes |
| M31 | Team | Roster with "Seen"; My shift for each OC member | Yes | Yes | Yes |
| M32 | System | Google Sheets: last exchange, exchange now, decisions where both sides changed | | Yes | Yes |
| M33 | System | Functions on and off, trials of two versions | | Yes | Yes |

## 4. A day in operation (Day 2 as the example)

| Time | OC action | Surface | What the delegate sees |
| --- | --- | --- | --- |
| 05:45 | Shift reads the handover note and the run sheet | OC mode | |
| 06:15 | Breakfast pickup by scan, offline if needed | OC mode | "Collected" |
| 08:00 | Hall opens; two scanners | OC mode | Today: "Now, Plenary hall" |
| 08:35 | Missing list by committee is shared | Console | |
| 10:20 | Session runs late: shift the rest of the morning by 15 minutes | Console | New time, old time struck through, one message |
| 11:30 | Questions to the stage | Console, stage view | Asks and supports questions |
| 11:45 | Remind people without a breakfast order | Console | Message with a direct link |
| 12:00 | Cutoff; totals to the kitchen | Console | Form closed |
| 13:15 | Buses to schools: leaders count | Leader view | "Bus 2, boarding" |
| 15:40 | One person is missing at the return bus | Leader view, console | OC calls through the committee |
| 20:15 | Commission rooms: places differ per person | | Own place first |
| 22:00 | Feedback opens; shift handover note | Both | Three questions |

## 5. Alerts on the now board

| Alert | Rule |
| --- | --- |
| Help request waiting | Open for more than 15 minutes; health category at once |
| Task overdue | Due time passed and not done |
| Gate | Session started and more than 10% of expected people missing |
| Bus | Departure time passed and state is not "left" |
| Room | Second-half arrival within 2 hours and room not ready |
| Conflict | Two pickups for one breakfast |
| Incident | Any open incident of high severity |

## 6. Fallback without network or power

1. Scanners work from the downloaded list and send later.
2. Printed lists are made at 22:00 for the next day.
3. A wrong time published: roll back, then one correcting message.
4. App down: committee group chats, with the text prepared in the templates.

## 7. With Google Sheets

Both places stay in use. Edit where it is quicker; the other side follows within a minute.

| You want to | Do it in | Then |
| --- | --- | --- |
| Fill many rooms, buses, groups or shifts | Sheet | The app takes valid rows over; a row that is not valid says why in its status column |
| Change one person at a desk | App | The Sheet follows |
| Rework the agenda | Sheet or app | Changes from the Sheet wait under Agenda. Delegates see them only after "Publish" |
| See attendance, keys, breakfast, help, merchandise | Either | These tabs are written by the app; typing in them changes nothing |

When both sides changed the same cell, nothing is lost: "Google Sheets" in the console shows both values and a person chooses. When Google does not answer, the app goes on and catches up later.
