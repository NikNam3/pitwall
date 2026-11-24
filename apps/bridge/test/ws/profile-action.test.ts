// Race model Plan 1, Task F1 (C62a, C62c, C73): the profile uiActions cross the wire and the server answers each
// `notYet` until race-model Task M4 routes them to the profile store; none reaches the UI state, and the UI state itself
// rejects one as not its own.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { carId, type FeedId } from '@pitwall/domain';
import type { FeedInfo, ProfileAction, ServerMessage } from '@pitwall/contracts';
import { TopicHub } from '../../src/hub/topic-hub.ts';
import { createLogger } from '../../src/log.ts';
import { UiState } from '../../src/ui-state/ui-state.ts';
import { WsServer } from '../../src/ws/server.ts';

const cleanup: Array<() => unknown> = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });
const feeds = (): FeedInfo[] => [];

/** A real UiState on a temp dir behind a real WsServer, as `serve.ts` wires them. */
async function start() {
  const hub = new TopicHub({ now: () => performance.now() });
  const uiState = UiState.open(join(mkdtempSync(join(tmpdir(), 'ws-profiles-')), 'ui'), hub, createLogger({ level: 'silent' }));
  cleanup.push(() => uiState.close());
  const uiApply = vi.spyOn(uiState, 'apply');
  const server = await WsServer.start({ port: 0, hub, feeds, uiState });
  cleanup.push(() => server.close());
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}`);
  const got: ServerMessage[] = [];
  ws.on('message', (d) => got.push(JSON.parse(String(d)) as ServerMessage));
  await new Promise((r) => ws.once('open', r));
  cleanup.push(() => ws.terminate());
  const send = (id: string, action: unknown) => ws.send(JSON.stringify({ type: 'uiAction', id, action }));
  const answer = (id: string) => vi.waitFor(() => {
    const message = got.find((m) => m.type === 'actionResult' && m.id === id);
    if (message === undefined) throw new Error(`no answer to ${id}`);
    return message;
  });
  return { uiState, uiApply, send, answer };
}

const session = { sessionUid: '4011121896695002375', weekendId: '548397152' };
const ACTIONS: ProfileAction[] = [
  { kind: 'profiles.person.create', name: 'DR' },
  { kind: 'profiles.override.set', profile: 'track:10', key: 'pit-stop.lossMs', value: 21_000, note: 'measured' },
  { kind: 'profiles.override.clear', profile: 'track:10', key: 'pit-stop.lossMs' },
  { kind: 'profiles.exclude', profile: 'driver:person:dr', session },
  { kind: 'profiles.include', profile: 'driver:person:dr', session },
  { kind: 'profiles.learn.preview', sessions: [session], hyper: { halfLifeAiDays: 365, halfLifeHumanDays: 90, nu: 4 } },
  { kind: 'profiles.learn.save', preview: 'abc' },
  { kind: 'profiles.association.set', feedId: 'f1' as FeedId, role: { kind: 'humanDriver', car: carId(0) }, profile: 'driver:person:dr' },
  { kind: 'profiles.association.correct', session, role: { kind: 'track' }, profile: 'track:10' },
];

describe('profile uiActions over the WebSocket', () => {
  it.each(ACTIONS)('answers $kind with notYet and never hands it to the UI state', async (action) => {
    const { uiApply, send, answer } = await start();
    send('p1', action);
    expect(await answer('p1')).toEqual({ type: 'actionResult', id: 'p1', ok: false, reason: 'notYet' });
    expect(uiApply).not.toHaveBeenCalled();
  });

  it.each(ACTIONS)('the UI state rejects $kind as not its own', async (action) => {
    const { uiState } = await start();
    expect(uiState.apply(action)).toEqual({ ok: false, reason: 'invalid' });
  });
});
