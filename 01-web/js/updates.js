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
  // Do not silently opt users who allowed manual cellular downloads into mobile data use.
  const download=()=>read('download')==null ? wifi() : read('download')==='on';
  const filename=tag=>'MoneyBook-'+tag+'-universal.apk';
  const sizeLabel=size=>Number.isSafeInteger(size) && size>0
    ? ' · '+(size<1048576?Math.ceil(size/1024)+' KB':(size/1048576).toFixed(2)+' MB'):'';
  let downloading='', progress=null, retry=false;
  function onProgress({percent,bundle}){
    if(!downloading || (bundle?.version && bundle.version!==downloading) || !Number.isFinite(percent))return;
    progress=Math.min(100,Math.max(progress||0,Math.round(percent)));
    const bar=document.querySelector('#updateProgress');
    if(!bar)return;
    bar.value=progress;
    document.querySelector('#updatePercent').textContent=progress===100?'正在校验…':progress+'%';
  }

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
  async function stage(candidate,automatic=false){
    if(!candidate || busy || !canDownload || read('pending'))return;
    busy=true;retry=false;
    let ready=false;
    try{
      const info=await signed(candidate.raw);
      if(!newerBuild(info.build))throw Error('stale');
      const network=await Platform.plugins.Network.getStatus();
      if(automatic && (!auto() || !download() || document.hidden))return;
      if(!network.connected || (wifi() && network.connectionType!=='wifi')){
        message=network.connected?'等待连接 Wi-Fi':'网络不可用，连接后再试';return;
      }
      downloading='web-'+info.build;progress=null;
      message='正在下载并校验资源…';refresh();
      const bundle=await updater.download({url:info.url,version:'web-'+info.build,checksum:info.sha256});
      if(!bundle.id || bundle.checksum!==info.sha256)throw Error('checksum');
      write('pending',JSON.stringify({id:bundle.id,raw:candidate.raw}));
      localStorage.removeItem("update.offer");
      message='已验证资源 '+info.build+'，请完全退出应用后重新打开';offer=null;
      ready=true;
    } catch {
      retry=true;message='下载或校验失败，当前版本仍可使用';
    } finally {busy=false;downloading='';progress=null;refresh();}
    if(ready && Platform.native && !document.querySelector('#checkNow') && !isEntering())toast(message);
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
    busy=true;retry=false;message='正在检查…';refresh();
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
        const file=native.assets.find(a=>a.name===filename(native.tag_name));
        next={release:native.tag_name,universal:!!file,size:file?.size,notes:String(native.body||'请确认安装包及版本说明').slice(0,1500)};
        message='发现新版本 '+native.tag_name;
      } else if(resource){
        const raw=resource.body.split('moneybook-'+APP_VERSION+':')[1].trim().split(/\s/)[0];
        const info=await signed(raw);
        if('web-'+info.build!==resource.tag_name)throw Error('version');
        next={raw,build:info.build,notes:info.notes,size:resource.assets.find(a=>a.name==='web.zip').size};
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
      if(offer && !manual && !(offer.raw && download()) && !document.querySelector('#checkNow') && !isEntering())
        toast(message+'，请在「我的 → 检查更新」查看');
    } catch {
      offer=null;localStorage.removeItem('update.offer');
      message='检查失败，请稍后重试';
      clearTimeout(timer);timer=setTimeout(()=>check(),15*60000);
      return;
    } finally {busy=false;refresh();}
    if(offer?.raw && auto() && download() && !read('pending') && read('day')===todayStr())await stage(offer,true);
  }
  async function openPackage(direct){
    if(!Platform.android || !offer?.release || busy)return;
    const tag=offer.release;
    busy=true;message='正在备份账本…';refresh();
    try{
      if(!await BookStore.backup('migration',true)){
        message='本地备份失败，已暂停更新';return;
      }
      if(!document.querySelector('#checkNow')){message='已备份，可继续更新';return;}
      const url=direct?releases+'/download/'+tag+'/'+filename(tag):releases+'/tag/'+tag;
      window.open(url,'_blank','noopener,noreferrer');
      message=direct?'请在浏览器中查看下载，下载完成后打开 APK':'请在发布页查看安装包';
    } catch {message='备份或打开链接失败，请重试';}
    finally {busy=false;refresh();}
  }
  function page(){
    const disabled=busy?'disabled':'';
    const toggle=(id,label,on,locked=false)=>`<label>${label}<input type="checkbox" role="switch" id="${id}" ${on?'checked':''} ${locked?'disabled':''}></label>`;
    const channels=Platform.android?toggle('download','自动下载小更新',download() && canDownload,!canDownload)
      +toggle('wifi','仅在 Wi-Fi 下下载小更新',wifi(),!canDownload):'';
    const hint=Platform.android?(canDownload?'小更新通过校验后，完全退出应用再打开即可生效。安装新版 APK 需你确认。':'当前渠道未启用签名资源下载。')
      :Platform.ios?'iOS 需通过原安装渠道更新。此处仅显示 Android 发布信息。':'网页版刷新时加载新资源。此处仅显示 Android 发布信息。';
    const title=offer?.raw?'小更新 · 资源 '+offer.build:'新版应用 '+offer?.release;
    const action=offer?.raw?(retry?'重新下载':'下载更新'):offer?.universal?'备份并下载通用 APK':'备份后查看新版本';
    const last=read('time')?new Date(Number(read('time'))).toLocaleString():'暂无';
    const progressBar=downloading?`<div class="update-progress">
      <progress id="updateProgress" aria-label="下载进度" max="100" ${progress===null?'':'value="'+progress+'"'}></progress>
      <b id="updatePercent">${progress===null?'连接中…':progress===100?'正在校验…':progress+'%'}</b></div>
      <small>可以继续记账，稍后回来查看进度。</small>`:'';
    const details=offer?`<section class="card update-details">
      <strong>${escapeHtml(title)}${sizeLabel(offer.size)}</strong>
      <div class="update-notes">${escapeHtml(offer.notes||'有更新')}</div>
      ${offer.universal?'<small>浏览器将下载通用安装包。请保留原应用，按系统提示覆盖安装。</small>':''}
      ${progressBar||`<button class="btn btn-primary btn-block" id="installUpdate" ${disabled}>${action}</button>`}
      ${offer.universal?`<button class="btn btn-block" id="releasePage" ${disabled}>查看发布页</button>`:''}
      <button class="btn btn-ghost btn-block" data-close>${downloading?'后台下载，继续记账':'稍后更新'}</button>
    </section>`:'';
    settingsShell('版本更新',`<div class="updates">
      <section class="card update-current">
        <div><strong>v${APP_VERSION}${canDownload?' · 资源版本 '+build:''}</strong>
          <button id="checkNow" class="btn ${offer?'btn-ghost':'btn-primary'}" ${disabled}>立即检查</button></div>
        <small>上次成功检查 ${escapeHtml(last)}</small>
        <div role="status">${escapeHtml(message)}</div>
      </section>
      ${details}
      <section class="card update-options">${toggle('auto','每天自动检查',auto())}${channels}</section>
      <small>${hint}检查时只请求 GitHub 公开版本信息。</small>
    </div>`);
    for(const key of (Platform.android?['auto','download','wifi']:['auto']))document.getElementById(key).onchange=e=>{
      if(key==='wifi' && read('download')==null)write('download',download()?'on':'off');
      write(key,e.target.checked?'on':'off');
      if(key==='auto' && auto())check();
      if(auto() && offer?.raw && download())stage(offer,true);
    };
    document.querySelector('#checkNow').onclick=()=>check(true);
    const btn=document.querySelector('#installUpdate');
    if(btn)btn.onclick=()=>offer?.raw?stage(offer):openPackage(offer?.universal);
    const link=document.querySelector('#releasePage');
    if(link)link.onclick=()=>openPackage(false);
  }
  function init(){
    if(canDownload)updater.addListener?.('download',onProgress)?.catch?.(()=>{});
    if(Platform.native)updater?.notifyAppReady().catch(()=>toast('资源启动确认失败'));
    if(message)toast(message);
    try {offer=JSON.parse(read('offer'));}catch{}
    if(offer?.raw && (!canDownload || !newerBuild(offer.build) || read('pending')))offer=null;
    if(offer?.release && (!Platform.android || !/^v?\d+(?:\.\d+)+$/.test(offer.release) || compare(offer.release)<=0))offer=null;
    if(offer)message=offer.raw?'有可用资源更新':'发现新版本 '+offer.release;
    if(read('pending'))message='资源已就绪，下次启动时应用';
    const resume=()=>{
      check();
      if(!document.hidden && auto() && download() && offer?.raw && !read('pending') && !retry)stage(offer,true);
    };
    window.addEventListener('online',resume);
    document.addEventListener('visibilitychange',resume);
    if(Platform.android)Platform.plugins.Network.addListener('networkStatusChange',resume);
    setTimeout(resume,1000);
  }
  return {init,page,check,activate};
})();
