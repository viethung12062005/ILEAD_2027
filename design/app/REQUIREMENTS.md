# Requirements

Rules (BR), processes (BP) and goals (G) refer to [BUSINESS_ANALYSIS.md](BUSINESS_ANALYSIS.md). Decisions (D) refer to [README.md](README.md). All requirements are proposed until gate G1.

Priority: **M** must for launch, **S** should, **C** could. Check: **T** automated test, **D** demonstration on a real phone, **I** inspection.

## 1. App structure

Delegate tabs: **Today, Agenda, Pass, Mine, Info**. OC console: a separate web area for publishing on a laptop, and a scan mode for phones.

| Area | Screens |
| --- | --- |
| Entry | Sign in, activation code, install guide, confirm my details, notification choice |
| Today | Now and next, to-do, live message, stage cards (travel, arrival, half handover, check-out) |
| Agenda | My day, full programme, session detail, change history |
| Pass | Personal QR, evening pass, brightness aid, offline state |
| Mine | Room, bus trips, tribe, track, breakfast, feedback, commitments, my requests |
| Info | Map, contacts and emergency, packing, dress code, health tips, rules, IDG guide, FAQ |
| Inbox | Messages with links to the exact screen |
| Leader | Members, headcount, key (only for room, bus and tribe leaders) |
| OC scan | Checkpoint choice, scan, verdict, manual search, unsent records |
| OC console | Overview, people, assignments, agenda, messages, breakfast, forms, help desk, attendance, audit, switches |

## 2. Functional requirements

### Access and profile
| ID | The system shall | Prio | Goal | Check |
| --- | --- | --- | --- | --- |
| FR-001 | create exactly one participant for each paid person, including each Combo 3 member, and update it when the registration changes | M | G-1 | T |
| FR-002 | let the OC import people without a registration (facilitators, OC, guests) | M | G-1 | T |
| FR-003 | sign a person in with a one-time code sent to their registered e-mail (D6) | M | G-1 | T, D |
| FR-004 | let the OC issue a single-use activation code after checking identity | M | G-1 | T |
| FR-005 | keep a person signed in until 1 Feb 2027 unless they sign out or are withdrawn | M | G-1 | T |
| FR-006 | let people use the app in the browser without installing it or allowing notifications | M | G-1 | D |
| FR-007 | show an installation guide that matches the phone and browser | M | G-2 | D |
| FR-008 | show the person their name, LC, package, days and diet, with a "Something is wrong" action | M | G-1 | T |
| FR-009 | end all sessions and invalidate the QR when a person is withdrawn | M | G-3 | T |

### Today and agenda
| ID | The system shall | Prio | Goal | Check |
| --- | --- | --- | --- | --- |
| FR-010 | show the current and next item for this person with time, place and what to bring or wear | M | G-1 | T, D |
| FR-011 | show open tasks with their deadline and remove them when done or closed | M | G-1 | T |
| FR-012 | show stage cards: before travel, arrival, half handover, evening, check-out, after | M | G-1 | T |
| FR-013 | show a personal agenda from the person's audiences, and the full programme on request | M | G-1 | T |
| FR-014 | mark changed items with old and new time or place | M | G-2 | T |
| FR-015 | show dates in one format, "Wed 27 Jan", in UTC+7 | M | G-1 | T |
| FR-016 | show the time of the last update, and a clear notice when data is offline | M | G-2 | D |

### Room, bus, tribe, places
| ID | The system shall | Prio | Goal | Check |
| --- | --- | --- | --- | --- |
| FR-020 | show the person's room, roommates (name, LC), room leader and room state | M | G-1 | T |
| FR-021 | show each bus trip the package includes, with place, time, plate, leader and state | M | G-1 | T |
| FR-022 | show tribe, members (name, LC), and meeting point | M | G-1 | T |
| FR-023 | for a missing assignment, state when it is expected and whom to ask | M | G-1 | T |
| FR-024 | show floor and area maps with halls, dining, exits and first aid, available offline | M | G-1 | D |
| FR-025 | link an agenda item to its place on the map | S | G-1 | D |
| FR-026 | let a leader see their members, count people and report "complete" or "missing" | M | G-3 | T, D |
| FR-027 | record key state per room, set by OC or the room leader | S | G-3 | T |

### Pass and scanning
| ID | The system shall | Prio | Goal | Check |
| --- | --- | --- | --- | --- |
| FR-030 | show a personal QR that contains no personal data and works offline | M | G-3 | T, D |
| FR-031 | let OC operators scan at checkpoints: arrival, session, bus, breakfast, evening entry | M | G-3 | D |
| FR-032 | answer each scan with a color, words, sound or vibration, name, LC and the reason | M | G-3 | D |
| FR-033 | classify a session scan as on time or late from the session's own cutoff | M | G-3 | T |
| FR-034 | keep one record per person and checkpoint, however often or on however many devices it is scanned | M | G-3 | T |
| FR-035 | scan without a network from a list downloaded before the shift, then send the records later | M | G-3 | T, D |
| FR-036 | flag conflicts found after offline scanning (for example two breakfast pickups) for OC review | M | G-3 | T |
| FR-037 | find a person by name or LC and check them in by hand with a reason | M | G-3 | T |
| FR-038 | show live counts and the list of missing people by LC, track and bus | M | G-3 | T |
| FR-039 | export the missing list without phone numbers, for sharing with OCIP | M | G-3 | T |

### Breakfast
| ID | The system shall | Prio | Goal | Check |
| --- | --- | --- | --- | --- |
| FR-040 | offer breakfast only for eligible days, with meal choice, "skip" and a visible deadline | M | G-3 | T |
| FR-041 | allow changes until the cutoff and confirm that the server saved the answer | M | G-3 | T |
| FR-042 | remind only people who have not answered, at times set by the OC | M | G-3 | T |
| FR-043 | lock at the cutoff and give OC totals by meal and special diet | M | G-3 | T |
| FR-044 | verify and record pickup, refusing a second one | M | G-3 | T |
| FR-045 | list unclaimed meals and let OC release them | S | G-3 | T |

### Messages
| ID | The system shall | Prio | Goal | Check |
| --- | --- | --- | --- | --- |
| FR-050 | send a message to everybody, or to a combination of role, LC, track, package, bus, room, tribe or person, with exclusions | M | G-2 | T |
| FR-051 | show the number and a sample of recipients before sending | M | G-2 | T |
| FR-052 | keep every message in an in-app inbox, whatever the push permission | M | G-2 | T |
| FR-053 | open the exact related screen from a notification, also when the app was closed | M | G-2 | D |
| FR-054 | schedule, edit and cancel future messages | M | G-2 | T |
| FR-055 | enforce quiet hours and the daily cap, except for urgent messages confirmed by a second OC member | S | G-2 | T |
| FR-056 | remove expired push subscriptions and report delivery failures | M | G-2 | T |

### Feedback and help
| ID | The system shall | Prio | Goal | Check |
| --- | --- | --- | --- | --- |
| FR-060 | offer a daily form with at most 4 required questions and one free text | M | G-4 | T |
| FR-061 | ask about a session only if the person was expected in it | S | G-4 | T |
| FR-062 | keep an unfinished answer on the phone and prevent double submission | M | G-4 | T |
| FR-063 | show OC the response rate against people present that day, and scores without names | M | G-4 | T |
| FR-064 | let OC post "You said, we did" on Today | S | G-4 | D |
| FR-065 | let a person ask for help by category, see its state, and add a photo for lost items | S | G-1 | T |
| FR-066 | show emergency contacts and exits in one tap, offline | M | G-1 | D |

### OC content and control
| ID | The system shall | Prio | Goal | Check |
| --- | --- | --- | --- | --- |
| FR-070 | import people assignments and the agenda from the OC sheet formats | M | G-1 | T |
| FR-071 | block an import with unknown people, two beds for one night, over-full rooms or buses, dates outside the event or missing places, naming each row | M | G-1 | T |
| FR-072 | show the difference between draft and published content before publishing | M | G-2 | T |
| FR-073 | roll back to an earlier published version | M | G-2 | T |
| FR-074 | shift one item, or it and all later items of the day, by a number of minutes | M | G-2 | T |
| FR-075 | update agenda, Today, reminders and check-in window from that single change, and offer the matching message | M | G-2 | T |
| FR-076 | record who changed, viewed health data, checked in by hand or sent what, and when | M | G-3 | T |
| FR-077 | switch each Tier 2 or 3 module on or off without a deployment | M | G-3 | T |
| FR-078 | show service health: failed jobs, push errors, unsent scans, last backup | M | G-3 | D |
| FR-079 | print room, bus, meal and attendance lists for use without the app | M | G-3 | D |

### Stay and check-out
| ID | The system shall | Prio | Goal | Check |
| --- | --- | --- | --- | --- |
| FR-080 | collect the arrival time of second-half people and show OC the expected arrivals by hour | M | G-3 | T |
| FR-081 | track each bed as occupied, leaving, cleaning, ready, and tell the next person when it is ready | S | G-1 | T |
| FR-082 | show a personal check-out list with floor time slot, key, luggage and bus | M | G-3 | T |
| FR-083 | flag people with a flight to the bus leader and OC | S | G-3 | T |

### Merchandise (SCOPE.md 4.9)

| ID | The system shall | Prio | Goal | Check |
| --- | --- | --- | --- | --- |
| FR-084 | keep stock per product and size as movements with person, time and reason | M | G-3 | T |
| FR-085 | hand over the items of a paid order once, in parts if needed, to the buyer, a friend or a committee receiver | M | G-3 | T |
| FR-086 | record an onsite sale paid in cash or by transfer, and refuse to sell items owed to paid orders, also with two desks at once | M | G-3 | T |
| FR-087 | keep unconfirmed transfers on a list until Finance confirms them | M | G-3 | T |
| FR-088 | close a cash shift with expected, counted and difference, confirmed by a second person | M | G-3 | T |
| FR-079a | import pre-orders taken outside the website, and show them together with paid website orders | M | G-3 | T |
| FR-089 | show each person what is ready to collect, and remind them on Day 4 | M | G-1 | T |

### Expansion modules
| ID | The system shall | Prio | Goal | Check |
| --- | --- | --- | --- | --- |
| FR-090 | give IDG their arrival plan, contact person, SIM, Wi-Fi and phrase guide | S | G-1 | D |
| FR-091 | open a vote for a set time, accept one vote per eligible person and reveal results only by OC action | S | G-5 | T |
| FR-092 | let a person write private reflections and commitments and export them | S | G-5 | T |
| FR-093 | give each person a keepsake page after the event | C | G-5 | D |
| FR-094 | let every signed-in person share photos that all others see at once, react to them, delete their own, and post at most 20 in 24 hours; an OC member can delete any photo on request; a photo taken without signal is sent later | S | G-5 | T |
| FR-095 | provide digital thank-you notes with reporting and blocking | C | G-5 | T |
| FR-096 | give each room and each tribe a group chat that only its members can read in the app; messages appear at once, are sent when signal returns, and can be deleted by the writer; a member can show one message to the OC, who can then remove it; there are no messages between two people | S | G-5 | T |

## 3. Key stories with acceptance criteria

**US-1 First sign-in.** As a delegate I want to get in quickly so that I know my conference details.
- Given a paid person, when they enter their e-mail and a valid code, then Today opens with their own data.
- Given an unknown e-mail, then the reply is the same as for a known one and points to the help contact.
- Given five wrong codes, then that code stops working and a new one is needed.
- Given notifications are refused, then every screen still works and a small reminder appears at most once a day.

**US-2 Session delayed.** As a publisher I want to move a session once so that nobody waits without news.
- Given the 14:00 item, when I shift it and later items by 15 minutes and publish, then online phones show the new times within 60 seconds.
- Reminders not yet sent move by 15 minutes. The check-in window and late cutoff move too.
- Only people attending the affected items receive the message.
- If the shift overlaps a meal or a bus, I see a warning before publishing.

**US-3 Session gate.** As an operator I want a clear answer per person so that the queue moves.
- Given a valid person before the cutoff, then a green "On time" with name and LC appears within 1 second.
- After the cutoff, "Late" appears and the time is stored.
- Given a second scan, then "Already checked in at 08:12" appears and nothing new is stored.
- Given somebody whose track is elsewhere, then "Goes to: [place]" appears; the operator may still admit them.
- Given no network, then scanning continues and the number of unsent records is visible.

**US-4 Breakfast.** As a delegate I want to order for tomorrow so that I have a suitable meal and nothing is wasted.
- Given a first-half person, then only Days 2 and 3 are offered.
- Given an answer sent while offline, then it is shown as "Not sent yet", never as saved.
- After the cutoff the form is under "Closed", not "To do", and says what to do now.
- Given two pickup scans on two offline phones, then both appear in the conflict list after sending.

**US-5 Second-half arrival.** As a second-half delegate I want to know where to go so that I can join without disturbing anybody.
- Before arrival I see my declared time, the entrance and the next session I can join.
- If the bed is not ready, I see where to leave luggage and when the next update comes.
- When OC sets the bed to ready, I receive one message with the room number.

**US-6 Combo 3.** As a Combo 3 member I want my own account so that I do not depend on the person who registered.
- Three confirmed members give three participants, three accounts and three different QR codes.
- Withdrawing one member leaves the other two unchanged.
- An unconfirmed member is not invited even if the others are.

**US-7 Leaving.** As a delegate I want to know my last steps so that I do not miss my bus.
- The list is available from the evening of Day 4 and works offline.
- The room leader sees "Return key"; other members do not.
- A changed bus time replaces the old one everywhere and notifies that bus only.

**US-8 Privacy.** As a delegate I want my details protected.
- Calling the service directly with a delegate account never returns another person's phone, e-mail, ID, health or payment data.
- Asking for another person's record returns the same "not found" as a record that does not exist.

## 4. Permissions

| Capability | Delegate | Leader | Facilitator | OC scan | OC publisher | OC Dele | OC F&L | Tech |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Own data, public content | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Names and LC of own room, bus, tribe | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Count own group | | Yes | | Yes | | Yes | | |
| Scan and manual check-in | | | | Yes | | Yes | | |
| Attendance and missing list | | | Own session, count only | Yes | Yes | Yes | | |
| Edit and publish agenda, messages | | | | | Yes | Yes | | |
| People and assignments | | | | | | Yes | | |
| Health notes | | | | | | Named people | | |
| Payment state | | | | | | Paid or not | Yes | |
| Access recovery, switches, health | | | | | | Access recovery | | Yes |

Default is refusal, as in the existing admin rules. Existing admin roles (owner, promo, dele, fl) are kept. Scan operators and publishers are new permissions, so volunteers never need full admin access.

## 5. Information model

| Entity | Key facts | Source |
| --- | --- | --- |
| Participant | registration code and member position (optional), name, LC or nation, package, half, roles, state | Registration sync, OC import |
| Account and session | sign-in codes, expiry, last seen | App |
| Group and membership | type (track, commission, tribe, LC, role), members, leader | OC import |
| Place | name, floor or area, map position | OC |
| Agenda item and version | start, end, place, audience, dress, gate settings, reason | OC |
| Room, bed, stay | nights, person, bed state, key state | OC import |
| Bus trip, seat | direction, time, place, plate, leader | OC import |
| Checkpoint, scan | person, first time, result, device, operator, conflict | App |
| Meal service, order | day, options, cutoff, state, pickup | App |
| Message, delivery, push subscription | audience, schedule, urgency, result | App |
| Form, answer | day, questions, audience, window | App |
| Request | category, state, owner | App |
| Vote, reflection, commitment | Tier 2 | App |
| Audit entry | actor, action, target, time, reason | App |

Integration rules:
- The app reads registrations; it never writes payment or registration status.
- Diet, health and emergency contact already exist in the registration. The app does not ask again and copies only what an onsite task needs.
- The current registration-level check-in token is not reused as the app QR, because Combo 3 members would share it.
- Sheets may stay as the OC's input, but only imported and published data reaches phones. Phones never read a sheet.
- Before any deployment, check that the production backend and database version match what the app calls.

## 6. Message catalogue

| ID | When | Audience | Urgency |
| --- | --- | --- | --- |
| N-01 | Invitation and install guide | Invited | Normal, e-mail |
| N-02 | Three days and one day before travel | By arrival day | Normal |
| N-03 | Assignment published or changed | Affected people | Normal |
| N-04 | 15 minutes before a personal item; 5 minutes before a break ends | Attending | Normal |
| N-05 | Time or place changed | Attending | High |
| N-06 | Bus: 30 minutes before, boarding, late | That bus | High |
| N-07 | Breakfast opens; two reminders before cutoff | Eligible; then unanswered only | Normal |
| N-08 | Room ready | People of that room | High |
| N-09 | Feedback open; one reminder | Present that day; then unanswered only | Normal |
| N-10 | Evening dress code and pass | Eligible | Normal |
| N-11 | Check-out plan | Leaving next day | High |
| N-12 | Safety | Everybody or an area | Urgent |

N-04 is the main load. Merge reminders that fall within 10 minutes, and do not count N-05, N-06, N-08, N-11 and N-12 in the daily cap.

## 7. Non-functional requirements

| ID | Requirement | Check |
| --- | --- | --- |
| NFR-01 | First load LCP 2.5 s or less at the 75th percentile on a mid-range phone over 4G; reopening from cache shows Today within 1 s | T, D |
| NFR-02 | Service answers in 300 ms or less at the 95th percentile with 300 people online | T |
| NFR-03 | 300 sign-ins within 10 minutes and 10 scanning devices at once without errors | T |
| NFR-04 | Offline after one successful load: Today, agenda, pass, room, bus, map, contacts | D |
| NFR-05 | 99.9% availability from 6:00 to 24:00, 27 to 31 January; restore within 30 minutes; at most 15 minutes of data lost | D |
| NFR-06 | A new release never leaves a blank or outdated screen; an old open app updates itself without losing a draft | T, D |
| NFR-07 | iOS 16.4 or later and Android 10 or later, current Safari and Chrome; clear guidance for in-app browsers | D |
| NFR-08 | WCAG 2.2 AA, targets of 44 px, readable outdoors, never color alone, works at 200% text size | T, D |
| NFR-09 | English everywhere, optional Vietnamese for long guidance; Vietnamese names display correctly | I |
| NFR-10 | Sessions and codes stored only as hashes; rate limits on sign-in; QR value random and revocable | T |
| NFR-11 | Personal data encrypted in transit; private responses never kept in shared caches; signing out clears the phone | T |
| NFR-12 | Retention follows D10; deletion is demonstrated and recorded at G10 | D |
| NFR-13 | Logs contain no names, e-mails, health data or QR values | I |
| NFR-14 | Alerts reach tech support within 2 minutes when the service or message sending fails | D |

## 8. Severity and onsite support

| Level | Meaning | First answer |
| --- | --- | --- |
| Sev 1 | Nobody can sign in, scan or read the agenda; data exposed | 5 minutes, switch to paper lists |
| Sev 2 | One group or one core function fails | 15 minutes |
| Sev 3 | Workaround exists | Same day |
| Sev 4 | Cosmetic | After the event |

Every shift names one publisher, one scan lead and one tech person. Each issue gets a time, level, owner and result, because IGNITE kept no usable issue log.

## 9. Definition of ready and done

Ready: linked to a goal, rule and approved screen; acceptance criteria written; data owner known; no open decision that changes behaviour.

Done: criteria pass in automated tests; access tests cover other people's data; loading, empty, error, offline and closed states exist; checked with screenshots at 390 px and on one real iPhone and one real Android phone; content reviewed in English; demonstrated on staging.
