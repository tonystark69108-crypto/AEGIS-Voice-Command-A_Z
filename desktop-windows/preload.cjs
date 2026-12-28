const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aegisDesktop', {
  isElectron: true,
  platform: process.platform,
  executeCommand: (cmd) => ipcRenderer.invoke('aegis:execute-command', cmd),
  readActiveApp: (appName) => ipcRenderer.invoke('aegis:read-active', appName),
  askAi: (payload) => ipcRenderer.invoke('aegis:ask-ai', payload),
  generateImage: (prompt) => ipcRenderer.invoke('aegis:generate-image', prompt),
  getBridgeStatus: () => ipcRenderer.invoke('aegis:bridge-status'),
  getSkills: () => ipcRenderer.invoke('aegis:get-skills'),
  toggleAlwaysOnTop: (enabled) => ipcRenderer.invoke('aegis:toggle-always-on-top', enabled),
  captureScreen: () => ipcRenderer.invoke('aegis:capture-screen'),
});
