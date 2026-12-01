import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp, readFile, rm, access} from 'node:fs/promises';
import {join, resolve, extname, sep} from 'node:path';
import {tmpdir} from 'node:os';

const root = resolve('public');
await access(join(root, 'js/bundle.min.js'));
const browser = process.env.CHROME_BIN || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : ['google-chrome', 'chromium', 'chromium-browser'].find(bin => spawnSync(bin, ['--version'], { stdio: 'ignore' }).status === 0));
if (!browser) throw new Error('Set CHROME_BIN to the Chrome or Chromium executable.');
const id = 'sub_1234567890abcdef12345678';
const roster = [{id:'p1',name:'Fixture Teammate',primaryRole:'Gold Laner'}];
const record = {id,updatedAt:'2026-11-19T08:00:00Z',status:'pending',source:'manual',submitter:{role:'viewer',claimedPlayerId:'p1',claimedPlayerName:roster[0].name},draft:{claimedPlayerId:'p1',date:'2026-11-19',matchType:'ranked',result:'win',durationFormatted:'12:10',notes:'Fixture draft',playerStats:[{playerId:'p1',heroUsed:'Miya',kills:9,deaths:1,assists:5}]}};
const fixtureDate = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tashkent' });
const historyMatch = () => ({ id: 'fixture-scrim', date: fixtureDate(), scope: 'individual', result: 'loss',
  matchType: 'scrim', sourceBattleId: '958494160887065787', playerStats: record.draft.playerStats });
const decision = { id: 'review_fixture', type: 'vod', title: 'Fixture VOD', decision: 'Har epizodni ko‘rib chiqish', matchId: 'fixture-scrim' };
const catalog = [{id:1,name:'Miya',roles:['Marksman'],lanes:['Gold'],images:{}}];
const snapshot = data => ({status:'fresh',updatedAt:'2026-11-19T08:00:00Z',data});
let queries = [], scenario;
let committed, saveKeys, backgroundSync, focus, batchRecords;
const reset = next => {
  scenario = next; queries = []; committed = null; saveKeys = []; backgroundSync = false; focus = null; batchRecords = new Map();
};
const server = createServer(async (req,res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const path = url.pathname;
  if(path.startsWith('/api/')) {
    queries.push([path+url.search,req.method]);
    let status=200, data;
    if (scenario === 'public' && ['/api/sync', '/api/submissions', '/api/briefing'].includes(path) && !req.headers.authorization) {
      res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Login required' }));
      return;
    }
    if(path==='/api/auth') {
      status = scenario === 'auth' && queries.filter(([route]) => route === '/api/auth').length === 1 ? 503 : 200;
      data={valid:status===200,viewerRequired:true};
    } else if (path === '/api/submissions' && req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      saveKeys.push(body.idempotencyKey);
      if (scenario === 'workflows') {
        if (!batchRecords.has(body.idempotencyKey)) batchRecords.set(body.idempotencyKey, { ...body.draft, id: 'batch-' + batchRecords.size });
        res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ match: batchRecords.get(body.idempotencyKey) }));
        return;
      }
      if (!committed) {
        committed = { ...body.draft, id: 'saved-match', scope: 'individual' };
        // Commit first, then drop the connection before the JSON acknowledgement.
        // Headers prevent the browser from retrying a connection it believes was idle.
        res.writeHead(201, { 'Content-Type': 'application/json', 'Content-Length': 100 });
        res.flushHeaders();
        setTimeout(() => res.destroy(), 100);
        return;
      }
      if (!saveKeys[0] || body.idempotencyKey !== saveKeys[0]) {
        status = 409;
        data = { error: 'Retry changed the save key' };
      } else {
        status = 201;
        data = { match: committed };
      }
    } else if (path === '/api/submissions') {
      const feature = url.searchParams.get('feature');
      data = feature === 'weekly' ? { focuses: focus ? [focus] : [], reports: [], focusRevision: Number(Boolean(focus)) }
        : feature === 'scan_quality' ? { unavailable: true } : feature ? {}
        : url.searchParams.has('id') ? { submission: record, roster }
        : scenario === 'workflows' ? { submissions: [record], counts: { pending: 1, total: 1 } } : { submissions: [], counts: {} };
      if (req.method === 'PATCH' && scenario === 'workflows') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        if (body.action === 'save_weekly_focus') {
          const monday = new Date(body.date + 'T12:00:00Z');
          monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
          const start = monday.toISOString().slice(0, 10);
          focus = { ...body, id: `${start}_${body.scope}`, start };
          data = { success: true, focuses: [focus] };
        }
      }
    } else if (path === '/api/briefing') {
      data = { focus: ['Fixture fokus'], polls: [{ id: 'fixture_poll', question: 'Qaysi layn?', active: true,
        options: [{ id: 'a', label: 'Mid', votes: 0 }, { id: 'b', label: 'Roam', votes: 0 }] }], decisionLog: [decision] };
    } else if (path === '/api/sync') {
      if (committed) {
        backgroundSync = true;
        return; // The UI must confirm the write while this read is pending.
      }
      data = { revision:1, players:roster, matches:scenario === 'workflows' ? [historyMatch(), ...batchRecords.values()] : [] };
    }
    else if(path==='/api/mlbb-heroes') { data=snapshot(req.headers.authorization ? [] : catalog); }
    else if(path==='/api/mlbb-meta') { data=snapshot({rank:url.searchParams.get('rank'),days:7,eclipse:[{heroId:1,name:'Miya',tier:'A',eclipseRank:1,officialRank:1,eclipseScore:75}],official:[]}); }
    else if(path==='/api/mlbb-patches') { data=snapshot([{id:1,title:'Fixture patch notes',classification:'official-release',parsedAt:'2026-11-19T08:00:00Z'}]); }
    else { status=404; data={}; }
    res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(data)); return;
  }
  const file = resolve(root, '.' + (path === '/' ? '/index.html' : path === '/meta-lab' ? '/meta-lab.html' : path));
  if (!file.startsWith(root + sep)) { res.writeHead(404).end(); return; }
  try {
    const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.png':'image/png'};
    const content = await readFile(file);
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' }).end(content);
  } catch { res.writeHead(404).end(); }
});
await new Promise((ok,bad)=>{server.once('error',bad);server.listen(0,'127.0.0.1',ok);});
const profile=await mkdtemp(join(tmpdir(), 'eclipse-browser-test-'));
const chrome=spawn(browser,['--headless','--no-first-run','--disable-extensions','--disable-background-networking','--disable-sync','--log-level=3','--remote-debugging-pipe','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','inherit','pipe','pipe']});
const pending=new Map(); let sequence=0, buffer='', chromeError;
chrome.on('error', error => { chromeError = error; });
chrome.stdio[4].setEncoding('utf8').on('data',chunk=>{
 buffer+=chunk;
 let zero;
 while((zero=buffer.indexOf('\0'))!==-1){
  const message=JSON.parse(buffer.slice(0,zero)); buffer=buffer.slice(zero+1);
  if(message.id && pending.has(message.id)){
   const {ok,bad,timer}=pending.get(message.id); clearTimeout(timer); pending.delete(message.id);
   if(message.error)bad(new Error(message.error.message));else ok(message.result);
  }
 }
});
const send = (method,params={},sessionId)=>new Promise((ok,bad)=>{
 if (chromeError) { bad(chromeError); return; }
 const id=++sequence; const timer=setTimeout(()=>bad(new Error('CDP timed out '+method)),10000); pending.set(id,{ok,bad,timer});
 chrome.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
});
const base='http://127.0.0.1:'+server.address().port;
async function tab(width,height,mobile){
 const {targetId}=await send('Target.createTarget',{url:'about:blank'});
 const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
 const call=(name,params)=>send(name,params,sessionId);
 await call('Page.enable');
 await call('Page.bringToFront');
 await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
 await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 const evaluate=async expression=>{
  const r=await call('Runtime.evaluate',{expression,returnByValue:true}); if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
 };
 const wait=async expression=>{for(let i=0;i<100;i++){if(await evaluate(expression))return; await new Promise(r=>setTimeout(r,100));} throw new Error('Missing '+expression);};
 return {targetId,call,evaluate,wait};
}
try{
 for(const width of [390,1024,1440]){
  reset('auth');
  const t=await tab(width,width===390?844:900,width===390);
  const script=`if (location.origin === ${JSON.stringify(base)}) { sessionStorage.setItem('eclipse_admin_token','fixture-admin'); sessionStorage.setItem('eclipse_admin_session','true'); }`;
  await t.call('Page.addScriptToEvaluateOnNewDocument',{source:script});
  await t.call('Page.navigate',{url:base+'/?submission='+id});
  await t.wait("document.querySelector('#viewer-access-retry')?.checkVisibility() && document.activeElement.id === 'viewer-access-retry'");
  const layout=await t.evaluate(`(() => {
    const button=document.querySelector('#viewer-access-retry'), heading=document.querySelector('#viewerGateErrorTitle');
    const inside=el=>{const r=el.getBoundingClientRect(); return r.width>0&&r.height>0&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight};
    return {width:innerWidth,visible:inside(button)&&inside(heading),focus:document.activeElement===button,locked:document.querySelector('.app-container').inert,dockHidden:getComputedStyle(document.querySelector('.mobile-dock')).visibility==='hidden',admin:EclipseApp.authManager.isAdmin(),token:sessionStorage.getItem('eclipse_admin_token')};
  })()`);
  assert.equal(layout.width,width); assert.ok(layout.visible&&layout.focus&&layout.locked&&layout.dockHidden&&!layout.admin); assert.equal(layout.token,'fixture-admin');
  assert.deepEqual(queries,[['/api/auth','GET']]);
  await t.evaluate("document.querySelector('#viewer-access-retry').click()");
  await t.wait("document.querySelector('#linkedSubmissionTitle')?.textContent.includes('tahrirlash') && document.querySelector('#practiceNotes')?.value === 'Fixture draft'");
  assert.equal(await t.evaluate("document.querySelector('#practiceSubmitter').value"),'p1');
  assert.ok(queries.some(([p])=>p==='/api/submissions?id='+id));
  assert.ok(queries.every(([,method])=>method==='GET'));
  console.log(width+'px: visible and focused retry; locked workspace during outage; same draft after retry');
  await send('Target.closeTarget', { targetId: t.targetId });

  reset('save');
  const entry = await tab(width, width === 390 ? 844 : 900, width === 390);
  await entry.call('Page.addScriptToEvaluateOnNewDocument', { source: script });
  await entry.call('Page.navigate', { url: base });
  await entry.wait("window.EclipseApp?.authManager?.isAdmin() && window.EclipseApp?.dataStore?.getPlayers().length === 1");
  await entry.evaluate("EclipseApp.navigate('submissions'); true");
  await entry.wait("document.querySelector('#practiceSubmissionForm') && document.querySelector('[data-field=playerId] option[value=p1]')");
  await entry.evaluate(`(() => {
    const set = (selector, value) => { document.querySelector(selector).value = value; };
    set('[data-field=playerId]', 'p1');
    set('[data-field=heroUsed]', 'Miya');
    set('[data-field=kills]', '9');
    set('[data-field=deaths]', '1');
    set('[data-field=assists]', '5');
    document.querySelector('[name=practice-result][value=win]').checked = true;
    document.querySelector('#practiceNotes').value = 'Browser save fixture';
    document.querySelector('#practiceNotes').dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#practiceSubmitBtn').click();
  })()`);
  try {
    await entry.wait("document.querySelector('#practiceFormError')?.textContent.includes('Saqlash tasdig‘i kelmadi') && !document.querySelector('#practiceSubmitBtn').disabled");
  } catch (error) {
    const info = await entry.evaluate(`({ error: document.querySelector('#practiceFormError')?.textContent,
      invalid: [...document.querySelectorAll('#practiceSubmissionForm :invalid')].map(input => [input.id, input.dataset.field, input.validationMessage]) })`);
    throw new Error(`Save recovery did not start: ${JSON.stringify({ ...info, saveKeys, queries })}`, { cause: error });
  }
  assert.equal(await entry.evaluate("document.querySelector('#practiceNotes').value"), 'Browser save fixture');
  await entry.evaluate("document.querySelector('#practiceSubmitBtn').click()");
  await entry.wait("document.body.textContent.includes('Match saqlandi va statistikaga qo‘shildi.') && !document.querySelector('#practiceSubmitBtn')?.disabled");
  assert.deepEqual(saveKeys, [saveKeys[0], saveKeys[0]]);
  assert.ok(saveKeys[0] && committed.id === 'saved-match');
  assert.ok(backgroundSync);
  assert.equal(await entry.evaluate("EclipseApp.dataStore.getMatches().filter(match => match.id === 'saved-match').length"), 1);
  console.log(width + 'px: lost save response recovered with the same key and confirmed while sync remained pending');
  await send('Target.closeTarget', { targetId: entry.targetId });

  reset('workflows');
  const work = await tab(width, width === 390 ? 844 : 900, width === 390);
  await work.call('Page.addScriptToEvaluateOnNewDocument', { source: script });
  await work.call('Page.navigate', { url: base });
  await work.wait("document.querySelector('[data-dashboard-queue] button')?.checkVisibility()");
  await work.evaluate("document.querySelector('[data-dashboard-queue] button').click()");
  await work.wait("document.querySelector('#practiceNotes')?.value === 'Fixture draft'");
  await work.evaluate("EclipseApp.navigate('review-queue'); true");
  await work.wait("document.querySelector('[data-open-submission]') && !document.querySelector('#practiceSubmissionForm')");
  await work.evaluate("EclipseApp.navigate('settings'); true");
  const previousQueries = queries.length;
  await work.evaluate(`(() => {
    const input = document.querySelector('#importFile');
    const files = new DataTransfer();
    files.items.add(new File([JSON.stringify({players:[],matches:[],exportedAt:'2026-11-18'})], 'backup.json', {type:'application/json'}));
    input.files = files.files; input.dispatchEvent(new Event('change'));
  })()`);
  await work.wait("!document.getElementById('importBtn').disabled && document.getElementById('restorePreview').textContent.includes('0 match')");
  await work.evaluate("document.getElementById('cancelImportBtn').click()");
  assert.ok(await work.evaluate("document.getElementById('importBtn').disabled && EclipseApp.dataStore.getMatches().some(match => match.id === 'fixture-scrim')"));
  assert.ok(queries.slice(previousQueries).every(([, method]) => method === 'GET'));

  await work.evaluate("EclipseApp.openHistoryWith({scope:'squad',type:'scrim',result:'losses',period:'30',q:'Fixture'}); true");
  await work.wait("document.querySelectorAll('.match-ledger [data-ledger-id]').length === 1");
  await work.evaluate("document.querySelector('.match-ledger summary').click()");
  const expectedPanel = width >= 900 ? '.history-detail' : '.match-ledger';
  assert.equal(await work.evaluate("document.querySelector('.history-detail').checkVisibility()"), width >= 900);
  await work.evaluate(`document.querySelector('${expectedPanel} [data-history-profile]').click()`);
  await work.wait("document.querySelector('#page-player-profile.active') && document.querySelector('#playerProfileContainer').textContent.includes('Fixture Teammate')");
  await work.evaluate("history.back()");
  await work.wait("document.querySelector('#page-match-history.active') && new URL(location.href).searchParams.get('match') === 'fixture-scrim'");
  assert.equal(await work.evaluate("document.getElementById('matchQuickSearch').value"), 'Fixture');

  await work.evaluate("EclipseApp.navigate('batch'); true");
  await work.wait("document.querySelector('#batchQueue')");
  await work.evaluate(`(() => {
    const batch = EclipseApp.batchManager;
    for (let i = 0; i < 5; i++) {
      const group = { score: {index: 0}, battleId: String(958494160887065780n + BigInt(i)), result:'win' };
      batch.addItem(group, [], [{name:'score-'+i+'.jpeg'}], '${fixtureDate()}', 'ranked');
      const item = batch.items[i];
      item.worker.restoreDraft({ fields:{practiceDate:'${fixtureDate()}',practiceMatchType:'ranked',practiceNotes:'Batch '+i},
        source:'ocr', result:'win', playerStats:[{playerId:'p1',heroUsed:'Miya',kills:'9',deaths:'1',assists:'5'}] });
      item.worker.imageNames = ['score-'+i+'.jpeg', ''];
      item.state = i < 2 ? 'ready' : 'waiting';
      batch.itemStatus(item, 'Fixture');
    }
    batch.run('send');
    return true;
  })()`);
  await work.wait("EclipseApp.batchManager?.items.filter(item => item.state === 'sent').length === 2");
  await work.evaluate(`(() => {
    const batch = EclipseApp.batchManager;
    for (const item of batch.items.slice(2)) {
      item.state = 'review';
      item.worker.container.querySelector('#practiceNotes').value += ' corrected';
      item.worker.saveDraft();
    }
  })()`);
  await work.call('Page.reload', {});
  await work.wait("window.EclipseApp?.batchManager?.items.length === 5 && document.body.textContent.includes('Navbat tiklandi')");
  assert.ok(await work.evaluate(`EclipseApp.batchManager.items.slice(2).every(item => item.state === 'review' &&
    item.worker.container.querySelector('#practiceNotes').value.endsWith(' corrected') && item.root.querySelector('input[type=file]').type === 'file')`));
  await work.evaluate("EclipseApp.batchManager.run('send'); true");
  await work.wait("EclipseApp.batchManager?.items.every(item => item.state === 'sent')");
  assert.equal(batchRecords.size, 5);
  assert.equal(saveKeys.length, 5);

  await work.evaluate("EclipseApp.navigate('briefing'); true");
  await work.wait("document.querySelector('[data-action=focus-decision]')");
  await work.evaluate("document.querySelector('[data-action=focus-decision]').click()");
  await work.wait("document.querySelector('#weekly-focus-task')?.value.includes('Har epizodni')");
  await work.evaluate("document.querySelector('[data-progress-action=save-focus]').click()");
  await work.wait("document.querySelector('.weekly-focus-status')?.textContent.includes('Jamoaga saqlangan')");
  assert.deepEqual(focus?.source, { decisionId: decision.id, matchId: decision.matchId });
  await work.evaluate("document.querySelector('[data-focus-decision]').click()");
  await work.wait("document.activeElement?.dataset.briefingDecision === 'review_fixture'");
  await send('Target.closeTarget', { targetId: work.targetId });
  const viewer = await tab(width, width === 390 ? 844 : 900, width === 390);
  await viewer.call('Page.addScriptToEvaluateOnNewDocument', {
    source: "sessionStorage.setItem('eclipse_viewer_token','fixture-viewer')"
  });
  await viewer.call('Page.navigate', { url: base });
  await viewer.wait("document.querySelector('[data-command=briefing][data-poll-id=fixture_poll]')");
  await viewer.evaluate("document.querySelector('[data-command=briefing][data-poll-id=fixture_poll]').click()");
  await viewer.wait("document.activeElement?.dataset.pollCard === 'fixture_poll'");
  await viewer.evaluate("EclipseApp.navigate('progress'); true");
  await viewer.wait("document.querySelector('[data-progress-tab=weekly]')");
  await viewer.evaluate("document.querySelector('[data-progress-tab=weekly]').click(); true");
  await viewer.wait("document.querySelector('.weekly-focus-task')?.textContent.includes('Har epizodni') && !document.querySelector('[data-progress-action=save-focus]')");
  await send('Target.closeTarget', { targetId: viewer.targetId });
  console.log(width + 'px: dashboard queue, cancelled restore, history back, Batch reload and linked focus passed');
 }
 reset('public');
 const publicTab=await tab(1440,900,false);
 await publicTab.call('Page.navigate',{url:base+'/meta-lab'});
 await publicTab.wait("document.querySelector('[data-meta-view=patches]') && document.body.textContent.includes('Miya')");
 for(const [search,empty] of [['fixture missing', true],['Miya', false]]) {
   await publicTab.evaluate(`(() => { const input=document.getElementById('metaTierSearch'); input.value=${JSON.stringify(search)}; input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
   await publicTab.wait(`document.querySelector('[data-board-empty]')?.hidden === ${!empty}`);
 }
 await publicTab.evaluate("document.querySelector('[data-meta-view=patches]').click()");
 await publicTab.wait("document.body.textContent.includes('Fixture patch notes')");
 assert.ok(queries.every(([path])=>path.startsWith('/api/mlbb-')));
 const protectedStatus = await publicTab.call('Runtime.evaluate', {
   expression: "fetch('/api/sync').then(response => response.status)", awaitPromise: true, returnByValue: true
 });
 assert.equal(protectedStatus.result.value, 401);
 console.log('Fresh public tab: tier list, hero search and patch tab loaded using public endpoints only');
} finally{
 await send('Browser.close').catch(() => {});
 chrome.kill();
 server.closeAllConnections();
 await new Promise(ok => server.close(ok));
 await rm(profile, { recursive: true, force: true }).catch(() => {});
}
