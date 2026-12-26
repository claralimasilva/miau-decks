'use strict';
// SPDX-License-Identifier: GPL-3.0-only
const assert = require('node:assert/strict');
const { readFileSync, readdirSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const extension = path.join(__dirname, 'dist');
const read = name => readFileSync(path.join(extension, name), 'utf8');

function unitEnvironment(fetch, extras = {}) {
  const context = vm.createContext({
    HTMLElement: class {},
    window: { addEventListener() {} },
    URL, Headers, AbortSignal, fetch, ...extras,
  });
  const bundle = read('app.js');
  const start = bundle.lastIndexOf('start().catch(reportError);');
  vm.runInContext(bundle.slice(0, start) + 'globalThis.api = {readBackup, requestUrl, start};\n})();', context);
  return context.api;
}

test('MV3 has fixed hosts, no popup and no Obsidian workspace code', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(readdirSync(extension).sort(), [
    'LICENSE', 'app.html', 'app.js', 'background.js', 'browser.css',
    'manifest.json', 'privacy.html', 'styles.css',
  ]);
  assert.match(read('privacy.html'), /Política de privacidade/);
  assert.doesNotMatch(read('privacy.html'), /<script|<iframe/);
  assert.equal(manifest.action.default_popup, undefined);
  assert.equal(manifest.content_scripts, undefined);
  assert.deepEqual(manifest.permissions, ['storage', 'unlimitedStorage']);
  assert.deepEqual(manifest.host_permissions.sort(), [
    'https://api.bcb.gov.br/*', 'https://api.reefapi.com/*', 'https://api.scryfall.com/*',
    'https://api2.moxfield.com/*', 'https://mypcards.com/*',
  ]);
  assert.doesNotMatch(read('app.js'), /require\("obsidian"\)|moveLeafToPopout|secretStorage\.getSecret/);
  assert.equal(read('styles.css'), readFileSync(path.join(__dirname, '../styles.css'), 'utf8'));
});

test('decline reads only consent marker, not decks or session keys', async () => {
  const reads = [];
  const writes = [];
  const children = [];
  const node = () => ({
    addClass() {}, removeClass() {}, empty() { children.length = 0; },
    createEl(tag, options) {
      const value = { tag, ...options };
      children.push(value);
      return value;
    },
    createDiv() { return node(); },
  });
  const root = node();
  const chrome = {
    runtime: { getURL: name => name },
    storage: {
      local: {
        get: async key => { reads.push(key); return {}; },
        set: async data => { writes.push(data); },
      },
      session: { get: async key => { reads.push(key); return {}; } },
    },
  };
  const { start } = unitEnvironment(async () => {
    throw Error('No query allowed before consent');
  }, {
    chrome,
    navigator: { locks: { request: async (_, __, callback) => callback({}) } },
    document: { querySelector: () => root },
  });
  const opening = start();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reads, ['miau-decks-privacy']);
  assert.deepEqual(writes, []);
  children.find(child => child.text === 'Agora não').onclick();
  await opening;
  assert.deepEqual(reads, ['miau-decks-privacy']);
  assert.deepEqual(writes, []);
});

test('backup supports current and legacy Obsidian data and projects only supported fields', () => {
  const { readBackup } = unitEnvironment();
  const cards = [{ name: 'Carta A', board: 'Commander', count: 1, owned: 1, note: 'Nota', functions: ['draw'] }];
  const saved = readBackup(JSON.stringify({
    decks: [{ id: 'original', name: 'Deck', cards }],
    activeDeckId: 'original',
    settings: { maxSimilar: 9, splitRatio: 44, mypSecret: 'reference', reefSecret: 'token' },
    priceQuotes: { 'myp|id': { at: 1, value: 'R$ 3,50' } },
  }));
  assert.deepEqual(JSON.parse(JSON.stringify(saved.decks[0].cards)), cards);
  assert.equal(saved.activeDeckId, 'original');
  assert.equal(saved.priceQuotes['myp|id'].value, 'R$ 3,50');
  assert.deepEqual(JSON.parse(JSON.stringify(saved.settings)), { maxSimilar: 9, splitRatio: 44 });
  const legacy = readBackup(JSON.stringify({ deck: [{ name: 'Carta B', count: 1 }] }));
  assert.equal(legacy.decks[0].cards[0].name, 'Carta B');
  assert.throws(() => readBackup(JSON.stringify({ deck: [{ name: 'Carta C', count: 0 }] })), /inválido/);
});

test('transport limits destinations, credentials and redirects before connecting', async () => {
  const requests = [];
  const { requestUrl } = unitEnvironment(async (url, options) => {
    requests.push({ url, options });
    return { status: 200, text: async () => '{}' };
  });
  await assert.rejects(requestUrl({ url: 'https://api.scryfall.com/other' }), /Endpoint/);
  await assert.rejects(requestUrl({ url: 'https://api.scryfall.com.example.com/cards/search' }), /Endpoint/);
  await assert.rejects(requestUrl({ url: 'https://user@api.scryfall.com/cards/search' }), /Endpoint/);
  assert.equal(requests.length, 0);
  await requestUrl({
    url: 'https://api.scryfall.com/cards/search?q=cat',
    headers: { 'User-Agent': 'synthetic', 'x-api-key': 'synthetic', 'X-Api-Token': 'synthetic' },
  });
  assert.equal(requests[0].options.redirect, 'error');
  assert.equal(requests[0].options.credentials, 'omit');
  assert.deepEqual([...requests[0].options.headers.keys()], []);
});

const cards = [
  card('Líder de Teste', 'Legendary Creature — Cat', 1),
  card('Terreno de Teste', 'Basic Land', 2),
  card('Sugestão de Teste', 'Legendary Creature — Cat', 3),
];
function card(name, type, index) {
  const image = 'https://cards.scryfall.io/normal/front/test-' + index + '.png';
  return {
    object: 'card', id: 'synthetic-' + index, oracle_id: 'oracle-' + index,
    name, type_line: type, image_uris: { small: image, normal: image, large: image },
    prices: { usd: '1.00' }, set: 'abc', collector_number: String(index), tcgplayer_id: 1000 + index,
    oracle_text: 'Flying. Draw a card.', keywords: ['Flying'], color_identity: ['R'],
    games: ['paper'], legalities: { commander: 'legal' }, cmc: 3,
  };
}

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYBYAAAAASUVORK5CYII=', 'base64');

async function intercept(context, observed, all = []) {
  await context.route('https://**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    all.push(url.href);
    if (url.hostname === 'api.scryfall.com' && url.pathname === '/cards/collection') {
      const { identifiers } = request.postDataJSON();
      await route.fulfill({ json: { data: identifiers.map(({ name }) => cards.find(item => item.name === name)) } });
    } else if (url.hostname === 'api.scryfall.com' && url.pathname === '/cards/search') {
      await route.fulfill({ json: { data: [cards[2]], has_more: false } });
    } else if (url.hostname === 'api.scryfall.com' && url.pathname === '/cards/named') {
      await route.fulfill({ json: cards.find(item => item.name === url.searchParams.get('fuzzy')) });
    } else if (url.hostname === 'cards.scryfall.io') {
      await route.fulfill({ body: pixel, contentType: 'image/png' });
    } else if (url.hostname === 'mypcards.com') {
      observed.push((await request.allHeaders())['x-api-token']);
      await route.fulfill({ json: { cards: [{
        id_marca: 1, name_en: cards[0].name, edition_code: 'ABC',
        tcg_productId: 1001, min_price: '3.50', min_price_condition: 'NM',
      }] } });
    } else {
      await route.abort();
    }
  });
}

test('Chromium loads MV3, reopens persisted decks and round-trips a backup', {
  skip: process.env.MIAU_UNIT_ONLY === '1', timeout: 60000,
}, async () => {
  const { chromium } = require('playwright');
  const profile = mkdtempSync(path.join(tmpdir(), 'miau-chromium-'));
  let context;
  async function launch() {
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      ignoreDefaultArgs: ['--disable-extensions'],
      args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
    });
  }
  try {
    await launch();
    const requests = [];
    const allRequests = [];
    await intercept(context, requests, allRequests);
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const appUrl = new URL('/app.html', worker.url()).href;
    const fixtureData = {
      decks: [{ id: 'consent-fixture', name: 'Deck privado antes do aceite',
        cards: [{ name: cards[0].name, count: 1, board: 'Main' }] }],
      activeDeckId: 'consent-fixture',
    };
    // An old disclosure version must not grant consent for this version.
    await worker.evaluate(async data => {
      await chrome.storage.local.set({
        'miau-decks-data': data,
        'miau-decks-privacy': { version: 0, accepted: true },
      });
    }, fixtureData);
    const opened = context.waitForEvent('page');
    await worker.evaluate(() => openDecks());
    let page = await opened;
    await page.waitForURL(appUrl);
    const click = name => page.getByRole('button', { name, exact: true }).click();
    await page.getByRole('heading', { name: 'Privacidade do Miau Decks' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Importar deck', exact: true }).count(), 0);
    assert.equal(allRequests.length, 0, 'no queries before consent');
    await click('Agora não');
    await page.getByRole('heading', { name: 'Miau Decks ainda não foi aberto' }).waitFor();
    assert.equal(await page.getByText('Deck privado antes do aceite', { exact: true }).count(), 0);
    assert.equal(allRequests.length, 0, 'decline does not request data');
    const declined = await worker.evaluate(() => chrome.storage.local.get(['miau-decks-data', 'miau-decks-privacy']));
    assert.deepEqual(declined['miau-decks-data'], fixtureData);
    assert.deepEqual(declined['miau-decks-privacy'], { version: 0, accepted: true });
    // Clear only the synthetic deck, then explicitly consent and run the original flow.
    await worker.evaluate(() => chrome.storage.local.remove('miau-decks-data'));
    await click('Rever aviso de privacidade');
    await page.getByRole('heading', { name: 'Privacidade do Miau Decks' }).waitFor();
    await click('Aceitar e abrir');
    await page.getByRole('button', { name: 'Importar deck', exact: true }).waitFor();
    assert.deepEqual(
      (await worker.evaluate(() => chrome.storage.local.get('miau-decks-privacy')))['miau-decks-privacy'],
      { version: 1, accepted: true },
    );
    await click('Importar deck');
    await page.locator('textarea').fill('Commander\n1 Líder de Teste\n\nSideboard\n3 Terreno de Teste');
    await click('Importar');
    await page.locator('.miau-decks-card-tile[aria-label="Líder de Teste"]').click();
    await page.waitForFunction(() => document.querySelector('.miau-decks-art')?.naturalWidth > 0);
    await click('Tenho a carta');
    await click('Comentar carta');
    await page.locator('textarea').fill('Nota que sobrevive ao navegador');
    await click('Salvar');
    await page.getByText('Nota que sobrevive ao navegador', { exact: true }).waitFor();
    await click('Ajustes');
    await page.getByLabel('Token MYP Cards (opcional)', { exact: true }).fill('fixture-session-token');
    await click('Salvar ajustes');
    await page.locator('.miau-decks-price').filter({ hasText: 'MYP Cards' })
      .getByRole('button', { name: 'Consultar', exact: true }).click();
    await page.getByText(/3,50/).waitFor();
    assert.deepEqual(requests, ['fixture-session-token']);
    await page.getByRole('button', { name: 'Comparar Sugestão de Teste' }).waitFor();
    const decorativeIcon = page.getByRole('button', { name: 'Análise do deck', exact: true })
      .locator('.miau-decks-analysis-icon span[aria-hidden="true"]');
    assert.equal(await decorativeIcon.textContent(), '▥');
    await click('Análise do deck');
    await page.getByRole('dialog').getByText('Visão geral').waitFor();
    await click('Fechar');

    await worker.evaluate(() => openDecks());
    assert.equal(context.pages().filter(tab => tab.url() === appUrl).length, 1);
    const duplicate = await context.newPage();
    await duplicate.goto(appUrl);
    await duplicate.getByText('Miau Decks já está aberto em outra aba.').waitFor();
    await duplicate.close();

    await page.close();
    const reopened = context.waitForEvent('page');
    await worker.evaluate(() => openDecks());
    page = await reopened;
    await page.getByText(/1\/4 na coleção/).waitFor();
    await context.close();

    await launch();
    await intercept(context, requests);
    page = await context.newPage();
    await page.goto(appUrl);
    await page.getByText(/1\/4 na coleção/).waitFor();
    await page.locator('.miau-decks-card-tile[aria-label="Líder de Teste"]').click();
    await page.getByText('Nota que sobrevive ao navegador', { exact: true }).waitFor();
    await page.getByText(/3,50/).waitFor();
    assert.deepEqual(requests, ['fixture-session-token'], 'cached price must not make another request');
    await click('Ajustes');
    assert.equal(await page.getByLabel('Token MYP Cards (opcional)', { exact: true }).inputValue(), '');
    const download = page.waitForEvent('download');
    await click('Exportar backup');
    const backupPath = await (await download).path();
    const backup = readFileSync(backupPath, 'utf8');
    assert.doesNotMatch(backup, /fixture-session-token|mypSecret|reefSecret/);
    const exported = JSON.parse(backup);
    assert.ok(exported.priceQuotes['myp|synthetic-1']);
    assert.deepEqual(exported.decks[0].cards.map(row => row.board), ['Commander', 'Sideboard']);
    await click('Fechar');
    await click('Renomear');
    await page.getByRole('dialog').locator('input').fill('Título intermediário');
    await click('Salvar');
    await page.getByRole('option', { name: 'Título intermediário' }).waitFor({ state: 'attached' });

    await click('Ajustes');
    const input = page.locator('input[type=file]');
    await input.setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
    await page.getByText('Não foi possível importar o backup. Os dados locais foram preservados.').waitFor();
    await page.getByRole('option', { name: 'Título intermediário' }).waitFor({ state: 'attached' });
    page.once('dialog', dialog => dialog.accept());
    await input.setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
    await page.getByRole('option', { name: exported.decks[0].name }).waitFor({ state: 'attached' });
    await page.getByText(/1\/4 na coleção/).waitFor();
  } finally {
    await context?.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
