'use strict';

/* =====================================================================
   Вагонное депо — клиентская часть
   Файл разбит на разделы: утилиты → API → окна → описание таблиц → экраны → запуск
   ===================================================================== */

/* ---------- Утилиты ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('.') : '');
const todayISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const shortDepot = (n) => String(n ?? '').replace(/^Вагонное депо\s+/i, '');
const icon = (n) => `<svg viewBox="0 0 24 24" class="ico"><use href="#i-${n}"/></svg>`;

const ROLE_NAMES = { depot_admin: 'Администратор', depot_master: 'Мастер', depot_inspector: 'Инспектор' };

const state = {
  token: sessionStorage.getItem('depot_token'),
  user: null,
  caps: {},
  cache: {},
  nav: 0,
};

/* Есть ли у пользователя привилегия на таблицу (по данным SHOW GRANTS) */
function can(table, priv) {
  return ['*', table].some((k) => {
    const p = state.caps[k];
    return p && (p.includes('ALL') || p.includes(priv));
  });
}
const canExec = () => can('*', 'EXECUTE');

/* ---------- Запросы к серверу ---------- */
async function api(method, url, body) {
  let res;
  try {
    res = await fetch('/api' + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(state.token ? { 'X-Token': state.token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Нет связи с сервером. Проверьте, что запущена команда «npm start».');
  }
  let data = null;
  try { data = await res.json(); } catch { /* пустой ответ */ }
  if (res.status === 401 && state.user) { forceLogout(); throw new Error(data?.error || 'Сессия истекла.'); }
  if (!res.ok) throw new Error(data?.error || `Ошибка сервера (${res.status})`);
  return data;
}

/* Списки для выпадающих полей (кэшируются, сбрасываются после любых изменений) */
async function lookup(name) {
  if (!state.cache[name]) state.cache[name] = await api('GET', '/' + name);
  return state.cache[name];
}

/* ---------- Уведомления ---------- */
function toast(msg, type = 'ok', title) {
  const t = document.createElement('div');
  t.className = 'toast ' + (type === 'error' ? 'error' : '');
  t.innerHTML = `<div><b>${esc(title || (type === 'error' ? 'Ошибка' : 'Готово'))}</b>${esc(msg)}</div>
    <button class="x" aria-label="Закрыть">${icon('x')}</button>`;
  const kill = () => t.remove();
  t.querySelector('.x').onclick = kill;
  $('#toasts').appendChild(t);
  setTimeout(kill, type === 'error' ? 8000 : 3800);
}

/* ---------- Модальные окна ---------- */
const modalStack = [];
function openModal({ title, sub, size = '', body = '', foot = '', onClose }) {
  const bd = document.createElement('div');
  bd.className = 'backdrop';
  bd.innerHTML = `<div class="modal ${size}" role="dialog" aria-modal="true">
      <div class="modal-head"><div><h2>${esc(title)}</h2>${sub ? `<p class="muted">${esc(sub)}</p>` : ''}</div>
        <button class="icon-btn" data-close aria-label="Закрыть">${icon('x')}</button></div>
      <div class="modal-body">${body}</div>
      ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
    </div>`;
  document.body.appendChild(bd);
  const m = {
    root: bd,
    q: (s) => bd.querySelector(s),
    close() {
      const i = modalStack.indexOf(m);
      if (i >= 0) modalStack.splice(i, 1);
      bd.remove();
      onClose && onClose();
    },
  };
  bd.addEventListener('mousedown', (e) => { if (e.target === bd) m.close(); });
  bd.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => m.close()));
  modalStack.push(m);
  return m;
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modalStack.length) modalStack[modalStack.length - 1].close();
});

function confirmBox({ title = 'Подтверждение', text, okLabel = 'Удалить', danger = true }) {
  return new Promise((resolve) => {
    let answered = false;
    const m = openModal({
      title, size: 'small',
      body: `<p class="confirm-text">${text}</p>`,
      foot: `<button class="btn btn-ghost" data-close>Отмена</button>
             <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="cbOk">${esc(okLabel)}</button>`,
      onClose: () => { if (!answered) resolve(false); },
    });
    m.q('#cbOk').onclick = () => { answered = true; m.close(); resolve(true); };
    m.q('#cbOk').focus();
  });
}

/* ---------- Источники для выпадающих списков ---------- */
const SRC = {
  wagon_types: { value: 'type_id', label: (r) => r.name },
  depots: { value: 'depot_id', label: (r) => `${r.name} (${r.city})` },
  positions: { value: 'position_id', label: (r) => r.title },
  repair_types: { value: 'repair_type_id', label: (r) => r.name },
  wagons: { value: 'wagon_id', label: (r) => `${r.number} — ${r.type_name}` },
  employees: { value: 'employee_id', label: (r) => `${r.full_name} — ${r.position_title}` },
};

/* ---------- Универсальная форма (добавление и редактирование) ---------- */
let formSeq = 0;
function fieldHtml(f, val, options) {
  const v = val ?? f.default ?? '';
  const attrs = Object.entries(f.attrs || {}).map(([k, x]) => `${k}="${esc(x)}"`).join(' ');
  let input;
  if (f.type === 'select') {
    const s = SRC[f.source];
    input = `<select name="${f.name}" ${f.required ? 'required' : ''}>
      <option value="">— выберите —</option>
      ${(options || []).map((o) => `<option value="${esc(o[s.value])}" ${String(o[s.value]) === String(v) ? 'selected' : ''}>${esc(s.label(o))}</option>`).join('')}
    </select>`;
  } else {
    input = `<input name="${f.name}" type="${f.type || 'text'}" value="${esc(v)}" ${f.required ? 'required' : ''} ${attrs}>`;
  }
  return `<label class="field ${f.full ? 'full' : ''}"><span>${esc(f.label)}${f.required ? ' <i class="req">*</i>' : ''}</span>${input}${f.hint ? `<small>${esc(f.hint)}</small>` : ''}</label>`;
}

async function openForm({ title, sub, fields, values = {}, submitLabel = 'Сохранить', submit, done }) {
  const opts = {};
  await Promise.all(fields.filter((f) => f.source).map(async (f) => {
    try { opts[f.name] = await lookup(f.source); } catch { opts[f.name] = []; }
  }));
  const id = 'mf' + ++formSeq;
  const m = openModal({
    title, sub,
    body: `<form id="${id}" class="form-grid" novalidate>
      ${fields.map((f) => fieldHtml(f, values[f.name], opts[f.name])).join('')}
      <div class="full"><div class="banner banner-error hidden" data-err></div></div></form>`,
    foot: `<button class="btn btn-ghost" data-close>Отмена</button>
           <button class="btn btn-primary" form="${id}" type="submit">${esc(submitLabel)}</button>`,
  });
  const form = m.q('form');
  const err = m.q('[data-err]');
  const first = form.querySelector('input,select');
  first && first.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.classList.add('hidden');
    if (!form.checkValidity()) { form.reportValidity(); return; }
    const out = {};
    fields.forEach((f) => { out[f.name] = form.elements[f.name].value.trim(); });
    const btn = m.q('button[type=submit]');
    btn.disabled = true;
    try {
      const msg = await submit(out);
      state.cache = {};
      m.close();
      toast(msg || 'Сохранено');
      done && done();
    } catch (ex) {
      err.textContent = ex.message;
      err.classList.remove('hidden');
      toast(ex.message, 'error');
      btn.disabled = false;
    }
  });
}

/* =====================================================================
   Описание разделов: какие столбцы, какие поля в форме, какие действия
   ===================================================================== */
const thisYear = new Date().getFullYear();

const ENT = {
  wagons: {
    table: 'wagons', pk: 'wagon_id', icon: 'wagon',
    title: 'Вагоны', sub: 'Парк вагонов, типы и количество выполненных ремонтов',
    addLabel: 'Добавить вагон', addTitle: 'Новый вагон', editTitle: 'Редактирование вагона',
    emptyText: 'Вагонов пока нет',
    columns: [
      { label: 'Номер', render: (r) => `<b class="mono">${esc(r.number)}</b>` },
      { label: 'Тип вагона', render: (r) => `<span class="tag">${esc(r.type_name)}</span>` },
      { label: 'Год постройки', render: (r) => esc(r.build_year) },
      { label: 'Ремонтов', cls: 'num', render: (r) => esc(r.repairs_count) },
      { label: 'Состояние', render: (r) => (Number(r.in_repair) ? '<span class="badge warn">В ремонте</span>' : '<span class="badge ok">Исправен</span>') },
    ],
    fields: [
      { name: 'number', label: 'Номер вагона', required: true, hint: 'Ровно 8 цифр', attrs: { pattern: '\\d{8}', maxlength: 8, inputmode: 'numeric', placeholder: '52134567', title: 'Номер состоит из 8 цифр' } },
      { name: 'build_year', label: 'Год постройки', type: 'number', required: true, attrs: { min: 1900, max: thisYear, placeholder: String(thisYear - 10) } },
      { name: 'type_id', label: 'Тип вагона', type: 'select', source: 'wagon_types', required: true, full: true },
    ],
    filters: [{ v: 'all', l: 'Все' }, { v: 'rep', l: 'В ремонте' }, { v: 'ok', l: 'Исправные' }],
    filterFn: (r, v) => v === 'all' || (v === 'rep') === !!Number(r.in_repair),
    actions: (r) => [
      canExec() && { act: 'history', label: 'История ремонтов', icon: 'history' },
      can('wagons', 'UPDATE') && { act: 'edit', label: 'Изменить', icon: 'edit' },
      can('wagons', 'DELETE') && { act: 'delete', label: 'Удалить', icon: 'trash', cls: 'danger' },
    ],
    canAdd: () => can('wagons', 'INSERT'),
    delText: (r) => `Удалить вагон <b>${esc(r.number)}</b>? Если у вагона есть ремонты, удаление будет невозможно.`,
    extra: { history: (r) => openHistory(r) },
  },

  repairs: {
    table: 'repairs', pk: 'repair_id', icon: 'repair',
    title: 'Ремонты', sub: 'Журнал ремонтов, бригады и сроки работ',
    addLabel: 'Оформить ремонт', addTitle: 'Новый ремонт', editTitle: 'Редактирование ремонта',
    emptyText: 'Ремонтов пока нет',
    columns: [
      { label: 'Вагон', render: (r) => `<b class="mono">${esc(r.wagon_number)}</b>` },
      { label: 'Вид ремонта', render: (r) => `<span class="tag">${esc(r.repair_type)}</span>` },
      { label: 'Депо', render: (r) => esc(shortDepot(r.depot_name)) },
      { label: 'Период', render: (r) => `<span style="white-space:nowrap">${fmtDate(r.start_date)} — ${r.end_date ? fmtDate(r.end_date) : '<span class="muted">…</span>'}</span>` },
      { label: 'Дней', cls: 'num', render: (r) => esc(r.days) },
      { label: 'Бригада', cls: 'num', render: (r) => (r.crew_count == null ? '<span class="muted">—</span>' : esc(r.crew_count)) },
      { label: 'Статус', render: (r) => (r.end_date ? '<span class="badge ok">Завершён</span>' : '<span class="badge warn">В работе</span>') },
    ],
    fields: [
      { name: 'wagon_id', label: 'Вагон', type: 'select', source: 'wagons', required: true, full: true },
      { name: 'repair_type_id', label: 'Вид ремонта', type: 'select', source: 'repair_types', required: true },
      { name: 'depot_id', label: 'Депо', type: 'select', source: 'depots', required: true },
      { name: 'start_date', label: 'Дата начала', type: 'date', required: true, default: todayISO() },
      { name: 'end_date', label: 'Дата окончания', type: 'date', hint: 'Оставьте пустым, если ремонт ещё идёт' },
    ],
    filters: [{ v: 'all', l: 'Все' }, { v: 'open', l: 'В работе' }, { v: 'done', l: 'Завершённые' }],
    filterFn: (r, v) => v === 'all' || (v === 'open') === !r.end_date,
    actions: (r) => [
      can('repair_employees', 'SELECT') && { act: 'crew', label: 'Бригада', icon: 'users' },
      !r.end_date && (canExec() || can('repairs', 'UPDATE')) && { act: 'finish', label: 'Завершить ремонт', icon: 'check', cls: 'good' },
      can('repairs', 'UPDATE') && { act: 'edit', label: 'Изменить', icon: 'edit' },
      !r.end_date && (canExec() || can('repairs', 'DELETE')) && { act: 'delete', label: 'Удалить', icon: 'trash', cls: 'danger' },
    ],
    canAdd: () => canExec() || can('repairs', 'INSERT'),
    delText: (r) => `Удалить незавершённый ремонт <b>#${esc(r.repair_id)}</b> вагона <b>${esc(r.wagon_number)}</b> вместе с составом бригады? Завершённые ремонты удалять нельзя.`,
    extra: { crew: (r, reload) => openCrew(r, reload), finish: (r, reload) => openFinish(r, reload) },
  },

  employees: {
    table: 'employees', pk: 'employee_id', icon: 'users',
    title: 'Сотрудники', sub: 'Работники депо, их должности и даты приёма',
    addLabel: 'Добавить сотрудника', addTitle: 'Новый сотрудник', editTitle: 'Редактирование сотрудника',
    emptyText: 'Сотрудников пока нет',
    columns: [
      { label: 'ФИО', render: (r) => `<b>${esc(r.full_name)}</b>` },
      { label: 'Должность', render: (r) => `<span class="tag">${esc(r.position_title)}</span>` },
      { label: 'Депо', render: (r) => esc(r.depot_name) },
      { label: 'Принят', render: (r) => fmtDate(r.hire_date) },
    ],
    fields: [
      { name: 'last_name', label: 'Фамилия', required: true, attrs: { maxlength: 50 } },
      { name: 'first_name', label: 'Имя', required: true, attrs: { maxlength: 50 } },
      { name: 'middle_name', label: 'Отчество', attrs: { maxlength: 50 } },
      { name: 'hire_date', label: 'Дата приёма', type: 'date', required: true, default: todayISO(), attrs: { max: todayISO() } },
      { name: 'depot_id', label: 'Депо', type: 'select', source: 'depots', required: true },
      { name: 'position_id', label: 'Должность', type: 'select', source: 'positions', required: true },
    ],
    delText: (r) => `Удалить сотрудника <b>${esc(r.full_name)}</b>? Если он состоит в ремонтных бригадах, удаление будет невозможно.`,
  },

  depots: {
    table: 'depots', pk: 'depot_id', icon: 'depot',
    title: 'Депо', sub: 'Справочник депо',
    addLabel: 'Добавить депо', addTitle: 'Новое депо', editTitle: 'Редактирование депо', emptyText: 'Депо пока нет',
    columns: [
      { label: 'Название', render: (r) => `<b>${esc(r.name)}</b>` },
      { label: 'Город', render: (r) => esc(r.city) },
    ],
    fields: [
      { name: 'name', label: 'Название депо', required: true, full: true, attrs: { maxlength: 100 } },
      { name: 'city', label: 'Город', required: true, full: true, attrs: { maxlength: 100 } },
    ],
    delText: (r) => `Удалить депо <b>${esc(r.name)}</b>?`,
  },

  positions: {
    table: 'positions', pk: 'position_id', icon: 'badge',
    title: 'Должности', sub: 'Справочник должностей сотрудников',
    addLabel: 'Добавить должность', addTitle: 'Новая должность', editTitle: 'Редактирование должности', emptyText: 'Должностей пока нет',
    columns: [{ label: 'Должность', render: (r) => `<b>${esc(r.title)}</b>` }],
    fields: [{ name: 'title', label: 'Название должности', required: true, full: true, attrs: { maxlength: 100 } }],
    delText: (r) => `Удалить должность <b>${esc(r.title)}</b>?`,
  },

  wagon_types: {
    table: 'wagon_types', pk: 'type_id', icon: 'tag',
    title: 'Типы вагонов', sub: 'Справочник типов вагонов',
    addLabel: 'Добавить тип', addTitle: 'Новый тип вагона', editTitle: 'Редактирование типа вагона', emptyText: 'Типов пока нет',
    columns: [{ label: 'Тип вагона', render: (r) => `<b>${esc(r.name)}</b>` }],
    fields: [{ name: 'name', label: 'Название типа', required: true, full: true, attrs: { maxlength: 50 } }],
    delText: (r) => `Удалить тип вагона <b>${esc(r.name)}</b>?`,
  },

  repair_types: {
    table: 'repair_types', pk: 'repair_type_id', icon: 'list',
    title: 'Виды ремонта', sub: 'Справочник видов ремонта',
    addLabel: 'Добавить вид', addTitle: 'Новый вид ремонта', editTitle: 'Редактирование вида ремонта', emptyText: 'Видов пока нет',
    columns: [{ label: 'Вид ремонта', render: (r) => `<b>${esc(r.name)}</b>` }],
    fields: [{ name: 'name', label: 'Название вида ремонта', required: true, full: true, attrs: { maxlength: 50 } }],
    delText: (r) => `Удалить вид ремонта <b>${esc(r.name)}</b>?`,
  },
};

const NAV = [
  { key: 'dashboard', label: 'Обзор', icon: 'dashboard', title: 'Обзор', sub: 'Сводка по депо на сегодня' },
  { key: 'wagons' }, { key: 'repairs' }, { key: 'employees' },
  { group: 'Справочники' },
  { key: 'depots' }, { key: 'positions' }, { key: 'wagon_types' }, { key: 'repair_types' },
];

/* =====================================================================
   Экраны
   ===================================================================== */
const content = () => $('#content');
function setHeader(title, sub) {
  $('#pageTitle').textContent = title;
  $('#pageSub').textContent = sub || '';
  document.title = title + ' — Вагонное депо';
}
const loadingHtml = '<div class="panel loading"><span class="spin"></span>Загрузка данных…</div>';

function lockedHtml(msg) {
  return `<div class="panel empty locked">${icon('lock')}<h3>Нет доступа к данным</h3><p>${esc(msg)}</p></div>`;
}

/* ---------- Обзор ---------- */
async function renderDashboard(nav) {
  setHeader('Обзор', 'Сводка по депо на сегодня');
  content().innerHTML = loadingHtml;
  let s;
  try { s = await api('GET', '/stats'); } catch (e) { content().innerHTML = lockedHtml(e.message); return; }
  if (nav !== state.nav) return;
  const n = (v) => (v == null ? '—' : v);
  const max = Math.max(1, ...s.byType.map((t) => t.c));
  content().innerHTML = `
    <div class="stats">
      <div class="panel stat"><div class="ic">${icon('wagon')}</div><div><b>${n(s.counts.wagons)}</b><span>вагонов в парке</span></div></div>
      <div class="panel stat hot"><div class="ic">${icon('repair')}</div><div><b>${n(s.counts.active)}</b><span>ремонтов в работе</span></div></div>
      <div class="panel stat"><div class="ic">${icon('users')}</div><div><b>${n(s.counts.employees)}</b><span>сотрудников</span></div></div>
      <div class="panel stat"><div class="ic">${icon('depot')}</div><div><b>${n(s.counts.depots)}</b><span>депо</span></div></div>
    </div>
    <div class="grid2">
      <div class="panel">
        <div class="panel-head">Сейчас в ремонте <small>незавершённые ремонты</small></div>
        ${s.active.length ? `<div class="table-wrap"><table>
          <thead><tr><th>Вагон</th><th>Вид</th><th>Депо</th><th>С даты</th><th class="num">Дней</th></tr></thead>
          <tbody>${s.active.map((r) => `<tr><td><b class="mono">${esc(r.wagon_number)}</b></td><td><span class="tag">${esc(r.repair_type)}</span></td>
            <td>${esc(shortDepot(r.depot_name))}</td><td>${fmtDate(r.start_date)}</td><td class="num">${esc(r.days)}</td></tr>`).join('')}</tbody></table></div>`
          : `<div class="empty">${icon('empty')}<h3>Все вагоны исправны</h3><p>Незавершённых ремонтов нет.</p></div>`}
      </div>
      <div class="panel">
        <div class="panel-head">Парк по типам вагонов</div>
        <div class="bars">${s.byType.length ? s.byType.map((t) => `
          <div class="bar-row"><div class="lbl"><span>${esc(t.name)}</span><b>${esc(t.c)}</b></div>
          <div class="trk"><i style="width:${(t.c / max) * 100}%"></i></div></div>`).join('') : '<p class="muted">Нет данных</p>'}</div>
      </div>
    </div>`;
}

/* ---------- Универсальная таблица с поиском, фильтром и кнопками ---------- */
async function renderEntity(key, nav) {
  const cfg = ENT[key];
  setHeader(cfg.title, cfg.sub);
  content().innerHTML = loadingHtml;
  let rows;
  try { rows = await api('GET', '/' + key); } catch (e) { if (nav === state.nav) content().innerHTML = lockedHtml(e.message); return; }
  if (nav !== state.nav) return;

  const reload = () => { state.cache = {}; return renderEntity(key, state.nav); };
  let q = '';
  let f = cfg.filters ? cfg.filters[0].v : null;
  const hasActions = (r) => !!(cfg.actions ? cfg.actions(r) : defaultActions(cfg, r)).filter(Boolean).length;
  const showActionsCol = rows.length ? rows.some(hasActions) : true;

  content().innerHTML = `
    <div class="toolbar">
      <label class="search">${icon('search')}<input id="q" type="search" placeholder="Поиск…" autocomplete="off"></label>
      ${cfg.filters ? `<div class="seg" id="seg">${cfg.filters.map((x, i) => `<button type="button" data-v="${x.v}" class="${i === 0 ? 'on' : ''}">${esc(x.l)}</button>`).join('')}</div>` : ''}
      <span class="spacer"></span>
      <span class="count" id="cnt"></span>
      ${(cfg.canAdd ? cfg.canAdd() : can(cfg.table, 'INSERT')) ? `<button class="btn btn-primary" id="add">${icon('plus')}${esc(cfg.addLabel)}</button>` : ''}
    </div>
    <div class="panel"><div class="table-wrap"><table>
      <thead><tr>${cfg.columns.map((c) => `<th class="${c.cls || ''}">${esc(c.label)}</th>`).join('')}${showActionsCol ? '<th class="act"></th>' : ''}</tr></thead>
      <tbody id="tb"></tbody></table></div></div>`;

  const tb = $('#tb');
  const colspan = cfg.columns.length + (showActionsCol ? 1 : 0);

  function draw() {
    const ql = q.trim().toLowerCase();
    const list = rows.filter((r) =>
      (!cfg.filterFn || cfg.filterFn(r, f)) &&
      (!ql || Object.values(r).concat(r.start_date ? fmtDate(r.start_date) : [], r.end_date ? fmtDate(r.end_date) : [], r.hire_date ? fmtDate(r.hire_date) : []).join(' ').toLowerCase().includes(ql)));
    $('#cnt').textContent = `Записей: ${list.length}`;
    if (!list.length) {
      tb.innerHTML = `<tr><td colspan="${colspan}"><div class="empty">${icon('empty')}<h3>${rows.length ? 'Ничего не найдено' : esc(cfg.emptyText)}</h3><p>${rows.length ? 'Измените запрос или фильтр.' : 'Добавьте первую запись кнопкой выше.'}</p></div></td></tr>`;
      return;
    }
    tb.innerHTML = list.map((r) => {
      const acts = (cfg.actions ? cfg.actions(r) : defaultActions(cfg, r)).filter(Boolean);
      return `<tr>${cfg.columns.map((c) => `<td class="${c.cls || ''}">${c.render(r)}</td>`).join('')}
        ${showActionsCol ? `<td class="act"><div class="act-group">${acts.map((a) =>
          `<button class="icon-btn ${a.cls || ''}" data-act="${a.act}" data-id="${esc(r[cfg.pk])}" title="${esc(a.label)}" aria-label="${esc(a.label)}">${icon(a.icon)}</button>`).join('')}</div></td>` : ''}</tr>`;
    }).join('');
  }
  draw();

  $('#q').addEventListener('input', (e) => { q = e.target.value; draw(); });
  const seg = $('#seg');
  seg && seg.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    f = b.dataset.v;
    seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    draw();
  });

  const add = $('#add');
  add && (add.onclick = () => openForm({
    title: cfg.addTitle, fields: cfg.fields, submitLabel: 'Добавить',
    submit: async (v) => { await api('POST', '/' + key, v); return 'Запись добавлена'; },
    done: reload,
  }));

  tb.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const row = rows.find((r) => String(r[cfg.pk]) === b.dataset.id);
    if (!row) return;
    const act = b.dataset.act;
    if (act === 'edit') {
      openForm({
        title: cfg.editTitle, fields: cfg.fields, values: row,
        submit: async (v) => { await api('PUT', `/${key}/${row[cfg.pk]}`, v); return 'Изменения сохранены'; },
        done: reload,
      });
    } else if (act === 'delete') {
      if (!(await confirmBox({ title: 'Удаление записи', text: cfg.delText(row) }))) return;
      try { await api('DELETE', `/${key}/${row[cfg.pk]}`); toast('Запись удалена'); reload(); }
      catch (ex) { toast(ex.message, 'error', 'Не удалось удалить'); }
    } else if (cfg.extra && cfg.extra[act]) {
      cfg.extra[act](row, reload);
    }
  });
}

function defaultActions(cfg, r) {
  return [
    can(cfg.table, 'UPDATE') && { act: 'edit', label: 'Изменить', icon: 'edit' },
    can(cfg.table, 'DELETE') && { act: 'delete', label: 'Удалить', icon: 'trash', cls: 'danger' },
  ];
}

/* ---------- История ремонтов вагона (процедура sp_wagon_history) ---------- */
async function openHistory(w) {
  const m = openModal({
    title: `История ремонтов`, sub: `Вагон ${w.number} · ${w.type_name}, ${w.build_year} г.`, size: 'wide',
    body: loadingHtml, foot: '<button class="btn btn-ghost" data-close>Закрыть</button>',
  });
  try {
    const rows = await api('GET', `/wagons/${encodeURIComponent(w.number)}/history`);
    m.q('.modal-body').innerHTML = rows.length
      ? `<div class="panel table-wrap" style="box-shadow:none"><table><thead><tr><th>№</th><th>Вид ремонта</th><th>Депо</th><th>Начало</th><th>Окончание</th><th class="num">Дней</th></tr></thead>
        <tbody>${rows.map((r) => `<tr><td class="muted">#${esc(r.repair_id)}</td><td><span class="tag">${esc(r.repair_type)}</span></td><td>${esc(r.depot)}</td>
          <td>${fmtDate(r.start_date)}</td><td>${r.end_date ? fmtDate(r.end_date) : '<span class="badge warn">В работе</span>'}</td><td class="num">${esc(r.days)}</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="empty">${icon('empty')}<h3>Ремонтов не было</h3><p>Для этого вагона записей ещё нет.</p></div>`;
  } catch (e) {
    m.q('.modal-body').innerHTML = `<div class="banner banner-error">${esc(e.message)}</div>`;
  }
}

/* ---------- Завершение ремонта (процедура sp_finish_repair) ---------- */
function openFinish(r, reload) {
  openForm({
    title: 'Завершить ремонт', sub: `Вагон ${r.wagon_number} · ${r.repair_type} · начат ${fmtDate(r.start_date)}`,
    fields: [{ name: 'end_date', label: 'Дата окончания ремонта', type: 'date', required: true, default: todayISO(), full: true, attrs: { min: r.start_date } }],
    submitLabel: 'Завершить',
    submit: async (v) => { await api('POST', `/repairs/${r.repair_id}/finish`, v); return 'Ремонт завершён'; },
    done: reload,
  });
}

/* ---------- Бригада ремонта (sp_assign_employee) ---------- */
async function openCrew(r, reload) {
  let changed = false;
  const m = openModal({
    title: `Бригада ремонта #${r.repair_id}`, sub: `Вагон ${r.wagon_number} · ${r.repair_type}`, size: 'wide',
    body: loadingHtml, foot: '<button class="btn btn-primary" data-close>Готово</button>',
    onClose: () => changed && reload(),
  });
  const mayAdd = canExec() || can('repair_employees', 'INSERT');
  const mayRemove = can('repair_employees', 'DELETE');

  async function load() {
    let crew, all = [];
    try { crew = await api('GET', `/repairs/${r.repair_id}/crew`); }
    catch (e) { m.q('.modal-body').innerHTML = `<div class="banner banner-error">${esc(e.message)}</div>`; return; }
    if (mayAdd) { try { all = await lookup('employees'); } catch { all = []; } }
    const inCrew = new Set(crew.map((c) => c.employee_id));
    const free = all.filter((e) => !inCrew.has(e.employee_id));
    m.q('.modal-body').innerHTML = `
      ${mayAdd ? `<div class="crew-add"><select id="crewSel"><option value="">— выберите сотрудника —</option>
        ${free.map((e) => `<option value="${e.employee_id}">${esc(e.full_name)} — ${esc(e.position_title)} (${esc(e.depot_name)})</option>`).join('')}</select>
        <button class="btn btn-primary" id="crewAdd">${icon('plus')}Добавить</button></div>` : ''}
      <div id="crewErr" class="banner banner-error hidden"></div>
      ${crew.length ? `<div class="crew-list">${crew.map((c) => `
        <div class="crew-item"><div class="avatar" style="background:#eef2f7;color:#3c5a74">${esc(c.full_name[0])}</div>
          <div class="nm"><b>${esc(c.full_name)}</b><small>${esc(c.position_title)} · ${esc(c.depot_name)}</small></div>
          ${mayRemove ? `<button class="icon-btn danger" data-rm="${c.employee_id}" title="Убрать из бригады">${icon('trash')}</button>` : ''}</div>`).join('')}</div>`
        : `<div class="empty">${icon('users')}<h3>Бригада пока не назначена</h3><p>${mayAdd ? 'Выберите сотрудника выше и нажмите «Добавить».' : ''}</p></div>`}`;
    const showErr = (msg) => { const b = m.q('#crewErr'); b.textContent = msg; b.classList.remove('hidden'); toast(msg, 'error'); };
    const addBtn = m.q('#crewAdd');
    addBtn && (addBtn.onclick = async () => {
      const id = m.q('#crewSel').value;
      if (!id) return showErr('Выберите сотрудника из списка.');
      try { await api('POST', `/repairs/${r.repair_id}/crew`, { employee_id: id }); changed = true; toast('Сотрудник добавлен в бригаду'); load(); }
      catch (e) { showErr(e.message); }
    });
    m.root.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = async () => {
      try { await api('DELETE', `/repairs/${r.repair_id}/crew/${b.dataset.rm}`); changed = true; toast('Сотрудник убран из бригады'); load(); }
      catch (e) { showErr(e.message); }
    }));
  }
  load();
}

/* =====================================================================
   Навигация и вход
   ===================================================================== */
function buildNav() {
  $('#nav').innerHTML = NAV.map((n) => {
    if (n.group) return `<div class="nav-group">${n.group}</div>`;
    if (n.key !== 'dashboard' && !can(ENT[n.key].table, 'SELECT')) return '';
    const label = n.label || ENT[n.key].title;
    const ic = n.icon || ENT[n.key].icon;
    return `<a class="nav-item" href="#${n.key}" data-key="${n.key}">${icon(ic)}<span>${esc(label)}</span></a>`;
  }).join('').replace(/<div class="nav-group">Справочники<\/div>(?=<div|$)/, '');
}

function route() {
  if (!state.user) return;
  const key = (location.hash || '#dashboard').slice(1);
  const valid = key === 'dashboard' || (ENT[key] && can(ENT[key].table, 'SELECT'));
  const k = valid ? key : 'dashboard';
  document.querySelectorAll('.nav-item').forEach((a) => a.classList.toggle('active', a.dataset.key === k));
  $('#sidebar').classList.remove('open');
  $('#scrim').classList.remove('on');
  const nav = ++state.nav;
  if (k === 'dashboard') renderDashboard(nav); else renderEntity(k, nav);
}
window.addEventListener('hashchange', route);

function showApp() {
  $('#loginView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
  $('#userName').textContent = state.user;
  $('#userRole').textContent = ROLE_NAMES[state.user] || 'Пользователь MySQL';
  $('#avatar').textContent = state.user.replace(/^depot_/, '')[0] || 'U';
  buildNav();
  route();
}

function showLogin() {
  state.user = null; state.caps = {}; state.cache = {};
  $('#appView').classList.add('hidden');
  $('#loginView').classList.remove('hidden');
  $('#loginPass').value = '';
  $('#loginUser').focus();
}

function forceLogout() {
  sessionStorage.removeItem('depot_token');
  state.token = null;
  showLogin();
  $('#loginError').textContent = 'Сессия истекла. Войдите снова.';
  $('#loginError').classList.remove('hidden');
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#loginError');
  err.classList.add('hidden');
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; btn.textContent = 'Подключение…';
  try {
    const d = await api('POST', '/login', { user: $('#loginUser').value.trim(), password: $('#loginPass').value });
    state.token = d.token; state.user = d.user; state.caps = d.caps;
    sessionStorage.setItem('depot_token', d.token);
    location.hash = '#dashboard';
    showApp();
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  } finally {
    btn.disabled = false; btn.textContent = 'Войти';
  }
});

document.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => {
  $('#loginUser').value = c.dataset.u;
  $('#loginPass').value = c.dataset.p;
  $('#loginForm').requestSubmit();
}));

$('#logoutBtn').addEventListener('click', async () => {
  try { await api('POST', '/logout'); } catch { /* уже вышли */ }
  sessionStorage.removeItem('depot_token');
  state.token = null;
  showLogin();
});

$('#menuBtn').addEventListener('click', () => { $('#sidebar').classList.add('open'); $('#scrim').classList.add('on'); });
$('#scrim').addEventListener('click', () => { $('#sidebar').classList.remove('open'); $('#scrim').classList.remove('on'); });

/* =====================================================================
   Запуск: заставка «Вагонное депо» → вход или приложение
   ===================================================================== */
(function boot() {
  // буквы заголовка заставки появляются по очереди
  const title = $('#splashTitle');
  [...'Вагонное депо'].forEach((ch, i) => {
    const s = document.createElement('span');
    s.textContent = ch === ' ' ? ' ' : ch;
    if (ch === ' ') s.className = 'sp';
    s.style.animationDelay = 0.35 + i * 0.07 + 's';
    title.appendChild(s);
  });

  const minShow = new Promise((r) => setTimeout(r, 2800));
  const session = state.token
    ? api('GET', '/me').then((d) => { state.user = d.user; state.caps = d.caps; return true; }).catch(() => false)
    : Promise.resolve(false);

  Promise.all([minShow, session]).then(([, ok]) => {
    if (ok) showApp(); else { sessionStorage.removeItem('depot_token'); state.token = null; showLogin(); }
    const sp = $('#splash');
    sp.classList.add('hide');
    setTimeout(() => sp.remove(), 800);
  });
})();
