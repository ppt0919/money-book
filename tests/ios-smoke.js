// Injected only into an isolated simulator's test build by ios-smoke.sh.
localStorage.setItem('update.auto','off');
window.addEventListener('load',()=>{
  const timer=setInterval(async()=>{
    if(!document.querySelector('#app[data-screen]'))return;
    clearInterval(timer);
    const status=async msg=>Platform.plugins.Filesystem.writeFile({directory:'DOCUMENTS',path:'qa.txt',data:msg,encoding:'utf8'});
    try {
      if(BookStore.medium!=='SQLite')throw Error('wrong driver');
      if(!db.transactions.length){
        openAddTx();
        for(const digit of '13.50')document.querySelector('[data-k="'+digit+'"]').click();
        await saveTx('close');
        await switchTab('stats');
        if(!document.querySelector('#view').textContent.includes('13.5'))throw Error('stats');
        await BookStore.backup('day',true);
        await status('first');
      }else{
        if(db.transactions.length!==1||db.transactions[0].amount!==13.5)throw Error('persistence');
        const incoming=BookStore.snapshots()[0].data;
        clearCurrentLedger();
        if(!await save())throw Error('clear');
        replaceCurrentLedger(currentLedgerSlice(incoming));
        if(!await save()||db.transactions[0].amount!==13.5)throw Error('restore');
        await switchTab('home');
        await status('second');
      }
    }catch(e){await status('error '+e.message);}
  },300);
});
