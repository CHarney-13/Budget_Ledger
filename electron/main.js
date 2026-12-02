const path = require('path');
const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const XLSX = require('xlsx');
const { LedgerStore } = require('./db');
const ai = require('./ai');

let mainWindow;
let store;

function createWindow() {
  const htmlPath = path.join(app.getAppPath(), 'sales-ledger.html');

  mainWindow = new BrowserWindow({
    width: 1320,
    height: 960,
    minWidth: 980,
    minHeight: 720,
    backgroundColor: '#EEF0E6',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(htmlPath);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  const dbPath = path.join(app.getPath('userData'), 'budget-ledger.sqlite3');
  store = new LedgerStore(dbPath);

  ipcMain.handle('ledger:getMonth', (_event, monthKey) => store.getMonth(monthKey));
  ipcMain.handle('ledger:saveMonth', (_event, monthKey, data) => store.saveMonth(monthKey, data));
  ipcMain.handle('ledger:getLastViewedMonth', () => store.getLastViewedMonth());
  ipcMain.handle('ledger:setLastViewedMonth', (_event, monthKey) => store.setLastViewedMonth(monthKey));
  ipcMain.handle('sales:getLedger', () => store.getSalesLedger());
  ipcMain.handle('sales:saveLedger', (_event, payload) => store.saveSalesLedger(payload));

  ipcMain.handle('ledger:export', async () => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Budget Ledger',
      defaultPath: 'budget-ledger-export.xlsx',
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }]
    });

    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }

    const workbook = XLSX.utils.book_new();
    const metaRows = [
      { key: 'schemaVersion', value: '2' },
      { key: 'lastViewedMonth', value: store.getLastViewedMonth() || '' }
    ];
    const monthsRows = store.listAllMonths();
    const entriesRows = store.listAllEntries();

    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(metaRows), 'Meta');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(monthsRows), 'Months');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(entriesRows), 'Entries');
    XLSX.writeFile(workbook, result.filePath);

    return { canceled: false, filePath: result.filePath };
  });

  ipcMain.handle('ledger:import', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Import Budget Ledger',
      properties: ['openFile'],
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }]
    });

    if (result.canceled || !result.filePaths.length) {
      return { canceled: true };
    }

    const workbook = XLSX.readFile(result.filePaths[0]);
    const metaSheet = workbook.Sheets.Meta;
    const monthsSheet = workbook.Sheets.Months;
    const entriesSheet = workbook.Sheets.Entries;

    const payload = {
      meta: metaSheet ? XLSX.utils.sheet_to_json(metaSheet) : [],
      months: monthsSheet ? XLSX.utils.sheet_to_json(monthsSheet) : [],
      entries: entriesSheet ? XLSX.utils.sheet_to_json(entriesSheet) : []
    };

    store.replaceFromImport(payload);
    return { canceled: false, filePath: result.filePaths[0] };
  });

  ipcMain.handle('ai:status', () => ai.getStatus());
  ipcMain.handle('ai:advise', async (_event, summary) => {
    try {
      return { ok: true, advice: await ai.adviseOnSpending(summary) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('ai:importInvoice', async (_event, today) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Upload invoice',
      properties: ['openFile'],
      filters: [{ name: 'Invoices', extensions: ['pdf', 'txt', 'csv', 'json', 'md', 'eml'] }]
    });
    if (result.canceled || !result.filePaths.length) return { canceled: true };
    try {
      return { ok: true, entry: await ai.parseInvoiceFile(result.filePaths[0], today) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});