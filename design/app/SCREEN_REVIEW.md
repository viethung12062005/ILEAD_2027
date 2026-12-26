# Screen review: onsite app

Every screen was photographed at 390 x 844 and 768 x 1024 and judged by eye. The capture script
also looked for touch targets that are too small, sideways overflow, failed requests and console errors.
The captures use the stacked app branches (#144 to #150 plus `fix/app-review-2`), demo data and a demo clock.

## Limits

- Chromium on a computer, not a real phone. The camera was a test picture, and the scan flow used a stubbed barcode reader.
- Demo data only. Long real names, a full photo feed and a live vote with an open question were not judged here.
- The notes describe what one reviewer saw. Nobody has tested the screens with delegates yet.

## Delegate screens

| Screen | Judgement | Change |
| --- | --- | --- |
| Sign in | One field, one button, and a clear way in for people with an OC code | None |
| Today | Now, Next and For you now read in the right order. Offline shows the time of the saved copy | None |
| Agenda, Session | Times line up, the own room is on the row, parallel sessions are short | None |
| Pass | Large code, works without signal | Text ran over the carpet at 768 px: fixed |
| Mine | Rows are grouped by need | Breakfast row announced a past date: fixed |
| Room, Bus and other groups, Chat | Place, key and people first, chat one tap away, starter messages in an empty chat | None |
| Breakfast | A closed form still shows the choice the kitchen has | None |
| Messages | Topics are easy to tell apart, "New" clears after reading | None |
| Feedback of the day, Rate sessions, Closing feedback | Short, labelled ends of each scale, says who sees the name | None |
| Help | Topic first, urgent cases are told to call, allergy advice appears for food | None |
| My card, People to meet, Say hello | Limits are shown ("2 of 3 chosen"), the code says that it opens no door | None |
| Badges, My Weave | Progress is visible, nothing ranks people against each other | None |
| Moments, Locket, camera | Large shutter, clear way out | None |
| Merchandise, Live, Find, Guide | Plain lists, empty states say what appears and when | None |
| Check-out | Steps count down | Feedback step is now ticked by the app itself: fixed |
| Sessions I lead | Had no way forward for other people | Explains itself and opens the Agenda: fixed |

## OC screens

| Screen | Judgement | Change |
| --- | --- | --- |
| Now | The work that waits is on top | None |
| Scan: gate list | The current gate is first and there is a search. Parallel rooms make the middle of the list long | Accepted |
| Scan: result | Full colour block, name and one sentence. Welcome, Already here, Not on this list and Not a valid pass differ in words, colour, sound and vibration | None |
| People, Person, Arrivals, Rooms, Buses, Meals | Search first, status in words and not only in colour | None |
| Help, Incidents | Waiting time and topic first, ready answers | None |
| Merch | | Button touched the search field: fixed |
| Feedback | | A session score had no scale, now "4 of 5": fixed |
| Agenda, Run sheet, Roster, Stage, Messages, Photos | Dense but readable at 390 px | None |
| Sheets, Settings, Changed registrations, More | Plain forms and lists | None |

## Themes and states

- Evening theme: 12 delegate screens at both sizes. Text stays readable and the accent colour keeps its meaning.
- Offline: Today says "Offline. Showing what was saved at 20:10". Every main screen opens from the saved files.
- 768 px: one centred column. It leaves space at the sides, which is accepted because people use phones on site.

## Defects

| # | Screen | Finding | Status |
| --- | --- | --- | --- |
| 1 | OC Scan | Every real Pass was answered with "Not a valid pass", because the Pass and the gate list wrote the hash in different formats | Fixed in #151 |
| 2 | OC Scan | Meals and evening activities had no gate | Fixed in `fix/app-review-2` |
| 3 | OC Scan | A second scan right after sending could say "Welcome" again | Fixed in `fix/app-review-2` |
| 4 | All | A screen that was never opened could fail to open offline | Fixed in `fix/app-review-2` |
| 5 | Pass, 768 px | Text ran over the carpet | Fixed in `fix/app-review-2` |
| 6 | Mine | Breakfast row announced a past date | Fixed in `fix/app-review-2` |
| 7 | Sessions I lead | Dead end and a refused request for people without a duty | Fixed in `fix/app-review-2` |
| 8 | Check-out | Feedback step did not know that the form was sent | Fixed in `fix/app-review-2` |
| 9 | OC Merch, OC Feedback | Spacing, and a score without a scale | Fixed in `fix/app-review-2` |
| 10 | Moments | The Today tab is lit when the screen is opened from Today | Accepted, it follows the way in |
| 11 | OC Scan | Six or more parallel rooms push Dinner down the gate list | Accepted, the current gate is on top |

## Speed

Measured in Chromium with the processor slowed four times. The weak line is about 1 Mbit/s with delays and stalls.

| Measure | Result |
| --- | --- |
| First JavaScript, compressed | 100 KB, plus 9.6 KB of styles |
| Each screen loaded on demand | 1 to 6 KB. OC area 34.6 KB, scan decoder 45.1 KB |
| First open, weak line | 2.5 to 6.2 s over several runs |
| Open again, weak line | 0.25 s |
| Open offline | 0.26 s, other screens 0.2 to 0.5 s |
| Data for Agenda, Pass, Mine, Guide | None, they use the saved copy |
| Data for Moments, first page | 308 KB, mostly photos |
| Left open for 30 s | 1 request, 0.2 KB |

Known limits: a screen opened for the first time on the weak line can show "Waiting for signal" for more
than 2.5 s, and Messages reads the whole saved copy again (about 36 KB before compression) after it marks messages as read.

## Still to do on a real phone

1. Scan a printed and an on-screen Pass at a gate, in daylight and in the evening hall.
2. Check sound and vibration. iPhones do not vibrate from a web app.
3. Install the app on an iPhone and on Android and receive one notification.
