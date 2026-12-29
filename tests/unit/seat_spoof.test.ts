import { describe, it, expect } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { makeLockstep, type Transport } from '../../src/net/lockstep.js';
import { makeSimState } from '../../src/sim/state.js';
import { makeCommandSystem } from '../../src/sim/systems/command.js';
import { makeCommandQueue, type CommandIntent } from '../../src/view/input.js';
import { orderSystems, runTick } from '../../src/sim/loop.js';
import { tileToWorldCenter } from '../../src/sim/coords.js';
import { loadStructures } from '../../src/loaders/structures.js';
import structuresData from '../../data/structures.json' with { type: 'json' };

const structures = loadStructures(structuresData);
const here = path.dirname(fileURLToPath(import.meta.url));

function makePipe(): [Transport, Transport, (raw: string) => void] {
  const aCbs: ((m: string) => void)[] = [];
  const bCbs: ((m: string) => void)[] = [];
  const a: Transport = { send: (m) => { for (const cb of bCbs) cb(m); }, onMessage: (cb) => aCbs.push(cb) };
  const b: Transport = { send: (m) => { for (const cb of aCbs) cb(m); }, onMessage: (cb) => bCbs.push(cb) };
  const injectToA = (raw: string) => { for (const cb of aCbs) cb(raw); };
  return [a, b, injectToA];
}

describe('multiplayer seat ownership', () => {
  it('command derives team from seat and ignores a spoofed team field', () => {
    const state = makeSimState({ seed: 1, mapWidth: 32, mapHeight: 32 });
    const queue = makeCommandQueue();
    const systems = orderSystems([makeCommandSystem(queue, structures)]);
    const player = state.store.create({
      position: tileToWorldCenter({ tx: 4, ty: 4 }),
      faction: { team: 'player', faction: 'infantry' },
      health: { hp: 20, maxHp: 20 },
      movement: { target: null, path: [], speed: 10 },
      selection: { selected: true },
    });
    const enemy = state.store.create({
      position: tileToWorldCenter({ tx: 20, ty: 20 }),
      faction: { team: 'enemy', faction: 'infantry' },
      health: { hp: 20, maxHp: 20 },
      movement: { target: null, path: [], speed: 10 },
      selection: { selected: true },
    });
    // Seat 1 is the enemy side; a forged team:'player' must not move player units.
    queue.push({ type: 'move', target: tileToWorldCenter({ tx: 22, ty: 22 }), team: 'player', seat: 1 });
    runTick(state, systems);
    expect(state.store.get(player)!.components.movement!.target).toBeNull();
    expect(state.store.get(enemy)!.components.movement!.target).toEqual(tileToWorldCenter({ tx: 22, ty: 22 }));
  });

  it('lockstep drops bundles that claim our own seat and retags remote intents', () => {
    const [ta, tb, injectToA] = makePipe();
    const A = makeLockstep(0, ta);
    makeLockstep(1, tb);
    const stolen: CommandIntent = { type: 'deselect', team: 'player' };
    injectToA(JSON.stringify({ type: 'cmd', tick: 0, seat: 0, intents: [stolen] }));
    injectToA(JSON.stringify({
      type: 'cmd', tick: 0, seat: 1,
      intents: [{ type: 'deselect', team: 'player' }],
    }));
    expect(A.canRun(0)).toBe(true);
    const due = A.takeDue(0);
    expect(due).toHaveLength(1);
    expect(due[0]!.seat).toBe(1);
    expect(due[0]!.team).toBe('enemy');
  });

  it('the relay stamps the sender slot onto forwarded cmd frames', async () => {
    const port = 18000 + Math.floor(Math.random() * 1000);
    const child: ChildProcess = spawn('node', [path.join(here, '../../server/relay.mjs'), String(port)], { stdio: 'pipe' });
    try {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('relay start timeout')), 4000);
        child.stdout?.on('data', (buf: Buffer) => {
          if (String(buf).includes('listening')) { clearTimeout(t); resolve(); }
        });
        child.on('error', reject);
      });
      const open = (url: string) => new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(url);
        ws.on('open', () => resolve(ws));
        ws.on('error', reject);
      });
      const a = await open(`ws://127.0.0.1:${port}`);
      const b = await open(`ws://127.0.0.1:${port}`);
      const waitMsg = (ws: WebSocket, pred: (m: { type?: string; seat?: number }) => boolean) =>
        new Promise<{ type?: string; seat?: number }>((resolve, reject) => {
          const t = setTimeout(() => reject(new Error('message timeout')), 4000);
          ws.on('message', (data) => {
            const msg = JSON.parse(String(data)) as { type?: string; seat?: number };
            if (pred(msg)) { clearTimeout(t); resolve(msg); }
          });
        });
      const aJoined = waitMsg(a, m => m.type === 'joined');
      a.send(JSON.stringify({ type: 'join', room: `spoof-${port}`, size: 2 }));
      expect((await aJoined).type).toBe('joined');
      const bJoined = waitMsg(b, m => m.type === 'joined');
      b.send(JSON.stringify({ type: 'join', room: `spoof-${port}`, size: 2 }));
      await bJoined;
      const forwarded = waitMsg(b, m => m.type === 'cmd');
      a.send(JSON.stringify({ type: 'cmd', tick: 4, seat: 1, intents: [] }));
      const got = await forwarded;
      expect(got.seat).toBe(0);
      a.close();
      b.close();
    } finally {
      child.kill();
    }
  });
});
