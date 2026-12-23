// Праздничные темы: определение по дате (авто) или ручной выбор из конфига.
// Ключи тем совпадают с CSS-классами оверлея/панели: theme-<key>.

const THEMES = {
  newyear: { label: '🎄 Новый год', emoji: '🎄' },
  birthday: { label: '🎂 День рождения', emoji: '🎂' },
  halloween: { label: '🎃 Хэллоуин', emoji: '🎃' },
  valentine: { label: '💖 День святого Валентина', emoji: '💖' },
  march8: { label: '🌷 8 Марта', emoji: '🌷' }
};

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatMMDD(date) {
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * Какая праздничная тема активна сегодня.
 * Возвращает { key, mode, reason } где key — 'newyear' | 'birthday' | ... | null.
 */
function resolveActiveTheme(overlayCfg = {}, petCfg = {}, date = new Date()) {
  const mode = overlayCfg.themeMode || 'auto';
  if (mode === 'off') return { key: null, mode, reason: 'off' };
  if (mode === 'manual') {
    const key = THEMES[overlayCfg.theme] ? overlayCfg.theme : null;
    return { key, mode, reason: key ? 'manual' : 'none' };
  }

  // Авто: по дате
  const mmdd = formatMMDD(date);
  const birthday = String(petCfg.birthday || '').trim();
  if (birthday && birthday === mmdd) return { key: 'birthday', mode, reason: 'date' };

  const month = date.getMonth() + 1;
  const day = date.getDate();
  // Новый год: с 1 декабря по 31 января
  if ((month === 12) || (month === 1)) return { key: 'newyear', mode, reason: 'date' };
  if (month === 10 && day === 31) return { key: 'halloween', mode, reason: 'date' };
  if (month === 2 && day === 14) return { key: 'valentine', mode, reason: 'date' };
  if (month === 3 && day === 8) return { key: 'march8', mode, reason: 'date' };
  return { key: null, mode, reason: 'none' };
}

module.exports = { THEMES, resolveActiveTheme, formatMMDD };