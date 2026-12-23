const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('offlineAuth', {
  getAccountState: () => ipcRenderer.invoke('offline-auth:get-state'),
  setup: (credentials) => ipcRenderer.invoke('offline-auth:setup', credentials),
  login: (credentials) => ipcRenderer.invoke('offline-auth:login', credentials),
  logout: (sessionId) => ipcRenderer.invoke('offline-auth:logout', sessionId),
  listUsers: (sessionId) => ipcRenderer.invoke('offline-auth:list-users', sessionId),
  createUser: (request) => ipcRenderer.invoke('offline-auth:create-user', request),
  removeUser: (request) => ipcRenderer.invoke('offline-auth:remove-user', request),
})

contextBridge.exposeInMainWorld('offlineFiles', {
  getBackupFolder: () => ipcRenderer.invoke('offline-backup:get-folder'),
  getInvoiceFolder: () => ipcRenderer.invoke('offline-files:get-invoice-folder'),
  initializeStorage: (moduleData) => ipcRenderer.invoke('offline-files:initialize-storage', moduleData),
  syncModuleData: (moduleData) => ipcRenderer.invoke('offline-files:sync-module-data', moduleData),
  saveBackup: (backup) => ipcRenderer.invoke('offline-backup:save', backup),
  saveInvoicePdf: (request) => ipcRenderer.invoke('offline-backup:save-invoice-pdf', request),
  saveReportFiles: (request) => ipcRenderer.invoke('offline-reports:save', request),
  importBackup: () => ipcRenderer.invoke('offline-backup:import'),
})
