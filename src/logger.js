const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR } = require('./config');

const LOGS_DIR = process.env.TAMAGOCHI_LOGS_DIR
  ? path.resolve(process.env.TAMAGOCHI_LOGS_DIR)
  : path.join(DATA_DIR, 'logs');
const LOG_PATH = path.join(LOGS_DIR, 'app.log');
const PREV_LOG_PATH = path.join(LOGS_DIR, 'app.prev.log');
const MAX_LOG_BYTES = 1.5 * 1024 * 1024;
const MAX_REPORT_LOG_BYTES = 400 * 1024;
const SECRET_KEYS = new Set(['oauthToken', 'secret', 'token', 'password', 'clientSecret']);

function ensureLogsDir() {
  fs.mkdirSync(LOGS_DIR, { recursive: true });
}

function rotateIfNeeded() {
  try {
    const stat = fs.statSync(LOG_PATH);
    if (stat.size >= MAX_LOG_BYTES) {
      try {
        fs.renameSync(LOG_PATH, PREV_LOG_PATH);
      } catch {}
    }
  } catch {}
}

function formatLine(level, category, message, data) {
  const ts = new Date().toISOString();
  let line = `${ts} [${level}] ${category}`;
  if (message) line += ` ${message}`;
  if (data !== undefined) {
    let json;
    try {
      json = JSON.stringify(data);
    } catch {
      json = String(data);
    }
    line += ` ${json}`;
  }
  return `${line}\n`;
}

function log(level, category, message = '', data) {
  try {
    ensureLogsDir();
    rotateIfNeeded();
    fs.appendFileSync(LOG_PATH, formatLine(level, category, message, data), 'utf8');
  } catch {}
}

function info(category, message, data) {
  log('info', category, message, data);
}

function warn(category, message, data) {
  log('warn', category, message, data);
}

function error(category, message, data) {
  log('error', category, message, data);
}

function redactSecrets(value) {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (SECRET_KEYS.has(key)) {
        out[key] = val ? '[redacted]' : '';
      } else {
        out[key] = redactSecrets(val);
      }
    }
    return out;
  }
  return value;
}

function sanitizeConfig(config) {
  return redactSecrets(config || {});
}

function economySummary(config = {}) {
  const pet = config.pet || {};
  const death = config.death || {};
  const randomEvents = pet.randomEvents || {};
  return {
    timeScale: pet.timeScale,
    paused: pet.paused,
    tickIntervalMs: pet.tickIntervalMs,
    decayPerMinute: pet.decayPerMinute,
    features: pet.features,
    health: pet.health,
    death: {
      enabled: death.enabled,
      criticalThreshold: death.criticalThreshold,
      gracePeriodSec: death.gracePeriodSec,
      autoReviveSec: death.autoReviveSec,
      reviveTopLimit: death.reviveTopLimit,
      reviveNeedsPercent: death.reviveNeedsPercent
    },
    randomEvents: {
      enabled: randomEvents.enabled,
      allowWhileSleeping: randomEvents.allowWhileSleeping,
      intervalSec: pet.randomEventIntervalSec,
      chance: pet.randomEventChance
    }
  };
}

function getLogsInfo() {
  let size = 0;
  try {
    size = fs.statSync(LOG_PATH).size;
  } catch {}
  return {
    logsDir: LOGS_DIR,
    logPath: LOG_PATH,
    exists: size > 0,
    size
  };
}

function readLogsForReport(maxBytes = MAX_REPORT_LOG_BYTES) {
  const parts = [];
  for (const file of [PREV_LOG_PATH, LOG_PATH]) {
    try {
      if (fs.existsSync(file)) parts.push(fs.readFileSync(file, 'utf8'));
    } catch {}
  }
  let text = parts.join('');
  if (!text) return '(логи пока пусты)\n';
  const buf = Buffer.from(text, 'utf8');
  if (buf.length > maxBytes) {
    text = `... (начало лога обрезано, показаны последние ${Math.round(maxBytes / 1024)} КБ)\n${buf.subarray(buf.length - maxBytes).toString('utf8')}`;
  }
  return text;
}

let errorHandlersInstalled = false;

function installErrorHandlers() {
  if (errorHandlersInstalled) return;
  errorHandlersInstalled = true;
  process.on('uncaughtExceptionMonitor', (err) => {
    error('process.uncaughtException', err && err.message ? err.message : String(err), {
      stack: err && err.stack ? err.stack : ''
    });
  });
  process.on('unhandledRejection', (reason) => {
    error('process.unhandledRejection', reason && reason.message ? reason.message : String(reason), {
      stack: reason && reason.stack ? reason.stack : ''
    });
  });
}

module.exports = {
  LOGS_DIR,
  LOG_PATH,
  PREV_LOG_PATH,
  log,
  info,
  warn,
  error,
  sanitizeConfig,
  economySummary,
  getLogsInfo,
  readLogsForReport,
  installErrorHandlers
};