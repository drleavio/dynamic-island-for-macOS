const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dynamicIsland', {
  getSystemInfo: () => ipcRenderer.invoke('get-system-info'),
  getNowPlaying: () => ipcRenderer.invoke('get-now-playing'),
  mediaControl: (action) => ipcRenderer.invoke('media-control', action),
  setIgnoreMouse: (ignore) => ipcRenderer.send('set-ignore-mouse', ignore),
  onSystemUpdate: (callback) => {
    ipcRenderer.on('system-update', (_, data) => callback(data));
  },
  onNotification: (callback) => {
    ipcRenderer.on('notification', (_, data) => callback(data));
  },
});
