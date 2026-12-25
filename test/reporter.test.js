const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDataUrl, buildReportText } = require('../src/reporter');
const logger = require('../src/logger');

test('parseDataUrl accepts images and rejects other data', () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const parsed = parseDataUrl(png);
  assert.ok(parsed);
  assert.equal(parsed.ext, 'png');
  assert.ok(parsed.buffer.length > 0);
  assert.equal(parseDataUrl('data:text/plain;base64,aGVsbG8='), null);
  assert.equal(parseDataUrl('not a data url'), null);
});

test('report text includes economy summary and hides twitch tokens', () => {
  const cfg = {
    pet: {
      timeScale: 20,
      paused: false,
      tickIntervalMs: 5000,
      decayPerMinute: { satiety: 0.4, hydration: 0.9, mood: 0.4, energy: 0.4, cleanliness: 0.4 },
      features: { cleanliness: true, health: true },
      randomEvents: { enabled: false, allowWhileSleeping: false },
      randomEventIntervalSec: 120,
      randomEventChance: 0.35
    },
    death: { enabled: true, criticalThreshold: 0, gracePeriodSec: 90, autoReviveSec: 0, reviveTopLimit: 3, reviveNeedsPercent: 55 },
    twitch: {
      chat: { channel: 'sensei_56', oauthToken: 'secret-chat-token' },
      channelPoints: { oauthToken: 'secret-points-token' }
    }
  };
  const text = buildReportText({
    message: 'Всё упало в ноль',
    contact: 'tester@example.com',
    config: cfg,
    snapshot: { petName: 'Пиксель', state: 'critical', needs: { health: 0 }, sick: true, isDead: false },
    appInfo: { version: '1.5.0', isElectron: true, platform: 'win32' },
    twitch: { chat: { enabled: true, connected: true, joined: true, channel: 'sensei_56', lastError: null }, eventSub: {} }
  });
  assert.match(text, /Всё упало в ноль/);
  assert.match(text, /"timeScale": 20/);
  assert.match(text, /tester@example\.com/);
  assert.ok(!text.includes('secret-chat-token'));
  assert.ok(!text.includes('secret-points-token'));
  assert.match(text, /"oauthToken": "\[redacted\]"/);
});

test('sanitizeConfig redacts secret fields recursively', () => {
  const sanitized = logger.sanitizeConfig({ a: { oauthToken: 'x', secret: 'y', keep: 1 }, arr: [{ token: 'z' }] });
  assert.equal(sanitized.a.oauthToken, '[redacted]');
  assert.equal(sanitized.a.secret, '[redacted]');
  assert.equal(sanitized.a.keep, 1);
  assert.equal(sanitized.arr[0].token, '[redacted]');
});