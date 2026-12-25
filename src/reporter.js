// Отправка баг-репортов с логами и скриншотами на почту через FormSubmit (AJAX, multipart).
const fs = require('node:fs');
const path = require('node:path');
const logger = require('./logger');

const REPORT_EMAIL = process.env.TAMAGOCHI_REPORT_EMAIL || 'or52sk.86@gmail.com';
const AJAX_URL = `https://formsubmit.co/ajax/${REPORT_EMAIL}`;
const FORM_URL = `https://formsubmit.co/${REPORT_EMAIL}`;
const MAX_SCREENSHOTS = 5;
const MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024;

const ALLOWED_IMAGE_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif'
};

function parseDataUrl(dataUrl) {
  const match = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const ext = ALLOWED_IMAGE_MIME[mime];
  if (!ext) return null;
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > MAX_SCREENSHOT_BYTES) return null;
  return { mime, ext, buffer };
}

function buildReportText({ message, contact, config, snapshot, appInfo, twitch }) {
  const lines = [];
  lines.push('Сообщение пользователя:');
  lines.push(String(message || '').trim() || '(не указано)');
  lines.push('');
  if (contact) {
    lines.push(`Контакт: ${contact}`);
    lines.push('');
  }
  lines.push('--- Информация о приложении ---');
  lines.push(`Версия: ${appInfo.version || '—'}`);
  lines.push(`Режим: ${appInfo.isElectron ? 'Electron (настольное приложение)' : 'Веб-версия'}`);
  lines.push(`Платформа: ${appInfo.platform || process.platform} ${process.arch || ''}`);
  lines.push(`Node: ${process.version}${process.versions.electron ? `, Electron: ${process.versions.electron}` : ''}`);
  lines.push(`Время: ${new Date().toISOString()}`);
  lines.push('');
  lines.push('--- Экономика и настройки ---');
  lines.push(JSON.stringify(logger.economySummary(config), null, 2));
  lines.push('');
  if (snapshot) {
    lines.push('--- Состояние питомца ---');
    lines.push(JSON.stringify({
      petName: snapshot.petName,
      state: snapshot.state,
      stateDetail: snapshot.stateDetail,
      needs: snapshot.needs,
      sick: snapshot.sick,
      dirty: snapshot.dirty,
      harmony: snapshot.harmony,
      isDead: snapshot.isDead,
      deathReason: snapshot.deathReason,
      deaths: snapshot.deaths,
      isSleeping: snapshot.isSleeping,
      deathDangerRemainingSec: snapshot.deathDangerRemainingSec,
      timeScale: snapshot.timeScale,
      paused: snapshot.paused,
      careScore: snapshot.careScore,
      totalInteractions: snapshot.totalInteractions
    }, null, 2));
    lines.push('');
  }
  if (twitch) {
    lines.push('--- Twitch ---');
    lines.push(JSON.stringify({
      chat: {
        enabled: twitch.chat?.enabled,
        connected: twitch.chat?.connected,
        joined: twitch.chat?.joined,
        channel: twitch.chat?.channel,
        lastError: twitch.chat?.lastError
      },
      eventSub: {
        enabled: twitch.eventSub?.enabled,
        subscribed: twitch.eventSub?.subscribed,
        lastError: twitch.eventSub?.lastError
      }
    }, null, 2));
    lines.push('');
  }
  lines.push('--- Полная конфигурация (токены скрыты) ---');
  lines.push(JSON.stringify(logger.sanitizeConfig(config), null, 2));
  return lines.join('\n');
}

function saveReportLocally({ text, screenshots }) {
  const dir = path.join(logger.LOGS_DIR, 'reports');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const reportDir = path.join(dir, `report-${stamp}`);
  try {
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(path.join(reportDir, 'report.txt'), text, 'utf8');
    fs.writeFileSync(path.join(reportDir, 'app.log'), logger.readLogsForReport(), 'utf8');
    screenshots.forEach((shot, i) => {
      fs.writeFileSync(path.join(reportDir, `screenshot-${i + 1}.${shot.ext}`), shot.buffer);
    });
    return reportDir;
  } catch {
    return null;
  }
}

async function postFormData(url, formData, { json = true } = {}) {
  const headers = { Origin: 'http://127.0.0.1:3030', Referer: 'http://127.0.0.1:3030/' };
  if (json) headers.Accept = 'application/json';
  const res = await fetch(url, { method: 'POST', headers, body: formData, signal: AbortSignal.timeout(25000) });
  const text = await res.text();
  return { status: res.status, text };
}

async function sendReport({ message, contact = '', includeLogs = true, screenshots = [], config, snapshot, appInfo, twitch }) {
  const reportText = buildReportText({ message, contact, config, snapshot, appInfo, twitch });
  const parsedShots = [];
  for (const raw of Array.isArray(screenshots) ? screenshots : []) {
    if (parsedShots.length >= MAX_SCREENSHOTS) break;
    const shot = parseDataUrl(raw);
    if (shot) parsedShots.push(shot);
  }

  const buildFormData = () => {
    const fd = new FormData();
    fd.append('_subject', `[Twitch Tamagotchi] Баг-репорт v${appInfo?.version || '?'}`);
    fd.append('_captcha', 'false');
    fd.append('_template', 'table');
    fd.append('message', reportText);
    fd.append('version', String(appInfo?.version || ''));
    fd.append('platform', String(appInfo?.platform || process.platform));
    if (contact) fd.append('contact', String(contact));
    if (includeLogs) {
      fd.append('attachment', new Blob([logger.readLogsForReport()], { type: 'text/plain' }), 'twitch-tamagotchi-log.txt');
    }
    parsedShots.forEach((shot, i) => {
      fd.append('attachment', new Blob([shot.buffer], { type: shot.mime }), `screenshot-${i + 1}.${shot.ext}`);
    });
    return fd;
  };

  let lastError = '';
  try {
    const res = await postFormData(AJAX_URL, buildFormData(), { json: true });
    let data = null;
    try {
      data = JSON.parse(res.text);
    } catch {}
    const success = data && (data.success === true || data.success === 'true');
    if (res.status >= 200 && res.status < 300 && success) {
      logger.info('report.sent', 'Баг-репорт отправлен', { screenshots: parsedShots.length, includeLogs: Boolean(includeLogs) });
      return { ok: true, message: 'Баг-репорт отправлен! Спасибо за помощь.' };
    }
    lastError = data?.message || `HTTP ${res.status}`;
  } catch (err) {
    lastError = err.message;
  }

  // Если AJAX-эндпоинт не принял multipart — пробуем обычную форму
  if (!/activation/i.test(lastError)) {
    try {
      const res = await postFormData(FORM_URL, buildFormData(), { json: false });
      if (res.status >= 200 && res.status < 300 && /activation/i.test(res.text)) {
        lastError = 'This form needs Activation';
      } else if (res.status >= 200 && res.status < 300) {
        logger.info('report.sent', 'Баг-репорт отправлен (обычная форма)', { screenshots: parsedShots.length });
        return { ok: true, message: 'Баг-репорт отправлен! Спасибо за помощь.' };
      } else {
        lastError = `HTTP ${res.status}`;
      }
    } catch (err) {
      lastError = err.message;
    }
  }

  const savedTo = saveReportLocally({ text: reportText, screenshots: parsedShots });
  logger.warn('report.failed', 'Не удалось отправить баг-репорт', { error: lastError, savedTo });
  if (/activation/i.test(lastError)) {
    return {
      ok: false,
      error: 'report_not_activated',
      savedTo,
      message: 'Сервис отправки ещё не активирован (письмо с ссылкой активации отправлено на почту получателя). Репорт сохранён локально — его можно отправить вручную.'
    };
  }
  return {
    ok: false,
    error: 'report_failed',
    savedTo,
    message: `Не удалось отправить репорт: ${lastError}${savedTo ? `. Репорт сохранён в ${savedTo}` : ''}`
  };
}

module.exports = { sendReport, buildReportText, parseDataUrl, REPORT_EMAIL };