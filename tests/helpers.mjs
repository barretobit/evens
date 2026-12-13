// Shared test fixtures. Not a test file itself (node --test only runs *.test.mjs here).
import * as L from "../assets/logic.js";

export const T0 = Date.UTC(2026, 5, 1, 9, 0, 0);
export const MIN = 60_000;

// Small seeded PRNG so random tests are repeatable.
export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeTrip(names = ["Ana", "Bo", "Cy", "Di"], now = T0) {
  return L.createTrip({ name: "Lisbon", currency: "EUR", memberNames: names }, now);
}

export function memberIds(trip) {
  return L.liveMembers(trip).map((m) => m.id);
}

export function addExpense(trip, { amount, payer = 0, split, desc = "Dinner", at }) {
  const ids = memberIds(trip);
  return L.saveExpense(
    trip,
    {
      desc,
      amount,
      payer: ids[payer],
      split: (split ?? ids.map((_, i) => i)).map((i) => ids[i]),
      kind: "expense",
    },
    at,
  );
}

const DESCRIPTIONS = [
  "Dinner at Cervejaria",
  "Taxi to airport",
  "Groceries",
  "Museum tickets",
  "Coffee and pastries",
  "Fuel",
  "Hotel night",
  "Beach umbrellas",
  "Train to Sintra",
  "Ice cream",
  "Lunch",
  "Wine",
];

// A realistic trip: members joined over 10 days of expenses, some edited, some deleted.
export function realisticTrip({ members = 4, expenses = 50, seed = 7 } = {}) {
  const rand = rng(seed);
  const names = ["Ana", "Bruno", "Carla", "Duarte", "Eva", "Filipe", "Gil", "Helena"].slice(0, members);
  let trip = makeTrip(names);
  let at = T0 + 30 * MIN;
  for (let i = 0; i < expenses; i++) {
    at += Math.floor(rand() * 5 * 60 * MIN);
    const n = members;
    let split = [];
    for (let j = 0; j < n; j++) if (rand() < 0.8) split.push(j);
    if (!split.length) split = [Math.floor(rand() * n)];
    trip = addExpense(trip, {
      amount: 200 + Math.floor(rand() * 15000),
      payer: Math.floor(rand() * n),
      split,
      desc: DESCRIPTIONS[Math.floor(rand() * DESCRIPTIONS.length)],
      at,
    });
  }
  return trip;
}
