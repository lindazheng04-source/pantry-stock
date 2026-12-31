// Local Storage, Stock Status Logic & JSON Backup Module (Zero DOM dependencies)
import {
  BACKUP_REMINDER_DAYS,
  BACKUP_VERSION,
  CATEGORIES,
  CONFIG_KEY,
  MAX_LOCAL_LOGS,
  QUEUE_KEY,
  STATE_KEY
} from './constants.js';

const VALID_CATS = new Set(CATEGORIES);

export function generateId(prefix = 'ps') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function roundQty(n) {
  return Math.round(n * 100) / 100;
}

export function toNonNegNumber(val, fallback = 0) {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return roundQty(num);
}

export function sanitizeItem(raw, fallbackActor = '我') {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name || '').trim().slice(0, 80);
  if (!name) return null;

  const rawCat = String(raw.category || '').trim();
  const category = VALID_CATS.has(rawCat) ? rawCat : '常備';
  const quantity = toNonNegNumber(raw.quantity, 0);
  const unit = String(raw.unit || '個').trim().slice(0, 12) || '個';
  const minThreshold = toNonNegNumber(raw.minThreshold, 1);

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 80) : generateId('ps'),
    name,
    category,
    quantity,
    unit,
    minThreshold,
    updatedBy: String(raw.updatedBy || fallbackActor || '我').trim().slice(0, 24),
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
      ? raw.updatedAt.trim()
      : new Date().toISOString()
  };
}

export function sanitizeLog(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const itemName = String(raw.itemName || '').trim().slice(0, 80);
  if (!itemName) return null;
  return {
    timestamp: typeof raw.timestamp === 'string' && raw.timestamp.trim()
      ? raw.timestamp.trim()
      : new Date().toISOString(),
    itemName,
    delta: String(raw.delta || '').trim().slice(0, 24),
    actor: String(raw.actor || '我').trim().slice(0, 24)
  };
}

/**
 * 三段庫存狀態燈號：
 * - empty（見底）：quantity <= 0
 * - low（偏少）：quantity > 0 且 quantity <= minThreshold
 * - ok（充足）：quantity > minThreshold
 */
export function getItemStatus(item) {
  const qty = toNonNegNumber(item && item.quantity, 0);
  const min = toNonNegNumber(item && item.minThreshold, 1);
  if (qty <= 0) return 'empty';
  if (qty <= min) return 'low';
  return 'ok';
}

export function isNeedsRestock(item) {
  const st = getItemStatus(item);
  return st === 'empty' || st === 'low';
}

export function getSuggestedRestockAdd(item) {
  const qty = toNonNegNumber(item && item.quantity, 0);
  const min = toNonNegNumber(item && item.minThreshold, 1);
  const target = min > 0 ? Math.max(min * 2, min + 1) : 2;
  const diff = roundQty(target - qty);
  return diff > 0 ? diff : 1;
}

export function getStatusLabel(status) {
  if (status === 'empty') return '見底';
  if (status === 'low') return '偏少';
  return '充足';
}

export function createEmptyState() {
  return {
    items: [],
    logs: [],
    lastBackupAt: null,
    lastSyncedAt: null
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return createEmptyState();
    const parsed = JSON.parse(raw);
    return {
      items: Array.isArray(parsed.items) ? parsed.items.map((x) => sanitizeItem(x)).filter(Boolean) : [],
      logs: Array.isArray(parsed.logs)
        ? parsed.logs.map((x) => sanitizeLog(x)).filter(Boolean).slice(0, MAX_LOCAL_LOGS)
        : [],
      lastBackupAt: typeof parsed.lastBackupAt === 'string' ? parsed.lastBackupAt : null,
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null
    };
  } catch {
    return createEmptyState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify({
      items: state.items || [],
      logs: (state.logs || []).slice(0, MAX_LOCAL_LOGS),
      lastBackupAt: state.lastBackupAt || null,
      lastSyncedAt: state.lastSyncedAt || null
    }));
  } catch {
    // ignore quota error
  }
}

export function createDefaultConfig() {
  return {
    apiUrl: '',
    accessKey: '',
    actor: '我',
    customActors: []
  };
}

export function loadConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return createDefaultConfig();
    const parsed = JSON.parse(raw);
    return {
      apiUrl: typeof parsed.apiUrl === 'string' ? parsed.apiUrl.trim() : '',
      accessKey: typeof parsed.accessKey === 'string' ? parsed.accessKey.trim() : '',
      actor: typeof parsed.actor === 'string' && parsed.actor.trim() ? parsed.actor.trim().slice(0, 24) : '我',
      customActors: Array.isArray(parsed.customActors)
        ? parsed.customActors.map((a) => String(a).trim().slice(0, 24)).filter(Boolean).slice(0, 6)
        : []
    };
  } catch {
    return createDefaultConfig();
  }
}

export function saveConfig(config) {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify({
      apiUrl: String(config.apiUrl || '').trim(),
      accessKey: String(config.accessKey || '').trim(),
      actor: String(config.actor || '我').trim().slice(0, 24) || '我',
      customActors: Array.isArray(config.customActors) ? config.customActors.slice(0, 6) : []
    }));
  } catch {
    // ignore
  }
}

export function loadQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveQueue(queue) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(Array.isArray(queue) ? queue : []));
  } catch {
    // ignore
  }
}

/* ==================== Backup Export / Import ==================== */

export function formatDateYMD(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function buildBackupFilename(date = new Date()) {
  return `pantry-stock-backup-${formatDateYMD(date)}.json`;
}

export function createBackupPayload(state) {
  return {
    app: 'pantry-stock',
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    items: state.items || [],
    logs: (state.logs || []).slice(0, MAX_LOCAL_LOGS)
  };
}

export function parseBackupJson(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: '檔案不是有效的 JSON 格式。' };
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) {
    return { ok: false, error: 'JSON 缺少 items 陣列，請確認是否為日用品庫存備份檔。' };
  }

  const items = parsed.items.map((x) => sanitizeItem(x)).filter(Boolean);
  const logs = Array.isArray(parsed.logs)
    ? parsed.logs.map((x) => sanitizeLog(x)).filter(Boolean).slice(0, MAX_LOCAL_LOGS)
    : [];

  return {
    ok: true,
    items,
    logs,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null
  };
}

export function mergeImportedState(currentState, incoming, mode = 'merge') {
  if (mode === 'replace') {
    return {
      ...currentState,
      items: incoming.items,
      logs: incoming.logs.length > 0 ? incoming.logs : currentState.logs
    };
  }

  const map = new Map((currentState.items || []).map((item) => [item.id, item]));
  for (const inc of incoming.items) {
    map.set(inc.id, inc);
  }

  // Merge logs deduplicated by timestamp+itemName+delta
  const seen = new Set();
  const mergedLogs = [...(currentState.logs || []), ...(incoming.logs || [])]
    .filter((log) => {
      const sig = `${log.timestamp}|${log.itemName}|${log.delta}|${log.actor}`;
      if (seen.has(sig)) return false;
      seen.add(sig);
      return true;
    })
    .sort((a, b) => Date.parse(b.timestamp || 0) - Date.parse(a.timestamp || 0))
    .slice(0, MAX_LOCAL_LOGS);

  return {
    ...currentState,
    items: Array.from(map.values()),
    logs: mergedLogs
  };
}

export function getBackupReminderInfo(lastBackupAt, itemCount) {
  if (!itemCount) {
    return { text: '', overdue: false };
  }
  if (!lastBackupAt) {
    return {
      text: '尚未匯出過 JSON 備份，建議定期備份留存。',
      overdue: true
    };
  }
  const ms = Date.parse(lastBackupAt);
  if (!Number.isFinite(ms)) {
    return { text: '建議定期匯出 JSON 備份。', overdue: true };
  }
  const days = Math.floor((Date.now() - ms) / 86400000);
  const dateStr = formatDateYMD(new Date(ms));
  if (days >= BACKUP_REMINDER_DAYS) {
    return {
      text: `上次備份：${dateStr}（已超過 ${days} 天，建議重新匯出 JSON）`,
      overdue: true
    };
  }
  return {
    text: `上次備份：${dateStr}`,
    overdue: false
  };
}

/* ==================== Plain-Text Restock List ==================== */

export function buildRestockPlainText(items) {
  const restockItems = (items || []).filter(isNeedsRestock);
  if (restockItems.length === 0) return '';

  const emptyList = restockItems.filter((it) => getItemStatus(it) === 'empty');
  const lowList = restockItems.filter((it) => getItemStatus(it) === 'low');

  const today = formatDateYMD(new Date()).replace(/-/g, '/');
  const lines = [`【日用品待補貨清單】${today}`];

  if (emptyList.length > 0) {
    lines.push('');
    lines.push('▪ 見底（急需）');
    emptyList.forEach((it) => {
      const add = getSuggestedRestockAdd(it);
      lines.push(`- ${it.name}（${it.category}）｜剩 ${it.quantity} ${it.unit}，建議補 ${add} ${it.unit}`);
    });
  }

  if (lowList.length > 0) {
    lines.push('');
    lines.push('▪ 偏少（低於安全線）');
    lowList.forEach((it) => {
      const add = getSuggestedRestockAdd(it);
      lines.push(`- ${it.name}（${it.category}）｜剩 ${it.quantity} ${it.unit}，建議補 ${add} ${it.unit}`);
    });
  }

  return lines.join('\n');
}

export function formatRelativeTime(isoString) {
  if (!isoString) return '';
  const ms = Date.parse(isoString);
  if (!Number.isFinite(ms)) return isoString;

  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 60) return '剛剛';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分鐘前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小時前`;

  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${mi}`;
}
