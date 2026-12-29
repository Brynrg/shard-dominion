// ── View: mission briefing + staged first-match objectives (§5.9) ───────────────
// Pure VIEW concern — it only OBSERVES sim state and draws overlays; it never
// mutates the sim or touches the contract. Solves the two "I can't play" gaps:
//   1) a briefing screen that gives the story, the goal, and the controls before
//      anything moves (and whose dismiss-click grabs keyboard focus), and
//   2) a step-by-step objective tracker that teaches select → move → train → attack
//      by watching for the player to actually do each thing.
import type { SimState } from '../sim/state.js';
import type { ConfirmationMarker } from '../sim/systems/command.js';
import { chamferedRectPath } from './facet.js';
import { font, INK } from './theme.js';

export interface Onboarding {
  /** True while the pre-match briefing overlay is showing (sim is paused). */
  briefingActive(): boolean;
  dismissBriefing(): void;
  /** Observe sim state each frame to advance the current objective. */
  update(state: SimState, markers: readonly ConfirmationMarker[]): void;
  /** Draw the briefing overlay and/or the objective banner on top of everything. */
  draw(ctx: CanvasRenderingContext2D, W: number, H: number, layout?: { fieldW: number; bottomInset: number }): void;
  /** Where the objectives panel was last drawn, so on-field markers can keep clear of it. */
  objectivesBox(): { x: number; y: number; w: number; h: number } | null;
}

interface Step { key: string; text: string }
const STEPS: readonly Step[] = [
  { key: 'select', text: 'Left-click one of your units to select it' },
  { key: 'move',   text: 'Right-click to give orders: ground moves, an enemy attacks, Shard mines' },
  { key: 'build',  text: 'Press B to build a Barracks. When it is ready, press B again and place it' },
  { key: 'train',  text: 'Press T to train Infantry from the Barracks' },
  { key: 'attack', text: 'Send your army north-east and destroy the enemy base' },
];

const BRIEF_TITLE = 'SHARD DOMINION';
const BRIEF_GOALS: readonly string[] = ['Build an army and destroy the enemy base to the north-east'];
const BRIEF_STORY: readonly string[] = [
  'Aether Prime is a desert veined with Shard — the crystal that fuels every',
  'army. You start with a base and one Harvester; a rival warband is dug in to',
  'the north-east. Last commander standing holds the planet.',
];
// Teaches the FLOW, not one build order (the old step 2 said "press B" while M1's
// guided objectives say power first — the two contradicted each other on screen).
const BRIEF_HOWTO: readonly string[] = [
  'Build from the sidebar: click a button, or press its key.',
  'When it reads READY, click it again, then click open ground.',
  'Hover any sidebar button to see its cost and what it does.',
  'Harvesters mine Shard into credits on their own.',
  'Drag to select. Shift adds troops or queues right-click orders.',
  'The Objectives panel up top ticks off as you go.',
];
const BRIEF_KEYS: readonly string[] = [
  'Screen edge scrolls · wheel zooms · radar click jumps',
  'A attack-move · S stop · Q army · Home base · Esc cancels',
];

export interface BriefingText {
  title: string;
  story: readonly string[];
  objectives: readonly string[];
  /** W3: show the HOW TO PLAY block (main.ts sets it for the first two missions only). */
  howto?: boolean;
  /** Painting behind the briefing (public/art/presentation), and the line above the title. */
  art?: string;
  eyebrow?: string;
}

// ── Briefing portraits (ART_HANDOFF §F) — derived from the story's speaker tags ──
// Story lines read `Speaker: "…"`; the first line whose speaker we know picks the
// portrait. Best-effort: missing art (the normal state until the drop lands) simply
// never draws. Pure name→file mapping is exported for tests.
const PORTRAIT_CHARACTERS: readonly { match: RegExp; file: string }[] = [
  { match: /corr/i, file: 'portrait_corr' },
  { match: /vane/i, file: 'portrait_vane' },
  { match: /halex/i, file: 'portrait_halex' },
  { match: /yssel/i, file: 'portrait_yssel' },
  { match: /chorus/i, file: 'portrait_chorus' },
  { match: /warden/i, file: 'portrait_warden' },
];
export function portraitFor(story: readonly string[] | undefined): string | null {
  for (const line of story ?? []) {
    const m = /^([^:"]{2,40}):/.exec(line);
    if (!m || !m[1]) continue;
    const hit = PORTRAIT_CHARACTERS.find(c => c.match.test(m[1] as string));
    if (hit) return hit.file;
  }
  return null;
}
const paintings = new Map<string, HTMLImageElement>();
/** A presentation painting, or null until it has decoded (a 404 simply never does). */
function painting(name: string | null | undefined): HTMLImageElement | null {
  if (!name || typeof Image === 'undefined') return null;
  let img = paintings.get(name);
  if (!img) {
    img = new Image();
    img.src = `art/presentation/${name}.webp`;
    paintings.set(name, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

/** Story lines arrive hard-wrapped for the old fixed-width layout. Join them back into
 *  paragraphs, split at blank lines and at each new speaker. */
export function paragraphsOf(story: readonly string[]): { speaker: string; text: string }[] {
  const out: { speaker: string; text: string }[] = [];
  let open = false;
  for (const line of story) {
    if (!line.trim()) { open = false; continue; }
    const m = /^([A-Z][^:"]{1,39}):\s*(".*)$/.exec(line);
    if (m) { out.push({ speaker: m[1]!, text: m[2]! }); open = true; continue; }
    const last = out[out.length - 1];
    if (open && last) last.text += ` ${line.trim()}`;
    else { out.push({ speaker: '', text: line.trim() }); open = true; }
  }
  return out;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, firstIndent = 0): string[] {
  const lines: string[] = [];
  let line = '', room = width - firstIndent;
  for (const word of text.split(' ')) {
    const probe = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(probe).width > room) { lines.push(line); line = word; room = width; } else line = probe;
  }
  if (line) lines.push(line);
  return lines;
}
export interface ObjStatus { text: string; primary: boolean; complete: boolean }

export interface CommMessage { speaker: string; text: string }

export function makeOnboarding(
  brief?: BriefingText,
  getObjectives?: () => readonly ObjStatus[],
  getMessages?: () => readonly CommMessage[],
): Onboarding {
  let briefing = true;
  let step = 0;
  const portraitName = portraitFor(brief?.story);
  const openedAt = performance.now();
  // Fetched now so they are ready by the time the overlay is up.
  painting(portraitName);
  painting(brief?.art);
  // Latches: some conditions are momentary (a move marker lives ~0.5s), so once
  // seen they stay satisfied.
  let everSelected = false;
  let everMoved = false;
  let everBuilt = false;
  let everTrained = false;
  /** When each objective completed and each message arrived, for their entrances. */
  const doneAt = new Map<string, number>();
  let objectivesAt: { x: number; y: number; w: number; h: number } | null = null;
  const heardAt = new WeakMap<CommMessage, number>();

  function playerHasSelection(state: SimState): boolean {
    for (const e of state.store.all()) {
      if (e.components.selection?.selected && e.components.faction?.team === 'player') return true;
    }
    return false;
  }
  function playerHasBarracks(state: SimState): boolean {
    for (const e of state.store.all()) {
      if (e.components.faction?.team === 'player' && e.components.faction?.faction === 'barracks') return true;
    }
    return false;
  }
  function playerIsTraining(state: SimState): boolean {
    for (const e of state.store.all()) {
      if (e.components.faction?.team !== 'player') continue;
      const p = e.components.production;
      if (p && (p.queue.length > 0 || p.progress > 0)) return true;
    }
    return false;
  }
  return {
    briefingActive: () => briefing,
    dismissBriefing: () => { briefing = false; },
    update(state, markers) {
      if (briefing) return;
      if (playerHasSelection(state)) everSelected = true;
      if (markers.length > 0) everMoved = true;
      if (playerHasBarracks(state)) everBuilt = true;
      if (playerIsTraining(state)) everTrained = true;

      // Advance through the ordered steps as each is satisfied.
      // (Guard the index so we never read past the last step.)
      while (step < STEPS.length - 1) {
        const key = STEPS[step]?.key;
        const done =
          (key === 'select' && everSelected) ||
          (key === 'move' && everMoved) ||
          (key === 'build' && everBuilt) ||
          (key === 'train' && everTrained);
        if (done) step += 1; else break;
      }
    },
    objectivesBox: () => objectivesAt,
    draw(ctx, W, H, layout) {
      ctx.save();
      if (briefing) drawBriefing(ctx, W, H);
      else {
        // Banners centre on the open battlefield, not on the canvas under the sidebar.
        const fieldW = layout?.fieldW ?? W;
        // Mission objectives take over the banner when available; otherwise fall back to
        // the staged control-tutorial steps.
        const objs = getObjectives?.() ?? [];
        if (objs.length > 0) drawMissionObjectives(ctx, fieldW, objs);
        else drawObjectiveBanner(ctx, fieldW, step);
        drawCommMessages(ctx, fieldW, H - (layout?.bottomInset ?? 0), getMessages?.() ?? []);
      }
      ctx.restore();
    },
  };

  function plate(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, edge: string, alpha = 0.88): void {
    chamferedRectPath(ctx, x, y, w, h, 8);
    ctx.fillStyle = `rgba(10,14,21,${alpha})`;
    ctx.fill();
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  /** Cover a box with a painting, cropped rather than stretched. */
  function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, focusY = 0.5): void {
    const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const sw = w / s, sh = h / s;
    ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) * focusY, sw, sh, x, y, w, h);
  }

  // Trigger comm panel (FG-4): the speaker on screen, their words typing out.
  function drawCommMessages(ctx: CanvasRenderingContext2D, W: number, H: number, msgs: readonly CommMessage[]): void {
    if (msgs.length === 0) return;
    const now = performance.now();
    const shown = msgs.slice(-3); // newest 3
    const newest = shown[shown.length - 1]!;
    for (const m of shown) if (!heardAt.has(m)) heardAt.set(m, now);
    const face = painting(portraitFor([`${newest.speaker}: `]));
    const RADAR = 196;
    const boxW = Math.min(580, W - RADAR - 12);
    const pic = face ? 66 : 0;
    const textW = boxW - 24 - (pic ? pic + 10 : 0);
    const rows: { speaker: string; indent: number; lines: string[]; chars: number }[] = [];
    let lineCount = 0;
    for (const m of shown) {
      ctx.font = font(15, 700);
      const indent = ctx.measureText(m.speaker).width + 8;
      ctx.font = font(15, 500);
      const lines = wrap(ctx, m.text, textW, indent);
      lineCount += lines.length;
      rows.push({ speaker: m.speaker, indent, lines, chars: (now - (heardAt.get(m) ?? now)) / 16 });
    }
    const boxH = Math.max(pic ? pic + 14 : 0, lineCount * 18 + (rows.length - 1) * 4 + 16);
    const arrive = Math.min(1, (now - (heardAt.get(newest) ?? now)) / 220);
    const x = Math.max(RADAR, (W - boxW) / 2), y = H - 46 - boxH + (rows.length === 1 ? (1 - arrive) * 14 : 0);
    ctx.globalAlpha = rows.length === 1 ? arrive : 1;
    plate(ctx, x, y, boxW, boxH, 'rgba(95,227,255,0.5)');
    if (face) {
      cover(ctx, face, x + 7, y + 7, pic, pic, 0.15);
      ctx.strokeStyle = 'rgba(95,227,255,0.6)'; ctx.strokeRect(x + 7.5, y + 7.5, pic - 1, pic - 1);
    }
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    const tx = x + 12 + (pic ? pic + 6 : 0);
    let yy = y + 8;
    for (const r of rows) {
      ctx.font = font(15, 700); ctx.fillStyle = INK.cyan;
      ctx.fillText(r.speaker, tx, yy);
      ctx.font = font(15, 500); ctx.fillStyle = INK.text;
      let left = r.chars;
      for (const [i, line] of r.lines.entries()) {
        if (left > 0) ctx.fillText(left >= line.length ? line : line.slice(0, Math.ceil(left)), tx + (i ? 0 : r.indent), yy);
        left -= line.length;
        yy += 18;
      }
      yy += 4;
    }
  }

  function drawMissionObjectives(ctx: CanvasRenderingContext2D, W: number, objs: readonly ObjStatus[]): void {
    // TP-5: secondaries STAY visible (audit: they vanished after the briefing).
    // Primaries first, then the optional ones.
    const now = performance.now();
    // The row already says "optional"; mission data often says "Secondary:" as well.
    const list = [...objs.filter(o => o.primary), ...objs.filter(o => !o.primary)
      .map(o => ({ ...o, text: o.text.replace(/^(secondary|optional|bonus):\s*(.)/i, (_, _tag, c: string) => c.toUpperCase()) }))];
    ctx.font = font(14, 600);
    let widest = 0;
    for (const o of list) widest = Math.max(widest, ctx.measureText(o.primary ? o.text : `${o.text}  optional`).width);
    const boxW = Math.min(W - 24, Math.max(250, widest + 46));
    const h = 27 + list.length * 18;
    const x = Math.round((W - boxW) / 2), y = 8;
    objectivesAt = { x, y, w: boxW, h };
    plate(ctx, x, y, boxW, h, 'rgba(255,208,106,0.5)', 0.84);
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillStyle = INK.gold; ctx.font = font(12, 700);
    ctx.fillText('OBJECTIVES', x + 14, y + 6);
    ctx.fillStyle = 'rgba(255,208,106,0.3)';
    ctx.fillRect(x + 80, y + 12, boxW - 94, 1);
    let yy = y + 22;
    for (const o of list) {
      const cx = x + 19, cy = yy + 7;
      if (o.complete) {
        if (!doneAt.has(o.text)) doneAt.set(o.text, now);
        const fresh = 1 - Math.min(1, (now - doneAt.get(o.text)!) / 1400);
        if (fresh > 0) { ctx.globalAlpha = fresh * 0.45; ctx.fillStyle = INK.good; ctx.fillRect(x + 6, yy - 1, boxW - 12, 17); ctx.globalAlpha = 1; }
        ctx.strokeStyle = INK.good; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(cx - 5, cy); ctx.lineTo(cx - 1, cy + 4); ctx.lineTo(cx + 6, cy - 5); ctx.stroke();
      } else {
        const r = o.primary ? 5 : 3.6;
        ctx.strokeStyle = o.primary ? INK.gold : INK.dim; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy); ctx.closePath(); ctx.stroke();
      }
      ctx.font = font(14, 600);
      ctx.fillStyle = o.complete ? '#8fc9a2' : o.primary ? INK.text : INK.soft;
      ctx.fillText(o.text, x + 32, yy, boxW - 44);
      if (!o.primary) {
        const at = x + 32 + ctx.measureText(o.text).width + 8;
        ctx.font = font(12, 500); ctx.fillStyle = INK.dim;
        ctx.fillText('optional', at, yy + 1.5);
      }
      yy += 18;
    }
  }

  function drawBriefing(ctx: CanvasRenderingContext2D, W: number, H: number): void {
    const age = (performance.now() - openedAt) / 1000;
    const wide = W >= 1000;
    ctx.fillStyle = 'rgba(6,8,13,0.93)';
    ctx.fillRect(0, 0, W, H);
    const art = painting(brief?.art);
    if (art) {
      cover(ctx, art, 0, 0, W, H);
      const shade = ctx.createLinearGradient(0, 0, W, 0);
      shade.addColorStop(0, 'rgba(5,8,14,0.95)');
      shade.addColorStop(0.5, `rgba(5,8,14,${wide ? 0.84 : 0.88})`);
      shade.addColorStop(1, `rgba(5,8,14,${wide ? 0.4 : 0.8})`);
      ctx.fillStyle = shade; ctx.fillRect(0, 0, W, H);
      const foot = ctx.createLinearGradient(0, H * 0.7, 0, H);
      foot.addColorStop(0, 'rgba(5,8,14,0)'); foot.addColorStop(1, 'rgba(5,8,14,0.8)');
      ctx.fillStyle = foot; ctx.fillRect(0, H * 0.7, W, H * 0.3);
    }

    const M = Math.max(30, Math.min(96, W * 0.06));
    const top = Math.max(26, H * 0.075);
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillStyle = INK.gold; ctx.font = font(15, 700);
    ctx.fillText(brief?.eyebrow ?? 'MISSION BRIEFING', M, top);
    const name = brief?.title ?? BRIEF_TITLE;
    const pic = wide ? Math.min(250, H * 0.33) : 84;
    const titleW = W - M * 2 - (wide ? 0 : pic + 16);
    let size = wide ? 58 : 42;
    ctx.font = font(size, 700);
    while (size > 24 && ctx.measureText(name).width > titleW) { size -= 2; ctx.font = font(size, 700); }
    ctx.fillStyle = '#f4f1e8';
    ctx.fillText(name, M - 2, top + 17);
    let y = top + 20 + size;
    ctx.fillStyle = INK.gold;
    ctx.fillRect(M, y, 72 * Math.min(1, age * 2.5), 3);
    y += 20;

    // Portrait: the officer on the line, lower right; beside the title on a small screen.
    const face = painting(portraitName);
    if (face) {
      const px = W - M - pic, py = wide ? H - M * 0.6 - pic - 74 : top - 4;
      ctx.fillStyle = 'rgba(5,8,14,0.9)'; ctx.fillRect(px - 5, py - 5, pic + 10, pic + 10);
      cover(ctx, face, px, py, pic, pic, 0.2);
      ctx.strokeStyle = 'rgba(95,227,255,0.7)'; ctx.lineWidth = 1.5; ctx.strokeRect(px - 4.5, py - 4.5, pic + 9, pic + 9);
    }

    const colW = wide ? Math.min(610, W - M * 3 - pic) : W - M * 2;
    const story = paragraphsOf(brief?.story ?? BRIEF_STORY);
    const goals = brief?.objectives?.length ? brief.objectives : BRIEF_GOALS;
    const howto = brief?.howto !== false;
    const howtoBelow = howto && !wide;
    const bottom = H - Math.max(24, M * 0.6) - 74;
    // Long act-finale stories shrink to fit before anything is cut.
    let px = wide ? 18 : 15, lineH = 0;
    let blocks: { speaker: string; indent: number; lines: string[] }[];
    for (; ; px -= 1) {
      lineH = Math.round(px * 1.3);
      let used = 0;
      blocks = story.map(p => {
        ctx.font = font(px, 700);
        const indent = p.speaker ? ctx.measureText(p.speaker).width + 8 : 0;
        ctx.font = font(px, 500);
        const lines = wrap(ctx, p.text, colW, indent);
        used += lines.length * lineH + 8;
        return { speaker: p.speaker, indent, lines };
      });
      if (px <= 12 || y + used + 40 + goals.length * 22 + (howtoBelow ? 32 + BRIEF_HOWTO.length * 18 : 0) <= bottom) break;
    }
    for (const [i, b] of blocks.entries()) {
      ctx.globalAlpha = Math.max(0, Math.min(1, age * 2.4 - i * 0.45));
      ctx.font = font(px, 700); ctx.fillStyle = INK.cyan;
      if (b.speaker) ctx.fillText(b.speaker, M, y);
      ctx.font = font(px, 500); ctx.fillStyle = b.speaker ? '#e4ebf1' : '#c8d0d8';
      for (const [n, line] of b.lines.entries()) { ctx.fillText(line, M + (n ? 0 : b.indent), y); y += lineH; }
      y += 8;
    }
    ctx.globalAlpha = 1;

    y += 8;
    ctx.fillStyle = INK.gold; ctx.font = font(15, 700);
    ctx.fillText('OBJECTIVES', M, y); y += 22;
    for (const g of goals) {
      const cy = y + 9;
      ctx.strokeStyle = INK.gold; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(M + 6, cy - 5); ctx.lineTo(M + 11, cy); ctx.lineTo(M + 6, cy + 5); ctx.lineTo(M + 1, cy); ctx.closePath(); ctx.stroke();
      ctx.font = font(wide ? 18 : 16, 600); ctx.fillStyle = INK.text;
      ctx.fillText(g, M + 22, y, colW - 22);
      y += 22;
    }

    if (howto) {
      // How to play — these ARE the controls. First two missions only.
      const rowH = wide ? 21 : 18;
      const hx = wide ? W - M - Math.min(400, W - M * 3 - colW) : M;
      let hy = wide ? top + 4 : y + 10;
      if (wide) {
        plate(ctx, hx - 16, hy - 12, W - M - hx + 32, 34 + BRIEF_HOWTO.length * rowH + 12, 'rgba(95,227,255,0.35)', 0.72);
      }
      ctx.fillStyle = INK.cyan; ctx.font = font(15, 700);
      ctx.fillText('HOW TO PLAY', hx, hy); hy += 23;
      for (const [i, line] of BRIEF_HOWTO.entries()) {
        ctx.font = font(wide ? 15 : 14, 700); ctx.fillStyle = INK.gold;
        ctx.fillText(String(i + 1), hx, hy);
        ctx.font = font(wide ? 15 : 14, 500); ctx.fillStyle = INK.text;
        ctx.fillText(line, hx + 16, hy, W - M - hx - 16);
        hy += rowH;
      }
    }

    // Call to action: a lit plate, with the camera keys beside it.
    const cw = 250, ch = 46, cy = H - Math.max(24, M * 0.6) - ch;
    const glow = 0.5 + 0.5 * Math.sin(age * 3.4);
    plate(ctx, M, cy, cw, ch, INK.gold, 0.9);
    ctx.globalAlpha = 0.16 + glow * 0.2; ctx.fillStyle = INK.gold; ctx.fill(); ctx.globalAlpha = 1;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff3d2'; ctx.font = font(21, 700);
    ctx.fillText('TAKE COMMAND', M + cw / 2, cy + ch / 2 + 1);
    ctx.textAlign = 'left';
    ctx.font = font(wide ? 14 : 13, 500); ctx.fillStyle = INK.soft;
    for (const [i, line] of BRIEF_KEYS.entries()) ctx.fillText(line, M + cw + 20, cy + 14 + i * 19, W - M * 2 - cw - 20);
  }

  function drawObjectiveBanner(ctx: CanvasRenderingContext2D, W: number, idx: number): void {
    const s = STEPS[idx];
    if (!s) return;
    const label = `STEP ${idx + 1} OF ${STEPS.length}`;
    ctx.font = font(15, 600);
    const boxW = Math.min(W - 24, ctx.measureText(s.text).width + 130), x = (W - boxW) / 2, y = 8, h = 32;
    plate(ctx, x, y, boxW, h, 'rgba(255,208,106,0.5)', 0.84);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillStyle = INK.gold; ctx.font = font(13, 700);
    ctx.fillText(label, x + 14, y + h / 2 + 1);
    ctx.fillStyle = INK.text; ctx.font = font(15, 600);
    ctx.fillText(s.text, x + 98, y + h / 2 + 1, boxW - 110);
  }
}
