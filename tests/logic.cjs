const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');const {parseHTML}=require('linkedom');const path=require('node:path');const {window}=parseHTML('<html><body><div id="root"></div></body></html>');const mem=new Map();window.localStorage={getItem:k=>mem.get(k)||null,setItem:(k,v)=>mem.set(k,v)};window.setTimeout=setTimeout;window.clearTimeout=clearTimeout;window.URL=URL;window.URLSearchParams=URLSearchParams;window.TextEncoder=TextEncoder;window.TextDecoder=TextDecoder;window.Intl=Intl;window.console=console;window.exports={};const context=vm.createContext(window);vm.runInContext(fs.readFileSync(path.resolve(__dirname,'mock.js'),'utf8'),context);vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../main.js'),'utf8')+'\nwindow.helpers={similarQuery,rankSimilar,quoteMyp,quoteLiga,owned,deckStats,autoRoles,roleStats,moveRole,copyArtwork,mypProductUrl,providerLink,DeckAnalysisModal,CardZoomModal,readListPresentation,directRemovalRows,bulkRemovalRows,MiauDecksView,RemoveCardModal,BulkRemoveModal,planSuggestionAddition,looseCardSnapshot,commanderEligible,parseDeckText,serializeDeckTxt,readDeckTxt};',context);const tick=()=>new Promise(r=>setTimeout(r,150));


async function testSimilarCounter(doc,api){
    const c={name:'Carta de teste',oracle_id:'counter-fixture',type_line:'Creature — Cat',color_identity:['W'],oracle_text:'Flying',keywords:['Flying']};
    const other={...c,name:'Candidata',oracle_id:'candidate-fixture',image_uris:{normal:'https://cards.scryfall.io/normal/front/a/b/mock.jpg'}};
    const cache=new Map(),key='counter-fixture|card|6';
    const host=doc.body.createDiv();
    let requests=0,resolve;
    const fake={selected:c,selectionEpoch:1,plugin:{settings:{maxSimilar:6}},commanderColors:()=>null,similarCache:cache,scry:async()=>{requests++;return new Promise(r=>resolve=r);}};
    const render=()=>api.MiauDecksView.prototype.renderSimilar.call(fake,host,c);
    const count=()=>host.querySelector('.miau-decks-similar h3').textContent;
    try{
        cache.set(key,[]);
        await render();assert.equal(count(),'Parecidas com Carta de teste (0)');assert.match(host.textContent,/Nenhuma sugestão/);assert.equal(requests,0);
        host.empty();cache.set(key,[other]);
        await render();assert.equal(count(),'Parecidas com Carta de teste (1)');assert.equal(host.querySelectorAll('.miau-decks-similar-tile').length,1);assert.equal(requests,0);
        host.empty();cache.delete(key);
        const pending=render();assert.equal(count(),'Parecidas com Carta de teste (0)');assert.equal(requests,1);
        fake.selected=other;fake.selectionEpoch++;
        resolve({data:[other]});await pending;
        assert.equal(count(),'Parecidas com Carta de teste (0)');assert.equal(host.querySelectorAll('.miau-decks-similar-tile').length,0,'stale selection must not show results');
        assert.equal(requests,1);
    }finally{host.remove();}
}

function testProviderLinks(api){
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
}





async function testTxtAndMdfc(api){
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
}

async function testLooseAddPlan(api){
    const leader={name:'Leader',count:1,board:'Commander'},land={name:'Land',count:2,board:'Main',owned:2,note:'keep'},side={name:'Reserve',count:1,board:'Sideboard'},rows=[leader,land,side];
    const card=(name,id,type)=>({object:'card',id:'ab000000-0000-0000-0000-'+String(id).padStart(12,'0'),oracle_id:'cd000000-0000-0000-0000-'+String(id).padStart(12,'0'),name,type_line:type,oracle_text:'Draw a card.',color_identity:['R'],games:['paper'],legalities:{commander:'legal'},cmc:2,image_uris:{normal:'https://cards.scryfall.io/normal/front/test.png'}});
    const cached=[card('Leader',1,'Legendary Creature — Cat'),card('Land',2,'Basic Land'),card('Reserve',3,'Artifact')],cache=new Map(cached.map(c=>[c.name.toLowerCase(),c]));
    const raw=card('Incoming',4,'Instant'),candidate=api.looseCardSnapshot(raw);
    assert.equal(api.planSuggestionAddition(rows,cache,candidate).remove,null);
    const swap=api.planSuggestionAddition(rows,cache,candidate,null,true);
    assert.ok(swap.needsSwap);assert.equal(swap.choices.length,1);assert.strictEqual(swap.choices[0].row,land);
    assert.strictEqual(api.planSuggestionAddition(rows,cache,candidate,'Main|land',true).remove,land);
    assert.ok(api.planSuggestionAddition(rows,cache,candidate,'Commander|leader',true).error);
    assert.ok(api.planSuggestionAddition(rows,cache,candidate,'Sideboard|reserve',true).error);
    assert.ok(api.planSuggestionAddition(rows,cache,api.looseCardSnapshot({...raw,legalities:undefined})).error);
    assert.ok(api.planSuggestionAddition(rows,cache,api.looseCardSnapshot({...raw,color_identity:['U']})).error);
    assert.ok(api.planSuggestionAddition(rows,cache,cached[2]).error);
    const deck={name:'Active',cards:rows};let writes=0;
    const view=Object.create(api.MiauDecksView.prototype);
    Object.assign(view,{plugin:{getActiveDeck:()=>deck,persistDecks:async()=>{writes++;}},deck:rows,cache,resetSelection:()=>{},render:()=>{}});
    const confirmation=view.prepareSuggestionAddition(deck,candidate,'Main|land',true);
    assert.equal(confirmation.forceSwap,true);assert.equal(writes,0);assert.equal(rows[1].count,2);
    assert.equal(await view.saveSuggestionAddition(confirmation),true);assert.equal(writes,1);assert.equal(deck.cards.filter(r=>r.board!=='Sideboard').reduce((n,r)=>n+r.count,0),3);
    assert.equal(deck.cards.find(r=>r.name==='Land').count,1);assert.equal(deck.cards.find(r=>r.name==='Land').owned,1);assert.equal(deck.cards.find(r=>r.name==='Land').note,'keep');assert.equal(deck.cards.find(r=>r.name==='Incoming').count,1);assert.strictEqual(deck.cards.find(r=>r.name==='Reserve'),side);
    assert.equal(await view.saveSuggestionAddition(confirmation),false);assert.equal(writes,1);
}

async function testDirectRemoval(doc,api){
    const commander={name:'Commander',count:1,board:'Commander'},main={name:'Carta',count:3,board:'Main',owned:3,note:'não perder',functions:['draw'],preferredArt:{oracleId:'fixture'}},side={name:'Carta',count:2,board:'Sideboard',owned:2},rows=[commander,main,side];
    const one=api.directRemovalRows(rows,main,1);
    assert.equal(one[1].count,2);assert.equal(one[1].owned,2);assert.equal(one[1].note,main.note);assert.strictEqual(one[1].preferredArt,main.preferredArt);assert.strictEqual(one[2],side);
    assert.deepEqual(Array.from(api.directRemovalRows(rows,side,2)),[commander,main]);assert.equal(api.directRemovalRows(rows,commander,1),null);assert.equal(api.directRemovalRows(rows,main,2),null);assert.equal(api.directRemovalRows([...rows,{...main}],main,1),null);
    const trigger=doc.body.createEl('button',{text:'Remover teste'});let confirmations=[];
    try{
        let modal=new api.RemoveCardModal({},'Deck sintético',main,async amount=>{confirmations.push(amount);return true;},trigger);modal.open();
        const find=(root,label)=>Array.from(root.querySelectorAll('button')).find(b=>b.textContent===label);
        assert.match(modal.contentEl.textContent,/Deck sintético/);find(modal.contentEl,'Cancelar').onclick();assert.equal(confirmations.length,0);
        modal=new api.RemoveCardModal({},'Deck sintético',main,async amount=>{confirmations.push(amount);return true;},trigger);modal.open();
        const select=modal.contentEl.querySelector('select');for(const option of select.querySelectorAll('option')){if(option.getAttribute('value')==='3')option.setAttribute('selected','');else option.removeAttribute('selected');}assert.equal(select.value,'3');select.onchange();await find(modal.contentEl,'Confirmar remoção').onclick();assert.deepEqual(confirmations,[3]);
    }finally{trigger.remove();}
    const deck={name:'Deck sintético',cards:rows};let fail=false,writes=0,refresh=0;
    const view=Object.create(api.MiauDecksView.prototype);
    Object.assign(view,{plugin:{getActiveDeck:()=>deck,persistDecks:async()=>{writes++;if(fail)throw Error('disk');}},deck:rows,selectedRow:side,contentEl:{querySelector:()=>null},refreshListPresentation:()=>{refresh++;},resetSelection:()=>{},render:()=>{}});
    const fresh=row=>({deck,deckName:deck.name,rows:deck.cards,refs:[...deck.cards],snapshot:JSON.stringify(deck.cards),row,used:false});
    const stale=fresh(main);deck.name='Renamed';assert.equal(await view.saveDirectRemoval(stale,1),false);assert.equal(writes,0);deck.name='Deck sintético';
    fail=true;assert.equal(await view.saveDirectRemoval(fresh(main),1),false);assert.strictEqual(deck.cards,rows);assert.strictEqual(view.deck,rows);assert.strictEqual(view.selectedRow,side);
    fail=false;assert.equal(await view.saveDirectRemoval(fresh(main),1),true);assert.equal(deck.cards[1].count,2);assert.strictEqual(view.selectedRow,side);assert.equal(refresh,1);
    assert.ok(view.canUndoSuggestion(deck));assert.equal(await view.undoSuggestion(deck),true);assert.strictEqual(deck.cards,rows);assert.strictEqual(rows[2],side);
}

async function testBulkRemoval(doc,api){
    const a={name:'A',count:3,board:'Main',owned:3,note:'keep',functions:[],preferredArt:{printingId:'fixture'}},b={name:'B',count:2,board:'Main'},leader={name:'Leader',count:1,board:'Commander'},reserve={name:'A',count:4,board:'Sideboard'},rows=[a,b,leader,reserve];
    const original=JSON.stringify(rows),one=api.bulkRemovalRows(rows,[a,b],'one'),all=api.bulkRemovalRows(rows,[a,b],'all');
    assert.equal(one.removed,2);assert.equal(one.next[0].count,2);assert.equal(one.next[0].owned,2);assert.equal(one.next[0].note,'keep');assert.strictEqual(one.next[0].functions,a.functions);assert.strictEqual(one.next[0].preferredArt,a.preferredArt);assert.equal(one.next[1].count,1);
    assert.strictEqual(one.next[2],leader);assert.strictEqual(one.next[3],reserve);assert.equal(all.removed,5);assert.deepEqual(Array.from(all.next),[leader,reserve]);assert.equal(JSON.stringify(rows),original);
    for(const selected of [[],[a,a],[leader],[reserve],[{...a}],[a,reserve]])assert.equal(api.bulkRemovalRows(rows,selected,'all'),null);
    assert.equal(api.bulkRemovalRows([...rows,{...a}],[a],'one'),null);assert.equal(api.bulkRemovalRows(rows,[a],'invalid'),null);
    let modes=[];const modal=new api.BulkRemoveModal({},'Deck teste',[a,b],async mode=>{modes.push(mode);return true;});modal.open();
    assert.match(modal.contentEl.textContent,/Deck teste/);assert.match(modal.contentEl.textContent,/Remover 5 cópia/);assert.match(modal.contentEl.textContent,/Comandantes e Sideboard/);
    const select=modal.contentEl.querySelector('select');for(const option of select.querySelectorAll('option')){if(option.getAttribute('value')==='one')option.setAttribute('selected','');else option.removeAttribute('selected');}
    assert.equal(select.value,'one');select.onchange();assert.match(modal.contentEl.textContent,/Remover 2 cópia/);
    await Array.from(modal.contentEl.querySelectorAll('button')).find(x=>x.textContent==='Confirmar remoção em lote').onclick();assert.deepEqual(modes,['one']);
    const deck={name:'Deck teste',cards:rows},other={name:'Outro',cards:[]};let active=deck,attempts=0,fail=false;
    const view=Object.create(api.MiauDecksView.prototype),priorUndo={fixture:true};
    Object.assign(view,{plugin:{getActiveDeck:()=>active,persistDecks:async()=>{attempts++;if(fail)throw Error('disk');}},deck:rows,selectedRow:reserve,contentEl:{querySelector:()=>null},suggestionUndo:priorUndo,refreshListPresentation:()=>{},resetSelection:()=>{},render:()=>{}});
    assert.equal(view.beginBulkSelection(),true);view.bulkSelection.selected.add(a);view.bulkSelection.selected.add(b);
    const fresh=()=>{const selection=view.bulkSelection;return {deck,deckName:deck.name,rows,refs:selection.refs,snapshot:selection.snapshot,selection,selected:[...selection.selected],used:false};};
    const stale=fresh();active=other;assert.equal(await view.saveBulkRemoval(stale,'one'),false);assert.equal(attempts,0);active=deck;
    const changed=fresh();view.bulkSelection.selected.delete(a);assert.equal(await view.saveBulkRemoval(changed,'one'),false);assert.equal(attempts,0);view.bulkSelection.selected.add(a);
    const failed=fresh();fail=true;assert.equal(await view.saveBulkRemoval(failed,'all'),false);assert.strictEqual(deck.cards,rows);assert.strictEqual(view.deck,rows);assert.strictEqual(view.suggestionUndo,priorUndo);assert.equal(view.bulkSelection.selected.size,2);assert.equal(attempts,1);
    fail=false;const confirmed=fresh();assert.equal(await view.saveBulkRemoval(confirmed,'one'),true);assert.equal(attempts,2);assert.equal(view.bulkSelection,null);assert.equal(deck.cards[0].count,2);assert.strictEqual(deck.cards[3],reserve);assert.strictEqual(view.selectedRow,reserve);
    assert.equal(await view.saveBulkRemoval(confirmed,'one'),false);assert.equal(attempts,2);assert.ok(view.canUndoSuggestion(deck));
    assert.equal(await view.undoSuggestion(deck),true);assert.equal(attempts,3);assert.strictEqual(deck.cards,rows);assert.equal(JSON.stringify(rows),original);
}

async function testPilePresentation(plugin,view,doc,helpers){
    const rows=JSON.stringify(plugin.decks),quotes=JSON.stringify(plugin.priceQuotes),selected=view.selectedRow,requests=window.requests.length,detail=doc.querySelector('.miau-decks-detail');
    const button=label=>Array.from(doc.querySelectorAll('.miau-decks-list-presentation button')).find(x=>x.textContent===label);
    assert.equal(button('Grade').getAttribute('aria-pressed'),'true');
    const gridCount=doc.querySelectorAll('.miau-decks-card-grid>.miau-decks-card-tile').length;
    const categories=Array.from(doc.querySelectorAll('.miau-decks-section-title')).map(x=>x.textContent);
    button('Pilha').onclick();
    assert.equal(button('Pilha').getAttribute('aria-pressed'),'true');
    assert.equal(doc.querySelectorAll('.miau-decks-stack-card').length,gridCount);
    assert.deepEqual(Array.from(doc.querySelectorAll('.miau-decks-section-title')).map(x=>x.textContent).sort(),categories.sort());
    const sections=Array.from(doc.querySelectorAll('.miau-decks-section'));
    assert.equal(new Set(sections.map(section=>section.dataset.category)).size,sections.length);
    const regularSections=sections.filter(section=>section.dataset.category!=='Tokens');
    const tokenSections=sections.filter(section=>section.dataset.category==='Tokens');
    assert.equal(tokenSections.length,1,'read-only tokens are one independent section');
    assert.ok(regularSections.length>0);
    assert.ok(regularSections.every(section=>section.querySelectorAll('.miau-decks-card-pile').length===1));
    assert.equal(tokenSections[0].querySelectorAll('.miau-decks-card-pile').length,0);
    assert.equal(tokenSections[0].querySelectorAll('.miau-decks-token-grid').length,1);
    assert.equal(tokenSections[0].querySelectorAll('.miau-decks-card-tile').length,0);
    // A proven token relation renders a separate read-only tile and popup even
    // in pile mode. Restore all fixture metadata afterwards; no catalog calls.
    const producer=view.deck.find(r=>['Commander','Main'].includes(r.board||'Main')&&view.cache.has(r.name.toLowerCase()));
    assert.ok(producer);
    const producerKey=producer.name.toLowerCase(),beforeProducer=view.cache.get(producerKey),beforeTokenMetadata=view.tokenMetadata;
    const cacheKey='miau-decks-token-catalog-v1',beforeStored=mem.get(cacheKey);
    const tokenId='00000000-0000-0000-0000-000000000083';
    const tokenImage='https://cards.scryfall.io/small/front/a/b/'+tokenId+'.jpg';
    const fixtureProducer={...beforeProducer,id:'00000000-0000-0000-0000-000000000081',oracle_id:'00000000-0000-0000-0000-000000000082',
        all_parts:[{id:tokenId,component:'token',name:'Gato sintético',type_line:'Token Creature — Cat'}]};
    delete fixtureProducer.miauTokenParts;
    try{
        view.tokenMetadata={sources:new Map(beforeTokenMetadata.sources),cards:new Map(beforeTokenMetadata.cards)};
        view.cache.set(producerKey,fixtureProducer);
        view.tokenMetadata.cards.set(tokenId,{object:'card',id:tokenId,name:'Gato sintético',type_line:'Token Creature — Cat',oracle_text:'Ficha sintética.',image_uris:{small:tokenImage,normal:tokenImage},card_faces:[]});
        view.refreshListPresentation();
        const section=doc.querySelector('[data-category="Tokens"]');
        const tokenTile=section.querySelector('.miau-decks-token-tile');
        assert.ok(tokenTile);assert.equal(section.querySelectorAll('.miau-decks-token-tile').length,1);
        assert.match(tokenTile.textContent,/Gato sintético/);assert.ok(tokenTile.textContent.includes(producer.name));
        assert.equal(tokenTile.querySelector('img').getAttribute('src'),tokenImage);
        assert.equal(section.querySelectorAll('.miau-decks-card-pile,.miau-decks-card-tile,.miau-decks-bulk-mark').length,0);
        assert.equal(doc.querySelectorAll('.miau-decks-stack-card').length,gridCount);
        tokenTile.onclick();
        const modal=view.tokenModal;
        assert.ok(modal);assert.equal(modal.contentEl.querySelector('h2').textContent,'Gato sintético');
        assert.ok(modal.contentEl.textContent.includes(producer.name));
        assert.equal(modal.contentEl.querySelectorAll('.miau-decks-actions,.miau-decks-prices').length,0);
        modal.close();
        assert.equal(view.tokenModal,null);
        assert.equal(JSON.stringify(plugin.decks),rows);assert.equal(JSON.stringify(plugin.priceQuotes),quotes);
        assert.equal(window.requests.length,requests);
    }finally{
        if(view.tokenModal)view.tokenModal.close();
        view.cache.set(producerKey,beforeProducer);view.tokenMetadata=beforeTokenMetadata;
        if(beforeStored===undefined)mem.delete(cacheKey);else mem.set(cacheKey,beforeStored);
        view.refreshListPresentation();
    }
    assert.ok(Array.from(doc.querySelectorAll('.miau-decks-card-pile')).some(stack=>stack.children.length>8),'single pile even for a large category');
    assert.ok(doc.querySelector('.miau-decks-stack-title').textContent);
    assert.match(doc.querySelector('.miau-decks-stack-meta').textContent,/Tenho/);
    const realArt=[...doc.querySelectorAll('.miau-decks-stack-card')].find(tile=>tile.querySelector('img').getAttribute('src'));
    // Most mock images are rejected data URLs; reserve the card geometry and
    // expose a legible fallback without an artificial overlay on valid art.
    const noArt=[...doc.querySelectorAll('.miau-decks-stack-card')].find(tile=>!tile.querySelector('img').getAttribute('src'));
    assert.ok(noArt?.classList.contains('is-art-missing'));assert.ok(noArt.querySelector('img').hidden);
    const fixture=noArt.querySelector('img'),url='https://cards.scryfall.io/normal/front/pile-fixture.png';
    const description=noArt.getAttribute('aria-description');assert.match(description,/Tenho/);
    view.setPileArtwork(noArt,fixture,url);assert.equal(fixture.getAttribute('src'),url);assert.equal(fixture.hidden,false);assert.equal(noArt.classList.contains('is-art-missing'),false);
    fixture.onerror();assert.ok(fixture.hidden);assert.ok(noArt.classList.contains('is-art-missing'));
    view.setPileArtwork(noArt,fixture,url);assert.ok(fixture.hidden,'same failed image does not retry on repaint');
    view.setPileArtwork(noArt,fixture,'');assert.equal(fixture.getAttribute('src'),null);
    if(realArt)assert.equal(realArt.querySelector('img').hidden,false);
    const css=fs.readFileSync(path.resolve(__dirname,'../styles.css'),'utf8');
    assert.match(css,/\.miau-decks-stack-heading\{display:none;\}/);
    assert.match(css,/aspect-ratio:63\/88/);assert.match(css,/margin-top:calc\(var\(--miau-pile-step,27px\) - 139\.68254%\)/);
    assert.match(css,/flex-direction:row;flex-wrap:nowrap/);assert.match(css,/--miau-pile-step:27px/);
    assert.match(css,/container-type:inline-size/);assert.match(css,/100cqi/);
    assert.equal(Number(doc.querySelector('.miau-decks-list').style.getPropertyValue('--miau-pile-columns')),sections.length);
    assert.match(css,/\.miau-decks-stack-card\.is-art-missing>\.miau-decks-stack-heading/);
    assert.strictEqual(doc.querySelector('.miau-decks-detail'),detail,'presentation must not rebuild details or query similar cards');
    const density=doc.querySelector('.miau-decks-pile-density');for(const option of density.querySelectorAll('option')){if(option.getAttribute('value')==='wide')option.setAttribute('selected','');else option.removeAttribute('selected');}assert.equal(density.value,'wide');density.onchange();
    assert.equal(doc.querySelector('.miau-decks-list').dataset.pileDensity,'wide');
    assert.equal(helpers.readListPresentation(window.localStorage).mode,'pile');
    assert.equal(helpers.readListPresentation(window.localStorage).density,'wide');
    const tile=doc.querySelector('.miau-decks-stack-card'),name=tile.querySelector('.miau-decks-stack-title').textContent;
    const row=view.deck.find(r=>r.name===name),card=view.cache.get(name.toLowerCase());assert.ok(row&&card);
    const originalArt=card.image_uris,originalCache=new Map(view.similarCache),similarKey=card.oracle_id+'|'+(view.commanderColors()?.join('')||'card')+'|'+plugin.settings.maxSimilar;
    card.image_uris={normal:url,small:url,large:url};view.similarCache.set(similarKey,[]);
    try{
        const list=doc.querySelector('.miau-decks-list');list.scrollTop=27;await tile.onclick();
        assert.strictEqual(view.selectedRow,row,'pile selects the full detail just like grid');
        assert.equal(detail.querySelector('.miau-decks-name').textContent,name);
        assert.ok(detail.querySelector('.miau-decks-actions'));assert.ok(detail.querySelector('.miau-decks-price'));
        assert.equal(doc.querySelector('.miau-decks-zoom-modal'),null);assert.equal(list.scrollTop,27);
        assert.ok(tile.classList.contains('is-selected'));
        detail.querySelector('.miau-decks-zoom-card').onclick();
        const zoom=doc.querySelector('.miau-decks-zoom-modal');assert.ok(zoom);assert.equal(zoom.querySelector('h2').textContent,name);
        Array.from(zoom.querySelectorAll('button')).find(x=>x.textContent==='Fechar visualização').onclick();
        assert.strictEqual(view.selectedRow,row);
        assert.equal(JSON.stringify(plugin.decks),rows);assert.equal(JSON.stringify(plugin.priceQuotes),quotes);assert.equal(window.requests.length,requests);
    }finally{card.image_uris=originalArt;view.similarCache=originalCache;}
    button('Grade').onclick();
    assert.equal(doc.querySelectorAll('.miau-decks-card-grid>.miau-decks-card-tile').length,gridCount);
    assert.strictEqual(doc.querySelector('.miau-decks-detail'),detail);
    assert.equal(window.requests.length,requests);
}

async function testSwapZoom(doc,helpers){
    const leader={name:'Líder sintético',count:1,board:'Commander'},out={name:'Terreno sintético',count:99,board:'Main',owned:2};
    const rows=[leader,out],make=(row,id,type)=>({object:'card',id:'fixture-'+id,oracle_id:'oracle-'+id,name:row.name,type_line:type,color_identity:['R'],legalities:{commander:'legal'},games:['paper'],oracle_text:'Draw a card.',image_uris:{small:'https://cards.scryfall.io/small/front/'+id+'.png',normal:'https://cards.scryfall.io/normal/front/'+id+'.png',large:'https://cards.scryfall.io/large/front/'+id+'.png'}});
    const cache=new Map([[leader.name.toLowerCase(),make(leader,1,'Legendary Creature — Cat')],[out.name.toLowerCase(),make(out,2,'Basic Land')]]),card=make({name:'Nova carta'},3,'Instant');
    const snapshot=JSON.stringify(rows);let prepared=0,saved=0;
    const data={rows,cache,prepareAddition:()=>{prepared++;throw Error('preview must not prepare');},saveAddition:async()=>{saved++;return false;}};
    const modal=new helpers.DeckAnalysisModal({},()=>({}),()=>null,async()=>{},()=>data);
    modal.additionState={rows,snapshot,card,query:'',page:0,removeKey:null,confirmation:null};
    const detail=doc.body.createDiv();
    modal.renderSuggestionAddition(detail,card);
    const find=(root,label)=>Array.from(root.querySelectorAll('button')).find(b=>b.textContent===label);
    try{
        const clicked=detail.querySelector('.miau-decks-swap-preview');assert.ok(clicked);
        clicked.onclick();let zoom=doc.querySelector('.miau-decks-zoom-modal');assert.ok(zoom);
        assert.equal(zoom.querySelector('img').getAttribute('src'),cache.get(out.name.toLowerCase()).image_uris.large);
        assert.equal(new URL(zoom.querySelector('.miau-decks-liga-card-link').getAttribute('href')).searchParams.get('card'),out.name);
        assert.equal(modal.additionState.removeKey,null);assert.equal(JSON.stringify(rows),snapshot);
        find(zoom,'Fechar visualização').onclick();assert.equal(doc.querySelector('.miau-decks-zoom-modal'),null);
        detail.querySelector('.miau-decks-suggestion-swap-choice').onclick();
        const selected=modal.additionState.removeKey;assert.ok(selected);
        detail.querySelector('.miau-decks-swap-preview').onclick();zoom=doc.querySelector('.miau-decks-zoom-modal');find(zoom,'Fechar visualização').onclick();
        assert.equal(modal.additionState.removeKey,selected);
        assert.equal(detail.querySelector('.miau-decks-suggestion-swap-choice').getAttribute('aria-pressed'),'true');
        assert.equal(JSON.stringify(rows),snapshot);assert.equal(prepared,0);assert.equal(saved,0);
        assert.equal(find(detail,'Revisar troca').disabled,false);
    }finally{detail.remove();}
}

async function testArtGrid(plugin,view,doc){
    assert.strictEqual(view.deck,plugin.getActiveDeck().cards,'active fixture synchronized before art picker');assert.ok(view.deck.length,'nonempty art fixture');const row=view.deck[0],oldSelected=view.selected,oldRow=view.selectedRow,oldComparison=view.comparison,oldPage=view.printPage;
    const card={object:'card',id:'ab000000-0000-0000-0000-000000000001',oracle_id:'cd000000-0000-0000-0000-000000000001',name:row.name,type_line:'Creature',image_uris:{normal:'https://cards.scryfall.io/normal/front/original.png',small:'https://cards.scryfall.io/small/front/original.png',large:'https://cards.scryfall.io/large/front/original.png'}};
    const pref={oracleId:card.oracle_id,printingId:'ab000000-0000-0000-0000-000000000002',edition:'Arte sintética',collector:'42',images:[{name:row.name,normal:'https://cards.scryfall.io/normal/front/alternate.png',small:'https://cards.scryfall.io/small/front/alternate.png',large:'https://cards.scryfall.io/large/front/alternate.png'}]};
    const snapshot=JSON.stringify(plugin.decks),quotes=JSON.stringify(plugin.priceQuotes),requests=window.requests.length;let loads=0;
    const trigger=doc.body.createEl('button',{text:'Abrir artes de teste'});
    view.selected=card;view.selectedRow=row;view.comparison=null;
    view.printPage=async (id,page)=>{assert.equal(id,card.oracle_id);assert.equal(page,1);loads++;return {cards:[pref],more:false};};
    const open=async()=>{view.openArtPicker(doc.body,doc.body,trigger,card,row);await tick();return view.artPicker.contentEl;};
    const find=(root,label)=>Array.from(root.querySelectorAll('button')).find(b=>b.textContent===label);
    try{
        let grid=await open();assert.equal(grid.querySelectorAll('.miau-decks-art-tile').length,2);
        const tile=grid.querySelector('.miau-decks-art-tile[data-printing-id="'+pref.printingId+'"]');assert.ok(tile);
        assert.equal(tile.querySelector('img').getAttribute('loading'),'lazy');assert.equal(tile.querySelector('img').getAttribute('src'),pref.images[0].small);
        tile.onclick();let compare=doc.querySelector('.miau-decks-art-compare-shell');assert.ok(compare);
        assert.equal(compare.querySelectorAll('.miau-decks-art-preview img').length,2);
        assert.equal(compare.querySelectorAll('.miau-decks-art-preview img')[0].getAttribute('src'),card.image_uris.large);
        assert.equal(compare.querySelectorAll('.miau-decks-art-preview img')[1].getAttribute('src'),pref.images[0].large);
        assert.equal(JSON.stringify(plugin.decks),snapshot);
        find(compare,'Cancelar').onclick();assert.equal(doc.querySelector('.miau-decks-art-compare-shell'),null);
        assert.ok(view.artPicker);assert.equal(JSON.stringify(plugin.decks),snapshot);
        grid.querySelector('.miau-decks-art-tile[data-printing-id="'+pref.printingId+'"]').onclick();compare=doc.querySelector('.miau-decks-art-compare-shell');
        await find(compare,'Usar esta arte').onclick();
        assert.equal(row.preferredArt.printingId,pref.printingId);assert.equal(view.artPicker,null);
        grid=await open();assert.equal(grid.querySelector('.miau-decks-art-tile[aria-pressed=true]').dataset.printingId,pref.printingId);
        await find(grid,'Voltar à arte original').onclick();
        assert.equal(JSON.stringify(plugin.decks),snapshot);assert.equal(JSON.stringify(plugin.priceQuotes),quotes);assert.equal(window.requests.length,requests);assert.equal(loads,2);
    }finally{view.closeArtPicker();view.printPage=oldPage;view.selected=oldSelected;view.selectedRow=oldRow;view.comparison=oldComparison;trigger.remove();view.renderComparison(view.contentEl.querySelector('.miau-decks-comparison-host'));}
}

async function testLooseCards(plugin,view,doc){
    const snapshot=JSON.stringify(plugin.decks),active=plugin.activeDeckId,selected=view.selected,selectedRow=view.selectedRow,selectedName=view.selectedName,comparison=view.comparison,selectionEpoch=view.selectionEpoch,collectionFilter=view.collectionFilter,decksBefore=plugin.decks,rowsBefore=view.deck,quotes=JSON.stringify(plugin.priceQuotes);
    const oldScry=view.scry,calls=[],printCalls=[],printCacheBefore=new Map(view.printCache);
    const card={object:'card',id:'ab000000-0000-0000-0000-000000000001',oracle_id:'cd000000-0000-0000-0000-000000000001',name:'Carta avulsa de teste',type_line:'Instant',oracle_text:'Draw a card.',set:'abc',collector_number:'1',image_uris:{normal:'https://cards.scryfall.io/normal/front/test.png'}};
    const second={...card,id:'ab000000-0000-0000-0000-000000000002',oracle_id:'cd000000-0000-0000-0000-000000000002',name:'Outra carta avulsa de teste'};
    let release,releasePrint;
    const printing={...card,id:'ab000000-0000-0000-0000-000000000099',set_name:'Edição avulsa',collector_number:'99',image_uris:{normal:'https://cards.scryfall.io/normal/front/loose-alt.png'}};
    view.scry=async args=>{const url=new URL(args.url);if(url.searchParams.get('unique')==='prints'){printCalls.push(url);if(url.searchParams.get('q')==='oracleid:'+second.oracle_id)return new Promise(resolve=>{releasePrint=resolve;});return {data:[printing,{...printing,id:'ab000000-0000-0000-0000-000000000098',oracle_id:second.oracle_id}],has_more:false};}calls.push(url);if(url.searchParams.get('q').includes('Lenta'))return new Promise(resolve=>{release=resolve;});return {object:'list',data:[card,second,{...card,id:'invalid'}],has_more:false};};
    const open=()=>[...doc.querySelectorAll('.miau-decks-toolbar button')].find(b=>b.textContent==='Procurar cartas avulsas').onclick();
    try{
        open();const modal=view.looseSearchModal;assert.ok(modal);assert.equal(calls.length,0);
        modal.input.value='Carta avulsa';await modal.searchButton.onclick();
        assert.equal(calls.length,1);assert.equal(calls[0].origin,'https://api.scryfall.com');assert.equal(calls[0].pathname,'/cards/search');assert.equal(calls[0].searchParams.get('q'),'name:"Carta avulsa"');assert.equal(calls[0].searchParams.get('unique'),'cards');
        assert.equal(modal.results.querySelectorAll('button').length,2);assert.equal(modal.detail.querySelectorAll('.miau-decks-price').length,0);
        modal.results.querySelector('button').onclick();assert.equal(modal.detail.querySelector('h2').textContent,card.name);assert.equal(modal.detail.querySelectorAll('.miau-decks-price').length,2);assert.equal(modal.detail.querySelectorAll('.miau-decks-actions').length,0);
        assert.equal(printCalls.length,0,'no print lookup before explicit action');
        const chooseButton=(root,label)=>Array.from(root.querySelectorAll('button')).find(button=>button.textContent===label);
        const artTrigger=modal.detail.querySelector('.miau-decks-art-trigger');assert.ok(artTrigger);artTrigger.onclick();await tick();
        const picker=view.artPicker;assert.ok(picker);assert.equal(picker.previewOwner,modal);assert.equal(printCalls.length,1);assert.equal(printCalls[0].searchParams.get('q'),'oracleid:'+card.oracle_id);
        assert.equal(picker.contentEl.querySelectorAll('.miau-decks-art-tile').length,2);
        assert.equal(chooseButton(picker.contentEl,'Voltar à arte original'),undefined);
        picker.contentEl.querySelector('.miau-decks-art-tile[data-printing-id="'+printing.id+'"]').onclick();
        const compare=doc.querySelector('.miau-decks-art-compare-shell');assert.ok(compare);assert.match(compare.textContent,/Arte original/);assert.equal(compare.querySelectorAll('.miau-decks-art-preview img').length,2);
        assert.equal(chooseButton(compare,'Usar esta arte'),undefined);assert.equal(chooseButton(compare,'Voltar à arte original'),undefined);
        chooseButton(compare,'Voltar às artes').onclick();assert.equal(doc.querySelector('.miau-decks-art-compare-shell'),null);assert.strictEqual(view.artPicker,picker);
        chooseButton(picker.contentEl,'Fechar artes').onclick();assert.equal(view.artPicker,null);assert.strictEqual(modal.detail.querySelector('.miau-decks-art-trigger'),artTrigger);
        const zoomTrigger=modal.detail.querySelector('.miau-decks-zoom-card');zoomTrigger.onclick();const zoom=doc.querySelector('.miau-decks-zoom-modal'),actions=zoom.querySelector('.miau-decks-zoom-links');
        assert.ok(actions.querySelector('button[aria-label="Copiar imagem de '+card.name+'"]'));assert.ok(actions.querySelector('.miau-decks-liga-card-link'));assert.strictEqual(actions.lastElementChild,actions.querySelector('.miau-decks-liga-card-link'));
        assert.ok(chooseButton(actions,'Fechar visualização'));assert.ok(chooseButton(actions,'Outras artes'));assert.equal(printCalls.length,1);
        chooseButton(actions,'Outras artes').onclick();await tick();assert.equal(printCalls.length,1,'same validated prints cache in zoom');
        assert.equal(view.artPicker.contentEl.querySelectorAll('.miau-decks-art-tile').length,2);chooseButton(view.artPicker.contentEl,'Fechar artes').onclick();
        assert.strictEqual(doc.querySelector('.miau-decks-zoom-modal'),zoom);chooseButton(actions,'Fechar visualização').onclick();
        assert.equal(JSON.stringify(plugin.decks),snapshot);assert.equal(JSON.stringify(plugin.priceQuotes),quotes);assert.strictEqual(view.selected,selected);assert.strictEqual(view.selectedRow,selectedRow);
        modal.results.querySelectorAll('button')[1].onclick();modal.detail.querySelector('.miau-decks-art-trigger').onclick();
        await tick();assert.equal(printCalls.length,2);assert.ok(view.artPicker);
        modal.input.oninput();assert.equal(view.artPicker,null);releasePrint({data:[printing],has_more:false});await tick();
        assert.equal(doc.querySelector('.miau-decks-art-shell'),null,'stale response cannot reopen');
        modal.input.value='Carta avulsa';await modal.searchButton.onclick();assert.equal(calls.length,1,'search results preserved in cache');
        modal.results.querySelector('button').onclick();
        assert.equal(JSON.stringify(plugin.decks),snapshot);assert.equal(plugin.activeDeckId,active);assert.strictEqual(view.selected,selected);assert.strictEqual(view.selectedRow,selectedRow);assert.equal(JSON.stringify(plugin.priceQuotes),quotes);
        await modal.searchButton.onclick();assert.equal(calls.length,1,'same query cached');
        modal.input.value='a" OR t:land';modal.input.oninput();await modal.searchButton.onclick();assert.equal(calls.length,1,'no advanced syntax');
        modal.input.value='Lenta';modal.input.oninput();const pending=modal.searchButton.onclick();
        modal.input.value='Nova';modal.input.oninput();await modal.searchButton.onclick();assert.equal(calls.length,2,'different concurrent query blocked');
        release({object:'list',data:[card],has_more:false});await pending;assert.equal(modal.results.querySelectorAll('button').length,0,'stale response ignored');
        await modal.searchButton.onclick();assert.equal(calls.length,3);assert.equal(modal.results.querySelectorAll('button').length,2);
        modal.input.value='Lenta ao fechar';modal.input.oninput();const closing=modal.searchButton.onclick();
        modal.close();assert.equal(view.looseSearchModal,null);release({object:'list',data:[second],has_more:false});await closing;
        assert.equal(modal.contentEl.childElementCount,0,'closed modal stays empty after response');
        assert.equal(JSON.stringify(plugin.decks),snapshot);assert.equal(plugin.activeDeckId,active);assert.strictEqual(view.selected,selected);assert.strictEqual(view.selectedRow,selectedRow);
        plugin.decks=[];plugin.activeDeckId=null;view.deck=[];view.resetSelection();view.render();open();assert.ok(view.looseSearchModal);view.looseSearchModal.close();assert.equal(plugin.decks.length,0);assert.equal(plugin.activeDeckId,null);
    }finally{plugin.decks=decksBefore;plugin.activeDeckId=active;view.deck=rowsBefore;view.selected=selected;view.selectedRow=selectedRow;view.selectedName=selectedName;view.comparison=comparison;view.selectionEpoch=selectionEpoch;view.collectionFilter=collectionFilter;view.closeArtPicker();view.scry=oldScry;view.printCache=printCacheBefore;view.render();}
}

(async()=>{const png=new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVQYV2NgYAAAAAMAASsJTYQAAAAASUVORK5CYII=','base64')],{type:'image/png'});const selected='https://cards.scryfall.io/large/front/a/b/selected.jpg';let calls=0;class Item{constructor(entries){this.entries=entries;}}const copyOptions={ClipboardItemType:Item,clipboard:{write:async items=>{calls++;assert.deepEqual(Object.keys(items[0].entries),['image/png']);assert.equal(await items[0].entries['image/png'],png);}},loadPng:async url=>{assert.equal(url,selected);return png;}};await window.helpers.copyArtwork(selected,null,copyOptions);assert.equal(calls,1);await assert.rejects(window.helpers.copyArtwork('https://other.example/image.jpg',null,copyOptions));assert.equal(calls,1);await assert.rejects(window.helpers.copyArtwork(selected,null,{...copyOptions,clipboard:{write:async()=>{throw Error('denied');}}}));await assert.rejects(window.helpers.copyArtwork(selected,null,{...copyOptions,loadPng:async()=>new Blob(['wrong'],{type:'text/plain'})}));let plugin=new window.exports.default();await plugin.onload();const view=plugin.viewFactory();await view.onOpen();const doc=window.document;assert.equal(doc.querySelectorAll('.miau-decks-card-tile').length,95);assert.equal(doc.querySelectorAll('.miau-decks-view .miau-decks-app .miau-decks-card-grid>button.miau-decks-card-tile').length,95);assert.equal(doc.querySelectorAll('.miau-decks-view .miau-decks-app .miau-decks-card-grid>button.miau-decks-card-tile>img.miau-decks-grid-art').length,95);assert.equal(doc.querySelectorAll('.miau-decks-card-grid .miau-decks-grid-art[hidden]:not([src])').length,95,'invalid fixture art must remain hidden, with no broken src');assert.equal(doc.querySelectorAll('.miau-decks-card-grid .miau-decks-fallback-name').length,95,'fallback title shown for missing art');assert.match(fs.readFileSync(path.resolve(__dirname,'../styles.css'),'utf8'),/\.miau-decks-card-grid>button\.miau-decks-card-tile>img\.miau-decks-grid-art\[hidden\]\{display:none;\}/);assert.equal(plugin.settings.openInNewWindow,true);const stats=window.helpers.deckStats(view.deck,view.cache);assert.equal(stats.total,97);assert.equal(stats.land,30);assert.equal(stats.manaCount,67);assert.equal(stats.curve[3].total,67);assert.equal(stats.colors.R,67);assert.equal(stats.colors.L,30);const role=window.helpers.autoRoles;for(const [oracle_text,expected] of [["Shadow (This creature can block or be blocked by only creatures with shadow.)",["evasion"]],["Flying, vigilance",["evasion"]],["When this creature enters, tap target creature. It doesn't untap during its controller's untap step.",["combat_control"]],["{B}: Regenerate Sample Name.",["protect"]],["Whenever a creature enters, this creature deals damage equal to that creature's power to any target.",["burn","removal"]],["Each player sacrifices a creature or planeswalker.",["removal"]],["If a card would be put into an opponent's graveyard from anywhere, instead exile it.",["gravehate"]],["Choose an exiled card an opponent owns. You may play it this turn without paying its mana cost.",["opponent_access"]],["If an ability triggers, that ability triggers an additional time.",["copy"]],["Copy target spell.",["copy"]],["You win the game.",["win"]],["{B}: This creature gets +1/+1 until end of turn.",["pump"]],["Put a +1/+1 counter on target creature.",["pump"]],["Surveil 2.",["selection"]],["Scry 1, then draw a card.",["selection","draw"]],["Whenever you scry 1, draw a card.",["draw"]],["Destroy target creature with flying.",["removal"]],["This creature can't attack.",[]],["You may play that card.",[]],["You can't win the game.",[]],["If you would win the game, draw a card instead.",["draw"]],["Each player can't cast more than one spell each turn.",[]],["Counter target spell. Draw a card.",["draw","counter"]],["Exalted (Whenever a creature you control attacks alone, that creature gets +1/+1 until end of turn.)",["pump"]],["Prowess",["pump"]],["Flying, prowess",["evasion","pump"]],["Creatures with prowess cannot block.",[]],["When a creature enters, it deals 3 damage to target creature.",["removal"]],["This deals 3 damage to any target.",["burn","removal"]],["Whenever this creature deals 3 damage to any target, draw a card.",["draw"]],["Prevent damage whenever this creature deals 3 damage to any target.",[]],["This deals 4 damage to each opponent.",["burn"]],["This deals 13 damage to each creature.",["wipe"]],["Look at the top three cards of your library. You may put one of them into your hand.",["selection"]],["Look at the top three cards of your library.",[]],["If you reveal a card, you win the game.",["win"]]])assert.deepEqual(Array.from(role({type_line:'Creature',oracle_text})).sort(),expected.sort(),oracle_text);const evader={type_line:'Creature',oracle_text:'Shadow'};assert.equal(window.helpers.moveRole({name:'E',count:1},evader,'evasion','draw'),null);assert.equal(window.helpers.moveRole({name:'E',count:1},evader,'other','evasion'),null);const autoStats=window.helpers.roleStats([{name:'E',count:1},{name:'M',count:1,functions:[]}],new Map([['e',evader],['m',evader]]));assert.equal(autoStats.groups.evasion.count,1);assert.equal(autoStats.groups.other.count,1);assert.equal(autoStats.manual,1);assert.deepEqual(Array.from(role({type_line:'Artifact',oracle_text:'{T}: Add {C}{C}.'})),['ramp']);assert.deepEqual(Array.from(role({type_line:'Instant',oracle_text:'Counter target spell. Draw a card.'})).sort(),['counter','draw']);assert.ok(role({type_line:'Sorcery',oracle_text:'Destroy all creatures.'}).includes('wipe'));assert.deepEqual(Array.from(role({type_line:'Sorcery',oracle_text:'This spell costs {1} less to cast for each creature on the battlefield. Blasphemous Act deals 13 damage to each creature.'})),['wipe']);assert.deepEqual(Array.from(role({type_line:'Creature',oracle_text:'Instant and sorcery spells you cast cost {1} less to cast.'})),['cost']);assert.deepEqual(Array.from(window.helpers.moveRole({functions:['draw','protect']},{type_line:'Creature'},'draw','wipe')).sort(),['protect','wipe']);assert.equal(window.helpers.moveRole({functions:['draw']},{type_line:'Land'},'draw','wipe'),null);assert.ok(!role({type_line:'Creature',oracle_text:'Put a +1/+1 counter on target creature.'}).includes('counter'));assert.ok(!role({type_line:'Basic Land',oracle_text:'{T}: Add {U}.'}).includes('ramp'));assert.ok(role({type_line:'Sorcery',oracle_text:'Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.'}).includes('ramp'));const roles=window.helpers.roleStats([{name:'X',count:2,board:'Main',functions:['counter','draw','bad']},{name:'Y',count:3,board:'Main',functions:[]},{name:'Z',count:5,board:'Sideboard',functions:['ramp']}],new Map());assert.equal(roles.groups.counter.count,2);assert.equal(roles.groups.draw.count,2);assert.equal(roles.groups.other.count,3);assert.equal(roles.groups.ramp.count,0);assert.equal(roles.manual,5);const frac=window.helpers.deckStats([{name:'A',count:1,board:'Main'},{name:'B',count:1,board:'Main'}],new Map([['a',{type_line:'Creature',cmc:2}],[ 'b',{type_line:'Creature',cmc:3.5}]]));assert.equal(frac.manaAvg,2.75);const nRequests=window.requests.length;Array.from(doc.querySelectorAll('button')).find(b=>b.textContent.includes('Análise do deck')).onclick();assert.equal(doc.querySelectorAll('.modal.miau-decks-analysis-shell').length,1);assert.equal(doc.querySelectorAll('.miau-decks-mana-col').length,8);assert.equal(doc.querySelectorAll('.miau-decks-analysis-panels > .miau-decks-analysis-panel').length,2);assert.match(doc.querySelector('.miau-decks-analysis-summary').textContent,/3,00/);assert.match(doc.querySelector('.miau-decks-mana-chart').getAttribute('aria-label'),/3: 67 cartas/);Array.from(doc.querySelectorAll('button')).find(b=>b.textContent==='Detalhar por cor').onclick();assert.ok(doc.querySelector('.miau-decks-mana-segment[data-color=R]'));Array.from(doc.querySelectorAll('button')).find(b=>b.textContent==='Funções').onclick();assert.equal(doc.querySelectorAll('.miau-decks-role-bar-button').length,26);assert.equal(doc.querySelectorAll('.miau-decks-analysis .miau-decks-role-bar-grid button.miau-decks-role-bar-button').length,26);assert.ok(doc.querySelector('.miau-decks-role-bar-button[aria-label^=Ramp]'));assert.ok(doc.querySelector('.miau-decks-role-detail'));const drawBtn=Array.from(doc.querySelectorAll('.miau-decks-role-bar-button')).find(b=>b.textContent.includes('Compra de cartas'));drawBtn.onclick();assert.match(doc.querySelector('.miau-decks-role-detail h3').textContent,/Compra de cartas/);assert.equal(doc.querySelectorAll('.miau-decks-role-list li').length,12);assert.ok(doc.querySelector('.miau-decks-analysis .miau-decks-role-list button.miau-decks-role-edit'));Array.from(doc.querySelectorAll('.miau-decks-role-pagination button')).find(b=>b.textContent==='Próxima').onclick();assert.match(doc.querySelector('.miau-decks-role-pagination').textContent,/Página 2/);const autoLi=doc.querySelector('.miau-decks-role-list li');const dragName=autoLi.textContent.match(/Carta \d+/)[0];const movedRow=view.deck.find(r=>r.name===dragName);assert.ok(movedRow);assert.ok(role(view.cache.get(dragName.toLowerCase())).includes('evasion'),'fixture has automatic-only Flying');assert.notEqual(autoLi.getAttribute('draggable'),'true');assert.notEqual(typeof autoLi.ondragstart,'function');movedRow.functions=['draw','protect'];Array.from(doc.querySelectorAll('.miau-decks-role-bar-button')).find(b=>b.textContent.includes('Compra de cartas')).onclick();Array.from(doc.querySelectorAll('.miau-decks-role-pagination button')).find(b=>b.textContent==='Próxima').onclick();const dragLi=Array.from(doc.querySelectorAll('.miau-decks-role-list li')).find(li=>li.textContent.match(/Carta \d+/)?.[0]===dragName);assert.ok(dragLi);assert.equal(dragLi.getAttribute('draggable'),'true');assert.equal(typeof dragLi.ondragstart,'function');const drop=Array.from(doc.querySelectorAll('.miau-decks-role-bar-button')).find(b=>b.textContent.includes('Limpeza de mesa'));const fakeDrag={dataTransfer:{setData(){},effectAllowed:'',dropEffect:''},preventDefault(){}};dragLi.ondragstart(fakeDrag);drop.ondragover(fakeDrag);assert.ok(drop.classList.contains('miau-decks-role-drop'));await drop.ondrop(fakeDrag);assert.deepEqual(window.saved.decks[0].cards.find(r=>r.name===dragName).functions.sort(),['protect','wipe']);assert.match(doc.querySelector('.miau-decks-role-detail h3').textContent,/Limpeza de mesa/);assert.match(doc.querySelector('.miau-decks-role-list').textContent,new RegExp(dragName));Array.from(doc.querySelectorAll('.miau-decks-analysis-tabs button')).find(b=>b.textContent==='Regras').onclick();assert.equal(doc.querySelectorAll('.miau-decks-rule-guide .miau-decks-analysis-panel').length,10);assert.match(doc.querySelector('.miau-decks-rule-guide').textContent,/Blasphemous Act/);Array.from(doc.querySelectorAll('.miau-decks-role-pagination button')).find(b=>b.textContent==='Próxima').onclick();assert.match(doc.querySelector('.miau-decks-rule-guide').textContent,/Desconto só na própria carta não conta/);assert.equal(window.requests.length,nRequests);doc.querySelector('.modal').remove();const splitter=doc.querySelector('.miau-decks-splitter');assert.equal(splitter.getAttribute('aria-valuenow'),'52');splitter.onkeydown({key:'ArrowLeft',preventDefault(){}});await tick();assert.equal(splitter.getAttribute('aria-valuenow'),'49');assert.equal(window.saved.settings.splitRatio,49);const main=doc.querySelector('.miau-decks-main');main.getBoundingClientRect=()=>({left:0,width:1000});splitter.onpointerdown({button:0,pointerId:1,preventDefault(){}});splitter.onpointermove({pointerId:1,clientX:350});splitter.onpointerup({pointerId:1});await tick();assert.equal(window.saved.settings.splitRatio,35);splitter.ondblclick();await tick();assert.equal(window.saved.settings.splitRatio,52);assert.equal(window.requests.length,2);let list=doc.querySelector('.miau-decks-list');list.scrollTop=950;let tiles=doc.querySelectorAll('.miau-decks-card-tile');const tile=Array.from(tiles).find(t=>t.getAttribute('aria-label')==='Carta 60');const validArt=view.cache.get('carta 60');assert.ok(validArt);validArt.image_uris={small:'https://cards.scryfall.io/small/front/a/b/mock.jpg',normal:'https://cards.scryfall.io/normal/front/a/b/mock.jpg'};await tile.onclick();assert.strictEqual(doc.querySelector('.miau-decks-list'),list,'same list node after card selection');assert.equal(list.scrollTop,950);assert.equal(doc.querySelector('.miau-decks-name').textContent,'Carta 60');await tick();assert.equal(doc.querySelectorAll('.miau-decks-similar-grid button').length,6);assert.equal(doc.querySelector('.miau-decks-similar h3').textContent,'Parecidas com Carta 60 (6)');assert.equal(doc.querySelectorAll('.miau-decks-similar-grid .miau-decks-suggestion-tags').length,6);assert.match(doc.querySelector('.miau-decks-similar-grid .miau-decks-suggestion-tags').textContent,/Compra de cartas/);const similarGrid=doc.querySelector('.miau-decks-similar-grid');assert.equal(doc.querySelectorAll('.miau-decks-view .miau-decks-app .miau-decks-similar-grid button').length,6);assert.ok(doc.querySelector('.miau-decks-view .miau-decks-app .miau-decks-detail-artbox button.miau-decks-zoom-card'));const searchCount=window.requests.filter(x=>x.url.includes('/cards/search')).length;const firstSuggestion=similarGrid.querySelector('button');firstSuggestion.onclick();assert.strictEqual(doc.querySelector('.miau-decks-similar-grid'),similarGrid,'similar list does not rerender when comparing');assert.equal(doc.querySelector('.miau-decks-similar h3').textContent,'Parecidas com Carta 60 (6)');assert.equal(doc.querySelectorAll('.miau-decks-compare-pane').length,2);assert.match(doc.querySelectorAll('.miau-decks-compare-pane')[1].querySelector('.miau-decks-suggestion-tags').textContent,/Compra de cartas/);assert.equal(doc.querySelector('.miau-decks-compare-pane .miau-decks-name').textContent,'Carta 60');assert.equal(doc.querySelectorAll('.miau-decks-compare-pane .miau-decks-name')[1].textContent,'Carta 01');assert.equal(window.requests.filter(x=>x.url.includes('/cards/search')).length,searchCount);assert.equal(list.scrollTop,950);assert.strictEqual(view.selectedRow.name,'Carta 60');doc.querySelector('button[aria-label="Voltar à carta original"]').onclick();assert.equal(doc.querySelectorAll('.miau-decks-compare-pane').length,0);assert.strictEqual(doc.querySelector('.miau-decks-similar-grid'),similarGrid);assert.equal(window.requests.filter(x=>!x.url.includes('scryfall')).length,0);assert.ok(doc.querySelector('.miau-decks-detail-top .miau-decks-detail-artbox'));assert.ok(doc.querySelector('.miau-decks-detail-top .miau-decks-detail-info'));assert.ok(doc.querySelector('.miau-decks-detail-info > .miau-decks-quote-area .miau-decks-prices'));await Array.from(doc.querySelectorAll('button')).find(b=>b.textContent==='Marcar que tenho').onclick();assert.equal(window.saved.decks[0].cards[60].owned,3);assert.equal(doc.querySelector('.miau-decks-list').scrollTop,950);doc.querySelector('.miau-decks-comment-button').onclick();const ta=doc.querySelector('.miau-decks-note-editor');ta.value='Comentário teste';await Array.from(doc.querySelectorAll('button')).find(b=>b.textContent==='Salvar').onclick();assert.equal(window.saved.decks[0].cards[60].note,'Comentário teste');doc.querySelector('button[aria-label="Editar funções da carta"]').onclick();const counter=doc.querySelector('.miau-decks-role-editor input[aria-label=Counterspell]');counter.checked=true;counter.onchange();await Array.from(doc.querySelectorAll('.miau-decks-role-editor button')).find(b=>b.textContent==='Salvar').onclick();assert.ok(window.saved.decks[0].cards[60].functions.includes('counter'));doc.querySelector('button[aria-label="Editar funções da carta"]').onclick();await Array.from(doc.querySelectorAll('.miau-decks-role-editor button')).find(b=>b.textContent==='Usar automático').onclick();assert.ok(!('functions' in window.saved.decks[0].cards[60]));const boxes=doc.querySelectorAll('.miau-decks-price');const priceButton=(box)=>Array.from(box.querySelectorAll('button')).find(b=>['Consultar','Atualizar'].includes(b.textContent));assert.ok(priceButton(boxes[0]));assert.ok(priceButton(boxes[1]));assert.equal(boxes[0].querySelector('.miau-decks-provider-copy').textContent,'Copiar nome');await priceButton(boxes[0]).onclick();await priceButton(boxes[1]).onclick();assert.match(boxes[0].querySelector('.miau-decks-price-value').textContent,/3,50/);assert.match(boxes[1].querySelector('.miau-decks-price-value').textContent,/7,25/);assert.equal(window.requests.filter(x=>x.url.includes('reefapi')).length,1);assert.equal(priceButton(boxes[1]).textContent,'Atualizar');assert.ok(window.saved.priceQuotes['liga|synthetic-60']);assert.match(window.saved.priceQuotes['myp|synthetic-60'].value,/3,50/);const mypRequests=window.requests.filter(x=>x.url.includes('mypcards')).length;assert.equal(mypRequests,1);view.render();const freshBoxes=doc.querySelectorAll('.miau-decks-price');assert.match(freshBoxes[0].querySelector('.miau-decks-price-value').textContent,/3,50/);assert.equal(window.requests.filter(x=>x.url.includes('mypcards')).length,mypRequests,'no price query while rendering');const savedBeforeLegacy=window.saved;try{const legacyQuote={...savedBeforeLegacy.priceQuotes['myp|synthetic-60']};delete legacyQuote.urlProof;window.saved={...savedBeforeLegacy,priceQuotes:{...savedBeforeLegacy.priceQuotes,'myp|synthetic-60':legacyQuote}};const legacy=new window.exports.default();await legacy.onload();const cached=legacy.priceQuotes['myp|synthetic-60'];assert.match(cached.value,/3,50/);assert.equal(window.helpers.providerLink('myp',view.cache.get('carta 60'),cached).kind,'catalog','legacy quote keeps price with honest link fallback');assert.equal(window.requests.filter(x=>x.url.includes('mypcards')).length,mypRequests);}finally{window.saved=savedBeforeLegacy;}assert.match(freshBoxes[1].querySelector('.miau-decks-price-value').textContent,/7,25/);assert.equal(window.requests.filter(x=>x.url.includes('reefapi')).length,1,'no requery while rendering');await priceButton(freshBoxes[1]).onclick();assert.equal(window.requests.filter(x=>x.url.includes('reefapi')).length,2,'explicit update fetches');window.failReef=true;await priceButton(freshBoxes[1]).onclick();assert.match(freshBoxes[1].querySelector('.miau-decks-price-value').textContent,/7,25/);assert.match(freshBoxes[1].textContent,/Último preço mantido/);const reloaded=new window.exports.default();await reloaded.onload();assert.match(reloaded.priceQuotes['liga|synthetic-60'].value,/7,25/);let opens=0,reveals=0,created;const rootSplit={};const popped={getContainer:()=>({kind:'window'}),setViewState:async state=>{popped.state=state;created=popped;}};reloaded.app.workspace={rootSplit,getLeavesOfType:()=>created?[created]:[],openPopoutLeaf:()=>{opens++;return popped;},getLeaf:()=>{throw Error('main leaf should not be created');},revealLeaf:()=>reveals++};await reloaded.activateView();await reloaded.activateView();assert.equal(opens,1);assert.equal(reveals,2);assert.equal(popped.state.type,'miau-decks-view');assert.ok(reloaded.priceQuotes['liga|synthetic-60'].at);const saved=JSON.stringify(window.saved);assert.ok(!saved.includes('synthetic_myp')&&!saved.includes('synthetic_reef'));assert.ok(saved.includes('reef-token'));view.collectionFilter='Tenho';view.render();assert.equal(doc.querySelectorAll('.miau-decks-card-tile').length,1);view.collectionFilter='Faltam';view.render();assert.equal(doc.querySelectorAll('.miau-decks-card-tile').length,94);assert.ok(window.helpers.similarQuery({type_line:'Legendary Creature — Cat',color_identity:['R'],keywords:['Flying']},null).includes('t:creature'));assert.equal(window.helpers.quoteLiga({ok:true,data:{card:{name_en:'Other'},editions:[]}},{name:'Carta'}).value,'Sem correspondência');assert.equal(window.helpers.quoteMyp({cards:[]},{name:'Carta'}).value,'Sem oferta');const css=fs.readFileSync(path.resolve(__dirname,'../styles.css'),'utf8');assert.equal(css,fs.readFileSync(path.resolve(__dirname,'../src/plugin-style.css'),'utf8'));assert.doesNotMatch(css,/!important|:has\(/);assert.match(css,/min\(100%,134px\)/);assert.match(css,/gap:5px/);assert.match(css,/@container \(min-width:480px\)/);assert.match(css,/miau-decks-detail-info \.miau-decks-prices\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(min\(100%,132px\),1fr\)\)/);assert.match(css,/miau-decks-detail-info \.miau-decks-price\{height:auto;min-height:0;max-height:none;[^}]+overflow:visible/);assert.match(css,/miau-decks-detail-info \.miau-decks-price-value\{font-size:17px/);assert.ok(doc.querySelector('.miau-decks-quote-area .miau-decks-prices'));await testSimilarCounter(doc,window.helpers);await testLooseCards(plugin,view,doc);await testArtGrid(plugin,view,doc);await testSwapZoom(doc,window.helpers);await testPilePresentation(plugin,view,doc,window.helpers);await testDirectRemoval(doc,window.helpers);await testBulkRemoval(doc,window.helpers);await testLooseAddPlan(window.helpers);await testTxtAndMdfc(window.helpers);testProviderLinks(window.helpers);console.log('PASS: standalone search, cache, ambiguity, stale query, no deck or price mutation; 95 cards; copy-weighted bar/curve and fractional mean; functional tags, wide layout and role pagination, manual overrides/reset; analytics without fetch; default single popout; draggable/keyboard split persisted and reset; no selection redraw; scroll 950 preserved; 6 suggestions; pinned original + comparison without list redraw or new search; no automatic paid calls; exact count/note saved; MyP/Reef fixtures, persistent price, explicit refresh and failure retention; no secret values in data; filter; type and price safety; CSS contracts.');})().catch(e=>{console.error(e);process.exitCode=1});
