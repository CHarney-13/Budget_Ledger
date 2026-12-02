const Database = require('better-sqlite3');

function toQuarterKey(dateValue) {
  const date = new Date(dateValue || Date.now());
  if (Number.isNaN(date.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-Q${Math.floor(now.getMonth() / 3) + 1}`;
  }

  return `${date.getFullYear()}-Q${Math.floor(date.getMonth() / 3) + 1}`;
}

function quarterSortValue(quarterKey) {
  const match = String(quarterKey || '').match(/^(\d{4})-Q([1-4])$/);
  if (!match) return 0;
  return Number(match[1]) * 10 + Number(match[2]);
}

class LedgerStore {
  constructor(dbPath) {
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS months (
        month_key TEXT PRIMARY KEY,
        savings_goal REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
      );

      CREATE TABLE IF NOT EXISTS entries (
        id TEXT PRIMARY KEY,
        month_key TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('income', 'outgoings')),
        label TEXT NOT NULL,
        amount REAL NOT NULL,
        date TEXT NOT NULL,
        frequency TEXT NOT NULL CHECK (frequency IN ('once', 'weekly', 'monthly')),
        series_id TEXT,
        created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
        FOREIGN KEY (month_key) REFERENCES months(month_key) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_entries_month_kind ON entries(month_key, kind);
      CREATE INDEX IF NOT EXISTS idx_entries_series ON entries(series_id);
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS storage (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
      )
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sales_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
      );

      CREATE TABLE IF NOT EXISTS sales_items (
        id TEXT PRIMARY KEY,
        order_number TEXT NOT NULL UNIQUE,
        item_name TEXT NOT NULL,
        serial_number TEXT NOT NULL,
        purchase_price REAL NOT NULL DEFAULT 0,
        money_spent REAL NOT NULL DEFAULT 0,
        sale_price REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL CHECK (status IN ('open', 'sold')),
        date_added TEXT NOT NULL,
        sold_date TEXT,
        quarter_key TEXT,
        notes TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
      );

      CREATE INDEX IF NOT EXISTS idx_sales_items_status ON sales_items(status);
      CREATE INDEX IF NOT EXISTS idx_sales_items_order_number ON sales_items(order_number);
      CREATE INDEX IF NOT EXISTS idx_sales_items_serial_number ON sales_items(serial_number);
    `);

    this.getMetaStmt = this.db.prepare('SELECT value FROM meta WHERE key = ?');
    this.setMetaStmt = this.db.prepare(`
      INSERT INTO meta (key, value)
      VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);
    this.getMonthStmt = this.db.prepare('SELECT month_key, savings_goal FROM months WHERE month_key = ?');
    this.upsertMonthStmt = this.db.prepare(`
      INSERT INTO months (month_key, savings_goal, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(month_key) DO UPDATE SET
        savings_goal = excluded.savings_goal,
        updated_at = excluded.updated_at
    `);
    this.listEntriesStmt = this.db.prepare(`
      SELECT id, month_key, kind, label, amount, date, frequency, series_id
      FROM entries
      WHERE month_key = ?
      ORDER BY date ASC, created_at ASC, id ASC
    `);
    this.deleteEntriesStmt = this.db.prepare('DELETE FROM entries WHERE month_key = ?');
    this.insertEntryStmt = this.db.prepare(`
      INSERT INTO entries (
        id, month_key, kind, label, amount, date, frequency, series_id, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.ensureMonthStmt = this.db.prepare(`
      INSERT INTO months (month_key, updated_at)
      VALUES (?, ?)
      ON CONFLICT(month_key) DO NOTHING
    `);
    this.countMonthsStmt = this.db.prepare('SELECT COUNT(*) AS count FROM months');
    this.listLegacyStmt = this.db.prepare(`
      SELECT key, value
      FROM storage
      WHERE key LIKE 'month:%' OR key = 'lastViewedMonth'
    `);

    this.getSalesMetaStmt = this.db.prepare('SELECT value FROM sales_meta WHERE key = ?');
    this.setSalesMetaStmt = this.db.prepare(`
      INSERT INTO sales_meta (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    this.listSalesItemsStmt = this.db.prepare(`
      SELECT id, order_number, item_name, serial_number, purchase_price, money_spent, sale_price, status, date_added, sold_date, quarter_key, notes
      FROM sales_items
      ORDER BY
        CAST(REPLACE(order_number, 'ORD-', '') AS INTEGER) ASC,
        created_at ASC,
        id ASC
    `);
    this.deleteSalesItemsStmt = this.db.prepare('DELETE FROM sales_items');
    this.insertSalesItemStmt = this.db.prepare(`
      INSERT INTO sales_items (
        id, order_number, item_name, serial_number, purchase_price, money_spent, sale_price, status, date_added, sold_date, quarter_key, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.listSalesQuartersStmt = this.db.prepare(`
      SELECT DISTINCT quarter_key
      FROM sales_items
      WHERE quarter_key IS NOT NULL AND quarter_key <> ''
      ORDER BY quarter_key DESC
    `);

    this.ensureSalesSchema();
    this.migrateLegacyIfNeeded();
  }

  ensureSalesSchema() {
    const columns = this.db.prepare('PRAGMA table_info(sales_items)').all();
    const columnNames = new Set(columns.map((column) => column.name));

    if (!columnNames.has('sold_date')) {
      this.db.exec('ALTER TABLE sales_items ADD COLUMN sold_date TEXT');
    }

    if (!columnNames.has('quarter_key')) {
      this.db.exec('ALTER TABLE sales_items ADD COLUMN quarter_key TEXT');
    }

    this.db.exec(`
      UPDATE sales_items
      SET quarter_key = CASE
        WHEN quarter_key IS NOT NULL AND quarter_key <> '' THEN quarter_key
        WHEN sold_date IS NOT NULL AND sold_date <> '' THEN substr(sold_date, 1, 4) || '-Q' || ((cast(strftime('%m', sold_date) as integer) - 1) / 3 + 1)
        WHEN date_added IS NOT NULL AND date_added <> '' THEN substr(date_added, 1, 4) || '-Q' || ((cast(strftime('%m', date_added) as integer) - 1) / 3 + 1)
        ELSE '${toQuarterKey(new Date().toISOString())}'
      END
      WHERE quarter_key IS NULL OR quarter_key = ''
    `);
  }

  migrateLegacyIfNeeded() {
    const schemaVersion = Number(this.getMeta('schemaVersion') || 0);
    if (schemaVersion >= 2) {
      return;
    }

    const monthCount = this.countMonthsStmt.get().count;
    if (monthCount === 0) {
      const legacyRows = this.listLegacyStmt.all();
      const monthlyRows = legacyRows.filter((row) => row.key.startsWith('month:'));
      const lastViewedRow = legacyRows.find((row) => row.key === 'lastViewedMonth');

      const insertLegacy = this.db.transaction((rows) => {
        for (const row of rows) {
          const monthKey = row.key.slice('month:'.length);
          let parsed;
          try {
            parsed = JSON.parse(row.value);
          } catch (error) {
            continue;
          }

          this.upsertMonth(monthKey, Number(parsed?.goals?.savings) || 0);
          for (const kind of ['income', 'outgoings']) {
            for (const entry of Array.isArray(parsed?.[kind]) ? parsed[kind] : []) {
              this.insertEntry({
                ...entry,
                kind,
                month_key: monthKey,
                date: entry.date || `${monthKey}-01`
              }, true);
            }
          }
        }

        if (lastViewedRow) {
          this.setMeta('lastViewedMonth', lastViewedRow.value);
        }
      });

      insertLegacy(monthlyRows);
    }

    this.setMeta('schemaVersion', '2');
  }

  getMeta(key) {
    const row = this.getMetaStmt.get(key);
    return row ? row.value : null;
  }

  setMeta(key, value) {
    this.setMetaStmt.run(key, String(value));
    return true;
  }

  getLastViewedMonth() {
    return this.getMeta('lastViewedMonth');
  }

  setLastViewedMonth(monthKey) {
    return this.setMeta('lastViewedMonth', monthKey);
  }

  upsertMonth(monthKey, savingsGoal = 0) {
    this.upsertMonthStmt.run(monthKey, Number(savingsGoal) || 0, Date.now());
  }

  ensureMonth(monthKey) {
    this.ensureMonthStmt.run(monthKey, Date.now());
  }

  getMonth(monthKey) {
    const monthRow = this.getMonthStmt.get(monthKey);
    const entries = this.listEntriesStmt.all(monthKey);
    if (!monthRow && entries.length === 0) {
      return null;
    }

    const income = [];
    const outgoings = [];

    for (const entry of entries) {
      const mapped = {
        id: entry.id,
        seriesId: entry.series_id || null,
        label: entry.label,
        amount: entry.amount,
        date: entry.date,
        frequency: entry.frequency
      };

      if (entry.kind === 'income') {
        income.push(mapped);
      } else {
        outgoings.push(mapped);
      }
    }

    return {
      income,
      outgoings,
      goals: { savings: Number(monthRow?.savings_goal) || 0 }
    };
  }

  saveMonth(monthKey, data) {
    const transaction = this.db.transaction((monthKeyValue, payload) => {
      this.upsertMonth(monthKeyValue, Number(payload?.goals?.savings) || 0);
      this.deleteEntriesStmt.run(monthKeyValue);

      const allEntries = [];
      for (const kind of ['income', 'outgoings']) {
        for (const entry of Array.isArray(payload?.[kind]) ? payload[kind] : []) {
          allEntries.push({ ...entry, kind, month_key: monthKeyValue });
        }
      }

      for (const entry of allEntries) {
        this.insertEntry(entry);
      }
    });

    transaction(monthKey, data);
    return true;
  }

  insertEntry(entry, skipMonthUpsert = false) {
    const id = entry.id || this.generateId();
    const updatedAt = Date.now();
    if (!skipMonthUpsert) {
      this.ensureMonth(entry.month_key);
    }
    this.insertEntryStmt.run(
      id,
      entry.month_key,
      entry.kind,
      entry.label,
      Number(entry.amount) || 0,
      entry.date,
      entry.frequency || 'once',
      entry.seriesId || entry.series_id || null,
      updatedAt
    );
    return id;
  }

  listAllMonths() {
    return this.db.prepare('SELECT month_key, savings_goal FROM months ORDER BY month_key ASC').all();
  }

  listAllEntries() {
    return this.db.prepare(`
      SELECT id, month_key, kind, label, amount, date, frequency, series_id, created_at, updated_at
      FROM entries
      ORDER BY month_key ASC, date ASC, created_at ASC, id ASC
    `).all();
  }

  replaceFromImport({ months, entries, meta }) {
    const transaction = this.db.transaction((payload) => {
      this.db.exec('DELETE FROM entries; DELETE FROM months; DELETE FROM meta;');

      for (const row of Array.isArray(payload.meta) ? payload.meta : []) {
        if (row?.key) {
          this.setMeta(row.key, row.value ?? '');
        }
      }

      for (const row of Array.isArray(payload.months) ? payload.months : []) {
        if (!row?.month_key) continue;
        this.upsertMonth(row.month_key, Number(row.savings_goal) || 0);
      }

      for (const row of Array.isArray(payload.entries) ? payload.entries : []) {
        if (!row?.month_key || !row?.id) continue;
        this.insertEntry({
          id: row.id,
          month_key: row.month_key,
          kind: row.kind,
          label: row.label,
          amount: row.amount,
          date: row.date,
          frequency: row.frequency,
          seriesId: row.series_id || row.seriesId || null
        }, true);
      }
    });

    transaction({ months, entries, meta });
    this.setMeta('schemaVersion', '2');
    return true;
  }

  getSalesMeta(key) {
    const row = this.getSalesMetaStmt.get(key);
    return row ? row.value : null;
  }

  setSalesMeta(key, value) {
    this.setSalesMetaStmt.run(key, String(value), Date.now());
    return true;
  }

  getSalesLedger() {
    const rows = this.listSalesItemsStmt.all();
    const currentQuarter = toQuarterKey(new Date());
    const activeQuarter = this.getSalesMeta('activeQuarter') || currentQuarter;
    return {
      items: rows.map((row) => ({
        id: row.id,
        orderNumber: row.order_number,
        itemName: row.item_name,
        serialNumber: row.serial_number,
        purchasePrice: Number(row.purchase_price) || 0,
        moneySpent: Number(row.money_spent) || 0,
        salePrice: Number(row.sale_price) || 0,
        status: row.status,
        dateAdded: row.date_added,
        soldDate: row.sold_date || '',
        quarterKey: row.quarter_key || currentQuarter,
        notes: row.notes
      })),
      activeFilter: this.getSalesMeta('activeFilter') || 'all',
      activeQuarter,
      searchQuery: this.getSalesMeta('searchQuery') || '',
      quarters: Array.from(new Set([currentQuarter, activeQuarter, ...rows.map((row) => row.quarter_key).filter(Boolean)])).sort((a, b) => quarterSortValue(b) - quarterSortValue(a))
    };
  }

  saveSalesLedger(payload = {}) {
    const transaction = this.db.transaction((data) => {
      this.deleteSalesItemsStmt.run();
      const items = Array.isArray(data.items) ? data.items : [];

      for (const item of items) {
        const id = item.id || this.generateId();
        const createdAt = Number(item.createdAt) || Date.now();
        const updatedAt = Date.now();
        const dateAdded = String(item.dateAdded || '');
        const soldDate = String(item.soldDate || '');
        const quarterKey = String(item.quarterKey || toQuarterKey(item.status === 'sold' ? (soldDate || dateAdded) : dateAdded));
        this.insertSalesItemStmt.run(
          id,
          String(item.orderNumber || '').trim(),
          String(item.itemName || '').trim(),
          String(item.serialNumber || '').trim(),
          Number(item.purchasePrice) || 0,
          Number(item.moneySpent) || 0,
          Number(item.salePrice) || 0,
          item.status === 'sold' ? 'sold' : 'open',
          dateAdded,
          soldDate,
          quarterKey,
          String(item.notes || '').trim(),
          createdAt,
          updatedAt
        );
      }

      this.setSalesMeta('activeFilter', ['all', 'open', 'sold'].includes(data.activeFilter) ? data.activeFilter : 'all');
      this.setSalesMeta('activeQuarter', data.activeQuarter || toQuarterKey(new Date()));
      this.setSalesMeta('searchQuery', String(data.searchQuery || ''));
    });

    transaction(payload);
    return true;
  }

  generateId() {
    return Math.random().toString(36).slice(2, 10);
  }
}

module.exports = { LedgerStore };