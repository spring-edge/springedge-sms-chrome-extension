# SpringEdge Messaging for Chrome

[![Tests](https://github.com/spring-edge/springedge-chrome-extension/actions/workflows/ci.yml/badge.svg)](https://github.com/spring-edge/springedge-chrome-extension/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/spring-edge/springedge-chrome-extension)](https://github.com/spring-edge/springedge-chrome-extension/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**SMS and WhatsApp messaging from your browser**, through your [SpringEdge](https://www.springedge.com) account. Send DLT-approved SMS and WhatsApp templates from Chrome: a quick send from the toolbar, bulk sends from a CSV file, and delivery status for every message.

**Install from the [Chrome Web Store](https://chromewebstore.google.com/detail/kkocbflcbijpdgophmbopianlpbcfhbh)**, where the extension is listed as *SpringEdge SMS*. This repository holds the source of the published extension.

![Quick send](store-assets/01-quick-send.png)

## Features

- **Quick send** from the toolbar popup: pick a sender header and an approved template, fill the blanks, send to up to 10 numbers. Credit balance on the toolbar icon.
- **Right-click a phone number** on any page: `Send SMS to "<number>" with SpringEdge`.
- **Bulk send** in a browser tab: load a CSV or paste rows, map the phone column and each blank, check every row (invalid numbers, empty or too-long blanks, repeats, credits needed against your balance), then send with progress, pause and stop. Download the results as CSV.
- **Sent messages** list with delivery status.
- **WhatsApp (from 1.1.0):** approved WhatsApp templates with body values, header (text, or an image, video or PDF link) and button values; up to 10 numbers or a CSV; every row checked before sending; "Sent on WhatsApp" list with status.

## Compliance and safety built in

- No free text: messages are your approved DLT templates with the `{#var#}` blanks filled in (30 characters, one line each).
- Promotional headers need a consent tick and send only between 9 AM and 9 PM India time; a bulk send stops if 9 PM passes.
- A message whose answer was lost (network error or server error) is never resent: it is marked **Unconfirmed** and the run stops, so nobody gets a double SMS. WhatsApp sends carry an idempotency key per batch and number.
- Sends are paced under SpringEdge's rate limits; HTTP 429 waits and retries.
- Your API key stays in Chrome's local storage on your computer. The extension talks only to `web.springedge.com`, does not read the pages you visit, and has no analytics. Full policy: [store-assets/PRIVACY.md](store-assets/PRIVACY.md).

Permissions: `storage`, `contextMenus`, and host access to `https://web.springedge.com/*`.

## Getting started

1. Install the extension from the Chrome Web Store.
2. Open its **Settings** and paste your SpringEdge API key (developer section of [web.springedge.com](https://web.springedge.com)).
3. Click the toolbar icon, choose a sender and template, fill the blanks and send a test to your own number.
4. WhatsApp: open **WhatsApp** from the popup, enter your **Phone number ID** and **WABA ID** (SpringEdge panel: WhatsApp > Connections) and test the connection (it sends nothing).

You need a SpringEdge account with SMS credits, an approved sender ID and approved DLT templates ([sign up](https://www.springedge.com/signup)); for WhatsApp, WhatsApp turned on for the same account.

## Development

```
extension/        manifest, popup, bulk send page (app.*), WhatsApp page (wa.*), service worker
shared/           code used by every page; shared/whatsapp/ is the bundled SpringEdge WhatsApp JavaScript library
test/             node:test suites (templates, promotional window, CSV, bulk plan, WhatsApp against mock/server.mjs, store limits)
mock/server.mjs   stand-in for the SpringEdge SMS and WhatsApp API; nothing is sent
scripts/build.mjs builds dist/springedge-sms/ (load unpacked) and dist/springedge-sms-<version>.zip (Chrome Web Store),
                  plus dist/springedge-sms-firefox/ and dist/springedge-sms-firefox-<version>.zip (Firefox)
```

```sh
npm test          # Node 18 or newer
npm run build     # needs the zip command
```

Load unpacked: `chrome://extensions`, turn on Developer mode, **Load unpacked**, pick `dist/springedge-sms`. CI runs the tests on Node 18, 20, 22 and 24, checks that the build is complete and lints the Firefox build with Mozilla's validator.

### Firefox

The same code runs in Firefox 140 or newer (desktop). The build writes a Firefox manifest next to the Chrome one: the background runs as a module script instead of a service worker, and it adds the Gecko id `springedge-sms@springedge.com` and the data-collection declaration Firefox shows at install (the API key, phone numbers and message text, which go to SpringEdge only). The Chrome package is not changed by this.

Try it: `about:debugging#/runtime/this-firefox` > **Load Temporary Add-on** > pick `dist/springedge-sms-firefox/manifest.json`. Check it with `npx web-ext lint --source-dir dist/springedge-sms-firefox`. The Firefox version is not on addons.mozilla.org yet.

## Support

- Email: [contact@springedge.com](mailto:contact@springedge.com)
- Bugs and feature requests: [GitHub issues](https://github.com/spring-edge/springedge-chrome-extension/issues)
- Security issues: see [SECURITY.md](SECURITY.md)

## License

[MIT](LICENSE) © Spring Edge
