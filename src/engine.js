const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR, ensureDirectories } = require('./config');
const { resolveActiveTheme } = require('./holidays');
const { findItem } = require('./items');

const STATE_PATH = path.join(DATA_DIR, 'state.json');

const ACTION_META = {
  feed: { key: 'feed', label: 'Покормить', emoji: '🍕' },
  drink: { key: 'drink', label: 'Напоить', emoji: '💧' },
  play: { key: 'play', label: 'Поиграть', emoji: '🎮' },
  sleep: { key: 'sleep', label: 'Уложить спать', emoji: '💤' },
  pet: { key: 'pet', label: 'Погладить', emoji: '💖' },
  gift: { key: 'gift', label: 'Подарить подарок', emoji: '🎁' },
  wash: { key: 'wash', label: 'Помыть', emoji: '🧼' },
  heal: { key: 'heal', label: 'Полечить', emoji: '💊' }
};

const STATE_META = {
  happy: {
    key: 'happy',
    label: 'Счастлив',
    description: 'Все потребности в порядке, питомец сияет!'
  },
  normal: {
    key: 'normal',
    label: 'Обычный',
    description: 'Спокойно чилит и наблюдает за чатом.'
  },
  bad: {
    key: 'bad',
    label: 'Плохо',
    description: 'Питомцу не хватает заботы, проверь шкалы!'
  },
  sleep: {
    key: 'sleep',
    label: 'Спит',
    description: 'Спит и восстанавливает силы.'
  },
  critical: {
    key: 'critical',
    label: 'Критично',
    description: 'Находится на грани истощения!'
  }
};

// Таблицы взвешенного рандома для каждого действия
const RNG_TABLES = {
  feed: [
    {
      id: 'feed_pizza',
      rarity: 'common',
      weight: 32,
      title: 'Вкусная пицца',
      text: '{user} накормил(а) {pet} горячей пиццей!',
      deltas: { satiety: 22, hydration: -5, mood: 4, energy: 2 }
    },
    {
      id: 'feed_onigiri',
      rarity: 'common',
      weight: 26,
      title: 'Свежий онигири',
      text: '{user} выдал(а) {pet} аккуратный онигири.',
      deltas: { satiety: 18, hydration: -2, mood: 3, energy: 3 }
    },
    {
      id: 'feed_golden_burger',
      rarity: 'crit',
      weight: 16,
      title: 'КРИТ! Золотой бургер',
      text: 'ВОУ! {user} достал(а) легендарный золотой бургер для {pet}!',
      deltas: { satiety: 36, hydration: -3, mood: 14, energy: 8 }
    },
    {
      id: 'feed_chili',
      rarity: 'quirky',
      weight: 14,
      title: 'Жгучий перчик',
      text: '{user} скормил(а) {pet} острый перец — сытно, но срочно нужна вода!',
      deltas: { satiety: 16, hydration: -16, mood: -4, energy: 6 }
    },
    {
      id: 'feed_drop',
      rarity: 'fail',
      weight: 12,
      title: 'Уронил миску',
      text: 'Упс! {pet} засмотрелся на чат и смахнул еду на пол мимо миски.',
      deltas: { satiety: 4, hydration: 0, mood: -5, energy: -1 }
    }
  ],
  drink: [
    {
      id: 'drink_water',
      rarity: 'common',
      weight: 34,
      title: 'Чистая водичка',
      text: '{user} налил(а) {pet} прохладной воды.',
      deltas: { satiety: 0, hydration: 26, mood: 3, energy: 4 }
    },
    {
      id: 'drink_tea',
      rarity: 'common',
      weight: 24,
      title: 'Тёплый чай',
      text: '{user} заварил(а) {pet} ароматный травяной чай.',
      deltas: { satiety: 2, hydration: 22, mood: 7, energy: 5 }
    },
    {
      id: 'drink_elixir',
      rarity: 'crit',
      weight: 16,
      title: 'КРИТ! Эликсир бодрости',
      text: 'МАГИЯ! {user} угостил(а) {pet} искрящимся эликсиром свежести!',
      deltas: { satiety: 4, hydration: 40, mood: 12, energy: 14 }
    },
    {
      id: 'drink_espresso',
      rarity: 'quirky',
      weight: 14,
      title: 'Двойной эспрессо',
      text: '{user} дал(а) {pet} кофе! Энергия взлетела, но во рту сухо.',
      deltas: { satiety: -2, hydration: 6, mood: 5, energy: 24 }
    },
    {
      id: 'drink_spill',
      rarity: 'fail',
      weight: 12,
      title: 'Расплескал стакан',
      text: '{pet} попытался попить лапкой и опрокинул половину стакана.',
      deltas: { satiety: 0, hydration: 6, mood: -4, energy: -1 }
    }
  ],
  play: [
    {
      id: 'play_ball',
      rarity: 'common',
      weight: 34,
      title: 'Игра с мячиком',
      text: '{user} погонял(а) с {pet} светящийся мячик!',
      deltas: { satiety: -7, hydration: -8, mood: 24, energy: -12 }
    },
    {
      id: 'play_coop',
      rarity: 'common',
      weight: 24,
      title: 'Кооп на приставке',
      text: '{user} и {pet} прошли босса в коопе!',
      deltas: { satiety: -5, hydration: -6, mood: 20, energy: -9 }
    },
    {
      id: 'play_jackpot',
      rarity: 'crit',
      weight: 16,
      title: 'КРИТ! Идеальное комбо',
      text: 'ХАЙП! {user} устроил(а) для {pet} супер-вечеринку, счастье зашкаливает!',
      deltas: { satiety: -6, hydration: -7, mood: 38, energy: -10 }
    },
    {
      id: 'play_box',
      rarity: 'quirky',
      weight: 14,
      title: 'Картонная коробка',
      text: '{user} принёс(ла) пустую коробку — {pet} просто залез внутрь и залип.',
      deltas: { satiety: -2, hydration: -2, mood: 12, energy: 4 }
    },
    {
      id: 'play_bored',
      rarity: 'fail',
      weight: 12,
      title: 'Промах мимо игрушки',
      text: '{pet} не поймал(а) игрушку и слегка обиделся на гравитацию.',
      deltas: { satiety: -3, hydration: -3, mood: 3, energy: -7 }
    }
  ],
  sleep: [
    {
      id: 'sleep_nap',
      rarity: 'common',
      weight: 42,
      title: 'Уютный плед',
      text: '{user} укрыл(а) {pet} мягким пледом. Сладких снов!',
      deltas: { satiety: -4, hydration: -4, mood: 4, energy: 26 },
      sleepDurationSec: 25
    },
    {
      id: 'sleep_dream',
      rarity: 'crit',
      weight: 24,
      title: 'КРИТ! Сон про вкусняшки',
      text: '{user} спел(а) колыбельную, и {pet} уснул(а) крепчайшим сном!',
      deltas: { satiety: -2, hydration: -2, mood: 12, energy: 42 },
      sleepDurationSec: 30
    },
    {
      id: 'sleep_powernap',
      rarity: 'quirky',
      weight: 20,
      title: 'Турбо-дрёма',
      text: '{pet} поспал(а) 5 минут как 5 часов, но проснулся с сушняком.',
      deltas: { satiety: -5, hydration: -10, mood: 2, energy: 30 },
      sleepDurationSec: 12
    },
    {
      id: 'sleep_nightmare',
      rarity: 'fail',
      weight: 14,
      title: 'Ворочался во сне',
      text: '{pet} приснился пустой холодильник, отдохнул лишь чуть-чуть.',
      deltas: { satiety: -4, hydration: -3, mood: -5, energy: 10 },
      sleepDurationSec: 10
    }
  ],
  pet: [
    {
      id: 'pet_purr',
      rarity: 'common',
      weight: 42,
      title: 'Почёсывание за ушком',
      text: '{user} нежно погладил(а) {pet} за ушком.',
      deltas: { satiety: 0, hydration: 0, mood: 16, energy: 4 }
    },
    {
      id: 'pet_love',
      rarity: 'crit',
      weight: 22,
      title: 'КРИТ! Абсолютное доверие',
      text: '{user} растопил(а) сердечко {pet} — питомец мурлычет на весь стрим!',
      deltas: { satiety: 0, hydration: 0, mood: 28, energy: 10 }
    },
    {
      id: 'pet_static',
      rarity: 'quirky',
      weight: 20,
      title: 'Статический разряд!',
      text: '{user} погладил(а) {pet} и щёлкнул(а) током! Зато взбодрился.',
      deltas: { satiety: 0, hydration: -2, mood: 4, energy: 12 }
    },
    {
      id: 'pet_bite',
      rarity: 'fail',
      weight: 16,
      title: 'Лёгкий кусь',
      text: '{pet} был не в духе и слегка куснул {user} за палец!',
      deltas: { satiety: 1, hydration: 0, mood: -4, energy: -2 }
    }
  ],
  gift: [
    {
      id: 'gift_balloon',
      rarity: 'crit',
      weight: 30,
      title: 'Подарок! Воздушный шарик',
      text: '{user} подарил(а) {pet} воздушный шарик — питомец в полном восторге!',
      deltas: { satiety: 0, hydration: 0, mood: 26, energy: 6 }
    },
    {
      id: 'gift_plush',
      rarity: 'crit',
      weight: 25,
      title: 'Подарок! Плюшевая игрушка',
      text: '{user} вручил(а) {pet} мягкую плюшевую игрушку — обнимашки на весь день!',
      deltas: { satiety: 0, hydration: 0, mood: 30, energy: 4 }
    },
    {
      id: 'gift_sticker',
      rarity: 'common',
      weight: 25,
      title: 'Подарок! Наклейка',
      text: '{user} подарил(а) {pet} яркую наклейку.',
      deltas: { satiety: 0, hydration: 0, mood: 14, energy: 2 }
    },
    {
      id: 'gift_box',
      rarity: 'quirky',
      weight: 20,
      title: 'Подарок! Загадочная коробка',
      text: '{user} протянул(а) {pet} загадочную коробку — внутри что-то шуршит и вкусно пахнет!',
      deltas: { satiety: 8, hydration: 0, mood: 18, energy: 2 }
    }
  ],
  wash: [
    {
      id: 'wash_bath',
      rarity: 'common',
      weight: 40,
      title: 'Тёплая ванна',
      text: '{user} устроил(а) {pet} тёплую ванну с пеной — теперь питомец сияет чистотой!',
      deltas: { satiety: 0, hydration: 0, mood: 8, energy: -2 },
      cleanliness: 45
    },
    {
      id: 'wash_shower',
      rarity: 'crit',
      weight: 25,
      title: 'КРИТ! Спа-день',
      text: '{user} устроил(а) {pet} настоящий спа-день с шампунем и полотенцем!',
      deltas: { satiety: 0, hydration: 0, mood: 14, energy: -3 },
      cleanliness: 70
    },
    {
      id: 'wash_splash',
      rarity: 'quirky',
      weight: 20,
      title: 'Разбрызгал воду',
      text: '{user} попытался(ась) помыть {pet}, но питомец устроил фонтан брызг!',
      deltas: { satiety: 0, hydration: 0, mood: 6, energy: -4 },
      cleanliness: 25
    },
    {
      id: 'wash_escape',
      rarity: 'fail',
      weight: 15,
      title: 'Убежал от воды',
      text: '{pet} увидел(а) воду и удрал(а) под диван!',
      deltas: { satiety: 0, hydration: 0, mood: -3, energy: -3 },
      cleanliness: 5
    }
  ],
  heal: [
    {
      id: 'heal_pill',
      rarity: 'common',
      weight: 40,
      title: 'Витаминка',
      text: '{user} дал(а) {pet} витаминку — питомцу заметно полегчало!',
      deltas: { satiety: 0, hydration: 0, mood: 4, energy: 2 },
      health: 30
    },
    {
      id: 'heal_doctor',
      rarity: 'crit',
      weight: 25,
      title: 'КРИТ! Приём у ветеринара',
      text: '{user} сводил(а) {pet} к ветеринару — питомец здоров как бык!',
      deltas: { satiety: 0, hydration: 0, mood: 10, energy: 4 },
      health: 60
    },
    {
      id: 'heal_tea',
      rarity: 'quirky',
      weight: 20,
      title: 'Тёплый чай с малиной',
      text: '{user} напоил(а) {pet} тёплым чаем с малиной — питомцу стало лучше.',
      deltas: { satiety: 0, hydration: 6, mood: 5, energy: 2 },
      health: 22
    },
    {
      id: 'heal_refuse',
      rarity: 'fail',
      weight: 15,
      title: 'Отказался лечиться',
      text: '{pet} наотрез отказался(ась) принимать лекарство и спрятался(ась)!',
      deltas: { satiety: 0, hydration: 0, mood: -4, energy: -2 },
      health: 5
    }
  ]
};

const RANDOM_AMBIENT_EVENTS = [
  {
    id: 'amb_cookie',
    rarity: 'crit',
    title: 'Найдена заначка!',
    text: '{pet} нашёл(ла) спрятанное печенье под диваном!',
    deltas: { satiety: 10, hydration: -3, mood: 8, energy: 3, cleanliness: -3 }
  },
  {
    id: 'amb_rain',
    rarity: 'common',
    title: 'Поймал каплю',
    text: '{pet} поймал(а) прохладную капельку росы.',
    deltas: { satiety: 0, hydration: 9, mood: 4, energy: 2, cleanliness: 4 }
  },
  {
    id: 'amb_zoomies',
    rarity: 'quirky',
    title: 'Внезапный тыгыдык!',
    text: '{pet} неожиданно пробежал(а) три круга по комнате!',
    deltas: { satiety: -6, hydration: -7, mood: 10, energy: -10, cleanliness: -6 }
  },
  {
    id: 'amb_yawn',
    rarity: 'common',
    title: 'Заразительный зевок',
    text: '{pet} сладко зевнул(а), глядя на чат.',
    deltas: { satiety: -2, hydration: -2, mood: -2, energy: -6 }
  },
  {
    id: 'amb_sneeze',
    rarity: 'fail',
    title: 'Апчхи!',
    text: '{pet} громко чихнул(а) от пылинки.',
    deltas: { satiety: -1, hydration: -4, mood: -4, energy: -3, cleanliness: -2, health: -2 }
  }
];

function clamp(val, min = 0, max = 100) {
  return Math.max(min, Math.min(max, Number(val) || 0));
}

function round1(val) {
  return Math.round(val * 10) / 10;
}

function pickWeighted(items, rng = Math.random) {
  const total = items.reduce((acc, item) => acc + item.weight, 0);
  let roll = rng() * total;
  for (const item of items) {
    roll -= item.weight;
    if (roll <= 0) return item;
  }
  return items[items.length - 1];
}

function createInitialState(now = Date.now()) {
  return {
    needs: {
      satiety: 78,
      hydration: 74,
      mood: 80,
      energy: 82,
      cleanliness: 80,
      health: 100
    },
    sick: false,
    sickSinceAt: 0,
    state: 'happy',
    stateDetail: 'Счастлив и бодр',
    harmony: true,
    sleepingUntil: 0,
    actionSlot: null,
    isDead: false,
    diedAt: 0,
    deathReason: '',
    deaths: 0,
    dangerSinceAt: 0,
    reviveAt: 0,
    careScore: 0,
    totalInteractions: 0,
    lastTickAt: now,
    lastRandomEventAt: now,
    cooldowns: {
      lastAnyActionAt: 0,
      perAction: {},
      perUser: {}
    },
    viewers: {},
    bannedViewers: {},
    logs: []
  };
}

class TamagotchiEngine {
  constructor(options = {}) {
    this.getConfig = options.getConfig;
    this.rng = options.rng || Math.random;
    this.now = options.now || (() => Date.now());
    this.persist = options.persist !== false;
    this.onLog = typeof options.onLog === 'function' ? options.onLog : null;
    this.listeners = new Set();
    this.data = this._loadState();
    this._recomputeState(this.now());
  }

  _log(level, category, message, data) {
    if (!this.onLog) return;
    try {
      this.onLog(level, category, message, data);
    } catch {}
  }

  _syncSickness(now = this.now()) {
    const cfg = this.getConfig();
    if (!cfg.pet.features?.health) return;
    const health = this.data.needs.health ?? 100;
    if (!this.data.sick && health < 45) {
      this.data.sick = true;
      this.data.sickSinceAt = now;
    } else if (this.data.sick && health >= 85) {
      this.data.sick = false;
      this.data.sickSinceAt = 0;
    }
  }

  _loadState() {
    if (!this.persist) {
      return createInitialState(this.now());
    }
    ensureDirectories();
    if (!fs.existsSync(STATE_PATH)) {
      const initial = createInitialState(this.now());
      this._saveState(initial);
      return initial;
    }
    try {
      const raw = fs.readFileSync(STATE_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      const base = createInitialState(this.now());
      return {
        ...base,
        ...parsed,
        needs: { ...base.needs, ...(parsed.needs || {}) },
        cooldowns: {
          ...base.cooldowns,
          ...(parsed.cooldowns || {}),
          perAction: { ...((parsed.cooldowns && parsed.cooldowns.perAction) || {}) },
          perUser: { ...((parsed.cooldowns && parsed.cooldowns.perUser) || {}) }
        },
        viewers: parsed.viewers || {},
        bannedViewers: parsed.bannedViewers && typeof parsed.bannedViewers === 'object' ? parsed.bannedViewers : {},
        logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, 40) : []
      };
    } catch (err) {
      console.error('[Engine] Ошибка чтения state.json, создаём новое состояние:', err.message);
      return createInitialState(this.now());
    }
  }

  _saveState(target = this.data) {
    if (!this.persist) return;
    ensureDirectories();
    fs.writeFileSync(STATE_PATH, JSON.stringify(target, null, 2), 'utf8');
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(eventType, payload = {}) {
    const snapshot = this.getSnapshot();
    for (const fn of this.listeners) {
      try {
        fn({ type: eventType, payload, snapshot });
      } catch (err) {
        console.error('[Engine] Ошибка подписчика:', err.message);
      }
    }
  }

  _isSleeping(now) {
    return !this.data.isDead && this.data.sleepingUntil > now;
  }

  _getActiveActionSlot(now = this.now()) {
    const cfg = this.getConfig();
    if (this.data.isDead) return null;
    const disabled = new Set(Array.isArray(cfg.overlay?.disabledSlots) ? cfg.overlay.disabledSlots : []);
    const active = this.data.actionSlot;
    if (!active || !active.key) return null;
    if (disabled.has(active.key)) return null;
    if (now >= active.until) return null;
    return active.key;
  }

  _getDeathReason() {
    const { satiety, hydration, mood, energy } = this.data.needs;
    const cfg = this.getConfig();
    const candidates = [
      { k: 'satiety', v: satiety, reason: 'Умер от голода' },
      { k: 'hydration', v: hydration, reason: 'Умер от жажды' },
      { k: 'mood', v: mood, reason: 'Умер от глубокой тоски' },
      { k: 'energy', v: energy, reason: 'Умер от полного истощения' }
    ];
    if (cfg.pet?.features?.health) {
      candidates.push({ k: 'health', v: this.data.needs.health ?? 100, reason: 'Умер от болезни' });
    }
    return candidates.sort((a, b) => a.v - b.v)[0].reason;
  }

  _getEffectiveGraceMs(cfg) {
    const graceSec = Math.max(0, Number(cfg.death?.gracePeriodSec ?? 90));
    // Отсрочка считается в реальных секундах: у чата должно быть время спасти питомца
    return Math.round(graceSec * 1000);
  }

  _recomputeState(now = this.now()) {
    const cfg = this.getConfig();
    this._syncSickness(now);
    const { satiety, hydration, mood, energy } = this.data.needs;
    const cleanliness = this.data.needs.cleanliness ?? 80;
    const health = this.data.needs.health ?? 100;
    const features = cfg.pet.features || {};
    const minNeed = Math.min(satiety, hydration, mood, energy);
    const avgNeed = (satiety + hydration + mood + energy) / 4;
    const sleeping = this._isSleeping(now);
    const isDirty = Boolean(features.cleanliness && cleanliness < 25);
    const isSick = Boolean(features.health && this.data.sick);

    if (this.data.isDead) {
      this.data.state = 'critical';
      this.data.stateDetail = this.data.deathReason || 'Питомец погиб';
      this.data.harmony = false;
      this.data.dangerSinceAt = 0;
      return;
    }

    const deathEnabled = Boolean(cfg.death?.enabled);
    const threshold = clamp(cfg.death?.criticalThreshold ?? 0, 0, 20);
    const healthInDanger = Boolean(features.health && health <= threshold);
    if (deathEnabled && (minNeed <= threshold || healthInDanger)) {
      if (!this.data.dangerSinceAt) {
        this.data.dangerSinceAt = now;
      }
    } else {
      this.data.dangerSinceAt = 0;
    }

    this.data.harmony = minNeed >= 60;
    this.data.dirty = isDirty;
    if (isSick) {
      this.data.state = health < 25 ? 'critical' : 'bad';
      this.data.stateDetail = health < 25 ? 'Совсем плохо — срочно нужно лечение!' : 'Питомец заболел — нужна помощь!';
      return;
    }
    if (isDirty) {
      this.data.state = 'bad';
      this.data.stateDetail = 'Завонял — пора помыться!';
      return;
    }

    if (sleeping) {
      this.data.state = 'sleep';
      this.data.stateDetail = 'Спит и восстанавливает силы';
      return;
    }

    if (energy <= 15 || minNeed <= 10 || avgNeed <= 22) {
      this.data.state = 'critical';
      if (energy <= 15) {
        this.data.stateDetail = 'Критическая усталость — вырубается!';
      } else if (satiety <= 10) {
        this.data.stateDetail = 'Критически голоден!';
      } else if (hydration <= 10) {
        this.data.stateDetail = 'Критическая жажда!';
      } else {
        this.data.stateDetail = 'Критическое истощение!';
      }
      return;
    }

    if (minNeed < 35 || avgNeed < 45) {
      this.data.state = 'bad';
      const lowest = [
        { k: 'satiety', v: satiety, msg: 'Голоден и просит еды' },
        { k: 'hydration', v: hydration, msg: 'Хочет пить' },
        { k: 'mood', v: mood, msg: 'Грустит и скучает' },
        { k: 'energy', v: energy, msg: 'Устал и зевает' }
      ].sort((a, b) => a.v - b.v)[0];
      this.data.stateDetail = lowest.msg;
      return;
    }

    if (minNeed >= 70 && avgNeed >= 78) {
      this.data.state = 'happy';
      this.data.stateDetail = this.data.harmony
        ? 'Счастлив! Все потребности в гармонии'
        : 'Отличное настроение!';
      return;
    }

    this.data.state = 'normal';
    this.data.stateDetail = 'Спокоен и следит за чатом';
  }

  _pushLog(entry) {
    this.data.logs.unshift({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: this.now(),
      ...entry
    });
    if (this.data.logs.length > 40) {
      this.data.logs = this.data.logs.slice(0, 40);
    }
  }

  _applyDeltas(deltas) {
    const n = this.data.needs;
    n.satiety = round1(clamp(n.satiety + (deltas.satiety || 0)));
    n.hydration = round1(clamp(n.hydration + (deltas.hydration || 0)));
    n.mood = round1(clamp(n.mood + (deltas.mood || 0)));
    n.energy = round1(clamp(n.energy + (deltas.energy || 0)));
    if (deltas.cleanliness) {
      n.cleanliness = round1(clamp((n.cleanliness ?? 80) + (deltas.cleanliness || 0)));
    }
    if (deltas.health) {
      n.health = round1(clamp((n.health ?? 100) + (deltas.health || 0)));
    }
  }

  _triggerDeath(now, reason) {
    const cfg = this.getConfig();
    this.data.isDead = true;
    this.data.diedAt = now;
    this.data.deathReason = reason || this._getDeathReason();
    this.data.deaths = (this.data.deaths || 0) + 1;
    this.data.sleepingUntil = 0;
    this.data.dangerSinceAt = 0;

    const autoSec = Math.max(0, Number(cfg.death?.autoReviveSec ?? 0));
    this.data.reviveAt = autoSec > 0 ? now + autoSec * 1000 : 0;

    const logEntry = {
      kind: 'death',
      action: 'death',
      emoji: '💀',
      rarity: 'fail',
      title: 'Питомец погиб',
      message: `${cfg.pet.name} погиб (${this.data.deathReason}).`,
      user: 'Система',
      source: 'system',
      deltas: {}
    };
    this._pushLog(logEntry);
    this._recomputeState(now);
    this._log('warn', 'death', `Питомец погиб: ${this.data.deathReason}`, {
      reason: this.data.deathReason,
      needs: { ...this.data.needs },
      sick: Boolean(this.data.sick),
      deathConfig: {
        enabled: cfg.death?.enabled,
        criticalThreshold: cfg.death?.criticalThreshold,
        gracePeriodSec: cfg.death?.gracePeriodSec,
        autoReviveSec: cfg.death?.autoReviveSec
      }
    });
    this._saveState();
    this.emit('death', logEntry);
    return logEntry;
  }

  killPet(reason = 'Тестовая гибель') {
    const now = this.now();
    if (this.data.isDead) {
      return this.getSnapshot(now);
    }
    this._triggerDeath(now, reason);
    return this.getSnapshot(now);
  }

  /**
   * Возвращает список зрителей из топа заботы, которым разрешено воскрешать в чате.
   * Ограничение действует только для source === 'chat' (баллы, админка и авто-возрождение — без ограничений).
   */
  getReviveAllowedViewers() {
    const cfg = this.getConfig();
    const limit = Math.max(0, Number(cfg.death?.reviveTopLimit ?? 0) || 0);
    if (limit <= 0) return null;
    return this.getTopViewers(limit);
  }

  isReviveAllowedForUser(user) {
    const allowed = this.getReviveAllowedViewers();
    if (allowed === null) return true;
    const normalized = String(user || '').trim().toLowerCase();
    if (!normalized) return false;
    return allowed.some((v) => String(v.name || '').trim().toLowerCase() === normalized);
  }

  revive({ user = 'Система', source = 'dashboard', customNow, skipTopLimit = false } = {}) {
    const now = customNow ?? this.now();
    const cfg = this.getConfig();
    if (!this.data.isDead) {
      return { ok: false, error: 'not_dead', message: `${cfg.pet.name} сейчас жив!` };
    }
    // В чате воскрешать могут только зрители из топа заботы (по умолчанию топ-3)
    if (source === 'chat' && !skipTopLimit && !this.isReviveAllowedForUser(user)) {
      const limit = Math.max(0, Number(cfg.death?.reviveTopLimit ?? 0) || 0);
      const top = this.getTopViewers(limit);
      const names = top.map((v) => v.name).join(', ');
      return {
        ok: false,
        error: 'revive_not_in_top',
        message: limit > 0 && names
          ? `💀 ${cfg.pet.name} погиб. Воскресить в чате могут только топ-${limit} заботы: ${names}.`
          : `💀 ${cfg.pet.name} погиб. Воскресить может любой зритель командой !воскресить.`
      };
    }

    const restoreVal = round1(clamp(cfg.death?.reviveNeedsPercent ?? 55, 10, 100));
    this.data.isDead = false;
    this.data.diedAt = 0;
    this.data.deathReason = '';
    this.data.reviveAt = 0;
    this.data.dangerSinceAt = 0;
    this.data.sleepingUntil = 0;
    this.data.needs = {
      satiety: restoreVal,
      hydration: restoreVal,
      mood: restoreVal,
      energy: restoreVal,
      cleanliness: Math.max(restoreVal, 80),
      health: 100
    };
    this.data.sick = false;
    this.data.sickSinceAt = 0;
    this.data.dirty = false;

    const logEntry = {
      kind: 'revive',
      action: 'revive',
      actionLabel: 'Воскресить',
      emoji: '✨',
      rarity: 'crit',
      title: 'Воскрешение!',
      message: source === 'auto'
        ? `${cfg.pet.name} возродился с новыми силами!`
        : `${user} воскресил(а) ${cfg.pet.name}!`,
      user,
      source,
      deltas: {}
    };
    this._pushLog(logEntry);
    this._recomputeState(now);
    this._log('info', 'revive', `Воскрешение (${source}) от ${user}`, {
      needs: { ...this.data.needs }
    });
    this._saveState();
    this.emit('revive', logEntry);
    return {
      ok: true,
      result: logEntry,
      snapshot: this.getSnapshot(now)
    };
  }

  /**
   * Тик экономики потребностей. Возвращает null, если на паузе или прошло <= 0 мс.
   */
  tick(customNow) {
    const now = customNow ?? this.now();
    const cfg = this.getConfig();
    const rawElapsedMs = Math.max(0, now - (this.data.lastTickAt || now));
    const elapsedMs = rawElapsedMs;
    this.data.lastTickAt = now;

    if (this.data.isDead) {
      if (this.data.reviveAt > 0 && now >= this.data.reviveAt) {
        this.revive({ user: 'Время', source: 'auto', customNow: now });
        return { ticked: true, randomEvent: null, autoRevived: true };
      }
      return { ticked: false, randomEvent: null };
    }

    if (cfg.pet.paused || elapsedMs <= 0) {
      if (this.data.sleepingUntil > 0 && this.data.sleepingUntil <= now) {
        this.data.sleepingUntil = 0;
        this._recomputeState(now);
        this._saveState();
        this.emit('state_update');
      }
      return { ticked: false, randomEvent: null };
    }

    const timeScale = Math.max(0.1, Number(cfg.pet.timeScale) || 1);
    const rawMinutes = (elapsedMs / 60000) * timeScale;
    // Ограничиваем «догоняющий» тик после долгого простоя приложения (ночь, сон ПК),
    // иначе при x20 все шкалы за один тик обнуляются
    const MAX_GAME_MINUTES_PER_TICK = 10;
    const minutes = Math.min(rawMinutes, MAX_GAME_MINUTES_PER_TICK);
    if (rawMinutes > MAX_GAME_MINUTES_PER_TICK + 0.01) {
      this._log('info', 'tick.catchup_capped', `Простой ${Math.round(elapsedMs / 1000)}с (x${timeScale}) — учтено ${MAX_GAME_MINUTES_PER_TICK} игровых мин вместо ${round1(rawMinutes)}`, {
        rawElapsedSec: Math.round(elapsedMs / 1000),
        rawGameMinutes: round1(rawMinutes),
        appliedGameMinutes: MAX_GAME_MINUTES_PER_TICK
      });
    }
    const base = cfg.pet.decayPerMinute;
    const n = this.data.needs;

    const sleeping = this._isSleeping(now);
    const healthBefore = n.health ?? 100;
    const sickBefore = Boolean(this.data.sick);
    const stateBefore = this.data.state;

    if (sleeping) {
      // Во время сна энергия быстро восстанавливается, а голод/жажда тратятся вдвое медленнее
      n.satiety = round1(clamp(n.satiety - base.satiety * 0.5 * minutes));
      n.hydration = round1(clamp(n.hydration - base.hydration * 0.5 * minutes));
      n.mood = round1(clamp(n.mood - base.mood * 0.3 * minutes));
      n.energy = round1(clamp(n.energy + 18 * minutes));
      if (n.energy >= 98) {
        this.data.sleepingUntil = 0;
      }
    } else {
      // Взаимосвязанный расход: при сильном голоде или жажде настроение и энергия падают быстрее
      const hungerStress = n.satiety < 25 || n.hydration < 25 ? 1.75 : 1;
      const tiredStress = n.energy < 25 ? 1.35 : 1;

      n.satiety = round1(clamp(n.satiety - base.satiety * minutes));
      n.hydration = round1(clamp(n.hydration - base.hydration * minutes));
      n.mood = round1(clamp(n.mood - base.mood * hungerStress * tiredStress * minutes));
      n.energy = round1(clamp(n.energy - base.energy * (n.satiety < 20 ? 1.35 : 1) * minutes));
    }

    // Чистота и здоровье (если включены в настройках)
    const features = cfg.pet.features || {};
    if (features.cleanliness) {
      const cleanDecay = base.cleanliness ?? 1.3;
      n.cleanliness = round1(clamp((n.cleanliness ?? 80) - cleanDecay * (sleeping ? 0.4 : 1) * minutes));
      // Грязь бьёт по настроению
      if (n.cleanliness < 20) {
        n.mood = round1(clamp(n.mood - 1.2 * minutes));
      }
    }
    if (features.health) {
      // Здоровье падает, если питомец голоден, хочет пить или грязный
      let healthDelta = 0;
      if (n.satiety < 20) healthDelta -= 1.5 * minutes;
      if (n.hydration < 20) healthDelta -= 1.5 * minutes;
      if (features.cleanliness && (n.cleanliness ?? 80) < 15) healthDelta -= 1.0 * minutes;
      if (healthDelta !== 0) {
        n.health = round1(clamp((n.health ?? 100) + healthDelta));
      }
      // Болезнь бьёт по настроению и энергии
      if (this.data.sick) {
        n.mood = round1(clamp(n.mood - 0.8 * minutes));
        n.energy = round1(clamp(n.energy - 0.6 * minutes));
        // Без лечения здоровье продолжает медленно падать
        n.health = round1(clamp((n.health ?? 100) - 0.4 * minutes));
      }
      // Болезнь: если здоровье упало ниже 45 — питомец заболевает; при здоровье >= 85 — выздоравливает
      this._syncSickness(now);
      if (!sickBefore && this.data.sick) {
        this._log('warn', 'health.sick', 'Питомец заболел', { health: n.health, satiety: n.satiety, hydration: n.hydration, cleanliness: n.cleanliness });
      } else if (sickBefore && !this.data.sick) {
        this._log('info', 'health.recovered', 'Питомец выздоровел', { health: n.health });
      }
      if (healthBefore > 0 && n.health <= 0) {
        this._log('warn', 'health.zero', 'Здоровье упало до 0', { needs: { ...n } });
      }
    }

    let randomEvent = null;
    const eventsCfg = cfg.pet.randomEvents || {};
    const eventsEnabled = eventsCfg.enabled !== false;
    const allowSleeping = Boolean(eventsCfg.allowWhileSleeping);
    const eventIntervalMs = Math.max(15000, (cfg.pet.randomEventIntervalSec || 120) * 1000) / timeScale;
    if (
      eventsEnabled &&
      (!sleeping || allowSleeping) &&
      now - (this.data.lastRandomEventAt || now) >= eventIntervalMs
    ) {
      this.data.lastRandomEventAt = now;
      if (this.rng() < (cfg.pet.randomEventChance ?? 0.35)) {
        randomEvent = this.triggerRandomEvent(now, false);
      }
    }

    const dangerBefore = this.data.dangerSinceAt;
    this._recomputeState(now);
    if (this.data.state !== stateBefore) {
      this._log('info', 'state.change', `${stateBefore} -> ${this.data.state}`, {
        stateDetail: this.data.stateDetail,
        needs: { ...n }
      });
    }
    if (this.data.dangerSinceAt > 0 && dangerBefore === 0) {
      this._log('warn', 'death.danger', 'Питомец в опасности', {
        minNeed: Math.min(n.satiety, n.hydration, n.mood, n.energy),
        health: n.health,
        threshold: clamp(cfg.death?.criticalThreshold ?? 0, 0, 20),
        graceSec: cfg.death?.gracePeriodSec,
        remainingSec: Math.max(0, Math.ceil(this._getEffectiveGraceMs(cfg) / 1000))
      });
    }
    this._tickCounter = (this._tickCounter || 0) + 1;
    if (this._tickCounter % 12 === 0) {
      this._log('info', 'tick', 'Плановый срез состояния', {
        needs: { ...n },
        state: this.data.state,
        sick: Boolean(this.data.sick),
        sleeping,
        timeScale: cfg.pet.timeScale,
        minutes: round1(minutes)
      });
    }

    // Проверка смерти после окончания отсрочки спасения
    if (cfg.death?.enabled && this.data.dangerSinceAt > 0) {
      const effectiveGraceMs = this._getEffectiveGraceMs(cfg);
      if (now - this.data.dangerSinceAt >= effectiveGraceMs) {
        this._triggerDeath(now, this._getDeathReason());
        return { ticked: true, randomEvent, died: true };
      }
    }

    this._saveState();
    this.emit('tick', { randomEvent });
    return { ticked: true, randomEvent };
  }

  triggerRandomEvent(customNow, shouldSave = true, forcedEventId = null) {
    if (this.data.isDead) return null;
    const now = customNow ?? this.now();
    const cfg = this.getConfig();
    const customEvents = Array.isArray(cfg.pet.randomEvents?.custom) ? cfg.pet.randomEvents.custom : [];
    const allEvents = [...RANDOM_AMBIENT_EVENTS, ...customEvents];
    const forced = forcedEventId
      ? allEvents.find((e) => e.id === forcedEventId)
      : null;
    let ev = forced;
    if (!ev) {
      const weights = cfg.pet.randomEvents?.weights || {};
      const pool = allEvents
        .map((e) => ({ ev: e, weight: weights[e.id] === undefined ? 1 : Math.max(0, Number(weights[e.id]) || 0) }))
        .filter((item) => item.weight > 0);
      if (pool.length === 0) return null;
      ev = pickWeighted(pool, this.rng).ev;
    }
    const deltas = ev.deltas || {};
    const features = cfg.pet.features || {};
    const appliedDeltas = { ...deltas };
    if (appliedDeltas.cleanliness && !features.cleanliness) delete appliedDeltas.cleanliness;
    if (appliedDeltas.health && !features.health) delete appliedDeltas.health;
    this._applyDeltas(appliedDeltas);
    if (features.health) {
      this._syncSickness(now);
    }
    const formatted = String(ev.text || '').replace(/\{pet\}/g, cfg.pet.name);

    const logEntry = {
      kind: 'random_event',
      action: 'event',
      eventId: ev.id,
      rarity: ev.rarity || 'common',
      title: ev.title || 'Событие',
      message: formatted,
      user: cfg.pet.name,
      source: 'random',
      deltas: appliedDeltas
    };
    this._pushLog(logEntry);
    this._recomputeState(now);
    this._log('info', 'random_event', `${logEntry.title}: ${formatted}`, {
      eventId: ev.id,
      rarity: logEntry.rarity,
      deltas: appliedDeltas,
      needsAfter: { ...this.data.needs },
      state: this.data.state,
      sick: Boolean(this.data.sick)
    });
    if (shouldSave) {
      this._saveState();
      this.emit('random_event', logEntry);
    }
    return logEntry;
  }

  getCooldownStatus(action, user, now = this.now()) {
    const cfg = this.getConfig();
    const cd = cfg.cooldowns;
    const normalizedUser = String(user || 'anonymous').trim().toLowerCase();

    const anyLeftMs = Math.max(0, (this.data.cooldowns.lastAnyActionAt || 0) + cd.globalAnyActionSec * 1000 - now);
    const actionSec = cd.perActionSec[action] ?? 15;
    const actionLast = (this.data.cooldowns.perAction && this.data.cooldowns.perAction[action]) || 0;
    const actionLeftMs = Math.max(0, actionLast + actionSec * 1000 - now);

    const userLast = (this.data.cooldowns.perUser && this.data.cooldowns.perUser[normalizedUser]) || 0;
    const userLeftMs = Math.max(0, userLast + cd.perUserSec * 1000 - now);

    const maxLeftMs = Math.max(anyLeftMs, actionLeftMs, userLeftMs);
    let reason = null;
    if (maxLeftMs > 0) {
      if (actionLeftMs === maxLeftMs) {
        reason = 'action';
      } else if (userLeftMs === maxLeftMs) {
        reason = 'user';
      } else {
        reason = 'global';
      }
    }

    return {
      blocked: maxLeftMs > 0,
      remainingSec: Math.ceil(maxLeftMs / 1000),
      reason,
      actionRemainingSec: Math.ceil(actionLeftMs / 1000),
      userRemainingSec: Math.ceil(userLeftMs / 1000),
      globalRemainingSec: Math.ceil(anyLeftMs / 1000)
    };
  }

  /**
   * Выполняет взаимодействие зрителя с питомцем.
   * source: 'chat' | 'channel_points' | 'dashboard'
   */
  performAction({ action, user = 'Зритель', source = 'chat', bypassCooldown = false, customNow, item = null }) {
    const now = customNow ?? this.now();
    const cfg = this.getConfig();
    const displayUser = String(user || 'Зритель').trim() || 'Зритель';
    const normalizedUser = displayUser.toLowerCase();

    // Забаненные зрители не могут взаимодействовать с питомцем
    if (this.data.bannedViewers && this.data.bannedViewers[normalizedUser]) {
      return {
        ok: false,
        error: 'banned',
        message: `🚫 ${displayUser} забанен(а) и не может взаимодействовать с питомцем.`
      };
    }

    if (action === 'revive') {
      return this.revive({ user: displayUser, source, customNow: now });
    }

    if (!ACTION_META[action]) {
      return { ok: false, error: 'unknown_action', message: `Неизвестное действие: ${action}` };
    }

    if (this.data.isDead) {
      return {
        ok: false,
        error: 'pet_dead',
        message: `💀 ${cfg.pet.name} погиб (${this.data.deathReason})! Используй !воскресить.`
      };
    }

    // Помыть/полечить работают только при включённом показателе — иначе говорим, где включить
    const features = cfg.pet.features || {};
    if (action === 'wash' && !features.cleanliness) {
      return {
        ok: false,
        error: 'feature_disabled',
        message: '🧼 Показатель «Чистота и уход» выключен. Включи его: вкладка «⚙️ Экономика и Откаты» → «Дополнительные показатели».'
      };
    }
    if (action === 'heal' && !features.health) {
      return {
        ok: false,
        error: 'feature_disabled',
        message: '❤️ Показатель «Здоровье и болезнь» выключен. Включи его: вкладка «⚙️ Экономика и Откаты» → «Дополнительные показатели».'
      };
    }

    const shouldBypass =
      bypassCooldown ||
      (source === 'channel_points' && cfg.cooldowns.channelPointsBypassCooldown);

    if (!shouldBypass) {
      const cdStatus = this.getCooldownStatus(action, displayUser, now);
      if (cdStatus.blocked) {
        let reasonText = `подожди ${cdStatus.remainingSec} сек.`;
        if (cdStatus.reason === 'action') {
          reasonText = `действие «${ACTION_META[action].label}» на откате (${cdStatus.remainingSec} сек.)`;
        } else if (cdStatus.reason === 'user') {
          reasonText = `${displayUser}, твой персональный откат ещё ${cdStatus.remainingSec} сек.`;
        }
        return {
          ok: false,
          error: 'cooldown',
          cooldown: cdStatus,
          message: `⏳ Откат: ${reasonText}`
        };
      }
    }

    // Проверка специальных условий экономики до броска рандома
    let outcome;
    const n = this.data.needs;

    if (action === 'play' && n.energy < 15) {
      outcome = {
        id: 'play_too_tired',
        rarity: 'fail',
        title: 'Слишком устал',
        text: '{pet} слишком вымотался для игр! Сначала нужно !спать или попить.',
        deltas: { satiety: -1, hydration: -2, mood: -4, energy: 0 }
      };
    } else if (action === 'feed' && n.satiety >= 93 && this.rng() < 0.65) {
      outcome = {
        id: 'feed_overeat',
        rarity: 'quirky',
        title: 'Переел!',
        text: '{user} перекормил(а) {pet} — животик набит, двигаться лень!',
        deltas: { satiety: 7, hydration: -5, mood: -6, energy: -8 }
      };
    } else if (action === 'wash' && features.cleanliness && (n.cleanliness ?? 80) >= 92) {
      outcome = {
        id: 'wash_already_clean',
        rarity: 'quirky',
        title: 'Уже чистый!',
        text: '{pet} и так сияет чистотой — {user} лишь слегка освежил(а) шёрстку.',
        deltas: { satiety: 0, hydration: 0, mood: 4, energy: 1 },
        cleanliness: 5
      };
    } else if (action === 'heal' && features.health && !this.data.sick && (n.health ?? 100) >= 92) {
      outcome = {
        id: 'heal_already_healthy',
        rarity: 'quirky',
        title: 'И так здоров!',
        text: '{pet} чувствует себя отлично — {user} на всякий случай дал(а) витаминку.',
        deltas: { satiety: 0, hydration: 0, mood: 3, energy: 1 },
        health: 3
      };
    } else {
      outcome = pickWeighted(RNG_TABLES[action], this.rng);
    }

    // Предмет для осмысленных команд: !покормить пицца, !поиграть мяч и т.п.
    let usedItem = null;
    if (item) {
      const found = findItem(action, item, cfg.items);
      if (found) {
        usedItem = found;
        outcome = {
          ...outcome,
          title: found.name,
          text: found.text || outcome.text,
          deltas: { ...found.deltas }
        };
      }
    }

    // Если питомец спал, активная еда/игра будит его
    if (action !== 'sleep' && this._isSleeping(now)) {
      this.data.sleepingUntil = 0;
    }

    // Если команда сна, запускаем короткий сон/отдых
    if (action === 'sleep') {
      const durSec = outcome.sleepDurationSec || 20;
      const timeScale = Math.max(0.1, Number(cfg.pet.timeScale) || 1);
      this.data.sleepingUntil = now + Math.round((durSec * 1000) / timeScale);
    }

    this._applyDeltas(outcome.deltas);

    // Чистота и здоровье: доп. эффект действия (только если показатель включён в настройках)
    const cleanlinessApplied = Boolean(features.cleanliness && outcome.cleanliness);
    const healthApplied = Boolean(features.health && outcome.health);
    if (cleanlinessApplied) {
      const n2 = this.data.needs;
      n2.cleanliness = round1(clamp((n2.cleanliness ?? 80) + outcome.cleanliness));
    }
    if (healthApplied) {
      const n2 = this.data.needs;
      n2.health = round1(clamp((n2.health ?? 100) + outcome.health));
      if (this.data.sick && n2.health >= 85) {
        this.data.sick = false;
        this.data.sickSinceAt = 0;
      }
    }
    // Мытьё снимает болезнь, если здоровье уже восстановилось
    if (action === 'wash' && features.health && this.data.sick && this.data.needs.health >= 70) {
      this.data.sick = false;
      this.data.sickSinceAt = 0;
    }

    // Запись откатов (если это не обход и не мгновенная пропуск-кнопка)
    if (!shouldBypass) {
      this.data.cooldowns.lastAnyActionAt = now;
      this.data.cooldowns.perAction[action] = now;
      this.data.cooldowns.perUser[normalizedUser] = now;

      // Чистим устаревшие персональные откаты, чтобы файл не разрастался
      const expireBefore = now - Math.max(300000, cfg.cooldowns.perUserSec * 2000);
      for (const [u, ts] of Object.entries(this.data.cooldowns.perUser)) {
        if (ts < expireBefore) delete this.data.cooldowns.perUser[u];
      }
    }

    // Экономика наград (очки заботы)
    const harmonyMult = this.data.harmony ? 1.25 : 1;
    const rarityScore = outcome.rarity === 'crit' ? 25 : outcome.rarity === 'fail' ? 3 : 10;
    const earnedScore = Math.round(rarityScore * harmonyMult);

    this.data.careScore += earnedScore;
    this.data.totalInteractions += 1;

    if (!this.data.viewers[normalizedUser]) {
      this.data.viewers[normalizedUser] = {
        name: displayUser,
        score: 0,
        actions: 0,
        crits: 0,
        lastActionAt: now
      };
    }
    const viewer = this.data.viewers[normalizedUser];
    viewer.name = displayUser;
    viewer.score += earnedScore;
    viewer.actions += 1;
    if (outcome.rarity === 'crit') viewer.crits += 1;
    viewer.lastActionAt = now;

    const message = outcome.text
      .replace(/\{user\}/g, displayUser)
      .replace(/\{pet\}/g, cfg.pet.name);

    // Временный слот действия (еда / игра / вода)
    const slotByAction = { feed: 'eating', play: 'playing', drink: 'drinking', gift: 'joy' };
    const actionSlotKey = slotByAction[action];
    if (actionSlotKey) {
      const sec = Math.max(1, Number(cfg.overlay?.actionSlotSec) || 5);
      this.data.actionSlot = { key: actionSlotKey, until: now + sec * 1000 };
    }

    // В лог попадают только реально применённые дельты (чистота/здоровье — если показатель включён)
    const loggedDeltas = { ...outcome.deltas };
    if (cleanlinessApplied) loggedDeltas.cleanliness = outcome.cleanliness;
    if (healthApplied) loggedDeltas.health = outcome.health;

    const logEntry = {
      kind: 'action',
      action,
      actionLabel: ACTION_META[action].label,
      emoji: ACTION_META[action].emoji,
      rarity: outcome.rarity,
      title: outcome.title,
      message,
      user: displayUser,
      source,
      deltas: loggedDeltas,
      earnedScore,
      item: usedItem ? { id: usedItem.id, name: usedItem.name } : null
    };

    this._pushLog(logEntry);
    this._recomputeState(now);
    this._log('info', 'action', `${action} от ${displayUser} (${source})`, {
      action,
      user: displayUser,
      source,
      rarity: outcome.rarity,
      title: outcome.title,
      item: usedItem ? usedItem.id : null,
      deltas: loggedDeltas,
      earnedScore,
      needsAfter: { ...this.data.needs },
      state: this.data.state,
      sick: Boolean(this.data.sick),
      harmony: Boolean(this.data.harmony)
    });
    this._saveState();
    this.emit('action', logEntry);

    return {
      ok: true,
      result: logEntry,
      snapshot: this.getSnapshot(now)
    };
  }

  setNeeds(partialNeeds) {
    const now = this.now();
    const before = { ...this.data.needs };
    for (const key of ['satiety', 'hydration', 'mood', 'energy', 'cleanliness', 'health']) {
      if (partialNeeds[key] !== undefined) {
        this.data.needs[key] = round1(clamp(partialNeeds[key]));
      }
    }
    this._syncSickness(now);
    this._recomputeState(now);
    this._log('info', 'admin.setNeeds', 'Ручное изменение потребностей', { before, after: { ...this.data.needs }, state: this.data.state });
    this._saveState();
    this.emit('admin_update');
    return this.getSnapshot(now);
  }

  wakeUp() {
    const now = this.now();
    this.data.sleepingUntil = 0;
    this._recomputeState(now);
    this._saveState();
    this.emit('admin_update');
    return this.getSnapshot(now);
  }

  resetCooldowns() {
    this.data.cooldowns = { lastAnyActionAt: 0, perAction: {}, perUser: {} };
    this._saveState();
    this.emit('admin_update');
    return this.getSnapshot();
  }

  resetPet() {
    const fresh = createInitialState(this.now());
    // Топ заботы, очки и бан-лист не сбрасываются при сбросе питомца
    fresh.viewers = this.data.viewers || {};
    fresh.bannedViewers = this.data.bannedViewers || {};
    fresh.careScore = this.data.careScore || 0;
    this.data = fresh;
    this._recomputeState(this.now());
    this._log('info', 'admin.resetPet', 'Сброс питомца');
    this._pushLog({
      kind: 'system',
      action: 'reset',
      rarity: 'common',
      title: 'Новая жизнь',
      message: 'Тамагочи перезапущен с полными силами!',
      user: 'Система',
      source: 'dashboard',
      deltas: {}
    });
    this._saveState();
    this.emit('admin_update');
    return this.getSnapshot();
  }

  clearTopViewers() {
    this.data.viewers = {};
    this.data.careScore = 0;
    this._log('info', 'admin.clearTop', 'Топ заботы очищен');
    this._pushLog({
      kind: 'system',
      action: 'clear_top',
      rarity: 'common',
      title: 'Топ очищен',
      message: 'Очки заботы всех зрителей сброшены.',
      user: 'Система',
      source: 'dashboard',
      deltas: {}
    });
    this._saveState();
    this.emit('admin_update');
    return this.getSnapshot();
  }

  _findViewerKey(user) {
    const key = String(user || '').trim().toLowerCase();
    if (!key) return null;
    if (this.data.viewers[key]) return key;
    for (const [k, v] of Object.entries(this.data.viewers || {})) {
      if (String(v.name || '').trim().toLowerCase() === key) return k;
    }
    return null;
  }

  removeViewer(user) {
    const key = this._findViewerKey(user);
    if (!key) {
      return { ok: false, error: 'viewer_not_found', message: `Зритель «${user}» не найден в топе.` };
    }
    const viewer = this.data.viewers[key];
    delete this.data.viewers[key];
    this.data.careScore = Math.max(0, (this.data.careScore || 0) - (viewer.score || 0));
    this._log('info', 'admin.removeViewer', `Зритель удалён из топа: ${viewer.name}`, { score: viewer.score, actions: viewer.actions });
    this._pushLog({
      kind: 'system',
      action: 'remove_viewer',
      rarity: 'common',
      title: 'Зритель удалён из топа',
      message: `${viewer.name} удалён(а) из топа заботы (снято ${viewer.score} очк.).`,
      user: 'Система',
      source: 'dashboard',
      deltas: {}
    });
    this._saveState();
    this.emit('admin_update');
    return {
      ok: true,
      message: `Зритель ${viewer.name} удалён из топа (снято ${viewer.score} очк.).`,
      snapshot: this.getSnapshot()
    };
  }

  banViewer(user) {
    const rawName = String(user || '').trim();
    const key = this._findViewerKey(rawName) || rawName.toLowerCase();
    if (!key) {
      return { ok: false, error: 'invalid_user', message: 'Не указан зритель для бана.' };
    }
    const viewer = this.data.viewers[key];
    const name = viewer?.name || rawName;
    if (viewer) {
      delete this.data.viewers[key];
      this.data.careScore = Math.max(0, (this.data.careScore || 0) - (viewer.score || 0));
    }
    this.data.bannedViewers = {
      ...(this.data.bannedViewers || {}),
      [key]: { name, bannedAt: this.now() }
    };
    if (this.data.cooldowns?.perUser) delete this.data.cooldowns.perUser[key];
    this._log('warn', 'admin.banViewer', `Зритель забанен: ${name}`, { score: viewer?.score || 0 });
    this._pushLog({
      kind: 'system',
      action: 'ban_viewer',
      rarity: 'fail',
      title: 'Зритель забанен',
      message: `${name} забанен(а) — его/её команды и награды больше не действуют.`,
      user: 'Система',
      source: 'dashboard',
      deltas: {}
    });
    this._saveState();
    this.emit('admin_update');
    return {
      ok: true,
      message: `${name} забанен(а): команды и награды этого зрителя игнорируются.`,
      snapshot: this.getSnapshot()
    };
  }

  unbanViewer(user) {
    const key = String(user || '').trim().toLowerCase();
    if (!key || !this.data.bannedViewers || !this.data.bannedViewers[key]) {
      return { ok: false, error: 'not_banned', message: `Зритель «${user}» не найден в бан-листе.` };
    }
    const name = this.data.bannedViewers[key].name || user;
    delete this.data.bannedViewers[key];
    this._log('info', 'admin.unbanViewer', `Зритель разбанен: ${name}`);
    this._pushLog({
      kind: 'system',
      action: 'unban_viewer',
      rarity: 'common',
      title: 'Зритель разбанен',
      message: `${name} снова может взаимодействовать с питомцем.`,
      user: 'Система',
      source: 'dashboard',
      deltas: {}
    });
    this._saveState();
    this.emit('admin_update');
    return {
      ok: true,
      message: `${name} разбанен(а).`,
      snapshot: this.getSnapshot()
    };
  }

  getTopViewers(limit = 10) {
    return Object.values(this.data.viewers)
      .sort((a, b) => b.score - a.score || b.actions - a.actions)
      .slice(0, limit);
  }

  getStatusChatSummary() {
    const snap = this.getSnapshot();
    const { needs, stateMeta, petName } = snap;
    if (snap.isDead) {
      const rev = snap.reviveRemainingSec != null
        ? `Авто-возрождение через ${snap.reviveRemainingSec}с.`
        : 'Напиши !воскресить.';
      const topLimit = snap.reviveTopLimit;
      const topNames = (snap.reviveTopViewers || []).map((v) => v.name).join(', ');
      const who = topLimit > 0 && topNames ? ` Воскресить в чате могут топ-${topLimit} заботы: ${topNames}.` : '';
      return `💀 ${petName} погиб (${snap.deathReason}). ${rev}${who}`;
    }
    const parts = [
      `${petName} сейчас: ${stateMeta.label}`,
      `Сытость: ${Math.round(needs.satiety)}%`,
      `Вода: ${Math.round(needs.hydration)}%`,
      `Настроение: ${Math.round(needs.mood)}%`,
      `Энергия: ${Math.round(needs.energy)}%`
    ];
    if (snap.features?.cleanliness) parts.push(`Чистота: ${Math.round(needs.cleanliness ?? 80)}%`);
    if (snap.features?.health) parts.push(`Здоровье: ${Math.round(needs.health ?? 100)}%${snap.sick ? ' 🤒' : ''}`);
    return parts.join(' | ');
  }

  getTopChatSummary(limit = 5) {
    const top = this.getTopViewers(limit);
    if (!top.length) return '🏆 Таблица лидеров пока пуста — покорми питомца первым!';
    const medals = ['🥇', '🥈', '🥉', '4.', '5.'];
    const list = top.map((v, i) => `${medals[i] || `${i + 1}.`} ${v.name} — ${v.score} очк.`).join(' | ');
    return `🏆 Топ заботы: ${list}`;
  }

  getSnapshot(now = this.now()) {
    const cfg = this.getConfig();
    this._recomputeState(now);
    const themeInfo = resolveActiveTheme(cfg.overlay || {}, cfg.pet || {}, new Date(now));

    const cooldowns = {};
    for (const actionKey of Object.keys(ACTION_META)) {
      const actionSec = cfg.cooldowns.perActionSec[actionKey] ?? 15;
      const lastAction = (this.data.cooldowns.perAction && this.data.cooldowns.perAction[actionKey]) || 0;
      const anyLeft = Math.max(0, (this.data.cooldowns.lastAnyActionAt || 0) + cfg.cooldowns.globalAnyActionSec * 1000 - now);
      const actLeft = Math.max(0, lastAction + actionSec * 1000 - now);
      cooldowns[actionKey] = {
        remainingSec: Math.ceil(Math.max(anyLeft, actLeft) / 1000),
        totalSec: actionSec
      };
    }

    let deathDangerRemainingSec = null;
    if (cfg.death?.enabled && !this.data.isDead && this.data.dangerSinceAt > 0) {
      const effectiveGraceMs = this._getEffectiveGraceMs(cfg);
      deathDangerRemainingSec = Math.max(0, Math.ceil((effectiveGraceMs - (now - this.data.dangerSinceAt)) / 1000));
    }

    const reviveRemainingSec =
      this.data.isDead && this.data.reviveAt > 0
        ? Math.max(0, Math.ceil((this.data.reviveAt - now) / 1000))
        : null;
    const reviveTopLimit = Math.max(0, Number(cfg.death?.reviveTopLimit ?? 0) || 0);

    return {
      petName: cfg.pet.name,
      needs: { ...this.data.needs },
      state: this.data.state,
      stateMeta: STATE_META[this.data.state],
      stateDetail: this.data.stateDetail,
      harmony: this.data.harmony,
      isSleeping: this._isSleeping(now),
      actionSlot: this._getActiveActionSlot(now),
      sleepingRemainingSec: Math.max(0, Math.ceil((this.data.sleepingUntil - now) / 1000)),
      isDead: this.data.isDead,
      deathReason: this.data.deathReason,
      deaths: this.data.deaths || 0,
      deathEnabled: Boolean(cfg.death?.enabled),
      deathPhrase: cfg.death?.phrase || '',
      deathGrayscale: cfg.death?.grayscale !== false,
      reviveTopLimit,
      reviveTopViewers: reviveTopLimit > 0 ? this.getTopViewers(reviveTopLimit).map((v) => ({ name: v.name, score: v.score })) : [],
      theme: themeInfo.key,
      themeReason: themeInfo.reason,
      dirty: Boolean(this.data.dirty),
      sick: Boolean(this.data.sick),
      features: {
        cleanliness: Boolean(cfg.pet.features?.cleanliness),
        health: Boolean(cfg.pet.features?.health)
      },
      deathDangerRemainingSec,
      reviveRemainingSec,
      careScore: this.data.careScore,
      totalInteractions: this.data.totalInteractions,
      paused: cfg.pet.paused,
      timeScale: cfg.pet.timeScale,
      cooldowns,
      topViewers: this.getTopViewers(10),
      bannedViewers: Object.values(this.data.bannedViewers || {}),
      logs: this.data.logs.slice(0, 20),
      serverNow: now
    };
  }
}

module.exports = {
  ACTION_META,
  STATE_META,
  RNG_TABLES,
  RANDOM_AMBIENT_EVENTS,
  TamagotchiEngine,
  createInitialState
};
