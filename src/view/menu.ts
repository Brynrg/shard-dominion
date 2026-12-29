// ── Campaign menu + end-of-mission screens (DOM overlays) ─────────────────────
// View layer: simple DOM overlays over the canvas for the title menu and the
// win/lose debrief. Navigation between missions is reload-based (set location) so
// each match starts from a clean sim — no in-page teardown to leak listeners.

import './presentation.css';
import { makeSettings } from './settings.js';
import { showSettingsPanel } from './settingsPanel.js';
import { parseSave } from './save.js';

export interface CampaignProgress { version: number; completed: string[]; bonus?: Record<string, number>; heroKills?: number; reserve?: number }
const PROGRESS_KEY = 'shardDominion.campaign';

export function loadProgress(): CampaignProgress {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<CampaignProgress>;
      if (p && Array.isArray(p.completed)) {
        // TP-4: return EVERY persisted field — the audit found heroKills/reserve
        // silently dropped here, which killed the whole campaign-persistence layer.
        return { version: p.version ?? 1, completed: p.completed, bonus: p.bonus ?? {}, heroKills: p.heroKills ?? 0, reserve: p.reserve ?? 0 };
      }
    }
  } catch { /* ignore malformed/unavailable storage */ }
  return { version: 1, completed: [] };
}

export function markCompleted(missionId: string): void {
  const p = loadProgress();
  if (!p.completed.includes(missionId)) p.completed.push(missionId);
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch { /* ignore */ }
}

/** Bank a secondary-objective reward for a FUTURE mission (FG-4). */
export function addBonus(missionId: string, credits: number): void {
  const p = loadProgress();
  p.bonus = p.bonus ?? {};
  p.bonus[missionId] = (p.bonus[missionId] ?? 0) + credits;
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch { /* ignore */ }
}
/** Consume (read + clear) the banked bonus for a mission about to start. */
export function takeBonus(missionId: string): number {
  const p = loadProgress();
  const b = p.bonus?.[missionId] ?? 0;
  if (b && p.bonus) { delete p.bonus[missionId]; try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch { /* ignore */ } }
  return b;
}

/** W3: act-grouped, scrollable mission select with blurbs + a persisted campaign difficulty.
 *  Written by the local coder (hermes-ask cheap) to packets/W3b-mission-select.md; reviewed. */
export interface MissionEntry { id: string; name: string; order: number; act: 1 | 2 | 3 | 4; blurb?: string; unlocked: boolean; completed: boolean }
export type CampaignDifficulty = 'easy' | 'normal' | 'hard';

const ACT_NAMES = ['', 'ACT I · THE LANDING', 'ACT II · THE TURN', 'ACT III · THE VERDICT', 'ACT IV · GENESIS'];

export function showMissionSelect(missions: readonly MissionEntry[], onPick: (id: string, difficulty: CampaignDifficulty) => void, onBack: () => void): void {
  const { el, panel } = screen('CAMPAIGN', 'Operation: Aether Prime', 'title_backdrop', 'wide');
  let difficulty: CampaignDifficulty = 'normal';
  try {
    const stored = localStorage.getItem('shardDominion.campaign.difficulty');
    if (stored === 'easy' || stored === 'normal' || stored === 'hard') difficulty = stored;
  } catch { /* ignore */ }
  const bar = node('div', 'sd-toolbar');
  const back = button('BACK');
  back.onclick = () => { el.remove(); onBack(); };
  bar.append(back, choice<CampaignDifficulty>('DIFFICULTY', DIFFICULTIES, () => difficulty, d => {
    difficulty = d;
    try { localStorage.setItem('shardDominion.campaign.difficulty', d); } catch { /* ignore */ }
  }));
  panel.appendChild(bar);

  const sorted = [...missions].sort((a, b) => a.order - b.order);
  const next = sorted.find(m => m.unlocked && !m.completed);
  let list = node('div', 'sd-missions');
  let lastAct = 0;
  for (const m of sorted) {
    if (m.act !== lastAct) {
      lastAct = m.act;
      const act = node('section', 'sd-act');
      const cover = node('div', 'sd-act-cover');
      const done = sorted.filter(o => o.act === m.act && o.completed).length;
      const total = sorted.filter(o => o.act === m.act).length;
      cover.append(actCard(`act${m.act}_card`), node('h2', '', ACT_NAMES[m.act] ?? `ACT ${m.act}`), node('p', '', `${done} of ${total} complete`));
      list = node('div', 'sd-missions');
      act.append(cover, list);
      panel.appendChild(act);
    }
    const b = node('button', `sd-mission${m === next ? ' is-next' : ''}${m.completed ? ' is-done' : ''}`);
    b.type = 'button';
    b.disabled = !m.unlocked;
    // The act is already the section heading; the data repeats it in each name.
    const name = m.name.replace(/^(Act [IV]+|FINALE) · /, '');
    b.setAttribute('aria-label', `Mission ${m.order}: ${name}${m.completed ? ' (completed)' : ''}`);
    b.append(node('span', 'sd-mission-no', m.completed ? '✓' : String(m.order)), node('strong', '', name), node('small', '', m.unlocked ? m.blurb ?? '' : 'Locked'));
    b.onclick = () => onPick(m.id, difficulty);
    list.appendChild(b);
  }
}

export interface SkirmishSetup {
  maps: readonly { id: string; name: string }[];
  onStart: (mapId: string, faction: string, difficulty: string) => void;
  onBack: () => void;
}

const FACTIONS = [
  { id: 'concord', name: 'Meridian Concord', line: 'Shields and discipline', art: 'player' },
  { id: 'emberhand', name: 'The Emberhand', line: 'Salvage, stealth, fury', art: 'enemy' },
  { id: 'shardborn', name: 'The Shardborn', line: 'Living crystal that heals', art: 'shardborn' },
];

/** Skirmish setup (FG-6): map pool + faction + difficulty, then launch. */
export function showSkirmishSetup(o: SkirmishSetup): void {
  const { el, panel } = screen('SKIRMISH', 'Choose your ground', 'title_backdrop', 'medium');
  let mapId = o.maps[0]?.id ?? 'skirmish';
  let faction = 'concord';
  let difficulty: CampaignDifficulty = 'normal';
  panel.appendChild(choice('FACTION', FACTIONS, () => faction, v => { faction = v; }, (b, opt) => {
    b.className = 'sd-faction';
    const pic = node('span', 'sd-faction-art');
    pic.style.backgroundImage = `url("art/buildings/construction_yard__${opt.art}__idle.webp")`;
    b.dataset.faction = opt.id;
    b.replaceChildren(pic, node('strong', '', opt.name), node('small', '', opt.line));
    b.setAttribute('aria-label', opt.name);
  }));
  panel.appendChild(choice('MAP', o.maps, () => mapId, v => { mapId = v; }));
  panel.appendChild(choice<CampaignDifficulty>('DIFFICULTY', DIFFICULTIES, () => difficulty, v => { difficulty = v; }));
  const start = button('START', true);
  start.onclick = () => o.onStart(mapId, faction, difficulty);
  const back = button('BACK');
  back.onclick = () => { el.remove(); o.onBack(); };
  const bar = node('div', 'sd-toolbar');
  bar.append(start, back);
  panel.appendChild(bar);
}

export interface ChallengeEntry { id: string; name: string; description: string; category: string; difficulty: string; completed: boolean }

/** Challenge select screen (single-player progression): pick a challenge and run it. */
export function showChallengeSelect(challenges: readonly ChallengeEntry[], onPick: (id: string) => void, onBack: () => void): void {
  const { el, panel } = screen('CHALLENGES', 'Skirmishes with a twist', 'act2_card', 'medium');
  const list = node('div', 'sd-missions');
  for (const cat of ['defense', 'speed', 'economy', 'terrain', 'management']) {
    for (const c of challenges.filter(o => o.category === cat)) {
      const b = node('button', `sd-mission${c.completed ? ' is-done' : ''}`);
      b.type = 'button';
      b.disabled = c.completed;
      b.setAttribute('aria-label', `${c.name}, ${c.difficulty}`);
      b.append(node('span', 'sd-mission-no', c.completed ? '✓' : c.difficulty.slice(0, 1).toUpperCase()), node('strong', '', c.name), node('small', '', c.description));
      b.onclick = () => onPick(c.id);
      list.appendChild(b);
    }
  }
  panel.appendChild(list);
  const back = button('BACK');
  back.onclick = () => { el.remove(); onBack(); };
  panel.appendChild(back);
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text) n.textContent = text;
  return n;
}

function overlay(): HTMLDivElement {
  const el = node('div', 'sd-overlay');
  document.body.appendChild(el);
  return el;
}

/** An overlay with a painting, a heading and a content column. */
function screen(title: string, subtitle: string, art: string | null, size: 'narrow' | 'medium' | 'wide' = 'narrow'): { el: HTMLDivElement; panel: HTMLDivElement } {
  const el = overlay();
  if (art) backdrop(el, art);
  const panel = node('div', `sd-panel sd-${size}`);
  panel.append(node('h1', '', title), node('p', 'sd-lede', subtitle));
  el.appendChild(panel);
  return { el, panel };
}

/** The painting sits under a scrim, so a missing file only costs the picture. */
function backdrop(el: HTMLDivElement, name: string): void {
  el.style.setProperty('--art', `url("${new URL(`art/presentation/${name}.webp`, document.baseURI).href}")`);
}

// An act-card banner (mission select). Removes itself unless the art exists.
function actCard(name: string): HTMLImageElement {
  const img = node('img', 'sd-act-card');
  img.alt = '';
  img.src = `art/presentation/${name}.webp`;
  img.onerror = (): void => img.remove();
  return img;
}

function button(label: string, primary = false): HTMLButtonElement {
  const b = node('button', primary ? 'sd-btn sd-primary' : 'sd-btn', label);
  b.type = 'button';
  return b;
}

const DIFFICULTIES = [{ id: 'easy', name: 'Easy' }, { id: 'normal', name: 'Normal' }, { id: 'hard', name: 'Hard' }] as const;

/** A labelled row of exclusive options. `dress` may replace a plain chip's contents. */
function choice<V extends string, O extends { id: V; name: string } = { id: V; name: string }>(
  label: string, options: readonly O[], get: () => V, set: (v: V) => void, dress?: (b: HTMLButtonElement, o: O) => void,
): HTMLDivElement {
  const row = node('div', 'sd-choice');
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', label);
  row.appendChild(node('span', 'sd-choice-label', label));
  const chips = node('div', 'sd-chips');
  const all = options.map(o => {
    const b = node('button', 'sd-seg', o.name);
    b.type = 'button';
    dress?.(b, o);
    b.onclick = () => { set(o.id); sync(); };
    chips.appendChild(b);
    return b;
  });
  const sync = (): void => all.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i]!.id === get())));
  sync();
  row.appendChild(chips);
  return row;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
}

/** The title screen: Campaign vs Skirmish. `onSelect(missionId)` starts that match. */
export function showTitleMenu(onSelect: (missionId: string | { _challenge: string }) => void, campaignMissionId = 'm1_first_light'): void {
  const el = overlay();
  el.classList.add('sd-title');
  backdrop(el, 'title_backdrop');
  const panel = document.createElement('div');
  panel.className = 'sd-title-panel';
  panel.innerHTML =
    '<div class="sd-eyebrow">AETHER PRIME · COMMAND INTERFACE</div>' +
    '<h1>SHARD <span>DOMINION</span></h1>' +
    '<p class="sd-subtitle">The world beneath us is waking.<br>Command the war for Shard.</p>';
  const campaign = button('CAMPAIGN', true);
  const skirmish = button('SKIRMISH');
  const challenges = button('CHALLENGES');
  const multi = button('MULTIPLAYER (EXPERIMENTAL)');
  // Remove THIS overlay before handing off (mission select stacks its own).
  campaign.onclick = () => { el.remove(); onSelect(campaignMissionId); };
  skirmish.onclick = () => { el.remove(); onSelect('skirmish'); };
  challenges.onclick = () => { el.remove(); onSelect('__challenges__'); };
  multi.onclick = () => { el.remove(); onSelect('__multiplayer__'); };
  panel.appendChild(campaign);
  panel.appendChild(skirmish);
  panel.appendChild(challenges);
  panel.appendChild(multi);
  const settingsBtn = button('SETTINGS');
  settingsBtn.onclick = () => showSettingsPanel({ settings: makeSettings() });
  panel.appendChild(settingsBtn);
  const footer = document.createElement('div');
  footer.className = 'sd-title-footer';
  footer.textContent = 'BUILD YOUR BASE. COMMAND YOUR FACTION.';
  panel.appendChild(footer);
  // REPLAYS (XP-7): the save history — pick one, it becomes the quick save + boots.
  try {
    const hist = JSON.parse(localStorage.getItem('shardDominion.saves') ?? '[]') as { label: string; payload: { missionId: string; faction?: string; difficulty?: string } }[];
    if (hist.length > 0) {
      const rb = button(`REPLAYS (${hist.length})`);
      rb.onclick = () => {
        el.remove();
        const { el: rl, panel: rp } = screen('REPLAYS', 'Every saved match plays back exactly', 'act3_card');
        for (const h of hist) {
          const b = button(h.label);
          b.onclick = () => {
            const parsed = parseSave(JSON.stringify(h.payload));
            if (!parsed) return;
            localStorage.setItem('shardDominion.save', JSON.stringify(parsed));
            location.search = `?mission=${parsed.missionId}&watch=1&faction=${parsed.faction ?? 'concord'}&difficulty=${parsed.difficulty ?? 'normal'}`;
          };
          rp.appendChild(b);
        }
        const back = button('BACK');
        back.onclick = () => { rl.remove(); showTitleMenu(onSelect, campaignMissionId); };
        rp.appendChild(back);
      };
      panel.appendChild(rb);
    }
  } catch { /* no history */ }
  // CONTINUE (FG-6): resume the saved match by replaying its command log.
  try {
    const save = parseSave(localStorage.getItem('shardDominion.save'));
    if (save) {
      const cont = button('CONTINUE SAVED MATCH');
      cont.onclick = () => {
        location.search = `?mission=${save.missionId}&continue=1&faction=${save.faction ?? 'concord'}&difficulty=${save.difficulty ?? 'normal'}`;
      };
      panel.appendChild(cont);
    }
  } catch { /* no save */ }
  el.appendChild(panel);
}

export interface PauseOpts {
  onResume: () => void;
  onRestart: () => void;
  onMenu: () => void;
  /** Save the match (command-log snapshot, FG-6). */
  onSave?: () => void;
  /** A11y: colorblind team-shape markers toggle (persisted). */
  getTeamShapes?: () => boolean;
  setTeamShapes?: (on: boolean) => void;
  /** EVA announcer voice toggle (v0.52, persisted). */
  getEvaVoice?: () => boolean;
  setEvaVoice?: (on: boolean) => void;
  /** Display, camera, and key-binding preferences. */
  onSettings?: () => void;
  audio: { getVolume(): number; setVolume(v: number): void; isMuted(): boolean; setMuted(m: boolean): void };
  getSpeed: () => number;
  setSpeed: (s: number) => void;
}

/** The in-match pause menu (FG-1). Returns a close function (also used by Resume). */
export function showPauseMenu(o: PauseOpts): () => void {
  const { el, panel } = screen('PAUSED', 'The battlefield holds its breath', null);
  el.classList.add('sd-pause');

  const resume = button('RESUME', true);
  resume.onclick = () => o.onResume();
  panel.appendChild(resume);

  const vol = node('input');
  vol.type = 'range'; vol.min = '0'; vol.max = '100'; vol.value = String(Math.round(o.audio.getVolume() * 100));
  vol.setAttribute('aria-label', 'Volume');
  vol.oninput = () => o.audio.setVolume(Number(vol.value) / 100);
  const mute = node('button', 'sd-seg');
  mute.type = 'button';
  const muteLabel = (): void => { mute.textContent = o.audio.isMuted() ? 'UNMUTE' : 'MUTE'; };
  muteLabel();
  mute.onclick = () => { o.audio.setMuted(!o.audio.isMuted()); muteLabel(); };
  const volume = node('div', 'sd-choice');
  const volChips = node('div', 'sd-chips');
  volChips.append(vol, mute);
  volume.append(node('span', 'sd-choice-label', 'VOLUME'), volChips);
  panel.appendChild(volume);

  panel.appendChild(choice('SPEED', ['0.5', '1', '1.5', '2'].map(id => ({ id, name: `${id}×` })), () => String(o.getSpeed()), v => o.setSpeed(Number(v))));

  // Accessibility: colorblind team-shape markers (○ own / ▲ hostile).
  const onOff = (label: string, id: string, get: () => boolean, set: (on: boolean) => void, onText = 'ON'): void => {
    const row = node('div', 'sd-choice');
    const chips = node('div', 'sd-chips');
    const b = node('button', 'sd-seg');
    b.type = 'button'; b.id = id;
    const sync = (): void => { b.textContent = get() ? onText : 'OFF'; b.setAttribute('aria-pressed', String(get())); };
    b.onclick = () => { set(!get()); sync(); };
    sync();
    chips.appendChild(b);
    row.append(node('span', 'sd-choice-label', label), chips);
    panel.appendChild(row);
  };
  if (o.getTeamShapes && o.setTeamShapes) onOff('TEAM SHAPES', 'sd-a11y-shapes', o.getTeamShapes, o.setTeamShapes, 'ON  (○ own / ▲ enemy)');
  // EVA voice (v0.52): the battle-computer announcements.
  if (o.getEvaVoice && o.setEvaVoice) onOff('EVA VOICE', 'sd-eva-voice', o.getEvaVoice, o.setEvaVoice);

  if (o.onSettings) {
    const settingsBtn = button('SETTINGS');
    settingsBtn.onclick = () => o.onSettings!();
    panel.appendChild(settingsBtn);
  }
  if (o.onSave) {
    const save = button('SAVE MATCH');
    save.onclick = () => { o.onSave!(); save.textContent = 'SAVED ✓'; };
    panel.appendChild(save);
  }
  const restart = button('RESTART MISSION');
  restart.onclick = () => o.onRestart();
  const menu = button('MAIN MENU');
  menu.onclick = () => o.onMenu();
  panel.append(restart, menu);

  const guide = node('details', 'sd-guide');
  guide.appendChild(node('summary', '', 'CONTROLS & TACTICS'));
  const tips = node('div');
  tips.innerHTML = [
    '<b>Select:</b> click or drag; Shift-click toggles a unit; Shift-drag adds troops.',
    '<b>Order:</b> right-click to move, attack, mine, or set a selected factory’s rally point. Shift queues routes.',
    '<b>Fight:</b> A then click for attack-move; S stops; X cycles stance; U unloads.',
    '<b>Find:</b> Q army, I idle harvester, O hero; Home returns to base.',
    '<b>Groups:</b> Ctrl/Cmd + 1–9 saves; 1–9 recalls; double-tap centres.',
    '<b>Heroes:</b> F1/F2 abilities; right-click or Esc cancels targeting.',
    '<b>Build:</b> select a sidebar item, wait for READY, click it again and place. Right-click its button to cancel/refund.',
    '<b>Camera:</b> arrows, screen edges, middle-drag, mouse-wheel zoom; radar click jumps.',
    '<b>Touch:</b> tap selects, or orders when units are selected; long-press orders; drag box-selects; two fingers pan and pinch-zoom; two-finger tap deselects.',
    '<b>Match:</b> P pauses, M mutes, +/− changes speed, Alt+Enter toggles fullscreen.',
    '<b>Tactics:</b> protect harvesters, expand power before factories, and use multiple production buildings to train in parallel.',
  ].map(line => `<p>${line}</p>`).join('');
  guide.appendChild(tips);
  panel.appendChild(guide);
  return () => el.remove();
}

export interface EndOpts {
  won: boolean;
  missionName: string;
  debrief: readonly string[];
  onNext?: () => void;  // only for a win with a real next mission
  onRetry?: () => void; // only for a loss
  onMenu: () => void;
}

/** The debrief screen after a mission ends, with navigation buttons. */
export function showEndScreen(o: EndOpts): void {
  const { el, panel } = screen(o.won ? 'VICTORY' : 'DEFEAT', o.missionName, o.won ? 'credits_backdrop' : 'act3_card', 'medium');
  el.classList.add('sd-end', o.won ? 'is-won' : 'is-lost');
  const debrief = node('div', 'sd-debrief');
  debrief.innerHTML = o.debrief.map(escapeHtml).join('<br>');
  panel.appendChild(debrief);
  if (o.won && o.onNext) { const b = button('NEXT MISSION', true); b.onclick = o.onNext; panel.appendChild(b); }
  if (!o.won && o.onRetry) { const b = button('RETRY', true); b.onclick = o.onRetry; panel.appendChild(b); }
  const menu = button('MAIN MENU', !(o.won && o.onNext) && !(!o.won && o.onRetry));
  menu.onclick = o.onMenu;
  panel.appendChild(menu);
}

export interface DevMenuOpts {
  missions: readonly { id: string; name: string }[];
  onLaunch: (id: string) => void;
  /** Validate pasted mission JSON; return an error string or null when valid. */
  validate: (raw: string) => string | null;
  onLaunchJson: (raw: string) => void;
}

/** Dev mission kit (XP-1): launch any registered mission, or paste mission JSON. */
export function showDevMenu(o: DevMenuOpts): void {
  const { panel } = screen('MISSION KIT', 'Launch a registered mission, or paste mission JSON (validated)', null, 'medium');
  const list = document.createElement('div');
  list.className = 'sd-chips';
  for (const m of o.missions) {
    const b = document.createElement('button');
    b.textContent = m.name;
    b.className = 'sd-seg';
    b.onclick = () => o.onLaunch(m.id);
    list.appendChild(b);
  }
  panel.appendChild(list);
  const ta = document.createElement('textarea');
  ta.placeholder = '{ "id": "my_test", "name": "…", … }  — paste a mission JSON here';
  ta.className = 'sd-json';
  panel.appendChild(ta);
  const err = document.createElement('div');
  err.className = 'sd-error';
  panel.appendChild(err);
  const launch = button('VALIDATE + LAUNCH JSON', true);
  launch.onclick = () => {
    const msg = o.validate(ta.value);
    if (msg) { err.textContent = msg; return; }
    o.onLaunchJson(ta.value);
  };
  const back = button('MAIN MENU');
  back.onclick = () => { location.search = ''; };
  panel.appendChild(launch);
  panel.appendChild(back);
}

/** XP-3: bank end-of-mission carry — the hero's kill count + veteran reserve points. */
export function recordCampaignCarry(heroKills: number, vetPoints: number): void {
  const p = loadProgress();
  p.heroKills = Math.max(p.heroKills ?? 0, heroKills);
  p.reserve = Math.min(5, (p.reserve ?? 0) + vetPoints);
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch { /* ignore */ }
}
export function spendReserve(points: number): void {
  const p = loadProgress();
  p.reserve = Math.max(0, (p.reserve ?? 0) - points);
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch { /* ignore */ }
}

/** XP-3: pre-mission Deployment panel — spend Veteran Reserve on starting bonuses.
 *  Shown over the (paused) briefing; each spend applies live via the callbacks. */
export function showDeployment(reserve: number, apply: { vetSquad(): void; credits(): void }): void {
  let left = reserve;
  const { el, panel } = screen('DEPLOYMENT', '', 'act2_card');
  const count = panel.querySelector('.sd-lede')!;
  const upd = (): void => { count.textContent = `Veteran reserve: ${left} pt${left === 1 ? '' : 's'}, survivors of past battles`; };
  upd();
  const mk = (label: string, fn: () => void): HTMLButtonElement => {
    const b = button(label, true);
    b.onclick = () => { if (left <= 0) return; left -= 1; spendReserve(1); fn(); upd(); if (left <= 0) { el.remove(); } };
    panel.appendChild(b); return b;
  };
  mk('DEPLOY A VETERAN SQUAD  (−1)', apply.vetSquad);
  mk('+200 STARTING CREDITS  (−1)', apply.credits);
  const done = button('BEGIN MISSION');
  done.onclick = () => el.remove();
  panel.appendChild(done);
}

/** XP-6: the pre-mission CHOICE panel (M14 Seal/Harness). Blocks over the briefing. */
export function showChoice(prompt: string, options: readonly { id: string; label: string; blurb: string }[], onPick: (id: string) => void): void {
  const { el, panel } = screen('THE CHOICE', prompt, 'act3_card', 'medium');
  for (const o of options) {
    const b = button(o.label, true);
    b.appendChild(node('small', '', o.blurb));
    b.setAttribute('aria-label', o.label);
    b.onclick = () => { el.remove(); onPick(o.id); };
    panel.appendChild(b);
  }
}

/** XP-6: the campaign credits roll. */
export function showCredits(onDone: () => void): void {
  const { el, panel } = screen('SHARD DOMINION', 'A war for a planet that was never empty', 'credits_backdrop');
  const cast = node('dl', 'sd-cast');
  for (const [who, what] of [
    ['The Warden', 'you'], ['Sera Vane', 'the Ashen Warlord'], ['Marshal Corr', 'the renegade'],
    ['Director Halex', 'Project Cauterize'], ['Broker Yssel', 'the Syndicate'], ['The Chorus', 'the planet, listening'],
  ] as const) cast.append(node('dt', '', who), node('dd', '', what));
  panel.append(cast, node('p', 'sd-lede', 'Aether Prime will remember what you chose.'));
  const done = button('MAIN MENU', true);
  done.onclick = () => { el.remove(); onDone(); };
  panel.appendChild(done);
}


// ── Multiplayer lobby (v0.54): host/join a lockstep match without hand-building
//    URLs. Both players just enter the same room on the same relay; the panel
//    shows a copyable invite link for the second player. ─────────────────────────
export interface MultiplayerOpts {
  onStart: (relay: string, room: string, mode: '1v1' | '2v2') => void;
  onBack: () => void;
}

export function showMultiplayerSetup(o: MultiplayerOpts): void {
  const { el, panel } = screen('MULTIPLAYER', 'Experimental 1v1 lockstep over a relay you run yourself (node server/relay.mjs). There is no public relay, and https pages cannot open the default ws:// host.', 'title_backdrop', 'medium');

  const field = (label: string, value: string): { row: HTMLDivElement; input: HTMLInputElement } => {
    const row = node('div', 'sd-choice');
    const input = node('input', 'sd-field');
    input.type = 'text'; input.value = value;
    input.setAttribute('aria-label', label);
    row.append(node('span', 'sd-choice-label', label), input);
    return { row, input };
  };

  // Relay default: same host as the game, port 8787 (LAN/tailnet). Persisted.
  let savedRelay = '';
  try { savedRelay = localStorage.getItem('shardDominion.mp.relay') ?? ''; } catch { /* storage unavailable */ }
  const relayF = field('RELAY', savedRelay || `ws://${location.hostname || 'localhost'}:8787`);
  const roomF = field('ROOM', Math.random().toString(36).slice(2, 7).toUpperCase());
  panel.appendChild(relayF.row);
  panel.appendChild(roomF.row);

  let mode: '1v1' | '2v2' = '1v1';
  panel.appendChild(choice<'1v1' | '2v2'>('MODE', [{ id: '1v1', name: '1v1' }, { id: '2v2', name: '2v2' }], () => mode, m => { mode = m; refreshInvite(); }));

  // Live invite link + copy — the other player opens exactly this URL.
  const invite = node('div', 'sd-invite');
  const inviteUrl = (): string => {
    const q = new URLSearchParams({ mp: '1', room: roomF.input.value.trim() || 'duel', relay: relayF.input.value.trim() });
    if (mode === '2v2') q.set('mode', '2v2');
    return `${location.origin}${location.pathname}?${q.toString()}`;
  };
  function refreshInvite(): void { invite.textContent = `INVITE (send to the other player): ${inviteUrl()}`; }
  relayF.input.oninput = refreshInvite; roomF.input.oninput = refreshInvite;
  refreshInvite();
  panel.appendChild(invite);
  const copy = button('COPY INVITE LINK');
  copy.onclick = () => { void navigator.clipboard?.writeText(inviteUrl()).then(() => { copy.textContent = 'COPIED ✓'; }); };
  panel.appendChild(copy);

  const start = button('ENTER ROOM', true);
  start.onclick = () => {
    try { localStorage.setItem('shardDominion.mp.relay', relayF.input.value.trim()); } catch { /* storage unavailable */ }
    el.remove();
    o.onStart(relayF.input.value.trim(), roomF.input.value.trim() || 'duel', mode);
  };
  const back = button('BACK');
  back.onclick = () => { el.remove(); o.onBack(); };
  panel.append(start, back);
}
