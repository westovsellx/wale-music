(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const audio = $('audio');
  const DB_NAME = 'wave-music-3';
  const DB_VERSION = 1;
  const bands = [60, 150, 400, 1000, 3000, 6000, 12000];
  const bandLabels = ['60 Hz', '150 Hz', '400 Hz', '1 kHz', '3 kHz', '6 kHz', '12 kHz'];
  const presets = {
    flat: [0, 0, 0, 0, 0, 0, 0], pop: [-1, 2, 4, 3, 0, 1, 2],
    rock: [4, 3, -1, -2, 2, 4, 5], jazz: [3, 2, 1, 2, -1, 1, 3],
    classical: [4, 3, 2, 1, 2, 3, 4], bass: [8, 6, 3, 0, -1, 0, 1],
    vocal: [-3, -1, 2, 5, 5, 3, 0]
  };
  const achievements = [
    ['first', '🌊', 'Первая волна', 'Включи свой первый трек', s => s.plays >= 1],
    ['repeat', '🔁', 'На повторе', 'Запусти 10 треков', s => s.plays >= 10],
    ['hour', '⏱️', 'Час звучания', 'Накопи 60 минут прослушивания', s => s.seconds >= 3600],
    ['marathon', '🌙', 'Музыкальный марафон', 'Накопи 10 часов прослушивания', s => s.seconds >= 36000],
    ['curator', '💜', 'Куратор коллекции', 'Добавь 10 треков в избранное', s => s.favorites.length >= 10],
    ['collector', '💿', 'Коллекционер', 'Собери библиотеку из 25 треков', s => s.added >= 25],
    ['week', '📅', 'Неделя в ритме', 'Слушай музыку в течение 7 разных дней', s => s.days.length >= 7],
    ['explorer', '🧭', 'Исследователь', 'Послушай 5 разных композиций', s => s.uniqueTracks.length >= 5]
  ];
  let db = null, tracks = [], currentId = null, currentUrl = null;
  let shuffle = false, repeatMode = 0, audioCtx = null, sourceNode = null, analyser = null, filters = [];
  let visualFrame = 0, toastTimer = 0, lastTick = Date.now(), storageOk = true;
  let stats = loadJSON('wave3Stats', { plays: 0, seconds: 0, days: [], favorites: [], uniqueTracks: [], added: 0 });
  let prefs = loadJSON('wave3Prefs', { theme: 'aurora', background: 'glow', motion: 'spectrum', font: 'system', accent: '#9e83ff', volume: 0.82, eq: presets.flat, eqEnabled: true, profileName: '' });

  function loadJSON(key, fallback) { try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; } }
  function saveJSON(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { storageOk = false; } }
  function id() { return (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`); }
  function safeText(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function fmt(seconds) { if (!Number.isFinite(seconds)) return '0:00'; const n = Math.max(0, Math.floor(seconds)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; }
  function toast(message) { const el = $('toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600); }
  function today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
  function saveStats() { stats.favorites = tracks.filter(t => t.favorite).map(t => t.id); saveJSON('wave3Stats', stats); renderStats(); }

  function openDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('IndexedDB недоступна'));
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains('tracks')) database.createObjectStore('tracks', { keyPath: 'id' });
        if (!database.objectStoreNames.contains('assets')) database.createObjectStore('assets', { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Не удалось открыть локальную базу'));
    });
  }
  function storeRequest(storeName, mode, action) {
    return new Promise((resolve, reject) => {
      if (!db) return reject(new Error('Локальное хранилище недоступно'));
      const tx = db.transaction(storeName, mode);
      let req;
      try { req = action(tx.objectStore(storeName)); } catch (e) { reject(e); return; }
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error || req?.error);
      tx.onabort = () => reject(tx.error || new Error('Операция отменена'));
    });
  }
  const dbGetAll = () => storeRequest('tracks', 'readonly', store => store.getAll());
  const dbPutTrack = record => storeRequest('tracks', 'readwrite', store => store.put(record));
  const dbDeleteTrack = key => storeRequest('tracks', 'readwrite', store => store.delete(key));
  const dbClearTracks = () => storeRequest('tracks', 'readwrite', store => store.clear());
  const dbPutAsset = (key, blob) => storeRequest('assets', 'readwrite', store => store.put({ key, blob }));
  const dbGetAsset = key => storeRequest('assets', 'readonly', store => store.get(key));

  function applyPreferences() {
    document.body.dataset.theme = prefs.theme || 'aurora';
    document.body.dataset.background = prefs.background || 'glow';
    document.body.dataset.motion = prefs.motion || 'spectrum';
    document.body.dataset.font = prefs.font || 'system';
    document.documentElement.style.setProperty('--accent', prefs.accent || '#9e83ff');
    document.body.style.setProperty('--wallpaper', 'none');
    $('fontChoice').value = prefs.font || 'system';
    $('accentPicker').value = prefs.accent || '#9e83ff';
    $('themeChoices').querySelectorAll('[data-theme-choice]').forEach(b => b.classList.toggle('selected', b.dataset.themeChoice === prefs.theme));
    $('backgroundChoices').querySelectorAll('[data-background]').forEach(b => b.classList.toggle('selected', b.dataset.background === prefs.background));
    $('motionChoices').querySelectorAll('[data-motion]').forEach(b => b.classList.toggle('selected', b.dataset.motion === prefs.motion));
    $('eqEnabled').checked = prefs.eqEnabled !== false;
    $('volumeBar').value = prefs.volume ?? 0.82;
    audio.volume = prefs.volume ?? 0.82;
    $('profileName').textContent = prefs.profileName || 'Мой профиль';
    $('displayName').value = prefs.profileName || '';
  }
  async function restoreCustomBackground() {
    try {
      const record = await dbGetAsset('custom-background');
      if (record?.blob) {
        if (window._waveBackgroundUrl) URL.revokeObjectURL(window._waveBackgroundUrl);
        window._waveBackgroundUrl = URL.createObjectURL(record.blob);
        document.body.classList.add('custom-wallpaper');
        document.body.style.setProperty('--wallpaper', `url("${window._waveBackgroundUrl}")`);
      }
    } catch { /* optional custom background */ }
  }
  function savePrefs() { saveJSON('wave3Prefs', prefs); }

  function createSpectrum() {
    for (const idName of ['heroSpectrum']) {
      const el = $(idName); el.innerHTML = '';
      for (let i = 0; i < 42; i++) { const bar = document.createElement('i'); bar.style.height = `${10 + Math.random() * 22}%`; el.appendChild(bar); }
    }
  }
  function setupEQ() {
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) { toast('Web Audio API не поддерживается этим браузером'); return false; }
      audioCtx = new AudioContextClass();
      sourceNode = audioCtx.createMediaElementSource(audio);
      filters = bands.map((frequency, index) => {
        const filter = audioCtx.createBiquadFilter();
        filter.type = 'peaking'; filter.frequency.value = frequency; filter.Q.value = index < 2 || index > 4 ? 0.85 : 1.05;
        return filter;
      });
      analyser = audioCtx.createAnalyser(); analyser.fftSize = 128; analyser.smoothingTimeConstant = 0.82;
      sourceNode.connect(filters[0]);
      for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1]);
      filters[filters.length - 1].connect(analyser); analyser.connect(audioCtx.destination);
      updateEQ();
    }
    return true;
  }
  function updateEQ() {
    const enabled = prefs.eqEnabled !== false;
    filters.forEach((filter, index) => { if (filter) filter.gain.setTargetAtTime(enabled ? Number(prefs.eq[index] || 0) : 0, audioCtx.currentTime, .025); });
    $('eqSliders').querySelectorAll('input[data-band]').forEach(input => {
      const value = Number(prefs.eq[Number(input.dataset.band)] || 0);
      input.value = value; const out = input.parentElement.querySelector('output'); if (out) out.textContent = `${value > 0 ? '+' : ''}${value.toFixed(1)} dB`;
    });
    $('eqBars').querySelectorAll('.eq-bar').forEach((bar, index) => {
      const value = Number(prefs.eq[index] || 0); bar.style.height = `${Math.max(7, Math.abs(value) / 12 * 50)}%`; bar.style.opacity = value === 0 ? '.25' : '.95';
    });
  }
  function buildEQ() {
    $('eqSliders').innerHTML = bandLabels.map((label, index) => `<div class="eq-band"><input aria-label="${label}" type="range" min="-12" max="12" step="0.5" value="${Number(prefs.eq[index] || 0)}" data-band="${index}"><output>0.0 dB</output><label>${label}</label></div>`).join('');
    $('eqBars').innerHTML = bands.map(() => '<div class="eq-bar"></div>').join('');
    $('eqSliders').addEventListener('input', event => {
      const input = event.target.closest('input[data-band]'); if (!input) return;
      prefs.eq[Number(input.dataset.band)] = Number(input.value); $('eqPreset').value = 'flat'; updateEQ(); savePrefs();
    });
    $('eqPreset').addEventListener('change', () => { prefs.eq = [...(presets[$('eqPreset').value] || presets.flat)]; updateEQ(); savePrefs(); });
    $('eqEnabled').addEventListener('change', () => { prefs.eqEnabled = $('eqEnabled').checked; updateEQ(); savePrefs(); });
    $('eqReset').addEventListener('click', () => { prefs.eq = [...presets.flat]; $('eqPreset').value = 'flat'; updateEQ(); savePrefs(); toast('Эквалайзер сброшен'); });
    $('eqSave').addEventListener('click', () => { savePrefs(); toast('Настройки эквалайзера сохранены'); });
    updateEQ();
  }
  function drawSpectrum() {
    cancelAnimationFrame(visualFrame);
    const bars = [...$('heroSpectrum').children];
    const draw = () => {
      if (analyser && !audio.paused) {
        const data = new Uint8Array(analyser.frequencyBinCount); analyser.getByteFrequencyData(data);
        bars.forEach((bar, i) => { const index = Math.min(data.length - 1, Math.floor(i / bars.length * data.length)); const pct = Math.max(5, data[index] / 255 * 100); bar.style.height = `${pct}%`; bar.style.opacity = `${.35 + data[index] / 360}`; });
      } else if (audio.paused) {
        bars.forEach((bar, i) => { bar.style.height = `${8 + 8 * Math.abs(Math.sin(Date.now() / 1200 + i * .45))}%`; });
      }
      visualFrame = requestAnimationFrame(draw);
    };
    visualFrame = requestAnimationFrame(draw);
  }

  function displayRows(container, items) {
    if (!items.length) {
      container.innerHTML = `<div class="empty-state"><span>♫</span><b>Ничего не найдено</b><p>Добавь аудиофайлы или измени поиск.</p></div>`; return;
    }
    container.innerHTML = items.map(track => { const cover = /^https:\/\//i.test(track.artworkUrl || '') ? `<img src="${safeText(track.artworkUrl)}" alt="" loading="lazy">` : '♫'; const subtitle = track.artist ? `${track.artist} · ${track.sourceLabel || 'Музыка'}` : (track.sourceLabel || 'Локальный аудиофайл'); return `<div class="track-row" data-track-id="${safeText(track.id)}"><div class="track-cover">${cover}</div><div class="track-name"><b title="${safeText(track.name)}">${safeText(track.name)}</b><small>${safeText(subtitle)}</small></div><span class="track-duration">${track.duration ? fmt(track.duration) : '—:—'}</span><button class="row-btn" data-action="play" title="Воспроизвести">▶</button><button class="row-btn ${track.favorite ? 'fav' : ''}" data-action="favorite" title="В избранное">${track.favorite ? '♥' : '♡'}</button></div>`; }).join('');
  }
  function renderLists() {
    const recent = [...tracks].sort((a,b) => b.addedAt - a.addedAt).slice(0, 6);
    displayRows($('recentList'), recent);
    const query = $('searchTracks').value.trim().toLowerCase();
    const filter = $('libraryFilter').value;
    const filtered = tracks.filter(t => (filter !== 'favorites' || t.favorite) && (!query || t.name.toLowerCase().includes(query)));
    displayRows($('libraryList'), filtered);
    $('libraryCount').textContent = `${tracks.length} ${trackWord(tracks.length)} · хранится на этом устройстве`;
    $('homeTracks').textContent = tracks.length;
    $('nowFavorite').classList.toggle('active', !!tracks.find(t => t.id === currentId)?.favorite);
  }
  function trackWord(count) { const n = count % 10, n100 = count % 100; if (n === 1 && n100 !== 11) return 'трек'; if (n >= 2 && n <= 4 && (n100 < 12 || n100 > 14)) return 'трека'; return 'треков'; }
  async function persistTrack(track) {
    if (!db) return;
    const record = { id: track.id, name: track.name, artist: track.artist || '', sourceLabel: track.sourceLabel, provider: track.provider || '', sourceId: track.sourceId || '', sourceUrl: track.sourceUrl || '', artworkUrl: track.artworkUrl || '', addedAt: track.addedAt, favorite: !!track.favorite, duration: track.duration || 0, blob: track.blob || null, remoteUrl: track.remoteUrl || null, mime: track.mime || '' };
    await dbPutTrack(record);
  }
  async function addFiles(fileList) {
    const files = [...fileList].filter(file => file.type.startsWith('audio/') || /\.(mp3|wav|flac|m4a|aac|ogg|opus|aiff|wma)$/i.test(file.name));
    if (!files.length) { toast('Не найдено поддерживаемых аудиофайлов'); return; }
    let added = 0;
    for (const file of files) {
      const track = { id: id(), name: file.name.replace(/\.[^.]+$/, ''), sourceLabel: 'Локальный файл', addedAt: Date.now() + added, favorite: false, blob: file, mime: file.type || 'audio/mpeg', duration: 0, url: URL.createObjectURL(file) };
      tracks.push(track); added++;
      try { await persistTrack(track); } catch { storageOk = false; }
    }
    stats.added += added; saveStats(); renderLists(); renderStats(); toast(`Добавлено: ${added} ${trackWord(added)}`);
  }
  function restoreTracks() {
    return dbGetAll().then(records => {
      tracks = records.map(record => ({ ...record, url: record.blob ? URL.createObjectURL(record.blob) : record.remoteUrl }));
      if (!tracks.length) return;
      renderLists();
    });
  }
  function trackById(trackId) { return tracks.find(t => t.id === trackId); }
  async function addAudiusTrack(remoteTrack, autoplay = false) {
    const trackId = `audius-${remoteTrack.id}`;
    let track = trackById(trackId);
    if (!track) {
      track = {
        id: trackId,
        sourceId: String(remoteTrack.id),
        provider: 'audius',
        name: remoteTrack.title || 'Без названия',
        artist: remoteTrack.artist || 'Audius artist',
        sourceLabel: 'Audius',
        sourceUrl: remoteTrack.permalink || 'https://audius.co',
        artworkUrl: remoteTrack.artworkUrl || '',
        addedAt: Date.now(),
        favorite: false,
        remoteUrl: remoteTrack.streamUrl,
        url: remoteTrack.streamUrl,
        duration: Number(remoteTrack.duration) || 0
      };
      tracks.unshift(track);
      try { await persistTrack(track); } catch { storageOk = false; }
      stats.added += 1;
      saveStats();
      renderLists();
      renderStats();
    }
    if (autoplay) await playTrack(track.id);
    else toast('Трек Audius добавлен в библиотеку');
    return track;
  }

  function renderAudiusResults(items) {
    const container = $('audiusResults');
    if (!items.length) {
      container.innerHTML = '<div class="empty-state"><span>⌕</span><b>Ничего не найдено</b><p>Попробуй другой запрос или нажми «Популярное».</p></div>';
      return;
    }
    container.innerHTML = items.map(track => {
      const image = /^https:\/\//i.test(track.artworkUrl || '') ? `<img src="${safeText(track.artworkUrl)}" alt="" loading="lazy">` : '♫';
      return `<article class="source-track" data-audius-id="${safeText(track.id)}"><div class="source-cover">${image}</div><div class="source-track-info"><b title="${safeText(track.title)}">${safeText(track.title)}</b><small>${safeText(track.artist)}${track.genre ? ` · ${safeText(track.genre)}` : ''} · ${fmt(track.duration)}</small><a href="${safeText(track.permalink)}" target="_blank" rel="noreferrer">Открыть страницу Audius ↗</a></div><div class="source-track-actions"><button class="btn primary" data-audius-action="play">▶ Слушать</button><button class="btn secondary" data-audius-action="add">＋ В библиотеку</button></div></article>`;
    }).join('');
    container._audiusResults = items;
  }

  async function searchAudius(mode = 'search') {
    const query = $('sourceSearch').value.trim();
    if (mode === 'search' && query.length < 2) { toast('Введи хотя бы 2 символа'); $('sourceSearch').focus(); return; }
    if (!window.waveCatalog) {
      $('sourceStatus').textContent = 'Каталог Audius доступен в Windows-приложении WAVE. Открой эту страницу внутри установленного приложения.';
      toast('Для онлайн-источников нужна настольная версия WAVE 3.1');
      return;
    }
    const buttons = [$('sourceSearchButton'), $('sourceTrendingButton')];
    buttons.forEach(button => button.disabled = true);
    $('sourceStatus').textContent = mode === 'trending' ? 'Загружаю популярные треки Audius…' : `Ищу «${query}» в Audius…`;
    try {
      const items = mode === 'trending' ? await window.waveCatalog.trendingAudius() : await window.waveCatalog.searchAudius(query);
      renderAudiusResults(items);
      $('sourceStatus').textContent = `Найдено: ${items.length}. Доступные треки можно слушать прямо в WAVE.`;
    } catch (error) {
      $('sourceStatus').textContent = error?.message || 'Не удалось подключиться к Audius. Проверь интернет и повтори запрос.';
      $('audiusResults').innerHTML = '<div class="empty-state"><span>!</span><b>Каталог временно недоступен</b><p>Попробуй ещё раз немного позже.</p></div>';
    } finally { buttons.forEach(button => button.disabled = false); }
  }

  function createOfficialEmbed(rawValue) {
    let url;
    try { url = new URL(String(rawValue || '').trim()); } catch { throw new Error('Вставь полную ссылку из музыкального сервиса'); }
    if (url.protocol !== 'https:') throw new Error('Поддерживаются только безопасные HTTPS-ссылки');
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
      let videoId = '';
      if (host === 'youtu.be') videoId = url.pathname.split('/').filter(Boolean)[0] || '';
      else videoId = url.searchParams.get('v') || (url.pathname.match(/\/(?:embed|shorts|live)\/([^/?]+)/)?.[1] || '');
      const playlistId = url.searchParams.get('list');
      if (videoId && /^[A-Za-z0-9_-]{11}$/.test(videoId)) return { provider: 'youtube', src: `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1`, title: 'YouTube player' };
      if (playlistId && /^[A-Za-z0-9_-]+$/.test(playlistId)) return { provider: 'youtube', src: `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(playlistId)}`, title: 'YouTube playlist' };
      throw new Error('Не удалось распознать видео или плейлист YouTube');
    }
    if (host === 'open.spotify.com') {
      const match = url.pathname.match(/\/(track|album|playlist|artist|episode|show)\/([A-Za-z0-9]+)/);
      if (!match) throw new Error('Нужна обычная ссылка Spotify на трек, альбом или плейлист');
      return { provider: 'spotify', src: `https://open.spotify.com/embed/${match[1]}/${match[2]}?utm_source=generator`, title: 'Spotify player' };
    }
    if (host === 'soundcloud.com') {
      return { provider: 'soundcloud', src: `https://w.soundcloud.com/player/?url=${encodeURIComponent(url.href)}&color=%239e83ff&auto_play=false&hide_related=false&show_comments=true&show_user=true&show_reposts=false&show_teaser=true&visual=true`, title: 'SoundCloud player' };
    }
    if (host === 'music.apple.com' || host === 'embed.music.apple.com') {
      const path = url.pathname.replace(/^\/+/, '');
      if (!/^[A-Za-z0-9/_-]+$/.test(path)) throw new Error('Не удалось распознать ссылку Apple Music');
      return { provider: 'apple', src: `https://embed.music.apple.com/${path}${url.search}`, title: 'Apple Music player' };
    }
    throw new Error('Поддерживаются ссылки YouTube, Spotify, SoundCloud и Apple Music');
  }
  function showOfficialEmbed() {
    const wrap = $('officialEmbedWrap');
    try {
      const embed = createOfficialEmbed($('sourceLink').value);
      audio.pause();
      wrap.innerHTML = '';
      wrap.className = `official-embed-wrap ${embed.provider}`;
      const iframe = document.createElement('iframe');
      iframe.src = embed.src;
      iframe.title = embed.title;
      iframe.loading = 'lazy';
      iframe.allow = 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture';
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      wrap.appendChild(iframe);
      wrap.hidden = false;
      $('embedMessage').textContent = `Официальный плеер ${embed.provider} открыт. Для некоторых треков может потребоваться вход или подписка в самом сервисе.`;
    } catch (error) { toast(error.message); $('sourceLink').focus(); }
  }
  async function playTrack(trackId) {
    const track = trackById(trackId); if (!track) return;
    currentId = trackId;
    currentUrl = track.url;
    if (!$('officialEmbedWrap').hidden) { $('officialEmbedWrap').replaceChildren(); $('officialEmbedWrap').hidden = true; $('embedMessage').textContent = 'Встроенный плеер закрыт, запущено воспроизведение WAVE.'; }
    if (track.provider === 'audius') audio.crossOrigin = 'anonymous'; else audio.removeAttribute('crossorigin');
    audio.src = track.url; audio.load();
    $('nowTitle').textContent = track.name; $('nowArtist').textContent = track.artist ? `${track.artist} · ${track.sourceLabel || 'Музыка'}` : (track.sourceLabel || 'Локальный аудиофайл'); $('albumArt').textContent = '♫';
    setupEQ();
    if (audioCtx?.state === 'suspended') await audioCtx.resume();
    try { await audio.play(); $('playBtn').textContent = 'Ⅱ'; }
    catch (error) { $('playBtn').textContent = '▶'; toast(`Не удалось воспроизвести: ${error.message || 'формат не поддерживается'}`); }
    stats.plays += 1; if (!stats.uniqueTracks.includes(track.id)) stats.uniqueTracks.push(track.id);
    const date = today(); if (!stats.days.includes(date)) stats.days.push(date);
    saveStats(); renderLists();
  }
  function playNext() {
    if (!tracks.length) return;
    const index = tracks.findIndex(t => t.id === currentId);
    if (shuffle && tracks.length > 1) {
      let next = index; while (next === index) next = Math.floor(Math.random() * tracks.length);
      playTrack(tracks[next].id); return;
    }
    const next = index < 0 ? 0 : (index + 1) % tracks.length;
    if (repeatMode === 0 && index === tracks.length - 1) { audio.pause(); audio.currentTime = 0; return; }
    playTrack(tracks[next].id);
  }
  function bindTrackList(container) {
    container.addEventListener('click', async event => {
      const button = event.target.closest('button[data-action]'); if (!button) return;
      const row = button.closest('[data-track-id]'); const track = trackById(row?.dataset.trackId); if (!track) return;
      if (button.dataset.action === 'play') await playTrack(track.id);
      if (button.dataset.action === 'favorite') { track.favorite = !track.favorite; try { await persistTrack(track); } catch {} saveStats(); renderLists(); toast(track.favorite ? 'Добавлено в избранное' : 'Убрано из избранного'); }
    });
  }
  function renderStats() {
    const earned = achievements.filter(a => a[4](stats));
    $('homeMinutes').textContent = `${Math.floor(stats.seconds / 60)} мин`;
    $('homeAchievements').textContent = `${earned.length} / ${achievements.length}`;
    $('statPlays').textContent = stats.plays;
    $('statTime').textContent = `${(stats.seconds / 3600).toFixed(1)} ч`;
    $('statDays').textContent = stats.days.length;
    $('achievementGrid').innerHTML = achievements.map(a => `<div class="achievement ${a[4](stats) ? '' : 'locked'}"><div class="medal">${a[1]}</div><div><b>${a[2]} ${a[4](stats) ? '✓' : '🔒'}</b><small>${a[3]}</small></div></div>`).join('');
  }
  function showTab(tab) {
    document.querySelectorAll('.page').forEach(page => page.classList.toggle('active', page.id === tab));
    document.querySelectorAll('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.tab === tab));
    const names = {home:'Твоя музыка. Твои правила.',library:'Твоя библиотека',sources:'Музыка со всего мира',equalizer:'Настрой звучание',appearance:'Создай свою атмосферу',stats:'Твоя музыкальная история',account:'Профиль слушателя'};
    $('pageTitle').textContent = names[tab] || 'WAVE Music';
  }
  function playPause() {
    if (!currentId) { if (tracks[0]) playTrack(tracks[0].id); else toast('Добавь файл или найди трек в разделе «Источники»'); return; }
    setupEQ(); if (audioCtx?.state === 'suspended') audioCtx.resume();
    if (audio.paused) audio.play().then(() => $('playBtn').textContent = 'Ⅱ').catch(() => toast('Не удалось начать воспроизведение'));
    else audio.pause();
  }
  function applyPreset(preset) { prefs.eq = [...(presets[preset] || presets.flat)]; updateEQ(); savePrefs(); }

  document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => showTab(button.dataset.tab)));
  document.querySelectorAll('#recentList,#libraryList').forEach(bindTrackList);
  $('addMusic').onclick = $('addMusicEmpty').onclick = $('addMusicLibrary').onclick = () => $('musicFiles').click();
  $('musicFiles').addEventListener('change', async event => { await addFiles(event.target.files); event.target.value = ''; });
  $('searchTracks').addEventListener('input', renderLists); $('libraryFilter').addEventListener('change', renderLists);
  $('sourceSearchButton').addEventListener('click', () => searchAudius('search'));
  $('sourceTrendingButton').addEventListener('click', () => searchAudius('trending'));
  $('sourceSearch').addEventListener('keydown', event => { if (event.key === 'Enter') searchAudius('search'); });
  $('audiusResults').addEventListener('click', async event => {
    const button = event.target.closest('button[data-audius-action]'); if (!button) return;
    const row = button.closest('[data-audius-id]');
    const item = $('audiusResults')._audiusResults?.find(track => String(track.id) === row?.dataset.audiusId);
    if (!item) return;
    button.disabled = true;
    try { await addAudiusTrack(item, button.dataset.audiusAction === 'play'); }
    finally { button.disabled = false; }
  });
  document.querySelectorAll('[data-provider-search]').forEach(button => button.addEventListener('click', async () => {
    const query = $('sourceSearch').value.trim() || $('sourceLink').value.trim();
    if (!window.waveCatalog) { toast('Поиск источников доступен в Windows-версии WAVE'); return; }
    try { await window.waveCatalog.openProviderSearch(button.dataset.providerSearch, query); }
    catch (error) { toast(error.message || 'Не удалось открыть сервис'); }
  }));
  $('embedLinkButton').addEventListener('click', showOfficialEmbed);
  $('sourceLink').addEventListener('keydown', event => { if (event.key === 'Enter') showOfficialEmbed(); });
  $('clearEmbedButton').addEventListener('click', () => { $('officialEmbedWrap').replaceChildren(); $('officialEmbedWrap').hidden = true; $('sourceLink').value = ''; $('embedMessage').textContent = 'Встроенный проигрыватель закрыт.'; });
  $('playBtn').addEventListener('click', playPause);
  $('previousBtn').addEventListener('click', () => { if (!currentId) return; if (audio.currentTime > 3) { audio.currentTime = 0; return; } const index = tracks.findIndex(t => t.id === currentId); if (index > 0) playTrack(tracks[index - 1].id); else if (repeatMode === 1 && tracks.length) playTrack(tracks[tracks.length - 1].id); });
  $('nextBtn').addEventListener('click', playNext);
  $('shuffleBtn').addEventListener('click', () => { shuffle = !shuffle; $('shuffleBtn').classList.toggle('active', shuffle); $('shuffleTop').classList.toggle('active', shuffle); toast(shuffle ? 'Случайный порядок включён' : 'Случайный порядок выключен'); });
  $('shuffleTop').addEventListener('click', () => $('shuffleBtn').click());
  $('repeatBtn').addEventListener('click', () => { repeatMode = (repeatMode + 1) % 3; $('repeatBtn').classList.toggle('active', repeatMode > 0); $('repeatBtn').textContent = repeatMode === 2 ? '↻¹' : '↻'; $('repeatBtn').title = ['Повтор выключен','Повтор очереди','Повтор одного трека'][repeatMode]; toast($('repeatBtn').title); });
  $('nowFavorite').addEventListener('click', async () => { const track = trackById(currentId); if (!track) return; track.favorite = !track.favorite; try { await persistTrack(track); } catch {} saveStats(); renderLists(); });
  $('seekBar').addEventListener('input', () => { if (Number.isFinite(audio.duration) && audio.duration > 0) audio.currentTime = audio.duration * Number($('seekBar').value) / 1000; });
  $('volumeBar').addEventListener('input', () => { audio.volume = Number($('volumeBar').value); prefs.volume = audio.volume; savePrefs(); });
  $('muteBtn').addEventListener('click', () => { audio.muted = !audio.muted; $('muteBtn').textContent = audio.muted ? '◖̸' : '◖'; });
  audio.addEventListener('timeupdate', () => { $('timeCurrent').textContent = fmt(audio.currentTime); $('timeTotal').textContent = fmt(audio.duration); $('seekBar').value = audio.duration ? Math.round(audio.currentTime / audio.duration * 1000) : 0; });
  audio.addEventListener('loadedmetadata', async () => { const track = trackById(currentId); if (track && Number.isFinite(audio.duration)) { track.duration = audio.duration; try { await persistTrack(track); } catch {} renderLists(); } });
  audio.addEventListener('play', () => { $('playBtn').textContent = 'Ⅱ'; });
  audio.addEventListener('pause', () => { $('playBtn').textContent = '▶'; });
  audio.addEventListener('ended', () => { if (repeatMode === 2 && currentId) { audio.currentTime = 0; audio.play(); } else playNext(); });
  audio.addEventListener('error', () => { if (currentId) toast('Формат не поддерживается или источник недоступен.'); });
  $('addUrl').addEventListener('click', async () => {
    const value = prompt('Вставь прямую ссылку на аудиофайл или поток (HTTPS):'); if (!value) return;
    try { const url = new URL(value.trim()); if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error();
      const track = { id: id(), name: decodeURIComponent(url.pathname.split('/').pop() || 'Интернет-поток').replace(/\.[^.]+$/, '') || 'Интернет-поток', sourceLabel: 'Прямая аудиоссылка', addedAt: Date.now(), favorite: false, remoteUrl: url.href, url: url.href, duration: 0 };
      tracks.push(track); try { await persistTrack(track); } catch {} stats.added++; saveStats(); renderLists(); toast('Аудиоссылка добавлена. Доступность зависит от источника.');
    } catch { toast('Нужна корректная ссылка HTTP или HTTPS'); }
  });
  document.querySelectorAll('[data-theme-choice]').forEach(button => button.addEventListener('click', () => { prefs.theme = button.dataset.themeChoice; document.body.classList.remove('custom-wallpaper'); applyPreferences(); savePrefs(); }));
  document.querySelectorAll('[data-background]').forEach(button => button.addEventListener('click', () => { prefs.background = button.dataset.background; document.body.classList.remove('custom-wallpaper'); applyPreferences(); savePrefs(); }));
  document.querySelectorAll('[data-motion]').forEach(button => button.addEventListener('click', () => { prefs.motion = button.dataset.motion; applyPreferences(); savePrefs(); }));
  $('fontChoice').addEventListener('change', () => { prefs.font = $('fontChoice').value; applyPreferences(); savePrefs(); });
  $('accentPicker').addEventListener('input', () => { prefs.accent = $('accentPicker').value; applyPreferences(); savePrefs(); });
  $('customBackground').addEventListener('click', () => $('backgroundFile').click());
  $('backgroundFile').addEventListener('change', async event => {
    const file = event.target.files?.[0]; if (!file) return;
    if (!file.type.startsWith('image/')) { toast('Выбери файл изображения'); return; }
    try { await dbPutAsset('custom-background', file); if (window._waveBackgroundUrl) URL.revokeObjectURL(window._waveBackgroundUrl); window._waveBackgroundUrl = URL.createObjectURL(file); document.body.classList.add('custom-wallpaper'); document.body.style.setProperty('--wallpaper', `url("${window._waveBackgroundUrl}")`); prefs.background = 'glow'; savePrefs(); toast('Собственный фон установлен'); }
    catch { toast('Не удалось сохранить фон. Проверь доступность локального хранилища.'); }
    event.target.value = '';
  });
  $('resetAppearance').addEventListener('click', () => { prefs.theme = 'aurora'; prefs.background = 'glow'; prefs.motion = 'spectrum'; prefs.font = 'system'; prefs.accent = '#9e83ff'; document.body.classList.remove('custom-wallpaper'); applyPreferences(); savePrefs(); toast('Стандартное оформление восстановлено'); });
  $('saveName').addEventListener('click', () => { prefs.profileName = $('displayName').value.trim().slice(0,30); savePrefs(); applyPreferences(); $('profileMessage').textContent = prefs.profileName ? `Профиль сохранён: ${prefs.profileName}` : 'Имя профиля очищено.'; toast('Профиль сохранён'); });
  $('clearLibrary').addEventListener('click', async () => {
    if (!confirm('Удалить все треки из локальной библиотеки WAVE? Исходные файлы на компьютере останутся нетронутыми.')) return;
    audio.pause(); audio.removeAttribute('src'); audio.load(); currentId = null; tracks.forEach(t => { if (t.url?.startsWith('blob:')) URL.revokeObjectURL(t.url); }); tracks = [];
    try { await dbClearTracks(); } catch {} stats.added = 0; stats.favorites = []; stats.uniqueTracks = []; saveStats(); renderLists(); $('nowTitle').textContent = 'Ничего не играет'; $('nowArtist').textContent = 'Добавь свои аудиофайлы'; toast('Библиотека WAVE очищена');
  });
  document.addEventListener('keydown', event => {
    const tag = event.target?.tagName?.toLowerCase(); if (['input','textarea','select'].includes(tag) || event.target?.isContentEditable) return;
    if (event.code === 'Space') { event.preventDefault(); playPause(); }
    if (event.code === 'ArrowRight' && event.altKey) playNext();
    if (event.code === 'ArrowLeft' && event.altKey && currentId) { const i = tracks.findIndex(t => t.id === currentId); if (i > 0) playTrack(tracks[i-1].id); }
  });
  document.addEventListener('dragover', event => { if ([...event.dataTransfer.types].includes('Files')) { event.preventDefault(); $('dropHint').classList.add('dragging'); } });
  document.addEventListener('dragleave', event => { if (event.target === document.documentElement || event.target === document.body) $('dropHint').classList.remove('dragging'); });
  document.addEventListener('drop', async event => { const files = [...(event.dataTransfer?.files || [])]; if (files.length) { event.preventDefault(); $('dropHint').classList.remove('dragging'); await addFiles(files); } });
  setInterval(() => {
    const now = Date.now();
    if (!audio.paused && currentId) { stats.seconds += Math.max(0, Math.min(20, (now - lastTick) / 1000)); saveStats(); }
    lastTick = now;
  }, 10000);
  window.addEventListener('beforeunload', () => { tracks.forEach(t => { if (t.url?.startsWith('blob:')) URL.revokeObjectURL(t.url); }); });

  async function init() {
    createSpectrum(); buildEQ(); applyPreferences(); drawSpectrum(); renderStats(); renderLists();
    try { db = await openDB(); await restoreTracks(); await restoreCustomBackground(); }
    catch (error) { storageOk = false; toast('Браузер ограничил постоянное хранение. Музыка будет доступна до закрытия окна.'); }
    if (!storageOk) $('profileMessage').textContent = 'Внимание: браузер ограничил постоянное локальное хранилище.';
    updateEQ();
  }
  init();
})();
