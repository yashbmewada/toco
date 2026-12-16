# Toco

[Open Toco](https://yashbmewada.github.io/toco/) in Safari and add it to your home screen. Open the installed app to finish setup. Practice with fictional details before use.

Toco times contractions and describes recorded patterns. It cannot determine cervical dilation or diagnose labor. Follow your care team's instructions.

- The timer saves on this device. The chart uses one minute per box. Choose bold lines every four, five or six minutes in Settings.
- [Live sharing setup](docs/live-sharing-setup.md) explains the optional private Sheet. A visible reader checks for changes every five seconds. Keep links and backups private.
- [Release checklist](docs/release-checklist.md) covers real-device testing.

## Development

Use Node 22 and run `npm ci`, `npm test`, `npm run build`, `npx playwright install chromium webkit` and `npx playwright test`. Run `npm run preview` to open the build locally.

GitHub Pages serves the root of the gh-pages branch. Publish only the contents of dist and a .nojekyll file there after testing. The example deployment workflow in docs is inactive.
