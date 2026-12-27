'use strict';

const LedgerProfile = (() => {
  const defaultAvatar='assets/icons/avatar.svg';
  const key=id=>'mb.profile:'+id;
  const size=256;

  function read(){
    let stored;
    try{stored=JSON.parse(ledgerPref('profile','null'));}catch{}
    return {
      nickname:typeof stored?.nickname==='string' && stored.nickname || ledgerPref('nickname','小余'),
      avatar:typeof stored?.avatar==='string' && /^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(stored.avatar)
        ? stored.avatar : defaultAvatar
    };
  }

  function forget(id){
    try{
      localStorage.removeItem(key(id));
      localStorage.removeItem('mb.nickname:'+id);
    }catch{toast('本机个人资料未能清除');}
  }

  // 只在选图期间使用原图。缩小工作画布，拖动时不再反复解码大图。
  async function loadPhoto(file){
    if(file.type && !/^image\/(jpeg|png|webp|gif|bmp|avif|heic|heif|pjpeg|jpg)$/i.test(file.type))
      throw Error('请选择相册里的照片');
    const url=URL.createObjectURL(file);
    try{
      const img=new Image();
      img.src=url;
      await img.decode();
      const scale=Math.min(1,2048/Math.max(img.naturalWidth,img.naturalHeight));
      const source=document.createElement('canvas');
      source.width=Math.max(1,Math.round(img.naturalWidth*scale));
      source.height=Math.max(1,Math.round(img.naturalHeight*scale));
      const ctx=source.getContext('2d');
      ctx.imageSmoothingQuality='high';
      ctx.drawImage(img,0,0,source.width,source.height);
      return source;
    }catch{
      throw Error('这张照片无法读取，请换一张 JPG 或 PNG 图片');
    }finally{
      URL.revokeObjectURL(url);
    }
  }

  function cropper(canvas,zoom){
    const ctx=canvas.getContext('2d');
    const fingers=new Map();
    let photo,x,y,scale;
    const clamp=(value,lo,hi)=>Math.min(hi,Math.max(lo,value));
    function draw(){
      // x、y 是裁剪框中心在工作画布中的坐标。拖到边界时保持圆内填满。
      const side=Math.min(photo.width,photo.height)/scale;
      x=clamp(x,side/2,photo.width-side/2);
      y=clamp(y,side/2,photo.height-side/2);
      ctx.fillStyle='#fff';
      ctx.fillRect(0,0,size,size);
      ctx.save();
      ctx.beginPath();
      ctx.arc(size/2,size/2,size/2,0,2*Math.PI);
      ctx.clip();
      ctx.imageSmoothingQuality='high';
      ctx.drawImage(photo,x-side/2,y-side/2,side,side,0,0,size,size);
      ctx.restore();
      zoom.value=String(scale);
    }
    function reset(){
      if(!photo)return;
      scale=1;x=photo.width/2;y=photo.height/2;
      draw();
    }
    zoom.oninput=()=>{scale=Number(zoom.value);draw();};
    function gesture(){
      const [a,b]=fingers.values();
      return b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,distance:Math.hypot(a.x-b.x,a.y-b.y)}:a;
    }
    canvas.onpointerdown=e=>{
      if(!photo || fingers.size>=2 || e.button!==0)return;
      canvas.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    };
    canvas.onpointermove=e=>{
      if(!fingers.has(e.pointerId))return;
      const before=gesture();
      fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
      const after=gesture();
      const rect=canvas.getBoundingClientRect();
      const unit=Math.min(photo.width,photo.height)/rect.width;
      const old=scale;
      if(before.distance)scale=clamp(old*after.distance/before.distance,1,5);
      // 双指缩放时以指间中点为锚，单指时等价于平移。
      const cx=rect.left+rect.width/2,cy=rect.top+rect.height/2;
      x+=unit*((before.x-cx)/old-(after.x-cx)/scale);
      y+=unit*((before.y-cy)/old-(after.y-cy)/scale);
      draw();
    };
    canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>fingers.delete(e.pointerId);
    return {
      set(source){
        fingers.clear();photo=source;
        if(photo)reset();
        else ctx.clearRect(0,0,size,size);
      },
      reset,
      encode(){
        const data=canvas.toDataURL('image/jpeg',.86);
        if(!data.startsWith('data:image/jpeg;base64,'))throw Error('头像处理失败');
        return data;
      }
    };
  }

  function edit(focusName=false){
    const ledger=db.currentLedger;
    const original=read();
    openModal(`
      <form id="profileForm" autocomplete="off">
        <div class="grip"></div>
        <div class="profile-top"><button type="button" data-close>取消</button><h2>编辑个人资料</h2>
          <button type="submit" id="saveProfile">保存</button></div>
        <div class="profile-ledger">仅用于「${escapeHtml(currentLedger().name)}」</div>
        <div class="portrait">
          <img alt="当前头像" id="avatarPreview" src="${original.avatar}">
          <canvas id="avatarCrop" width="${size}" height="${size}" aria-label="拖动调整头像位置，双指缩放" hidden></canvas>
        </div>
        <div id="cropTools" hidden>
          <div class="zoom-row">
            ${ledgerIcon('minus',16)}
            <input id="avatarZoom" aria-label="缩放头像" type="range" min="1" max="5" step=".01" value="1">
            ${ledgerIcon('plus',16)}
          </div>
          <div class="crop-help">拖动调整位置，双指缩放<button type="button" id="resetCrop">重新居中</button></div>
        </div>
        <input type="file" id="avatarFile" accept="image/*" hidden>
        <div class="profile-actions">
          <button type="button" id="chooseAvatar">${ledgerIcon('photo',18)}从相册选择</button>
          <button type="button" id="defaultAvatar" ${original.avatar===defaultAvatar?'disabled':''}>恢复默认头像</button>
        </div>
        <label for="profileName">昵称</label>
        <input id="profileName" class="input" type="text" enterkeyhint="done" placeholder="输入昵称" value="${escapeHtml(original.nickname)}">
        <div id="profileStatus" role="status" aria-live="polite">头像和昵称只保存在本机。</div>
      </form>`,'profile-sheet');
    const form=modalRoot.querySelector('#profileForm');
    const get=id=>form.querySelector('#'+id);
    const picker=get('avatarFile'), preview=get('avatarPreview'), crop=get('avatarCrop');
    const choose=get('chooseAvatar'), restore=get('defaultAvatar'), saveBtn=get('saveProfile');
    const status=get('profileStatus'),name=get('profileName');
    const editor=cropper(crop,get('avatarZoom'));
    let avatar=original.avatar;
    function message(text,error=false){
      status.textContent=text;status.classList.toggle('profile-error',error);
    }
    function display(source){
      editor.set(source);
      preview.hidden=!!source;
      crop.hidden=get('cropTools').hidden=!source;
      restore.disabled=!source && avatar===defaultAvatar;
      message('头像和昵称只保存在本机。');
    }
    choose.onclick=()=>picker.click();
    get('resetCrop').onclick=editor.reset;
    restore.onclick=()=>{
      avatar=defaultAvatar;preview.src=avatar;display(null);
    };
    picker.onchange=async()=>{
      const file=picker.files[0];
      if(!file)return;
      picker.value='';
      saveBtn.disabled=choose.disabled=restore.disabled=true;
      message('正在读取照片…');
      try{
        const source=await loadPhoto(file);
        if(form.isConnected)display(source);
      }catch(error){
        message(error.message,true);
      }finally{
        saveBtn.disabled=choose.disabled=false;
        restore.disabled=crop.hidden && avatar===defaultAvatar;
      }
    };
    form.onsubmit=e=>{
      e.preventDefault();
      if(saveBtn.disabled || !form.isConnected)return;
      if(db.currentLedger!==ledger){closeModal();return toast('账本已切换，请重新编辑');}
      const nickname=name.value.trim();
      if(!nickname || [...nickname].length>16){
        name.focus();return message('昵称需要 1 至 16 个字',true);
      }
      try{
        const result=crop.hidden?avatar:editor.encode();
        // 单次写入，空间不足时头像和昵称同时保留原值。
        localStorage.setItem(key(ledger),JSON.stringify({nickname,avatar:result===defaultAvatar?'':result}));
      }catch{
        return message('保存失败，请检查本机存储空间后重试',true);
      }
      closeModal();render();toast('个人资料已保存');
    };
    if(focusName){name.focus();name.select();}
  }
  return {read,edit,forget};
})();
