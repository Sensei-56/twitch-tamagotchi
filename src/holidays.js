// Праздничная тема: только День рождения питомца — по дате (авто) или вручную из конфига.
// Ключи тем совпадают с CSS-классами оверлея/панели: theme-<key>.

const THEMES = {
  birthday: { label: '🎂 День рождения', emoji: '🎂' }
};

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatMMDD(date) {
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * Какая праздничная тема активна сегодня.
 * Возвращает { key, mode, reason } где key — 'birthday' | null.
 */
function resolveActiveTheme(overlayCfg = {}, petCfg = {}, date = new Date()) {
  const mode = overlayCfg.themeMode || 'auto';
  if (mode === 'off') return { key: null, mode, reason: 'off' };
  if (mode === 'manual') {
    const key = THEMES[overlayCfg.theme] ? overlayCfg.theme : null;
    return { key, mode, reason: key ? 'manual' : 'none' };
  }

  // Авто: по дате — только День рождения питомца
  const mmdd = formatMMDD(date);
  const birthday = String(petCfg.birthday || '').trim();
  if (birthday && birthday === mmdd) return { key: 'birthday', mode, reason: 'date' };
  return { key: null, mode, reason: 'none' };
}

module.exports = { THEMES, resolveActiveTheme, formatMMDD };