# Screen review: delegate app

First pass. Demo person `full@example.com`, demo clock 2027-01-28 09:10, theme auto.
Captured with `app/e2e/shots.mjs` at 390 px (17 screens) and 768 px (6 screens).

## Scope and limits

- Covered at 390 px: Today, Agenda, Pass, Mine, Guide, Messages, Feedback, Chat, Find, Locket, Photos, Weave, Live, Check-out, Merchandise, Sessions I lead, Help.
- Covered at 768 px: Today, Agenda, Pass, Mine, Guide, Feedback.
- Not yet covered: OC screens, camera and scan flows, evening theme, offline state. These come with the check-in review.
- A bare path such as `/feedback` or `/chat` has no day or group id. The "not at the conference on this day" and "not in this group" pages on those captures are an artefact of the bare path, not a defect.

## What works

- One calm column, one accent colour, clear hierarchy: "Now", "Next", "For you now".
- The bottom tab bar is the same on every tab screen and the active tab is marked.
- Empty states say what will appear and when (Live, Locket, Merchandise).
- The Pass shows a large QR with the name and LC and says it works without signal.
- Touch targets: `shots.mjs` reported no small targets and no horizontal overflow on any of the 23 captures.

## Defects and suggestions

| # | Screen | Finding | Severity | Action |
| --- | --- | --- | --- | --- |
| 1 | All, 768 px | Content stays a narrow centred column and the tab bar spreads across the full width. Works, but wastes the screen on a tablet. | Low | Cap the tab bar to the column width, or leave as is: delegates use phones. |
| 2 | Moments | The Today tab is lit, while the same screen opened from Mine lights Mine. The screen has two entries, so this follows the entry. | Low | Accept; note in the guide. |
| 3 | Sessions I lead | A person without a session duty sees one line, "This is for the organising committee", and no way forward. | Low | Link back to Mine, or hide the row for people without duties. |
| 4 | Messages | Every message shows "New", including one from 20 Dec. Seed data may be the cause. | Low | Check with real read state before changing. |
| 5 | Check-out | "Tell us how the conference was" has no checkbox state tied to the feedback that was really sent. | Low | Tick it when the final feedback is sent (comes with the feedback PR). |
| 6 | Moments | The first photo fills most of the screen at 390 px, so the list needs a long scroll. | Low | Cap the photo height. |
| 7 | Shift page | `GET /api/app/me/shift` answers 403 for people without a shift. The console shows it twice. | Low | Do not call it for people without duties. |

## Next in the review

OC screens, the check-in scan flow, the evening theme and the offline state. Fixes for items 3, 5, 6 and 7 go in small PRs after that.
