const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ledger', {
  getMonth(monthKey) {
    return ipcRenderer.invoke('ledger:getMonth', monthKey);
  },
  saveMonth(monthKey, data) {
    return ipcRenderer.invoke('ledger:saveMonth', monthKey, data);
  },
  getLastViewedMonth() {
    return ipcRenderer.invoke('ledger:getLastViewedMonth');
  },
  setLastViewedMonth(monthKey) {
    return ipcRenderer.invoke('ledger:setLastViewedMonth', monthKey);
  },
  getSalesLedger() {
    return ipcRenderer.invoke('sales:getLedger');
  },
  saveSalesLedger(payload) {
    return ipcRenderer.invoke('sales:saveLedger', payload);
  },
  exportData() {
    return ipcRenderer.invoke('ledger:export');
  },
  importData() {
    return ipcRenderer.invoke('ledger:import');
  },
  aiStatus() {
    return ipcRenderer.invoke('ai:status');
  },
  aiAdvise(summary) {
    return ipcRenderer.invoke('ai:advise', summary);
  },
  aiImportInvoice(today) {
    return ipcRenderer.invoke('ai:importInvoice', today);
  }
});