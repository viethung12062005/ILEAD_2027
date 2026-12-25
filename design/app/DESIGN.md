# App design

Follows art direction v2 ("Pave the Way") and the website, simplified for a 390 px screen used while walking.

## 1. Principles

1. **One answer first.** The first thing on every screen is the answer most people came for.
2. **Painted at the edge, quiet in the middle.** Landscape and ribbon appear only at the top of Today, on sign-in, on the pass and in the weave. Lists stay plain.
3. **Instant.** Every tab opens from data already on the phone. The network only refreshes it.
4. **Honest states.** "Not sent yet", "offline since 14:05" and "arrives on 24 Jan" are real states with their own words.
5. **Not copied from IGNITE.** Layout, technology and visuals are new; only operating knowledge is reused.

## 2. Tokens

| Token | Day | Evening | Use |
| --- | --- | --- | --- |
| page | #F1F6F5 | #081F33 | Background |
| surface | #FFFFFF | #0F2F4B | Sheets, fields |
| ink | #123F65 | #F8E8D2 | Text |
| ink-soft | #48667F | #A9C0CC | Secondary text |
| line | #D3E0E2 | #1E4562 | Dividers |
| teal | #0F6F88 | #6CC5D6 | Links, controls |
| gold | #F2B544 | #F2B544 | Now, selected |
| coral | #B93850 | #FF9AAA | Changed, late, problem |
| wash | #E3EEEE | #113453 | Notices, quiet areas |

Evening colors switch on at 18:00 for dark halls. The person can fix day or evening.

Type: Lourena for titles (28, 22), Montserrat for everything else (16 body, 14 secondary, 12 minimum), tabular figures for time. Space: 4, 8, 12, 16, 24, 32. Targets: at least 44 px. Motion: 180 to 280 ms, only position and opacity, off when reduced motion is requested.

## 3. Screens

| # | Screen | First answer | Main action | States that must exist |
| --- | --- | --- | --- | --- |
| 1 | Sign in | This is ILEAD 2027 | Send my code | Sending, wrong code, expired, too many tries, offline |
| 2 | Today | What is now and next, and where | Open the session | Before, travel, live, free time, night, after, offline |
| 3 | Agenda | My day in order | Open a session, change day | Mine, everything, changed, past, empty |
| 4 | Session | Where, when, wear, bring | Close | Changed with old time and reason |
| 5 | Pass | My QR | Show to OC | Offline, evening pass, night guest |
| 6 | Say hello | My hello QR or camera | Scan | Camera refused, already met, own code |
| 7 | Mine | Room, bus, tribe, track | Open one | Not ready, expected date, leader |
| 8 | Group | Who is with me | None | Leader view |
| 9 | Breakfast | Ordered or not | Choose, skip | Open, not sent, closed, not included, collected |
| 10 | Feedback | Three short questions | Send | Draft, sent, closed |
| 11 | My Weave | My pattern | Add reflection or commitment, save picture | Empty, partly woven |
| 12 | Check-out | Steps in order | Tick | Room leader extra step |
| 13 | Guide | Help and practical information | Open a topic | Works offline |
| 14 | Messages | What changed | Open the linked screen | Empty, unread |
| 15 | Help request | Who can help | Send | Open, answered |
| 16 | OC scan | Verdict in words and color | Scan, search | Offline queue, repeat, wrong place, not found |
| 17 | OC console | What is happening | Shift, message, see missing | Preview, warning, version conflict |
| 18 | Moments | The newest photos of everybody, full width between two woven edges | Take a photo | Empty, new ones waiting above, waiting for signal, refused, older ones |
| 19 | Moments, Mine and Albums | My photos by day; albums of the photo team | Keep this day as one picture; open an album | Empty, not shared yet |
| 20 | Take a photo | The camera, dark, without tabs | Shutter, then "Share with everybody" | Camera refused or missing, photo from the library, moving a tall or wide picture |
| 21 | Chat of a room or a Caravan | The last messages, or the first unread one; other people hang on one thread, a knot for each new voice, mine on the right | Write | Nobody has written yet, new ones below while reading further up, waiting for signal, not sent, deleted, not in this group |

## 4. Flow

```
Sign in -> Today -+-> Session
                  +-> Breakfast / Feedback / Check-out
Agenda -> Session
Pass <-> Say hello -> My Weave, Take a photo
Today -> Moments -> Take a photo
Mine -> Group, Breakfast, My Weave, Check-out
Guide -> Topic, Help request
Today (bell) -> Messages -> linked screen
Mine (OC only) -> My shift, OC areas
```

## 5. OC screens

The same screens serve a phone in one hand and a laptop at the control desk.

- Phone: four tabs chosen by the duties of the person, and More. Wide screen (from 1000 px): all areas at the left behind a woven edge, a list, and the open entry beside it.
- A knot in front of a row says its state (gold: waiting, coral: needs somebody, teal: done). The state is also written in words.
- A scan answers with a full screen in one color and one or two words, a sound and a vibration.
- What cannot be undone asks first and says what happens, in one sentence.
- The landscape appears on Now only.
