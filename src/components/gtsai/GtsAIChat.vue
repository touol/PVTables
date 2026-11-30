<template>
  <div class="gtsai" ref="root">
    <div class="gtsai-head">
      <!-- На собственной странице заголовок уже напечатан шаблоном сайта,
           второй такой же рядом выглядит ошибкой. Список чатов остаётся. -->
      <span v-if="heading !== false" class="gtsai-title">{{ headingText }}</span>
      <!-- Список чатов — своя выпадашка, а не <select>: в системном списке
           не переименовать, не видно дат, и длинные заголовки режутся молча. -->
      <template v-if="history">
        <button
          class="gtsai-switch"
          :class="{ 'gtsai-switch--open': listOpen }"
          :title="currentTitle"
          @click="toggleList"
        >
          <span class="gtsai-switch-text">{{ currentTitle }}</span>
          <span class="gtsai-switch-caret">▾</span>
        </button>
        <button class="gtsai-icon-btn" title="Новый чат" :disabled="busy" @click="newChat">＋</button>
      </template>
    </div>

    <div v-if="listOpen" class="gtsai-list" @keydown.esc="listOpen = false">
      <div v-if="!chats.length" class="gtsai-list-empty">Чатов пока нет</div>
      <template v-for="g in chatGroups" :key="g.label">
        <div class="gtsai-list-group">{{ g.label }}</div>
        <div
          v-for="c in g.items"
          :key="c.id"
          class="gtsai-list-item"
          :class="{ 'gtsai-list-item--on': String(c.id) === String(chatId) }"
          @click="editId !== c.id && pickChat(c.id)"
        >
          <input
            v-if="editId === c.id"
            ref="editInput"
            v-model="editTitle"
            class="gtsai-list-edit"
            maxlength="120"
            @click.stop
            @keydown.enter.prevent="saveTitle(c)"
            @keydown.esc.stop.prevent="editId = 0"
            @blur="saveTitle(c)"
          >
          <template v-else>
            <span class="gtsai-list-title">{{ c.title || ('чат ' + c.id) }}</span>
            <span class="gtsai-list-date">{{ chatDate(c.updatedon) }}</span>
            <button class="gtsai-list-rename" title="Переименовать" @click.stop="startRename(c)">✎</button>
          </template>
        </div>
      </template>
    </div>

    <div class="gtsai-feed" ref="feed">
      <div v-for="(m, i) in messages" :key="i" :class="['gtsai-msg', 'gtsai-' + m.role]">
        <div v-if="m.role === 'user'" class="gtsai-text">{{ m.content }}</div>

        <!-- Разметку рисует готовый MdPreview: таблицы, HTML, формулы,
             диаграммы и кнопка копирования у блоков кода — всё его. -->
        <!-- Готовый файл: ссылка на скачивание. -->
        <a v-else-if="m.role === 'file'" class="gtsai-file-out" :href="m.data.url" target="_blank" rel="noopener">
          <span class="gtsai-file-out-name">{{ m.data.name }}</span>
          <span class="gtsai-file-out-size">{{ kb(m.data.size) }}</span>
          <span class="gtsai-file-out-act">скачать</span>
        </a>

        <div v-else-if="m.role === 'assistant'" class="gtsai-md">
          <!-- Чем модель пользовалась. Показываем ПЕРЕД текстом: строки
               появляются по ходу работы, а текст дописывается под ними, и
               порядок не скачет. Заодно это видимый признак, что ответ ещё
               готовится - ход с инструментами идёт полминуты и дольше. -->
          <div v-if="m.tools && m.tools.length" class="gtsai-tools">
            <div v-for="(t, ti) in m.tools" :key="ti" class="gtsai-tool" :title="toolFull(t)">
              <span class="gtsai-tool-name">{{ t.name }}</span>
              <span v-if="toolArgs(t)" class="gtsai-tool-args">{{ toolArgs(t) }}</span>
            </div>
          </div>
          <Suspense>
            <MdPreview
              :model-value="m.content"
              :theme="scheme"
              language="ru-RU"
              preview-theme="default"
              code-theme="atom"
              :code-fold-able="false"
              no-img-zoom-in
            />
            <template #fallback>
              <div class="gtsai-text">{{ m.content }}</div>
            </template>
          </Suspense>
        </div>

        <!-- Правка ждёт подтверждения: сначала показываем, что изменится, и
             только потом пишем. Применяет сервер по pending_id — браузер не
             присылает, что менять. -->
        <div v-else-if="m.role === 'confirm'" class="gtsai-card">
          <div class="gtsai-card-head">
            {{ m.data.action === 'update' ? 'Изменить строк' : 'Создать строк' }}:
            {{ m.data.diff.length }} в «{{ m.data.table }}»
          </div>
          <div v-if="m.data.reason" class="gtsai-card-reason">{{ m.data.reason }}</div>
          <table class="gtsai-diff">
            <tr v-for="(row, i) in m.data.diff" :key="i">
              <td class="gtsai-diff-id">{{ row.id ? '#' + row.id : 'новая' }}</td>
              <td>
                <div v-for="(val, field) in row.will" :key="field">
                  {{ field }}:
                  <template v-if="row.id"><s>{{ fmt(row.was[field]) }}</s> → </template>
                  <b>{{ fmt(val) }}</b>
                </div>
              </td>
            </tr>
          </table>
          <div class="gtsai-card-foot">
            <!-- ⚠️ done хранит null, а не пустую строку: Vue трактует :disabled=""
                 как «отключено» (так же, как HTML), и кнопки были мёртвыми. -->
            <button class="gtsai-btn" :disabled="m.done" @click="apply(m)">Применить</button>
            <button class="gtsai-btn gtsai-secondary" :disabled="m.done" @click="m.done = 'отклонено'">Отклонить</button>
            <span v-if="m.done" class="gtsai-card-state">{{ m.done }}</span>
          </div>
        </div>

        <!-- Записано: остаётся откат одним жестом по batch_id. -->
        <div v-else-if="m.role === 'applied'" class="gtsai-card">
          <div class="gtsai-card-head">
            {{ m.data.action && m.data.action !== 'update' ? 'Создано строк' : 'Изменено строк' }}:
            {{ m.data.updated.length }} в «{{ m.data.table }}»
          </div>
          <div class="gtsai-card-foot">
            <button class="gtsai-btn gtsai-secondary" :disabled="m.done" @click="rollback(m)">Откатить</button>
            <span v-if="m.done" class="gtsai-card-state">{{ m.done }}</span>
          </div>
        </div>

        <div v-else class="gtsai-text">{{ m.content }}</div>
      </div>
      <div v-if="error" class="gtsai-error">{{ error }}</div>
      <div v-if="stale" class="gtsai-notice">
        Чат обновился на сервере, пока страница была открыта. Обновите страницу (F5) — ответы будут с оформлением.
      </div>
    </div>

    <!-- Поле ввода и его кнопки — в одной рамке: так понятнее, что кнопки
         относятся к сообщению, и строка не расползается по ширине панели. -->
    <div class="gtsai-box" :class="{ 'gtsai-box--drop': dragging }"
         @dragover.prevent="dragging = true"
         @dragleave.prevent="dragging = false"
         @drop.prevent="onDrop">
      <!-- Вложения: снимок можно просто вставить из буфера, файл — перетащить
           или выбрать кнопкой. -->
      <div v-if="files.length || progress" class="gtsai-files">
        <span v-for="f in files" :key="f.id" class="gtsai-file">
          {{ f.name }}
          <span class="gtsai-file-size">{{ kb(f.size) }}{{ f.pages ? ', ' + f.pages + ' стр.' : '' }}</span>
          <button class="gtsai-file-x" title="Убрать" @click="dropFile(f)">✕</button>
        </span>
        <!-- Большой файл грузится кусками: видно, сколько осталось, и что
             после загрузки идёт разбор PDF, а не зависание. -->
        <span v-if="progress" class="gtsai-file gtsai-file--progress">
          {{ progress.name }}
          <span class="gtsai-file-size">{{ progress.parsing ? 'разбираю…' : progress.pct + '%' }}</span>
        </span>
      </div>

      <textarea
        ref="input"
        v-model="draft"
        :disabled="busy"
        rows="1"
        placeholder="Спросить ИИ…"
        @input="grow"
        @paste="onPaste"
        @keydown.enter.exact.prevent="send()"
      ></textarea>

      <div class="gtsai-box-foot">
        <button class="gtsai-attach" :disabled="busy || uploading" title="Прикрепить файл или снимок" @click="pick">
          {{ uploading ? '…' : '+' }}
        </button>
        <input ref="picker" type="file" multiple accept="image/*,application/pdf,.xlsx,.xlsm,.xls,.csv,.txt,.md,.markdown,.json,.xml,.yml,.yaml,.log" class="gtsai-picker" hidden @change="onPick">
        <select
          v-if="models.length"
          v-model="model"
          class="gtsai-chip gtsai-chip--select"
          title="Модель"
          @change="rememberModel"
        >
          <option v-for="m in models" :key="m.id" :value="m.id">{{ m.name }}</option>
        </select>
        <span v-else class="gtsai-chip">{{ model }}</span>
        <!-- Переключатель режима записи: спрашивать подтверждение или писать
             сразу. Виден только там, где запись вообще разрешена. -->
        <button
          v-if="canWrite"
          class="gtsai-chip gtsai-chip--btn"
          :class="{ 'gtsai-chip--on': !askConfirm }"
          :disabled="busy || confirmLock"
          :title="confirmLock
            ? 'Подтверждение включено настройкой чата и здесь не отключается'
            : (askConfirm ? 'Сейчас: показать правку и ждать кнопку' : 'Сейчас: применять сразу, с кнопкой отката')"
          @click="toggleConfirm"
        >{{ askConfirm ? 'спрашивать' : 'сразу' }}</button>
        <button v-if="echo" class="gtsai-chip gtsai-chip--btn" :disabled="busy" @click="send('/echo')">Тест стрима</button>
        <span class="gtsai-box-spacer"></span>
        <!-- Enter отправляет, поэтому кнопка — подсказка, а не единственный путь. -->
        <button
          v-if="!busy"
          class="gtsai-send"
          :disabled="!draft.trim() && !files.length"
          title="Отправить (Enter)"
          @click="send()"
        >↑</button>
        <button v-else class="gtsai-send gtsai-send--stop" title="Остановить" @click="stop">■</button>
      </div>
    </div>
  </div>
</template>

<script setup>
/**
 * Чат ИИ. Говорит со шлюзом /gtsai (компонент gtsAI).
 *
 * Живёт в PVTables, потому что PVTables уже есть на каждой странице: иначе
 * страница вроде расчёта тянула бы второй Vue-app ради одного чата.
 *
 * Всё, что решает поведение чата (промпт, права, модель, лимиты), лежит в базе
 * за именем настроек. Снаружи передаётся только это имя — ключ, не параметры.
 */
import { ref, computed, onMounted, onBeforeUnmount, nextTick, defineAsyncComponent, h } from 'vue'

/**
 * changed — данные в системе изменились (ИИ применил правку или её откатили).
 * Хост по этому событию перечитывает то, что показывает: иначе на экране
 * остаются старые цифры, а человек думает, что правка не прошла.
 */
const emit = defineEmits(['changed'])

const props = defineProps({
  /** Имя настроек чата (gtsAISetting.name): промпт, права, модель, лимиты. */
  setting: { type: String, default: 'default' },
  /** Заголовок; пусто — возьмём из настроек. */
  title: { type: String, default: '' },
  /** Путь страницы для контекста; пусто — текущий адрес. */
  page: { type: String, default: '' },
  /**
   * Параметры страницы (из них сервер берёт область работы — raschet_id и
   * подобное). Пусто — разберём строку запроса.
   */
  params: { type: Object, default: null },
  /** Кнопка «Тест стрима» — нужна на странице отладки, не в рабочем окне. */
  echo: { type: Boolean, default: false },
  /** Показывать свой заголовок. false — когда страница назвала чат сама. */
  heading: { type: Boolean, default: true },
})

const settingTitle = ref('')
const csrf = ref('')
const model = ref('')
const models = ref([])
const canWrite = ref(false)
const confirmLock = ref(false)
const askConfirm = ref(true)
const messages = ref([])
const draft = ref('')
const busy = ref(false)
const error = ref('')
const chatId = ref(0)
const chats = ref([])
const feed = ref()
let controller = null

const headingText = computed(() => props.title || settingTitle.value || 'Чат ИИ')

/* ---------------- Список чатов ---------------- */

const history = ref(false)
const listOpen = ref(false)
const editId = ref(0)
const editTitle = ref('')
const editInput = ref()
const root = ref()

const currentTitle = computed(() => {
  if (!chatId.value) return 'Новый чат'
  const c = chats.value.find((x) => String(x.id) === String(chatId.value))
  return c ? (c.title || 'чат ' + c.id) : 'чат ' + chatId.value
})

// MODX отдаёт «2026-11-28 20:18:00» — без T Safari такую строку не разбирает.
const parseDate = (s) => (s ? new Date(String(s).replace(' ', 'T')) : null)
const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

// Группы как в привычных чатах: по ним прошлый разговор ищут глазами.
const chatGroups = computed(() => {
  const today = dayStart(new Date())
  const day = 86400000
  const groups = [
    { label: 'Сегодня', from: today, items: [] },
    { label: 'Вчера', from: today - day, items: [] },
    { label: 'За неделю', from: today - 7 * day, items: [] },
    { label: 'Раньше', from: -Infinity, items: [] },
  ]
  for (const c of chats.value) {
    const d = parseDate(c.updatedon)
    const t = d && !isNaN(d) ? d.getTime() : -Infinity
    groups.find((g) => t >= g.from).items.push(c)
  }
  return groups.filter((g) => g.items.length)
})

const chatDate = (s) => {
  const d = parseDate(s)
  if (!d || isNaN(d)) return ''
  const pad = (n) => String(n).padStart(2, '0')
  if (dayStart(d) === dayStart(new Date())) return pad(d.getHours()) + ':' + pad(d.getMinutes())
  return pad(d.getDate()) + '.' + pad(d.getMonth() + 1)
}

const closeOnOutside = (e) => {
  if (listOpen.value && root.value && !root.value.querySelector('.gtsai-list')?.contains(e.target)
    && !e.target.closest?.('.gtsai-switch')) {
    listOpen.value = false
  }
}
onMounted(() => document.addEventListener('mousedown', closeOnOutside))
onBeforeUnmount(() => document.removeEventListener('mousedown', closeOnOutside))

const toggleList = () => {
  listOpen.value = !listOpen.value
  editId.value = 0
  if (listOpen.value) loadChats()
}

const pickChat = (id) => {
  // Пока идёт ответ, лента принадлежит ему: переключение стёрло бы его на лету.
  if (busy.value) return
  listOpen.value = false
  if (String(id) !== String(chatId.value)) openChat(id)
}

const newChat = () => {
  listOpen.value = false
  openChat(0)
}

const startRename = async (c) => {
  editId.value = c.id
  editTitle.value = c.title || ''
  await nextTick()
  const el = Array.isArray(editInput.value) ? editInput.value[0] : editInput.value
  if (el) { el.focus(); el.select() }
}

// Enter и потеря фокуса приходят оба — второй вызов видит editId = 0 и выходит.
const saveTitle = async (c) => {
  if (editId.value !== c.id) return
  editId.value = 0
  const title = editTitle.value.trim()
  if (!title || title === c.title) return
  const was = c.title
  c.title = title
  try {
    const r = await fetch('/gtsai/rename', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-GTSAI-Token': csrf.value },
      body: JSON.stringify({ setting: props.setting, chat_id: c.id, title }),
    })
    const j = await r.json()
    if (!j.success) { c.title = was; error.value = j.message }
    else c.title = j.data.title
  } catch (e) {
    c.title = was
    error.value = 'Не удалось переименовать: ' + e.message
  }
}

const pageContext = () => ({
  page: props.page || location.pathname,
  get: props.params || Object.fromEntries(new URLSearchParams(location.search)),
})

// Ответ простым текстом: пока грузится разметка и если она не загрузилась.
const PlainAnswer = (p) => h('div', { class: 'gtsai-text' }, p.modelValue || '')
PlainAnswer.props = ['modelValue']

// Сервер обновился, пока вкладка была открыта: старый код просит ленивые куски
// по старым именам, а их уже нет (404). Тогда показываем ответ текстом и просим
// обновить страницу - раньше ответ просто не появлялся (01.12.2026, modx28).
const stale = ref(false)

// Предпросмотр грузится динамическим import() — значит уедет в ленивый чанк,
// а не в pvtables.js, который есть на каждой странице.
// suspensible: false - чтобы сработали loading/errorComponent: внутри Suspense
// ошибка загрузки уходила наверх, и пузырь оставался пустым.
const MdPreview = defineAsyncComponent({
  loader: async () => (await import('./preview.js')).MdPreview,
  loadingComponent: PlainAnswer,
  errorComponent: PlainAnswer,
  delay: 0,
  suspensible: false,
  onError: (err, retry, fail) => { stale.value = true; fail() },
})

// Светлая или тёмная — та же, что у сайта: у MdPreview своя тема, и без этого
// чат остался бы светлым на тёмной странице.
const scheme = ref(document.documentElement.getAttribute('data-gts-scheme') === 'dark' ? 'dark' : 'light')
let schemeWatch = null

// Пока ответ течёт, показываем «дозакрытый» хвост: иначе мигают незакрытые
// блоки кода и половинки таблиц.
let heal = null
const healIfNeeded = async (m) => {
  try {
    if (!heal) heal = (await import('./markdown.js')).healPartial
    m.shown = heal(m.content)
  } catch (e) {
    // Кусок не загрузился (см. stale) - дозакрывать нечем, текст и так виден.
    stale.value = true
    m.shown = m.content
  }
}

onMounted(() => {
  // Тему переключает сайт атрибутом на <html> — следим за ним.
  schemeWatch = new MutationObserver(() => {
    scheme.value = document.documentElement.getAttribute('data-gts-scheme') === 'dark' ? 'dark' : 'light'
  })
  schemeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-gts-scheme'] })
})

onBeforeUnmount(() => {
  if (schemeWatch) { schemeWatch.disconnect(); schemeWatch = null }
})

onMounted(async () => {
  try {
    const r = await fetch('/gtsai/settings?setting=' + encodeURIComponent(props.setting), { credentials: 'same-origin' })
    const j = await r.json()
    if (!j.success) { error.value = j.message; return }
    // Токен этой сессии: прикладываем ко всему, что меняет состояние.
    // Без него шлюз такие запросы не принимает - чужая страница с куками
    // пользователя его не прочитает.
    csrf.value = j.data.csrf || ''
    settingTitle.value = j.data.title || ''
    model.value = j.data.model || ''
    canWrite.value = !!j.data.allow_write
    confirmLock.value = !!j.data.confirm_lock
    askConfirm.value = !!j.data.confirm_write
    // Выбор человека помним, но замок настройки сильнее.
    if (!confirmLock.value) {
      try {
        const saved = localStorage.getItem('gtsai_confirm_' + props.setting)
        if (saved !== null) askConfirm.value = saved === '1'
      } catch (e) { /* приватное окно — не помним */ }
    }
    history.value = !!j.data.save_history
    if (history.value) loadChats()
    loadModels()
  } catch (e) {
    error.value = 'Не удалось получить настройки чата: ' + e.message
  }
})

// Список моделей спрашиваем у провайдера через шлюз: зашитый перечень устарел
// бы молча, а так в выборе ровно то, что подключение правда умеет.
const modelKey = () => 'gtsai_model_' + props.setting

const loadModels = async () => {
  try {
    const r = await fetch('/gtsai/models?setting=' + encodeURIComponent(props.setting), { credentials: 'same-origin' })
    const j = await r.json()
    if (!j.success) return
    models.value = j.data.models || []

    // Выбор человека помним у него же: это предпочтение рабочего места.
    let saved = null
    try { saved = localStorage.getItem(modelKey()) } catch (e) { /* приватное окно — не помним */ }
    if (saved && models.value.some((m) => m.id === saved)) model.value = saved
  } catch (e) {
    // Не ответил — останется подпись с текущей моделью, чат от этого не ломается.
  }
}

const toggleConfirm = () => {
  if (confirmLock.value) return
  askConfirm.value = !askConfirm.value
  try { localStorage.setItem('gtsai_confirm_' + props.setting, askConfirm.value ? '1' : '0') } catch (e) { /* не помним */ }
}

const rememberModel = () => {
  try { localStorage.setItem(modelKey(), model.value) } catch (e) { /* не помним */ }
}

const loadChats = async () => {
  try {
    const r = await fetch('/gtsai/chats?setting=' + encodeURIComponent(props.setting), { credentials: 'same-origin' })
    const j = await r.json()
    if (j.success) chats.value = j.rows || []
  } catch (e) {
    // Список чатов — удобство, а не условие работы: молча обходимся без него.
  }
}

// Открыть прежний чат. Заявки, которые ждут подтверждения, восстанавливаем
// карточками: перезагрузка страницы не должна их терять.
const openChat = async (id) => {
  id = parseInt(id, 10) || 0
  error.value = ''
  messages.value = []
  chatId.value = id
  if (!id) return

  try {
    const r = await fetch('/gtsai/chat/' + id, { credentials: 'same-origin' })
    const j = await r.json()
    if (!j.success) { error.value = j.message; return }

    for (const row of j.rows || []) {
      if (row.role === 'user' || row.role === 'assistant') {
        // У ответа в blocks лежат шаги хода - те же вызовы, что показывались
        // вживую. Достаём их, чтобы открытый заново чат выглядел так же.
        const msg = { role: row.role, content: row.content || '' }
        let files = []
        // Что было приложено к вопросу: имена сервер кладёт рядом с id файлов.
        if (row.role === 'user' && row.blocks) {
          try {
            const b = JSON.parse(row.blocks)
            if (b.file_names) msg.content = msg.content ? msg.content + '\n📎 ' + b.file_names : '📎 ' + b.file_names
          } catch (e) { /* без имён — покажем текст */ }
        }
        if (row.role === 'assistant' && row.blocks) {
          try {
            const b = JSON.parse(row.blocks)
            // Готовый список вызовов сервер кладёт всегда; шаги хода (turn) -
            // только когда они нетяжёлые, поэтому они тут запасной источник,
            // а не основной.
            let tools = Array.isArray(b.calls) ? b.calls.slice() : []
            if (!tools.length) {
              for (const step of b.turn || []) {
                if (step.role !== 'assistant' || !Array.isArray(step.content)) continue
                for (const block of step.content) {
                  if (block.type === 'tool_use') tools.push({ name: block.name, input: block.input })
                }
              }
            }
            if (tools.length) msg.tools = tools
            if (Array.isArray(b.files)) files = b.files
          } catch (e) { /* старый чат без шагов - покажем как есть */ }
        }
        messages.value.push(msg)
        // Ссылки на выданные файлы идут отдельными сообщениями - ровно так же,
        // как они появлялись вживую.
        for (const f of files) messages.value.push({ role: 'file', data: f })
      } else if (row.role === 'pending') {
        let data = {}
        try { data = JSON.parse(row.blocks || '{}') } catch { data = {} }
        if (data.table) {
          messages.value.push({
            role: 'confirm',
            data: { ...data, pending_id: row.id, reason: row.content || '' },
            done: null,
          })
        }
      }
    }
    scroll()
  } catch (e) {
    error.value = 'Не удалось открыть чат: ' + e.message
  }
}

const input = ref()
const picker = ref()
const files = ref([])
const uploading = ref(false)
const dragging = ref(false)

const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' МБ' : Math.max(1, Math.round(n / 1024)) + ' КБ')

const pick = () => picker.value?.click()
const onPick = (e) => { upload(Array.from(e.target.files || [])); e.target.value = '' }
const onDrop = (e) => { dragging.value = false; upload(Array.from(e.dataTransfer?.files || [])) }

// Снимок экрана вставляется прямо в поле — самый частый способ показать,
// о чём речь, поэтому отдельной кнопки для него не нужно.
const onPaste = (e) => {
  const picked = Array.from(e.clipboardData?.items || [])
    .filter((i) => i.kind === 'file')
    .map((i) => i.getAsFile())
    .filter(Boolean)
  if (picked.length) { e.preventDefault(); upload(picked) }
}

// Грузим сразу, не дожидаясь отправки: так видно имя и размер, а ошибка
// (не тот тип, слишком большой) приходит до того, как написан вопрос.
// Большой файл (проект PDF на 50 МБ) уходит кусками: так он проходит через
// лимиты PHP и nginx по умолчанию (2 МБ на файл, 8 МБ на запрос, 1 МБ тело) и
// их не надо поднимать на каждом сервере. Шлюз собирает куски сам.
// 900 КБ: у nginx по умолчанию client_max_body_size 1m, кусок с обвязкой формы должен в него влезать.
const CHUNK = 900 * 1024
const progress = ref(null)

const postUpload = async (form) => {
  form.append('setting', props.setting)
  form.append('chat_id', chatId.value)
  const r = await fetch('/gtsai/upload', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'X-GTSAI-Token': csrf.value },
    body: form,
  })
  return r.json()
}

const uploadOne = async (file) => {
  const name = file.name || 'снимок.png'
  if (file.size <= CHUNK) {
    const form = new FormData()
    form.append('file', file, name)
    return postUpload(form)
  }
  const total = Math.ceil(file.size / CHUNK)
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
  let j = null
  for (let i = 0; i < total; i++) {
    progress.value = { name, pct: Math.round((i / total) * 100) }
    const form = new FormData()
    form.append('file', file.slice(i * CHUNK, (i + 1) * CHUNK), name)
    form.append('upload_id', id)
    form.append('chunk_index', i)
    form.append('chunk_total', total)
    form.append('file_name', name)
    form.append('file_size', file.size)
    // На последнем куске сервер собирает файл и разбирает PDF - это дольше.
    if (i === total - 1) progress.value = { name, pct: 100, parsing: true }
    j = await postUpload(form)
    if (!j.success) return j
  }
  return j
}

const upload = async (list) => {
  if (!list.length) return
  uploading.value = true
  for (const file of list) {
    try {
      const j = await uploadOne(file)
      if (!j.success) { error.value = j.message; continue }
      files.value.push(j.data)
    } catch (e) {
      error.value = 'Не удалось загрузить файл: ' + e.message
    } finally {
      progress.value = null
    }
  }
  uploading.value = false
}

const dropFile = (f) => { files.value = files.value.filter((x) => x.id !== f.id) }

// Поле растёт под текст, но не бесконечно: дальше прокрутка внутри него.
const grow = () => {
  const el = input.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = Math.min(el.scrollHeight, 180) + 'px'
}

const scroll = async () => {
  await nextTick()
  if (feed.value) feed.value.scrollTop = feed.value.scrollHeight
}

const stop = () => {
  // Обрыв соединения гасит и запрос на сервере: шлюз стоит с
  // ignore_user_abort(false), то есть токены дальше не жгутся.
  if (controller) controller.abort()
  busy.value = false
}

const send = async (route = '/message') => {
  const text = route === '/echo' ? 'Проверка стрима gtsAI' : draft.value.trim()
  const attached = route === '/echo' ? [] : files.value.map((f) => f.id)
  if ((!text && !attached.length) || busy.value) return

  error.value = ''
  busy.value = true
  if (route !== '/echo') { draft.value = ''; nextTick(grow) }

  const shown = attached.length
    ? (text ? text + '\n' + filesLine(attached) : filesLine(attached))
    : text
  messages.value.push({ role: 'user', content: shown })
  if (attached.length) files.value = []
  messages.value.push({ role: 'assistant', content: '' })
  // ⚠️ Дальше работаем с РЕАКТИВНЫМ объектом из массива, а не с тем, что
  // положили. Мутация исходного объекта меняет данные, но перерисовку не
  // запускает: текст ответа появлялся только потому, что рядом менялись другие
  // реактивные значения, а разметка, приходящая ПОСЛЕ конца потока, на экран
  // уже не попадала — ответ так и оставался сырым markdown.
  const answer = messages.value[messages.value.length - 1]
  scroll()

  controller = new AbortController()
  try {
    const r = await fetch('/gtsai' + route, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-GTSAI-Token': csrf.value },
      signal: controller.signal,
      body: JSON.stringify({
        setting: props.setting,
        text,
        model: model.value,
        confirm: askConfirm.value,
        file_ids: attached,
        chat_id: chatId.value,
        // Контекст страницы: адрес и параметры. Данные ИИ берёт инструментами сам.
        ...pageContext(),
      }),
    })

    // Отказ до начала стрима (вход, токен, лимит) шлюз отдаёт обычным JSON, а
    // не кадрами SSE. Раньше такой ответ молча пропускался: пузырь оставался
    // пустым, и человек не понимал, что случилось.
    if ((r.headers.get('content-type') || '').includes('application/json')) {
      const j = await r.json().catch(() => ({}))
      if (!j.success) error.value = j.message || 'Запрос не выполнен'
      return
    }

    const reader = r.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''

    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      // Кадр SSE может прийти разрезанным между чанками — неполный остаётся в буфере.
      let pos
      while ((pos = buf.indexOf('\n\n')) !== -1) {
        const frame = buf.slice(0, pos)
        buf = buf.slice(pos + 2)
        handle(frame, answer)
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError') error.value = 'Обрыв: ' + e.message
  } finally {
    busy.value = false
    controller = null
    // Ответ дописан (или оборван) — дальше показываем его как есть.
    answer.shown = answer.content
    // Перечитываем всегда: у чата сдвинулось время, и он должен подняться
    // наверх списка, а новый — появиться в нём.
    if (chatId.value && history.value) loadChats()
  }
}

const handle = (frame, answer) => {
  let event = ''
  let data = ''
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) data += line.slice(5).trim()
  }
  if (!data) return

  let payload
  try { payload = JSON.parse(data) } catch { return }

  if (event === 'delta') {
    answer.content += payload.text || ''
    healIfNeeded(answer)
    scroll()
  } else if (event === 'file') {
    // Файл, который собрала модель. Показываем ссылкой в ленте: результат
    // разбора заявки забирают файлом, пересказ таблицы текстом для этого
    // бесполезен.
    messages.value.push({ role: 'file', data: payload })
    scroll()
  } else if (event === 'tool') {
    if (!answer.tools) answer.tools = []
    answer.tools.push({ name: payload.name, input: payload.input })
    scroll()
  } else if (event === 'error') {
    error.value = payload.message || 'Ошибка ИИ'
  } else if (event === 'confirm') {
    messages.value.push({ role: 'confirm', data: payload, done: null })
    scroll()
  } else if (event === 'applied') {
    if (payload.success) {
      messages.value.push({ role: 'applied', data: payload, done: null })
      emit('changed', { table: payload.table, ids: payload.updated, batch_id: payload.batch_id })
    } else {
      error.value = payload.message || 'Правка не применилась'
    }
    scroll()
  } else if (event === 'done' || event === 'start') {
    if (payload.chat_id) chatId.value = payload.chat_id
  }
}

/**
 * Короткая подпись вызова: таблица, действие, число строк - то, по чему
 * человек понимает, что происходит. Полные аргументы висят в подсказке:
 * в ленте они занимали бы пол-экрана.
 */
const toolArgs = (t) => {
  const i = t && t.input && typeof t.input === 'object' ? t.input : {}
  const parts = []
  if (i.table) parts.push(i.table)
  if (i.action) parts.push(i.action)
  if (i.name && !i.table) parts.push(i.name)
  if (Array.isArray(i.rows)) parts.push('строк: ' + i.rows.length)
  if (i.filters && typeof i.filters === 'object') {
    const keys = Object.keys(i.filters)
    if (keys.length) parts.push('фильтр: ' + keys.join(', '))
  }
  if (i.query) parts.push(String(i.query).replace(/\s+/g, ' ').slice(0, 60))
  if (!parts.length && i.limit) parts.push('до ' + i.limit)
  return parts.join(' · ')
}

const toolFull = (t) => {
  try { return t.name + ': ' + JSON.stringify(t.input) } catch (e) { return t.name }
}

const fmt = (v) => (v === null || v === undefined || v === '' ? '—' : String(v))

// В ленте показываем, что было приложено: содержимое ушло модели, а человеку
// нужно видеть сам факт и имена.
const filesLine = (ids) => '📎 ' + files.value.filter((f) => ids.includes(f.id)).map((f) => f.name).join(', ')

// Применяем по id заявки: что именно менять, сервер берёт из сохранённой
// заявки, а не из того, что прислал браузер.
const apply = async (m) => {
  m.done = 'применяю…'
  try {
    const r = await fetch('/gtsai/apply', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-GTSAI-Token': csrf.value },
      body: JSON.stringify({ setting: props.setting, pending_id: m.data.pending_id }),
    })
    const j = await r.json()
    if (!j.success) { m.done = null; error.value = j.message; return }
    m.done = 'применено'
    messages.value.push({ role: 'applied', data: j.data, done: null })
    emit('changed', { table: j.data.table, ids: j.data.updated, batch_id: j.data.batch_id })
    scroll()
  } catch (e) {
    m.done = null
    error.value = 'Не удалось применить: ' + e.message
  }
}

const rollback = async (m) => {
  m.done = 'откатываю…'
  try {
    const r = await fetch('/gtsai/rollback', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-GTSAI-Token': csrf.value },
      body: JSON.stringify({ setting: props.setting, batch_id: m.data.batch_id }),
    })
    const j = await r.json()
    m.done = j.success ? 'откатано' : ''
    if (j.success) emit('changed', { table: m.data.table, ids: m.data.updated, batch_id: m.data.batch_id })
    else error.value = j.message
  } catch (e) {
    m.done = null
    error.value = 'Не удалось откатить: ' + e.message
  }
}

defineExpose({ openChat, loadChats })
</script>

<style scoped>
/* Цвет только из токенов темы: своих хексов и палитры PrimeVue быть не должно,
   иначе тёмная схема ломается. */
.gtsai {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 20rem;
  background: var(--gts-surface);
  color: var(--gts-ink);
  border: 1px solid var(--gts-line);
  border-radius: var(--gts-radius);
}
.gtsai-head {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--gts-line);
}
.gtsai-title { font-weight: var(--gts-weight-head); white-space: nowrap; margin-right: auto; }

/* Переключатель чатов: подпись текущего разговора, а не поле формы. */
.gtsai-switch {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  min-width: 0;
  max-width: 16rem;
  height: var(--gts-control-h-sm);
  margin-left: auto;
  padding: 0 0.5rem;
  border: 1px solid var(--gts-line);
  border-radius: var(--gts-radius-s);
  background: var(--gts-surface);
  color: var(--gts-ink);
  font: inherit;
  font-size: var(--gts-size-sm);
  cursor: pointer;
}
.gtsai-title + .gtsai-switch { margin-left: 0; }
.gtsai-switch:hover, .gtsai-switch--open { border-color: var(--gts-line-strong); background: var(--gts-surface-2); }
.gtsai-switch-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gtsai-switch-caret { flex: none; color: var(--gts-ink-3); font-size: 0.75em; }
.gtsai-icon-btn {
  flex: none;
  width: var(--gts-control-h-sm);
  height: var(--gts-control-h-sm);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--gts-line);
  border-radius: var(--gts-radius-s);
  background: var(--gts-surface);
  color: var(--gts-ink-2);
  cursor: pointer;
  line-height: 1;
}
.gtsai-icon-btn:hover { background: var(--gts-surface-2); color: var(--gts-ink); border-color: var(--gts-line-strong); }
.gtsai-icon-btn:disabled { opacity: 0.5; cursor: default; }

/* Выпадающий список чатов — поверх ленты, во всю ширину панели. */
.gtsai-list {
  position: absolute;
  z-index: 5;
  top: calc(var(--gts-control-h-sm) + 1.0625rem);
  left: 0.5rem;
  right: 0.5rem;
  max-height: 60%;
  overflow-y: auto;
  padding: 0.25rem;
  background: var(--gts-surface);
  border: 1px solid var(--gts-line-strong);
  border-radius: var(--gts-radius);
  box-shadow: var(--gts-shadow-l);
}
.gtsai-list-empty { padding: 0.5rem; color: var(--gts-ink-3); font-size: var(--gts-size-sm); }
.gtsai-list-group {
  padding: 0.5rem 0.5rem 0.25rem;
  color: var(--gts-ink-3);
  font-size: var(--gts-size-sm);
  font-weight: var(--gts-weight-med);
}
.gtsai-list-item {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 2rem;
  padding: 0.25rem 0.5rem;
  border-radius: var(--gts-radius-s);
  cursor: pointer;
}
.gtsai-list-item:hover { background: var(--gts-surface-2); }
.gtsai-list-item--on { background: var(--gts-accent-soft); }
.gtsai-list-item--on:hover { background: var(--gts-accent-soft); }
.gtsai-list-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gtsai-list-date { flex: none; color: var(--gts-ink-3); font-size: var(--gts-size-sm); }
.gtsai-list-rename {
  flex: none;
  width: 1.5rem;
  height: 1.5rem;
  border: 0;
  border-radius: var(--gts-radius-s);
  background: none;
  color: var(--gts-ink-3);
  cursor: pointer;
  opacity: 0;
}
.gtsai-list-item:hover .gtsai-list-rename,
.gtsai-list-item--on .gtsai-list-rename,
.gtsai-list-rename:focus-visible { opacity: 1; }
.gtsai-list-rename:hover { background: var(--gts-surface-3); color: var(--gts-ink); }
/* На тач-экранах наведения нет — карандаш виден всегда. */
@media (hover: none) { .gtsai-list-rename { opacity: 1; } }
.gtsai-list-edit {
  flex: 1;
  min-width: 0;
  height: 1.75rem;
  padding: 0 0.375rem;
  background: var(--gts-surface);
  color: var(--gts-ink);
  border: 1px solid var(--gts-field-border-focus);
  border-radius: var(--gts-radius-s);
  box-shadow: var(--gts-field-ring);
  outline: none;
  font: inherit;
}
/* Вызовы инструментов: служебная строка, читать её не обязательно -
   поэтому мельче и приглушённее текста ответа. */
.gtsai-tools {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  margin-bottom: 0.5rem;
  padding-left: 0.5rem;
  border-left: 2px solid var(--gts-line);
}
.gtsai-tool {
  display: flex;
  gap: 0.375rem;
  align-items: baseline;
  font-size: var(--gts-size-sm);
  color: var(--gts-ink-3, var(--gts-ink-2));
  line-height: 1.3;
}
.gtsai-tool-name { font-family: var(--gts-font-mono, monospace); color: var(--gts-ink-2); }
.gtsai-tool-args {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Готовый файл: это действие, поэтому выглядит кнопкой, а не строкой текста. */
.gtsai-file-out {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  max-width: 100%;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--gts-line);
  border-radius: var(--gts-radius);
  background: var(--gts-surface-2);
  color: var(--gts-ink);
  text-decoration: none;
}
.gtsai-file-out:hover { border-color: var(--gts-accent); }
.gtsai-file-out-name { font-weight: var(--gts-weight-bold, 600); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gtsai-file-out-size { color: var(--gts-ink-3, var(--gts-ink-2)); font-size: var(--gts-size-sm); }
.gtsai-file-out-act { margin-left: auto; color: var(--gts-accent); font-size: var(--gts-size-sm); }

.gtsai-feed { flex: 1; overflow-y: auto; padding: 0.75rem; }
.gtsai-msg { margin-bottom: 0.75rem; }
.gtsai-text { white-space: pre-wrap; word-break: break-word; }
.gtsai-user .gtsai-text {
  background: var(--gts-surface-2);
  border-radius: var(--gts-radius);
  padding: 0.5rem 0.625rem;
}
.gtsai-assistant .gtsai-text { color: var(--gts-ink); }

.gtsai-md { word-break: break-word; }
.gtsai-md :deep(p) { margin: 0 0 0.5rem; }
.gtsai-md :deep(p:last-child) { margin-bottom: 0; }
/* ⚠️ Маркеры списков возвращаем руками: сброс Tailwind (preflight) гасит их
   глобально - `ol,ul,menu{list-style:none}`. Из-за этого нумерованный список
   в ответе выглядел набором абзацев без цифр, и человек на той стороне решил,
   что модель не прислала список. */
.gtsai-md :deep(ul), .gtsai-md :deep(ol) { margin: 0 0 0.5rem; padding-left: 1.5rem; }
.gtsai-md :deep(ul) { list-style: disc outside; }
.gtsai-md :deep(ol) { list-style: decimal outside; }
.gtsai-md :deep(ul ul) { list-style: circle outside; }
.gtsai-md :deep(ol ol) { list-style: lower-alpha outside; }
.gtsai-md :deep(li) { margin: 0.125rem 0; }
.gtsai-md :deep(li > p) { margin: 0; }
.gtsai-md :deep(li > ul), .gtsai-md :deep(li > ol) { margin-bottom: 0; }
.gtsai-md :deep(h1), .gtsai-md :deep(h2), .gtsai-md :deep(h3) {
  margin: 0.5rem 0 0.375rem;
  font-size: var(--gts-size-base);
  font-weight: var(--gts-weight-head);
  color: var(--gts-head-ink);
}
.gtsai-md :deep(table) { border-collapse: collapse; margin-bottom: 0.5rem; font-size: var(--gts-size-sm); }
.gtsai-md :deep(th), .gtsai-md :deep(td) {
  border: 1px solid var(--gts-table-cell-border);
  padding: var(--gts-cell-pad-y) var(--gts-cell-pad-x);
  text-align: left;
}
.gtsai-md :deep(th) { background: var(--gts-table-head-bg); color: var(--gts-table-head-ink); }
.gtsai-md :deep(a) { color: var(--gts-link); }
.gtsai-md :deep(a:hover) { color: var(--gts-link-hover); }
.gtsai-md :deep(code) {
  font-family: var(--gts-font-mono);
  font-size: 0.9em;
  background: var(--gts-surface-3);
  border-radius: var(--gts-radius-s);
  padding: 0 0.2em;
}
.gtsai-md :deep(pre) {
  margin: 0 0 0.5rem;
  padding: 0.5rem 0.625rem;
  overflow-x: auto;
  background: var(--gts-surface-3);
  border: 1px solid var(--gts-line);
  border-radius: var(--gts-radius);
}
.gtsai-md :deep(pre code) { background: none; padding: 0; }
.gtsai-md :deep(blockquote) {
  margin: 0 0 0.5rem;
  padding-left: 0.625rem;
  border-left: 2px solid var(--gts-line-strong);
  color: var(--gts-ink-2);
}

/* Подсветка синтаксиса — на семантических токенах темы, а не на палитре
   highlight.js: её хексы светятся поверх тёмной схемы, да и правило проекта
   прямое — своих цветов не держим. */
.gtsai-md :deep(.hljs-keyword),
.gtsai-md :deep(.hljs-built_in),
.gtsai-md :deep(.hljs-literal) { color: var(--gts-accent); }
.gtsai-md :deep(.hljs-string),
.gtsai-md :deep(.hljs-regexp) { color: var(--gts-ok); }
.gtsai-md :deep(.hljs-number) { color: var(--gts-warn); }
.gtsai-md :deep(.hljs-comment) { color: var(--gts-ink-3); font-style: italic; }
.gtsai-md :deep(.hljs-title),
.gtsai-md :deep(.hljs-function .hljs-title),
.gtsai-md :deep(.hljs-section) { color: var(--gts-info); }
.gtsai-md :deep(.hljs-variable),
.gtsai-md :deep(.hljs-attr),
.gtsai-md :deep(.hljs-attribute) { color: var(--gts-ink-2); }
.gtsai-md :deep(.hljs-deletion) { color: var(--gts-danger); }
.gtsai-md :deep(.hljs-addition) { color: var(--gts-ok); }

.gtsai-card {
  border: 1px solid var(--gts-line-strong);
  border-radius: var(--gts-radius);
  background: var(--gts-surface-2);
  padding: 0.5rem 0.625rem;
}
.gtsai-card-head { font-weight: var(--gts-weight-med); margin-bottom: 0.25rem; }
.gtsai-card-reason { color: var(--gts-ink-2); margin-bottom: 0.375rem; }
.gtsai-card-state { color: var(--gts-ink-3); font-size: var(--gts-size-sm); align-self: center; }
.gtsai-card-foot { display: flex; gap: 0.5rem; margin-top: 0.5rem; }
.gtsai-diff { width: 100%; font-size: var(--gts-size-sm); border-collapse: collapse; }
.gtsai-diff td { padding: 0.125rem 0.25rem; vertical-align: top; border-top: 1px solid var(--gts-line); }
.gtsai-diff-id { color: var(--gts-ink-3); white-space: nowrap; }
.gtsai-diff s { color: var(--gts-ink-3); }

.gtsai-error {
  color: var(--gts-danger);
  background: var(--gts-danger-soft);
  border-radius: var(--gts-radius);
  padding: 0.5rem 0.625rem;
}
.gtsai-notice {
  margin-top: 0.5rem;
  color: var(--gts-ink);
  background: var(--gts-warn-soft);
  border-radius: var(--gts-radius);
  padding: 0.5rem 0.625rem;
  font-size: var(--gts-size-sm);
}
/* Ввод: одна рамка на поле и его кнопки. */
.gtsai-box {
  margin: 0.625rem;
  padding: 0.5rem 0.5rem 0.375rem;
  background: var(--gts-surface);
  border: 1px solid var(--gts-field-border);
  border-radius: var(--gts-radius-l);
  transition: border-color var(--gts-duration), box-shadow var(--gts-duration);
}
/* Рамка подсвечивается, пока пишут, — как у полей системы. */
.gtsai-box:focus-within {
  border-color: var(--gts-field-border-focus);
  box-shadow: var(--gts-field-ring);
}
.gtsai-box textarea {
  display: block;
  width: 100%;
  min-height: 1.5rem;
  max-height: 11rem;
  resize: none;
  background: none;
  color: var(--gts-ink);
  border: 0;
  outline: none;
  padding: 0.125rem 0.125rem 0.375rem;
  font: inherit;
  line-height: var(--gts-leading);
}
.gtsai-box textarea::placeholder { color: var(--gts-ink-3); }
.gtsai-box--drop { border-color: var(--gts-accent); }
.gtsai-files { display: flex; flex-wrap: wrap; gap: 0.25rem; margin-bottom: 0.375rem; }
.gtsai-file {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  max-width: 100%;
  padding: 0.125rem 0.375rem;
  border-radius: var(--gts-radius-s);
  background: var(--gts-surface-2);
  color: var(--gts-ink-2);
  font-size: var(--gts-size-sm);
}
.gtsai-file-size { color: var(--gts-ink-3); }
.gtsai-file--progress { background: var(--gts-accent-soft); color: var(--gts-ink); }
.gtsai-file-x {
  border: 0;
  background: none;
  color: var(--gts-ink-3);
  cursor: pointer;
  line-height: 1;
  padding: 0;
}
.gtsai-file-x:hover { color: var(--gts-danger); }
.gtsai-attach {
  width: 1.5rem;
  height: 1.5rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--gts-line-strong);
  border-radius: var(--gts-radius-s);
  background: transparent;
  color: var(--gts-ink-2);
  cursor: pointer;
  line-height: 1;
}
.gtsai-attach:hover { background: var(--gts-surface-2); color: var(--gts-ink); }
.gtsai-attach:disabled { opacity: 0.5; cursor: default; }
/* ⚠️ Атрибута hidden мало: стили сайта (display у input) его перебивали, и
   рядом с «+» торчала системная кнопка «Выберите файл». */
.gtsai-picker { display: none !important; }
.gtsai-box-foot { display: flex; align-items: center; gap: 0.375rem; }
.gtsai-box-spacer { flex: 1; }
/* Модель и прочие пометки — спокойным тоном: это подпись, а не действие. */
.gtsai-chip {
  display: inline-flex;
  align-items: center;
  height: 1.5rem;
  padding: 0 0.5rem;
  border-radius: var(--gts-radius-l);
  background: var(--gts-surface-2);
  color: var(--gts-ink-3);
  font-size: var(--gts-size-sm);
  white-space: nowrap;
}
.gtsai-chip--btn { border: 0; cursor: pointer; }
/* Выбор модели выглядит той же плашкой: это подпись, которая умеет меняться,
   а не ещё одна кнопка в строке. */
.gtsai-chip--select {
  border: 1px solid transparent;
  cursor: pointer;
  font: inherit;
  font-size: var(--gts-size-sm);
  max-width: 11rem;
}
.gtsai-chip--select:hover { border-color: var(--gts-line-strong); color: var(--gts-ink-2); }
.gtsai-chip--btn:hover { background: var(--gts-surface-3); color: var(--gts-ink-2); }
/* Режим «сразу» заметен: это состояние, в котором правки уходят без вопроса. */
.gtsai-chip--on {
  background: var(--gts-warn-soft, var(--gts-accent-soft));
  color: var(--gts-ink);
}
.gtsai-chip--btn:disabled { opacity: 0.6; cursor: default; }
.gtsai-send {
  width: 1.75rem;
  height: 1.75rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--gts-radius-s);
  background: var(--gts-accent);
  color: var(--gts-accent-contrast);
  cursor: pointer;
  font-size: var(--gts-size-base);
  line-height: 1;
}
.gtsai-send:hover { background: var(--gts-accent-hover); }
.gtsai-send:disabled { opacity: 0.45; cursor: default; }
.gtsai-send--stop { background: var(--gts-danger); }
.gtsai-btn {
  height: var(--gts-control-h);
  padding: 0 0.875rem;
  border: 1px solid transparent;
  border-radius: var(--gts-radius);
  background: var(--gts-accent);
  color: var(--gts-accent-contrast);
  cursor: pointer;
}
.gtsai-btn:hover { background: var(--gts-accent-hover); }
.gtsai-btn:disabled { opacity: 0.6; cursor: default; }
.gtsai-secondary {
  background: transparent;
  color: var(--gts-ink-2);
  border-color: var(--gts-line-strong);
}
.gtsai-stop { background: var(--gts-danger); }
</style>
