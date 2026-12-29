# Shard Dominion — Product Truth Table (v0.64.1, 2026-11-03)

> The single current-state document. Three columns: what was promised, what is
> implemented, what is machine-verified. The RFCs in `docs/` are HISTORICAL design
> documents — this file supersedes their status lines.
> Verification = 389 unit tests + 76 Playwright browser tests + the AI-vs-AI
> balance harness (`BALANCE=1 npx vitest run tests/balance/sweep.test.ts`) + the
> difficulty gate (`BALANCE_DIFFICULTY=1 npx vitest run tests/balance/difficulty.test.ts`).

## Visual overhaul (2026-12-29; in review, not deployed)

View and art only: `src/sim`, `src/loaders` and `data/` are unchanged.

- **Art:** every unit, building, wall, ground texture and effect repainted in one style, with the
  full roster in all three faction paints. Sources in `art-src/overhaul/`, cut by
  `scripts/art-gen/cut_sheets.py`.
- **Animation:** turrets turn separately from hulls, treads roll, infantry walk, guns recoil;
  buildings rise, show damage and collapse; wrecks, craters and tracks stay on the ground.
- **Effects:** each weapon has its own shot, flash and impact (`src/view/fx.ts`).
- **Ground and fog:** blended terrain in baked blocks (`src/view/ground.ts`), soft eased fog
  (`src/view/fog.ts`).
- **Interface:** Rajdhani typeface, picture sidebar, portraits, briefings and rebuilt menus.
- **Display corrections:** the power readout counts only the viewer's own buildings, and the
  income figure is measured from delivered Shard.

## v0.64.1 (2026-11-03)

Landed `c8b7913`, a 2026-10-30 fix that had only ever existed locally: Escape now cancels an armed
targeting mode after a mission ends, and sidebar paging clamps to the last drawn page count.

## v0.64 — MODERN DISPLAY (2026-11-03; deployed through the portal workflow, live-checked)

"Modernize this game", read as the platform and presentation layer. **`src/sim`, `src/loaders`
and `data/` are byte-identical to v0.63**, so determinism, saves, replays, lockstep and balance
are untouched by construction.

Measured against the live v0.63 build (mission boot; frame rates on headless Chromium's CPU rasteriser, the worst case):

| | v0.63 | v0.64 |
|---|---|---|
| Art downloaded on boot | 84.3 MB, 412 requests | 4.2 MB, 214 requests |
| All sheets loaded | 3.1 s | 1.1 s |
| JS heap after load | 307 MB | 11 MB |
| Build size | 116 MB | 8.5 MB, 231 files |
| 800×640 frame rate | 60 fps | 60 fps |
| 1920×1080 | pillarboxed 800×600 upscale | fills the window, ~53 fps |

| Change | Where | Verified |
|---|---|---|
| **Stage**: logical layout (height targets 720, so bigger windows show more field) separate from CSS and device pixels; sharp at any DPR; letterboxes only past 4:3 and 2.4:1; 800×600 CSS maps 1:1, unchanged. `auto` lowers resolution only if frames run long | `view/stage.ts`, every `canvas.width` user | `stage.test.ts`, `modern_display.spec.ts` |
| **Art pipeline**: PNGs stay masters; `build_webp.py` bakes the chroma key to real alpha (was per-pixel at boot, with pink fringes), resamples to 256px/frame, writes WebP + one `sprites.json`. Sheets stream by priority; a late one never blocks play | `scripts/art-gen/build_webp.py`, `spritebank.ts`, `vite.config.ts` | `art_webp.test.ts`, `modern_display.spec.ts` |
| **Rendering**: soft fog from a per-tile layer rebuilt per tick; additive particles from cached glows; ground-plane selection rings; health bars with a damage trail; overlays interpolated with their sprites; 2× terrain; restrained shake and vignette; off-screen culling; the slab pass went from tiles×entities per frame to entities | `renderer.ts` | full suite, frame-rate table |
| **Fog honesty**: bars, chevrons, shells, shape markers, radar blips, cursor, combat effects and their sounds now follow the sprite rule (fog + cloak). In lockstep, the opponent's selection no longer draws | `renderer.ts`, `input.ts` | `modern_display.spec.ts` (hurt-enemy test with positive control); the rest by code review |
| **HUD**: bottom selection panel (portrait, HP, stats, status; group grid, click narrows) and quick bar (army, idle, hero, live control groups), only with room (not at 800×600); taller sidebar means fewer pages; last map columns can scroll clear of the sidebar; radar jumps correct at any zoom; small maps fill wide windows | `selectionPanel.ts`, `hud.ts`, `renderer.ts` | `modern_display.spec.ts` |
| **Input**: touch (tap, long-press, box drag, pinch/pan, two-finger deselect); held arrows scroll continuously; trackpad-proportional zoom | `input.ts` | `modern_input.spec.ts` via CDP touch |
| **Settings**: interface size, resolution, fullscreen (Alt+Enter), shake, edge scroll, scroll speed, rebindable command keys with swap-on-clash | `settings.ts`, `settingsPanel.ts`, `keymap.ts` | `keymap.test.ts`, `settings.test.ts`, `modern_input.spec.ts` |
| **Toolchain**: Vite 5→8, Vitest 2→5, TypeScript 5→6 (7 blocked by typescript-eslint), ESLint 9→10, Zod 3→4 (no contract file edited; clears the one production audit finding) | `package.json` | `verify`; `npm install --dry-run`, which is what the deploy runs |

Not proven: touch on a physical tablet (`supportsMobile` stays false; phones are too small for
the sidebar); a real two-seat lockstep match on this build; fullscreen in a headed browser;
frame rate on low-end GPU hardware.

## v0.63 — ARMY FEEL (2026-11-02; research-driven improvement pass, deployed via the portal workflow)

Hands-on playtest (M18, Q → A → click into the enemy base) found the biggest feel bug in the
game: a mixed army strung itself across the whole map (spread ~38 tiles), the hero — the
fastest unit — reached the enemy base alone, died in seconds, and because hero death is
mission failure the mission ended in DEFEAT ~100 s after one order. Research (WC3 group
movement; Tempest Rising's ALT shared-speed move; reviewer complaints about attack-move
picking by distance; Frost Giant on onboarding) shaped a four-part pass:

| Change | Where | Verified |
|---|---|---|
| **Group march**: a formation order (attack-move or right-click move with 2+ units) sets `movement.groupSpeed` to the cohort's slowest pace (ground/air separately); movement steps at min(speed, groupSpeed); stop / direct-target orders clear it. The AI's assault waves get the same rule. | `components.ts` (additive), `command.ts`, `movement.ts`, `ai.ts` | `group_march.test.ts` (5) · `v063_group_march.spec.ts` browser gate (same M18 order: cohort ≤10 tiles, hero alive, no defeat) · determinism harness |
| **Counter-aware targeting**: score = distance × threat ÷ clamp(weapon effectiveness vs armour, 0.2, 1.5) — a rifleman shoots the infantry, a rocket trooper the tank; a poor matchup is still engaged when alone. | `combatTargeting.ts` | `counter_targeting.test.ts` (3) · BALANCE=1 sweep: all 9 matchups conclude, identical pattern to baseline (no balance shift) |
| **Loss feedback**: radar attack pings where own units/buildings take damage (throttled per ~6 tiles); EVA "Unit lost." on field deaths (deduped 6 s). | `renderer.ts`, `main.ts` | seen in the playtest re-run (EVA last line `Unit lost.`, pings on radar) |
| **Eased camera**: scripted `panCamera` beats glide (450 ms ease-out) instead of cutting; any manual scroll cancels the glide. | `renderer.ts` (`View.panTo`), `main.ts` | M1 trigger pan (visual) |

Playtest re-run after the pass (same order): spread 3–7 tiles, 8 enemy units killed, 3 own
infantry lost (announced), hero at full HP, mission still running.

Still open after this pass (honest): no allied AI side; Home / double-tap centring is still an
instant jump (RA convention, deliberate); no retreat/kite micro for the player's units; the
balance harness's enemy side wins every matchup (pre-existing harness bias, not a game bias).

## v0.62 — THE WC3-PARITY BUILD-OUT (branch `feat/wc3-parity`, 2026-09-05; orchestrated: local coders wrote, Claude specified + corrected)

A code-and-data review against WarCraft III (2026-09-05) found the gap concentrated in
heroes, mission scripting, and campaign presentation. All four review priorities landed:

| Gap (review) | Landed | Verified |
|---|---|---|
| Heroes were a passive aura; never on the field | **Hero kit** (W4): data-defined abilities on cooldowns (`units[].abilities`, 5 effect kinds: rally · mend · blink · nova · ward), cast with **F1/F2** or the HUD ability bar; the Warden/Vane is **seeded in all 20 campaign missions**, their death is mission failure, a dying-hero comm line fires at 35% HP; M1 teaches the kit; M6 gives Sera Vane a boss presence that escapes at 30% (she leads Act II) | `abilities.test.ts` (6) · `w4_hero.spec.ts` gate (boot hero, F1/F2 cast through real input) · stateHash covers cooldowns + buffs (determinism harness green) |
| Trigger vocabulary was 4×4; `reveal` was a no-op; no camera control | **W2**: conditions `unitEnters · destroyed · hpBelow · triggerFired` + the `delaySeconds` modifier; actions `addObjective · completeObjective · removeUnits · panCamera` + a **real** `reveal` (fog.ts reads `activeReveals()`); camera requests are drained by the VIEW (the sim never holds camera state) | `w2_triggers.test.ts` (8) · loader `_TriggerSync` type guard · M7's scripted reveal now lights the ravine |
| Act IV inherited the Seal/Harness choice but never branched; `spore_tower` existed in no roster | **W1**: m18–m20 branch (SEAL/HARNESS secondaries, choice-gated openers, HARNESS genesis primary); `src/sim/neutralKinds.ts` is the single neutral-kind list, validated by `missions.test.ts`; spore towers are capturable anchors with a designator | `actIV.spec.ts` gate (M18/M20 × seal/harness) |
| Briefings overflowed on long stories; HOW TO PLAY on all 20 missions; act cards for I–II only; no campaign difficulty | **W3**: bounded briefing layout (story clips before the fixed hint/CTA rows; small top-right portrait on long briefs; HOW TO PLAY only on M1–M2); act-grouped scrollable mission select with blurbs and a persisted EASY/NORMAL/HARD toggle (`?difficulty=`); Act III/IV cards rendered by the art pipeline | `fg4_campaign` + `campaign` gates; visual pass |

Local-coder lanes used: `hermes-ask code` (MacBook 27B — accurate but ~14 tok/s, one file per
call), `hermes-ask cheap` (Mini MoE — fast; good on modules/tests given exact API notes, failed a
view-layer layout task), `hermes-ask reason` (DGX — timed out at 600 s with thinking on). Every
file was reviewed; corrections are noted in the file headers and in the packets under `packets/W*`.

Still short of WC3 after this build (honest): no allied AI side (Corr's column is narrative only);
no in-mission dialogue choices or cutscenes; heroes have 2 abilities each (no items, no revive);
no neutral shops; `panCamera` is a jump, not a cinematic pan.

## v0.56 — THE GAMEPLAY OVERHAUL (docs/GAMEPLAY_OVERHAUL_PLAN.md, all phases A-C landed)

A measured review found the match was decided in under 4 minutes, roughly half the
authored content was unreachable, one ◈100 decoy neutralised the AI, and fog was a
screen effect. All fixed and gate-tested:

| Fix | Measured before → after |
|---|---|
| Economy pacing | `harvestRate` was applied per-TICK (20× documented); whole tech tree affordable by 0:16 → Tier 2 ≈ 0:48, Tier 3 ≈ 2:16, harvester count is the real lever |
| Match length | AI-vs-AI decided at 5:48 → 7-25 min, avg ~15 |
| Difficulty | Easy-to-Hard span was 54 seconds; passive player died 3:22-4:10 → behaviour personalities (build order, army cap, expansions, retreat, air); passive player survives ~12 min on Easy; gate asserts Easy never beats a competent baseline, Hard does |
| AI exploit | one parked ◈100 infantry cut AI aggression 91%→2% for the whole match → threat floor + hysteresis + proportionate home guard; decoy has no effect |
| AI build | built ZERO structures in 15 min → follows a build order, reserves credits, tiers up its HQ, raises turrets/War Factory/Tech Lab/Processing Plant, expands, pays the player's construction clock (real sites, one at a time) |
| AI knowledge | read `store.all()` (omniscient) → fog-limited knowledge model with memory (`aiKnowledge.ts`); scouting/stealth/radar mean something vs the AI |
| Win condition | "kill every unit" forced a map-sweep for the last rifleman → RA rule: ConYard + production gone = surrender, field clears (`defeat.ts`, shared with objectives) |
| Content reachability | sidebar was 3 hardcoded arrays reaching 11/24 units, 14/25 structures (no Tech Lab, no superweapons, 1 of 3 heroes) → generated from data with page arrows; `content_reachable.test.ts` makes the drift impossible |
| Tech tree | prerequisites/tier parsed but unenforced; tier-2 refinements SHADOWED by tier 1 (first-match); `range`/`firepower`/`buildTime` applied nowhere → prereq spine enforced via shared `buildRules.ts`, effects stack additively, all 7 effects live |
| Superweapons | ion_cannon/resonance_device were unbuildable scenery → build → charge bar → FIRE → targeted area strike; charge in stateHash (MP/replay-safe) |
| Producer binding | any producer could build any unit (view-side convention only) → `units[].producedBy` is sim-authoritative; losing the War Factory stops tanks |
| Map | default skirmish 32×32 (fits one screen) → 48×48 with contested mid-map fields; camera/minimap now use the MISSION's size (was hardcoded 32) |
| Missions | m18-m20 + 3 skirmish maps authored but unregistered → all reachable; campaign runs m1-m20 |
| Challenges | `maxDurationSeconds`/`playerStartUnits`/constraints parsed but ignored → wired (time-limit failure, buildCount objective, defend-harvester/power failures) |

> **Historical note:** the v0.55 table below reported the Phase 1a-1d content
> expansion as shipped. It was on disk but NOT reachable in-game until v0.56 (see
> Content reachability above) — the older rows are kept for history, not as claims.

| Area | Promised | Implemented | Verified |
|---|---|---|---|
| Deterministic sim (20Hz, pure) | ✅ | ✅ | ✅ determinism harness + full stateHash sensitivity tests |
| Entity creation (all paths identical) | ✅ | ✅ canonical factory (v0.42) | ✅ cross-path parity tests |
| Team economy (one wallet) | ✅ | ✅ ledger (v0.42) | ✅ split-bank spend, enemy-dock refusal tests |
| Construction pacing (sites build up) | ✅ | ✅ (v0.42) | ✅ inert-scaffold → operational tests + gates |
| Cells / salvage / Resonance / relays | ✅ | ✅ | ✅ unit + browser gates (relay identity fixed v0.42) |
| Tech tiers, radar, walls+gates | ✅ | ✅ | ✅ gates |
| Stealth + detection | ✅ | ✅ | ✅ unit tests + M10 gate |
| Artillery, stances, garrisons, transports | ✅ | ✅ | ✅ unit tests + bunker gate |
| Air + AA + storms + shields | ✅ | ✅ (shared-lite frame per panel) | ✅ unit tests + flight gate |
| Campaign missions/acts | ship-quality, long | **17 shipped, 3 full acts** — M7 "The Turn" (the defection); complete Act III (M15 Aftershock → M16 The Ash Court → M17 Aether's Verdict), all branching on the Seal/Harness choice via inheritsChoice; the finale is now data-driven, not hardcoded to M14. | ✅ boot + trigger + choice + both-branch gates (M7, M15×2, Act III×3) |
| The M14 Choice (branch gameplay) | ✅ | ✅ (objectives/triggers branch; debriefs shared) | ✅ unit + gate |
| Objectives honesty (contested hold, visible secondaries, true pointer) | ✅ | ✅ (v0.42) | ✅ unit tests |
| Hero persistence + Veteran Reserve | ✅ | ✅ (loader fixed v0.42) | ✅ round-trip tests |
| Saves / replays (command-log) | ✅ | ✅ incl. boot-state (bonus/deployment/choice) | ✅ replay gate + unit tests |
| Superweapon (Faction Strike) | ✅ | ✅ UI wired v0.42 (was sim-only) | ✅ sim tests; UI arm path in gate suite |
| Multiplayer 1v1 / 2v2 lockstep | experimental | ✅ N-seat lockstep, full hash + **v0.54: title-menu MULTIPLAYER lobby** (relay/room/mode fields, persisted relay, generated room code, copyable invite link) + **waiting room** (connection status, invite, honest relay-unreachable message — no more blank screen/blocking alert) | ✅ lobby gate + fg7 gate + **5-min contested 2-browser SOAK over the real relay: 5,805 lockstep ticks, both seats build/train/fight, zero desync, exact world agreement at 14 checkpoints** (`MPSOAK=1`, `_mp_soak.spec.ts`). Still pending: a live 2-HUMAN match (operator-side) — now one click via the lobby |
| Faction identity | 3 mechanical | Concord shields · Emberhand salvage+stealth+hero · **Shardborn = living-crystal regen + Chorus kinship (planet never hunts them)** — all 3 now mechanically distinct | ✅ unit tests + balance harness 9/9 |
| Balance fairness (v0.49) | all factions viable | **Shardborn retuned 15%→50% cross-faction win rate** (was 0/10 as defender; any speed deficit proved fatal — identity now toughness ×1.35 + regen 8/s + kinship at par cost/speed). Multi-seed win rates: concord 45% / emberhand 55% / shardborn 50%. | ✅ NEW `tests/balance/winrate.test.ts` (BALANCE_WINRATE=1, 30 games over 5 seeds, asserts no 0-win faction) + full 3×3 sweep matrix |
| Control fit-and-finish (v0.49) | WC3-grade | **Groups 1–9** (was 1–3, now seat-scoped for MP) · **double-tap any recall key centres the camera** · **Q = select army** · **I = cycle idle harvesters** · **O = select hero** (no-op safe) · briefing hint documents them | ✅ +4 unit tests (seat-scoping, army, idle-cycle, hero no-op) + NEW `controls.spec.ts` gate |
| AI | funded, goal-driven, finishes | ✅ FSM + finisher + sudden-death (v0.42) | ✅ balance harness: 6/6 matchups resolve decisively |
| Editor | "editor" | **Mission Kit** (validated JSON launcher + templates) — not a visual editor | ✅ gate |
| Art | painted everything | 14 painted sheets; expansion roster = procedural placeholders BY DESIGN | n/a (operator pipeline) |
| Accessibility | — | **v0.50:** aria-live screen-reader announcer (mission start · unit ready · under attack · power shortage · victory/defeat, deduped) + **colorblind team-shape markers** (○ own / ▲ hostile, dual-stroke, pause-menu toggle, persisted) + full hotkey legend in HUD & briefing | ✅ NEW `a11y.spec.ts` gate (announcer text, toggle, reload persistence) |

| Beyond-WC3 control depth (v0.51) | exceed the bar | **Shift-queued waypoint orders** (move + attack-move legs, 8-cap, dashed route + stop-dots drawn for the selection, plain order replaces, S clears) · **military-first box select** (a box over army+workers grabs only the fighters — WC3 has no such filter) | ✅ 5 unit tests (`orderQueue.test.ts`: sequencing, attackMove carry, replace/stop, cap, box filter) + NEW `beyond_wc3.spec.ts` gate |

| Westwood feedback layer (v0.52) | research-driven | **EVA announcer** (top-centre text flash + synthesized voice, toggleable+persisted, mirrors to aria-live): construction complete · unit ready · low power · base under attack · new construction options (tier-up) · storage full · **insufficient funds/tier/prereq/cells on refused build clicks** (denied clicks now buzz + swallow instead of falling through to field-select) · **SELL button** (Westwood convention: demolish selected completed buildings for 50% refund; refund granted AFTER removal — the ConYard is itself a bank). Sourced from the official RA/D2K manuals + EA's GPL'd RA source (deep-research run, 24 sources). | ✅ 2 sell unit tests + NEW `eva_sell.spec.ts` gate (EVA line + banner + sell refund/demolish) |

| Playtest smoothness pass (v0.53) | RA-smooth openings + honest feedback | Full scripted playtest (title-menu flow, motion sampling, event capture — `PLAYTEST=1`, `tests/liveness/_playtest.spec.ts`) found and fixed: **base alarm now structure-HP-only** (was firing for field skirmishes — cry-wolf), **"Harvester lost." EVA line** (economy death was silent), **empty-selection right-click no longer acks** (no marker, no sound — RA acknowledges only when someone obeys), **harvester force-return** (right-click own refinery with cargo → early dock, RA/D2K micro), **T1 build times on the RA cost line** (barracks 20→14s, power 30→19s; measured 23s→16s), **briefing hint + sidebar legend no longer clip**. Movement already RA-smooth: 9px/300ms, zero stalls. | ✅ +2 unit tests (marker honesty, force-return) + playtest telemetry before/after |

| Placement feel (v0.54) | RA red-grid | **A refused placement click keeps the ghost in hand** (RA behavior: reposition, don't re-press the hotkey) + buzz + EVA "Cannot deploy there" (was: silently consumed the mode AND the sim rejected with zero feedback — found by the MP soak's blind clicks) · ghost validity now checked for the VIEWER's seat (was hardcoded 'player' — wrong ghost for MP seat B) | ✅ eva_sell gate extended (refused click → EVA line + ghost retained) |

| RA operating model (v0.55) | operate like C&C Red Alert | **Structures now build IN THE SIDEBAR** (RA's defining flow, per the official manual + EA's GPL source): click → paid upfront → clock-sweep progress on the button → flashing **READY — click to place** → placement ghost → short ~3s on-field unfold. **One structure per team at a time** (refused clicks say the iconic "Unable to comply — building in progress"). **Right-click the sidebar icon cancels** — structure jobs refund in full (mid-build or READY); unit buttons pop the last queued copy or refund the one in production. Sidebar right-clicks never leak onto the battlefield. Low power halves sidebar construction speed (RA manual rule). The job is authoritative sim state (in stateHash, MP/replay-safe). | ✅ 4 unit tests (`ra_build_flow.test.ts`: upfront charge + one-at-a-time, ready-gated placement + fast unfold + no double charge, cancel refund, hash sensitivity) + 7 gates migrated to the flow + full suite 41/41 |
| Parallel-session integration (v0.55) | — | Phases 1a–2 (24 units / 25 structures / tech-tree / squad AI, from the parallel content session) integrated: fixed a squad-leader election reading a nonexistent `veterancy` component (elections silently never happened), a faction-lock check reading a nonexistent `state.playerFaction` (locks never engaged), and typed the tech-tree fields into the Refinement schema instead of `as any` casts. | ✅ verify 289 tests + 41 gates + balance sweep 9/9 seat-symmetric with the new content |

## Where the level of play EXCEEDS WarCraft III (evidence-backed)
WC3 remains the fit-and-finish benchmark; on these *measured* dimensions the game now
plays beyond it (WC3 1.x classic as reference):
- **Unlimited selection** — WC3 caps at 12 units/group; box + Q select the whole army.
- **Military-first box select** (v0.51) — SC2-era QoL WC3 lacks: boxing near the base
  never steals workers into the army.
- **Global production hotkeys** — T/R/H/V/C/E train from anywhere; WC3 requires
  selecting the production building first.
- **Double-tap recall centring on 1-9/Q/I/O** (v0.49) — WC3 only centres on group
  double-tap; here every recall key (incl. army/idle/hero) centres.
- **Accessibility** (v0.50) — aria-live screen-reader announcer + colorblind team-shape
  markers; WC3 shipped with neither.
- **Measured faction balance** (v0.49) — a reproducible multi-seed AI-vs-AI win-rate
  harness holds all 3 factions at 45-55%; WC3 balance was patch-by-feel, unreproducible
  by players.
- **Deterministic command-log saves/replays at ANY tick** + instant continue; and the
  whole game is instant web-play (no install, no CD key).
- Parity where WC3 leads elsewhere: shift-queued waypoints (v0.51), idle-worker key
  (v0.49), control groups, attack-move/stances/garrisons — all present and gate-tested.
Still short of WC3: roster breadth (4 heroes/race, items, neutral shops) — out of scope
by design (own identity, not a feature clone).

## Ship-Quality program (docs/SHIP_QUALITY_PLAN.md — in progress)
Toward a fully-realized, polished game in its own identity (WC3 = the execution/polish
bar, not a feature clone). Done: complete code-drawn art (v0.43); complete 3-act
17-mission campaign (v0.44); **economy depth — Refinements** (v0.45): a TECH tab of
team-wide researched upgrades at the Processing Plant (Deep Extraction, Munitions
Doctrine, Composite Plating, and the identity-tied **Resonance Dampers** that softens the
living planet's hunt), a credit+Cell sink applied deterministically at point-of-use. In
flight: **S2** faction/character build depth (Shardborn made real; hero kits) · **S4**
polish (AI research + sharpening, a11y, MP field test, balance).
