const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveActiveTheme } = require('../src/holidays');

test('auto holiday themes resolve by date', () => {
  assert.equal(resolveActiveTheme({ themeMode: 'auto' }, {}, new Date(2026, 11, 15)).key, 'newyear'); // 15 дек
  assert.equal(resolveActiveTheme({ themeMode: 'auto' }, {}, new Date(2027, 0, 20)).key, 'newyear'); // 20 янв
  assert.equal(resolveActiveTheme({ themeMode: 'auto' }, {}, new Date(2027, 1, 1)).key, null); // 1 фев
  assert.equal(resolveActiveTheme({ themeMode: 'auto' }, {}, new Date(2027, 1, 14)).key, 'valentine');
  assert.equal(resolveActiveTheme({ themeMode: 'auto' }, {}, new Date(2027, 2, 8)).key, 'march8');
  assert.equal(resolveActiveTheme({ themeMode: 'auto' }, {}, new Date(2027, 9, 31)).key, 'halloween');
  assert.equal(resolveActiveTheme({ themeMode: 'auto' }, { birthday: '05-05' }, new Date(2027, 4, 5)).key, 'birthday');
});

test('manual and off theme modes', () => {
  assert.equal(resolveActiveTheme({ themeMode: 'manual', theme: 'halloween' }, {}, new Date(2027, 4, 5)).key, 'halloween');
  assert.equal(resolveActiveTheme({ themeMode: 'manual', theme: 'unknown' }, {}, new Date(2027, 4, 5)).key, null);
  assert.equal(resolveActiveTheme({ themeMode: 'off', theme: 'halloween' }, {}, new Date(2027, 4, 5)).key, null);
});