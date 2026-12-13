// Evens UI. Every element is built with h(), which puts text in through text nodes and
// attributes only: user text never goes through innerHTML.
import * as L from "./logic.js";

const REPO_URL = "https://github.com/barretobit/evens";
const DESCRIPTION =
  "Free alternative to Splitwise and Tricount: no logins, no accounts, no collecting your private data, no shenanigans. I built it for myself, then found a way to share it with everyone.";
const TRIP_PREFIX = "evens.trip.";
const PREFS_KEY = "evens.prefs";

const app = document.getElementById("app");

// ---------- DOM helpers ----------

function append(parent, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    parent.append(child instanceof Node ? child : String(child));
  }
}

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  let value;
  for (const [key, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (key === "class") el.className = v;
    else if (key.startsWith("on")) el.addEventListener(key.slice(2), v);
    else if (key === "value") value = v;
    else if (key === "checked") el.checked = true;
    else el.setAttribute(key, v === true ? "" : String(v));
  }
  append(el, children);
  if (value !== undefined) el.value = value; // after children, so a <select> has its options
  return el;
}

function frag(...children) {
  const f = document.createDocumentFragment();
  append(f, children);
  return f;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const clean = (s) => s.replace(/\s+/g, " ").trim();

function messageOf(err) {
  if (err instanceof L.ValidationError) return err.message;
  console.error(err);
  return "Something went wrong.";
}

let toastTimer;
function toast(message, isError = false) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.className = isError ? "toast error" : "toast";
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), isError ? 4500 : 2500);
}

// Enter in a text field moves to the next one; on the last one it submits the form.
function enterMovesNext(form) {
  form.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing || e.target.tagName !== "INPUT") return;
    const fields = [...form.querySelectorAll('input[type="text"], input:not([type])')];
    const i = fields.indexOf(e.target);
    if (i >= 0 && i < fields.length - 1) {
      e.preventDefault();
      fields[i + 1].focus();
    }
  });
  return form;
}

// ---------- storage: one localStorage key per trip ----------

let persistAsked = false;

const store = {
  list() {
    const trips = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(TRIP_PREFIX)) continue;
        const trip = this.get(key.slice(TRIP_PREFIX.length));
        if (trip) trips.push(trip);
      }
    } catch (err) {
      console.error(err);
    }
    return trips;
  },
  get(id) {
    try {
      const raw = localStorage.getItem(TRIP_PREFIX + id);
      return raw ? L.validateTrip(JSON.parse(raw)) : null;
    } catch (err) {
      // Left untouched in storage: a later version may be able to read it.
      console.warn(`Skipping unreadable trip ${id}`, err);
      return null;
    }
  },
  put(trip) {
    try {
      localStorage.setItem(TRIP_PREFIX + trip.id, JSON.stringify(trip));
    } catch {
      toast("Couldn't save: this browser's storage is full or blocked.", true);
      return false;
    }
    shareLink = null;
    if (!persistAsked) {
      persistAsked = true;
      navigator.storage?.persist?.().catch(() => {});
    }
    return true;
  },
  remove(id) {
    try {
      localStorage.removeItem(TRIP_PREFIX + id);
    } catch {}
  },
};

function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY));
    return p && typeof p === "object" && !Array.isArray(p) ? p : {};
  } catch {
    return {};
  }
}

const prefs = loadPrefs();

function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}

// ---------- names and labels ----------

function memberName(trip, id) {
  const m = trip.members.find((x) => x.id === id);
  if (!m) return "Unknown";
  return m.deleted ? `${m.name} (removed)` : m.name;
}

function namesSummary(members) {
  if (!members.length) return "No people yet";
  const names = members.slice(0, 3).map((m) => m.name).join(", ");
  return members.length > 3 ? `${names} +${members.length - 3}` : names;
}

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

function splitLabel(trip, e) {
  const live = L.liveMembers(trip);
  if (e.split.length === 1) return `for ${memberName(trip, e.split[0])}`;
  if (e.split.length === live.length && live.every((m) => e.split.includes(m.id))) return "split by all";
  return `split by ${e.split.length}`;
}

function currencySymbol(currency) {
  try {
    const parts = new Intl.NumberFormat(undefined, { style: "currency", currency }).formatToParts(0);
    return parts.find((p) => p.type === "currency")?.value || currency;
  } catch {
    return currency;
  }
}

const COMMON_CURRENCIES = ["AUD", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "EUR", "GBP", "HKD", "HUF", "INR", "JPY", "MXN", "NOK", "NZD", "PLN", "SEK", "SGD", "USD", "ZAR"];

function currencySelect(value, id) {
  let codes = [];
  try {
    codes = Intl.supportedValuesOf("currency");
  } catch {}
  if (!codes.length) codes = COMMON_CURRENCIES;
  if (!codes.includes(value)) codes = [value, ...codes];
  let names = null;
  try {
    names = new Intl.DisplayNames(undefined, { type: "currency" });
  } catch {}
  return h(
    "select",
    { id, value },
    codes.map((c) => h("option", { value: c }, names ? `${c} · ${names.of(c)}` : c)),
  );
}

// ---------- categories ----------
// The app says "split" for what the code calls a trip. Each split has one of these categories.

const CATEGORIES = [
  { key: "trip", emoji: "🧳", label: "Trip", example: "Lisbon 2026" },
  { key: "vacation", emoji: "🌴", label: "Vacation", example: "Algarve in August" },
  { key: "restaurant", emoji: "🍴", label: "Restaurant", example: "Friday dinner" },
  { key: "home", emoji: "🏠", label: "Home", example: "Our flat" },
  { key: "couple", emoji: "💑", label: "Couple", example: "Ana and Bo" },
  { key: "event", emoji: "🎉", label: "Event", example: "Ana's birthday" },
  { key: "other", emoji: "🧾", label: "Other", example: "Football team" },
];

// A key from a newer version of the app shows as "Other", but is kept as it is.
function categoryOf(key) {
  return CATEGORIES.find((c) => c.key === key) || { ...CATEGORIES[CATEGORIES.length - 1], key };
}

function categorySelect(value, id) {
  const known = CATEGORIES.some((c) => c.key === value);
  const options = CATEGORIES.map((c) => h("option", { value: c.key }, `${c.emoji} ${c.label}`));
  if (!known) options.unshift(h("option", { value }, `${categoryOf(value).emoji} Other`));
  return h("select", { id, value }, options);
}

// ---------- routing: history entries, so Android's back button works ----------

let route = { view: "home", depth: 0 };
let incoming = null; // { trip } or { error }, plus fromHash

function go(next) {
  route = { ...next, depth: (route.depth || 0) + 1 };
  history.pushState(route, "");
  render();
}

function swap(next, url) {
  route = { ...next, depth: route.depth || 0 };
  history.replaceState(route, "", url);
  render();
}

function back() {
  if (route.depth > 0) history.back();
  else swap({ view: "home" });
}

window.addEventListener("popstate", (e) => {
  route = e.state && e.state.view ? e.state : { view: "home", depth: 0 };
  render();
});

window.addEventListener("hashchange", () => {
  if (L.hasPayload(location.hash)) openHashLink();
});

const views = {
  home: viewHome,
  new: viewNewTrip,
  trip: viewTrip,
  expense: viewExpense,
  incoming: viewIncoming,
  about: viewAbout,
};

function render() {
  const node = (views[route.view] || viewHome)();
  if (!node) return; // the view redirected somewhere else
  app.replaceChildren(node);
  window.scrollTo(0, 0);
  app.querySelector("[data-autofocus]")?.focus();
}

function topbar({ title, onBack, actions = [] }) {
  return h(
    "header",
    { class: "topbar" },
    onBack ? h("button", { class: "icon-btn back", type: "button", "aria-label": "Back", onclick: onBack }, "‹") : null,
    title === null
      ? h("h1", {}, h("span", { class: "brand" }, h("img", { src: "assets/icons/icon-192.png", alt: "" }), "Evens"))
      : h("h1", {}, title),
    actions,
  );
}

// ---------- install (Android prompt, iOS hint) ----------

let installPrompt = null;
const isIOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () =>
  navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches;

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  document.getElementById("install-btn")?.removeAttribute("hidden");
});

window.addEventListener("appinstalled", () => {
  installPrompt = null;
  document.getElementById("install-btn")?.setAttribute("hidden", "");
});

async function install() {
  const prompt = installPrompt;
  if (!prompt) return;
  installPrompt = null;
  document.getElementById("install-btn")?.setAttribute("hidden", "");
  await prompt.prompt();
  try {
    await prompt.userChoice;
  } catch {}
}

function iosHint() {
  if (!isIOS || isStandalone() || prefs.iosHintDismissed) return null;
  const box = h(
    "aside",
    { class: "hint" },
    h("p", {}, h("strong", {}, "Install Evens: "), "tap the Share button, then ", h("strong", {}, "Add to Home Screen"), "."),
    h(
      "button",
      {
        class: "icon-btn",
        type: "button",
        "aria-label": "Dismiss",
        onclick: () => {
          prefs.iosHintDismissed = true;
          savePrefs();
          box.remove();
        },
      },
      "✕",
    ),
  );
  return box;
}

// ---------- home ----------

function viewHome() {
  const trips = store.list().sort((a, b) => L.lastActivity(b) - L.lastActivity(a));
  const installBtn = h(
    "button",
    { class: "icon-btn accent", type: "button", id: "install-btn", hidden: !installPrompt, onclick: install },
    "Install",
  );
  const aboutBtn = h("button", { class: "icon-btn", type: "button", onclick: () => go({ view: "about" }) }, "About");
  return frag(
    topbar({ title: null, actions: [installBtn, aboutBtn] }),
    iosHint(),
    trips.length
      ? [h("h2", { class: "section-title" }, "My splits"), h("ul", { class: "list" }, trips.map(tripRow))]
      : h(
          "div",
          { class: "card empty" },
          h("strong", {}, "No splits yet"),
          "Create one for a trip, a dinner or a shared home, or open a link a friend shared with you.",
        ),
    importCard(),
    backupCard(),
    h("button", { class: "btn btn-primary fab", type: "button", onclick: () => go({ view: "new" }) }, "+ New split"),
  );
}

function tripRow(trip) {
  const count = L.liveExpenses(trip).filter((e) => e.kind === "expense").length;
  const category = categoryOf(trip.category);
  return h(
    "li",
    {},
    h(
      "button",
      { class: "row", type: "button", onclick: () => go({ view: "trip", id: trip.id, tab: "expenses" }) },
      h("span", { class: "row-icon", role: "img", "aria-label": category.label }, category.emoji),
      h(
        "div",
        { class: "row-main" },
        h("div", { class: "row-title" }, trip.name),
        h("div", { class: "row-sub" }, `${namesSummary(L.liveMembers(trip))} · ${plural(count, "expense")}`),
      ),
      h("div", { class: "row-end" }, L.formatMoney(L.tripTotal(trip), trip.currency)),
    ),
  );
}

function importCard() {
  const input = h("input", {
    type: "text",
    id: "import-link",
    placeholder: "Paste a split link",
    autocomplete: "off",
    autocapitalize: "off",
    spellcheck: "false",
    enterkeyhint: "go",
    "aria-label": "Split link",
  });
  const error = h("p", { class: "error", role: "alert" });
  const form = h(
    "form",
    {
      class: "inline-form",
      onsubmit: async (e) => {
        e.preventDefault();
        error.textContent = "";
        try {
          incoming = { trip: await L.decodeTrip(input.value), fromHash: false };
          go({ view: "incoming" });
        } catch (err) {
          error.textContent = messageOf(err);
        }
      },
    },
    input,
    h("button", { class: "btn btn-primary", type: "submit" }, "Open"),
  );
  return h(
    "section",
    { class: "card" },
    h("h2", {}, "Open a shared link"),
    h(
      "p",
      { class: "muted" },
      "On iPhone, links from chats open in Safari, not in the installed app. Copy the link and paste it here.",
    ),
    form,
    error,
  );
}

function backupCard() {
  const file = h("input", {
    type: "file",
    accept: ".json,application/json",
    class: "visually-hidden",
    tabindex: "-1",
    "aria-hidden": "true",
    onchange: () => importBackup(file),
  });
  return h(
    "section",
    { class: "card" },
    h("h2", {}, "Backup"),
    h("p", { class: "muted" }, "Save all your splits to a file, or restore them from one. Restoring merges with what's here."),
    h(
      "div",
      { class: "actions two" },
      h("button", { class: "btn", type: "button", onclick: exportBackup }, "Export"),
      h("button", { class: "btn", type: "button", onclick: () => file.click() }, "Import"),
    ),
    file,
  );
}

async function exportBackup() {
  const trips = store.list();
  if (!trips.length) return toast("No splits to back up yet.");
  const name = `evens-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const json = JSON.stringify(L.makeBackup(trips, Date.now()), null, 1);
  const blob = new Blob([json], { type: "application/json" });
  // iPhone home-screen apps can't always download; the share sheet can save to Files.
  if (isIOS && typeof File === "function") {
    const file = new File([blob], name, { type: "application/json" });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (err) {
        if (err.name === "AbortError") return;
      }
    }
  }
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  toast(`Saved ${name}`);
}

async function importBackup(input) {
  const file = input.files && input.files[0];
  input.value = "";
  if (!file) return;
  try {
    if (file.size > L.LIMITS.backupBytes) throw new L.ValidationError("This backup file is too large.");
    const trips = L.parseBackup(await file.text());
    for (const trip of trips) {
      const local = store.get(trip.id);
      if (!store.put(local ? L.validateTrip(L.mergeTrips(local, trip)) : trip)) return;
    }
    toast(`Imported ${plural(trips.length, "split")}.`);
    render();
  } catch (err) {
    toast(messageOf(err), true);
  }
}

// ---------- new split ----------

function findDuplicate(names) {
  const seen = new Set();
  for (const n of names) {
    const key = n.toLocaleLowerCase();
    if (seen.has(key)) return n;
    seen.add(key);
  }
  return null;
}

function nameInput(placeholder, value = "") {
  return h("input", {
    type: "text",
    maxlength: L.LIMITS.memberName,
    placeholder,
    value,
    autocomplete: "off",
    autocapitalize: "words",
    enterkeyhint: "next",
    "aria-label": "Name",
  });
}

function viewNewTrip() {
  const error = h("p", { class: "error", role: "alert" });
  const tripName = h("input", {
    type: "text",
    id: "trip-name",
    maxlength: L.LIMITS.tripName,
    placeholder: categoryOf(prefs.category || L.DEFAULT_CATEGORY).example,
    autocomplete: "off",
    autocapitalize: "sentences",
    enterkeyhint: "next",
    "data-autofocus": true,
  });
  const startCategory = categoryOf(prefs.category || L.DEFAULT_CATEGORY).key;
  const categories = h(
    "div",
    {
      class: "chips",
      role: "radiogroup",
      "aria-label": "Category",
      onchange: () => (tripName.placeholder = categoryOf(chosenCategory()).example),
    },
    CATEGORIES.map((c) =>
      h(
        "label",
        { class: "chip" },
        h("input", { type: "radio", name: "category", value: c.key, checked: c.key === startCategory }),
        h("span", {}, `${c.emoji} ${c.label}`),
      ),
    ),
  );
  const chosenCategory = () => categories.querySelector("input:checked")?.value || L.DEFAULT_CATEGORY;
  const currency = currencySelect(prefs.currency || "EUR", "trip-currency");
  const people = h("div", { class: "stack" }, nameInput("Your name"), nameInput("A friend's name"));
  const addPerson = () => {
    if (people.children.length >= L.LIMITS.members) return;
    const input = nameInput("Another name");
    people.append(input);
    input.focus();
  };

  const submit = (e) => {
    e.preventDefault();
    error.textContent = "";
    const name = clean(tripName.value);
    const names = [...people.querySelectorAll("input")].map((i) => clean(i.value)).filter(Boolean);
    if (!name) return (error.textContent = "Give it a name.");
    if (!names.length) return (error.textContent = "Add at least one person.");
    const dup = findDuplicate(names);
    if (dup) return (error.textContent = `"${dup}" is on the list twice.`);
    try {
      const category = chosenCategory();
      const trip = L.createTrip({ name, category, currency: currency.value, memberNames: names }, Date.now());
      if (!store.put(trip)) return;
      prefs.currency = currency.value;
      prefs.category = category;
      savePrefs();
      swap({ view: "trip", id: trip.id, tab: "expenses" });
    } catch (err) {
      error.textContent = messageOf(err);
    }
  };

  return frag(
    topbar({ title: "New split", onBack: back }),
    enterMovesNext(
      h(
        "form",
        { onsubmit: submit, novalidate: true },
        h("div", { class: "field" }, h("span", { class: "label" }, "Category"), categories),
        h("div", { class: "field" }, h("label", { for: "trip-name" }, "Name"), tripName),
        h("div", { class: "field" }, h("label", { for: "trip-currency" }, "Currency"), currency),
        h(
          "div",
          { class: "field" },
          h("span", { class: "label" }, "People"),
          people,
          h("button", { class: "btn btn-ghost", type: "button", onclick: addPerson }, "+ Add person"),
        ),
        error,
        h("div", { class: "bottom-bar" }, h("button", { class: "btn btn-primary btn-block", type: "submit" }, "Create split")),
      ),
    ),
  );
}

// ---------- split ----------

let shareLink = null; // { id, url } once encoded
let shareToken = null;

function appUrl() {
  return location.origin + location.pathname;
}

// Encode ahead of time, so the Share tap can call navigator.share right away (iOS wants the
// call to happen during the tap).
function prepareShareLink(trip) {
  const token = (shareToken = {});
  shareLink = null;
  L.encodeTrip(trip)
    .then((payload) => {
      if (shareToken === token) shareLink = { id: trip.id, url: `${appUrl()}#${payload}` };
    })
    .catch(() => {});
}

async function shareTrip(tripId) {
  const trip = store.get(tripId);
  if (!trip) return;
  let url = shareLink && shareLink.id === tripId ? shareLink.url : null;
  if (!url) {
    try {
      url = `${appUrl()}#${await L.encodeTrip(trip)}`;
    } catch (err) {
      return toast(messageOf(err), true);
    }
  }
  if (navigator.share) {
    try {
      await navigator.share({ title: `${trip.name} on Evens`, text: `${trip.name}: our shared expenses on Evens`, url });
      return;
    } catch (err) {
      if (err.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast("Link copied. Paste it in your group chat.");
  } catch {
    window.prompt("Copy this link:", url);
  }
}

function viewTrip() {
  const trip = store.get(route.id);
  if (!trip) {
    toast("That split isn't on this device.", true);
    swap({ view: "home" });
    return null;
  }
  const tab = ["expenses", "balances", "people"].includes(route.tab) ? route.tab : "expenses";
  prepareShareLink(trip);
  const tabs = h(
    "div",
    { class: "tabs", role: "tablist" },
    [
      ["expenses", "Expenses"],
      ["balances", "Balances"],
      ["people", "People"],
    ].map(([key, label]) =>
      h(
        "button",
        { type: "button", role: "tab", "aria-selected": String(key === tab), onclick: () => swap({ ...route, tab: key }) },
        label,
      ),
    ),
  );
  const body = tab === "expenses" ? expensesTab(trip) : tab === "balances" ? balancesTab(trip) : peopleTab(trip);
  const shareBtn = h("button", { class: "icon-btn accent", type: "button", onclick: () => shareTrip(trip.id) }, "Share");
  return frag(
    topbar({ title: trip.name, onBack: back, actions: [shareBtn] }),
    tabs,
    body,
    L.liveMembers(trip).length
      ? h("button", { class: "btn btn-primary fab", type: "button", onclick: () => go({ view: "expense", id: trip.id }) }, "+ Expense")
      : null,
  );
}

function expensesTab(trip) {
  const list = L.liveExpenses(trip).sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
  const count = list.filter((e) => e.kind === "expense").length;
  const summary = h(
    "section",
    { class: "card summary" },
    h("div", {}, h("div", { class: "muted" }, "Total spent"), h("div", { class: "big" }, L.formatMoney(L.tripTotal(trip), trip.currency))),
    h("div", { class: "muted" }, plural(count, "expense")),
  );
  if (!list.length) {
    return frag(summary, h("div", { class: "card empty" }, h("strong", {}, "No expenses yet"), "Tap + Expense to add the first one."));
  }
  return frag(summary, h("ul", { class: "list" }, list.map((e) => expenseRow(trip, e))));
}

function expenseRow(trip, e) {
  const isPayment = e.kind === "transfer";
  const date = dateFormat.format(e.createdAt);
  const title = isPayment ? `${memberName(trip, e.payer)} paid ${memberName(trip, e.split[0])}` : e.desc || "Expense";
  const sub = isPayment ? `Payment · ${date}` : `${memberName(trip, e.payer)} paid · ${splitLabel(trip, e)} · ${date}`;
  return h(
    "li",
    {},
    h(
      "button",
      { class: "row", type: "button", onclick: () => go({ view: "expense", id: trip.id, eid: e.id }) },
      h("div", { class: "row-main" }, h("div", { class: "row-title" }, title), h("div", { class: "row-sub" }, sub)),
      h("div", { class: isPayment ? "row-end muted" : "row-end" }, L.formatMoney(e.amount, trip.currency)),
    ),
  );
}

function balancesTab(trip) {
  const balances = L.computeBalances(trip);
  const shown = L.sortedMembers(trip).filter((m) => !m.deleted || balances.get(m.id) !== 0);
  const rows = shown.map((m) => {
    const v = balances.get(m.id);
    return h(
      "li",
      {},
      h(
        "div",
        { class: "row" },
        h(
          "div",
          { class: "row-main" },
          h("div", { class: m.deleted ? "row-title removed" : "row-title" }, memberName(trip, m.id)),
          h("div", { class: "row-sub" }, v > 0 ? "gets back" : v < 0 ? "owes" : "is even"),
        ),
        h("div", { class: v > 0 ? "row-end pos" : v < 0 ? "row-end neg" : "row-end muted" }, v ? L.formatMoney(Math.abs(v), trip.currency) : "–"),
      ),
    );
  });
  const transfers = L.settleUp(trip);
  const settle = transfers.length
    ? h(
        "ul",
        { class: "list" },
        transfers.map((t) =>
          h(
            "li",
            {},
            h(
              "div",
              { class: "row" },
              h(
                "div",
                { class: "row-main" },
                h("div", { class: "row-title" }, `${memberName(trip, t.from)} pays ${memberName(trip, t.to)}`),
                h("div", { class: "row-sub money" }, L.formatMoney(t.amount, trip.currency)),
              ),
              h("button", { class: "btn btn-small", type: "button", onclick: () => markPaid(trip.id, t) }, "Mark as paid"),
            ),
          ),
        ),
      )
    : h("div", { class: "card empty" }, h("strong", {}, "Everyone is even"), "Nothing to settle.");
  return frag(
    h("h2", { class: "section-title" }, "Balances"),
    rows.length ? h("ul", { class: "list" }, rows) : null,
    h("h2", { class: "section-title" }, "Settle up"),
    settle,
    transfers.length
      ? h("p", { class: "hint-line" }, `${plural(transfers.length, "payment")} settle everything. Mark each one as paid once it's done.`)
      : null,
  );
}

function markPaid(tripId, transfer) {
  const trip = store.get(tripId);
  if (!trip) return;
  try {
    if (!store.put(L.addTransfer(trip, transfer, Date.now()))) return;
    toast(`Recorded: ${memberName(trip, transfer.from)} paid ${memberName(trip, transfer.to)} ${L.formatMoney(transfer.amount, trip.currency)}`);
    render();
  } catch (err) {
    toast(messageOf(err), true);
  }
}

function peopleTab(trip) {
  const error = h("p", { class: "error", role: "alert" });

  const tripName = h("input", { type: "text", id: "trip-name", value: trip.name, maxlength: L.LIMITS.tripName, autocomplete: "off" });
  const category = categorySelect(trip.category, "trip-category");
  const currency = currencySelect(trip.currency, "trip-currency");
  const saveTrip = () => {
    error.textContent = "";
    const current = store.get(trip.id);
    if (!current) return;
    const name = clean(tripName.value);
    if (!name) {
      tripName.value = current.name;
      return (error.textContent = "The split needs a name.");
    }
    const hasExpenses = L.liveExpenses(current).length > 0;
    if (hasExpenses && L.currencyDigits(currency.value) !== L.currencyDigits(current.currency)) {
      currency.value = current.currency;
      return (error.textContent = `${current.currency} and that currency use different decimals, so amounts would change. Pick another one.`);
    }
    if (name === current.name && category.value === current.category && currency.value === current.currency) return;
    try {
      const next = L.updateTrip(current, { name, category: category.value, currency: currency.value }, Date.now());
      if (!store.put(next)) return;
      prepareShareLink(next);
      app.querySelector(".topbar h1").textContent = next.name;
      toast("Saved");
    } catch (err) {
      error.textContent = messageOf(err);
    }
  };
  tripName.addEventListener("change", saveTrip);
  category.addEventListener("change", saveTrip);
  currency.addEventListener("change", saveTrip);

  const members = L.liveMembers(trip);
  const rows = members.map((m) => {
    const input = h("input", { type: "text", value: m.name, maxlength: L.LIMITS.memberName, autocomplete: "off", "aria-label": `Name of ${m.name}` });
    input.addEventListener("change", () => renamePerson(trip.id, m.id, input, error));
    const inUse = L.memberInUse(trip, m.id);
    return h(
      "li",
      {},
      h(
        "div",
        { class: "member-row" },
        input,
        h(
          "button",
          {
            class: "btn btn-small btn-danger",
            type: "button",
            disabled: inUse,
            "aria-label": `Remove ${m.name}`,
            onclick: () => removePerson(trip.id, m.id),
          },
          "Remove",
        ),
      ),
    );
  });

  const addInput = h("input", {
    type: "text",
    id: "add-person",
    placeholder: "Add a person",
    maxlength: L.LIMITS.memberName,
    autocomplete: "off",
    autocapitalize: "words",
    enterkeyhint: "done",
    "aria-label": "New person's name",
  });
  const addForm = h(
    "form",
    {
      class: "inline-form",
      onsubmit: (e) => {
        e.preventDefault();
        addPerson(trip.id, addInput, error);
      },
    },
    addInput,
    h("button", { class: "btn btn-primary", type: "submit" }, "Add"),
  );

  const deleteTrip = () => {
    if (!window.confirm(`Delete "${trip.name}" from this device? People you shared it with keep their copy.`)) return;
    store.remove(trip.id);
    toast("Split deleted from this device.");
    back();
  };

  return frag(
    h("h2", { class: "section-title" }, "People"),
    members.length ? h("ul", { class: "list" }, rows) : null,
    h("div", { class: "field" }, addForm),
    error,
    members.some((m) => L.memberInUse(trip, m.id))
      ? h("p", { class: "hint-line" }, "People who appear in expenses can't be removed.")
      : null,
    h("h2", { class: "section-title" }, "Details"),
    h(
      "section",
      { class: "card" },
      h("div", { class: "field" }, h("label", { for: "trip-name" }, "Name"), tripName),
      h("div", { class: "field" }, h("label", { for: "trip-category" }, "Category"), category),
      h("div", { class: "field" }, h("label", { for: "trip-currency" }, "Currency"), currency),
    ),
    h("button", { class: "btn btn-danger btn-block", type: "button", onclick: deleteTrip }, "Delete split from this device"),
  );
}

function otherNameTaken(trip, name, exceptId) {
  const key = name.toLocaleLowerCase();
  return L.liveMembers(trip).some((m) => m.id !== exceptId && m.name.toLocaleLowerCase() === key);
}

function addPerson(tripId, input, error) {
  error.textContent = "";
  const trip = store.get(tripId);
  const name = clean(input.value);
  if (!trip || !name) return;
  if (otherNameTaken(trip, name)) return (error.textContent = `"${name}" is already in this split.`);
  try {
    if (!store.put(L.addMember(trip, name, Date.now()))) return;
    render();
    document.getElementById("add-person")?.focus();
  } catch (err) {
    error.textContent = messageOf(err);
  }
}

function renamePerson(tripId, memberId, input, error) {
  error.textContent = "";
  const trip = store.get(tripId);
  const member = trip?.members.find((m) => m.id === memberId);
  if (!member) return;
  const name = clean(input.value);
  if (!name || otherNameTaken(trip, name, memberId)) {
    input.value = member.name;
    error.textContent = name ? `"${name}" is already in this split.` : "A name can't be empty.";
    return;
  }
  if (name === member.name) return;
  try {
    const next = L.renameMember(trip, memberId, name, Date.now());
    if (!store.put(next)) return;
    prepareShareLink(next);
    toast("Saved");
  } catch (err) {
    error.textContent = messageOf(err);
  }
}

function removePerson(tripId, memberId) {
  const trip = store.get(tripId);
  if (!trip) return;
  try {
    if (!store.put(L.removeMember(trip, memberId, Date.now()))) return;
    render();
  } catch (err) {
    toast(messageOf(err), true);
  }
}

// ---------- add / edit expense or payment ----------

function chip(type, name, trip, member, checked) {
  return h(
    "label",
    { class: "chip" },
    h("input", { type, name, value: member.id, checked }),
    h("span", {}, memberName(trip, member.id)),
  );
}

function viewExpense() {
  const trip = store.get(route.id);
  if (!trip) {
    swap({ view: "home" });
    return null;
  }
  const existing = route.eid ? trip.expenses.find((e) => e.id === route.eid && !e.deleted) : null;
  if (route.eid && !existing) {
    toast("This expense was deleted.", true);
    back();
    return null;
  }
  const kind = existing ? existing.kind : route.kind === "transfer" ? "transfer" : "expense";
  const isPayment = kind === "transfer";
  const digits = L.currencyDigits(trip.currency);
  const live = L.liveMembers(trip);
  const referenced = existing ? [existing.payer, ...existing.split] : [];
  const people = L.sortedMembers(trip).filter((m) => !m.deleted || referenced.includes(m.id));
  const lastPayer = prefs.lastPayer && prefs.lastPayer[trip.id];
  const payer = existing ? existing.payer : live.some((m) => m.id === lastPayer) ? lastPayer : live[0]?.id;
  const inSplit = new Set(existing ? existing.split : isPayment ? [] : live.map((m) => m.id));

  const amount = h("input", {
    id: "amount",
    inputmode: "decimal",
    autocomplete: "off",
    placeholder: L.amountToInput(0, digits),
    value: existing ? L.amountToInput(existing.amount, digits) : "",
    enterkeyhint: isPayment ? "done" : "next",
    "aria-label": `Amount in ${trip.currency}`,
    "data-autofocus": existing ? null : true,
  });
  const desc = isPayment
    ? null
    : h("input", {
        type: "text",
        id: "desc",
        maxlength: L.LIMITS.desc,
        placeholder: "Dinner, taxi, groceries…",
        autocomplete: "off",
        autocapitalize: "sentences",
        value: existing ? existing.desc : "",
        enterkeyhint: "done",
      });
  const payerChips = h(
    "div",
    { class: "chips", role: "radiogroup", "aria-label": isPayment ? "From" : "Paid by" },
    people.map((m) => chip("radio", "payer", trip, m, m.id === payer)),
  );
  const splitChips = h(
    "div",
    { class: "chips", role: isPayment ? "radiogroup" : "group", "aria-label": isPayment ? "To" : "Split between" },
    people.map((m) => chip(isPayment ? "radio" : "checkbox", "split", trip, m, inSplit.has(m.id))),
  );
  const preview = h("p", { class: "hint-line", "aria-live": "polite" });
  const error = h("p", { class: "error", role: "alert" });

  const checkedSplit = () => [...splitChips.querySelectorAll("input:checked")].map((i) => i.value);

  const updatePreview = () => {
    if (isPayment) return;
    const ids = checkedSplit();
    const value = L.parseAmount(amount.value, digits);
    if (!ids.length) return (preview.textContent = "Pick at least one person.");
    if (value === null) return (preview.textContent = `${ids.length} ${ids.length === 1 ? "person" : "people"}`);
    const shares = L.splitEqual(value, ids).map(([, s]) => s);
    const hi = L.formatMoney(shares[0], trip.currency);
    const lo = L.formatMoney(shares[shares.length - 1], trip.currency);
    preview.textContent = ids.length === 1 ? `All on one person: ${hi}` : hi === lo ? `${hi} each` : `${lo} to ${hi} each`;
  };

  const toggleAll = h(
    "button",
    {
      class: "btn btn-ghost btn-small",
      type: "button",
      onclick: () => {
        const boxes = [...splitChips.querySelectorAll("input")];
        const allOn = boxes.every((b) => b.checked);
        for (const b of boxes) b.checked = !allOn;
        updatePreview();
      },
    },
    "All / none",
  );

  const fail = (message) => {
    error.textContent = message;
    return false;
  };

  const save = (e) => {
    e.preventDefault();
    error.textContent = "";
    const value = L.parseAmount(amount.value, digits);
    if (value === null) {
      return fail(amount.value.trim() ? `Enter an amount like ${L.amountToInput(1250, digits)}.` : "Enter an amount.");
    }
    const from = payerChips.querySelector("input:checked")?.value;
    if (!from) return fail("Pick who paid.");
    const split = checkedSplit();
    if (!split.length) return fail(isPayment ? "Pick who got the money." : "Pick at least one person to split with.");
    if (isPayment && split[0] === from) return fail("Pick two different people.");
    const current = store.get(trip.id);
    if (!current) return;
    try {
      const next = L.saveExpense(
        current,
        { id: existing?.id, desc: isPayment ? "" : clean(desc.value), amount: value, payer: from, split, kind },
        Date.now(),
      );
      if (!store.put(next)) return;
      if (!isPayment) {
        prefs.lastPayer = { ...(prefs.lastPayer || {}), [trip.id]: from };
        savePrefs();
      }
      toast(existing ? "Saved" : isPayment ? "Payment added" : "Expense added");
      back();
    } catch (err) {
      fail(messageOf(err));
    }
  };

  const remove = () => {
    if (!window.confirm(isPayment ? "Delete this payment?" : "Delete this expense?")) return;
    const current = store.get(trip.id);
    if (!current || !store.put(L.deleteExpense(current, existing.id, Date.now()))) return;
    toast("Deleted");
    back();
  };

  const title = existing ? (isPayment ? "Edit payment" : "Edit expense") : isPayment ? "New payment" : "New expense";
  const form = h(
    "form",
    { onsubmit: save, oninput: updatePreview, onchange: updatePreview, novalidate: true },
    h(
      "div",
      { class: "field" },
      h("label", { for: "amount" }, "Amount"),
      h("div", { class: "amount-wrap" }, h("span", { class: "currency" }, currencySymbol(trip.currency)), amount),
    ),
    desc ? h("div", { class: "field" }, h("label", { for: "desc" }, "Description"), desc) : null,
    h("div", { class: "field" }, h("span", { class: "label" }, isPayment ? "From" : "Paid by"), payerChips),
    h(
      "div",
      { class: "field" },
      h("div", { class: "label-row" }, h("span", { class: "label" }, isPayment ? "To" : "Split equally between"), isPayment ? null : toggleAll),
      splitChips,
      isPayment ? null : preview,
    ),
    error,
    h(
      "div",
      { class: "bottom-bar" },
      h("button", { class: "btn btn-primary btn-block", type: "submit" }, existing ? "Save" : isPayment ? "Add payment" : "Add expense"),
    ),
    existing
      ? h("button", { class: "btn btn-ghost btn-danger btn-block", type: "button", onclick: remove }, isPayment ? "Delete payment" : "Delete expense")
      : !isPayment
        ? h("button", { class: "btn btn-ghost btn-block", type: "button", onclick: () => swap({ ...route, kind: "transfer" }) }, "Record a payment between people instead")
        : null,
  );
  updatePreview();
  return frag(topbar({ title, onBack: back }), enterMovesNext(form));
}

// ---------- opening a shared link ----------

async function openHashLink() {
  try {
    incoming = { trip: await L.decodeTrip(location.hash), fromHash: true };
  } catch (err) {
    incoming = { error: messageOf(err), fromHash: true };
  }
  swap({ view: "incoming" });
}

// Leaves the shared-split screen. A link that came in the address bar loses its hash here, so
// a reload doesn't offer the same split again.
function finishIncoming(tripId) {
  const fromHash = incoming?.fromHash;
  incoming = null;
  if (fromHash) {
    swap({ view: "home" }, location.pathname + location.search);
    if (tripId) go({ view: "trip", id: tripId, tab: "expenses" });
  } else if (tripId) {
    swap({ view: "trip", id: tripId, tab: "expenses" });
  } else {
    back();
  }
}

function viewIncoming() {
  if (!incoming) {
    swap({ view: "home" });
    return null;
  }
  if (incoming.error) {
    return frag(
      topbar({ title: "Shared split", onBack: () => finishIncoming() }),
      h(
        "section",
        { class: "card" },
        h("h2", {}, "This link can't be opened"),
        h("p", {}, incoming.error),
        h("div", { class: "actions" }, h("button", { class: "btn btn-primary btn-block", type: "button", onclick: () => finishIncoming() }, "Go to my splits")),
      ),
    );
  }

  const shared = incoming.trip;
  const local = store.get(shared.id);
  let merged = shared;
  let mergeError = null;
  if (local) {
    try {
      merged = L.validateTrip(L.mergeTrips(local, shared));
    } catch (err) {
      mergeError = messageOf(err);
    }
  }
  const upToDate = Boolean(local) && !mergeError && L.sameTrip(merged, local);
  const count = L.liveExpenses(shared).filter((e) => e.kind === "expense").length;
  const category = categoryOf(shared.category);

  const save = () => {
    if (!upToDate) {
      if (!store.put(merged)) return;
      toast(local ? "Merged with your copy" : "Saved to your splits");
    }
    finishIncoming(shared.id);
  };

  return frag(
    topbar({ title: "Shared split", onBack: () => finishIncoming() }),
    h(
      "section",
      { class: "card" },
      h("p", { class: "muted" }, "Someone shared this split with you"),
      h("h2", { class: "trip-title" }, shared.name),
      h("p", {}, `${category.emoji} ${category.label} · ${namesSummary(L.liveMembers(shared))}`),
      h("p", { class: "muted" }, `${plural(count, "expense")} · ${L.formatMoney(L.tripTotal(shared), shared.currency)} in total`),
    ),
    local
      ? h(
          "section",
          { class: "card" },
          h(
            "p",
            {},
            upToDate
              ? "You already have this split, and your copy is up to date."
              : "You already have this split. Saving merges both copies: nothing is lost, and the newest edit of each expense wins.",
          ),
        )
      : null,
    mergeError ? h("p", { class: "error" }, mergeError) : null,
    h(
      "div",
      { class: "actions" },
      h("button", { class: "btn btn-primary btn-block", type: "button", disabled: Boolean(mergeError), onclick: save }, upToDate ? "Open split" : "Save to my splits"),
      h("button", { class: "btn btn-block", type: "button", onclick: () => finishIncoming() }, "Not now"),
    ),
    isIOS && !isStandalone()
      ? h(
          "p",
          { class: "hint-line" },
          "Using Evens from your Home Screen? It keeps its own splits: copy this link and paste it into Open a shared link there.",
        )
      : null,
  );
}

// ---------- about ----------

function viewAbout() {
  return frag(
    topbar({ title: "About", onBack: back }),
    h("section", { class: "card prose" }, h("h2", {}, "Evens"), h("p", {}, DESCRIPTION)),
    h(
      "section",
      { class: "card prose" },
      h("h2", {}, "Privacy"),
      h("p", {}, "Evens has no server, no accounts and no analytics. Your splits are stored only on this device, in this browser."),
      h(
        "p",
        {},
        "When you share a split, all of it travels inside the link, after the # sign. Browsers never send that part of a link to the web server, so GitHub, which hosts the app, never sees your splits.",
      ),
      h("p", {}, h("strong", {}, "Anyone who has a split link can read that split."), " Share it only with the people in it."),
      h(
        "p",
        {},
        "On iPhone, Safari may delete data of websites you haven't opened for 7 days. Add Evens to your Home Screen, and export a backup now and then.",
      ),
    ),
    h(
      "section",
      { class: "card prose" },
      h("h2", {}, "Open source"),
      h("p", {}, "Source code: ", h("a", { href: REPO_URL, target: "_blank", rel: "noopener noreferrer" }, "github.com/barretobit/evens")),
      h("p", {}, "MIT License."),
    ),
  );
}

// ---------- start ----------

function start() {
  const state = history.state;
  route = state && state.view && state.view !== "incoming" ? state : { view: "home", depth: 0 };
  if (L.hasPayload(location.hash)) {
    openHashLink();
  } else {
    history.replaceState(route, "");
    render();
  }
}

start();

if ("serviceWorker" in navigator) {
  const register = () => navigator.serviceWorker.register("./sw.js").catch(() => {});
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register);
}
