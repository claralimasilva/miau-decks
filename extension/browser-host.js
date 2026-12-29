// SPDX-License-Identifier: GPL-3.0-only
const DATA_KEY = 'miau-decks-data';
const SECRET_KEY = 'miau-decks-session-keys';
const LOCAL_SECRET_KEY = 'miau-decks-local-keys';
const SECRET_VALUE_LIMIT = 4096;

// Chrome 114+ storage.local has a 10 MiB quota including JSON and key bytes.
// Keep a 2 MiB margin for consent and optional bounded profile-only keys.
const SNAPSHOT_BYTE_LIMIT = 8 * 1024 * 1024;
const MAX_DECKS = 200;
const MAX_ROWS_PER_DECK = 2000;
const MAX_TOTAL_ROWS = 20000;
const MAX_DECK_CARDS = 100000;
const DECK_FIELDS = new Set(['id', 'name', 'cards', 'syncId']);
const ROW_FIELDS = new Set(['name', 'count', 'board', 'owned', 'note', 'functions', 'preferredArt', 'syncId', 'oracleId', 'printingId', 'printingRef']);
const hasOnlyFields = (record, fields) => isRecord(record) && Object.keys(record).every(key => fields.has(key));

function validatePortableSnapshot(data) {
  if (!isRecord(data) || !Array.isArray(data.decks) || data.decks.length > MAX_DECKS) {
    throw Error('Biblioteca de decks inválida ou acima do limite local');
  }
  const ids = new Set();
  const syncIds = new Set();
  function checkSyncId(value) {
    if (value === undefined) return;
    if (!DeckSync.isId(value) || syncIds.has(value)) throw Error('Identidade de sincronização inválida');
    syncIds.add(value);
  }
  let totalRows = 0;
  for (const deck of data.decks) {
    if (!hasOnlyFields(deck, DECK_FIELDS) || !hasText(deck.id) || deck.id.length > 128 || ids.has(deck.id)
        || !hasText(deck.name) || deck.name.length > 256 || !Array.isArray(deck.cards)
        || deck.cards.length > MAX_ROWS_PER_DECK) {
      throw Error('Deck inválido ou acima do limite local');
    }
    ids.add(deck.id);
    checkSyncId(deck.syncId);
    totalRows += deck.cards.length;
    if (totalRows > MAX_TOTAL_ROWS) throw Error('Muitas cartas na biblioteca');
    const rows = new Set();
    let copies = 0;
    for (const row of deck.cards) {
      if (!hasOnlyFields(row, ROW_FIELDS) || !validRow(row) || row.name.length > 256 || (row.note?.length ?? 0) > 4000
          || (row.owned ?? 0) > row.count
          || (row.functions && new Set(row.functions).size !== row.functions.length)) {
        throw Error('Carta inválida ou acima do limite local');
      }
      checkSyncId(row.syncId);
      const key = rowKey(row);
      if (rows.has(key)) throw Error('Carta ambígua: nome e categoria duplicados');
      rows.add(key);
      copies += row.count;
      if (copies > MAX_DECK_CARDS) throw Error('Quantidade de cartas acima do limite local');
    }
  }
  if (data.activeDeckId != null && !ids.has(data.activeDeckId)) {
    throw Error('Deck ativo inválido');
  }
  if (data.priceQuotes != null && !isRecord(data.priceQuotes)) {
    throw Error('Cotações inválidas');
  }
  if (Object.hasOwn(data, 'editorSync') &&
      (data.editorSync?.schema !== 2 || !isRecord(data.editorSync.scopes))) {
    throw Error('Diário de decks inválido');
  }
  const text = JSON.stringify(data);
  if (new TextEncoder().encode(text).byteLength > SNAPSHOT_BYTE_LIMIT) {
    throw Error('Biblioteca acima de 8 MiB');
  }
  return JSON.parse(text);
}

function canonicalStorageValue(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalStorageValue).join(',') + ']';
  if (isRecord(value)) return '{' + Object.keys(value).sort().map(key =>
    JSON.stringify(key) + ':' + canonicalStorageValue(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

// Store only JSON-compatible data and verify the same snapshot after writing.
// A rejected write or a readback mismatch leaves its outcome uncertain; never
// allow a later optimistic edit to overwrite what is actually stored.
async function checkedLocalWrite(data) {
  const snapshot = validatePortableSnapshot(data);
  await chrome.storage.local.set({ [DATA_KEY]: snapshot });
  const current = (await chrome.storage.local.get(DATA_KEY))[DATA_KEY];
  if (canonicalStorageValue(current) !== canonicalStorageValue(snapshot)) {
    throw Error('Não foi possível confirmar o armazenamento');
  }
}

// Secret records are deliberately independent of deck snapshots and exports.
function validBrowserKeys(value){
  if (!isRecord(value) || Object.keys(value).some(key => !['myp','reef'].includes(key))) throw Error('Configuração de chaves inválida');
  const keys = {};
  for (const provider of ['myp','reef']){
    const v = value[provider] ?? '';
    if(typeof v!=='string' || v.length>SECRET_VALUE_LIMIT || /[\x00-\x1f\x7f]/.test(v)) throw Error('Configuração de chaves inválida');
    keys[provider]=v;
  }
  return keys;
}
async function checkedKeyWrite(area,key,value){
  await area.set({[key]:value});
  const actual=(await area.get(key))[key];
  if(canonicalStorageValue(actual)!==canonicalStorageValue(value))throw Error('Não foi possível confirmar as chaves');
}
async function checkedKeyRemove(area,key){
  await area.remove(key);
  if((await area.get(key))[key]!==undefined)throw Error('Não foi possível remover as chaves');
}
async function loadBrowserSecrets(){
  // Only called after the privacy disclosure has been accepted in start().
  const local=chrome.storage.local,session=chrome.storage.session;
  if(local.setAccessLevel)await local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
  const saved=(await local.get(LOCAL_SECRET_KEY))[LOCAL_SECRET_KEY];
  if(saved!==undefined)return {keys:validBrowserKeys(saved),remember:true};
  const legacy=(await session.get(SECRET_KEY))[SECRET_KEY]??{};
  return {keys:validBrowserKeys(legacy),remember:false};
}
async function saveBrowserSecrets(value,remember){
  const keys=validBrowserKeys(value),local=chrome.storage.local,session=chrome.storage.session;
  // Copy to the requested area and confirm before clearing the old one.
  // Local record is authoritative if present, so a failed write never reports
  // that a switch between session/profile storage succeeded.
  if(remember&&(keys.myp||keys.reef)){
    await checkedKeyWrite(local,LOCAL_SECRET_KEY,keys);
    await checkedKeyRemove(session,SECRET_KEY);
    return {keys,remember:true};
  }
  await checkedKeyWrite(session,SECRET_KEY,keys);
  await checkedKeyRemove(local,LOCAL_SECRET_KEY);
  return {keys,remember:false};
}

function createEl(tag, { cls, text, type, href, value, attr } = {}) {
  const element = this.ownerDocument.createElement(tag);
  if (cls) element.className = cls;
  if (text != null) element.textContent = text;
  if (type !== undefined) element.type = type;
  if (href !== undefined) element.href = href;
  if (value !== undefined) element.value = value;
  for (const [name, setting] of Object.entries(attr ?? {})) element.setAttribute(name, setting);
  return this.appendChild(element);
}

// The shared renderer uses the same element helpers Obsidian adds. This
// prototype is scoped to the extension page, with zero content scripts.
Object.assign(HTMLElement.prototype, {
  createEl,
  createDiv(options) { return createEl.call(this, 'div', options); },
  createSpan(options) { return createEl.call(this, 'span', options); },
  empty() { this.replaceChildren(); },
  addClass(name) { this.classList.add(name); },
  removeClass(name) { this.classList.remove(name); },
  toggleClass(name, enabled) { this.classList.toggle(name, enabled); },
  hasClass(name) { return this.classList.contains(name); },
  setText(text) { this.textContent = text; },
});

class Notice {
  constructor(text) {
    const modal = Array.from(document.querySelectorAll('dialog[open]')).at(-1);
    const status = modal?.querySelector('.browser-modal-status') ?? document.querySelector('#status');
    status.replaceChildren();
    const notice = status.createDiv({ cls: 'browser-notice', text });
    setTimeout(() => notice.remove(), 5500);
  }
}

function reportError(error) {
  console.error('Miau Decks', error);
  new Notice('Não foi possível concluir a ação. Confira os dados e tente novamente.');
}

class Modal {
  constructor(app) {
    this.app = app;
    this.modalEl = document.createElement('dialog');
    this.modalEl.className = 'modal browser-modal';
    this.modalEl.setAttribute('aria-label', 'Miau Decks');
    const close = this.modalEl.createEl('button', {
      cls: 'browser-modal-close', text: '×', attr: { 'aria-label': 'Fechar' },
    });
    close.type = 'button';
    close.onclick = () => this.close();
    this.closeButton = close;
    this.contentEl = this.modalEl.createDiv({ cls: 'modal-content' });
    this.modalEl.createDiv({ cls: 'browser-modal-status', attr: { role: 'status' } });
    this.modalEl.addEventListener('close', () => {
      this.onClose?.();
      this.modalEl.remove();
    }, { once: true });
  }
  open() {
    document.body.appendChild(this.modalEl);
    this.modalEl.showModal();
    this.onOpen();
    const header = this.contentEl.querySelector('h2');
    if (header) {
      header.id = 'dialog-' + crypto.randomUUID();
      this.modalEl.setAttribute('aria-labelledby', header.id);
    }
  }
  configureDismissal({label, canDismiss}) {
    const dialog = this.modalEl;
    this.closeButton.setAttribute('aria-label', label);
    this.closeButton.setAttribute('title', label);
    dialog.classList.add('browser-modal-explicit-dismissal');
    const isTop = () => Array.from(document.querySelectorAll('dialog[open]')).at(-1) === dialog
      && !document.querySelector('.browser-menu:popover-open');
    const available = () => isTop() && canDismiss();
    const explain = () => dialog.querySelector('.browser-modal-status')?.setText('Conclua ou cancele a ação aberta antes de fechar.');
    const attempt = () => { if (available()) this.close(); else if (isTop()) explain(); };
    this.closeButton.onclick = attempt;
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      attempt();
    });
    const outside = event => {
      const bounds = dialog.getBoundingClientRect();
      return event.target === dialog && (event.clientX < bounds.left || event.clientX > bounds.right
        || event.clientY < bounds.top || event.clientY > bounds.bottom);
    };
    let down = null, ready = false;
    dialog.addEventListener('pointerdown', event => {
      ready = false;
      down = event.isPrimary && event.button === 0 && outside(event) && available()
        ? {id: event.pointerId, x: event.clientX, y: event.clientY} : null;
    });
    dialog.addEventListener('pointermove', event => {
      if (down && (event.pointerId !== down.id || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 10)) down = null;
    });
    dialog.addEventListener('pointercancel', () => { down = null; ready = false; });
    dialog.addEventListener('pointerup', event => {
      ready = !!down && event.pointerId === down.id && outside(event)
        && Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 10 && available();
      down = null;
    });
    dialog.addEventListener('click', event => {
      const dismiss = ready && outside(event); ready = false;
      if (dismiss) { event.preventDefault(); attempt(); }
    });
  }
  close() { this.modalEl.close(); }
}

class Setting {
  constructor(root) {
    this.controls = root.createDiv({ cls: 'browser-controls' });
  }
  addButton(configure) {
    const element = this.controls.createEl('button', { type: 'button' });
    const control = {
      setButtonText(text) { element.textContent = text; return control; },
      setCta() { element.classList.add('mod-cta'); return control; },
      onClick(action) {
        element.onclick = async () => {
          element.disabled = true;
          try { await action(); }
          catch (error) { reportError(error); }
          finally { element.disabled = false; }
        };
        return control;
      },
    };
    configure(control);
    return this;
  }
}

// Local SVG paths, not a font glyph or external icon dependency.
const icons = {
  'chart-no-axes-column': ['M8 20V10', 'M12 20V4', 'M16 20v-6', 'M4 20v-4', 'M20 20V7'],
  'message-circle': ['M7 19.5 3.5 21l1.3-4.3A8.7 8.7 0 1 1 7 19.5Z'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 14h10l1-14', 'M10 10v7', 'M14 10v7'],
  settings: ['M10 3h4l.5 2.2 1.9 1.1 2.1-.7 2 3.5-1.6 1.5v2.2l1.6 1.5-2 3.5-2.1-.7-1.9 1.1L14 21h-4l-.5-2.2-1.9-1.1-2.1.7-2-3.5 1.6-1.5v-2.2L3.5 9.1l2-3.5 2.1.7 1.9-1.1L10 3Z', 'M15.1 12a3.1 3.1 0 1 1-6.2 0 3.1 3.1 0 0 1 6.2 0Z'],
};
function drawIcon(element, icon) {
  const paths = icons[icon]; if (!Array.isArray(paths)) return;
  const doc = element.ownerDocument, ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  for (const [name,value] of Object.entries({viewBox:'0 0 24 24',width:'16',height:'16',fill:'none',stroke:'currentColor','stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'})) svg.setAttribute(name,value);
  for (const d of paths) { const path=doc.createElementNS(ns,'path'); path.setAttribute('d',d);svg.appendChild(path); }
  element.appendChild(svg);
}

class Menu {
  constructor() { this.items = []; }
  addItem(configure) {
    const entry = {};
    const control = {
      setTitle: title => { entry.title = title; return control; },
      setIcon: () => control,
      onClick: action => { entry.action = action; return control; },
    };
    configure(control);
    if (entry.title && typeof entry.action === 'function') this.items.push(entry);
  }
  showAtMouseEvent(event) {
    if (!this.items.length) return;
    document.querySelector('.browser-menu:popover-open')?.hidePopover();
    const container = event.target?.closest?.('dialog[open]') || document.body;
    const menu = container.createDiv({ cls: 'browser-menu', attr: { popover: 'auto' } });
    let first;
    for (const entry of this.items) {
      const button = menu.createEl('button', { text: entry.title, attr: { type: 'button' } });
      first ||= button;
      button.onclick = () => { menu.hidePopover(); entry.action(); };
    }
    menu.addEventListener('toggle', change => {
      if (change.newState === 'closed') menu.remove();
    });
    menu.showPopover();
    const bounds = menu.getBoundingClientRect();
    menu.style.left = Math.max(0, Math.min(event.clientX, innerWidth - bounds.width)) + 'px';
    menu.style.top = Math.max(0, Math.min(event.clientY, innerHeight - bounds.height)) + 'px';
    first?.focus();
  }
}

const routes = new Map([
  ['https://api.scryfall.com', { GET: /^\/cards\/(?:search|named|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[a-z0-9]{2,8}\/[a-z0-9*._%~-]{1,160}\/[a-z]{2,8})$/i, POST: /^\/cards\/collection$/ }],
  ['https://api2.moxfield.com', { GET: /^\/v2\/decks\/all\/[A-Za-z0-9_-]{22}$/ }],
  ['https://mypcards.com', { GET: /^\/api\/v1\/magic\/carta\/[^/]+$/ }],
  ['https://api.reefapi.com', { POST: /^\/ligamagic\/v1\/card$/ }],
  ['https://api.bcb.gov.br', { GET: /^\/dados\/serie\/bcdata\.sgs\.1\/dados\/ultimos\/1$/ }],
]);

async function requestUrl({ url, method = 'GET', headers, body }) {
  const target = new URL(url);
  if (target.username || target.password || !routes.get(target.origin)?.[method]?.test(target.pathname)) {
    throw Error('Endpoint indisponível nesta extensão');
  }
  const requestHeaders = new Headers(headers);
  requestHeaders.delete('User-Agent');
  if (target.origin !== 'https://mypcards.com') requestHeaders.delete('X-Api-Token');
  if (target.origin !== 'https://api.reefapi.com') requestHeaders.delete('x-api-key');
  const response = await fetch(target, {
    method, headers: requestHeaders, body, redirect: 'error',
    credentials: 'omit', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(12000),
  });
  return { status: response.status, text: await response.text() };
}

const browserHost = {
  ItemView: class {
    constructor({ root, app }) { this.contentEl = root; this.app = app; }
  },
  Plugin: class {
    constructor() {
      this.app = {};
      this.storageFailed = false;
      this.storageLoaded = false;
    }
    async loadData() {
      try {
        const data = (await chrome.storage.local.get(DATA_KEY))[DATA_KEY];
        const snapshot = data === undefined ? undefined : validatePortableSnapshot(data);
        this.storageLoaded = true;
        return snapshot;
      } catch (error) {
        this.failStorage();
        throw error;
      }
    }
    async saveData(data) {
      if (this.replacing) throw Error('Importação em andamento');
      try {
        await this.replaceData(portableData(data));
      } catch (error) {
        this.failStorage();
        throw error;
      }
    }
    async saveSyncData(data) {
      if (this.replacing) throw Error('Importação em andamento');
      await this.replaceData({ ...portableData(data), editorSync: data.editorSync });
    }
    async replaceData(data) {
      if (this.storageFailed) throw Error('Armazenamento bloqueado; recarregue os dados');
      if (!this.storageLoaded) throw Error('Dados locais ainda não foram carregados');
      try {
        await checkedLocalWrite(data);
      } catch (error) {
        this.failStorage();
        throw error;
      }
    }
    failStorage() {
      if (this.storageFailed) return;
      this.storageFailed = true;
      try { this.showStorageFailure(); }
      catch (error) { console.error('Miau Decks: recuperação', error); }
    }
    showStorageFailure() {
      document.querySelector('#root')?.setAttribute('inert', '');
      for (const modal of document.querySelectorAll('dialog[open]')) modal.close();
      const recovery = document.createElement('dialog');
      recovery.className = 'modal browser-modal';
      recovery.setAttribute('aria-labelledby', 'storage-failure-title');
      recovery.addEventListener('cancel', event => event.preventDefault());
      const body = recovery.createDiv({ cls: 'modal-content' });
      body.createEl('h2', { text: 'Armazenamento não confirmado', attr: { id: 'storage-failure-title' } });
      body.createEl('p', { text: 'As edições foram bloqueadas. Recarregue para verificar os dados gravados antes de continuar.' });
      const status = body.createDiv({ cls: 'browser-modal-status', attr: { role: 'status' } });
      if (this.storageLoaded) {
        const backup = body.createEl('button', { text: 'Exportar rascunho não confirmado' });
        backup.onclick = async () => {
          try {
            await exportBackup(this);
            status.setText('Rascunho exportado. Confira o arquivo antes de importar.');
          } catch {
            status.setText('Não foi possível exportar o rascunho.');
          }
        };
      }
      const reload = body.createEl('button', { text: 'Recarregar dados gravados' });
      reload.onclick = () => {
        if (window.confirm('Recarregar os dados gravados? As edições não confirmadas podem ser perdidas.')) location.reload();
      };
      document.body.appendChild(recovery);
      recovery.showModal();
    }
  },
  Modal, Setting, Notice, Menu, requestUrl,
  setIcon(element, icon) {
    // Hide only the decorative glyph, never the labeled control containing it.
    drawIcon(element, icon);
  },
};
