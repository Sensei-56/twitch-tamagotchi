const REWARD_PRESETS = {
  feed: { cost: 100, prompt: 'Кормит питомца на стриме' },
  drink: { cost: 100, prompt: 'Поит питомца на стриме' },
  play: { cost: 150, prompt: 'Играет с питомцем на стриме' },
  sleep: { cost: 200, prompt: 'Укладывает питомца спать' },
  pet: { cost: 50, prompt: 'Гладит питомца на стриме' },
  wash: { cost: 100, prompt: 'Моет питомца на стриме' },
  heal: { cost: 150, prompt: 'Лечит питомца на стриме' },
  gift: { cost: 120, prompt: 'Дарит подарок питомцу на стриме' },
  revive: { cost: 500, prompt: 'Воскрешает питомца на стриме' }
};

const MANAGE_SCOPE = 'channel:manage:redemptions';

function cleanToken(token) {
  return String(token || '').trim().replace(/^oauth:/i, '');
}

function normalizeTitle(title) {
  return String(title || '').trim().toLowerCase();
}

function desiredRewards(config) {
  const cp = config.twitch?.channelPoints || {};
  const rewardMap = cp.rewardMap || {};
  const rewardCosts = cp.rewardCosts || {};
  const customRewards = Array.isArray(cp.customRewards) ? cp.customRewards : [];
  const disabled = new Set((Array.isArray(cp.disabledRewards) ? cp.disabledRewards : []).map((t) => String(t || '').trim().toLowerCase()));
  const merged = { ...rewardMap };
  for (const custom of customRewards) {
    const title = String(custom?.title || '').trim();
    const action = String(custom?.action || '').trim();
    if (title && action && !merged[title]) merged[title] = action;
  }
  return Object.entries(merged)
    .filter(([title]) => !disabled.has(String(title || '').trim().toLowerCase()))
    .map(([title, action]) => {
      const name = String(title || '').trim();
      const preset = REWARD_PRESETS[action] || { cost: 100, prompt: name };
      const rawCost = rewardCosts[name];
      const parsedCost = rawCost === undefined || rawCost === null || rawCost === '' ? NaN : Number(rawCost);
      const cost = Number.isFinite(parsedCost) ? Math.max(1, Math.round(parsedCost)) : preset.cost;
      return {
        title: name,
        action,
        cost,
        prompt: preset.prompt
      };
    })
    .filter((item) => item.title);
}

async function helix(auth, path, options = {}) {
  const headers = {
    'Client-Id': auth.clientId,
    Authorization: `Bearer ${auth.token}`
  };
  if (options.body) headers['Content-Type'] = 'application/json';

  const res = await fetch(`https://api.twitch.tv/helix${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body
  });

  const text = await res.text();
  let body = {};
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { message: text.slice(0, 200) };
    }
  }

  if (!res.ok) {
    const err = new Error(body.message || `Twitch ответил HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

async function resolveAuth(config) {
  const token = cleanToken(config.twitch?.channelPoints?.oauthToken);
  if (!token) {
    const err = new Error('Вставь User OAuth Token в поле баллов канала (кнопка «Войти через Twitch» на вкладке Twitch или twitchtokengenerator.com)');
    err.code = 'no_token';
    throw err;
  }

  const validateRes = await fetch('https://id.twitch.tv/oauth2/validate', {
    headers: { Authorization: `OAuth ${token}` }
  });
  const info = await validateRes.json().catch(() => ({}));
  if (!validateRes.ok) {
    const err = new Error('Twitch отклонил токен баллов канала. Выпусти новый и вставь его в поле ниже.');
    err.code = 'bad_token';
    throw err;
  }

  const configuredClientId = String(config.twitch?.channelPoints?.clientId || '').trim();
  return {
    token,
    clientId: configuredClientId || info.client_id,
    clientIdFromToken: info.client_id,
    userId: info.user_id,
    login: info.login || '',
    scopes: Array.isArray(info.scopes) ? info.scopes : []
  };
}

async function listRewards(auth, onlyManageable) {
  const query = new URLSearchParams({
    broadcaster_id: auth.userId,
    only_manageable_rewards: onlyManageable ? 'true' : 'false'
  });
  const body = await helix(auth, `/channel_points/custom_rewards?${query.toString()}`);
  return Array.isArray(body.data) ? body.data : [];
}

function matchReward(rewards, title) {
  const key = normalizeTitle(title);
  return rewards.find((reward) => normalizeTitle(reward.title) === key) || null;
}

async function inspectRewards(config) {
  const auth = await resolveAuth(config);
  const desired = desiredRewards(config);
  const canManage = auth.scopes.includes(MANAGE_SCOPE);

  let allRewards = [];
  let manageableRewards = [];
  if (canManage || auth.scopes.includes('channel:read:redemptions')) {
    allRewards = await listRewards(auth, false);
    if (canManage) {
      manageableRewards = await listRewards(auth, true);
    }
  }

  const items = desired.map((item) => {
    const onChannel = matchReward(allRewards, item.title);
    const manageable = matchReward(manageableRewards, item.title);
    const channelCost = onChannel && onChannel.cost !== undefined ? Number(onChannel.cost) : null;
    return {
      title: item.title,
      action: item.action,
      cost: item.cost,
      channelCost,
      needsUpdate: Boolean(manageable?.id && channelCost !== null && channelCost !== item.cost),
      exists: Boolean(onChannel),
      manageable: Boolean(manageable?.id),
      id: manageable?.id || null
    };
  });

  const present = items.filter((item) => item.exists).length;
  const deletable = items.filter((item) => item.manageable).length;
  const updates = items.filter((item) => item.needsUpdate).length;
  let mode = 'add';
  let message = '';

  if (!desired.length) {
    mode = 'empty';
    message = 'В списке сопоставления нет ни одной награды.';
  } else if (!canManage) {
    mode = 'add';
    message = 'Токену не хватает права channel:manage:redemptions. Без него Twitch не даёт создавать и удалять награды. Добавь это право и вставь новый токен в поле ниже.';
  } else if (present === items.length && deletable === items.length && updates > 0) {
    mode = 'update';
    const diff = items.filter((item) => item.needsUpdate).map((item) => `${item.title}: ${item.channelCost} → ${item.cost}`).join(', ');
    message = `На канале ${present} из ${items.length}. Кнопка обновит цены: ${diff}. (Чтобы удалить награды, сначала сравняй цены или удали их вручную.)`;
  } else if (present === items.length && deletable === items.length) {
    mode = 'remove';
    message = `На канале ${present} из ${items.length}. Эта кнопка удалит их.`;
  } else if (present === items.length && deletable === 0) {
    mode = 'blocked';
    message = 'Такие награды уже есть на канале, но созданы не этой кнопкой. Twitch не даёт их удалить чужим приложением. Удали их вручную в панели наград Twitch, затем нажми кнопку ещё раз.';
  } else if (present > 0 && present > deletable) {
    mode = 'add';
    message = `На канале ${present} из ${items.length}. Часть создана вручную, кнопка добавит только недостающие. Удалить чужие награды Twitch не позволит.`;
  } else {
    mode = 'add';
    const missing = items.filter((item) => !item.exists);
    const preview = missing.map((item) => `${item.title} (${item.cost})`).join(', ');
    message = missing.length === items.length
      ? `Наград тамагочи на канале нет. Кнопка создаст: ${preview}.`
      : `На канале ${present} из ${items.length}. Кнопка создаст: ${preview}.`;
    if (updates > 0) {
      message += ` Цены изменятся у наград: ${updates}.`;
    }
  }

  return {
    ok: true,
    canManage,
    login: auth.login,
    mode,
    present,
    total: items.length,
    message,
    items,
    auth
  };
}

async function syncRewards(config, { saveConfig }) {
  const snapshot = await inspectRewards(config);
  if (!snapshot.canManage) {
    return {
      ok: false,
      canManage: false,
      mode: snapshot.mode,
      message: snapshot.message
    };
  }
  if (snapshot.mode === 'empty' || snapshot.mode === 'blocked') {
    return {
      ok: false,
      canManage: true,
      mode: snapshot.mode,
      message: snapshot.message
    };
  }

  const { auth } = snapshot;
  const results = [];

  if (snapshot.mode === 'remove') {
    for (const item of snapshot.items) {
      try {
        const query = new URLSearchParams({
          broadcaster_id: auth.userId,
          id: item.id
        });
        await helix(auth, `/channel_points/custom_rewards?${query.toString()}`, { method: 'DELETE' });
        results.push({ title: item.title, ok: true });
      } catch (err) {
        results.push({ title: item.title, ok: false, message: err.message });
      }
    }
  } else {
    const presets = desiredRewards(config);
    for (const item of snapshot.items) {
      if (item.exists) {
        if (item.manageable && item.id && item.needsUpdate) {
          try {
            const query = new URLSearchParams({ broadcaster_id: auth.userId, id: item.id });
            await helix(auth, `/channel_points/custom_rewards?${query.toString()}`, {
              method: 'PATCH',
              body: JSON.stringify({ cost: item.cost })
            });
            results.push({ title: item.title, ok: true, updated: true });
          } catch (err) {
            results.push({ title: item.title, ok: false, message: err.message });
          }
        } else {
          results.push({ title: item.title, ok: true, skipped: true });
        }
        continue;
      }
      const preset = presets.find((entry) => entry.title === item.title);
      try {
        const query = new URLSearchParams({ broadcaster_id: auth.userId });
        const created = await helix(auth, `/channel_points/custom_rewards?${query.toString()}`, {
          method: 'POST',
          body: JSON.stringify({
            title: item.title,
            cost: preset.cost,
            prompt: preset.prompt,
            is_enabled: true,
            is_user_input_required: false,
            should_redemptions_skip_request_queue: true
          })
        });
        results.push({
          title: item.title,
          ok: true,
          id: created.data?.[0]?.id || null
        });
      } catch (err) {
        const duplicate = /already exists|duplicate/i.test(err.message);
        results.push({
          title: item.title,
          ok: duplicate,
          skipped: duplicate,
          message: duplicate ? 'Уже есть на канале' : err.message
        });
      }
    }
  }

  const failed = results.filter((item) => !item.ok);
  const updated = results.filter((item) => item.ok && item.updated);
  const changed = results.filter((item) => item.ok && !item.skipped && !item.updated);
  const action = snapshot.mode === 'remove' ? 'remove' : snapshot.mode === 'update' ? 'update' : 'add';
  let message;
  if (failed.length && !changed.length && !updated.length) {
    message = failed.map((item) => `${item.title}: ${item.message}`).join('; ');
  } else if (action === 'remove') {
    message = `Удалено наград: ${changed.length}.`;
    if (failed.length) message += ` Не удалось: ${failed.map((item) => item.title).join(', ')}.`;
  } else if (action === 'update') {
    message = `Обновлено цен: ${updated.length}.`;
    if (failed.length) message += ` Не удалось: ${failed.map((item) => item.title).join(', ')}.`;
  } else {
    message = `Добавлено наград: ${changed.length}.`;
    if (updated.length) message += ` Обновлено цен: ${updated.length}.`;
    const skipped = results.filter((item) => item.skipped).length;
    if (skipped) message += ` Уже были на канале: ${skipped}.`;
    if (failed.length) message += ` Не удалось: ${failed.map((item) => item.title).join(', ')}.`;
  }

  if (typeof saveConfig === 'function' && snapshot.auth.clientIdFromToken && !String(config.twitch?.channelPoints?.clientId || '').trim()) {
    config.twitch.channelPoints.clientId = snapshot.auth.clientIdFromToken;
    saveConfig(config);
  }

  return {
    ok: failed.length === 0,
    canManage: true,
    action,
    message,
    results
  };
}

module.exports = {
  REWARD_PRESETS,
  cleanToken,
  inspectRewards,
  syncRewards
};
