// SPDX-License-Identifier: GPL-3.0-only
const PORTABLE_SETTINGS = ['maxSimilar', 'splitRatio'];

function portableData({ settings, decks, activeDeckId, priceQuotes, exchange }) {
  return {
    settings: Object.fromEntries(PORTABLE_SETTINGS.filter(key => settings?.[key] != null).map(key => [key, settings[key]])),
    decks, activeDeckId, priceQuotes, exchange,
  };
}

const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const hasText = value => typeof value === 'string' && !!value.trim();

function validRow(row) {
  return isRecord(row) && hasText(row.name)
    && Number.isSafeInteger(row.count) && row.count > 0
    && (row.board === undefined || ['Main', 'Commander', 'Sideboard'].includes(row.board))
    && (row.note === undefined || typeof row.note === 'string')
    && (row.owned === undefined || (Number.isSafeInteger(row.owned) && row.owned >= 0))
    && (row.functions === undefined || (Array.isArray(row.functions) && row.functions.every(role => ROLE_KEYS.has(role))));
}

function readBackup(text) {
  const data = JSON.parse(text);
  if (!isRecord(data)) throw Error('Formato de backup inválido');
  const decks = data.decks ?? (Array.isArray(data.deck) ? [{ id: makeId(), name: 'Meu deck', cards: data.deck }] : null);
  if (!Array.isArray(decks)) throw Error('Lista de decks ausente');
  const ids = new Set();
  for (const deck of decks) {
    if (!isRecord(deck) || !hasText(deck.id) || ids.has(deck.id)
        || !hasText(deck.name) || !Array.isArray(deck.cards) || !deck.cards.every(validRow)) {
      throw Error('Deck inválido');
    }
    ids.add(deck.id);
  }
  const normalized = decks.map(({ id, name, cards }) => ({
    id, name,
    cards: cards.map(({ name, count, board, owned, note, functions }) => ({
      name, count, board, owned, note, functions,
    })),
  }));
  const priceQuotes = Object.create(null);
  for (const [key, value] of Object.entries(isRecord(data.priceQuotes) ? data.priceQuotes : {})) {
    if (!/^(myp|liga)\|/.test(key) || key.length > 350) continue;
    const quote = cleanQuote(value);
    if (quote) priceQuotes[key] = quote;
  }
  const attemptedDay = data.exchange?.attemptedDay;
  const settings = Object.fromEntries(PORTABLE_SETTINGS
    .filter(key => Number.isFinite(data.settings?.[key]))
    .map(key => [key, data.settings[key]]));
  return portableData({
    settings, decks: normalized, activeDeckId: ids.has(data.activeDeckId) ? data.activeDeckId : normalized[0]?.id ?? null,
    priceQuotes,
    exchange: { quote: cleanPtax(data.exchange?.quote), attemptedDay: typeof attemptedDay === 'string' ? attemptedDay : '' },
  });
}

async function exportBackup(store) {
  await store.saveQueue;
  const file = new Blob([JSON.stringify(portableData({
    settings: store.settings,
    decks: store.decks,
    activeDeckId: store.activeDeckId,
    priceQuotes: store.priceQuotes,
    exchange: { quote: store.exchangeQuote, attemptedDay: store.exchangeAttemptDay },
  }), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'miau-decks-backup.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function importBackup(file, store) {
  try {
    const data = readBackup(await file.text());
    if (!window.confirm('Substituir todos os decks, ajustes e cotações locais pelo conteúdo do backup?')) return;
    store.replacing = true;
    await store.saveQueue;
    await chrome.storage.local.set({ [DATA_KEY]: data });
    location.reload();
  } catch (error) {
    store.replacing = false;
    console.error('Miau Decks', error);
    new Notice('Não foi possível importar o backup. Os dados locais foram preservados.');
  }
}

class BrowserSettings extends Modal {
  constructor(store) {
    super(store.app);
    this.store = store;
  }
  onOpen() {
    const root = this.contentEl;
    root.createEl('h2', { text: 'Ajustes do Miau Decks' });
    root.createEl('p', { text: 'As chaves ficam nesta sessão do navegador. Preços são consultados ao clicar em Consultar ou Atualizar.' });
    const inputs = {};
    for (const [provider, title] of [
      ['myp', 'Token MYP Cards (opcional)'],
      ['reef', 'Chave ReefAPI para LigaMagic (4 créditos por consulta)'],
    ]) {
      const label = root.createEl('label', { cls: 'browser-field', text: title });
      inputs[provider] = label.createEl('input', {
        type: 'password', value: this.store.getSecret(provider),
        attr: { autocomplete: 'off', spellcheck: 'false' },
      });
    }
    const label = root.createEl('label', { cls: 'browser-field', text: 'Quantidade de cartas parecidas' });
    const max = label.createEl('input', {
      type: 'number', value: this.store.settings.maxSimilar, attr: { min: 3, max: 12, step: 1, required: '' },
    });
    new Setting(root).addButton(button => button.setButtonText('Salvar ajustes').setCta().onClick(async () => {
      if (!max.reportValidity()) return;
      const keys = { myp: inputs.myp.value.trim(), reef: inputs.reef.value.trim() };
      await chrome.storage.session.set({ [SECRET_KEY]: keys });
      this.store.sessionSecrets = keys;
      this.store.secretEpoch++;
      this.store.settings.maxSimilar = max.valueAsNumber;
      await this.store.saveSettings();
      this.close();
    }));
    root.createEl('h3', { text: 'Backup de decks' });
    root.createEl('p', { text: 'Exporte um JSON compatível com o data.json do plugin ou importe uma cópia desse arquivo.' });
    const file = root.createEl('input', { type: 'file', attr: { accept: '.json,application/json', hidden: '' } });
    file.onchange = async () => {
      const [selected] = file.files;
      file.value = '';
      if (selected) await importBackup(selected, this.store);
    };
    new Setting(root)
      .addButton(button => button.setButtonText('Exportar backup').onClick(() => exportBackup(this.store)))
      .addButton(button => button.setButtonText('Importar backup').onClick(() => file.click()));
  }
}

class BrowserDecksView extends MiauDecksView {
  render(options) {
    super.render(options);
    const toolbar = this.contentEl.querySelector('.miau-decks-toolbar');
    toolbar.createEl('button', { text: 'Ajustes' }).onclick = () => new BrowserSettings(this.plugin).open();
  }
}

async function start() {
  const root = document.querySelector('#root');
  // A duplicated tab must never write an older snapshot over the editor.
  await navigator.locks.request('miau-decks-editor', { ifAvailable: true }, async lock => {
    if (!lock) {
      root.addClass('browser-blocked');
      root.createEl('p', { text: 'Miau Decks já está aberto em outra aba.' });
      root.createEl('button', { text: 'Tentar novamente' }).onclick = () => location.reload();
      return;
    }
    const store = new MiauDecksPlugin();
    await store.loadSettings();
    store.sessionSecrets = (await chrome.storage.session.get(SECRET_KEY))[SECRET_KEY] ?? {};
    const view = new BrowserDecksView({ root, app: store.app }, store);
    await view.onOpen();
    // Closing or reloading the page releases the Web Lock.
    await new Promise(() => {});
  });
}

window.addEventListener('unhandledrejection', event => reportError(event.reason));
start().catch(reportError);
