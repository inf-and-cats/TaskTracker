# TaskTracker — контекст проекта

> Служебный файл для продолжения работы (включая новые сессии ИИ).
> Обновлён: 10.12.2026. Статус: MVP реализован, проверен и задеплоен.

## 1. Суть и ограничения

Минималистичный трекер задач для телефона: быстрый ввод, три уровня срочности,
простые категории. Работает в браузере и как Telegram Mini App.

Жёсткие рамки, которые нельзя нарушать без явного запроса:

- только vanilla HTML + CSS + ES6 (фактически ES5-стиль: `var`, IIFE, `function`);
- **никаких сборщиков, npm-зависимостей, фреймворков и шаблонов**;
- скрипты подключены классическими `<script src>` (не `type="module"`) —
  чтобы работало и с `file://`, и на GitHub Pages без CORS-проблем;
- статика для GitHub Pages: `index.html` в корне, относительные пути;
- мобильный-first, тач-цели 38–44px, safe-area, тёмная/светлая тема;
- интерфейс на русском, комментарии в коде на русском.

## 2. Структура

| Путь | Назначение |
| --- | --- |
| `index.html` | Разметка: шапка со статусом синхронизации, форма добавления, табы срочности, поиск, фильтр категорий, списки активных/выполненных, модалки экспорта/импорта, тост |
| `css/style.css` | Все стили: токены темы (CSS-переменные + `--tg-theme-*`), компоненты, адаптив, анимации |
| `js/storage.js` | Слой хранения: localStorage, Telegram CloudStorage, нормализация, экспорт/импорт, статусы |
| `js/app.js` | Состояние, рендер, обработчики, тема, haptics, тосты, модалки |
| `CONTEXT.md` | Этот файл |
| `.nojekyll` | Отключает Jekyll на GitHub Pages: сайт публикуется как есть, без плагинов и запросов к `api.github.com` |

Порядок подключения в `index.html`: Telegram SDK → инлайн-скрипт выбора темы →
`css/style.css` → в конце `body`: `js/storage.js`, затем `js/app.js`.

## 3. Модель данных

Задача:

```js
{
  id: "uuid",              // crypto.randomUUID(), иначе фолбэк
  title: "...",            // ≤ 120 символов, обязательное
  note: "...",             // ≤ 240 символов, может быть пустым
  urgency: "urgent",       // urgent | wait | someday
  category: "Работа",      // ≤ 24 символов, пустая → "Без категории"
  done: false,
  createdAt: 1730000000000,
  doneAt: null             // timestamp или null
}
```

Константы (`app.js`): `PRESET_CATEGORIES = ['Работа', 'Личное', 'Идеи']`,
`DEFAULT_URGENCY = 'urgent'`, `DEFAULT_CATEGORY = 'Работа'`,
`FALLBACK_CATEGORY = 'Без категории'`, `UNDO_TIMEOUT = 3000`,
`MAX_TITLE = 120`, `MAX_NOTE = 240`, `MAX_CATEGORY = 24`.

Порядок срочности: `URGENCY_ORDER = ['urgent', 'wait', 'someday']`
(цикл по клику на бейдж идёт в этом же порядке).

Формат сохраняемого payload:

```js
{ app: "tasktracker", version: 1, updatedAt: <ms>, tasks: [...] }
```

Экспорт дополнительно содержит `exportedAt` в ISO-формате.

## 4. Хранение и синхронизация (`js/storage.js`)

Ключи:

- localStorage: `tasktracker.v1.payload`;
- CloudStorage: мета `tasktracker_v1_meta`, чанки `tasktracker_v1_c0 … c9`.

Константы: `SCHEMA_VERSION = 1`, `CHUNK_SIZE = 2000` символов,
`MAX_CHUNKS = 10` (ограничение `CloudStorage.getItems` — 10 ключей),
`CLOUD_TIMEOUT = 6000`, `WRITE_DEBOUNCE = 700`.

Правила:

- Запись всегда идёт в localStorage, затем (если доступно облако) в очередь
  с дебаунсом; статусы: `local | pending | synced | error`.
- Облако включено только если есть `WebApp.CloudStorage` **и** непустой
  `initData` — в обычном браузере синхронизация не запускается.
- Данные в облаке режутся по code points (`Array.from`) и пишутся
  последовательно; мета пишется последней (count + updatedAt).
- Конфликт решается по `updatedAt`: свежая копия побеждает. При старте
  `syncCloud(local)` возвращает облачные задачи, и `app.js` применяет их,
  только если `state.revision` не изменился, пока шёл запрос.
- `pagehide` и `visibilitychange → hidden` вызывают `flush()` (дописать очередь).
- Ёмкость облака ≈ 20 000 символов суммарно (~100–150 задач). Локально
  ограничений практически нет.

Публичный API `window.TaskStorage`: `LOCAL_KEY`, `uid`, `isCloudEnabled`,
`getStatus`, `onStatus`, `readLocal`, `saveTasks`, `syncCloud`, `flush`,
`serialize`, `parseImport`, `copyText`, `downloadText`, `normalizeTasks`.

## 5. Поведение интерфейса (`js/app.js`)

- Состояние в `state`: задачи, фильтры (`filterUrgency`, `filterCategory`,
  `query`), черновик формы, `editingId`, `doneCollapsed`, `revision`, флаги анимаций.
- Рендер: `render()` → табы → фильтр категорий → datalist → пикер категорий →
  списки → фокус в редактор. Табы перерисовываются полностью (счётчики только
  по активным задачам).
- Сортировка: активные — по срочности (`urgent → wait → someday`), затем
  новые сверху (`createdAt` desc); выполненные — по `doneAt` desc.
- Делегирование кликов по `[data-action]`: `toggle`, `cycle`, `edit`, `delete`,
  `cancel-edit`, `save-edit`, `edit-urgency`.
- Редактирование — инлайн внутри списка (не модалка): поля «Название»,
  «Заметка», категория, чипы срочности; Enter сохраняет, Esc отменяет.
- Удаление без `confirm`: тост «Задача удалена» + «Отменить» на 3 секунды.
  Кнопка тоста управляется и атрибутом `hidden`, и классом (был баг — исправлен).
- Поиск с дебаунсом, ищет по названию, заметке и категории; пустые состояния
  различают «Пока пусто» и «Ничего не найдено».
- Выполненные — сворачиваемая секция (`data-collapsed` + `aria-expanded`).
- Экспорт: модалка с JSON, «Копировать», «Скачать .json».
- Импорт: файл → превью → «Добавить к текущим» (merge по id) или «Заменить все»;
  мусорные записи отбрасываются нормализацией.

## 6. Telegram Mini App

- `ready()`, `expand()` — только при наличии SDK.
- Тема: `colorScheme` → `data-theme`, запись `--tg-theme-*` в CSS-переменные,
  обработчик `themeChanged`; мета `theme-color` обновляется.
- Безопасные зоны: `safeAreaInset` (статус-бар) + `contentSafeAreaInset`
  (кнопки Telegram «Закрыть»/меню, Bot API 8.0) суммируются в `--tg-safe-top`
  и `--tg-safe-bottom` в `applyTelegramInsets`; обновление по событиям
  `safeAreaChanged`, `contentSafeAreaChanged`, `viewportChanged`.
  Верхний отступ живёт в `.topbar` (`max(env(safe-area-inset-top), --tg-safe-top) + 8px`),
  а не в `.app`, чтобы sticky-шапка не уезжала под статус-бар при прокрутке.
  Без этого на Android (`env(safe-area-inset-top) = 0`) заголовок и кнопки
  «Экспорт»/«Импорт» перекрываются интерфейсом Telegram.
- Без Telegram: тема по `prefers-color-scheme`, с отслеживанием изменений.
- Haptics: `impactOccurred` при добавлении, `notificationOccurred` при
  выполнении/удалении (мягкие фолбэки, ошибки не пробрасываются).

## 7. Соглашения кода

- Каждый JS-файл — IIFE со `'use strict'`, без глобальных утечек кроме
  `window.TaskStorage`.
- `var` + `function` (не `let/const/arrow`) — сознательно, для единообразия
  и старых WebView; `dataset`, `classList`, `Promise` использовать можно.
- Текст в DOM — только через `textContent`; иконки — инлайн-SVG строками.
- CSS: БЭМ-подобные классы (`block__element`, `block--modifier`), состояния
  `is-*`/`has-*`, тема через `data-theme="dark|light"` на `<html>`.
- Все пользовательские строки — на русском; никакого lorem ipsum.

## 8. Запуск и проверка

Локально (рекомендуется, чтобы Telegram SDK вёл себя как на Pages):

```powershell
cd f:\TaskTracker
python -m http.server 8000
# открыть http://localhost:8000/
```

Либо просто открыть `index.html` — скрипты классические, приложение работает
и с `file://` (Telegram-синхронизация при этом отключена).

Ручной чек-лист: добавить задачу → выполнить/вернуть → сменить срочность
кликом по бейджу → отредактировать (Enter/Esc) → своя категория → поиск →
фильтры → удалить и нажать «Отменить» → экспорт JSON → импорт с заменой →
перезагрузить и убедиться, что данные на месте.

Автотестов в репозитории нет: разовый smoke-набор на headless Chrome
(37 проверок) использовался при разработке и был удалён. Если понадобится
снова — поднимать отдельно и не коммитить артефакты.

## 9. Деплой

- GitHub: `https://github.com/inf-and-cats/TaskTracker`, ветка `main`.
- В корне обязателен `.nojekyll`: без него Pages запускает Jekyll, и сборка
  может падать на `jekyll-github-metadata` (запрос к `api.github.com`
  возвращает 503 — сбой на стороне GitHub, к коду отношения не имеет).
  С `.nojekyll` файлы публикуются как статика.
- Pages: Settings → Pages → Deploy from a branch → `main` / `/ (root)` →
  `https://inf-and-cats.github.io/TaskTracker/`.
- Telegram: в @BotFather указать Web App URL (или menu button) на адрес Pages.

## 10. Известные ограничения и хвосты

- Облако Telegram ограничено ~20 000 символов; при переполнении запись
  отклоняется, локальные данные при этом целы (статус `error`).
- В Telegram WebView скачивание файла может блокироваться — предусмотрена
  кнопка «Копировать».
- В корне остались нулевые `smoke-err.txt` и `smoke-out.html` от тестового
  прогона: их удерживает блокировка среды, они скрыты, добавлены в
  `.git/info/exclude` и в репозиторий не попадают. Удалить вручную после
  перезапуска проводника.
- `state.cloudEnabled` в `app.js` объявлен, но не используется (статус
  берётся из `TaskStorage.getStatus()`).
