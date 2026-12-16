# toco-relay

A Cloudflare Worker that relays a family's encrypted labor log to the people following it. Each room is one SQLite-backed Durable Object that keeps the latest sealed box, the SHA-256 of the room's write token and a few timestamps. The room key stays in the viewer link fragment, so the relay never sees a readable log. The API contract is the "Relay API" section of `docs/superpowers/specs/2026-12-15-family-sharing-design.md`.

`src/index.ts` handles CORS, routing and room id checks. `src/room.ts` holds `RoomCore`, which has every room rule and no Workers dependency, plus the `Room` Durable Object that wires it to storage, alarms and hibernating WebSockets.

## One-time setup for the owner

1. Create a free Cloudflare account at dash.cloudflare.com. It needs an email address and no card.
2. `cd worker && npm install && npx wrangler login`
3. `npx wrangler deploy`
4. Copy the `https://toco-relay.<your-subdomain>.workers.dev` URL it prints and build the app with `VITE_RELAY_URL` set to it.

To allow another app origin, edit `ALLOWED_ORIGINS` in `wrangler.jsonc` and deploy again.

## Tests

`cd worker && npx tsc --noEmit && npx vitest run`

The tests run in plain Node against `RoomCore` with fake storage, clock and sockets, and against the Worker with a fake `ROOM` namespace.

## Free-plan limits it is designed around

- 100,000 Worker requests a day across all rooms. Each room allows 15,000 reads (GETs, WebSocket connects, and PUT or DELETE without the right token) and 5,000 writes (PUT or DELETE with the right token) per UTC day, then answers 429 `{ "budget": true }`. Preflight is answered by the Worker with a one-day `Access-Control-Max-Age` so browsers rarely repeat it.
- Durable Objects must use SQLite storage (`new_sqlite_classes`), and every row written counts. A PUT writes one row. The request counter is written once per 100 requests, and the retention alarm is set once and re-armed only when it fires.
- WebSockets use the Hibernation API, and `ping` gets `pong` from the auto-response, so idle viewers cost no duration.
- Rooms delete themselves 7 days after the last PUT, and a deleted room's tombstone goes 7 days after the delete, so storage stays small.
- Bodies over 64 KB are refused.

If the daily Worker request limit is hit, Cloudflare returns errors until midnight UTC. The plan cannot bill.
