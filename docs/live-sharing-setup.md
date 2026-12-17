# Family sharing

Sharing needs no setup. On the family phone, open Share, tap "Let Maya follow" (or "Share a follow link" without a doula), agree once, and send the link. Share now shows the private follow link with Copy link, a preview and a QR code. Choose More options → Stop sharing to end live updates.

How it works:

1. Tapping Share creates a room on the phone: a random room id, a write token and a room key.
2. On each change, at most once per second, the phone locks the log with the room key (AES-256-GCM) and uploads it to the relay with the write token.
3. The follow link carries the room id and key after the `#`, so the key never reaches the relay. It also carries a snapshot for when the relay is unreachable.
4. The follow page loads from the network whenever it is online, and falls back to its cached copy offline. A new release reaches the follow page on its next load, even on a phone whose Toco app is still waiting to update.
5. The follow page receives each update over a WebSocket, or, when the socket is down, checks every 30 seconds (every 2 minutes once nothing has changed for 10 minutes) while the page is open.
6. Logging "Left for hospital", "Arrived at hospital" or "Baby born" sends a last update and ends sharing. "Stop sharing" deletes the room from the relay.

The relay sees the room id, a hash of the write token, the locked log and its size, and the time and IP address of each request. It cannot read names, times or notes, and it never sees phone numbers, which stay on the phone. It deletes a room 7 days after the last update.

Builds without `VITE_RELAY_URL` offer snapshot links only. The relay itself is described in `worker/README.md` and the design in `docs/superpowers/specs/2026-12-15-family-sharing-design.md`.
