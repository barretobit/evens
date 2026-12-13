import { test } from "node:test";
import assert from "node:assert/strict";
import * as L from "../assets/logic.js";
import { makeTrip, memberIds, rng } from "./helpers.mjs";

test("10.00 split by 3 gives the extra cent to the first member", () => {
  assert.deepEqual(L.splitEqual(1000, ["a", "b", "c"]), [
    ["a", 334],
    ["b", 333],
    ["c", 333],
  ]);
});

test("leftover cents go to the first members, shares always add up", () => {
  assert.deepEqual(
    L.splitEqual(1, ["a", "b", "c"]).map(([, s]) => s),
    [1, 0, 0],
  );
  assert.deepEqual(
    L.splitEqual(1001, ["a", "b", "c"]).map(([, s]) => s),
    [334, 334, 333],
  );
  const rand = rng(3);
  for (let i = 0; i < 2000; i++) {
    const amount = 1 + Math.floor(rand() * 1_000_000);
    const n = 1 + Math.floor(rand() * 50);
    const shares = L.splitEqual(amount, Array.from({ length: n }, (_, k) => `m${k}`)).map(([, s]) => s);
    assert.equal(shares.reduce((a, b) => a + b, 0), amount);
    assert.ok(Math.max(...shares) - Math.min(...shares) <= 1);
    for (let k = 1; k < n; k++) assert.ok(shares[k - 1] >= shares[k], "extra cents go first");
  }
});

test("rounding follows member order, not the order of the split list", () => {
  const trip = makeTrip(["Ana", "Bo", "Cy"]);
  const [ana, , cy] = memberIds(trip);
  const shares = L.expenseShares(trip, { amount: 101, split: [cy, ana] });
  assert.deepEqual(shares, [
    [ana, 51],
    [cy, 50],
  ]);
});

test("parseAmount accepts comma or dot decimals and returns integer cents", () => {
  const cases = {
    "10": 1000,
    "10.5": 1050,
    "10,5": 1050,
    "10,50": 1050,
    "0.01": 1,
    ",5": 50,
    "10.": 1000,
    " 7 ": 700,
    "1.234,56": 123456,
    "1,234.56": 123456,
    "1 234,56": 123456,
    "1.234.567": 123456700,
    "1.500": 150000,
    "1,000": 100000,
  };
  for (const [input, expected] of Object.entries(cases)) {
    assert.equal(L.parseAmount(input, 2), expected, input);
  }
});

test("parseAmount rejects junk, zero, too many decimals and huge values", () => {
  for (const input of ["", "abc", "-5", "1e3", "0", "0,00", "1.2345", "12.5.6,7", "100000000000", "€5"]) {
    assert.equal(L.parseAmount(input, 2), null, input);
  }
});

test("parseAmount respects the currency's decimals", () => {
  assert.equal(L.parseAmount("1,000", 0), 1000); // JPY
  assert.equal(L.parseAmount("1500", 0), 1500);
  assert.equal(L.parseAmount("12.5", 0), null);
  assert.equal(L.parseAmount("1.234", 3), 1234); // KWD
  assert.equal(L.currencyDigits("JPY"), 0);
  assert.equal(L.currencyDigits("EUR"), 2);
});

test("amountToInput round-trips with parseAmount", () => {
  assert.equal(L.amountToInput(4550, 2), "45.50");
  assert.equal(L.amountToInput(5, 2), "0.05");
  assert.equal(L.amountToInput(1000, 0), "1000");
  for (const v of [1, 9, 10, 99, 100, 12345, 10_000_000_000]) {
    assert.equal(L.parseAmount(L.amountToInput(v, 2), 2), v);
  }
});
