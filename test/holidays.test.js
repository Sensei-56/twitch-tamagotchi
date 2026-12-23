const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveActiveTheme } = require('../src/holidays');

test('auto theme resolves only for pet birthday', () => {
  assert.equal(resolveActiveTheme({ themeMode: 'auto' }, {}, new Date(2026, 11, 15)).key, null); // 15 дек
  assert.equal(resolveActiveTheme({ themeMode: 'auto' }, {}, new Date(2027, 0, 20)).key, null); // 20 янв
  assert.equal(resolveActiveTheme({ themeMode: 'auto' }, {}, new Date(2027, 1, 14)).key, null);
  assert.equal(resolveActiveTheme({ themeMode: 'auto' }, {}, new Date(2027, 2, 8)).key, null);
  assert.equal(resolveActiveTheme({ themeMode: 'auto' }, {}, new Date(2027, 9, 31)).key, null);
  assert.equal(resolveActiveTheme({ themeMode: 'auto' }, { birthday: '05-05' }, new Date(2027, 4, 5)).key, 'birthday');
});

test('manual and off theme modes', () => {
  assert.equal(resolveActiveTheme({ themeMode: 'manual', theme: 'birthday' }, {}, new Date(2027, 4, 5)).key, 'birthday');
  assert.equal(resolveActiveTheme({ themeMode: 'manual', theme: 'newyear' }, {}, new Date(2027, 4, 5)).key, null);
  assert.equal(resolveActiveTheme({ themeMode: 'manual', theme: 'unknown' }, {}, new Date(2027, 4, 5)).key, null);
  assert.equal(resolveActiveTheme({ themeMode: 'off', theme: 'birthday' }, {}, new Date(2027, 4, 5)).key, null);
});