const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');const mem=new Map();
window.localStorage={getItem:k=>mem.get(k)||null,setItem:(k,v)=>mem.set(k,v)};window.URL=URL;window.URLSearchParams=URLSearchParams;window.console=console;window.Intl=Intl;window.setTimeout=setTimeout;window.clearTimeout=clearTimeout;window.exports={};
const sandbox=vm.createContext(window);
vm.runInContext(fs.readFileSync(path.resolve(__dirname,'mock.js'),'utf8'),sandbox);
vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../main.js'),'utf8')+'\nwindow.helpers={moxfieldDeckId,looksLikeDeckUrl,importDeckUrl,parseDeckText};',sandbox);
const {moxfieldDeckId,looksLikeDeckUrl,importDeckUrl,parseDeckText}=window.helpers;
const id='AbCdEfGhIjKlMnOpQrSt_U',valid='https://moxfield.com/decks/'+id;
assert.equal(id.length,22);assert.equal(moxfieldDeckId(valid),id);assert.equal(moxfieldDeckId('https://www.moxfield.com/decks/'+id+'/'),id);
const blocked=[
    'http://moxfield.com/decks/'+id,
    'https://evil.example/moxfield.com/decks/'+id,
    'https://moxfield.com.evil.example/decks/'+id,
    'https://moxfield.com@evil.example/decks/'+id,
    'https://name:pass@moxfield.com/decks/'+id,
    'https://moxfield.com:443/decks/'+id,
    'https://moxfield.com:8443/decks/'+id,
    'https://moxfield.com/other/../decks/'+id,
    'https://moxfield.com/decks/%41'+id.slice(1),
    'https://moxfield.com/decks/'+id+'?next=https://evil.example',
    'https://moxfield.com/decks/'+id+'#ignored',
    'https://moxfield.com/decks/'+id+'/primer',
    'https://moxfield.com/decks/short',
    'https://api2.moxfield.com/v2/decks/all/'+id,
    'https://www.ligamagic.com.br/deck/42',
    '//moxfield.com/decks/'+id,
    'file:///tmp/deck.txt',
    'https://moxfield.com/decks/'+id+'\n1 Other Card',
];
for(const url of blocked){assert.equal(moxfieldDeckId(url),null,url);assert.ok(looksLikeDeckUrl(url),url);}
assert.equal(looksLikeDeckUrl('Commander:\n1 Leader\n1 Saved'),false);
assert.equal(parseDeckText('Commander:\n1 Leader\n1 Saved').length,2);
(async()=>{
    const requests=[];let status=200,mode='good';
    window.obs.requestUrl=async args=>{
        requests.push(args);assert.equal(args.url,'https://api2.moxfield.com/v2/decks/all/'+id);
        assert.equal(args.method,'GET');assert.deepEqual(Object.keys(args.headers).sort(),['Accept','User-Agent']);assert.ok(!('body' in args));
        if(mode==='challenge')return {status:200,text:'<html>Challenge</html>'};
        if(mode==='incomplete')return {status:200,json:{mainboard:{a:{card:{name:'Saved'},quantity:1},b:{card:{name:'Bad'},quantity:'not an integer'}}}};
        return {status,json:{commanders:{a:{card:{name:'Leader'},quantity:1}},mainboard:{b:{card:{name:'Saved'},quantity:2}},sideboard:{c:{card:{name:'Side'},quantity:1}}}};
    };
    for(const url of blocked)assert.equal((await importDeckUrl(url)).length,0,url);
    assert.equal(requests.length,0,'no request for blocked input');
    const rows=await importDeckUrl(valid);assert.deepEqual(JSON.parse(JSON.stringify(rows)),[{name:'Leader',count:1,board:'Commander'},{name:'Saved',count:2,board:'Main'},{name:'Side',count:1,board:'Sideboard'}]);assert.equal(requests.length,1);
    status=403;assert.equal((await importDeckUrl(valid)).length,0);assert.equal(requests.length,2,'no fallback');
    status=200;mode='challenge';assert.equal((await importDeckUrl(valid)).length,0);assert.equal(requests.length,3);
    mode='incomplete';assert.equal((await importDeckUrl(valid)).length,0);assert.equal(requests.length,4);
    const plugin=new window.exports.default();await plugin.onload();const view=plugin.viewFactory(),deck=plugin.getActiveDeck();
    deck.cards=[{name:'Saved',board:'Main',count:1,owned:1,note:'keep',functions:['draw']}];view.deck=deck.cards;view.enrichCurrent=async()=>{};view.render();
    const original=JSON.stringify(deck),before=requests.length;
    assert.equal(await view.importText(blocked[1]),false);assert.equal(await view.importText(blocked[14]),false);assert.equal(JSON.stringify(deck),original);assert.equal(requests.length,before);assert.equal(window.saved,null);
    assert.equal(await view.importText(valid),false);assert.equal(JSON.stringify(deck),original);assert.equal(requests.length,before+1);
    mode='good';assert.equal(await view.importText(valid),true);assert.equal(deck.cards.find(r=>r.name==='Saved').note,'keep');assert.equal(deck.cards.find(r=>r.name==='Saved').owned,1);assert.equal(deck.cards.find(r=>r.name==='Saved').count,2);assert.equal(deck.cards.find(r=>r.name==='Leader').board,'Commander');assert.equal(requests.length,before+2);
    // Manual list import remains supported without URL requests.
    assert.equal(await view.importText('1 Saved\n1 Other'),true);assert.equal(requests.length,before+2);assert.equal(deck.cards.find(r=>r.name==='Saved').note,'keep');
    // Mobile activation avoids desktop popout APIs even when preference is on.
    window.obs.Platform={isMobile:true};let tabs=0;plugin.app.workspace={getLeavesOfType:()=>[],openPopoutLeaf(){throw Error('Desktop-only API called');},getLeaf(type){assert.equal(type,'tab');tabs++;return {setViewState:async()=>{}};},revealLeaf(){}};
    await plugin.activateView();assert.equal(tabs,1);
    console.log('PASS: exact public Moxfield ID/host/path; reject other URLs, credentials, ports, traversal, escape/query/fragment and mixed input before network; fixed API2 only, no HTML fallback, malformed/denied data preserves deck, manual paste, metadata retained, mobile tab without desktop API.');
})().catch(e=>{console.error(e);process.exitCode=1});
