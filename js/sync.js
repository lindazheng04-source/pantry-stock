// Google Apps Script Cloud Sync & Offline Retry Queue Module
import { generateId, loadQueue, roundQty, sanitizeItem, sanitizeLog, saveQueue } from './storage.js';

const REQUEST_TIMEOUT_MS = 18000;

export function isValidAppsScriptUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * 解析網址參數：?api=<GAS_URL>&key=<PASSCODE>&actor=<NAME>
 * 自動保存後會清除網址列敏感參數，避免分享截圖外洩。
 */
export function absorbUrlConfigParams(config) {
  try {
    const url = new URL(window.location.href);
    const apiParam = url.searchParams.get('api');
    const keyParam = url.searchParams.get('key');
    const actorParam = url.searchParams.get('actor');

    let changed = false;
    const next = { ...config };

    if (apiParam && isValidAppsScriptUrl(apiParam)) {
      next.apiUrl = apiParam.trim();
      changed = true;
    }
    if (keyParam !== null && keyParam.trim() !== '') {
      next.accessKey = keyParam.trim();
      changed = true;
    }
    if (actorParam && actorParam.trim()) {
      const cleanActor = actorParam.trim().slice(0, 24);
      next.actor = cleanActor;
      if (cleanActor !== '我' && cleanActor !== '媽媽' && !(next.customActors || []).includes(cleanActor)) {
        next.customActors = [...(next.customActors || []), cleanActor].slice(0, 6);
      }
      changed = true;
    }

    if (apiParam !== null || keyParam !== null || actorParam !== null) {
      url.searchParams.delete('api');
      url.searchParams.delete('key');
      url.searchParams.delete('actor');
      const cleaned = url.pathname + (url.search ? url.search : '') + url.hash;
      window.history.replaceState({}, '', cleaned);
    }

    return { config: next, changed };
  } catch {
    return { config, changed: false };
  }
}

export function buildFamilyShareUrl(config, targetActor = '媽媽') {
  const base = `${window.location.origin}${window.location.pathname}`;
  const params = new URLSearchParams();
  if (config.apiUrl) params.set('api', config.apiUrl.trim());
  if (config.accessKey) params.set('key', config.accessKey.trim());
  if (targetActor && targetActor.trim()) params.set('actor', targetActor.trim());
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

async function fetchWithTimeout(url, options = {}) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
  try {
    const response = await fetch(url, {
      ...options,
      redirect: 'follow',
      signal: controller ? controller.signal : undefined
    });
    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('伺服器回傳非 JSON 內容，請確認 Apps Script 部署權限設為「所有人（Anyone）」。');
    }
    return data;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('連線逾時，請稍後重試。');
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchRemoteSnapshot(config) {
  if (!isValidAppsScriptUrl(config.apiUrl)) {
    return { ok: false, code: 'NO_CONFIG', error: '尚未設定 Google Apps Script 網址。' };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, code: 'OFFLINE', error: '目前處於離線狀態。' };
  }

  const endpoint = new URL(config.apiUrl.trim());
  if (config.accessKey) {
    endpoint.searchParams.set('key', config.accessKey.trim());
  }
  endpoint.searchParams.set('_t', String(Date.now()));

  try {
    const data = await fetchWithTimeout(endpoint.toString(), { method: 'GET' });
    if (!data || data.ok === false) {
      return {
        ok: false,
        code: (data && data.code) || 'API_ERROR',
        error: (data && data.error) || '讀取雲端資料失敗。'
      };
    }
    return {
      ok: true,
      items: Array.isArray(data.items) ? data.items.map((x) => sanitizeItem(x)).filter(Boolean) : [],
      logs: Array.isArray(data.logs) ? data.logs.map((x) => sanitizeLog(x)).filter(Boolean) : [],
      serverTime: data.serverTime || new Date().toISOString()
    };
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: err && err.message ? err.message : '無法連線至 Google Sheets 後端。'
    };
  }
}

export async function sendRemoteMutation(config, payload) {
  if (!isValidAppsScriptUrl(config.apiUrl)) {
    return { ok: false, code: 'NO_CONFIG', error: '尚未設定 Google Apps Script 網址。' };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, code: 'OFFLINE', error: '目前離線，操作已暫存於本機。' };
  }

  const body = {
    ...payload,
    key: config.accessKey ? config.accessKey.trim() : ''
  };

  try {
    // 使用 text/plain;charset=utf-8 避免瀏覽器對 Google Apps Script 送出 CORS OPTIONS preflight
    const data = await fetchWithTimeout(config.apiUrl.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    });

    if (!data || data.ok === false) {
      return {
        ok: false,
        code: (data && data.code) || 'API_ERROR',
        error: (data && data.error) || '寫入雲端失敗。'
      };
    }

    return {
      ok: true,
      items: Array.isArray(data.items) ? data.items.map((x) => sanitizeItem(x)).filter(Boolean) : null,
      logs: Array.isArray(data.logs) ? data.logs.map((x) => sanitizeLog(x)).filter(Boolean) : null,
      serverTime: data.serverTime || new Date().toISOString()
    };
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: err && err.message ? err.message : '網路連線失敗，操作已保留待重試。'
    };
  }
}

/* ==================== Offline Pending Queue ==================== */

export class SyncQueueManager {
  constructor() {
    this.queue = loadQueue();
    this.isFlushing = false;
  }

  getCount() {
    return this.queue.length;
  }

  getAll() {
    return this.queue;
  }

  enqueue(action, payload, summary = '') {
    // 若佇列尾端是同品項、同操作者的 adjust，合併 delta 減少請求次數
    if (action === 'adjust' && this.queue.length > 0) {
      const last = this.queue[this.queue.length - 1];
      if (
        last.action === 'adjust' &&
        last.payload.id === payload.id &&
        last.payload.actor === payload.actor
      ) {
        const mergedDelta = roundQty(Number(last.payload.delta) + Number(payload.delta));
        if (mergedDelta === 0) {
          this.queue.pop();
        } else {
          last.payload.delta = mergedDelta;
          last.summary = `${summary.split(' ')[0]} ${mergedDelta > 0 ? '+' : ''}${mergedDelta}`;
        }
        saveQueue(this.queue);
        return;
      }
    }

    this.queue.push({
      opId: generateId('op'),
      action,
      payload: { action, ...payload },
      summary,
      createdAt: new Date().toISOString()
    });
    saveQueue(this.queue);
  }

  clear() {
    this.queue = [];
    saveQueue(this.queue);
  }

  async flush(config, callbacks = {}) {
    if (this.isFlushing) return { ok: true, skipped: true };
    if (!isValidAppsScriptUrl(config.apiUrl)) return { ok: false, code: 'NO_CONFIG' };
    if (this.queue.length === 0) return { ok: true, flushed: 0 };

    this.isFlushing = true;
    let flushedCount = 0;
    let latestSnapshot = null;

    try {
      while (this.queue.length > 0) {
        const head = this.queue[0];
        const res = await sendRemoteMutation(config, head.payload);

        if (!res.ok) {
          // 單純找不到要刪除或已不存在的項目不應卡死整個佇列
          if (res.code === 'NOT_FOUND' && (head.action === 'delete' || head.action === 'adjust')) {
            this.queue.shift();
            saveQueue(this.queue);
            continue;
          }
          if (callbacks.onError) callbacks.onError(res);
          return { ok: false, code: res.code, error: res.error, flushed: flushedCount };
        }

        this.queue.shift();
        saveQueue(this.queue);
        flushedCount += 1;
        latestSnapshot = res;
      }

      if (latestSnapshot && callbacks.onSnapshot) {
        callbacks.onSnapshot(latestSnapshot);
      }
      return { ok: true, flushed: flushedCount, snapshot: latestSnapshot };
    } finally {
      this.isFlushing = false;
    }
  }
}
