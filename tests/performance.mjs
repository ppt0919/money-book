// Run separately with npm run bench. Measurements are Chrome JS heap and elapsed time, not Android RAM.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,old,origin} from './browser.mjs';

test('浏览器基准 · 独立临时账本',async t=>{
  const size=2000, additions=20;
  const source=structuredClone(old);
  source.transactions=Array.from({length:size},(_,index)=>{
    const date=new Date(2025,0,1+Math.floor(index/5));
    return {...old.transactions[0],id:'e'+index,createdAt:index,categoryId:['food','shopping','transport'][index%3],
      amount:1+(index%500)/100,note:'测试账单'+index,
      date:[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')};
  });
  const first=await fixture(t,source,'',{reducedMotion:'reduce',serviceWorkers:'block'});
  const context=first.context();
  await first.close();
  const p=await context.newPage();
  const client=await context.newCDPSession(p);
  await client.send('Network.setCacheDisabled',{cacheDisabled:true});
  async function memory(){
    await client.send('HeapProfiler.collectGarbage');
    const {usedSize}=await client.send('Runtime.getHeapUsage');
    return Math.round(usedSize/1048576*100)/100;
  }
  await p.addInitScript(()=>{
    const observer=new MutationObserver(()=>{
      if(!document.querySelector('#app[data-screen]'))return;
      observer.disconnect();
      requestAnimationFrame(()=>{document.body.getBoundingClientRect();window.readyAt=performance.now();});
    });
    observer.observe(document,{childList:true,subtree:true});
  });
  await p.goto(origin);
  await p.waitForFunction(()=>window.readyAt);
  const readyMs=Math.round(await p.evaluate(()=>window.readyAt));
  const initialMiB=await memory();
  const homeRows=await p.locator('.rec-item').count();
  const values=await p.evaluate(async n=>{
    const times=[];
    openAddTx();
    for(let i=0;i<n;i++){
      const start=performance.now();
      keypadExpr='12.50';
      await saveTx(i===n-1?'close':'again');
      document.body.getBoundingClientRect();
      times.push(performance.now()-start);
    }
    return times.sort((a,b)=>a-b);
  },additions);
  assert.equal(await p.evaluate(()=>db.transactions.length),size+additions);
  const afterEntryMiB=await memory();
  const statsMs=await p.evaluate(async()=>{
    const start=performance.now();
    await switchTab('stats');
    document.body.getBoundingClientRect();
    return Math.round(performance.now()-start);
  });
  const statsMiB=await memory();
  await client.send('Page.setWebLifecycleState',{state:'frozen'});
  await client.send('Page.setWebLifecycleState',{state:'active'});
  await p.evaluate(()=>switchTab('home'));
  const resumedMiB=await memory();
  console.log(JSON.stringify({size,additions,readyMs,homeRows,saveMedianMs:Math.round(values[Math.floor(additions/2)]),
    saveP95Ms:Math.round(values[Math.ceil(additions*.95)-1]),statsMs,initialMiB,afterEntryMiB,statsMiB,resumedMiB}));
});
