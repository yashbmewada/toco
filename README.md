# Toco

[Open Toco](https://yashbmewada.github.io/toco/) in Safari on an iPhone, tap Share, then Add to Home Screen. Open the installed app to finish setup. Practice with made-up details before labor.

Toco times contractions and shows the pattern against your provider's rule (4-1-1 by default). It cannot measure dilation or diagnose labor. Follow your care team's instructions.

- The log stays on the phone. It works offline, and a CSV copy can be saved from Settings.
- The chart is drawn to time. Each box is one minute, with bold lines every 4, 5 or 6 minutes.
- Share sends a doula or family member a follow link. Their page updates within seconds until you leave for the hospital. Nothing leaves the phone until you share.

## Sharing and privacy

The phone locks the log with a key it creates. The relay stores only locked data, and the key travels only in the part of the link after `#`, which browsers never send to a server. Phone numbers never leave the phone. "Stop sharing" deletes the shared copy, and the relay deletes any room 7 days after its last update. [Family sharing](docs/live-sharing-setup.md) has the details.

The relay is a Cloudflare Worker on the free plan (`worker/`). Anyone with a follow link can read that family's log, so share it like you would a photo.

## Development

Use Node 22.

```
npm ci
npm test
npm run build
npx playwright install chromium webkit
npx playwright test
```

`npm run demo` serves a build on http://127.0.0.1:4173/toco/. Open `seed.html` there to fill the phone with a fictional family. Builds without `VITE_RELAY_URL` offer snapshot links only.

The relay has its own package and tests. See [worker/README.md](worker/README.md).

## Docs

- [How Toco works](docs/design/architecture.png), a one-page diagram
- [Family sharing](docs/live-sharing-setup.md)
- [Guidance for the doula](docs/guidance-for-doula.md)
- [Release checklist](docs/release-checklist.md) for real-phone rehearsals
