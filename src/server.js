const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { exec } = require('node:child_process');
const {
  ROOT_DIR,
  ASSETS_STATES_DIR,
  STATE_KEYS,
  BASE_STATE_KEYS,
  ALLOWED_IMAGE_EXTS,
  deepMerge,
  loadConfig,
  saveConfig,
  resetEconomySettings,
  scanStateAssets
} = require('./config');
const { TamagotchiEngine, ACTION_META, STATE_META, RANDOM_AMBIENT_EVENTS } = require('./engine');
const { TwitchChatClient } = require('./twitch/irc');
const { TwitchEventSubClient } = require('./twitch/eventsub');
const { inspectRewards, syncRewards, cleanToken } = require('./twitch/rewards');
const { startDeviceFlow, pollDeviceToken, REWARDS_SCOPES } = require('./twitch/oauth');
const { readPackageInfo, checkForUpdates, downloadUpdate } = require('./updater');
const logger = require('./logger');
const { sendReport } = require('./reporter');

// Секретная команда владельца канала: тихо завершает приложение (нигде не отображается)
const OWNER_LOGIN = 'sensei_56';
const SECRET_STOP_COMMAND = '!end';
logger.installErrorHandlers();

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, baseDir, relPath) {
  const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(baseDir, safePath);
  if (!fullPath.startsWith(baseDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(fullPath).pipe(res);
}

function createApp(options = {}) {
  let config = loadConfig();
  const getConfig = () => config;
  const sseClients = new Set();
  const onInstallUpdate = typeof options.onInstallUpdate === 'function' ? options.onInstallUpdate : null;
  const pkgInfo = readPackageInfo();

  const engine = new TamagotchiEngine({
    getConfig,
    onLog: (level, category, message, data) => logger.log(level, category, message, data)
  });
  logger.info('app.start', 'Создание приложения', {
    version: pkgInfo.version,
    electron: Boolean(process.versions.electron),
    platform: process.platform,
    dataDir: require('./config').DATA_DIR,
    logsDir: logger.LOGS_DIR
  });
  logger.info('config.economy', 'Настройки экономики при старте', logger.economySummary(config));

  let chatClient;
  let eventSubClient;
  let rewardAuthSession = null;

  function buildPayload(eventType = 'sync', eventData = null) {
    return {
      eventType,
      eventData,
      snapshot: engine.getSnapshot(),
      config,
      assets: scanStateAssets(),
      twitch: {
        chat: chatClient ? chatClient.getStatus() : {},
        eventSub: eventSubClient ? eventSubClient.getStatus() : {}
      },
      actionMeta: ACTION_META,
      stateMeta: STATE_META,
      app: {
        version: pkgInfo.version,
        isElectron: Boolean(process.versions.electron),
        platform: process.platform
      },
      randomEventsCatalog: RANDOM_AMBIENT_EVENTS.map((e) => ({
        id: e.id,
        rarity: e.rarity,
        title: e.title,
        text: e.text,
        deltas: e.deltas
      }))
    };
  }

  function broadcast(eventType = 'sync', eventData = null) {
    if (sseClients.size === 0) return;
    const data = `data: ${JSON.stringify(buildPayload(eventType, eventData))}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(data);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  let onSecretStop = typeof options.onSecretStop === 'function' ? options.onSecretStop : null;
  chatClient = new TwitchChatClient({
    getConfig,
    engine,
    onStatusChange: () => broadcast('twitch_status'),
    onSecretStop: () => {
      logger.warn('secret.stop', 'Получена служебная команда завершения от владельца канала');
      try {
        if (onSecretStop) onSecretStop();
      } catch {}
    }
  });

  eventSubClient = new TwitchEventSubClient({
    getConfig,
    engine,
    onStatusChange: () => broadcast('twitch_status'),
    onRedeemResult: ({ rewardTitle, user, result }) => {
      try {
        if (!result) return;
        const cp = config.twitch?.channelPoints || {};
        if (cp.replyInChat === false) return;
        if (result.ok && result.result) {
          chatClient.replyInChannel(`${result.result.emoji || '🎁'} ${result.result.message}`);
        } else if (result.error === 'cooldown' || result.error === 'pet_dead' || result.error === 'feature_disabled' || result.error === 'revive_not_in_top' || result.error === 'banned') {
          chatClient.replyInChannel(`🎁 ${user}: ${result.message}`);
        }
      } catch {}
    }
  });

  engine.onChange(({ type, payload }) => {
    broadcast(type, payload);
  });

  function resolveChatText(text) {
    const firstWord = String(text || '').trim().split(/\s+/)[0].toLowerCase();
    if (!firstWord.startsWith('!')) return null;
    for (const [key, aliases] of Object.entries(config.commands || {})) {
      if (Array.isArray(aliases) && aliases.some((a) => String(a).toLowerCase() === firstWord)) {
        return key;
      }
    }
    return null;
  }

  function extractChatItem(text) {
    const parts = String(text || '').trim().split(/\s+/).slice(1);
    if (!parts.length) return null;
    return parts.join(' ').replace(/^@/, '').trim() || null;
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;

    // Безопасность: сервер локальный, поэтому CORS и Host ограничены localhost/127.0.0.1.
    // Исключение — /api/webhook/redeem: его вызывают внешние инструменты (Streamer.bot/SAMMI), для него CORS остаётся открытым.
    const isWebhook = pathname === '/api/webhook/redeem';
    const origin = req.headers.origin || '';
    const hostHeader = String(req.headers.host || '').toLowerCase();
    const isLocalOrigin = !origin || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin);
    const isLocalHost = !hostHeader || /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(hostHeader);

    if (!isLocalHost) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'forbidden_host', message: 'Доступ разрешён только с локального компьютера (localhost)' }));
      return;
    }
    if (!isLocalOrigin && !isWebhook) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'forbidden_origin', message: 'Запросы с внешних сайтов запрещены' }));
      return;
    }
    if (isWebhook) {
      res.setHeader('Access-Control-Allow-Origin', '*');
    } else if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // SSE поток обновлений
    if (req.method === 'GET' && pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive'
      });
      res.write(`data: ${JSON.stringify(buildPayload('init'))}\n\n`);
      sseClients.add(res);
      const keepAlive = setInterval(() => {
        try { res.write(': ping\n\n'); } catch {}
      }, 20000);
      req.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(res);
      });
      return;
    }

    // Страницы
    if (req.method === 'GET' && (pathname === '/' || pathname === '/dashboard')) {
      serveStaticFile(res, PUBLIC_DIR, 'dashboard.html');
      return;
    }
    if (req.method === 'GET' && pathname === '/overlay') {
      serveStaticFile(res, PUBLIC_DIR, 'overlay.html');
      return;
    }

    // Статика public и загруженные спрайты assets/states
    if (req.method === 'GET' && pathname.startsWith('/public/')) {
      serveStaticFile(res, PUBLIC_DIR, pathname.slice('/public/'.length));
      return;
    }
    if (req.method === 'GET' && pathname.startsWith('/assets/states/')) {
      serveStaticFile(res, ASSETS_STATES_DIR, pathname.slice('/assets/states/'.length));
      return;
    }

    // API: текущее состояние
    if (req.method === 'GET' && pathname === '/api/state') {
      sendJson(res, 200, buildPayload('api_state'));
      return;
    }

    // API: информация о логах (путь и размер)
    if (req.method === 'GET' && pathname === '/api/logs') {
      sendJson(res, 200, { ok: true, ...logger.getLogsInfo() });
      return;
    }

    // API: отправка баг-репорта с логами и скриншотами
    if (req.method === 'POST' && pathname === '/api/report') {
      try {
        const body = await readJsonBody(req, 40 * 1024 * 1024);
        const message = String(body.message || '').trim();
        if (!message) {
          sendJson(res, 400, { ok: false, error: 'empty_message', message: 'Опишите проблему — поле «Что случилось» обязательно.' });
          return;
        }
        const result = await sendReport({
          message: message.slice(0, 4000),
          contact: String(body.contact || '').trim().slice(0, 200),
          includeLogs: body.includeLogs !== false,
          screenshots: Array.isArray(body.screenshots) ? body.screenshots : [],
          config,
          snapshot: engine.getSnapshot(),
          appInfo: {
            version: pkgInfo.version,
            isElectron: Boolean(process.versions.electron),
            platform: process.platform
          },
          twitch: {
            chat: chatClient ? chatClient.getStatus() : {},
            eventSub: eventSubClient ? eventSubClient.getStatus() : {}
          }
        });
        sendJson(res, result.ok ? 200 : 200, result);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message, message: `Ошибка отправки: ${err.message}` });
      }
      return;
    }

    // API: информация о версии и проверка обновлений с GitHub Releases
    if (req.method === 'GET' && pathname === '/api/update/check') {
      try {
        const info = await checkForUpdates();
        sendJson(res, 200, info);
      } catch (err) {
        sendJson(res, 200, { ok: false, error: err.message, currentVersion: pkgInfo.version, updateAvailable: false });
      }
      return;
    }

    // API: скачать установщик обновления и (в Electron) запустить его
    if (req.method === 'POST' && pathname === '/api/update/download') {
      try {
        const body = await readJsonBody(req);
        let assetUrl = String(body.assetUrl || '').trim();
        let assetName = String(body.assetName || '').trim();
        if (!assetUrl) {
          const info = await checkForUpdates();
          if (!info.ok || !info.updateAvailable || !info.asset) {
            sendJson(res, 200, { ok: false, message: info.message || info.error || 'Обновление не требуется или не найдено' });
            return;
          }
          assetUrl = info.asset.url;
          assetName = info.asset.name;
        }
        const file = await downloadUpdate(assetUrl, assetName);
        let launched = false;
        if (onInstallUpdate) {
          try {
            launched = Boolean(await onInstallUpdate(file.path));
          } catch (err) {
            sendJson(res, 200, { ok: true, file, launched: false, message: `Обновление скачано: ${file.path}. Не удалось запустить установщик: ${err.message}` });
            return;
          }
        }
        sendJson(res, 200, {
          ok: true,
          file,
          launched,
          message: launched
            ? `Установщик ${file.name} скачан и запущен. Приложение закроется для установки.`
            : `Установщик ${file.name} скачан: ${file.path}. Запусти его вручную.`
        });
      } catch (err) {
        sendJson(res, 200, { ok: false, message: err.message });
      }
      return;
    }

    // API: выполнить действие или симулировать команду чата
    if (req.method === 'POST' && pathname === '/api/action') {
      try {
        const body = await readJsonBody(req);
        const user = body.user || 'Тестер';
        const source = body.source || 'dashboard';
        const bypassCooldown = Boolean(body.bypassCooldown);

        if (body.chatText) {
          const cmd = resolveChatText(body.chatText);
          if (!cmd) {
            sendJson(res, 200, {
              ok: false,
              error: 'unknown_command',
              message: `Команда не распознана: ${body.chatText}`
            });
            return;
          }
          if (cmd === 'status') {
            sendJson(res, 200, {
              ok: true,
              statusReply: engine.getStatusChatSummary(),
              snapshot: engine.getSnapshot()
            });
            return;
          }
          if (cmd === 'top') {
            sendJson(res, 200, {
              ok: true,
              statusReply: engine.getTopChatSummary(),
              snapshot: engine.getSnapshot()
            });
            return;
          }
          const result = engine.performAction({ action: cmd, user, source, bypassCooldown, item: extractChatItem(body.chatText) });
          sendJson(res, 200, result);
          return;
        }

        const result = engine.performAction({
          action: body.action,
          user,
          source,
          bypassCooldown
        });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    // API: Webhook для Channel Points (Streamer.bot, SAMMI, тесты)
    if (req.method === 'POST' && pathname === '/api/webhook/redeem') {
      try {
        const body = await readJsonBody(req);
        const secret = (config.twitch.webhook && config.twitch.webhook.secret) || '';
        if (secret && body.secret !== secret && req.headers['x-webhook-secret'] !== secret) {
          sendJson(res, 403, { ok: false, error: 'forbidden', message: 'Неверный секрет вебхука' });
          return;
        }
        const result = eventSubClient.handleRedemption({
          rewardTitle: body.rewardTitle || body.reward || '',
          action: body.action,
          user: body.user || body.userName || 'Зритель'
        });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    // API: админ / тест-панель (ползунки, скорость времени, рандом-событие, сброс)
    if (req.method === 'POST' && pathname === '/api/admin') {
      try {
        const body = await readJsonBody(req);
        switch (body.op) {
          case 'setNeeds': {
            const snapshot = engine.setNeeds(body.needs || {});
            sendJson(res, 200, { ok: true, snapshot });
            break;
          }
          case 'timeScale': {
            const scale = Math.max(0.1, Math.min(50, Number(body.value) || 1));
            config.pet.timeScale = scale;
            saveConfig(config);
            broadcast('config_update');
            sendJson(res, 200, { ok: true, snapshot: engine.getSnapshot(), config });
            break;
          }
          case 'paused': {
            config.pet.paused = Boolean(body.value);
            saveConfig(config);
            broadcast('config_update');
            sendJson(res, 200, { ok: true, snapshot: engine.getSnapshot(), config });
            break;
          }
          case 'wakeUp': {
            sendJson(res, 200, { ok: true, snapshot: engine.wakeUp() });
            break;
          }
          case 'resetCooldowns': {
            sendJson(res, 200, { ok: true, snapshot: engine.resetCooldowns() });
            break;
          }
          case 'clearTop': {
            sendJson(res, 200, { ok: true, snapshot: engine.clearTopViewers() });
            break;
          }
          case 'removeViewer': {
            sendJson(res, 200, engine.removeViewer(body.user));
            break;
          }
          case 'banViewer': {
            sendJson(res, 200, engine.banViewer(body.user));
            break;
          }
          case 'unbanViewer': {
            sendJson(res, 200, engine.unbanViewer(body.user));
            break;
          }
          case 'randomEvent': {
            const event = engine.triggerRandomEvent(undefined, true, body.eventId || null);
            sendJson(res, 200, { ok: true, event, snapshot: engine.getSnapshot() });
            break;
          }
          case 'resetPet': {
            sendJson(res, 200, { ok: true, snapshot: engine.resetPet() });
            break;
          }
          case 'killPet': {
            sendJson(res, 200, { ok: true, snapshot: engine.killPet(body.reason) });
            break;
          }
          case 'revive': {
            sendJson(res, 200, engine.revive({ user: body.user || 'Стример', source: 'dashboard' }));
            break;
          }
          case 'resetEconomy': {
            resetEconomySettings(config);
            saveConfig(config);
            logger.info('config.reset_economy', 'Настройки экономики сброшены к значениям по умолчанию', logger.economySummary(config));
            broadcast('config_update');
            sendJson(res, 200, { ok: true, snapshot: engine.getSnapshot(), config, payload: buildPayload('config_update') });
            break;
          }
          default:
            sendJson(res, 400, { ok: false, error: 'unknown_op' });
        }
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    // API: обновление конфига
    if (req.method === 'POST' && pathname === '/api/config') {
      try {
        const body = await readJsonBody(req);
        // Нормализация настроек здоровья
        if (body.pet?.decayPerMinute && body.pet.decayPerMinute.health !== undefined) {
          body.pet.decayPerMinute.health = Math.max(0, Math.min(20, Number(body.pet.decayPerMinute.health) || 0));
        }
        if (body.pet?.health && typeof body.pet.health === 'object') {
          const sickDecay = Number(body.pet.health.sickDecayPerMinute);
          const sickThreshold = Number(body.pet.health.sickThreshold);
          const recoverThreshold = Number(body.pet.health.recoverThreshold);
          const normSick = Number.isFinite(sickDecay) ? Math.max(0, Math.min(20, sickDecay)) : 0.4;
          const normSickThr = Number.isFinite(sickThreshold) ? Math.max(1, Math.min(99, Math.round(sickThreshold))) : 45;
          const normRecoverThr = Number.isFinite(recoverThreshold) ? Math.max(1, Math.min(100, Math.round(recoverThreshold))) : 85;
          body.pet.health = {
            sickDecayPerMinute: normSick,
            sickThreshold: normSickThr,
            recoverThreshold: Math.max(normSickThr + 1, normRecoverThr)
          };
        }
        // Нормализация пользовательских случайных событий и наград
        if (body.pet?.randomEvents && Array.isArray(body.pet.randomEvents.custom)) {
          const cleaned = [];
          const seenIds = new Set();
          for (const ev of body.pet.randomEvents.custom) {
            if (!ev || typeof ev !== 'object') continue;
            let id = String(ev.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
            if (!id || !id.startsWith('custom_')) id = `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
            while (seenIds.has(id)) id = `${id}_${Math.random().toString(36).slice(2, 4)}`;
            const title = String(ev.title || '').trim().slice(0, 80);
            const text = String(ev.text || '').trim().slice(0, 300);
            if (!title || !text) continue;
            const rarity = ['common', 'crit', 'quirky', 'fail'].includes(ev.rarity) ? ev.rarity : 'common';
            const deltas = {};
            for (const k of ['satiety', 'hydration', 'mood', 'energy', 'cleanliness', 'health']) {
              const v = Number(ev.deltas?.[k]);
              deltas[k] = Number.isFinite(v) ? Math.max(-100, Math.min(100, Math.round(v))) : 0;
            }
            seenIds.add(id);
            cleaned.push({ id, title, text, rarity, deltas });
          }
          body.pet.randomEvents.custom = cleaned;
        }
        if (body.twitch?.channelPoints && Array.isArray(body.twitch.channelPoints.customRewards)) {
          const validActions = [...Object.keys(ACTION_META), 'revive'];
          const cleaned = [];
          const seenTitles = new Set();
          for (const item of body.twitch.channelPoints.customRewards) {
            if (!item || typeof item !== 'object') continue;
            const title = String(item.title || '').trim().slice(0, 100);
            const action = String(item.action || '').trim();
            if (!title || !validActions.includes(action) || seenTitles.has(title.toLowerCase())) continue;
            seenTitles.add(title.toLowerCase());
            const cost = Math.max(1, Math.min(1000000, Math.round(Number(item.cost) || 100)));
            cleaned.push({ title, action, cost });
          }
          body.twitch.channelPoints.customRewards = cleaned;
        }
        const prevChat = JSON.stringify(config.twitch.chat);
        const prevPoints = JSON.stringify({
          enabled: config.twitch.channelPoints.enabled,
          clientId: config.twitch.channelPoints.clientId,
          oauthToken: config.twitch.channelPoints.oauthToken
        });

        config = deepMerge(config, body);
        saveConfig(config);
        logger.info('config.update', 'Настройки сохранены', logger.economySummary(config));

        if (JSON.stringify(config.twitch.chat) !== prevChat) {
          chatClient.start();
        }
        const nextPoints = JSON.stringify({
          enabled: config.twitch.channelPoints.enabled,
          clientId: config.twitch.channelPoints.clientId,
          oauthToken: config.twitch.channelPoints.oauthToken
        });
        if (nextPoints !== prevPoints) {
          eventSubClient.start();
        }

        broadcast('config_update');
        sendJson(res, 200, { ok: true, payload: buildPayload('config_update') });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    // API: переподключение Twitch
    if (req.method === 'POST' && pathname === '/api/twitch/reconnect') {
      chatClient.start();
      eventSubClient.start();
      sendJson(res, 200, {
        ok: true,
        twitch: {
          chat: chatClient.getStatus(),
          eventSub: eventSubClient.getStatus()
        }
      });
      return;
    }

    // API: проверка связи (PING/PONG) и диагностика чата Twitch
    if (req.method === 'POST' && pathname === '/api/twitch/ping') {
      const result = await chatClient.pingCheck(5000);
      sendJson(res, 200, result);
      return;
    }

    // API: авторизация Twitch в 1 клик (Device Code Flow) — старт
    if (req.method === 'POST' && pathname === '/api/twitch/auth/start') {
      try {
        const body = await readJsonBody(req);
        const clientId = String(body.clientId || config.twitch?.channelPoints?.clientId || '').trim();
        const session = await startDeviceFlow(clientId, REWARDS_SCOPES);
        rewardAuthSession = {
          ...session,
          clientId,
          startedAt: Date.now(),
          nextPollAt: Date.now() + session.interval * 1000,
          interval: session.interval
        };
        sendJson(res, 200, {
          ok: true,
          userCode: session.userCode,
          verificationUri: session.verificationUri,
          expiresIn: session.expiresIn,
          interval: session.interval
        });
      } catch (err) {
        sendJson(res, 200, { ok: false, message: err.message });
      }
      return;
    }

    // API: авторизация Twitch в 1 клик — опрос статуса
    if (req.method === 'POST' && pathname === '/api/twitch/auth/poll') {
      const session = rewardAuthSession;
      if (!session) {
        sendJson(res, 200, { ok: false, status: 'none', message: 'Сначала нажми «Войти через Twitch».' });
        return;
      }
      if (Date.now() > session.startedAt + session.expiresIn * 1000) {
        rewardAuthSession = null;
        sendJson(res, 200, { ok: false, status: 'expired', message: 'Код активации истёк — нажми кнопку ещё раз.' });
        return;
      }
      if (Date.now() < session.nextPollAt) {
        sendJson(res, 200, { ok: true, status: 'pending', userCode: session.userCode, verificationUri: session.verificationUri });
        return;
      }

      try {
        const result = await pollDeviceToken(session.clientId, session.deviceCode);
        if (result.status === 'ok') {
          rewardAuthSession = null;
          config.twitch.channelPoints.clientId = session.clientId;
          config.twitch.channelPoints.oauthToken = result.token;
          config.twitch.channelPoints.enabled = true;
          saveConfig(config);
          eventSubClient.start();
          broadcast('config_update');
          broadcast('twitch_status');
          sendJson(res, 200, { ok: true, status: 'ok', scopes: result.scopes });
          return;
        }
        if (result.status === 'pending' || result.status === 'slow_down') {
          const nextInterval = result.status === 'slow_down' ? session.interval + 5 : session.interval;
          session.interval = nextInterval;
          session.nextPollAt = Date.now() + nextInterval * 1000;
          sendJson(res, 200, { ok: true, status: 'pending', userCode: session.userCode, verificationUri: session.verificationUri });
          return;
        }
        if (result.status === 'expired') rewardAuthSession = null;
        sendJson(res, 200, { ok: false, status: result.status, message: result.message });
      } catch (err) {
        sendJson(res, 200, { ok: false, status: 'error', message: err.message });
      }
      return;
    }

    // API: какие награды тамагочи уже есть на канале
    if (req.method === 'GET' && pathname === '/api/twitch/rewards') {
      try {
        const snapshot = await inspectRewards(config);
        const { auth, ...publicSnapshot } = snapshot;
        sendJson(res, 200, publicSnapshot);
      } catch (err) {
        sendJson(res, 200, { ok: false, mode: 'add', message: err.message });
      }
      return;
    }

    // API: одна кнопка — создать недостающие награды или удалить созданные
    if (req.method === 'POST' && pathname === '/api/twitch/rewards') {
      try {
        const body = await readJsonBody(req);
        if (body.rewardMap && typeof body.rewardMap === 'object' && !Array.isArray(body.rewardMap) && Object.keys(body.rewardMap).length) {
          config.twitch.channelPoints.rewardMap = body.rewardMap;
        }
        if (body.rewardCosts && typeof body.rewardCosts === 'object' && !Array.isArray(body.rewardCosts)) {
          const cleaned = {};
          for (const [title, cost] of Object.entries(body.rewardCosts)) {
            const name = String(title || '').trim();
            const n = Number(cost);
            if (name && Number.isFinite(n) && n > 0) cleaned[name] = Math.min(1000000, Math.round(n));
          }
          config.twitch.channelPoints.rewardCosts = cleaned;
        }
        if (Array.isArray(body.customRewards)) {
          const validActions = [...Object.keys(ACTION_META), 'revive'];
          const cleaned = [];
          const seen = new Set();
          for (const item of body.customRewards) {
            if (!item || typeof item !== 'object') continue;
            const title = String(item.title || '').trim().slice(0, 100);
            const action = String(item.action || '').trim();
            if (!title || !validActions.includes(action) || seen.has(title.toLowerCase())) continue;
            seen.add(title.toLowerCase());
            cleaned.push({ title, action, cost: Math.max(1, Math.min(1000000, Math.round(Number(item.cost) || 100))) });
          }
          config.twitch.channelPoints.customRewards = cleaned;
        }
        if (Array.isArray(body.disabledRewards)) {
          config.twitch.channelPoints.disabledRewards = body.disabledRewards
            .map((t) => String(t || '').trim().slice(0, 100))
            .filter(Boolean);
        }
        if (typeof body.oauthToken === 'string' && body.oauthToken.trim()) {
          config.twitch.channelPoints.oauthToken = body.oauthToken.trim();
        }
        if (typeof body.clientId === 'string' && body.clientId.trim()) {
          config.twitch.channelPoints.clientId = body.clientId.trim();
        }
        config.twitch.channelPoints.enabled = true;
        saveConfig(config);

        const result = await syncRewards(config, { saveConfig });
        eventSubClient.start();
        broadcast('twitch_status');
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 200, { ok: false, message: err.message });
      }
      return;
    }

    // API: отправка тестового сообщения от имени бота в чат Twitch
    if (req.method === 'POST' && pathname === '/api/twitch/test-message') {
      try {
        const body = await readJsonBody(req);
        const result = chatClient.sendTestChatMessage(body.text);
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    // API: список загруженных изображений состояний
    if (req.method === 'GET' && pathname === '/api/assets') {
      const assets = scanStateAssets();
      broadcast('assets_update');
      sendJson(res, 200, { ok: true, assets });
      return;
    }

    // API: загрузка / удаление кастомных изображений состояний
    const assetMatch = pathname.match(new RegExp(`^/api/assets/(${STATE_KEYS.join('|')})$`));
    if (assetMatch) {
      const stateKey = assetMatch[1];

      const removeExistingForState = () => {
        const files = fs.readdirSync(ASSETS_STATES_DIR);
        for (const f of files) {
          const lower = f.toLowerCase();
          if (ALLOWED_IMAGE_EXTS.some((ext) => lower === `${stateKey}${ext}`)) {
            fs.unlinkSync(path.join(ASSETS_STATES_DIR, f));
          }
        }
      };

      if (req.method === 'DELETE') {
        removeExistingForState();
        broadcast('assets_update');
        sendJson(res, 200, { ok: true, assets: scanStateAssets() });
        return;
      }

      if (req.method === 'POST') {
        try {
          const body = await readJsonBody(req, 25 * 1024 * 1024);
          const dataUrl = String(body.dataUrl || '');
          const origName = String(body.filename || '');
          const extFromName = path.extname(origName).toLowerCase();

          const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
          if (!match) {
            sendJson(res, 400, { ok: false, error: 'Некорректный формат изображения (ожидается base64 dataUrl)' });
            return;
          }

          let ext = extFromName;
          if (!ALLOWED_IMAGE_EXTS.includes(ext)) {
            const mime = match[1].toLowerCase();
            if (mime.includes('png')) ext = '.png';
            else if (mime.includes('gif')) ext = '.gif';
            else if (mime.includes('webp')) ext = '.webp';
            else if (mime.includes('jpeg') || mime.includes('jpg')) ext = '.jpg';
            else if (mime.includes('svg')) ext = '.svg';
          }

          if (!ALLOWED_IMAGE_EXTS.includes(ext)) {
            sendJson(res, 400, { ok: false, error: 'Поддерживаются только PNG, GIF, WEBP, JPG и SVG' });
            return;
          }

          const buffer = Buffer.from(match[2], 'base64');
          removeExistingForState();

          const targetPath = path.join(ASSETS_STATES_DIR, `${stateKey}${ext}`);
          fs.writeFileSync(targetPath, buffer);
          broadcast('assets_update');
          sendJson(res, 200, { ok: true, assets: scanStateAssets() });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err.message });
        }
        return;
      }
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  });

  let tickTimer = null;

  function start(customPort) {
    const port = customPort ?? config.server.port ?? 3030;
    const host = config.server.host || '127.0.0.1';

    tickTimer = setInterval(() => {
      engine.tick();
    }, Math.max(1000, config.pet.tickIntervalMs || 5000));

    chatClient.start();
    eventSubClient.start();

    return new Promise((resolve, reject) => {
      const onError = (err) => {
        server.removeListener('listening', onListening);
        if (tickTimer) {
          clearInterval(tickTimer);
          tickTimer = null;
        }
        chatClient.stop();
        eventSubClient.stop();
        const wrapped = new Error(
          err.code === 'EADDRINUSE'
            ? `Порт ${port} уже занят другим процессом. Закрой его или укажи другой порт в server.port.`
            : err.message
        );
        wrapped.code = err.code;
        wrapped.port = port;
        reject(wrapped);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        logger.info('server.listening', `Сервер запущен на http://${host}:${port}`);
        console.log(`\n========================================`);
        console.log(`🐾 Twitch Tamagotchi запущен!`);
        console.log(`🎛️  Панель управления и тестов: http://${host}:${port}/`);
        console.log(`🎥 Оверлей для OBS (Browser Source): http://${host}:${port}/overlay`);
        console.log(`========================================\n`);
        if (process.argv.includes('--open') && process.platform === 'win32') {
          exec(`start "" "http://${host}:${port}/"`);
        }
        resolve(server);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, host);
    });
  }

  function stop() {
    if (tickTimer) clearInterval(tickTimer);
    chatClient.stop();
    eventSubClient.stop();
    for (const res of sseClients) {
      try { res.end(); } catch {}
    }
    sseClients.clear();
    return new Promise((resolve) => server.close(() => resolve()));
  }

  return { server, engine, start, stop, getConfig, STATE_KEYS };
}

if (require.main === module) {
  const app = createApp();
  app.start();
}

module.exports = { createApp };
