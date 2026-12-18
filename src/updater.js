// Проверка и загрузка обновлений с GitHub Releases.
const fs = require('node:fs');
const path = require('node:path');
const { ROOT_DIR } = require('./config');

const GITHUB_REPO = 'Sensei-56/twitch-tamagotchi';
const RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=10`;
const RELEASES_PAGE = `https://github.com/${GITHUB_REPO}/releases`;

function readPackageInfo() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    return { name: pkg.name || 'twitch-tamagotchi', version: pkg.version || '0.0.0' };
  } catch {
    return { name: 'twitch-tamagotchi', version: '0.0.0' };
  }
}

function parseVersion(v) {
  return String(v || '')
    .trim()
    .replace(/^v/i, '')
    .split(/[.\-+]/)
    .map((part) => parseInt(part, 10))
    .map((n) => (Number.isFinite(n) ? n : 0));
}

function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

function pickInstallerAsset(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  return (
    assets.find((a) => /Setup.*\.exe$/i.test(a.name) || /\.exe$/i.test(a.name) && /setup/i.test(a.name)) ||
    assets.find((a) => /\.exe$/i.test(a.name)) ||
    null
  );
}

async function checkForUpdates({ fetchImpl = global.fetch } = {}) {
  const pkg = readPackageInfo();
  const current = pkg.version;
  const base = {
    currentVersion: current,
    repo: GITHUB_REPO,
    releasesPage: RELEASES_PAGE
  };

  try {
    const res = await fetchImpl(RELEASES_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `twitch-tamagotchi/${current}`
      }
    });
    if (!res.ok) {
      return {
        ok: false,
        ...base,
        error: `GitHub ответил HTTP ${res.status}`,
        latestVersion: current,
        updateAvailable: false
      };
    }
    const list = await res.json();
    const releases = (Array.isArray(list) ? list : []).filter((r) => !r.draft);
    let latest = null;
    for (const r of releases) {
      if (!latest || compareVersions(r.tag_name || r.name, latest.tag_name || latest.name) > 0) latest = r;
    }
    if (!latest) {
      return {
        ok: true,
        ...base,
        latestVersion: current,
        updateAvailable: false,
        message: 'Релизов на GitHub пока нет.'
      };
    }
    const latestVersion = String(latest.tag_name || latest.name || '').replace(/^v/i, '');
    const asset = pickInstallerAsset(latest);
    const updateAvailable = compareVersions(latestVersion, current) > 0;
    return {
      ok: true,
      ...base,
      latestVersion,
      latestTag: latest.tag_name || `v${latestVersion}`,
      updateAvailable,
      releaseName: latest.name || latest.tag_name || '',
      releaseNotes: latest.body || '',
      publishedAt: latest.published_at || '',
      releaseUrl: latest.html_url || RELEASES_PAGE,
      asset: asset
        ? { name: asset.name, size: asset.size || 0, url: asset.browser_download_url || asset.url }
        : null,
      message: updateAvailable
        ? `Доступна новая версия ${latestVersion} (у вас ${current}).`
        : `У вас последняя версия (${current}).`
    };
  } catch (err) {
    return {
      ok: false,
      ...base,
      error: `Не удалось проверить обновления: ${err.message}`,
      latestVersion: current,
      updateAvailable: false
    };
  }
}

function downloadDir() {
  // В Electron-приложении ROOT_DIR указывает внутрь app.asar (это файл, а не папка),
  // поэтому установщики складываем в пользовательскую папку данных.
  let base;
  if (process.env.TAMAGOCHI_UPDATES_DIR) {
    base = path.resolve(process.env.TAMAGOCHI_UPDATES_DIR);
  } else if (process.env.TAMAGOCHI_DATA_DIR) {
    base = path.join(path.dirname(path.resolve(process.env.TAMAGOCHI_DATA_DIR)), 'updates');
  } else {
    base = path.join(ROOT_DIR, 'updates');
  }
  fs.mkdirSync(base, { recursive: true });
  return base;
}

async function downloadUpdate(assetUrl, assetName, { fetchImpl = global.fetch, onProgress } = {}) {
  const safeName = path.basename(String(assetName || 'TwitchTamagotchi-Setup.exe'));
  if (!/^[a-zA-Z0-9._-]+\.exe$/i.test(safeName)) {
    throw new Error('Некорректное имя файла обновления');
  }
  if (!/^https:\/\//i.test(String(assetUrl || ''))) {
    throw new Error('Некорректная ссылка на обновление');
  }
  const target = path.join(downloadDir(), safeName);
  const res = await fetchImpl(assetUrl, { headers: { 'User-Agent': 'twitch-tamagotchi-updater' } });
  if (!res.ok) throw new Error(`Не удалось скачать обновление (HTTP ${res.status})`);

  const total = Number(res.headers.get('content-length')) || 0;
  let received = 0;
  const chunks = [];
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      received += value.length;
      if (typeof onProgress === 'function') onProgress({ received, total });
    }
  } else {
    const buf = Buffer.from(await res.arrayBuffer());
    chunks.push(buf);
    received = buf.length;
  }
  fs.writeFileSync(target, Buffer.concat(chunks));
  return { path: target, name: safeName, size: received };
}

module.exports = {
  GITHUB_REPO,
  RELEASES_API,
  RELEASES_PAGE,
  readPackageInfo,
  parseVersion,
  compareVersions,
  pickInstallerAsset,
  checkForUpdates,
  downloadUpdate
};