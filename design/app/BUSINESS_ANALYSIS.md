# Business analysis

Labels [S], [P], [O] and decision ids D1 to D10 are defined in [README.md](README.md).

## 1. Problem

Around 200 to 300 people live, eat, travel and learn together for five days at a venue most have never seen. At IGNITE, room, bus, tribe, agenda and forms were spread over sheets, posts and chats; people looked for their own name in long lists, changes reached them late, and organisers answered the same questions repeatedly [S]. The IGNITE app fixed the lookup, but agenda updates were late, Wi-Fi dependence slowed check-in and there was no live view for operators [S].

The pressure is higher for ILEAD: 66% of 164 survey respondents have never attended a physical national conference, most come from the South to the North in winter, and packages split people into different arrival days [S].

**Product statement [P]:** the app tells each person what is next, where, and what they need, and gives the OC one place to change it and see who is missing.

## 2. Goals and measures

Targets are [P]. "None" means IGNITE left no measurement, so ILEAD creates the first baseline.

| ID | Goal | Metric | Baseline | Target | Date |
| --- | --- | --- | --- | --- | --- |
| G-1 | Everybody can find their own information | Attendees signed in at least once | None | 95% | 26 Jan |
| G-1 | | "Where is my room, bus or track?" requests in the help desk | None | Under 20 per day | 27 to 31 Jan |
| G-2 | Changes reach people in time | Time from publish to visible on an open, online app | None | 60 s for 95% | 27 to 31 Jan |
| G-2 | | Changed sessions announced before their original start time | None | 100% | 27 to 31 Jan |
| G-3 | Operations run without paper lists | Median time per check-in scan | None | 5 s or less | 27 to 31 Jan |
| G-3 | | Registered breakfasts not collected | None | Under 5% | 28 to 31 Jan |
| G-4 | OC learns and reacts daily | Feedback response by day (IGNITE 2025: 91, 94, 55, 20, 0%) | See left | 85, 85, 70, 60, 50% | 27 to 31 Jan |
| G-5 | Learning becomes commitment | Attendees who write at least one personal commitment | None | 60% | 31 Jan |

Guardrails: zero disclosure of another person's phone, health or payment data; no more than 8 non-urgent notifications per person per day; app crash or blank screen under 0.5% of opens.

Non-goals: registration and payment (the website does this), replacing the group chats of the OC and of committees, native store apps, room or bus auto-assignment, public social network.

## 3. People and roles

| Role | Situation | Main needs | Source of the person |
| --- | --- | --- | --- |
| Full delegate | Days 1 to 5; includes Early Bird, OCIP price and each Combo 3 member | Next step, own room, bus, tribe, track, breakfast | Paid registration |
| First-half delegate | 27 to 29 Jan; bus to the venue included, return not included [S] | Room handover and leaving time on Day 3 | Paid registration |
| Second-half delegate | 29 to 31 Jan; return bus included, arrival not included [S] | Arrival instructions, room readiness, what was missed | Paid registration |
| IDG | International, travels alone or with a local | English, one contact person, allergies, SIM and Wi-Fi, visa and flight times | Paid IDG registration |
| Celebration Night guest | Evening of Day 4 only | Entry pass, dress code, arrival | Paid night package |
| Facilitator, chair, MC | Runs sessions | Own sessions, room, changes, materials | OC import |
| Room, bus or tribe leader | A delegate or OC member with an extra duty | Member list, headcount, key | Assignment |
| OC operator | Works a gate, desk or floor | Fast scan, clear verdict, who is missing | Existing OC list |
| OC publisher | AM or OC Dele on shift | Safe edits, preview, audience, history | Existing OC list |
| Tech support | On shift | Health, failed jobs, rollback, access recovery | Named people |

OCIP care for the delegates of their LC and report attendance 10 and 5 minutes before sessions [S]. They hold no app role under default D2.

One person can hold several roles. A role adds duties; it never hides the person's own delegate information [P].

## 4. Core concept: participant, not registration

Findings in the current backend [S]:
- A registration is one form. Combo 3 holds three people in one registration.
- The check-in token is created per registration when it is marked paid, so Combo 3 members do not have separate tokens.
- Facilitators, OC and invited guests have no registration.
- The fee policy allows substitution after payment, so the attending person can change.

Therefore the app needs its own **participant** (one per human being), linked to a registration and member position when there is one [P]. The registration system stays the source for identity, package and payment. The app is the source for assignments, attendance and everything onsite.

```
not eligible -> READY -> INVITED -> ACTIVE -> ARRIVED -> DEPARTED
                  \________\_________\________\-> WITHDRAWN
```

| State | Entered when |
| --- | --- |
| READY | Registration is `PAID` (for Combo 3: this member's payment is confirmed), or the OC imports the person |
| INVITED | Invitation sent |
| ACTIVE | First successful sign-in |
| ARRIVED | First arrival scan or manual check-in. Allowed from READY or INVITED too: a person without a phone must still get in |
| DEPARTED | Check-out completed or OC closes the stay |
| WITHDRAWN | Registration cancelled, or OC Dele withdraws the person; sessions and QR stop working |

## 5. Journey and business processes

Times come from the draft agenda and will change [S]; the app never hard-codes them.

### BP-1 Prepare (20 to 26 Jan)
1. OC imports people and assignments; the system reports errors before anything is visible.
2. Publisher reviews the difference and publishes. People are invited in waves.
3. The person signs in, adds the app to the Home Screen, checks their details, allows notifications, and reads the packing list.
4. Wrong details go to the help desk as a request; the app does not let people edit registration data.

Pain points covered: late or scattered information, broken links in the IGNITE launch mail (a correction mail was needed), first flight and winter packing concerns [S].

### BP-2 Travel and arrive (Day 1, "Threads of Us")
1. Bus card: gathering place, time, plate, leader. Bus leader scans or ticks people on board and reports the departure.
2. A late bus is announced with a new time and a reason.
3. At the venue: arrival scan, then "Your room is not ready" or "Your room is ready". Waiting without news was a main IGNITE complaint [S].
4. Room leader collects the key; lunch; Opening Plenary at 12:15.
5. Track Session at 15:45, dinner at 18:45, MISS (theme: sleepover party, pyjamas) in the evening.

Rule from the journey research: no gathering before 6:00 [S]. The draft starts at 6:00 or shortly after, so people from far away still need earlier travel advice.

### BP-3 Attend a session (every day)
1. Reminder before the start. People are asked to be back 5 minutes before a break ends [S].
2. Gate opens, OC scans, the system records on time or late, using the cutoff set for that session.
3. OC sees counts by LC and the list of missing people at 10 and 5 minutes before start, and passes it to OCIP.
4. If the session moves, the publisher changes time or place once; agenda, "next" card, reminders and gate window follow.

### BP-4 Breakfast
IGNITE behaviour [S]: a form opened daily, closing times varied (12:00 in the daily briefings, other documents say 15:00 or 21:00), no form meant no breakfast, one pickup per person, and unclaimed meals led to cancellation of later ones. ILEAD research asks to move this burden from OCP to the app.

```
NOT_ELIGIBLE
OPEN -> CHOSEN <-> CHANGED -> LOCKED -> COLLECTED
OPEN -> DECLINED                     \-> UNCLAIMED -> RELEASED (OC gives leftovers away)
OPEN -> NO_ANSWER (at cutoff)
```

1. The form opens; people choose a meal or "I will skip". Dietary needs from the registration are shown as a hint.
2. Two reminders go only to people who have not answered.
3. At cutoff the list locks. OC exports totals by meal and by special diet for the vendor.
4. At pickup the scan shows name, meal and verdict: give, already collected, not ordered, not eligible.
5. After service, OC may open leftovers to people with NO_ANSWER.

### BP-5 World's Largest Lesson and Commission Space (Day 2, "Threads Across Cultures")
Own bus or group, meeting point, teaching group, rules for being with children (no photo sharing without permission) [P], return headcount. Commission Space has 13 tracks in different places; IGNITE listed every room inside one description [S], so ILEAD shows only the person's own place, with the full list one tap away. An IDG alternative, Mini Global Village, runs in parallel [S].

### BP-6 Half handover and Culture Night (Day 3, "Patterns of Possibilities")
1. First half: check-out time, key return, luggage place, own transport, last session.
2. The bed is marked free, cleaned, then ready. Second-half people see the room only when it is ready.
3. Second half: declares arrival time; IGNITE used two arrival check-ins, 13:00 and 15:00, with later arrivals joining the following session [S].
4. Evening: LC booths and ABDC; optional booth voting.

### BP-7 Celebration Night (Day 4, "The Weaving")
1. Eligible people and night guests get an evening pass. Entry is scanned once; a second scan warns the operator [S].
2. A person who is not on the list goes to the F&L desk, not into an argument at the gate. The app shows no fine amount.
3. Check-out instructions for the next morning are sent before the evening starts.

### BP-8 Leave (Day 5, "Silk Without Borders")
Research describes a rush: people run as soon as the session ends and miss buses, flights and goodbye notes [S].
1. Personal check-out list: pack, leave the room, room leader returns the key, store luggage, bus number and time.
2. IGNITE staggered floors to two lobbies where OC collected keys [S]. ILEAD uses time slots by floor.
3. Bus headcount before leaving. People with flights are flagged to the bus leader.
4. Lost and found stays open; the last feedback is short and timed before the closing plenary.

### BP-9 After the event
Recap, slides and photos within 24 hours as requested in the journey research [S], a personal keepsake (tribe, commitments, notes received) [P], then data deletion under D10.

### BP-10 Handle a disruption
| Trigger | Action | Audience |
| --- | --- | --- |
| Session late by 10 minutes or more | Shift this item, or this and all following items of the day | People attending those items |
| Room not ready | Give waiting place and next update time | Second half or affected rooms |
| Bus late | New time and reason | People on that bus |
| Weather stops an outdoor activity | Swap to the prepared indoor alternative | People attending |
| Health or safety event | Urgent message, meeting point, emergency contact | Everybody or an area |
| App or network down | Printed lists and offline scanning; one chat post by OC | Everybody |

## 6. Business rules

| ID | Rule | Label |
| --- | --- | --- |
| BR-01 | Only a paid person or somebody imported by the OC can be invited. | [P] |
| BR-02 | Every human being has their own QR. Combo 3 members never share one. | [P] |
| BR-03 | If payment is undone after arrival, the app warns OC Dele and F&L; it does not lock the person out by itself. | [P] |
| BR-04 | A substitution withdraws the old participant, ends their sessions and QR, and creates a new one that inherits assignments but not health data. | [P] |
| BR-05 | Package decides the default eligibility for days, beds, buses and meals. OC can override per person with a reason. | [P] |
| BR-06 | First half: bus to the venue only. Second half: return bus only. | [S] |
| BR-07 | Breakfast eligibility: full Days 2 to 5, first half Days 2 and 3, second half Days 4 and 5, derived from the nights in the package. Night guests: see D7. | [P] |
| BR-08 | One person has at most one bed per night, one tribe, one track per session slot and one seat per bus trip. | [P] |
| BR-09 | An agenda item states time, place and audience. It cannot be published without all three. | [P] |
| BR-10 | A person sees an item when they belong to at least one of its audiences. The full programme stays available. | [P] |
| BR-11 | Two items for the same person at the same time are a warning that the publisher must confirm. | [P] |
| BR-12 | Changes are drafts until published. Each publication has a version, author, time and reason, and can be rolled back. | [P] |
| BR-13 | A published change to the time or place of an item within the next 12 hours notifies its audience automatically. | [P] |
| BR-14 | Check-in windows, late cutoffs and closing times are set per session. | [S] |
| BR-15 | The same person scanned twice at one checkpoint keeps the first record. The operator sees the first time. | [S] |
| BR-16 | A manual check-in needs a reason and stores the operator. | [P] |
| BR-17 | Attendance is on time, late, excused or absent. Absent is set only after the session closes. | [P] |
| BR-18 | One breakfast answer per person and day; it can be changed until the cutoff. | [P] |
| BR-19 | One pickup per person and day. | [S] |
| BR-20 | After cutoff only OC can change an order, with a reason. | [P] |
| BR-21 | Server time in UTC+7 decides openings and cutoffs, not the phone clock. An answer completed offline before the cutoff is accepted only if it reaches the server within 10 minutes after it. | [P] |
| BR-22 | Phone numbers are never shown to other delegates. Support contacts are listed after they agree. | [P], D3 |
| BR-23 | Health notes are visible only to named OC members, and every view is logged. | [P] |
| BR-24 | Public content is in English. Vietnamese may be added; it never replaces English. | [P] |
| BR-25 | Quiet hours are 23:00 to 6:00. Only urgent safety and transport messages pass. | [P] |
| BR-26 | Celebration Night entry is one scan per person. Re-entry is an operator action. | [S], re-entry [P] |
| BR-27 | Contest photos and results of MISS and Culture Night may be released only when the OC opens them; IGNITE banned reposting until the end. | [S] |
| BR-28 | A vote counts once per eligible person per contest, and contestants cannot see running totals. | [P] |
| BR-29 | Feedback answers are shown to OC without names by default. A person can choose to be contacted. | [P] |
| BR-30 | Room keys are tracked per room: issued, returned, missing. | [P] |

## 7. What we expand beyond IGNITE

Each module exists because of a documented need. Tier 1 ships at launch. Tier 2 is built behind a switch once Tier 1 passes G5. Tier 3 is decided later (D8).

| Module | IGNITE 2026 | ILEAD 2027 | Evidence | Tier |
| --- | --- | --- | --- | --- |
| Today | Next-up card and to-do | One card for now, next, and what to do, changing by stage of the journey | Day 1 disorientation | 1 |
| Agenda | Shared list, some role differences | Personal agenda by track, commission, LC, half and role | 13 commission places; test app shows every track | 1 |
| Live changes | Manual update, separate push | One edit updates agenda, reminders, gate and message | Unannounced delays | 1 |
| Assignments | Bus, room, tribe | Same, plus state (not ready, ready, changed) and a promised time | "Not assigned" screens; waiting for rooms | 1 |
| Scan gates | Daily and breakfast scan | Arrival, session, bus, breakfast, evening pass; works offline | Wi-Fi slowed check-in | 1 |
| Breakfast | Form and pickup | Full cycle with diet hint, targeted reminders, vendor totals, leftovers | Direct request in ILEAD research | 1 |
| OC console | Sheets and a scanner | Import checks, publish, attendance, missing list, messages, audit | Transition notes ask for a source of truth and live monitoring | 1 |
| Half and check-out | Text only | Guided flows with room and key state | Day 3 changeover, Day 5 rush | 1 |
| Help desk | Chat | Request with category, owner and status; lost and found | Slow and unreliable chat | 2 |
| Feedback loop | Long daily form | Under one minute, plus "You said, we did" | Response fell from 91% to 0%; quick fixes were praised | 1 |
| IDG companion | Checklist planned | Arrival details, contact person, phrases, SIM and Wi-Fi guidance | IDG journey | 2 |
| Night live | None | MISS voting (two 5-minute windows), booth voting | Event plan includes delegate votes | 2 |
| Commitments | None | Personal reflection and commitments that become a keepsake | Conference role: belief to ownership to action | 2 |
| Notes of thanks | Paper "sucu" | Digital notes in addition to paper | People had no time to write on Day 5 | 3 |
| Photo wall | Central tab | Moments: open to all at once, without moderation (owner's decision, 2026-12-25), behind its own switch | Popular, but a source of failures | 3 |
| Group chat | Outside the app | Chat of a room and of a tribe, without moderation (owner's decision, 2026-12-25), behind its own switch; no messages between two people yet | People who share a room or a tribe have no common channel | 3 |

## 8. Main risks

| Risk | Likelihood, impact | Response | Owner |
| --- | --- | --- | --- |
| Agenda or allocation arrives late | High, high | Freeze G6, import checks, show "available by" instead of blanks | OC Dele, AM |
| Nobody owns live updates | Medium, high | D1 and a shift roster | Owner |
| Weak network at the venue | Unknown, high | Offline reading and scanning, G8 rehearsal, printed lists | Tech, Logistics |
| iPhone users do not get push | High, medium | Web push on iPhone needs the installed app, so guide installation, keep an in-app inbox and use chat for urgent messages | OC Dele |
| Too much scope for the time left | High, high | Tiers, switches, code freeze | Owner |
| Personal data exposed | Medium, high | BR-22, BR-23, access tests before launch | Tech |
| One server fails during the event | Low, high | Backup, restore drill, cached content, paper | Tech |
| Too many notifications | Medium, medium | Daily cap, audience targeting, quiet hours | OC Dele |
