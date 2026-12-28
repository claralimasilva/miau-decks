'use strict';
// SPDX-License-Identifier: GPL-3.0-only
const assert = require('node:assert/strict');
const { readFileSync, readdirSync, mkdirSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { webcrypto, createHash } = require('node:crypto');

const extension = path.join(__dirname, 'dist');
const read = name => readFileSync(path.join(extension, name), 'utf8');

function unitEnvironment(fetch, extras = {}) {
  const context = vm.createContext({
    HTMLElement: class {},
    window: { addEventListener() {} },
    URL, URLSearchParams, Headers, AbortSignal, TextEncoder, TextDecoder, crypto: webcrypto, fetch, ...extras,
  });
  const bundle = read('app.js');
  const start = bundle.lastIndexOf('start().catch(reportError);');
  vm.runInContext(bundle.slice(0, start) + 'globalThis.api = {readBackup, requestUrl, start, validatePortableSnapshot, SNAPSHOT_BYTE_LIMIT, MiauDecksPlugin, importBackup, mergeBackupDecks, artPreference, visualFaces, quoteKey, copyArtwork, autoRoles, assignedRoles, quoteMyp, mypProductUrl, providerLink, parseDeckText, serializeDeckTxt, readDeckTxt, looseCardSnapshot, commanderEligible, MiauDecksView, loadBrowserSecrets, saveBrowserSecrets, catalogMatch, readBrowserDeckLayout, browserArtUpgrade};\n})();', context);
  return context.api;
}

test('browser layout defaults safely and accepts only bounded zoom steps', () => {
  const { readBrowserDeckLayout } = unitEnvironment(async()=>{throw Error('unexpected network');});
  const read = text => JSON.parse(JSON.stringify(readBrowserDeckLayout({ getItem: () => text })));
  assert.deepEqual(read(null), { detailsOpen: true, zoom: 100 });
  assert.deepEqual(read('{'), { detailsOpen: true, zoom: 100 });
  assert.deepEqual(read('{"detailsOpen":false,"zoom":150}'), { detailsOpen: false, zoom: 150 });
  assert.deepEqual(read('{"detailsOpen":0,"zoom":999}'), { detailsOpen: true, zoom: 100 });
  assert.deepEqual(read('{"detailsOpen":false,"zoom":"125"}'), { detailsOpen: false, zoom: 100 });
});

test('browser art zoom chooses only supplied, safe variants of the same face', () => {
  const { browserArtUpgrade } = unitEnvironment(async()=>{throw Error('unexpected network');});
  const small='https://cards.scryfall.io/small/front/a/b/exact.jpg?1';
  const normal='https://cards.scryfall.io/normal/front/a/b/exact.jpg?1';
  const large='https://cards.scryfall.io/large/front/a/b/exact.jpg?1';
  const row={name:'Carta'};
  const card={name:'Carta',image_uris:{small,normal,large}};
  assert.equal(browserArtUpgrade(row,card,small,130),'');
  assert.equal(browserArtUpgrade(row,card,small,250),normal);
  assert.equal(browserArtUpgrade(row,card,small,500),large);
  assert.equal(browserArtUpgrade(row,card,normal,100),'','never downgrade');
  assert.equal(browserArtUpgrade(row,{...card,image_uris:{small,normal:'https://cards.scryfall.io/normal/back/a/b/exact.jpg?1'}},small,250),'');
  assert.equal(browserArtUpgrade(row,{...card,image_uris:{small,normal:'https://example.invalid/normal/front/a/b/exact.jpg?1'}},small,250),'');
  assert.equal(browserArtUpgrade(row,{...card,image_uris:{small,normal:normal.replace('exact','other')}},small,250),'');
  assert.equal(browserArtUpgrade(row,{...card,image_uris:{small}},small,250),'','no guessed URL');
  const oracle='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', printing='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const alternateSmall=small.replace('exact','alternate'), alternateNormal=normal.replace('exact','alternate');
  const preferred={...row,preferredArt:{oracleId:oracle,printingId:printing,images:[{name:'Carta',small:alternateSmall,normal:alternateNormal}]}};
  assert.equal(browserArtUpgrade(preferred,{...card,oracle_id:oracle},alternateSmall,250),alternateNormal,'preferred printing remains selected');
  assert.equal(browserArtUpgrade(preferred,{...card,oracle_id:oracle},alternateSmall,500),alternateNormal,'never fallback to another printing');
});

test('TXT roundtrip, strict attached file and eligible modal double-faced commander', async () => {
    const api=unitEnvironment(async()=>{throw Error('unexpected network');});
    const records=[{name:'Carta 60',count:3,board:'Main',note:'not in TXT'},{name:'Comandante',count:1,board:'Commander'},{name:'Reserva',count:2,board:'Sideboard',owned:2}];
    const txt=api.serializeDeckTxt(records);
    assert.equal(txt,'3 Carta 60\n\nCommander\n1 Comandante\n\nSideboard\n2 Reserva\n');
    assert.deepEqual(JSON.parse(JSON.stringify(api.parseDeckText(txt,true))),records.map(({name,count,board})=>({name,count,board})));
    assert.equal(api.parseDeckText('1 Sol Ring (CMM) 396',true)[0].name,'Sol Ring');
    const fixture=(name,data)=>({name,size:data.length,arrayBuffer:async()=>data});
    assert.equal(await api.readDeckTxt(fixture('deck.txt',Buffer.from(txt,'utf8'))),txt);
    await assert.rejects(api.readDeckTxt(fixture('deck.json',Buffer.from(txt,'utf8'))));
    await assert.rejects(api.readDeckTxt(fixture('deck.txt',Buffer.from([0xff,0xfe]))));
    await assert.rejects(api.readDeckTxt(fixture('deck.txt',Buffer.from('1 Carta\nnot a card'))));
    await assert.rejects(api.readDeckTxt(fixture('deck.txt',Buffer.from('0 Carta'))));
    await assert.rejects(api.readDeckTxt({name:'deck.txt',size:1024*1024+1,arrayBuffer:async()=>{throw Error('must not read oversized');}}));
    assert.throws(()=>api.serializeDeckTxt([{name:'Test (SET)',count:1,board:'Main'}]));
    const mdfc={object:'card',id:'ab000000-0000-0000-0000-000000000098',oracle_id:'cd000000-0000-0000-0000-000000000098',name:'Frente // Verso',type_line:'Legendary Creature — Cat // Land',color_identity:['R'],games:['paper'],legalities:{commander:'legal'},card_faces:[{name:'Frente',type_line:'Legendary Creature — Cat',mana_cost:'{R}'},{name:'Verso',type_line:'Land'}]};
    const snap=api.looseCardSnapshot(mdfc);
    assert.equal(snap.card_faces[0].type_line,'Legendary Creature — Cat');assert.equal(snap.card_faces[0].mana_cost,'{R}');assert.equal(api.commanderEligible(snap),true);

});

test('Considering survives TXT and JSON portable backups', () => {
    const api=unitEnvironment(async()=>{throw Error('unexpected network');});
    const cards=[{name:'Leader',count:1,board:'Commander'},{name:'Candidate',count:1,board:'Considering',note:'keep',owned:1}];
    const backup=api.readBackup(JSON.stringify({decks:[{id:'one',name:'Deck',cards}],activeDeckId:'one'}));
    assert.equal(backup.decks[0].cards[1].board,'Considering');
    assert.equal(backup.decks[0].cards[1].note,'keep');
    assert.equal(api.parseDeckText(api.serializeDeckTxt(cards),true)[1].board,'Considering');
});

test('provider headers use proven MYP product and user-supplied Liga card route without network', () => {
    const api=unitEnvironment(async()=>{throw Error('unexpected price request');});

    const card={name:'Carta & teste',set:'THB',tcgplayer_id:123};
    const row={id_marca:1,name_en:card.name,edition_code:'THB',tcg_productId:123,min_price:'3.50',link:'/magic/produto/97325/carta-teste'};
    const exact=api.quoteMyp({cards:[row]},card);
    assert.equal(api.providerLink('myp',card,exact).href,'https://mypcards.com/magic/produto/97325/carta-teste');
    assert.equal(api.providerLink('myp',card,exact).kind,'product');
    assert.equal(api.providerLink('myp',{...card,tcgplayer_id:999},exact).kind,'catalog');
    assert.equal(api.providerLink('myp',{...card,name:'Outra carta'},exact).kind,'catalog');
    assert.equal(api.providerLink('myp',card,{...exact,urlProof:undefined}).kind,'catalog','legacy quote no proof');
    // The public example proves the route's grammar, not its edition or ID
    // in the response. Use a separate synthetic row for identity tests.
    const publicExample='https://mypcards.com/outros/produto/320027/nekusar-o-arrasador-de-mentes';
    assert.equal(api.mypProductUrl(publicExample),publicExample);
    const alternateRoute='/outros/produto/123456/carta-teste';
    const quoteOutros=api.quoteMyp({cards:[{...row,link:alternateRoute}]},card);
    assert.equal(api.providerLink('myp',card,quoteOutros).href,'https://mypcards.com'+alternateRoute);
    assert.equal(api.providerLink('myp',{...card,set:'SLD'},quoteOutros).kind,'catalog');
    assert.equal(api.providerLink('myp',{...card,name:'Carta diferente'},quoteOutros).kind,'catalog');
    assert.equal(api.providerLink('myp',card,{...quoteOutros,urlProof:undefined}).kind,'catalog');
    assert.equal(api.providerLink('myp',card,api.quoteMyp({cards:[{...row,name_en:'Carta diferente',link:alternateRoute}]},card)).kind,'catalog');
    for(const link of ['https://other.example/outros/produto/123456/carta-teste','https://mypcards.com.evil.test/outros/produto/123456/carta-teste','https://mypcards.com:443/outros/produto/123456/carta-teste','https://user@mypcards.com/outros/produto/123456/carta-teste','https://mypcards.com/outros/produto/123456/carta-teste?x=1','https://mypcards.com/outros/produto/123456/carta-teste#x','//mypcards.com/outros/produto/123456/carta-teste','/outros/produto/123456/%2e%2e','/outros/produto/123456/a%2fb','/outros/produto/123456/../carta','/outros/produto/123456/carta/','/other/produto/123456/carta','/outros/edicao/123456/carta','/outros/produto/0/carta']){
        assert.equal(api.mypProductUrl(link),'');
        assert.equal(api.providerLink('myp',card,api.quoteMyp({cards:[{...row,link}]},card)).kind,'catalog');
        assert.equal(api.providerLink('myp',card,{...quoteOutros,url:link}).kind,'catalog');
    }
    const other={...row,edition_code:'SLD',tcg_productId:456,min_price:'2.00',link:'https://mypcards.com/magic/produto/191185/carta-teste'};
    const across=api.quoteMyp({cards:[other]},card);
    assert.equal(api.providerLink('myp',card,across).href,other.link);
    assert.match(api.providerLink('myp',card,across).action,/edição da cotação/);
    assert.equal(api.providerLink('myp',card,api.quoteMyp({cards:[row,{...row,min_price:'2.99'}]},card)).kind,'catalog','duplicate provider identity');
    for(const link of ['https://mypcards.com/magic','https://mypcards.com/magic/edicao/THB','https://mypcards.com/magic/produto/97325/carta-teste?token=secret','https://mypcards.com/magic/produto/97325/carta-teste#fragment','https://mypcards.com.evil.test/magic/produto/97325/carta','https://user@mypcards.com/magic/produto/97325/carta','https://mypcards.com:8443/magic/produto/97325/carta','//mypcards.com/magic/produto/97325/carta','/magic/produto/97325/../97325/carta','/magic/produto/97325/%63arta']){
        assert.equal(api.mypProductUrl(link),'');
        assert.equal(api.providerLink('myp',card,api.quoteMyp({cards:[{...row,link}]},card)).kind,'catalog');
        assert.equal(api.providerLink('myp',card,{...exact,url:link}).kind,'catalog');
    }
    assert.equal(api.providerLink('myp',card,api.quoteMyp({cards:[{...row,tcg_productId:null}]},card)).kind,'catalog');
    assert.equal(api.providerLink('myp',card,api.quoteMyp({cards:[{...row,name_en:'Outro'}]},card)).kind,'catalog');
    const liga=api.providerLink('liga',card,exact);
    assert.equal(new URL(liga.href).origin,'https://www.ligamagic.com.br');
    assert.equal(new URL(liga.href).searchParams.get('view'),'cards/card');
    assert.equal(new URL(liga.href).searchParams.get('show'),'1');
    assert.equal(new URL(liga.href).searchParams.get('card'),card.name);
    assert.equal(liga.kind,'card');
    assert.equal(api.providerLink('liga',{name:'Nekusar, the Mindrazer'},null).href,'https://www.ligamagic.com.br/?view=cards/card&show=1&card=Nekusar%2C+the+Mindrazer');
    const doubleFace='Fire // Ice & Test';
    assert.equal(new URL(api.providerLink('liga',{name:doubleFace},null).href).searchParams.get('card'),doubleFace);
    assert.equal(api.providerLink('liga',{name:'A\nB'},null),null);

    const data=diskFixture();data.priceQuotes['myp|id']={...exact,at:1};
    const restored=api.readBackup(JSON.stringify(data)).priceQuotes['myp|id'];
    assert.equal(restored.value,exact.value);
    assert.equal(api.providerLink('myp',card,restored).href,exact.url);
    data.priceQuotes['myp|id']={...exact,at:1,urlProof:undefined};
    assert.equal(api.providerLink('myp',card,api.readBackup(JSON.stringify(data)).priceQuotes['myp|id']).kind,'catalog');
    data.priceQuotes['myp|id']={...exact,at:1,url:'https://mypcards.com/magic/produto/1/card?token=bad'};
    const unsafe=api.readBackup(JSON.stringify(data)).priceQuotes['myp|id'];
    assert.equal(unsafe.value,exact.value);
    assert.equal(api.providerLink('myp',card,unsafe).kind,'catalog');
});

test('expanded automatic roles preserve the v1 manual enum and backup', () => {
  const api = unitEnvironment();
  for (const [oracle_text, expected] of [["Shadow (This creature can block or be blocked by only creatures with shadow.)",["evasion"]],["Flying, vigilance",["evasion"]],["When this creature enters, tap target creature. It doesn't untap during its controller's untap step.",["combat_control"]],["{B}: Regenerate Sample Name.",["protect"]],["Whenever a creature enters, this creature deals damage equal to that creature's power to any target.",["burn","removal"]],["Each player sacrifices a creature or planeswalker.",["removal"]],["If a card would be put into an opponent's graveyard from anywhere, instead exile it.",["gravehate"]],["Choose an exiled card an opponent owns. You may play it this turn without paying its mana cost.",["opponent_access"]],["If an ability triggers, that ability triggers an additional time.",["copy"]],["Copy target spell.",["copy"]],["You win the game.",["win"]],["{B}: This creature gets +1/+1 until end of turn.",["pump"]],["Put a +1/+1 counter on target creature.",["pump"]],["Surveil 2.",["selection"]],["Scry 1, then draw a card.",["selection","draw"]],["Whenever you scry 1, draw a card.",["draw"]],["Destroy target creature with flying.",["removal"]],["This creature can't attack.",[]],["You may play that card.",[]],["You can't win the game.",[]],["If you would win the game, draw a card instead.",["draw"]],["Each player can't cast more than one spell each turn.",[]],["Counter target spell. Draw a card.",["draw","counter"]],["Exalted (Whenever a creature you control attacks alone, that creature gets +1/+1 until end of turn.)",["pump"]],["Prowess",["pump"]],["Flying, prowess",["evasion","pump"]],["Creatures with prowess cannot block.",[]],["When a creature enters, it deals 3 damage to target creature.",["removal"]],["This deals 3 damage to any target.",["burn","removal"]],["Whenever this creature deals 3 damage to any target, draw a card.",["draw"]],["Prevent damage whenever this creature deals 3 damage to any target.",[]],["This deals 4 damage to each opponent.",["burn"]],["This deals 13 damage to each creature.",["wipe"]],["Look at the top three cards of your library. You may put one of them into your hand.",["selection"]],["Look at the top three cards of your library.",[]],["If you reveal a card, you win the game.",["win"]]]) {
    assert.deepEqual(Array.from(api.autoRoles({ type_line: 'Creature', oracle_text })).sort(), expected.sort(), oracle_text);
  }
  const card = { type_line: 'Creature', oracle_text: 'Shadow' };
  assert.deepEqual(Array.from(api.assignedRoles({}, card)), ['evasion']);
  assert.deepEqual(Array.from(api.assignedRoles({ functions: [] }, card)), []);
  assert.deepEqual(Array.from(api.assignedRoles({ functions: ['draw'] }, card)), ['draw']);
  const data = diskFixture();
  data.decks[0].cards[0].functions = [];
  assert.deepEqual(Array.from(api.readBackup(JSON.stringify(data)).decks[0].cards[0].functions), []);
  data.decks[0].cards[0].functions = ['win'];
  assert.deepEqual(Array.from(api.readBackup(JSON.stringify(data)).decks[0].cards[0].functions), ['win']);
  data.decks[0].cards[0].functions = ['evasion'];
  assert.throws(() => api.readBackup(JSON.stringify(data)), /Deck inválido/);
});

test('explicit clipboard copy writes selected art as PNG, not URL, and rejects failure', async () => {
  const api = unitEnvironment(async () => { throw Error('unexpected network'); });
  const selected = 'https://cards.scryfall.io/large/front/a/b/selected.jpg';
  const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVQYV2NgYAAAAAMAASsJTYQAAAAASUVORK5CYII=', 'base64')], { type: 'image/png' });
  let calls = 0, loads = 0;
  class Item { constructor(entries) { this.entries = entries; } }
  const options = {
    ClipboardItemType: Item,
    clipboard: { write: async ([item]) => {
      calls++;
      assert.deepEqual(Object.keys(item.entries), ['image/png']);
      assert.equal(await item.entries['image/png'], png);
    } },
    loadPng: async url => { loads++; assert.equal(url, selected); return png; },
  };
  await api.copyArtwork(selected, null, options);
  assert.equal(calls, 1);
  assert.equal(loads, 1);
  await assert.rejects(api.copyArtwork('https://cards.scryfall.io.evil.test/a.jpg', null, options));
  await assert.rejects(api.copyArtwork(selected, null, { ...options, ClipboardItemType: undefined }));
  assert.equal(calls, 1);
  assert.equal(loads, 1);
  await assert.rejects(api.copyArtwork(selected, null, { ...options, clipboard: { write: async () => { throw Error('denied'); } } }));
});

test('MV3 has fixed hosts, no popup and no Obsidian workspace code', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.manifest_version, 3);
  const officialId=createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex').slice(0,32).replace(/[0-9a-f]/g,c=>String.fromCharCode(97+parseInt(c,16)));
  assert.equal(officialId,'cnbinjamhphejlildolmjigcnnhbogok');
  assert.equal(manifest.name, 'Miau Decks');
  assert.equal(manifest.description, 'Gerenciador visual de decks de Magic: The Gathering.');
  assert.ok(manifest.description.length <= 132);
  assert.equal(manifest.version, JSON.parse(readFileSync(path.join(__dirname, '../manifest.json'), 'utf8')).version);
  assert.deepEqual(readdirSync(extension).sort(), [
    'LICENSE', 'app.html', 'app.js', 'background.js', 'browser.css', 'icons',
    'manifest.json', 'privacy.html', 'styles.css',
  ]);
  const icons = Object.fromEntries([16, 32, 48, 128].map(size => [size, 'icons/icon' + size + '.png']));
  assert.deepEqual(manifest.icons, icons);
  assert.deepEqual(manifest.action.default_icon, icons);
  assert.deepEqual(readdirSync(path.join(extension, 'icons')).sort(),
    Object.values(icons).map(name => path.basename(name)).sort());
  for (const [size, name] of Object.entries(icons)) {
    const bytes = readFileSync(path.join(extension, name));
    assert.deepEqual(bytes, readFileSync(path.join(__dirname, name)), 'icon must preserve exact source bytes');
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(bytes.subarray(12, 16).toString('ascii'), 'IHDR');
    assert.equal(bytes.readUInt32BE(16), Number(size));
    assert.equal(bytes.readUInt32BE(20), Number(size));
    assert.equal(bytes[25], 6, 'PNG must have RGBA color type');
  }
  assert.match(read('privacy.html'), /Política de privacidade/);
  assert.doesNotMatch(read('privacy.html'), /\[BETA\]/);
  assert.doesNotMatch(read('privacy.html'), /<script|<iframe/);
  assert.equal(manifest.action.default_popup, undefined);
  assert.equal(manifest.content_scripts, undefined);
  assert.deepEqual(manifest.permissions, ['storage']);
  // Decks and consent plus explicitly remembered bounded keys fit local storage.
  const { SNAPSHOT_BYTE_LIMIT } = unitEnvironment();
  const disclosureBytes = Buffer.byteLength('miau-decks-privacy' + JSON.stringify({ version: 2, accepted: true }));
  assert.ok(SNAPSHOT_BYTE_LIMIT + Buffer.byteLength('miau-decks-data') + disclosureBytes < 10485760);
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


test('catalogue resolves flavour and face aliases without modifying saved rows', async () => {
  const {MiauDecksView,visualFaces,catalogMatch} = unitEnvironment();
  const make=(name,type,id,extra={})=>({object:'card',name,type_line:type,id,oracle_id:id,image_uris:{small:'https://cards.scryfall.io/small/front/'+id+'.png'},...extra});
  const alternate=make('Canonical Enchantment','Enchantment','a',{flavor_name:"Hero's Rage"});
  const adventure=make('Murderous Rider // Swift End','Creature — Zombie Knight // Instant — Adventure','b',{card_faces:[{name:'Murderous Rider'},{name:'Swift End'}]});
  const single=make('Canonical Land','Land','c',{flavor_name:'Alias missing from collection'});
  const wrong=make('Unrelated','Artifact','d');
  const canonical={...alternate,id:'a-normal',flavor_name:undefined};
  const saved=[
    {name:"Hero's Rage",count:2,board:'Main',owned:1,note:'keep'},
    {name:'Murderous Rider',count:1,board:'Main'},
    {name:'Alias missing from collection',count:1,board:'Main'},
    {name:'Unknown name',count:1,board:'Main'},
    {name:'Canonical Enchantment',count:1,board:'Sideboard'},
  ];
  const before=JSON.stringify(saved);
  const calls=[];
  const view=new MiauDecksView({root:{},app:{}},{});
  view.deck=saved;
  view.scry=async args=>{
    const u=new URL(args.url);calls.push(u.pathname==='/cards/named'?u.searchParams.get('fuzzy'):u.pathname);
    if(u.pathname==='/cards/collection')return {data:[alternate,adventure,canonical,null]};
    if(u.searchParams.get('fuzzy')==='Alias missing from collection')return single;
    return wrong;
  };
  await view.enrichCategories();
  assert.equal(view.cache.get("hero's rage"),alternate);
  assert.equal(view.cache.get('murderous rider'),adventure);
  assert.equal(view.cache.get('alias missing from collection'),single);
  assert.equal(view.cache.get('canonical enchantment'),canonical);
  assert.equal(view.cache.has('unknown name'),false,'do not accept unrelated fuzzy response');
  assert.equal(view.displayCategory(saved[0]),'Encantamentos');
  assert.equal(view.displayCategory(saved[1]),'Criaturas');
  assert.equal(view.displayCategory(saved[2]),'Terrenos');
  assert.equal(view.displayCategory(saved[4]),'Sideboard');
  assert.equal(visualFaces(saved[0],view.cache.get("hero's rage"),'small')[0].url,alternate.image_uris.small);
  assert.equal(catalogMatch("Hero's Rage",[alternate,{...alternate,oracle_id:'another'}]),null);
  assert.equal(JSON.stringify(saved),before);
  await view.enrichCategories();
  assert.deepEqual(calls.filter(n=>!n.startsWith('/')),['Alias missing from collection','Unknown name']);
  // A card that was unresolved earlier can be resolved on explicit click.
  view.scry=async()=>({...wrong,flavor_name:'Unknown name'});
  const ui=[];
  view.closeArtPicker=()=>{};
  view.refreshListPresentation=()=>ui.push('grid');
  view.refreshTokens=async()=>{};
  view.showDetail=(card,row)=>{ui.push('detail');assert.equal(row,saved[3]);assert.equal(card.name,'Unrelated');};
  await view.selectRow(saved[3]);
  assert.deepEqual(ui,['grid','detail']);
  assert.equal(view.displayCategory(saved[3]),'Artefatos');
  assert.equal(JSON.stringify(saved),before);
});

test('profile-only key opt-in survives fresh session and never silently persists legacy session keys', async () => {
  const copy=x=>JSON.parse(JSON.stringify(x));
  const area=initial=>{
    let data=copy(initial),ignore=false;
    return {access:[],ignoreWrites(v){ignore=v;},async get(k){return k in data?{[k]:copy(data[k])}:{};},
      async set(v){if(!ignore)Object.assign(data,copy(v));},async remove(k){delete data[k];},
      async setAccessLevel(v){this.access.push(v.accessLevel);},snapshot(){return copy(data);}};
  };
  const legacy={myp:'fixture-myp',reef:'fixture-reef'};
  const initial={decks:[{id:'old',name:'Deck da versão anterior',cards:[{name:'Carta existente',count:2,board:'Main',owned:1,note:'keep'}]}],activeDeckId:'old'};
  const local=area({'miau-decks-data':initial,'miau-decks-privacy':{version:1,accepted:true}}),session=area({'miau-decks-session-keys':legacy});
  const chrome={storage:{local,session}};
  const api=unitEnvironment(undefined,{chrome});
  const oldStore=new api.MiauDecksPlugin();
  await oldStore.loadSettings();
  oldStore.decks.push({id:'new',name:'Deck criado antes da atualização',cards:[{name:'Outra carta',count:1,board:'Main',owned:1}]});
  await oldStore.persistDecks('new');
  const savedDecks=copy(local.snapshot()['miau-decks-data']);
  const previous=await api.loadBrowserSecrets();
  assert.equal(previous.remember,false);assert.deepEqual(copy(previous.keys),legacy);
  assert.equal(local.snapshot()['miau-decks-local-keys'],undefined,'reading old session is not consent to persist');
  local.ignoreWrites(true);
  await assert.rejects(api.saveBrowserSecrets(legacy,true),/confirmar as chaves/);
  assert.deepEqual(session.snapshot()['miau-decks-session-keys'],legacy,'failed profile write preserves old session');
  local.ignoreWrites(false);
  await api.saveBrowserSecrets(legacy,true);
  assert.deepEqual(local.snapshot()['miau-decks-local-keys'],legacy);
  assert.equal(session.snapshot()['miau-decks-session-keys'],undefined);
  const fresh=unitEnvironment(undefined,{chrome:{storage:{local,session:area({})}}});
  const remembered=await fresh.loadBrowserSecrets();
  const newStore=new fresh.MiauDecksPlugin();
  await newStore.loadSettings();
  assert.equal(newStore.activeDeckId,'new');
  assert.deepEqual(copy(newStore.decks),savedDecks.decks);
  assert.deepEqual(local.snapshot()['miau-decks-data'],savedDecks);
  assert.doesNotMatch(JSON.stringify(savedDecks),/fixture-myp|fixture-reef|local-keys/);
  assert.equal(remembered.remember,true);assert.deepEqual(copy(remembered.keys),legacy);
  assert.ok(local.access.every(v=>v==='TRUSTED_CONTEXTS'));
  await api.saveBrowserSecrets({myp:'',reef:legacy.reef},false);
  assert.equal(local.snapshot()['miau-decks-local-keys'],undefined);
  assert.deepEqual(copy((await api.loadBrowserSecrets()).keys),{myp:'',reef:legacy.reef});
  await api.saveBrowserSecrets({myp:'',reef:''},true);
  assert.equal(local.snapshot()['miau-decks-local-keys'],undefined);
  assert.deepEqual(copy((await api.loadBrowserSecrets()).keys),{myp:'',reef:''});
  assert.deepEqual(local.snapshot()['miau-decks-data'],savedDecks);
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

// These use the actual shared store, without touching a real browser profile.
const cloneJson = value => JSON.parse(JSON.stringify(value));

function storageFixture(initial) {
  let durable = cloneJson(initial);
  const fixture = {
    writes: 0,
    rejectWrite: false,
    ignoreWrite: false,
    async get(key) { return { [key]: cloneJson(durable) }; },
    async set(records) {
      fixture.writes++;
      if (fixture.rejectWrite) throw Error('synthetic quota failure');
      if (!fixture.ignoreWrite) durable = cloneJson(records['miau-decks-data']);
    },
    persisted() { return cloneJson(durable); },
  };
  return fixture;
}

const diskFixture = () => ({
  settings: {},
  decks: [
    { id: 'one', name: 'Deck A', cards: [{ name: 'Carta', count: 1 }] },
    { id: 'two', name: 'Deck B', cards: [] },
  ],
  activeDeckId: 'one',
  priceQuotes: {},
  exchange: { quote: null, attemptedDay: '' },
});

test('bounded snapshots reject duplicate normalized row identities and oversized records', () => {
  const { validatePortableSnapshot, SNAPSHOT_BYTE_LIMIT, readBackup } = unitEnvironment();
  const data = diskFixture();
  data.decks[0].cards.push({ name: ' carta ', count: 1, board: 'Main' });
  assert.throws(() => validatePortableSnapshot(data), /ambígua/);
  assert.throws(() => readBackup(JSON.stringify(data)), /ambígua/);
  data.decks[0].cards[1].board = 'Sideboard';
  assert.equal(validatePortableSnapshot(data).decks[0].cards.length, 2);
  data.decks[0].cards[1].unsupportedSecret = 'synthetic';
  assert.throws(() => validatePortableSnapshot(data), /inválida/);
  assert.throws(() => readBackup(JSON.stringify(data)), /inválido/);
  delete data.decks[0].cards[1].unsupportedSecret;
  data.decks[0].cards[1].note = 'a'.repeat(4001);
  assert.throws(() => validatePortableSnapshot(data), /limite/);
  delete data.decks[0].cards[1].note;
  data.decks[0].cards[1].count = 100001;
  assert.throws(() => validatePortableSnapshot(data), /limite/);
  data.decks[0].cards[1].count = 1;
  data.priceQuotes = { 'myp|large': { value: 'a'.repeat(SNAPSHOT_BYTE_LIMIT) } };
  assert.throws(() => validatePortableSnapshot(data), /8 MiB/);
});

test('rejected write latches the shared store and cannot replay an optimistic deletion', async () => {
  const original = diskFixture();
  const backend = storageFixture(original);
  const { MiauDecksPlugin } = unitEnvironment(undefined, { chrome: { storage: { local: backend } } });
  const store = new MiauDecksPlugin();
  let recoveries = 0;
  store.showStorageFailure = () => { recoveries++; };
  await store.loadSettings();
  assert.equal(store.storageLoaded, true);
  // Mirrors shared deleteDeck's mutation before awaiting persistDecks.
  store.decks.splice(1, 1);
  backend.rejectWrite = true;
  await assert.rejects(store.persistDecks(), /quota failure/);
  assert.equal(store.storageFailed, true);
  assert.deepEqual(backend.persisted(), original);
  backend.rejectWrite = false;
  store.decks[0].name = 'Later change';
  await assert.rejects(store.persistDecks(), /bloqueado/);
  assert.equal(backend.writes, 1);
  assert.equal(recoveries, 1);
  assert.deepEqual(backend.persisted(), original);
  // A fresh store can reload the actual persisted library without replay.
  const recovered = new MiauDecksPlugin();
  await recovered.loadSettings();
  assert.equal(recovered.decks.length, 2);
});

test('unconfirmed readback also blocks later writes and malformed startup is fail-closed', async () => {
  const original = diskFixture();
  const backend = storageFixture(original);
  const { MiauDecksPlugin } = unitEnvironment(undefined, { chrome: { storage: { local: backend } } });
  const store = new MiauDecksPlugin();
  store.showStorageFailure = () => {};
  await store.loadSettings();
  store.decks[0].name = 'Not persisted';
  backend.ignoreWrite = true;
  await assert.rejects(store.persistDecks(), /confirmar/);
  assert.equal(store.storageFailed, true);
  backend.ignoreWrite = false;
  await assert.rejects(store.persistDecks(), /bloqueado/);
  assert.equal(backend.writes, 1);
  assert.deepEqual(backend.persisted(), original);

  const replacementBackend = storageFixture(original);
  const { MiauDecksPlugin: ReplacingStore } = unitEnvironment(undefined, { chrome: { storage: { local: replacementBackend } } });
  const replacementStore = new ReplacingStore();
  replacementStore.showStorageFailure = () => {};
  await replacementStore.loadSettings();
  replacementStore.replacing = true;
  const replacement = cloneJson(original);
  replacement.decks[0].name = 'Imported';
  replacementBackend.rejectWrite = true;
  await assert.rejects(replacementStore.replaceData(replacement), /quota failure/);
  replacementStore.replacing = false;
  replacementBackend.rejectWrite = false;
  await assert.rejects(replacementStore.persistDecks(), /bloqueado/);
  assert.equal(replacementBackend.writes, 1);
  assert.deepEqual(replacementBackend.persisted(), original);

  const invalid = diskFixture();
  invalid.activeDeckId = 'missing';
  const invalidStorage = storageFixture(invalid);
  const { MiauDecksPlugin: InvalidStore } = unitEnvironment(undefined, { chrome: { storage: { local: invalidStorage } } });
  const startup = new InvalidStore();
  startup.showStorageFailure = () => {};
  await assert.rejects(startup.loadSettings(), /ativo inválido/);
  assert.equal(startup.storageLoaded, false);
  await assert.rejects(startup.persistDecks(), /bloqueado/);
  assert.equal(invalidStorage.writes, 0);
  assert.deepEqual(invalidStorage.persisted(), invalid);
});

test('import rejects oversized, ambiguous and non-UTF-8 data before confirmation and blocks after failed replacement', async () => {
  const original = diskFixture();
  const backend = storageFixture(original);
  const notices = [];
  let reads = 0;
  let confirmations = 0;
  let reloads = 0;
  let recoveries = 0;
  let reloadFails = false;
  const status = {
    replaceChildren() {},
    createDiv(options) { notices.push(options.text); return { remove() {} }; },
  };
  const { importBackup, MiauDecksPlugin, SNAPSHOT_BYTE_LIMIT } = unitEnvironment(undefined, {
    chrome: { storage: { local: backend } },
    window: { addEventListener() {}, confirm() { confirmations++; return true; } },
    document: { querySelectorAll: () => [], querySelector: () => status },
    location: { reload() { reloads++; if (reloadFails) throw Error('synthetic navigation failure'); } },
    setTimeout() {},
  });
  const store = new MiauDecksPlugin();
  store.showStorageFailure = () => { recoveries++; };
  const file = bytes => ({
    size: bytes.length,
    async arrayBuffer() {
      reads++;
      return Uint8Array.from(bytes).buffer;
    },
  });
  const replacement = diskFixture();
  replacement.decks[0].name = 'Importação válida';
  const goodFile = file(Buffer.from(JSON.stringify(replacement)));
  // The private editor has not been hydrated; no import may read or write.
  await importBackup(goodFile, store);
  await assert.rejects(store.replaceData(replacement), /ainda não foram carregados/);
  assert.equal(reads, 0);
  assert.equal(backend.writes, 0);
  await store.loadSettings();

  const oversized = {
    size: SNAPSHOT_BYTE_LIMIT + 1,
    async arrayBuffer() { reads++; throw Error('must not read oversized file'); },
  };
  await importBackup(oversized, store);
  assert.equal(reads, 0);
  const duplicate = diskFixture();
  duplicate.decks[0].cards.push({ name: ' carta ', board: 'Main', count: 2 });
  await importBackup(file(Buffer.from(JSON.stringify(duplicate))), store);
  await importBackup(file(Buffer.from([0xc3, 0x28])), store);
  assert.equal(reads, 2);
  assert.equal(confirmations, 0);
  assert.equal(backend.writes, 0);
  assert.deepEqual(backend.persisted(), original);
  assert.equal(notices.length, 3);

  backend.rejectWrite = true;
  await importBackup(goodFile, store);
  assert.equal(confirmations, 1);
  assert.equal(backend.writes, 1);
  assert.equal(reloads, 0);
  assert.equal(recoveries, 1);
  assert.equal(store.replacing, false);
  assert.equal(store.storageFailed, true);
  assert.deepEqual(backend.persisted(), original);
  // The generic "preserved" notice applies only to pre-write rejection.
  assert.equal(notices.length, 3);
  backend.rejectWrite = false;
  await importBackup(goodFile, store);
  assert.equal(reads, 3);
  assert.equal(confirmations, 1);
  assert.equal(backend.writes, 1);

  const fresh = new MiauDecksPlugin();
  await fresh.loadSettings();
  await importBackup(goodFile, fresh);
  assert.equal(confirmations, 2);
  assert.equal(backend.writes, 2);
  assert.equal(reloads, 1);
  assert.equal(backend.persisted().decks[0].name, 'Importação válida');
  assert.equal(fresh.replacing, true);
  await importBackup(goodFile, fresh);
  assert.equal(backend.writes, 2);

  // A confirmed replacement must not be overwritten if navigation then fails.
  const stale = new MiauDecksPlugin();
  await stale.loadSettings();
  stale.showStorageFailure = () => { recoveries++; };
  reloadFails = true;
  const newer = diskFixture();
  newer.decks[0].name = 'Importação após reinício';
  await importBackup(file(Buffer.from(JSON.stringify(newer))), stale);
  assert.equal(backend.persisted().decks[0].name, 'Importação após reinício');
  assert.equal(stale.replacing, true);
  assert.equal(stale.storageFailed, true);
  assert.equal(recoveries, 2);
  await assert.rejects(stale.persistDecks(), /Importação em andamento/);
  assert.equal(backend.writes, 3);
});

test('additive backup keeps current data, skips exact IDs and preserves divergent owned/art copies', async () => {
  const { readBackup, mergeBackupDecks } = unitEnvironment();
  const local = diskFixture();
  local.settings = { maxSimilar: 9, splitRatio: 52 };
  local.activeDeckId = 'two';
  local.priceQuotes = { 'myp|id': { at: 1, value: 'R$ 3,50' } };
  const incoming = {
    decks: [
      cloneJson(local.decks[1]), // exact duplicate
      { id: 'three', name: 'Novo deck', cards: [{ name: 'Carta A', count: 2, owned: 1, board: 'Considering', note: 'nota', functions: ['draw'] }] },
      { id: 'one', name: 'Deck A', cards: [{ name: 'Carta', count: 3, board: 'Main', owned: 2, note: 'outra versão',
        preferredArt: {
          oracleId: '00000000-0000-4000-8000-000000000001', printingId: '00000000-0000-4000-8000-000000000002',
          edition: 'Teste', collector: '2',
          images: [{ name: 'Carta', normal: 'https://cards.scryfall.io/normal/front/a/b/00000000-0000-4000-8000-000000000002.jpg', small: '', large: '' }],
        },
      }] },
      { id: 'four', name: 'Deck B', cards: [] }, // different ID, not silently merged
    ],
    activeDeckId: 'three', settings: { maxSimilar: 3, mypSecret: 'ignored', reefSecret: 'ignored' },
    priceQuotes: { 'liga|id': { value: 'R$ 9,00', at: 2 } },
    exchange: { quote: null, attemptedDay: '2000-01-01' },
    keys: { myp: 'ignored-secret' },
  };
  const originals = cloneJson(local);
  const imported = readBackup(JSON.stringify(incoming), { decksOnly: true });
  assert.deepEqual(Object.keys(imported), ['decks']);
  const plan = await mergeBackupDecks(local, imported);
  const data = cloneJson(plan.data);
  assert.equal(plan.added, 3);
  assert.equal(plan.skipped, 1);
  assert.equal(plan.conflicts, 1);
  assert.deepEqual(data.decks.slice(0, 2), originals.decks);
  assert.equal(data.activeDeckId, originals.activeDeckId);
  assert.deepEqual(data.settings, originals.settings);
  assert.deepEqual(data.priceQuotes, originals.priceQuotes);
  assert.deepEqual(data.exchange, originals.exchange);
  assert.deepEqual(data.decks.find(deck => deck.id === 'three'), incoming.decks[1]);
  assert.deepEqual(data.decks.find(deck => deck.id === 'four'), incoming.decks[3]);
  const conflict = data.decks.find(deck => deck.id.startsWith('backup-'));
  assert.ok(conflict && conflict.name.endsWith('(cópia do backup)'));
  assert.notEqual(conflict.id, incoming.decks[2].id);
  assert.deepEqual(conflict.cards, incoming.decks[2].cards);
  assert.doesNotMatch(JSON.stringify(data), /ignored-secret|mypSecret|reefSecret|R\$ 9,00/);
  assert.deepEqual(local, originals);
  const repeated = await mergeBackupDecks(data, imported);
  assert.equal(repeated.added, 0);
  assert.equal(repeated.skipped, incoming.decks.length);
  assert.deepEqual(cloneJson(repeated.data), data);

  // A conflict-copy ID occupied by unrelated data may not overwrite it.
  const collision = cloneJson(local);
  collision.decks.push({ id: conflict.id, name: 'Independente', cards: [] });
  const collisionPlan = await mergeBackupDecks(collision, imported);
  assert.deepEqual(cloneJson(collisionPlan.data.decks.slice(0, collision.decks.length)), collision.decks);
  assert.ok(collisionPlan.data.decks.some(deck => deck.id === conflict.id + '-2'));
  assert.throws(() => readBackup(JSON.stringify({ deck: [] }), { decksOnly: true }), /lista de decks/);
  assert.throws(() => readBackup(JSON.stringify({ decks: [], deck: [] }), { decksOnly: true }), /lista de decks/);
  const malformed = cloneJson(incoming);
  malformed.decks[1].cards[0].unknownSecret = 'never persist';
  assert.throws(() => readBackup(JSON.stringify(malformed), { decksOnly: true }), /inválido/);
  const full = diskFixture();
  full.decks = Array.from({length: 200}, (_, i) => ({ id: 'deck-' + i, name: 'Deck ' + i, cards: [] }));
  full.activeDeckId = 'deck-0';
  await assert.rejects(mergeBackupDecks(full, { decks: [{ id: 'extra', name: 'Extra', cards: [] }] }), /limite/);
});

test('additive JSON import confirms counts, uses checked storage and never changes keys/settings', async () => {
  const original = diskFixture();
  original.settings = { maxSimilar: 9, splitRatio: 52 };
  original.priceQuotes = { 'myp|id': { at: 1, value: 'R$ 3,50', label: '' } };
  original.activeDeckId = 'two';
  const backend = storageFixture(original), notices = [], confirmations = [];
  let reloads = 0, recoveries = 0, accept = true, store;
  const status = {
    replaceChildren() {},
    createDiv(options) { notices.push(options.text); return { remove() {} }; },
  };
  const file = data => {
    const bytes = Buffer.from(JSON.stringify(data), 'utf8');
    return { size: bytes.length, arrayBuffer: async () => Uint8Array.from(bytes).buffer };
  };
  const { importBackup, MiauDecksPlugin } = unitEnvironment(undefined, {
    chrome: { storage: { local: backend } },
    window: { addEventListener() {}, confirm(message) { confirmations.push(message); return accept; } },
    document: { querySelectorAll: () => [], querySelector: () => status },
    location: { reload() { reloads++; } },
    setTimeout() {},
  });
  store = new MiauDecksPlugin();
  store.showStorageFailure = () => { recoveries++; };
  await store.loadSettings();
  store.sessionSecrets = { myp: 'local-key', reef: 'local-reef' };
  store.rememberSecrets = true;
  const incoming = {
    decks: [cloneJson(original.decks[1]), { id: 'one', name: 'Outra versão', cards: [{ name: 'Carta', count: 2, owned: 1 }] }],
    settings: { maxSimilar: 3, mypSecret: 'never-use' }, activeDeckId: 'one', priceQuotes: {},
  };
  // A declined confirmation or duplicate-only file cannot write.
  accept = false;
  await importBackup(file(incoming), store, 'merge');
  assert.equal(confirmations.length, 1);
  assert.match(confirmations[0], /1 deck/);
  assert.match(confirmations[0], /1 versão/);
  assert.match(confirmations[0], /1 duplicado/);
  assert.equal(backend.writes, 0);
  assert.equal(store.importing, false);
  accept = true;
  await importBackup(file({ decks: [cloneJson(original.decks[0])] }), store, 'merge');
  assert.equal(confirmations.length, 1);
  assert.equal(backend.writes, 0);
  assert.match(notices.at(-1), /Nenhum deck novo/);
  await importBackup(file(incoming), store, 'merge');
  assert.equal(confirmations.length, 2);
  assert.equal(backend.writes, 1);
  assert.equal(reloads, 1);
  const persisted = backend.persisted();
  assert.deepEqual(persisted.decks.slice(0, 2), original.decks);
  assert.deepEqual(persisted.settings, original.settings);
  assert.deepEqual(persisted.priceQuotes, original.priceQuotes);
  assert.equal(persisted.activeDeckId, original.activeDeckId);
  assert.deepEqual(cloneJson(store.sessionSecrets), { myp: 'local-key', reef: 'local-reef' });
  assert.equal(store.rememberSecrets, true);
  assert.equal(recoveries, 0);

  // A failed write/readback has uncertain outcome; block stale writes, and do
  // not claim success or that unconfirmed data was durably preserved.
  const fresh = new MiauDecksPlugin();
  fresh.showStorageFailure = () => { recoveries++; };
  await fresh.loadSettings();
  backend.ignoreWrite = true;
  const before = backend.persisted();
  await importBackup(file({ decks: [{ id: 'extra', name: 'Extra', cards: [] }] }), fresh, 'merge');
  assert.equal(fresh.storageFailed, true);
  assert.equal(fresh.replacing, false);
  assert.equal(recoveries, 1);
  assert.equal(reloads, 1);
  assert.deepEqual(backend.persisted(), before);
});

test('additive JSON import refuses stale local snapshot while planning a conflict copy', async () => {
  const original = diskFixture();
  const backend = storageFixture(original), notices = [];
  let store, confirmations = 0;
  const status = { replaceChildren() {}, createDiv(options) { notices.push(options.text); return { remove() {} }; } };
  const { importBackup, MiauDecksPlugin } = unitEnvironment(undefined, {
    chrome: { storage: { local: backend } },
    crypto: { subtle: { async digest(...args) {
      store.decks[0].name = 'Edição local concorrente';
      store.saveQueue = Promise.resolve();
      return webcrypto.subtle.digest(...args);
    } } },
    window: { addEventListener() {}, confirm() { confirmations++; return true; } },
    document: { querySelectorAll: () => [], querySelector: () => status },
    location: { reload() { assert.fail('must not reload'); } },
    setTimeout() {},
  });
  store = new MiauDecksPlugin();
  await store.loadSettings();
  const bytes = Buffer.from(JSON.stringify({ decks: [{ id: 'one', name: 'Outra versão', cards: [] }] }));
  await importBackup({ size: bytes.length, arrayBuffer: async () => Uint8Array.from(bytes).buffer }, store, 'merge');
  assert.equal(confirmations, 0);
  assert.equal(backend.writes, 0);
  assert.deepEqual(backend.persisted(), original);
  assert.equal(store.decks[0].name, 'Edição local concorrente');
  assert.equal(store.importing, false);
  assert.match(notices.at(-1), /dados locais foram preservados/);
});

test('preferred art round-trips without changing card identity or price, malformed art is rejected', async () => {
  const { artPreference, visualFaces, quoteKey, readBackup, validatePortableSnapshot } = unitEnvironment();
  const id = n => 'aaaaaaaa-aaaa-aaaa-aaaa-' + String(n).padStart(12, '0');
  const original = { object: 'card', id: id(2), oracle_id: id(1), name: 'Carta',
    image_uris: { normal: 'https://cards.scryfall.io/normal/front/original.png' } };
  const alternate = { object: 'card', id: id(3), oracle_id: id(1), name: 'Carta',
    set_name: 'Edição alternativa', collector_number: '42',
    card_faces: [
      { name: 'Carta', image_uris: { normal: 'https://cards.scryfall.io/normal/front/preferred.png',
        small: 'https://cards.scryfall.io/small/front/preferred.png' } },
      { name: 'Verso', image_uris: { normal: 'https://c1.scryfall.com/normal/front/back.png' } },
    ],
  };
  const preference = cloneJson(artPreference(alternate, original.oracle_id));
  const data = diskFixture();
  data.decks[0].cards[0] = { name: 'Carta', count: 1, owned: 1, board: 'Main',
    note: 'Nota', functions: ['draw'], preferredArt: preference };
  data.priceQuotes[quoteKey('myp', original)] = { at: 1, value: 'R$ 3,50' };
  const imported = readBackup(JSON.stringify(data));
  assert.deepEqual(cloneJson(imported.decks[0].cards[0]), data.decks[0].cards[0]);
  assert.deepEqual(cloneJson(validatePortableSnapshot(imported)), cloneJson(imported));
  assert.equal(visualFaces(imported.decks[0].cards[0], original).length, 2);
  assert.equal(visualFaces(imported.decks[0].cards[0], original)[0].url, preference.images[0].normal);
  assert.equal(visualFaces(imported.decks[0].cards[0], { ...original, oracle_id: id(9) })[0].url,
    original.image_uris.normal);
  assert.equal(visualFaces({ ...imported.decks[0].cards[0], name: 'Outra' }, original)[0].url,
    original.image_uris.normal);
  assert.equal(imported.priceQuotes[quoteKey('myp', original)].value, 'R$ 3,50');
  assert.equal(imported.priceQuotes[quoteKey('myp', alternate)], undefined);
  for (const corrupt of [
    art => { art.oracleId = 'not-uuid'; },
    art => { art.printingId = 'not-uuid'; },
    art => { art.edition = 'a'.repeat(121); },
    art => { art.collector = 'a'.repeat(31); },
    art => { art.images[0].name = 'a'.repeat(201); },
    art => { art.images[0].normal = 'https://wrong.example/a'; },
    art => { art.images[0].small = 'https://user:pass@cards.scryfall.io/a'; },
    art => { art.images[0].large = 'https://cards.scryfall.io:8443/a'; },
    art => { art.images[0].normal = 'https://cards.scryfall.io/' + 'a'.repeat(2048); },
    art => { art.images[0].unknown = 'synthetic'; },
    art => { art.secret = 'synthetic'; },
    art => { art.images.push(art.images[0]); },
    art => { art.images = []; },
  ]) {
    const invalid = cloneJson(data);
    corrupt(invalid.decks[0].cards[0].preferredArt);
    assert.throws(() => readBackup(JSON.stringify(invalid)), /inválido/);
    assert.throws(() => validatePortableSnapshot(invalid), /inválida/);
  }
  // The actual browser store receives and reopens the full preference.
  const backend = storageFixture(diskFixture());
  const { MiauDecksPlugin: StoredPlugin } = unitEnvironment(undefined, { chrome: { storage: { local: backend } } });
  const store = new StoredPlugin();
  await store.loadSettings();
  await store.replaceData(imported);
  const reopened = new StoredPlugin();
  await reopened.loadSettings();
  assert.deepEqual(cloneJson(reopened.decks[0].cards[0].preferredArt), preference);
  assert.equal(reopened.priceQuotes[quoteKey('myp', original)].value, 'R$ 3,50');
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

const mockOracle = n => 'aaaaaaaa-aaaa-aaaa-aaaa-' + String(n).padStart(12, '0');
const cards = [
  card('Líder de Teste', 'Legendary Creature — Cat', 1),
  card('Terreno de Teste', 'Basic Land', 2),
  card('Sugestão de Teste', 'Legendary Creature — Cat', 3),
  zoomArtCard('Pilha A', 101),
  card('Pilha B', 'Creature — Cat', 102),
  { ...card('Pilha C sem arte', 'Creature — Cat', 103), image_uris: undefined },
  zoomArtCard('Pilha D', 104),
];
function zoomArtCard(name, index) {
  const original=card(name,'Creature — Cat',index);
  return {...original,image_uris:Object.fromEntries(['small','normal','large'].map(size=>[size,'https://cards.scryfall.io/'+size+'/front/test-'+index+'.png']))};
}

function card(name, type, index) {
  const image = 'https://cards.scryfall.io/normal/front/test-' + index + '.png';
  return {
    object: 'card', id: 'synthetic-' + index, oracle_id: mockOracle(index),
    name, type_line: type, image_uris: { small: image, normal: image, large: image },
    prices: { usd: '1.00' }, set: 'abc', collector_number: String(index), tcgplayer_id: 1000 + index,
    oracle_text: 'Flying. Draw a card.', keywords: ['Flying'], color_identity: ['R'],
    games: ['paper'], legalities: { commander: 'legal' }, cmc: 3,
  };
}

const looseFixtures = [
  { ...card('Avulsa de teste A', 'Instant', 701), id: mockOracle(801) },
  { ...card('Avulsa de teste B', 'Sorcery', 702), id: mockOracle(802) },
];

const loosePrinting = { ...looseFixtures[0], id: mockOracle(901), set_name:'Edição avulsa',collector_number:'91' };
const preferredPrinting = {
  ...cards[0], id: mockOracle(900), set_name: 'Edição de teste', collector_number: '42',
  image_uris: undefined,
  card_faces: [
    { name: cards[0].name, image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/test-preferred-a.png',
      small: 'https://cards.scryfall.io/small/front/test-preferred-a.png',
    } },
    { name: 'Verso de teste', image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/test-preferred-b.png',
    } },
  ],
};
const printRequests = urls => urls.filter(value => new URL(value).searchParams.get('unique') === 'prints');

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYBYAAAAASUVORK5CYII=', 'base64');

// Listing captures use the real extension with fabricated, unmistakably
// synthetic artwork instead of network images or real user data.
function screenshotArtwork(url) {
  const land = url.pathname.includes('test-2');
  const back = url.pathname.includes('preferred-b');
  const palette = land ? ['#b2d9ac', '#3c725f'] : back ? ['#a5b3df', '#594f82'] : ['#f4bbd1', '#77506d'];
  const label = land ? 'Terreno de teste' : back ? 'Verso de teste' : 'Carta de teste';
  const shape = land
    ? '<path d="M31 184 86 105 130 175 184 114 225 181Z" fill="#497f6c"/><path d="M40 222Q112 190 214 222" stroke="#426b5a" fill="none" stroke-width="9"/>'
    : '<path d="M68 146 70 91 103 116Q128 105 153 116L186 91 188 146Q201 185 178 218Q128 252 78 218Q55 185 68 146Z" fill="#f9efe9"/><circle cx="104" cy="171" r="5" fill="#553e56"/><circle cx="152" cy="171" r="5" fill="#553e56"/><path d="M121 190Q128 198 135 190" stroke="#553e56" stroke-width="4" fill="none" stroke-linecap="round"/>';
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="352" viewBox="0 0 256 352">',
    '<defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="' + palette[0] + '"/><stop offset="1" stop-color="' + palette[1] + '"/></linearGradient></defs>',
    '<rect width="256" height="352" rx="12" fill="#2d2536"/><rect x="10" y="10" width="236" height="332" rx="8" fill="url(#bg)"/>',
    '<circle cx="128" cy="169" r="91" fill="#fff" opacity=".18"/>' + shape,
    '<rect x="24" y="266" width="208" height="58" rx="8" fill="#fff" opacity=".85"/>',
    '<text x="128" y="288" font-size="14" font-family="sans-serif" text-anchor="middle" fill="#3e3047">' + label + '</text>',
    '<text x="128" y="307" font-size="10" font-family="sans-serif" text-anchor="middle" fill="#66546f">Arte sintética</text></svg>',
  ].join('');
}

async function captureStoreScreenshot(page) {
  if (process.env.MIAU_CAPTURE_STORE_SCREENSHOT !== '1') return;
  const folder = path.join(__dirname, 'artifacts');
  mkdirSync(folder, { recursive: true });
  const previous = page.viewportSize();
  await page.setViewportSize({ width: 1280, height: 800 });
  try {
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    await page.waitForFunction(() => document.querySelector('.miau-decks-art')?.naturalWidth > 0);
    const screenshot = path.join(folder, 'Miau-Decks-1280x800.png');
    await page.screenshot({ path: screenshot, type: 'png', animations: 'disabled', scale: 'css' });
    const png = readFileSync(screenshot);
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(png.readUInt32BE(16), 1280);
    assert.equal(png.readUInt32BE(20), 800);
  } finally {
    if (previous) await page.setViewportSize(previous);
  }
}

async function intercept(context, observed, all = []) {
  await context.route('https://**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    all.push(url.href);
    if (url.hostname === 'api.scryfall.com' && url.pathname === '/cards/collection') {
      const { identifiers } = request.postDataJSON();
      await route.fulfill({ json: { data: identifiers.map(({ name }) => cards.find(item => item.name === name)) } });
    } else if (url.hostname === 'api.scryfall.com' && url.pathname === '/cards/search') {
      if (url.searchParams.get('q') === 'name:"Avulsa de teste"' && url.searchParams.get('unique') === 'cards') {
        await route.fulfill({ json: { object: 'list', data: looseFixtures, has_more: false } });
      } else if (url.searchParams.get('q') === 'oracleid:' + looseFixtures[0].oracle_id && url.searchParams.get('unique') === 'prints') {
        await route.fulfill({ json: { data: [loosePrinting], has_more: false } });
      } else if (url.searchParams.get('q') === 'oracleid:' + cards[0].oracle_id && url.searchParams.get('unique') === 'prints') {
        await route.fulfill({ json: { data: [preferredPrinting], has_more: false } });
      } else {
        await route.fulfill({ json: { data: [cards[2]], has_more: false } });
      }
    } else if (url.hostname === 'api.scryfall.com' && url.pathname === '/cards/named') {
      await route.fulfill({ json: cards.find(item => item.name === url.searchParams.get('fuzzy')) });
    } else if (url.hostname === 'cards.scryfall.io') {
      if (process.env.MIAU_CAPTURE_STORE_SCREENSHOT === '1') {
        await route.fulfill({ body: screenshotArtwork(url), contentType: 'image/svg+xml' });
      } else {
        await route.fulfill({ body: pixel, contentType: 'image/png' });
      }
    } else if (url.hostname === 'mypcards.com') {
      observed.push((await request.allHeaders())['x-api-token']);
      await route.fulfill({ json: { cards: [{
        id_marca: 1, name_en: cards[0].name, edition_code: 'ABC',
        tcg_productId: 1001, min_price: '3.50', min_price_condition: 'NM', link: '/outros/produto/97325/carta-teste',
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
    assert.equal(await worker.evaluate(()=>chrome.runtime.id),'cnbinjamhphejlildolmjigcnnhbogok');
    assert.equal(await worker.evaluate(() => chrome.storage.local.QUOTA_BYTES), 10485760);
    const fixtureData = {
      decks: [{ id: 'consent-fixture', name: 'Deck privado antes do aceite',
        cards: [{ name: cards[0].name, count: 1, board: 'Main' }] }],
      activeDeckId: 'consent-fixture',
    };
    // An old disclosure version must not grant consent for this version.
    await worker.evaluate(async data => {
      await chrome.storage.local.set({
        'miau-decks-data': data,
        'miau-decks-privacy': { version: 1, accepted: true },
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
    assert.deepEqual(declined['miau-decks-privacy'], { version: 1, accepted: true });
    // Clear only the synthetic deck, then explicitly consent and run the original flow.
    await worker.evaluate(() => chrome.storage.local.remove('miau-decks-data'));
    await click('Rever aviso de privacidade');
    await page.getByRole('heading', { name: 'Privacidade do Miau Decks' }).waitFor();
    await click('Aceitar e abrir');
    await page.getByRole('button', { name: 'Importar deck', exact: true }).waitFor();
    assert.deepEqual(
      (await worker.evaluate(() => chrome.storage.local.get('miau-decks-privacy')))['miau-decks-privacy'],
      { version: 2, accepted: true },
    );
    // The standalone catalogue is independent of deck selection and storage.
    const beforeLoose = await page.evaluate(async () =>
      (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    const looseRequests = () => allRequests.filter(value =>
      new URL(value).searchParams.get('q') === 'name:"Avulsa de teste"');
    await click('Procurar cartas avulsas');
    const loose = page.locator('dialog.miau-decks-loose-shell');
    await loose.getByRole('heading', { name: 'Procurar cartas avulsas' }).waitFor();
    assert.equal(looseRequests().length, 0);
    await loose.getByLabel('Nome da carta avulsa').fill('Avulsa de teste');
    await loose.getByLabel('Nome da carta avulsa').press('Enter');
    await loose.getByRole('button', { name: /Avulsa de teste A/ }).waitFor();
    assert.equal(await loose.locator('.miau-decks-loose-result').count(), 2);
    await loose.getByRole('button', { name: /Avulsa de teste A/ }).click();
    await loose.getByRole('heading', { name: 'Avulsa de teste A' }).waitFor();
    assert.equal(await loose.locator('.miau-decks-price').count(), 2);
    assert.equal(await loose.locator('.miau-decks-actions').count(), 0);
    await loose.locator('.miau-decks-art').click({ button: 'right' });
    const copyMenu = loose.locator('.browser-menu');
    await copyMenu.getByRole('button', { name: 'Copiar imagem da carta' }).waitFor();
    await page.keyboard.press('Escape');
    await copyMenu.waitFor({ state: 'hidden' });
    await loose.getByRole('button', { name: 'Ampliar Avulsa de teste A' }).click();
    const zoom = page.locator('dialog').filter({ has: page.locator('.miau-decks-zoom-modal') });
    await zoom.locator('img').waitFor();
    assert.equal(new URL(await zoom.getByRole('link',{name:'Ver na LigaMagic · Avulsa de teste A'}).getAttribute('href')).searchParams.get('card'),'Avulsa de teste A');
    await zoom.getByRole('button', { name: 'Copiar imagem de Avulsa de teste A' }).waitFor();
    await zoom.getByRole('button', { name: 'Fechar', exact: true }).click();
    await loose.getByRole('button', { name: 'Fechar busca' }).click();
    await loose.waitFor({ state: 'hidden' });
    assert.equal(looseRequests().length, 1);
    assert.deepEqual(requests, [], 'standalone preview must not query prices');
    assert.deepEqual(await page.evaluate(async () =>
      (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']), beforeLoose);
    await click('Importar deck');
    await page.locator('textarea').fill('Commander\n1 Líder de Teste\n\nSideboard\n3 Terreno de Teste');
    await page.locator('dialog').filter({has:page.getByRole('heading',{name:'Importar deck',exact:true})}).getByRole('button',{name:'Importar',exact:true}).click();
    await page.locator('.miau-decks-card-tile[aria-label="Líder de Teste"]').click();
    await page.waitForFunction(() => document.querySelector('.miau-decks-art')?.naturalWidth > 0);
    const ownButton=page.getByRole('button',{name:'Marcar que tenho',exact:true});
    assert.equal(await ownButton.getAttribute('aria-pressed'),'false');const unownedColor=await ownButton.evaluate(el=>getComputedStyle(el).backgroundColor);
    await click('Marcar que tenho');
    const ownedButton=page.getByRole('button',{name:'✓ Tenho a carta',exact:true});
    assert.equal(await ownedButton.getAttribute('aria-pressed'),'true');assert.equal(await ownedButton.evaluate(el=>{const swatch=document.createElement('span');swatch.style.backgroundColor='var(--interactive-accent)';el.appendChild(swatch);const expected=getComputedStyle(swatch).backgroundColor;swatch.remove();return getComputedStyle(el).backgroundColor===expected;}),true);assert.notEqual(await ownedButton.evaluate(el=>getComputedStyle(el).backgroundColor),unownedColor);
    await ownedButton.click();await ownButton.waitFor();assert.equal(await ownButton.getAttribute('aria-pressed'),'false');assert.equal(await ownButton.evaluate(el=>getComputedStyle(el).backgroundColor),unownedColor);
    await ownButton.click();await ownedButton.waitFor();assert.equal(await ownedButton.getAttribute('aria-pressed'),'true');
    const commentButton=page.getByRole('button',{name:'Comentar carta',exact:true});
    assert.equal(await commentButton.textContent(),'');assert.equal(await commentButton.getAttribute('title'),'Comentar carta');assert.ok(await commentButton.locator('svg[aria-hidden=true]').isVisible());
    const commentBox=await commentButton.boundingBox();assert.ok(Math.abs(commentBox.width-commentBox.height)<=1);assert.equal(await commentButton.evaluate(el=>getComputedStyle(el).borderRadius),'8px');
    await click('Comentar carta');
    await page.locator('textarea').fill('Nota que sobrevive ao navegador');
    await click('Salvar');
    await page.getByText('Nota que sobrevive ao navegador', { exact: true }).waitFor();
    assert.equal(printRequests(allRequests).length, 0, 'no printing lookup before user opens art picker');
    await click('Outras artes');
    const artGrid = page.locator('dialog.miau-decks-art-shell');
    const alternate = artGrid.getByRole('button', { name: 'Comparar Edição de teste #42' });
    await alternate.waitFor();
    assert.equal(await artGrid.locator('.miau-decks-art-tile').count(), 2);
    assert.equal(await alternate.locator('img[loading=lazy]').count(), 2);
    await alternate.click();
    const artCompare = page.locator('dialog.miau-decks-art-compare-shell');
    await artCompare.getByRole('heading', { name: 'Arte em uso' }).waitFor();
    await artCompare.getByRole('heading', { name: 'Arte candidata' }).waitFor();
    assert.equal(new URL(await artCompare.getByRole('link',{name:'Ver na LigaMagic · Líder de Teste'}).getAttribute('href')).searchParams.get('card'),'Líder de Teste');
    const preSave = await page.evaluate(async () => (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    assert.equal(preSave.decks[0].cards.find(row => row.name === 'Líder de Teste').preferredArt, undefined);
    assert.equal(await artCompare.locator('.miau-decks-art-column').nth(0).locator('img').count(), 1);
    assert.equal(await artCompare.locator('.miau-decks-art-column').nth(1).locator('img').count(), 2);
    await artCompare.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await artCompare.waitFor({state:'hidden'});
    await artGrid.waitFor();
    assert.equal(await alternate.evaluate(el => document.activeElement === el), true);
    await artGrid.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await artGrid.waitFor({state:'hidden'});
    await click('Outras artes');
    await alternate.click();
    await artCompare.getByRole('button', { name: 'Usar esta arte', exact: true }).click();
    await page.getByText('Arte preferida · Edição de teste #42 (visual apenas)', { exact: true }).waitFor();
    assert.equal(printRequests(allRequests).length, 1);
    await page.getByText('Preços e links da carta original, não da arte escolhida.', { exact: true }).waitFor();
    const compact = page.locator('.miau-decks-detail-info > .miau-decks-quote-area > .miau-decks-prices');
    assert.equal(await compact.locator(':scope > .miau-decks-price').count(), 2);
    assert.equal(await compact.locator(':scope > *').count(), 2, 'no third quote tile');
    assert.ok(await compact.locator('.miau-decks-price').evaluateAll(boxes => boxes.every(box => !['auto','scroll'].includes(getComputedStyle(box).overflowY))));
    assert.deepEqual(requests, [], 'preview must not query paid prices');
    const mypTitle=page.locator('.miau-decks-provider-link').filter({hasText:'MYP Cards'});
    const ligaTitle=page.locator('.miau-decks-provider-link').filter({hasText:'LigaMagic'});
    assert.equal(await mypTitle.getAttribute('href'),'https://mypcards.com/magic');
    assert.equal(new URL(await ligaTitle.getAttribute('href')).searchParams.get('card'),'Líder de Teste');
    assert.equal(await mypTitle.getAttribute('rel'),'noopener noreferrer');
    const gear=page.getByRole('button',{name:'Ajustes',exact:true});
    assert.equal(await gear.textContent(),'');assert.equal(await gear.getAttribute('title'),'Ajustes');assert.ok(await gear.locator('svg[aria-hidden=true]').isVisible());assert.ok(await gear.locator('svg path').count()>0);
    const gearBox=await gear.boundingBox();assert.ok(Math.abs(gearBox.width-gearBox.height)<=1);
    await click('Ajustes');
    await page.getByText('A Conta Miau está indisponível nesta versão.', { exact: false }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Entrar na Conta Miau' }).count(), 0);
    await page.getByLabel('Token MYP Cards (opcional)', { exact: true }).fill('fixture-session-token');
    await page.getByLabel('Guardar chaves neste navegador', { exact: true }).check();
    await click('Salvar ajustes');
    await page.locator('.miau-decks-price').filter({ hasText: 'MYP Cards' })
      .getByRole('button', { name: 'Consultar', exact: true }).click();
    await page.getByText(/3,50/).waitFor();
    assert.deepEqual(requests, ['fixture-session-token']);
    assert.equal(await mypTitle.getAttribute('href'),'https://mypcards.com/outros/produto/97325/carta-teste');
    await page.getByRole('button', { name: 'Comparar Sugestão de Teste' }).waitFor();
    const decorativeIcon = page.getByRole('button', { name: 'Análise do deck', exact: true })
      .locator('.miau-decks-analysis-icon svg[aria-hidden="true"]');
    assert.ok(await decorativeIcon.isVisible());assert.ok((await decorativeIcon.boundingBox()).width>0);assert.ok(await decorativeIcon.locator('path').count()>0);
    const beforePresentation=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    const groupNames=await page.locator('.miau-decks-section-title').allTextContents();
    const countGrid=await page.locator('.miau-decks-card-grid>.miau-decks-card-tile').count();
    await click('Pilha');
    assert.equal(await page.getByRole('button',{name:'Pilha',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('.miau-decks-stack-card').count(),countGrid);
    assert.deepEqual((await page.locator('.miau-decks-section-title').allTextContents()).sort(),groupNames.sort());
    await page.getByLabel('Densidade da pilha').selectOption('wide');
    assert.equal(await page.locator('.miau-decks-list').getAttribute('data-pile-density'),'wide');
    const pileCard=page.locator('.miau-decks-stack-card[aria-label="Líder de Teste"]');
    await pileCard.click({position:{x:10,y:10}});
    const currentPileDetail=page.locator('.miau-decks-detail');
    await currentPileDetail.getByRole('heading',{name:'Líder de Teste',exact:true}).waitFor();
    // This fixture has a confirmed preferred printing with real synthetic
    // image URLs. Wait for the newly rendered image instead of checking
    // isVisible synchronously during the detail rebuild.
    const leaderZoom=currentPileDetail.getByRole('button',{name:'Ampliar Líder de Teste',exact:true});
    await leaderZoom.waitFor({state:'visible'});
    const leaderZoomImage=leaderZoom.locator('img');await leaderZoomImage.evaluate(img=>img.decode());
    assert.equal(await leaderZoomImage.getAttribute('src'),preferredPrinting.card_faces[0].image_uris.normal);
    assert.ok(await currentPileDetail.getByRole('button',{name:'Comentar carta',exact:true}).isVisible());
    assert.ok(await pileCard.evaluate(el=>el.classList.contains('is-selected')));
    assert.equal(await pileCard.evaluate(el=>document.activeElement===el),true);
    assert.deepEqual(await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']),beforePresentation);
    assert.deepEqual(requests,['fixture-session-token']);
    await click('Grade');
    assert.equal(await page.locator('.miau-decks-card-grid>.miau-decks-card-tile').count(),countGrid);
    await captureStoreScreenshot(page);
    const beforeAnalysis = await page.evaluate(async () =>
      (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    await click('Análise do deck');
    const analysis = page.locator('dialog.browser-modal-explicit-dismissal').filter({has:page.locator('.miau-decks-analysis')});
    await analysis.getByText('Visão geral').waitFor();
    const closeAnalysis = analysis.getByRole('button', { name: 'Fechar análise', exact: true });
    const hit = await closeAnalysis.boundingBox();
    assert.ok(hit.width >= 44 && hit.height >= 44, 'entire analysis close hitbox');
    await page.mouse.click(hit.x + 3, hit.y + 3);
    await analysis.waitFor({ state: 'hidden' });

    await click('Análise do deck');
    await analysis.getByRole('heading', { name: 'Análise do deck' }).click();
    await analysis.waitFor();
    await analysis.getByRole('button', { name: 'Melhorias', exact: true }).click();
    const improvementsSearch = analysis.getByRole('button', { name: 'Buscar melhorias', exact: true });
    assert.ok(await improvementsSearch.evaluate(el => el.classList.contains('mod-cta') && el.classList.contains('miau-decks-improvements-search')));
    assert.ok(await improvementsSearch.evaluate(el => {
      const probe=document.createElement('span');probe.style.backgroundColor='var(--interactive-accent)';el.parentNode.appendChild(probe);
      const matches=getComputedStyle(el).backgroundColor===getComputedStyle(probe).backgroundColor;probe.remove();return matches;
    }));
    await analysis.getByRole('button', { name: 'Funções', exact: true }).click();
    await analysis.getByRole('button', { name: /Compra de cartas:/ }).click();
    await analysis.getByRole('button',{name:'Ver carta Líder de Teste',exact:true}).click();
    const roleZoom=page.locator('dialog').filter({has:page.locator('.miau-decks-zoom-rules')});
    await roleZoom.getByRole('heading',{name:'Líder de Teste',exact:true}).waitFor();
    await roleZoom.getByText('Flying. Draw a card.',{exact:true}).waitFor();
    await roleZoom.getByRole('link',{name:'Ver na LigaMagic · Líder de Teste'}).waitFor();
    const roleBounds=await roleZoom.boundingBox();
    await page.mouse.click(Math.max(1,roleBounds.x-6),roleBounds.y+roleBounds.height/2);
    await roleZoom.waitFor({state:'hidden'});
    await analysis.getByRole('button',{name:'Ver carta Líder de Teste',exact:true}).waitFor();
    await analysis.getByRole('button', { name: 'Editar funções de Líder de Teste' }).click();
    const roleEditor = page.locator('dialog').filter({has:page.locator('.miau-decks-role-editor')});
    await roleEditor.waitFor();
    const outer=await analysis.boundingBox();
    const outside={x:Math.max(1,outer.x-6),y:outer.y+outer.height/2};
    await page.mouse.click(outside.x,outside.y);
    await roleEditor.waitFor();
    await analysis.waitFor();
    await roleEditor.getByRole('button',{name:'Cancelar',exact:true}).click();
    await roleEditor.waitFor({state:'hidden'});
    await analysis.waitFor();
    await page.mouse.click(outside.x,outside.y);
    await analysis.waitFor({state:'hidden'});

    await click('Análise do deck');
    await analysis.waitFor();
    await page.keyboard.press('Escape');
    await analysis.waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(async () => (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']),beforeAnalysis);
    assert.deepEqual(requests,['fixture-session-token']);

    await worker.evaluate(() => openDecks());
    assert.equal(context.pages().filter(tab => tab.url() === appUrl).length, 1);
    const duplicate = await context.newPage();
    await duplicate.goto(appUrl);
    await duplicate.getByText('Miau Decks já está aberto em outra aba.').waitFor();
    await duplicate.close();

    await click('Pilha');
    await page.getByRole('button',{name:'Fechar detalhes',exact:true}).click();
    await page.getByRole('button',{name:'Aumentar cartas',exact:true}).click();
    await page.close();
    const reopened = context.waitForEvent('page');
    await worker.evaluate(() => openDecks());
    page = await reopened;
    await page.getByText(/1\/4 na coleção/).waitFor();
    assert.equal(await page.getByRole('button',{name:'Pilha',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('.miau-decks-list').getAttribute('data-pile-density'),'wide');
    assert.equal(await page.locator('.miau-decks-detail').isVisible(),false,'closed inspector persists across tabs');
    assert.equal(await page.locator('.browser-decks-zoom-value').textContent(),'125%','zoom persists across tabs');
    await page.locator('.miau-decks-card-tile[aria-label="Líder de Teste"]').click();
    await page.locator('.miau-decks-detail').getByRole('heading',{name:'Líder de Teste',exact:true}).waitFor();
    await page.getByRole('button',{name:'Diminuir cartas',exact:true}).click();
    await click('Grade');
    const beforeUpdate=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    await context.close();

    await launch();
    await intercept(context, requests, allRequests);
    page = await context.newPage();
    await page.goto(appUrl);
    await page.getByText(/1\/4 na coleção/).waitFor();
    assert.deepEqual(await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']),beforeUpdate,'same extension path/profile keeps all decks through restart');
    await page.locator('.miau-decks-card-tile[aria-label="Líder de Teste"]').click();
    await page.getByText('Nota que sobrevive ao navegador', { exact: true }).waitFor();
    await page.getByText('Arte preferida · Edição de teste #42 (visual apenas)', { exact: true }).waitFor();
    assert.equal(printRequests(allRequests).length, 1, 'restoring visual preference must not fetch prints');
    await page.getByText(/3,50/).waitFor();
    assert.deepEqual(requests, ['fixture-session-token'], 'cached price must not make another request');
    await click('Ajustes');
    assert.equal(await page.getByLabel('Token MYP Cards (opcional)', { exact: true }).inputValue(), 'fixture-session-token');
    assert.equal(await page.getByLabel('Guardar chaves neste navegador', { exact: true }).isChecked(),true);
    const backupSettings=page.getByRole('dialog',{name:'Ajustes do Miau Decks'});
    assert.equal(await page.locator('.miau-decks-toolbar').getByRole('button',{name:'Exportar backup',exact:true}).count(),0);
    assert.equal(await page.locator('.miau-decks-toolbar').getByRole('button',{name:'Importar backup',exact:true}).count(),0);
    const download = page.waitForEvent('download');
    await backupSettings.getByRole('button',{name:'Exportar backup',exact:true}).click();
    await page.locator('.browser-menu').getByRole('button',{name:'JSON · backup completo',exact:true}).click();
    const backupPath = await (await download).path();
    const backup = readFileSync(backupPath, 'utf8');
    assert.doesNotMatch(backup, /fixture-session-token|mypSecret|reefSecret/);
    const exported = JSON.parse(backup);
    assert.ok(exported.priceQuotes['myp|synthetic-1']);
    assert.equal(exported.priceQuotes['myp|' + preferredPrinting.id], undefined);
    assert.deepEqual(exported.decks[0].cards.map(row => row.board), ['Commander', 'Sideboard']);
    const preferredRow = exported.decks[0].cards.find(row => row.name === cards[0].name);
    assert.equal(preferredRow.preferredArt.printingId, preferredPrinting.id);
    assert.equal(preferredRow.preferredArt.images.length, 2);
    assert.equal(preferredRow.owned, 1);
    assert.equal(preferredRow.note, 'Nota que sobrevive ao navegador');
    await backupSettings.getByRole('button',{name:'Fechar',exact:true}).click();
    await backupSettings.waitFor({state:'hidden'});
    await click('Renomear');
    await page.getByRole('dialog').locator('input').fill('Título intermediário');
    await click('Salvar');
    await page.getByRole('option', { name: 'Título intermediário' }).waitFor({ state: 'attached' });

    // Real additive menu: importing a divergent version of this same ID must
    // keep the renamed local deck, active selection, quote cache and key.
    const beforeMerge=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    const additive={...exported,decks:[...exported.decks,{id:'external-fixture-deck',name:'Deck externo do backup',cards:[]}]};
    await click('Ajustes');
    await backupSettings.getByRole('button',{name:'Importar backup',exact:true}).click();
    const mergeChooser=page.waitForEvent('filechooser');
    await backupSettings.locator('.browser-menu').getByRole('button',{name:'JSON · adicionar decks (manter atuais)',exact:true}).click();
    page.once('dialog', dialog => dialog.accept());
    await (await mergeChooser).setFiles({name:'merge.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(additive))});
    await page.getByRole('option',{name:'Deck externo do backup',exact:true}).waitFor({state:'attached'});
    const afterMerge=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    assert.equal(afterMerge.activeDeckId,beforeMerge.activeDeckId);
    assert.deepEqual(afterMerge.decks.slice(0,beforeMerge.decks.length),beforeMerge.decks);
    assert.deepEqual(afterMerge.settings,beforeMerge.settings);
    assert.deepEqual(afterMerge.priceQuotes,beforeMerge.priceQuotes);
    const mergedCopy=afterMerge.decks.find(deck=>deck.id.startsWith('backup-'));
    assert.ok(mergedCopy&&mergedCopy.name.endsWith('(cópia do backup)'));
    assert.deepEqual(mergedCopy.cards,exported.decks[0].cards);
    await click('Ajustes');
    assert.equal(await page.getByLabel('Token MYP Cards (opcional)',{exact:true}).inputValue(),'fixture-session-token');
    await backupSettings.getByRole('button',{name:'Importar backup',exact:true}).click();
    await backupSettings.locator('.browser-menu').getByRole('button',{name:'JSON · substituir biblioteca',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    const input = backupSettings.locator('input[aria-label="Arquivo backup JSON"]');
    await input.setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
    await page.getByText('Não foi possível importar o backup. Os dados locais foram preservados.').waitFor();
    await page.locator('.miau-decks-deck-selector option').filter({hasText:'Título intermediário'}).waitFor({ state: 'attached' });
    page.once('dialog', dialog => dialog.accept());
    await input.setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
    await page.getByRole('option', { name: exported.decks[0].name }).waitFor({ state: 'attached' });
    await page.getByText(/1\/4 na coleção/).waitFor();
    await page.locator('.miau-decks-card-tile[aria-label="Líder de Teste"]').click();
    await page.getByText('Arte preferida · Edição de teste #42 (visual apenas)', { exact: true }).waitFor();
    await page.getByText(/3,50/).waitFor();
    await click('Outras artes');
    await page.locator('dialog.miau-decks-art-shell').getByRole('button', { name: 'Comparar Arte original', exact: true }).click();
    await page.locator('dialog.miau-decks-art-compare-shell').getByRole('button', { name: 'Voltar à arte original', exact: true }).click();
    await page.getByText('Arte preferida · Edição de teste #42 (visual apenas)', { exact: true }).waitFor({ state: 'detached' });
    const saved = await page.evaluate(async () => (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    assert.equal(saved.decks[0].cards.find(row => row.name === 'Líder de Teste').preferredArt, undefined);
    assert.ok(saved.priceQuotes['myp|synthetic-1']);
    assert.deepEqual(requests, ['fixture-session-token']);
    // Dedicated full-deck synthetic replacement flow. Preview never changes rows or prices.
    await click('Importar deck');
    await page.locator('textarea').fill('99 Terreno de Teste\n\nCommander\n1 Líder de Teste');
    await page.locator('dialog').filter({has:page.getByRole('heading',{name:'Importar deck',exact:true})}).getByRole('button',{name:'Importar',exact:true}).click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.locator('.miau-decks-card-tile[aria-label="Líder de Teste"]').waitFor();
    const beforeSwap = await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    await click('Análise do deck');
    const fullAnalysis=page.locator('dialog.browser-modal-explicit-dismissal');
    await fullAnalysis.getByRole('button',{name:'Melhorias',exact:true}).click();
    const controlsRegion=fullAnalysis.getByRole('region',{name:'Comandante e lacunas',exact:true});
    await controlsRegion.waitFor({state:'visible'});
    const initialViewport=page.viewportSize();await page.setViewportSize({width:initialViewport?.width||1280,height:500});
    const innerScroll=await controlsRegion.evaluate(el=>{const outer=el.closest('dialog'),outerTop=outer.scrollTop,style=getComputedStyle(el);const r={overflow:style.overflowY,overscroll:style.overscrollBehaviorY,client:el.clientHeight,height:el.scrollHeight,outerTop};el.scrollTop=el.scrollHeight;r.moved=el.scrollTop;r.outerAfter=outer.scrollTop;el.scrollTop=Math.min(48,r.moved);r.position=el.scrollTop;const select=el.querySelector('select[aria-label="Categoria de melhoria"]');select.value='draw';select.dispatchEvent(new Event('change',{bubbles:true}));const fresh=outer.querySelector('.miau-decks-improvements-controls');r.afterRender=fresh.scrollTop;r.maxAfter=fresh.scrollHeight-fresh.clientHeight;r.afterCategory=outer.scrollTop;const next=fresh.querySelector('select[aria-label="Categoria de melhoria"]');next.value='recommended';next.dispatchEvent(new Event('change',{bubbles:true}));return r;});
    assert.equal(innerScroll.overflow,'auto');assert.equal(innerScroll.overscroll,'contain');assert.ok(innerScroll.height>innerScroll.client&&innerScroll.moved>0);
    assert.equal(innerScroll.outerAfter,innerScroll.outerTop,'filter region scroll leaves modal fixed');assert.equal(innerScroll.afterRender,Math.min(innerScroll.position,innerScroll.maxAfter),'filter scroll survives a rerender within its available range');assert.equal(innerScroll.afterCategory,innerScroll.outerTop);
    if(initialViewport)await page.setViewportSize(initialViewport);
    const providerRequestCount=()=>allRequests.filter(value=>['api.scryfall.com','api.bcb.gov.br','api.reefapi.com','mypcards.com'].includes(new URL(value).hostname)).length;
    const priorBudgetRequests=providerRequestCount(),limitPrice=controlsRegion.getByRole('checkbox',{name:'Limitar preço das sugestões'});
    assert.equal(await controlsRegion.getByLabel('Moeda do teto').count(),0);assert.equal(await controlsRegion.getByLabel('Teto de preço').count(),0);
    await limitPrice.check();const maxPrice=controlsRegion.getByLabel('Teto de preço');await maxPrice.fill('12.5');await maxPrice.press('Tab');
    await limitPrice.uncheck();assert.equal(await controlsRegion.getByLabel('Moeda do teto').count(),0);assert.equal(await maxPrice.count(),0);
    await limitPrice.check();await maxPrice.waitFor();assert.equal(await maxPrice.inputValue(),'12.5');
    await limitPrice.uncheck();assert.equal(providerRequestCount(),priorBudgetRequests,'toggling USD price limit does not query providers');
    await fullAnalysis.getByRole('button',{name:'Buscar melhorias',exact:true}).click();
    await fullAnalysis.getByRole('button',{name:'Ver detalhes de Sugestão de Teste',exact:true}).click();
    const details=fullAnalysis.locator('.miau-decks-improvements-detail-popup');
    assert.equal(new URL(await details.getByRole('link',{name:'Ver na LigaMagic · Sugestão de Teste'}).getAttribute('href')).searchParams.get('card'),'Sugestão de Teste');
    await details.getByRole('button',{name:'Ampliar Sugestão de Teste',exact:true}).click();
    const cardZoom=page.locator('dialog').filter({has:page.locator('.miau-decks-zoom-modal')});
    await cardZoom.getByRole('heading',{name:'Sugestão de Teste'}).waitFor();
    await cardZoom.getByRole('button',{name:'Fechar visualização',exact:true}).click();
    await cardZoom.waitFor({state:'hidden'});
    await details.getByRole('button',{name:'Adicionar ao deck',exact:true}).click();
    const outgoing=details.getByRole('button',{name:'Ampliar Terreno de Teste',exact:true});
    await outgoing.click();
    await cardZoom.getByRole('heading',{name:'Terreno de Teste'}).waitFor();
    assert.equal(new URL(await cardZoom.getByRole('link',{name:'Ver na LigaMagic · Terreno de Teste'}).getAttribute('href')).searchParams.get('card'),'Terreno de Teste');
    await cardZoom.getByRole('button',{name:'Fechar visualização',exact:true}).click();
    await cardZoom.waitFor({state:'hidden'});
    assert.equal(await outgoing.evaluate(el=>document.activeElement===el),true);
    assert.equal(await details.locator('.miau-decks-suggestion-swap-choice').getAttribute('aria-pressed'),'false');
    await details.locator('.miau-decks-suggestion-swap-choice').click();
    await outgoing.click();
    await page.keyboard.press('Escape');
    await cardZoom.waitFor({state:'hidden'});
    assert.equal(await details.locator('.miau-decks-suggestion-swap-choice').getAttribute('aria-pressed'),'true');
    assert.equal(await details.getByRole('button',{name:'Revisar troca',exact:true}).isEnabled(),true);
    assert.deepEqual(await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']),beforeSwap);
    assert.deepEqual(requests,['fixture-session-token']);
    await details.getByRole('button',{name:'Cancelar inclusão/troca',exact:true}).click();
    await details.getByRole('button',{name:'Fechar detalhes',exact:true}).click();
    await fullAnalysis.getByRole('button',{name:'Fechar análise',exact:true}).click();
    await fullAnalysis.waitFor({state:'hidden'});
    const beforeRemove=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    const landTile=page.locator('.miau-decks-card-tile[aria-label="Terreno de Teste"]');
    await landTile.click({button:'right'});
    const removalMenu=page.locator('.browser-menu');
    await removalMenu.getByRole('button',{name:'Definir como comandante',exact:true}).waitFor();
    await removalMenu.getByRole('button',{name:'Remover do deck',exact:true}).click();
    const removeModal=page.locator('dialog').filter({has:page.locator('.miau-decks-remove-card')});
    await removeModal.locator('p').filter({hasText:/99 cópia/}).waitFor();
    assert.equal(await removeModal.getByLabel('Quantidade a remover').locator('option[value="99"]').textContent(),'Todas as 99 cópias');
    await removeModal.getByLabel('Quantidade a remover').selectOption('99');
    await removeModal.getByRole('button',{name:'Cancelar',exact:true}).click();
    await removeModal.waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']),beforeRemove);
    await landTile.click({button:'right'});
    await removalMenu.getByRole('button',{name:'Remover do deck',exact:true}).click();
    await removeModal.getByLabel('Quantidade a remover').selectOption('1');
    const confirmOne=removeModal.getByRole('button',{name:'Confirmar remoção',exact:true});
    assert.ok(await confirmOne.locator('svg[aria-hidden=true]').isVisible());assert.equal(await confirmOne.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(180, 35, 24)');
    await confirmOne.click();
    await removeModal.waitFor({state:'hidden'});
    const afterRemove=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    assert.equal(afterRemove.decks.find(d=>d.id===afterRemove.activeDeckId).cards.find(r=>r.name==='Terreno de Teste').count,98);
    assert.deepEqual(afterRemove.priceQuotes,beforeRemove.priceQuotes);
    await click('Desfazer última alteração');
    await page.waitForFunction(async()=>{const data=(await chrome.storage.local.get('miau-decks-data'))['miau-decks-data'];return data.decks.find(d=>d.id===data.activeDeckId).cards.find(r=>r.name==='Terreno de Teste').count===99;});
    await page.locator('.miau-decks-card-tile[aria-label="Líder de Teste"]').click({button:'right'});
    await removalMenu.getByRole('button',{name:'Remover do deck (desmarque comandante primeiro)',exact:true}).click();
    assert.equal(await removeModal.count(),0);
    assert.deepEqual(requests,['fixture-session-token']);
    // Standalone card selection must not write until confirming, and supports
    // explicit replacement even while the deck still has room.
    await click('Importar deck');
    await page.locator('textarea').fill('2 Terreno de Teste\n\nCommander\n1 Líder de Teste');
    await page.locator('dialog').filter({has:page.getByRole('heading',{name:'Importar deck',exact:true})}).getByRole('button',{name:'Importar',exact:true}).click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    const beforeLooseAdd=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    await click('Procurar cartas avulsas');
    const looseAdd=page.locator('dialog.miau-decks-loose-shell');
    await looseAdd.getByLabel('Nome da carta avulsa').fill('Avulsa de teste');
    await looseAdd.getByLabel('Nome da carta avulsa').press('Enter');
    await looseAdd.getByRole('button',{name:/Avulsa de teste A/}).click();
    const addFromLoose=looseAdd.getByRole('button',{name:'Adicionar ao deck',exact:true});
    await addFromLoose.click();
    const looseConfirm=page.locator('dialog.miau-decks-loose-addition-shell');
    await looseConfirm.getByRole('button',{name:'Confirmar inclusão',exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']),beforeLooseAdd);
    await looseConfirm.getByRole('button',{name:'Cancelar inclusão/troca',exact:true}).click();
    await looseConfirm.waitFor({state:'hidden'});
    await addFromLoose.click();
    await looseConfirm.getByRole('button',{name:'Confirmar inclusão',exact:true}).click();
    await looseConfirm.waitFor({state:'hidden'});
    assert.ok(await addFromLoose.isDisabled());
    await looseAdd.getByRole('button',{name:/Avulsa de teste B/}).click();
    await looseAdd.getByRole('button',{name:'Trocar por outra carta',exact:true}).click();
    await looseConfirm.getByText('Qual carta sai?',{exact:true}).waitFor();
    assert.equal(await looseConfirm.getByRole('button',{name:'Revisar troca',exact:true}).isEnabled(),false);
    await looseConfirm.locator('.miau-decks-suggestion-swap-choice').filter({hasText:'Terreno de Teste'}).click();
    await looseConfirm.getByRole('button',{name:'Revisar troca',exact:true}).click();
    await looseConfirm.getByRole('button',{name:'Confirmar troca',exact:true}).click();
    await looseConfirm.waitFor({state:'hidden'});
    const afterLooseAdd=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    const looseRows=afterLooseAdd.decks.find(d=>d.id===afterLooseAdd.activeDeckId).cards;
    assert.equal(looseRows.filter(r=>r.board!=='Sideboard').reduce((n,r)=>n+r.count,0),4);
    assert.equal(looseRows.find(r=>r.name==='Terreno de Teste').count,1);
    assert.ok(looseRows.some(r=>r.name==='Avulsa de teste A'));assert.ok(looseRows.some(r=>r.name==='Avulsa de teste B'));
    assert.deepEqual(afterLooseAdd.priceQuotes,beforeLooseAdd.priceQuotes);
    assert.deepEqual(requests,['fixture-session-token']);
    await looseAdd.getByRole('button',{name:'Fechar busca',exact:true}).click();
    await click('Ajustes');
    const txtDownload=page.waitForEvent('download');
    await backupSettings.getByRole('button',{name:'Exportar backup',exact:true}).click();
    await page.locator('.browser-menu').getByRole('button',{name:'TXT · lista do deck',exact:true}).click();
    const txtBackup=readFileSync(await (await txtDownload).path(),'utf8');
    assert.match(txtBackup,/Commander\n1 Líder de Teste/);assert.match(txtBackup,/1 Terreno de Teste/);assert.doesNotMatch(txtBackup,/Nota|fixture-session-token/);
    await backupSettings.getByRole('button',{name:'Importar backup',exact:true}).click();
    await backupSettings.locator('.browser-menu').getByRole('button',{name:'TXT · novo deck',exact:true}).click();
    await backupSettings.waitFor({state:'hidden'});
    const txtModal=page.locator('dialog').filter({has:page.getByRole('heading',{name:'Importar deck TXT',exact:true})});
    const txtInput=txtModal.getByLabel('Anexar arquivo TXT');
    await txtInput.setInputFiles({name:'invalid.txt',mimeType:'text/plain',buffer:Buffer.from([0xff])});
    await txtModal.getByText('Não foi possível ler a lista TXT. Nenhum deck foi alterado.').waitFor();
    assert.deepEqual(await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']),afterLooseAdd);
    await txtInput.setInputFiles({name:'Cópia TXT.txt',mimeType:'text/plain',buffer:Buffer.from(txtBackup)});
    await txtModal.getByText(/Lista carregada/).waitFor();
    await txtModal.getByLabel('Nome do novo deck').fill('Cópia TXT');
    await txtModal.getByRole('button',{name:'Importar',exact:true}).click();
    await txtModal.waitFor({state:'hidden'});
    const afterTxt=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    assert.equal(afterTxt.decks.length,afterLooseAdd.decks.length+1);
    assert.deepEqual(afterTxt.decks.slice(0,afterLooseAdd.decks.length),afterLooseAdd.decks);
    assert.equal(afterTxt.decks.find(d=>d.id===afterTxt.activeDeckId).name,'Cópia TXT');
    assert.deepEqual(afterTxt.priceQuotes,afterLooseAdd.priceQuotes);
    await click('Importar deck');
    const normalImport=page.locator('dialog').filter({has:page.getByRole('heading',{name:'Importar deck',exact:true})});
    await normalImport.getByLabel('Anexar arquivo TXT').setInputFiles({name:'Outro TXT.txt',mimeType:'text/plain',buffer:Buffer.from(txtBackup)});
    await normalImport.getByText(/Lista carregada/).waitFor();
    await normalImport.getByRole('button',{name:'Importar',exact:true}).click();
    await normalImport.waitFor({state:'hidden'});
    const afterAttachment=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    assert.equal(afterAttachment.decks.length,afterTxt.decks.length+1);
    assert.deepEqual(afterAttachment.decks.slice(0,afterTxt.decks.length),afterTxt.decks);
    assert.deepEqual(requests,['fixture-session-token']);
    // A real multi-card stack: measure geometry and hit-test exposed artwork.
    await click('Importar deck');
    const pileImport=page.locator('dialog').filter({has:page.getByRole('heading',{name:'Importar deck',exact:true})});
    await pileImport.getByLabel('Anexar arquivo TXT').setInputFiles({name:'Pilha visual.txt',mimeType:'text/plain',buffer:Buffer.from('2 Pilha A\n1 Pilha B\n1 Pilha C sem arte\n1 Pilha D\n\nCommander\n1 Líder de Teste\n\nSideboard\n1 Terreno de Teste')});
    await pileImport.getByText(/Lista carregada/).waitFor();
    await pileImport.getByRole('button',{name:'Importar',exact:true}).click();
    await pileImport.waitFor({state:'hidden'});
    await click('Pilha');
    const stack=page.locator('.miau-decks-card-pile').filter({has:page.locator('.miau-decks-stack-card[aria-label="Pilha A"]')});
    const stackCards=stack.locator('.miau-decks-stack-card');
    assert.equal(await stackCards.count(),4);
    const first=stackCards.nth(0),second=stackCards.nth(1),missing=stackCards.nth(2),last=stackCards.nth(3);
    await first.scrollIntoViewIfNeeded();
    await first.locator('img').evaluate(img=>{img.loading='eager';});
    await first.locator('img').evaluate(img=>img.decode());
    assert.equal(await first.locator('.miau-decks-stack-heading').evaluate(el=>getComputedStyle(el).display),'none');
    assert.equal(await first.locator('img').evaluate(el=>getComputedStyle(el).objectFit),'contain');
    assert.match(await first.getAttribute('aria-description'),/2× · Tenho 0\/2/);
    const geometry=await stack.evaluate(el=>{const box=el.getBoundingClientRect();return {box:{top:box.top,bottom:box.bottom},cards:[...el.querySelectorAll('button.miau-decks-stack-card')].map(card=>{const r=card.getBoundingClientRect();return {top:r.top,bottom:r.bottom,width:r.width,height:r.height};})};});
    const [a,b,_,d]=geometry.cards;
    for(const card of geometry.cards)assert.ok(Math.abs(card.height/card.width-88/63)<0.025);
    assert.ok(b.top>a.top+20&&b.top<a.top+a.height*.5,'top strip with real image, not separate fake row');
    const step=await first.evaluate(el=>parseFloat(getComputedStyle(el.closest('.miau-decks-list')).getPropertyValue('--miau-pile-step')));
    assert.ok(Math.abs((b.top-a.top)-step)<2,'constant narrow exposed strip');
    assert.equal(await stack.locator('.miau-decks-stack-card>.miau-decks-grid-qty').count(),1);
    assert.ok(await first.locator('.miau-decks-grid-qty').isVisible());
    // Derived tokens are a separate read-only grid in both display modes.
    // Keep the pile geometry assertions on editable deck categories only.
    const tokenSection=page.locator('.miau-decks-section.miau-decks-token-section[data-category="Tokens"]');
    const assertReadOnlyTokens=async()=>{
      assert.equal(await tokenSection.count(),1);
      assert.equal(await tokenSection.locator('.miau-decks-card-pile,.miau-decks-stack-card,.miau-decks-card-tile').count(),0);
      assert.equal(await tokenSection.locator('input,select,textarea,button:not(.miau-decks-section-header):not(.miau-decks-token-refresh):not(.miau-decks-token-tile)').count(),0);
    };
    await assertReadOnlyTokens();
    const groupRects=await page.locator('.miau-decks-section:not(.miau-decks-token-section)').evaluateAll(sections=>sections.map(section=>{const r=section.getBoundingClientRect();return {x:r.x,top:r.top,kind:section.dataset.category,stacks:section.querySelectorAll('.miau-decks-card-pile').length};}));
    assert.ok(groupRects.length>0);assert.equal(new Set(groupRects.map(r=>r.kind)).size,groupRects.length);assert.ok(groupRects.every(r=>r.stacks===1));assert.ok(groupRects.every((r,i)=>i===0||r.x>groupRects[i-1].x&&Math.abs(r.top-groupRects[i-1].top)<2),'single horizontal category columns');
    const scroll=await page.locator('.miau-decks-list').evaluate(el=>{const main=el.closest('.miau-decks-main'),old=main.style.getPropertyValue('--miau-split'),tile=el.querySelector('.miau-decks-stack-card');main.style.setProperty('--miau-split','25%');const r={overflowX:getComputedStyle(el).overflowX,overflowY:getComputedStyle(el).overflowY,client:el.clientWidth,width:el.scrollWidth,narrow:tile.offsetWidth};el.scrollLeft=el.scrollWidth;r.moved=el.scrollLeft;main.style.setProperty('--miau-split','75%');r.wide=tile.offsetWidth;r.same=tile===el.querySelector('.miau-decks-stack-card');el.scrollLeft=0;if(old)main.style.setProperty('--miau-split',old);else main.style.removeProperty('--miau-split');return r;});
    assert.equal(scroll.overflowX,'auto');assert.equal(scroll.overflowY,'auto');assert.ok(scroll.width>scroll.client&&scroll.moved>0,'narrow split pane scrolls across categories');
    assert.ok(scroll.wide>scroll.narrow,'cards grow when the left pane gains space');assert.ok(scroll.same,'resizing does not rebuild the card node');
    assert.ok(Math.abs(geometry.box.bottom-d.bottom)<2,'last stack card is entirely in layout');
    assert.equal(await last.getAttribute('aria-label'),'Pilha D');
    assert.equal(await last.locator('.miau-decks-stack-heading').evaluate(el=>getComputedStyle(el).display),'none');
    assert.equal(await missing.locator('.miau-decks-stack-heading').evaluate(el=>getComputedStyle(el).display),'flex');
    assert.equal(await missing.locator('img').evaluate(el=>el.hidden),true);
    // Hover rises visually but never takes the next card's hit area.
    const relativeShape=el=>({top:el.offsetTop,left:el.offsetLeft,width:el.offsetWidth,height:el.offsetHeight});
    const shape=await first.evaluate(relativeShape);await first.hover({position:{x:12,y:12}});
    const hover=stack.locator('.miau-decks-stack-hover');await hover.waitFor({state:'visible'});
    assert.equal(await hover.evaluate(el=>getComputedStyle(el).pointerEvents),'none');
    assert.deepEqual(await first.evaluate(relativeShape),shape,'hover does not reflow the original tile');
    const hoverSizes=await hover.evaluate(img=>{const stack=img.parentElement,tile=stack.querySelector('.miau-decks-stack-card'),main=stack.closest('.miau-decks-main'),old=main.style.getPropertyValue('--miau-split');const original=[img.offsetWidth,tile.offsetWidth];main.style.setProperty('--miau-split','25%');const narrow=[img.offsetWidth,tile.offsetWidth,img.offsetHeight,tile.offsetHeight];main.style.setProperty('--miau-split','75%');const wide=[img.offsetWidth,tile.offsetWidth,img.offsetHeight,tile.offsetHeight];if(old)main.style.setProperty('--miau-split',old);else main.style.removeProperty('--miau-split');return {original,narrow,wide};});
    for(const widths of [hoverSizes.original,hoverSizes.narrow,hoverSizes.wide])assert.ok(Math.abs(widths[0]-widths[1])<=1,'hover artwork follows the column');
    assert.ok(Math.abs(hoverSizes.narrow[2]-hoverSizes.narrow[3])<=1);assert.ok(Math.abs(hoverSizes.wide[2]-hoverSizes.wide[3])<=1);
    const nextHit=await second.evaluate(el=>{const r=el.getBoundingClientRect();return document.elementFromPoint(r.left+12,r.top+12)?.closest('.miau-decks-stack-card')===el;});assert.ok(nextHit,'next exposed strip remains interactive');
    await page.locator('.miau-decks-toolbar').hover();await hover.waitFor({state:'detached'});
    await first.click({position:{x:12,y:12}});
    const pileDetail=page.locator('.miau-decks-detail');
    await pileDetail.getByRole('heading',{name:'Pilha A',exact:true}).waitFor();
    assert.equal(await pileDetail.getByLabel('Quantidade que tenho').inputValue(),'0');
    const zoomA=pileDetail.getByRole('button',{name:'Ampliar Pilha A',exact:true});await zoomA.waitFor({state:'visible'});
    const zoomAImage=zoomA.locator('img');await zoomAImage.evaluate(img=>img.decode());assert.equal(await zoomAImage.getAttribute('src'),cards.find(c=>c.name==='Pilha A').image_uris.normal);
    assert.equal(await first.evaluate(el=>document.activeElement===el),true);
    await page.keyboard.press('Tab');
    assert.equal(await second.evaluate(el=>document.activeElement===el),true);
    await second.press('Enter');
    await pileDetail.getByRole('heading',{name:'Pilha B',exact:true}).waitFor();
    assert.ok(await second.evaluate(el=>el.classList.contains('is-selected')));
    const zoomB=pileDetail.getByRole('button',{name:'Ampliar Pilha B',exact:true});await zoomB.waitFor({state:'visible'});
    const zoomBImage=zoomB.locator('img');await zoomBImage.evaluate(img=>img.decode());assert.equal(await zoomBImage.getAttribute('src'),cards.find(c=>c.name==='Pilha B').image_uris.normal);
    const responsiveDetail=await pileDetail.evaluate(el=>{const main=el.closest('.miau-decks-main'),old=main.style.getPropertyValue('--miau-split'),card=el.querySelector('.miau-decks-detail-top'),title=el.querySelector('.miau-decks-name');main.style.setProperty('--miau-split','75%');const narrow={width:el.clientWidth,columns:getComputedStyle(card).gridTemplateColumns.split(' ').length,overflow:getComputedStyle(el).overflowY};main.style.setProperty('--miau-split','25%');const wide={width:el.clientWidth,columns:getComputedStyle(card).gridTemplateColumns.split(' ').length,overflow:getComputedStyle(el).overflowY};const same=card===el.querySelector('.miau-decks-detail-top')&&title.textContent==='Pilha B';if(old)main.style.setProperty('--miau-split',old);else main.style.removeProperty('--miau-split');return {narrow,wide,same};});
    assert.ok(responsiveDetail.wide.width>responsiveDetail.narrow.width&&responsiveDetail.narrow.width>0);assert.equal(responsiveDetail.narrow.columns,1);assert.equal(responsiveDetail.wide.columns,2);assert.equal(responsiveDetail.narrow.overflow,'auto');assert.equal(responsiveDetail.wide.overflow,'auto');assert.ok(responsiveDetail.same,'divider does not recreate or hide the selected detail');
    await second.press('Space');
    await pileDetail.getByRole('heading',{name:'Pilha B',exact:true}).waitFor();
    assert.equal(await second.evaluate(el=>document.activeElement===el),true);
    // Closing the inspector expands the *real* pile/list, and zoom is CSS-only.
    const layoutControls=page.getByRole('group',{name:'Zoom das cartas'});
    const layoutList=page.locator('.miau-decks-list');
    const layoutMain=page.locator('.miau-decks-main');
    const layoutZoom=layoutControls.locator('.browser-decks-zoom-value');
    const bigger=layoutControls.getByRole('button',{name:'Aumentar cartas',exact:true});
    const smaller=layoutControls.getByRole('button',{name:'Diminuir cartas',exact:true});
    const beforeLayout=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    const widthOpen=await layoutList.evaluate(el=>el.clientWidth);
    await first.evaluate(el=>{el.dataset.layoutFixture='same-card';});
    await pileDetail.getByRole('button',{name:'Fechar detalhes',exact:true}).click();
    assert.equal(await pileDetail.isVisible(),false);
    assert.equal(await page.locator('.miau-decks-splitter').isVisible(),false);
    assert.equal(await page.getByRole('button',{name:'Abrir detalhes',exact:true}).count(),0);
    assert.equal(await second.evaluate(el=>document.activeElement===el),true,'closing X restores focus to selected card');
    const closedWidth=await layoutList.evaluate(el=>el.clientWidth);
    assert.ok(closedWidth>widthOpen,'pile gains the former inspector width');
    assert.ok(Math.abs(closedWidth-await layoutMain.evaluate(el=>el.clientWidth))<20,'list spans full available main width');
    const normalWidth=await first.evaluate(el=>el.offsetWidth);
    await bigger.click();
    assert.equal(await layoutZoom.textContent(),'125%');
    assert.ok(await first.evaluate(el=>el.offsetWidth)>normalWidth,'zoom grows actual pile artwork');
    assert.equal(await first.getAttribute('data-layout-fixture'),'same-card','zoom does not reconstruct tiles');
    await smaller.click();
    assert.equal(await layoutZoom.textContent(),'100%');
    assert.equal(await first.evaluate(el=>el.offsetWidth),normalWidth);
    await smaller.click();
    assert.equal(await layoutZoom.textContent(),'75%');
    assert.equal(await smaller.isDisabled(),true);
    assert.ok(await first.evaluate(el=>el.offsetWidth)<normalWidth);
    for(let i=0;i<5;i++)await bigger.click();
    assert.equal(await layoutZoom.textContent(),'200%');
    assert.equal(await bigger.isDisabled(),true);
    for(let i=0;i<4;i++)await smaller.click();
    assert.equal(await layoutZoom.textContent(),'100%');
    assert.equal(await first.getAttribute('data-layout-fixture'),'same-card');
    const previousLayoutViewport=page.viewportSize();
    await page.setViewportSize({width:650,height:800});
    assert.equal(await pileDetail.isVisible(),false);
    assert.ok(Math.abs(await layoutList.evaluate(el=>el.clientHeight)-await layoutMain.evaluate(el=>el.clientHeight))<20,'collapsed mobile pane has no empty second row');
    if(previousLayoutViewport)await page.setViewportSize(previousLayoutViewport);
    await second.press('Enter');
    await pileDetail.getByRole('heading',{name:'Pilha B',exact:true}).waitFor();
    assert.equal(await pileDetail.getByRole('button',{name:'Fechar detalhes',exact:true}).isVisible(),true);
    assert.equal(await second.evaluate(el=>document.activeElement===el),true);
    assert.deepEqual(await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']),beforeLayout,'visual preferences never change deck data');
    const pilePreview=page.locator('dialog').filter({has:page.locator('.miau-decks-zoom-modal')});
    assert.equal(await pilePreview.count(),0);
    await pileDetail.getByRole('button',{name:'Ampliar Pilha B',exact:true}).click();
    await pilePreview.getByRole('heading',{name:'Pilha B',exact:true}).waitFor();
    await pilePreview.getByRole('button',{name:'Fechar visualização',exact:true}).click();
    await click('Grade');assert.equal(await page.locator('.miau-decks-card-grid>.miau-decks-card-tile').count(),6);
    const gridCard=page.locator('.miau-decks-card-grid>.miau-decks-card-tile[aria-label="Pilha A"]');
    const gridWidth=await gridCard.evaluate(el=>el.offsetWidth);
    await bigger.click();
    assert.ok(await gridCard.evaluate(el=>el.offsetWidth)>=gridWidth,'grid zoom never shrinks artwork');
    await smaller.click();
    assert.equal(await gridCard.evaluate(el=>el.offsetWidth),gridWidth);
    await assertReadOnlyTokens();
    assert.deepEqual(requests,['fixture-session-token']);
    const beforeBulk=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    await page.getByRole('button',{name:'Pilha A',exact:true}).click({modifiers:['Control']});
    await page.getByRole('button',{name:'Selecionar Pilha B',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'Selecionar Pilha A',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await page.getByRole('button',{name:'Selecionar Pilha B',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await page.getByRole('button',{name:'Líder de Teste',exact:true}).isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:'Terreno de Teste',exact:true}).isDisabled(),true);
    await click('Pilha');
    assert.equal(await page.getByRole('group',{name:'Seleção de cartas'}).isVisible(),false);
    assert.equal(await page.locator('.miau-decks-card-tile.is-bulk-mode').count(),0);
    const pileA=page.getByRole('button',{name:'Pilha A',exact:true});
    assert.equal(await pileA.getAttribute('aria-pressed'),null);
    await pileA.scrollIntoViewIfNeeded();
    assert.ok(await pileA.evaluate(el=>{const r=el.getBoundingClientRect();return document.elementFromPoint(r.left+12,r.top+12)?.closest('.miau-decks-stack-card')===el;}),'pile title receives the real pointer');
    await pileA.click({position:{x:12,y:12}});
    await pileDetail.getByRole('heading',{name:'Pilha A',exact:true}).waitFor();
    // Returning to grid restores the unchanged selection, even after browsing
    // details in the pile. No bulk actions or selected state leak into pile.
    await click('Grade');
    assert.equal(await page.getByRole('button',{name:'Selecionar Pilha A',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await page.getByRole('button',{name:'Selecionar Pilha B',exact:true}).getAttribute('aria-pressed'),'true');
    const bulkDanger=page.getByRole('button',{name:'Remover selecionadas',exact:true});
    assert.ok(await bulkDanger.locator('svg[aria-hidden=true]').isVisible());assert.equal(await bulkDanger.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(180, 35, 24)');
    await click('Remover selecionadas');
    const bulkDialog=page.locator('dialog').filter({has:page.locator('.miau-decks-bulk-remove-modal')});
    await bulkDialog.getByText('Remover 3 cópia(s) de 2 carta(s).',{exact:true}).waitFor();
    await bulkDialog.getByRole('button',{name:'Cancelar',exact:true}).click();
    assert.deepEqual(await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']),beforeBulk);
    await click('Remover selecionadas');
    await bulkDialog.getByLabel('Quantidade por carta').selectOption('one');
    await bulkDialog.getByText('Remover 2 cópia(s) de 2 carta(s).',{exact:true}).waitFor();
    const confirmBulk=bulkDialog.getByRole('button',{name:'Confirmar remoção em lote',exact:true});
    assert.ok(await confirmBulk.locator('svg[aria-hidden=true]').isVisible());assert.equal(await confirmBulk.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(180, 35, 24)');
    await confirmBulk.click();
    await bulkDialog.waitFor({state:'hidden'});
    const afterBulk=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    const beforeBulkRows=beforeBulk.decks.find(d=>d.id===beforeBulk.activeDeckId).cards,afterBulkRows=afterBulk.decks.find(d=>d.id===afterBulk.activeDeckId).cards;
    assert.equal(afterBulkRows.find(row=>row.name==='Pilha A').count,1);assert.ok(!afterBulkRows.some(row=>row.name==='Pilha B'));
    assert.deepEqual(afterBulkRows.filter(row=>row.board!=='Main'),beforeBulkRows.filter(row=>row.board!=='Main'));
    assert.deepEqual(afterBulk.priceQuotes,beforeBulk.priceQuotes);
    assert.equal(await page.getByRole('button',{name:'Selecionar cartas',exact:true}).getAttribute('aria-pressed'),'false');
    await click('Desfazer última alteração');
    await page.waitForFunction(async()=>{const data=(await chrome.storage.local.get('miau-decks-data'))['miau-decks-data'];return data.decks.find(d=>d.id===data.activeDeckId).cards.some(row=>row.name==='Pilha B');});
    assert.deepEqual(await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']),beforeBulk);
    await click('Grade');
    assert.deepEqual(requests,['fixture-session-token']);
    const beforeLooseArt=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    const printCount=printRequests(allRequests).length;
    await click('Procurar cartas avulsas');
    const looseArts=page.locator('dialog.miau-decks-loose-shell');
    await looseArts.getByLabel('Nome da carta avulsa').fill('Avulsa de teste');
    await looseArts.getByLabel('Nome da carta avulsa').press('Enter');
    await looseArts.getByRole('button',{name:/Avulsa de teste A/}).click();
    assert.equal(printRequests(allRequests).length,printCount);
    await looseArts.getByRole('button',{name:'Outras artes',exact:true}).click();
    const gallery=page.locator('dialog.miau-decks-art-shell');
    await gallery.getByRole('button',{name:'Comparar Edição avulsa #91',exact:true}).waitFor();
    assert.equal(printRequests(allRequests).length,printCount+1);
    await gallery.getByRole('button',{name:'Comparar Edição avulsa #91',exact:true}).click();
    const readOnlyCompare=page.locator('dialog.miau-decks-art-compare-shell');
    assert.equal(await readOnlyCompare.getByRole('button',{name:'Usar esta arte',exact:true}).count(),0);
    await readOnlyCompare.getByRole('button',{name:'Voltar às artes',exact:true}).click();
    await gallery.getByRole('button',{name:'Fechar artes',exact:true}).click();
    await looseArts.getByRole('button',{name:'Ampliar Avulsa de teste A',exact:true}).click();
    const looseZoom=page.locator('dialog').filter({has:page.locator('.miau-decks-zoom-modal')});
    const actionRow=looseZoom.getByRole('group',{name:'Ações da carta'});
    await actionRow.getByRole('button',{name:'Copiar imagem de Avulsa de teste A'}).waitFor();
    await actionRow.getByRole('link',{name:'Ver na LigaMagic · Avulsa de teste A'}).waitFor();
    assert.ok(await actionRow.evaluate(el=>el.lastElementChild?.matches('a.miau-decks-liga-card-link')),'LigaMagic stays last visually and in tab order');
    await actionRow.getByRole('button',{name:'Outras artes',exact:true}).click();
    await gallery.getByRole('button',{name:'Comparar Edição avulsa #91',exact:true}).waitFor();
    assert.equal(printRequests(allRequests).length,printCount+1,'zoom uses cached print page');
    await gallery.getByRole('button',{name:'Fechar artes',exact:true}).click();
    assert.equal(await actionRow.getByRole('button',{name:'Outras artes',exact:true}).evaluate(el=>document.activeElement===el),true);
    await actionRow.getByRole('button',{name:'Fechar visualização',exact:true}).click();
    await looseArts.getByRole('button',{name:'Fechar busca',exact:true}).click();
    assert.deepEqual(await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']),beforeLooseArt);
    assert.deepEqual(requests,['fixture-session-token']);
  } finally {
    await context?.close();
    rmSync(profile, { recursive: true, force: true });
  }
});


test('Chromium zoom upgrades visible art only after decode and X closes the inspector', {
  skip: process.env.MIAU_UNIT_ONLY === '1', timeout: 30000,
}, async () => {
  const { chromium } = require('playwright');
  const profile = mkdtempSync(path.join(tmpdir(), 'miau-zoom-art-'));
  let context;
  let releaseNormal = () => {};
  const bounded = async (promise, label) => {
    let timer;
    try {
      return await Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Zoom fixture: ' + label + ' não concluído')), 5000);
      })]);
    } finally { clearTimeout(timer); }
  };
  // The screenshot interceptor returns 256px SVGs for all URLs. A small
  // Scryfall fixture must actually have a 146px intrinsic width even in
  // screenshot mode, or the upgrade correctly considers it sufficient.
  const artwork = width => ({
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + Math.round(width*88/63) + '"><rect width="100%" height="100%" fill="#d69bc7"/></svg>',
    contentType: 'image/svg+xml',
  });
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium', viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
      ignoreDefaultArgs: ['--disable-extensions'],
      args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
    });
    const seen = [];
    await intercept(context, [], seen);
    const a=cards.find(card=>card.name==='Pilha A').image_uris;
    const d=cards.find(card=>card.name==='Pilha D').image_uris;
    await context.route(a.small, route=>route.fulfill(artwork(146)));
    await context.route(d.small, route=>route.fulfill(artwork(146)));
    let normalRequests=0, failedRequests=0, normalStartedResolve, normalServedResolve, failureResolve;
    const normalStarted=new Promise(resolve=>normalStartedResolve=resolve);
    const normalServed=new Promise(resolve=>normalServedResolve=resolve);
    const failedStarted=new Promise(resolve=>failureResolve=resolve);
    const hold=new Promise(resolve=>releaseNormal=resolve);
    await context.route(a.normal, async route=>{
      normalRequests++;
      normalStartedResolve();
      await hold;
      await route.fulfill(artwork(488));
      normalServedResolve();
    });
    await context.route(d.normal, async route=>{
      failedRequests++;
      await route.abort('failed');
      failureResolve();
    });
    const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker',{timeout:5000});
    const appUrl=new URL('/app.html',worker.url()).href;
    await worker.evaluate(async()=>{
      await chrome.storage.local.set({
        'miau-decks-privacy': {version:2,accepted:true},
        'miau-decks-data': {settings:{maxSimilar:6,splitRatio:25},decks:[{id:'zoom-fixture',name:'Zoom sintético',cards:[{name:'Pilha A',count:2,board:'Main',owned:1,note:'Preservar'},{name:'Pilha D',count:1,board:'Main'}]}],activeDeckId:'zoom-fixture',priceQuotes:{},exchange:{quote:null,attemptedDay:''}},
      });
    });
    const page=await context.newPage();
    page.setDefaultTimeout(5000);
    page.setDefaultNavigationTimeout(5000);
    await page.addInitScript(()=>{
      window.localStorage.setItem('miau-decks-list-presentation','pile');
      window.localStorage.setItem('miau-decks-pile-density','compact');
    });
    await page.goto(appUrl);
    const first=page.getByRole('button',{name:'Pilha A',exact:true});
    const second=page.getByRole('button',{name:'Pilha D',exact:true});
    const firstImage=first.locator('img'),secondImage=second.locator('img');
    await firstImage.waitFor({state:'visible'});
    await secondImage.waitFor({state:'visible'});
    await bounded(firstImage.evaluate(img=>img.decode()), 'decode inicial A');
    await bounded(secondImage.evaluate(img=>img.decode()), 'decode inicial D');
    assert.equal(await firstImage.evaluate(img=>img.naturalWidth),146);
    assert.equal(await secondImage.evaluate(img=>img.naturalWidth),146);
    assert.ok(await first.evaluate(el=>el.getBoundingClientRect().width)<=146,'initial compact pile fits small image');
    assert.equal(await firstImage.getAttribute('src'),a.small);
    assert.equal(await secondImage.getAttribute('src'),d.small);
    assert.equal(normalRequests,0);
    await first.evaluate(el=>{el.dataset.artZoomFixture='same-node';});
    const detail=page.locator('.miau-decks-detail');
    const close=detail.getByRole('button',{name:'Fechar detalhes',exact:true});
    assert.equal(await close.textContent(),'×');
    const widthBefore=await page.locator('.miau-decks-list').evaluate(el=>el.clientWidth);
    await close.click();
    assert.equal(await detail.isVisible(),false);
    assert.ok(await page.locator('.miau-decks-list').evaluate(el=>el.clientWidth)>widthBefore);
    assert.equal(await page.getByRole('button',{name:'Abrir detalhes',exact:true}).count(),0);
    assert.ok(await first.evaluate(el=>el.getBoundingClientRect().width)>146,'closed inspector expands card beyond small image');
    await bounded(Promise.all([normalStarted,failedStarted]), 'requisições normal de A e D');
    // While the higher-resolution response is held, the existing card stays
    // visible. Reducing zoom before fulfillment makes this response stale.
    assert.equal(await firstImage.getAttribute('src'),a.small);
    assert.equal(await firstImage.isVisible(),true);
    const decrease=page.getByRole('button',{name:'Diminuir cartas',exact:true});
    const increase=page.getByRole('button',{name:'Aumentar cartas',exact:true});
    await decrease.click();
    assert.ok(await first.evaluate(el=>el.getBoundingClientRect().width)<=146,'reduced zoom makes pending normal image stale');
    releaseNormal();
    await bounded(normalServed, 'resposta normal da arte A');
    await bounded(page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))), 'estabilização após resposta');
    assert.equal(await firstImage.getAttribute('src'),a.small,'late response must not upgrade after zoom was reduced');
    await increase.click();
    await page.waitForFunction(url=>document.querySelector('.miau-decks-card-tile[aria-label="Pilha A"] img')?.getAttribute('src')===url,a.normal);
    await bounded(firstImage.evaluate(img=>img.decode()), 'decode normal A');
    assert.equal(await firstImage.evaluate(img=>img.naturalWidth),488);
    assert.equal(await first.getAttribute('data-art-zoom-fixture'),'same-node');
    assert.equal(await secondImage.getAttribute('src'),d.small,'failed upgrade retains existing artwork');
    assert.equal(await secondImage.isVisible(),true);
    const attemptsAtUpgrade=[normalRequests,failedRequests];
    await decrease.click();await increase.click();
    await bounded(page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))), 'estabilização após zoom');
    assert.deepEqual([normalRequests,failedRequests],attemptsAtUpgrade,'no repeated requests on zoom round trip');
    await first.press('Enter');
    await detail.getByRole('heading',{name:'Pilha A',exact:true}).waitFor();
    assert.equal(await detail.getByRole('button',{name:'Fechar detalhes',exact:true}).isVisible(),true);
    const bulkOwn=page.getByRole('button',{name:'Marcar selecionadas como Tenho',exact:true});
    assert.equal(await page.getByRole('group',{name:'Seleção de cartas'}).isVisible(),false);
    assert.equal(await bulkOwn.isVisible(),false);
    await page.getByRole('button',{name:'Grade',exact:true}).click();
    await page.getByRole('button',{name:'Selecionar cartas',exact:true}).click();
    assert.equal(await bulkOwn.isDisabled(),true);
    await page.getByRole('button',{name:'Selecionar Pilha A',exact:true}).click();
    await page.getByRole('button',{name:'Selecionar Pilha D',exact:true}).click();
    const before=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    await bulkOwn.click();
    await page.waitForFunction(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data'].decks[0].cards.every(row=>row.owned===row.count));
    assert.equal(await page.getByRole('button',{name:'Selecionar Pilha A',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await page.getByRole('button',{name:'Selecionar Pilha D',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await bulkOwn.isDisabled(),true);
    const after=await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']);
    before.decks[0].cards.forEach(row=>row.owned=row.count);
    assert.deepEqual(after,before,'only the selected owned quantities change');
    await page.reload();
    await page.getByRole('button',{name:'Pilha A',exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(async()=> (await chrome.storage.local.get('miau-decks-data'))['miau-decks-data']),after);
  } finally {
    releaseNormal();
    await context?.close();
    rmSync(profile,{recursive:true,force:true});
  }
});
