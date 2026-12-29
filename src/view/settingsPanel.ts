// ── View: the settings screen (title menu + pause menu) ─────────────────────────
// Real DOM controls, so keyboard, screen readers, and browser zoom all work for free.
import { COMMANDS, isReservedKey, keyFor, rebind, type CommandId } from './keymap.js';
import { DEFAULT_SETTINGS, type SettingsStore } from './settings.js';
import { toggleFullscreen, type ResolutionMode, type UiScale } from './stage.js';

export interface SettingsPanelOpts {
  settings: SettingsStore;
  /** Name of the build item a key also triggers, so a clash is explained up front. */
  hotkeyOwner?: (key: string) => string | null;
  onClose?: () => void;
}

function row(label: string, hint?: string): { el: HTMLDivElement; controls: HTMLDivElement } {
  const el = document.createElement('div');
  el.className = 'sd-set-row';
  const text = document.createElement('div');
  text.className = 'sd-set-label';
  text.textContent = label;
  if (hint) {
    const small = document.createElement('small');
    small.textContent = hint;
    text.appendChild(small);
  }
  const controls = document.createElement('div');
  controls.className = 'sd-set-controls';
  el.append(text, controls);
  return { el, controls };
}

function segmented<T extends string>(
  label: string,
  hint: string,
  options: readonly { value: T; text: string }[],
  get: () => T,
  set: (v: T) => void,
): HTMLDivElement {
  const { el, controls } = row(label, hint);
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', label);
  const buttons = options.map(o => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = o.text;
    b.className = 'sd-seg';
    b.onclick = () => { set(o.value); sync(); };
    controls.appendChild(b);
    return { b, value: o.value };
  });
  function sync(): void {
    for (const { b, value } of buttons) b.setAttribute('aria-pressed', String(get() === value));
  }
  sync();
  return el;
}

function toggle(label: string, hint: string, get: () => boolean, set: (v: boolean) => void): HTMLDivElement {
  return segmented(label, hint, [{ value: 'on', text: 'ON' }, { value: 'off', text: 'OFF' }] as const,
    () => (get() ? 'on' : 'off'), v => set(v === 'on'));
}

function heading(text: string): HTMLHeadingElement {
  const h = document.createElement('h2');
  h.textContent = text;
  return h;
}

/** Opens the panel on top of whatever is showing. Closes on DONE or Escape. */
export function showSettingsPanel(o: SettingsPanelOpts): void {
  const { settings } = o;
  const el = document.createElement('div');
  el.className = 'sd-overlay sd-settings';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Settings');
  const panel = document.createElement('div');
  panel.className = 'sd-settings-panel';
  const title = document.createElement('h1');
  title.textContent = 'SETTINGS';
  panel.appendChild(title);

  panel.appendChild(heading('DISPLAY'));
  panel.appendChild(segmented<UiScale>('Interface size', 'Smaller shows more battlefield',
    [{ value: 'small', text: 'SMALL' }, { value: 'default', text: 'STANDARD' }, { value: 'large', text: 'LARGE' }],
    () => settings.get().uiScale, v => settings.update({ uiScale: v })));
  panel.appendChild(segmented<ResolutionMode>('Resolution', 'Auto lowers it only if the game runs slowly',
    [{ value: 'auto', text: 'AUTO' }, { value: 'native', text: 'FULL' }, { value: 'performance', text: 'FAST' }],
    () => settings.get().resolution, v => settings.update({ resolution: v })));
  if (document.fullscreenEnabled) {
    const { el: fsRow, controls } = row('Fullscreen', 'Also Alt+Enter');
    const fs = document.createElement('button');
    fs.type = 'button';
    fs.className = 'sd-seg';
    const label = (): void => { fs.textContent = document.fullscreenElement ? 'EXIT' : 'ENTER'; };
    label();
    fs.onclick = () => { void toggleFullscreen().then(label); };
    controls.appendChild(fs);
    panel.appendChild(fsRow);
  }
  panel.appendChild(toggle('Screen shake', 'Heavy shells and explosions jolt the view',
    () => settings.get().screenShake, v => settings.update({ screenShake: v })));

  panel.appendChild(heading('CAMERA'));
  panel.appendChild(toggle('Edge scrolling', 'Scroll when the cursor touches a screen edge',
    () => settings.get().edgeScroll, v => settings.update({ edgeScroll: v })));
  {
    const { el: speedRow, controls } = row('Scroll speed');
    const speed = document.createElement('input');
    speed.type = 'range';
    speed.min = '50'; speed.max = '200'; speed.step = '10';
    speed.value = String(Math.round(settings.get().scrollSpeed * 100));
    speed.setAttribute('aria-label', 'Scroll speed');
    const readout = document.createElement('output');
    const show = (): void => { readout.textContent = `${speed.value}%`; };
    show();
    speed.oninput = () => { settings.update({ scrollSpeed: Number(speed.value) / 100 }); show(); };
    controls.append(speed, readout);
    panel.appendChild(speedRow);
  }

  panel.appendChild(heading('COMMAND KEYS'));
  const keyRows = document.createElement('div');
  panel.appendChild(keyRows);
  const notice = document.createElement('p');
  notice.className = 'sd-set-notice';
  notice.setAttribute('role', 'status');

  let capturing: CommandId | null = null;
  function renderKeys(): void {
    keyRows.replaceChildren();
    for (const c of COMMANDS) {
      const key = keyFor(c.id, settings.get().keys);
      const owner = o.hotkeyOwner?.(key);
      const { el: keyRow, controls } = row(c.label, owner ? `Takes priority over build hotkey: ${owner}` : undefined);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sd-key';
      b.dataset.command = c.id;
      b.textContent = capturing === c.id ? 'PRESS A KEY' : key.toUpperCase();
      b.onclick = () => { capturing = c.id; notice.textContent = ''; renderKeys(); };
      controls.appendChild(b);
      keyRows.appendChild(keyRow);
    }
  }
  renderKeys();
  panel.appendChild(notice);

  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'sd-seg sd-reset';
  reset.textContent = 'RESET KEYS';
  reset.onclick = () => {
    capturing = null;
    settings.update({ keys: { ...DEFAULT_SETTINGS.keys } });
    notice.textContent = '';
    renderKeys();
  };
  panel.appendChild(reset);

  const done = document.createElement('button');
  done.type = 'button';
  done.className = 'sd-done';
  done.textContent = 'DONE';
  panel.appendChild(done);
  el.appendChild(panel);

  function close(): void {
    window.removeEventListener('keydown', onKey, { capture: true });
    el.remove();
    o.onClose?.();
  }
  function onKey(e: KeyboardEvent): void {
    if (capturing) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') { capturing = null; renderKeys(); return; }
      if (e.repeat || e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
      // The game ignores command keys held with these, so such a binding could never fire.
      if (e.ctrlKey || e.metaKey || e.altKey) {
        notice.textContent = 'Command keys work without Ctrl, Cmd, or Alt. Press the key on its own.';
        return;
      }
      const next = rebind(capturing, e.key, settings.get().keys);
      if (!next) {
        notice.textContent = isReservedKey(e.key)
          ? `${e.key.toUpperCase()} is fixed: it already belongs to control groups, the camera, or the match keys.`
          : 'Choose a single letter or symbol key.';
        return;
      }
      settings.update({ keys: next });
      notice.textContent = '';
      capturing = null;
      renderKeys();
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  }
  done.onclick = close;
  window.addEventListener('keydown', onKey, { capture: true });
  document.body.appendChild(el);
  done.focus({ preventScroll: true });
}
