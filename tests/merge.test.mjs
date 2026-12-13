import { test } from "node:test";
import assert from "node:assert/strict";
import * as L from "../assets/logic.js";
import { T0, MIN, addExpense, makeTrip, memberIds, realisticTrip } from "./helpers.mjs";

// Two phones start from the same shared trip.
function base() {
  let trip = makeTrip(["Ana", "Bo", "Cy"]);
  trip = addExpense(trip, { amount: 3000, payer: 0, at: T0 + MIN, desc: "Dinner" });
  return trip;
}

function assertMergeLaws(a, b) {
  const ab = L.mergeTrips(a, b);
  assert.deepEqual(ab, L.mergeTrips(b, a), "commutative");
  assert.deepEqual(L.mergeTrips(ab, a), ab, "idempotent with a");
  assert.deepEqual(L.mergeTrips(ab, b), ab, "idempotent with b");
  assert.deepEqual(L.mergeTrips(ab, ab), ab, "idempotent with itself");
  return ab;
}

test("concurrent adds on two phones are both kept", () => {
  const start = base();
  const a = addExpense(start, { amount: 1200, payer: 1, at: T0 + 10 * MIN, desc: "Taxi" });
  const b = L.addMember(addExpense(start, { amount: 800, payer: 2, at: T0 + 11 * MIN, desc: "Coffee" }), "Di", T0 + 12 * MIN);
  const merged = assertMergeLaws(a, b);
  assert.deepEqual(
    L.liveExpenses(merged).map((e) => e.desc).sort(),
    ["Coffee", "Dinner", "Taxi"],
  );
  assert.deepEqual(L.liveMembers(merged).map((m) => m.name), ["Ana", "Bo", "Cy", "Di"]);
  assert.equal([...L.computeBalances(merged).values()].reduce((x, y) => x + y, 0), 0);
});

test("edit vs edit: the newest edit wins", () => {
  const start = base();
  const dinner = L.liveExpenses(start)[0];
  const a = L.saveExpense(start, { ...dinner, amount: 3100 }, T0 + 20 * MIN);
  const b = L.saveExpense(start, { ...dinner, amount: 3200, desc: "Dinner + tip" }, T0 + 30 * MIN);
  const merged = assertMergeLaws(a, b);
  const e = merged.expenses.find((x) => x.id === dinner.id);
  assert.equal(e.amount, 3200);
  assert.equal(e.desc, "Dinner + tip");
});

test("delete vs edit: whichever is newer wins", () => {
  const start = base();
  const dinner = L.liveExpenses(start)[0];
  const edited = L.saveExpense(start, { ...dinner, amount: 3100 }, T0 + 20 * MIN);
  const deletedLater = L.deleteExpense(start, dinner.id, T0 + 30 * MIN);
  assert.equal(assertMergeLaws(edited, deletedLater).expenses.find((x) => x.id === dinner.id).deleted, true);

  const deletedEarlier = L.deleteExpense(start, dinner.id, T0 + 10 * MIN);
  const e = assertMergeLaws(edited, deletedEarlier).expenses.find((x) => x.id === dinner.id);
  assert.equal(e.deleted, undefined);
  assert.equal(e.amount, 3100);
});

test("ties on updatedAt resolve the same way on both phones", () => {
  const start = base();
  const dinner = L.liveExpenses(start)[0];
  const at = T0 + 40 * MIN;
  const deleted = L.deleteExpense(start, dinner.id, at);
  const edited = L.saveExpense(start, { ...dinner, amount: 999 }, at);
  assert.equal(assertMergeLaws(deleted, edited).expenses.find((x) => x.id === dinner.id).deleted, true);

  const editA = L.saveExpense(start, { ...dinner, amount: 1111 }, at);
  const editB = L.saveExpense(start, { ...dinner, amount: 2222 }, at);
  assertMergeLaws(editA, editB);
});

test("trip name and currency: newest change wins", () => {
  const start = base();
  const a = L.updateTrip(start, { name: "Lisbon trip" }, T0 + 50 * MIN);
  const b = L.updateTrip(start, { name: "Portugal", currency: "USD" }, T0 + 60 * MIN);
  const merged = assertMergeLaws(a, b);
  assert.equal(merged.name, "Portugal");
  assert.equal(merged.currency, "USD");
});

test("category: newest change wins, together with the name", () => {
  const start = base();
  const a = L.updateTrip(start, { category: "home" }, T0 + 50 * MIN);
  const b = L.updateTrip(start, { name: "Dinner club", category: "restaurant" }, T0 + 60 * MIN);
  assert.equal(assertMergeLaws(a, b).category, "restaurant");
  assert.equal(assertMergeLaws(start, a).category, "home");
});

test("merge is associative across three phones", () => {
  const start = base();
  const a = addExpense(start, { amount: 100, payer: 0, at: T0 + 2 * MIN, desc: "A" });
  const b = L.deleteExpense(start, L.liveExpenses(start)[0].id, T0 + 3 * MIN);
  const c = L.renameMember(start, memberIds(start)[1], "Bobby", T0 + 4 * MIN);
  assert.deepEqual(
    L.mergeTrips(L.mergeTrips(a, b), c),
    L.mergeTrips(a, L.mergeTrips(b, c)),
  );
});

test("merging through a shared link gives the same result as merging directly", async () => {
  const start = realisticTrip({ expenses: 20 });
  const ids = memberIds(start);
  const a = addExpense(start, { amount: 4321, payer: 2, at: T0 + 9000 * MIN });
  const b = L.addTransfer(start, { from: ids[0], to: ids[1], amount: 100 }, T0 + 9001 * MIN);
  const viaLink = L.mergeTrips(a, await L.decodeTrip(await L.encodeTrip(b)));
  assert.deepEqual(viaLink, L.mergeTrips(a, b));
  assert.ok(!L.sameTrip(viaLink, a));
  assert.ok(L.sameTrip(L.mergeTrips(viaLink, a), viaLink));
});

test("can't merge different trips", () => {
  assert.throws(() => L.mergeTrips(makeTrip(), makeTrip()));
});
