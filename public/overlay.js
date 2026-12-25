(function () {
  const params = new URLSearchParams(window.location.search);
  const isPreview = params.get('preview') === '1';
  if (isPreview) {
    document.body.classList.add('preview-bg');
  }

  const root = document.getElementById('overlay-root');
  const fitEl = document.getElementById('overlay-fit');

  // ===== Адаптация под размер источника в OBS =====
  // Карточка имеет фиксированную ширину 340px; если источник в OBS больше или меньше,
  // масштабируем карточку целиком, чтобы она не «висела» в углу и не обрезалась.
  function applyFit() {
    if (!fitEl || !root) return;
    if (isPreview) {
      root.style.transform = '';
      root.style.transformOrigin = '';
      fitEl.style.height = '';
      fitEl.style.width = '';
      return;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // В OBS у карточки нет полей (margin: 0), поэтому базой служит её собственный размер
    const baseWidth = root.offsetWidth || 340;
    const cardHeight = root.offsetHeight || 0;
    const baseHeight = cardHeight || 360;
    const scaleW = vw / baseWidth;
    const scaleH = vh / baseHeight;
    const scale = Math.max(0.1, Math.min(scaleW, scaleH));
    if (Math.abs(scale - 1) < 0.002) {
      root.style.transform = '';
      root.style.transformOrigin = '';
    } else {
      root.style.transformOrigin = 'center center';
      root.style.transform = `scale(${scale.toFixed(4)})`;
    }
    // Высота падения снежинок = высота карточки (чтобы снег шёл только внутри неё)
    root.style.setProperty('--fall', `${Math.max(120, Math.round(cardHeight || 360))}px`);
  }
  window.addEventListener('resize', () => {
    requestAnimationFrame(applyFit);
  });
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => requestAnimationFrame(applyFit));
    ro.observe(root);
  }
  const petNameEl = document.getElementById('pet-name');
  const statePillEl = document.getElementById('state-pill');
  const harmonyEl = document.getElementById('harmony-badge');
  const deathsBadgeEl = document.getElementById('deaths-badge');
  const petDeathsEl = document.getElementById('pet-deaths');
  const deathBannerEl = document.getElementById('death-banner');
  const deathPhraseEl = document.getElementById('death-phrase');
  const needsGridEl = document.querySelector('.needs-grid');
  const stageEl = document.getElementById('pet-stage');
  const spriteEl = document.getElementById('pet-sprite');
  const placeholderEl = document.getElementById('pet-placeholder');
  const placeholderSvgEl = document.getElementById('placeholder-svg');
  const placeholderTagEl = document.getElementById('placeholder-slot-tag');
  const sleepZzzEl = document.getElementById('sleep-zzz');
  const stateDetailEl = document.getElementById('state-detail');
  const commandsStripEl = document.getElementById('commands-strip');
  const feedBoxEl = document.getElementById('feed-box');

  const bubbleEl = document.getElementById('speech-bubble');
  const bubbleBadgeEl = document.getElementById('bubble-badge');
  const bubbleTitleEl = document.getElementById('bubble-title');
  const bubbleTextEl = document.getElementById('bubble-text');
  const bubbleDeltasEl = document.getElementById('bubble-deltas');

  const NEED_LABELS = {
    satiety: 'Сытость',
    hydration: 'Вода',
    mood: 'Настроение',
    energy: 'Энергия'
  };

  // ===== Новогоднее оформление: снежинки и гирлянда =====
  let snowTimer = null;
  function ensureSnow(enabled) {
    const layer = document.getElementById('snow-layer');
    if (!layer) return;
    if (!enabled) {
      layer.innerHTML = '';
      if (snowTimer) {
        clearInterval(snowTimer);
        snowTimer = null;
      }
      return;
    }
    if (snowTimer) return;
    const flakes = ['❄', '❅', '❆', '✦', '•'];
    const spawn = () => {
      if (!document.body.classList.contains('newyear-theme')) return;
      const flake = document.createElement('span');
      flake.className = 'snowflake';
      flake.textContent = flakes[Math.floor(Math.random() * flakes.length)];
      flake.style.left = `${Math.random() * 100}%`;
      flake.style.fontSize = `${8 + Math.random() * 14}px`;
      flake.style.animationDuration = `${6 + Math.random() * 7}s`;
      flake.style.opacity = String(0.45 + Math.random() * 0.5);
      layer.appendChild(flake);
      setTimeout(() => flake.remove(), 15000);
    };
    for (let i = 0; i < 14; i++) setTimeout(spawn, i * 220);
    snowTimer = setInterval(spawn, 600);
  }

  const RARITY_LABELS = {
    common: 'Обычный',
    crit: 'КРИТ!',
    quirky: 'Сюрприз',
    fail: 'Неудача'
  };

  const PLACEHOLDER_SVGS = {
    happy: `<svg viewBox="0 0 80 80" fill="none"><circle cx="40" cy="42" r="28" fill="#34d399" fill-opacity="0.22" stroke="#6ee7b7" stroke-width="3"/><path d="M26 36 Q30 30 34 36" stroke="#ecfdf5" stroke-width="3" stroke-linecap="round"/><path d="M46 36 Q50 30 54 36" stroke="#ecfdf5" stroke-width="3" stroke-linecap="round"/><path d="M29 48 Q40 58 51 48" stroke="#ecfdf5" stroke-width="3.2" stroke-linecap="round"/><path d="M18 22 L22 14 L26 22 M54 22 L58 14 L62 22" stroke="#6ee7b7" stroke-width="2.5" stroke-linecap="round"/></svg>`,
    normal: `<svg viewBox="0 0 80 80" fill="none"><circle cx="40" cy="42" r="28" fill="#60a5fa" fill-opacity="0.2" stroke="#93c5fd" stroke-width="3"/><circle cx="30" cy="37" r="3.2" fill="#eff6ff"/><circle cx="50" cy="37" r="3.2" fill="#eff6ff"/><path d="M32 50 Q40 53 48 50" stroke="#eff6ff" stroke-width="3" stroke-linecap="round"/></svg>`,
    bad: `<svg viewBox="0 0 80 80" fill="none"><circle cx="40" cy="42" r="28" fill="#fbbf24" fill-opacity="0.2" stroke="#fde68a" stroke-width="3"/><path d="M26 39 L34 35" stroke="#fef3c7" stroke-width="3" stroke-linecap="round"/><path d="M54 39 L46 35" stroke="#fef3c7" stroke-width="3" stroke-linecap="round"/><path d="M31 53 Q40 46 49 53" stroke="#fef3c7" stroke-width="3" stroke-linecap="round"/></svg>`,
    sleep: `<svg viewBox="0 0 80 80" fill="none"><circle cx="40" cy="42" r="28" fill="#818cf8" fill-opacity="0.22" stroke="#a5b4fc" stroke-width="3"/><path d="M27 38 Q31 42 35 38 M45 38 Q49 42 53 38" stroke="#e0e7ff" stroke-width="3" stroke-linecap="round"/><path d="M34 52 Q40 55 46 52" stroke="#e0e7ff" stroke-width="3" stroke-linecap="round"/><path d="M58 14 H68 L58 24 H68" stroke="#c7d2fe" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    critical: `<svg viewBox="0 0 80 80" fill="none"><circle cx="40" cy="42" r="28" fill="#f87171" fill-opacity="0.22" stroke="#fca5a5" stroke-width="3"/><path d="M25 38 H34 M46 38 H55" stroke="#fee2e2" stroke-width="3" stroke-linecap="round"/><ellipse cx="40" cy="52" rx="5" ry="3.5" stroke="#fee2e2" stroke-width="2.5"/></svg>`,
    dead: `<svg viewBox="0 0 80 80" fill="none"><circle cx="40" cy="42" r="28" fill="#9ca3af" fill-opacity="0.22" stroke="#d1d5db" stroke-width="3"/><path d="M26 34 L34 42 M34 34 L26 42 M46 34 L54 42 M54 34 L46 42" stroke="#e5e7eb" stroke-width="3" stroke-linecap="round"/><path d="M32 54 Q40 50 48 54" stroke="#e5e7eb" stroke-width="3" stroke-linecap="round"/></svg>`,
    eating: `<svg viewBox="0 0 80 80" fill="none"><circle cx="40" cy="42" r="28" fill="#fb923c" fill-opacity="0.2" stroke="#fdba74" stroke-width="3"/><circle cx="30" cy="37" r="3.2" fill="#fff7ed"/><circle cx="50" cy="37" r="3.2" fill="#fff7ed"/><path d="M28 50 Q40 62 52 50" stroke="#fff7ed" stroke-width="3.2" stroke-linecap="round"/><path d="M60 16 L68 24 M66 14 L72 20" stroke="#fdba74" stroke-width="2.5" stroke-linecap="round"/></svg>`,
    playing: `<svg viewBox="0 0 80 80" fill="none"><circle cx="40" cy="42" r="28" fill="#a78bfa" fill-opacity="0.22" stroke="#c4b5fd" stroke-width="3"/><path d="M26 38 Q30 32 34 38" stroke="#f5f3ff" stroke-width="3" stroke-linecap="round"/><path d="M46 38 Q50 32 54 38" stroke="#f5f3ff" stroke-width="3" stroke-linecap="round"/><path d="M28 48 Q40 60 52 48" stroke="#f5f3ff" stroke-width="3.2" stroke-linecap="round"/><circle cx="66" cy="20" r="6" stroke="#c4b5fd" stroke-width="2.5"/></svg>`,
    drinking: `<svg viewBox="0 0 80 80" fill="none"><circle cx="40" cy="42" r="28" fill="#38bdf8" fill-opacity="0.22" stroke="#7dd3fc" stroke-width="3"/><circle cx="30" cy="37" r="3.2" fill="#f0f9ff"/><circle cx="50" cy="37" r="3.2" fill="#f0f9ff"/><path d="M31 50 Q40 57 49 50" stroke="#f0f9ff" stroke-width="3" stroke-linecap="round"/><path d="M62 14 Q66 20 62 24 Q58 20 62 14" fill="#7dd3fc"/></svg>`,
    joy: `<svg viewBox="0 0 80 80" fill="none"><circle cx="40" cy="42" r="28" fill="#f472b6" fill-opacity="0.24" stroke="#f9a8d4" stroke-width="3"/><path d="M26 36 Q30 29 34 36" stroke="#fff1f2" stroke-width="3" stroke-linecap="round"/><path d="M46 36 Q50 29 54 36" stroke="#fff1f2" stroke-width="3" stroke-linecap="round"/><path d="M27 47 Q40 64 53 47" stroke="#fff1f2" stroke-width="3.4" stroke-linecap="round"/><path d="M64 16 L66 21 L71 22 L66 24 L64 29 L62 24 L57 22 L62 21 Z" fill="#fbbf24"/></svg>`,
    dirty: `<svg viewBox="0 0 80 80" fill="none"><circle cx="40" cy="42" r="28" fill="#a3a3a3" fill-opacity="0.22" stroke="#d4d4d4" stroke-width="3"/><circle cx="30" cy="37" r="3.2" fill="#f5f5f5"/><circle cx="50" cy="37" r="3.2" fill="#f5f5f5"/><path d="M31 52 Q40 48 49 52" stroke="#f5f5f5" stroke-width="3" stroke-linecap="round"/><path d="M20 26 Q24 22 28 26 M52 24 Q56 20 60 24" stroke="#d4d4d4" stroke-width="2.5" stroke-linecap="round"/><path d="M24 58 Q28 55 32 58 M48 60 Q52 57 56 60" stroke="#a3a3a3" stroke-width="2.2" stroke-linecap="round"/></svg>`,
    sick: `<svg viewBox="0 0 80 80" fill="none"><circle cx="40" cy="42" r="28" fill="#a78bfa" fill-opacity="0.22" stroke="#c4b5fd" stroke-width="3"/><path d="M26 36 L34 40 M34 36 L26 40 M46 36 L54 40 M54 36 L46 40" stroke="#f5f3ff" stroke-width="2.6" stroke-linecap="round"/><path d="M32 54 Q40 50 48 54" stroke="#f5f3ff" stroke-width="3" stroke-linecap="round"/><rect x="56" y="14" width="12" height="4" rx="1.5" fill="#fca5a5"/><rect x="60" y="10" width="4" height="12" rx="1.5" fill="#fca5a5"/></svg>`
  };

  let lastSeenLogId = null;
  let bubbleTimer = null;
  let latestPayload = null;

  function barColor(val) {
    if (val >= 65) return '#34d399';
    if (val >= 35) return '#fbbf24';
    return '#f87171';
  }

  function showBubble(log) {
    if (!log) return;
    bubbleEl.className = `speech-bubble rarity-${log.rarity || 'common'}`;
    bubbleBadgeEl.textContent = RARITY_LABELS[log.rarity] || 'Событие';
    bubbleTitleEl.textContent = log.title || '';
    bubbleTextEl.textContent = log.message || '';

    bubbleDeltasEl.innerHTML = '';
    for (const [k, delta] of Object.entries(log.deltas || {})) {
      if (!delta) continue;
      const pill = document.createElement('span');
      pill.className = `delta-pill ${delta > 0 ? 'pos' : 'neg'}`;
      pill.textContent = `${delta > 0 ? '+' : ''}${delta} ${NEED_LABELS[k] || k}`;
      bubbleDeltasEl.appendChild(pill);
    }

    stageEl.classList.remove('react-crit', 'react-action', 'react-fail');
    void stageEl.offsetWidth;
    if (log.rarity === 'crit') stageEl.classList.add('react-crit');
    else if (log.rarity === 'fail') stageEl.classList.add('react-fail');
    else stageEl.classList.add('react-action');

    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => {
      bubbleEl.classList.add('hidden');
    }, 6500);
  }

  function render(payload) {
    latestPayload = payload;
    const { snapshot, config, assets, actionMeta } = payload;
    if (!snapshot) return;

    const stateKey = snapshot.state || 'normal';
    const theme = snapshot.theme || (config?.overlay?.newYearTheme ? 'newyear' : null);
    const newYear = theme === 'newyear';
    const deathGray = snapshot.isDead && snapshot.deathGrayscale !== false;
    const themeClass = theme ? ` theme-${theme}` : '';
    root.className = `overlay-card state-${stateKey}${snapshot.isDead ? ' is-dead' : ''}${deathGray ? ' grayscale-death' : ''}${config?.overlay?.compactMode ? ' compact' : ''}${newYear ? ' newyear' : ''}${themeClass}`;
    document.body.className = document.body.className.split(' ').filter((c) => !c.startsWith('theme-')).join(' ');
    if (theme) document.body.classList.add(`theme-${theme}`);
    document.body.classList.toggle('newyear-theme', newYear);
    const garlandEl = document.getElementById('garland');
    if (garlandEl) garlandEl.classList.toggle('hidden', !newYear);
    ensureSnow(newYear);
    petNameEl.textContent = snapshot.petName || 'Питомец';
    statePillEl.textContent = snapshot.isDead ? '💀 Погиб' : (snapshot.stateMeta?.label || stateKey);
    harmonyEl.classList.toggle('hidden', !snapshot.harmony || snapshot.isDead);
    deathsBadgeEl.classList.toggle('hidden', !(snapshot.deaths > 0));
    petDeathsEl.textContent = snapshot.deaths ?? 0;
    stateDetailEl.textContent = snapshot.stateDetail || '';
    sleepZzzEl.classList.toggle('hidden', !snapshot.isSleeping || snapshot.isDead);

    // При смерти вместо шкал потребностей — кастомная фраза питомца
    if (deathPhraseEl) {
      const phrase = String(snapshot.deathPhrase || '').trim();
      if (snapshot.isDead && phrase) {
        deathPhraseEl.textContent = phrase;
        deathPhraseEl.classList.remove('hidden');
        if (needsGridEl) needsGridEl.classList.add('hidden');
      } else {
        deathPhraseEl.classList.add('hidden');
        if (needsGridEl) needsGridEl.classList.remove('hidden');
      }
    }

    if (snapshot.isDead) {
      const reviveCmd = config?.commands?.revive?.[0] || '!воскресить';
      deathBannerEl.className = 'death-banner';
      let bannerText = snapshot.reviveRemainingSec != null
        ? `💀 Погиб! Возрождение через ${snapshot.reviveRemainingSec}с (или ${reviveCmd})`
        : `💀 Питомец погиб! Спасти: ${reviveCmd}`;
      const topLimit = Number(snapshot.reviveTopLimit) || 0;
      const topNames = (snapshot.reviveTopViewers || []).map((v) => v.name).filter(Boolean);
      if (topLimit > 0 && topNames.length) {
        bannerText += ` · топ-${topLimit} заботы: ${topNames.join(', ')}`;
      }
      deathBannerEl.textContent = bannerText;
    } else if (snapshot.deathDangerRemainingSec != null) {
      deathBannerEl.className = 'death-banner danger-pulse';
      deathBannerEl.textContent = `⚠️ ОПАСНОСТЬ! Питомец погибнет через ${snapshot.deathDangerRemainingSec}с!`;
    } else {
      deathBannerEl.className = 'death-banner hidden';
    }

    // Слот изображения или заглушка
    const disabledSlots = new Set(Array.isArray(config?.overlay?.disabledSlots) ? config.overlay.disabledSlots : []);
    let slotKey = stateKey;
    if (snapshot.isDead && !disabledSlots.has('dead')) slotKey = 'dead';
    else if (snapshot.sick && !disabledSlots.has('sick')) slotKey = 'sick';
    else if (snapshot.dirty && !disabledSlots.has('dirty')) slotKey = 'dirty';
    else if (snapshot.actionSlot && !disabledSlots.has(snapshot.actionSlot)) slotKey = snapshot.actionSlot;
    if (disabledSlots.has(slotKey)) slotKey = 'normal';
    const asset = assets?.[slotKey];
    if (asset && asset.url) {
      if (spriteEl.getAttribute('src') !== asset.url) {
        spriteEl.src = asset.url;
      }
      spriteEl.classList.remove('hidden');
      placeholderEl.classList.add('hidden');
    } else {
      spriteEl.classList.add('hidden');
      placeholderEl.classList.remove('hidden');
      placeholderSvgEl.innerHTML = PLACEHOLDER_SVGS[slotKey] || PLACEHOLDER_SVGS[stateKey] || PLACEHOLDER_SVGS.normal;
      placeholderTagEl.textContent = `Слот: ${slotKey}.* (${snapshot.stateMeta?.label || stateKey})`;
    }

    // 4 потребности
    for (const key of ['satiety', 'hydration', 'mood', 'energy']) {
      const val = Math.round(snapshot.needs[key] ?? 0);
      const valEl = document.getElementById(`val-${key}`);
      const barEl = document.getElementById(`bar-${key}`);
      if (valEl) valEl.textContent = `${val}%`;
      if (barEl) {
        barEl.style.width = `${val}%`;
        barEl.style.backgroundColor = barColor(val);
      }
    }
    // Доп. показатели: чистота и здоровье (если включены)
    const features = snapshot.features || {};
    const extraNeeds = [
      { key: 'cleanliness', rowId: 'need-cleanliness', enabled: Boolean(features.cleanliness) },
      { key: 'health', rowId: 'need-health', enabled: Boolean(features.health) }
    ];
    for (const extra of extraNeeds) {
      const row = document.getElementById(extra.rowId);
      if (row) row.classList.toggle('hidden', !extra.enabled);
      if (!extra.enabled) continue;
      const val = Math.round(snapshot.needs[extra.key] ?? 0);
      const valEl = document.getElementById(`val-${extra.key}`);
      const barEl = document.getElementById(`bar-${extra.key}`);
      if (valEl) valEl.textContent = `${val}%`;
      if (barEl) {
        barEl.style.width = `${val}%`;
        barEl.style.backgroundColor = barColor(val);
      }
    }

    // Команды и откаты
    const showCmds = config?.overlay?.showCommands !== false;
    const showCds = config?.overlay?.showCooldowns !== false;
    commandsStripEl.classList.toggle('hidden', !showCmds);
    if (showCmds) {
      commandsStripEl.innerHTML = '';
      for (const [actKey, meta] of Object.entries(actionMeta || {})) {
        const cmdWord = config?.commands?.[actKey]?.[0] || `!${actKey}`;
        const cd = snapshot.cooldowns?.[actKey]?.remainingSec || 0;
        const chip = document.createElement('span');
        chip.className = `cmd-chip${showCds && cd > 0 ? ' on-cd' : ''}`;
        chip.textContent = showCds && cd > 0
          ? `${meta.emoji} ${cmdWord} (${cd}с)`
          : `${meta.emoji} ${cmdWord}`;
        commandsStripEl.appendChild(chip);
      }
    }

    // Мини-лента событий
    const showFeed = config?.overlay?.showFeed !== false;
    feedBoxEl.classList.toggle('hidden', !showFeed || !(snapshot.logs && snapshot.logs.length));
    if (showFeed && snapshot.logs) {
      feedBoxEl.innerHTML = '';
      for (const item of snapshot.logs.slice(0, 3)) {
        const row = document.createElement('div');
        row.className = 'feed-item';
        row.innerHTML = `<strong>${item.emoji || '✨'} ${item.title || ''}:</strong> ${item.message || ''}`;
        feedBoxEl.appendChild(row);
      }
    }

    // Показать бабл при новом событии
    const newest = snapshot.logs && snapshot.logs[0];
    if (newest && newest.id !== lastSeenLogId) {
      if (lastSeenLogId !== null) {
        showBubble(newest);
      }
      lastSeenLogId = newest.id;
    }
  }

  // Плавный локальный тик обратного отсчёта кулдаунов и таймеров смерти/возрождения в UI
  setInterval(() => {
    if (!latestPayload || !latestPayload.snapshot) return;
    const snap = latestPayload.snapshot;
    const cds = snap.cooldowns;
    let changed = false;
    for (const key of Object.keys(cds || {})) {
      if (cds[key].remainingSec > 0) {
        cds[key].remainingSec -= 1;
        changed = true;
      }
    }
    if (!snap.paused && snap.deathDangerRemainingSec > 0) {
      snap.deathDangerRemainingSec -= 1;
      changed = true;
    }
    if (snap.isDead && snap.reviveRemainingSec > 0) {
      snap.reviveRemainingSec -= 1;
      changed = true;
    }
    if (changed) render(latestPayload);
  }, 1000);

  function connectSSE() {
    const es = new EventSource('/events');
    es.onmessage = (e) => {
      try {
        const payload = JSON.parse(e.data);
        render(payload);
      } catch {}
    };
    es.onerror = () => {
      es.close();
      setTimeout(connectSSE, 2500);
    };
  }

  connectSSE();
  requestAnimationFrame(applyFit);
})();
