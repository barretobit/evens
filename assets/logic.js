// Evens core logic: pure functions, no DOM. app.js and the tests both import this module.
//
// Money is always an integer in the currency's minor unit (cents for EUR, yen for JPY).
// Records carry updatedAt (ms); deletes are tombstones, so two copies of a trip can be merged.
//
// The app calls a trip a "split": a named group of people and expenses with a category (trip,
// restaurant, home...). The code, storage keys and backup files keep the older word "trip".

// Version 2 added the category ("k"). Links of version 1 still open, as category "trip".
export const FORMAT_VERSION = 2;
export const DEFAULT_CATEGORY = "trip";

export const LIMITS = Object.freeze({
  tripName: 60,
  memberName: 40,
  desc: 80,
  members: 50, // also keeps split bitmasks below 2^53
  expenses: 5000, // live expenses plus tombstones
  amountMax: 10_000_000_000, // 100 million in a two-decimal currency
  linkChars: 100_000,
  inflatedBytes: 1_000_000,
  backupBytes: 20_000_000,
  backupTrips: 500,
});

const TIME_MIN = Date.UTC(2020, 0, 1);
const TIME_MAX = Date.UTC(2100, 0, 1);
const ID_RE = /^[A-Za-z0-9_-]{6,16}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
// Category keys the app knows are listed in app.js. Any short lowercase key is accepted, so a
// split from a newer version with more categories still opens (shown as "Other").
const CATEGORY_RE = /^[a-z]{1,16}$/;
// Control characters, line/paragraph separators and bidi overrides are never valid in names.
const BAD_TEXT_RE = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/;

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
  }
}

function fail(message) {
  throw new ValidationError(message);
}

// ---------- ids ----------

const ID_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function newId(length = 8) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let id = "";
  for (const b of bytes) id += ID_CHARS[b & 63];
  return id;
}

// ---------- money ----------

const digitsCache = new Map();

export function currencyDigits(currency) {
  let digits = digitsCache.get(currency);
  if (digits === undefined) {
    try {
      digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
        .maximumFractionDigits;
    } catch {
      digits = 2;
    }
    digitsCache.set(currency, digits);
  }
  return digits;
}

// Thousands groups: "1.234.567" -> "1234567". The first group has 1-3 digits, the others 3.
function ungroup(s, sep) {
  const groups = s.split(sep);
  if (groups.length === 1) return s;
  if (!/^\d{1,3}$/.test(groups[0]) || !groups.slice(1).every((g) => /^\d{3}$/.test(g))) return null;
  return groups.join("");
}

// Reads "12", "12.5", "12,50", "1.234,56", "1,234.56", "1 234,56". Returns minor units, or null.
// The last separator is the decimal one, unless it is followed by exactly three digits and the
// currency has fewer decimals than that: then it groups thousands ("1.500" is 1500 euros).
export function parseAmount(input, digits = 2) {
  const s = String(input ?? "").trim().replace(/[\s\u00A0\u202F']/g, "");
  if (!s || !/^[0-9.,]+$/.test(s)) return null;
  let intPart = s;
  let frac = "";
  const last = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  if (last !== -1) {
    const sep = s[last];
    const other = sep === "." ? "," : ".";
    const sepCount = s.split(sep).length - 1;
    if (sepCount > 1) {
      if (s.includes(other)) return null;
      intPart = ungroup(s, sep); // "1.234.567": grouping only
    } else {
      intPart = ungroup(s.slice(0, last), other);
      frac = s.slice(last + 1);
      if (intPart !== null && frac.length > digits && frac.length === 3 && !s.includes(other)) {
        intPart = ungroup(s, sep);
        frac = "";
      }
    }
  }
  if (intPart === null || !/^\d*$/.test(intPart) || !/^\d*$/.test(frac)) return null;
  if (!intPart && !frac) return null;
  if (frac.length > digits) return null;
  intPart = intPart.replace(/^0+/, "");
  if (intPart.length > 13) return null;
  const minor = Number(intPart || "0") * 10 ** digits + Number(frac.padEnd(digits, "0") || "0");
  if (!Number.isSafeInteger(minor) || minor < 1 || minor > LIMITS.amountMax) return null;
  return minor;
}

// Minor units to the text an amount field shows when editing: 4550 -> "45.50".
export function amountToInput(minor, digits = 2) {
  if (!digits) return String(minor);
  const s = String(minor).padStart(digits + 1, "0");
  return `${s.slice(0, -digits)}.${s.slice(-digits)}`;
}

const formatCache = new Map();

export function formatMoney(minor, currency) {
  let f = formatCache.get(currency);
  if (!f) {
    try {
      f = new Intl.NumberFormat(undefined, { style: "currency", currency });
    } catch {
      f = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2 });
    }
    formatCache.set(currency, f);
  }
  // Display only: the division never feeds back into stored amounts.
  return f.format(minor / 10 ** currencyDigits(currency));
}

// ---------- splitting, balances, settling ----------

// Equal split. Leftover minor units go one each to the first ids, so shares always add up.
export function splitEqual(amount, ids) {
  const n = ids.length;
  if (!n) return [];
  const base = Math.floor(amount / n);
  const rest = amount - base * n;
  return ids.map((id, i) => [id, base + (i < rest ? 1 : 0)]);
}

const byCreated = (a, b) => a.createdAt - b.createdAt || compareIds(a.id, b.id);

function compareIds(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Member order: when each was added, then id. Every device sorts the same way.
export function sortedMembers(trip) {
  return [...trip.members].sort(byCreated);
}

export function liveMembers(trip) {
  return sortedMembers(trip).filter((m) => !m.deleted);
}

export function liveExpenses(trip) {
  return trip.expenses.filter((e) => !e.deleted);
}

export function expenseShares(trip, expense, order = sortedMembers(trip)) {
  const inSplit = new Set(expense.split);
  return splitEqual(
    expense.amount,
    order.filter((m) => inSplit.has(m.id)).map((m) => m.id),
  );
}

// Net balance per member id: positive gets money back, negative owes. Always sums to zero.
export function computeBalances(trip) {
  const order = sortedMembers(trip);
  const balances = new Map(order.map((m) => [m.id, 0]));
  for (const e of liveExpenses(trip)) {
    balances.set(e.payer, balances.get(e.payer) + e.amount);
    for (const [id, share] of expenseShares(trip, e, order)) {
      balances.set(id, balances.get(id) - share);
    }
  }
  return balances;
}

// Greedy settle-up: the largest debtor pays the largest creditor. Each transfer clears at least
// one person, so n people need at most n-1 transfers. Ties go by member order.
export function settleUp(trip) {
  const order = sortedMembers(trip);
  const rank = new Map(order.map((m, i) => [m.id, i]));
  const balances = computeBalances(trip);
  const debtors = [];
  const creditors = [];
  for (const [id, value] of balances) {
    if (value < 0) debtors.push({ id, value: -value });
    else if (value > 0) creditors.push({ id, value });
  }
  const biggestFirst = (a, b) => b.value - a.value || rank.get(a.id) - rank.get(b.id);
  const transfers = [];
  while (debtors.length && creditors.length) {
    debtors.sort(biggestFirst);
    creditors.sort(biggestFirst);
    const d = debtors[0];
    const c = creditors[0];
    const amount = Math.min(d.value, c.value);
    transfers.push({ from: d.id, to: c.id, amount });
    d.value -= amount;
    c.value -= amount;
    if (!d.value) debtors.shift();
    if (!c.value) creditors.shift();
  }
  return transfers;
}

export function tripTotal(trip) {
  let total = 0;
  for (const e of liveExpenses(trip)) if (e.kind === "expense") total += e.amount;
  return total;
}

export function lastActivity(trip) {
  let t = trip.updatedAt;
  for (const r of trip.members) t = Math.max(t, r.updatedAt);
  for (const r of trip.expenses) t = Math.max(t, r.updatedAt);
  return t;
}

export function memberInUse(trip, memberId) {
  return liveExpenses(trip).some((e) => e.payer === memberId || e.split.includes(memberId));
}

// ---------- edits (each returns a new trip) ----------

// A new version always gets a later updatedAt than the old one, even if this clock runs behind.
const bump = (previous, now) => Math.max(now, previous + 1);

// Stable shape and order: members by creation, expenses by id.
export function canonicalize(trip) {
  const t = structuredClone(trip);
  t.members.sort(byCreated);
  t.expenses.sort((a, b) => compareIds(a.id, b.id));
  return t;
}

export function createTrip({ name, currency, memberNames, category = DEFAULT_CATEGORY }, now) {
  const trip = {
    id: newId(10),
    name,
    category,
    currency,
    createdAt: now,
    updatedAt: now,
    members: memberNames.map((n, i) => ({
      id: newId(6),
      name: n,
      createdAt: now + i,
      updatedAt: now + i,
    })),
    expenses: [],
  };
  return validateTrip(trip);
}

export function updateTrip(trip, { name, category, currency }, now) {
  const t = structuredClone(trip);
  if (name !== undefined) t.name = name;
  if (category !== undefined) t.category = category;
  if (currency !== undefined) t.currency = currency;
  t.updatedAt = bump(trip.updatedAt, now);
  return validateTrip(t);
}

export function addMember(trip, name, now) {
  const t = structuredClone(trip);
  const createdAt = Math.max(now, ...t.members.map((m) => m.createdAt + 1));
  t.members.push({ id: newId(6), name, createdAt, updatedAt: createdAt });
  return validateTrip(t);
}

export function renameMember(trip, memberId, name, now) {
  const t = structuredClone(trip);
  const m = t.members.find((x) => x.id === memberId);
  if (!m) fail("Unknown person.");
  m.name = name;
  m.updatedAt = bump(m.updatedAt, now);
  return validateTrip(t);
}

// Removed members stay as tombstones that keep their name, so old references still read well.
export function removeMember(trip, memberId, now) {
  if (memberInUse(trip, memberId)) fail("This person appears in expenses and can't be removed.");
  const t = structuredClone(trip);
  const m = t.members.find((x) => x.id === memberId);
  if (!m) fail("Unknown person.");
  m.deleted = true;
  m.updatedAt = bump(m.updatedAt, now);
  return validateTrip(t);
}

export function saveExpense(trip, { id, desc, amount, payer, split, kind = "expense" }, now) {
  const t = structuredClone(trip);
  const index = id ? t.expenses.findIndex((e) => e.id === id) : -1;
  const old = index === -1 ? null : t.expenses[index];
  const record = {
    id: old ? old.id : newId(8),
    desc,
    amount,
    payer,
    split: [...split],
    kind,
    createdAt: old && !old.deleted ? old.createdAt : now,
    updatedAt: old ? bump(old.updatedAt, now) : now,
  };
  if (old) t.expenses[index] = record;
  else t.expenses.push(record);
  return validateTrip(t);
}

export function deleteExpense(trip, expenseId, now) {
  const t = structuredClone(trip);
  const index = t.expenses.findIndex((e) => e.id === expenseId);
  if (index === -1) return validateTrip(t);
  t.expenses[index] = {
    id: expenseId,
    deleted: true,
    updatedAt: bump(t.expenses[index].updatedAt, now),
  };
  return validateTrip(t);
}

// "Mark as paid": a payment from debtor to creditor. It is a one-person expense, so the normal
// balance math counts it.
export function addTransfer(trip, { from, to, amount }, now) {
  return saveExpense(trip, { desc: "", amount, payer: from, split: [to], kind: "transfer" }, now);
}

// ---------- merge ----------

export function canonicalJSON(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJSON(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

// Newest updatedAt wins. On a tie a tombstone wins, then the higher canonical JSON, so the
// result never depends on which copy is "local".
function newer(a, b) {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
  if (!a.deleted !== !b.deleted) return a.deleted ? a : b;
  return canonicalJSON(a) >= canonicalJSON(b) ? a : b;
}

function mergeById(xs, ys) {
  const byId = new Map();
  for (const r of [...xs, ...ys]) {
    const current = byId.get(r.id);
    byId.set(r.id, current ? newer(current, r) : r);
  }
  return [...byId.values()];
}

// Deterministic, commutative and idempotent: merge(a, b) equals merge(b, a), and merging a
// copy that is already included changes nothing.
export function mergeTrips(a, b) {
  if (a.id !== b.id) throw new Error("Can't merge two different splits.");
  const metaOf = (t) => ({ name: t.name, category: t.category, currency: t.currency, updatedAt: t.updatedAt });
  const meta = newer(metaOf(a), metaOf(b));
  return canonicalize({
    id: a.id,
    name: meta.name,
    category: meta.category,
    currency: meta.currency,
    createdAt: Math.min(a.createdAt, b.createdAt),
    updatedAt: meta.updatedAt,
    members: mergeById(a.members, b.members),
    expenses: mergeById(a.expenses, b.expenses),
  });
}

export function sameTrip(a, b) {
  return canonicalJSON(canonicalize(a)) === canonicalJSON(canonicalize(b));
}

// ---------- validation (for anything that did not come from this device's own edits) ----------

const isInt = Number.isSafeInteger;

function isPlainObject(v) {
  return v !== null && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;
}

function checkKeys(obj, required, optional = [], what = "entry") {
  for (const k of required) if (!Object.hasOwn(obj, k)) fail(`Missing field in ${what}.`);
  for (const k of Object.keys(obj)) {
    if (!required.includes(k) && !optional.includes(k)) fail(`Unexpected field in ${what}.`);
  }
}

function checkId(id, what) {
  if (typeof id !== "string" || !ID_RE.test(id)) fail(`Invalid ${what} id.`);
}

function checkTime(t) {
  if (!isInt(t) || t < TIME_MIN || t > TIME_MAX) fail("Invalid date in split.");
}

function checkText(s, max, label, allowEmpty = false) {
  if (typeof s !== "string") fail(`${label} must be text.`);
  if (!allowEmpty && !s.trim()) fail(`${label} is empty.`);
  if (s.length > max * 2 || [...s].length > max) fail(`${label} is too long (max ${max}).`);
  if (BAD_TEXT_RE.test(s)) fail(`${label} has invalid characters.`);
}

// Strict check of a full trip. Returns a canonical copy, or throws ValidationError.
// A trip saved before categories existed gets the default category in the copy.
export function validateTrip(trip) {
  if (!isPlainObject(trip)) fail("Not a split.");
  checkKeys(trip, ["id", "name", "currency", "createdAt", "updatedAt", "members", "expenses"], ["category"], "split");
  checkId(trip.id, "split");
  checkText(trip.name, LIMITS.tripName, "Split name");
  if (Object.hasOwn(trip, "category") && (typeof trip.category !== "string" || !CATEGORY_RE.test(trip.category))) {
    fail("Invalid category.");
  }
  if (typeof trip.currency !== "string" || !CURRENCY_RE.test(trip.currency)) {
    fail("Currency must be a 3-letter code like EUR.");
  }
  checkTime(trip.createdAt);
  checkTime(trip.updatedAt);

  if (!Array.isArray(trip.members)) fail("Invalid people list.");
  if (trip.members.length > LIMITS.members) fail(`A split can have at most ${LIMITS.members} people.`);
  const memberIds = new Set();
  for (const m of trip.members) {
    if (!isPlainObject(m)) fail("Invalid person.");
    checkKeys(m, ["id", "name", "createdAt", "updatedAt"], ["deleted"], "person");
    if (Object.hasOwn(m, "deleted") && m.deleted !== true) fail("Invalid person.");
    checkId(m.id, "person");
    if (memberIds.has(m.id)) fail("Duplicate person.");
    memberIds.add(m.id);
    checkText(m.name, LIMITS.memberName, "Name");
    checkTime(m.createdAt);
    checkTime(m.updatedAt);
  }

  if (!Array.isArray(trip.expenses)) fail("Invalid expense list.");
  if (trip.expenses.length > LIMITS.expenses) fail(`A split can have at most ${LIMITS.expenses} expenses.`);
  const expenseIds = new Set();
  for (const e of trip.expenses) {
    if (!isPlainObject(e)) fail("Invalid expense.");
    checkId(e.id, "expense");
    if (expenseIds.has(e.id)) fail("Duplicate expense.");
    expenseIds.add(e.id);
    if (Object.hasOwn(e, "deleted")) {
      checkKeys(e, ["id", "deleted", "updatedAt"], [], "deleted expense");
      if (e.deleted !== true) fail("Invalid expense.");
      checkTime(e.updatedAt);
      continue;
    }
    checkKeys(e, ["id", "desc", "amount", "payer", "split", "kind", "createdAt", "updatedAt"], [], "expense");
    checkText(e.desc, LIMITS.desc, "Description", true);
    if (!isInt(e.amount) || e.amount < 1 || e.amount > LIMITS.amountMax) fail("Amount out of range.");
    if (!memberIds.has(e.payer)) fail("Expense refers to an unknown person.");
    if (!Array.isArray(e.split) || e.split.length < 1 || e.split.length > LIMITS.members) {
      fail("Invalid split.");
    }
    const seen = new Set();
    for (const id of e.split) {
      if (typeof id !== "string" || !memberIds.has(id) || seen.has(id)) fail("Invalid split.");
      seen.add(id);
    }
    if (e.kind !== "expense" && e.kind !== "transfer") fail("Invalid expense type.");
    if (e.kind === "transfer" && (e.split.length !== 1 || e.split[0] === e.payer)) {
      fail("Invalid payment.");
    }
    checkTime(e.createdAt);
    checkTime(e.updatedAt);
  }
  const copy = canonicalize(trip);
  if (!Object.hasOwn(copy, "category")) copy.category = DEFAULT_CATEGORY;
  return copy;
}

// ---------- compact link format ----------
//
// {"i":tripId,"n":name,"k":category,"c":currency,"t":createdAt,"u":updatedAt-t,
//  "m":[[id,name,createdAt-t,updatedAt-createdAt,(1=removed)],...],          member order
//  "e":[[id,desc,amount,payerIndex,splitMask,createdAt-previous,updatedAt-createdAt,(1=payment)],...],
//  "x":[[id,updatedAt-t],...]}                                               deleted expenses
// Live expenses are sorted by creation, and each stores the time since the previous one.
// "k" is new in version 2; a link without it is category "trip".

export function toCompact(trip) {
  const t = trip.createdAt;
  const members = sortedMembers(trip);
  const index = new Map(members.map((m, i) => [m.id, i]));
  let previous = t;
  const e = liveExpenses(trip)
    .sort(byCreated)
    .map((x) => {
      let mask = 0;
      for (const id of x.split) mask += 2 ** index.get(id);
      const row = [x.id, x.desc, x.amount, index.get(x.payer), mask, x.createdAt - previous, x.updatedAt - x.createdAt];
      if (x.kind === "transfer") row.push(1);
      previous = x.createdAt;
      return row;
    });
  const compact = {
    i: trip.id,
    n: trip.name,
    k: trip.category ?? DEFAULT_CATEGORY,
    c: trip.currency,
    t,
    u: trip.updatedAt - t,
    m: members.map((m) => {
      const row = [m.id, m.name, m.createdAt - t, m.updatedAt - m.createdAt];
      if (m.deleted) row.push(1);
      return row;
    }),
    e,
  };
  const x = trip.expenses
    .filter((r) => r.deleted)
    .sort((a, b) => compareIds(a.id, b.id))
    .map((r) => [r.id, r.updatedAt - t]);
  if (x.length) compact.x = x;
  return compact;
}

export function fromCompact(c) {
  if (!isPlainObject(c)) fail("This link doesn't hold a split.");
  checkKeys(c, ["i", "n", "c", "t", "u", "m", "e"], ["k", "x"], "split");
  if (!isInt(c.t) || !isInt(c.u)) fail("Invalid date in split.");
  if (!Array.isArray(c.m)) fail("Invalid people list.");
  if (c.m.length > LIMITS.members) fail(`A split can have at most ${LIMITS.members} people.`);
  if (!Array.isArray(c.e)) fail("Invalid expense list.");
  const tombstones = c.x === undefined ? [] : c.x;
  if (!Array.isArray(tombstones)) fail("Invalid expense list.");
  if (c.e.length + tombstones.length > LIMITS.expenses) {
    fail(`A split can have at most ${LIMITS.expenses} expenses.`);
  }

  const members = c.m.map((row) => {
    if (!Array.isArray(row) || !(row.length === 4 || (row.length === 5 && row[4] === 1))) {
      fail("Invalid person.");
    }
    const [id, name, dc, du] = row;
    if (!isInt(dc) || !isInt(du)) fail("Invalid date in split.");
    const m = { id, name, createdAt: c.t + dc, updatedAt: c.t + dc + du };
    if (row.length === 5) m.deleted = true;
    return m;
  });

  let previous = c.t;
  const expenses = c.e.map((row) => {
    if (!Array.isArray(row) || !(row.length === 7 || (row.length === 8 && row[7] === 1))) {
      fail("Invalid expense.");
    }
    const [id, desc, amount, payerIndex, mask, dc, du] = row;
    if (!isInt(payerIndex) || payerIndex < 0 || payerIndex >= members.length) {
      fail("Expense refers to an unknown person.");
    }
    if (!isInt(mask) || mask < 1 || mask >= 2 ** members.length) fail("Invalid split.");
    if (!isInt(dc) || !isInt(du)) fail("Invalid date in split.");
    const split = [];
    for (let i = 0; i < members.length; i++) {
      if (Math.floor(mask / 2 ** i) % 2 === 1) split.push(members[i].id);
    }
    const createdAt = previous + dc;
    previous = createdAt;
    return {
      id,
      desc,
      amount,
      payer: members[payerIndex].id,
      split,
      kind: row.length === 8 ? "transfer" : "expense",
      createdAt,
      updatedAt: createdAt + du,
    };
  });

  for (const row of tombstones) {
    if (!Array.isArray(row) || row.length !== 2 || !isInt(row[1])) fail("Invalid expense.");
    expenses.push({ id: row[0], deleted: true, updatedAt: c.t + row[1] });
  }

  const trip = {
    id: c.i,
    name: c.n,
    currency: c.c,
    createdAt: c.t,
    updatedAt: c.t + c.u,
    members,
    expenses,
  };
  if (c.k !== undefined) trip.category = c.k;
  return validateTrip(trip);
}

// ---------- link encoding: "2." + base64url(deflate-raw(compact JSON)) ----------

function toBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s) {
  let bin;
  try {
    bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  } catch {
    fail("This link is damaged or incomplete.");
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Stops reading as soon as the output passes max bytes, so a tiny link can't expand into a
// huge one.
async function inflateCapped(bytes, max) {
  const reader = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        reader.cancel().catch(() => {});
        fail("This link holds too much data.");
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    fail("This link is damaged or incomplete.");
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function encodeTrip(trip) {
  const json = JSON.stringify(toCompact(trip));
  const bytes = await deflate(new TextEncoder().encode(json));
  return `${FORMAT_VERSION}.${toBase64Url(bytes)}`;
}

// Finds the payload in a full link, in a message that contains one, or in a bare "2.xxxx".
export function extractPayload(text) {
  if (typeof text !== "string" || !text.trim()) fail("Paste a split link first.");
  if (text.length > LIMITS.linkChars) fail("This link is too long.");
  const s = text.trim();
  const m = /#(\d{1,4})\.([A-Za-z0-9_-]+)/.exec(s) || /^(\d{1,4})\.([A-Za-z0-9_-]+)$/.exec(s);
  if (!m) fail("That doesn't look like an Evens link.");
  return { version: Number(m[1]), data: m[2] };
}

export function hasPayload(hash) {
  return /^#\d{1,4}\.[A-Za-z0-9_-]+/.test(hash);
}

// Decodes and strictly validates a shared link. Throws ValidationError with a message for people.
export async function decodeTrip(text) {
  const { version, data } = extractPayload(text);
  if (version > FORMAT_VERSION) {
    fail("This link was made by a newer version of Evens. Reload the app to update it.");
  }
  if (version < 1) fail("This link format is not supported.");
  const raw = await inflateCapped(fromBase64Url(data), LIMITS.inflatedBytes);
  let compact;
  try {
    compact = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    fail("This link is damaged or incomplete.");
  }
  return fromCompact(compact);
}

// ---------- backup file ----------
// Format 2 added the category. Format 1 files still import.

const BACKUP_FORMAT = 2;

export function makeBackup(trips, now) {
  return { app: "evens", format: BACKUP_FORMAT, exportedAt: now, trips };
}

export function parseBackup(text) {
  if (typeof text !== "string" || text.length > LIMITS.backupBytes) fail("This backup file is too large.");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    fail("This is not a valid backup file.");
  }
  if (!isPlainObject(data) || data.app !== "evens") fail("This is not an Evens backup file.");
  if (!isInt(data.format) || data.format < 1) fail("This is not a valid backup file.");
  if (data.format > BACKUP_FORMAT) fail("This backup was made by a newer version of Evens.");
  if (!Array.isArray(data.trips)) fail("This backup file has no splits.");
  if (data.trips.length > LIMITS.backupTrips) fail("This backup file has too many splits.");
  return data.trips.map((trip, i) => {
    try {
      return validateTrip(trip);
    } catch (err) {
      if (err instanceof ValidationError) fail(`Split ${i + 1}: ${err.message}`);
      throw err;
    }
  });
}
