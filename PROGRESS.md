# PROGRESS — Shard Dominion

## v0.64 modern display — 2026-11-03

User request: "Can you modernize this game?" Scoped to the view and tooling layers; `src/sim`,
`src/loaders` and `data/` are unchanged. Details and measurements: top of `STATUS.md`.

- Found by measuring: `imageSmoothingQuality='high'` over 512-1024px frames cost 13 vs 54 fps at
  1080p on a CPU rasteriser. Fixed at the source by resampling sheets, not only by a cheaper filter.
- Found by the art check: sheets with existing transparency went black when keyed; keying now
  only ever removes alpha.
- Found by an independent review: nine defects, all confirmed and fixed (overscroll dead at the
  zoom floor, zoom drift at the floor, opponent selection and cloak leaks, hidden-fight effects,
  unfireable modified bindings, touch tap beside a friendly, box drags lost over the panel,
  three-finger camera jump, stuck arrow on macOS).
- Local coder lane (`cheap`) drafted `stage.test.ts`, accurate apart from limits I had specified
  wrongly; its second file in the same call was cut off and finished by hand.

## Gameplay and controls review — 2026-09-23

User request: deeply review the game and improve gameplay and user controls.

- Fixed disconnected menu paging, unsafe paused/briefing input, repeated discrete
  hotkeys, sidebar click-through, abandoned drags, and inconsistent targeting cancellation.
- Added Shift-selection, Attack/Stop/Army buttons, selected-unit count, Home-to-base,
  visible targeting hints, a controls/tactics guide, and persistent selected-unit routes/rallies.
- Training now uses multiple completed factories; HUD aggregates queues and cancellation
  removes waiting copies before interrupting an active paid job.
- Tests cover actual player actions, deterministic seat-scoped selection, producer routing,
  cancellation priority, and two barracks finishing two units in one production cycle.
- Review detail: docs/GAMEPLAY_REVIEW_2026-09.md.
- Pass: `pnpm run verify`: 65 files passed, 5 skipped; 353 tests passed, 20 skipped.
- Pass: full `pnpm run test:live --workers=4`: 57 passed, 2 skipped (4.7m).
- An initial full run caught lost training requests during construction; fixed by
  preserving pending requests when no completed producer exists, with a regression test.
- Scripted playtest and manual rendered review confirmed routes, selection, command
  buttons, guide, and corrected build instructions. No browser console errors observed.
- Final production-build controls/onboarding recheck: 5 passed (30.9s).
- Retained captures: screenshots/controls-review/. Changes remain local.
- Preview muted. Unrelated FINDINGS.agent-runtime.md preserved.

## Animation follow-up — 2026-09-22

User request: Update the animations as well. Keep the game muted while working.

- Added individual unit phases, stride/suspension, aircraft hover, and settling recoil.
- Firing strips start at the shot and play once; particles and headings follow pause
  and game speed. Particle travel matches at 30/60/120 Hz.
- Layered explosion flash/ring/debris/smoke, bounded the particle pool, smoothed
  refinery exhaust and building lights, and added menu entrances/press feedback.
- Reduced-motion support suppresses cosmetic motion. All changes remain view-only.
- Pass: `pnpm run verify` (typecheck + lint; 64 test files passed, 5 skipped;
  348 tests passed, 20 skipped).
- Pass: `pnpm run test:live --workers=4`: 52 passed, 2 skipped (4.5m).
- Pass: final animation suite: 3 passed (12.1s), including rendered firing pixels,
  pause/resume without a jump, and reduced-motion presentation.
- Skill client: two inspected gameplay screenshots, no console-error files.
  Preview left paused and muted; no deployment or Git publication.

## Visual review — 2026-09-22

Original prompt: review and improve all graphics and images and art on this game.
Follow-up: mute the game while working (confirmed through the pause menu's UNMUTE state).

- Replaced all 12 presentation PNGs: title, credits, four acts, six character portraits.
- Reworked title composition and responsive typography; added hover/focus treatments.
- Reduced terrain/HUD texture noise, softened tile transitions, fixed contour overdraw,
  added layered contact shadows, and sorted sprites consistently by depth.
- Fixed opacity leaking from culled entities, faction accent mismatch, and HUD alignment
  inherited from world labels. Preserved sim contracts, controls, balance, and sprite IDs.
- Audited 199 registered sheets and 13 terrain images. Added presentation decoding,
  responsive menu, full sheet installation, and HUD alignment browser checks.
- `pnpm run verify`: typecheck + lint pass; 63 files passed, 5 skipped;
  345 tests passed, 20 skipped. Final full liveness run: 50 passed, 2 skipped (4.5m).
- Final liveness results and review details: `docs/ART_REVIEW_2026-09.md`.
- Existing `FINDINGS.agent-runtime.md` preserved. No deployment or Git publication.

The procedural presentation generator is historical fallback art and will overwrite
the new paintings if pointed at `public/art/presentation`; see that directory's README.


> **REPO MOVED (2026-07-01):** canonical path is now `~/Code/games/shard-dominion` (was `~/projects/shard-dominion`).
> The operator relocated it as part of a file-system reorganization (games live under `~/Code/games`). The in-flight
> S4A-2 worker runs just found the old `/projects` path empty and blocked — no work lost; repo intact here. The empty
> stale dir was removed.


> The on-disk source of truth between slices. **Read this at the start of every packet; flush it at the end.**
> The plan lives in files (`../game-bakeoff/master-plan/MASTER_PLAN.md`); your window holds one slice.

## Current state

**🧭 v0.42.0 "TRUTH PASS" (2026-07-09) — the consolidation release. Both QA-round-2 reports (static code
audit + autonomous play-test) converged on one root cause: five entity-creation paths had drifted apart and
per-path tests stayed green while the COMPOSED game diverged. Every finding verified, then fixed:**
- **TP-1 Canonical factory** (`src/sim/factory.ts`): seed/production/trigger/AI/placement all build
  identical entities. Produced+triggered gunships FLY with ammo; trigger waves carry stealth/shields/
  containers; seeded AA fires; skypads produce; power demand attaches everywhere. Cross-path parity tests.
- **TP-2 One team economy** (`src/sim/ledger.ts`): spends drain across ALL banks; harvesters dock only at
  OWN operational refineries; relays KEEP their identity on capture and pay cells; scripted grants bypass
  the cap (M14 fix); ConYards carry a 1500 command-reserve (rebuild path after refinery loss).
- **TP-3 Real construction**: placement spawns 20%-hp SITES that build up over buildTimeSeconds; turrets/
  producers/power/docks/radar gate on operational; full-footprint + own-team placement; scaffold rendering.
  All 15 missions power-balanced (honest demand browned out every seeded base — bases got power plants).
- **TP-4**: persistence loader returns heroKills/reserve (was dropping both — the layer was dead);
  stateHash covers ALL authoritative state (11 sensitivity tests); wall cache into the system closure;
  seat-parity views; save payloads carry bonus/deployment/choice and continue reproduces them.
- **TP-5**: contested holds pause; secondaries visible (☆); objective pointer targets the ACTUAL objective;
  ☄ STRIKE UI wired (was dead build:hq); T3 button checks cells; Act I enemies mechanically Emberhand;
  resonance counts extraction even at full storage.
- **TP-6**: AI FINISHER (dead-economy foes get killed, not besieged) + 15-min sudden death; harvesters
  flee from any state; threat-priority targeting (waves fight armies before workers); the balance harness
  is a REAL gate — 6/6 matchups resolve decisively (force or points), timeouts fail.
- **TP-7**: `STATUS.md` = the promised/implemented/verified truth table (M7 gap, Shardborn honesty,
  MP-experimental, 'Mission Kit' naming); RFCs marked historical; package.json 0.42.0.

**🔎 CONSOLIDATION PASS (2026-07-09, v0.41.1) — post-completion sweeps:**
- **Boot smoke:** all 19 routes (title, editor, 4 skirmish configs, all 13 campaign missions) boot with
  zero page errors and a ticking sim.
- **Balance harness** (`tests/balance/sweep.test.ts`, runs with `BALANCE=1`): AI-vs-AI headless matchups
  across factions on the skirmish valley. **First finding was gold:** seat-E won EVERY match including the
  concord mirror — because **the AI could never BUILD a barracks** (every mission pre-seeds one, so it was
  invisible in play; but it also meant the AI never REBUILT a destroyed barracks). Fixed: the AI founds a
  barracks whenever none stands (500cr comfort, refinery-adjacent siting). Post-fix the mirror stalemates
  symmetrically (seat bias gone); AI-vs-AI turtle-timeouts are a harness characteristic, not a live defect.
- AiConfig.team loosened to 'player' | 'enemy' for the harness.

**🏛️ XP-7 "FORGE & ARENA" (2026-07-09, v0.41.0) — THE EXPANSION PLAN IS COMPLETE. XP-1→XP-7 all shipped.**
- **2v2 multiplayer:** the relay scales rooms (join `size`, 1v1 default / 4 for `?mp=1&mode=2v2`); lockstep
  generalized to N seats (tick runs when ALL bundles known; even seats = player side, odd = enemy —
  co-command pairs). 4-seat unit-tested.
- **Faction Strike (skirmish superweapons, data-flagged per the locked decision):** ☄ STRIKE on the DEF tab —
  **T3 + 5 Cells**, arms the cursor, 3s telegraphed reticle (a long-lived marker BOTH players see), then a
  250-dmg 2.5-tile falloff splash. Sim-authoritative (tier + cells checked in command), deterministic,
  MP-safe. One sentence: "T3 + five Cells calls down the sky."
- **Replay browser:** every pause-menu save also lands in a 5-slot history; the title's 🎞 REPLAYS lists
  them — the deterministic sim replays each exactly (the command log IS the replay).
- **Editor (public alias):** `?editor=1` opens the mission kit (launch registered missions, paste/validate/
  run mission JSON, template stamper documented in MISSION_KIT.md). Shardborn groundwork: already a
  selectable faction (stat identity); full living-bases mechanic remains the sequel hook by design.
3 unit tests (4-seat lockstep, strike charge+splash, strike refusals). **223 unit + 31 liveness green.**

**🌋 XP-6 "ACT II · THE DEEP" (2026-07-09, v0.40.0) — THE CAMPAIGN IS COMPLETE: 13 missions, two acts,
a real player choice, and credits.**
- **The Choice machinery (data-driven):** missions may carry `choice: {prompt, options[]}` — a DOM panel
  asks BEFORE the briefing; the pick stores + reboots the branch. `objectives[].onlyIfChoice` filters
  branch objectives at boot; trigger `when.choice` fires branch openers. Retry clears the pick.
- **M11 Cauterize** (survive 5:00 of escalating Directorate gunship waves + keep the refinery; teaches AA),
  **M12 The Renegade** (Corr defects — trigger-gifted tanks the mission FAILS if you lose; break the
  Directorate base), **M13 Choir of Glass** (destroy the Shardborn lattice spires under scripted Riftmaw
  surges), **M14 The First Vein** — SEAL (hold the Vein 4:00 vs Riftmaws + the Orbital-Lance wave) vs
  HARNESS (+800⬡ overdrive open, destroy the Directorate before the Clutch answers). **Superweapons debut
  as scripted set pieces** (Lance/Clutch) per the locked panel decision.
- **Credits roll** after a finale win. m10→m11→…→m14 chained; mission select carries all 13 (Act I 1-6,
  Act II 8-14). M13's illegal defend-objective caught by the validator and re-typed.
2 choice unit tests + 2-scenario xp6_finale gate. **220 unit + 31 liveness green.**

**🚁 XP-5 "SKY-LITE" (2026-07-09, v0.39.0) — the sky opens (shared-lite per the panel).**
- **Gunship** (900, T2, AIR armor, quad_missile, **6-shot sorties**): built at the **Skypad** (600, T2);
  flyers **ignore pathing and walls** (straight-line movement plane), draw lifted with a ground shadow.
  **Empty flyers rearm beside an own Skypad for 1 Cell** (the locked Cells-charge-air-rearm rule).
- **AA answers:** matrix gains the AIR column (bullets 0.6×, rockets 1.2×, shells/siege CANNOT target
  air); **AA Turret** (500, aa_missile); targeting refuses AIR targets for air-blind weapons.
- **Shardstorms** (deterministic weather clock — pure tick function, every 4min a 30s storm): exposed
  flyers bleed 2hp/s; **harvesters mine 2×** (M10's deferred storm-harvest beat, landed); Riftmaw aggro
  +2 tiles; violet vignette + HUD ⛈ chip + `__debugStorm`.
- **Concord identity: shields** — combat units spawn with a 20hp absorb pool eaten before hp, regenerating
  0.5/s after 5s out of combat.
- **AI:** raises an AA turret the moment the foe fields air. Fixed in passing: Longbow/APC were routing to
  the barracks (now war_factory); units loader's own armor enum gained AIR (boot crash caught by probe).
4 unit tests + xp5_air gate (flight over walls, storm hook). **218 unit + 29 liveness green.**

**⚔️ XP-4 "GROUND DEPTH" (2026-07-09, v0.38.0):**
- **Longbow artillery** (900, T2, siege_cannon: 60dmg/r7/**minRange 2**/splash): damage + targeting honor
  minRange (no lock-and-sulk under the barrel); **counter-battery** — siege fire sets `revealedTicks` (3s
  radar ping through fog, decayed in the shared stealth slot). AI salts Longbows every 4th vehicle.
- **Stances** (X cycles aggressive→defensive→hold): hold never acquires (drops targets); defensive engages
  only ≤0.7× range. Sim-authoritative in combatTargeting.
- **Garrison + transport via ONE Container mechanic:** Bunker (450, cap 4) + Skimmer APC (500, T2, cap 5).
  Right-click an own container with infantry → they walk in (movement boards on arrival, stored as
  {kind,hp} snapshots); an occupied bunker ARMS (rifle), an emptied one disarms; **U** spills passengers
  onto the adjacent ring. Container dies → passengers die (RA rule).
- **Aura addons:** Infirmary (500, heals LIGHT 1.5hp/s r3) + Machine Shop (600 T2, heals MEDIUM/HEAVY) —
  powered, own-team, in the construction system's aura pass.
- **Gates** (100): blocksPath + **teamPass** — per-team blocked-tile caches; the owner's units path
  THROUGH their own gates, enemies path around (the XP-1 deferral, landed).
- HUD grew to **three tabs (BASE/DEF/UNITS)**; legend: "X stance · U unload".
6 unit tests + xp4_ground gate (live garrison + unload). **214 unit + 28 liveness green.**

**🔥 XP-3 "EMBERHAND + ACT II·1" (2026-07-09, v0.37.0) — the campaign switches sides.**
- **True asymmetry:** `factionLock` on units (production drops foreign jobs; the HUD hides foreign rosters);
  **Ghostwalker** (Emberhand T2 stealth infantry) + **Sera Vane** (Emberhand hero, 2⬡, aura like the
  Warden's, cap generalized via `hero` flags). E trains your FACTION's hero.
- **Stealth/detection** (the reserved 'agitation' slot): cloaked units cannot be TARGETED; firing decloaks
  5s (damage system); detectors reveal — radar 8 tiles, scouts 5, anything point-blank 1.5. Foe's cloaked
  units are invisible; your own render ghosted. Deterministic scan order.
- **Persistence (locked §11.1.3):** on campaign WIN the hero's kills + up-to-3 surviving veterans bank into
  `campaignProgress` (heroKills, reserve ≤5). Campaign boots offer the **DEPLOYMENT panel** — spend reserve
  on a veteran squad (2 rank-1 infantry) or +200 credits, applied live over the paused briefing. The next
  hero you train spawns with the carried kills (production).
- **ACT II M8–M10 authored** (Emberhand player, Concord antagonist): **Ashfall** (wreck-graveyard salvage
  economy, mission-seeded wrecks, survey-raid trigger), **The Exchange** (hold the centre relay 90s, Yssel's
  betrayal wave, 3 relays), **Stormline** (slip cloaked Ghostwalkers past a picket line to the deep vein;
  scripted neutral Riftmaw stirring via trigger `team: neutral`; storm beat itself lands with XP-5 per
  plan adaptation). m6→m8 chained; Act II rows in mission select; rewards wired.
3 stealth unit tests + missions validation + xp3_act2 gate (M8 boots Emberhand + salvage flows + comms fire;
M10 cloaked ghostwalkers). **208 unit + 27 liveness green.**

**⬡ XP-2 "ECONOMY 2.0" (2026-07-09, v0.36.0) — the unique loop lands.** Per the locked plan (§11):
- **Refined Cells (charges, not money #2):** the T2 **Processing Plant** (K, 800/25s, 25 pwr) converts
  100 credits → 1 Cell every 8s while powered, **cap 12**, never draining the bank below 200. Cells charge
  ELITE systems only: **Warden 2⬡** (production waits without them), **HQ T3 3⬡**. HUD: ⬡ counter beside
  credits + per-button cell chips.
- **Salvage:** vehicles (scout/tank/vehicle/harvester/mcv) die into neutral **wrecks worth 30% of cost**
  (victory system, `leavesWreck` in units.json); **touch a wreck with a harvester to reclaim it** — the
  **Emberhand reclaims with ANY unit** (faction identity, `salvageAll`). Battles fertilize the economy.
- **Resonance v1:** the dock drip writes each side's `minedTotal` (economy component, hashed); Riftmaw
  awakenings now spawn at the bitten tile **nearest the HEAVIEST extractor's bank** — the planet hunts
  whoever mines hardest. HUD: thin resonance bar under the power lamp (fills per 3000 mined).
  `__debugResonance`/`__debugCells` hooks.
- **Capturable Processing Relays:** neutral relays (skirmish maps at 20,13) capture like derricks (5s lone
  presence) and pay **+1 Cell / 20s held** — map fights over Cell access (the panel's market replacement).
- **AI:** founds a Processing Plant AFTER its War Factory (military first, 2000cr comfort threshold).
5 unit tests + xp2_economy gate (plant converts live, resonance climbs, relay flow). **205 unit + 25
liveness green.**

**🏗️ XP-1 "FOUNDATIONS & FORGE-LITE" (2026-07-09) — the EXPANSION begins (v0.35.0).** First phase of the
panel-locked EXPANSION_PLAN §11.6:
- **HQ tech tiers T1→T3:** `TechComponent` on the ConYard; `upgrade-hq` intent (charged up-front, ticked by
  construction: T2 1000/30s, T3 2000/45s from `construction_yard.tierUpgrades` in data); sim-authoritative
  gates (place-structure rejects above-tier builds uncharged; production drops above-tier jobs). War Factory
  + Scout/Tank are T2. `teamTier()` = max tech across living conyards; sides without a yard anchor tier on
  their first building (mission enemies keep working). M5/M6 start at techTier 2 (missions unchanged).
  **AI upgrades its HQ before founding its factory**; skirmish enemies now seed a ConYard.
- **Sidebar TABS (STRUCT/UNITS):** the roster outgrew one column. Tab row + ⬆ HQ TIER upgrade button (with
  progress fill + tier readout) + T2 chips on gated buttons. New `rectOf(action)`/`setTab` HUD API;
  `__debugButtonRect` hook — the 4 coordinate-clicking gates migrated to live-rect clicks (never breaks on
  layout again).
- **Radar (new T2 structure, 600/20s, 20 power):** the minimap requires a living POWERED radar — dark
  "NO RADAR / build one (J, T2)" panel until then; radar-click navigation disabled while dark. Classic C&C
  tech reward. Hotkey J.
- **Walls (50cr, hotkey L):** `blocksPath` structures; A* + nearestWalkable take a blocked-tile set
  (per-tick cached from living wall entities). Units route around wall lines; unit-tested both at the
  pathfind and movement-system level. **Gates (auto-open) deferred to XP-4** (needs per-team dynamic
  pathing; scope-pruned per the three-use rule).
- **MISSION KIT (internal tooling, per review):** `?dev=1` panel — launch any registered mission or PASTE
  mission JSON (zod-validated inline) → boots as `?mission=__dev__` from localStorage;
  `scripts/new-mission.mjs <defense|assault|harvest> <id>` template stamper; `__debugTriggersFired()` hook;
  `docs/MISSION_KIT.md`. The XP-1 gate itself runs on a kit-loaded custom mission — the kit is load-bearing
  from day one.
New: tiers.test (5), walls.test (2), xp1_foundations gate (tiers→upgrade→radar→minimap live). FG-3 tests
made tier-honest. **200 unit + 24 liveness gates green.**

**✨ v0.34.1 (2026-07-09): QA polish + THE EXPANSION PLAN.** (1) **Canvas fills the viewport** (CSS width
min(100vw, 4:3-of-height); input already maps CSS→backing px; playwright viewport pinned 800×640 so
coordinate gates keep CSS==backing). (2) **Edge-scroll tamed**: band 28→16px, 180ms dwell before scrolling,
and the COMMAND panel + radar are dead zones (browsing build buttons no longer drags the camera — the camera
gate re-parks below the panel and provides the regression). (3) **docs/EXPANSION_PLAN.md** — the "beyond the
classics" master plan: Act II *The Waking Deep* (M8–M14, play as Vane/Emberhand, Shardborn antagonist,
persistent hero+veterans, the Choice finale), Economy 2.0 (Refined Cells chain, Syndicate Exchange, salvage
wrecks, storm harvesting), Building 2.0 (T1–T3 tiers, walls/gates, addons, radar, superweapons), Combat 2.0
(air layer, artillery+counter-battery, stealth, stances, garrisons, hero ability kits), true faction
asymmetry (signature rosters + mechanics), editor-lite/replays/2v2, XP-1→XP-7 phasing. §10 decisions open
for the panel. 193 unit + 23 liveness green.

**🧪 v0.34.0 (2026-07-09): QA round 1 — all 6 play-test findings fixed.** First external QA (Claude-in-Chrome
drove the full charter on the live build; report in the session log). Dispositions:
- **BUG-1 (setup screen bypassed):** root cause = mission-select's BACK rebuilt the title with a DIVERGENT
  inline callback that launched skirmish directly. Fix: BACK → `openTitle()` (single source of truth).
  Regression gate added (title → CAMPAIGN → BACK → SKIRMISH → setup visible).
- **BUG-2 (stale faction prices):** HUD labels + affordability now use the SAME `modCost` the production
  system charges (threaded `unitCost` through ViewConfig → HUD).
- **BUG-3 (harvester-loss soft-lock, HIGH):** **emergency salvage trickle** — a side with a refinery but
  zero living harvesters trickles `salvageRatePerSec` (10/s) up to `salvageTrickleCap` (500), both in
  economyConstants.json. Symmetric (AI too), deterministic, capped = comeback mechanic not AFK income.
- **BUG-4 (silent power cliff):** build buttons for power-hungry structures show an amber `⚡◈cost` warning
  when the build would exceed supply — the player learns BEFORE spending 550.
- **BUG-5 (AI opens Assault in minute one, even on Easy):** **difficulty grace period** — no
  Assault/Raid/Pressure before `graceTicks` (easy 3600 = 3min, normal 1500 = 75s, hard 480 = 24s;
  mission-authorable override). Defence (Stabilize/Recover) stays live; aggressive plans downgrade to
  Expand/Develop, so the AI builds through the grace instead of idling.
- **BUG-6 (M2 raider wave skippable by a fast economy):** raid triggers now fire on CREDIT thresholds
  (600 / 1100 of the 1500 quota) instead of wall-time — guaranteed to precede victory.
6 new unit tests (`qa_round1.test.ts`); ai_economy + s6a gates pinned to `difficulty=hard` (they test
aggression mechanics, not pacing) with widened windows. **193 unit + 22 liveness green.**

**🔇 v0.33.1 (2026-07-09): live mute.** Operator feedback: no way to mute without pausing. Fix: **M** toggles
mute anywhere (capture-phase hotkey in main.ts), red "🔇 MUTED (M)" chip beside the credits, legend updated,
`__debugAudio().muted` exposed + gate asserts M toggles WITHOUT pausing the sim.

**🌐 FG-7 "MULTIPLAYER" COMPLETE (2026-07-09, commit b0413be) — shipping as v0.33.0. THE FULL-GAME MASTER
PLAN (FULL_GAME_PLAN.md) IS EXECUTED: every committed phase FG-1→FG-7 is built, verified, and live.**
1v1 lockstep: `server/relay.mjs` (thin forwarding relay — rooms of 2, decides nothing; run
`node server/relay.mjs`, LAN/tailnet-ready, one-file cloud deploy) + `src/net/lockstep.ts` (input-delay 3
ticks; sim runs tick T only when both seats' bundles for T are known; stateHash exchanged every 2s, mismatch
= loud desync halt). Seat plumbing: CommandIntent.team (one command system, actor-scoped), SEAT-SCOPED
selection (the MP-critical fix the tests caught), viewer-team fog/HUD/banner. Entry:
`?mp=1&room=<name>&relay=ws://host:8787`. Browser gate: real relay + two contexts → seats assigned, lockstep
ticks, orders mirror across seats, zero desync. **187 unit + 22 liveness gates green.**

**🏳️ FG-6 "FACTIONS + SAVES" COMPLETE (2026-07-09, commit 8fff349) — shipping as v0.32.0.** **Factions as
data** (src/sim/factions.ts, placeholder-first): Concord / Emberhand (-20% cost, -15% hp, +15% speed) /
Shardborn (+25% hp, -15% speed, +15% cost), applied at all three spawn sites + palette swap; the skirmish
enemy is canonically Emberhand; ?faction= picks yours. **Skirmish setup screen** (map pool: The Valley +
Badlands; faction; difficulty easy/normal/hard scaling AI tempo, never economy). **SAVE/CONTINUE:** the
recorded command log IS the save — CONTINUE fast-forwards it tick-for-tick (determinism = exact resume);
💾 in pause, CONTINUE on title. 3 unit tests incl. live-vs-replay hash equality. **185 unit + 21 liveness
gates green.**

**🐛 FG-5 "THE PLANET FIGHTS BACK" COMPLETE (2026-07-09, commit e5c95db) — shipping as v0.31.0.** The WC3
signature layer, through the lore: **Riftmaws** (planetEvent.ts in its reserved slot — every 3000cr mined
map-wide wakes a neutral burrower, cap 2, at the most-bitten tile; aggros everyone), **capturable derricks**
(neutral rigs in mission `neutrals`; 5s lone presence flips, 5cr/s income; troops don't auto-shred passive
neutrals), **veterancy** (kill attribution → the dormant-since-S0 ExperienceComponent: 3/8 kills → +15%/+30%
damage, gold chevrons), and **the Warden hero** (E, 800cr, capped at one, +15% friendly-damage aura in 4
tiles, cyan halo). 6 unit tests. **181 unit + 19 liveness gates green.**

**📖 FG-4 "CAMPAIGN ARC" COMPLETE (2026-07-09, commit ee161d3) — shipping as v0.30.0.** The story mode is
REAL: **deterministic trigger system** (missionTriggers.ts, composed into the 'mission' slot — time/credits/
objectiveComplete conditions; message/spawn/grantCredits actions, spawned waves arrive attack-moving and the
AI never recalls them), **comm-message panel**, **mission select** (linear unlock, replayable, ✔/🔒),
**secondary-objective rewards** (+credits banked for the next mission), and **missions 2–6 authored**:
Lifeblood (quota + raids) → Hold the Line (4 trigger waves) → The Vein (hold the centre) → Iron & Ash
(build armor, crack the fortress) → The Ashen Warlord (finale + Riftmaw sequel hook). Validation: chain
integrity + trigger/reward references + walkability across all 7 missions. **175 unit + 19 liveness gates
green.**

**⚔️ FG-3 "COMBINED ARMS" COMPLETE (2026-07-09, commit 0f1d203) — shipping as v0.29.0.** The player (and
AI) get vehicles: **War Factory** (W, 1000) produces **Scout Vehicle** (V, 350, fast anti-infantry) +
**Assault Tank** (C, 700, HEAVY, tank_shell_v). Train routing is per-producer (harvester→Refinery,
vehicles→War Factory, foot→Barracks). The reserved **projectile slot is live**: SHELL/SIEGE weapons launch
real shells at the target's position-at-fire — dodgeable, and they **splash** (matrix-scaled, weapon.splash
∕ 0.6-tile default) so clumps and buildings suffer; bullets/rockets stay hitscan. Shells render as tracers;
impact FX/audio ride the existing id-vanish diff. AI founds one War Factory (economy-first: waits for a
2500 bank while an expansion is still open) and salts tanks every 3rd vehicle. 4 new unit tests; projectile
system added to the determinism rig. **167 unit + 17 liveness gates green.**

**💰 FG-2 "MAP ECONOMY" COMPLETE (2026-07-09, commit efebaaa) — shipping as v0.28.0.** The locked
ECONOMY_DESIGN.md phases, delivered: RFC field layout in skirmish (home 3×3@600/side + safe flanks 3×2@650 +
contested centre 3×3@800 at the inter-base midpoint); **buildable Refinery** (F, 1200, de-bundled: no free
harvester/credits) and **Defense Turret** (G, 550, fights via raider_cannon); **distance-discounted harvest
seek** (density − 100/tile → home-field-first, expansion is a decision); **per-team power** (power.ts was
pooling both sides — fixed) with soft shortage penalties (production 60% speed, turrets +50% cooldown);
**repair** (sidebar 🔧 toggle, heals ~20s, drains ~30% cost, auto-clears); **AI Expand ACTIVATED** (fat bank
+ rich unexploited field → founds a refinery at the same price the player pays). HUD: 7-row sidebar +
repair row + summed multi-refinery storage. 6 new unit tests + fg2_economy gate; s1/p1 poll the first
deposit. **163 unit + 17 liveness gates green.**

**🏁 FG-1 "GAME FEEL" COMPLETE (2026-07-09) — shipping as v0.27.0.** Three slices on top of v0.26's
audio+pause:
- **🗺️ PATHFINDING + COLLISION (commit ec71fd5):** deterministic A* (`src/sim/pathfind.ts`: 8-dir, no
  corner-cutting, octile, int costs, stable ties) + `movement.ts` path-following (computed once per ORDER
  via additive `MovementComponent.pathGoal`; unreachable → straight-line fallback) + unit separation
  (centre-line push, id-tie-broken, never onto unwalkable; HARVEST/DOCK harvesters exempt). Mapgen now
  scatters IMPASSABLE mesas APPENDED after the original scatters (rng stream unchanged → existing mission
  terrain identical + new obstacles). **determinism.test.ts: 600 ticks, full stack, two rigs, identical
  stateHash — the lockstep-MP substrate gate.** 8 pathfind tests incl. mission-map sanity (skirmish+M1).
- **⚔️ COMMAND VOCABULARY (commit abdfe59):** attack-move (A+click; holds to fight whatever
  combatTargeting acquires, resumes when it dies — `movement.attackMove`), stop (S), rally points
  (ground-order on a selected producer → `production.rally`, additive; fresh combat units move there,
  drawn as dashed line + pennant), double-click select-all-of-type. Esc yields placement→attack-move→pause.
  5 unit tests + commands.spec.ts gate; determinism script covers the new intents.
- **💀 DEATH FEEL:** persistent fading scorch + wreck-chunk decals where things die (view-only, drawn
  under entities, capped at 60).
**157 unit + 16 liveness gates green.** FG-1 exit criteria from FULL_GAME_PLAN.md all met: sound, pause/
speed, pathfinding, no unit-stacking, attack-move/stop/rally, death persistence, determinism harness.

**v0.26.0 SLICE BUILT + VERIFIED (2026-07-09, pending operator deploy OK) — FG-1 "game feel" begins:**
- **🔊 AUDIO (grade was F → the game makes sound):** `src/view/audio.ts` — procedural WebAudio engine, zero
  asset files (all synthesized; voices individually replaceable later). SFX: UI click / select / order-ack /
  rifle + rocket shots / small + big explosions / structure-place thud / train-ready chime / dock deposit
  ding / base + harvester under-attack klaxons (the schema's audio cue set, implemented at last) / win-lose
  motifs; plus a generative dark-desert music bed (detuned saw pad + sparse D-minor plucks). Events emitted
  from the renderer's existing sim-transition FX diff (shots=cooldown jump, deaths=id gone, train-ready=new
  player id, under-attack=player hp drop, dock=DOCK→SEEK) + input hooks. Per-voice throttling; volume/mute
  persist to localStorage; AudioContext resumes on the briefing dismiss click (autoplay policy).
- **⏸️ PAUSE + GAME SPEED:** view-level time scale gates tick accumulation (`dt × scale` into `accumulate()`
  — sim stays fixed 20 Hz, determinism untouched; 0 = paused, render continues). P/Esc opens a pause menu
  (volume slider, mute, 0.5/1/1.5/2× speed, Restart Mission, Main Menu); +/− speed hotkeys. Esc yields to
  placement-cancel via a capture-phase keydown (fires before input's bubble listener). Debug hooks:
  `__debugAudio/__debugTimeScale/__debugTick`. New gate `audio_pause.spec.ts` (context running, voice played,
  P freezes tick, resume advances). **143 unit + 15 liveness green.** Commit cef8f9b.
- **📋 Master plan decisions locked (operator):** theme ratified · heroes IN · **multiplayer PROMOTED to
  committed FG-7** · **3–4 factions** (Emberhand, Shardborn, opt. Reach Syndicate — placeholder-first via the
  procedural fallback_geometry chassis) · **animation frames sooner** (ART_ASSETS_SPEC §0.6 = paste-ready
  4-frame walk-strip Grok prompts; loader has supported frames+fps sidecars since v0.13).

**SHIPPED PLAYABLE RTS — v0.25.0 live at speedrungames.net/games/shard-dominion/.** `pnpm run verify`:
**157 unit tests** · `pnpm run test:live`: **16 Playwright gates** — all green.

- **📖 v0.25.0 "STORY MODE" — CAMPAIGN CP-1 (2026-07-08):** the panel-reviewed campaign framework
  (`docs/CAMPAIGN_DESIGN.md`) — a **title menu** (Campaign / Skirmish) → **Mission 1 "First Light"**
  (briefing with Marshal Corr + Sera Vane → live objective banner → destroy the Emberhand watch-post →
  Victory/Defeat debrief → Next/Retry/Menu). The whole game is now **mission-driven**: `bootstrap()` seeds any
  match from a mission file via `src/sim/seedMission.ts` (skirmish.json reproduces the original valley, so all
  pre-existing gates pass unchanged); a Zod **mission loader** (`src/loaders/missions.ts`) + `validate:missions`
  gate; the **objective system** (`src/sim/systems/objectives.ts`) runs in the reserved `'mission'` SYSTEM_ORDER
  slot and is authoritative for win/lose (typed objectives destroy/eliminate/survive/hold/accumulate/build/reach
  + failures defend/defeated); `src/view/menu.ts` DOM overlays + `localStorage` progress (versioned, keyed by
  mission id); `'?mission=<id>'` deep-links any mission. 12 objective unit tests + 6 mission-validation tests +
  a `campaign` liveness gate. Skirmish preserved as the default mission. 143 unit + 14 liveness green.

- **🤖 v0.24.0 "THE OPPONENT" — REAL AI ECONOMY + GOAL-DRIVEN FSM (2026-07-07):** Phase 1 of the panel-
  reviewed economy overhaul (`docs/ECONOMY_DESIGN.md`). Root cause of the operator's "AI too weak / economy
  too fast / matches too short": the economy was a static allowance and **the AI had no economy** (a fixed
  600cr, no harvester → ~6 infantry ever). Fixes: (1) the enemy now runs a **real economy** — own harvester +
  home field → harvested income funds production. (2) `ai.ts` rewritten as a **goal-driven FSM** (Stabilize /
  Recover / Raid / Assault / Pressure / Develop; Expand latent until v0.25) with **reactive composition**
  (counters the player's mix) + **army-value assault thresholds** that escalate over time — sim-pure &
  deterministic (throttled on `state.tick`, no RNG). (3) Economy tuning (data): start 700→600, dockRate
  100→80, cargo 700→600, harvest fill ~1.4s→~5s (visible/raidable), harvester 400/8s→450/12s. (4) Harvesters
  gain health+armor and **flee when hit** (E6); the AI rebuilds a lost harvester at its refinery. (5)
  `shardDensity` folded into `stateHash` (determinism). (6) Per-team economy telemetry + AI-state debug hooks
  (E10, `__debugEconomyTeams`/`__debugAiState`). Rewrote ai/ai_waves unit suites for the FSM; new
  `ai_economy` liveness gate (AI harvests→funds an army→escalates, without instawinning). 125 unit + 13
  liveness green. **Read `HANDOFF.md` for how to
work + the deploy pipeline + open threads.** Feature set (v0.7→v0.23, newest entries below): Warcraft-style
build-up opening; **real Grok painted sprites + seamless terrain tiles**; **clickable C&C build sidebar** (live
progress fill + `×N` queue + context cursors); **edge-scroll + wheel-zoom + radar click-jump** camera (clamped);
right-click move/attack/mine; buildable **harvesters** (from the Refinery, turn one); mission briefing (goal-first
+ how-to); harvest/fire FX; wave-attacking AI; win by destroying the enemy base. **Open:** purple building-base
(Grok re-gen), balance pass (AI too weak / economy too fast / matches too short) — see HANDOFF.md §Open threads.

- **🏭 HARVESTER-FROM-REFINERY LIVE (2026-07-07, v0.23.0):** operator feedback — harvesters were gated behind the
  Barracks; make them C&C-accurate. Now the **Refinery produces harvesters from turn one** (it carries a
  `production` component seeded in `main.ts`); combat units still come from the Barracks. `command.ts`'s `train`
  handler routes by unit type (`harvester` → the player's `refinery` producer, else → `barracks`). HUD greys the
  Harvester button against the Refinery (always present), not the Barracks; per-button progress/queue now read the
  correct producer via a `getProducer(faction)` helper. New `__debugHarvesterCount` hook + `harvester_refinery`
  liveness gate (click Harvester turn-one with NO Barracks → one builds) + a `train`-routing unit test. 121 unit +
  12 liveness green.

- **P1 visual-grammar pass (2026-07-02):** the "not even Dune-2000 level" fix — **view-only**
  (`renderer.ts` + `hud.ts`, zero sim/contract change). Units now draw as **oriented chassis
  silhouettes** (infantry torso+rifle/launcher, wedge vehicle w/ turret, chunky harvester, MCV crawler)
  with weapon tells + team stripe + contact shadows, facing their move/combat target. Terrain gets
  **deterministic per-tile texture** (sand grain, rock facets/cracks, dune ridges, glowing crystalline
  **shard flecks**) honoring all 3 fog states. Buildings are **grounded** (drop shadow + beveled body +
  type detail: refinery silos, barracks door, con-yard crane, power pylon). HUD is a framed **COMMAND
  panel** (credits ◈, power lamp, cargo/store bars, T/R build roster w/ affordability + live progress,
  hotkey legend). Done directly by Claude (aesthetic judgement + the builder can't see its output);
  verified via gate screenshots. **Deployed live v0.8.0.** Screenshots in `screenshots/`.

- **The full player loop now works:** harvest → bank credits → **T/R train infantry/rocket troopers from a
  barracks** → select/move (control groups) → RPS combat with fog → **destroy the enemy's units + producers to
  WIN** (P0a made buildings destructible). The AI does the same against you.
- **P0a destructible buildings (2026-07-02):** buildings get health + armor BUILDING; match is winnable. Fixed a
  victory regression (seen-tracking moved to a pre-cull existence scan so a first-tick kill still registers).
- **P0b player production (2026-07-02):** player Barracks seeded; **T = train infantry (100), R = train rocket
  trooper (200)**; HUD build hint; `__debugPlayerQueue` hook. Orchestrator finish-lined a readonly-queue type, an
  unused destructure, and 3 test-timing bugs (production drains the queue same-tick; wrong credit math; rocket
  needs 80 ticks not 65). Verified on screen (p0b gate: pressing T grows the player force).
- **P0c sustaining economy (2026-07-02):** replaced token demo seeding with a real field (natural shard 300 +
  a 3×3 home field at 800) — a single harvester banks 500→1900 in 30s then refills toward the 2000 cap. Fixed two
  fragile S2 gates the faster harvester exposed (move-test Y tolerance; box-select now targets the stationary base).
- **🏜️ REAL TERRAIN TILES + ZOOM SCALING LIVE (2026-07-03, v0.20.0, commit 73699c7):** 9 seamless Grok ground
  tiles (sand ×2, deep_sand, dune, rock, impassable, shard full/mid/low; all tile perfectly — edge-diff ~1-3)
  imported 512→128px (138KB). spritebank.loadTerrain()/getTerrainTile() (sand variant by hash, Shard art by
  density); drawTerrain blits the real tile + fog-dim overlay, procedural fallback per-tile. **Zoom fix:** the
  wheel-zoom I added earlier sized tiles/sprites at a FIXED 32px → gaps when zoomed in. Now tile size + all
  size-based draws (sprites, slabs, rings, health bars, ghost, accents, harvester glow) scale by camera.zoom.
  Verified live: painted terrain renders seamlessly, zoom-in holds up, sprites stay proportional. 119 unit + 10
  liveness green. **Open cosmetic:** Grok's building sprites have a purple base platform that reads oddly on sand.
- **🕹️ C&C/RED-ALERT CONTROL INTERFACE LIVE (2026-07-03, v0.19.0, commit dd15587):** feedback 'make the control
  interface act more like C&C Red Alert'. (1) The BUILD panel is now a CLICKABLE SIDEBAR: Infantry/Rocket (click to
  train), Barracks/Power (click → placement → click map). Buttons show a hotkey chip + name + cost, hover-highlight,
  and grey out when unaffordable or missing a prerequisite (train needs a Barracks). Hotkeys still work. (2) Context
  CURSORS: crosshair over enemies, pointer over own units/buttons, cell in placement. HUD.buttonAt() + input swallow
  the button click; getHover drives the highlight. New hud.spec.ts gate (click Barracks → builds). 119 unit + 10
  liveness green.
- **🔧 NO-MOBILE-BUILDINGS + ACTION FX LIVE (2026-07-03, v0.18.0, commit 4eb1763):** feedback 'buildings look
  mobile; missing harvest/fire animations'. (1) BUG fix: the right-click move/order handler grafted a movement
  component onto ANY selected entity → selecting a building + right-click drove it off. Guard: order+move handlers
  skip entities with a building component (unit-tested). (2) Action FX (Grok sprites are single-frame → procedural):
  harvesters kick up purple Shard flecks while HARVESTing; firing units get a brighter muzzle flash + a tracer
  streak to target (new beam/spark particle kinds). 119 unit + 9 liveness green.
- **🔍 ZOOM/PAN + CLEAR GOAL LIVE (2026-07-03, v0.17.0, commit 9bd5948):** feedback 'hard to tell the point/
  how to play; want zoom+pan'. (1) Camera: mouse-WHEEL zoom-to-cursor (0.55–2.6) + MIDDLE-DRAG pan (arrows still
  pan) — contract transform already applies cam.zoom so input just mutates the live camera + screenToWorld stays
  correct; minimap viewport scales with zoom. (2) Briefing rewritten goal-first: a highlighted GOAL banner
  ('destroy the enemy base') + a 5-step HOW TO PLAY list + camera hint (dropped the controls table). (3) Objective
  always visible: red marker on the radar at the enemy base + an off-screen 'ENEMY BASE' pointer arrow (hidden when
  on-screen/after win). Verified live: zoom-out + radar objective marker render. 118 unit + 9 liveness green.
- **⚔️ WARCRAFT-STYLE OPENING + COMMANDS LIVE (2026-07-03, v0.16.0, commit da4f87c):** play feedback was
  'I can move units but can't direct them (no attack/harvest/build), and it starts mid-game'. Fixes: (1)
  RIGHT-CLICK is context-sensitive (new 'order' intent) — enemy=attack, Shard=send harvester to mine, ground=move;
  (2) build-up start: you begin with a Construction Yard + Refinery (hub) + 1 Harvester + 2 troops + 700cr, NO
  pre-built army (removed the seeded barracks + MCV); (3) buildable Barracks — B places one (charges 300cr, gets a
  production component so T/R work), N builds a Power Node; place-structure now charges credits; (4) reworked 5-step
  objectives (select→command→build barracks→train→attack) + Warcraft-style briefing; HUD hints updated. New
  order_build.test.ts (5); gates s3→'build a Barracks', p0b→'build then train'. 118 unit + 9 liveness green.
- **🖼️ REAL SPRITES LIVE (2026-07-03, v0.15.0, commit 82ba44e):** 14 Grok-generated painted sprites are in the
  game — vehicle/infantry/rocket_trooper (both teams), harvester/mcv/power_node (player), refinery/barracks (both
  teams), construction_yard (neutral). Pipeline: operator moved the folder out of the TCC-locked ~/Downloads into
  the repo → `scripts/import-art.mjs` mapped them in. **Two fixes during integration:** (1) macOS TCC blocks my
  terminal from reading ~/Downloads AND ~/Desktop entirely ('Operation not permitted') — the operator must move
  files into ~/Code for me to see them; (2) Grok vignetted the 'flat' magenta bg (corners pure #ff00ff, centre
  drifts), so exact-distance chroma-key left a pink halo → rewrote `chromaKeyOut` to key by COLOUR FAMILY (magenta
  = R+B high, G low), which removes every magenta shade while sparing blue/red/cyan/yellow. Downscaled 1024→256px
  (payload 5.7MB→0.6MB). Verified live in-browser: painted refinery/MCV/conyard/infantry/barracks render clean on
  the desert, no magenta. 113 unit + 9 liveness gates green.
- **🎨 IMAGE-GEN ASSET PATH LIVE (2026-07-03, v0.14.0, commit abb3409):** adapted the loader to what AI image
  tools actually produce (one clean top-down sprite, opaque bg) instead of precise facing atlases. `chromaKeyOut()`
  removes a flat key colour (#ff00ff) → transparent at load (edge feather); `drawReal` gains `rotateFrom` mode that
  rotates a single top-down sprite to the unit heading (buildings static). `scripts/import-art.mjs` maps a dropped
  folder of `assetId__team__state.(png|jpg)` → public/art + sidecars + manifest merge. Spec §0.5 = PATH A (image
  gen: single magenta-bg PNG facing up) vs PATH B (pre-rendered atlas). Verified live: magenta test sprite keyed
  clean + rotated to the harvester heading. **Grok delivered .jpg (no alpha) — rejected; gave the operator a
  corrected Grok prompt (single sprite, magenta bg, PNG).** 113 unit + 9 liveness gates green.
- **🎨 REAL-ASSET SPRITE LOADER LIVE (2026-07-03, v0.13.0, commit 7e6a6ec):** the pipeline for commissioned/
  generated art is built + shipped. `spritebank` loads delivered sheets from `public/art/manifest.json` + JSON
  sidecars; a real sheet OVERRIDES the procedural bake for its (assetId, team), everything else stays procedural
  → assets can land one at a time. Pure `facingToRow()` maps engine heading → sheet facing row (facing0/order
  aware, unit-tested); `drawReal()` slices the grid, places on the pivot, advances anim by fps. Drop-zone at
  `public/art/` (README + manifest.example.json; NO manifest.json yet → prod stays procedural). Spec at
  `docs/ART_ASSETS_SPEC.md`. **Verified live in-browser:** an injected test sheet swapped the MCV sprite (green
  arrow correctly pointed North for the idle unit) while all other units stayed procedural — proves install →
  facing → slice → pivot AND per-asset fallback. 113 unit + 9 liveness gates green. **Next:** operator delivers
  art to spec → I add manifest.json entries → sprites swap in automatically.
- **🛰️ S7-3 SPRITES + RADAR MINIMAP LIVE (2026-07-03, v0.12.0, commit ccff729):** verified in a foreground
  Chrome tab (localhost, identical bundle) — no console errors. **S7-3 (art):** richer baked sprites — vehicle
  gains an engine deck/louvres, turret hatch, side-skirts, barrel collar; harvester gains hazard stripes + scoop
  blade + exhaust stack; MCV gains fold-out panel seams + core vents; infantry gain backpack + shoulders. Bigger
  cells (U 40→44, BLDG 60→64). **Deeper RTS: radar minimap** (bottom-left) — baked terrain layer + live fog
  shading + team unit blips + camera-viewport rect; **LEFT-CLICK the radar recentres the camera** (verified: click
  NE → camera jumped, viewport rect moved). New View.minimapRect()/minimapJump(); input swallows radar clicks so
  they don't select/move on the field. 108 unit + 9 liveness gates green. **Honest note:** the promised PNG
  sprite-sheet load path was deferred in favour of visible sprite detail; true commissioned/generated bitmap art
  is still the only path to a dramatic art jump (procedural has plateaued).
- **🎨 S7-2 BAKED SPRITES + ⚔️ S6B AI WAVES LIVE (2026-07-03, v0.11.0, commit d5f201e):**
  **S7-2 (art):** new `src/view/spritebank.ts` pre-bakes every unit into 16 FIXED-LIT directional frames at 2×
  supersampling + buildings into lit bodies, then blits (the Westwood 'sprite' technique — consistent sun
  regardless of heading + crisper edges, vs rotating a vector whose shading spins with it). Renderer draws live
  animated accents (refinery exhaust, conyard crane+beacon, power pulse) + harvester ore-glow over baked bodies;
  FX + terrain-blending retained. Verified rendering on a foreground localhost tab (identical bundle), no console
  errors. **S6B (AI):** enemy now attacks in continuous ROLLING WAVES — accumulate fresh combat units, send each
  armySize batch at the player, never re-order committed units, prune the dead so the dispatched set can't leak.
  Sustained pressure vs the old one-shot muster. **Delegation note:** ai.ts drafted by the local Qwen coder
  (`hermes-ask code`) from a scaffolded packet; orchestrator reviewed + authored `tests/unit/ai_waves.test.ts`
  (3 wave tests). 108 unit + 9 liveness gates green; deploy verified by state. **Still open (S7-3, if wanted):**
  true hand-authored/rendered bitmap sprite-sheet ART needs commissioned/generated assets — beyond procedural.
- **🎨 S7-1 ART PASS + HUD-POLISH LIVE (2026-07-03, v0.10.0, commit 3d96a65):** driven-through & verified via
  Claude-in-Chrome on the live site. (A) HUD is now hidden while the briefing is up — the COMMAND panel no longer
  bleeds past the briefing frame. (B) Procedural high-fidelity render (view-only, IP-clean, zero external assets):
  units are tracked/shaded chassis (treads, turret+barrel, infantry helmets, harvester ore-glow, contact shadows,
  dark outlines); buildings are EXTRUDED (lit roof + dark front face, shaded silos, seams/rivets) with idle animation
  (refinery exhaust, conyard crane+beacon, power blink); terrain uses neighbour-aware EDGE BLENDING + ambient shadow
  from raised rock; combat FX = muzzle flashes on fire + debris explosions on death (view particle diff of sim
  transitions). Fixed a render-crash: rgb() now parses #rgb shorthand (was NaN-ing gradient colors). 105 unit + 9
  liveness gates green. **Honest gap:** this is procedural sprite-GEOMETRY at much higher fidelity — true bitmap
  sprite-sheet art (hand-drawn/rendered isometric) is a heavier S7-2 if the operator wants to commission assets.
- **🎮 ONBOARDING + INTERACTION FIX LIVE (2026-07-03, v0.9.0, commit bfc37c1):** addresses play-test feedback
  "I can see shapes moving but cannot interact, and there's no story/path to begin."
  (1) **Interaction bug FIXED** — `input.getMousePos` now scales CSS-pixel cursor coords into the canvas's 800×600
  backing store (`canvas.width/rect.width`). Before, any embed/scale (the portal) mis-mapped every click → selection
  silently failed → "can't interact." (2) **Mission briefing** (story + goal + controls) pauses the sim until the
  player clicks "TAKE COMMAND" — the dismiss-click also grabs keyboard focus (fixes iframe key capture). (3) **Staged
  first-match objectives** (select → move → train → attack) advance by observing what the player does (view-only, no
  contract/sim change). (4) Responsive, focusable canvas. New `src/view/onboarding.ts`. All 7 gates updated to
  take-command first; new `p1.spec.ts` proves briefing-pause → start → click-selects-a-unit. **105 unit + 9 liveness
  gates green.** Deploy verified by state (ready) not URL polling.
- **🌐 P1 VISUAL-GRAMMAR BUILD LIVE (2026-07-03):** speedrungames.net/games/shard-dominion/ now serves the P1
  bundle (index-D_7piw3Y.js, deploy e5081bb ready). **Deploy postmortem:** a hand-rewritten manifest.json (after an
  rm -rf dropped the original) omitted buildHash/buildTimestamp/lastUpdated → the prebuild registry validator failed
  every deploy for ~15h (exit 2), so the site silently kept serving the older P0 build. Lesson: never hand-write a
  game manifest (validator-required provenance fields); verify deploys by Netlify deploy-STATE (error vs ready), not
  by URL polling (a never-200 URL is indistinguishable from 'still building').
- **🌐 (2026-07-02): the PLAYABLE build was live at speedrungames.net/games/shard-dominion/** (v0.7.0,
  sourceCommit updated; manifest restored after an rm -rf dropped it). Verified live (95KB bundle 200, train caption).
- **AWAITING: operator play-test round 2** — the full loop now exists (train an army, fund it, destroy the enemy
  base to win). Then P1: §11.1 visual-grammar pass (the art complaint).
- **(done) P0c: sustaining economy** — shard fields are currently token demo density (~30s of income); give the
  player real, larger/regenerating fields so a full match is fundable. THEN redeploy to speedrungames.net +
  operator play-test round 2. THEN the §11.1 visual-grammar pass (the art complaint).
- **Not yet:** real sprites (S7 art pipeline), AI expand/rebuild (S6B), First Match Guidance (§5.9).

## Done so far
- Repo scaffolded: TS + Canvas2D + Vite + Vitest + zod + ESLint, single package, pnpm. `pnpm run verify` green.
- **S0 alive (2026-06-30):** `src/view/{index,renderer}.ts` (canvas renderer + camera + rAF fixed-timestep
  driver + prev→current interpolation), `src/sim/systems/movement.ts` (minimal step-toward-target mover, sim-pure),
  `src/main.ts` (bootstrap: 1 refinery + 1 harvester w/ a movement target + `__debugHarvesterScreenPos` hook),
  `index.html`, `tests/liveness/s0.spec.ts` + `playwright.config.ts` (build+preview gate), `test:live` script,
  `@playwright/test` devDep. Contract layer untouched; guardrails held. Orchestrator finish-line fixes were
  mechanical only (CI-green): ESM `__dirname`, missing `page.goto('/')`, `noUncheckedIndexedAccess` guard,
  unused-symbol removal.
- **S0 contract-compliance pass (2026-06-30, operator-approved):** the two flagged deviations are now FIXED.
  The renderer drives the sim through the contract `accumulate()` + `runTick()` (was an inline reimplemented
  loop — a BUILD_CONSTITUTION §51-55 anti-pattern; also fixed a latent bug where multi-tick catch-up counted
  steps but only ran systems once, so the sim under-advanced on slow frames). `__debugHarvesterScreenPos` now
  reuses `worldToScreen` instead of a hand-rolled transform. SYSTEM_ORDER + determinism are now owned by the
  contract loop — the foundation S1's `harvest`-after-`movement` ordering depends on. Both gates still green.
- **Immutable contract layer** written, compiled, and contract-tested (see `BUILD_CONSTITUTION.md` for the list):
  coords (3-space fixed-point), ids, components (one entity shape), store, grid (single spatial index), map
  (seeded), rng (mulberry32), hash (FNV-1a), state, loop (fixed-timestep + canonical SYSTEM_ORDER + **blocking
  determinism smoke**), combat-types, data schemas (units/buildings/weapons/**graphics/audio/onboarding**),
  loader (fail-fast + cross-ref), and locked `data/weapons.json` (matrix + values).
- **Both guardrails proven red-on-violation:** sim-purity (`Date`/`Math.random` in `src/sim`), and
  no-second-spatial-index (a system importing `makeGridManager`).
- **S1 economy visible (2026-06-30):** `src/sim/systems/harvest.ts` (harvester FSM SEEK→HARVEST→RETURN→DOCK),
  `src/view/hud.ts` (credits + cargo + storage bars, overflow warning), `src/loaders/economyConstants.ts` + zod
  schema + `data/economyConstants.json` (harvest 25, cap 700, dock 100/s, store 2000 — a NEW loader file, the
  pinned `schemas.ts`/`loader.ts` untouched), `tests/unit/economy.test.ts` (7 FSM tests incl. magnitude +
  overflow), `tests/liveness/s1.spec.ts`. Additive-only edits to pinned `components.ts` (EconomyComponent,
  HarvestComponent) + `state.ts` (`shardDensity` map) — accepted as necessary ECS growth (the bag is additive;
  see BUILD_CONSTITUTION note). **History:** built by alex-builder across two rounds; round-1 had 2 missing FSM
  transitions + a wrong economy model, bounced as `packets/S1-FIX1.md`; round-2 nailed the design + the magnitude
  tests but left finish-line defects (dock drip `/60`→should be `/SIM_TICK_RATE`, an overflow deadlock, a
  self-defeating demo seed, an unwired gate assertion, drip-vs-window test mismatch) which the orchestrator
  finish-lined. Economy semantics: single credits pool, docking drips cargo→credits at 100 cr/s (1:1), capped at
  2000, overflow LOST. (Harvest fill rate is per-tick/provisional for a snappy demo; final balance is S6D's job.)
- **Known minor follow-ups (non-blocking):** shard density isn't rendered as visual depletion yet (mechanic is
  unit-tested + HUD-readable, not tile-colored); `shardDensity` isn't in `stateHash` yet (a determinism gap that
  matters at S5, not now).
- **S2 select & command (2026-06-30):** `src/view/input.ts` (mouse/keyboard → WORLD-space intents via the contract
  coord fns; the view owns the camera), `src/sim/systems/command.ts` (the `command` SimSystem — first in
  SYSTEM_ORDER — drains intents, applies selection/move, owns confirmation markers), renderer extended (selection
  rings, dashed box, fading move markers), additive `SelectionComponent` + `HarvestComponent.state` gained `IDLE`.
  `tests/unit/command.test.ts` (6) + `tests/liveness/s2.spec.ts` (click-select, box-select, move+marker).
  **History:** built by alex-builder (blocked at 5 protocol-violations, as usual). The build had an **architecture
  violation** the orchestrator corrected: camera (a screen concept) was put on the pinned `SimState` and read via
  `(state as any)`, and the renderer duplicated input handling. Fix: camera is now VIEW-ONLY (pan applied straight
  to the view camera, never a sim command); input converts screen→world before queuing so the command system is
  screen-blind; markers are exposed on the command system (not stashed on state); renderer's duplicate handlers
  removed; syntax error + a marker double-decrement fixed; Playwright clicks offset by the canvas box. The sim/view
  boundary is clean again — no `as any`, no camera on the sim contract.

## S3 build history (2026-07-01)
- **S3 build history (2026-07-01):** Built by alex-builder across the S3 packet + S3-FIX1 (both blocked at protocol-violation; retries capped at 2,
  so ~38 + ~11 min instead of the old 5-retry churn). The AGENTS.md investment helped TIME but did NOT prevent:
  a pinned-file edit (`coords.ts` TILE_SHIFT export — orchestrator reverted), inline `>> TILE_SHIFT` tile math
  (→ `worldToTile`), a duplicate `makeCommandQueue`, an unwired feature (deploy/place intents defined but never
  emitted), and BOTH tests skipped. S3-FIX1 wired the input but still skipped the tests. Orchestrator finish-lined:
  contract-cleaned, wired `input.setSimState`, fixed the placement-ghost-follows-cursor bug, added the
  `__debugBuildingCount`/`__debugConYardScreenPos` locators, and **authored both S3 tests** (verification is the
  orchestrator's job). See memory `project_local_builder_patterns`.
- **S4A-2 damage system (2026-07-01):** `src/sim/systems/damage.ts` (damage resolution: weapon.damage ×
  matrix[type][armorClass], cooldown tick, range check in WORLD units), additive `ArmorComponent` to
  `components.ts`, `tests/unit/combat.test.ts` (5 tests: damage multiplier, cooldown decrement, out-of-range
  no damage, cooldown reset, NONE armor fallback). All gates green (`pnpm run verify`: typecheck ✓, lint ✓,
  test ✓). The damage system runs in SYSTEM_ORDER after `combatTargeting` (so targets are set) and before
  `agitation`. Range check uses `Math.hypot` on WORLD positions converted via `TILE_SUBUNITS`. Cooldown
  conversion: seconds × `SIM_TICK_RATE` (20 Hz). No inline pixel math beyond the contract constant.

## Last verify (the S6A-2 gate)
```
pnpm run verify    → typecheck ✓  lint ✓  test ✓   (18 files, 96 tests; +6 ai tests: queue when affordable, no queue when poor, no attack below armySize, attack at armySize, no retarget of fighting units, end-to-end with production)
pnpm run test:live → 6 passed (12s)  — S3: D deploys ConYard, B+click places a Power Node → Supply 100, POWERED;
                     S0 motion + S1 economy + S2 selection + S4A combat + S5-1 fog + S6A-2 ai gates still green.
```

## Next steps (queued)
- **S6A-3** (`packets/S6A-3.md`): wire AI system into main.ts (add ai system to orderSystems, wire into game loop).

## Open questions / blocked
- **RESOLVED (2026-06-30): the tool-call blocker.** Root cause was NOT mlx_lm version (0.31.3 is latest) and NOT
  a timeout. The model's own `tokenizer_config.json` had `"tool_parser_type": "json_tools"`, but Qwen3-Coder-Next
  emits XML-style tool calls (`<tool_call>\n<function=name>\n<parameter=x>…</parameter></function></tool_call>`).
  The `json_tools` parser does `json.loads()` on that → JSONDecodeError → mlx_lm silently drops the call →
  `finish_reason: tool_calls` with an empty array (server.py:82-87). Fix: changed `tool_parser_type` →
  `"qwen3_coder"` (the matching parser already ships in mlx_lm/tool_parsers/) and kickstarted the coder. Verified:
  the probe now returns `read_file {"path":"sample.ts"}`, and an end-to-end kanban worker task (alex-builder)
  read a file, wrote summary.md, and called kanban_complete. Backup: tokenizer_config.json.bak.json_tools in the
  model dir. (Implication: the bake-off Axis-2 verdict's caveat stands — the local Qwen could not tool-call
  before this fix, so those agentic edits came via the glm-4.5-air fallback, not the local coder.)
- Timeout: SORTED (config hardened to request 1200s / stale 600s, self-contained; verified 0 recurrence).

---
### Ledger protocol (do not delete)
At the **start** of a packet: read this whole file. At the **end** of a slice: update *Current state*, move the
finished item to *Done so far*, paste the real *Last verify* output, and record any *Open questions*. The
mechanical halt between slices is the moment this file is guaranteed written to disk.

## v0.63 — Army feel pass (2026-11-02)

Request: check portal + game state, research game dev as it applies here, improvement pass, deploy.
- Portal: healthy (Netlify ready on 9360cac; PR #175 consolidated Shard Dominion to one entry).
  Game repo: local checkout was behind origin by 3 commits with a STALE copy of the 2026-09-23
  controls work uncommitted; origin already held a superset (35f5294 + e086f20). Snapshotted the
  stale edits to ~/Agent_Work/snapshots/shard-dominion-2026-11-02-stale-controls-review and
  stashed them; fast-forwarded to 4a0fcb8 (the deployed commit). node_modules was missing — the
  first "verify" printed nothing; installed and re-verified (354 pass at baseline).
- Research: web (RTS attack-move/responsiveness reviews, flow-field/formation movement, skirmish
  AI, game-feel restraint, Frost Giant onboarding post) + hands-on playtests via debug hooks.
- Found: attack-move strung the army across the map; hero died alone → DEFEAT in ~100 s.
- Landed: group march, counter-aware targeting, attack pings + "Unit lost.", eased scripted pan.
- Local coder (hermes-ask cheap) drafted tests/unit/group_march.test.ts; it had three APIs wrong
  (runTick arg order, component access, position fields) and was rewritten in review. `code` lane
  was DOWN this session.
- Pass: pnpm run verify (362 passed, 20 skipped); BALANCE=1 sweep 9/9 conclude (same pattern as
  baseline); full test:live — see commit message for the count.
