'use strict';

// The two drivers expose the same atomic operation. A stale tab must never overwrite newer data.
const BookStore = (() => {
  const native = window.Capacitor?.isNativePlatform();
  let driver, revision = 0, rows = {}, last, lastSaved = 0, history = {}, warning = '';
  function browserDriver() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('moneybook.local', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('records');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const connection = req.result;
        connection.onversionchange = () => connection.close();
        resolve({
          read: () => new Promise((ok, fail) => {
            const tx = connection.transaction('records');
            const store = tx.objectStore('records');
            const keys = store.getAllKeys(), data = store.getAll();
            tx.oncomplete = () => ok(Object.fromEntries(keys.result.map((key, i) => [key, data.result[i]])));
            tx.onabort = () => fail(tx.error);
          }),
          write: (values, remove, expected) => new Promise((ok, fail) => {
            const tx = connection.transaction('records', 'readwrite');
            const store = tx.objectStore('records');
            const req = store.get('rev');
            tx.onabort = () => fail(tx.error || Error('另一窗口已修改账本，请刷新后再试'));
            tx.oncomplete = () => ok();
            req.onsuccess = () => {
              if (expected != null && Number(req.result || 0) !== expected) return tx.abort();
              try {
                for (const key of remove) store.delete(key);
                for (const [key, value] of Object.entries(values)) store.put(value, key);
              } catch (error) {
                tx.onabort = () => fail(error);
                tx.abort();
              }
            };
          })
        });
      };
    });
  }

  function sqliteDriver() {
    const sql = window.Capacitor.Plugins.BookStorage;
    return {
      read: async () => (await sql.read()).records,
      write: (values, remove, expected) => sql.write({ values, remove, expected: expected ?? -1 })
    };
  }

  // Preserve legacy order. Only changed rows are sent to the storage driver.
  function encode(data) {
    const records = {}, meta = {}, lengths = {};
    for (const [name, value] of Object.entries(data)) {
      if (Array.isArray(value)) {
        lengths[name] = value.length;
        value.forEach((row, index) => { records['row:'+name+':'+index] = JSON.stringify(row); });
      } else meta[name] = value;
    }
    records.schema = JSON.stringify({meta, lengths});
    return records;
  }
  function decode(records) {
    const {meta, lengths} = JSON.parse(records.schema);
    for (const [name, count] of Object.entries(lengths)) {
      meta[name] = Array.from({length:count}, (_,i) => JSON.parse(records['row:'+name+':'+i]));
    }
    if (!meta.ledgers.some(l => l.id === meta.currentLedger)) throw Error('找不到当前账本');
    return meta;
  }

  function validate(data, records) {
    const back = encode(decode(records));
    for (const [key,value] of Object.entries(encode(data))) {
      if (back[key] !== value) throw Error('迁移校验失败，原数据已保留');
    }
  }
  async function commit(data) {
    const at = Date.now(), serialized = JSON.stringify(data);
    // 后台定时器可能被系统暂停。切换日期前先保存上一个写入日的最终状态。
    if (lastSaved && fmtLocalDate(new Date(lastSaved)) !== fmtLocalDate(new Date(at))) {
      await catchUp();
    }
    const next = encode(data), change = {rev:String(revision+1), lastSaved:String(at)};
    for (const [key, value] of Object.entries(next)) if (rows[key] !== value) change[key] = value;
    const remove = Object.keys(rows).filter(k => !(k in next));
    await driver.write(change, remove, revision);
    revision++;
    rows = next;
    last = serialized;
    lastSaved = at;
  }
  async function start() {
    driver = native ? sqliteDriver() : await browserDriver();
    let records = await driver.read();
    if (!records.schema) {
      if (localStorage.getItem('mb.migrated') || Number(records.rev) > 0)
        throw Error('未找到原账本，请先恢复备份');
      // 中断发生在迁移备份与首次提交之间时，优先使用已经校验的备份。
      const old = records.legacy || localStorage.getItem(DB_KEY);
      const data = old ? normalizeImported(JSON.parse(old)) : defaultDB();
      if (old && !records.legacy) {
        const snapshot = JSON.stringify({at:Date.now(),data});
        await driver.write({legacy:JSON.stringify(data),['backup:migration:'+todayStr()]:snapshot}, [], 0);
        const before = await driver.read();
        if(before.legacy!==JSON.stringify(data))throw Error('备份校验失败');
      }
      if (records.legacy) validate(JSON.parse(records.legacy), encode(data));
      validate(data, encode(data));
      await commit(data);
      records = await driver.read();
      validate(data,records);
    }
    const result = decode(records);
    for (const key of ledgerCollections) if (result[key] == null) result[key] = [];
    if (records.legacy && !records.verified) {
      validate(JSON.parse(records.legacy),records);
      await driver.write({verified:'1'}, [], Number(records.rev));
    }
    rows = encode(result);
    last = JSON.stringify(result);
    revision = Number(records.rev);
    lastSaved = Number(records.lastSaved) || 0;
    history = Object.fromEntries(Object.entries(records).filter(([k]) => k.startsWith('backup:')));
    if(!localStorage.getItem('mb.migrated'))localStorage.setItem('mb.migrated','1');
    await catchUp();
    return result;
  }

  let queue = Promise.resolve();
  function backup(kind = 'day', force = false, savedAt) {
    const at = savedAt ?? Date.now();
    const date = savedAt == null ? todayStr() : fmtLocalDate(new Date(at));
    const key = 'backup:' + kind + ':' + date + (kind === 'restore' ? ':' + at : '');
    const snapshot = last, expected = revision;
    queue = queue.then(async () => {
      if (!force && history[key]) return true;
      const keep = kind === 'day' ? 7 : 2;
      const remove = [...new Set([...Object.keys(history), key])]
        .filter(k => k.startsWith('backup:'+kind+':')).sort().reverse().slice(keep);
      const value = '{"at":' + at + ',"data":' + snapshot + '}';
      await driver.write({[key]:value}, remove, expected);
      history[key] = value;
      remove.forEach(k => delete history[k]);
      warning = '';
      return true;
    }).catch(() => {
      warning = '本地备份失败，请检查存储空间并重试';
      toast(warning);
      return false;
    });
    return queue;
  }
  function catchUp() {
    if (!lastSaved) return;
    const key = 'backup:day:' + fmtLocalDate(new Date(lastSaved));
    if (history[key] && JSON.parse(history[key]).at >= lastSaved) return;
    return backup('day', true, lastSaved);
  }
  function snapshots() {
    return Object.entries(history).map(([key,value])=>({key,...JSON.parse(value)})).sort((a,b)=>b.at-a.at);
  }
  let timer, midnight;
  function afterSave() {
    clearTimeout(timer);
    timer = setTimeout(catchUp, 1000);
  }
  function watchDays(onNewDay) {
    const schedule = async () => {
      clearTimeout(midnight);
      const next = new Date();
      next.setHours(24, 0, 0, 0);
      midnight = setTimeout(() => { onNewDay(); schedule(); }, Math.max(1000, next.getTime() - Date.now() + 100));
      await catchUp();
      await backup();
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) catchUp();
      else schedule();
    });
    window.addEventListener('pagehide', catchUp);
    schedule();
  }
  return {start, commit, backup, afterSave, watchDays, snapshots, rollback:()=>JSON.parse(last),
    get warning(){return warning;}, get medium(){return native ? 'SQLite':'IndexedDB';}};
})();

function showHistory() {
  const items = BookStore.snapshots();
  settingsShell('本地快照', `<p class="settings-note">按本机日期保留最近 7 个备份日。卸载或清除应用会同时删除本地快照，请定期导出文件。</p>
    <button id="snapshotNow" class="btn btn-primary btn-block">立即更新今日快照</button>
    `+items.map(({key,data,at},i)=>`<div class="card mt8"><b>`+
      escapeHtml(({day:'每日',migration:'迁移前',restore:'恢复前'})[key.split(':')[1]] || '备份')+
      ' · '+escapeHtml(new Date(at).toLocaleString())+'</b>'+
      data.ledgers.map((ledger,j)=>`<button class="btn btn-block btn-ghost mt8" data-snapshot="`+i+':'+j+'">'+
        escapeHtml(ledger.name)+' · '+data.transactions.filter(t=>t.ledgerId===ledger.id).length+' 笔 ›</button>').join('')+'</div>').join(''));
  document.querySelector('#snapshotNow').onclick=async()=>{
    if(await BookStore.backup('day',true)){showHistory();toast('今日快照已更新');}
  };
  modalRoot.querySelectorAll('[data-snapshot]').forEach(button=>button.onclick=()=>{
    const [i,j]=button.dataset.snapshot.split(':').map(Number);
    const snap=items[i].data, ledger=snap.ledgers[j];
    const incoming=currentLedgerSlice(snap,ledger.id);
    const sum=type=>incoming.transactions.filter(t=>t.type===type).reduce((v,t)=>v+t.amount,0);
    const current=db.ledgers.find(l=>l.id===ledger.id);
    confirmModal({
      title:'恢复「'+ledger.name+'」',
      message:'收入 ¥'+fmtMoney(sum('income'))+'，支出 ¥'+fmtMoney(sum('expense'))+'。'+
        (current?'将覆盖同一账本「'+current.name+'」，其余账本保持不变。':'将恢复为独立账本。'),
      okText:'确认恢复',danger:true,onOk:async()=>{
        if (!await restoreLedger(incoming, current?.id)) return;
        switchTab('home');toast('已恢复选中的账本');
      }
    });
  });
}
