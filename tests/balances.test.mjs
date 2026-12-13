import { test } from "node:test";
import assert from "node:assert/strict";
import * as L from "../assets/logic.js";
import { T0, MIN, addExpense, makeTrip, memberIds, rng } from "./helpers.mjs";

const sum = (map) => [...map.values()].reduce((a, b) => a + b, 0);

test("balances for 10.00 paid by Ana, split by 3", () => {
  let trip = makeTrip(["Ana", "Bo", "Cy"]);
  const [ana, bo, cy] = memberIds(trip);
  trip = addExpense(trip, { amount: 1000, payer: 0, at: T0 + MIN });
  const b = L.computeBalances(trip);
  assert.equal(b.get(ana), 666);
  assert.equal(b.get(bo), -333);
  assert.equal(b.get(cy), -333);
  assert.equal(sum(b), 0);
});

function randomTrip(rand, n) {
  let trip = makeTrip(Array.from({ length: n }, (_, i) => `P${i}`));
  const count = Math.floor(rand() * 40);
  for (let i = 0; i < count; i++) {
    let split = [];
    for (let j = 0; j < n; j++) if (rand() < 0.6) split.push(j);
    if (!split.length) split = [0];
    trip = addExpense(trip, {
      amount: 1 + Math.floor(rand() * 50_000),
      payer: Math.floor(rand() * n),
      split,
      at: T0 + (i + 1) * MIN,
    });
  }
  return trip;
}

test("balances always sum to zero", () => {
  const rand = rng(11);
  for (let i = 0; i < 300; i++) {
    const trip = randomTrip(rand, 1 + Math.floor(rand() * 8));
    assert.equal(sum(L.computeBalances(trip)), 0);
  }
});

test("settle-up clears every balance with at most n-1 transfers", () => {
  const rand = rng(12);
  for (let i = 0; i < 300; i++) {
    const n = 1 + Math.floor(rand() * 8);
    const trip = randomTrip(rand, n);
    const balances = L.computeBalances(trip);
    const transfers = L.settleUp(trip);
    assert.ok(transfers.length <= Math.max(0, n - 1), `${transfers.length} transfers for ${n}`);
    for (const t of transfers) {
      assert.ok(Number.isSafeInteger(t.amount) && t.amount > 0);
      assert.ok(balances.get(t.from) < 0, "payer owes money");
      assert.ok(balances.get(t.to) > 0, "receiver is owed money");
    }
    for (const t of transfers) {
      balances.set(t.from, balances.get(t.from) + t.amount);
      balances.set(t.to, balances.get(t.to) - t.amount);
    }
    for (const v of balances.values()) assert.equal(v, 0);
  }
});

test("settle-up is greedy: largest debtor pays largest creditor", () => {
  let trip = makeTrip(["Ana", "Bo", "Cy", "Di"]);
  const [ana, bo, cy, di] = memberIds(trip);
  trip = addExpense(trip, { amount: 9000, payer: 0, split: [0, 1, 2], at: T0 + MIN }); // Ana +6000, Bo -3000, Cy -3000
  trip = addExpense(trip, { amount: 4000, payer: 1, split: [3], at: T0 + 2 * MIN }); // Bo +4000, Di -4000
  assert.deepEqual(Object.fromEntries(L.computeBalances(trip)), {
    [ana]: 6000,
    [bo]: 1000,
    [cy]: -3000,
    [di]: -4000,
  });
  assert.deepEqual(L.settleUp(trip), [
    { from: di, to: ana, amount: 4000 },
    { from: cy, to: ana, amount: 2000 },
    { from: cy, to: bo, amount: 1000 },
  ]);
});

test("marking every suggested transfer as paid settles the trip", () => {
  const rand = rng(13);
  for (let i = 0; i < 50; i++) {
    let trip = randomTrip(rand, 2 + Math.floor(rand() * 6));
    let at = T0 + 1000 * MIN;
    for (const t of L.settleUp(trip)) trip = L.addTransfer(trip, t, (at += MIN));
    assert.deepEqual(L.settleUp(trip), []);
    for (const v of L.computeBalances(trip).values()) assert.equal(v, 0);
  }
});

test("payments count in balances but not in the trip total", () => {
  let trip = makeTrip(["Ana", "Bo"]);
  const [ana, bo] = memberIds(trip);
  trip = addExpense(trip, { amount: 2000, payer: 0, at: T0 + MIN });
  trip = L.addTransfer(trip, { from: bo, to: ana, amount: 1000 }, T0 + 2 * MIN);
  assert.equal(L.tripTotal(trip), 2000);
  assert.equal(L.computeBalances(trip).get(ana), 0);
  assert.equal(L.computeBalances(trip).get(bo), 0);
});

test("a member who appears in expenses can't be removed", () => {
  let trip = makeTrip(["Ana", "Bo", "Cy"]);
  const [ana, bo, cy] = memberIds(trip);
  trip = addExpense(trip, { amount: 1000, payer: 0, split: [0, 1], at: T0 + MIN });
  assert.throws(() => L.removeMember(trip, ana, T0 + 2 * MIN), L.ValidationError);
  assert.throws(() => L.removeMember(trip, bo, T0 + 2 * MIN), L.ValidationError);
  const after = L.removeMember(trip, cy, T0 + 2 * MIN);
  assert.deepEqual(memberIds(after), [ana, bo]);
  assert.equal(after.members.find((m) => m.id === cy).deleted, true);
});
