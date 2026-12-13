# Evens

Free alternative to Splitwise and Tricount: no logins, no accounts, no collecting your private data, no shenanigans. I built it for myself, then found a way to share it with everyone.

**Live app:** https://barretobit.github.io/evens

## Features

- Splits: a name, a category (trip, vacation, restaurant, home, couple, event or other), one currency and a list of people.
- Expenses: amount, description, who paid, and who shares it (everyone by default). Equal split, edit and delete.
- Balances: who gets money back and who owes.
- Settle up: the shortest list of payments that evens everyone out (at most one fewer than the number of people). "Mark as paid" records each payment.
- Share a split as a link (WhatsApp, Telegram, anything). Opening the link shows the split and offers to save it. If you already have that split, the two copies are merged.
- Paste a link into the app to import it.
- Backup: export all splits to a JSON file and import them again.
- Works offline, installs on Android and iPhone, light and dark themes.

## How it works

There is no server and no database. Each split is stored on your device (in the browser's `localStorage`). The code and the storage keys call a split a "trip", its original name.

When you share a split, all of it is packed into the link:

```
https://barretobit.github.io/evens/#2.<payload>
```

`2` is the format version (version 2 added the category; links of version 1 still open, as trips). The payload is compact JSON, compressed with deflate and written in base64url. A split with 4 people and 50 expenses makes a link of about 1,700 characters.

Everything after `#` stays in the browser: it is never sent to the web server, so GitHub, which hosts the app, never sees your splits.

Two people can edit the same split on their own phones and share it back and forth. Every expense and person carries the time of its last change, and deletes are remembered, so merging two copies keeps everything and the newest edit of each item wins. Merging gives the same result on every phone, in any order.

Money is stored as whole cents (or the currency's smallest unit), never as fractions. When an amount doesn't divide evenly, the leftover cents go to the first people in the split's list, so shares always add up to the total.

## Privacy

- No accounts, no logins, no analytics, no cookies, no third-party scripts, fonts or CDNs.
- Your splits stay on your device and travel only inside links you choose to share.
- **Anyone who has a split link can read that split.** Share it only with the people in it.
- Shared links are treated as untrusted: they are validated strictly before anything is shown or saved.
- On iPhone, Safari may delete data of websites you haven't opened for 7 days. Installing the app to the Home Screen avoids that. Export a backup now and then.

## Install

**Android (Chrome):** open the app and tap **Install** at the top, or use the browser menu, then **Install app** / **Add to Home screen**.

**iPhone (Safari):** open the app, tap the **Share** button, then **Add to Home Screen**.

On iPhone, links you tap in a chat open in Safari, not in the installed app, and the two keep separate data. To bring a shared split into the installed app, copy the link and paste it into **Open a shared link** on the app's home screen.

## Development

Plain HTML, CSS and JavaScript modules. No framework, no dependencies, no build step.

```
index.html          app shell, Content-Security-Policy, link-preview tags
manifest.json       PWA manifest
sw.js               service worker: network first, cache fallback, works offline
assets/app.js       user interface
assets/logic.js     pure logic: money, splitting, balances, settle up, merge, link format, validation
assets/style.css    styles
assets/icons/       app icons
assets/og.png       link-preview image
tools/make-icons.mjs  generates the icons and og.png (node tools/make-icons.mjs)
tests/              tests for assets/logic.js
```

Run locally with any static server, for example:

```
python -m http.server 8080
```

Then open http://localhost:8080/.

### Tests

Needs Node.js 22 or later. From the repository root:

```
node --test
```

This runs every `tests/*.test.mjs` file: rounding, balances, settle-up, link round trip and size, merging, and the validator.

## Deploy

The app is served by GitHub Pages from the `main` branch, root folder. Pushing to `main` deploys it.

When you change the list of files the service worker caches, bump `CACHE` in `sw.js` (for example `evens-v2`), so old caches are cleared.

## License

[MIT](LICENSE)
