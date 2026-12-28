const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body></body></html>');window.URL=URL;window.URLSearchParams=URLSearchParams;window.console=console;window.Intl=Intl;window.setTimeout=setTimeout;window.clearTimeout=clearTimeout;window.exports={};
const sandbox=vm.createContext(window);
vm.runInContext(fs.readFileSync(path.resolve(__dirname,'mock.js'),'utf8'),sandbox);
vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../main.js'),'utf8')+'\nwindow.helpers={localDay,cleanPtax,parsePtaxResponse,improvementBudget,DeckAnalysisModal,deckStats};',sandbox);
const {localDay,cleanPtax,parsePtaxResponse,improvementBudget,DeckAnalysisModal,deckStats}=window.helpers;
const day=localDay(),officialDate=day.split('-').reverse().join('/');
assert.equal(parsePtaxResponse([{data:officialDate,valor:'5.1234'}]).value,5.1234);
for(const value of [[],[{data:'31/02/2026',valor:'5.1'}],[{data:officialDate,valor:'0'}],[{data:officialDate,valor:'999999'}],[{data:officialDate,valor:'NaN'}],[{data:officialDate,valor:null}]])assert.equal(parsePtaxResponse(value),null);
assert.equal(cleanPtax({date:officialDate,value:5,fetchedDay:'invalid'}),null);
(async()=>{
    let calls=0,fail=false,resolveRequest;
    window.obs.requestUrl=async args=>{
        calls++;assert.equal(args.url,'https://api.bcb.gov.br/dados/serie/bcdata.sgs.1/dados/ultimos/1?formato=json');
        assert.equal(args.method,'GET');assert.deepEqual(Object.keys(args.headers),['Accept']);assert.ok(!('body' in args));
        if(fail)return {status:204,text:''};
        return new Promise(resolve=>{resolveRequest=resolve;});
    };
    const plugin=new window.exports.default();await plugin.onload();
    const rows=[],cache=new Map(),data={rows,cache,results:new Map(),exchangeStatus:()=>plugin.exchangeStatus(),refreshExchange:()=>plugin.refreshExchange()};
    const modal=new DeckAnalysisModal({},()=>deckStats(rows,cache),()=>null,()=>{},()=>data);modal.section='improvements';modal.open();
    modal.improvementBudget={enabled:true,currency:'USD',max:'5',rate:''};await modal.maybeLoadExchange(data);assert.equal(calls,0);
    modal.improvementBudget.currency='BRL';modal.improvementBudget.enabled=false;await modal.maybeLoadExchange(data);assert.equal(calls,0);
    modal.improvementBudget.enabled=true;modal.improvementBudget.rate='5.5';await modal.maybeLoadExchange(data);assert.equal(calls,0);
    modal.improvementBudget.rate='';const first=modal.maybeLoadExchange(data),second=modal.maybeLoadExchange(data);
    for(let i=0;i<20&&!resolveRequest;i++)await new Promise(r=>setTimeout(r,0));
    assert.equal(calls,1);assert.equal(window.saved.exchange.attemptedDay,day,'attempt stored before network');
    resolveRequest({status:200,json:[{data:officialDate,valor:'5.00'}]});await Promise.all([first,second]);assert.equal(calls,1);
    assert.equal(window.saved.exchange.quote.value,5);assert.equal(window.saved.exchange.quote.date,officialDate);assert.match(modal.contentEl.textContent,/PTAX venda/);
    assert.equal(improvementBudget({enabled:true,currency:'BRL',max:'10',rate:''},plugin.exchangeStatus().quote).maxUsd,2);
    const reloaded=new window.exports.default();await reloaded.onload();await reloaded.refreshExchange();assert.equal(calls,1,'same day cached across reload');
    modal.improvementBudget.currency='USD';modal.render();assert.ok(!modal.contentEl.querySelector('.miau-decks-ptax-status'));assert.equal(improvementBudget({enabled:true,currency:'USD',max:'10',rate:'5'},plugin.exchangeStatus().quote).rate,null);modal.close();
    // Force yesterday/absent cache in this synthetic instance. Failure is
    // recorded once and never used as a fictitious current exchange rate.
    reloaded.exchangeQuote=null;reloaded.exchangeAttemptDay='';fail=true;
    await reloaded.refreshExchange();await reloaded.refreshExchange();assert.equal(calls,2);assert.equal(window.saved.exchange.attemptedDay,day);assert.equal(reloaded.exchangeStatus().quote,null);
    const afterFailure=new window.exports.default();await afterFailure.onload();await afterFailure.refreshExchange();assert.equal(calls,2,'failed daily attempt persisted');
    assert.ok(improvementBudget({enabled:true,currency:'BRL',max:'10',rate:''},afterFailure.exchangeStatus().quote).error);
    assert.equal(improvementBudget({enabled:true,currency:'BRL',max:'10',rate:'5'},null).maxUsd,2);
    console.log('PASS: fixed official BCB endpoint, synthetic PTAX validation, no USD/disabled/manual request, one deduped daily attempt persisted before fetch, cache reload, 204 failure no retry, manual fallback, no deck transmission.');
})().catch(e=>{console.error(e);process.exitCode=1});
