import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,tab,old,modalClosed} from './browser.mjs';

async function setup(t,width=390,height=844){
  const p=await fixture(t,old,'',{viewport:{width,height},reducedMotion:'reduce',isMobile:true,hasTouch:true,deviceScaleFactor:2});
  await p.evaluate(()=>setLedgerPref('nickname','原昵称'));
  await tab(p,'me');
  return p;
}

async function photo(p){
  // 三个色块便于判断裁剪框选中的是横图的哪一部分。
  const png=await p.evaluate(()=>{
    const canvas=document.createElement('canvas');
    canvas.width=900;canvas.height=300;
    const ctx=canvas.getContext('2d');
    ['#f43f40','#18c582','#2755e5'].forEach((color,i)=>{
      ctx.fillStyle=color;ctx.fillRect(i*300,0,300,300);
    });
    return canvas.toDataURL().split(',')[1];
  });
  const wait=p.waitForEvent('filechooser');
  await p.click('#chooseAvatar');
  const chooser=await wait;
  assert.equal(chooser.isMultiple(),false);
  await chooser.setFiles({name:'test.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await p.waitForSelector('#avatarCrop');
}
const avatar=p=>p.getAttribute('#editAvatar img','src');
async function color(p){
  return p.evaluate(()=>Array.from(document.querySelector('#avatarCrop').getContext('2d').getImageData(128,128,1,1).data).slice(0,3));
}
async function change(p,id){
  await p.click('.menu [data-me-nav=ledgers]');await p.click('[data-ledger='+id+']');await modalClosed(p);
}

test('相册选图、平移与双指缩放、保存和离线重开，两个账本的昵称头像彼此独立',async t=>{
  const p=await setup(t);
  assert.equal(await p.innerText('.identity h2'),'原昵称');
  assert.equal(await p.evaluate(async()=>{const img=document.querySelector('#editAvatar img');await img.decode();return !!img.naturalWidth}),true);
  await p.click('#editAvatar');await photo(p);
  assert.deepEqual(await color(p),[24,197,130]);
  const box=await p.locator('#avatarCrop').boundingBox();
  const x=box.x+box.width/2,y=box.y+box.height/2;
  const c=await p.context().newCDPSession(p);
  const touch=(type,offset)=>c.send('Input.dispatchTouchEvent',{type,touchPoints:offset?[{x:x-offset,y,id:1},{x:x+offset,y,id:2}]:[]});
  await touch('touchStart',20);await touch('touchMove',48);await touch('touchEnd');
  await p.waitForFunction(()=>Number(document.querySelector('#avatarZoom').value)>2);
  await p.click('#resetCrop');
  assert.equal(await p.inputValue('#avatarZoom'),'1');
  await p.mouse.move(x,y);await p.mouse.down();
  await p.mouse.move(x-box.width*.9,y,{steps:6});await p.mouse.up();
  assert.deepEqual(await color(p),[39,85,229]);
  await p.locator('#avatarZoom').press('End');
  assert.equal(await p.inputValue('#avatarZoom'),'5');
  await p.fill('#profileName','第一本');await p.click('#saveProfile');
  const first=await avatar(p);
  assert.match(first,/^data:image\/jpeg;base64,/);
  const pixel=await p.evaluate(async()=>{
    const img=document.querySelector('#editAvatar img');
    await img.decode();
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    ctx.drawImage(img,0,0);
    return [img.naturalWidth,img.naturalHeight,ctx.getImageData(128,128,1,1).data[2],ctx.getImageData(0,0,1,1).data[0]];
  });
  assert.deepEqual(pixel.slice(0,2),[256,256]);assert.ok(pixel[2]>210 && pixel[3]>245);
  assert.equal(await p.evaluate(()=>JSON.stringify(buildBackup()).includes('data:image/')),false);
  await change(p,'second');
  assert.equal(await p.innerText('.identity h2'),'小余');assert.equal(await avatar(p),'assets/icons/avatar.svg');
  await p.click('#editNickname');await photo(p);await p.fill('#profileName','第二本');await p.click('#saveProfile');
  const second=await avatar(p);
  assert.notEqual(first,second);
  await change(p,'first');
  await p.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await p.context().setOffline(true);await p.reload();await tab(p,'me');
  assert.equal(await avatar(p),first);assert.equal(await p.innerText('.identity h2'),'第一本');
  await p.click('#editAvatar');await p.click('#defaultAvatar');await p.click('[data-close]');
  assert.equal(await avatar(p),first);
  await p.click('#editAvatar');await p.click('#defaultAvatar');await p.click('#saveProfile');
  assert.equal(await avatar(p),'assets/icons/avatar.svg');
  assert.equal(await p.innerText('.identity h2'),'第一本');
  await change(p,'second');
  assert.equal(await avatar(p),second);assert.equal(await p.innerText('.identity h2'),'第二本');
});

test('取消、无效图片及本地空间不足不覆盖资料，窄屏深色可重试，删除账本时移除该资料',async t=>{
  const p=await setup(t,320,568);
  await p.evaluate(()=>setThemePref('dark'));
  await p.click('#editAvatar');await photo(p);
  await p.fill('#profileName','取消');await p.click('.modal-backdrop',{position:{x:10,y:10}});
  assert.equal(await avatar(p),'assets/icons/avatar.svg');
  assert.equal(await p.innerText('.identity h2'),'原昵称');
  await p.click('#editAvatar');
  await p.setInputFiles('#avatarFile',{name:'bad.jpg',mimeType:'image/jpeg',buffer:Buffer.from('broken')});
  await p.waitForSelector('#profileStatus.profile-error');
  assert.equal(await p.isVisible('#avatarCrop'),false);
  await photo(p);
  assert.equal(await p.evaluate(()=>{
    const el=document.querySelector('.profile-sheet');
    return el.scrollWidth-el.clientWidth;
  }),0);
  await p.fill('#profileName','   ');await p.click('#saveProfile');
  assert.match(await p.textContent('#profileStatus'),/昵称/);
  await p.fill('#profileName','重试');
  await p.evaluate(()=>{
    const original=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if(key==='mb.profile:first'){
        Storage.prototype.setItem=original;
        throw new DOMException('full','QuotaExceededError');
      }
      return original.call(this,key,value);
    };
  });
  await p.click('#saveProfile');
  assert.match(await p.textContent('#profileStatus'),/保存失败/);
  assert.equal(await p.innerText('.identity h2'),'原昵称');
  assert.equal(await avatar(p),'assets/icons/avatar.svg');
  await p.click('#saveProfile');assert.match(await avatar(p),/^data:image/);
  await p.click('.menu [data-me-nav=ledgers]');await p.click('#editLedgerBtn');
  await p.click('[data-delete=first]');await p.click('#__confirmOk');await modalClosed(p);
  assert.deepEqual(await p.evaluate(()=>[db.currentLedger,localStorage.getItem('mb.profile:first'),localStorage.getItem('mb.nickname:first')]),['second',null,null]);
});
