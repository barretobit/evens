# ⚖️ EVENS

**Expense Splitter**: Share costs with friends on trips, dinners or a shared home, and settle up with the fewest payments possible, in a clean dark UI. 🌙

[![Open WebApp](https://img.shields.io/badge/Open_WebApp-Evens-brightgreen.svg)](https://barretobit.github.io/evens/)

[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![HTML5](https://img.shields.io/badge/HTML-5-orange.svg)](https://developer.mozilla.org/en-US/docs/Web/HTML)
[![JavaScript](https://img.shields.io/badge/JavaScript-ES2020+-yellow.svg)](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
[![PWA](https://img.shields.io/badge/PWA-Installable-blueviolet.svg)](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps)

Free alternative to Splitwise and Tricount: **no logins, no accounts, no collecting your private data, no shenanigans**. I built it for myself, then found a way to share it with everyone.

Evens runs **entirely on your phone**. No app store, no sign up, no server: open the link, add it to your Home Screen, and it works **offline** on **Android and iPhone**.

## ✨ Features

### 🗂️ Splits

- Create a **split** for anything you share: a name, one currency and the people in it
- Pick a category so you can tell them apart at a glance:
  🧳 Trip · 🌴 Vacation · 🍴 Restaurant · 🏠 Home · 💑 Couple · 🎉 Event · 🧾 Other
- Rename it, change its category or currency, and add people anytime ✏️

### 🧾 Expenses

- Add an expense in seconds: **amount**, **what it was**, **who paid** and **who shares it** (everyone by default)
- Split **equally**, to the cent: the totals always add up 🎯
- Edit or delete anything later

### 💰 Balances & Settle Up

- See at a glance **who gets money back** and **who owes** 📊
- **Settle up** shows the **shortest list of payments** that evens everyone out 🤝
- Tap **Mark as paid** as each payment happens

### 🔗 Share With Friends

- Send a split as a **link** over WhatsApp, Telegram, email or anything else 📲
- Your friends open it, see the split and **save it** to their own phone
- Everyone can keep adding expenses and send the link back: Evens **merges the copies** and keeps every change, the newest edit wins 🔄
- Got a link some other way? **Paste it** into the app to open it

### 📦 Backup

- **Export** all your splits to one file, and **import** them again on any phone 💾

---

## 🔒 PRIVACY: Your Splits Never Leave Your Phone

- ✅ **No accounts, no logins, no tracking, no analytics, no cookies**
- ✅ Your splits are stored **only on your device**, never on a server
- ✅ A shared link carries the split **inside the link itself**: GitHub, which hosts the app, never sees it
- ✅ No ads, no third-party scripts, fonts or trackers
- ✅ Every shared link is **checked carefully** before anything is shown or saved

> ⚠️ **Anyone who has a split link can read that split.** Share it only with the people in it.

Delete the app (or clear your browser data) and your splits are gone for good. **What's yours stays yours.** 🔐

---

## 🚀 Getting Started

### Just use it

The app is hosted on GitHub Pages, nothing to download:

```
https://barretobit.github.io/evens/
```

Open the link, create your first split, and you're in.

### 📲 Install it on your phone

- **Android (Chrome):** open the app and tap **Install** at the top, or open the browser menu and tap **Install app** / **Add to Home screen**
- **iPhone (Safari):** open the app, tap **Share**, then **Add to Home Screen**

> 🍏 **iPhone tips:**
>
> - Links tapped in a chat open in Safari, not in the installed app, and the two keep separate data. To bring a split into the installed app, copy the link and paste it into **Open a shared link** on the app's home screen.
> - Safari may delete data of websites you haven't opened for 7 days. Installing the app to the Home Screen avoids that. Export a backup now and then.

---

## 🧰 Tech Stack

| Layer       | Technology                                                 |
| ----------- | ---------------------------------------------------------- |
| 🏠 Hosting  | GitHub Pages (static, free, HTTPS)                         |
| 🎨 Frontend | HTML5 · CSS3 · Vanilla JavaScript (no framework, no build) |
| 📂 Storage  | Your device only (browser storage)                         |
| 🔗 Sharing  | The whole split, compressed into the link                  |
| 📴 Offline  | Service worker, installable as an app (PWA)                |
| 🧪 Tests    | Node.js 22+ built-in test runner                           |

---

## 📁 Repository Layout

```
evens/
├── index.html            # the app page
├── manifest.json         # app name, icons and colors for installing
├── sw.js                 # offline support (bump CACHE when the list of cached files changes)
├── assets/
│   ├── app.js            # screens and buttons
│   ├── logic.js          # the money math: splitting, balances, settle up, sharing, merging
│   ├── style.css         # dark theme
│   ├── icons/            # app icons
│   └── og.png            # preview image shown when the link is shared
├── tools/make-icons.mjs  # makes the icons and og.png (node tools/make-icons.mjs)
└── tests/                # checks for the money math, links and merging (node --test)
```

To try it locally, serve the folder with any static server (for example `python -m http.server 8080`) and open http://localhost:8080/.

## 📜 License & Disclaimer

[MIT](LICENSE). Evens is a **calculator for shared costs**, not a payment app: it never moves money. 🚫💳
Your splits live only on your phone, so **export a backup** now and then if they matter to you. 🛟

---

Made with 💚 by João Barreto (linkedin.com/in/barretobit).
