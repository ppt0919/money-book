'use strict';

const Dashboard = (() => {
  const svg=ledgerIcon;
  const yuan=n=>'¥'+fmtMoney(n);
  const {monthLabel,monthEnd,offsetMonth,total,group,pct,label}=StatData;
  const tones=['#ff994d','#9981f1','#5b9df4','#28b88e','#d78fc2','#79bd68','#a9a7ad'];
  const categoryColor=g=>({food:tones[0],shopping:tones[1],other_e:tones[2]})[g.key]
    || tones[(CATEGORIES.income.findIndex(c=>c.id===g.key)+3)%tones.length];
  const modes={expense:'支出',income:'收入',asset:'好物账'};
  const options={kind:['ring','bars'],trend:['line','column','calendar'],rank:['single','category','count'],pay:['channel','account']};
  const labels={ring:'环形图',bars:'条形图',line:'折线图',column:'柱状图',calendar:'消费日历',single:'单笔',category:'分类',count:'次数',channel:'支付渠道',account:'扣款账户'};
  const chartIcons={ring:'ring',bars:'bars',line:'line',column:'column',calendar:'plan'};
  let mode='expense', choice={kind:'month'}, owner, calendarMonth;
  const pageKey=()=>[mode,choice];
  const panelNames=()=>mode==='income'
    ? {kind:'分类占比',trend:'收入趋势',rank:'收入排行',pay:'收款分布'}
    : {kind:'分类占比',trend:'消费趋势',rank:'消费排行',pay:'支付分布'};
  function preferences(){
    let saved;
    try{saved=JSON.parse(ledgerPref('charts','{}'));}catch{}
    const prefs={hidden:Array.isArray(saved?.hidden)?saved.hidden:[]};
    for(const [key,values] of Object.entries(options)){
      prefs[key]=values.includes(saved?.[key])?saved[key]:values[0];
    }
    return prefs;
  }
  function header(mine=false){
    const contents=mine?'<strong>我的</strong>':`<div class="tabs" id="statMode">
      ${Object.entries(modes).map(([key,text])=>`<button data-mode="${key}" aria-pressed="${mode===key}"
        class="${key===mode?'chosen':''}">${text}</button>`).join('')}</div>`;
    return `<header>${contents}${mine?
      `<button class="config" aria-label="主题外观" data-me-nav="theme">${svg('theme',19)}</button>`:
      mode==='asset'?'':`<button class="config" aria-label="自定义统计卡片" data-manage>${svg('adjust',20)}</button>`}</header>`;
  }

  const palette=['#de7222','#8061cf','#397dda','#008e65','#198b97'];
  const tile=(ico,c,n=18)=>`<span class="tile" style="background:${c}16;color:${c}">${svg(ico,n)}</span>`;
  const deco=`<svg class="decor" viewBox="0 0 160 110"><defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#53bda0" stop-opacity=".25"/><stop offset=".96" stop-color="#53bda0" stop-opacity="0"/></linearGradient></defs><circle cx="108" cy="50" r="16" fill="#fff" opacity=".74"/><path fill="url(#fade)" d="M0 97Q20 78 32 79Q52 78 69 60T104 59T160 43v65H0"/><path fill="url(#fade)" d="M0 103Q66 80 91 73T133 56T160 55V110H0"/><path fill="url(#fade)" d="M10 109Q43 77 89 86T160 65V110H10"/><path d="M70 36q4-1 7 3 2-5 7-6m2 11q2 0 4 2 1-3 4-4" fill="none" stroke="#86c7ae" stroke-width="1.5" stroke-linecap="round"/></svg>`;

  const shortcuts=[
    ['accounts','wallet','账户管理',3],['ledgers','book','账本管理',2],
    ['backup','backup','数据备份',1],['wxBill','importBill','微信导入',4],['updates','sync','检查更新',0]
  ];
  const menu=items=>`<section class="panel group">${items.map(([nav,ico,txt,hint])=>
    `<button data-me-nav="${nav}">${svg(ico,19)}${txt}<small>${escapeHtml(hint)}</small>${svg('next',14)}</button>`
  ).join('')}</section>`;

  function me(){
    const profile=LedgerProfile.read();
    const rows=ledgerTx(db.currentLedger);
    const days=new Set(rows.map(t=>t.date)).size;
    const today=todayStr(), now=monthOf(today);
    const month=rows.filter(t=>t.date<=today && monthOf(t.date)===now);
    const income=total(month.filter(t=>t.type==='income'));
    const expense=total(month.filter(t=>t.type==='expense'));
    const hidden=ledgerPref('assetHidden')==='yes';
    const sub=[['本月收入',income],['本月支出',expense],['本月结余',money(income-expense)]];
    const theme={light:'极简白',dark:'暗夜墨',auto:'跟随系统'}[getThemePref()];
    let reminder=Platform.native?'':({granted:'已允许',denied:'已禁用',default:'未授权'}[webNotifPermission()]||'');
    try{
      if(Platform.android && Platform.bridge.getRecurringNotifyEnabled)
        reminder=Platform.bridge.getRecurringNotifyEnabled()?'每天 09:00':'已关闭';
    }catch{}
    return `<div class="dash">${header(true)}
      <section class="panel profile flex">
        <button id="editAvatar" aria-label="更换头像"><img class="avatar" alt="" src="${profile.avatar}"></button>
        <div class="identity"><div><h2>${escapeHtml(profile.nickname)}</h2>
          <small>记账 ${days} 天　·　累计 ${rows.length} 笔</small></div>
          <button id="editNickname" class="chev" aria-label="编辑头像和昵称">${svg('note',17)}</button>
        </div>
      </section>
      <section class="panel mint bank">${deco}
        <div class="between"><button class="lbl" id="maskAssets" aria-pressed="${hidden}">总资产${svg(hidden?'hide':'eye',17)}</button>
          <button class="mini" data-me-nav="accounts">${ledgerAccounts().length} 个账户 ${svg('next',12)}</button></div>
        <div class="big">${hidden?'••••':'<i>¥</i>'+fmtMoney(totalAssets())}</div>
        <div class="sumrow">${sub.map(([t,v])=>`<div><small>${t}</small><strong>${hidden?'••••':yuan(v)}</strong></div>`).join('')}</div>
      </section>
      <section class="panel shortcuts"><div class="menu">${shortcuts.map(([nav,icon,t,c])=>
        `<button data-me-nav="${nav}">${tile(icon,palette[c],21)}${t}</button>`).join('')}</div></section>
      <div class="section">记账设置</div>${menu([['recurring','plan','周期账单'],['notify','bell','周期账单提醒',reminder],['ai','ai','AI 记账']])}
      <div class="section">通用</div>${menu([['theme','theme','主题外观',theme],['about','info','关于应用','v'+APP_VERSION]])}
    </div>`;
  }

  function bindMe(root){
    root.querySelectorAll('[data-me-nav]').forEach(b=>b.onclick=()=>openSettings(b.dataset.meNav));
    root.querySelector('#maskAssets').onclick=()=>{
      setLedgerPref('assetHidden',ledgerPref('assetHidden')==='yes'?'no':'yes');
      render();
    };
    root.querySelector('#editAvatar').onclick=()=>LedgerProfile.edit();
    root.querySelector('#editNickname').onclick=()=>LedgerProfile.edit(true);
  }

  function choose(next){
    choice=next;calendarMonth=null;closeModal();render();
  }

  const sheetHead=(name,action='')=>`<div class="grip"></div><div class="between"><h2>${escapeHtml(name)}</h2>
    ${action||`<button data-close aria-label="关闭">${svg('close',20)}</button>`}</div>`;
  function sheet(content,extra=''){
    openModal(`<div class="dash sheet ${extra}">${content}</div>`,'dash-modal');
    return modalRoot.querySelector('.dash');
  }
  function dates(period){
    const today=todayStr(),current=monthOf(today);
    const periods=allowancePeriodList().filter(p=>p.startDate<=today);
    const filters={week:'本周',month:'本月',year:'本年',period:'生活费周期',history:'历史月份',custom:'自定义'};
    let selected=period.kind==='month' && monthOf(period.start)!==current?'history':period.kind;
    const page=sheet(sheetHead('选择时间')+
      `<div class="dategrid">${Object.entries(filters).map(([id,t])=>
        `<button data-range="${id}">${t}</button>`).join('')}</div>
        <div id="statDates"></div><button class="apply" id="applyRange">查看统计</button>`);
    const inputs=page.querySelector('#statDates');
    function pick(key){
      selected=key;
      page.querySelectorAll('[data-range]').forEach(b=>{
        b.classList.toggle('selected',b.dataset.range===key);
        b.setAttribute('aria-pressed',String(b.dataset.range===key));
      });
      const month=monthOf(period.start);
      const dateInput=(id,title,val)=>`<input type="date" min="1000-01-01" max="${today}" id="${id}"
        aria-label="${title}" value="${escapeHtml(val)}" required>`;
      if(key==='custom')inputs.innerHTML=`<div class="between range-fields">
        ${dateInput('statStart','开始日期',period.start)}至${dateInput('statEnd','结束日期',period.until)}</div>`;
      else if(key==='history')inputs.innerHTML=`<input class="range-fields" type="month" id="statMonth" aria-label="历史月份"
        min="1000-01" max="${current}" value="${month===current?offsetMonth(current,-1):escapeHtml(month)}" required>`;
      else if(key==='period')inputs.innerHTML=periods.length?`<select class="select range-fields" aria-label="选择生活费周期">
        ${periods.map((p,i)=>`<option value="${i}" ${choice.id===p.id?'selected':''}>${escapeHtml(p.startDate+' 至 '+p.endDate)}</option>`).join('')}
        </select>`:'<p class="settings-note">还没有已开始的生活费周期，请先在「计划」中设置。</p>';
      else inputs.innerHTML='';
      page.querySelector('#applyRange').disabled=key==='period'&&!periods.length;
    }
    page.querySelectorAll('[data-range]').forEach(b=>b.onclick=()=>pick(b.dataset.range));
    pick(selected);
    page.querySelector('#applyRange').onclick=()=>{
      const fields=[...inputs.querySelectorAll('input')];
      if(fields.some(f=>!f.value || !f.checkValidity()))return toast('请选择有效日期，最晚可选今天');
      if(selected==='custom'){
        const [start,end]=fields.map(f=>f.value);
        if(start>end)return toast('开始日期不能晚于结束日期');
        choose({kind:selected,start,end});
      }else if(selected==='history'){
        const month=fields[0].value;
        if(!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) || month>current)return toast('请选择有效月份');
        choose({kind:'month',month});
      }else if(selected==='period')choose({kind:selected,id:periods[inputs.querySelector('select').value].id});
      else choose({kind:selected});
    };
  }

  function manage(prefs){
    const page=sheet(sheetHead('自定义统计卡片','<button id="finishCards">完成</button>')+
      `<p>选择要显示的卡片，上次使用的图表会保留。</p>${Object.entries(panelNames()).map(([k,t],i)=>
        `<button class="item" role="switch" aria-checked="${!prefs.hidden.includes(k)}" data-toggle="${k}">
          ${svg(['ring','line','bars','wallet'][i])}${t}<span class="toggle"></span></button>`).join('')}`);
    page.querySelectorAll('[data-toggle]').forEach(b=>b.onclick=()=>b.setAttribute('aria-checked',String(b.getAttribute('aria-checked')!=='true')));
    page.querySelector('#finishCards').onclick=()=>{
      prefs.hidden=[...page.querySelectorAll('[aria-checked=false]')].map(b=>b.dataset.toggle);
      setLedgerPref('charts',JSON.stringify(prefs));closeModal();render();
    };
  }


  function summary(r){
    const {period:p,rows,largest,sum,diff}=r;
    const name=modes[mode];
    let insight='这个时间段还没有'+name+'记录';
    if(largest){
      const cat=getCat(mode,largest.categoryId);
      const group=r.categories.find(g=>g.key===cat.id);
      const note=String(largest.note||'').trim();
      const showNote=note && note.length<=12;
      const amount=yuan(largest.amount).replace(/\.00$/,'');
      const share=pct(largest.amount,group.value);
      insight=showNote && mode==='expense'
        ? `${note}花了 ${amount}，占${p.summary}${cat.name}支出的 ${Math.round(share)}%。`
        : `单笔最高${amount}，来自${cat.name}，占总${name}的 ${Math.round(pct(largest.amount,sum))}%。`;
    }
    const better=mode==='expense'?diff<0:diff>0;
    return `<section class="panel mint stat-cards">
      <div class="headline"><div><div class="lbl">${p.summary}${name}</div>
        <div class="big"><i>¥</i>${fmtMoney(sum)}</div>
        <div class="sub"><span>日均 ${yuan(sum/p.days)}</span><span>共 ${rows.length} 笔</span></div></div>
        ${p.compare?`<div class="comp">比${p.compare}<b class="flex ${diff==null||!diff?'neutral':better?'':'rise'}">
          ${diff==null?'暂无数据':!diff?'持平':(diff<0?'↘ ':'↗ ')+yuan(Math.abs(diff))}</b></div>`:''}
      </div><div class="insight flex">${svg('ai',16)}<span>${escapeHtml(insight)}</span></div>
    </section>`;
  }

  function stats(){
    if(owner!==db.currentLedger){owner=db.currentLedger;choice={kind:'month'};calendarMonth=null;}
    if(mode==='asset')return `<div class="dash">${header()}</div>${renderAssets()}`;
    return `<div class="dash">${header()}<div id="reports"></div></div>`;
  }

  function periodBar(p){
    const arrow=(side,icon,name)=>p.kind==='month'||p.kind==='period'
      ?`<button aria-label="${name}" data-shift="${side}" ${p[side]?'':'disabled'}>${svg(icon,16)}</button>`:'';
    return `<div class="period" id="statRange"><div class="flex l">
        ${arrow('prev','prev','上一期')}<button data-dates><b>${escapeHtml(p.title)}</b></button>${arrow('next','next','下一期')}
      </div><button class="filter" data-dates>${svg('plan',15)}${p.filter}${svg('down',14)}</button></div>`;
  }

  function heading(key,selected){
    return `<div class="between"><h2>${panelNames()[key]}</h2><div class="choices">
      ${options[key].map(o=>{
        const title=mode==='income'?({account:'入账账户',channel:'收款渠道',calendar:'收入日历'}[o]||labels[o]):labels[o];
        return `<button aria-label="${title}" title="${title}" data-chart="${o}" aria-pressed="${selected===o}" class="${selected===o?'on':''}">
          ${chartIcons[o]?svg(chartIcons[o],16):title}</button>`;
      }).join('')}</div></div>`;
  }

  function transactionRow(t,order){
    const cat=getCat(t.type,t.categoryId);
    const description=[t.date,t.channel && entryChannels.get(t.channel),t.accountId && accountLabel(t.accountId)].filter(Boolean).join(' · ');
    return `<button class="rank-row" data-tx="${escapeHtml(t.id)}">
      ${order?`<span class="order">${order}</span>`:''}${categoryBadge(t.type,cat.id)}
      <span class="detail-text"><b>${escapeHtml(t.note||cat.name)}</b><small>${escapeHtml(description)}</small></span>
      <b class="amount">${yuan(t.amount)}</b></button>`;
  }
  function showRows(item,period){
    const rows=item.sorted?item.rows:item.rows.slice().sort(byNewest);
    if(!rows.length)return toast(item.name+' 暂无账单');
    const page=sheet(sheetHead(item.name+' · '+yuan(item.value))+
      `<p>${escapeHtml(period.title)}　共 ${rows.length} 笔</p><div id="statRows"></div>`,'stat-detail');
    mountRows(page.closest('.modal-sheet'),page.querySelector('#statRows'),rows,t=>transactionRow(t));
  }
  function bars(groups,sum,ref,category=false){
    return `<div class="bars">${groups.map((g,i)=>{
      const share=pct(g.value,sum);
      return `<button ${ref(g,category)}><div class="barlabel">
        <span>${escapeHtml(g.name)}</span><b>${yuan(g.value)}</b><small>${Math.round(share)}%</small></div>
        <div class="track"><div style="width:${share}%;background:${category?categoryColor(g):['#34bc8a','#64a4fb','#a397ed','#f3a855'][i%4]}"></div></div>
      </button>`;
    }).join('')}</div>`;
  }

  function breakdown(r,style,ref){
    const {categories:groups,sum}=r;
    if(style==='bars')return bars(groups,sum,ref,true);
    let start=0;
    const slices=groups.map(g=>{
      const size=pct(g.value,sum),off=start;
      const gap=groups.length===1?0:Math.min(1.1,size*.2);
      start+=size;
      return `<circle class="slice" ${ref(g)} cx="64" cy="64" r="53" stroke-width="18" fill="none"
        stroke="${categoryColor(g)}" pathLength="100" stroke-dasharray="${size-gap} ${100-size+gap}"
        stroke-dashoffset="${-off-gap/2}" transform="rotate(-90 64 64)"/>`;
    }).join('');
    return `<div class="parts ${sum>=100000?'wide-values':''}"><div class="donut"><svg viewBox="0 0 128 128">${slices}</svg>
      <div class="center"><b>${r.rows.length}<span>笔</span></b><small>${mode==='expense'?'消费':'收入'}次数</small></div></div>
      <div class="legend">${groups.map(g=>`<button ${ref(g,true)}><span class="flex">
        <i class="dot" style="background:${categoryColor(g)}"></i>${escapeHtml(g.name)}</span>
        <small>${Math.round(pct(g.value,sum))}%</small><b>${yuan(g.value)}</b></button>`).join('')}</div></div>`;
  }

  function ranking(r,style,ref){
    if(style==='single'){
      const rows=r.rows.slice().sort((a,b)=>b.amount-a.amount || byNewest(a,b));
      const all={name:'全部'+modes[mode],rows,value:r.sum,sorted:true};
      return `<div class="rank">${rows.slice(0,3).map((t,i)=>transactionRow(t,i+1)).join('')}
        <button class="more" ${ref(all)}>${all.name}${svg('next',12)}</button></div>`;
    }
    const count=style==='count', groups=r.categories.slice();
    if(count)groups.sort((a,b)=>b.rows.length-a.rows.length);
    return `<div class="rank">${groups.map((g,i)=>`<button class="rank-row" ${ref(g)}>
      <span class="order">${i+1}</span>${categoryBadge(mode,g.key)}<b>${escapeHtml(g.name)}</b>
      <span class="amount">${count?g.rows.length+' 笔':yuan(g.value)}</span></button>`).join('')}</div>`;
  }
  function payments(r,style,ref){
    const channel=style==='channel';
    const groups=group(r.rows,t=>channel?t.channel||'':t.accountId||'');
    return bars(groups.map(g=>({...g,name:channel?(entryChannels.get(g.key)||'其他渠道'):accountLabel(g.key)})),r.sum,ref);
  }

  function compact(value){
    const short=(scale,unit)=>Number((value/scale).toFixed(1))+unit;
    if(value>=1e8)return short(1e8,'亿');
    if(value>=1e4)return short(1e4,'万');
    return String(value);
  }
  function calendar(r,ref){
    const {start,until}=r.period;
    const first=monthOf(start),last=monthOf(until);
    if(!calendarMonth || calendarMonth<first || calendarMonth>last)calendarMonth=last;
    const month=calendarMonth;
    const offset=(new Date(month+'-01T12:00:00').getDay()+6)%7;
    const count=Number(monthEnd(month).slice(8));
    let peak=0;
    for(const g of r.byDay.values())peak=Math.max(peak,g.value);
    const cells=Array.from({length:count},(_,i)=>{
      const key=month+'-'+String(i+1).padStart(2,'0');
      const item=r.byDay.get(key);
      if(key<start || key>until)return `<button disabled>${i+1}</button>`;
      if(!item)return `<button disabled class="quiet">${i+1}<span>—</span></button>`;
      const level=Math.min(4,Math.floor(5*Math.sqrt(item.value/(peak||1))));
      const amount=item.value>=1000 && item.value<10000?Math.round(item.value/100)/10+'千':compact(item.value);
      return `<button class="heat-${level}" ${ref({...item,name:label(key)})} aria-label="${key} ${yuan(item.value)}">
        ${i+1}<span>${amount}</span></button>`;
    });
    const pager=first===last?'':`<div class="between calendar-pager">
      <button data-month="-1" ${month===first?'disabled':''} aria-label="上一月">${svg('prev',16)}</button>
      <b>${monthLabel(month)}</b><button data-month="1" ${month===last?'disabled':''} aria-label="下一月">${svg('next',16)}</button></div>`;
    return pager+`<div class="daygrid">${Array.from('一二三四五六日').map(x=>'<small>'+x+'</small>').join('')}
      ${'<div></div>'.repeat(offset)}${cells.join('')}</div><div class="heat-legend flex"><small>少</small>
      ${[0,1,2,3,4].map(i=>`<i class="heat-${i}"></i>`).join('')}<small>多</small></div>`;
  }


  function trend(r,style,ref){
    if(style==='calendar')return calendar(r,ref);
    const items=StatData.trend(r);
    const peak=items.reduce((max,g,i)=>g.value>items[max].value?i:max,0);
    const high=items[peak].value||.01;
    const power=10**Math.floor(Math.log10(high/2));
    const tick=money(Math.max(.01,Math.round(high/2/power)*power));
    const step=276/Math.max(1,items.length-1);
    const x=i=>items.length===1?177:40+i*step;
    const y=v=>123-v*92/Math.max(high,tick*2);
    const px=x(peak),py=y(high);
    const path=items.map((g,i)=>{
      const mid=x(i)-step/2;
      return i?`C${mid} ${y(items[i-1].value)} ${mid} ${y(g.value)} ${x(i)} ${y(g.value)}`:`M${x(i)} ${y(g.value)}`;
    }).join('');
    const labels=new Set();
    const ticks=Math.min(items.length,items[0].axis.length>=5?4:6);
    for(let i=0;i<ticks;i++)labels.add(Math.round(i*(items.length-1)/Math.max(1,ticks-1)));
    const width=Math.min(19,step*.64);
    const last=items.length-1;
    const legend=compact(high);
    const box=Math.max(50,legend.length*7+20);
    const center=Math.min(328-box/2,Math.max(box/2,px));
    return `<div class="trend"><svg class="plot" viewBox="0 0 336 150" fill="none">
      <defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
        <stop stop-color="#36c998" stop-opacity=".38"/><stop offset="1" stop-color="#36c998" stop-opacity=".05"/>
      </linearGradient></defs>
      ${[0,tick,2*tick].map(v=>`<path d="M34 ${y(v)}H328" stroke="var(--grid)" stroke-dasharray="3 3"/>
        <text x="30" y="${y(v)+3}" fill="var(--mut)" text-anchor="end" font-size="10">${compact(v)}</text>`).join('')}
      ${[...labels].map(i=>`<text x="${x(i)}" y="143" fill="var(--mut)" text-anchor="middle" font-size="11">${items[i].axis}</text>`).join('')}
      ${style==='line'?`<path d="${path}L${x(last)} 123H${x(0)}Z" fill="url(#area)"/>
        <path d="${path}" stroke="#0ba87b" stroke-width="2.2"/>
        ${[...new Set([last,peak])].map(i=>`<circle cx="${x(i)}" cy="${y(items[i].value)}" r="3.6" fill="var(--accent)" stroke="var(--paper)" stroke-width="1.4"/>`).join('')}`:
        items.map((g,i)=>`<rect x="${x(i)-width/2}" y="${y(g.value)}" width="${width}" height="${123-y(g.value)}" rx="2.4" fill="${i===peak?'#008963':'#59caa4'}"/>`).join('')}
      <g transform="translate(${center},${py-30})"><rect x="${-box/2}" width="${box}" height="21" rx="7" fill="var(--soft)"/>
        <text x="0" y="14.8" font-size="11" text-anchor="middle" fill="var(--accent)" font-weight="600">¥${legend}</text></g>
      ${items.map((g,i)=>{
        const left=i?x(i)-step/2:30;
        return `<rect role="button" tabindex="0" aria-label="${g.name} ${yuan(g.value)}" ${ref(g)} x="${left}" y="0"
          width="${(i===last?330:x(i)+step/2)-left}" height="149" fill="transparent"/>`;
      }).join('')}</svg></div>`;
  }

  const panels={kind:breakdown,trend,rank:ranking,pay:payments};
  // 卡片单独重绘。点击与长按共用同一份分组，避免重复统计与不一致。
  function mountPanel(el,r,key,prefs){
    let targets,hold,held=false;
    function paint(){
      targets=[];
      const ref=(item,isCategory=false)=>{
        const i=targets.push(item)-1;
        return `data-target="${i}"`+(isCategory?` data-stat-cat="${escapeHtml(item.key)}"`:'');
      };
      const selected=prefs[key];
      el.innerHTML=heading(key,selected)+`<div class="chartarea">${panels[key](r,selected,ref)}</div>`;
    }
    paint();
    const cancel=()=>clearTimeout(hold);
    el.onpointerdown=e=>{
      cancel();held=false;
      const b=e.target.closest('[data-target]');
      if(!b)return;
      const item=targets[b.dataset.target];
      const x=e.clientX,y=e.clientY;
      el.onpointermove=evt=>{if(Math.hypot(evt.clientX-x,evt.clientY-y)>9)cancel();};
      hold=setTimeout(()=>{
        held=true;
        toast(item.name+'　'+yuan(item.value));
      },450);
    };
    el.onpointerup=el.onpointercancel=el.onpointerleave=cancel;
    el.oncontextmenu=e=>{if(e.target.closest('[data-target]'))e.preventDefault();};
    el.onkeydown=e=>{
      if(e.target.matches('rect[data-target]') && ['Enter',' '].includes(e.key)){
        e.preventDefault();showRows(targets[e.target.dataset.target],r.period);
      }
    };
    el.onclick=e=>{
      cancel();
      if(held){held=false;return;}
      const b=e.target.closest('[data-chart],[data-target],[data-tx],[data-month]');
      if(!b)return;
      const {chart,target,tx,month}=b.dataset;
      if(chart){
        prefs[key]=chart;setLedgerPref('charts',JSON.stringify(prefs));
        Motion.resize(el,paint);
      }else if(month){
        calendarMonth=offsetMonth(calendarMonth,Number(month));paint();
      }else if(tx)openTxDetail(tx);
      else showRows(targets[target],r.period);
    };
  }
  function bind(view){
    const root=view.querySelector('.dash');
    if(activeTab==='me')return bindMe(root);
    root.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{
      mode=b.dataset.mode;render();
    });
    if(mode==='asset')return;
    const today=todayStr();
    const period=StatData.range(choice,today,allowancePeriodList().filter(p=>p.startDate<=today));
    const r=StatData.report(mode,period,ledgerTx(db.currentLedger));
    const prefs=preferences();
    const visible=Object.keys(panels).filter(k=>!prefs.hidden.includes(k));
    root.querySelector('#reports').innerHTML=periodBar(period)+summary(r)+
      (r.rows.length?visible.map(k=>`<section class="panel" data-panel="${k}"></section>`).join(''):'')+
      `<button class="end" data-manage>${svg('adjust',16)}自定义统计卡片</button>`;
    root.querySelectorAll('[data-panel]').forEach(el=>mountPanel(el,r,el.dataset.panel,prefs));
    root.querySelectorAll('[data-dates]').forEach(b=>b.onclick=()=>dates(period));
    // 仅在日期栏识别左右滑动，避免与图表长按或纵向滚动冲突。
    const bar=root.querySelector('#statRange');
    let origin;
    bar.onpointerdown=e=>{origin=[e.clientX,e.clientY];};
    bar.onpointercancel=()=>{origin=null;};
    bar.onpointerup=e=>{
      if(!origin)return;
      const dx=e.clientX-origin[0],dy=e.clientY-origin[1];
      origin=null;
      const to=dx>0?period.prev:period.next;
      if(to && Math.abs(dx)>Math.max(45,Math.abs(dy)*2))choose(to);
    };
    root.querySelectorAll('[data-shift]').forEach(b=>b.onclick=()=>choose(period[b.dataset.shift]));
    root.querySelectorAll('[data-manage]').forEach(b=>b.onclick=()=>manage(prefs));
  }

  return {me,stats,bind,pageKey};
})();
