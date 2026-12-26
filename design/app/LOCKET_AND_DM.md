# Locket and direct chat (branch `feat/onsite-locket-dm`)

Two features for the onsite delegate PWA. Both are built for one shared wifi or 4G line for the whole hall: judge every choice by bytes, retries and offline behaviour.

Decisions taken with the product owner (2026-12-26):

| Question | Decision |
| --- | --- |
| Who can receive a Locket | Accepted friends only (request, then accept). Nobody gets a picture they did not agree to. |
| How long a Locket lives | The whole conference. Deleted for good on `PHOTOS_DELETED`, like photos and chat. |
| Who can chat 1:1 | Anybody in the conference. Every person can block, mute and report. |

## 1. Direct chat

A direct chat is a `groups` row of kind `dm` with exactly two `group_members`. It reuses everything the room and tribe chats already have: the single SSE stream, coalesced batches, unread counts, `chat_say`, report to the OC, delete, retention, push notices. No new stream, no new table for messages.

- Group id: `dm:<smaller person id>:<larger person id>`. Deterministic, so two people always land in the same chat and a double tap cannot create two.
- `POST /chats/with/:person` opens (creates if needed) the chat and returns `{ group }`. One insert with `ON CONFLICT DO NOTHING`, no lock.
- `GET /people/find?q=` finds people by name or committee for the picker. Minimum 2 letters, 20 results, fields `id, name, committee` only (no e-mail, phone or room). Rate limited. Withdrawn people and the caller are left out.
- `ChatBrief` gets an optional `peer: { id, name, committee }` that exists only for `dm`, because the title of a direct chat is the other person and differs per viewer. Rooms and tribes add no bytes.
- Block: `PUT /blocks/:person` and `DELETE /blocks/:person`. A block hides the pair from each other in search, stops new messages in both directions and silences push. The blocked person gets the same answer as a normal send, so a block does not reveal itself. Existing messages stay for the OC report trail.
- Quiet hours: a direct chat is quiet at night like a tribe (`tell` already does this for every kind except `room`).
- The OC can switch direct chat off with a flag (`flags.ts`) if abuse appears.

Bytes: a new person costs one POST (about 100 bytes) and then the chat rides the stream that is already open.

## 2. Locket

A small square picture sent to chosen friends. The latest one from each friend shows on Today as a strip. Tapping a friend opens the pictures of that friend.

### Friends

`locket_friends (a, b, state)` with `a < b` stored once per pair and `asked_by`. States: `asked`, `friends`. Ending a friendship deletes the row. A block (section 1) also ends it.

- `GET /locket` returns friends, open requests and the latest Locket per friend in one small JSON (metadata only, about 120 bytes per friend).
- `POST /locket/friends/:person` asks or, if that person already asked, accepts. `DELETE /locket/friends/:person` declines or removes.

### Sending

`PUT /locket/:id` with `{ to: [person ids], caption, image }`, idempotent on the client generated `id` like `PUT /chats/:group/:id`, so a retry on a bad network never sends twice.

- The phone shrinks the picture before upload: 400 px longest side, JPEG quality 55, about 15 to 25 KB. A 96 px thumbnail of about 2 KB is made on the server.
- The server cleans the JPEG with `cleanJpeg` (strips EXIF and location), refuses more than 60 KB, caps the caption at 40 characters, and keeps one stored image for all recipients (up to 20).
- Recipients must be accepted friends of the sender at the moment of sending, checked in one query.
- Limits: 12 sends per hour and 40 in total per person.

### Reading

- `GET /locket/:id/thumb` and `GET /locket/:id/image` are immutable, cached for the whole conference (`Cache-Control: immutable`), so each picture crosses the network once per phone.
- Today shows thumbnails only. The full picture loads on tap.
- The bootstrap carries only `locket: { unseen, latest }` (the same pattern as `photoNews`), so no second stream. A push notice and the app coming to the front trigger one refresh of `GET /locket`.
- Push: one notice per sender and receiver per three hours, none at night, none for a muted or blocked person.

### Safety

- Report a Locket: becomes a help request to the OC like a chat message (category `report`), and the OC can remove the picture (same duties as photos: `care`, `messages`, `admin`).
- A sender can delete their own Locket at any time; recipients get the empty place.

### Storage budget

Locket pictures are kept, so the budget matters: about 22 KB per sent picture plus 2 KB thumbnail, shared by all recipients, and 40 pictures at most per person. If one in five of 1,500 delegates uses it fully the worst case is about 150 MB; typical use is far lower. Check the database size limit of the chosen host before launch.

## 3. Build order

1. Migration `011_direct_chat.sql`: `blocks`, allow kind `dm`. API: people search, open chat, block, `peer` in briefs. Tests. Web: person picker, chat title from `peer`, block/mute/report menu.
2. Migration `012_locket.sql`: `locket_friends`, `lockets`, `locket_to`. API routes above. Tests. Web: Today strip, camera and send sheet (reusing `shoot.tsx`), friend list and requests, offline queue with the existing `queue`.
3. Load test on a slow pipe, UI check at 360, 390 and 768 px, then a PR.
