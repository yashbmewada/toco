# Family sharing over a Cloudflare relay

Status: approved direction, December 15, 2026. Replaces the Google Sheet live sharing in `2026-12-13-contraction-timer-design.md`.

## Goal

Any family opens the public app and gets a private log on its own phone. Sharing needs no setup. The partner taps "Let Maya follow", agrees once, and sends a link. Viewers see updates within seconds until the family leaves for the hospital. A handful of families use it, the owner's first. Everything stays on Cloudflare's free plan, which cannot bill.

```
Family phone --PUT encrypted log--> Worker --> Durable Object (one per room)
                                                   |
Viewer link  <--WebSocket push / GET fallback------+
(key after # never reaches the Worker)
```

## Secrets

| Item | Size | Where it lives | Grants |
|---|---|---|---|
| Room id | 16 random bytes, base64url, 22 chars | phone, viewer link | finding the room |
| Write token | 32 random bytes, base64url, 43 chars | phone only | replacing and deleting the room |
| Room key | 32 random bytes, AES-256-GCM, base64url, 43 chars | phone, viewer link fragment | reading the log |

The Worker stores SHA-256 of the write token on the first PUT and compares hashes afterwards. It never sees the room key. CSV backups never contain any of these.

## Relay API

Base URL comes from `VITE_RELAY_URL` at build time. With no URL the app offers snapshot links only.

- `PUT /rooms/:id` with `Authorization: Bearer <token>` and JSON `{ "seq": <safe integer > 0>, "box": "<base64url>" }`. The body is at most 64 KB.
  - 200 `{ "ok": true, "seq": n }`. The first PUT claims the room. The new state is pushed to every open WebSocket.
  - 403 wrong token. 409 `{ "seq": current }` when `seq` is not greater than the stored one. 410 deleted room. 413 too large. 429 `{ "budget": true }` over the daily budget.
- `GET /rooms/:id` returns 200 `{ "seq", "box" }`, 404 when empty, or 410 `{ "gone": true }`. Always `Cache-Control: no-store`.
- `GET /rooms/:id/live` upgrades to a WebSocket using hibernation. On connect the server sends the current `{seq, box}` or `{gone: true}`. Each PUT pushes the new state. A delete pushes `{gone: true}` and closes. The text `ping` gets the auto-response `pong`, which does not wake the object.
- `DELETE /rooms/:id` with the token returns 204 and keeps a tombstone for 7 days.
- Room ids must match `^[A-Za-z0-9_-]{22}$`, and tokens must match `^[A-Za-z0-9_-]{43}$`. Anything else gets 400.
- Budget per room per UTC day, in two caps so viewers cannot lock the family out:
  - reads: 15,000, counting GETs, WebSocket connects, and PUT or DELETE without the room's token (including malformed ones).
  - writes: 5,000, counting PUT and DELETE with the room's token. The first PUT on an empty room counts here.
  - The counts are saved in the same row write as the state on each PUT or DELETE, otherwise every 20 requests and when a WebSocket closes.
- Retention: an alarm deletes everything 7 days after the last PUT, and the tombstone 7 days after a delete. Open sockets get `{gone: true}` and are closed first.
- CORS: origins come from `ALLOWED_ORIGINS` (comma list). Preflight is answered in the Worker with `Access-Control-Max-Age: 86400` and never reaches the object.

## Sealed payload

The plaintext is JSON `{ "v": 1, "seq": n, "sent": <phone ms>, "status": "live" | "hospital", "d": <codec encode(snapshot)> }`.

The box is base64url(iv[12] || AES-GCM(key, plaintext, additionalData = "toco:" + roomId)). Viewers drop any box that fails to decrypt or has a `seq` lower than one already shown.

Viewer link: `view.html#r=<roomId>.<roomKey>&d=<snapshot>`. The `d` snapshot keeps the link useful when the relay is unreachable.

## Phone behaviour

- `AppState.share = { id, token, key, started, ended? }`. `AppState.retired = [{ id, token }]` holds rooms waiting for DELETE. Settings lose `scriptUrl`, `writeKey`, `readKey` and `paused`, and old saved state is stripped of them on read.
- The outbox revision is the `seq`. A send happens on change, at most once per second. The initial retry delay remains 15 seconds. The phone shows the follow link and Copy link after consent.
- While Toco is visible and sharing is on, a check-in every 5 min re-sends the state with a new `seq`. Check-ins stop when nothing was tapped for 12 h.
- When a `leftHospital`, `arrived` or `born` event is logged after sharing started, the phone sends a final box with status `hospital` and sets `share.ended`. If those events are deleted so none after `share.started` remains, sync clears `share.ended` and live sends resume.
- A 409 naming a seq above ours re-reads the outbox once and retries if it now holds a newer revision. Otherwise the phone holds for 5 min.
- A 403 or 410 on PUT drops the share only when a second PUT at least 60 s later gets one too.
- "Stop sharing" moves the room to `retired` and clears `share`. Sync retries DELETE until 204, 403 or 410. A 404 is retried about every 60 s, up to 3 more times, because a PUT whose reply was lost can still land.

## Viewer behaviour

- The viewer opens a WebSocket while the page is visible and closes it when hidden. It reconnects after 5 s, then backs off to 60 s. The delay goes back to 5 s only after a socket lived 30 s or delivered a push after its greeting, so a flapping link stays backed off.
- On becoming visible with a socket open, the viewer sends `ping` and drops the socket if nothing arrives within 10 s.
- When the socket is down and the page is visible, it falls back to GET 30 s after the last box or GET, or 120 s once nothing has changed for 10 min. A GET due within 10 s of a reconnect is skipped when the last socket opened. No GETs while hidden.
- After a `hospital` box the viewer closes the socket and GETs every 10 min while visible for 2 h. A newer `live` box in that time resumes live following.
- Freshness lines:
  - "Live. Updated 12 s ago."
  - "Last heard from Dev's phone 6 min ago. The log may be behind." (after 7 min without a box)
  - "You're offline. Showing the log as of 3:41 am."
  - "Sent by Dev at 3:41 am. Ask for a new one to see later contractions." (snapshot links)
  - "Left for the hospital at 4:10 am."
  - "Dev stopped sharing this log. Showing it as of 3:41 am."
- After 10 min stale, the headline gets the prefix "As of 3:41 am: ".

## Request budget

One family with 3 viewers uses about 2,600 requests a day typically. Tests in `tests/share.test.ts` simulate a family checking in every 5 min for 24 h: one viewer on a link that drops every socket after 5 s stays under 3,000 requests, and 3 viewers with WebSocket blocked stay under the 15,000 read cap. The free plan allows 100,000 a day.

## Safety rules

Thresholds stay as they are pending doula review. This round changes wording and buttons only:
- a missed-tap hint
- the hospital button first on urgent cards
- "Start a new labor"
- event delete
- an optional doula
