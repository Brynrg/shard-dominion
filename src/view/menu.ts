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

export function showMissionSelect(missions: readonly MissionEntry[], onPick: (id: string, difficulty: CampaignDifficulty) => void, onBack: () => void): void {
  const el = overlay();
  const panel = document.createElement('div');
  panel.style.textAlign = 'center';
  panel.innerHTML =
    '<div style="font-size:34px;font-weight:bold;color:#ffd34d;letter-spacing:2px;">CAMPAIGN</div>' +
    '<div style="color:#8fb7c9;margin:4px 0 20px;font-size:13px;">Operation: Aether Prime</div>';

  // Difficulty selector
  const diffLabel = document.createElement('div');
  diffLabel.textContent = 'DIFFICULTY';
  diffLabel.style.cssText = 'color:#9fb4cc;font-size:11px;margin-bottom:8px;font-weight:bold;';
  panel.appendChild(diffLabel);

  const diffBtns = document.createElement('div');
  diffBtns.style.cssText = 'display:flex;gap:6px;justify-content:center;margin-bottom:16px;';

  const diffOpts: CampaignDifficulty[] = ['easy', 'normal', 'hard'];
  let currentDiff: CampaignDifficulty = 'normal';
  try {
    const stored = localStorage.getItem('shardDominion.campaign.difficulty');
    if (stored === 'easy' || stored === 'normal' || stored === 'hard') currentDiff = stored;
  } catch { /* ignore */ }

  const updateDiffUI = (d: CampaignDifficulty) => {
    currentDiff = d;
    try { localStorage.setItem('shardDominion.campaign.difficulty', d); } catch { /* ignore */ }
    Array.from(diffBtns.children).forEach((btn) => {
      const isActive = (btn as HTMLButtonElement).dataset.v === d;
      (btn as HTMLButtonElement).style.cssText =
        `font-family:monospace;font-size:12px;padding:6px 12px;cursor:pointer;border-radius:4px;border:1px solid ${isActive ? '#00e5ff' : '#3a4a5a'};background:${isActive ? 'rgba(0,229,255,0.14)' : 'rgba(20,26,34,0.9)'};color:${isActive ? '#00e5ff' : '#cfe0ee'};`;
    });
  };

  diffOpts.forEach((opt) => {
    const b = document.createElement('button');
    b.textContent = opt.charAt(0).toUpperCase() + opt.slice(1);
    b.dataset.v = opt;
    b.style.cssText =
      `font-family:monospace;font-size:12px;padding:6px 12px;cursor:pointer;border-radius:4px;border:1px solid #3a4a5a;background:rgba(20,26,34,0.9);color:#cfe0ee;`;
    b.onclick = () => updateDiffUI(opt);
    diffBtns.appendChild(b);
  });
  updateDiffUI(currentDiff);
  panel.appendChild(diffBtns);

  // Scrollable mission list
  const listContainer = document.createElement('div');
  listContainer.style.cssText = 'max-height:82vh;overflow-y:auto;padding:0 12px;';

  const sorted = [...missions].sort((a, b) => a.order - b.order);
  let lastAct: number | null = null;

  for (const m of sorted) {
    // Act card and heading
    if (m.act !== lastAct) {
      lastAct = m.act;
      listContainer.appendChild(actCard(`act${m.act}_card`));
      const actNames: Record<number, string> = {
        1: 'ACT I · THE LANDING',
        2: 'ACT II · THE TURN',
        3: 'ACT III · THE VERDICT',
        4: 'ACT IV · GENESIS',
      };
      const heading = document.createElement('div');
      heading.textContent = actNames[m.act] || `ACT ${m.act}`;
      heading.style.cssText = 'font-size:12px;letter-spacing:2px;color:#8fb7c9;margin:8px 0 12px;';
      listContainer.appendChild(heading);
    }

    // Mission row
    const row = document.createElement('div');
    row.style.cssText = 'margin:8px 0;';

    const b = button(`${m.completed ? '✔ ' : ''}Mission ${m.order}: ${m.name}${m.unlocked ? '' : '  🔒'}`, m.unlocked && !m.completed);
    if (!m.unlocked) {
      b.disabled = true;
      b.style.opacity = '0.45';
      b.style.cursor = 'default';
    } else {
      b.onclick = () => onPick(m.id, currentDiff);
    }
    row.appendChild(b);

    // Blurb
    if (m.blurb && m.unlocked) {
      const blurb = document.createElement('div');
      blurb.textContent = m.blurb;
      blurb.style.cssText = 'font-size:11px;color:#8894a4;max-width:420px;margin:-6px auto 8px;';
      row.appendChild(blurb);
    }

    listContainer.appendChild(row);
  }

  panel.appendChild(listContainer);

  const back = button('BACK');
  back.onclick = () => { el.remove(); onBack(); };
  panel.appendChild(back);
  el.appendChild(panel);
}

export interface SkirmishSetup {
  maps: readonly { id: string; name: string }[];
  onStart: (mapId: string, faction: string, difficulty: string) => void;
  onBack: () => void;
}

/** Skirmish setup (FG-6): map pool + faction + difficulty, then launch. */
export function showSkirmishSetup(o: SkirmishSetup): void {
  const el = overlay();
  backdrop(el, 'title_backdrop');
  const panel = document.createElement('div');
  panel.style.textAlign = 'center';
  panel.innerHTML =
    '<div style="font-size:34px;font-weight:bold;color:#ffd34d;letter-spacing:2px;">SKIRMISH</div>' +
    '<div style="color:#8fb7c9;margin:4px 0 16px;font-size:13px;">choose your ground</div>';
  let mapId = o.maps[0]?.id ?? 'skirmish';
  let faction = 'concord';
  let difficulty = 'normal';
  const group = (label: string, opts: { id: string; name: string }[], get: () => string, set: (v: string) => void): HTMLDivElement => {
    const row = document.createElement('div');
    row.style.cssText = 'margin:8px 0;color:#cfe0ee;font-size:12px;';
    row.innerHTML = `<div style="color:#9fb4cc;margin-bottom:4px;">${label}</div>`;
    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex;gap:6px;justify-content:center;flex-wrap:wrap;';
    const style = (active: boolean): string =>
      `font-family:monospace;font-size:12px;padding:6px 12px;cursor:pointer;border-radius:4px;border:1px solid ${active ? '#00e5ff' : '#3a4a5a'};background:${active ? 'rgba(0,229,255,0.14)' : 'rgba(20,26,34,0.9)'};color:${active ? '#00e5ff' : '#cfe0ee'};`;
    for (const opt of opts) {
      const b = document.createElement('button');
      b.textContent = opt.name;
      b.dataset.v = opt.id;
      b.style.cssText = style(get() === opt.id);
      b.onclick = () => {
        set(opt.id);
        for (const c of Array.from(btns.querySelectorAll('button'))) {
          (c as HTMLButtonElement).style.cssText = style((c as HTMLButtonElement).dataset.v === get());
        }
      };
      btns.appendChild(b);
    }
    row.appendChild(btns);
    return row;
  };
  panel.appendChild(group('MAP', [...o.maps], () => mapId, v => { mapId = v; }));
  panel.appendChild(group('FACTION', [
    { id: 'concord', name: 'Meridian Concord' },
    { id: 'emberhand', name: 'The Emberhand' },
    { id: 'shardborn', name: 'The Shardborn' },
  ], () => faction, v => { faction = v; }));
  panel.appendChild(group('DIFFICULTY', [
    { id: 'easy', name: 'Easy' }, { id: 'normal', name: 'Normal' }, { id: 'hard', name: 'Hard' },
  ], () => difficulty, v => { difficulty = v; }));
  const start = button('▶  START', true);
  start.onclick = () => o.onStart(mapId, faction, difficulty);
  const back = button('BACK');
  back.onclick = () => { el.remove(); o.onBack(); };
  panel.appendChild(start);
  panel.appendChild(back);
  el.appendChild(panel);
}

export interface ChallengeEntry { id: string; name: string; description: string; category: string; difficulty: string; completed: boolean }

/** Challenge select screen (single-player progression): pick a challenge and run it. */
export function showChallengeSelect(challenges: readonly ChallengeEntry[], onPick: (id: string) => void, onBack: () => void): void {
  const el = overlay();
  const panel = document.createElement('div');
  panel.style.textAlign = 'center';
  panel.innerHTML =
    '<div style="font-size:34px;font-weight:bold;color:#ffd34d;letter-spacing:2px;">CHALLENGES</div>' +
    '<div style="color:#8fb7c9;margin:4px 0 20px;font-size:13px;">Replayable skirmish variants</div>';

  // Group by category
  const categories = ['defense', 'speed', 'economy', 'terrain', 'management'];
  for (const cat of categories) {
    const catChallenges = challenges.filter(c => c.category === cat);
    if (catChallenges.length === 0) continue;

    const catDiv = document.createElement('div');
    catDiv.style.cssText = 'margin:16px auto;max-width:400px;';
    const catLabel = document.createElement('div');
    catLabel.textContent = cat.toUpperCase();
    catLabel.style.cssText = 'color:#9fb4cc;font-size:11px;margin-bottom:8px;font-weight:bold;';
    catDiv.appendChild(catLabel);

    for (const c of catChallenges) {
      const b = button(
        `${c.completed ? '✔ ' : ''}${c.name} [${c.difficulty.toUpperCase().slice(0, 1)}]`,
        !c.completed
      );
      b.style.cssText += ';font-size:13px;padding:10px;width:360px;text-align:left;';
      b.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;"><span>${escapeHtml(b.textContent || '')}</span><span style="font-size:11px;color:#9fb4cc;">${escapeHtml(c.description.slice(0, 40))}…</span></div>`;
      if (!c.completed) b.onclick = () => onPick(c.id);
      else b.disabled = true;
      catDiv.appendChild(b);
    }
    panel.appendChild(catDiv);
  }

  const back = button('BACK');
  back.onclick = () => { el.remove(); onBack(); };
  panel.appendChild(back);
  el.appendChild(panel);
}

function overlay(): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'sd-overlay';
  el.style.cssText = 'position:fixed;inset:0;display:flex;align-items:flex-start;justify-content:center;background:rgba(6,5,10,0.92);z-index:1000;font-family:monospace;color:#e7e2d6;overflow-y:auto;padding:24px 0;box-sizing:border-box;';
  document.body.appendChild(el);
  return el;
}

// Painted backdrop behind an overlay (ART_HANDOFF §F). A missing file 404s into
// the gradient alone — visually identical to today's flat dim, so no art = no change.
function backdrop(el: HTMLDivElement, name: string): void {
  el.style.background =
    `linear-gradient(90deg, rgba(5,12,22,0.9), rgba(5,12,22,0.48) 42%, rgba(5,12,22,0.08)), url("art/presentation/${name}.webp") center / cover no-repeat #080e18`;
}

// An act-card banner (mission select). Removes itself unless the art exists.
function actCard(name: string): HTMLImageElement {
  const img = document.createElement('img');
  img.className = 'sd-act-card';
  img.alt = name.replace(/_/g, ' ');
  img.src = `art/presentation/${name}.webp`;
  img.style.cssText = 'display:block;width:340px;max-width:86vw;margin:10px auto 6px;border:1px solid rgba(0,229,255,0.4);border-radius:4px;';
  img.onerror = (): void => img.remove();
  return img;
}

function button(label: string, primary = false): HTMLButtonElement {
  const b = document.createElement('button');
  b.textContent = label;
  b.style.cssText = `display:block;width:280px;margin:8px auto;padding:13px;font-family:monospace;font-size:16px;font-weight:bold;cursor:pointer;border:2px solid ${primary ? '#00e5ff' : '#3a4a5a'};background:${primary ? 'rgba(0,229,255,0.14)' : 'rgba(20,26,34,0.9)'};color:${primary ? '#00e5ff' : '#cfe0ee'};border-radius:6px;`;
  return b;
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
  const campaign = button('▶  CAMPAIGN', true);
  const skirmish = button('SKIRMISH');
  const challenges = button('⭐  CHALLENGES');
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
  const settingsBtn = button('⚙  SETTINGS');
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
      const rb = button(`🎞 REPLAYS (${hist.length})`);
      rb.onclick = () => {
        el.remove();
        const rl = overlay();
        const rp = document.createElement('div');
        rp.style.textAlign = 'center';
        rp.innerHTML = '<div style="font-size:30px;font-weight:bold;color:#ffd34d;letter-spacing:2px;">REPLAYS</div><div style="color:#8fb7c9;margin:4px 0 16px;font-size:12px;">deterministic sim — every save replays exactly</div>';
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
        rl.appendChild(rp);
      };
      panel.appendChild(rb);
    }
  } catch { /* no history */ }
  // CONTINUE (FG-6): resume the saved match by replaying its command log.
  try {
    const save = parseSave(localStorage.getItem('shardDominion.save'));
    if (save) {
      const cont = button('⏵ CONTINUE SAVED MATCH');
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
  const el = overlay();
  el.classList.add('sd-pause');
  const panel = document.createElement('div');
  panel.style.cssText = 'text-align:center;max-width:420px;';
  panel.innerHTML =
    '<div style="font-size:38px;font-weight:bold;color:#ffd34d;letter-spacing:3px;">PAUSED</div>' +
    '<div style="color:#8fb7c9;margin:4px 0 18px;font-size:13px;">the battlefield holds its breath</div>';

  // Volume row.
  const volRow = document.createElement('div');
  volRow.style.cssText = 'display:flex;align-items:center;gap:10px;justify-content:center;margin:10px 0;color:#cfe0ee;font-size:13px;';
  volRow.innerHTML = '<span>VOLUME</span>';
  const vol = document.createElement('input');
  vol.type = 'range'; vol.min = '0'; vol.max = '100'; vol.value = String(Math.round(o.audio.getVolume() * 100));
  vol.style.width = '160px';
  vol.oninput = () => o.audio.setVolume(Number(vol.value) / 100);
  const mute = document.createElement('button');
  const muteLabel = (): string => (o.audio.isMuted() ? 'UNMUTE' : 'MUTE');
  mute.textContent = muteLabel();
  mute.style.cssText = 'font-family:monospace;font-size:11px;padding:4px 10px;cursor:pointer;background:rgba(20,26,34,0.9);color:#cfe0ee;border:1px solid #3a4a5a;border-radius:4px;';
  mute.onclick = () => { o.audio.setMuted(!o.audio.isMuted()); mute.textContent = muteLabel(); };
  volRow.appendChild(vol); volRow.appendChild(mute);
  panel.appendChild(volRow);

  // Speed row.
  const spdRow = document.createElement('div');
  spdRow.style.cssText = 'display:flex;align-items:center;gap:6px;justify-content:center;margin:6px 0 14px;color:#cfe0ee;font-size:13px;';
  spdRow.innerHTML = '<span>SPEED</span>';
  for (const s of [0.5, 1, 1.5, 2]) {
    const b = document.createElement('button');
    const style = (active: boolean): string =>
      `font-family:monospace;font-size:11px;padding:4px 10px;cursor:pointer;border-radius:4px;border:1px solid ${active ? '#00e5ff' : '#3a4a5a'};background:${active ? 'rgba(0,229,255,0.14)' : 'rgba(20,26,34,0.9)'};color:${active ? '#00e5ff' : '#cfe0ee'};`;
    b.textContent = `${s}×`;
    b.style.cssText = style(o.getSpeed() === s);
    b.onclick = () => {
      o.setSpeed(s);
      for (const child of Array.from(spdRow.querySelectorAll('button'))) {
        (child as HTMLButtonElement).style.cssText = style(child.textContent === `${s}×`);
      }
    };
    spdRow.appendChild(b);
  }
  panel.appendChild(spdRow);

  // Accessibility row: colorblind team-shape markers (○ own / ▲ hostile).
  if (o.getTeamShapes && o.setTeamShapes) {
    const a11yRow = document.createElement('div');
    a11yRow.style.cssText = 'display:flex;align-items:center;gap:10px;justify-content:center;margin:2px 0 14px;color:#cfe0ee;font-size:13px;';
    a11yRow.innerHTML = '<span>TEAM SHAPES</span>';
    const tog = document.createElement('button');
    tog.id = 'sd-a11y-shapes';
    const style = (on: boolean): string =>
      `font-family:monospace;font-size:11px;padding:4px 10px;cursor:pointer;border-radius:4px;border:1px solid ${on ? '#00e5ff' : '#3a4a5a'};background:${on ? 'rgba(0,229,255,0.14)' : 'rgba(20,26,34,0.9)'};color:${on ? '#00e5ff' : '#cfe0ee'};`;
    const label = (): string => (o.getTeamShapes!() ? 'ON  (○ own / ▲ enemy)' : 'OFF');
    tog.textContent = label();
    tog.style.cssText = style(o.getTeamShapes());
    tog.onclick = () => {
      o.setTeamShapes!(!o.getTeamShapes!());
      tog.textContent = label();
      tog.style.cssText = style(o.getTeamShapes!());
    };
    a11yRow.appendChild(tog);
    panel.appendChild(a11yRow);
  }

  // EVA voice row (v0.52): the battle-computer announcements.
  if (o.getEvaVoice && o.setEvaVoice) {
    const evaRow = document.createElement('div');
    evaRow.style.cssText = 'display:flex;align-items:center;gap:10px;justify-content:center;margin:2px 0 14px;color:#cfe0ee;font-size:13px;';
    evaRow.innerHTML = '<span>EVA VOICE</span>';
    const tog = document.createElement('button');
    tog.id = 'sd-eva-voice';
    const style = (on: boolean): string =>
      `font-family:monospace;font-size:11px;padding:4px 10px;cursor:pointer;border-radius:4px;border:1px solid ${on ? '#00e5ff' : '#3a4a5a'};background:${on ? 'rgba(0,229,255,0.14)' : 'rgba(20,26,34,0.9)'};color:${on ? '#00e5ff' : '#cfe0ee'};`;
    tog.textContent = o.getEvaVoice() ? 'ON' : 'OFF';
    tog.style.cssText = style(o.getEvaVoice());
    tog.onclick = () => {
      o.setEvaVoice!(!o.getEvaVoice!());
      tog.textContent = o.getEvaVoice!() ? 'ON' : 'OFF';
      tog.style.cssText = style(o.getEvaVoice!());
    };
    evaRow.appendChild(tog);
    panel.appendChild(evaRow);
  }

  panel.style.maxHeight = '90vh';
  panel.style.overflowY = 'auto';
  const guide = document.createElement('details');
  guide.style.cssText = 'text-align:left;max-width:400px;margin:12px auto;color:#cfe0ee;font:12px/1.7 system-ui;';
  const summary = document.createElement('summary');
  summary.textContent = 'CONTROLS & TACTICS';
  summary.style.cssText = 'cursor:pointer;color:#e9c47d;padding:8px 0;';
  guide.appendChild(summary);
  const tips = document.createElement('div');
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
  ].map(line => `<p style="margin:6px 0">${line}</p>`).join('');
  guide.appendChild(tips);
  panel.appendChild(guide);

  const resume = button('▶  RESUME', true);
  resume.onclick = () => o.onResume();
  if (o.onSettings) {
    const settingsBtn = button('⚙  SETTINGS');
    settingsBtn.onclick = () => o.onSettings!();
    panel.appendChild(settingsBtn);
  }
  if (o.onSave) {
    const save = button('💾 SAVE MATCH');
    save.onclick = () => { o.onSave!(); save.textContent = '💾 SAVED ✓'; };
    panel.appendChild(save);
  }
  const restart = button('RESTART MISSION');
  restart.onclick = () => o.onRestart();
  const menu = button('MAIN MENU');
  menu.onclick = () => o.onMenu();
  panel.appendChild(resume); panel.appendChild(restart); panel.appendChild(menu);
  el.appendChild(panel);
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
  const el = overlay();
  const panel = document.createElement('div');
  panel.style.cssText = 'text-align:center;max-width:600px;padding:0 24px;';
  const title = o.won ? 'VICTORY' : 'DEFEAT';
  const color = o.won ? '#4caf50' : '#e24a4a';
  panel.innerHTML =
    `<div style="font-size:50px;font-weight:bold;color:${color};letter-spacing:4px;">${title}</div>` +
    `<div style="color:#9fb4cc;margin:4px 0 20px;font-size:15px;">${escapeHtml(o.missionName)}</div>` +
    `<div style="color:#cfc9bd;font-size:14px;line-height:1.55;margin-bottom:24px;">${o.debrief.map(escapeHtml).join('<br>')}</div>`;
  if (o.won && o.onNext) { const b = button('▶  NEXT MISSION', true); b.onclick = o.onNext; panel.appendChild(b); }
  if (!o.won && o.onRetry) { const b = button('RETRY', true); b.onclick = o.onRetry; panel.appendChild(b); }
  const menu = button('MAIN MENU', !(o.won && o.onNext) && !(!o.won && o.onRetry));
  menu.onclick = o.onMenu;
  panel.appendChild(menu);
  el.appendChild(panel);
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
  const el = overlay();
  const panel = document.createElement('div');
  panel.style.cssText = 'text-align:center;max-width:640px;width:90%;';
  panel.innerHTML =
    '<div style="font-size:30px;font-weight:bold;color:#ffd34d;letter-spacing:2px;">MISSION KIT</div>' +
    '<div style="color:#8fb7c9;margin:4px 0 14px;font-size:12px;">dev tooling — launch registered missions or paste mission JSON (validated)</div>';
  const list = document.createElement('div');
  list.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin-bottom:14px;';
  for (const m of o.missions) {
    const b = document.createElement('button');
    b.textContent = m.name;
    b.style.cssText = 'font-family:monospace;font-size:11px;padding:5px 10px;cursor:pointer;border:1px solid #3a4a5a;background:rgba(20,26,34,0.9);color:#cfe0ee;border-radius:4px;';
    b.onclick = () => o.onLaunch(m.id);
    list.appendChild(b);
  }
  panel.appendChild(list);
  const ta = document.createElement('textarea');
  ta.placeholder = '{ "id": "my_test", "name": "…", … }  — paste a mission JSON here';
  ta.style.cssText = 'width:100%;height:220px;background:#0a0d12;color:#cfe0ee;border:1px solid #3a4a5a;border-radius:6px;font-family:monospace;font-size:11px;padding:8px;box-sizing:border-box;';
  panel.appendChild(ta);
  const err = document.createElement('div');
  err.style.cssText = 'color:#e24a4a;font-size:11px;min-height:16px;margin:6px 0;text-align:left;font-family:monospace;';
  panel.appendChild(err);
  const launch = button('▶  VALIDATE + LAUNCH JSON', true);
  launch.onclick = () => {
    const msg = o.validate(ta.value);
    if (msg) { err.textContent = msg; return; }
    o.onLaunchJson(ta.value);
  };
  const back = button('MAIN MENU');
  back.onclick = () => { location.search = ''; };
  panel.appendChild(launch);
  panel.appendChild(back);
  el.appendChild(panel);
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
  const el = overlay();
  let left = reserve;
  const panel = document.createElement('div');
  panel.style.cssText = 'text-align:center;max-width:460px;';
  const title = document.createElement('div');
  title.innerHTML = '<div style="font-size:30px;font-weight:bold;color:#ffd34d;letter-spacing:2px;">DEPLOYMENT</div>';
  const count = document.createElement('div');
  count.style.cssText = 'color:#8fb7c9;margin:4px 0 14px;font-size:13px;';
  const upd = (): void => { count.textContent = `VETERAN RESERVE: ${left} pt${left === 1 ? '' : 's'} — survivors of past battles`; };
  upd();
  panel.appendChild(title); panel.appendChild(count);
  const mk = (label: string, fn: () => void): HTMLButtonElement => {
    const b = button(label, true);
    b.onclick = () => { if (left <= 0) return; left -= 1; spendReserve(1); fn(); upd(); if (left <= 0) { el.remove(); } };
    panel.appendChild(b); return b;
  };
  mk('⚔ DEPLOY A VETERAN SQUAD  (−1)', apply.vetSquad);
  mk('◈ +200 STARTING CREDITS  (−1)', apply.credits);
  const done = button('BEGIN MISSION');
  done.onclick = () => el.remove();
  panel.appendChild(done);
  el.appendChild(panel);
}

/** XP-6: the pre-mission CHOICE panel (M14 Seal/Harness). Blocks over the briefing. */
export function showChoice(prompt: string, options: readonly { id: string; label: string; blurb: string }[], onPick: (id: string) => void): void {
  const el = overlay();
  const panel = document.createElement('div');
  panel.style.cssText = 'text-align:center;max-width:560px;padding:0 20px;';
  panel.innerHTML =
    '<div style="font-size:28px;font-weight:bold;color:#ffd34d;letter-spacing:2px;">THE CHOICE</div>' +
    `<div style="color:#cfc9bd;margin:10px 0 18px;font-size:14px;line-height:1.5;">${escapeHtml(prompt)}</div>`;
  for (const o of options) {
    const b = button(o.label, true);
    b.style.width = '360px';
    b.onclick = () => { el.remove(); onPick(o.id); };
    const blurb = document.createElement('div');
    blurb.style.cssText = 'color:#8894a4;font-size:11px;margin:-4px auto 10px;max-width:360px;';
    blurb.textContent = o.blurb;
    panel.appendChild(b);
    panel.appendChild(blurb);
  }
  el.appendChild(panel);
}

/** XP-6: the campaign credits roll. */
export function showCredits(onDone: () => void): void {
  const el = overlay();
  backdrop(el, 'credits_backdrop');
  const panel = document.createElement('div');
  panel.style.cssText = 'text-align:center;max-width:560px;';
  panel.innerHTML = [
    '<div style="font-size:34px;font-weight:bold;color:#ffd34d;letter-spacing:3px;margin-bottom:18px;">SHARD DOMINION</div>',
    '<div style="color:#8fb7c9;font-size:13px;margin-bottom:22px;">ACT I · OPERATION AETHER PRIME — ACT II · THE WAKING DEEP</div>',
    '<div style="color:#cfc9bd;font-size:13px;line-height:2;">',
    'A war for a planet that was never empty.<br><br>',
    'THE WARDEN — you<br>',
    'SERA VANE — the Ashen Warlord<br>',
    'MARSHAL CORR — the renegade<br>',
    'DIRECTOR HALEX — Project Cauterize<br>',
    'BROKER YSSEL — the Syndicate<br>',
    'THE CHORUS — the planet, listening<br><br>',
    'Built slice by slice on a pure deterministic sim.<br>',
    'Every mechanic verified before it shipped.<br><br>',
    'AETHER PRIME WILL REMEMBER WHAT YOU CHOSE.',
    '</div>',
  ].join('');
  const done = button('MAIN MENU', true);
  done.style.marginTop = '24px';
  done.onclick = () => { el.remove(); onDone(); };
  panel.appendChild(done);
  el.appendChild(panel);
}


// ── Multiplayer lobby (v0.54): host/join a lockstep match without hand-building
//    URLs. Both players just enter the same room on the same relay; the panel
//    shows a copyable invite link for the second player. ─────────────────────────
export interface MultiplayerOpts {
  onStart: (relay: string, room: string, mode: '1v1' | '2v2') => void;
  onBack: () => void;
}

export function showMultiplayerSetup(o: MultiplayerOpts): void {
  const el = overlay();
  backdrop(el, 'title_backdrop');
  const panel = document.createElement('div');
  panel.style.cssText = 'text-align:center;max-width:560px;';
  panel.innerHTML =
    '<div style="font-size:34px;font-weight:bold;color:#ffd34d;letter-spacing:2px;">MULTIPLAYER</div>' +
    '<div style="color:#8fb7c9;margin:4px 0 18px;font-size:13px;">Experimental 1v1 lockstep — run a local relay (`node server/relay.mjs`). No public relay is deployed; https pages cannot open the default ws:// host.</div>';

  const field = (label: string, value: string): { row: HTMLDivElement; input: HTMLInputElement } => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:10px;justify-content:center;margin:8px 0;color:#cfe0ee;font-size:13px;';
    const span = document.createElement('span');
    span.textContent = label; span.style.cssText = 'width:70px;text-align:right;';
    const input = document.createElement('input');
    input.type = 'text'; input.value = value;
    input.style.cssText = 'font-family:monospace;font-size:13px;padding:6px 10px;width:280px;background:rgba(10,14,20,0.9);color:#e7f3ff;border:1px solid #3a4a5a;border-radius:4px;';
    row.appendChild(span); row.appendChild(input);
    return { row, input };
  };

  // Relay default: same host as the game, port 8787 (LAN/tailnet). Persisted.
  let savedRelay = '';
  try { savedRelay = localStorage.getItem('shardDominion.mp.relay') ?? ''; } catch { /* storage unavailable */ }
  const relayF = field('RELAY', savedRelay || `ws://${location.hostname || 'localhost'}:8787`);
  const roomF = field('ROOM', Math.random().toString(36).slice(2, 7).toUpperCase());
  panel.appendChild(relayF.row);
  panel.appendChild(roomF.row);

  // Mode row.
  let mode: '1v1' | '2v2' = '1v1';
  const modeRow = document.createElement('div');
  modeRow.style.cssText = 'display:flex;align-items:center;gap:6px;justify-content:center;margin:8px 0 4px;color:#cfe0ee;font-size:13px;';
  modeRow.innerHTML = '<span>MODE</span>';
  const modeBtns: HTMLButtonElement[] = [];
  for (const m of ['1v1', '2v2'] as const) {
    const b = document.createElement('button');
    const style = (on: boolean): string =>
      `font-family:monospace;font-size:11px;padding:4px 12px;cursor:pointer;border-radius:4px;border:1px solid ${on ? '#00e5ff' : '#3a4a5a'};background:${on ? 'rgba(0,229,255,0.14)' : 'rgba(20,26,34,0.9)'};color:${on ? '#00e5ff' : '#cfe0ee'};`;
    b.textContent = m; b.style.cssText = style(m === mode);
    b.onclick = () => { mode = m; for (const [i, bb] of modeBtns.entries()) bb.style.cssText = style((['1v1', '2v2'] as const)[i] === mode); };
    modeBtns.push(b); modeRow.appendChild(b);
  }
  panel.appendChild(modeRow);

  // Live invite link + copy — the other player opens exactly this URL.
  const invite = document.createElement('div');
  invite.style.cssText = 'margin:12px auto 4px;padding:8px 10px;max-width:520px;background:rgba(10,14,20,0.85);border:1px solid #2a3a4a;border-radius:4px;color:#9fd8a9;font-size:11px;font-family:monospace;word-break:break-all;';
  const inviteUrl = (): string => {
    const q = new URLSearchParams({ mp: '1', room: roomF.input.value.trim() || 'duel', relay: relayF.input.value.trim() });
    if (mode === '2v2') q.set('mode', '2v2');
    return `${location.origin}${location.pathname}?${q.toString()}`;
  };
  const refreshInvite = (): void => { invite.textContent = `INVITE (send to the other player): ${inviteUrl()}`; };
  relayF.input.oninput = refreshInvite; roomF.input.oninput = refreshInvite;
  for (const b of modeBtns) b.addEventListener('click', refreshInvite);
  refreshInvite();
  panel.appendChild(invite);
  const copy = document.createElement('button');
  copy.textContent = '⧉ COPY INVITE LINK';
  copy.style.cssText = 'font-family:monospace;font-size:11px;margin:2px 0 12px;padding:4px 12px;cursor:pointer;background:rgba(20,26,34,0.9);color:#cfe0ee;border:1px solid #3a4a5a;border-radius:4px;';
  copy.onclick = () => { void navigator.clipboard?.writeText(inviteUrl()).then(() => { copy.textContent = '⧉ COPIED ✓'; }); };
  panel.appendChild(copy);

  const start = button('▶  ENTER ROOM', true);
  start.onclick = () => {
    try { localStorage.setItem('shardDominion.mp.relay', relayF.input.value.trim()); } catch { /* storage unavailable */ }
    el.remove();
    o.onStart(relayF.input.value.trim(), roomF.input.value.trim() || 'duel', mode);
  };
  const back = button('BACK');
  back.onclick = () => { el.remove(); o.onBack(); };
  panel.appendChild(start); panel.appendChild(back);
  el.appendChild(panel);
}
