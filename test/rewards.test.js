const test = require('node:test');
const assert = require('node:assert/strict');
const { inspectRewards, syncRewards, REWARD_PRESETS } = require('../src/twitch/rewards');
const { TwitchChatClient } = require('../src/twitch/irc');

function makeConfig(overrides = {}) {
  return {
    twitch: {
      channelPoints: {
        clientId: 'client123',
        oauthToken: 'token123',
        rewardMap: {
          'Покормить питомца': 'feed',
          'Погладить питомца': 'pet'
        },
        rewardCosts: { 'Покормить питомца': 250 },
        ...overrides
      }
    }
  };
}

function mockFetch({ channelRewards = [] } = {}) {
  const calls = [];
  const original = global.fetch;
  global.fetch = async (url, options = {}) => {
    const method = options.method || 'GET';
    calls.push({ url: String(url), method, body: options.body ? JSON.parse(options.body) : null });
    if (String(url).includes('/oauth2/validate')) {
      return {
        ok: true,
        json: async () => ({
          user_id: '1',
          client_id: 'client123',
          login: 'tester',
          scopes: ['channel:read:redemptions', 'channel:manage:redemptions']
        })
      };
    }
    if (String(url).includes('/channel_points/custom_rewards') && method === 'GET') {
      const onlyManageable = String(url).includes('only_manageable_rewards=true');
      const data = onlyManageable ? channelRewards : channelRewards;
      return { ok: true, text: async () => JSON.stringify({ data }) };
    }
    return { ok: true, text: async () => JSON.stringify({ data: [] }) };
  };
  return { calls, restore: () => { global.fetch = original; } };
}

test('reward costs: custom cost is used, missing cost falls back to preset', async () => {
  const mock = mockFetch();
  try {
    const snap = await inspectRewards(makeConfig());
    const feed = snap.items.find((i) => i.action === 'feed');
    const pet = snap.items.find((i) => i.action === 'pet');
    assert.equal(feed.cost, 250);
    assert.equal(pet.cost, REWARD_PRESETS.pet.cost);
  } finally {
    mock.restore();
  }
});

test('syncRewards patches changed cost on existing manageable reward', async () => {
  const mock = mockFetch({
    channelRewards: [
      { id: 'r1', title: 'Покормить питомца', cost: 100 },
      { id: 'r2', title: 'Погладить питомца', cost: REWARD_PRESETS.pet.cost }
    ]
  });
  try {
    const res = await syncRewards(makeConfig(), {});
    assert.equal(res.action, 'update');
    assert.equal(res.ok, true);
    const patch = mock.calls.find((c) => c.method === 'PATCH');
    assert.ok(patch, 'expected PATCH call');
    assert.equal(patch.body.cost, 250);
    assert.ok(patch.url.includes('id=r1'));
  } finally {
    mock.restore();
  }
});

test('customRewards are merged into desired rewards with custom cost', async () => {
  const mock = mockFetch();
  try {
    const cfg = makeConfig();
    cfg.twitch.channelPoints.customRewards = [{ title: 'Обнять питомца', action: 'pet', cost: 333 }];
    cfg.twitch.channelPoints.rewardCosts['Обнять питомца'] = 333;
    const snap = await inspectRewards(cfg);
    const extra = snap.items.find((i) => i.title === 'Обнять питомца');
    assert.ok(extra, 'custom reward should be present');
    assert.equal(extra.action, 'pet');
    assert.equal(extra.cost, 333);
  } finally {
    mock.restore();
  }
});

test('disabledRewards are excluded from desired rewards', async () => {
  const mock = mockFetch();
  try {
    const cfg = makeConfig();
    cfg.twitch.channelPoints.disabledRewards = ['Покормить питомца'];
    const snap = await inspectRewards(cfg);
    assert.equal(snap.items.find((i) => i.action === 'feed'), undefined);
    assert.ok(snap.items.find((i) => i.action === 'pet'));
  } finally {
    mock.restore();
  }
});

test('chat client replyInChannel sends message only when connected and authenticated', () => {
  const sent = [];
  const cfg = {
    twitch: { chat: { enabled: true, channel: 'mychannel', replyInChat: true, botUsername: 'bot' } }
  };
  const chat = new TwitchChatClient({ getConfig: () => cfg, engine: {}, onStatusChange: () => {} });
  chat.ws = { readyState: 1, send: (m) => sent.push(m) };
  chat.status = { ...chat.status, authenticated: true, channel: 'mychannel' };
  const res = chat.replyInChannel('🎁 Зритель покормил питомца');
  assert.equal(res.sent, true);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].startsWith('PRIVMSG #mychannel :🎁'));

  chat.status = { ...chat.status, authenticated: false };
  const res2 = chat.replyInChannel('ещё');
  assert.equal(res2.sent, false);
  assert.equal(sent.length, 1);
});