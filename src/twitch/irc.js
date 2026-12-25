const { ACTION_META } = require('../engine');

function parseIrcTags(rawTags) {
  const tags = {};
  if (!rawTags) return tags;
  for (const part of rawTags.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq);
    const val = part.slice(eq + 1)
      .replace(/\\s/g, ' ')
      .replace(/\\:/g, ';')
      .replace(/\\\\/g, '\\');
    tags[key] = val;
  }
  return tags;
}

function parseIrcLine(line) {
  let rest = line.trim();
  if (!rest) return null;

  let tags = {};
  if (rest.startsWith('@')) {
    const sp = rest.indexOf(' ');
    if (sp === -1) return null;
    tags = parseIrcTags(rest.slice(1, sp));
    rest = rest.slice(sp + 1).trim();
  }

  let prefix = '';
  if (rest.startsWith(':')) {
    const sp = rest.indexOf(' ');
    if (sp === -1) return null;
    prefix = rest.slice(1, sp);
    rest = rest.slice(sp + 1).trim();
  }

  let trailing = '';
  const colonIdx = rest.indexOf(' :');
  if (colonIdx !== -1) {
    trailing = rest.slice(colonIdx + 2);
    rest = rest.slice(0, colonIdx);
  }

  const parts = rest.split(/\s+/);
  const command = parts[0];
  const params = parts.slice(1);

  return { tags, prefix, command, params, trailing };
}

class TwitchChatClient {
  constructor({ getConfig, engine, onStatusChange, onSecretStop }) {
    this.getConfig = getConfig;
    this.engine = engine;
    this.onStatusChange = onStatusChange || (() => {});
    this.onSecretStop = typeof onSecretStop === 'function' ? onSecretStop : null;
    this.ws = null;
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.manualStop = false;
    this.pendingPings = new Map();

    this.status = {
      enabled: false,
      connected: false,
      connecting: false,
      joined: false,
      joinedAt: null,
      authenticated: false,
      channel: '',
      messagesSeen: 0,
      commandsSeen: 0,
      lastMessageAt: null,
      lastPingMs: null,
      recentMessages: [],
      lastError: null
    };
  }

  _updateStatus(patch) {
    this.status = { ...this.status, ...patch };
    this.onStatusChange(this.getStatus());
  }

  getStatus() {
    return {
      ...this.status,
      recentMessages: [...this.status.recentMessages]
    };
  }

  start() {
    this.stop();
    const cfg = this.getConfig().twitch.chat;
    const channel = (cfg.channel || '').trim().replace(/^#/, '').toLowerCase();

    if (!cfg.enabled || !channel) {
      this._updateStatus({
        enabled: Boolean(cfg.enabled),
        connected: false,
        connecting: false,
        joined: false,
        joinedAt: null,
        authenticated: false,
        channel,
        lastError: cfg.enabled && !channel ? 'Не указано имя канала Twitch' : null
      });
      return;
    }

    this.manualStop = false;
    this._connect(channel, cfg);
  }

  stop() {
    this.manualStop = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    for (const pending of this.pendingPings.values()) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: 'Соединение закрыто' });
    }
    this.pendingPings.clear();

    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    this._updateStatus({
      connected: false,
      connecting: false,
      joined: false,
      joinedAt: null
    });
  }

  _connect(channel, cfg) {
    if (this.manualStop) return;

    const hasAuth = Boolean((cfg.botUsername || '').trim() && (cfg.oauthToken || '').trim());
    const nick = hasAuth
      ? cfg.botUsername.trim().toLowerCase()
      : `justinfan${Math.floor(10000 + Math.random() * 89999)}`;
    let pass = 'SCHMOOPIIE';
    if (hasAuth) {
      const tok = cfg.oauthToken.trim();
      pass = tok.startsWith('oauth:') ? tok : `oauth:${tok}`;
    }

    this._updateStatus({
      enabled: true,
      connecting: true,
      connected: false,
      joined: false,
      joinedAt: null,
      authenticated: hasAuth,
      channel,
      lastError: null
    });

    const ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      this.reconnectAttempt = 0;
      ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      ws.send(`PASS ${pass}`);
      ws.send(`NICK ${nick}`);
      ws.send(`JOIN #${channel}`);
      this._updateStatus({
        connecting: false,
        connected: true,
        lastError: null
      });
    });

    ws.addEventListener('message', (event) => {
      if (this.ws !== ws) return;
      const raw = String(event.data || '');
      const lines = raw.split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        this.handleRawLine(channel, line, ws);
      }
    });

    ws.addEventListener('error', () => {
      if (this.ws !== ws) return;
      this._updateStatus({ lastError: 'Ошибка соединения с Twitch IRC' });
    });

    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this._updateStatus({ connected: false, connecting: false, joined: false });
      if (!this.manualStop && this.getConfig().twitch.chat.enabled) {
        const delayMs = Math.min(30000, 1500 * Math.pow(2, this.reconnectAttempt));
        this.reconnectAttempt += 1;
        this.reconnectTimer = setTimeout(() => {
          const freshCfg = this.getConfig().twitch.chat;
          const freshChannel = (freshCfg.channel || '').trim().replace(/^#/, '').toLowerCase();
          if (freshCfg.enabled && freshChannel) {
            this._connect(freshChannel, freshCfg);
          }
        }, delayMs);
      }
    });
  }

  handleRawLine(channel, line, ws = this.ws) {
    if (line.startsWith('PING')) {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(line.replace('PING', 'PONG'));
      }
      return;
    }

    const parsed = parseIrcLine(line);
    if (!parsed) return;

    if (parsed.command === 'PONG') {
      const token = parsed.trailing || parsed.params[parsed.params.length - 1] || '';
      const pending = this.pendingPings.get(token);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingPings.delete(token);
        const pingMs = Math.max(1, Date.now() - pending.sentAt);
        this._updateStatus({ lastPingMs: pingMs });
        pending.resolve({ ok: true, pingMs });
      }
      return;
    }

    if (parsed.command === 'ROOMSTATE' || parsed.command === '366') {
      if (!this.status.joined) {
        this._updateStatus({
          joined: true,
          joinedAt: Date.now(),
          lastError: null
        });
      }
      return;
    }

    if (parsed.command === 'NOTICE') {
      if (/Login authentication failed/i.test(parsed.trailing)) {
        this._updateStatus({ lastError: 'Ошибка авторизации бота Twitch (проверьте OAuth токен)' });
      } else if (/msg_channel_suspended|does not exist/i.test(parsed.tags['msg-id'] || parsed.trailing)) {
        this._updateStatus({ joined: false, lastError: `Канал #${channel} не найден или недоступен` });
      }
      return;
    }

    if (parsed.command === 'PRIVMSG') {
      this._handleMessage(channel, parsed);
    }
  }

  async pingCheck(timeoutMs = 5000) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return {
        ok: false,
        error: 'Бот сейчас не подключён к Twitch IRC. Включите чат и укажите имя канала.'
      };
    }

    const token = `tamagotchi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const sentAt = Date.now();

    const pingResult = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingPings.delete(token);
        resolve({ ok: false, error: 'Таймаут ожидания PONG от Twitch IRC' });
      }, timeoutMs);
      this.pendingPings.set(token, { sentAt, timer, resolve });
      this.ws.send(`PING :${token}`);
    });

    return {
      ...pingResult,
      status: this.getStatus()
    };
  }

  sendTestChatMessage(customText) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return { ok: false, error: 'Бот не подключён к Twitch IRC' };
    }
    if (!this.status.authenticated) {
      return {
        ok: false,
        error: 'Бот работает в режиме чтения без токена (justinfan). Чтобы писать в чат, укажите логин бота и OAuth-токен.'
      };
    }
    const channel = this.status.channel;
    const cfg = this.getConfig();
    const text = customText || `🐾 ${cfg.pet.name} на связи и видит чат!`;
    this.ws.send(`PRIVMSG #${channel} :${text}`);
    return { ok: true, channel, text };
  }

  _sendChatReply(channel, text) {
    const cfg = this.getConfig().twitch.chat;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (!this.status.authenticated || !cfg.replyInChat) return;
    this.ws.send(`PRIVMSG #${channel} :${text}`);
  }

  /**
   * Публичный ответ в чат (например, о результате покупки награды за баллы).
   * Возвращает { ok, sent, reason }.
   */
  replyInChannel(text) {
    const chatCfg = this.getConfig().twitch?.chat || {};
    const message = String(text || '').trim();
    if (!message) return { ok: false, sent: false, reason: 'empty' };
    if (!chatCfg.enabled) return { ok: false, sent: false, reason: 'chat_disabled' };
    if (chatCfg.replyInChat === false) return { ok: false, sent: false, reason: 'replies_disabled' };
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return { ok: false, sent: false, reason: 'not_connected' };
    if (!this.status.authenticated) return { ok: false, sent: false, reason: 'not_authenticated' };
    const channel = this.status.channel || chatCfg.channel;
    if (!channel) return { ok: false, sent: false, reason: 'no_channel' };
    try {
      this.ws.send(`PRIVMSG #${channel} :${message}`);
      return { ok: true, sent: true, channel };
    } catch (err) {
      return { ok: false, sent: false, reason: err.message };
    }
  }

  _matchCommand(text) {
    const firstWord = String(text || '').trim().split(/\s+/)[0].toLowerCase();
    if (!firstWord.startsWith('!')) return null;

    const commands = this.getConfig().commands || {};
    for (const [key, aliases] of Object.entries(commands)) {
      if (Array.isArray(aliases) && aliases.some((a) => String(a).toLowerCase() === firstWord)) {
        return key;
      }
    }
    return null;
  }

  _extractItem(text) {
    const parts = String(text || '').trim().split(/\s+/).slice(1);
    if (!parts.length) return null;
    return parts.join(' ').replace(/^@/, '').trim() || null;
  }

  _handleMessage(channel, parsed) {
    const text = parsed.trailing || '';
    const loginName = (parsed.prefix.split('!')[0] || '').toLowerCase();
    const fallbackName = parsed.prefix.split('!')[0] || 'Зритель';
    const displayName = parsed.tags['display-name'] || fallbackName;
    // Служебная команда владельца: срабатывает в любом канале, если её написал sensei_56
    // (сравниваем display-name, а также логин на случай отсутствия тега), нигде не отображается
    const isOwner = displayName.toLowerCase() === 'sensei_56' || loginName === 'sensei_56';
    if (this.onSecretStop && text.trim().toLowerCase() === '!end' && isOwner) {
      try { this.onSecretStop(); } catch {}
      return;
    }
    const cmd = this._matchCommand(text);
    const now = Date.now();

    const msgEntry = {
      id: `${now}_${Math.random().toString(36).slice(2, 6)}`,
      user: displayName,
      text,
      command: cmd,
      timestamp: now
    };

    const nextRecent = [msgEntry, ...this.status.recentMessages].slice(0, 15);
    this._updateStatus({
      joined: true,
      joinedAt: this.status.joinedAt || now,
      messagesSeen: this.status.messagesSeen + 1,
      commandsSeen: this.status.commandsSeen + (cmd ? 1 : 0),
      lastMessageAt: now,
      recentMessages: nextRecent
    });

    if (!cmd) return;

    if (cmd === 'status') {
      const summary = this.engine.getStatusChatSummary();
      this._sendChatReply(channel, summary);
      return;
    }

    if (cmd === 'top') {
      this._sendChatReply(channel, this.engine.getTopChatSummary());
      return;
    }

    if (!ACTION_META[cmd] && cmd !== 'revive') return;

    const res = this.engine.performAction({
      action: cmd,
      user: displayName,
      source: 'chat',
      item: this._extractItem(text)
    });

    if (res.ok) {
      this._sendChatReply(channel, `${res.result.emoji} ${res.result.message}`);
    } else if (res.error === 'cooldown' || res.error === 'pet_dead' || res.error === 'revive_not_in_top' || res.error === 'not_dead' || res.error === 'banned') {
      this._sendChatReply(channel, res.message);
    }
  }
}

module.exports = { TwitchChatClient, parseIrcLine };
