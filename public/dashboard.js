(function () {
  let appData = null;
  let configDirty = false;
  let sliderDragging = false;
  let nameEditing = false;
  const simBtnMap = new Map();
  const slotElements = new Map();
  let lastAssetsJson = '';
  let lastQuickCmdsJson = '';

  const STATE_INFO = [
    { key: 'happy', title: 'Счастлив', hint: 'Все потребности ≥ 70%' },
    { key: 'normal', title: 'Обычный', hint: 'Базовое спокойное состояние' },
    { key: 'bad', title: 'Плохо', hint: 'Есть потребность < 35%' },
    { key: 'sleep', title: '💤 Спит', hint: 'Сон (команда !спать или награда)' },
    { key: 'critical', title: 'Критично', hint: 'Истощение ≤ 15%' },
    { key: 'dead', title: '💀 Смерть', hint: 'Питомец погиб' },
    { key: 'eating', title: '🍕 Еда', hint: 'Показывается после кормления' },
    { key: 'playing', title: '🎮 Игра', hint: 'Показывается после игры' },
    { key: 'drinking', title: '💧 Вода', hint: 'Показывается после питья' },
    { key: 'joy', title: '🎁 Радость (подарок)', hint: 'Показывается после подарка' },
    { key: 'dirty', title: '🧼 Завонял', hint: 'Чистота < 25% (если включена)' },
    { key: 'sick', title: '🤒 Заболел', hint: 'Болезнь (если включено здоровье)' }
  ];

  // Вкладки
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
      if (btn.dataset.tab === 'sprites') {
        try {
          const res = await (await fetch('/api/assets')).json();
          if (res.ok) renderSlots(res.assets);
        } catch {}
      }
      if (btn.dataset.tab === 'twitch') {
        refreshRewardButton();
      }
      if (btn.dataset.tab === 'faq') {
        renderAppVersion();
      }
    });
  });

  // Копирование URL для OBS
  const obsUrlEl = document.getElementById('obs-url');
  obsUrlEl.textContent = `${window.location.origin}/overlay`;
  document.getElementById('btn-copy-obs').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(obsUrlEl.textContent);
      showFeedback('Ссылка для OBS Browser Source скопирована в буфер обмена!');
    } catch {
      showFeedback(`Скопируй вручную: ${obsUrlEl.textContent}`);
    }
  });

  function showBoxFeedback(boxId, text, isErr = false) {
    const box = document.getElementById(boxId);
    if (!box) return;
    box.textContent = text;
    box.className = `feedback${isErr ? ' err' : ''}`;
    box.classList.remove('hidden');
  }

  function escapeAttr(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function showFeedback(text, isErr = false) {
    showBoxFeedback('sim-feedback', text, isErr);
  }

  async function postJson(url, body) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      return await res.json();
    } catch (err) {
      return { ok: false, error: err.message, message: `Ошибка сети: ${err.message}` };
    }
  }

  // Быстрая смена имени питомца
  const quickNameEl = document.getElementById('quick-pet-name');
  quickNameEl.addEventListener('focus', () => { nameEditing = true; });
  quickNameEl.addEventListener('blur', () => { nameEditing = false; });
  quickNameEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') savePetName();
  });
  document.getElementById('btn-save-pet-name').addEventListener('click', savePetName);

  async function savePetName() {
    const newName = quickNameEl.value.trim();
    if (!newName) {
      showBoxFeedback('admin-feedback', 'Введите непустое имя питомца', true);
      return;
    }
    nameEditing = false;
    const res = await postJson('/api/config', { pet: { name: newName } });
    if (res.ok) {
      document.getElementById('cfg-pet-name').value = newName;
      showBoxFeedback('admin-feedback', `✏️ Имя питомца изменено на «${newName}»`);
    } else {
      showBoxFeedback('admin-feedback', res.error || 'Не удалось сменить имя', true);
    }
  }

  // Управление скоростью времени
  document.querySelectorAll('[data-scale]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const scale = Number(btn.dataset.scale);
      if (scale === 0) {
        await postJson('/api/admin', { op: 'paused', value: true });
        showBoxFeedback('admin-feedback', '⏸ Симуляция времени поставлена на паузу');
      } else {
        await postJson('/api/admin', { op: 'paused', value: false });
        await postJson('/api/admin', { op: 'timeScale', value: scale });
        showBoxFeedback('admin-feedback', `⏩ Скорость времени установлена: x${scale}`);
      }
    });
  });

  // Ползунки потребностей
  window.addEventListener('pointerup', () => { sliderDragging = false; });
  for (const key of ['satiety', 'hydration', 'mood', 'energy', 'cleanliness', 'health']) {
    const rng = document.getElementById(`rng-${key}`);
    const lbl = document.getElementById(`lbl-${key}`);
    if (!rng) continue;
    rng.addEventListener('pointerdown', () => { sliderDragging = true; });
    rng.addEventListener('blur', () => { sliderDragging = false; });
    rng.addEventListener('input', () => {
      lbl.textContent = `${rng.value}%`;
    });
    rng.addEventListener('change', async () => {
      sliderDragging = false;
      await postJson('/api/admin', { op: 'setNeeds', needs: { [key]: Number(rng.value) } });
    });
  }

  // Пресеты и админ-кнопки
  document.getElementById('btn-preset-happy').addEventListener('click', async () => {
    await postJson('/api/admin', { op: 'setNeeds', needs: { satiety: 90, hydration: 90, mood: 92, energy: 90 } });
    showBoxFeedback('admin-feedback', '😊 Установлено состояние «Счастлив» (90%)');
  });
  document.getElementById('btn-preset-normal').addEventListener('click', async () => {
    await postJson('/api/admin', { op: 'wakeUp' });
    await postJson('/api/admin', { op: 'setNeeds', needs: { satiety: 60, hydration: 60, mood: 60, energy: 60 } });
    showBoxFeedback('admin-feedback', '😐 Установлено состояние «Обычный» (60%)');
  });
  document.getElementById('btn-preset-bad').addEventListener('click', async () => {
    await postJson('/api/admin', { op: 'setNeeds', needs: { satiety: 28, hydration: 32, mood: 30, energy: 38 } });
    showBoxFeedback('admin-feedback', '😟 Установлено состояние «Плохо» (28%)');
  });
  document.getElementById('btn-preset-crit').addEventListener('click', async () => {
    await postJson('/api/admin', { op: 'setNeeds', needs: { satiety: 10, hydration: 14, mood: 15, energy: 12 } });
    showBoxFeedback('admin-feedback', '⚠️ Установлено состояние «Критично» (10%)');
  });

  document.getElementById('btn-random-event').addEventListener('click', async () => {
    const res = await postJson('/api/admin', { op: 'randomEvent' });
    if (res.ok && res.event) {
      showBoxFeedback('admin-feedback', `🎲 ${res.event.title}: ${res.event.message}`);
      showFeedback(`🎲 ${res.event.title}: ${res.event.message}`);
    } else if (res.ok && !res.event) {
      showBoxFeedback('admin-feedback', '🎲 Случайное событие не выбрано: все события отключены (вес 0) или питомец погиб.', true);
    }
  });
  document.getElementById('btn-wake').addEventListener('click', async () => {
    await postJson('/api/admin', { op: 'wakeUp' });
    showBoxFeedback('admin-feedback', '☀️ Питомец разбужен!');
  });
  document.getElementById('btn-reset-cd').addEventListener('click', async () => {
    await postJson('/api/admin', { op: 'resetCooldowns' });
    showBoxFeedback('admin-feedback', '⏱️ Все откаты сброшены!');
    showFeedback('⏱️ Все откаты сброшены!');
  });
  document.getElementById('btn-kill-test').addEventListener('click', async () => {
    const res = await postJson('/api/admin', { op: 'killPet', reason: 'Тестовая гибель из панели' });
    if (res.ok) {
      showBoxFeedback('admin-feedback', '💀 Тест смерти активирован! Можно проверить таймер возрождения или нажать «Воскресить».', true);
    }
  });
  document.getElementById('btn-revive').addEventListener('click', async () => {
    const res = await postJson('/api/admin', { op: 'revive', user: 'Стример' });
    if (res.ok) {
      showBoxFeedback('admin-feedback', `✨ ${res.result.message}`);
      showFeedback(`✨ ${res.result.message}`);
    } else {
      showBoxFeedback('admin-feedback', res.message || 'Питомец не мёртв', true);
    }
  });
  document.getElementById('btn-reset-pet').addEventListener('click', async () => {
    await postJson('/api/admin', { op: 'resetPet' });
    showBoxFeedback('admin-feedback', '🔄 Питомец перезапущен с полными силами!');
    showFeedback('🔄 Питомец перезапущен с полными силами!');
  });
  document.getElementById('btn-clear-top').addEventListener('click', async () => {
    if (!window.confirm('Очистить топ заботы? Очки и статистика всех зрителей будут сброшены.')) return;
    const res = await postJson('/api/admin', { op: 'clearTop' });
    if (res.ok) {
      showBoxFeedback('admin-feedback', '🧹 Топ заботы очищен — очки зрителей сброшены.');
      showFeedback('🧹 Топ заботы очищен.');
    } else {
      showBoxFeedback('admin-feedback', `⚠️ Не удалось очистить топ: ${res.error || 'ошибка'}`, true);
    }
  });

  // Симулятор чата и наград
  document.getElementById('btn-sim-chat').addEventListener('click', () => sendSimChat());
  document.getElementById('sim-chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendSimChat();
  });

  async function sendSimChat(overrideText) {
    const input = document.getElementById('sim-chat-input');
    const chatText = (overrideText ?? input.value).trim();
    if (!chatText) return;
    const user = document.getElementById('sim-user').value.trim() || 'TestViewer';
    const bypassCooldown = document.getElementById('sim-bypass').checked;
    const res = await postJson('/api/action', { chatText, user, source: 'chat', bypassCooldown });
    if (res.statusReply) {
      showFeedback(`💬 Бот в чат: ${res.statusReply}`);
    } else if (res.ok) {
      showFeedback(`${res.result.emoji} ${res.result.title}: ${res.result.message}`);
    } else {
      showFeedback(res.message || 'Ошибка команды', true);
    }
    if (!overrideText) input.value = '';
  }

  document.getElementById('btn-sim-reward').addEventListener('click', async () => {
    const rewardTitle = document.getElementById('sim-reward-select').value;
    if (!rewardTitle) {
      showFeedback('Нет настроенных наград за баллы канала', true);
      return;
    }
    const user = document.getElementById('sim-user').value.trim() || 'PointViewer';
    const res = await postJson('/api/webhook/redeem', { rewardTitle, user });
    if (res.ok) {
      showFeedback(`🎁 Баллы канала (${rewardTitle}): ${res.result.message}`);
    } else {
      showFeedback(res.message || 'Ошибка награды', true);
    }
  });

  function renderSimulatorButtons(data) {
    const container = document.getElementById('sim-buttons');
    const { snapshot, config, actionMeta } = data;

    // Создаём кнопки один раз и обновляем текст в DOM, чтобы клики не прерывались
    for (const [actKey, meta] of Object.entries(actionMeta || {})) {
      let btn = simBtnMap.get(actKey);
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sim-action-btn';
        btn.innerHTML = `
          <span class="act-emoji">${meta.emoji}</span>
          <span class="act-name">${meta.label}</span>
          <span class="act-cd"></span>
        `;
        btn.addEventListener('click', async () => {
          const user = document.getElementById('sim-user').value.trim() || 'TestViewer';
          const bypassCooldown = document.getElementById('sim-bypass').checked;
          const res = await postJson('/api/action', { action: actKey, user, source: 'dashboard', bypassCooldown });
          if (res.ok) {
            showFeedback(`${res.result.emoji} ${res.result.title}: ${res.result.message}`);
          } else {
            showFeedback(res.message || 'Откат', true);
          }
        });
        simBtnMap.set(actKey, btn);
        container.appendChild(btn);
      }

      const cd = snapshot.cooldowns?.[actKey]?.remainingSec || 0;
      const cmdWord = config.commands?.[actKey]?.[0] || `!${actKey}`;
      btn.classList.toggle('on-cd', cd > 0);
      btn.querySelector('.act-cd').textContent = cd > 0 ? `Откат: ${cd}с` : cmdWord;
    }

    // Быстрые кнопки команд чата
    const cmdsJson = JSON.stringify(config.commands || {});
    if (cmdsJson !== lastQuickCmdsJson) {
      lastQuickCmdsJson = cmdsJson;
      const quickRow = document.getElementById('sim-quick-cmds');
      quickRow.innerHTML = '';
      for (const [key, list] of Object.entries(config.commands || {})) {
        const word = Array.isArray(list) && list[0];
        if (!word) continue;
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'quick-cmd-chip';
        chip.textContent = word;
        chip.title = `Отправить команду ${word}`;
        chip.addEventListener('click', () => sendSimChat(word));
        quickRow.appendChild(chip);
      }
    }

    // Список наград для симулятора
    const sel = document.getElementById('sim-reward-select');
    const rewards = Object.keys(config.twitch?.channelPoints?.rewardMap || {});
    const existingOpts = Array.from(sel.options).map((o) => o.value);
    if (JSON.stringify(existingOpts) !== JSON.stringify(rewards)) {
      const currentVal = sel.value;
      sel.innerHTML = '';
      for (const title of rewards) {
        const opt = document.createElement('option');
        opt.value = title;
        opt.textContent = title;
        sel.appendChild(opt);
      }
      if (rewards.includes(currentVal)) sel.value = currentVal;
    }
  }

  function renderLogsAndLeaders(snapshot) {
    const logList = document.getElementById('log-list');
    logList.innerHTML = '';
    for (const item of snapshot.logs || []) {
      const card = document.createElement('div');
      card.className = `log-card rarity-${item.rarity || 'common'}`;
      const timeStr = new Date(item.timestamp).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const srcLabel = item.source === 'channel_points' ? '🎁 Баллы' : item.source === 'chat' ? '💬 Чат' : item.source === 'random' ? '🎲 Рандом' : '🧪 Тест';
      card.innerHTML = `
        <div class="log-top">
          <span>${item.emoji || '✨'} ${item.title || ''}</span>
          <span class="log-meta">${srcLabel} · ${timeStr}</span>
        </div>
        <div>${item.message || ''}</div>
      `;
      logList.appendChild(card);
    }

    const lbList = document.getElementById('leaderboard-list');
    lbList.innerHTML = '';
    const viewers = snapshot.topViewers || [];
    if (viewers.length === 0) {
      lbList.innerHTML = '<div class="muted">Пока никто не взаимодействовал с питомцем.</div>';
    } else {
      viewers.forEach((v, idx) => {
        const row = document.createElement('div');
        row.className = 'leader-row';
        row.innerHTML = `
          <span class="leader-info">
            <span class="leader-name"><b>#${idx + 1}</b> ${escapeAttr(v.name)}</span>
            <span class="muted">⭐ ${v.score} · действий: ${v.actions} (критов: ${v.crits})</span>
          </span>
          <span class="leader-actions">
            <button type="button" class="leader-menu-btn" title="Действия со зрителем" data-leader-user="${escapeAttr(v.name)}">⋮</button>
          </span>
        `;
        const menuBtn = row.querySelector('.leader-menu-btn');
        menuBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openLeaderMenu(menuBtn, v.name);
        });
        lbList.appendChild(row);
      });
    }

    const bannedList = document.getElementById('banned-list');
    if (bannedList) {
      const banned = snapshot.bannedViewers || [];
      bannedList.innerHTML = '';
      bannedList.classList.toggle('hidden', banned.length === 0);
      if (banned.length) {
        const title = document.createElement('div');
        title.className = 'muted';
        title.textContent = `🚫 Забаненные зрители (${banned.length}):`;
        bannedList.appendChild(title);
        banned.forEach((b) => {
          const row = document.createElement('div');
          row.className = 'banned-row';
          row.innerHTML = `
            <span class="leader-name">${escapeAttr(b.name)}</span>
            <button type="button" class="btn btn-small" data-unban="${escapeAttr(b.name)}">Разбанить</button>
          `;
          row.querySelector('[data-unban]').addEventListener('click', async () => {
            const res = await postJson('/api/admin', { op: 'unbanViewer', user: b.name });
            if (res.ok) showBoxFeedback('admin-feedback', `✅ ${res.message}`);
            else showBoxFeedback('admin-feedback', `⚠️ ${res.message || res.error || 'Ошибка'}`, true);
          });
          bannedList.appendChild(row);
        });
      }
    }
  }

  function closeLeaderMenus() {
    const menu = document.getElementById('leader-menu-floating');
    if (menu) menu.classList.add('hidden');
  }

  function ensureLeaderMenu() {
    let menu = document.getElementById('leader-menu-floating');
    if (menu) return menu;
    menu = document.createElement('div');
    menu.id = 'leader-menu-floating';
    menu.className = 'leader-menu hidden';
    menu.innerHTML = `
      <button type="button" class="menu-danger" data-leader-action="remove">🗑 Удалить из топа</button>
      <button type="button" class="menu-danger" data-leader-action="ban">🚫 Забанить</button>
    `;
    menu.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = e.target.closest && e.target.closest('[data-leader-action]');
      if (!btn) return;
      const userName = menu.dataset.user || '';
      const op = btn.dataset.leaderAction === 'ban' ? 'banViewer' : 'removeViewer';
      runLeaderAction(op, userName);
    });
    document.body.appendChild(menu);
    return menu;
  }

  function openLeaderMenu(btn, userName) {
    const menu = ensureLeaderMenu();
    menu.dataset.user = userName;
    menu.classList.remove('hidden');
    const btnRect = btn.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const gap = 4;
    const spaceBelow = window.innerHeight - btnRect.bottom - gap;
    let top = spaceBelow >= menuRect.height
      ? btnRect.bottom + gap
      : Math.max(gap, btnRect.top - menuRect.height - gap);
    top = Math.max(gap, Math.min(top, window.innerHeight - menuRect.height - gap));
    const left = Math.max(gap, Math.min(btnRect.right - menuRect.width, window.innerWidth - menuRect.width - gap));
    menu.style.top = `${Math.round(top)}px`;
    menu.style.left = `${Math.round(left)}px`;
  }

  document.addEventListener('click', () => closeLeaderMenus());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeLeaderMenus();
  });
  document.addEventListener('scroll', () => closeLeaderMenus(), true);
  window.addEventListener('resize', () => closeLeaderMenus());

  async function runLeaderAction(op, userName) {
    closeLeaderMenus();
    const label = op === 'banViewer'
      ? `Забанить зрителя «${userName}»? Он больше не сможет кормить, играть и покупать награды.`
      : `Удалить зрителя «${userName}» из топа заботы?`;
    if (!window.confirm(label)) return;
    const res = await postJson('/api/admin', { op, user: userName });
    if (res.ok) {
      showBoxFeedback('admin-feedback', `✅ ${res.message}`);
      showFeedback(`✅ ${res.message}`);
    } else {
      showBoxFeedback('admin-feedback', `⚠️ ${res.message || res.error || 'Ошибка'}`, true);
    }
  }

  async function uploadSlotFile(stateKey, file) {
    if (!file) return;
    showBoxFeedback('slots-feedback', `⏳ Загрузка «${file.name}» в слот ${stateKey}...`);
    const reader = new FileReader();
    reader.onload = async () => {
      const res = await postJson(`/api/assets/${stateKey}`, {
        filename: file.name,
        dataUrl: reader.result
      });
      if (res.ok) {
        lastAssetsJson = '';
        renderSlots(res.assets);
        showBoxFeedback('slots-feedback', `✅ Картинка для состояния «${stateKey}» загружена!`);
      } else {
        showBoxFeedback('slots-feedback', `⚠️ ${res.error || 'Не удалось загрузить файл'}`, true);
      }
    };
    reader.onerror = () => {
      showBoxFeedback('slots-feedback', '⚠️ Не удалось прочитать файл с диска', true);
    };
    reader.readAsDataURL(file);
  }

  function initSlotsOnce() {
    const grid = document.getElementById('slots-grid');
    if (slotElements.size > 0) return;

    for (const info of STATE_INFO) {
      const card = document.createElement('div');
      card.className = 'slot-card';
      card.innerHTML = `
        <div>
          <strong>${info.title}</strong>
          <div class="muted">${info.hint}</div>
        </div>
        <label class="check-inline slot-toggle">
          <input type="checkbox" class="slot-enabled" />
          <span>Слот включён</span>
        </label>
        <div class="slot-preview"></div>
        <div class="muted slot-file-info"></div>
        <div class="slot-actions">
          <label class="btn btn-primary btn-small file-btn">
            Загрузить файл
            <input type="file" accept=".png,.gif,.webp,.jpg,.jpeg,.svg" data-state="${info.key}" />
          </label>
          <button type="button" class="btn btn-danger btn-small hidden" data-del="${info.key}">Удалить</button>
        </div>
      `;

      const fileInput = card.querySelector('input[type="file"]');
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        await uploadSlotFile(info.key, file);
      });

      // Поддержка перетаскивания файла на карточку слота
      card.addEventListener('dragover', (e) => {
        e.preventDefault();
        card.classList.add('drag-over');
      });
      card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
      card.addEventListener('drop', async (e) => {
        e.preventDefault();
        card.classList.remove('drag-over');
        const file = e.dataTransfer?.files?.[0];
        await uploadSlotFile(info.key, file);
      });

      const delBtn = card.querySelector('[data-del]');
      delBtn.addEventListener('click', async () => {
        const res = await (await fetch(`/api/assets/${info.key}`, { method: 'DELETE' })).json();
        if (res.ok) {
          lastAssetsJson = '';
          renderSlots(res.assets);
          showBoxFeedback('slots-feedback', `🗑️ Картинка слота «${info.title}» удалена (возвращена заглушка).`);
        }
      });

      slotElements.set(info.key, {
        info,
        preview: card.querySelector('.slot-preview'),
        fileInfo: card.querySelector('.slot-file-info'),
        delBtn,
        toggle: card.querySelector('.slot-enabled')
      });
      grid.appendChild(card);
      const toggleEl = card.querySelector('.slot-enabled');
      if (toggleEl) {
        toggleEl.addEventListener('change', () => saveSlotToggle(info.key, toggleEl.checked));
      }
    }
  }

  function renderSlotToggles() {
    const disabled = new Set(Array.isArray(appData?.config?.overlay?.disabledSlots) ? appData.config.overlay.disabledSlots : []);
    for (const [key, els] of slotElements.entries()) {
      if (!els.toggle) continue;
      els.toggle.checked = !disabled.has(key);
    }
  }

  async function saveSlotToggle(key, enabled) {
    const cfg = appData.config.overlay;
    const disabled = new Set(Array.isArray(cfg.disabledSlots) ? cfg.disabledSlots : []);
    if (enabled) disabled.delete(key);
    else disabled.add(key);
    const res = await postJson('/api/config', { overlay: { disabledSlots: [...disabled] } });
    if (res.ok && res.payload?.config?.overlay) {
      appData.config.overlay.disabledSlots = res.payload.config.overlay.disabledSlots || [];
      showBoxFeedback('slots-feedback', enabled ? `✅ Слот «${key}» включён` : `⏸ Слот «${key}» отключён (в оверлее не используется)`);
    }
  }

  document.getElementById('btn-refresh-slots').addEventListener('click', async () => {
    const res = await (await fetch('/api/assets')).json();
    if (res.ok) {
      lastAssetsJson = '';
      renderSlots(res.assets);
      showBoxFeedback('slots-feedback', '🔄 Список слотов обновлён из папки assets/states/');
    }
  });

  function renderSlots(assets) {
    initSlotsOnce();
    renderSlotToggles();
    const json = JSON.stringify(assets || {});
    if (json === lastAssetsJson) return;
    lastAssetsJson = json;

    for (const [key, els] of slotElements.entries()) {
      const asset = assets?.[key];
      els.preview.innerHTML = '';
      if (asset && asset.url) {
        const img = document.createElement('img');
        img.src = asset.url;
        img.alt = els.info.title;
        els.preview.appendChild(img);
        els.fileInfo.textContent = `Файл: ${asset.filename}`;
        els.delBtn.classList.remove('hidden');
      } else {
        els.preview.innerHTML = `<div><div>Заглушка слота</div><b>${key}.png / .gif / .webp</b></div>`;
        els.fileInfo.textContent = 'Картинка не загружена';
        els.delBtn.classList.add('hidden');
      }
    }
  }

  function populateConfigForms(data) {
    if (configDirty) return;
    const cfg = data.config;
    // Список действий для наград: все действия из ACTION_META + воскрешение
    const rewardActionOptions = [
      ...Object.entries(data.actionMeta || {}).map(([key, meta]) => ({ key, label: `${meta.emoji} ${meta.label}` })),
      { key: 'revive', label: '✨ Воскресить' }
    ];
    const rewardActionOptionsHtml = (selected) => rewardActionOptions
      .map((opt) => `<option value="${opt.key}" ${selected === opt.key ? 'selected' : ''}>${escapeAttr(opt.label)}</option>`)
      .join('');

    // Twitch Chat
    document.getElementById('cfg-chat-enabled').checked = Boolean(cfg.twitch?.chat?.enabled);
    document.getElementById('cfg-chat-channel').value = cfg.twitch?.chat?.channel || '';
    document.getElementById('cfg-chat-reply').checked = cfg.twitch?.chat?.replyInChat !== false;
    document.getElementById('cfg-chat-bot').value = cfg.twitch?.chat?.botUsername || '';
    document.getElementById('cfg-chat-token').value = cfg.twitch?.chat?.oauthToken || '';

    // Channel Points
    document.getElementById('cfg-es-enabled').checked = Boolean(cfg.twitch?.channelPoints?.enabled);
    document.getElementById('cfg-es-client').value = cfg.twitch?.channelPoints?.clientId || '';
    document.getElementById('cfg-es-token').value = cfg.twitch?.channelPoints?.oauthToken || '';
    document.getElementById('cfg-webhook-secret').value = cfg.twitch?.webhook?.secret || '';
    document.getElementById('cfg-es-reply').checked = cfg.twitch?.channelPoints?.replyInChat !== false;

    const rMapGrid = document.getElementById('reward-map-grid');
    rMapGrid.innerHTML = '';
    const rewardMap = cfg.twitch?.channelPoints?.rewardMap || {};
    const rewardCosts = cfg.twitch?.channelPoints?.rewardCosts || {};
    const defaultCostByAction = { feed: 100, drink: 100, play: 150, sleep: 200, pet: 50, wash: 100, heal: 150, gift: 120, revive: 500 };
    const customRewards = Array.isArray(cfg.twitch?.channelPoints?.customRewards) ? cfg.twitch.channelPoints.customRewards : [];
    const customByTitle = new Map(customRewards.map((r) => [String(r.title || '').trim().toLowerCase(), r]));
    const disabledRewards = new Set((Array.isArray(cfg.twitch?.channelPoints?.disabledRewards) ? cfg.twitch.channelPoints.disabledRewards : []).map((t) => String(t || '').trim().toLowerCase()));
    for (const [rewardTitle, actionKey] of Object.entries(rewardMap)) {
      const costVal = rewardCosts[rewardTitle] ?? defaultCostByAction[actionKey] ?? 100;
      const custom = customByTitle.get(String(rewardTitle).trim().toLowerCase());
      const isEnabled = !disabledRewards.has(String(rewardTitle).trim().toLowerCase());
      const row = document.createElement('div');
      row.className = 'reward-map-row';
      if (!isEnabled) row.classList.add('is-disabled');
      if (custom) {
        row.dataset.customReward = rewardTitle;
        row.innerHTML = `
          <label class="rm-toggle" title="Включить/отключить награду"><input type="checkbox" class="rm-enabled" ${isEnabled ? 'checked' : ''} /></label>
          <input type="text" class="rm-title" value="${escapeAttr(rewardTitle)}" placeholder="Название награды на Twitch" />
          <select class="rm-action">
            ${rewardActionOptionsHtml(actionKey)}
          </select>
          <input type="number" class="rm-cost" min="1" max="1000000" step="1" value="${costVal}" title="Цена награды в баллах канала" placeholder="Цена" />
          <button type="button" class="btn btn-small btn-danger" data-rm-remove="${escapeAttr(rewardTitle)}" title="Удалить награду">🗑</button>
        `;
        rMapGrid.appendChild(row);
        continue;
      }
      row.innerHTML = `
        <label class="rm-toggle" title="Включить/отключить награду"><input type="checkbox" class="rm-enabled" ${isEnabled ? 'checked' : ''} /></label>
        <input type="text" class="rm-title" value="${rewardTitle}" placeholder="Название награды на Twitch" />
        <select class="rm-action">
          ${rewardActionOptionsHtml(actionKey)}
        </select>
        <input type="number" class="rm-cost" min="1" max="1000000" step="1" value="${costVal}" title="Цена награды в баллах канала" placeholder="Цена" />
      `;
      rMapGrid.appendChild(row);
    }
    // Удаление пользовательской награды из формы
    rMapGrid.querySelectorAll('[data-rm-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const title = btn.dataset.rmRemove;
        const cp = appData.config.twitch.channelPoints;
        cp.customRewards = (Array.isArray(cp.customRewards) ? cp.customRewards : []).filter(
          (r) => String(r.title || '').trim().toLowerCase() !== String(title).trim().toLowerCase()
        );
        if (cp.rewardMap) delete cp.rewardMap[title];
        if (cp.rewardCosts) delete cp.rewardCosts[title];
        configDirty = false;
        populateConfigForms(appData);
        configDirty = true;
      });
    });
    // Добавление новой награды
    const addRewardBtn = document.getElementById('btn-reward-add');
    if (addRewardBtn && !addRewardBtn.dataset.bound) {
      addRewardBtn.dataset.bound = '1';
      addRewardBtn.addEventListener('click', () => {
        const cp = appData.config.twitch.channelPoints;
        cp.rewardMap = cp.rewardMap || {};
        cp.rewardCosts = cp.rewardCosts || {};
        cp.customRewards = Array.isArray(cp.customRewards) ? cp.customRewards : [];
        let n = 1;
        let title = `Новая награда ${n}`;
        const existing = new Set(Object.keys(cp.rewardMap).map((t) => t.toLowerCase()));
        while (existing.has(title.toLowerCase())) { n++; title = `Новая награда ${n}`; }
        cp.rewardMap[title] = 'pet';
        cp.rewardCosts[title] = 100;
        cp.customRewards.push({ title, action: 'pet', cost: 100 });
        configDirty = false;
        populateConfigForms(appData);
        configDirty = true;
      });
    }

    // Balance & Cooldowns
    document.getElementById('cfg-pet-name').value = cfg.pet?.name || 'Пиксель';
    document.getElementById('cfg-cd-global').value = cfg.cooldowns?.globalAnyActionSec ?? 3;
    document.getElementById('cfg-cd-user').value = cfg.cooldowns?.perUserSec ?? 45;
    document.getElementById('cfg-cd-bypass-points').checked = Boolean(cfg.cooldowns?.channelPointsBypassCooldown);

    const actGrid = document.getElementById('action-settings-grid');
    actGrid.innerHTML = '';
    for (const [actKey, meta] of Object.entries(data.actionMeta || {})) {
      const cdVal = cfg.cooldowns?.perActionSec?.[actKey] ?? 15;
      const cmds = (cfg.commands?.[actKey] || []).join(', ');
      const el1 = document.createElement('label');
      el1.innerHTML = `<span>${meta.emoji} ${meta.label} — откат (сек):</span><input type="number" min="0" max="600" data-act-cd="${actKey}" value="${cdVal}" />`;
      const el2 = document.createElement('label');
      el2.innerHTML = `<span>Команды чата (через запятую):</span><input type="text" data-act-cmd="${actKey}" value="${cmds}" />`;
      actGrid.appendChild(el1);
      actGrid.appendChild(el2);
    }

    document.getElementById('cfg-decay-satiety').value = cfg.pet?.decayPerMinute?.satiety ?? 1.6;
    document.getElementById('cfg-decay-hydration').value = cfg.pet?.decayPerMinute?.hydration ?? 2.1;
    document.getElementById('cfg-decay-mood').value = cfg.pet?.decayPerMinute?.mood ?? 1.2;
    document.getElementById('cfg-decay-energy').value = cfg.pet?.decayPerMinute?.energy ?? 1.4;
    document.getElementById('cfg-decay-cleanliness').value = cfg.pet?.decayPerMinute?.cleanliness ?? 1.3;
    document.getElementById('cfg-decay-health').value = cfg.pet?.decayPerMinute?.health ?? 0.5;
    document.getElementById('cfg-feat-cleanliness').checked = Boolean(cfg.pet?.features?.cleanliness);
    document.getElementById('cfg-feat-health').checked = Boolean(cfg.pet?.features?.health);
    document.getElementById('cfg-health-sickdecay').value = cfg.pet?.health?.sickDecayPerMinute ?? 0.4;
    document.getElementById('cfg-health-sickthr').value = cfg.pet?.health?.sickThreshold ?? 45;
    document.getElementById('cfg-health-recoverthr').value = cfg.pet?.health?.recoverThreshold ?? 85;

    // Случайные события
    const reCfg = cfg.pet?.randomEvents || {};
    document.getElementById('cfg-re-enabled').checked = reCfg.enabled !== false;
    document.getElementById('cfg-re-sleep').checked = Boolean(reCfg.allowWhileSleeping);
    document.getElementById('cfg-re-interval').value = cfg.pet?.randomEventIntervalSec ?? 120;
    document.getElementById('cfg-re-chance').value = Math.round((cfg.pet?.randomEventChance ?? 0.35) * 100);
    const reGrid = document.getElementById('random-events-grid');
    reGrid.innerHTML = '';
    const reWeights = reCfg.weights || {};
    const customEvents = Array.isArray(reCfg.custom) ? reCfg.custom : [];
    const customById = new Map(customEvents.map((e) => [e.id, e]));
    const builtinCatalog = (data.randomEventsCatalog || []).map((e) => ({ ...e, isCustom: false }));
    const customCatalog = customEvents.map((e) => ({ ...e, isCustom: true }));
    for (const ev of [...builtinCatalog, ...customCatalog]) {
      const weightVal = reWeights[ev.id] === undefined ? 1 : reWeights[ev.id];
      const deltasText = Object.entries(ev.deltas || {})
        .map(([k, v]) => `${({ satiety: '🍕', hydration: '💧', mood: '💖', energy: '⚡', cleanliness: '🧼', health: '❤️' }[k] || k)}${v > 0 ? '+' : ''}${v}`)
        .join(' ');
      const row = document.createElement('div');
      row.className = 'event-weight-row';
      if (ev.isCustom) {
        const d = ev.deltas || {};
        row.classList.add('event-custom-row');
        if (weightVal <= 0) row.classList.add('is-disabled');
        if (weightVal <= 0) row.classList.add('is-disabled');
        row.dataset.customEvent = ev.id;
        row.innerHTML = `
          <div class="ew-info">
            <label class="ew-enable">
              <input type="checkbox" class="ev-enabled-custom" ${weightVal > 0 ? 'checked' : ''} title="Включить/отключить событие" />
              <span class="muted">вкл</span>
            </label>
            <input type="text" class="ev-title" value="${escapeAttr(ev.title)}" placeholder="Название события" maxlength="80" />
            <input type="text" class="ev-text" value="${escapeAttr(ev.text)}" placeholder="Текст события ({pet} — имя питомца)" maxlength="300" />
            <div class="ev-deltas">
              <label>🍕<input type="number" class="ev-delta" data-delta="satiety" min="-100" max="100" value="${d.satiety ?? 0}" /></label>
              <label>💧<input type="number" class="ev-delta" data-delta="hydration" min="-100" max="100" value="${d.hydration ?? 0}" /></label>
              <label>💖<input type="number" class="ev-delta" data-delta="mood" min="-100" max="100" value="${d.mood ?? 0}" /></label>
              <label>⚡<input type="number" class="ev-delta" data-delta="energy" min="-100" max="100" value="${d.energy ?? 0}" /></label>
              <label>🧼<input type="number" class="ev-delta" data-delta="cleanliness" min="-100" max="100" value="${d.cleanliness ?? 0}" title="Чистота (если показатель включён)" /></label>
              <label>❤️<input type="number" class="ev-delta" data-delta="health" min="-100" max="100" value="${d.health ?? 0}" title="Здоровье (если показатель включён)" /></label>
              <select class="ev-rarity">
                <option value="common" ${ev.rarity === 'common' ? 'selected' : ''}>обычное</option>
                <option value="crit" ${ev.rarity === 'crit' ? 'selected' : ''}>КРИТ</option>
                <option value="quirky" ${ev.rarity === 'quirky' ? 'selected' : ''}>сюрприз</option>
                <option value="fail" ${ev.rarity === 'fail' ? 'selected' : ''}>неудача</option>
              </select>
            </div>
          </div>
          <label class="ew-weight">
            <span>Вес:</span>
            <input type="number" min="0" max="100" step="1" data-re-weight="${ev.id}" value="${weightVal}" />
          </label>
          <div class="ew-actions">
            <button type="button" class="btn btn-small" data-re-trigger="${ev.id}">▶ Тест</button>
            <button type="button" class="btn btn-small btn-danger" data-re-remove="${ev.id}" title="Удалить событие">🗑</button>
          </div>
        `;
        reGrid.appendChild(row);
        const cbC = row.querySelector('.ev-enabled-custom');
        const wC = row.querySelector('[data-re-weight]');
        if (cbC && wC) {
          cbC.addEventListener('change', () => {
            if (!cbC.checked) {
              wC.dataset.prev = wC.value && Number(wC.value) > 0 ? wC.value : '1';
              wC.value = '0';
              wC.disabled = true;
              row.classList.add('is-disabled');
            } else {
              wC.disabled = false;
              wC.value = wC.dataset.prev || '1';
              row.classList.remove('is-disabled');
            }
            configDirty = true;
          });
        }
        continue;
      }
      row.innerHTML = `
        <div class="ew-info">
          <label class="ew-enable">
            <input type="checkbox" class="ev-enabled" ${weightVal > 0 ? 'checked' : ''} title="Включить/отключить событие" />
            <b>${escapeAttr(ev.title)}</b>
          </label>
          <span class="muted">${deltasText}</span>
        </div>
        <label class="ew-weight">
          <span>Вес:</span>
          <input type="number" min="0" max="100" step="1" data-re-weight="${ev.id}" value="${weightVal}" ${weightVal > 0 ? '' : 'disabled'} />
        </label>
        <button type="button" class="btn btn-small" data-re-trigger="${ev.id}">▶ Тест</button>
      `;
      reGrid.appendChild(row);
      const cb = row.querySelector('.ev-enabled');
      const weightInput = row.querySelector('[data-re-weight]');
      if (cb && weightInput) {
        cb.addEventListener('change', () => {
          if (!cb.checked) {
            weightInput.dataset.prev = weightInput.value && Number(weightInput.value) > 0 ? weightInput.value : '1';
            weightInput.value = '0';
            weightInput.disabled = true;
            row.classList.add('is-disabled');
          } else {
            weightInput.disabled = false;
            weightInput.value = weightInput.dataset.prev || '1';
            row.classList.remove('is-disabled');
          }
          configDirty = true;
        });
      }
    }
    if (!reGrid.children.length) {
      reGrid.innerHTML = '<div class="muted">Каталог событий не загружен.</div>';
    }
    // Удаление пользовательского события из формы (сохранится после «Сохранить»)
    reGrid.querySelectorAll('[data-re-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.reRemove;
        const evCfg = appData.config.pet.randomEvents;
        evCfg.custom = (Array.isArray(evCfg.custom) ? evCfg.custom : []).filter((e) => e.id !== id);
        if (evCfg.weights) delete evCfg.weights[id];
        configDirty = false;
        populateConfigForms(appData);
        configDirty = true;
      });
    });
    // Кнопка «Добавить событие»
    const addEventBtn = document.getElementById('btn-re-add');
    if (addEventBtn && !addEventBtn.dataset.bound) {
      addEventBtn.dataset.bound = '1';
      addEventBtn.addEventListener('click', () => {
        const evCfg = appData.config.pet.randomEvents;
        const custom = Array.isArray(evCfg.custom) ? evCfg.custom : [];
        const id = `custom_${Date.now().toString(36)}`;
        custom.push({ id, title: 'Новое событие', text: '{pet} что-то учудил(а)!', rarity: 'common', deltas: { satiety: 0, hydration: 0, mood: 5, energy: 0, cleanliness: 0, health: 0 } });
        evCfg.custom = custom;
        evCfg.weights = { ...(evCfg.weights || {}), [id]: 1 };
        configDirty = false;
        populateConfigForms(appData);
        configDirty = true;
      });
    }
    reGrid.querySelectorAll('[data-re-trigger]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await postJson('/api/admin', { op: 'randomEvent', eventId: btn.dataset.reTrigger });
        if (res.ok && res.event) {
          showBoxFeedback('admin-feedback', `🎲 ${res.event.title}: ${res.event.message}`);
          showFeedback(`🎲 ${res.event.title}: ${res.event.message}`);
        } else {
          showBoxFeedback('admin-feedback', `🎲 Не удалось запустить событие: ${res.message || res.error || 'ошибка'}`, true);
        }
      });
    });

    document.getElementById('cfg-death-enabled').checked = Boolean(cfg.death?.enabled);
    document.getElementById('cfg-death-threshold').value = cfg.death?.criticalThreshold ?? 0;
    document.getElementById('cfg-death-grace').value = cfg.death?.gracePeriodSec ?? 90;
    document.getElementById('cfg-death-autorevive').value = cfg.death?.autoReviveSec ?? 0;
    document.getElementById('cfg-death-revivetop').value = cfg.death?.reviveTopLimit ?? 3;
    document.getElementById('cfg-death-revivepct').value = cfg.death?.reviveNeedsPercent ?? 55;
    document.getElementById('cfg-cmd-revive').value = (cfg.commands?.revive || ['!воскресить']).join(', ');
    document.getElementById('cfg-death-phrase').value = cfg.death?.phrase ?? 'ты же можешь меня спасти, правда?';
    document.getElementById('cfg-death-grayscale').checked = cfg.death?.grayscale !== false;

    document.getElementById('cfg-ov-compact').checked = Boolean(cfg.overlay?.compactMode);
    document.getElementById('cfg-ov-feed').checked = cfg.overlay?.showFeed !== false;
    document.getElementById('cfg-ov-cmds').checked = cfg.overlay?.showCommands !== false;
    document.getElementById('cfg-ov-cds').checked = cfg.overlay?.showCooldowns !== false;
    document.getElementById('cfg-ov-actionslot').value = cfg.overlay?.actionSlotSec ?? 5;
    document.getElementById('cfg-ov-thememode').value = cfg.overlay?.themeMode || 'auto';
    document.getElementById('cfg-ov-theme').value = cfg.overlay?.theme || 'newyear';
    document.getElementById('cfg-pet-birthday').value = cfg.pet?.birthday || '';
    // Тема для панели: из снапшота (учитывает авто/ручной режим)
    const dashTheme = data.snapshot?.theme || (cfg.overlay?.themeMode === 'manual' ? cfg.overlay?.theme : null);
    applyDashNewYear(dashTheme);
  }

  // Пометка формы как редактируемой при вводе
  ['tab-twitch', 'tab-balance'].forEach((id) => {
    document.getElementById(id).addEventListener('input', () => { configDirty = true; });
  });

  function collectRewardMap() {
    const rewardMap = {};
    document.querySelectorAll('.reward-map-row').forEach((row) => {
      const title = row.querySelector('.rm-title').value.trim();
      const action = row.querySelector('.rm-action').value;
      if (title) rewardMap[title] = action;
    });
    return rewardMap;
  }

  function collectRewardCosts() {
    const rewardCosts = {};
    document.querySelectorAll('.reward-map-row').forEach((row) => {
      const title = row.querySelector('.rm-title').value.trim();
      const costEl = row.querySelector('.rm-cost');
      const cost = Math.round(Number(costEl?.value));
      if (title && Number.isFinite(cost) && cost > 0) rewardCosts[title] = Math.min(1000000, cost);
    });
    return rewardCosts;
  }

  function collectCustomRewards() {
    const custom = [];
    document.querySelectorAll('.reward-map-row[data-custom-reward]').forEach((row) => {
      const title = row.querySelector('.rm-title').value.trim();
      const action = row.querySelector('.rm-action').value;
      const cost = Math.round(Number(row.querySelector('.rm-cost')?.value));
      if (title) custom.push({ title, action, cost: Number.isFinite(cost) && cost > 0 ? Math.min(1000000, cost) : 100 });
    });
    return custom;
  }

  function collectDisabledRewards() {
    const disabled = [];
    document.querySelectorAll('.reward-map-row').forEach((row) => {
      const toggle = row.querySelector('.rm-enabled');
      const title = row.querySelector('.rm-title')?.value.trim();
      if (toggle && !toggle.checked && title) disabled.push(title);
    });
    return disabled;
  }

  function applyRewardButton(data) {
    const btn = document.getElementById('btn-rewards-toggle');
    const status = document.getElementById('rewards-toggle-status');
    const mode = data?.mode || 'add';
    btn.dataset.mode = mode;
    btn.classList.remove('btn-accent', 'btn-danger', 'btn-secondary');
    if (mode === 'remove') {
      btn.textContent = 'Удалить награды с канала';
      btn.classList.add('btn-danger');
    } else if (mode === 'update') {
      btn.textContent = 'Обновить цены наград';
      btn.classList.add('btn-accent');
    } else if (mode === 'blocked') {
      btn.textContent = 'Награды уже на канале';
      btn.classList.add('btn-secondary');
    } else {
      btn.textContent = 'Добавить награды на канал';
      btn.classList.add('btn-accent');
    }
    status.textContent = data?.message || '';
  }

  let loginPollTimer = null;
  let loginPollBusy = false;

  function stopLoginPolling() {
    if (loginPollTimer) {
      clearInterval(loginPollTimer);
      loginPollTimer = null;
    }
    loginPollBusy = false;
  }

  async function startTwitchLogin() {
    const btn = document.getElementById('btn-twitch-login');
    const box = document.getElementById('twitch-login-box');
    const codeEl = document.getElementById('twitch-login-code');
    const linkEl = document.getElementById('twitch-login-link');
    const hintEl = document.getElementById('twitch-login-hint');
    const resultBox = document.getElementById('rewards-toggle-result');

    stopLoginPolling();
    btn.disabled = true;
    btn.textContent = '⏳ Получаю код...';
    const clientId = document.getElementById('cfg-es-client').value.trim();
    const res = await postJson('/api/twitch/auth/start', { clientId });
    btn.disabled = false;
    btn.textContent = '🔑 Войти через Twitch';

    if (!res.ok) {
      box.classList.add('hidden');
      resultBox.textContent = res.message || res.error || 'Не удалось начать вход через Twitch';
      resultBox.className = 'feedback err';
      return;
    }

    resultBox.className = 'feedback hidden';
    box.classList.remove('hidden');
    codeEl.textContent = res.userCode;
    linkEl.href = res.verificationUri || 'https://www.twitch.tv/activate';
    hintEl.textContent = `Открой ссылку, введи код ${res.userCode} и подтверди доступ. Жду подтверждения...`;
    try {
      window.open(res.verificationUri, '_blank', 'noopener');
    } catch {}

    loginPollTimer = setInterval(async () => {
      if (loginPollBusy) return;
      loginPollBusy = true;
      try {
        const poll = await postJson('/api/twitch/auth/poll', {});
        if (!poll.ok) {
          if (poll.status === 'pending') return;
          stopLoginPolling();
          box.classList.add('hidden');
          resultBox.textContent = poll.message || 'Не удалось войти через Twitch';
          resultBox.className = 'feedback err';
          return;
        }
        if (poll.status === 'ok') {
          stopLoginPolling();
          box.classList.add('hidden');
          resultBox.textContent = '✅ Вход выполнен! Токен с правами на награды сохранён. Теперь нажми «Добавить награды на канал».';
          resultBox.className = 'feedback';
          configDirty = false;
          try {
            const state = await (await fetch('/api/state')).json();
            render(state);
          } catch {}
          await refreshRewardButton();
        }
      } finally {
        loginPollBusy = false;
      }
    }, 2000);
  }

  document.getElementById('btn-twitch-login').addEventListener('click', startTwitchLogin);

  async function refreshRewardButton() {
    const status = document.getElementById('rewards-toggle-status');
    status.textContent = 'Проверяю награды на канале...';
    try {
      const res = await fetch('/api/twitch/rewards');
      const data = await res.json();
      applyRewardButton(data);
    } catch (err) {
      status.textContent = `Не удалось проверить награды: ${err.message}`;
    }
  }

  document.getElementById('btn-rewards-toggle').addEventListener('click', async () => {
    const btn = document.getElementById('btn-rewards-toggle');
    const box = document.getElementById('rewards-toggle-result');
    const removing = btn.dataset.mode === 'remove';
    btn.disabled = true;
    box.textContent = removing ? 'Удаляю награды с канала...' : 'Добавляю награды на канал...';
    box.className = 'feedback';
    const res = await postJson('/api/twitch/rewards', {
      clientId: document.getElementById('cfg-es-client').value.trim(),
      oauthToken: document.getElementById('cfg-es-token').value.trim(),
      rewardMap: collectRewardMap(),
      rewardCosts: collectRewardCosts(),
      customRewards: collectCustomRewards(),
      disabledRewards: collectDisabledRewards()
    });
    box.textContent = res.message || (res.ok ? 'Готово' : 'Не получилось');
    box.className = res.ok ? 'feedback' : 'feedback err';
    btn.disabled = false;
    configDirty = false;
    await refreshRewardButton();
  });

  document.getElementById('btn-save-twitch').addEventListener('click', async () => {
    const rewardMap = collectRewardMap();
    const rewardCosts = collectRewardCosts();
    const customRewards = collectCustomRewards();
    const disabledRewards = collectDisabledRewards();

    await postJson('/api/config', {
      twitch: {
        chat: {
          enabled: document.getElementById('cfg-chat-enabled').checked,
          channel: document.getElementById('cfg-chat-channel').value.trim(),
          replyInChat: document.getElementById('cfg-chat-reply').checked,
          botUsername: document.getElementById('cfg-chat-bot').value.trim(),
          oauthToken: document.getElementById('cfg-chat-token').value.trim()
        },
        channelPoints: {
          enabled: document.getElementById('cfg-es-enabled').checked,
          clientId: document.getElementById('cfg-es-client').value.trim(),
          oauthToken: document.getElementById('cfg-es-token').value.trim(),
          rewardMap,
          rewardCosts,
          customRewards,
          disabledRewards,
          replyInChat: document.getElementById('cfg-es-reply').checked
        },
        webhook: {
          secret: document.getElementById('cfg-webhook-secret').value.trim()
        }
      }
    });
    configDirty = false;
    alert('Настройки Twitch сохранены, соединения обновлены!');
  });

  document.getElementById('btn-save-balance').addEventListener('click', async () => {
    const perActionSec = {};
    document.querySelectorAll('[data-act-cd]').forEach((el) => {
      perActionSec[el.dataset.actCd] = Math.max(0, Number(el.value) || 0);
    });
    const commands = {};
    document.querySelectorAll('[data-act-cmd]').forEach((el) => {
      commands[el.dataset.actCmd] = el.value.split(',').map((s) => s.trim()).filter(Boolean);
    });
    const reviveCmds = document.getElementById('cfg-cmd-revive').value.split(',').map((s) => s.trim()).filter(Boolean);
    if (reviveCmds.length > 0) commands.revive = reviveCmds;

    await postJson('/api/config', {
      pet: {
        name: document.getElementById('cfg-pet-name').value.trim() || 'Пиксель',
        birthday: (() => {
          const raw = document.getElementById('cfg-pet-birthday').value.trim();
          const m = raw.match(/^(\d{1,2})-(\d{1,2})$/);
          if (!m) return '';
          const mm = Number(m[1]);
          const dd = Number(m[2]);
          if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return '';
          return `${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
        })(),
        decayPerMinute: {
          satiety: Number(document.getElementById('cfg-decay-satiety').value) || 0,
          hydration: Number(document.getElementById('cfg-decay-hydration').value) || 0,
          mood: Number(document.getElementById('cfg-decay-mood').value) || 0,
          energy: Number(document.getElementById('cfg-decay-energy').value) || 0,
          cleanliness: Number(document.getElementById('cfg-decay-cleanliness').value) || 0,
          health: Math.max(0, Math.min(20, Number(document.getElementById('cfg-decay-health').value) || 0))
        },
        features: {
          cleanliness: document.getElementById('cfg-feat-cleanliness').checked,
          health: document.getElementById('cfg-feat-health').checked
        },
        health: (() => {
          const sickThr = Math.max(1, Math.min(99, Math.round(Number(document.getElementById('cfg-health-sickthr').value) || 45)));
          const recoverThr = Math.max(sickThr + 1, Math.min(100, Math.round(Number(document.getElementById('cfg-health-recoverthr').value) || 85)));
          return {
            sickDecayPerMinute: Math.max(0, Math.min(20, Number(document.getElementById('cfg-health-sickdecay').value) || 0)),
            sickThreshold: sickThr,
            recoverThreshold: recoverThr
          };
        })(),
        randomEventIntervalSec: Math.max(15, Number(document.getElementById('cfg-re-interval').value) || 120),
        randomEventChance: Math.max(0, Math.min(100, Number(document.getElementById('cfg-re-chance').value) || 0)) / 100,
        randomEvents: {
          enabled: document.getElementById('cfg-re-enabled').checked,
          allowWhileSleeping: document.getElementById('cfg-re-sleep').checked,
          custom: (() => {
            const list = [];
            document.querySelectorAll('[data-custom-event]').forEach((row) => {
              const deltas = {};
              row.querySelectorAll('.ev-delta').forEach((inp) => {
                const v = Number(inp.value);
                deltas[inp.dataset.delta] = Number.isFinite(v) ? Math.max(-100, Math.min(100, Math.round(v))) : 0;
              });
              const title = row.querySelector('.ev-title')?.value.trim() || '';
              const text = row.querySelector('.ev-text')?.value.trim() || '';
              if (!title || !text) return;
              list.push({
                id: row.dataset.customEvent,
                title,
                text,
                rarity: row.querySelector('.ev-rarity')?.value || 'common',
                deltas
              });
            });
            return list;
          })(),
          weights: (() => {
            const weights = {};
            document.querySelectorAll('[data-re-weight]').forEach((el) => {
              weights[el.dataset.reWeight] = Math.max(0, Number(el.value) || 0);
            });
            return weights;
          })()
        }
      },
      death: {
        enabled: document.getElementById('cfg-death-enabled').checked,
        criticalThreshold: Math.max(0, Math.min(20, Number(document.getElementById('cfg-death-threshold').value) || 0)),
        gracePeriodSec: Math.max(0, Number(document.getElementById('cfg-death-grace').value) || 0),
        autoReviveSec: Math.max(0, Number(document.getElementById('cfg-death-autorevive').value) || 0),
        reviveTopLimit: Math.max(0, Math.min(100, Math.round(Number(document.getElementById('cfg-death-revivetop').value) || 0))),
        reviveNeedsPercent: Math.max(10, Math.min(100, Number(document.getElementById('cfg-death-revivepct').value) || 55)),
        phrase: document.getElementById('cfg-death-phrase').value.trim().slice(0, 160),
        grayscale: document.getElementById('cfg-death-grayscale').checked
      },
      cooldowns: {
        globalAnyActionSec: Math.max(0, Number(document.getElementById('cfg-cd-global').value) || 0),
        perUserSec: Math.max(0, Number(document.getElementById('cfg-cd-user').value) || 0),
        perActionSec,
        channelPointsBypassCooldown: document.getElementById('cfg-cd-bypass-points').checked
      },
      commands,
      overlay: {
        compactMode: document.getElementById('cfg-ov-compact').checked,
        showFeed: document.getElementById('cfg-ov-feed').checked,
        showCommands: document.getElementById('cfg-ov-cmds').checked,
        showCooldowns: document.getElementById('cfg-ov-cds').checked,
        actionSlotSec: Math.max(1, Math.min(60, Number(document.getElementById('cfg-ov-actionslot').value) || 5)),
        themeMode: document.getElementById('cfg-ov-thememode').value,
        theme: document.getElementById('cfg-ov-theme').value
      }
    });
    configDirty = false;
    alert('Настройки экономики и оверлея сохранены!');
  });

  document.getElementById('btn-reset-economy').addEventListener('click', async () => {
    if (!window.confirm('Сбросить настройки экономики к значениям по умолчанию?\n\nБудут сброшены: откаты, команды чата, скорость падения потребностей, дополнительные показатели (чистота/здоровье), настройки здоровья и болезни, настройки смерти и воскрешения.\n\nНастройки случайных событий (включая свои события и веса), имя и дата рождения питомца, настройки оверлея и Twitch не изменятся.')) return;
    const res = await postJson('/api/admin', { op: 'resetEconomy' });
    if (res.ok) {
      configDirty = false;
      if (res.payload) {
        appData = res.payload;
        render(res.payload);
      } else {
        populateConfigForms(appData);
      }
      showBoxFeedback('admin-feedback', '♻️ Настройки экономики сброшены к значениям по умолчанию (случайные события сохранены).');
      showFeedback('♻️ Настройки экономики сброшены к значениям по умолчанию (случайные события сохранены).');
    } else {
      showBoxFeedback('admin-feedback', `⚠️ Не удалось сбросить экономику: ${res.error || 'ошибка'}`, true);
    }
  });

  document.getElementById('btn-twitch-ping').addEventListener('click', async () => {
    const box = document.getElementById('diag-result');
    box.textContent = 'Отправка PING в Twitch IRC...';
    box.className = 'feedback';
    const res = await postJson('/api/twitch/ping', {});
    if (res.ok) {
      const st = res.status || {};
      box.textContent = `✅ Связь с Twitch IRC подтверждена! Пинг: ${res.pingMs} мс · Канал: #${st.channel} · JOIN: ${st.joined ? 'подтверждён' : 'ожидание'} · Сообщений увидено: ${st.messagesSeen ?? 0}`;
      box.className = 'feedback';
    } else {
      box.textContent = `⚠️ ${res.error || 'Не удалось проверить связь'}`;
      box.className = 'feedback err';
    }
  });

  document.getElementById('btn-twitch-test-msg').addEventListener('click', async () => {
    const box = document.getElementById('diag-result');
    const res = await postJson('/api/twitch/test-message', {});
    if (res.ok) {
      box.textContent = `💬 Тестовое сообщение отправлено в #${res.channel}: «${res.text}»`;
      box.className = 'feedback';
    } else {
      box.textContent = `ℹ️ ${res.error || 'Ошибка отправки'}`;
      box.className = 'feedback err';
    }
  });

  function renderTwitchDiagnostics(chat) {
    const wsEl = document.getElementById('diag-ws');
    const joinEl = document.getElementById('diag-join');
    const msgsEl = document.getElementById('diag-msgs');
    const pingEl = document.getElementById('diag-ping');
    const listEl = document.getElementById('twitch-live-chat');

    wsEl.textContent = chat.connected ? 'Подключён' : chat.connecting ? 'Подключение...' : 'Откл';
    joinEl.textContent = chat.joined ? `Да (#${chat.channel})` : chat.connected ? 'Ожидание...' : 'Нет';
    msgsEl.textContent = `${chat.messagesSeen ?? 0} (команд: ${chat.commandsSeen ?? 0})`;
    pingEl.textContent = chat.lastPingMs != null ? `${chat.lastPingMs} мс` : '—';

    listEl.innerHTML = '';
    const messages = chat.recentMessages || [];
    if (messages.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'muted';
      empty.textContent = chat.connected
        ? 'Ожидаю сообщений из чата Twitch... Напиши любое сообщение в чат канала.'
        : 'Подключи чат Twitch выше, чтобы видеть входящие сообщения в реальном времени.';
      listEl.appendChild(empty);
      return;
    }

    for (const m of messages) {
      const row = document.createElement('div');
      row.className = `live-chat-row${m.command ? ' is-cmd' : ''}`;

      const left = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = `${m.user}: `;
      const msgText = document.createElement('span');
      msgText.textContent = m.text;
      left.appendChild(strong);
      left.appendChild(msgText);

      if (m.command) {
        const tag = document.createElement('span');
        tag.className = 'cmd-tag';
        tag.textContent = `[команда: ${m.command}]`;
        left.appendChild(tag);
      }

      const time = document.createElement('span');
      time.className = 'muted';
      time.textContent = new Date(m.timestamp).toLocaleTimeString('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });

      row.appendChild(left);
      row.appendChild(time);
      listEl.appendChild(row);
    }
  }

  function render(data) {
    appData = data;
    const { snapshot, twitch, assets } = data;

    // Статус Twitch
    const chatBadge = document.getElementById('badge-chat');
    const chat = twitch?.chat || {};
    if (chat.connected) {
      const joinTag = chat.joined ? `вижу: ${chat.messagesSeen ?? 0}` : 'вход...';
      chatBadge.textContent = `Chat: #${chat.channel} (${joinTag})`;
      chatBadge.className = chat.joined ? 'conn-badge on' : 'conn-badge warn';
    } else if (chat.enabled) {
      chatBadge.textContent = chat.lastError ? 'Chat: Ошибка' : 'Chat: Подключение...';
      chatBadge.className = 'conn-badge warn';
    } else {
      chatBadge.textContent = 'Chat: Откл';
      chatBadge.className = 'conn-badge off';
    }
    document.getElementById('twitch-chat-detail').textContent =
      (chat.lastError || (chat.joined ? `Канал #${chat.channel} подтверждён` : chat.connected ? `Подключен к #${chat.channel}` : '')) || '';
    const chatDetailEl = document.getElementById('twitch-chat-detail');
    if (chatDetailEl && chatDetailEl.textContent) chatDetailEl.textContent = ` · ${chatDetailEl.textContent}`;
    renderTwitchDiagnostics(chat);

    const esBadge = document.getElementById('badge-eventsub');
    const es = twitch?.eventSub || {};
    if (es.subscribed) {
      esBadge.textContent = `Баллы: ${es.broadcasterLogin || 'Активно'}`;
      esBadge.className = 'conn-badge on';
    } else if (es.enabled) {
      esBadge.textContent = es.lastError ? 'Баллы: Ошибка' : 'Баллы: Подключение...';
      esBadge.className = 'conn-badge warn';
    } else {
      esBadge.textContent = 'Баллы: Откл';
      esBadge.className = 'conn-badge off';
    }
    const esDetailText = es.lastError || (es.subscribed ? 'Подписка EventSub активна' : '');
    const esDetailEl = document.getElementById('twitch-es-detail');
    if (esDetailEl) esDetailEl.textContent = esDetailText ? ` · ${esDetailText}` : '';
    const esStatusEl = document.getElementById('twitch-es-status');
    if (esStatusEl) esStatusEl.textContent = esDetailText;

    // Скорость симуляции
    document.getElementById('sim-speed-pill').textContent = snapshot.paused ? 'На паузе' : `Скорость: x${snapshot.timeScale}`;
    document.querySelectorAll('[data-scale]').forEach((btn) => {
      const s = Number(btn.dataset.scale);
      const isActive = snapshot.paused ? s === 0 : !snapshot.paused && snapshot.timeScale === s;
      btn.classList.toggle('active', isActive);
    });

    // Ползунки и имя питомца
    if (!nameEditing) {
      quickNameEl.value = snapshot.petName || data.config?.pet?.name || 'Пиксель';
    }
    if (!sliderDragging) {
      for (const key of ['satiety', 'hydration', 'mood', 'energy']) {
        const val = Math.round(snapshot.needs[key] ?? 0);
        document.getElementById(`rng-${key}`).value = val;
        document.getElementById(`lbl-${key}`).textContent = `${val}%`;
      }
      // Доп. показатели: чистота и здоровье
      const feat = snapshot.features || {};
      const extraMap = [
        { key: 'cleanliness', sliderId: 'slider-cleanliness', enabled: Boolean(feat.cleanliness) },
        { key: 'health', sliderId: 'slider-health', enabled: Boolean(feat.health) }
      ];
      for (const ex of extraMap) {
        const wrap = document.getElementById(ex.sliderId);
        if (wrap) wrap.classList.toggle('hidden', !ex.enabled);
        if (!ex.enabled) continue;
        const val = Math.round(snapshot.needs[ex.key] ?? 0);
        const rng = document.getElementById(`rng-${ex.key}`);
        const lbl = document.getElementById(`lbl-${ex.key}`);
        if (rng) rng.value = val;
        if (lbl) lbl.textContent = `${val}%`;
      }
    }

    renderSimulatorButtons(data);
    renderLogsAndLeaders(snapshot);
    renderSlots(assets);
    populateConfigForms(data);
    renderAppVersion();
  }

  // Плавный локальный тик кулдаунов на кнопках симулятора
  setInterval(() => {
    if (!appData || !appData.snapshot) return;
    const cds = appData.snapshot.cooldowns;
    let changed = false;
    for (const k of Object.keys(cds || {})) {
      if (cds[k].remainingSec > 0) {
        cds[k].remainingSec -= 1;
        changed = true;
      }
    }
    if (changed) renderSimulatorButtons(appData);
  }, 1000);

  function connectSSE() {
    const es = new EventSource('/events');
    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        render(data);
      } catch {}
    };
    es.onerror = () => {
      es.close();
      setTimeout(connectSSE, 2500);
    };
  }

  connectSSE();

  // ===== Новогоднее оформление панели =====
  let dashSnowTimer = null;
  let dashGarlandEl = null;
  let dashSnowEl = null;
  function applyDashNewYear(enabled) {
    const themeKey = typeof enabled === 'string' ? enabled : (enabled ? 'newyear' : null);
    document.body.className = document.body.className.split(' ').filter((c) => !c.startsWith('theme-')).join(' ');
    if (themeKey) document.body.classList.add(`theme-${themeKey}`);
    const isNewYear = themeKey === 'newyear';
    document.body.classList.toggle('newyear-theme', isNewYear);
    if (isNewYear) {
      if (!dashGarlandEl) {
        dashGarlandEl = document.createElement('div');
        dashGarlandEl.className = 'dash-garland';
        document.body.appendChild(dashGarlandEl);
      }
      dashGarlandEl.classList.remove('hidden');
      if (!dashSnowEl) {
        dashSnowEl = document.createElement('div');
        dashSnowEl.className = 'dash-snow';
        document.body.appendChild(dashSnowEl);
      }
      if (!dashSnowTimer) {
        const flakes = ['❄', '❅', '❆', '✦', '•'];
        const spawn = () => {
          if (!document.body.classList.contains('newyear-theme')) return;
          const flake = document.createElement('span');
          flake.className = 'snowflake';
          flake.textContent = flakes[Math.floor(Math.random() * flakes.length)];
          flake.style.left = `${Math.random() * 100}%`;
          flake.style.fontSize = `${8 + Math.random() * 14}px`;
          flake.style.animationDuration = `${7 + Math.random() * 8}s`;
          flake.style.opacity = String(0.35 + Math.random() * 0.45);
          dashSnowEl.appendChild(flake);
          setTimeout(() => flake.remove(), 16000);
        };
        for (let i = 0; i < 10; i++) setTimeout(spawn, i * 250);
        dashSnowTimer = setInterval(spawn, 700);
      }
    } else {
      if (dashGarlandEl) dashGarlandEl.classList.add('hidden');
      if (dashSnowEl) dashSnowEl.innerHTML = '';
      if (dashSnowTimer) {
        clearInterval(dashSnowTimer);
        dashSnowTimer = null;
      }
    }
  }

  // ===== FAQ и обновления =====
  let lastUpdateInfo = null;
  let updateBusy = false;
  let lastAppVersionShown = '';

  function renderAppVersion() {
    const app = appData?.app || {};
    const ver = app.version || '—';
    const curEl = document.getElementById('faq-current-version');
    const pillEl = document.getElementById('faq-version-pill');
    const modeEl = document.getElementById('faq-mode');
    if (curEl) curEl.textContent = ver === '—' ? '—' : `v${ver}`;
    if (pillEl) pillEl.textContent = ver === '—' ? 'v—' : `v${ver}`;
    if (modeEl) {
      modeEl.textContent = app.isElectron
        ? 'Настольное приложение (Electron)'
        : 'Веб-версия в браузере';
    }
    const obsFaq = document.getElementById('faq-obs-url');
    if (obsFaq) obsFaq.textContent = `${window.location.origin}/overlay`;
    if (ver !== lastAppVersionShown) {
      lastAppVersionShown = ver;
      setTimeout(() => checkUpdates(false), 300);
    }
  }

  function setUpdateBox(text, isErr = false) {
    const box = document.getElementById('update-result');
    if (!box) return;
    box.textContent = text;
    box.className = `feedback${isErr ? ' err' : ''}`;
    box.classList.remove('hidden');
  }

  function applyUpdateInfo(info) {
    lastUpdateInfo = info;
    const latestEl = document.getElementById('faq-latest-version');
    const btnInstall = document.getElementById('btn-update-install');
    const notesEl = document.getElementById('update-notes');
    if (latestEl) latestEl.textContent = info?.latestVersion ? `v${info.latestVersion}` : '—';
    if (btnInstall) {
      btnInstall.classList.toggle('hidden', !(info?.ok && info?.updateAvailable));
      if (info?.asset?.name) btnInstall.textContent = `⬇️ Скачать и установить v${info.latestVersion}`;
    }
    if (notesEl) {
      if (info?.ok && info?.updateAvailable && info.releaseNotes) {
        notesEl.textContent = info.releaseNotes.trim();
        notesEl.classList.remove('hidden');
      } else {
        notesEl.classList.add('hidden');
        notesEl.textContent = '';
      }
    }
  }

  async function checkUpdates(manual = true) {
    if (updateBusy) return;
    updateBusy = true;
    const btn = document.getElementById('btn-update-check');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Проверяю...';
    }
    try {
      const res = await (await fetch('/api/update/check')).json();
      applyUpdateInfo(res);
      if (!res.ok) {
        setUpdateBox(`⚠️ ${res.error || 'Не удалось проверить обновления'}`, true);
      } else if (res.updateAvailable) {
        setUpdateBox(`✨ ${res.message} Нажмите «Скачать и установить v${res.latestVersion}».`);
      } else if (manual) {
        setUpdateBox(`✅ ${res.message}`);
      }
    } catch (err) {
      setUpdateBox(`⚠️ Не удалось проверить обновления: ${err.message}`, true);
    } finally {
      updateBusy = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = '🔄 Проверить обновления';
      }
    }
  }

  document.getElementById('btn-update-check')?.addEventListener('click', () => checkUpdates(true));

  // ===== Баг-репорт с логами и скриншотами =====
  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
      reader.readAsDataURL(file);
    });
  }

  async function refreshLogsPath() {
    const el = document.getElementById('report-log-path');
    if (!el) return;
    try {
      const res = await (await fetch('/api/logs')).json();
      if (res.ok && res.logPath) {
        el.textContent = `Лог: ${res.logPath}`;
        el.title = res.logPath;
      }
    } catch {}
  }

  const reportForm = document.getElementById('report-form');
  if (reportForm) {
    reportForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const box = document.getElementById('report-result');
      const btn = document.getElementById('btn-report-send');
      const message = document.getElementById('report-message').value.trim();
      const contact = document.getElementById('report-contact').value.trim();
      const includeLogs = document.getElementById('report-include-logs').checked;
      const fileInput = document.getElementById('report-screenshots');
      const files = Array.from(fileInput?.files || []).slice(0, 5);
      if (!message) {
        box.textContent = '⚠️ Опишите проблему в поле «Что случилось?»';
        box.className = 'feedback err';
        return;
      }
      btn.disabled = true;
      btn.textContent = '⏳ Отправляю...';
      box.className = 'feedback hidden';
      try {
        const screenshots = [];
        for (const file of files) {
          if (file.size > 4 * 1024 * 1024) {
            throw new Error(`Файл ${file.name} больше 4 МБ`);
          }
          screenshots.push(await readFileAsDataUrl(file));
        }
        const res = await postJson('/api/report', { message, contact, includeLogs, screenshots });
        box.textContent = res.ok ? `✅ ${res.message}` : `⚠️ ${res.message || res.error || 'Не удалось отправить репорт'}`;
        box.className = `feedback${res.ok ? '' : ' err'}`;
        if (res.ok) {
          document.getElementById('report-message').value = '';
          if (fileInput) fileInput.value = '';
        }
      } catch (err) {
        box.textContent = `⚠️ ${err.message}`;
        box.className = 'feedback err';
      } finally {
        btn.disabled = false;
        btn.textContent = '📨 Отправить репорт';
      }
    });
    refreshLogsPath();
  }

  document.getElementById('btn-update-install')?.addEventListener('click', async () => {
    if (updateBusy) return;
    if (!lastUpdateInfo?.ok || !lastUpdateInfo?.updateAvailable) {
      setUpdateBox('Сначала проверьте обновления.', true);
      return;
    }
    updateBusy = true;
    const btn = document.getElementById('btn-update-install');
    const prevText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '⏳ Скачиваю установщик...';
    setUpdateBox(`⬇️ Скачиваю установщик ${lastUpdateInfo.asset?.name || ''} (может занять пару минут)...`);
    try {
      const res = await postJson('/api/update/download', {
        assetUrl: lastUpdateInfo.asset?.url || '',
        assetName: lastUpdateInfo.asset?.name || ''
      });
      if (res.ok) {
        setUpdateBox(`✅ ${res.message || 'Готово'}`);
      } else {
        setUpdateBox(`⚠️ ${res.message || 'Не удалось скачать обновление'}`, true);
      }
    } catch (err) {
      setUpdateBox(`⚠️ Не удалось скачать обновление: ${err.message}`, true);
    } finally {
      updateBusy = false;
      btn.disabled = false;
      btn.textContent = prevText;
    }
  });

  // Показать версию сразу, как только придут данные
  setTimeout(() => {
    if (appData) renderAppVersion();
  }, 800);

  // ===== Поиск по панели с подсказками =====
  const NAV_TABS = {
    simulator: '🧪 Тест без стрима',
    sprites: '🐾 Тамагочи',
    twitch: '📡 Twitch (Чат + Баллы)',
    balance: '⚙️ Экономика и Откаты',
    faq: '❓ FAQ и обновления'
  };

  // Ключевые слова-синонимы, чтобы находить разделы по-простому
  const NAV_ALIASES = {
    simulator: 'симулятор чат команды тест без стрима награды баллы лента событий топ лидеры',
    sprites: 'тамагочи слоты спрайты картинки состояния загрузка',
    twitch: 'twitch твич чат баллы channel points токен client id награды синхронизация webhook',
    balance: 'экономика откаты кулдаун потребности голод жажда настроение энергия чистота здоровье события смерть воскрешение оверлей тема',
    faq: 'faq вопросы обновления версия помощь баг репорт багрепорт ошибка скриншот'
  };

  function buildNavIndex() {
    const items = [];
    const add = (tab, title, sub, selector, extra) => {
      items.push({ tab, title, sub, selector, ...extra });
    };

    for (const [tab, tabTitle] of Object.entries(NAV_TABS)) {
      add(tab, tabTitle, 'Вкладка', `#tab-${tab}`, { kind: 'tab', aliases: NAV_ALIASES[tab] || '' });
    }

    document.querySelectorAll('.tab-pane').forEach((pane) => {
      const tab = pane.id.replace(/^tab-/, '');
      const tabTitle = NAV_TABS[tab] || tab;
      pane.querySelectorAll('h2').forEach((h) => {
        add(tab, h.textContent.trim(), tabTitle, `#${pane.id} h2`, { kind: 'heading' });
      });
      pane.querySelectorAll('h3.subhead').forEach((h) => {
        add(tab, h.textContent.trim(), tabTitle, `#${pane.id} h3.subhead`, { kind: 'heading' });
      });
      pane.querySelectorAll('details.faq-item:not(.spoiler) summary').forEach((s) => {
        const text = s.textContent.trim();
        add(tab, text, 'Частые вопросы', `#${pane.id} details.faq-item`, { kind: 'faq', summaryText: text });
      });
      pane.querySelectorAll('details.spoiler summary').forEach((s) => {
        const text = s.textContent.trim();
        add(tab, text, tabTitle, `#${pane.id} details.spoiler`, { kind: 'spoiler', summaryText: text });
      });
    });

    // Поля настроек (по подписи label)
    const fieldRoots = document.querySelectorAll('.form-grid label, .slider-row, .checks-row label');
    fieldRoots.forEach((label) => {
      const input = label.querySelector('input, select');
      if (!input || !input.id) return;
      const span = label.querySelector('span');
      const text = (span ? span.textContent : label.textContent).replace(/\s+/g, ' ').trim();
      if (!text) return;
      const pane = label.closest('.tab-pane');
      const tab = pane ? pane.id.replace(/^tab-/, '') : '';
      if (!tab) return;
      add(tab, text, NAV_TABS[tab] || tab, `#${input.id}`, { kind: 'field' });
    });

    // Убираем возможные дубли (одинаковый заголовок на одной вкладке)
    const seen = new Set();
    return items.filter((it) => {
      const key = `${it.tab}|${normNav(it.title)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  let navIndex = [];
  const navInput = document.getElementById('nav-search-input');
  const navResults = document.getElementById('nav-search-results');
  let navActive = -1;
  let navMatches = [];

  function normNav(s) {
    return String(s || '').toLowerCase().replace(/ё/g, 'е').trim();
  }

  function filterNav(query) {
    const q = normNav(query);
    if (!q) return [];
    const words = q.split(/\s+/).filter(Boolean);
    const scored = [];
    for (const item of navIndex) {
      const hay = normNav(`${item.title} ${item.sub} ${item.aliases || ''}`);
      let score = 0;
      let ok = true;
      for (const w of words) {
        if (hay.includes(w)) {
          score += item.title.toLowerCase().includes(w) ? 3 : 1;
        } else {
          ok = false;
          break;
        }
      }
      if (ok) {
        if (normNav(item.title).startsWith(q)) score += 2;
        scored.push({ item, score });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 12).map((s) => s.item);
  }

  function renderNavResults() {
    if (!navResults) return;
    navResults.innerHTML = '';
    if (!navInput.value.trim()) {
      navResults.classList.add('hidden');
      return;
    }
    if (!navMatches.length) {
      const empty = document.createElement('div');
      empty.className = 'search-empty';
      empty.textContent = 'Ничего не найдено — попробуй другое слово';
      navResults.appendChild(empty);
      navResults.classList.remove('hidden');
      return;
    }
    navMatches.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = `search-item${idx === navActive ? ' active' : ''}`;
      row.setAttribute('role', 'option');
      const title = document.createElement('div');
      title.className = 'search-item-title';
      title.textContent = item.title;
      const sub = document.createElement('div');
      sub.className = 'search-item-sub';
      sub.textContent = item.sub;
      row.appendChild(title);
      row.appendChild(sub);
      row.addEventListener('mousedown', (e) => {
        e.preventDefault();
        goToNavItem(item);
      });
      navResults.appendChild(row);
    });
    navResults.classList.remove('hidden');
  }

  function goToNavItem(item) {
    if (!item) return;
    navResults.classList.add('hidden');
    navInput.value = '';
    navActive = -1;

    const tabBtn = document.querySelector(`.tab-btn[data-tab="${item.tab}"]`);
    if (tabBtn) tabBtn.click();

    setTimeout(() => {
      const pane = document.getElementById(`tab-${item.tab}`);
      if (!pane) return;
      let target = null;
      if (item.kind === 'field') {
        target = document.getElementById(item.selector.replace(/^#/, ''));
      } else if (item.kind === 'faq' || item.kind === 'spoiler') {
        const detailsList = pane.querySelectorAll(item.kind === 'faq' ? 'details.faq-item' : 'details.spoiler');
        for (const d of detailsList) {
          const s = d.querySelector('summary');
          if (s && s.textContent.trim() === item.summaryText) {
            d.open = true;
            target = d;
            break;
          }
        }
      } else if (item.kind === 'heading') {
        const heads = pane.querySelectorAll('h2, h3.subhead');
        for (const h of heads) {
          if (h.textContent.trim() === item.title) {
            target = h;
            break;
          }
        }
      }
      if (!target) target = pane;
      try {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch {}
      // Подсветка найденного элемента
      const highlight = () => {
        if (item.kind === 'field') {
          if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
          return;
        }
        target.classList.add('nav-highlight');
        setTimeout(() => target.classList.remove('nav-highlight'), 1800);
      };
      highlight();
    }, 120);
  }

  function initNavSearch() {
    if (!navInput || !navResults) return;
    navIndex = buildNavIndex();

    navInput.addEventListener('input', () => {
      navMatches = filterNav(navInput.value);
      navActive = navMatches.length ? 0 : -1;
      renderNavResults();
    });

    navInput.addEventListener('focus', () => {
      if (navInput.value.trim()) {
        navMatches = filterNav(navInput.value);
        navActive = navMatches.length ? 0 : -1;
        renderNavResults();
      }
    });

    navInput.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (navMatches.length) {
          navActive = (navActive + 1) % navMatches.length;
          renderNavResults();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (navMatches.length) {
          navActive = (navActive - 1 + navMatches.length) % navMatches.length;
          renderNavResults();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (navActive >= 0 && navMatches[navActive]) goToNavItem(navMatches[navActive]);
      } else if (e.key === 'Escape') {
        navInput.value = '';
        navMatches = [];
        navActive = -1;
        navResults.classList.add('hidden');
        navInput.blur();
      }
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('#search-box')) navResults.classList.add('hidden');
    });

    // Горячие клавиши: Ctrl+K / Cmd+K — фокус на поиск, "/" — если не в поле ввода
    document.addEventListener('keydown', (e) => {
      const isTyping = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        navInput.focus();
        navInput.select();
      } else if (e.key === '/' && !isTyping) {
        e.preventDefault();
        navInput.focus();
      }
    });
  }

  initNavSearch();
})();
