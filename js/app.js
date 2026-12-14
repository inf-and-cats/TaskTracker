/*!
 * TaskTracker — состояние и интерфейс.
 * День вместо срочности, расширенные карточки, календарь и полезные ссылки.
 */
(function (global) {
  'use strict';

  var STORAGE = global.TaskStorage;
  if (!STORAGE) return;

  var PRESET_CATEGORIES = ['Работа', 'Личное', 'Идеи'];
  var DEFAULT_CATEGORY = 'Работа';
  var FALLBACK_CATEGORY = STORAGE.FALLBACK_CATEGORY;
  var UNDO_TIMEOUT = 4000;
  var SEARCH_DEBOUNCE = 170;
  var ALL = '__all__';
  var CATEGORY_KEY = 'tasktracker.v2.category';
  var DONE_KEY = 'tasktracker.v2.doneCollapsed';
  var DATE_KEY = 'tasktracker.v2.dateFilter';
  var DATE_FILTERS = ['all', 'overdue', 'today', 'tomorrow', 'upcoming'];

  var MONTHS = [
    'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
  ];
  var MONTHS_SHORT = [
    'янв', 'фев', 'мар', 'апр', 'мая', 'июн',
    'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'
  ];
  var MONTHS_NOMINATIVE = [
    'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
    'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'
  ];
  var WEEKDAYS_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  var WEEKDAYS = [
    'понедельник', 'вторник', 'среда', 'четверг',
    'пятница', 'суббота', 'воскресенье'
  ];

  var ICONS = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 6.5"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 14 6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 10 6 6 6-6"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4l10-10a2.5 2.5 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7"/><path d="M6.5 7 7.4 19a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4L17.5 7"/><path d="M10 11v5"/><path d="M14 11v5"/></svg>',
    external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.1 1.1"/><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.1-1.1"/></svg>',
    repeat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3l3.5 3.5L17 10"/><path d="M3.5 12V9.5a3 3 0 0 1 3-3h14"/><path d="M7 21l-3.5-3.5L7 14"/><path d="M20.5 12v2.5a3 3 0 0 1-3 3h-14"/></svg>',
    today: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="16" rx="3"/><path d="M8 3v4"/><path d="M16 3v4"/><path d="M3.5 10h17"/><path d="M12 13v5"/><path d="m9.5 15.5 2.5 2.5 2.5-2.5"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m6 6 12 12"/><path d="m18 6-12 12"/></svg>'
  };

  var state = {
    tasks: [],
    links: [],
    view: 'tasks',
    category: ALL,
    dateFilter: 'all',
    selectedDate: '',
    query: '',
    doneCollapsed: false,
    editingTaskId: null,
    editingLinkId: null,
    editorLinks: [],
    editorRepeat: { type: 'none', days: [] },
    revision: 0,
    highlightId: '',
    pendingImport: null,
    calendarCursor: new Date(),
    expanded: Object.create(null),
    cloudEnabled: false
  };

  var dom = {};
  var telegram = null;
  var toastTimer = null;
  var toastAction = null;
  var queryTimer = null;
  var pendingFocus = null;
  var lastFocused = null;
  var schemeQuery = null;

  /* ---------------- Утилиты ---------------- */

  function uid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function plural(count, one, few, many) {
    var value = Math.abs(Number(count) || 0) % 100;
    var last = value % 10;
    if (value > 10 && value < 20) return many;
    if (last === 1) return one;
    if (last >= 2 && last <= 4) return few;
    return many;
  }

  function parseKey(key) {
    return STORAGE.parseDateKey(key);
  }

  function todayKey() {
    return STORAGE.todayKey();
  }

  function tomorrowKey() {
    return STORAGE.addDaysToKey(todayKey(), 1);
  }

  function isSameYear(key) {
    var date = parseKey(key);
    return !!date && date.getFullYear() === new Date().getFullYear();
  }

  function shortDate(key) {
    var date = parseKey(key);
    if (!date) return key;
    var label = date.getDate() + ' ' + MONTHS_SHORT[date.getMonth()];
    if (!isSameYear(key)) label += ' ' + date.getFullYear();
    return label;
  }

  function longDate(key) {
    var date = parseKey(key);
    if (!date) return key;
    var label = date.getDate() + ' ' + MONTHS[date.getMonth()];
    if (!isSameYear(key)) label += ' ' + date.getFullYear();
    label += ', ' + WEEKDAYS[(date.getDay() + 6) % 7];
    return label;
  }

  function dayBadge(task) {
    var key = task.dueDate;
    if (task.done) return shortDate(key);
    if (key === todayKey()) return 'Сегодня';
    if (key === tomorrowKey()) return 'Завтра';
    return shortDate(key);
  }

  function toneFor(task) {
    var today = todayKey();
    if (task.dueDate < today) return 'overdue';
    if (task.dueDate === today) return 'today';
    if (task.dueDate === tomorrowKey()) return 'tomorrow';
    return 'future';
  }

  /* Разница в календарных днях между двумя ключами дат (по UTC, без DST). */
  function dayDiff(fromKey, toKey) {
    var from = parseKey(fromKey);
    var to = parseKey(toKey);
    if (!from || !to) return 0;
    return Math.round((Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()) -
      Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) / 86400000);
  }

  function overdueDays(task) {
    if (task.done) return 0;
    var days = dayDiff(task.dueDate, todayKey());
    return days > 0 ? days : 0;
  }

  function overdueLabel(days) {
    return 'Просрочено на ' + days + ' ' + plural(days, 'день', 'дня', 'дней');
  }

  /* ISO-день недели: Пн = 1 … Вс = 7. */
  function isoWeekdayOf(key) {
    var date = parseKey(key);
    if (!date) return 1;
    return ((date.getDay() + 6) % 7) + 1;
  }

  function monthLength(year, month) {
    return new Date(year, month + 1, 0).getDate();
  }

  /* Следующий срок регулярной задачи: всегда строго после сегодняшнего дня,
     ритм считается от плановой даты (а для month/year — от якоря).
     Копия создаётся только после выполнения, поэтому просроченный экземпляр
     не плодит дублей. */
  function nextOccurrenceKey(repeat, dueDate) {
    if (!repeat) return '';
    var today = todayKey();
    var base = dueDate && dueDate > today ? dueDate : today;
    var baseDate = parseKey(base);
    if (!baseDate) return '';

    if (repeat.type === 'daily') return STORAGE.addDaysToKey(base, 1);

    if (repeat.type === 'weekdays') {
      var weekdayCursor = base;
      for (var i = 0; i < 7; i += 1) {
        weekdayCursor = STORAGE.addDaysToKey(weekdayCursor, 1);
        if (isoWeekdayOf(weekdayCursor) <= 5) return weekdayCursor;
      }
      return STORAGE.addDaysToKey(base, 1);
    }

    if (repeat.type === 'weekly') {
      var days = repeat.days && repeat.days.length
        ? repeat.days
        : [isoWeekdayOf(repeat.anchor || base)];
      var weekCursor = base;
      for (var j = 0; j < 8; j += 1) {
        weekCursor = STORAGE.addDaysToKey(weekCursor, 1);
        if (days.indexOf(isoWeekdayOf(weekCursor)) >= 0) return weekCursor;
      }
      return STORAGE.addDaysToKey(base, 7);
    }

    var anchorDate = parseKey(repeat.anchor) || baseDate;
    if (repeat.type === 'monthly') {
      /* Ближайшее число-якорь после base: если в текущем месяце оно ещё
         впереди — берём его, иначе переносим на следующий месяц.
         Для 31-го числа в коротких месяцах — последний день месяца. */
      var year = baseDate.getFullYear();
      var month = baseDate.getMonth();
      var day = Math.min(anchorDate.getDate(), monthLength(year, month));
      var monthly = STORAGE.dateKey(new Date(year, month, day));
      if (monthly > base) return monthly;
      month += 1;
      if (month > 11) {
        month = 0;
        year += 1;
      }
      day = Math.min(anchorDate.getDate(), monthLength(year, month));
      return STORAGE.dateKey(new Date(year, month, day));
    }

    if (repeat.type === 'yearly') {
      /* Ближайшая годовщина после base; 29 февраля в невисокосный год → 28-е. */
      var targetYear = baseDate.getFullYear();
      var targetMonth = anchorDate.getMonth();
      var targetDay = Math.min(anchorDate.getDate(), monthLength(targetYear, targetMonth));
      var yearly = STORAGE.dateKey(new Date(targetYear, targetMonth, targetDay));
      if (yearly > base) return yearly;
      targetYear += 1;
      targetDay = Math.min(anchorDate.getDate(), monthLength(targetYear, targetMonth));
      return STORAGE.dateKey(new Date(targetYear, targetMonth, targetDay));
    }

    return '';
  }

  function repeatLabel(repeat) {
    if (!repeat) return '';
    if (repeat.type === 'daily') return 'каждый день';
    if (repeat.type === 'weekdays') return 'по будням';
    if (repeat.type === 'monthly') return 'каждый месяц';
    if (repeat.type === 'yearly') return 'каждый год';
    if (repeat.type === 'weekly') {
      var days = repeat.days && repeat.days.length ? repeat.days : [];
      if (!days.length) return 'каждую неделю';
      if (days.length === 7) return 'каждый день';
      return 'по ' + days.map(function (day) {
        return WEEKDAYS_SHORT[day - 1];
      }).join(', ').toLowerCase();
    }
    return '';
  }

  function compareOrder(a, b) {
    var aOrder = typeof a.order === 'number' && isFinite(a.order) ? a.order : Infinity;
    var bOrder = typeof b.order === 'number' && isFinite(b.order) ? b.order : Infinity;
    if (aOrder !== bOrder) return aOrder - bOrder;
    if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
    return String(a.id) < String(b.id) ? -1 : 1;
  }

  function prettyUrl(value) {
    if (!value) return '';
    try {
      var parsed = new global.URL(value);
      var host = parsed.hostname.replace(/^www\./, '');
      var path = parsed.pathname === '/' ? '' : parsed.pathname;
      var text = host + path + (parsed.search || '');
      try {
        text = decodeURI(text);
      } catch (error) {
        /* оставляем как есть */
      }
      if (text.length > 64) text = text.slice(0, 61) + '…';
      return text;
    } catch (error) {
      return value;
    }
  }

  function findTask(id) {
    for (var i = 0; i < state.tasks.length; i += 1) {
      if (state.tasks[i].id === id) return state.tasks[i];
    }
    return null;
  }

  function findLink(id) {
    for (var i = 0; i < state.links.length; i += 1) {
      if (state.links[i].id === id) return state.links[i];
    }
    return null;
  }

  function nextOrder(dueDate, excludeId) {
    var max = -1;
    state.tasks.forEach(function (task) {
      if (task.done || task.dueDate !== dueDate || task.id === excludeId) return;
      if (typeof task.order === 'number' && isFinite(task.order) && task.order > max) {
        max = task.order;
      }
    });
    return max + 1;
  }

  function defaultDateForNew() {
    if (state.dateFilter === 'today') return todayKey();
    if (state.dateFilter === 'tomorrow') return tomorrowKey();
    if (state.dateFilter === 'date' && state.selectedDate) return state.selectedDate;
    return todayKey();
  }

  function focusLater(taskId, action) {
    pendingFocus = { id: taskId, action: action };
  }

  function findActionNode(container, itemAttribute, itemId, action) {
    if (!container) return null;
    var items = container.querySelectorAll('[' + itemAttribute + ']');
    for (var i = 0; i < items.length; i += 1) {
      if (items[i].getAttribute(itemAttribute) !== itemId) continue;
      return items[i].querySelector('[data-action="' + action + '"]');
    }
    return null;
  }

  function restoreFocus() {
    if (!pendingFocus) return;
    var node = findActionNode(dom.taskGroups, 'data-task-id', pendingFocus.id, pendingFocus.action) ||
      findActionNode(dom.doneList, 'data-task-id', pendingFocus.id, pendingFocus.action);
    pendingFocus = null;
    if (node && !node.disabled) {
      try {
        node.focus({ preventScroll: true });
      } catch (error) {
        node.focus();
      }
    }
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function iconButton(className, icon, label, action, dataset) {
    var button = el('button', className);
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.title = label;
    button.innerHTML = icon;
    button.setAttribute('data-action', action);
    if (dataset) {
      Object.keys(dataset).forEach(function (key) {
        button.setAttribute('data-' + key, dataset[key]);
      });
    }
    return button;
  }

  /* ---------------- Фильтры ---------------- */

  /* Последняя выбранная категория живёт в localStorage отдельно от payload:
     это настройка интерфейса, а не данные, и в облако она не уходит. */
  function storedCategory() {
    var saved = null;
    try {
      saved = global.localStorage.getItem(CATEGORY_KEY);
    } catch (error) {
      return ALL;
    }
    if (typeof saved !== 'string' || !saved) return ALL;
    saved = saved.slice(0, STORAGE.MAX_CATEGORY);
    /* Пресеты есть в панели всегда, остальные категории — только пока
       встречаются в задачах: иначе после импорта открылся бы пустой таб. */
    if (saved === ALL || PRESET_CATEGORIES.indexOf(saved) >= 0) return saved;
    var exists = state.tasks.some(function (task) {
      return task.category === saved;
    });
    return exists ? saved : ALL;
  }

  function rememberCategory(name) {
    try {
      global.localStorage.setItem(CATEGORY_KEY, String(name).slice(0, STORAGE.MAX_CATEGORY));
    } catch (error) {
      /* приватный режим или переполнение — фильтр просто не запомнится */
    }
  }

  /* Свёрнутость секции «Выполненные» — тоже настройка интерфейса:
     живёт только в localStorage и не уходит в облако. */
  function storedDoneCollapsed() {
    try {
      return global.localStorage.getItem(DONE_KEY) === '1';
    } catch (error) {
      return false;
    }
  }

  function rememberDoneCollapsed(collapsed) {
    try {
      global.localStorage.setItem(DONE_KEY, collapsed ? '1' : '0');
    } catch (error) {
      /* приватный режим или переполнение — состояние просто не запомнится */
    }
  }

  /* Фильтр по дню — тоже настройка интерфейса, а не данные: хранится
     только в localStorage и в облако не уходит. Значение — id вкладки
     ('all' | 'overdue' | 'today' | 'tomorrow' | 'upcoming') либо
     'date:YYYY-MM-DD' для конкретного дня, выбранного в календаре. */
  function storedDateFilter() {
    var saved = null;
    try {
      saved = global.localStorage.getItem(DATE_KEY);
    } catch (error) {
      return { filter: 'all', date: '' };
    }
    if (typeof saved !== 'string' || !saved) return { filter: 'all', date: '' };
    if (saved.indexOf('date:') === 0) {
      var key = saved.slice(5);
      /* Невалидная дата — открываем «Все», чтобы не показывать пустой таб. */
      if (parseKey(key)) return { filter: 'date', date: key };
      return { filter: 'all', date: '' };
    }
    if (DATE_FILTERS.indexOf(saved) >= 0) return { filter: saved, date: '' };
    return { filter: 'all', date: '' };
  }

  function rememberDateFilter() {
    var value = state.dateFilter;
    if (value === 'date') value = state.selectedDate ? 'date:' + state.selectedDate : 'all';
    try {
      global.localStorage.setItem(DATE_KEY, value);
    } catch (error) {
      /* приватный режим или переполнение — фильтр просто не запомнится */
    }
  }

  function matchesQuery(task) {
    if (!state.query) return true;
    var haystack = [
      task.title,
      task.description,
      task.category,
      task.links.join(' ')
    ].join(' ').toLowerCase();
    return haystack.indexOf(state.query) >= 0;
  }

  function matchesCategory(task) {
    return state.category === ALL || task.category === state.category;
  }

  function matchesDate(task, filter) {
    var today = todayKey();
    if (filter === 'overdue') return task.dueDate < today;
    /* «Сегодня» показывает и просроченные — отдельным блоком сверху. */
    if (filter === 'today') return task.dueDate <= today;
    if (filter === 'tomorrow') return task.dueDate === tomorrowKey();
    if (filter === 'upcoming') return task.dueDate > tomorrowKey();
    if (filter === 'date') return !!state.selectedDate && task.dueDate === state.selectedDate;
    return true;
  }

  function visibleActive() {
    return state.tasks.filter(function (task) {
      return !task.done &&
        matchesCategory(task) &&
        matchesQuery(task) &&
        matchesDate(task, state.dateFilter);
    }).sort(compareOrder);
  }

  function visibleDone() {
    return state.tasks.filter(function (task) {
      return task.done &&
        matchesCategory(task) &&
        matchesQuery(task) &&
        matchesDate(task, state.dateFilter);
    }).sort(function (a, b) {
      if (a.doneAt !== b.doneAt) return (b.doneAt || 0) - (a.doneAt || 0);
      return compareOrder(a, b);
    });
  }

  function activeCount(filter) {
    return state.tasks.filter(function (task) {
      return !task.done &&
        matchesCategory(task) &&
        matchesQuery(task) &&
        matchesDate(task, filter);
    }).length;
  }

  function categoryList() {
    var counts = Object.create(null);
    state.tasks.forEach(function (task) {
      if (task.done || !matchesQuery(task)) return;
      counts[task.category] = (counts[task.category] || 0) + 1;
    });
    var names = [];
    PRESET_CATEGORIES.forEach(function (name) {
      if (names.indexOf(name) < 0) names.push(name);
    });
    Object.keys(counts).sort(function (a, b) {
      return a.localeCompare(b, 'ru');
    }).forEach(function (name) {
      if (names.indexOf(name) < 0) names.push(name);
    });
    if (state.category !== ALL && names.indexOf(state.category) < 0) {
      names.push(state.category);
    }
    return names.map(function (name) {
      return { name: name, count: counts[name] || 0 };
    });
  }

  /* ---------------- Панель фильтров ---------------- */

  function renderCategories() {
    var scroll = dom.categoryTabs.scrollLeft;
    dom.categoryTabs.textContent = '';
    var total = state.tasks.filter(function (task) {
      return !task.done && matchesQuery(task);
    }).length;
    var items = [{ name: ALL, label: 'Все', count: total }].concat(categoryList().map(function (item) {
      return { name: item.name, label: item.name, count: item.count };
    }));

    items.forEach(function (item) {
      var button = el('button', 'category-tab');
      button.type = 'button';
      button.setAttribute('role', 'tab');
      var isActive = state.category === item.name;
      button.setAttribute('aria-selected', isActive ? 'true' : 'false');
      button.setAttribute('data-category', item.name);
      if (isActive) button.classList.add('is-active');
      button.appendChild(el('span', 'category-tab__label', item.label));
      if (item.count > 0) {
        button.appendChild(el('span', 'category-tab__count', String(item.count)));
      }
      dom.categoryTabs.appendChild(button);
    });
    dom.categoryTabs.scrollLeft = scroll;
  }

  function addDateTab(id, label, count, extra) {
    var button = el('button', 'date-tab');
    button.type = 'button';
    button.setAttribute('role', 'tab');
    button.setAttribute('data-date-filter', id);
    button.setAttribute('aria-selected', state.dateFilter === id ? 'true' : 'false');
    if (state.dateFilter === id) button.classList.add('is-active');
    if (extra) button.classList.add(extra);
    button.appendChild(el('span', null, label));
    if (count > 0) button.appendChild(el('span', 'date-tab__count', String(count)));
    dom.dateTabs.appendChild(button);
  }

  function renderDateTabs() {
    var scroll = dom.dateTabs.scrollLeft;
    dom.dateTabs.textContent = '';
    var overdueCount = activeCount('overdue');
    /* Если просроченных задач не осталось, фильтр «Просрочено» сбрасываем
       и запоминаем сброс, чтобы он не вернулся после перезагрузки. */
    if (state.dateFilter === 'overdue' && !overdueCount) {
      state.dateFilter = 'all';
      rememberDateFilter();
    }
    addDateTab('all', 'Все', activeCount('all'));
    if (overdueCount > 0) addDateTab('overdue', 'Просрочено', overdueCount, 'date-tab--overdue');
    addDateTab('today', 'Сегодня', activeCount('today'));
    addDateTab('tomorrow', 'Завтра', activeCount('tomorrow'));
    addDateTab('upcoming', 'Позже', activeCount('upcoming'));

    if (state.dateFilter === 'date' && state.selectedDate) {
      var button = el('button', 'date-tab is-active is-specific');
      button.type = 'button';
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', 'true');
      button.setAttribute('data-date-filter', 'date');
      /* Кнопка целиком сбрасывает выбранную дату: вложенная role="button"
         внутри <button> ломала клавиатурную активацию. */
      button.setAttribute('data-clear-date', 'true');
      button.title = 'Сбросить дату: ' + longDate(state.selectedDate);
      button.setAttribute('aria-label', 'Сбросить фильтр по дате: ' + longDate(state.selectedDate));
      button.appendChild(el('span', null, shortDate(state.selectedDate)));
      button.appendChild(el('span', 'date-tab__clear', '×'));
      dom.dateTabs.appendChild(button);
    }
    dom.dateTabs.scrollLeft = scroll;
  }

  function renderSuggestions() {
    var names = [];
    PRESET_CATEGORIES.concat(state.tasks.map(function (task) {
      return task.category;
    })).forEach(function (name) {
      if (name && name !== FALLBACK_CATEGORY && names.indexOf(name) < 0) names.push(name);
    });
    dom.categorySuggestions.textContent = '';
    names.forEach(function (name) {
      var option = document.createElement('option');
      option.value = name;
      dom.categorySuggestions.appendChild(option);
    });
  }

  function renderNav() {
    var items = dom.appNav.querySelectorAll('[data-view]');
    Array.prototype.forEach.call(items, function (item) {
      var active = item.getAttribute('data-view') === state.view;
      item.classList.toggle('is-active', active);
      if (active) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
    var active = state.tasks.filter(function (task) { return !task.done; }).length;
    dom.tasksNavCount.textContent = active > 99 ? '99+' : String(active);
    dom.tasksNavCount.classList.toggle('hidden', active === 0);
  }

  function setView(view) {
    state.view = view;
    dom.tasksView.classList.toggle('hidden', view !== 'tasks');
    dom.linksView.classList.toggle('hidden', view !== 'links');
    renderNav();
    if (view === 'links') {
      dom.addBtn.title = 'Новая ссылка';
      dom.addBtn.setAttribute('aria-label', 'Новая ссылка');
    } else {
      dom.addBtn.title = 'Новая задача';
      dom.addBtn.setAttribute('aria-label', 'Новая задача');
    }
    try {
      global.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      global.scrollTo(0, 0);
    }
  }

  /* ---------------- Карточка задачи ---------------- */

  function createTaskCard(task, options) {
    var item = el('li', 'task-item');
    item.setAttribute('data-task-id', task.id);
    item.setAttribute('data-tone', toneFor(task));
    if (task.done) item.classList.add('is-done');
    if (state.highlightId === task.id) item.classList.add('is-fresh');

    var check = el('button', 'task-check');
    check.type = 'button';
    check.setAttribute('data-action', 'toggle');
    check.setAttribute('aria-pressed', task.done ? 'true' : 'false');
    check.setAttribute('aria-label', task.done ? 'Вернуть в работу' : 'Выполнить задачу');
    check.title = task.done ? 'Вернуть в работу' : 'Выполнить';
    check.innerHTML = ICONS.check;
    item.appendChild(check);

    var main = el('div', 'task-main');
    var head = el('div', 'task-head');
    head.appendChild(el('h3', 'task-title', task.title));
    head.appendChild(el('span', 'day-badge', dayBadge(task)));
    main.appendChild(head);

    if (task.description) {
      var wrap = el('div', 'task-desc-wrap');
      var desc = el('p', 'task-desc', task.description);
      var lines = task.description.split('\n').length;
      var needsToggle = task.description.length > 220 || lines > 4;
      var expanded = !!state.expanded[task.id];
      if (needsToggle && !expanded) desc.classList.add('is-clamped');
      wrap.appendChild(desc);
      if (needsToggle) {
        var more = el('button', 'task-more', expanded ? 'Свернуть' : 'Читать далее');
        more.type = 'button';
        more.setAttribute('data-action', 'expand');
        more.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        wrap.appendChild(more);
      }
      main.appendChild(wrap);
    }

    if (task.links.length) {
      var links = el('div', 'task-links');
      task.links.forEach(function (url) {
        var link = el('a', 'task-link');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = url;
        link.innerHTML = ICONS.external;
        link.appendChild(el('span', null, prettyUrl(url)));
        links.appendChild(link);
      });
      main.appendChild(links);
    }

    var foot = el('div', 'task-foot');
    var lateDays = overdueDays(task);
    if (lateDays > 0) {
      foot.appendChild(el('span', 'task-overdue', overdueLabel(lateDays)));
    }
    if (task.repeat) {
      var repeatPill = el('span', 'repeat-pill');
      repeatPill.title = 'Повтор: ' + repeatLabel(task.repeat);
      repeatPill.innerHTML = ICONS.repeat;
      repeatPill.appendChild(el('span', null, repeatLabel(task.repeat)));
      foot.appendChild(repeatPill);
    }
    foot.appendChild(el('span', 'task-cat', task.category));
    if (task.done && task.doneAt) {
      foot.appendChild(el('span', 'task-time',
        'Выполнено ' + shortDate(STORAGE.dateKey(new Date(task.doneAt)))));
    }
    var tools = el('div', 'task-tools');

    if (lateDays > 0) {
      tools.appendChild(iconButton('task-tool task-tool--today', ICONS.today,
        'Перенести на сегодня', 'move-today'));
    }

    if (options.canReorder) {
      var up = iconButton('task-tool', ICONS.up, 'Поднять выше', 'move-up');
      up.disabled = !!options.first;
      tools.appendChild(up);
      var down = iconButton('task-tool', ICONS.down, 'Опустить ниже', 'move-down');
      down.disabled = !!options.last;
      tools.appendChild(down);
    }

    tools.appendChild(iconButton('task-tool', ICONS.edit, 'Редактировать', 'edit'));
    tools.appendChild(iconButton('task-tool task-tool--danger', ICONS.trash, 'Удалить', 'delete'));
    foot.appendChild(tools);
    main.appendChild(foot);
    item.appendChild(main);
    return item;
  }

  function createGroup(group) {
    var section = el('section', 'task-group');
    section.setAttribute('data-tone', group.tone);
    var head = el('div', 'task-group__head');
    head.appendChild(el('span', 'task-group__dot'));
    head.appendChild(el('span', 'task-group__title', group.title));
    head.appendChild(el('span', 'task-group__count',
      group.tasks.length + ' ' + plural(group.tasks.length, 'задача', 'задачи', 'задач')));
    section.appendChild(head);

    var list = el('ul', 'task-list');
    group.tasks.forEach(function (task, index) {
      list.appendChild(createTaskCard(task, {
        canReorder: group.canReorder,
        first: index === 0,
        last: index === group.tasks.length - 1
      }));
    });
    section.appendChild(list);
    return section;
  }

  function buildGroups(tasks) {
    var today = todayKey();
    var tomorrow = tomorrowKey();
    var groups = [];
    var byDate = Object.create(null);

    function pushOverdue(list) {
      if (!list.length) return;
      list.sort(function (a, b) {
        if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
        return compareOrder(a, b);
      });
      groups.push({
        title: 'Просрочено',
        tone: 'overdue',
        tasks: list,
        canReorder: false
      });
    }

    if (state.dateFilter === 'all' || state.dateFilter === 'overdue') {
      var overdue = [];
      var todayTasks = [];
      var tomorrowTasks = [];
      var future = [];

      tasks.forEach(function (task) {
        if (task.dueDate < today) overdue.push(task);
        else if (task.dueDate === today) todayTasks.push(task);
        else if (task.dueDate === tomorrow) tomorrowTasks.push(task);
        else future.push(task);
      });

      pushOverdue(overdue);
      if (state.dateFilter === 'overdue') return groups;

      if (todayTasks.length) {
        groups.push({
          title: 'Сегодня',
          tone: 'today',
          tasks: todayTasks.sort(compareOrder),
          canReorder: true
        });
      }
      if (tomorrowTasks.length) {
        groups.push({
          title: 'Завтра',
          tone: 'tomorrow',
          tasks: tomorrowTasks.sort(compareOrder),
          canReorder: true
        });
      }
      future.forEach(function (task) {
        if (!byDate[task.dueDate]) byDate[task.dueDate] = [];
        byDate[task.dueDate].push(task);
      });
      Object.keys(byDate).sort().forEach(function (key) {
        groups.push({
          title: longDate(key),
          tone: 'future',
          tasks: byDate[key].sort(compareOrder),
          canReorder: true
        });
      });
      return groups;
    }

    /* В фильтре «Сегодня» просроченные задачи показываем отдельным блоком
       сверху, чтобы их нельзя было пропустить. */
    if (state.dateFilter === 'today') {
      var late = [];
      var current = [];
      tasks.forEach(function (task) {
        if (task.dueDate < today) late.push(task);
        else current.push(task);
      });
      pushOverdue(late);
      tasks = current;
    }

    tasks.forEach(function (task) {
      if (!byDate[task.dueDate]) byDate[task.dueDate] = [];
      byDate[task.dueDate].push(task);
    });
    Object.keys(byDate).sort().forEach(function (key) {
      groups.push({
        title: key === today ? 'Сегодня' : (key === tomorrow ? 'Завтра' : longDate(key)),
        tone: toneFor({ dueDate: key }),
        tasks: byDate[key].sort(compareOrder),
        canReorder: true
      });
    });
    return groups;
  }

  function renderTasks() {
    var tasks = visibleActive();
    var groups = buildGroups(tasks);
    dom.taskGroups.textContent = '';
    groups.forEach(function (group) {
      dom.taskGroups.appendChild(createGroup(group));
    });

    var done = visibleDone();
    if (groups.length) {
      dom.emptyState.classList.add('hidden');
    } else {
      dom.emptyState.classList.remove('hidden');
      var title = 'Пока пусто';
      var text = 'Добавьте первую задачу — и она появится здесь.';
      if (state.query) {
        title = 'Ничего не найдено';
        text = 'Измените запрос или сбросьте фильтры.';
      } else if (state.dateFilter !== 'all') {
        title = 'На этот день пусто';
        text = 'Выберите другой день или добавьте задачу на эту дату.';
      } else if (state.category !== ALL) {
        title = 'В категории пусто';
        text = 'Добавьте задачу или выберите другую категорию.';
      } else if (done.length) {
        title = 'Всё выполнено';
        text = 'Отличная работа. Новые задачи появятся здесь.';
      }
      dom.emptyTitle.textContent = title;
      dom.emptyText.textContent = text;
    }

    renderDone(done);
    state.highlightId = '';
  }

  function renderDone(tasks) {
    dom.doneList.textContent = '';
    var hasTasks = tasks.length > 0;
    dom.doneSection.classList.toggle('hidden', !hasTasks);
    dom.doneSection.classList.toggle('is-collapsed', state.doneCollapsed);
    dom.doneToggle.setAttribute('aria-expanded', state.doneCollapsed ? 'false' : 'true');
    dom.doneCount.textContent = String(tasks.length);
    if (!hasTasks) return;
    tasks.forEach(function (task, index) {
      dom.doneList.appendChild(createTaskCard(task, {
        canReorder: false,
        first: index === 0,
        last: index === tasks.length - 1
      }));
    });
  }

  function renderFootnote() {
    if (state.cloudEnabled) {
      dom.footnote.textContent = 'Данные сохраняются локально и синхронизируются через Telegram CloudStorage.';
    } else {
      dom.footnote.textContent = 'Данные сохраняются в этом браузере (localStorage). В Telegram — через CloudStorage.';
    }
  }

  function render() {
    renderCategories();
    renderDateTabs();
    renderTasks();
    renderSuggestions();
    renderNav();
    renderFootnote();
    restoreFocus();
  }

  /* ---------------- Полезные ссылки ---------------- */

  function renderLinks() {
    dom.usefulLinksList.textContent = '';
    dom.linksCount.textContent = String(state.links.length);
    dom.linksEmpty.classList.toggle('hidden', state.links.length > 0);

    state.links.forEach(function (link, index) {
      var item = el('article', 'useful-item');
      item.setAttribute('data-link-id', link.id);

      var head = el('div', 'useful-item__head');
      head.appendChild(el('h3', 'useful-item__title', link.title));
      var tools = el('div', 'useful-item__tools');
      var up = iconButton('task-tool', ICONS.up, 'Поднять выше', 'link-up');
      up.disabled = index === 0;
      tools.appendChild(up);
      var down = iconButton('task-tool', ICONS.down, 'Опустить ниже', 'link-down');
      down.disabled = index === state.links.length - 1;
      tools.appendChild(down);
      tools.appendChild(iconButton('task-tool', ICONS.edit, 'Редактировать ссылку', 'link-edit'));
      tools.appendChild(iconButton('task-tool task-tool--danger', ICONS.trash, 'Удалить ссылку', 'link-delete'));
      head.appendChild(tools);
      item.appendChild(head);

      if (link.description) {
        item.appendChild(el('p', 'useful-item__desc', link.description));
      }

      var anchor = el('a', 'useful-item__url');
      anchor.href = link.url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.title = link.url;
      anchor.innerHTML = ICONS.external;
      anchor.appendChild(el('span', null, prettyUrl(link.url)));
      item.appendChild(anchor);
      dom.usefulLinksList.appendChild(item);
    });
  }

  /* ---------------- Модальные окна ---------------- */

  function openModal(modal, focusTarget) {
    closeAllModals();
    lastFocused = document.activeElement;
    modal.hidden = false;
    document.body.classList.add('modal-open');
    global.requestAnimationFrame(function () {
      var target = focusTarget || modal.querySelector('input, textarea, button');
      if (target) {
        try {
          target.focus({ preventScroll: true });
        } catch (error) {
          target.focus();
        }
      }
    });
  }

  function closeModal(modal) {
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    if (!document.querySelector('.modal:not([hidden])')) {
      document.body.classList.remove('modal-open');
    }
    if (lastFocused && document.documentElement.contains(lastFocused)) {
      try {
        lastFocused.focus({ preventScroll: true });
      } catch (error) {
        lastFocused.focus();
      }
    }
  }

  function closeAllModals() {
    var modals = document.querySelectorAll('.modal:not([hidden])');
    Array.prototype.forEach.call(modals, function (modal) {
      modal.hidden = true;
    });
    document.body.classList.remove('modal-open');
  }

  function activeModal() {
    var modals = document.querySelectorAll('.modal:not([hidden])');
    return modals.length ? modals[modals.length - 1] : null;
  }

  /* ---------------- Тост ---------------- */

  function hideToast() {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    toastAction = null;
    dom.toast.classList.remove('is-visible');
    global.setTimeout(function () {
      if (!dom.toast.classList.contains('is-visible')) dom.toast.hidden = true;
    }, 200);
  }

  function showToast(message, actionLabel, action, timeout) {
    if (toastTimer) clearTimeout(toastTimer);
    dom.toastText.textContent = message;
    if (actionLabel && typeof action === 'function') {
      toastAction = action;
      dom.toastAction.textContent = actionLabel;
      dom.toastAction.hidden = false;
    } else {
      toastAction = null;
      dom.toastAction.hidden = true;
    }
    dom.toast.hidden = false;
    global.requestAnimationFrame(function () {
      dom.toast.classList.add('is-visible');
    });
    toastTimer = global.setTimeout(hideToast, timeout || UNDO_TIMEOUT);
  }

  /* ---------------- Сохранение и действия ---------------- */

  function commit() {
    state.revision += 1;
    var payload = STORAGE.saveTasks(state.tasks, state.links);
    state.tasks = payload.tasks;
    state.links = payload.links;
  }

  /* Активный наследник регулярной серии. Он всегда один: копия создаётся
     только после выполнения предыдущего экземпляра. */
  function findActiveSuccessor(task) {
    if (!task.seriesId) return null;
    var match = null;
    state.tasks.forEach(function (item) {
      if (item.done || item.id === task.id || item.seriesId !== task.seriesId) return;
      if (!match || item.dueDate > match.dueDate) match = item;
    });
    return match;
  }

  function removeTaskById(id) {
    var index = -1;
    state.tasks.forEach(function (item, itemIndex) {
      if (item.id === id) index = itemIndex;
    });
    if (index < 0) return false;
    state.tasks.splice(index, 1);
    delete state.expanded[id];
    return true;
  }

  /* Копия регулярной задачи на следующий срок: поля берём у выполненного
     экземпляра, поэтому правки наследуются следующими повторениями. */
  function createNextOccurrence(task) {
    if (!task.repeat) return null;
    var nextDate = nextOccurrenceKey(task.repeat, task.dueDate);
    if (!nextDate) return null;
    var next = {
      id: uid(),
      title: task.title,
      description: task.description,
      category: task.category,
      dueDate: nextDate,
      links: task.links.slice(),
      order: nextOrder(nextDate),
      done: false,
      createdAt: Date.now(),
      doneAt: null,
      repeat: {
        type: task.repeat.type,
        days: (task.repeat.days || []).slice(),
        anchor: task.repeat.anchor
      },
      seriesId: task.seriesId || task.id
    };
    state.tasks.push(next);
    return next;
  }

  function toggleTask(id) {
    var task = findTask(id);
    if (!task) return;
    var wasDone = task.done;
    var previousDoneAt = task.doneAt;
    if (wasDone) {
      /* Возвращаем экземпляр в работу — автосозданный наследник больше не нужен,
         иначе в серии окажется два активных экземпляра. */
      var successor = findActiveSuccessor(task);
      if (successor) removeTaskById(successor.id);
    }
    task.done = !task.done;
    task.doneAt = task.done ? Date.now() : null;
    var created = task.done ? createNextOccurrence(task) : null;
    var createdId = created ? created.id : '';
    var createdDate = created ? created.dueDate : '';
    focusLater(task.id, 'toggle');
    haptic(task.done ? 'success' : 'light');
    commit();
    render();

    if (task.done) {
      var message = createdDate
        ? 'Задача выполнена · следующая ' + shortDate(createdDate)
        : 'Задача выполнена';
      showToast(message, 'Отменить', function () {
        var current = findTask(id);
        if (!current) return;
        if (createdId) {
          var createdTask = findTask(createdId);
          if (createdTask && !createdTask.done) removeTaskById(createdId);
        }
        current.done = false;
        current.doneAt = previousDoneAt || null;
        commit();
        render();
      });
    } else if (wasDone) {
      showToast('Задача возвращена в работу');
    }
  }

  /* Просроченную задачу переносим на сегодня; для регулярной сдвигаем якорь,
     чтобы ритм (например, «31-го числа») не уехал. */
  function moveTaskToToday(id) {
    var task = findTask(id);
    if (!task || task.done) return;
    var today = todayKey();
    if (task.dueDate === today) return;
    var previousDate = task.dueDate;
    var previousOrder = task.order;
    var previousAnchor = task.repeat ? task.repeat.anchor : '';
    task.dueDate = today;
    task.order = nextOrder(today, task.id);
    if (task.repeat) task.repeat.anchor = today;
    focusLater(task.id, 'move-today');
    commit();
    render();
    haptic('light');
    showToast('Перенесено на сегодня', 'Отменить', function () {
      var current = findTask(id);
      if (!current || current.done) return;
      current.dueDate = previousDate;
      current.order = previousOrder;
      if (current.repeat && previousAnchor) current.repeat.anchor = previousAnchor;
      commit();
      render();
    });
  }

  function deleteTask(id) {
    var index = -1;
    state.tasks.forEach(function (task, taskIndex) {
      if (task.id === id) index = taskIndex;
    });
    if (index < 0) return;
    var removed = state.tasks[index];
    state.tasks.splice(index, 1);
    delete state.expanded[removed.id];
    commit();
    render();
    haptic('warning');
    showToast('Задача удалена', 'Отменить', function () {
      state.tasks.splice(Math.min(index, state.tasks.length), 0, removed);
      commit();
      render();
    });
  }

  function moveTask(id, direction) {
    var task = findTask(id);
    if (!task || task.done) return;

    var full = state.tasks.filter(function (item) {
      return !item.done && item.dueDate === task.dueDate;
    }).sort(compareOrder);
    var visible = visibleActive().filter(function (item) {
      return item.dueDate === task.dueDate;
    });
    var visibleIndex = visible.indexOf(task);
    var target = visible[visibleIndex + direction];
    if (!target) return;

    var from = full.indexOf(task);
    if (from < 0) return;
    full.splice(from, 1);
    var to = full.indexOf(target);
    if (direction > 0) to += 1;
    full.splice(to, 0, task);
    full.forEach(function (item, index) {
      item.order = index;
    });

    commit();
    focusLater(task.id, direction > 0 ? 'move-down' : 'move-up');
    render();
    haptic('light');
  }

  function expandDescription(button, taskId) {
    var wrap = button.parentNode;
    if (!wrap) return;
    var desc = wrap.querySelector('.task-desc');
    if (!desc) return;
    var expanded = !!state.expanded[taskId];
    if (expanded) delete state.expanded[taskId];
    else state.expanded[taskId] = true;
    desc.classList.toggle('is-clamped', expanded);
    button.textContent = expanded ? 'Читать далее' : 'Свернуть';
    button.setAttribute('aria-expanded', expanded ? 'false' : 'true');
  }

  function haptic(kind) {
    if (!telegram || !telegram.HapticFeedback) return;
    try {
      if (kind === 'success' || kind === 'warning' || kind === 'error') {
        telegram.HapticFeedback.notificationOccurred(kind);
      } else {
        telegram.HapticFeedback.impactOccurred(kind || 'light');
      }
    } catch (error) {
      /* haptics не критичны */
    }
  }

  /* ---------------- Редактор задачи ---------------- */

  function syncDateChips() {
    var value = dom.taskDate.value;
    var chips = dom.taskDateRow.querySelectorAll('[data-quick-date]');
    var matched = false;
    Array.prototype.forEach.call(chips, function (chip) {
      var quick = chip.getAttribute('data-quick-date');
      var quickValue = quick === 'today' ? todayKey() : tomorrowKey();
      var active = value === quickValue;
      chip.classList.toggle('is-active', active);
      if (active) matched = true;
    });
    dom.taskDateField.classList.toggle('is-active', !!value && !matched);
  }

  function renderRepeatState() {
    if (!dom.taskRepeatRow) return;
    var chips = dom.taskRepeatRow.querySelectorAll('[data-repeat]');
    Array.prototype.forEach.call(chips, function (chip) {
      var active = chip.getAttribute('data-repeat') === state.editorRepeat.type;
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    var weekly = state.editorRepeat.type === 'weekly';
    dom.taskRepeatDays.classList.toggle('hidden', !weekly);
    var dayChips = dom.taskRepeatDays.querySelectorAll('[data-repeat-day]');
    Array.prototype.forEach.call(dayChips, function (chip) {
      var day = Number(chip.getAttribute('data-repeat-day'));
      var active = weekly && state.editorRepeat.days.indexOf(day) >= 0;
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  /* Правило повтора из формы. Для weekly без выбранных дней берём день недели срока. */
  function buildEditorRepeat(dueDate) {
    var type = state.editorRepeat.type;
    if (!type || type === 'none') return null;
    var days = [];
    if (type === 'weekly') {
      days = state.editorRepeat.days.slice().sort(function (a, b) { return a - b; });
      if (!days.length) days = [isoWeekdayOf(dueDate)];
    }
    return {
      type: type,
      days: days,
      anchor: dueDate
    };
  }

  function renderEditorLinks() {
    dom.taskLinksList.textContent = '';
    if (!state.editorLinks.length) {
      dom.taskLinksList.appendChild(el('p', 'editor-links__empty', 'Ссылок нет — добавьте адрес ниже.'));
      return;
    }
    state.editorLinks.forEach(function (url, index) {
      var row = el('div', 'editor-link');
      row.appendChild(el('span', 'editor-link__url', prettyUrl(url)));
      var remove = el('button', 'editor-link__remove');
      remove.type = 'button';
      remove.title = 'Убрать ссылку';
      remove.setAttribute('aria-label', 'Убрать ссылку');
      remove.setAttribute('data-remove-link', String(index));
      remove.innerHTML = ICONS.close;
      row.appendChild(remove);
      dom.taskLinksList.appendChild(row);
    });
  }

  function addEditorLink() {
    var url = STORAGE.normalizeUrl(dom.taskLinkInput.value);
    if (!url) {
      dom.taskLinkInput.classList.add('is-invalid');
      showToast('Некорректная ссылка');
      dom.taskLinkInput.focus();
      return;
    }
    if (state.editorLinks.indexOf(url) >= 0) {
      dom.taskLinkInput.classList.add('is-invalid');
      showToast('Такая ссылка уже добавлена');
      dom.taskLinkInput.focus();
      return;
    }
    if (state.editorLinks.length >= STORAGE.MAX_TASK_LINKS) {
      showToast('Можно добавить не больше ' + STORAGE.MAX_TASK_LINKS + ' ссылок');
      return;
    }
    state.editorLinks.push(url);
    dom.taskLinkInput.value = '';
    dom.taskLinkInput.classList.remove('is-invalid');
    renderEditorLinks();
    dom.taskLinkInput.focus();
  }

  function openTaskEditor(task, presetDate) {
    state.editingTaskId = task ? task.id : null;
    state.editorLinks = task ? task.links.slice() : [];
    state.editorRepeat = task && task.repeat
      ? { type: task.repeat.type, days: (task.repeat.days || []).slice() }
      : { type: 'none', days: [] };
    dom.taskForm.reset();
    dom.taskTitle.classList.remove('is-invalid');
    dom.taskLinkInput.classList.remove('is-invalid');

    dom.taskModalTitle.textContent = task ? 'Редактировать задачу' : 'Новая задача';
    dom.taskSubmit.textContent = task ? 'Сохранить' : 'Добавить';
    dom.taskTitle.value = task ? task.title : '';
    dom.taskDescription.value = task ? task.description : '';
    dom.taskDate.value = task ? task.dueDate : (presetDate || defaultDateForNew());
    dom.taskCategory.value = task
      ? task.category
      : (state.category !== ALL ? state.category : DEFAULT_CATEGORY);

    renderEditorLinks();
    syncDateChips();
    renderRepeatState();
    openModal(dom.taskModal, dom.taskTitle);
  }

  function submitTask(event) {
    event.preventDefault();
    var title = dom.taskTitle.value.trim();
    if (!title) {
      dom.taskTitle.classList.add('is-invalid');
      dom.taskTitle.focus();
      showToast('Введите название задачи');
      return;
    }

    var dueDate = parseKey(dom.taskDate.value) ? dom.taskDate.value : todayKey();
    var category = dom.taskCategory.value.trim().slice(0, STORAGE.MAX_CATEGORY) || DEFAULT_CATEGORY;
    var description = dom.taskDescription.value.trim().slice(0, STORAGE.MAX_DESCRIPTION);
    var repeat = buildEditorRepeat(dueDate);
    var task;

    if (state.editingTaskId) {
      task = findTask(state.editingTaskId);
      if (!task) return;
      var previousDueDate = task.dueDate;
      var previousRepeat = task.repeat;
      if (previousDueDate !== dueDate) task.order = nextOrder(dueDate, task.id);
      task.title = title.slice(0, STORAGE.MAX_TITLE);
      task.description = description;
      task.category = category;
      task.dueDate = dueDate;
      task.links = state.editorLinks.slice();
      if (repeat) {
        /* Правка текущего экземпляра не сбивает ритм серии: якорь сохраняем,
           если тип повтора и срок не менялись (например, «31-е число»). */
        if (previousRepeat && previousRepeat.type === repeat.type &&
            previousDueDate === dueDate && previousRepeat.anchor) {
          repeat.anchor = previousRepeat.anchor;
        }
        task.repeat = repeat;
        task.seriesId = task.seriesId || task.id;
      } else {
        task.repeat = null;
        task.seriesId = null;
      }
    } else {
      var newId = uid();
      task = {
        id: newId,
        title: title.slice(0, STORAGE.MAX_TITLE),
        description: description,
        category: category,
        dueDate: dueDate,
        links: state.editorLinks.slice(),
        order: nextOrder(dueDate),
        done: false,
        createdAt: Date.now(),
        doneAt: null,
        repeat: repeat,
        seriesId: repeat ? newId : null
      };
      state.tasks.push(task);
    }

    if (!matchesDate(task, state.dateFilter)) {
      state.dateFilter = 'all';
      state.selectedDate = '';
      rememberDateFilter();
    }
    if (!matchesCategory(task)) state.category = ALL;

    var editing = !!state.editingTaskId;
    state.editingTaskId = null;
    commit();
    state.highlightId = task.id;
    closeModal(dom.taskModal);
    render();
    haptic('success');
    showToast(editing ? 'Изменения сохранены' : 'Задача добавлена');
  }

  /* ---------------- Редактор ссылки ---------------- */

  function openLinkEditor(link) {
    state.editingLinkId = link ? link.id : null;
    dom.linkForm.reset();
    dom.linkTitle.classList.remove('is-invalid');
    dom.linkUrl.classList.remove('is-invalid');
    dom.linkModalTitle.textContent = link ? 'Редактировать ссылку' : 'Новая ссылка';
    dom.linkSubmit.textContent = link ? 'Сохранить' : 'Добавить';
    dom.linkTitle.value = link ? link.title : '';
    dom.linkDescription.value = link ? link.description : '';
    dom.linkUrl.value = link ? link.url : '';
    openModal(dom.linkModal, dom.linkTitle);
  }

  function submitLink(event) {
    event.preventDefault();
    var title = dom.linkTitle.value.trim();
    var url = STORAGE.normalizeUrl(dom.linkUrl.value);
    var valid = true;
    if (!title) {
      dom.linkTitle.classList.add('is-invalid');
      valid = false;
    }
    if (!url) {
      dom.linkUrl.classList.add('is-invalid');
      valid = false;
    }
    if (!valid) {
      showToast(!title ? 'Введите название ссылки' : 'Проверьте адрес ссылки');
      (title ? dom.linkUrl : dom.linkTitle).focus();
      return;
    }

    if (state.editingLinkId) {
      var link = findLink(state.editingLinkId);
      if (!link) return;
      link.title = title.slice(0, STORAGE.MAX_LINK_TITLE);
      link.url = url;
      link.description = dom.linkDescription.value.trim().slice(0, STORAGE.MAX_LINK_DESCRIPTION);
    } else {
      state.links.push({
        id: uid(),
        title: title.slice(0, STORAGE.MAX_LINK_TITLE),
        description: dom.linkDescription.value.trim().slice(0, STORAGE.MAX_LINK_DESCRIPTION),
        url: url
      });
    }

    var editing = !!state.editingLinkId;
    state.editingLinkId = null;
    commit();
    closeModal(dom.linkModal);
    renderLinks();
    haptic('success');
    showToast(editing ? 'Ссылка обновлена' : 'Ссылка добавлена');
  }

  function moveLink(id, direction) {
    var index = -1;
    state.links.forEach(function (link, linkIndex) {
      if (link.id === id) index = linkIndex;
    });
    if (index < 0) return;
    var target = index + direction;
    if (target < 0 || target >= state.links.length) return;
    var moved = state.links[index];
    state.links[index] = state.links[target];
    state.links[target] = moved;
    commit();
    renderLinks();
    var node = findActionNode(dom.usefulLinksList, 'data-link-id', id,
      direction > 0 ? 'link-down' : 'link-up');
    if (node && !node.disabled) node.focus();
    haptic('light');
  }

  function deleteLink(id) {
    var index = -1;
    state.links.forEach(function (link, linkIndex) {
      if (link.id === id) index = linkIndex;
    });
    if (index < 0) return;
    var removed = state.links[index];
    state.links.splice(index, 1);
    commit();
    renderLinks();
    haptic('warning');
    showToast('Ссылка удалена', 'Отменить', function () {
      state.links.splice(Math.min(index, state.links.length), 0, removed);
      commit();
      renderLinks();
    });
  }

  /* ---------------- Календарь ---------------- */

  function renderCalendar() {
    var cursor = state.calendarCursor;
    var year = cursor.getFullYear();
    var month = cursor.getMonth();
    dom.calMonthLabel.textContent = MONTHS_NOMINATIVE[month] + ' ' + year;

    dom.calWeekdays.textContent = '';
    WEEKDAYS_SHORT.forEach(function (name) {
      dom.calWeekdays.appendChild(el('span', 'calendar-weekday', name));
    });

    var counts = Object.create(null);
    state.tasks.forEach(function (task) {
      if (task.done) return;
      counts[task.dueDate] = (counts[task.dueDate] || 0) + 1;
    });

    var firstDay = new Date(year, month, 1);
    var offset = (firstDay.getDay() + 6) % 7;
    var daysInMonth = new Date(year, month + 1, 0).getDate();
    var total = Math.ceil((offset + daysInMonth) / 7) * 7;
    var today = todayKey();

    dom.calGrid.textContent = '';
    for (var index = 0; index < total; index += 1) {
      var dayNumber = index - offset + 1;
      if (dayNumber < 1 || dayNumber > daysInMonth) {
        dom.calGrid.appendChild(el('span', 'calendar-day is-empty'));
        continue;
      }
      var date = new Date(year, month, dayNumber);
      var key = STORAGE.dateKey(date);
      var button = el('button', 'calendar-day');
      button.type = 'button';
      button.setAttribute('data-calendar-date', key);
      button.setAttribute('aria-label', longDate(key) + ', ' + (counts[key] || 0) + ' ' +
        plural(counts[key] || 0, 'задача', 'задачи', 'задач'));
      button.setAttribute('aria-pressed', state.dateFilter === 'date' && state.selectedDate === key ? 'true' : 'false');
      if (key === today) button.classList.add('is-today');
      if (state.dateFilter === 'date' && state.selectedDate === key) button.classList.add('is-selected');
      if (counts[key]) button.classList.add('has-tasks');
      button.appendChild(el('span', 'calendar-day__num', String(dayNumber)));
      var dots = el('span', 'calendar-day__dots');
      var dotCount = Math.min(counts[key] || 0, 3);
      for (var dot = 0; dot < dotCount; dot += 1) {
        dots.appendChild(el('span', 'calendar-day__dot'));
      }
      button.appendChild(dots);
      dom.calGrid.appendChild(button);
    }
  }

  function openCalendar() {
    var base = state.dateFilter === 'date' && state.selectedDate
      ? parseKey(state.selectedDate)
      : null;
    state.calendarCursor = base || new Date();
    state.calendarCursor.setDate(1);
    renderCalendar();
    var focusTarget = dom.calGrid.querySelector('.is-selected') ||
      dom.calGrid.querySelector('.is-today') ||
      dom.calGrid.querySelector('.calendar-day:not(.is-empty)');
    openModal(dom.calendarModal, focusTarget);
  }

  function shiftCalendar(delta) {
    state.calendarCursor = new Date(
      state.calendarCursor.getFullYear(),
      state.calendarCursor.getMonth() + delta,
      1
    );
    renderCalendar();
    var focusTarget = dom.calGrid.querySelector('.is-selected') ||
      dom.calGrid.querySelector('.calendar-day:not(.is-empty)');
    if (focusTarget) focusTarget.focus();
  }

  function selectCalendarDate(key) {
    if (!parseKey(key)) return;
    state.dateFilter = 'date';
    state.selectedDate = key;
    rememberDateFilter();
    closeModal(dom.calendarModal);
    render();
  }

  /* ---------------- Экспорт и импорт ---------------- */

  function openExport() {
    dom.exportText.value = STORAGE.serialize(state.tasks, state.links);
    openModal(dom.exportModal, dom.copyExportBtn);
  }

  function copyExport() {
    STORAGE.copyText(dom.exportText.value).then(function () {
      showToast('JSON скопирован');
    }, function () {
      dom.exportText.select();
      showToast('Скопируйте текст вручную');
    });
  }

  function downloadExport() {
    if (STORAGE.download('tasktracker-' + todayKey() + '.json', dom.exportText.value)) {
      showToast('Файл сохранён');
    } else {
      showToast('Не удалось сохранить файл');
    }
  }

  function openImportFile() {
    dom.importFile.value = '';
    dom.importFile.click();
  }

  function handleImportFile(event) {
    var file = event.target.files && event.target.files[0];
    if (!file) return;
    var reader = new global.FileReader();
    reader.onload = function () {
      try {
        var data = STORAGE.parseImport(String(reader.result || ''));
        state.pendingImport = data;
        dom.importSummary.textContent = 'Найдено: ' + data.tasks.length + ' ' +
          plural(data.tasks.length, 'задача', 'задачи', 'задач') + ' и ' + data.links.length + ' ' +
          plural(data.links.length, 'ссылка', 'ссылки', 'ссылок') + '.';
        openModal(dom.importModal, dom.importMergeBtn);
      } catch (error) {
        state.pendingImport = null;
        showToast('Не удалось прочитать файл');
      }
    };
    reader.onerror = function () {
      showToast('Не удалось прочитать файл');
    };
    reader.readAsText(file);
  }

  function mergeImported(data) {
    var ids = Object.create(null);
    state.tasks.forEach(function (task) {
      ids[task.id] = true;
    });
    var tasks = state.tasks.slice();
    data.tasks.forEach(function (task) {
      var copy = {
        id: task.id,
        title: task.title,
        description: task.description,
        category: task.category,
        dueDate: task.dueDate,
        links: task.links.slice(),
        order: task.order,
        done: task.done,
        createdAt: task.createdAt,
        doneAt: task.doneAt,
        repeat: task.repeat
          ? { type: task.repeat.type, days: (task.repeat.days || []).slice(), anchor: task.repeat.anchor }
          : null,
        seriesId: task.seriesId || null
      };
      var originalId = copy.id;
      while (ids[copy.id]) copy.id = uid();
      /* Если id пришлось заменить, первый экземпляр серии ссылается на новый id. */
      if (copy.seriesId && copy.seriesId === originalId) copy.seriesId = copy.id;
      ids[copy.id] = true;
      tasks.push(copy);
    });

    var urls = Object.create(null);
    var linkIds = Object.create(null);
    state.links.forEach(function (link) {
      urls[link.url] = true;
      linkIds[link.id] = true;
    });
    var links = state.links.map(function (link) {
      return {
        id: link.id,
        title: link.title,
        description: link.description,
        url: link.url
      };
    });
    data.links.forEach(function (link) {
      if (urls[link.url]) return;
      urls[link.url] = true;
      var linkId = link.id;
      while (linkIds[linkId]) linkId = uid();
      linkIds[linkId] = true;
      links.push({
        id: linkId,
        title: link.title,
        description: link.description,
        url: link.url
      });
    });
    return { tasks: tasks, links: links };
  }

  function applyImport(mode) {
    var data = state.pendingImport;
    if (!data) return;
    var merged = mode === 'merge' ? mergeImported(data) : data;
    state.tasks = merged.tasks;
    state.links = merged.links;
    state.pendingImport = null;
    state.category = ALL;
    state.dateFilter = 'all';
    state.selectedDate = '';
    state.query = '';
    state.expanded = Object.create(null);
    dom.searchInput.value = '';
    dom.searchClear.classList.add('hidden');
    commit();
    closeModal(dom.importModal);
    renderLinks();
    render();
    haptic('success');
    showToast(mode === 'merge' ? 'Данные объединены' : 'Данные заменены');
  }

  /* ---------------- Инициализация и события ---------------- */

  function byId(id) {
    return document.getElementById(id);
  }

  function cacheDom() {
    dom.categoryTabs = byId('categoryTabs');
    dom.dateTabs = byId('dateTabs');
    dom.searchInput = byId('searchInput');
    dom.searchClear = byId('searchClear');
    dom.calendarBtn = byId('calendarBtn');
    dom.taskGroups = byId('taskGroups');
    dom.emptyState = byId('emptyState');
    dom.emptyTitle = byId('emptyTitle');
    dom.emptyText = byId('emptyText');
    dom.doneSection = byId('doneSection');
    dom.doneList = byId('doneList');
    dom.doneToggle = byId('doneToggle');
    dom.doneCount = byId('doneCount');
    dom.footnote = byId('footnote');
    dom.tasksView = byId('tasksView');
    dom.linksView = byId('linksView');
    dom.appNav = byId('appNav');
    dom.tasksNavCount = byId('tasksNavCount');
    dom.usefulLinksList = byId('usefulLinksList');
    dom.linksCount = byId('linksCount');
    dom.linksEmpty = byId('linksEmpty');
    dom.addBtn = byId('addBtn');
    dom.exportBtn = byId('exportBtn');
    dom.importBtn = byId('importBtn');
    dom.importFile = byId('importFile');
    dom.categorySuggestions = byId('categorySuggestions');
    dom.syncPill = byId('syncPill');
    dom.syncLabel = byId('syncLabel');

    dom.taskModal = byId('taskModal');
    dom.taskModalTitle = byId('taskModalTitle');
    dom.taskForm = byId('taskForm');
    dom.taskTitle = byId('taskTitle');
    dom.taskDescription = byId('taskDescription');
    dom.taskDate = byId('taskDate');
    dom.taskDateRow = byId('taskDateRow');
    dom.taskDateField = byId('taskDateField');
    dom.taskRepeatRow = byId('taskRepeatRow');
    dom.taskRepeatDays = byId('taskRepeatDays');
    dom.taskCategory = byId('taskCategory');
    dom.taskLinksList = byId('taskLinksList');
    dom.taskLinkInput = byId('taskLinkInput');
    dom.taskLinkAdd = byId('taskLinkAdd');
    dom.taskSubmit = byId('taskSubmit');

    dom.linkModal = byId('linkModal');
    dom.linkModalTitle = byId('linkModalTitle');
    dom.linkForm = byId('linkForm');
    dom.linkTitle = byId('linkTitle');
    dom.linkDescription = byId('linkDescription');
    dom.linkUrl = byId('linkUrl');
    dom.linkSubmit = byId('linkSubmit');

    dom.calendarModal = byId('calendarModal');
    dom.calPrev = byId('calPrev');
    dom.calNext = byId('calNext');
    dom.calMonthLabel = byId('calMonthLabel');
    dom.calWeekdays = byId('calWeekdays');
    dom.calGrid = byId('calGrid');
    dom.calToday = byId('calToday');
    dom.calAll = byId('calAll');

    dom.exportModal = byId('exportModal');
    dom.exportText = byId('exportText');
    dom.copyExportBtn = byId('copyExportBtn');
    dom.downloadExportBtn = byId('downloadExportBtn');

    dom.importModal = byId('importModal');
    dom.importSummary = byId('importSummary');
    dom.importMergeBtn = byId('importMergeBtn');
    dom.importReplaceBtn = byId('importReplaceBtn');

    dom.toast = byId('toast');
    dom.toastText = byId('toastText');
    dom.toastAction = byId('toastAction');
  }

  function updateSyncStatus(status) {
    var labels = {
      local: 'Локально',
      pending: 'Синхронизация',
      synced: 'Облако',
      error: 'Только локально'
    };
    dom.syncPill.setAttribute('data-state', status);
    dom.syncLabel.textContent = labels[status] || labels.local;
    if (status === 'error') {
      dom.syncPill.title = 'Не удалось синхронизировать с Telegram CloudStorage. Данные сохранены локально.';
    } else if (status === 'synced') {
      dom.syncPill.title = 'Данные синхронизированы с Telegram CloudStorage.';
    } else if (status === 'pending') {
      dom.syncPill.title = 'Идёт сохранение в Telegram CloudStorage.';
    } else {
      dom.syncPill.title = 'Данные сохраняются в этом браузере.';
    }
  }

  function systemTheme() {
    return schemeQuery && schemeQuery.matches ? 'dark' : 'light';
  }

  function storedTheme() {
    try {
      var saved = global.localStorage.getItem('tasktracker.v2.theme');
      return saved === 'light' || saved === 'dark' ? saved : null;
    } catch (error) {
      return null;
    }
  }

  function telegramTheme() {
    if (!telegram) return null;
    return telegram.colorScheme === 'dark' || telegram.colorScheme === 'light'
      ? telegram.colorScheme
      : null;
  }

  function updateThemeMeta() {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return;
    var styles = global.getComputedStyle(document.documentElement);
    var background = (styles.getPropertyValue('--base') || '').trim();
    meta.setAttribute('content', background || (document.documentElement.getAttribute('data-theme') === 'dark'
      ? '#121316'
      : '#f2f0ea'));
  }

  function applyTelegramChrome() {
    if (!telegram) return;
    var styles = global.getComputedStyle(document.documentElement);
    var background = (styles.getPropertyValue('--base') || '').trim();
    if (!background) return;
    try {
      if (typeof telegram.setHeaderColor === 'function') telegram.setHeaderColor(background);
    } catch (error) {
      /* старые клиенты Telegram не поддерживают цвет шапки */
    }
    try {
      if (typeof telegram.setBackgroundColor === 'function') telegram.setBackgroundColor(background);
    } catch (error) {
      /* цвет фона не критичен */
    }
  }

  function applySystemTheme() {
    var theme = storedTheme() || telegramTheme() || systemTheme();
    document.documentElement.setAttribute('data-theme', theme);
    updateThemeMeta();
    applyTelegramChrome();
  }

  function insetValue(source, edge) {
    if (!source) return 0;
    var value = Number(source[edge]);
    return isFinite(value) && value > 0 ? Math.round(value) : 0;
  }

  /* Bot API 8.0: статус-бар (safeAreaInset) + кнопки Telegram
     (contentSafeAreaInset) суммируются в CSS-переменные шапки. */
  function applyTelegramInsets() {
    if (!telegram) return;
    var root = document.documentElement;
    var safe = telegram.safeAreaInset;
    var content = telegram.contentSafeAreaInset;
    if (!safe && !content) {
      root.style.removeProperty('--tg-safe-top');
      root.style.removeProperty('--tg-safe-bottom');
      return;
    }
    var top = insetValue(safe, 'top') + insetValue(content, 'top');
    var bottom = insetValue(safe, 'bottom') + insetValue(content, 'bottom');
    if (top > 0) root.style.setProperty('--tg-safe-top', top + 'px');
    else root.style.removeProperty('--tg-safe-top');
    if (bottom > 0) root.style.setProperty('--tg-safe-bottom', bottom + 'px');
    else root.style.removeProperty('--tg-safe-bottom');
  }

  function closestFrom(target, selector) {
    return target && typeof target.closest === 'function' ? target.closest(selector) : null;
  }

  function resetModalState(modal) {
    if (modal === dom.taskModal) {
      state.editingTaskId = null;
      state.editorLinks = [];
      state.editorRepeat = { type: 'none', days: [] };
    } else if (modal === dom.linkModal) {
      state.editingLinkId = null;
    } else if (modal === dom.importModal) {
      state.pendingImport = null;
    }
  }

  function closeCurrentModal() {
    var modal = activeModal();
    if (!modal) return false;
    resetModalState(modal);
    closeModal(modal);
    return true;
  }

  function focusableIn(modal) {
    var selector = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), ' +
      'textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.prototype.filter.call(modal.querySelectorAll(selector), function (node) {
      return node.offsetParent !== null && !node.classList.contains('hidden');
    });
  }

  function handleGlobalKeydown(event) {
    var modal = activeModal();
    if (event.key === 'Escape') {
      if (modal) {
        event.preventDefault();
        closeCurrentModal();
        return;
      }
      if (queryTimer) {
        clearTimeout(queryTimer);
        queryTimer = null;
      }
      return;
    }
    if (event.key !== 'Tab' || !modal) return;
    var nodes = focusableIn(modal);
    if (!nodes.length) return;
    var first = nodes[0];
    var last = nodes[nodes.length - 1];
    var active = document.activeElement;
    if (!modal.contains(active)) {
      event.preventDefault();
      first.focus();
      return;
    }
    if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    }
  }

  function applySearch() {
    state.query = dom.searchInput.value.trim().toLowerCase();
    dom.searchClear.classList.toggle('hidden', dom.searchInput.value.length === 0);
    render();
  }

  function scheduleSearch() {
    dom.searchClear.classList.toggle('hidden', dom.searchInput.value.length === 0);
    if (queryTimer) clearTimeout(queryTimer);
    queryTimer = global.setTimeout(function () {
      queryTimer = null;
      applySearch();
    }, SEARCH_DEBOUNCE);
  }

  function handleTaskClick(event) {
    var actionNode = closestFrom(event.target, '[data-action]');
    if (!actionNode) return;
    var item = closestFrom(actionNode, '[data-task-id]');
    if (!item) return;
    var id = item.getAttribute('data-task-id');
    var action = actionNode.getAttribute('data-action');
    if (action === 'toggle') toggleTask(id);
    else if (action === 'edit') {
      var task = findTask(id);
      if (task) openTaskEditor(task);
    } else if (action === 'delete') deleteTask(id);
    else if (action === 'move-today') moveTaskToToday(id);
    else if (action === 'move-up') moveTask(id, -1);
    else if (action === 'move-down') moveTask(id, 1);
    else if (action === 'expand') expandDescription(actionNode, id);
  }

  function handleLinkClick(event) {
    var actionNode = closestFrom(event.target, '[data-action]');
    if (!actionNode) return;
    var item = closestFrom(actionNode, '[data-link-id]');
    if (!item) return;
    var id = item.getAttribute('data-link-id');
    var action = actionNode.getAttribute('data-action');
    if (action === 'link-edit') {
      var link = findLink(id);
      if (link) openLinkEditor(link);
    } else if (action === 'link-delete') deleteLink(id);
    else if (action === 'link-up') moveLink(id, -1);
    else if (action === 'link-down') moveLink(id, 1);
  }

  function bindEvents() {
    dom.addBtn.addEventListener('click', function () {
      if (state.view === 'links') openLinkEditor(null);
      else openTaskEditor(null, defaultDateForNew());
    });
    dom.exportBtn.addEventListener('click', openExport);
    dom.importBtn.addEventListener('click', openImportFile);
    dom.importFile.addEventListener('change', handleImportFile);

    dom.appNav.addEventListener('click', function (event) {
      var item = closestFrom(event.target, '[data-view]');
      if (!item) return;
      setView(item.getAttribute('data-view'));
    });

    dom.categoryTabs.addEventListener('click', function (event) {
      var tab = closestFrom(event.target, '[data-category]');
      if (!tab) return;
      state.category = tab.getAttribute('data-category');
      rememberCategory(state.category);
      render();
    });

    dom.dateTabs.addEventListener('click', function (event) {
      var clear = closestFrom(event.target, '[data-clear-date]');
      if (clear) {
        state.dateFilter = 'all';
        state.selectedDate = '';
        rememberDateFilter();
        render();
        return;
      }
      var tab = closestFrom(event.target, '[data-date-filter]');
      if (!tab) return;
      var filter = tab.getAttribute('data-date-filter');
      if (filter === 'date') return;
      state.dateFilter = filter;
      state.selectedDate = '';
      rememberDateFilter();
      render();
    });

    dom.searchInput.addEventListener('input', scheduleSearch);
    dom.searchClear.addEventListener('click', function () {
      dom.searchInput.value = '';
      applySearch();
      dom.searchInput.focus();
    });

    dom.calendarBtn.addEventListener('click', openCalendar);
    dom.calPrev.addEventListener('click', function () { shiftCalendar(-1); });
    dom.calNext.addEventListener('click', function () { shiftCalendar(1); });
    dom.calGrid.addEventListener('click', function (event) {
      var day = closestFrom(event.target, '[data-calendar-date]');
      if (day) selectCalendarDate(day.getAttribute('data-calendar-date'));
    });
    dom.calToday.addEventListener('click', function () {
      state.selectedDate = todayKey();
      state.dateFilter = 'today';
      rememberDateFilter();
      closeModal(dom.calendarModal);
      render();
    });
    dom.calAll.addEventListener('click', function () {
      state.selectedDate = '';
      state.dateFilter = 'all';
      rememberDateFilter();
      closeModal(dom.calendarModal);
      render();
    });

    dom.taskGroups.addEventListener('click', handleTaskClick);
    dom.doneList.addEventListener('click', handleTaskClick);
    dom.doneToggle.addEventListener('click', function () {
      state.doneCollapsed = !state.doneCollapsed;
      rememberDoneCollapsed(state.doneCollapsed);
      renderDone(visibleDone());
    });

    dom.usefulLinksList.addEventListener('click', handleLinkClick);

    dom.taskForm.addEventListener('submit', submitTask);
    dom.linkForm.addEventListener('submit', submitLink);

    dom.taskDateRow.addEventListener('click', function (event) {
      var chip = closestFrom(event.target, '[data-quick-date]');
      if (!chip) return;
      dom.taskDate.value = chip.getAttribute('data-quick-date') === 'today'
        ? todayKey()
        : tomorrowKey();
      syncDateChips();
    });
    dom.taskDate.addEventListener('input', syncDateChips);
    dom.taskDate.addEventListener('change', syncDateChips);

    dom.taskRepeatRow.addEventListener('click', function (event) {
      var chip = closestFrom(event.target, '[data-repeat]');
      if (!chip) return;
      var type = chip.getAttribute('data-repeat');
      state.editorRepeat.type = type;
      if (type === 'weekly' && !state.editorRepeat.days.length) {
        var base = parseKey(dom.taskDate.value) ? dom.taskDate.value : todayKey();
        state.editorRepeat.days = [isoWeekdayOf(base)];
      }
      renderRepeatState();
    });
    dom.taskRepeatDays.addEventListener('click', function (event) {
      var chip = closestFrom(event.target, '[data-repeat-day]');
      if (!chip) return;
      var day = Number(chip.getAttribute('data-repeat-day'));
      if (!isFinite(day)) return;
      var index = state.editorRepeat.days.indexOf(day);
      if (index >= 0) state.editorRepeat.days.splice(index, 1);
      else state.editorRepeat.days.push(day);
      state.editorRepeat.days.sort(function (a, b) { return a - b; });
      renderRepeatState();
    });

    dom.taskLinkAdd.addEventListener('click', addEditorLink);
    dom.taskLinkInput.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      addEditorLink();
    });
    dom.taskLinkInput.addEventListener('input', function () {
      dom.taskLinkInput.classList.remove('is-invalid');
    });
    dom.taskLinksList.addEventListener('click', function (event) {
      var remove = closestFrom(event.target, '[data-remove-link]');
      if (!remove) return;
      var index = Number(remove.getAttribute('data-remove-link'));
      if (!isFinite(index)) return;
      state.editorLinks.splice(index, 1);
      renderEditorLinks();
      dom.taskLinkInput.focus();
    });

    dom.copyExportBtn.addEventListener('click', copyExport);
    dom.downloadExportBtn.addEventListener('click', downloadExport);
    dom.importMergeBtn.addEventListener('click', function () { applyImport('merge'); });
    dom.importReplaceBtn.addEventListener('click', function () { applyImport('replace'); });

    dom.toastAction.addEventListener('click', function () {
      var action = toastAction;
      hideToast();
      if (typeof action === 'function') action();
    });

    document.addEventListener('click', function (event) {
      var trigger = closestFrom(event.target, '[data-modal-close]');
      if (!trigger) return;
      var modal = closestFrom(trigger, '.modal');
      if (!modal) return;
      resetModalState(modal);
      closeModal(modal);
    });

    document.addEventListener('keydown', handleGlobalKeydown);
  }

  function init() {
    cacheDom();
    schemeQuery = typeof global.matchMedia === 'function'
      ? global.matchMedia('(prefers-color-scheme: dark)')
      : null;
    telegram = global.Telegram && global.Telegram.WebApp ? global.Telegram.WebApp : null;
    if (telegram) {
      try {
        if (typeof telegram.ready === 'function') telegram.ready();
        if (typeof telegram.expand === 'function') telegram.expand();
        if (typeof telegram.onEvent === 'function') {
          telegram.onEvent('themeChanged', applySystemTheme);
          telegram.onEvent('safeAreaChanged', applyTelegramInsets);
          telegram.onEvent('contentSafeAreaChanged', applyTelegramInsets);
          telegram.onEvent('viewportChanged', applyTelegramInsets);
        }
      } catch (error) {
        /* вне Telegram методы недоступны */
      }
    }
    applySystemTheme();
    applyTelegramInsets();

    state.cloudEnabled = STORAGE.isCloudEnabled();
    var local = null;
    try {
      local = STORAGE.readLocal();
    } catch (error) {
      local = null;
    }
    if (local) {
      state.tasks = local.tasks;
      state.links = local.links;
    }
    /* Возвращаем категорию, фильтр по дню (с выбранной датой) и
       свёрнутость секции «Выполненные», которые были в прошлый раз. */
    state.category = storedCategory();
    var savedDate = storedDateFilter();
    state.dateFilter = savedDate.filter;
    state.selectedDate = savedDate.date;
    state.doneCollapsed = storedDoneCollapsed();

    bindEvents();
    STORAGE.onStatus(updateSyncStatus);
    updateSyncStatus(state.cloudEnabled ? 'pending' : 'local');

    setView('tasks');
    renderLinks();
    render();

    if (schemeQuery) {
      if (typeof schemeQuery.addEventListener === 'function') {
        schemeQuery.addEventListener('change', applySystemTheme);
      } else if (typeof schemeQuery.addListener === 'function') {
        schemeQuery.addListener(applySystemTheme);
      }
    }

    if (state.cloudEnabled) {
      var syncRevision = state.revision;
      STORAGE.syncCloud(local).then(function (result) {
        if (!result || result.source !== 'cloud') return;
        /* Пока читали облако, пользователь мог уже изменить данные.
           Не затираем их и возвращаем актуальную локальную версию. */
        if (state.revision !== syncRevision) {
          STORAGE.saveTasks(state.tasks, state.links);
          return;
        }
        state.tasks = result.tasks || [];
        state.links = result.links || [];
        renderLinks();
        render();
        showToast('Данные загружены из облака');
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
