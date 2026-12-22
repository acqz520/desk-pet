const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petStudio', { saveLook: (json) => ipcRenderer.invoke('save-look', json) });
