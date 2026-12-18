const { ACTION_META } = require('../engine');

class TwitchEventSubClient {
  constructor({ getConfig, engine, onStatusChange, onRedeemResult }) {
    this.getConfig = getConfig;
    this.engine = engine;
    this.onStatusChange = onStatusChange || (() => {});
    this.onRedeemResult = onRedeemResult || (() => {});
    this.ws = null;
    this.reconnectTimer = null;
    this.manualStop = false;
    this.broadcasterId = null;
    this.cleanToken = null;

    this.status = {
      enabled: false,
      connected: false,
      subscribed: false,
      broadcasterLogin: '',
      lastError: null
    };
  }

  _updateStatus(patch) {
    this.status = { ...this.status, ...patch };
    this.onStatusChange(this.getStatus());
  }

  getStatus() {
    return { ...this.status };
  }

  async start() {
    this.stop();
    const cfg = this.getConfig().twitch.channelPoints;

    if (!cfg.enabled) {
      this._updateStatus({
        enabled: false,
        connected: false,
        subscribed: false,
        broadcasterLogin: '',
        lastError: null
      });
      return;
    }

    const clientId = (cfg.clientId || '').trim();
    const rawToken = (cfg.oauthToken || '').trim().replace(/^oauth:/i, '');

    if (!clientId || !rawToken) {
      this._updateStatus({
        enabled: true,
        connected: false,
        subscribed: false,
        lastError: 'Для Channel Points EventSub нужны Client ID (dev.twitch.tv/console/apps) и User OAuth Token (scope: channel:read:redemptions). Проще всего — кнопка «Войти через Twitch» на вкладке Twitch.'
      });
      return;
    }

    this.manualStop = false;
    this.cleanToken = rawToken;

    try {
      const validateRes = await fetch('https://id.twitch.tv/oauth2/validate', {
        headers: { Authorization: `OAuth ${rawToken}` }
      });
      if (!validateRes.ok) {
        this._updateStatus({
          enabled: true,
          connected: false,
          subscribed: false,
          lastError: `Токен Twitch отклонён (HTTP ${validateRes.status})`
        });
        return;
      }
      const info = await validateRes.json();
      this.broadcasterId = info.user_id;
      this._updateStatus({
        enabled: true,
        broadcasterLogin: info.login || '',
        lastError: null
      });

      this._connectWs('wss://eventsub.wss.twitch.tv/ws', clientId, rawToken);
    } catch (err) {
      this._updateStatus({
        enabled: true,
        connected: false,
        subscribed: false,
        lastError: `Ошибка проверки токена: ${err.message}`
      });
    }
  }

  stop() {
    this.manualStop = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    this._updateStatus({
      connected: false,
      subscribed: false
    });
  }

  _connectWs(url, clientId, token, isReconnect = false) {
    if (this.manualStop) return;
    const oldWs = this.ws;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      this._updateStatus({ connected: true, lastError: null });
    });

    ws.addEventListener('message', async (event) => {
      if (this.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }

      const msgType = msg?.metadata?.message_type;

      if (msgType === 'session_welcome') {
        if (isReconnect && oldWs && oldWs !== ws) {
          try { oldWs.close(); } catch {}
        }
        const sessionId = msg?.payload?.session?.id;
        if (sessionId && !isReconnect) {
          await this._subscribeRedemptions(sessionId, clientId, token);
        }
        return;
      }

      if (msgType === 'session_reconnect') {
        const reconnectUrl = msg?.payload?.session?.reconnect_url;
        if (reconnectUrl) {
          this._connectWs(reconnectUrl, clientId, token, true);
        }
        return;
      }

      if (msgType === 'revocation') {
        this._updateStatus({
          subscribed: false,
          lastError: `Подписка EventSub отозвана: ${msg?.payload?.subscription?.status || 'revoked'}`
        });
        return;
      }

      if (msgType === 'notification') {
        const subType = msg?.metadata?.subscription_type;
        if (subType === 'channel.channel_points_custom_reward_redemption.add') {
          const ev = msg?.payload?.event || {};
          this.handleRedemption({
            rewardTitle: ev.reward?.title || '',
            rewardId: ev.reward?.id || '',
            user: ev.user_name || ev.user_login || 'Зритель'
          });
        }
      }
    });

    ws.addEventListener('error', () => {
      if (this.ws !== ws) return;
      this._updateStatus({ lastError: 'Ошибка EventSub WebSocket' });
    });

    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this._updateStatus({ connected: false, subscribed: false });
      if (!this.manualStop && this.getConfig().twitch.channelPoints.enabled) {
        this.reconnectTimer = setTimeout(() => {
          this.start();
        }, 5000);
      }
    });
  }

  async _subscribeRedemptions(sessionId, clientId, token) {
    try {
      const res = await fetch('https://api.twitch.tv/helix/eventsub/subscriptions', {
        method: 'POST',
        headers: {
          'Client-Id': clientId,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          type: 'channel.channel_points_custom_reward_redemption.add',
          version: '1',
          condition: {
            broadcaster_user_id: this.broadcasterId
          },
          transport: {
            method: 'websocket',
            session_id: sessionId
          }
        })
      });

      if (!res.ok) {
        const errBody = await res.text();
        this._updateStatus({
          subscribed: false,
          lastError: `Ошибка подписки на награды (${res.status}): ${errBody.slice(0, 140)}`
        });
        return;
      }

      this._updateStatus({ subscribed: true, lastError: null });
    } catch (err) {
      this._updateStatus({
        subscribed: false,
        lastError: `Не удалось подписаться на награды: ${err.message}`
      });
    }
  }

  _isValidAction(action) {
    return Boolean(ACTION_META[action] || action === 'revive');
  }

  resolveRewardAction(rewardTitle, explicitAction) {
    if (explicitAction && this._isValidAction(explicitAction)) {
      return explicitAction;
    }
    const cp = this.getConfig().twitch.channelPoints || {};
    const rewardMap = { ...(cp.rewardMap || {}) };
    for (const custom of Array.isArray(cp.customRewards) ? cp.customRewards : []) {
      const title = String(custom?.title || '').trim();
      const action = String(custom?.action || '').trim();
      if (title && action && !rewardMap[title]) rewardMap[title] = action;
    }
    const disabled = new Set((Array.isArray(cp.disabledRewards) ? cp.disabledRewards : []).map((t) => String(t || '').trim().toLowerCase()));
    for (const title of Object.keys(rewardMap)) {
      if (disabled.has(title.trim().toLowerCase())) delete rewardMap[title];
    }
    const normalized = String(rewardTitle || '').trim().toLowerCase();
    if (!normalized) return null;

    // 1. Точное совпадение
    for (const [title, action] of Object.entries(rewardMap)) {
      if (title.trim().toLowerCase() === normalized && this._isValidAction(action)) {
        return action;
      }
    }
    // 2. Частичное совпадение (если пользователь дописал цену/эмодзи в название награды)
    for (const [title, action] of Object.entries(rewardMap)) {
      const t = title.trim().toLowerCase();
      if (t && normalized.includes(t) && this._isValidAction(action)) {
        return action;
      }
    }
    return null;
  }

  handleRedemption({ rewardTitle, user, action }) {
    const resolvedAction = this.resolveRewardAction(rewardTitle, action);
    if (!resolvedAction) {
      const res = { ok: false, error: 'unmapped_reward', message: `Награда «${rewardTitle}» не привязана ни к одному действию` };
      try { this.onRedeemResult({ rewardTitle, user, action: resolvedAction, result: res }); } catch {}
      return res;
    }
    const res = this.engine.performAction({
      action: resolvedAction,
      user: user || 'Зритель',
      source: 'channel_points'
    });
    try { this.onRedeemResult({ rewardTitle, user: user || 'Зритель', action: resolvedAction, result: res }); } catch {}
    return res;
  }
}

module.exports = { TwitchEventSubClient };
