/**
 * battle.test.ts — determinism + transcript checks for the combat sim. No test framework yet; this is a
 * standalone assert script (run via tsx). The point of the OUTPUT transcript ({@link BattleEvent}) is to
 * make determinism a *guarantee*, not a discipline: same (base, command log) must yield a byte-identical
 * move list on every run and every machine. When it doesn't, you get a readable move-by-move DIFF instead
 * of "hash A ≠ hash B".
 *
 *   pnpm --filter @wn/shared test        (or:  tsx shared/src/game/battle.test.ts)
 */
import assert from 'node:assert/strict';
import { DEMO_RAIDER_BASE, makeRaiderBase, runReplay, formatBattle } from './battle';
import type { BattleCommand, BattleEvent } from './battle';

let passed = 0;
const check = (name: string, fn: () => void): void => { fn(); passed++; console.log(`  ✓ ${name}`); };

// A fixed command log (no RNG) → a fully reproducible battle to assert against. Squads are
// COMMAND-DRIVEN (combat.md §7): a spawn row drops a squad that HOLDS until an order row directs it.
const COMMANDS: BattleCommand[] = [
  { tick: 0, side: 'atk', unitIds: [0, 0, 0, 0, 0, 0], gx: 2, gy: 2 },    // squad 0
  { tick: 10, side: 'atk', order: { squad: 0, building: 3 } },            // → west tower
  { tick: 20, side: 'atk', unitIds: [0, 0, 0, 0, 0, 0], gx: 16, gy: 15 }, // squad 1
  { tick: 30, side: 'atk', order: { squad: 1, building: 4 } },            // → east tower
  { tick: 60, side: 'atk', unitIds: [0, 0, 0, 0], gx: 8, gy: 2 },         // squad 2
  { tick: 70, side: 'atk', order: { squad: 2, building: 0 } },            // → the HQ
  { tick: 500, side: 'atk', order: { squad: 0, building: 1 } },
  { tick: 500, side: 'atk', order: { squad: 1, building: 2 } },
  { tick: 1200, side: 'atk', order: { squad: 0, building: 0 } },
  { tick: 1200, side: 'atk', order: { squad: 2, building: 1 } },
  { tick: 1800, side: 'atk', order: { squad: 1, building: 1 } },
  { tick: 1800, side: 'atk', order: { squad: 2, building: 2 } },
];

const a = runReplay(DEMO_RAIDER_BASE, COMMANDS, { record: true });
const b = runReplay(DEMO_RAIDER_BASE, COMMANDS, { record: true });
const evA = a.events!, evB = b.events!;

console.log('battle sim — determinism + transcript');

check('transcript is deterministic (byte-identical across runs)', () => {
  assert.equal(JSON.stringify(evA), JSON.stringify(evB));
});

check('end-state hash is deterministic', () => {
  assert.equal(a.hash, b.hash);
});

check('recording does not change the outcome (result matches non-recorded run)', () => {
  const plain = runReplay(DEMO_RAIDER_BASE, COMMANDS);
  assert.equal(plain.hash, a.hash);
  assert.deepEqual(plain.result, a.result);
});

check('transcript is non-empty and ends with exactly one END', () => {
  assert.ok(evA.length > 0);
  assert.equal(evA[evA.length - 1]!.k, 'end');
  assert.equal(evA.filter((e) => e.k === 'end').length, 1);
});

check('ticks are monotonic non-decreasing', () => {
  for (let i = 1; i < evA.length; i++) assert.ok(evA[i]!.t >= evA[i - 1]!.t, `tick regressed at ${i}`);
});

check('deployed squads HOLD until ordered (no fire/hit before the first order)', () => {
  const firstOrderT = evA.find((e) => e.k === 'order')!.t;
  for (const e of evA) {
    if (e.k === 'fire' || (e.k === 'hit' && e.src !== undefined)) {
      assert.ok(e.t >= firstOrderT, `attack at t=${e.t} before the first order (t=${firstOrderT})`);
      break; // the first attack is enough — everything before it was the hold
    }
  }
  assert.ok(evA.some((e) => e.k === 'order'), 'no order events in the transcript');
});

check('every death belongs to a unit that spawned first', () => {
  const spawned = new Set<number>();
  for (const e of evA) {
    if (e.k === 'spawn') spawned.add(e.id);
    if (e.k === 'death') assert.ok(spawned.has(e.id), `death of unspawned unit#${(e as Extract<BattleEvent, { k: 'death' }>).id}`);
  }
});

check('the END event agrees with the returned result', () => {
  const end = evA[evA.length - 1] as Extract<BattleEvent, { k: 'end' }>;
  assert.equal(end.rep, a.result.rep);
  assert.equal(end.win, a.result.win);
  assert.equal(end.ticks, a.result.ticks);
});

check('loot: carried ≤ dropped, capped by survivors; ONE named part per survivor (salvage.md §2)', () => {
  const r = a.result;
  assert.ok(r.lootCarried <= r.lootDropped);
  assert.ok(r.lootCarried <= r.survivors * 10 /* CARRY_CAP */);
  const itemCount = Object.values(r.lootItems).reduce((s, n) => s + n, 0);
  assert.ok(itemCount <= r.survivors, `raid hauled ${itemCount} named parts with only ${r.survivors} survivors`);
  // the DEFAULT haul is exactly the first `survivors` parts of the destruction-ordered field loot
  const expected: Record<string, number> = {};
  for (const id of r.lootOrder.slice(0, r.survivors)) expected[id] = (expected[id] ?? 0) + 1;
  assert.deepEqual(r.lootItems, expected);
  if (r.structuresDestroyed === 5) {
    // full clear: EVERY building's frozen drop set is on the field — total = Σ authored/rolled parts
    const total = DEMO_RAIDER_BASE.buildings.reduce((s, b) => s + Object.values(b.drops ?? {}).reduce((a, q) => a + q, 0), 0);
    assert.equal(r.lootOrder.length, total);
    assert.ok(r.lootOrder.includes('mug') && r.lootOrder.includes('earthen-pottery'), 'the central HQ set is in the field loot');
  }
  if (r.survivors === 0) assert.deepEqual(r.lootItems, {});
});

check('base generation is deterministic (layout + drops + rubble field, per world seed)', () => {
  const a1 = makeRaiderBase(12345), a2 = makeRaiderBase(12345), other = makeRaiderBase(54321);
  assert.equal(JSON.stringify(a1), JSON.stringify(a2)); // same seed → byte-identical artifact
  assert.notEqual(JSON.stringify(a1.rubble), JSON.stringify(other.rubble)); // different worlds differ
  assert.ok((a1.rubble?.length ?? 0) > 80, `rubble field too sparse: ${a1.rubble?.length}`);
  // rubble never lands on (or hugs) a building footprint — the generator's blocked ring holds
  for (const r of a1.rubble!) {
    for (const b of a1.buildings) {
      const n = b.type === 'building-raider-hq' ? 4 : 2;
      assert.ok(r.gx < b.gx - 1 || r.gx > b.gx + n || r.gy < b.gy - 1 || r.gy > b.gy + n,
        `rubble at ${r.gx},${r.gy} intrudes on ${b.type} at ${b.gx},${b.gy}`);
    }
  }
});

// Eyeball sample — the "chess move list" for this battle (first + last few moves).
const lines = formatBattle(evA).split('\n');
console.log(`\n  transcript: ${evA.length} events, result ${a.result.win ? 'WIN' : 'LOSS'} rep=${a.result.rep}\n`);
console.log(lines.slice(0, 8).map((l) => '    ' + l).join('\n'));
console.log('    ...');
console.log(lines.slice(-4).map((l) => '    ' + l).join('\n'));

console.log(`\n${passed} checks passed.`);
