// SPDX-License-Identifier: GPL-3.0-only
const PORTABLE_SETTINGS = ['maxSimilar', 'splitRatio'];

const PRIVACY_KEY = 'miau-decks-privacy';
const PRIVACY_VERSION = 2;

function privacyLink(root) {
  return root.createEl('a', {
    text: 'Política de privacidade',
    href: chrome.runtime.getURL('privacy.html'),
    attr: { target: '_blank', rel: 'noopener noreferrer' },
  });
}

async function requestPrivacyConsent(root) {
  // Read only the consent marker; do not hydrate decks or secrets before agreement.
  const saved = (await chrome.storage.local.get(PRIVACY_KEY))[PRIVACY_KEY];
  if (saved?.version === PRIVACY_VERSION && saved.accepted === true) return true;
  root.addClass('browser-privacy');
  root.createEl('h1', { text: 'Privacidade do Miau Decks' });
  root.createEl('p', { text: 'Seus decks, coleção, comentários e preferências ficam neste perfil do navegador. Não há conta, sincronização remota, anúncios ou telemetria próprios.' });
  root.createEl('p', { text: 'Para exibir cartas, artes, sugestões e importar decks públicos, consultamos Scryfall e Moxfield. Consultas de preços enviam o nome da carta ao MYP Cards ou ReefAPI (LigaMagic); sua chave, se informada, acompanha a consulta ao serviço correspondente. Por padrão fica na sessão. Em Ajustes, você pode escolher guardá-la somente neste perfil local, inclusive entre atualizações. A cotação de câmbio vem do Banco Central. Esses serviços recebem seus dados de consulta e dados técnicos de conexão.' });
  root.createEl('p', { text: 'O armazenamento local não é um cofre criptografado. Não inclua informações pessoais sensíveis nos comentários ou nomes dos decks. Você pode exportar um backup sem chaves no menu Exportar backup em Ajustes ou remover a extensão para apagar os dados locais.' });
  privacyLink(root);
  const controls = root.createDiv({ cls: 'browser-controls' });
  const accept = controls.createEl('button', { text: 'Aceitar e abrir', cls: 'mod-cta', type: 'button' });
  const decline = controls.createEl('button', { text: 'Agora não', type: 'button' });
  return new Promise(resolve => {
    accept.onclick = async () => {
      accept.disabled = true;
      decline.disabled = true;
      try {
        await chrome.storage.local.set({ [PRIVACY_KEY]: { version: PRIVACY_VERSION, accepted: true } });
        root.empty();
        root.removeClass('browser-privacy');
        resolve(true);
      } catch (error) {
        reportError(error);
        accept.disabled = false;
        decline.disabled = false;
      }
    };
    decline.onclick = () => {
      root.empty();
      root.createEl('h1', { text: 'Miau Decks ainda não foi aberto' });
      root.createEl('p', { text: 'Nenhum deck ou chave foi carregado. Você pode rever o aviso quando quiser.' });
      privacyLink(root);
      root.createEl('button', { text: 'Rever aviso de privacidade', type: 'button' }).onclick = () => location.reload();
      resolve(false);
    };
  });
}


function portableData({ settings, decks, activeDeckId, priceQuotes, exchange }) {
  return {
    settings: Object.fromEntries(PORTABLE_SETTINGS.filter(key => settings?.[key] != null).map(key => [key, settings[key]])),
    decks, activeDeckId, priceQuotes, exchange,
  };
}

const BACKUP_PRINTING_FORMAT = 'miau-decks-backup-printings-v2';
function portableBackupData(data) {
  const value = portableData(data);
  let extended = false;
  const decks = value.decks.map(({ syncId, cards, ...deck }) => ({
    ...deck, cards: cards.map(({ syncId, ...row }) => {
      if (['oracleId', 'printingId', 'printingRef'].some(key => row[key] !== undefined)) extended = true;
      return row;
    }),
  }));
  return { ...value, decks, ...(extended ? { format: BACKUP_PRINTING_FORMAT } : {}) };
}

const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const hasText = value => typeof value === 'string' && !!value.trim();

const ART_FIELDS = new Set(['oracleId', 'printingId', 'edition', 'collector', 'images']);
const ART_IMAGE_FIELDS = new Set(['name', 'normal', 'small', 'large']);

function validPreferredArt(art) {
  const safeImage = value => typeof value === 'string' && value.length <= 2048 && !!artImage(value);
  const optionalImage = value => value === '' || safeImage(value);
  return hasOnlyFields(art, ART_FIELDS)
    && uuid(art.oracleId) && uuid(art.printingId)
    && typeof art.edition === 'string' && art.edition.length <= 120
    && typeof art.collector === 'string' && art.collector.length <= 30
    && Array.isArray(art.images) && art.images.length >= 1 && art.images.length <= 2
    && art.images.every(face => hasOnlyFields(face, ART_IMAGE_FIELDS)
      && typeof face.name === 'string' && face.name.length <= 200
      && safeImage(face.normal) && optionalImage(face.small) && optionalImage(face.large));
}

function validRow(row) {
  return isRecord(row) && hasText(row.name)
    && Number.isSafeInteger(row.count) && row.count > 0
    && (row.board === undefined || ['Main', 'Commander', 'Sideboard', 'Considering'].includes(row.board))
    && (row.note === undefined || typeof row.note === 'string')
    && (row.owned === undefined || (Number.isSafeInteger(row.owned) && row.owned >= 0))
    && (row.functions === undefined || (Array.isArray(row.functions) && row.functions.every(role => ROLE_KEYS.has(role))))
    && (row.preferredArt === undefined || validPreferredArt(row.preferredArt))
    && (row.oracleId === undefined || uuid(row.oracleId))
    && (row.printingId === undefined || uuid(row.printingId))
    && (row.printingRef === undefined || (hasOnlyFields(row.printingRef, new Set(['set','number','lang'])) &&
      /^[a-z0-9]{2,8}$/.test(row.printingRef.set) && /^[a-z]{2,8}$/.test(row.printingRef.lang) &&
      typeof row.printingRef.number === 'string' && /^[^\\/?#%\x00-\x1f]{1,32}$/.test(row.printingRef.number)));
}

function readBackup(text, { decksOnly = false } = {}) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > SNAPSHOT_BYTE_LIMIT) {
    throw Error('Backup acima de 8 MiB');
  }
  const data = JSON.parse(text);
  if (!isRecord(data) || (data.format !== undefined && data.format !== BACKUP_PRINTING_FORMAT)) {
    throw Error('Formato de backup inválido ou incompatível');
  }
  if (decksOnly && (!Array.isArray(data.decks) || Object.hasOwn(data, 'deck'))) {
    throw Error('Use um backup JSON com lista de decks.');
  }
  const decks = data.decks ?? (Array.isArray(data.deck) ? [{ id: makeId(), name: 'Meu deck', cards: data.deck }] : null);
  if (!Array.isArray(decks)) throw Error('Lista de decks ausente');
  const ids = new Set();
  for (const deck of decks) {
    if (!hasOnlyFields(deck, DECK_FIELDS) || !hasText(deck.id) || ids.has(deck.id)
        || !hasText(deck.name) || !Array.isArray(deck.cards)
        || !deck.cards.every(row => hasOnlyFields(row, ROW_FIELDS) && validRow(row))) {
      throw Error('Deck inválido');
    }
    ids.add(deck.id);
  }
  const normalized = decks.map(({ id, name, cards }) => ({
    id, name,
    cards: cards.map(({ name, count, board, owned, note, functions, preferredArt, oracleId, printingId, printingRef }) => ({
      name, count, board, owned, note, functions, preferredArt, oracleId, printingId, printingRef,
    })),
  }));
  // The additive path only reads the supported deck records; settings,
  // quotes, exchange and any credential material in a backup are ignored.
  if (decksOnly) return validatePortableSnapshot({ decks: normalized });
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
  return validatePortableSnapshot(portableData({
    settings, decks: normalized, activeDeckId: ids.has(data.activeDeckId) ? data.activeDeckId : normalized[0]?.id ?? null,
    priceQuotes,
    exchange: { quote: cleanPtax(data.exchange?.quote), attemptedDay: typeof attemptedDay === 'string' ? attemptedDay : '' },
  }));
}


function localBackupSnapshot(store) {
  return validatePortableSnapshot(portableData({
    settings: store.settings, decks: store.decks, activeDeckId: store.activeDeckId,
    priceQuotes: store.priceQuotes,
    exchange: { quote: store.exchangeQuote, attemptedDay: store.exchangeAttemptDay },
  }));
}

// Deterministic ID and name for a divergent copy with the same original ID.
// The hash is only a local disambiguator, never proof that two decks are equal.
// Compare complete canonical content and probe for collisions before insertion.
async function backupCopyId(deck) {
  const digest = await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(canonicalStorageValue(deck)));
  return 'backup-' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

function backupCopyName(name) {
  const suffix = ' (cópia do backup)';
  return name.slice(0, 256 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
}

async function mergeBackupDecks(local, incoming) {
  const base = validatePortableSnapshot(local);
  const imported = validatePortableSnapshot({ decks: incoming.decks });
  const decks = [...base.decks];
  const byId = new Map(decks.map(deck => [deck.id, deck]));
  const reservedIds = new Set(imported.decks.map(deck => deck.id));
  let added = 0, skipped = 0, conflicts = 0;
  const withoutSyncIds = deck => ({ ...deck, syncId: undefined,
    cards: deck.cards.map(row => ({ ...row, syncId: undefined })) });
  const equal = (a, b) => canonicalStorageValue(withoutSyncIds(a)) === canonicalStorageValue(withoutSyncIds(b));
  for (const external of imported.decks) {
    const original = byId.get(external.id);
    let candidate = external;
    if (original) {
      if (equal(original, external)) { skipped++; continue; }
      const prefix = await backupCopyId(external);
      const name = backupCopyName(external.name);
      let id = prefix, n = 2;
      while (byId.has(id) || reservedIds.has(id)) {
        if (byId.has(id) && equal(byId.get(id), { ...external, id, name })) break;
        id = prefix + '-' + n++;
      }
      candidate = { ...external, id, name };
      if (byId.has(id)) { skipped++; continue; }
      conflicts++;
    }
    decks.push(candidate);
    byId.set(candidate.id, candidate);
    added++;
  }
  // Validate the complete combined snapshot, including the current settings
  // and quotes, before attempting any write. Active selection stays local.
  const data = validatePortableSnapshot({ ...base, decks });
  return { data, added, skipped, conflicts };
}

async function exportBackup(store) {
  await store.saveQueue;
  // Keep backups within the same byte budget as persisted compact JSON.
  const backup = portableBackupData({
    settings: store.settings,
    decks: store.decks,
    activeDeckId: store.activeDeckId,
    priceQuotes: store.priceQuotes,
    exchange: { quote: store.exchangeQuote, attemptedDay: store.exchangeAttemptDay },
  });
  if (backup.format) new Notice('Este backup inclui referências de impressão. Para restaurá-lo sem perda de dados, use uma versão do Miau Decks compatível com o formato de impressões v2.');
  const file = new Blob([JSON.stringify(backup)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'miau-decks-backup.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function importBackup(file, store, mode = 'replace') {
  let ownsImport = false;
  let ownsReplacement = false;
  let replacementCommitted = false;
  let lockedPage = null, priorInert = false, priorBusy = null;
  try {
    if (!store.storageLoaded || store.storageFailed || store.replacing || store.importing) return;
    if (!['replace', 'merge'].includes(mode)) throw Error('Modo de importação inválido');
    store.importing = true;
    ownsImport = true;
    if (file.size > SNAPSHOT_BYTE_LIMIT) throw Error('Backup acima de 8 MiB');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    let data = readBackup(text, { decksOnly: mode === 'merge' });
    if (!store.storageLoaded || store.storageFailed || store.replacing) return;
    if (mode === 'merge') {
      // Drain the current writer before reading the local snapshot. If an edit
      // or write occurs while planning, stop instead of overwriting it.
      const queue = store.saveQueue;
      await queue;
      if (store.storageFailed || store.replacing) return;
      if (store.saveQueue !== queue) throw Error('A biblioteca mudou durante a importação');
      const base = localBackupSnapshot(store);
      const plan = await mergeBackupDecks(base, data);
      if (store.storageFailed || store.replacing) return;
      if (store.saveQueue !== queue || canonicalStorageValue(localBackupSnapshot(store)) !== canonicalStorageValue(base)) {
        throw Error('A biblioteca mudou durante a importação');
      }
      if (!plan.added) {
        new Notice('Nenhum deck novo. ' + plan.skipped + ' já existente(s); nada foi alterado.');
        return;
      }
      const summary = 'Adicionar ' + plan.added + ' deck(s) deste backup?' +
        (plan.conflicts ? '\n' + plan.conflicts + ' versão(ões) divergente(s) serão conservadas como cópias.' : '') +
        (plan.skipped ? '\n' + plan.skipped + ' duplicado(s) serão ignorados.' : '') +
        '\nOs decks atuais, ajustes, chaves e cotações serão mantidos.';
      if (!window.confirm(summary)) return;
      data = plan.data;
    } else if (!window.confirm('Substituir todos os decks, ajustes e cotações locais pelo conteúdo do backup?')) return;
    store.replacing = true;
    ownsReplacement = true;
    if (typeof document !== 'undefined' && document.body) {
      lockedPage = document.body;
      priorInert = lockedPage.inert;
      priorBusy = lockedPage.getAttribute('aria-busy');
      lockedPage.inert = true;
      lockedPage.setAttribute('aria-busy', 'true');
    }
    if (mode === 'replace') await store.saveQueue;
    if (store.syncState) {
      data.editorSync = structuredClone(store.syncState);
      if (mode === 'replace') DeckEditorSync.replaceLibrary(data.editorSync);
    }
    await store.replaceData(data);
    replacementCommitted = true;
    location.reload();
  } catch (error) {
    if (ownsReplacement && !replacementCommitted) store.replacing = false;
    if (replacementCommitted) store.failStorage();
    // A malformed JSON error can contain fragments of a user-owned backup.
    // Do not send the error/payload to the console or any external service.
    console.error('Miau Decks: importação não concluída');
    if (!store.storageFailed) new Notice(mode === 'merge'
      ? 'Não foi possível adicionar os decks. Os dados locais foram preservados.'
      : 'Não foi possível importar o backup. Os dados locais foram preservados.');
  } finally {
    if (ownsImport && !replacementCommitted) store.importing = false;
    if (lockedPage && (!replacementCommitted || store.storageFailed)) {
      lockedPage.inert = priorInert;
      if (priorBusy === null) lockedPage.removeAttribute('aria-busy');
      else lockedPage.setAttribute('aria-busy', priorBusy);
    }
  }
}

class BrowserSettings extends Modal {
  constructor(view) {
    super(view.app);
    this.view = view;
    this.store = view.plugin;
  }
  onOpen() {
    const root = this.contentEl;
    root.createEl('h2', { text: 'Ajustes do Miau Decks' });
    root.createEl('p', { text: 'Preços são consultados ao clicar em Consultar ou Atualizar. Se desejar, guarde as chaves neste perfil do navegador para não digitá-las novamente após uma atualização.' });
    privacyLink(root);
    const inputs = {};
    for (const [provider, title] of [
      ['myp', 'Token MYP Cards (opcional)'],
      ['reef', 'Chave ReefAPI para LigaMagic (4 créditos por consulta)'],
    ]) {
      const label = root.createEl('label', { cls: 'browser-field', text: title });
      inputs[provider] = label.createEl('input', {
        type: 'password', value: this.store.getSecret(provider),
        attr: { autocomplete: 'off', spellcheck: 'false', maxlength: SECRET_VALUE_LIMIT },
      });
    }
    const rememberLabel = root.createEl('label', { cls: 'browser-field' });
    const remember = rememberLabel.createEl('input', { type: 'checkbox', attr:{ 'aria-label': 'Guardar chaves neste navegador' } });
    remember.checked = this.store.rememberSecrets === true;
    rememberLabel.createSpan({text:'Guardar chaves neste navegador'});
    root.createEl('small',{text:'Armazenamento local, não criptografado pelo Miau Decks. As chaves não entram em backups, sincronização ou outras extensões. Para apagar, esvazie os campos e salve; para voltar ao modo de sessão, desmarque a opção.'});
    const label = root.createEl('label', { cls: 'browser-field', text: 'Quantidade de cartas parecidas' });
    const max = label.createEl('input', {
      type: 'number', value: this.store.settings.maxSimilar, attr: { min: 3, max: 12, step: 1, required: '' },
    });
    new Setting(root).addButton(button => button.setButtonText('Salvar ajustes').setCta().onClick(async () => {
      if (this.saving || !max.reportValidity() || this.store.storageFailed || this.store.replacing || this.store.importing) return;
      this.saving=true;
      try{
        const keys = { myp: inputs.myp.value.trim(), reef: inputs.reef.value.trim() };
        const saved = await saveBrowserSecrets(keys,remember.checked);
        this.store.sessionSecrets = saved.keys;
        this.store.rememberSecrets = saved.remember;
        this.store.secretEpoch++;
        this.store.settings.maxSimilar = max.valueAsNumber;
        await this.store.saveSettings();
        this.close();
      }catch(_){new Notice('Não foi possível confirmar os ajustes. Reabra a extensão para conferir as chaves antes de tentar novamente.');}
      finally{this.saving=false;}
    }));
    MiauAccount.settings(root, () => MiauAccount.chromiumStorage(chrome.storage.session), 'chromium', this.store);
    root.createEl('h3',{text:'Backups e listas'});
    const controls=root.createDiv({cls:'browser-controls'});
    const exportButton=controls.createEl('button',{text:'Exportar backup',attr:{type:'button','aria-haspopup':'true'}});
    const importButton=controls.createEl('button',{text:'Importar backup',attr:{type:'button','aria-haspopup':'true'}});
    const file=controls.createEl('input',{type:'file',attr:{accept:'.json,application/json',hidden:'','aria-label':'Arquivo backup JSON'}});
    let jsonMode='replace';
    const chooseJson=mode=>{jsonMode=mode;file.click();};
    file.onchange=async()=>{
      const [selected]=file.files;file.value='';
      if(!selected)return;
      if(this.saving){new Notice('Aguarde o salvamento dos ajustes antes de importar.');return;}
      if(this.store.importing||this.store.replacing)return;
      importButton.disabled=true;
      try{await importBackup(selected,this.store,jsonMode);}
      finally{importButton.disabled=false;}
    };
    headerMenu(exportButton,[['TXT · lista do deck',()=>exportDeckTxt(this.store)],['JSON · backup completo',()=>exportBackup(this.store)]]);
    headerMenu(importButton,[['TXT · novo deck',()=>{this.close();new ImportModal(this.app,(text,name)=>this.view.importText(text,{newDeckName:name,strictTxt:true}),true).open();}],['JSON · adicionar decks (manter atuais)',()=>chooseJson('merge')],['JSON · substituir biblioteca',()=>chooseJson('replace')]]);
  }
}

async function exportDeckTxt(store){
  const deck=store.getActiveDeck(),rows=deck?.cards;
  if(!rows){new Notice('Selecione um deck para exportar.');return;}
  const snapshot=JSON.stringify(rows);
  try{
    await store.saveQueue;
    if(store.getActiveDeck()!==deck||deck.cards!==rows||JSON.stringify(rows)!==snapshot)throw Error('O deck mudou. Exporte novamente.');
    const text=serializeDeckTxt(rows);
    const file=new Blob([text],{type:'text/plain;charset=utf-8'}),url=URL.createObjectURL(file);
    const link=document.createElement('a');link.href=url;link.download='miau-deck.txt';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch(_){new Notice('Não foi possível exportar a lista TXT sem perder dados. Use JSON ou confira o deck.');}
}
function headerMenu(button,items){
  button.onclick=()=>{
    const menu=new Menu();
    for(const [title,action] of items)menu.addItem(item=>item.setTitle(title).onClick(action));
    const bounds=button.getBoundingClientRect();
    menu.showAtMouseEvent({target:button,clientX:bounds.left,clientY:bounds.bottom});
  };
}
// Local visual preferences belong only to the browser profile, not decks,
// backup payloads, or the shared Obsidian view.
const BROWSER_LAYOUT_KEY = 'miau-decks-browser-layout-v1';
const BROWSER_CARD_ZOOMS = [75, 100, 125, 150, 175, 200];
function readBrowserDeckLayout(storage) {
  try {
    const value = JSON.parse(storage.getItem(BROWSER_LAYOUT_KEY));
    return {
      detailsOpen: value?.detailsOpen !== false,
      zoom: BROWSER_CARD_ZOOMS.includes(value?.zoom) ? value.zoom : 100,
    };
  } catch (_) { return { detailsOpen: true, zoom: 100 }; }
}

// Resolution labels come only from existing URLs for the same official
// printing/face; never construct a different URL or infer an edition.
const BROWSER_ART_WIDTHS = { small: 146, normal: 488, large: 672 };
function browserArtIdentity(value) {
  const safe = artImage(value);
  if (!safe) return null;
  const url = new URL(safe);
  const match = url.pathname.match(/^(\/file\/scryfall-cards)?\/(small|normal|large)\/(front|back)\/(.+)$/);
  if (!match || url.hash) return null;
  return { url: safe, width: BROWSER_ART_WIDTHS[match[2]], key: url.origin + (match[1] || '') + '/' + match[3] + '/' + match[4] + url.search };
}
function browserArtUpgrade(row, card, displayed, requiredWidth) {
  const current = browserArtIdentity(displayed);
  const base = browserArtIdentity(visualFaces(row, card, 'small')[0]?.url);
  if (!base || !current || current.key !== base.key || !Number.isFinite(requiredWidth) || requiredWidth <= current.width) return '';
  const choices = new Map();
  for (const size of ['small', 'normal', 'large']) {
    const candidate = browserArtIdentity(visualFaces(row, card, size)[0]?.url);
    if (candidate?.key === base.key && candidate.width > current.width) choices.set(candidate.url, candidate);
  }
  const sorted = [...choices.values()].sort((a, b) => a.width - b.width);
  return (sorted.find(item => item.width >= requiredWidth) || sorted.at(-1))?.url || '';
}

class BrowserArtworkQuality {
  constructor(view) {
    this.view = view;
    this.items = new WeakMap();
    this.visible = new Set();
    this.pending = new Map();
    this.ready = new Map();
    this.failed = new Set();
    this.frame = null;
    this.list = null;
  }
  disconnect() {
    if (this.frame !== null) this.host?.cancelAnimationFrame(this.frame);
    this.frame = null;
    this.intersections?.disconnect();
    this.resizes?.disconnect();
    this.host?.removeEventListener('resize', this.onResize);
    this.visible.clear();
    this.list = null;
  }
  begin(list) {
    this.disconnect();
    this.list = list;
    this.host = list.ownerDocument.defaultView;
    this.onResize = () => this.schedule();
    if (this.host.IntersectionObserver) {
      const observer = new this.host.IntersectionObserver(entries => {
        if (this.list !== list || this.intersections !== observer) return;
        for (const entry of entries) {
          if (entry.isIntersecting && list.contains(entry.target)) this.visible.add(entry.target);
          else this.visible.delete(entry.target);
        }
        this.schedule();
      }, { root: list });
      this.intersections = observer;
    }
    if (this.host.ResizeObserver) {
      this.resizes = new this.host.ResizeObserver(() => this.schedule());
      this.resizes.observe(list);
    }
    this.host.addEventListener('resize', this.onResize);
  }
  track(tile, row) {
    const image = tile.querySelector('.miau-decks-grid-art');
    if (!image) return;
    this.items.set(tile, { row, image });
    image.addEventListener('load', () => this.schedule());
    this.intersections?.observe(tile);
  }
  schedule() {
    if (!this.list || this.frame !== null) return;
    this.frame = this.host.requestAnimationFrame(() => {
      this.frame = null;
      this.refresh();
    });
  }
  candidate(tile) {
    const item = this.items.get(tile);
    if (!item || !this.list?.contains(tile) || !this.visible.has(tile) || !tile.isConnected) return '';
    const { row, image } = item;
    if (image.hidden || !image.complete || !image.naturalWidth || !this.view.deck.includes(row)) return '';
    const pixels = Math.ceil(tile.getBoundingClientRect().width * Math.max(1, this.host.devicePixelRatio || 1));
    if (image.naturalWidth >= pixels) return '';
    return browserArtUpgrade(row, this.view.cache.get(canon(row.name)), image.getAttribute('src'), pixels);
  }
  rememberFailure(url) {
    this.failed.add(url);
    if (this.failed.size > 128) this.failed.delete(this.failed.values().next().value);
    this.ready.delete(url);
  }
  preload(url) {
    const image = this.list.ownerDocument.createElement('img');
    const host = this.host;
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    let timer;
    image.src = url;
    const decoded = Promise.race([
      Promise.resolve().then(() => image.decode()),
      new Promise((_, reject) => { timer = host.setTimeout(() => reject(Error('Tempo limite da arte.')), 12000); }),
    ]);
    const pending = decoded.then(() => {
      if (!image.naturalWidth || !image.naturalHeight) throw Error('Arte indisponível.');
      this.ready.set(url, image);
      if (this.ready.size > 24) this.ready.delete(this.ready.keys().next().value);
    }).catch(() => {
      this.rememberFailure(url);
      image.removeAttribute('src');
    }).finally(() => {
      host.clearTimeout(timer);
      this.pending.delete(url);
      this.schedule();
    });
    this.pending.set(url, pending);
  }
  refresh() {
    for (const tile of this.visible) {
      if (!this.list?.contains(tile)) { this.visible.delete(tile); continue; }
      const target = this.candidate(tile);
      if (!target || this.failed.has(target)) continue;
      if (this.ready.has(target)) this.apply(tile, target);
      else if (this.pending.size < 4 && !this.pending.has(target)) this.preload(target);
    }
  }
  apply(tile, target) {
    // Source, current selection/face, zoom and visible DOM are checked after
    // decode. A late request can never replace another printing or a closed view.
    if (this.candidate(tile) !== target || !this.ready.has(target)) return;
    const { image } = this.items.get(tile);
    const previous = image.getAttribute('src');
    const oldError = image.onerror, oldLoad = image.onload;
    image.onerror = event => {
      image.onerror = oldError; image.onload = oldLoad;
      if (image.getAttribute('src') !== target) return oldError?.call(image, event);
      this.rememberFailure(target);
      image.src = previous;
    };
    image.onload = event => {
      image.onerror = oldError; image.onload = oldLoad;
      oldLoad?.call(image, event);
    };
    image.src = target;
    const hover = tile.parentElement?.querySelector('.miau-decks-stack-hover');
    if (hover?.getAttribute('src') === previous && parseFloat(hover.style.top) === tile.offsetTop) {
      hover.onerror = () => { hover.onerror = null; if (hover.getAttribute('src') === target) hover.src = previous; };
      hover.src = target;
    }
  }
}

class BrowserDecksView extends MiauDecksView {
  constructor(leaf, plugin) {
    super(leaf, plugin);
    this.browserLayout = readBrowserDeckLayout(window.localStorage);
    this.browserDetailScroll = 0;
    this.browserArtwork = new BrowserArtworkQuality(this);
  }
  syncBrowserBulkMode() {
    if (this.listPresentation.mode === 'pile') {
      // Park a valid grid selection so pile clicks always open the card.
      // Nothing here persists or changes cards.
      if (this.bulkSelection) {
        this.browserParkedBulkSelection = this.bulkCurrent() ? this.bulkSelection : null;
        this.bulkSelection = null;
      }
    } else if (this.browserParkedBulkSelection) {
      this.bulkSelection = this.browserParkedBulkSelection;
      this.browserParkedBulkSelection = null;
      // Edits, deck changes or replacement rows invalidate the old selection.
      if (!this.bulkCurrent()) this.bulkSelection = null;
    }
  }
  beginBulkSelection() {
    return this.listPresentation.mode !== 'pile' && super.beginBulkSelection();
  }
  resetSelection() {
    this.browserParkedBulkSelection = null;
    super.resetSelection();
  }
  renderList(root) {
    this.syncBrowserBulkMode();
    this.browserArtwork.begin(root);
    super.renderList(root);
  }
  renderCardTile(root, row, pile, bulkEligible) {
    super.renderCardTile(root, row, pile, pile ? false : bulkEligible);
    const tile = root.lastElementChild;
    if (pile) tile.onclick = () => this.selectRow(row);
    this.browserArtwork.track(tile, row);
  }
  async onClose() {
    this.browserParkedBulkSelection = null;
    this.browserArtwork.disconnect();
    return super.onClose();
  }
  render(options) {
    const oldList = this.contentEl.querySelector('.miau-decks-list');
    const scroll = oldList && options?.preserveScroll !== false
      ? [oldList.scrollLeft, oldList.scrollTop] : null;
    super.render(options);
    const toolbar = this.contentEl.querySelector('.miau-decks-toolbar');
    const bulk = toolbar.querySelector('.miau-decks-bulk-controls');
    const own = bulk.createEl('button', {
      cls: 'browser-decks-bulk-own', text: '✓ Marcar selecionadas como Tenho',
      attr: { type: 'button', 'aria-label': 'Marcar selecionadas como Tenho' },
    });
    const remove = bulk.querySelector('.miau-decks-bulk-remove');
    bulk.insertBefore(own, remove);
    own.onclick = () => this.markBrowserBulkOwned();
    this.updateBulkSelectionUI();
    const layout = toolbar.createDiv({ cls: 'browser-decks-layout-controls', attr: { role: 'group', 'aria-label': 'Zoom das cartas' } });
    const presentation = toolbar.querySelector('.miau-decks-list-presentation');
    if (presentation) toolbar.insertBefore(layout, presentation.nextSibling);
    const minus = layout.createEl('button', {
      cls: 'browser-decks-zoom-minus', text: '−', attr: { type: 'button', title: 'Diminuir cartas', 'aria-label': 'Diminuir cartas' },
    });
    minus.onclick = () => this.adjustBrowserZoom(-1);
    layout.createSpan({ cls: 'browser-decks-zoom-value', attr: { 'aria-live': 'polite', 'aria-label': 'Zoom das cartas' } });
    const plus = layout.createEl('button', {
      cls: 'browser-decks-zoom-plus', text: '+', attr: { type: 'button', title: 'Aumentar cartas', 'aria-label': 'Aumentar cartas' },
    });
    plus.onclick = () => this.adjustBrowserZoom(1);
    this.applyBrowserLayout(false);
    if (scroll) {
      const list = this.contentEl.querySelector('.miau-decks-list');
      list.scrollLeft = scroll[0]; list.scrollTop = scroll[1];
    }
    const settings = toolbar.createEl('button', { cls: 'miau-decks-settings-button', attr: { type: 'button', title: 'Ajustes', 'aria-label': 'Ajustes' } });
    drawIcon(settings, 'settings');
    settings.onclick = () => new BrowserSettings(this).open();
  }
  updateBulkSelectionUI() {
    this.syncBrowserBulkMode();
    super.updateBulkSelectionUI();
    const bulk = this.contentEl.querySelector('.miau-decks-bulk-controls');
    if (bulk) {
      const hidden = this.listPresentation.mode === 'pile';
      bulk.hidden = hidden;
      bulk.style.display = hidden ? 'none' : '';
    }
    const button = this.contentEl.querySelector('.browser-decks-bulk-own');
    if (!button) return;
    const state = this.bulkSelection;
    button.hidden = !state;
    button.disabled = !state || ![...state.selected].some(row => owned(row) < row.count)
      || this.savingSuggestion || this.savingCommanders || this.savingArt;
  }
  async markBrowserBulkOwned() {
    if (this.listPresentation.mode === 'pile' || !this.bulkCurrent() || this.bulkRemovalModal || this.savingSuggestion || this.savingCommanders || this.savingArt) return false;
    const state = this.bulkSelection;
    const selected = [...state.selected];
    if (!selected.length || selected.some(row => !this.bulkEligible(row, state.rows))) return false;
    const changes = selected.filter(row => owned(row) < row.count).map(row => ({
      row, previous: row.owned, hadOwned: Object.prototype.hasOwnProperty.call(row, 'owned'),
      missing: row.count - owned(row),
    }));
    if (!changes.length) return false;
    const wasInert = this.contentEl.inert;
    this.savingSuggestion = true;
    this.contentEl.inert = true;
    let success = false;
    try {
      for (const { row } of changes) row.owned = row.count;
      state.snapshot = snapshotRows(state.rows);
      await this.plugin.persistDecks();
      success = true;
      // Previous undo plans refer to an older snapshot and must not overwrite ownership.
      this.suggestionUndo = null;
    } catch (_) {
      for (const { row, previous, hadOwned } of changes) {
        if (hadOwned) row.owned = previous;
        else delete row.owned;
      }
      state.snapshot = snapshotRows(state.rows);
      new Notice('Não foi possível salvar. A seleção e as quantidades anteriores foram preservadas.');
    } finally {
      this.savingSuggestion = false;
      this.contentEl.inert = wasInert;
    }
    if (this.bulkSelection === state && this.bulkCurrent()) {
      this.render();
      const button = this.contentEl.querySelector('.browser-decks-bulk-own:not(:disabled)');
      (button || this.contentEl.querySelector('.miau-decks-bulk-clear:not(:disabled)'))?.focus({ preventScroll: true });
    }
    if (success) {
      const copies = changes.reduce((sum, change) => sum + change.missing, 0);
      new Notice(copies + ' cópia(s) marcada(s) como Tenho em ' + changes.length + ' carta(s).');
    }
    return success;
  }
  saveBrowserLayout() {
    try { window.localStorage.setItem(BROWSER_LAYOUT_KEY, JSON.stringify(this.browserLayout)); }
    catch (_) { /* The current layout remains usable if preferences cannot be persisted. */ }
  }
  setBrowserDetailsOpen(open) {
    if (open === this.browserLayout.detailsOpen) return;
    const detail = this.contentEl.querySelector('.miau-decks-detail');
    if (!open && detail) this.browserDetailScroll = detail.scrollTop;
    this.browserLayout.detailsOpen = open;
    this.saveBrowserLayout();
    this.applyBrowserLayout();
    if (open && detail) detail.scrollTop = this.browserDetailScroll;
  }
  adjustBrowserZoom(direction) {
    const index = BROWSER_CARD_ZOOMS.indexOf(this.browserLayout.zoom);
    const next = BROWSER_CARD_ZOOMS[index + direction];
    if (next === undefined) return;
    this.browserLayout.zoom = next;
    this.saveBrowserLayout();
    this.applyBrowserLayout();
    const control = this.contentEl.querySelector(direction > 0 ? '.browser-decks-zoom-plus' : '.browser-decks-zoom-minus');
    // Keep keyboard users in the zoom group when reaching a disabled end.
    if (control?.disabled) this.contentEl.querySelector(direction > 0 ? '.browser-decks-zoom-minus' : '.browser-decks-zoom-plus')?.focus();
  }
  applyBrowserLayout(preserveAnchor = true) {
    const main = this.contentEl.querySelector('.miau-decks-main');
    const list = main?.querySelector('.miau-decks-list');
    const detail = main?.querySelector('.miau-decks-detail');
    const splitter = main?.querySelector('.miau-decks-splitter');
    if (!main || !list || !detail || !splitter) return;
    const bounds = list.getBoundingClientRect();
    const anchor = preserveAnchor ? Array.from(list.querySelectorAll('.miau-decks-card-tile')).find(tile => {
      const rect = tile.getBoundingClientRect();
      return rect.bottom > bounds.top && rect.top < bounds.bottom && rect.right > bounds.left && rect.left < bounds.right;
    }) : null;
    const relative = anchor?.getBoundingClientRect();
    const { detailsOpen, zoom } = this.browserLayout;
    detail.id = 'browser-decks-detail';
    detail.hidden = !detailsOpen;
    splitter.hidden = !detailsOpen;
    main.classList.toggle('browser-decks-detail-closed', !detailsOpen);
    main.style.setProperty('--browser-decks-card-zoom', String(zoom / 100));
    // Only geometry changes: no card nodes, art requests or selections reset.
    if (anchor && relative) {
      const rect = anchor.getBoundingClientRect(), now = list.getBoundingClientRect();
      list.scrollTop += rect.top - now.top - (relative.top - bounds.top);
      if (this.listPresentation.mode === 'pile') list.scrollLeft += rect.left - now.left - (relative.left - bounds.left);
    }
    const minus = this.contentEl.querySelector('.browser-decks-zoom-minus');
    const plus = this.contentEl.querySelector('.browser-decks-zoom-plus');
    const value = this.contentEl.querySelector('.browser-decks-zoom-value');
    if (minus) minus.disabled = zoom === BROWSER_CARD_ZOOMS[0];
    if (plus) plus.disabled = zoom === BROWSER_CARD_ZOOMS[BROWSER_CARD_ZOOMS.length - 1];
    if (value) value.textContent = zoom + '%';
    this.browserArtwork.schedule();
  }
  renderDetail(root) {
    super.renderDetail(root);
    const close = root.createEl('button', {
      cls: 'browser-decks-details-close', text: '×',
      attr: { type: 'button', title: 'Fechar detalhes', 'aria-label': 'Fechar detalhes' },
    });
    root.prepend(close);
    close.onclick = () => {
      this.setBrowserDetailsOpen(false);
      const list = this.contentEl.querySelector('.miau-decks-list');
      const bounds = list?.getBoundingClientRect();
      const selected = Array.from(list?.querySelectorAll('.miau-decks-card-tile.is-selected:not(:disabled)') || []).find(tile => {
        const rect = tile.getBoundingClientRect();
        return bounds && rect.width > 0 && rect.height > 0 && rect.bottom > bounds.top && rect.top < bounds.bottom && rect.right > bounds.left && rect.left < bounds.right;
      });
      const target = selected || this.contentEl.querySelector('.browser-decks-zoom-plus:not(:disabled), .browser-decks-zoom-minus:not(:disabled)');
      target?.focus({ preventScroll: true });
    };
  }
  showDetail(card, row) {
    // Shared selection validates the exact row and its async result first.
    // Reopening here cannot replay a stale or bulk-selection click.
    this.setBrowserDetailsOpen(true);
    super.showDetail(card, row);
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
    if (!await requestPrivacyConsent(root)) return;
    const store = new MiauDecksPlugin();
    await store.loadSettings();
    const secrets = await loadBrowserSecrets();
    store.sessionSecrets = secrets.keys;
    store.rememberSecrets = secrets.remember;
    const view = new BrowserDecksView({ root, app: store.app }, store);
    await view.onOpen();
    // Closing or reloading the page releases the Web Lock.
    await new Promise(() => {});
  });
}

window.addEventListener('unhandledrejection', event => reportError(event.reason));
start().catch(reportError);
