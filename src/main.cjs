'use strict';
const { app, BrowserWindow, shell, ipcMain } = require('electron');
const path = require('node:path');

const AUDIUS_BASES = ['https://api.audius.co/v1', 'https://discoveryprovider.audius.co/v1'];

function cleanAudiusTrack(track, streamBase) {
  const trackId = String(track?.id ?? track?.track_id ?? '').trim();
  if (!trackId) return null;
  const artwork = track.artwork || {};
  const user = track.user || {};
  const artworkUrl = [artwork['480x480'], artwork['150x150'], artwork['1000x1000']].find(value => typeof value === 'string' && value.startsWith('https://')) || '';
  const permalink = typeof track.permalink === 'string' && track.permalink.startsWith('https://')
    ? track.permalink
    : `https://audius.co/track/${encodeURIComponent(trackId)}`;
  return {
    id: trackId,
    title: String(track.title || 'Без названия').slice(0, 180),
    artist: String(user.name || track.artist || 'Неизвестный артист').slice(0, 120),
    duration: Number.isFinite(Number(track.duration)) ? Math.max(0, Number(track.duration)) : 0,
    genre: String(track.genre || '').slice(0, 60),
    artworkUrl,
    permalink,
    streamUrl: `${streamBase}/tracks/${encodeURIComponent(trackId)}/stream`
  };
}

async function audiusRequest(pathname) {
  let lastError;
  for (const base of AUDIUS_BASES) {
    try {
      const response = await fetch(`${base}${pathname}`, {
        headers: { 'Accept': 'application/json', 'User-Agent': 'WAVE-Music/3.1' },
        signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) throw new Error(`Audius вернул HTTP ${response.status}`);
      const payload = await response.json();
      if (payload?.data && Array.isArray(payload.data)) return { data: payload.data, base };
      throw new Error(payload?.message || 'Неожиданный ответ Audius');
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(lastError?.message || 'Не удалось подключиться к Audius');
}

ipcMain.handle('wave:audius-search', async (_event, rawQuery) => {
  const query = String(rawQuery || '').trim().slice(0, 120);
  if (query.length < 2) throw new Error('Введи минимум 2 символа для поиска');
  const result = await audiusRequest(`/tracks/search?query=${encodeURIComponent(query)}&limit=24&sort_method=relevant`);
  return result.data.map(track => cleanAudiusTrack(track, result.base)).filter(Boolean);
});

ipcMain.handle('wave:audius-trending', async () => {
  const result = await audiusRequest('/tracks/trending?limit=24');
  return result.data.map(track => cleanAudiusTrack(track, result.base)).filter(Boolean);
});

const providerSearchTemplates = {
  youtube: query => `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
  spotify: query => `https://open.spotify.com/search/${encodeURIComponent(query)}`,
  soundcloud: query => `https://soundcloud.com/search?q=${encodeURIComponent(query)}`,
  apple: query => `https://music.apple.com/search?term=${encodeURIComponent(query)}`
};

ipcMain.handle('wave:open-provider-search', async (_event, provider, rawQuery) => {
  const buildUrl = providerSearchTemplates[String(provider || '')];
  if (!buildUrl) throw new Error('Неизвестный музыкальный сервис');
  const query = String(rawQuery || '').trim().slice(0, 120);
  if (!query) throw new Error('Сначала введи название трека или артиста');
  await shell.openExternal(buildUrl(query));
  return true;
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 960,
    minHeight: 680,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#090b18',
    title: 'WAVE Music',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });

  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') shell.openExternal(parsed.toString());
    } catch { /* ignore invalid URLs */ }
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.loadFile(path.join(__dirname, '..', 'public', 'index.html'));
}

app.whenReady().then(() => {
  app.setAppUserModelId('com.wave.music.player');
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
