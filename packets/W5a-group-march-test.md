# Packet W5a — `tests/unit/group_march.test.ts` (vitest): formation orders march at the slowest member's pace

> Emit ONE complete file. Style/setup template: the context file `tests/unit/commands_fg1.test.ts`
> (copy its imports, `beforeEach` that builds `state`, `queue`, `systems` with
> `orderSystems([makeCommandSystem(queue, structures, ['warden', 'vane'], [], units), makeMovementSystem(), makeCombatTargetingSystem(weapons), makeDamageSystem(weapons), makeProductionSystem(units)])`,
> and its `addSoldier(tx, ty, team, hp, selected)` helper). Lint: no unused vars (never bind an id you don't read), no `any`, `noUncheckedIndexedAccess` (use `!` after `store.get(id)`).

## Behaviour under test (already implemented in `src/sim/systems/{command,movement}.ts`)
- A formation order (`attack-move`, or a right-click `order` onto open ground) issued to **2+ selected combat units**
  sets `movement.groupSpeed` on each to the slowest `movement.speed` of the cohort (ground and flying cohorts separately).
- The movement system steps each unit by `min(speed, groupSpeed)` per tick.
- A `stop` intent deletes `groupSpeed`. An order to a **single** selected unit leaves `groupSpeed` undefined.
- `TILE_SUBUNITS` = 256 world units per tile. Infantry `speed: 12`; make a "tank" with the same `addSoldier` shape but `movement: { target: null, path: [], speed: 6 }`, `armor: { armorClass: 'HEAVY' }`, `health: { hp: 200, maxHp: 200 }`, `faction: { team: 'player', faction: 'assault_tank' }` (write a second helper `addTank(tx, ty, selected)` next to `addSoldier`).
- Intents: `queue.push({ type: 'attack-move', target: dest, tile: { tx, ty } })`, `queue.push({ type: 'order', target: dest, tile: { tx, ty } })`, `queue.push({ type: 'stop' })`. `dest = tileToWorldCenter({ tx, ty })`.

## Tests (one `describe('v0.63 — group march')`)
1. **mixed cohort arrives together**: selected infantry at (4,10) and tank at (4,11); attack-move to (30,10) (no enemies). After 1 tick, both have `groupSpeed === 6`. Run 120 ticks: the distance between the two units is `< TILE_SUBUNITS * 2.5`, and the infantry's x position is `<` its start + 120 * 7 (it did NOT run at 12/tick).
2. **control — without the cap a lone infantry runs at full speed**: one selected infantry, same order: after 1 tick `groupSpeed` is `undefined`; after 40 ticks its x advanced by `>= 40 * 12 - TILE_SUBUNITS` (allow one tile of path rounding).
3. **stop clears the cap**: issue the mixed attack-move, run 5 ticks, `queue.push({ type: 'stop' })`, run 1 tick: both units have `groupSpeed === undefined` and `movement.target === null`.
4. **plain right-click move also matches pace**: mixed cohort, `order` intent to open ground (30,10): after 1 tick both have `groupSpeed === 6`.
5. **determinism**: build two independent states with identical setup + the mixed attack-move, run 200 ticks each; the positions of both units match exactly between the two runs.

## Output format (STRICT)
```
=== FILE: tests/unit/group_march.test.ts ===
…
=== END ===
```
