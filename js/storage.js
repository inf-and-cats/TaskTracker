/*!
 * TaskTracker — слой хранения.
 * localStorage + Telegram CloudStorage (чанками, побеждает более свежая копия).
 */
(function (global) {
  'use strict';

  var APP_ID = 'tasktracker';
  var SCHEMA_VERSION = 1;

  var LOCAL_KEY = 'tasktracker.v1.payload';
  var CLOUD_META_KEY = 'tasktracker_v1_meta';
  var CLOUD_CHUNK_PREFIX = 'tasktracker_v1_c';

  var CHUNK_SIZE = 2000;   // символов в чанке (лимит CloudStorage — 4096)
  var MAX_CHUNKS = 10;     // CloudStorage.getItems принимает до 10 ключей
  var CLOUD_TIMEOUT = 6000;
  var WRITE_DEBOUNCE = 700;

  var URGENCIES = ['urgent', 'wait', 'someday'];
  var MAX_TITLE = 120;
  var MAX_NOTE = 240;
  var MAX_CATEGORY = 24;
  var FALLBACK_CATEGORY = 'Без категории';

  var statusListeners = [];
  var currentStatus = 'local';
  var pendingPayload = null;
  var flushTimer = null;
  var flushing = false;
  var uidCounter = 0;

  /* ---------------- Утилиты ---------------- */

  function uid() {
    try {
      if (global.crypto && typeof global.crypto.randomUUID === 'function') {
        return global.crypto.randomUUID();
      }
    } catch (e) { /* ignore */ }
    uidCounter += 1;
    return 't' + Date.now().toString(36) + uidCounter.toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function clampText(value, max) {
    return String(value == null ? '' : value).trim().slice(0, max);
  }

  function telegram() {
    try {
      return global.Telegram && global.Telegram.WebApp ? global.Telegram.WebApp : null;
    } catch (e) {
      return null;
    }
  }

  function cloudApi() {
    var app = telegram();
    return app && app.CloudStorage ? app.CloudStorage : null;
  }

  function isCloudEnabled() {
    var app = telegram();
    return !!(app && app.CloudStorage && typeof app.initData === 'string' && app.initData.length > 0);
  }

  function setStatus(next) {
    currentStatus = next;
    for (var i = 0; i < statusListeners.length; i += 1) {
      try {
        statusListeners[i](next);
      } catch (e) {
        console.error('[TaskStorage] status listener error', e);
      }
    }
  }

  function onStatus(fn) {
    if (typeof fn !== 'function') return function () {};
    statusListeners.push(fn);
    return function () {
      var index = statusListeners.indexOf(fn);
      if (index >= 0) statusListeners.splice(index, 1);
    };
  }

  function normalizeTask(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var title = clampText(raw.title, MAX_TITLE);
    if (!title) return null;

    var urgency = URGENCIES.indexOf(raw.urgency) >= 0 ? raw.urgency : 'wait';
    var createdAt = Number(raw.createdAt);
    var doneAt = Number(raw.doneAt);
    var done = raw.done === true;

    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
      title: title,
      note: clampText(raw.note, MAX_NOTE),
      urgency: urgency,
      category: clampText(raw.category, MAX_CATEGORY) || FALLBACK_CATEGORY,
      done: done,
      createdAt: isFinite(createdAt) && createdAt > 0 ? createdAt : Date.now(),
      doneAt: done && isFinite(doneAt) && doneAt > 0 ? doneAt : null
    };
  }

  function normalizeTasks(list) {
    if (!Array.isArray(list)) return [];
    var seen = {};
    var result = [];
    for (var i = 0; i < list.length; i += 1) {
      var task = normalizeTask(list[i]);
      if (!task) continue;
      if (seen[task.id]) task.id = uid();
      seen[task.id] = true;
      result.push(task);
    }
    return result;
  }

  function payloadFromTasks(tasks, updatedAt) {
    return {
      app: APP_ID,
      version: SCHEMA_VERSION,
      updatedAt: Number(updatedAt) || Date.now(),
      tasks: normalizeTasks(tasks)
    };
  }

  /* ---------------- localStorage ---------------- */

  function readLocal() {
    try {
      var raw = global.localStorage.getItem(LOCAL_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      return {
        updatedAt: Number(parsed.updatedAt) || 0,
        tasks: normalizeTasks(parsed.tasks)
      };
    } catch (e) {
      console.warn('[TaskStorage] Не удалось прочитать localStorage', e);
      return null;
    }
  }

  function writeLocal(payload) {
    try {
      global.localStorage.setItem(LOCAL_KEY, JSON.stringify(payload));
      return true;
    } catch (e) {
      console.warn('[TaskStorage] Не удалось записать localStorage', e);
      return false;
    }
  }

  /* ---------------- Telegram CloudStorage ---------------- */

  function withTimeout(promise, ms, label) {
    return new Promise(function (resolve, reject) {
      var timer = global.setTimeout(function () {
        reject(new Error('Таймаут операции: ' + label));
      }, ms);
      promise.then(
        function (value) {
          global.clearTimeout(timer);
          resolve(value);
        },
        function (error) {
          global.clearTimeout(timer);
          reject(error);
        }
      );
    });
  }

  function cloudGet(key) {
    return new Promise(function (resolve, reject) {
      var api = cloudApi();
      if (!api) {
        reject(new Error('CloudStorage недоступен'));
        return;
      }
      try {
        api.getItem(key, function (error, value) {
          if (error) {
            reject(new Error(String(error)));
          } else {
            resolve(typeof value === 'string' && value !== '' ? value : null);
          }
        });
      } catch (e) {
        reject(e);
      }
    });
  }

  function cloudSet(key, value) {
    return new Promise(function (resolve, reject) {
      var api = cloudApi();
      if (!api) {
        reject(new Error('CloudStorage недоступен'));
        return;
      }
      try {
        api.setItem(key, value, function (error) {
          if (error) {
            reject(new Error(String(error)));
          } else {
            resolve(true);
          }
        });
      } catch (e) {
        reject(e);
      }
    });
  }

  function cloudGetMany(keys) {
    return new Promise(function (resolve, reject) {
      var api = cloudApi();
      if (!api) {
        reject(new Error('CloudStorage недоступен'));
        return;
      }
      if (typeof api.getItems !== 'function') {
        Promise.all(keys.map(function (key) {
          return cloudGet(key).then(function (value) { return [key, value]; });
        })).then(function (pairs) {
          var map = {};
          pairs.forEach(function (pair) { map[pair[0]] = pair[1]; });
          resolve(map);
        }).catch(reject);
        return;
      }
      try {
        api.getItems(keys, function (error, values) {
          if (error) {
            reject(new Error(String(error)));
          } else {
            resolve(values || {});
          }
        });
      } catch (e) {
        reject(e);
      }
    });
  }

  function splitIntoChunks(text) {
    // Array.from режет по code points и не ломает суррогатные пары
    var chars = Array.from(text);
    var chunks = [];
    for (var i = 0; i < chars.length; i += CHUNK_SIZE) {
      chunks.push(chars.slice(i, i + CHUNK_SIZE).join(''));
    }
    return chunks;
  }

  function readCloud() {
    return withTimeout(cloudGet(CLOUD_META_KEY), CLOUD_TIMEOUT, 'cloud-meta').then(function (metaRaw) {
      if (!metaRaw) return null;

      var meta;
      try {
        meta = JSON.parse(metaRaw);
      } catch (e) {
        throw new Error('Повреждённые метаданные облака');
      }

      var count = Math.max(0, Math.min(Number(meta && meta.count) || 0, MAX_CHUNKS));
      if (!count) return null;

      var keys = [];
      for (var i = 0; i < count; i += 1) keys.push(CLOUD_CHUNK_PREFIX + i);

      return withTimeout(cloudGetMany(keys), CLOUD_TIMEOUT, 'cloud-chunks').then(function (values) {
        var json = '';
        for (var j = 0; j < keys.length; j += 1) {
          var chunk = values[keys[j]];
          if (typeof chunk !== 'string') {
            throw new Error('Не удалось прочитать часть данных из облака');
          }
          json += chunk;
        }
        var parsed = JSON.parse(json);
        return {
          updatedAt: Number(parsed.updatedAt) || 0,
          tasks: normalizeTasks(parsed.tasks)
        };
      });
    });
  }

  function writeCloud(payload) {
    var json = JSON.stringify({
      app: APP_ID,
      version: SCHEMA_VERSION,
      updatedAt: payload.updatedAt,
      tasks: payload.tasks
    });
    var chunks = splitIntoChunks(json);
    if (!chunks.length) chunks.push('{}');
    if (chunks.length > MAX_CHUNKS) {
      return Promise.reject(new Error('Слишком много задач для облака Telegram'));
    }

    var chain = Promise.resolve();
    chunks.forEach(function (chunk, index) {
      chain = chain.then(function () {
        return cloudSet(CLOUD_CHUNK_PREFIX + index, chunk);
      });
    });

    return chain.then(function () {
      return cloudSet(CLOUD_META_KEY, JSON.stringify({
        count: chunks.length,
        version: SCHEMA_VERSION,
        updatedAt: payload.updatedAt
      }));
    });
  }

  function flushNow() {
    if (!isCloudEnabled()) {
      setStatus('local');
      return Promise.resolve(false);
    }
    if (flushing) return Promise.resolve(false);
    flushing = true;

    var run = function () {
      if (!pendingPayload) return Promise.resolve(true);
      var payload = pendingPayload;
      pendingPayload = null;
      return withTimeout(writeCloud(payload), CLOUD_TIMEOUT, 'cloud-write').then(function () {
        setStatus('synced');
        return run();
      });
    };

    return run().catch(function (error) {
      console.warn('[TaskStorage] Ошибка записи в CloudStorage', error);
      setStatus('error');
      return false;
    }).then(function (result) {
      flushing = false;
      return result;
    });
  }

  function scheduleFlush() {
    if (!isCloudEnabled()) {
      setStatus('local');
      return;
    }
    if (flushTimer) global.clearTimeout(flushTimer);
    flushTimer = global.setTimeout(function () {
      flushTimer = null;
      flushNow();
    }, WRITE_DEBOUNCE);
  }

  function saveTasks(tasks) {
    var payload = payloadFromTasks(tasks, Date.now());
    writeLocal(payload);
    if (isCloudEnabled()) {
      pendingPayload = payload;
      setStatus('pending');
      scheduleFlush();
    } else {
      setStatus('local');
    }
    return payload;
  }

  function syncCloud(localPayload) {
    if (!isCloudEnabled()) {
      setStatus('local');
      return Promise.resolve({ tasks: null, source: 'local' });
    }

    setStatus('pending');

    return readCloud().then(function (remote) {
      var localTs = localPayload ? Number(localPayload.updatedAt) || 0 : 0;
      var remoteTs = remote ? Number(remote.updatedAt) || 0 : 0;

      if (remote && remoteTs > localTs) {
        var adopted = payloadFromTasks(remote.tasks, remoteTs);
        writeLocal(adopted);
        setStatus('synced');
        return { tasks: adopted.tasks, source: 'cloud' };
      }

      if (localPayload && localTs > 0 && localTs > remoteTs) {
        pendingPayload = payloadFromTasks(localPayload.tasks, localTs);
        scheduleFlush();
        return { tasks: null, source: 'local-pushed' };
      }

      setStatus('synced');
      return { tasks: null, source: remote ? 'equal' : 'empty' };
    }).catch(function (error) {
      console.warn('[TaskStorage] Синхронизация с облаком не удалась', error);
      setStatus('error');
      return { tasks: null, source: 'local', error: error };
    });
  }

  /* ---------------- Экспорт / импорт ---------------- */

  function serialize(tasks) {
    return JSON.stringify({
      app: APP_ID,
      version: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      tasks: normalizeTasks(tasks)
    }, null, 2);
  }

  function parseImport(text) {
    var data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new Error('Файл не является корректным JSON');
    }

    var list = null;
    if (Array.isArray(data)) {
      list = data;
    } else if (data && Array.isArray(data.tasks)) {
      list = data.tasks;
    }
    if (!list) {
      throw new Error('В JSON не найден список задач');
    }

    var tasks = normalizeTasks(list);
    if (!tasks.length) {
      throw new Error('В файле нет ни одной задачи');
    }
    return tasks;
  }

  function copyText(text) {
    var nav = global.navigator;
    if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
      return nav.clipboard.writeText(text).then(function () {
        return true;
      }).catch(function () {
        return legacyCopy(text);
      });
    }
    return Promise.resolve(legacyCopy(text));
  }

  function legacyCopy(text) {
    try {
      var area = global.document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '0';
      area.style.left = '0';
      area.style.opacity = '0';
      global.document.body.appendChild(area);
      area.focus();
      area.select();
      var ok = global.document.execCommand('copy');
      area.remove();
      return !!ok;
    } catch (e) {
      return false;
    }
  }

  function downloadText(filename, text) {
    try {
      var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var link = global.document.createElement('a');
      link.href = url;
      link.download = filename;
      link.rel = 'noopener';
      global.document.body.appendChild(link);
      link.click();
      link.remove();
      global.setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 1500);
      return true;
    } catch (e) {
      console.warn('[TaskStorage] Не удалось скачать файл', e);
      return false;
    }
  }

  /* ---------------- Жизненный цикл ---------------- */

  function attachLifecycle() {
    if (!global.document || !global.document.addEventListener) return;
    var flushOnHide = function () {
      if (!pendingPayload) return;
      if (flushTimer) {
        global.clearTimeout(flushTimer);
        flushTimer = null;
      }
      flushNow();
    };
    global.document.addEventListener('visibilitychange', function () {
      if (global.document.visibilityState === 'hidden') flushOnHide();
    });
    global.addEventListener('pagehide', flushOnHide);
  }

  attachLifecycle();

  /* ---------------- Публичный API ---------------- */

  global.TaskStorage = {
    LOCAL_KEY: LOCAL_KEY,
    uid: uid,
    isCloudEnabled: isCloudEnabled,
    getStatus: function () { return currentStatus; },
    onStatus: onStatus,
    readLocal: readLocal,
    saveTasks: saveTasks,
    syncCloud: syncCloud,
    flush: flushNow,
    serialize: serialize,
    parseImport: parseImport,
    copyText: copyText,
    downloadText: downloadText,
    normalizeTasks: normalizeTasks
  };
})(window);
