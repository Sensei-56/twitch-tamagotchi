const test = require('node:test');
const assert = require('node:assert/strict');
const { compareVersions, pickInstallerAsset, checkForUpdates, parseVersion } = require('../src/updater');

test('version comparison and parsing', () => {
  assert.equal(compareVersions('1.0.3', '1.0.2'), 1);
  assert.equal(compareVersions('v1.0.2', '1.0.2'), 0);
  assert.equal(compareVersions('1.0.1', '1.0.2'), -1);
  assert.equal(compareVersions('1.10.0', '1.9.9'), 1);
  assert.deepEqual(parseVersion('v1.2.3'), [1, 2, 3]);
});

test('installer asset selection prefers Setup exe', () => {
  const asset = pickInstallerAsset({
    assets: [
      { name: 'notes.txt', browser_download_url: 'https://x/notes.txt' },
      { name: 'TwitchTamagotchi-Setup-1.2.0.exe', browser_download_url: 'https://x/setup.exe' }
    ]
  });
  assert.equal(asset.name, 'TwitchTamagotchi-Setup-1.2.0.exe');
});

test('checkForUpdates reports newer release with asset', async () => {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => [
      { draft: true, tag_name: 'v9.9.9', assets: [] },
      {
        draft: false,
        tag_name: 'v1.99.0',
        name: 'Test release',
        body: 'Notes',
        html_url: 'https://github.com/x/releases/tag/v1.99.0',
        assets: [{ name: 'TwitchTamagotchi-Setup-1.99.0.exe', size: 123, browser_download_url: 'https://x/setup.exe' }]
      }
    ]
  });
  const res = await checkForUpdates({ fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.latestVersion, '1.99.0');
  assert.equal(res.updateAvailable, true);
  assert.equal(res.asset.name, 'TwitchTamagotchi-Setup-1.99.0.exe');
  assert.equal(res.releaseNotes, 'Notes');
});