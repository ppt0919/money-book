'use strict';

// Visual feedback never delays a command or a storage write.
const Motion = (() => {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const enabled = () => !reduced.matches && !document.hidden && !!Element.prototype.animate;
  const ease = 'cubic-bezier(.19,.8,.24,1)';
  function move(el, frames, duration, delay=0, easing=ease) {
    if (!el || !enabled()) return;
    return el.animate(frames,{duration,delay,easing,fill:'backwards'});
  }
  function lift(el, y, delay) {
    move(el,[{opacity:.2,translate:'0 '+y+'px'},{opacity:1,translate:'0 0'}],300,delay);
  }

  const tabs = ['home','stats','plan','me'];
  let pageMotion;
  function page(from,to) {
    if (!enabled() || from===to) return;
    const view = document.getElementById('view');
    const sign = from ? Math.sign(tabs.indexOf(to)-tabs.indexOf(from)) : 0;
    pageMotion?.cancel();
    pageMotion = move(view,[{opacity:.4,translate:sign*15+'px 0'},{opacity:1,translate:'0 0'}],240);
    const cards = view.querySelectorAll(':scope > .summary,:scope > .acct-home,:scope > .section-head,:scope > #viewRows,.dash .panel,.acct-scroll > div');
    [...cards].slice(0,5).forEach((el,i)=>lift(el,10,18+i*32));
    move(document.querySelector('.tab.active svg'),[{scale:'.86'},{scale:'1.11'},{scale:'1'}],300);
  }

  // Measure only on explicit expand/collapse or chart changes. Reversals start
  // from the current height, not the previous animation's intended endpoint.
  const resizing = new WeakMap();
  function resize(el, change) {
    if (!enabled()) return change();
    const before = el.offsetHeight;
    resizing.get(el)?.cancel();
    change();
    const after = el.offsetHeight;
    if (before===after) return;
    const size = h=>({height:h+'px',overflow:'hidden'});
    resizing.set(el,move(el,[size(before),size(after)],265));
  }

  function accounts(button,list) {
    const opening = button.getAttribute('aria-expanded')!=='true';
    button.setAttribute('aria-expanded',String(opening));
    list.inert = !opening;
    const height = list.offsetHeight;
    resizing.get(list)?.cancel();
    list.hidden = !opening;
    if (!enabled()) return;
    const end = opening ? list.offsetHeight : 0;
    if (height===end) return;
    const size = h=>({display:'block',overflow:'hidden',height:h+'px',opacity:h?1:0});
    resizing.set(list,move(list,[size(height),size(end)],265));
  }

  let exitLayer;
  function opened(root, replace) {
    exitLayer?.replaceChildren();
    if (!enabled()) return;
    const sheet = root.querySelector('.modal-sheet');
    if (replace) return lift(sheet,8,0);
    move(root.querySelector('.modal-backdrop'),[{opacity:0},{opacity:1}],230);
    move(sheet,[{translate:'0 102%'},{translate:'0 0'}],365,0,'cubic-bezier(.18,.84,.22,1)');
    move(sheet.querySelector('.amount-display'),[{opacity:0,scale:'.91'},{opacity:1,scale:'1'}],245,94);
  }

  // Isolate outgoing controls: no duplicate ids, focus, taps or draft handlers.
  // Reuse the same local styles across dismissals, including offline.
  function createExitLayer() {
    const host = document.createElement('div');
    host.inert = true;
    host.setAttribute('aria-hidden','true');
    host.style.pointerEvents = 'none';
    const shadow = host.attachShadow({mode:'closed'});
    const style = document.createElement('style');
    style.textContent = [...document.styleSheets].filter(s=>s.ownerNode?.matches('link[rel=stylesheet]'))
      .map(s=>[...s.cssRules].map(r=>r.cssText).join('\n')).join('\n');
    const layer = document.createElement('div');
    shadow.append(style,layer);
    document.body.append(host);
    return layer;
  }
  function dismiss(root) {
    const sheet = root.querySelector('.modal-sheet');
    if (!sheet || !enabled()) return;
    try {
      exitLayer ??= createExitLayer();
      const frame = document.createElement('div');
      frame.className = 'modal-root';
      exitLayer.dataset.theme = document.documentElement.dataset.theme;
      exitLayer.replaceChildren(frame);
      const back = root.querySelector('.modal-backdrop');
      const start = sheet.getBoundingClientRect().top;
      const scroll = sheet.scrollTop;
      sheet.getAnimations().forEach(anim=>anim.cancel());
      frame.append(back,sheet);
      sheet.scrollTop = scroll;
      const offset = start-sheet.getBoundingClientRect().top;
      move(back,[{opacity:1},{opacity:0}],190);
      const exit = move(sheet,[{translate:'0 '+offset+'px'},{translate:'0 102%'}],190,0,'cubic-bezier(.45,0,.88,.42)');
      exit.onfinish = exit.oncancel = ()=>frame.remove();
    } catch {
      // Inaccessible CSS rules or unsupported WebViews fall back to immediate close.
      exitLayer?.replaceChildren();
    }
  }

  function digit(el) {
    move(el,[{translate:'0 3px',opacity:.66},{translate:'0 0',opacity:1}],140);
  }
  function balance(previous) {
    const node = document.querySelector('.summary-balance span');
    if (!enabled() || !previous || !node || previous===node.textContent) return;
    const from = Number(previous.replaceAll(',','')), to = Number(node.textContent.replaceAll(',',''));
    if (!Number.isFinite(from+to) || node.offsetHeight>65) return;
    // Keep the actual figure in the DOM. Only the visual overlay counts up/down.
    const start = performance.now();
    function tick(now) {
      if (!node.isConnected) return;
      const t = Math.min(1,Math.max(0,(now-start)/430));
      if (t===1 || !enabled()) {
        delete node.dataset.counter;
        return;
      }
      node.dataset.counter = fmtMoney(to+(from-to)*(1-t)**3);
      requestAnimationFrame(tick);
    }
    tick(start);
    move(node,[{scale:'1'},{scale:'1.055'},{scale:'1'}],395);
  }
  function saved(tx,toast) {
    const row = document.querySelector('#viewRows [data-tx="'+CSS.escape(tx.id)+'"]');
    lift(row,12,85);
    move(row,[{backgroundColor:'#0db77d22'},{backgroundColor:'transparent'}],880,100);
    toast.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" class="save-check" viewBox="0 0 22 22" fill="none"><circle cx="11" cy="11" r="10" fill="#79e6b9"/><path d="m6 11 3.5 3.5 6.5-7" stroke="#12392c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" pathLength="1"/></svg>');
    lift(toast,18,125);
    move(toast.querySelector('.save-check path'),[{strokeDasharray:'1',strokeDashoffset:1},{strokeDasharray:'1',strokeDashoffset:0}],260,220);
  }

  document.addEventListener('click',e=>{
    const b = e.target.closest('button');
    if (!b || b.matches('.tab[data-tab],#homeAccounts')) return;
    move(b.id==='addBtn'?b.querySelector('.add-plus'):b,[{scale:'.95'},{scale:'1'}],190);
  },true);
  return {page,resize,accounts,opened,dismiss,digit,balance,saved};
})();
