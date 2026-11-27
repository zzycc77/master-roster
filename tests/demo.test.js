import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/store.js';
import { createMember, createRoster } from '../src/schema.js';
import {
  demoHealFailureText,
  ensureDemoRosterForCheck,
  healEmptyDemoRoster,
} from '../src/modules/roster/demo.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

function demoRosterWithMembers() {
  const demo = createRoster({ name: '演示名册', origin: 'demo' });
  demo.members = Array.from({ length: 45 }, (_, index) => createMember({ name: `同学${index + 1}` }));
  return demo;
}

test('载入演示接龙：没有任何样例名册时新建 45 人样例并切过去', () => {
  const store = createStore({ storage: memoryStorage() });
  const result = ensureDemoRosterForCheck(store);

  assert.equal(result.ok, true);
  assert.equal(result.created, true);
  assert.equal(result.roster.members.length, 45);
  const state = store.getState();
  assert.equal(state.rosters.length, 1);
  assert.equal(state.rosters[0].origin, 'demo');
  assert.equal(state.settings.activeRosterId, state.rosters[0].id);
});

test('载入演示接龙：连点两次不会造出第二份样例名册', () => {
  const store = createStore({ storage: memoryStorage() });
  ensureDemoRosterForCheck(store);
  const again = ensureDemoRosterForCheck(store);

  assert.equal(again.ok, true);
  assert.equal(again.created, false);
  assert.equal(again.switched, false);
  assert.equal(store.getState().rosters.length, 1);
});

test('载入演示接龙：当前是 0 人普通名册时新建样例，普通名册保留', () => {
  const store = createStore({ storage: memoryStorage() });
  const mine = createRoster({ name: '我的班' });
  store.commitAndFlush((state) => {
    state.rosters.push(mine);
    state.settings.activeRosterId = mine.id;
  });

  const result = ensureDemoRosterForCheck(store);

  assert.equal(result.ok, true);
  assert.equal(result.created, true);
  const state = store.getState();
  assert.equal(state.rosters.length, 2);
  assert.equal(state.rosters.find((item) => item.id === mine.id).members.length, 0);
  assert.equal(state.settings.activeRosterId, result.roster.id);
});

test('载入演示接龙：已有完整样例时切过去，不再新建', () => {
  const store = createStore({ storage: memoryStorage() });
  const demo = demoRosterWithMembers();
  const mine = createRoster({ name: '我的班' });
  store.commitAndFlush((state) => {
    state.rosters.push(demo, mine);
    state.settings.activeRosterId = mine.id;
  });

  const result = ensureDemoRosterForCheck(store);

  assert.equal(result.ok, true);
  assert.equal(result.created, false);
  assert.equal(result.switched, true);
  assert.equal(store.getState().rosters.length, 2);
  assert.equal(store.getState().settings.activeRosterId, demo.id);
});

test('载入演示接龙：只剩 0 人样例时就地补种，不再新建', () => {
  const store = createStore({ storage: memoryStorage() });
  const demo = createRoster({ name: '演示名册', origin: 'demo' });
  const mine = createRoster({ name: '我的班' });
  store.commitAndFlush((state) => {
    state.rosters.push(demo, mine);
    state.settings.activeRosterId = mine.id;
  });

  const result = ensureDemoRosterForCheck(store);

  assert.equal(result.ok, true);
  assert.equal(result.created, false);
  assert.equal(result.switched, true);
  assert.equal(result.roster.members.length, 45);
  assert.equal(store.getState().rosters.length, 2);
});

test('核对前自愈：空的非样例名册拒绝补种并说明原因，空样例就地补种', () => {
  const store = createStore({ storage: memoryStorage() });

  assert.deepEqual(healEmptyDemoRoster(store, null), { roster: null, ok: true, reason: null });

  const mine = createRoster({ name: '我的班' });
  store.commitAndFlush((state) => {
    state.rosters.push(mine);
    state.settings.activeRosterId = mine.id;
  });
  const notDemo = healEmptyDemoRoster(store, mine);
  assert.equal(notDemo.ok, false);
  assert.equal(notDemo.reason, 'not-demo');
  assert.equal(mine.members.length, 0, '非样例名册不被补种');
  assert.match(demoHealFailureText(notDemo.reason), /不是样例名册/);

  const demo = createRoster({ name: '演示名册', origin: 'demo' });
  store.commitAndFlush((state) => {
    state.rosters.push(demo);
  });
  const healed = healEmptyDemoRoster(store, demo);
  assert.equal(healed.ok, true);
  assert.equal(healed.roster.members.length, 45);
});
