const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
// В Electron-приложении данные и спрайты можно вынести за пределы app.asar через переменные окружения
const DATA_DIR = process.env.TAMAGOCHI_DATA_DIR
  ? path.resolve(process.env.TAMAGOCHI_DATA_DIR)
  : path.join(ROOT_DIR, 'data');
const ASSETS_STATES_DIR = process.env.TAMAGOCHI_ASSETS_DIR
  ? path.resolve(process.env.TAMAGOCHI_ASSETS_DIR)
  : path.join(ROOT_DIR, 'assets', 'states');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

// Базовые слоты состояний + слоты событий (смерть, еда, игра, вода)
const STATE_KEYS = ['happy', 'normal', 'bad', 'sleep', 'critical', 'dead', 'eating', 'playing', 'drinking', 'joy', 'dirty', 'sick'];
const BASE_STATE_KEYS = ['happy', 'normal', 'bad', 'sleep', 'critical'];
const ALLOWED_IMAGE_EXTS = ['.png', '.gif', '.webp', '.jpg', '.jpeg', '.svg'];

const DEFAULT_CONFIG = {
  server: {
    port: 3030,
    host: '127.0.0.1'
  },
  pet: {
    name: 'Пиксель',
    tickIntervalMs: 5000,
    timeScale: 1,
    paused: false,
    // Базовый расход потребностей за 1 минуту (при timeScale = 1)
    decayPerMinute: {
      satiety: 1.6,
      hydration: 2.1,
      mood: 1.2,
      energy: 1.4,
      cleanliness: 1.3,
      health: 0.5
    },
    // Дополнительные показатели (можно включать/отключать)
    features: {
      // Чистота: падает со временем, команда !помыть
      cleanliness: false,
      // Здоровье и болезнь: падает от голода/грязи, лечится !лечить
      health: false
    },
    // Настройки здоровья и болезни (независимы от остальных показателей)
    health: {
      // Дополнительное падение здоровья, пока питомец болеет (в минуту при x1)
      sickDecayPerMinute: 0.4,
      // Порог болезни: здоровье ниже этого значения — питомец заболевает
      sickThreshold: 45,
      // Порог выздоровления: здоровье не ниже этого значения — питомец здоров
      recoverThreshold: 85
    },
    // Интервал проверки случайных мини-событий (в секундах)
    randomEventIntervalSec: 120,
    randomEventChance: 0.35,
    // Настройки случайных событий
    randomEvents: {
      // Включены ли случайные события
      enabled: true,
      // Происходят ли они во время сна питомца
      allowWhileSleeping: false,
      // Вес (шанс выпадения) каждого события; 0 = событие отключено
      weights: {
        amb_cookie: 1,
        amb_rain: 1,
        amb_zoomies: 1,
        amb_yawn: 1,
        amb_sneeze: 1
      },
      // Пользовательские события (можно редактировать и добавлять в панели)
      custom: []
    },
    // Дата рождения питомца (MM-DD) для праздничной приколюшки «День рождения»
    birthday: ''
  },
  death: {
    // Включена ли смерть питомца при долгом критическом истощении
    enabled: true,
    // Порог потребности (0..15%), при достижении которого начинается отсчёт до смерти
    criticalThreshold: 0,
    // Сколько секунд питомец держится на грани перед смертью (даёт чату шанс спасти)
    gracePeriodSec: 90,
    // Через сколько секунд питомец автоматически возрождается (0 = только вручную или !воскресить)
    autoReviveSec: 0,
    // Воскрешение командой в чате только для топа заботы (0 = любой зритель; 3 = только топ-3)
    reviveTopLimit: 3,
    // Восстанавливаемый уровень потребностей после воскрешения (%)
    reviveNeedsPercent: 55,
    // Кастомная фраза питомца при смерти (вместо параметров на оверлее)
    phrase: 'ты же можешь меня спасти, правда?',
    // Делать карточку оверлея чёрно-белой при смерти
    grayscale: true
  },
  cooldowns: {
    // Общий анти-флуд между любыми командами (сек)
    globalAnyActionSec: 3,
    // Персональный откат на одного зрителя (сек)
    perUserSec: 45,
    // Глобальный откат на конкретное действие (сек)
    perActionSec: {
      feed: 15,
      drink: 15,
      play: 20,
      sleep: 30,
      pet: 10,
      gift: 25,
      wash: 20,
      heal: 30
    },
    // Могут ли награды за баллы канала игнорировать откаты
    channelPointsBypassCooldown: true
  },
  commands: {
    feed: ['!покормить', '!кормить', '!еда', '!feed'],
    drink: ['!напоить', '!пить', '!вода', '!drink'],
    play: ['!поиграть', '!играть', '!игра', '!play'],
    sleep: ['!спать', '!отдохнуть', '!сон', '!sleep'],
    pet: ['!погладить', '!гладить', '!ласка', '!pet'],
    gift: ['!подарить', '!подарок', '!gift'],
    wash: ['!помыть', '!купать', '!искупать', '!wash'],
    heal: ['!лечить', '!вылечить', '!лекарство', '!heal'],
    revive: ['!воскресить', '!оживить', '!revive'],
    status: ['!статус', '!питомец', '!status'],
    top: ['!топ', '!top', '!лидеры', '!лидерборд']
  },
  twitch: {
    chat: {
      enabled: false,
      channel: '',
      // Если указать botUsername и oauthToken (oauth:...), бот сможет отвечать в чат
      botUsername: '',
      oauthToken: '',
      replyInChat: true
    },
    channelPoints: {
      enabled: false,
      clientId: '',
      oauthToken: '',
      // Сопоставление названия награды Twitch (регистр не важен) -> действие
      rewardMap: {
        'Покормить питомца': 'feed',
        'Напоить питомца': 'drink',
        'Поиграть с питомцем': 'play',
        'Уложить питомца спать': 'sleep',
        'Погладить питомца': 'pet',
        'Помыть питомца': 'wash',
        'Вылечить питомца': 'heal',
        'Подарить подарок': 'gift',
        'Воскресить питомца': 'revive'
      },
      // Цены наград в баллах канала (по названию награды); нет значения — берётся цена по умолчанию
      rewardCosts: {
        'Покормить питомца': 100,
        'Напоить питомца': 100,
        'Поиграть с питомцем': 150,
        'Уложить питомца спать': 200,
        'Погладить питомца': 50,
        'Помыть питомца': 100,
        'Вылечить питомца': 150,
        'Подарить подарок': 120,
        'Воскресить питомца': 500
      },
      // Дополнительные награды, добавленные пользователем (сохраняются вместе с базовыми пресетами)
      customRewards: [],
      // Названия наград, отключённых в панели (не создаются и не принимаются)
      disabledRewards: [],
      // Отвечать в чат результатом покупки награды за баллы (как с командами чата)
      replyInChat: true
    },
    webhook: {
      // Секретный ключ для POST /api/webhook/redeem (если пусто — открыт локально)
      secret: ''
    }
  },
  overlay: {
    showFeed: true,
    showCommands: true,
    showCooldowns: true,
    compactMode: false,
    theme: 'dark',
    newYearTheme: false,
    // Отключённые слоты (не используются в оверлее)
    disabledSlots: [],
    // Сколько секунд показывать слот действия (еда/игра/вода)
    actionSlotSec: 5,
    // Праздничная тема: auto — по дате, manual — выбранная вручную, off — без темы
    themeMode: 'auto',
    theme: 'newyear'
  }
};

function ensureDirectories() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(ASSETS_STATES_DIR, { recursive: true });
}

function deepMerge(target, source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return target;
  }
  const output = Array.isArray(target) ? [...target] : { ...target };
  for (const [key, value] of Object.entries(source)) {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      target[key] &&
      typeof target[key] === 'object' &&
      !Array.isArray(target[key])
    ) {
      output[key] = deepMerge(target[key], value);
    } else {
      output[key] = value;
    }
  }
  return output;
}

function loadConfig() {
  ensureDirectories();
  if (!fs.existsSync(CONFIG_PATH)) {
    saveConfig(DEFAULT_CONFIG);
    return structuredClone(DEFAULT_CONFIG);
  }
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return deepMerge(structuredClone(DEFAULT_CONFIG), parsed);
  } catch (err) {
    console.error('[Config] Не удалось прочитать config.json, используем значения по умолчанию:', err.message);
    return structuredClone(DEFAULT_CONFIG);
  }
}

function saveConfig(config) {
  ensureDirectories();
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
}

// Сброс настроек экономики к значениям по умолчанию.
// Случайные события (randomEvents, интервал и шанс), имя и дата рождения питомца,
// настройки оверлея и Twitch не затрагиваются.
function resetEconomySettings(config) {
  const defaults = structuredClone(DEFAULT_CONFIG);
  if (!config || typeof config !== 'object') return structuredClone(defaults);
  config.pet = config.pet || {};
  config.cooldowns = defaults.cooldowns;
  config.commands = defaults.commands;
  config.death = defaults.death;
  config.pet.decayPerMinute = defaults.pet.decayPerMinute;
  config.pet.features = defaults.pet.features;
  config.pet.health = defaults.pet.health;
  return config;
}

// Выбор файла для слота состояния: предпочитаем самый свежий файл (кастомная картинка),
// при равном времени — порядок расширений ALLOWED_IMAGE_EXTS.
function selectStateAssetFile(stateKey, candidates = []) {
  const matches = [];
  for (const item of candidates) {
    const filename = typeof item === 'string' ? item : item.filename;
    const mtimeMs = typeof item === 'string' ? 0 : Number(item.mtimeMs) || 0;
    const lower = String(filename || '').toLowerCase();
    const extIndex = ALLOWED_IMAGE_EXTS.findIndex((ext) => lower === `${stateKey}${ext}`);
    if (extIndex === -1) continue;
    matches.push({ filename, ext: ALLOWED_IMAGE_EXTS[extIndex], extIndex, mtimeMs });
  }
  if (!matches.length) return null;
  matches.sort((a, b) => (b.mtimeMs - a.mtimeMs) || (a.extIndex - b.extIndex));
  return { filename: matches[0].filename, ext: matches[0].ext };
}

function scanStateAssets() {
  ensureDirectories();
  const files = fs.readdirSync(ASSETS_STATES_DIR);
  const withStat = files.map((filename) => {
    let mtimeMs = 0;
    try {
      mtimeMs = fs.statSync(path.join(ASSETS_STATES_DIR, filename)).mtimeMs;
    } catch {}
    return { filename, mtimeMs };
  });
  const result = {};

  for (const stateKey of STATE_KEYS) {
    const picked = selectStateAssetFile(stateKey, withStat);
    if (!picked) {
      result[stateKey] = null;
      continue;
    }
    const stat = fs.statSync(path.join(ASSETS_STATES_DIR, picked.filename));
    result[stateKey] = {
      filename: picked.filename,
      url: `/assets/states/${encodeURIComponent(picked.filename)}?v=${Math.floor(stat.mtimeMs)}`,
      ext: picked.ext
    };
  }
  return result;
}

module.exports = {
  ROOT_DIR,
  DATA_DIR,
  ASSETS_STATES_DIR,
  CONFIG_PATH,
  STATE_KEYS,
  BASE_STATE_KEYS,
  ALLOWED_IMAGE_EXTS,
  DEFAULT_CONFIG,
  ensureDirectories,
  deepMerge,
  loadConfig,
  saveConfig,
  resetEconomySettings,
  selectStateAssetFile,
  scanStateAssets
};
