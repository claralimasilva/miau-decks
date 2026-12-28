'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const source=fs.readFileSync(path.resolve(__dirname,'../main.js'),'utf8');
// Evaluate the exact pure helpers from the shared source, without network or DOM.
const lines=source.split('\n');
const decl=prefix=>lines.find(l=>l.startsWith(prefix));
const exact=source.slice(source.indexOf('function exactCard('),source.indexOf('function commanderChoices('));
const token=source.slice(source.indexOf('// Derived tokens are catalogue metadata'),source.indexOf('class MiauDecksView'));
const code=[decl('const uuid='),decl('const canon ='),decl('const cardAliases='),decl('const safeUrl ='),decl('const artDomains='),decl('function artImage('),exact,token].join('\n');
const h=new Function(code+'\nreturn {sourceTokenParts,tokenCardSnapshot,derivedTokens,readTokenCache,writeTokenCache};')();
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const part=(n,name='Cat',component='token')=>({id:id(n),name,type_line:'Token Creature — Cat',component});
const card=(n,name,parts)=>({object:'card',id:id(n),oracle_id:id(n+100),name,type_line:'Creature',oracle_text:'Fixture.',...(parts===undefined?{}:{all_parts:parts})});
const a=card(1,'Leader',[part(20),part(21,'Related','combo_piece')]);
const b=card(2,'Maker',[part(20),part(22,'Cat')]); // distinct exact token IDs may share the name
const reserve=card(3,'Reserve',[part(23)]),considering=card(4,'Maybe',[part(24)]);
const blank=card(5,'Blank');
const deck=[{name:'Leader',count:1,board:'Commander'},{name:'Maker',count:4,board:'Main'},
{name:'Reserve',count:1,board:'Sideboard'},{name:'Maybe',count:1,board:'Considering'},{name:'Blank',count:1},{name:'Unknown',count:1}];
const original=JSON.stringify(deck);
const catalog=new Map([a,b,reserve,considering,blank].map(c=>[c.name.toLowerCase(),c]));
const mem=new Map(),storage={getItem:k=>mem.get(k)||null,setItem:(k,v)=>mem.set(k,v)};
const metadata=h.readTokenCache(storage);
let result=h.derivedTokens(deck,catalog,metadata);
assert.deepEqual(result.tokens.map(x=>x.id),[id(20),id(22)]);
assert.deepEqual([...result.tokens[0].sources],['Leader','Maker']);
assert.deepEqual(result.unknown,['Unknown']);
assert.equal(JSON.stringify(deck),original); // no rows/quantities/ownership/backups changed
assert.equal(Object.hasOwn(result.tokens[0],'count'),false);
assert.deepEqual(h.sourceTokenParts(blank),[]);
assert.equal(h.sourceTokenParts({...a,all_parts:[{component:'token',id:'bad'}]}),null);
const snapshot=h.tokenCardSnapshot({object:'card',id:id(20),name:'Cat',type_line:'Token Creature — Cat',oracle_text:'Fixture',image_uris:{small:'https://cards.scryfall.io/small/front/a/b/test.jpg',normal:'https://evil.invalid/image.jpg'}});
assert.ok(snapshot.image_uris.small);
assert.equal(snapshot.image_uris.normal,'');
metadata.cards.set(snapshot.id,snapshot);
h.writeTokenCache(storage,metadata);
const reload=h.readTokenCache(storage);
result=h.derivedTokens(deck,new Map(),reload);
assert.deepEqual(result.tokens.map(x=>x.id),[id(20),id(22)]);
assert.deepEqual(result.unknown,['Unknown']);
assert.equal(reload.cards.get(id(20)).name,'Cat');
result=h.derivedTokens(deck.filter(r=>r.name!=='Maker'),catalog,reload);
assert.deepEqual(result.tokens.map(x=>x.id),[id(20)]);
assert.deepEqual([...result.tokens[0].sources],['Leader']);
result=h.derivedTokens(deck.filter(r=>!['Leader','Maker'].includes(r.name)),catalog,reload);
assert.equal(result.tokens.length,0);
result=h.derivedTokens(deck.map(r=>r.name==='Maybe'?{...r,board:'Main'}:r),catalog,reload);
assert.ok(result.tokens.some(t=>t.id===id(24)));
console.log('PASS: token identity, multiple sources, active-only, unknown, no quantity, cache, removal and promotion.');
