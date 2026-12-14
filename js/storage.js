/*!
 * TaskTracker — слой хранения.
 * День вместо времени, ссылки задач и раздел «Полезные ссылки».
 * localStorage + Telegram CloudStorage (v2, с миграцией из v1).
 */
(function (global) {
  'use strict';

  var APP_ID = 'tasktracker';
  var SCHEMA_VERSION = 3;

  var LOCAL_KEY = 'tasktracker.v2.payload';
  var LEGACY_LOCAL_KEY = 'tasktracker.v1.payload';
  var CLOUD_META_KEY = 'tasktracker_v2_meta';
  var CLOUD_CHUNK_PREFIX = 'tasktracker_v2_c';
  var LEGACY_CLOUD_META_KEY = 'tasktracker_v1_meta';
  var LEGACY_CLOUD_CHUNK_PREFIX = 'tasktracker_v1_c';

  var CHUNK_SIZE = 2000;
  var MAX_CHUNKS = 10;
  var CLOUD_TIMEOUT = 6000;
  var WRITE_DEBOUNCE = 700;

  var MAX_TITLE = 120;
  var MAX_DESCRIPTION = 2000;
  var MAX_CATEGORY = 24;
  var MAX_URL = 500;
  var MAX_TASK_LINKS = 10;
  var MAX_LINK_TITLE = 80;
  var MAX_LINK_DESCRIPTION = 300;
  var MAX_USEFUL_LINKS = 200;
  var FALLBACK_CATEGORY = 'Без категории';
  var REPEAT_TYPES = ['daily', 'weekdays', 'weekly', 'monthly', 'yearly'];

  var statusListeners = [];
  var currentStatus = 'local';
  var pendingPayload = null;
  var flushTimer = null;
  var flushing = false;
  var uidCounter = 0;

  /* ---------------- Утилиты ---------------- */

  function uid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    if (global.crypto && typeof global.crypto.getRandomValues === 'function') {
      var bytes = new Uint8Array(16);
      global.crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      var hex = '';
      for (var i = 0; i < bytes.length; i += 1) {
        hex += (bytes[i] + 0x100).toString(16).slice(1);
        if (i === 3 || i === 5 || i === 7 || i === 9) hex += '-';
      }
      return hex;
    }
    uidCounter += 1;
    return 'id-' + Date.now().toString(36) + '-' + uidCounter.toString(36) +
      '-' + Math.random().toString(36).slice(2, 8);
  }

  function clampText(value, max) {
    if (value == null) return '';
    var text = String(value).replace(/\r\n?/g, '\n').trim();
    if (!text) return '';
    return text.slice(0, max);
  }

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function dateKey(value) {
    var date = value instanceof Date ? value : new Date(value);
    if (!isFinite(date.getTime())) return '';
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function parseDateKey(key) {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
    var parts = key.split('-');
    var year = Number(parts[0]);
    var month = Number(parts[1]) - 1;
    var day = Number(parts[2]);
    var date = new Date(year, month, day);
    if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) {
      return null;
    }
    return date;
  }

  function todayKey() {
    return dateKey(new Date());
  }

  function addDaysToKey(key, days) {
    var date = parseDateKey(key) || new Date();
    date.setDate(date.getDate() + Number(days || 0));
    return dateKey(date);
  }

  function normalizeUrl(value) {
    var url = clampText(value, MAX_URL);
    if (!url) return '';
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = 'https://' + url;
    try {
      var parsed = new global.URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      if (!parsed.hostname) return '';
      if (parsed.hostname.indexOf('.') < 0 && parsed.hostname !== 'localhost') return '';
      return parsed.href;
    } catch (error) {
      return /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url) ? url : '';
    }
  }

  /* ---------------- Нормализация ---------------- */

  /* ISO-день недели: Пн = 1 … Вс = 7. */
  function isoWeekday(key) {
    var date = parseDateKey(key);
    if (!date) return 1;
    return ((date.getDay() + 6) % 7) + 1;
  }

  function normalizeRepeatDays(list) {
    if (!Array.isArray(list)) return [];
    var seen = Object.create(null);
    var days = [];
    for (var i = 0; i < list.length; i += 1) {
      var day = Number(list[i]);
      if (!isFinite(day) || Math.floor(day) !== day || day < 1 || day > 7) continue;
      if (seen[day]) continue;
      seen[day] = true;
      days.push(day);
    }
    return days.sort(function (a, b) { return a - b; });
  }

  /* Правило повтора: null либо { type, days, anchor }.
     Для weekly пустые days заменяются днём недели якоря. */
  function normalizeRepeat(raw, dueDate) {
    if (raw == null) return null;
    var source = typeof raw === 'string' ? { type: raw } : raw;
    if (!source || typeof source !== 'object') return null;
    var type = typeof source.type === 'string' ? source.type : '';
    if (REPEAT_TYPES.indexOf(type) < 0) return null;
    var anchor = typeof source.anchor === 'string' && parseDateKey(source.anchor) ? source.anchor : '';
    if (!anchor) anchor = dueDate || todayKey();
    var days = type === 'weekly' ? normalizeRepeatDays(source.days) : [];
    if (type === 'weekly' && !days.length) days = [isoWeekday(anchor)];
    return {
      type: type,
      days: days,
      anchor: anchor
    };
  }

  function normalizeTaskLinks(list) {
    if (!Array.isArray(list)) return [];
    var seen = Object.create(null);
    var links = [];
    for (var i = 0; i < list.length; i += 1) {
      var raw = list[i];
      var value = typeof raw === 'string' ? raw : (raw && (raw.url || raw.link));
      var url = normalizeUrl(value);
      if (!url || seen[url]) continue;
      seen[url] = true;
      links.push(url);
      if (links.length >= MAX_TASK_LINKS) break;
    }
    return links;
  }

  function normalizeUsefulLinks(list) {
    if (!Array.isArray(list)) return [];
    var seen = Object.create(null);
    var links = [];
    for (var i = 0; i < list.length; i += 1) {
      var raw = list[i];
      if (!raw || typeof raw !== 'object') continue;
      var title = clampText(raw.title || raw.name, MAX_LINK_TITLE);
      var url = normalizeUrl(raw.url || raw.link);
      if (!title || !url) continue;
      var id = typeof raw.id === 'string' && raw.id ? raw.id : uid();
      while (seen[id]) id = uid();
      seen[id] = true;
      links.push({
        id: id,
        title: title,
        description: clampText(raw.description != null ? raw.description : raw.note, MAX_LINK_DESCRIPTION),
        url: url
      });
      if (links.length >= MAX_USEFUL_LINKS) break;
    }
    return links;
  }

  function normalizeTask(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var title = clampText(raw.title, MAX_TITLE);
    if (!title) return null;

    var now = Date.now();
    var createdAt = Number(raw.createdAt);
    if (!isFinite(createdAt) || createdAt <= 0) createdAt = now;

    var dueDate = typeof raw.dueDate === 'string' && parseDateKey(raw.dueDate) ? raw.dueDate : '';
    if (!dueDate) {
      var today = todayKey();
      if (raw.urgency === 'urgent') dueDate = today;
      else if (raw.urgency === 'wait') dueDate = addDaysToKey(today, 1);
      else if (raw.urgency === 'someday') dueDate = addDaysToKey(today, 7);
      else dueDate = dateKey(createdAt) || today;
    }

    var order = Number(raw.order);
    var done = !!raw.done;
    var doneAt = Number(raw.doneAt);
    if (!done) doneAt = null;
    else if (!isFinite(doneAt) || doneAt <= 0) doneAt = createdAt;

    var id = typeof raw.id === 'string' && raw.id ? raw.id : uid();
    var repeat = normalizeRepeat(raw.repeat, dueDate);
    /* seriesId имеет смысл только у регулярных задач: у первого экземпляра
       серии он совпадает с id, у последующих копий — общий. */
    var seriesId = null;
    if (repeat) {
      seriesId = typeof raw.seriesId === 'string' && raw.seriesId ? raw.seriesId : id;
    }

    return {
      id: id,
      title: title,
      description: clampText(raw.description != null ? raw.description : raw.note, MAX_DESCRIPTION),
      category: clampText(raw.category, MAX_CATEGORY) || FALLBACK_CATEGORY,
      dueDate: dueDate,
      links: normalizeTaskLinks(raw.links),
      order: isFinite(order) ? order : null,
      done: done,
      createdAt: createdAt,
      doneAt: doneAt,
      repeat: repeat,
      seriesId: seriesId
    };
  }

  function compareOrder(a, b) {
    var aOrder = typeof a.order === 'number' && isFinite(a.order) ? a.order : Infinity;
    var bOrder = typeof b.order === 'number' && isFinite(b.order) ? b.order : Infinity;
    if (aOrder !== bOrder) return aOrder - bOrder;
    if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
    return String(a.id) < String(b.id) ? -1 : 1;
  }

  function normalizeOrdering(tasks) {
    var groups = Object.create(null);
    tasks.forEach(function (task) {
      var key = task.dueDate;
      if (!groups[key]) groups[key] = [];
      groups[key].push(task);
    });
    Object.keys(groups).forEach(function (key) {
      var group = groups[key].slice().sort(compareOrder);
      group.forEach(function (task, index) {
        task.order = index;
      });
    });
    return tasks;
  }

  function normalizeTasks(list) {
    if (!Array.isArray(list)) return [];
    var seen = Object.create(null);
    var tasks = [];
    list.forEach(function (raw) {
      var task = normalizeTask(raw);
      if (!task) return;
      while (seen[task.id]) task.id = uid();
      seen[task.id] = true;
      tasks.push(task);
    });
    return normalizeOrdering(tasks);
  }

  function payloadFromData(tasks, links, updatedAt) {
    return {
      app: APP_ID,
      version: SCHEMA_VERSION,
      updatedAt: Number(updatedAt) || Date.now(),
      tasks: normalizeTasks(tasks),
      links: normalizeUsefulLinks(links)
    };
  }

  /* ---------------- localStorage ---------------- */

  function readPayload(key) {
    try {
      var raw = global.localStorage.getItem(key);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      return {
        updatedAt: Number(parsed.updatedAt) || 0,
        tasks: normalizeTasks(parsed.tasks),
        links: normalizeUsefulLinks(parsed.links)
      };
    } catch (error) {
      return null;
    }
  }

  function readLocal() {
    var current = readPayload(LOCAL_KEY);
    if (current) return current;
    return readPayload(LEGACY_LOCAL_KEY);
  }

  /* ---------------- Telegram CloudStorage ---------------- */

  function initCloud() {
    var tg = global.Telegram && global.Telegram.WebApp;
    var cloud = tg && tg.CloudStorage;
    if (!cloud || typeof cloud.getItem !== 'function' ||
        typeof cloud.getItems !== 'function' ||
        typeof cloud.setItem !== 'function') {
      return null;
    }
    return cloud;
  }

  /* CloudStorage существует и вне Telegram, поэтому синхронизацию включаем
     только когда клиент передал подписанный initData. */
  function cloudAvailable() {
    var tg = global.Telegram && global.Telegram.WebApp;
    if (!tg || typeof tg.initData !== 'string' || !tg.initData) return false;
    return !!initCloud();
  }

  function isCloudEnabled() {
    return cloudAvailable();
  }

  function cloudGet(key) {
    var cloud = initCloud();
    if (!cloud) return Promise.reject(new Error('Telegram CloudStorage недоступен'));
    return new Promise(function (resolve, reject) {
      cloud.getItem(key, function (error, value) {
        if (error) reject(new Error(String(error)));
        else resolve(typeof value === 'string' ? value : '');
      });
    });
  }

  function cloudGetMany(keys) {
    var cloud = initCloud();
    if (!cloud) return Promise.reject(new Error('Telegram CloudStorage недоступен'));
    return new Promise(function (resolve, reject) {
      cloud.getItems(keys, function (error, values) {
        if (error) reject(new Error(String(error)));
        else resolve(values && typeof values === 'object' ? values : {});
      });
    });
  }

  function cloudSet(key, value) {
    var cloud = initCloud();
    if (!cloud) return Promise.reject(new Error('Telegram CloudStorage недоступен'));
    return new Promise(function (resolve, reject) {
      cloud.setItem(key, value, function (error, success) {
        if (error || success === false) reject(new Error(String(error || 'Не удалось записать в облако')));
        else resolve(true);
      });
    });
  }

  function withTimeout(promise, ms, label) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        reject(new Error('Таймаут: ' + label));
      }, ms);
      promise.then(function (value) {
        clearTimeout(timer);
        resolve(value);
      }, function (error) {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  function readCloudSource(metaKey, chunkPrefix) {
    return withTimeout(cloudGet(metaKey), CLOUD_TIMEOUT, 'облако').then(function (metaRaw) {
      if (!metaRaw) return null;
      var meta;
      try {
        meta = JSON.parse(metaRaw);
      } catch (error) {
        throw new Error('Повреждённые метаданные облака');
      }
      var count = Math.min(Math.max(Number(meta && meta.count) || 0, 0), MAX_CHUNKS);
      if (!count) return null;
      var keys = [];
      for (var i = 0; i < count; i += 1) keys.push(chunkPrefix + i);
      return withTimeout(cloudGetMany(keys), CLOUD_TIMEOUT, 'облако').then(function (values) {
        var json = '';
        for (var j = 0; j < keys.length; j += 1) {
          var chunk = values[keys[j]];
          if (typeof chunk !== 'string') throw new Error('Не хватает части данных в облаке');
          json += chunk;
        }
        var parsed = JSON.parse(json);
        return {
          updatedAt: Number(parsed.updatedAt) || 0,
          tasks: normalizeTasks(parsed.tasks),
          links: normalizeUsefulLinks(parsed.links)
        };
      });
    });
  }

  function readCloud() {
    return readCloudSource(CLOUD_META_KEY, CLOUD_CHUNK_PREFIX).then(function (current) {
      if (current) return current;
      return readCloudSource(LEGACY_CLOUD_META_KEY, LEGACY_CLOUD_CHUNK_PREFIX);
    });
  }

  /* Режем по code points, чтобы не разорвать суррогатную пару эмодзи,
     но длину части считаем в единицах строки: лимит CloudStorage задан
     для значения, а не для количества Unicode-символов. */
  function splitChunks(text) {
    var chars = Array.from(text);
    var chunks = [];
    var current = '';
    for (var i = 0; i < chars.length; i += 1) {
      var char = chars[i];
      if (current && current.length + char.length > CHUNK_SIZE) {
        chunks.push(current);
        current = '';
      }
      current += char;
    }
    if (current) chunks.push(current);
    if (!chunks.length) chunks.push('');
    return chunks;
  }

  function writeCloud(payload) {
    var json;
    try {
      json = JSON.stringify(payload);
    } catch (error) {
      return Promise.reject(error);
    }
    var chunks = splitChunks(json);
    if (chunks.length > MAX_CHUNKS) {
      return Promise.reject(new Error('Слишком много данных для облака'));
    }
    return withTimeout(cloudSet(CLOUD_META_KEY, ''), CLOUD_TIMEOUT, 'облако').then(function () {
      return Promise.all(chunks.map(function (chunk, index) {
        return cloudSet(CLOUD_CHUNK_PREFIX + index, chunk);
      }));
    }).then(function () {
      var meta = JSON.stringify({ version: SCHEMA_VERSION, count: chunks.length });
      return cloudSet(CLOUD_META_KEY, meta);
    });
  }

  /* ---------------- Статус и запись ---------------- */

  function setStatus(status) {
    currentStatus = status;
    statusListeners.forEach(function (listener) {
      try {
        listener(currentStatus);
      } catch (error) {
        /* слушатель не должен ломать сохранение */
      }
    });
  }

  function onStatus(listener) {
    if (typeof listener !== 'function') return function () {};
    statusListeners.push(listener);
    return function () {
      var index = statusListeners.indexOf(listener);
      if (index >= 0) statusListeners.splice(index, 1);
    };
  }

  function writeLocal(payload) {
    try {
      global.localStorage.setItem(LOCAL_KEY, JSON.stringify(payload));
      try {
        global.localStorage.removeItem(LEGACY_LOCAL_KEY);
      } catch (error) {
        /* старый ключ не критичен */
      }
      return true;
    } catch (error) {
      setStatus('error');
      return false;
    }
  }

  function scheduleFlush() {
    if (!pendingPayload || flushTimer) return;
    flushTimer = setTimeout(function () {
      flushTimer = null;
      flushNow();
    }, WRITE_DEBOUNCE);
  }

  function flushNow() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (!pendingPayload) return Promise.resolve();
    if (flushing) {
      setTimeout(flushNow, 300);
      return Promise.resolve();
    }
    var payload = pendingPayload;
    pendingPayload = null;
    flushing = true;
    setStatus('pending');
    return writeCloud(payload).then(function () {
      flushing = false;
      if (pendingPayload) {
        scheduleFlush();
        return;
      }
      setStatus('synced');
    }, function () {
      flushing = false;
      if (!pendingPayload) pendingPayload = payload;
      setStatus('error');
    });
  }

  function saveTasks(tasks, links) {
    var payload = payloadFromData(tasks, links, Date.now());
    writeLocal(payload);
    if (cloudAvailable()) {
      pendingPayload = payload;
      setStatus('pending');
      scheduleFlush();
    }
    return payload;
  }

  function syncCloud(localPayload) {
    if (!cloudAvailable()) {
      setStatus('local');
      return Promise.resolve(null);
    }
    setStatus('pending');
    return readCloud().then(function (remote) {
      var localTs = localPayload ? Number(localPayload.updatedAt) || 0 : 0;
      var remoteTs = remote ? Number(remote.updatedAt) || 0 : 0;
      /* При равных updatedAt приоритет у локальной копии: она уже открыта
         в интерфейсе, а push обновит облако без потери правок. */
      var localNewer = !!localPayload && localTs >= remoteTs;

      if (localPayload && (localNewer || !remote)) {
        pendingPayload = payloadFromData(localPayload.tasks, localPayload.links, localTs || Date.now());
        scheduleFlush();
        return { tasks: null, links: null, source: 'push' };
      }
      /* Если локальной копии нет, облачную принимаем даже с updatedAt = 0. */
      if (remote && (!localPayload || remoteTs > localTs)) {
        var adopted = payloadFromData(remote.tasks, remote.links, remoteTs);
        writeLocal(adopted);
        setStatus('synced');
        return { tasks: adopted.tasks, links: adopted.links, source: 'cloud' };
      }
      setStatus('synced');
      return { tasks: null, links: null, source: 'none' };
    }).catch(function () {
      setStatus('error');
      return null;
    });
  }

  /* ---------------- Экспорт / импорт ---------------- */

  function serialize(tasks, links) {
    return JSON.stringify({
      app: APP_ID,
      version: SCHEMA_VERSION,
      exportedAt: Date.now(),
      tasks: normalizeTasks(tasks),
      links: normalizeUsefulLinks(links)
    }, null, 2);
  }

  function parseImport(text) {
    var data = JSON.parse(text);
    var tasksRaw = null;
    var linksRaw = null;
    if (Array.isArray(data)) {
      tasksRaw = data;
    } else if (data && typeof data === 'object') {
      if (Array.isArray(data.tasks)) tasksRaw = data.tasks;
      if (Array.isArray(data.links)) linksRaw = data.links;
      if (!tasksRaw && !linksRaw && Array.isArray(data.usefulLinks)) linksRaw = data.usefulLinks;
    }
    var tasks = normalizeTasks(tasksRaw);
    var links = normalizeUsefulLinks(linksRaw);
    if (!tasks.length && !links.length) throw new Error('В файле нет задач или ссылок');
    return { tasks: tasks, links: links };
  }

  function copyText(text) {
    if (global.navigator.clipboard && typeof global.navigator.clipboard.writeText === 'function') {
      return global.navigator.clipboard.writeText(text).catch(function () {
        return fallbackCopy(text);
      });
    }
    return fallbackCopy(text);
  }

  function fallbackCopy(text) {
    return new Promise(function (resolve, reject) {
      var textarea = global.document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      global.document.body.appendChild(textarea);
      textarea.select();
      try {
        var ok = global.document.execCommand && global.document.execCommand('copy');
        global.document.body.removeChild(textarea);
        if (ok) resolve();
        else reject(new Error('Не удалось скопировать'));
      } catch (error) {
        global.document.body.removeChild(textarea);
        reject(error);
      }
    });
  }

  function download(filename, text) {
    try {
      var blob = new Blob([text], { type: 'application/json' });
      var url = global.URL.createObjectURL(blob);
      var link = global.document.createElement('a');
      link.href = url;
      link.download = filename;
      global.document.body.appendChild(link);
      link.click();
      global.document.body.removeChild(link);
      setTimeout(function () {
        global.URL.revokeObjectURL(url);
      }, 1000);
      return true;
    } catch (error) {
      return false;
    }
  }

  function onLifecycle() {
    global.addEventListener('pagehide', function () {
      if (!cloudAvailable() || !pendingPayload) return;
      var payload = pendingPayload;
      var chunks;
      try {
        chunks = splitChunks(JSON.stringify(payload));
      } catch (error) {
        return;
      }
      if (chunks.length > MAX_CHUNKS) return;
      var cloud = initCloud();
      if (!cloud) return;
      pendingPayload = null;
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      var failed = false;
      function onWrite(error, success) {
        if (failed) return;
        if (error || success === false) {
          failed = true;
          if (!pendingPayload) pendingPayload = payload;
          setStatus('error');
        }
      }
      try {
        cloud.setItem(CLOUD_META_KEY, '', onWrite);
        chunks.forEach(function (chunk, index) {
          cloud.setItem(CLOUD_CHUNK_PREFIX + index, chunk, onWrite);
        });
        cloud.setItem(CLOUD_META_KEY, JSON.stringify({ version: SCHEMA_VERSION, count: chunks.length }), onWrite);
      } catch (error) {
        /* закрываемся — показать ошибку уже нельзя, но очередь сохраняем */
        if (!pendingPayload) pendingPayload = payload;
        setStatus('error');
      }
    });
    global.addEventListener('pageshow', function (event) {
      if (!event.persisted || !cloudAvailable()) return;
      if (pendingPayload) scheduleFlush();
    });
    /* В Telegram WebView pagehide не гарантирован при сворачивании
       приложения, поэтому дозаписываем очередь при уходе в фон. */
    global.document.addEventListener('visibilitychange', function () {
      if (global.document.visibilityState !== 'hidden') return;
      if (!cloudAvailable() || !pendingPayload) return;
      flushNow();
    });
  }

  onLifecycle();

  global.TaskStorage = {
    MAX_TITLE: MAX_TITLE,
    MAX_DESCRIPTION: MAX_DESCRIPTION,
    MAX_CATEGORY: MAX_CATEGORY,
    MAX_URL: MAX_URL,
    MAX_TASK_LINKS: MAX_TASK_LINKS,
    MAX_LINK_TITLE: MAX_LINK_TITLE,
    MAX_LINK_DESCRIPTION: MAX_LINK_DESCRIPTION,
    FALLBACK_CATEGORY: FALLBACK_CATEGORY,
    dateKey: dateKey,
    parseDateKey: parseDateKey,
    todayKey: todayKey,
    addDaysToKey: addDaysToKey,
    normalizeUrl: normalizeUrl,
    readLocal: readLocal,
    saveTasks: saveTasks,
    syncCloud: syncCloud,
    isCloudEnabled: isCloudEnabled,
    onStatus: onStatus,
    serialize: serialize,
    parseImport: parseImport,
    copyText: copyText,
    download: download
  };
})(window);
