// Electron-обёртка Twitch Tamagotchi: окно с панелью, иконка в трее,
// встроенный HTTP-сервер (нужен для OBS-оверлея по http://127.0.0.1:3030/overlay).
const { app, BrowserWindow, Tray, Menu, nativeImage, clipboard, dialog, shell, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const APP_TITLE = 'Twitch Tamagotchi';
const isDev = !app.isPackaged;

// В установленном приложении данные и спрайты храним в %APPDATA%, а не внутри app.asar
const USER_DATA_DIR = path.join(app.getPath('appData'), 'TwitchTamagotchi');
const DATA_DIR = path.join(USER_DATA_DIR, 'data');
const ASSETS_DIR = path.join(USER_DATA_DIR, 'assets', 'states');
process.env.TAMAGOCHI_DATA_DIR = DATA_DIR;
process.env.TAMAGOCHI_ASSETS_DIR = ASSETS_DIR;
process.env.TAMAGOCHI_UPDATES_DIR = path.join(USER_DATA_DIR, 'updates');
process.env.TAMAGOCHI_LOGS_DIR = path.join(USER_DATA_DIR, 'logs');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(ASSETS_DIR, { recursive: true });

// При первом запуске копируем дефолтные спрайты из комплекта.
// Дефолт докладываем только для тех слотов, у которых вообще нет ни одного файла:
// иначе после загрузки кастомной картинки с другим расширением (happy.gif вместо happy.png)
// при перезапуске возвращался бы дефолтный happy.png и перекрывал кастомный спрайт.
const SPRITE_EXTS = ['.png', '.gif', '.webp', '.jpg', '.jpeg', '.svg'];
function slotKeyFromFilename(name) {
  const lower = String(name || '').toLowerCase();
  const ext = SPRITE_EXTS.find((e) => lower.endsWith(e));
  return ext ? lower.slice(0, -ext.length) : null;
}
function copyBundledSpritesIfMissing() {
  const bundled = path.join(__dirname, '..', 'assets', 'states');
  if (!fs.existsSync(bundled)) return;
  const existing = fs.readdirSync(ASSETS_DIR);
  const existingBySlot = new Set();
  for (const name of existing) {
    const key = slotKeyFromFilename(name);
    if (key) existingBySlot.add(key);
  }
  for (const name of fs.readdirSync(bundled)) {
    const key = slotKeyFromFilename(name);
    const target = path.join(ASSETS_DIR, name);
    if (fs.existsSync(target)) continue;
    // Если у слота уже есть кастомная картинка (с другим расширением) — дефолт не копируем
    if (key && existingBySlot.has(key)) continue;
    try {
      fs.copyFileSync(path.join(bundled, name), target);
      if (key) existingBySlot.add(key);
    } catch {}
  }
}
copyBundledSpritesIfMissing();

const { createApp } = require('../src/server');
const logger = require('../src/logger');
logger.installErrorHandlers();

let mainWindow = null;
let splashWindow = null;
let splashShownAt = 0;
let splashPendingStatus = '';
const SPLASH_MIN_MS = 1800;
let tray = null;
let appServer = null;
let serverUrl = 'http://127.0.0.1:3030';
let isQuitting = false;

// Один экземпляр приложения: второй запуск просто показывает окно
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
}

function resolveIconPath() {
  const candidates = [
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(__dirname, '..', 'build', 'icon.png')
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function resolveTrayIcon() {
  const candidates = [
    path.join(__dirname, 'tray.png'),
    path.join(__dirname, '..', 'electron', 'tray.png'),
    path.join(__dirname, '..', 'build', 'icon.png')
  ];
  const file = candidates.find((p) => fs.existsSync(p));
  if (!file) return nativeImage.createEmpty();
  const img = nativeImage.createFromPath(file);
  return img.resize({ width: 16, height: 16 });
}

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createSplash() {
  try {
    splashShownAt = Date.now();
    let version = '';
    try {
      version = require('../package.json').version || '';
    } catch {}
    splashWindow = new BrowserWindow({
      width: 420,
      height: 320,
      frame: false,
      resizable: false,
      movable: true,
      // Показываем окно только после первой отрисовки, чтобы не было белой вспышки
      show: false,
      center: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      backgroundColor: '#0e1017',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    const splashPath = path.join(__dirname, 'splash.html');
    const showSplash = () => {
      if (splashWindow && !splashWindow.isDestroyed() && !splashWindow.isVisible()) {
        splashWindow.show();
      }
    };
    splashWindow.once('ready-to-show', showSplash);
    splashWindow.webContents.once('did-finish-load', () => {
      showSplash();
      if (splashPendingStatus) setSplashStatus(splashPendingStatus);
    });
    // Страховка: если окно так и не отрисовалось, показываем его принудительно
    setTimeout(showSplash, 700);
    splashWindow.loadFile(splashPath, { query: { ver: version } }).catch(() => {});
    splashWindow.on('closed', () => {
      splashWindow = null;
    });
  } catch {
    splashWindow = null;
  }
}

function setSplashStatus(text) {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  try {
    splashPendingStatus = text;
    splashWindow.webContents.executeJavaScript(`window.setSplashStatus && window.setSplashStatus(${JSON.stringify(text)})`).catch(() => {});
  } catch {}
}

function closeSplash() {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  try {
    splashWindow.close();
  } catch {}
  splashWindow = null;
}

// Закрыть заставку не раньше, чем она была видна SPLASH_MIN_MS
function closeSplashAfterMinDelay() {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  const elapsed = Date.now() - splashShownAt;
  const wait = Math.max(0, SPLASH_MIN_MS - elapsed);
  setTimeout(() => closeSplash(), wait);
}

function createWindow() {
  const iconPath = resolveIconPath();
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    title: APP_TITLE,
    icon: iconPath || undefined,
    backgroundColor: '#0e1017',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.setMenu(null);
  mainWindow.loadURL(serverUrl);

  // Показываем главное окно, когда страница загрузилась, и закрываем заставку
  mainWindow.once('ready-to-show', () => {
    closeSplashAfterMinDelay();
    const reveal = () => {
      if (!mainWindow) return;
      mainWindow.show();
      mainWindow.focus();
    };
    const wait = Math.max(0, SPLASH_MIN_MS - (Date.now() - splashShownAt));
    setTimeout(reveal, wait);
  });

  // Сворачивание в трей вместо закрытия (OBS-оверлей продолжает работать)
  mainWindow.on('close', (e) => {
    if (!isQuitting && tray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  // Внешние ссылки открываем в системном браузере
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(serverUrl)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function createTray() {
  try {
    tray = new Tray(resolveTrayIcon());
    tray.setToolTip(APP_TITLE);
    const menu = Menu.buildFromTemplate([
      { label: 'Открыть панель управления', click: () => showWindow() },
      { label: 'Открыть оверлей для OBS', click: () => shell.openExternal(`${serverUrl}/overlay`) },
      { label: 'Копировать ссылку для OBS', click: () => clipboard.writeText(`${serverUrl}/overlay`) },
      { type: 'separator' },
      {
        label: 'Выход',
        click: () => {
          isQuitting = true;
          app.quit();
        }
      }
    ]);
    tray.setContextMenu(menu);
    tray.on('click', () => showWindow());
    tray.on('double-click', () => showWindow());
  } catch (err) {
    console.error('[Electron] Не удалось создать иконку в трее:', err.message);
  }
}

const MAX_PORT_ATTEMPTS = 20;

async function startServer() {
  appServer = createApp({
    onInstallUpdate: launchInstaller,
    onSecretStop: () => {
      setTimeout(() => {
        isQuitting = true;
        app.quit();
      }, 500);
    }
  });
  const preferredPort = Number(appServer.getConfig().server?.port) || 3030;

  // Если порт занят (например, запущен dev-сервер node src/server.js), берём следующий свободный
  let lastErr = null;
  for (let i = 0; i <= MAX_PORT_ATTEMPTS; i++) {
    const port = preferredPort + i;
    try {
      const server = await appServer.start(port);
      const addr = server.address();
      const actualPort = addr && typeof addr === 'object' ? addr.port : port;
      serverUrl = `http://127.0.0.1:${actualPort}`;
      if (actualPort !== preferredPort) {
        console.warn(`[Electron] Порт ${preferredPort} занят, приложение запущено на порту ${actualPort}`);
      }
      return { url: serverUrl, port: actualPort, preferredPort, fallback: actualPort !== preferredPort };
    } catch (err) {
      lastErr = err;
      if (err.code !== 'EADDRINUSE') break;
    }
  }
  throw lastErr || new Error('Не удалось найти свободный порт');
}

// Запуск скачанного установщика обновления (приложение закроется, установщик продолжит работу)
function launchInstaller(filePath) {
  if (!filePath || !fs.existsSync(filePath)) throw new Error('Файл установщика не найден');
  const child = spawn(filePath, [], { detached: true, stdio: 'ignore' });
  child.unref();
  setTimeout(() => {
    isQuitting = true;
    app.quit();
  }, 600);
  return true;
}

app.whenReady().then(async () => {
  createSplash();
  let serverInfo = null;
  try {
    setSplashStatus('Запуск локального сервера...');
    serverInfo = await startServer();
    setSplashStatus('Открываем панель управления...');
  } catch (err) {
    closeSplash();
    dialog.showErrorBox(
      'Twitch Tamagotchi',
      `Не удалось запустить локальный сервер.\n\n${err.message}`
    );
    app.quit();
    return;
  }

  if (process.platform === 'win32') {
    app.setAppUserModelId('com.sensei56.twitch-tamagotchi');
  }

  createWindow();
  createTray();

  // Страховка: если окно почему-то не показалось за 8 секунд, убираем заставку
  setTimeout(() => closeSplash(), 8000);

  if (serverInfo?.fallback) {
    dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: APP_TITLE,
      message: `Порт ${serverInfo.preferredPort} занят — приложение запущено на порту ${serverInfo.port}`,
      detail: `Ссылка для OBS Browser Source: ${serverUrl}/overlay\n(её можно скопировать из меню иконки в трее)`,
      buttons: ['Понятно']
    }).catch(() => {});
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else showWindow();
  });
});

app.on('before-quit', async () => {
  isQuitting = true;
  if (appServer) {
    try {
      await appServer.stop();
    } catch {}
    appServer = null;
  }
});

app.on('window-all-closed', () => {
  // Приложение живёт в трее, пока пользователь не выберет «Выход»
  if (process.platform !== 'darwin' && isQuitting) app.quit();
});
