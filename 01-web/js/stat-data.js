'use strict';

// 统计只消费当前账本的收支流水。区间两端均包含，日期按本地日历计算。
const StatData = (() => {
  const date = s => new Date(s+'T12:00:00');
  const length = (a,b) => Math.round((date(b)-date(a))/86400000)+1;
  const min = (a,b) => a<b?a:b;
  const inside = (day,start,end) => day>=start && day<=end;
  const label = day => Number(day.slice(5,7))+'月'+Number(day.slice(8))+'日';
  const monthLabel = day => day.slice(0,4)+'年'+Number(day.slice(5,7))+'月';
  const span = (a,b) => a.slice(0,4)===b.slice(0,4) && a.slice(0,4)===todayStr().slice(0,4)
    ? a.slice(5)+' 至 '+b.slice(5) : a+' 至 '+b;
  function offsetMonth(month,n) {
    const dt=date(month+'-01');
    dt.setMonth(dt.getMonth()+n);
    return monthOf(fmtLocalDate(dt));
  }
  function monthEnd(month) {
    return shiftDate(offsetMonth(month,1)+'-01',-1);
  }
  function range(choice,today,periods) {
    const kind=choice.kind, month=monthOf(today);
    let start,end,title,filter,summary,prevStart,prevEnd,compare,prev,next;
    if(kind==='period'){
      const i=periods.findIndex(p=>p.id===choice.id);
      if(i<0) return range({kind:'month'},today,periods);
      const p=periods[i], before=periods[i+1];
      start=p.startDate; end=p.endDate;
      title=span(start,end); filter='生活费周期'; summary='本期';
      if(before){
        prev={kind,id:before.id};
        prevStart=before.startDate; prevEnd=before.endDate; compare='上期';
      }
      if(i>0)next={kind,id:periods[i-1].id};
    }else if(kind==='week'){
      start=shiftDate(today,-((date(today).getDay()+6)%7));
      end=shiftDate(start,6); title=span(start,end); filter=summary='本周';
      prevStart=shiftDate(start,-7); prevEnd=shiftDate(start,-1); compare='上周';
    }else if(kind==='year'){
      const year=Number(today.slice(0,4));
      start=year+'-01-01'; end=year+'-12-31'; title=year+'年'; filter=summary='本年';
      prevStart=(year-1)+'-01-01'; prevEnd=(year-1)+'-12-31'; compare='去年';
    }else if(kind==='custom'){
      start=choice.start; end=choice.end; title=span(start,end); filter='自定义'; summary='区间';
      prevStart=shiftDate(start,-length(start,end)); prevEnd=shiftDate(start,-1); compare='前一时段';
    }else{
      const m=choice.month || month;
      start=m+'-01'; end=monthEnd(m); title=monthLabel(m);
      filter=m===month?'本月':'历史月份'; summary=m===month?'本月':Number(m.slice(5))+'月';
      prevStart=offsetMonth(m,-1)+'-01'; prevEnd=shiftDate(start,-1); compare='上月';
      if(m>'1000-01')prev={kind:'month',month:monthOf(prevStart)};
      if(m<month)next={kind:'month',month:offsetMonth(m,1)};
    }
    // 未结束的时间段只和上个时间段已过去的相同部分比较，短月截到月末。
    const until=min(end,today);
    const days=Math.max(1,length(start,until));
    if(prevStart && until<end){
      if(kind==='year'){
        const m=prevStart.slice(0,4)+until.slice(4,7);
        prevEnd=min(monthEnd(m),m+until.slice(7));
      }else prevEnd=min(prevEnd,shiftDate(prevStart,days-1));
      compare+='同期';
    }
    return {kind,start,end,until,days,title,filter,summary,prevStart,prevEnd,compare,prev,next};
  }

  const total = rows => money(rows.reduce((n,r)=>n+Number(r.amount),0));
  const pct = (v,sum) => sum?100*v/sum:0;
  function group(rows,keyOf){
    const groups=new Map();
    for(const row of rows) {
      const key=keyOf(row);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(row);
    }
    return [...groups].map(([key,list])=>({key,rows:list,value:total(list)}))
      .sort((a,b)=>b.value-a.value);
  }

  function report(mode,period,transactions) {
    const {start,until,prevStart,prevEnd}=period;
    const rows=[], previous=[];
    for(const t of transactions){
      if(t.type!==mode)continue;
      if(inside(t.date,start,until))rows.push(t);
      else if(prevStart && inside(t.date,prevStart,prevEnd))previous.push(t);
    }
    const sum=total(rows);
    const categories=group(rows,t=>getCat(mode,t.categoryId).id).map(g=>({
      ...g,name:getCat(mode,g.key).name
    }));
    const byDay=new Map(group(rows,t=>t.date).map(g=>[g.key,g]));
    const largest=rows.reduce((best,t)=>!best || Number(t.amount)>Number(best.amount)?t:best,null);
    return {mode,period,rows,sum,categories,byDay,largest,
      diff:previous.length?money(sum-total(previous)):null};
  }

  // 长时间跨度只生成有限个区间，空白日期以 0 补齐。
  function trend(report) {
    const {period:{start,until,days,kind},byDay,rows}=report;
    const out=[];
    if(days<=42 && kind!=='year'){
      for(let i=0;i<days;i++){
        const key=shiftDate(start,i);
        out.push({name:label(key),axis:Number(key.slice(8))+'日',rows:[],value:0,...byDay.get(key)});
      }
      return out;
    }
    const months=(date(until).getFullYear()-date(start).getFullYear())*12+
      date(until).getMonth()-date(start).getMonth()+1;
    if(months<=36){
      const map=new Map(group(rows,t=>monthOf(t.date)).map(g=>[g.key,g]));
      for(let i=0;i<months;i++){
        const key=offsetMonth(monthOf(start),i);
        out.push({name:monthLabel(key),axis:Number(key.slice(5))+'月',rows:[],value:0,...map.get(key)});
      }
    }else{
      const step=Math.ceil(months/12);
      const index=day=>(Number(day.slice(0,4))-Number(start.slice(0,4)))*12+
        Number(day.slice(5,7))-Number(start.slice(5,7));
      const groups=group(rows,t=>Math.floor(index(t.date)/step));
      for(let i=0;i<months;i+=step){
        const key=offsetMonth(monthOf(start),i);
        const last=offsetMonth(monthOf(start),Math.min(months,i+step)-1);
        out.push({name:key+' 至 '+last,axis:key.slice(2).replace('-','/'),rows:[],value:0,
          ...groups.find(g=>g.key===i/step)});
      }
    }
    return out;
  }
  return {range,report,trend,monthLabel,monthEnd,offsetMonth,total,group,pct,label};
})();
