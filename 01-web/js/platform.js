'use strict';

// All platform operations are optional except durable storage on native installs.
const Platform = (() => {
  const cap = window.Capacitor;
  const plugins = cap?.Plugins || {};
  const native = !!cap?.isNativePlatform();
  const android = native && cap.getPlatform()==='android';
  const ios = native && cap.getPlatform()==='ios';
  const bridge = window.NativeBridge;
  if(android && bridge?.setSystemBars){
    // Android reports physical pixels. Replace CSS env() values rather than adding them.
    window.onBookInsets=(top,bottom)=>{
      const style=document.documentElement.style;
      const scale=window.devicePixelRatio || 1;
      style.setProperty('--safe-top',top/scale+'px');
      style.setProperty('--safe-bottom',bottom/scale+'px');
    };
  }
  function setSystemBars(dark){
    if(android)bridge?.setSystemBars?.(dark);
  }
  async function prepare(){
    if(!android || localStorage.getItem('mb.migrated')) return;
    bridge.startLegacyRead();
    for(let i=0;i<200;i++){
      const raw=bridge.legacyData();
      if(raw!=null){
        const old=JSON.parse(raw);
        if(!old || Array.isArray(old)) throw Error('旧数据读取失败');
        for(const [key,value] of Object.entries(old))
          if(localStorage.getItem(key)===null) localStorage.setItem(key,value);
        applyTheme(getThemePref());
        return;
      }
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error('读取旧账本超时');
  }
  async function exportFile(blob,filename) {
    const {uri}=await plugins.Filesystem.writeFile({
      directory:'CACHE',encoding:'utf8',path:filename,data:await blob.text()
    });
    await plugins.Share.share({url:uri});
  }
  const notifications=plugins.LocalNotifications;
  let scheduled='';
  async function reminders() {
    if(localStorage.getItem('mb.reminders')!=='1') return;
    const items=db.recurring.filter(r=>r.ledgerId===db.currentLedger && r.nextDate)
      .map(r=>new Date(r.nextDate+'T09:00:00')).filter(d=>d>Date.now())
      .sort((a,b)=>a-b).slice(0,60).map((at,i)=>({
        id:i+1,title:'小鳄有余',body:'有周期账单到期，请打开账本查看。',schedule:{at}
      }));
    if(JSON.stringify(items)===scheduled)return;
    const pending=await notifications.getPending();
    if(pending.notifications.length)await notifications.cancel(pending);
    if(items.length)await notifications.schedule({notifications:items});
    scheduled=JSON.stringify(items);
  }
  function reminderSettings() {
    const on=localStorage.getItem('mb.reminders')==='1';
    settingsShell('周期提醒','<p>到期日早上 9 点提醒当前账本最近 60 项账单。</p><button class="btn btn-primary" id="iosNotify">'+(on?'关闭':'开启')+'提醒</button>');
    document.querySelector('#iosNotify').onclick=async()=>{
      if(!on && (await notifications.requestPermissions()).display!=='granted')return toast('请在系统设置中允许通知');
      localStorage.setItem('mb.reminders',on?'0':'1');
      scheduled='';
      if(on) await notifications.cancel(await notifications.getPending());
      else await reminders();
      reminderSettings();
    };
  }

  function resume(){
    if(!android || document.hidden)return;
    if(writing){setTimeout(resume,350);return;}
    if(bridge.takeAction()==='entry' && !isEntering())openAddTx();
  }
  function ready(){
    if(native)syncRecurringToNative();
    if(ios){
      window.onBookResume=async()=>{
        if((await plugins.BookStorage.takeAction()).entry && !isEntering())openAddTx();
      };
      window.onBookResume();
    }
    if(android){
      plugins.App.addListener('backButton',()=>{
        if(writing)return;
        if(!modalRoot.classList.contains('hidden')) {keepDraft();closeModal();}
        else if(activeTab!=='home')switchTab('home');
        else plugins.App.exitApp();
      });
      window.onBookResume=resume;
      document.addEventListener('visibilitychange',resume);
      resume();
    }
    const url=new URL(location.href);
    if(url.searchParams.get('action')==='entry'){
      url.searchParams.delete('action');
      history.replaceState(null,'',url);
      openAddTx();
    }
  }
  return {native,android,ios,prepare,ready,plugins,bridge,setSystemBars,reminders,reminderSettings,exportFile};
})();
