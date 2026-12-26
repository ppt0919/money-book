'use strict';

const Updates = (() => {
  const repo='ppt0919/money-book';
  const releases='https://github.com/'+repo+'/releases';
  const catalog='https://raw.githubusercontent.com/'+repo+'/refs/heads/codex/updates/android.json';
  const publicKey='__MONEYBOOK_PUBLIC_KEY__';
  const build=Number('__MONEYBOOK_RESOURCE__') || 0;
  const updater=Platform.plugins.CapacitorUpdater;
  const canDownload=Platform.android && !!updater && publicKey.startsWith('M');
  const read=k=>localStorage.getItem('update.'+k);
  const write=(k,v)=>localStorage.setItem('update.'+k,v);
  const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  let busy=false, message='', offer, timer;
  const auto=()=>read('auto')!=='off';
  const wifi=()=>read('wifi')!=='off';
  const download=()=>read('download')==='on';

  // web-1 was built against native bridge methods that have since been removed.
  const failedKey=()=> 'failed.'+APP_VERSION;
  const newerBuild=n=>Number.isSafeInteger(n) && n>Math.max(build,Number(read(failedKey()))||0,
    APP_VERSION==='0.03'?1:0);
  async function readRollback(){
    if(!updater.getFailedUpdate)return;
    const event=await updater.getFailedUpdate();
    const match=/^web-(\d+)$/.exec(event?.bundle?.version);
    if(!match)return;
    const failed=Number(match[1]);
    if(!Number.isSafeInteger(failed) || failed<=build)return;
    write(failedKey(),Math.max(failed,Number(read(failedKey()))||0));
    localStorage.removeItem('update.offer');
    message='资源 '+failed+' 启动失败，已回到可用版本';
  }

  function compare(tag,other=APP_VERSION){
    const parts=tag.replace(/^v/,'').split('.').map(Number);
    const current=other.replace(/^v/,'').split('.').map(Number);
    for(let i=0;i<Math.max(parts.length,current.length);i++){
      const diff=(parts[i]||0)-(current[i]||0);
      if(diff)return diff;
    }
    return 0;
  }
  const apk=r=>/^v?\d+(?:\.\d+)+$/.test(r.tag_name) && r.assets?.some(a=>/\.apk$/i.test(a.name));
  async function request(url){
    const response=await fetch(url,{
      credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal:AbortSignal.timeout(8000)
    });
    if(!response.ok)throw Error('network');
    return response.json();
  }
  async function getReleases(){
    let page;
    try {
      const data=await request('https://api.github.com/repos/'+repo+'/releases?per_page=100');
      if(!Array.isArray(data))throw Error('releases');
      page=data.filter(r=>!r.draft&&!r.prerelease);
      if(data.length<100 || page.some(apk))return {all:page};
    } catch { /* Retry from the public index when the API is unavailable. */ }
    const index=await request(catalog);
    if(index?.format!==1 || index.app!=='com.kern.moneybook' || index.target!=='android' ||
       !Array.isArray(index.releases) || !index.releases.length)throw Error('catalog');
    const mirror=index.releases.filter(r=>!r.draft&&!r.prerelease);
    return {all:[...(page||[]),...mirror],fallback:true};
  }
  async function signed(raw){
    const [payload,signature]=raw.split('.');
    const key=await crypto.subtle.importKey('spki',bytes(publicKey),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,bytes(signature),bytes(payload)))
      throw Error('signature');
    const info=JSON.parse(new TextDecoder().decode(bytes(payload)));
    if(info.app!=='com.kern.moneybook' || info.target!=='android' || info.native!==APP_VERSION ||
       info.schema!==SCHEMA_VERSION || info.type!=='resources' || !Number.isSafeInteger(info.build) ||
       !/^[a-f0-9]{64}$/.test(info.sha256) || info.url!==releases+'/download/web-'+info.build+'/web.zip')
      throw Error('incompatible');
    return info;
  }
  async function stage(candidate){
    if(!candidate || busy || !canDownload || read('pending'))return;
    busy=true;
    try{
      const info=await signed(candidate.raw);
      if(!newerBuild(info.build))throw Error('stale');
      const network=await Platform.plugins.Network.getStatus();
      if(!network.connected || (wifi() && network.connectionType!=='wifi')){
        message='等待可用网络或 Wi-Fi';return;
      }
      message='正在下载并校验资源…';refresh();
      const bundle=await updater.download({url:info.url,version:'web-'+info.build,checksum:info.sha256});
      if(!bundle.id || bundle.checksum!==info.sha256)throw Error('checksum');
      write('pending',JSON.stringify({id:bundle.id,raw:candidate.raw}));
      localStorage.removeItem("update.offer");
      message='已验证资源 '+info.build+'，请完全退出应用后重新打开';offer=null;
    } catch {message='资源下载或校验失败，继续使用当前版本';}
    finally {busy=false;refresh();}
  }
  async function activate(){
    if(!canDownload)return false;
    try {
      await readRollback();
      if(!read('pending'))return false;
      const pending=JSON.parse(read('pending'));
      localStorage.removeItem('update.pending');
      const info=await signed(pending.raw);
      if(!newerBuild(info.build))return false;
      const {bundles}=await updater.list();
      if(!bundles.some(b=>b.id===pending.id && b.checksum===info.sha256 && !['error','deleted','deleting'].includes(b.status)))throw Error('bundle');
      await updater.set({id:pending.id});
      return true;
    } catch {message='资源未能应用，已保留当前版本';return false;}
  }
  function refresh(){if(document.querySelector('#checkNow'))page();}
  async function check(manual=false){
    if(busy || (!manual && (!auto() || document.hidden || !navigator.onLine || read('day')===todayStr())))return;
    busy=true;message='正在检查…';refresh();
    try {
      const {all,fallback}=await getReleases();
      if(!manual&&!auto()){message='已关闭自动检查';return;}
      const latest=all.filter(apk).sort((a,b)=>compare(b.tag_name,a.tag_name))[0];
      const native=Platform.android && latest && compare(latest.tag_name)>0 ? latest : null;
      const resource=canDownload && !read('pending') && all.filter(r=>/^web-\d+$/.test(r.tag_name) &&
        newerBuild(Number(r.tag_name.slice(4))) && r.assets?.some(a=>a.name==='web.zip') &&
        r.body?.includes('moneybook-'+APP_VERSION+':'))
        .sort((a,b)=>Number(b.tag_name.slice(4))-Number(a.tag_name.slice(4)))[0];
      let next=null;
      if(native) {
        next={release:native.tag_name,notes:String(native.body||'请确认安装包及版本说明').slice(0,1500)};
        message='发现新版本 '+native.tag_name;
      } else if(resource){
        const raw=resource.body.split('moneybook-'+APP_VERSION+':')[1].trim().split(/\s/)[0];
        const info=await signed(raw);
        if('web-'+info.build!==resource.tag_name)throw Error('version');
        next={raw,build:info.build,notes:info.notes};
        message='发现资源更新 '+build+' → '+info.build;
      } else if(!Platform.android){
        message=latest?'Android 最新发布 '+latest.tag_name+'，仅供查看':'暂无 Android 发布';
      } else if(read('pending'))message='资源已就绪，下次启动时应用';
      else if(Number(read(failedKey()))>build)message='上次更新已回退，等待新版本';
      else message=fallback?'暂未发现更新':'已是最新版本';
      if(fallback)message+='（备用清单）';
      offer=next;
      clearTimeout(timer);
      write('time',Date.now());write('day',todayStr());
      write('offer',JSON.stringify(offer));
      if(offer && !manual && !isEntering())toast(message+'，请在关于应用中查看');
    } catch {
      offer=null;localStorage.removeItem('update.offer');
      message='检查失败，请稍后重试';
      clearTimeout(timer);timer=setTimeout(()=>check(),15*60000);
      return;
    } finally {busy=false;refresh();}
    if(offer?.raw && auto() && download() && !read('pending') && read('day')===todayStr())await stage(offer);
  }
  function page(){
    const toggle=(id,label,on,disabled=false)=>`<label class="card mt8" style="display:flex;justify-content:space-between">${label}<input type="checkbox" id="${id}" ${on?'checked':''} ${disabled?'disabled':''}></label>`;
    const channels=Platform.android?toggle('download','自动下载兼容资源',download() && canDownload,!canDownload)
      +toggle('wifi','仅通过 Wi-Fi 下载',wifi(),!canDownload):'';
    const hint=Platform.android?(canDownload?'资源版本 '+build+'。':'当前渠道未启用签名资源下载。')
      :Platform.ios?'iOS 需通过原安装渠道更新。此处仅显示 Android 发布信息。':'网页版刷新时加载新资源。此处仅显示 Android 发布信息。';
    settingsShell('版本更新',`<div class="settings-note">当前版本 v${APP_VERSION} · 上次成功检查 ${read('time')?new Date(Number(read('time'))).toLocaleString():'暂无'}</div>
      ${toggle('auto','每天自动检查',auto())}
      ${channels}
      <p class="settings-note">检查时只请求 GitHub 公开版本信息。${hint}</p>
      <button id="checkNow" class="btn btn-primary btn-block" ${busy?'disabled':''}>立即检查</button>
      <p role="status" class="settings-note">${escapeHtml(message)}</p>
      ${offer?'<div class="card" style="white-space:pre-wrap;overflow-wrap:anywhere">'+escapeHtml(offer.notes||'有更新')+'</div><button class="btn btn-primary btn-block" id="installUpdate"'+(busy?' disabled':'')+'>'+(offer.raw?'下载更新':'备份后查看新版本')+'</button><button class="btn btn-ghost btn-block" data-close>稍后更新</button>':''}`);
    for(const key of (Platform.android?['auto','download','wifi']:['auto']))document.getElementById(key).onchange=e=>{
      write(key,e.target.checked?'on':'off');
      if(key==='auto'&&auto())check();
      if(key!=='auto' && auto() && offer?.raw && download())stage(offer);
    };
    document.querySelector('#checkNow').onclick=()=>check(true);
    const btn=document.querySelector('#installUpdate');
    if(btn)btn.onclick=async()=>{
      if(!offer || busy)return;
      if(offer.raw)return stage(offer);
      const release=offer.release;
      if(!Platform.android || !await BookStore.backup('migration',true))return;
      window.open(releases+'/tag/'+encodeURIComponent(release),'_blank','noopener,noreferrer');
    };
  }
  function init(){
    if(Platform.native)updater?.notifyAppReady().catch(()=>toast('资源启动确认失败'));
    if(message)toast(message);
    try {offer=JSON.parse(read('offer'));}catch{}
    if(offer?.raw && (!canDownload || !newerBuild(offer.build) || read('pending')))offer=null;
    if(offer?.release && (!Platform.android || compare(offer.release)<=0))offer=null;
    if(offer)message=offer.raw?'有可用资源更新':'发现新版本 '+offer.release;
    if(read('pending'))message='资源已就绪，下次启动时应用';
    const resume=()=>{
      check();
      if(!document.hidden && auto() && download() && offer?.raw && !read('pending'))stage(offer);
    };
    window.addEventListener('online',resume);
    document.addEventListener('visibilitychange',resume);
    if(Platform.android)Platform.plugins.Network.addListener('networkStatusChange',resume);
    setTimeout(resume,1000);
  }
  return {init,page,check,activate};
})();
