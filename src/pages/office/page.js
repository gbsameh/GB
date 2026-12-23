'use strict';

// The Office viewer page. Read-only, GB's own styling, and it says so.

const el = (id) => document.getElementById(id);
let strings = {};
let document_ = null;
let activeSheet = 0;
let editing = false;

function t(key, vars) {
  const value = key.split('.').reduce((acc, part) => (acc == null ? acc : acc[part]), strings);
  let text = typeof value === 'string' ? value : key;
  if (vars) {
    for (const [name, replacement] of Object.entries(vars)) {
      text = text.split('{' + name + '}').join(String(replacement));
    }
  }
  return text;
}

function applyTheme(theme) {
  if (!theme || !theme.tokens) return;
  for (const [name, value] of Object.entries(theme.tokens)) {
    if (typeof value === 'string' && name.startsWith('--')) {
      document.documentElement.style.setProperty(name, value);
    }
  }
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function markEditable(node, paragraph) {
  node.dataset.paragraph = String(paragraph);
  node.dataset.original = node.textContent;
  node.contentEditable = 'true';
  node.spellcheck = true;
  node.classList.add('editing');
}

function renderDocx(data) {
  const root = el('doc');
  root.textContent = '';
  for (const block of data.blocks) {
    const editable = editing && block.paragraph != null;
    if (block.type === 'heading') {
      const node = element('h' + Math.min(4, block.level + 1), 'doc-heading', block.text);
      if (editable) markEditable(node, block.paragraph);
      root.appendChild(node);
    } else if (block.type === 'list') {
      const node = element('p', 'doc-list', '• ' + block.text);
      if (editable) markEditable(node, block.paragraph);
      root.appendChild(node);
    } else if (block.type === 'table') {
      const table = element('table', 'doc-table');
      block.rows.forEach((row, rowIndex) => {
        const tr = element('tr');
        for (const cell of row) {
          tr.appendChild(element(rowIndex === 0 ? 'th' : 'td', null, cell));
        }
        table.appendChild(tr);
      });
      root.appendChild(table);
    } else if (block.type === 'space') {
      root.appendChild(element('div', 'doc-space'));
    } else {
      const node = element('p', 'doc-p', block.text);
      if (editable) markEditable(node, block.paragraph);
      root.appendChild(node);
    }
  }
}

function columnName(index) {
  let name = '';
  let value = index + 1;
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

function renderSheet(index) {
  const data = document_.sheets[index];
  activeSheet = index;
  for (const node of el('sheets').children) {
    node.classList.toggle('active', Number(node.dataset.index) === index);
  }
  const root = el('doc');
  root.textContent = '';
  if (!data || !data.rows.length) {
    root.appendChild(element('p', 'doc-p', t('office.emptySheet')));
    return;
  }
  const table = element('table', 'doc-table grid');
  data.rows.forEach((row, rowIndex) => {
    const tr = element('tr');
    tr.appendChild(element('th', 'rownum', String(rowIndex + 1)));
    for (let column = 0; column < Math.max(1, data.columns); column += 1) {
      const value = row[column] != null ? row[column] : '';
      const cell = element(rowIndex === 0 ? 'th' : 'td', null, value);
      if (editing) {
        cell.dataset.ref = columnName(column) + (rowIndex + 1);
        cell.dataset.original = value;
        cell.contentEditable = 'true';
        cell.classList.add('editing');
      }
      tr.appendChild(cell);
    }
    table.appendChild(tr);
  });
  root.appendChild(table);
}

function renderSheets() {
  const bar = el('sheets');
  bar.textContent = '';
  if (!document_.sheets || document_.sheets.length <= 1) {
    bar.hidden = true;
  } else {
    bar.hidden = false;
    document_.sheets.forEach((sheet, index) => {
      const button = element('button', 'sheet-tab', sheet.name);
      button.dataset.index = String(index);
      button.addEventListener('click', () => renderSheet(index));
      bar.appendChild(button);
    });
  }
  renderSheet(0);
}


// Editing: paragraph text in a document, cell values in a workbook. Only the
// text is editable, and the page says so before anything is saved.
function setEditing(on) {
  editing = on;
  el('edit').textContent = t(on ? 'office.editOff' : 'office.edit');
  el('save').hidden = !on;
  el('edit').classList.toggle('active', on);
  if (document_.kind === 'xlsx') renderSheet(activeSheet);
  else renderDocx(document_);
  el('banner').textContent = on ? t('office.editWarning') : t('office.notWord');
}

function collectEdits() {
  const edits = [];
  if (document_.kind === 'xlsx') {
    for (const cell of document.querySelectorAll('td[data-ref], th[data-ref]')) {
      const original = cell.dataset.original == null ? cell.textContent : cell.dataset.original;
      if (cell.textContent !== original) edits.push({ sheet: activeSheet, ref: cell.dataset.ref, value: cell.textContent });
    }
    return edits;
  }
  for (const node of document.querySelectorAll('[data-paragraph]')) {
    const index = Number(node.dataset.paragraph);
    const original = node.dataset.original == null ? node.textContent : node.dataset.original;
    if (node.textContent !== original) edits.push({ index: index, text: node.textContent });
  }
  return edits;
}

async function save() {
  const edits = collectEdits();
  if (!edits.length) {
    el('error').hidden = false;
    el('error').textContent = t('office.noChanges');
    return;
  }
  const result = await window.gbStore.call('office:save', { file: document_.file, edits: edits });
  if (result && result.ok) {
    el('error').hidden = true;
    el('status').hidden = false;
    el('status').textContent = t('office.savedTo', { path: result.path });
    return;
  }
  if (result && result.error === 'canceled') return;
  el('error').hidden = false;
  el('error').textContent = t('office.' + ((result && result.error) || 'saveFailed'));
}

async function boot() {
  const info = await window.gbStore.call('store:boot');
  applyTheme(info && info.theme);
  strings = (info && info.strings) || {};
  const lang = (info && info.lang) || 'en';
  document.documentElement.lang = lang;
  document.documentElement.dir = (info && info.dir) || (lang === 'ar' ? 'rtl' : 'ltr');

  const params = new URLSearchParams(location.search);
  const file = params.get('file') || '';
  el('open').textContent = t('office.openExternal');
  el('banner').textContent = t('office.notWord');

  const result = await window.gbStore.call('office:load', { file });
  if (!result || !result.ok) {
    el('error').hidden = false;
    el('error').textContent = t('office.' + ((result && result.error) || 'failed'));
    el('name').textContent = file.split(/[\\/]/).pop() || t('office.title');
    return;
  }
  document_ = result.document;
  document.title = document_.name || t('office.title');
  el('name').textContent = document_.name || t('office.title');
  el('kind').textContent =
    document_.kind === 'xlsx'
      ? t('office.kindXlsx', { sheets: document_.sheets.length })
      : t('office.kindDocx', {
          paragraphs: document_.counts ? document_.counts.paragraphs + document_.counts.headings : 0,
          tables: document_.counts ? document_.counts.tables : 0,
        });

  el('edit').textContent = t('office.edit');
  el('save').textContent = t('office.save');

  el('open').addEventListener('click', () => window.gbStore.call('office:open-external', { file: document_.file }));

  el('edit').addEventListener('click', () => setEditing(!editing));
  el('save').addEventListener('click', save);

  if (document_.kind === 'xlsx') renderSheets();
  else renderDocx(document_);
}

boot().catch((err) => {
  document.body.textContent = String((err && err.message) || err);
});
