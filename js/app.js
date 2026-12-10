/*!
 * TaskTracker — логика приложения и рендер.
 * Работает поверх window.TaskStorage (localStorage + Telegram CloudStorage).
 */
(function () {
  'use strict';

  var STORAGE = window.TaskStorage;

  var URGENCY_ORDER = ['urgent', 'wait', 'someday'];
  var URGENCY_LABELS = {
    urgent: 'Срочно',
    wait: 'Подождёт',
    someday: 'В долгий ящик'
  };
  var URGENCY_RANK = { urgent: 0, wait: 1, someday: 2 };
  var PRESET_CATEGORIES = ['Работа', 'Личное', 'Идеи'];
  var DEFAULT_URGENCY = 'urgent';
  var DEFAULT_CATEGORY = 'Работа';
  var FALLBACK_CATEGORY = 'Без категории';
  var UNDO_TIMEOUT = 3000;
  var MAX_TITLE = 120;
  var MAX_NOTE = 240;
  var MAX_CATEGORY = 24;

  var ICON_EDIT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
  var ICON_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>';

  var state = {
    tasks: [],
    filterUrgency: 'all',
    filterCategory: 'all',
    query: '',
    draft: { urgency: DEFAULT_URGENCY, category: DEFAULT_CATEGORY, custom: '' },
    editingId: null,
    doneCollapsed: false,
    pulseId: null,
    freshId: null,
    revision: 0,
    cloudEnabled: false
  };

  var dom = {};
  var pendingDelete = null;
  var pendingImport = null;
  var toastTimer = null;
  var toastHideTimer = null;
  var searchTimer = null;
  var categoryOptionsSignature = '';
  var toastActionHandler = null;

  /* ---------------- Telegram ---------------- */

  function telegram() {
    try {
      return window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
    } catch (e) {
      return null;
    }
  }

  function initTelegram() {
    var wa = telegram();
    if (!wa) {
      applyFallbackTheme();
      updateSyncStatus('local');
      return;
    }

    try {
      if (typeof wa.ready === 'function') wa.ready();
    } catch (e) { /* ignore */ }
    try {
      if (typeof wa.expand === 'function') wa.expand();
    } catch (e) { /* ignore */ }

    applyTelegramTheme(wa);
    applyTelegramInsets(wa);

    try {
      if (typeof wa.onEvent === 'function') {
        wa.onEvent('themeChanged', function () {
          applyTelegramTheme(wa);
        });
        wa.onEvent('safeAreaChanged', function () {
          applyTelegramInsets(wa);
        });
        wa.onEvent('contentSafeAreaChanged', function () {
          applyTelegramInsets(wa);
        });
        wa.onEvent('viewportChanged', function () {
          applyTelegramInsets(wa);
        });
      }
    } catch (e) { /* ignore */ }

    state.cloudEnabled = !!(STORAGE && STORAGE.isCloudEnabled && STORAGE.isCloudEnabled());
  }

  function applyTelegramTheme(wa) {
    var scheme = wa && wa.colorScheme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', scheme);
    updateThemeMeta();

    var styles = window.getComputedStyle(document.documentElement);
    var background = (styles.getPropertyValue('--tg-theme-bg-color') || '').trim()
      || (scheme === 'dark' ? '#0f141b' : '#eef1f6');

    try {
      if (typeof wa.setHeaderColor === 'function') wa.setHeaderColor(background);
    } catch (e) { /* ignore */ }
    try {
      if (typeof wa.setBackgroundColor === 'function') wa.setBackgroundColor(background);
    } catch (e) { /* ignore */ }
  }

  function insetValue(source, edge) {
    if (!source) return 0;
    var value = Number(source[edge]);
    return isFinite(value) && value > 0 ? Math.round(value) : 0;
  }

  /* Bot API 8.0: status bar (safeAreaInset) + кнопки Telegram
     (contentSafeAreaInset). На Android env(safe-area-inset-top) = 0,
     поэтому без этого шапка уезжает под «Закрыть» и системную строку. */
  function applyTelegramInsets(wa) {
    var safe = wa && wa.safeAreaInset;
    var content = wa && wa.contentSafeAreaInset;
    if (!safe && !content) return;

    var root = document.documentElement;
    var top = insetValue(safe, 'top') + insetValue(content, 'top');
    var bottom = insetValue(safe, 'bottom') + insetValue(content, 'bottom');
    root.style.setProperty('--tg-safe-top', top + 'px');
    root.style.setProperty('--tg-safe-bottom', bottom + 'px');
  }

  function applyFallbackTheme() {
    var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    var apply = function () {
      document.documentElement.setAttribute('data-theme', mq && mq.matches ? 'dark' : 'light');
      updateThemeMeta();
    };
    apply();
    if (mq) {
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', apply);
      else if (typeof mq.addListener === 'function') mq.addListener(apply);
    }
  }

  function updateThemeMeta() {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return;
    var styles = window.getComputedStyle(document.documentElement);
    var bg = (styles.getPropertyValue('--tg-theme-bg-color') || '').trim();
    if (bg) meta.setAttribute('content', bg);
  }

  function haptic(kind) {
    var wa = telegram();
    var hf = wa && wa.HapticFeedback;
    if (!hf) return;
    try {
      if (kind === 'done') hf.notificationOccurred('success');
      else if (kind === 'delete') hf.notificationOccurred('warning');
      else if (kind === 'error') hf.notificationOccurred('error');
      else if (kind === 'select') hf.selectionChanged();
      else if (kind === 'soft') hf.impactOccurred('soft');
      else hf.impactOccurred('light');
    } catch (e) { /* ignore */ }
  }

  /* ---------------- Запуск ---------------- */

  function boot() {
    cacheDom();
    initTelegram();
    bindEvents();
    renderUrgencyPicker();
    renderCategoryPicker();
    bootstrapStorage();
  }

  function cacheDom() {
    var ids = [
      'syncPill', 'syncLabel',
      'exportBtn', 'importBtn', 'importFile',
      'taskForm', 'taskTitle', 'taskNote', 'urgencyPicker', 'categoryPicker',
      'customCategoryWrap', 'taskCustomCategory',
      'urgencyTabs', 'searchInput', 'searchClear', 'categoryFilter',
      'listTitle', 'activeCount', 'taskList', 'emptyState', 'emptyTitle', 'emptyText',
      'doneSection', 'doneToggle', 'doneCount', 'doneList',
      'footnote', 'categorySuggestions',
      'exportModal', 'exportText', 'copyExportBtn', 'downloadExportBtn',
      'importModal', 'importSummary', 'importMergeBtn', 'importReplaceBtn',
      'toast', 'toastText', 'toastAction'
    ];
    ids.forEach(function (id) {
      dom[id] = document.getElementById(id);
    });
  }

  function bindEvents() {
    dom.taskForm.addEventListener('submit', onAddSubmit);
    dom.taskTitle.addEventListener('input', function () {
      dom.taskTitle.classList.remove('is-invalid');
    });

    dom.urgencyPicker.addEventListener('click', onUrgencyPickerClick);
    dom.categoryPicker.addEventListener('click', onCategoryPickerClick);
    dom.taskCustomCategory.addEventListener('input', onCustomCategoryInput);

    dom.urgencyTabs.addEventListener('click', onTabClick);
    dom.taskList.addEventListener('click', onListClick);
    dom.doneList.addEventListener('click', onListClick);
    dom.taskList.addEventListener('keydown', onEditorKeydown);
    dom.doneList.addEventListener('keydown', onEditorKeydown);

    dom.searchInput.addEventListener('input', onSearchInput);
    dom.searchClear.addEventListener('click', clearSearch);
    dom.categoryFilter.addEventListener('change', onCategoryFilterChange);
    dom.doneToggle.addEventListener('click', toggleDoneCollapsed);

    dom.exportBtn.addEventListener('click', openExportModal);
    dom.copyExportBtn.addEventListener('click', copyExport);
    dom.downloadExportBtn.addEventListener('click', downloadExport);
    dom.importBtn.addEventListener('click', function () {
      dom.importFile.click();
    });
    dom.importFile.addEventListener('change', onImportFile);
    dom.importMergeBtn.addEventListener('click', function () {
      applyImport('merge');
    });
    dom.importReplaceBtn.addEventListener('click', function () {
      applyImport('replace');
    });

    dom.toastAction.addEventListener('click', onToastAction);

    var closers = document.querySelectorAll('[data-modal-close]');
    for (var i = 0; i < closers.length; i += 1) {
      closers[i].addEventListener('click', closeAllModals);
    }

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') closeAllModals();
    });
  }

  /* ---------------- Хранилище ---------------- */

  function bootstrapStorage() {
    var local = STORAGE.readLocal();
    state.tasks = local ? local.tasks : [];
    render();

    STORAGE.onStatus(updateSyncStatus);

    if (!STORAGE.isCloudEnabled()) {
      updateSyncStatus('local');
      return;
    }

    var revisionAtStart = state.revision;

    STORAGE.syncCloud(local).then(function (result) {
      if (result && result.tasks && state.revision === revisionAtStart) {
        state.tasks = result.tasks;
        render();
      }
    }).catch(function (error) {
      console.warn('[TaskTracker] sync error', error);
    });
  }

  function persist() {
    state.revision += 1;
    STORAGE.saveTasks(state.tasks);
  }

  function updateSyncStatus(status) {
    if (!dom.syncPill) return;
    var labels = {
      local: 'Локально',
      pending: 'Синхронизация…',
      synced: 'Облако',
      error: 'Облако недоступно'
    };
    var titles = {
      local: 'Данные хранятся в localStorage',
      pending: 'Сохраняем в облако Telegram…',
      synced: 'Синхронизировано с облаком Telegram',
      error: 'Не удалось сохранить в облако, данные сохранены локально'
    };
    var next = labels[status] ? status : 'local';
    dom.syncPill.setAttribute('data-state', next);
    dom.syncPill.setAttribute('title', titles[next]);
    dom.syncLabel.textContent = labels[next];
    if (dom.footnote) {
      dom.footnote.textContent = STORAGE.isCloudEnabled()
        ? 'Задачи хранятся локально и синхронизируются с облаком Telegram.'
        : 'Задачи хранятся в этом браузере. В Telegram они дополнительно синхронизируются с облаком.';
    }
  }

  /* ---------------- Расчёт и рендер ---------------- */

  function matchesContext(task) {
    if (state.filterCategory !== 'all' && task.category !== state.filterCategory) {
      return false;
    }
    if (state.query) {
      var haystack = (task.title + ' ' + task.note + ' ' + task.category).toLowerCase();
      if (haystack.indexOf(state.query) < 0) return false;
    }
    return true;
  }

  function urgencyCounts() {
    var counts = { all: 0, urgent: 0, wait: 0, someday: 0 };
    state.tasks.forEach(function (task) {
      if (task.done || !matchesContext(task)) return;
      counts.all += 1;
      counts[task.urgency] += 1;
    });
    return counts;
  }

  function allCategories() {
    var map = {};
    PRESET_CATEGORIES.forEach(function (category) {
      map[category] = true;
    });
    state.tasks.forEach(function (task) {
      if (task.category) map[task.category] = true;
    });
    return Object.keys(map).sort(function (a, b) {
      var indexA = PRESET_CATEGORIES.indexOf(a);
      var indexB = PRESET_CATEGORIES.indexOf(b);
      if (indexA >= 0 || indexB >= 0) {
        return (indexA < 0 ? 99 : indexA) - (indexB < 0 ? 99 : indexB);
      }
      if (a === FALLBACK_CATEGORY) return 1;
      if (b === FALLBACK_CATEGORY) return -1;
      return a.localeCompare(b, 'ru');
    });
  }

  function render() {
    renderTabs();
    renderCategoryFilter();
    renderCategorySuggestions();
    renderCategoryPicker();
    renderLists();
    focusEditor();
  }

  function renderTabs() {
    var counts = urgencyCounts();
    var definitions = [{ key: 'all', label: 'Все' }];
    URGENCY_ORDER.forEach(function (key) {
      definitions.push({ key: key, label: URGENCY_LABELS[key] });
    });

    dom.urgencyTabs.innerHTML = '';
    definitions.forEach(function (def) {
      var active = state.filterUrgency === def.key;
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'tab' + (active ? ' is-active' : '');
      button.dataset.tab = def.key;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', String(active));
      if (def.key !== 'all') button.dataset.urgency = def.key;

      if (def.key !== 'all') {
        var dot = document.createElement('span');
        dot.className = 'tab-dot';
        dot.setAttribute('aria-hidden', 'true');
        button.appendChild(dot);
      }

      var label = document.createElement('span');
      label.textContent = def.label;
      button.appendChild(label);

      var count = document.createElement('span');
      count.className = 'tab-count';
      count.textContent = String(counts[def.key] || 0);
      count.setAttribute('aria-hidden', 'true');
      button.appendChild(count);

      button.setAttribute('aria-label', def.label + ', активных: ' + (counts[def.key] || 0));
      dom.urgencyTabs.appendChild(button);
    });
  }

  function renderCategoryFilter() {
    var categories = allCategories();
    var signature = categories.join('|');

    if (signature !== categoryOptionsSignature) {
      categoryOptionsSignature = signature;

      dom.categoryFilter.innerHTML = '';
      var allOption = document.createElement('option');
      allOption.value = 'all';
      allOption.textContent = 'Все категории';
      dom.categoryFilter.appendChild(allOption);

      categories.forEach(function (category) {
        var option = document.createElement('option');
        option.value = category;
        option.textContent = category;
        dom.categoryFilter.appendChild(option);
      });
    }

    var exists = state.filterCategory === 'all' || categories.indexOf(state.filterCategory) >= 0;
    if (!exists) state.filterCategory = 'all';
    dom.categoryFilter.value = state.filterCategory;
  }

  function renderCategorySuggestions() {
    var categories = allCategories();
    dom.categorySuggestions.innerHTML = '';
    categories.forEach(function (category) {
      var option = document.createElement('option');
      option.value = category;
      dom.categorySuggestions.appendChild(option);
    });
  }

  function renderUrgencyPicker() {
    dom.urgencyPicker.innerHTML = '';
    URGENCY_ORDER.forEach(function (key) {
      var active = state.draft.urgency === key;
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'chip' + (active ? ' is-active' : '');
      button.dataset.urgency = key;
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', String(active));

      var dot = document.createElement('span');
      dot.className = 'dot';
      dot.setAttribute('aria-hidden', 'true');
      button.appendChild(dot);

      var label = document.createElement('span');
      label.textContent = URGENCY_LABELS[key];
      button.appendChild(label);

      dom.urgencyPicker.appendChild(button);
    });
  }

  function renderCategoryPicker() {
    var categories = allCategories().filter(function (category) {
      return category !== FALLBACK_CATEGORY;
    }).slice(0, 6);

    if (state.draft.category && categories.indexOf(state.draft.category) < 0) {
      categories.push(state.draft.category);
    }

    var usingCustom = state.draft.custom.trim().length > 0
      || !dom.customCategoryWrap.classList.contains('hidden');

    dom.categoryPicker.innerHTML = '';
    categories.forEach(function (category) {
      var active = !usingCustom && state.draft.category === category;
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'chip chip--category' + (active ? ' is-active' : '');
      button.dataset.category = category;
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', String(active));
      button.textContent = category;
      dom.categoryPicker.appendChild(button);
    });

    var custom = document.createElement('button');
    custom.type = 'button';
    custom.className = 'chip chip--category chip--custom' + (usingCustom ? ' is-active' : '');
    custom.dataset.custom = 'true';
    custom.setAttribute('role', 'radio');
    custom.setAttribute('aria-checked', String(usingCustom));
    custom.textContent = '+ Своя';
    dom.categoryPicker.appendChild(custom);
  }

  function renderLists() {
    var visible = state.tasks.filter(function (task) {
      if (!matchesContext(task)) return false;
      return state.filterUrgency === 'all' || task.urgency === state.filterUrgency;
    });

    var active = visible.filter(function (task) { return !task.done; }).sort(compareActive);
    var done = visible.filter(function (task) { return task.done; }).sort(compareDone);

    dom.activeCount.textContent = String(active.length);

    dom.taskList.innerHTML = '';
    active.forEach(function (task) {
      dom.taskList.appendChild(createTaskNode(task));
    });

    var hasAnyTasks = state.tasks.length > 0;
    var hasVisible = active.length + done.length > 0;
    dom.emptyState.classList.toggle('hidden', hasVisible);
    if (!hasVisible) {
      dom.emptyTitle.textContent = hasAnyTasks ? 'Ничего не найдено' : 'Пока пусто';
      dom.emptyText.textContent = hasAnyTasks
        ? 'Измените фильтр, категорию или поисковый запрос.'
        : 'Добавьте первую задачу — она появится здесь.';
    }

    dom.doneSection.classList.toggle('hidden', done.length === 0);
    dom.doneCount.textContent = String(done.length);
    dom.doneList.innerHTML = '';
    done.forEach(function (task) {
      dom.doneList.appendChild(createTaskNode(task));
    });
    dom.doneSection.setAttribute('data-collapsed', String(state.doneCollapsed));
    dom.doneToggle.setAttribute('aria-expanded', String(!state.doneCollapsed));
  }

  function compareActive(a, b) {
    var byRank = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
    if (byRank !== 0) return byRank;
    return b.createdAt - a.createdAt;
  }

  function compareDone(a, b) {
    return (b.doneAt || b.createdAt) - (a.doneAt || a.createdAt);
  }

  /* ---------------- Элементы списка ---------------- */

  function createTaskNode(task) {
    if (state.editingId === task.id) return createEditorNode(task);

    var li = document.createElement('li');
    li.className = 'task-item' + (task.done ? ' is-done' : '');
    li.dataset.id = task.id;
    li.dataset.urgency = task.urgency;
    if (state.freshId === task.id) li.classList.add('is-new');
    if (state.pulseId === task.id) li.classList.add('just-toggled');

    var check = document.createElement('button');
    check.type = 'button';
    check.className = 'check';
    check.dataset.action = 'toggle';
    check.setAttribute('role', 'checkbox');
    check.setAttribute('aria-checked', String(task.done));
    check.setAttribute('aria-label', (task.done ? 'Вернуть в активные: ' : 'Отметить выполненной: ') + task.title);

    var body = document.createElement('div');
    body.className = 'task-body';

    var title = document.createElement('p');
    title.className = 'task-title';
    title.textContent = task.title;
    body.appendChild(title);

    if (task.note) {
      var note = document.createElement('p');
      note.className = 'task-note';
      note.textContent = task.note;
      body.appendChild(note);
    }

    var meta = document.createElement('div');
    meta.className = 'task-meta';

    var badge = document.createElement('button');
    badge.type = 'button';
    badge.className = 'badge';
    badge.dataset.action = 'cycle';
    badge.title = 'Сменить срочность';
    badge.setAttribute('aria-label', 'Срочность: ' + URGENCY_LABELS[task.urgency] + '. Нажмите, чтобы изменить');
    badge.textContent = URGENCY_LABELS[task.urgency];
    meta.appendChild(badge);

    var category = document.createElement('span');
    category.className = 'task-cat';
    category.textContent = task.category;
    meta.appendChild(category);

    var time = document.createElement('span');
    time.className = 'task-time';
    time.textContent = task.done
      ? 'выполнено ' + formatRelative(task.doneAt || task.createdAt)
      : formatRelative(task.createdAt);
    meta.appendChild(time);

    body.appendChild(meta);

    var actions = document.createElement('div');
    actions.className = 'task-actions';

    var edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'icon-btn';
    edit.dataset.action = 'edit';
    edit.setAttribute('aria-label', 'Редактировать задачу: ' + task.title);
    edit.innerHTML = ICON_EDIT;
    actions.appendChild(edit);

    var remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-btn icon-btn--danger';
    remove.dataset.action = 'delete';
    remove.setAttribute('aria-label', 'Удалить задачу: ' + task.title);
    remove.innerHTML = ICON_TRASH;
    actions.appendChild(remove);

    li.appendChild(check);
    li.appendChild(body);
    li.appendChild(actions);
    return li;
  }

  function createEditorNode(task) {
    var li = document.createElement('li');
    li.className = 'task-item task-editor';
    li.dataset.id = task.id;
    li.dataset.urgency = task.urgency;

    var titleField = document.createElement('label');
    titleField.className = 'editor-field';
    var titleLabel = document.createElement('span');
    titleLabel.className = 'editor-label';
    titleLabel.textContent = 'Название';
    var titleInput = document.createElement('input');
    titleInput.className = 'input input-sm';
    titleInput.type = 'text';
    titleInput.maxLength = MAX_TITLE;
    titleInput.value = task.title;
    titleInput.autocomplete = 'off';
    titleInput.setAttribute('data-edit-title', '');
    titleField.appendChild(titleLabel);
    titleField.appendChild(titleInput);

    var noteField = document.createElement('label');
    noteField.className = 'editor-field';
    var noteLabel = document.createElement('span');
    noteLabel.className = 'editor-label';
    noteLabel.textContent = 'Заметка';
    var noteInput = document.createElement('input');
    noteInput.className = 'input input-sm';
    noteInput.type = 'text';
    noteInput.maxLength = MAX_NOTE;
    noteInput.value = task.note || '';
    noteInput.autocomplete = 'off';
    noteInput.placeholder = 'Необязательно';
    noteInput.setAttribute('data-edit-note', '');
    noteField.appendChild(noteLabel);
    noteField.appendChild(noteInput);

    var urgencyField = document.createElement('div');
    urgencyField.className = 'editor-field';
    var urgencyLabel = document.createElement('span');
    urgencyLabel.className = 'editor-label';
    urgencyLabel.textContent = 'Срочность';
    urgencyField.appendChild(urgencyLabel);

    var chips = document.createElement('div');
    chips.className = 'editor-chips';
    URGENCY_ORDER.forEach(function (key) {
      var active = task.urgency === key;
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'chip' + (active ? ' is-active' : '');
      button.dataset.urgency = key;
      button.dataset.action = 'edit-urgency';
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', String(active));

      var dot = document.createElement('span');
      dot.className = 'dot';
      dot.setAttribute('aria-hidden', 'true');
      button.appendChild(dot);

      var label = document.createElement('span');
      label.textContent = URGENCY_LABELS[key];
      button.appendChild(label);
      chips.appendChild(button);
    });
    urgencyField.appendChild(chips);

    var categoryField = document.createElement('label');
    categoryField.className = 'editor-field';
    var categoryLabel = document.createElement('span');
    categoryLabel.className = 'editor-label';
    categoryLabel.textContent = 'Категория';
    var categoryInput = document.createElement('input');
    categoryInput.className = 'input input-sm';
    categoryInput.type = 'text';
    categoryInput.maxLength = MAX_CATEGORY;
    categoryInput.value = task.category === FALLBACK_CATEGORY ? '' : task.category;
    categoryInput.placeholder = 'Категория';
    categoryInput.autocomplete = 'off';
    categoryInput.setAttribute('list', 'categorySuggestions');
    categoryInput.setAttribute('data-edit-category', '');
    categoryField.appendChild(categoryLabel);
    categoryField.appendChild(categoryInput);

    var actions = document.createElement('div');
    actions.className = 'editor-actions';

    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn-ghost';
    cancel.dataset.action = 'cancel-edit';
    cancel.textContent = 'Отмена';

    var save = document.createElement('button');
    save.type = 'button';
    save.className = 'btn btn-primary';
    save.dataset.action = 'save-edit';
    save.textContent = 'Сохранить';

    actions.appendChild(cancel);
    actions.appendChild(save);

    li.appendChild(titleField);
    li.appendChild(noteField);
    li.appendChild(urgencyField);
    li.appendChild(categoryField);
    li.appendChild(actions);
    return li;
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(value);
    return String(value).replace(/["\\]/g, '\\$&');
  }

  function focusEditor() {
    if (!state.editingId) return;
    var editor = document.querySelector('.task-editor[data-id="' + cssEscape(state.editingId) + '"]');
    if (!editor) return;
    var input = editor.querySelector('[data-edit-title]');
    if (input && document.activeElement !== input) {
      input.focus();
      try {
        input.setSelectionRange(input.value.length, input.value.length);
      } catch (e) { /* ignore */ }
    }
  }

  function markFresh(id) {
    state.freshId = id;
    window.setTimeout(function () {
      if (state.freshId === id) state.freshId = null;
    }, 400);
  }

  function markPulse(id) {
    state.pulseId = id;
    window.setTimeout(function () {
      if (state.pulseId !== id) return;
      state.pulseId = null;
      var node = document.querySelector('.task-item[data-id="' + cssEscape(id) + '"]');
      if (node) node.classList.remove('just-toggled');
    }, 520);
  }

  function scrollToTask(id) {
    var node = document.querySelector('.task-item[data-id="' + cssEscape(id) + '"]');
    if (!node || typeof node.scrollIntoView !== 'function') return;
    window.setTimeout(function () {
      node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 40);
  }

  function formatRelative(timestamp) {
    var ts = Number(timestamp);
    if (!ts) return '';
    var diff = Math.max(0, Date.now() - ts);
    var minute = 60000;
    var hour = 3600000;
    var day = 86400000;

    if (diff < 45000) return 'только что';
    if (diff < hour) return Math.max(1, Math.round(diff / minute)) + ' мин назад';
    if (diff < day) return Math.round(diff / hour) + ' ч назад';
    if (diff < 2 * day) return 'вчера';

    var date = new Date(ts);
    var sameYear = date.getFullYear() === new Date().getFullYear();
    try {
      return date.toLocaleDateString('ru-RU', sameYear
        ? { day: 'numeric', month: 'short' }
        : { day: 'numeric', month: 'short', year: 'numeric' });
    } catch (e) {
      return date.toLocaleDateString();
    }
  }

  /* ---------------- Обработчики: добавление и фильтры ---------------- */

  function onAddSubmit(event) {
    event.preventDefault();
    var title = dom.taskTitle.value.trim();

    if (!title) {
      dom.taskTitle.classList.remove('is-invalid');
      void dom.taskTitle.offsetWidth;
      dom.taskTitle.classList.add('is-invalid');
      dom.taskTitle.focus();
      haptic('error');
      return;
    }

    var custom = dom.taskCustomCategory.value.trim().slice(0, MAX_CATEGORY);
    var category = custom || state.draft.category || FALLBACK_CATEGORY;

    var task = {
      id: STORAGE.uid(),
      title: title.slice(0, MAX_TITLE),
      note: dom.taskNote.value.trim().slice(0, MAX_NOTE),
      urgency: state.draft.urgency,
      category: category,
      done: false,
      createdAt: Date.now(),
      doneAt: null
    };

    state.tasks.push(task);
    dom.taskTitle.value = '';
    dom.taskNote.value = '';
    dom.taskTitle.classList.remove('is-invalid');

    if (custom) state.draft.category = custom;
    resetCustomCategory();

    persist();
    ensureTaskVisible(task);
    markFresh(task.id);
    render();
    scrollToTask(task.id);
    haptic('add');
  }

  function resetCustomCategory() {
    state.draft.custom = '';
    dom.taskCustomCategory.value = '';
    dom.customCategoryWrap.classList.add('hidden');
  }

  function onUrgencyPickerClick(event) {
    var button = event.target.closest('[data-urgency]');
    if (!button) return;
    state.draft.urgency = button.dataset.urgency;
    renderUrgencyPicker();
    haptic('select');
  }

  function onCategoryPickerClick(event) {
    var button = event.target.closest('.chip');
    if (!button) return;

    if (button.dataset.custom === 'true') {
      dom.customCategoryWrap.classList.remove('hidden');
      renderCategoryPicker();
      try {
        dom.taskCustomCategory.focus();
      } catch (e) { /* ignore */ }
      haptic('select');
      return;
    }

    state.draft.category = button.dataset.category;
    resetCustomCategory();
    renderCategoryPicker();
    haptic('select');
  }

  function onCustomCategoryInput() {
    state.draft.custom = dom.taskCustomCategory.value;
    renderCategoryPicker();
  }

  function ensureTaskVisible(task) {
    var changed = false;

    if (state.filterUrgency !== 'all' && state.filterUrgency !== task.urgency) {
      state.filterUrgency = 'all';
      changed = true;
    }
    if (state.filterCategory !== 'all' && state.filterCategory !== task.category) {
      state.filterCategory = 'all';
      changed = true;
    }
    if (state.query) {
      state.query = '';
      dom.searchInput.value = '';
      dom.searchClear.classList.add('hidden');
      changed = true;
    }

    if (changed) {
      showToast('Фильтры сброшены, чтобы показать новую задачу');
    }
  }

  function onTabClick(event) {
    var button = event.target.closest('[data-tab]');
    if (!button) return;
    var next = button.dataset.tab;
    if (state.filterUrgency === next) return;
    state.filterUrgency = next;
    state.editingId = null;
    render();
    haptic('select');
  }

  function onCategoryFilterChange() {
    state.filterCategory = dom.categoryFilter.value || 'all';
    state.editingId = null;
    render();
    haptic('select');
  }

  function onSearchInput() {
    dom.searchClear.classList.toggle('hidden', dom.searchInput.value.length === 0);
    if (searchTimer) window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(function () {
      searchTimer = null;
      state.query = dom.searchInput.value.trim().toLowerCase();
      state.editingId = null;
      render();
    }, 140);
  }

  function clearSearch() {
    dom.searchInput.value = '';
    dom.searchClear.classList.add('hidden');
    state.query = '';
    state.editingId = null;
    render();
    try {
      dom.searchInput.focus();
    } catch (e) { /* ignore */ }
  }

  function toggleDoneCollapsed() {
    state.doneCollapsed = !state.doneCollapsed;
    render();
    haptic('select');
  }

  /* ---------------- Обработчики: задачи ---------------- */

  function findTask(id) {
    for (var i = 0; i < state.tasks.length; i += 1) {
      if (state.tasks[i].id === id) return state.tasks[i];
    }
    return null;
  }

  function onListClick(event) {
    var item = event.target.closest('.task-item');
    if (!item || !item.dataset.id) return;
    var actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;

    var id = item.dataset.id;
    var action = actionEl.dataset.action;

    if (action === 'toggle') toggleTask(id);
    else if (action === 'cycle') cycleUrgency(id);
    else if (action === 'edit') startEdit(id);
    else if (action === 'delete') deleteTask(id);
    else if (action === 'cancel-edit') cancelEdit();
    else if (action === 'save-edit') saveEdit(id, item);
    else if (action === 'edit-urgency') selectEditorUrgency(item, actionEl);
  }

  function onEditorKeydown(event) {
    var editor = event.target.closest('.task-editor');
    if (!editor) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelEdit();
      return;
    }
    if (event.key === 'Enter' && event.target.tagName === 'INPUT') {
      event.preventDefault();
      saveEdit(editor.dataset.id, editor);
    }
  }

  function selectEditorUrgency(item, activeButton) {
    var buttons = item.querySelectorAll('[data-action="edit-urgency"]');
    for (var i = 0; i < buttons.length; i += 1) {
      var button = buttons[i];
      var on = button === activeButton;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-checked', String(on));
    }
    haptic('select');
  }

  function toggleTask(id) {
    var task = findTask(id);
    if (!task) return;
    task.done = !task.done;
    task.doneAt = task.done ? Date.now() : null;
    if (state.editingId === id) state.editingId = null;
    markPulse(id);
    persist();
    render();
    haptic(task.done ? 'done' : 'soft');
  }

  function cycleUrgency(id) {
    var task = findTask(id);
    if (!task) return;
    var index = URGENCY_ORDER.indexOf(task.urgency);
    task.urgency = URGENCY_ORDER[(index + 1) % URGENCY_ORDER.length];
    markPulse(id);
    persist();
    render();
    haptic('select');
  }

  function startEdit(id) {
    if (state.editingId === id) return;
    state.editingId = id;
    render();
    haptic('soft');
  }

  function cancelEdit() {
    if (!state.editingId) return;
    state.editingId = null;
    render();
    haptic('soft');
  }

  function saveEdit(id, item) {
    var task = findTask(id);
    if (!task) {
      state.editingId = null;
      render();
      return;
    }

    var titleInput = item.querySelector('[data-edit-title]');
    var noteInput = item.querySelector('[data-edit-note]');
    var categoryInput = item.querySelector('[data-edit-category]');
    var activeUrgency = item.querySelector('[data-action="edit-urgency"].is-active');
    var title = titleInput ? titleInput.value.trim() : '';

    if (!title) {
      if (titleInput) {
        titleInput.classList.remove('is-invalid');
        void titleInput.offsetWidth;
        titleInput.classList.add('is-invalid');
        titleInput.focus();
      }
      haptic('error');
      return;
    }

    task.title = title.slice(0, MAX_TITLE);
    task.note = noteInput ? noteInput.value.trim().slice(0, MAX_NOTE) : '';
    task.category = ((categoryInput ? categoryInput.value : '').trim().slice(0, MAX_CATEGORY)) || FALLBACK_CATEGORY;
    if (activeUrgency) task.urgency = activeUrgency.dataset.urgency;

    state.editingId = null;
    persist();
    ensureTaskVisible(task);
    markPulse(id);
    render();
    haptic('add');
  }

  function deleteTask(id) {
    var index = -1;
    for (var i = 0; i < state.tasks.length; i += 1) {
      if (state.tasks[i].id === id) {
        index = i;
        break;
      }
    }
    if (index < 0) return;

    if (pendingDelete) commitPendingDelete();

    var task = state.tasks.splice(index, 1)[0];
    if (state.editingId === id) state.editingId = null;

    pendingDelete = {
      task: task,
      index: index,
      timer: window.setTimeout(function () {
        pendingDelete = null;
        hideToast();
      }, UNDO_TIMEOUT)
    };

    persist();
    render();
    haptic('delete');
    showToast('Удалено: «' + truncate(task.title, 42) + '»', 'Отменить', undoDelete);
  }

  function undoDelete() {
    if (!pendingDelete) return;
    window.clearTimeout(pendingDelete.timer);

    var entry = pendingDelete;
    pendingDelete = null;
    var index = Math.min(entry.index, state.tasks.length);
    state.tasks.splice(index, 0, entry.task);

    persist();
    markPulse(entry.task.id);
    render();
    hideToast();
    haptic('soft');
  }

  function commitPendingDelete() {
    if (!pendingDelete) return;
    window.clearTimeout(pendingDelete.timer);
    pendingDelete = null;
    hideToast();
  }

  function onToastAction() {
    var handler = toastActionHandler;
    if (handler) {
      toastActionHandler = null;
      handler();
      return;
    }
    hideToast();
  }

  function truncate(text, limit) {
    var value = String(text || '');
    return value.length > limit ? value.slice(0, limit - 1) + '…' : value;
  }

  /* ---------------- Тосты ---------------- */

  function showToast(message, actionLabel, actionFn, autoHideMs) {
    if (toastTimer) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (toastHideTimer) {
      window.clearTimeout(toastHideTimer);
      toastHideTimer = null;
    }

    dom.toastText.textContent = message;
    toastActionHandler = typeof actionFn === 'function' ? actionFn : null;

    if (actionLabel && toastActionHandler) {
      dom.toastAction.textContent = actionLabel;
      dom.toastAction.hidden = false;
      dom.toastAction.classList.remove('hidden');
    } else {
      dom.toastAction.hidden = true;
      dom.toastAction.classList.add('hidden');
    }

    dom.toast.hidden = false;
    void dom.toast.offsetWidth;
    dom.toast.classList.add('is-visible');

    var duration = typeof autoHideMs === 'number'
      ? autoHideMs
      : (toastActionHandler ? 0 : 2400);

    if (duration > 0) {
      toastTimer = window.setTimeout(function () {
        toastTimer = null;
        hideToast();
      }, duration);
    }
  }

  function hideToast() {
    if (toastTimer) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (toastHideTimer) {
      window.clearTimeout(toastHideTimer);
      toastHideTimer = null;
    }
    toastActionHandler = null;
    dom.toast.classList.remove('is-visible');
    toastHideTimer = window.setTimeout(function () {
      toastHideTimer = null;
      if (!dom.toast.classList.contains('is-visible')) dom.toast.hidden = true;
    }, 220);
  }

  /* ---------------- Модальные окна ---------------- */

  function openModal(modal) {
    if (!modal) return;
    closeAllModals();
    modal.hidden = false;
    document.body.classList.add('modal-open');
  }

  function closeAllModals() {
    var modals = document.querySelectorAll('.modal');
    for (var i = 0; i < modals.length; i += 1) {
      modals[i].hidden = true;
    }
    document.body.classList.remove('modal-open');
    if (dom.importFile) dom.importFile.value = '';
  }

  function openExportModal() {
    dom.exportText.value = STORAGE.serialize(state.tasks);
    openModal(dom.exportModal);
    haptic('select');
  }

  function copyExport() {
    STORAGE.copyText(dom.exportText.value).then(function (ok) {
      if (ok) {
        showToast('JSON скопирован в буфер обмена');
        haptic('done');
      } else {
        showToast('Не удалось скопировать — выделите текст вручную');
        haptic('error');
      }
    });
  }

  function downloadExport() {
    var date = new Date();
    var stamp = date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
    var ok = STORAGE.downloadText('tasktracker-backup-' + stamp + '.json', dom.exportText.value);
    if (ok) {
      showToast('Файл сохранён');
      haptic('done');
    } else {
      showToast('Скачивание недоступно — скопируйте JSON');
      haptic('error');
    }
  }

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function onImportFile() {
    var file = dom.importFile.files && dom.importFile.files[0];
    if (!file) return;

    var reader = new FileReader();
    reader.onload = function () {
      try {
        pendingImport = STORAGE.parseImport(String(reader.result || ''));
        dom.importSummary.textContent = 'Найдено задач: ' + pendingImport.length
          + '. Добавить их к текущим или заменить все задачи?';
        openModal(dom.importModal);
        haptic('select');
      } catch (error) {
        pendingImport = null;
        showToast(error && error.message ? error.message : 'Не удалось прочитать файл');
        haptic('error');
      }
      dom.importFile.value = '';
    };
    reader.onerror = function () {
      showToast('Не удалось прочитать файл');
      haptic('error');
      dom.importFile.value = '';
    };
    reader.readAsText(file);
  }

  function applyImport(mode) {
    if (!pendingImport || !pendingImport.length) {
      closeAllModals();
      return;
    }

    var imported = pendingImport;
    pendingImport = null;
    var added = 0;
    var updated = 0;

    if (mode === 'replace') {
      state.tasks = imported.slice();
      added = imported.length;
    } else {
      var map = {};
      state.tasks.forEach(function (task) {
        map[task.id] = task;
      });
      imported.forEach(function (task) {
        var existing = map[task.id];
        if (existing) {
          existing.title = task.title;
          existing.note = task.note;
          existing.urgency = task.urgency;
          existing.category = task.category;
          existing.done = task.done;
          existing.createdAt = task.createdAt;
          existing.doneAt = task.doneAt;
          updated += 1;
        } else {
          state.tasks.push(task);
          map[task.id] = task;
          added += 1;
        }
      });
    }

    state.editingId = null;
    state.filterUrgency = 'all';
    state.filterCategory = 'all';
    state.query = '';
    dom.searchInput.value = '';
    dom.searchClear.classList.add('hidden');

    persist();
    render();
    closeAllModals();

    var message = mode === 'replace'
      ? 'Заменено задач: ' + added
      : 'Добавлено: ' + added + (updated ? ', обновлено: ' + updated : '');
    showToast(message);
    haptic('done');
  }

  /* ---------------- Старт ---------------- */

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
