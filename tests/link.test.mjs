import { test } from "node:test";
import assert from "node:assert/strict";
import * as L from "../assets/logic.js";
import { T0, MIN, addExpense, makeTrip, memberIds, realisticTrip } from "./helpers.mjs";

const BASE = "https://barretobit.github.io/evens/";

// Builds a link from any JSON value, valid or not, to feed the validator.
async function rawLink(value, { version = L.FORMAT_VERSION } = {}) {
  const bytes = new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const out = new Uint8Array(await new Response(stream).arrayBuffer());
  const b64 = Buffer.from(out).toString("base64url");
  return `${BASE}#${version}.${b64}`;
}

function richTrip() {
  let trip = makeTrip(["Ana", "Bo", "Cy", "Di", "Ed"]);
  const ids = memberIds(trip);
  trip = addExpense(trip, { amount: 1000, payer: 0, split: [0, 1, 2, 3], at: T0 + MIN, desc: "Café ☕ & pão" });
  trip = addExpense(trip, { amount: 333, payer: 2, split: [1, 2], at: T0 + 2 * MIN, desc: "" });
  trip = addExpense(trip, { amount: 4999, payer: 1, split: [0, 3], at: T0 + 3 * MIN });
  const toDelete = trip.expenses.find((e) => e.amount === 333).id;
  trip = L.deleteExpense(trip, toDelete, T0 + 4 * MIN);
  const toEdit = trip.expenses.find((e) => e.amount === 4999);
  trip = L.saveExpense(trip, { ...toEdit, amount: 5000 }, T0 + 5 * MIN);
  trip = L.addTransfer(trip, { from: ids[3], to: ids[1], amount: 2500 }, T0 + 6 * MIN);
  trip = L.removeMember(trip, ids[4], T0 + 7 * MIN);
  trip = L.updateTrip(trip, { name: "Lisboa 2026" }, T0 + 8 * MIN);
  return trip;
}

test("encode/decode round trip keeps every field", async () => {
  const trip = richTrip();
  const payload = await L.encodeTrip(trip);
  assert.match(payload, /^2\.[A-Za-z0-9_-]+$/);
  const decoded = await L.decodeTrip(`${BASE}#${payload}`);
  assert.deepEqual(decoded, L.canonicalize(trip));
  assert.deepEqual(L.computeBalances(decoded), L.computeBalances(trip));
});

test("round trip of a realistic trip, and of an empty one", async () => {
  for (const trip of [realisticTrip(), makeTrip(["Solo"])]) {
    const decoded = await L.decodeTrip(await L.encodeTrip(trip));
    assert.deepEqual(decoded, L.canonicalize(trip));
  }
});

test("finds the link inside a pasted chat message", async () => {
  const trip = richTrip();
  const payload = await L.encodeTrip(trip);
  const message = `Lisboa expenses on Evens: ${BASE}#${payload} see you!`;
  assert.deepEqual(await L.decodeTrip(message), L.canonicalize(trip));
  assert.deepEqual(await L.decodeTrip(payload), L.canonicalize(trip));
  assert.ok(L.hasPayload(`#${payload}`));
  assert.ok(!L.hasPayload("#about"));
});

test("link size: 4 members and 50 expenses stay under 3000 characters", async () => {
  const trip = realisticTrip({ members: 4, expenses: 50 });
  const link = `${BASE}#${await L.encodeTrip(trip)}`;
  const json = JSON.stringify(L.toCompact(trip)).length;
  console.log(`link size (4 members, 50 expenses): ${link.length} chars (compact JSON ${json} chars)`);
  assert.ok(link.length < 3000, `link is ${link.length} chars`);
});

test("validator rejects malformed payloads", async () => {
  const good = L.toCompact(richTrip());
  const clone = () => structuredClone(good);
  const longText = (n) => "x".repeat(n);
  const cases = {
    "not JSON": "{oops",
    "an array": [1, 2, 3],
    "a number": 42,
    "missing key": (() => {
      const c = clone();
      delete c.c;
      return c;
    })(),
    "unknown key": { ...clone(), z: 1 },
    "__proto__ key": JSON.parse(JSON.stringify(clone()).replace('"i":', '"__proto__":{"x":1},"i":')),
    "lowercase currency": { ...clone(), c: "eur" },
    "trip name too long": { ...clone(), n: longText(61) },
    "empty trip name": { ...clone(), n: "   " },
    "short trip id": { ...clone(), i: "abc" },
    "float time": { ...clone(), t: T0 + 0.5 },
    "time far in future": { ...clone(), t: Date.UTC(2200, 0, 1) },
    "uppercase category": { ...clone(), k: "Trip" },
    "category not text": { ...clone(), k: 5 },
    "category too long": { ...clone(), k: "a".repeat(17) },
    "empty category": { ...clone(), k: "" },
    "category with symbols": { ...clone(), k: "<b>" },
  };
  const mutate = (fn) => {
    const c = clone();
    fn(c);
    return c;
  };
  Object.assign(cases, {
    "member name too long": mutate((c) => (c.m[0][1] = longText(41))),
    "control character in name": mutate((c) => (c.m[0][1] = "Ana\u0000")),
    "bidi override in name": mutate((c) => (c.m[0][1] = "Ana\u202E")),
    "duplicate member id": mutate((c) => (c.m[1][0] = c.m[0][0])),
    "member row too short": mutate((c) => (c.m[0] = [c.m[0][0], "Ana"])),
    "description too long": mutate((c) => (c.e[0][1] = longText(81))),
    "description not text": mutate((c) => (c.e[0][1] = 5)),
    "fractional amount": mutate((c) => (c.e[0][2] = 10.5)),
    "zero amount": mutate((c) => (c.e[0][2] = 0)),
    "negative amount": mutate((c) => (c.e[0][2] = -100)),
    "amount too big": mutate((c) => (c.e[0][2] = 1e11)),
    "amount as string": mutate((c) => (c.e[0][2] = "100")),
    "payer index out of range": mutate((c) => (c.e[0][3] = c.m.length)),
    "empty split": mutate((c) => (c.e[0][4] = 0)),
    "split beyond members": mutate((c) => (c.e[0][4] = 2 ** c.m.length)),
    "duplicate expense id": mutate((c) => (c.e[1][0] = c.e[0][0])),
    "bad tombstone": mutate((c) => (c.x = [["abcdefgh"]])),
    "too many members": mutate((c) => {
      c.m = Array.from({ length: 51 }, (_, i) => [`member${String(i).padStart(2, "0")}`, `P${i}`, i, 0]);
      c.e = [];
      delete c.x;
    }),
    "too many expenses": mutate((c) => {
      c.e = Array.from({ length: 5001 }, (_, i) => [`exp${String(i).padStart(5, "0")}`, "", 100, 0, 1, 1, 0]);
      delete c.x;
    }),
    "payment to self": mutate((c) => {
      const row = c.e.find((r) => r.length === 8);
      row[4] = 2 ** row[3];
    }),
  });
  for (const [name, value] of Object.entries(cases)) {
    await assert.rejects(L.decodeTrip(await rawLink(value)), L.ValidationError, name);
  }
});

test("validator rejects oversized, damaged and future links", async () => {
  const payload = await L.encodeTrip(richTrip());
  // A zip bomb: 2 MB of spaces compresses to a few KB.
  const bomb = await rawLink(" ".repeat(2_000_000));
  assert.ok(bomb.length < 10_000);
  await assert.rejects(L.decodeTrip(bomb), /too much data/);
  await assert.rejects(L.decodeTrip(`${BASE}#${payload.slice(0, 40)}`), L.ValidationError);
  await assert.rejects(L.decodeTrip(`${BASE}#1.@@@`), /doesn't look like/);
  await assert.rejects(L.decodeTrip(`${BASE}#1.A`), L.ValidationError);
  await assert.rejects(L.decodeTrip(`${BASE}#${payload.replace(/^2/, "3")}`), /newer version/);
  await assert.rejects(L.decodeTrip(`${BASE}#1.${"A".repeat(100_001)}`), /too long/);
  await assert.rejects(L.decodeTrip(""), L.ValidationError);
  await assert.rejects(L.decodeTrip("https://example.com/"), /doesn't look like/);
});

test("backup export and import", () => {
  const trips = [richTrip(), realisticTrip()];
  const text = JSON.stringify(L.makeBackup(trips, T0));
  assert.deepEqual(L.parseBackup(text), trips.map(L.canonicalize));
  assert.throws(() => L.parseBackup("{"), L.ValidationError);
  assert.throws(() => L.parseBackup(JSON.stringify({ app: "other", format: 1, trips: [] })), /not an Evens/);
  const bad = JSON.parse(text);
  bad.trips[1].expenses[0].amount = -1;
  assert.throws(() => L.parseBackup(JSON.stringify(bad)), /Split 2: Amount/);
  assert.throws(() => L.parseBackup(JSON.stringify({ app: "evens", format: 3, trips: [] })), /newer version/);
});

test("category travels in the link; older links, data and backups open as trips", async () => {
  const dinner = L.createTrip({ name: "Friday dinner", category: "restaurant", currency: "EUR", memberNames: ["Ana", "Bo"] }, T0);
  assert.equal((await L.decodeTrip(await L.encodeTrip(dinner))).category, "restaurant");

  // Version 1 links have no "k".
  const v1 = L.toCompact(makeTrip());
  delete v1.k;
  assert.equal((await L.decodeTrip(await rawLink(v1, { version: 1 }))).category, "trip");

  // Saved on a phone before categories existed.
  const stored = structuredClone(makeTrip());
  delete stored.category;
  assert.equal(L.validateTrip(stored).category, "trip");
  const backup = JSON.stringify({ app: "evens", format: 1, exportedAt: T0, trips: [stored] });
  assert.equal(L.parseBackup(backup)[0].category, "trip");

  // A category from a newer version is kept as it is.
  assert.equal(L.validateTrip({ ...stored, category: "work" }).category, "work");
});
