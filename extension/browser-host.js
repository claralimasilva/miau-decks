// SPDX-License-Identifier: GPL-3.0-only
const DATA_KEY = 'miau-decks-data';
const SECRET_KEY = 'miau-decks-session-keys';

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
    close.onclick = () => this.close();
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

const icons = { 'chart-no-axes-column': '▥', 'message-circle': '▤' };

class Menu {
  addItem(configure) {
    const control = {
      setTitle: title => { this.title = title; return control; },
      setIcon: () => control,
      onClick: action => { this.action = action; return control; },
    };
    configure(control);
  }
  showAtMouseEvent(event) {
    document.querySelector('.browser-menu')?.hidePopover();
    const menu = document.body.createDiv({ cls: 'browser-menu', attr: { popover: 'auto' } });
    const button = menu.createEl('button', { text: this.title });
    menu.addEventListener('toggle', change => {
      if (change.newState === 'closed') menu.remove();
    });
    button.onclick = () => {
      menu.hidePopover();
      this.action();
    };
    menu.showPopover();
    const bounds = menu.getBoundingClientRect();
    menu.style.left = Math.max(0, Math.min(event.clientX, innerWidth - bounds.width)) + 'px';
    menu.style.top = Math.max(0, Math.min(event.clientY, innerHeight - bounds.height)) + 'px';
    button.focus();
  }
}

const routes = new Map([
  ['https://api.scryfall.com', { GET: /^\/cards\/(search|named)$/, POST: /^\/cards\/collection$/ }],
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
    constructor() { this.app = {}; }
    async loadData() { return (await chrome.storage.local.get(DATA_KEY))[DATA_KEY]; }
    async saveData(data) {
      if (this.replacing) throw Error('Importação em andamento');
      await chrome.storage.local.set({ [DATA_KEY]: portableData(data) });
    }
  },
  Modal, Setting, Notice, Menu, requestUrl,
  setIcon(element, icon) {
    // Hide only the decorative glyph, never the labeled control containing it.
    const glyph = icons[icon];
    if (glyph) element.createSpan({ text: glyph, attr: { 'aria-hidden': 'true' } });
  },
};
