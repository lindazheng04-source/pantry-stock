/**
 * 日用品庫存管理（Pantry Stock）— Google Apps Script 輕量雲端後端
 *
 * 【使用方式】
 * 1. 建立一份新的 Google 試算表，點選上方「擴充功能 → Apps Script」。
 * 2. 將本檔案完整貼入 Code.gs 並儲存。
 * 3. （選填）設定簡易通行碼（Passcode）：
 *    - 方式 A：直接修改下方 ACCESS_KEY（例如 'myfamily2026'）。
 *    - 方式 B（推薦）：於左側「專案設定 → 指令碼屬性」新增屬性名稱 PANTRY_KEY。
 *    - 兩者皆留空則不驗證通行碼，任何人持有部署網址皆可讀寫。
 * 4. 於上方工具列選擇 `setupSheets` 並點「執行」一次（首次需授權），將自動建立 Items 與 Logs 工作表與表頭。
 * 5. 點選右上角「部署 → 新增部署」：
 *    - 類型：網頁應用程式（Web app）
 *    - 執行身分：我（Me）
 *    - 誰可以存取：所有人（Anyone）
 * 6. 複製產生的網頁應用程式網址（結尾為 /exec），貼入前端「雲端同步設定」即可完成。
 *    若要給家人使用，可從前端一鍵複製「家人免設定專屬連結」，點開即自動帶入網址、通行碼與身分。
 */

const ACCESS_KEY = ''; // 選填：簡易通行碼（若已於指令碼屬性設定 PANTRY_KEY，會以指令碼屬性優先）

const ITEMS_SHEET_NAME = 'Items';
const LOGS_SHEET_NAME = 'Logs';

const ITEMS_HEADERS = [
  'id',
  'name',
  'category',
  'quantity',
  'unit',
  'minThreshold',
  'updatedBy',
  'updatedAt'
];

const LOGS_HEADERS = [
  'timestamp',
  'itemName',
  'delta',
  'actor'
];

const VALID_CATEGORIES = ['衛浴', '廚房', '清潔', '常備'];
const MAX_LOGS_RETURN = 60;
const MAX_LOGS_KEEP = 400;

/**
 * 一次性初始化工作表（可手動執行，也可由 API 首次呼叫時自動建立）
 */
function setupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const itemsSheet = ensureSheet_(ss, ITEMS_SHEET_NAME, ITEMS_HEADERS);
  const logsSheet = ensureSheet_(ss, LOGS_SHEET_NAME, LOGS_HEADERS);

  // 設定基本欄寬與凍結表頭，方便直接開啟試算表檢視
  itemsSheet.setFrozenRows(1);
  logsSheet.setFrozenRows(1);

  const itemWidths = [150, 180, 90, 90, 80, 110, 100, 180];
  itemWidths.forEach(function (w, i) {
    itemsSheet.setColumnWidth(i + 1, w);
  });

  const logWidths = [180, 180, 100, 100];
  logWidths.forEach(function (w, i) {
    logsSheet.setColumnWidth(i + 1, w);
  });

  // 表頭柔暖底色（呼應紙上書桌視覺）
  itemsSheet.getRange(1, 1, 1, ITEMS_HEADERS.length)
    .setBackground('#E9EFEA')
    .setFontColor('#2C2B29')
    .setFontWeight('bold');

  logsSheet.getRange(1, 1, 1, LOGS_HEADERS.length)
    .setBackground('#E9EFEA')
    .setFontColor('#2C2B29')
    .setFontWeight('bold');

  return { ok: true, message: 'Items 與 Logs 工作表已建立完成' };
}

/**
 * GET：讀取最新庫存清單與最近異動紀錄
 * 支援網址參數：?key=你的通行碼&limit=60
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    if (!verifyKey_(params.key)) {
      return jsonResponse_({
        ok: false,
        code: 'UNAUTHORIZED',
        error: '通行碼不正確或尚未輸入，請確認連結或於設定中輸入通行碼。'
      });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const itemsSheet = ensureSheet_(ss, ITEMS_SHEET_NAME, ITEMS_HEADERS);
    const logsSheet = ensureSheet_(ss, LOGS_SHEET_NAME, LOGS_HEADERS);

    const limit = clampInt_(params.limit, 1, 200, MAX_LOGS_RETURN);

    return jsonResponse_({
      ok: true,
      requiresKey: Boolean(getExpectedKey_()),
      serverTime: nowIso_(),
      items: readItems_(itemsSheet),
      logs: readLogs_(logsSheet, limit)
    });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      code: 'SERVER_ERROR',
      error: String(err && err.message ? err.message : err)
    });
  }
}

/**
 * POST：處理所有庫存寫入操作
 * 前端請以 Content-Type: text/plain;charset=utf-8 傳送 JSON 字串，可免去瀏覽器 CORS preflight 問題。
 *
 * 支援 action：
 * - adjust     : { action: 'adjust', id, delta, actor, key }
 * - create     : { action: 'create', item: { id?, name, category, quantity, unit, minThreshold }, actor, key }
 * - update     : { action: 'update', item: { id, name, category, quantity, unit, minThreshold }, actor, key }
 * - delete     : { action: 'delete', id, actor, key }
 * - restock    : { action: 'restock', entries: [{ id, addQty?, targetQty? }], actor, key }
 * - syncImport : { action: 'syncImport', mode: 'merge' | 'replace', items: [...], actor, key }
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(12000);
  } catch (lockErr) {
    return jsonResponse_({
      ok: false,
      code: 'LOCK_TIMEOUT',
      error: '目前有其他裝置正在寫入，請稍後再試。'
    });
  }

  try {
    const rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch (parseErr) {
      return jsonResponse_({
        ok: false,
        code: 'BAD_JSON',
        error: '請求內容非有效 JSON 格式。'
      });
    }

    const queryKey = (e && e.parameter && e.parameter.key) ? e.parameter.key : '';
    const providedKey = payload.key !== undefined ? payload.key : queryKey;
    if (!verifyKey_(providedKey)) {
      return jsonResponse_({
        ok: false,
        code: 'UNAUTHORIZED',
        error: '通行碼不正確或尚未輸入，無法寫入資料。'
      });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const itemsSheet = ensureSheet_(ss, ITEMS_SHEET_NAME, ITEMS_HEADERS);
    const logsSheet = ensureSheet_(ss, LOGS_SHEET_NAME, LOGS_HEADERS);

    const action = String(payload.action || '').trim();
    const actor = sanitizeText_(payload.actor, 24) || '我';
    let result = null;

    if (action === 'adjust') {
      result = handleAdjust_(itemsSheet, logsSheet, payload, actor);
    } else if (action === 'create') {
      result = handleCreate_(itemsSheet, logsSheet, payload.item, actor);
    } else if (action === 'update') {
      result = handleUpdate_(itemsSheet, logsSheet, payload.item, actor);
    } else if (action === 'delete') {
      result = handleDelete_(itemsSheet, logsSheet, payload.id, actor);
    } else if (action === 'restock') {
      result = handleRestock_(itemsSheet, logsSheet, payload.entries, actor);
    } else if (action === 'syncImport') {
      result = handleSyncImport_(itemsSheet, logsSheet, payload.items, payload.mode, actor);
    } else {
      return jsonResponse_({
        ok: false,
        code: 'UNKNOWN_ACTION',
        error: '不支援的操作類型：' + action
      });
    }

    if (result && result.ok === false) {
      return jsonResponse_(result);
    }

    pruneLogsIfNeeded_(logsSheet);

    return jsonResponse_({
      ok: true,
      action: action,
      result: result,
      serverTime: nowIso_(),
      items: readItems_(itemsSheet),
      logs: readLogs_(logsSheet, MAX_LOGS_RETURN)
    });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      code: 'SERVER_ERROR',
      error: String(err && err.message ? err.message : err)
    });
  } finally {
    try {
      lock.releaseLock();
    } catch (ignore) {}
  }
}

/* ==================== Handlers ==================== */

function handleAdjust_(itemsSheet, logsSheet, payload, actor) {
  const id = sanitizeText_(payload.id, 80);
  const delta = Number(payload.delta);
  if (!id || !isFinite(delta) || delta === 0) {
    return { ok: false, code: 'INVALID_PARAMS', error: '缺少品項 ID 或異動數量無效。' };
  }

  const found = findItemRowById_(itemsSheet, id);
  if (!found) {
    return { ok: false, code: 'NOT_FOUND', error: '找不到該品項，可能已被刪除。' };
  }

  const currentQty = toNonNegNumber_(found.item.quantity, 0);
  const nextQty = Math.max(0, roundQty_(currentQty + delta));
  const actualDelta = roundQty_(nextQty - currentQty);
  const now = nowIso_();

  const updated = {
    id: found.item.id,
    name: found.item.name,
    category: found.item.category,
    quantity: nextQty,
    unit: found.item.unit,
    minThreshold: found.item.minThreshold,
    updatedBy: actor,
    updatedAt: now
  };

  writeItemRow_(itemsSheet, found.rowIndex, updated);

  if (actualDelta !== 0) {
    appendLog_(logsSheet, now, updated.name, formatDelta_(actualDelta), actor);
  }

  return { item: updated, actualDelta: actualDelta };
}

function handleCreate_(itemsSheet, logsSheet, rawItem, actor) {
  const item = normalizeItemInput_(rawItem, actor);
  if (!item.name) {
    return { ok: false, code: 'INVALID_PARAMS', error: '請填寫品項名稱。' };
  }

  // 冪等處理：若離線佇列重送相同 id，改為更新而非重複新增
  const existing = findItemRowById_(itemsSheet, item.id);
  if (existing) {
    writeItemRow_(itemsSheet, existing.rowIndex, item);
    return { item: item, deduplicated: true };
  }

  itemsSheet.appendRow(itemToRow_(item));
  appendLog_(logsSheet, item.updatedAt, item.name, '新增 (' + item.quantity + item.unit + ')', actor);
  return { item: item };
}

function handleUpdate_(itemsSheet, logsSheet, rawItem, actor) {
  if (!rawItem || !rawItem.id) {
    return { ok: false, code: 'INVALID_PARAMS', error: '缺少要編輯的品項 ID。' };
  }

  const found = findItemRowById_(itemsSheet, String(rawItem.id).trim());
  if (!found) {
    return { ok: false, code: 'NOT_FOUND', error: '找不到該品項，可能已被刪除。' };
  }

  const item = normalizeItemInput_(rawItem, actor, found.item.id);
  if (!item.name) {
    return { ok: false, code: 'INVALID_PARAMS', error: '請填寫品項名稱。' };
  }

  const diff = roundQty_(item.quantity - toNonNegNumber_(found.item.quantity, 0));
  writeItemRow_(itemsSheet, found.rowIndex, item);

  const deltaLabel = diff !== 0 ? formatDelta_(diff) : '編輯';
  appendLog_(logsSheet, item.updatedAt, item.name, deltaLabel, actor);

  return { item: item };
}

function handleDelete_(itemsSheet, logsSheet, rawId, actor) {
  const id = sanitizeText_(rawId, 80);
  if (!id) {
    return { ok: false, code: 'INVALID_PARAMS', error: '缺少要刪除的品項 ID。' };
  }

  const found = findItemRowById_(itemsSheet, id);
  if (!found) {
    // 冪等刪除：已不存在則視為成功
    return { deletedId: id, alreadyDeleted: true };
  }

  itemsSheet.deleteRow(found.rowIndex);
  appendLog_(logsSheet, nowIso_(), found.item.name, '刪除', actor);
  return { deletedId: id };
}

function handleRestock_(itemsSheet, logsSheet, entries, actor) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { ok: false, code: 'INVALID_PARAMS', error: '沒有需要補貨的品項。' };
  }

  const allItems = readItemsWithRows_(itemsSheet);
  const byId = {};
  allItems.forEach(function (entry) {
    byId[entry.item.id] = entry;
  });

  const now = nowIso_();
  const updatedItems = [];
  const logRows = [];

  entries.forEach(function (req) {
    if (!req || !req.id) return;
    const found = byId[String(req.id).trim()];
    if (!found) return;

    const currentQty = toNonNegNumber_(found.item.quantity, 0);
    let nextQty = currentQty;

    if (req.addQty !== undefined && req.addQty !== null && req.addQty !== '') {
      const addVal = toNonNegNumber_(req.addQty, 0);
      if (addVal > 0) {
        nextQty = roundQty_(currentQty + addVal);
      }
    } else if (req.targetQty !== undefined && req.targetQty !== null && req.targetQty !== '') {
      const targetVal = toNonNegNumber_(req.targetQty, currentQty);
      if (targetVal > currentQty) {
        nextQty = roundQty_(targetVal);
      }
    }

    const diff = roundQty_(nextQty - currentQty);
    if (diff <= 0) return;

    const updated = {
      id: found.item.id,
      name: found.item.name,
      category: found.item.category,
      quantity: nextQty,
      unit: found.item.unit,
      minThreshold: found.item.minThreshold,
      updatedBy: actor,
      updatedAt: now
    };

    writeItemRow_(itemsSheet, found.rowIndex, updated);
    updatedItems.push(updated);
    logRows.push([now, updated.name, formatDelta_(diff), actor]);
  });

  if (logRows.length > 0) {
    const startRow = logsSheet.getLastRow() + 1;
    logsSheet.getRange(startRow, 1, logRows.length, LOGS_HEADERS.length).setValues(logRows);
  }

  return { restockedCount: updatedItems.length };
}

function handleSyncImport_(itemsSheet, logsSheet, rawItems, mode, actor) {
  if (!Array.isArray(rawItems)) {
    return { ok: false, code: 'INVALID_PARAMS', error: '匯入的 items 格式不正確。' };
  }

  const normalized = [];
  rawItems.forEach(function (r) {
    const item = normalizeItemInput_(r, actor);
    if (item.name) normalized.push(item);
  });

  const now = nowIso_();
  let finalItems = [];

  if (mode === 'replace') {
    finalItems = normalized;
  } else {
    const existing = readItems_(itemsSheet);
    const map = {};
    existing.forEach(function (it) {
      map[it.id] = it;
    });
    normalized.forEach(function (it) {
      map[it.id] = it;
    });
    finalItems = Object.keys(map).map(function (k) {
      return map[k];
    });
  }

  // 重寫 Items 資料區
  const lastRow = itemsSheet.getLastRow();
  if (lastRow > 1) {
    itemsSheet.getRange(2, 1, lastRow - 1, ITEMS_HEADERS.length).clearContent();
  }
  if (finalItems.length > 0) {
    const rows = finalItems.map(itemToRow_);
    itemsSheet.getRange(2, 1, rows.length, ITEMS_HEADERS.length).setValues(rows);
  }

  appendLog_(
    logsSheet,
    now,
    '批次匯入 (' + finalItems.length + ' 項)',
    mode === 'replace' ? '覆蓋同步' : '合併同步',
    actor
  );

  return { importedCount: finalItems.length, mode: mode === 'replace' ? 'replace' : 'merge' };
}

/* ==================== Sheet Helpers ==================== */

function ensureSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  } else {
    const firstRow = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    const hasHeader = firstRow.some(function (cell) {
      return String(cell).trim() !== '';
    });
    if (!hasHeader) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    }
  }
  return sheet;
}

function readItemsWithRows_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const values = sheet.getRange(2, 1, lastRow - 1, ITEMS_HEADERS.length).getValues();
  const list = [];

  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const id = String(row[0] || '').trim();
    const name = String(row[1] || '').trim();
    if (!id && !name) continue;

    list.push({
      rowIndex: i + 2,
      item: {
        id: id || generateId_(),
        name: name,
        category: VALID_CATEGORIES.indexOf(String(row[2]).trim()) !== -1 ? String(row[2]).trim() : '常備',
        quantity: toNonNegNumber_(row[3], 0),
        unit: String(row[4] || '個').trim() || '個',
        minThreshold: toNonNegNumber_(row[5], 1),
        updatedBy: String(row[6] || '').trim(),
        updatedAt: formatTimestamp_(row[7])
      }
    });
  }
  return list;
}

function readItems_(sheet) {
  return readItemsWithRows_(sheet).map(function (entry) {
    return entry.item;
  });
}

function findItemRowById_(sheet, id) {
  const rows = readItemsWithRows_(sheet);
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].item.id === id) return rows[i];
  }
  return null;
}

function writeItemRow_(sheet, rowIndex, item) {
  sheet.getRange(rowIndex, 1, 1, ITEMS_HEADERS.length).setValues([itemToRow_(item)]);
}

function itemToRow_(item) {
  return [
    item.id,
    item.name,
    item.category,
    item.quantity,
    item.unit,
    item.minThreshold,
    item.updatedBy,
    item.updatedAt
  ];
}

function readLogs_(sheet, limit) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const totalRows = lastRow - 1;
  const count = Math.min(totalRows, limit);
  const startRow = lastRow - count + 1;
  const values = sheet.getRange(startRow, 1, count, LOGS_HEADERS.length).getValues();

  const logs = [];
  for (let i = values.length - 1; i >= 0; i--) {
    const row = values[i];
    if (!row[0] && !row[1]) continue;
    logs.push({
      timestamp: formatTimestamp_(row[0]),
      itemName: String(row[1] || '').trim(),
      delta: String(row[2] || '').trim(),
      actor: String(row[3] || '').trim()
    });
  }
  return logs;
}

function appendLog_(sheet, timestamp, itemName, delta, actor) {
  sheet.appendRow([timestamp, itemName, delta, actor]);
}

function pruneLogsIfNeeded_(sheet) {
  const lastRow = sheet.getLastRow();
  const dataRows = lastRow - 1;
  if (dataRows > MAX_LOGS_KEEP) {
    const overflow = dataRows - MAX_LOGS_KEEP;
    sheet.deleteRows(2, overflow);
  }
}

/* ==================== Auth & Utils ==================== */

function getExpectedKey_() {
  try {
    const prop = PropertiesService.getScriptProperties().getProperty('PANTRY_KEY');
    if (prop && String(prop).trim()) return String(prop).trim();
  } catch (ignore) {}
  return String(ACCESS_KEY || '').trim();
}

function verifyKey_(provided) {
  const expected = getExpectedKey_();
  if (!expected) return true;
  const actual = String(provided || '').trim();
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ actual.charCodeAt(i);
  }
  return diff === 0;
}

function normalizeItemInput_(raw, actor, forcedId) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const id = forcedId || sanitizeText_(src.id, 80) || generateId_();
  const name = sanitizeText_(src.name, 80);
  const rawCat = sanitizeText_(src.category, 20);
  const category = VALID_CATEGORIES.indexOf(rawCat) !== -1 ? rawCat : '常備';
  const quantity = toNonNegNumber_(src.quantity, 0);
  const unit = sanitizeText_(src.unit, 12) || '個';
  const minThreshold = toNonNegNumber_(src.minThreshold, 1);

  return {
    id: id,
    name: name,
    category: category,
    quantity: quantity,
    unit: unit,
    minThreshold: minThreshold,
    updatedBy: sanitizeText_(src.updatedBy, 24) || actor,
    updatedAt: nowIso_()
  };
}

function sanitizeText_(val, maxLen) {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, maxLen || 100);
}

function toNonNegNumber_(val, fallback) {
  const num = Number(val);
  if (!isFinite(num) || num < 0) return fallback;
  return roundQty_(num);
}

function roundQty_(n) {
  return Math.round(n * 100) / 100;
}

function clampInt_(val, min, max, fallback) {
  const n = parseInt(val, 10);
  if (!isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function formatDelta_(delta) {
  return delta > 0 ? '+' + delta : String(delta);
}

function generateId_() {
  return 'ps-' + Utilities.getUuid().slice(0, 8);
}

function nowIso_() {
  return new Date().toISOString();
}

function formatTimestamp_(val) {
  if (val instanceof Date) {
    return val.toISOString();
  }
  return String(val || '').trim();
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
