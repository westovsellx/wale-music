'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('waveCatalog', Object.freeze({
  searchAudius: query => ipcRenderer.invoke('wave:audius-search', String(query || '')),
  trendingAudius: () => ipcRenderer.invoke('wave:audius-trending'),
  openProviderSearch: (provider, query) => ipcRenderer.invoke('wave:open-provider-search', String(provider || ''), String(query || ''))
}));
