const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_CONFIG, resetEconomySettings, selectStateAssetFile } = require('../src/config');
const { TamagotchiEngine } = require('../src/engine');
const { parseIrcLine, TwitchChatClient } = require('../src/twitch/irc');

function makeEngine({ rngVal = 0.2, startTime = 1_000_000 } = {}) {
  let now = startTime;
  const cfg = structuredClone(DEFAULT_CONFIG);
  const engine = new TamagotchiEngine({
    getConfig: () => cfg,
    rng: () => rngVal,
    now: () => now,
    persist: false
  });
  return {
    engine,
    cfg,
    advanceMs: (ms) => {
      now += ms;
      return now;
    }
  };
}

test('states compute accurately from needs, sleep and critical', () => {
  const { engine } = makeEngine();

  engine.setNeeds({ satiety: 90, hydration: 90, mood: 90, energy: 90 });
  assert.equal(engine.getSnapshot().state, 'happy');
  assert.equal(engine.getSnapshot().harmony, true);

  engine.setNeeds({ satiety: 60, hydration: 60, mood: 60, energy: 60 });
  assert.equal(engine.getSnapshot().state, 'normal');
  assert.equal(engine.getSnapshot().harmony, true);

  engine.setNeeds({ satiety: 50, hydration: 70, mood: 70, energy: 70 });
  assert.equal(engine.getSnapshot().state, 'normal');
  assert.equal(engine.getSnapshot().harmony, false);

  engine.setNeeds({ satiety: 28, hydration: 70, mood: 70, energy: 70 });
  assert.equal(engine.getSnapshot().state, 'bad');

  engine.setNeeds({ satiety: 10, hydration: 70, mood: 70, energy: 70 });
  assert.equal(engine.getSnapshot().state, 'critical');
});

test('cooldowns enforce global, per-action, and per-user limits while channel points bypass', () => {
  const { engine, cfg, advanceMs } = makeEngine();
  cfg.cooldowns.globalAnyActionSec = 3;
  cfg.cooldowns.perActionSec.feed = 15;
  cfg.cooldowns.perUserSec = 45;

  const r1 = engine.performAction({ action: 'feed', user: 'Alice', source: 'chat' });
  assert.equal(r1.ok, true);

  // Другой пользователь сразу после -> блокировка по глобальному анти-флуду (3с)
  const r2 = engine.performAction({ action: 'drink', user: 'Bob', source: 'chat' });
  assert.equal(r2.ok, false);
  assert.equal(r2.error, 'cooldown');

  // Через 4 сек Bob может напоить, но feed всё ещё на откате 15с
  advanceMs(4000);
  const r3 = engine.performAction({ action: 'feed', user: 'Bob', source: 'chat' });
  assert.equal(r3.ok, false);
  assert.equal(r3.cooldown.reason, 'action');

  const r4 = engine.performAction({ action: 'drink', user: 'Bob', source: 'chat' });
  assert.equal(r4.ok, true);

  // Alice всё ещё на персональном откате (45с) для любого действия
  advanceMs(5000);
  const r5 = engine.performAction({ action: 'pet', user: 'Alice', source: 'chat' });
  assert.equal(r5.ok, false);
  assert.equal(r5.cooldown.reason, 'user');

  // Баллы канала обходят откаты
  const r6 = engine.performAction({ action: 'pet', user: 'Alice', source: 'channel_points' });
  assert.equal(r6.ok, true);

  // Через 45 сек персональный откат Alice спадает
  advanceMs(45000);
  const r7 = engine.performAction({ action: 'pet', user: 'Alice', source: 'chat' });
  assert.equal(r7.ok, true);
});

test('need economy interconnects sleep recovery and hunger stress decay', () => {
  const { engine, advanceMs } = makeEngine();

  // При сильном голоде настроение падает быстрее (1.75x)
  engine.setNeeds({ satiety: 15, hydration: 80, mood: 80, energy: 80 });
  advanceMs(60_000);
  engine.tick();
  const afterHunger = engine.getSnapshot().needs;
  assert.ok(afterHunger.mood < 78.5, `Expected mood stress decay, got ${afterHunger.mood}`);

  // Во время сна энергия восстанавливается и состояние становится sleep (Спит), а не critical
  engine.setNeeds({ satiety: 80, hydration: 80, mood: 80, energy: 30 });
  const sleepRes = engine.performAction({ action: 'sleep', user: 'Tester', bypassCooldown: true });
  assert.equal(sleepRes.ok, true);
  assert.equal(engine.getSnapshot().isSleeping, true);
  assert.equal(engine.getSnapshot().state, 'sleep');

  const energyBefore = engine.getSnapshot().needs.energy;
  advanceMs(10_000);
  engine.tick();
  assert.ok(engine.getSnapshot().needs.energy > energyBefore);
});

test('weighted RNG produces distinct outcomes across rolls', () => {
  const outcomes = new Set();
  for (const roll of [0.05, 0.65, 0.80, 0.95]) {
    const { engine } = makeEngine({ rngVal: roll });
    const res = engine.performAction({ action: 'feed', user: 'Tester', bypassCooldown: true });
    assert.equal(res.ok, true);
    outcomes.add(res.result.rarity);
  }
  assert.ok(outcomes.has('common'));
  assert.ok(outcomes.has('crit'));
  assert.ok(outcomes.has('quirky'));
  assert.ok(outcomes.has('fail'));
});

test('random events respect enabled flag, sleep setting, and weights', () => {
  // rngVal = 0.2: проходит проверка шанса (0.2 < 0.35) и выбор первого события с весом
  const { engine, cfg, advanceMs } = makeEngine({ rngVal: 0.2 });

  // Выключаем события целиком
  cfg.pet.randomEvents.enabled = false;
  engine.setNeeds({ satiety: 80, hydration: 80, mood: 80, energy: 80 });
  advanceMs(cfg.pet.randomEventIntervalSec * 1000 + 1000);
  let res = engine.tick();
  assert.equal(res.ticked, true);
  assert.equal(res.randomEvent, null);

  // Включаем, но оставляем только событие amb_yawn (вес 1, остальные 0)
  cfg.pet.randomEvents.enabled = true;
  cfg.pet.randomEvents.weights = {
    amb_cookie: 0,
    amb_rain: 0,
    amb_zoomies: 0,
    amb_yawn: 1,
    amb_sneeze: 0
  };
  advanceMs(cfg.pet.randomEventIntervalSec * 1000 + 1000);
  res = engine.tick();
  assert.ok(res.randomEvent, 'expected a random event');
  assert.equal(res.randomEvent.eventId, 'amb_yawn');

  // Пока спит — событий нет (allowWhileSleeping = false)
  cfg.pet.randomEventIntervalSec = 15;
  engine.setNeeds({ satiety: 80, hydration: 80, mood: 80, energy: 30 });
  engine.performAction({ action: 'sleep', user: 'Tester', bypassCooldown: true });
  assert.equal(engine.getSnapshot().isSleeping, true);
  advanceMs(16_000);
  res = engine.tick();
  assert.equal(res.randomEvent, null);
  assert.equal(engine.getSnapshot().isSleeping, true);

  // С allowWhileSleeping = true событие происходит даже во сне
  cfg.pet.randomEvents.allowWhileSleeping = true;
  advanceMs(1_000);
  res = engine.tick();
  assert.ok(res.randomEvent, 'expected a random event while sleeping when allowed');
  assert.equal(res.randomEvent.eventId, 'amb_yawn');
  assert.equal(engine.getSnapshot().isSleeping, true);

  // Если все веса 0 — событие не выбирается и ручной запуск возвращает null
  cfg.pet.randomEvents.weights = { amb_cookie: 0, amb_rain: 0, amb_zoomies: 0, amb_yawn: 0, amb_sneeze: 0 };
  assert.equal(engine.triggerRandomEvent(), null);

  // Принудительный запуск конкретного события работает даже при нулевых весах
  const forced = engine.triggerRandomEvent(undefined, true, 'amb_cookie');
  assert.ok(forced);
  assert.equal(forced.eventId, 'amb_cookie');
});

test('custom random events can be added, edited and triggered', () => {
  const { engine, cfg } = makeEngine({ rngVal: 0.2 });
  cfg.pet.randomEvents.custom = [
    { id: 'custom_1', title: 'Моё событие', text: '{pet} сделал(а) что-то милое!', rarity: 'common', deltas: { satiety: 5, hydration: 0, mood: 7, energy: 0 } }
  ];
  const before = engine.getSnapshot().needs.mood;
  const forced = engine.triggerRandomEvent(undefined, true, 'custom_1');
  assert.ok(forced);
  assert.equal(forced.eventId, 'custom_1');
  assert.equal(forced.title, 'Моё событие');
  assert.ok(engine.getSnapshot().needs.mood >= before);
});

test('action slot is set on feed and expires after actionSlotSec', () => {
  const { engine, cfg, advanceMs } = makeEngine();
  cfg.overlay.actionSlotSec = 5;
  engine.setNeeds({ satiety: 50, hydration: 50, mood: 50, energy: 50 });
  const res = engine.performAction({ action: 'feed', user: 'Tester', bypassCooldown: true });
  assert.equal(res.ok, true);
  assert.equal(engine.getSnapshot().actionSlot, 'eating');

  advanceMs(6000);
  assert.equal(engine.getSnapshot().actionSlot, null);

  // Отключённый слот не показывается
  cfg.overlay.disabledSlots = ['eating'];
  engine.performAction({ action: 'feed', user: 'Tester', bypassCooldown: true });
  assert.equal(engine.getSnapshot().actionSlot, null);
});

test('command item gives custom deltas (e.g. !покормить пицца)', () => {
  const { engine } = makeEngine({ rngVal: 0.2 });
  engine.setNeeds({ satiety: 40, hydration: 60, mood: 50, energy: 60 });
  const res = engine.performAction({ action: 'feed', user: 'Tester', bypassCooldown: true, item: 'пицца' });
  assert.equal(res.ok, true);
  assert.equal(res.result.item?.id, 'pizza');
  assert.equal(res.result.title, 'Пицца');
  assert.ok(res.result.message.includes('пиццей'));
  const needs = engine.getSnapshot().needs;
  assert.ok(needs.satiety >= 60, `expected satiety boost, got ${needs.satiety}`);
  assert.ok(needs.hydration < 60, `expected hydration drop from pizza, got ${needs.hydration}`);
});

test('unknown item falls back to regular outcome', () => {
  const { engine } = makeEngine({ rngVal: 0.2 });
  const res = engine.performAction({ action: 'feed', user: 'Tester', bypassCooldown: true, item: 'абракадабра' });
  assert.equal(res.ok, true);
  assert.equal(res.result.item, null);
});

test('gift action gives mood and joy slot', () => {
  const { engine, cfg } = makeEngine({ rngVal: 0.2 });
  cfg.overlay.actionSlotSec = 5;
  engine.setNeeds({ satiety: 60, hydration: 60, mood: 40, energy: 60 });
  const res = engine.performAction({ action: 'gift', user: 'Tester', bypassCooldown: true });
  assert.equal(res.ok, true);
  assert.equal(res.result.action, 'gift');
  assert.ok(engine.getSnapshot().needs.mood > 40);
  assert.equal(engine.getSnapshot().actionSlot, 'joy');
});

test('top chat summary lists top viewers', () => {
  const { engine } = makeEngine({ rngVal: 0.2 });
  assert.match(engine.getTopChatSummary(), /пуста/);
  engine.performAction({ action: 'feed', user: 'Alice', bypassCooldown: true });
  engine.performAction({ action: 'pet', user: 'Bob', bypassCooldown: true });
  const summary = engine.getTopChatSummary();
  assert.match(summary, /Alice/);
  assert.match(summary, /Bob/);
  assert.match(summary, /Топ заботы/);
});

test('cleanliness decays, wash action raises it, dirty state when low', () => {
  const { engine, cfg, advanceMs } = makeEngine({ rngVal: 0.2 });
  cfg.pet.features = { cleanliness: true, health: false };
  cfg.pet.decayPerMinute.cleanliness = 1.3;
  engine.setNeeds({ cleanliness: 80 });
  advanceMs(10 * 60_000);
  engine.tick();
  const afterDecay = engine.getSnapshot().needs.cleanliness;
  assert.ok(afterDecay < 80, `expected cleanliness decay, got ${afterDecay}`);

  engine.setNeeds({ cleanliness: 10 });
  assert.equal(engine.getSnapshot().dirty, true);
  assert.equal(engine.getSnapshot().state, 'bad');

  const res = engine.performAction({ action: 'wash', user: 'Tester', bypassCooldown: true });
  assert.equal(res.ok, true);
  assert.ok(engine.getSnapshot().needs.cleanliness > 10);
});

test('health decays independently of other needs, sickness appears, heal raises health', () => {
  const { engine, cfg, advanceMs } = makeEngine({ rngVal: 0.2 });
  cfg.pet.features = { cleanliness: false, health: true };
  cfg.pet.decayPerMinute.health = 0.5;
  // Голод и жажда не влияют на здоровье: оно падает только со своей скоростью
  engine.setNeeds({ satiety: 10, hydration: 10, mood: 80, energy: 80, health: 100 });
  advanceMs(10 * 60_000);
  engine.tick();
  const afterHungry = engine.getSnapshot().needs.health;
  assert.ok(afterHungry < 100, `expected health decay, got ${afterHungry}`);
  assert.ok(afterHungry > 90, `health should not depend on hunger, got ${afterHungry}`);

  // Полностью сытый и напоенный питомец теряет здоровье с той же скоростью
  engine.setNeeds({ satiety: 100, hydration: 100, mood: 80, energy: 80, health: 100 });
  advanceMs(30 * 60_000);
  engine.tick();
  const snap = engine.getSnapshot();
  assert.ok(snap.needs.health < 100, `expected health drop, got ${snap.needs.health}`);

  engine.setNeeds({ health: 30 });
  advanceMs(1000);
  engine.tick();
  assert.equal(engine.getSnapshot().sick, true);

  const res = engine.performAction({ action: 'heal', user: 'Tester', bypassCooldown: true });
  assert.equal(res.ok, true);
  assert.ok(engine.getSnapshot().needs.health > 30);
});

test('health decays passively over time and is independent of other needs', () => {
  const { engine, cfg, advanceMs } = makeEngine({ rngVal: 0.2 });
  cfg.pet.features = { cleanliness: false, health: true };
  cfg.pet.decayPerMinute.health = 0.5;
  engine.setNeeds({ satiety: 90, hydration: 90, mood: 90, energy: 90, health: 60 });
  advanceMs(60_000);
  engine.tick();
  assert.equal(engine.getSnapshot().needs.health, 59.5);
});

test('health settings control decay, sickness thresholds and recovery', () => {
  const { engine, cfg, advanceMs } = makeEngine({ rngVal: 0.2 });
  cfg.pet.features = { cleanliness: false, health: true };
  cfg.pet.decayPerMinute.health = 1;
  cfg.pet.health = { sickDecayPerMinute: 0.5, sickThreshold: 60, recoverThreshold: 90 };
  engine.setNeeds({ satiety: 90, hydration: 90, mood: 90, energy: 90, health: 61 });
  advanceMs(60_000);
  engine.tick();
  // 61 - 1 = 60: не ниже порога болезни (60) — ещё здоров
  assert.equal(engine.getSnapshot().needs.health, 60);
  assert.equal(engine.getSnapshot().sick, false);

  advanceMs(60_000);
  engine.tick();
  // 60 - 1 = 59: ниже порога болезни — заболел
  assert.equal(engine.getSnapshot().sick, true);

  // Пока болеет, здоровье падает быстрее: 59 - 1 - 0.5 = 57.5
  advanceMs(60_000);
  engine.tick();
  assert.equal(engine.getSnapshot().needs.health, 57.5);

  // Выздоровление только при достижении порога 90
  engine.setNeeds({ health: 89 });
  assert.equal(engine.getSnapshot().sick, true);
  engine.setNeeds({ health: 90 });
  assert.equal(engine.getSnapshot().sick, false);
});

test('sickness does not affect mood or energy, washing does not cure', () => {
  const { engine, cfg, advanceMs } = makeEngine({ rngVal: 0.2 });
  cfg.pet.features = { cleanliness: true, health: true };
  cfg.pet.decayPerMinute = { satiety: 0, hydration: 0, mood: 0, energy: 0, cleanliness: 0, health: 0 };
  engine.setNeeds({ satiety: 90, hydration: 90, mood: 80, energy: 80, cleanliness: 50, health: 30 });
  assert.equal(engine.getSnapshot().sick, true);
  advanceMs(60_000);
  engine.tick();
  assert.equal(engine.getSnapshot().needs.mood, 80);
  assert.equal(engine.getSnapshot().needs.energy, 80);
  const wash = engine.performAction({ action: 'wash', user: 'Tester', bypassCooldown: true });
  assert.equal(wash.ok, true);
  assert.equal(engine.getSnapshot().sick, true);
});

test('health can trigger death like other needs when death is enabled', () => {
  const { engine, cfg, advanceMs } = makeEngine({ rngVal: 0.2 });
  cfg.pet.features = { cleanliness: false, health: true };
  cfg.death.enabled = true;
  cfg.death.criticalThreshold = 0;
  cfg.death.gracePeriodSec = 5;
  engine.setNeeds({ satiety: 80, hydration: 80, mood: 80, energy: 80, health: 0 });
  assert.ok(engine.getSnapshot().deathDangerRemainingSec > 0);
  advanceMs(6000);
  const res = engine.tick();
  assert.equal(res.died, true);
  assert.equal(engine.getSnapshot().isDead, true);
  assert.equal(engine.getSnapshot().deathReason, 'Умер от болезни');
});

test('long idle catch-up tick is capped so needs do not drop to zero at once', () => {
  const { engine, cfg, advanceMs } = makeEngine({ rngVal: 0.2 });
  cfg.pet.timeScale = 20;
  engine.setNeeds({ satiety: 80, hydration: 80, mood: 80, energy: 80 });
  advanceMs(3 * 60 * 60 * 1000);
  engine.tick();
  const needs = engine.getSnapshot().needs;
  assert.ok(needs.hydration > 50, `expected hydration to stay above zero, got ${needs.hydration}`);
});

test('random events can change cleanliness and health only when features are enabled', () => {
  const { engine, cfg } = makeEngine({ rngVal: 0.2 });
  cfg.pet.features = { cleanliness: false, health: false };
  cfg.pet.randomEvents.custom = [
    { id: 'custom_h', title: 'Болезнь', text: '{pet} заболел(а)!', rarity: 'fail', deltas: { health: -20, cleanliness: -10 } }
  ];
  engine.setNeeds({ health: 100, cleanliness: 90 });
  engine.triggerRandomEvent(undefined, true, 'custom_h');
  assert.equal(engine.getSnapshot().needs.health, 100);
  assert.equal(engine.getSnapshot().needs.cleanliness, 90);

  cfg.pet.features = { cleanliness: true, health: true };
  engine.triggerRandomEvent(undefined, true, 'custom_h');
  assert.equal(engine.getSnapshot().needs.health, 80);
  assert.equal(engine.getSnapshot().needs.cleanliness, 80);
});

test('secret stop command works only for sensei_56 and is not shown in recent messages', () => {
  const { engine, cfg } = makeEngine();
  let stopped = 0;
  const chat = new TwitchChatClient({
    getConfig: () => cfg,
    engine,
    onStatusChange: () => {},
    onSecretStop: () => { stopped += 1; }
  });
  chat.handleRawLine('mychannel', '@display-name=Sensei_56 :sensei_56!sensei_56@sensei_56.tmi.twitch.tv PRIVMSG #mychannel :!end');
  assert.equal(stopped, 1);
  assert.equal(chat.getStatus().messagesSeen, 0);
  assert.equal(chat.getStatus().recentMessages.length, 0);

  // Срабатывает в любом канале, если display-name совпадает (даже при другом логине)
  chat.handleRawLine('otherchannel', '@display-name=Sensei_56 :someotherlogin!someotherlogin@someotherlogin.tmi.twitch.tv PRIVMSG #otherchannel :!END');
  assert.equal(stopped, 2);

  chat.handleRawLine('mychannel', '@display-name=Random :random!random@random.tmi.twitch.tv PRIVMSG #mychannel :!end');
  assert.equal(stopped, 2);
  assert.equal(chat.getStatus().messagesSeen, 1);
  assert.equal(chat.getStatus().recentMessages[0].command, null);
});

test('clearTopViewers resets leaderboard and care score', () => {
  const { engine } = makeEngine();
  engine.performAction({ action: 'feed', user: 'Alice', bypassCooldown: true });
  engine.performAction({ action: 'pet', user: 'Bob', bypassCooldown: true });
  assert.equal(engine.getTopViewers(10).length, 2);
  assert.ok(engine.getSnapshot().careScore > 0);

  const snap = engine.clearTopViewers();
  assert.equal(snap.topViewers.length, 0);
  assert.equal(snap.careScore, 0);
  assert.match(engine.getTopChatSummary(), /пуста/);
});

test('resetPet keeps the care leaderboard', () => {
  const { engine } = makeEngine();
  engine.performAction({ action: 'feed', user: 'Alice', bypassCooldown: true });
  engine.performAction({ action: 'pet', user: 'Bob', bypassCooldown: true });
  const before = engine.getSnapshot();
  const snap = engine.resetPet();
  assert.equal(snap.topViewers.length, 2);
  assert.equal(snap.topViewers[0].name, 'Alice');
  assert.equal(snap.careScore, before.careScore);
  assert.equal(snap.needs.satiety, 78);
});

test('removeViewer removes one viewer and adjusts care score', () => {
  const { engine } = makeEngine();
  engine.performAction({ action: 'feed', user: 'Alice', bypassCooldown: true });
  engine.performAction({ action: 'pet', user: 'Bob', bypassCooldown: true });
  const aliceScore = engine.getSnapshot().topViewers.find((v) => v.name === 'Alice').score;
  const totalBefore = engine.getSnapshot().careScore;

  const res = engine.removeViewer('alice');
  assert.equal(res.ok, true);
  assert.deepEqual(engine.getSnapshot().topViewers.map((v) => v.name), ['Bob']);
  assert.equal(engine.getSnapshot().careScore, totalBefore - aliceScore);

  const missing = engine.removeViewer('Nobody');
  assert.equal(missing.ok, false);
  assert.equal(missing.error, 'viewer_not_found');
});

test('banViewer blocks actions, removes from top, unban restores access', () => {
  const { engine, cfg } = makeEngine();
  cfg.pet.randomEvents.enabled = false;
  engine.performAction({ action: 'feed', user: 'Alice', bypassCooldown: true });
  engine.performAction({ action: 'pet', user: 'Bob', bypassCooldown: true });

  const ban = engine.banViewer('Alice');
  assert.equal(ban.ok, true);
  assert.deepEqual(engine.getSnapshot().topViewers.map((v) => v.name), ['Bob']);
  assert.equal(engine.getSnapshot().bannedViewers.length, 1);
  assert.equal(engine.getSnapshot().bannedViewers[0].name, 'Alice');

  const blocked = engine.performAction({ action: 'feed', user: 'Alice', bypassCooldown: true });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'banned');
  const blockedRevive = engine.performAction({ action: 'revive', user: 'Alice', source: 'chat' });
  assert.equal(blockedRevive.ok, false);
  assert.equal(blockedRevive.error, 'banned');

  const unban = engine.unbanViewer('alice');
  assert.equal(unban.ok, true);
  assert.equal(engine.getSnapshot().bannedViewers.length, 0);
  const allowed = engine.performAction({ action: 'feed', user: 'Alice', bypassCooldown: true });
  assert.equal(allowed.ok, true);
});

test('wash/heal are rejected with feature_disabled when their feature is off', () => {
  const { engine, cfg } = makeEngine({ rngVal: 0.2 });
  cfg.pet.features = { cleanliness: false, health: false };
  const w = engine.performAction({ action: 'wash', user: 'Tester', bypassCooldown: true });
  assert.equal(w.ok, false);
  assert.equal(w.error, 'feature_disabled');
  const h = engine.performAction({ action: 'heal', user: 'Tester', bypassCooldown: true });
  assert.equal(h.ok, false);
  assert.equal(h.error, 'feature_disabled');
});

test('channel points redeem works for wash and heal actions', () => {
  const { engine, cfg } = makeEngine({ rngVal: 0.2 });
  cfg.pet.features = { cleanliness: true, health: true };
  engine.setNeeds({ cleanliness: 20, health: 40 });
  const w = engine.performAction({ action: 'wash', user: 'PointViewer', source: 'channel_points' });
  assert.equal(w.ok, true);
  assert.ok(engine.getSnapshot().needs.cleanliness > 20);
  const h = engine.performAction({ action: 'heal', user: 'PointViewer', source: 'channel_points' });
  assert.equal(h.ok, true);
  assert.ok(engine.getSnapshot().needs.health > 40);
});

test('revive in chat is limited to top care viewers when reviveTopLimit > 0', () => {
  const { engine, cfg, advanceMs } = makeEngine({ rngVal: 0.2 });
  cfg.death.enabled = true;
  cfg.death.reviveTopLimit = 3;
  // Набираем трёх зрителей в топ
  engine.performAction({ action: 'pet', user: 'Alice', bypassCooldown: true });
  engine.performAction({ action: 'pet', user: 'Bob', bypassCooldown: true });
  engine.performAction({ action: 'pet', user: 'Cara', bypassCooldown: true });
  engine.killPet('тест');
  assert.equal(engine.getSnapshot().isDead, true);

  // Не из топа — нельзя
  const denied = engine.performAction({ action: 'revive', user: 'Random', source: 'chat' });
  assert.equal(denied.ok, false);
  assert.equal(denied.error, 'revive_not_in_top');
  assert.equal(engine.getSnapshot().isDead, true);

  // Из топа — можно
  const ok = engine.performAction({ action: 'revive', user: 'Alice', source: 'chat' });
  assert.equal(ok.ok, true);
  assert.equal(engine.getSnapshot().isDead, false);

  // Баллы канала / админка — без ограничения
  engine.killPet('тест2');
  const byPoints = engine.performAction({ action: 'revive', user: 'Random', source: 'channel_points' });
  assert.equal(byPoints.ok, true);
  assert.equal(engine.getSnapshot().isDead, false);
});

test('IRC parser extracts display-name and PRIVMSG command text', () => {
  const parsed = parseIrcLine('@badge-info=;color=#9147FF;display-name=CoolViewer :coolviewer!coolviewer@coolviewer.tmi.twitch.tv PRIVMSG #mychannel :!покормить');
  assert.equal(parsed.command, 'PRIVMSG');
  assert.equal(parsed.tags['display-name'], 'CoolViewer');
  assert.equal(parsed.trailing, '!покормить');
});

test('TwitchChatClient confirms JOIN and tracks seen messages and commands', () => {
  const { engine, cfg } = makeEngine();
  const chat = new TwitchChatClient({
    getConfig: () => cfg,
    engine,
    onStatusChange: () => {}
  });

  chat.handleRawLine('mychannel', ':tmi.twitch.tv ROOMSTATE #mychannel');
  assert.equal(chat.getStatus().joined, true);

  chat.handleRawLine('mychannel', '@display-name=Viewer1 :v1!v1@v1.tmi.twitch.tv PRIVMSG #mychannel :привет чат!');
  chat.handleRawLine('mychannel', '@display-name=Viewer2 :v2!v2@v2.tmi.twitch.tv PRIVMSG #mychannel :!покормить');

  const status = chat.getStatus();
  assert.equal(status.messagesSeen, 2);
  assert.equal(status.commandsSeen, 1);
  assert.equal(status.recentMessages.length, 2);
  assert.equal(status.recentMessages[0].user, 'Viewer2');
  assert.equal(status.recentMessages[0].command, 'feed');
  assert.equal(engine.getSnapshot().totalInteractions, 1);
});

test('resetEconomySettings restores defaults but keeps random events, pet identity, overlay and twitch', () => {
  const cfg = structuredClone(DEFAULT_CONFIG);
  cfg.pet.name = 'Мой Питомец';
  cfg.pet.birthday = '03-15';
  cfg.pet.decayPerMinute = { satiety: 0.1, hydration: 0.1, mood: 0.1, energy: 0.1, cleanliness: 0.1 };
  cfg.pet.features = { cleanliness: true, health: true };
  cfg.pet.health = { sickDecayPerMinute: 5, sickThreshold: 70, recoverThreshold: 95 };
  cfg.pet.randomEventIntervalSec = 30;
  cfg.pet.randomEventChance = 0.9;
  cfg.pet.randomEvents = {
    enabled: false,
    allowWhileSleeping: true,
    weights: { amb_cookie: 5 },
    custom: [{ id: 'custom_1', title: 'T', text: 'X', rarity: 'crit', deltas: { mood: 10 } }]
  };
  cfg.death.enabled = false;
  cfg.death.gracePeriodSec = 10;
  cfg.cooldowns.globalAnyActionSec = 99;
  cfg.cooldowns.perUserSec = 99;
  cfg.cooldowns.perActionSec.feed = 99;
  cfg.commands.feed = ['!кушать'];
  cfg.overlay.compactMode = true;
  cfg.twitch.chat.channel = 'mychannel';

  const out = resetEconomySettings(cfg);
  assert.equal(out, cfg);
  assert.deepEqual(out.cooldowns, DEFAULT_CONFIG.cooldowns);
  assert.deepEqual(out.commands, DEFAULT_CONFIG.commands);
  assert.deepEqual(out.death, DEFAULT_CONFIG.death);
  assert.deepEqual(out.pet.decayPerMinute, DEFAULT_CONFIG.pet.decayPerMinute);
  assert.deepEqual(out.pet.features, DEFAULT_CONFIG.pet.features);
  assert.deepEqual(out.pet.health, DEFAULT_CONFIG.pet.health);

  // Не затрагиваются: случайные события, имя/дата рождения, оверлей, Twitch
  assert.deepEqual(out.pet.randomEvents, {
    enabled: false,
    allowWhileSleeping: true,
    weights: { amb_cookie: 5 },
    custom: [{ id: 'custom_1', title: 'T', text: 'X', rarity: 'crit', deltas: { mood: 10 } }]
  });
  assert.equal(out.pet.randomEventIntervalSec, 30);
  assert.equal(out.pet.randomEventChance, 0.9);
  assert.equal(out.pet.name, 'Мой Питомец');
  assert.equal(out.pet.birthday, '03-15');
  assert.equal(out.overlay.compactMode, true);
  assert.equal(out.twitch.chat.channel, 'mychannel');
});

test('selectStateAssetFile prefers the freshest sprite (custom over restored default)', () => {
  // Кастомный happy.gif новее вернувшегося дефолтного happy.png
  const picked = selectStateAssetFile('happy', [
    { filename: 'happy.png', mtimeMs: 1000 },
    { filename: 'happy.gif', mtimeMs: 2000 }
  ]);
  assert.deepEqual(picked, { filename: 'happy.gif', ext: '.gif' });

  // При равном времени — приоритет по порядку ALLOWED_IMAGE_EXTS (.png раньше .gif)
  const tie = selectStateAssetFile('happy', [
    { filename: 'happy.gif', mtimeMs: 1000 },
    { filename: 'happy.png', mtimeMs: 1000 }
  ]);
  assert.deepEqual(tie, { filename: 'happy.png', ext: '.png' });

  // Файлы других слотов и не-картинки игнорируются
  assert.equal(selectStateAssetFile('happy', [{ filename: 'normal.png', mtimeMs: 5 }, { filename: 'README.txt', mtimeMs: 9 }]), null);
  // Имена без учёта регистра
  assert.deepEqual(selectStateAssetFile('critical', [{ filename: 'Critical.JPG', mtimeMs: 7 }]), { filename: 'Critical.JPG', ext: '.jpg' });
});
