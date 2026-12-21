const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  setIgnore: (ignore) => ipcRenderer.send('set-ignore', ignore),
  dragStart: () => ipcRenderer.send('drag-start'),
  dragEnd: () => ipcRenderer.send('drag-end'),
  scaleBy: (factor) => ipcRenderer.send('scale-by', factor),
  onCursor: (fn) => ipcRenderer.on('cursor', (_e, p) => fn(p)),
  onTrackingCmd: (fn) => ipcRenderer.on('tracking-cmd', (_e, cmd) => fn(cmd)),
  trackingState: (on) => ipcRenderer.send('tracking-state', on),
});
