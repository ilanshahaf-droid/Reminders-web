const LS = localStorage;
let cfg = JSON.parse(LS.getItem('cfg') || '{}');
let sess = JSON.parse(LS.getItem('sess') || 'null');
const expRec = new Set();
let listFilter = null;
let tasks = [], cats = [], filter = null, timer = null, sel = new Set(), showDone = LS.getItem('showDone') === '1', ed = null;
const $ = id => document.getElementById(id);
const DAY_L = ['א','ב','ג','ד','ה','ו','ש'];
const BUCKETS = ['באיחור','היום','מחר','השבוע','בהמשך','הושלמו'];

function view(name){ for (const v of ['setup','login','app']) $(v).classList.toggle('hide', v !== name); }
function saveCfg(){
  const u = $('cfgUrl').value.trim().replace(/\/+$/,''), k = $('cfgKey').value.trim();
  if(!u || !k) return;
  cfg = {url:u, key:k}; LS.setItem('cfg', JSON.stringify(cfg)); start();
}
function resetCfg(){ LS.removeItem('cfg'); LS.removeItem('sess'); cfg = {}; sess = null; start(); }
function logout(){ LS.removeItem('sess'); sess = null; clearInterval(timer); start(); }

async function tokenCall(grant, body){
  const r = await fetch(cfg.url + '/auth/v1/token?grant_type=' + grant, {
    method:'POST', headers:{apikey:cfg.key,'Content-Type':'application/json'}, body:JSON.stringify(body)});
  if(!r.ok) return null;
  sess = await r.json(); LS.setItem('sess', JSON.stringify(sess)); return sess;
}
function googleLogin(){
  location.href = cfg.url + '/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent(location.origin + location.pathname);
}
// back from Google: the tokens arrive in the URL hash
(function(){
  if(!location.hash.includes('access_token=')) return;
  const q = new URLSearchParams(location.hash.slice(1));
  if(q.get('access_token')){
    sess = {access_token:q.get('access_token'), refresh_token:q.get('refresh_token')};
    LS.setItem('sess', JSON.stringify(sess));
  }
  history.replaceState(null, '', location.pathname + location.search);
})();
async function doLogin(){
  $('loginErr').textContent = '';
  const ok = await tokenCall('password', {email:$('em').value.trim(), password:$('pw').value});
  if(!ok){ $('loginErr').textContent = 'התחברות נכשלה'; return; }
  start();
}
async function api(path, opt = {}, retry = true){
  const headers = Object.assign({apikey:cfg.key, Authorization:'Bearer ' + (sess ? sess.access_token : ''), 'Content-Type':'application/json'}, opt.headers || {});
  const r = await fetch(cfg.url + path, {method:opt.method || 'GET', headers, body:opt.body});
  if(r.status === 401 && retry && sess && sess.refresh_token){
    if(await tokenCall('refresh_token', {refresh_token:sess.refresh_token})) return api(path, opt, false);
    sess = null; LS.removeItem('sess');
  }
  return r;
}
function toast(msg){ const t = el('div', 'toast', msg); document.body.appendChild(t); setTimeout(() => t.remove(), 3500); }
async function load(){
  try{
    const [t, c] = await Promise.all([api('/rest/v1/rem_tasks?select=*&order=trigger_at'), api('/rest/v1/rem_categories?select=*&order=id')]);
    if(!t.ok || !c.ok){ view('login'); return; }
    tasks = (await t.json()).filter(x => !x.deleted); cats = await c.json(); sel = new Set([...sel].filter(id => tasks.some(x => x.id === id)));
    $('upd').textContent = 'עודכן ' + new Date().toLocaleTimeString('he-IL', {hour:'2-digit', minute:'2-digit'});
    render(); loadNotes(); loadDocs();
  }catch(e){ $('upd').textContent = 'שגיאת רשת'; }
}
function start(){
  clearInterval(timer);
  if(!cfg.url){ view('setup'); return; }
  if(!sess){ view('login'); return; }
  view('app'); load(); timer = setInterval(load, 30000);
}

function epochDayOf(ms){ const d = new Date(ms); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5); }
function fromEpochDay(n){ return new Date(n * 864e5).toISOString().slice(0, 10); }
function toEpochDay(str){ const [y, m, d] = str.split('-').map(Number); return Math.floor(Date.UTC(y, m - 1, d) / 864e5); }
// a weekly time is "HH:mm" or, for "every N weeks", "HH:mm/N/startEpochDay"
function parseTok(k){ const p = String(k).split('/'); return {t:p[0], n:Math.max(1, +p[1] || 1), a:+p[2] || 0}; }
function mkTok(o){ return o.n > 1 ? o.t + '/' + o.n + '/' + o.a : o.t; }
function slotLabel(k){ const o = parseTok(k); return o.n > 1 ? o.t + ' (' + everyText(o.n, 'w') + ')' : o.t; }
function slotActive(o, ep){
  if(o.n <= 1 || o.a <= 0) return true;
  if(ep < o.a) return false;
  const w = Math.floor((ep + 4) / 7) - Math.floor((o.a + 4) / 7);
  return ((w % o.n) + o.n) % o.n === 0;
}
function schedule(t){
  if(t.slots){
    const m = {};
    t.slots.split(';').forEach(p => { const [d, ts] = p.split('='); if(ts) m[+d] = ts.split(',').filter(Boolean); });
    const lg = (t.repeat_mode === 'SCHEDULE' && (t.every_n || 1) > 1 && t.anchor > 0) ? epochDayOf(t.anchor) : 0;   // older single "every N weeks"
    if(lg) Object.keys(m).forEach(d => { m[d] = m[d].map(x => x.includes('/') ? x : x + '/' + t.every_n + '/' + lg); });
    return m;
  }
  const ts = (t.times || '').split(',').filter(Boolean), m = {};
  for(let i = 0; i < 7; i++) if(t.days & (1 << i)) m[i] = ts;
  return m;
}
function dateList(t){ return (t.slots || '').split(',').map(x => +x.trim()).filter(Boolean).sort((a, b) => a - b); }
function fmtShort(ms){ const d = new Date(ms); return d.getDate() + '/' + (d.getMonth() + 1) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
function everyText(n, u){
  if(u === 'd') return n === 1 ? 'כל יום' : n === 2 ? 'כל יומיים' : 'כל ' + n + ' ימים';
  if(u === 'w') return n === 1 ? 'כל שבוע' : n === 2 ? 'כל שבועיים' : 'כל ' + n + ' שבועות';
  return n === 1 ? 'כל חודש' : n === 2 ? 'כל חודשיים' : 'כל ' + n + ' חודשים';
}
function recText(t){
  const n = t.every_n || 1;
  if(t.repeat_mode === 'MONTHLY') return everyText(n, 'm');
  if(t.repeat_mode === 'DAILY') return everyText(n, 'd');
  if(t.repeat_mode === 'LIST'){ const l = dateList(t); return l.length + ' התראות: ' + l.map(fmtShort).join('  ·  '); }
  if(t.repeat_mode !== 'SCHEDULE') return '';
  const groups = {};
  Object.entries(schedule(t)).forEach(([d, ts]) => { const k = ts.map(slotLabel).join('  '); (groups[k] = groups[k] || []).push(+d); });
  return Object.entries(groups).map(([k, ds]) => (ds.length === 7 ? 'כל יום' : ds.sort().map(d => DAY_L[d] + '׳').join(' ')) + ' · ' + k).join('\n');
}
const startOfDay = d => { const x = new Date(d); x.setHours(0,0,0,0); return x; };
function whenText(ms){
  const d = new Date(ms), diff = Math.round((startOfDay(d) - startOfDay(new Date())) / 864e5);
  const time = d.toLocaleTimeString('he-IL', {hour:'2-digit', minute:'2-digit', hour12:false});
  if(diff === 0) return 'היום ' + time;
  if(diff === 1) return 'מחר ' + time;
  return d.toLocaleDateString('he-IL', {weekday:'short', day:'numeric', month:'numeric'}) + ' ' + time;
}
function bucket(t, now){
  if(t.done) return 5;
  if(t.alert_mode === 'NONE') return 6;
  if((t.repeat_mode === 'NONE' || (t.repeat_mode === 'LIST' && t.fired)) && t.trigger_at < now) return 0;
  const diff = Math.round((startOfDay(new Date(t.trigger_at)) - startOfDay(new Date())) / 864e5);
  return diff <= 0 ? 1 : diff === 1 ? 2 : diff < 7 ? 3 : 4;
}
function colorOf(n){ return '#' + (Number(BigInt.asUintN(32, BigInt(n)) & 0xFFFFFFn)).toString(16).padStart(6, '0'); }
function el(tag, cls, text){ const e = document.createElement(tag); if(cls) e.className = cls; if(text != null) e.textContent = text; return e; }

function render(){
  const now = Date.now(), q = $('q').value.trim().toLowerCase();
  const noAl = t => t.alert_mode === 'NONE';
  const isRecT = t => !noAl(t) && t.repeat_mode !== 'NONE';
  const inFilter = t => filter === -4 ? isRecT(t) : filter === -1 ? noAl(t) : filter === -3 ? !!t.important : filter === -2 ? (!noAl(t) && bucket(t, now) <= 1) : (!noAl(t) && !isRecT(t) && (filter === null || t.category_id === filter));
  { const n = tasks.filter(t => !t.done && inFilter(t)).length;
    $('count').textContent = filter === -1 ? (n ? n + ' פריטים ברשימה ללא התראה' : 'הרשימה ריקה') : filter === -3 ? n + ' תזכורות חשובות' : filter === -2 ? n + ' תזכורות להיום' : filter === -4 ? n + ' תזכורות חוזרות' : n + ' תזכורות פעילות'; }
  const chips = $('chips'); chips.innerHTML = '';
  const mk = (label, id, color) => {
    const c = el('div', 'chip' + (filter === id ? ' on' : ''));
    if(color){ const d = el('span', 'dot'); d.style.background = color; c.appendChild(d); }
    c.appendChild(document.createTextNode(label)); c.onclick = () => { filter = id; render(); }; chips.appendChild(c);
  };
  mk('הכל', null); mk('📅 היום', -2); mk('🔁 חוזרות', -4); mk('⭐ חשוב', -3); mk('ללא התראה', -1); cats.forEach(c => mk(c.name, c.id, colorOf(c.color)));
  const byCat = Object.fromEntries(cats.map(c => [c.id, c]));
  $('doneToggle').textContent = (showDone ? 'הסתר' : 'הצג') + ' משימות שהושלמו (' + tasks.filter(t => t.done).length + ')';
  renderSelBar();
  const shown = tasks.filter(t => (showDone || !t.done) &&
    (q ? true : inFilter(t)) &&
    (!q || (t.title + ' ' + t.notes).toLowerCase().includes(q)));
  const list = $('list'); list.innerHTML = '';
  if(!shown.length){ list.appendChild(el('div', 'empty', 'אין תזכורות')); return; }
  const groups = {};
  shown.forEach(t => (groups[bucket(t, now)] = groups[bucket(t, now)] || []).push(t));
  const byImp = (a, b) => (b.important ? 1 : 0) - (a.important ? 1 : 0) || a.trigger_at - b.trigger_at;
  const addCard = (t, k) => {
      const card = el('div', 'card' + (t.done ? ' done' : '') + (sel.has(t.id) ? ' sel' : ''));
      card.onclick = () => { if(sel.size) toggleSel(t.id); else openEd(t); };
      const ck = el('div', 'ck' + (t.done ? ' done' : '') + (sel.has(t.id) ? ' sel' : ''), sel.has(t.id) ? '✓' : (t.done ? '✓' : (t.repeat_mode !== 'NONE' ? '↻' : '')));
      ck.onclick = ev => { ev.stopPropagation(); toggleSel(t.id); };
      card.appendChild(ck);
      const main = el('div', 'main');
      main.appendChild(el('div', 'title', (t.important ? '⭐ ' : '') + t.title));
      if(!noAl(t)) main.appendChild(el('div', 'when' + (k == 0 ? ' late' : ''), (t.repeat_mode !== 'NONE' && !(t.repeat_mode === 'LIST' && t.fired) ? 'הבא: ' : '') + whenText(t.trigger_at)));
      if(!t.done && t.snooze_until > Date.now()){ const d = new Date(t.snooze_until); main.appendChild(el('div', 'snz', '(במצב נודניק · נדחה ל-' + String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0') + ')')); }
      const rec = noAl(t) ? '' : recText(t);
      if(rec){
        const open = expRec.has(t.id);
        const rd = el('div', 'rec', open ? '↻ חוזרת ▴\n' + rec : '↻ חוזרת ▾'); rd.style.cursor = 'pointer';
        rd.onclick = ev => { ev.stopPropagation(); if(open) expRec.delete(t.id); else expRec.add(t.id); render(); };
        main.appendChild(rd);
      }
      if(t.notes) main.appendChild(el('div', 'notes', t.notes));
      if(t.docs) { const ls = parseLinks(t.docs); if(ls.length) main.appendChild(linkChips(ls)); }
      card.appendChild(main);
      const cat = byCat[t.category_id];
      if(cat){
        const tag = el('div', 'tag'); const col = colorOf(cat.color);
        tag.style.background = col + '29';
        const d = el('span', 'dot'); d.style.background = col; tag.appendChild(d); tag.appendChild(document.createTextNode(cat.name));
        card.appendChild(tag);
      }
      list.appendChild(card);
  };
  if(filter === -1){
    // list-only reminders, grouped into their sub-lists
    const byList = {};
    shown.forEach(t => { const n = (t.list_name || '').trim(); (byList[n] = byList[n] || []).push(t); });
    const allNames = Object.keys(byList).filter(n => n).sort().concat(byList[''] && Object.keys(byList).some(n => n) ? [''] : []);
    if(listFilter !== null && !(listFilter in byList)) listFilter = null;
    const names = allNames.filter(n => listFilter === null || n === listFilter);
    const nb = el('div', 'chips');
    nb.appendChild(chip('כל הרשימות', listFilter === null, () => { listFilter = null; render(); }));
    allNames.forEach(n => nb.appendChild(chip(n || 'כללי', listFilter === n, () => { listFilter = n; render(); })));
    nb.appendChild(chip('＋ רשימה חדשה', false, () => { const n = (prompt('שם הרשימה החדשה (למשל: קניות)') || '').trim(); if(n) openEd(null, {alert:'NONE', list:n}); }));
    list.appendChild(nb);
    names.forEach(n => {
      if(names.length > 1 || n || listFilter !== null){
        const h = el('h2', '', (n || 'כללי') + '  ' + byList[n].filter(t => !t.done).length);
        const bar = el('span'); bar.style.cssText = 'font-size:14px;font-weight:400;margin-inline-start:12px';
        const add = el('button', 'ghost', '＋ פריט'); add.onclick = () => openEd(null, {alert:'NONE', list:n});
        bar.appendChild(add);
        const ex = el('button', 'ghost', '⬇ ייצוא'); ex.onclick = () => exportList(n, byList[n]);
        bar.appendChild(ex);
        if(n){
          const rn = el('button', 'ghost', '✎ שם'); rn.onclick = () => renameList(n);
          const dl = el('button', 'ghost', '🗑 מחק'); dl.onclick = () => deleteList(n);
          bar.appendChild(rn); bar.appendChild(dl);
        }
        h.appendChild(bar); list.appendChild(h);
      }
      byList[n].sort(byImp).forEach(t => addCard(t, 6));
    });
  } else Object.keys(groups).sort().forEach(k => {
    if(k != 6) list.appendChild(el('h2', k == 0 ? 'late' : '', BUCKETS[k]));
    groups[k].sort(byImp).forEach(t => addCard(t, k));
  });
}
function exportList(name, rows){
  const label = name || 'כללי';
  const lines = [label];
  rows.slice().sort((a, b) => (b.important ? 1 : 0) - (a.important ? 1 : 0) || a.trigger_at - b.trigger_at).forEach(t => {
    lines.push((t.done ? '☑ ' : '☐ ') + (t.important ? '⭐ ' : '') + t.title);
    if(t.notes) String(t.notes).split('\n').forEach(l => lines.push('    ' + l));
  });
  const blob = new Blob(['\ufeff' + lines.join('\r\n') + '\r\n'], {type:'text/plain;charset=utf-8'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = label + '.txt';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function renameList(old){
  const n = (prompt('שם חדש לרשימה', old) || '').trim(); if(!n || n === old) return;
  const ids = tasks.filter(t => t.alert_mode === 'NONE' && (t.list_name || '').trim() === old).map(t => t.id);
  if(await patch(ids, {list_name:n})) await load();
}
async function deleteList(name){
  const ids = tasks.filter(t => t.alert_mode === 'NONE' && (t.list_name || '').trim() === name).map(t => t.id);
  if(!confirm('למחוק את הרשימה "' + name + '" ואת ' + ids.length + ' הפריטים שבה?')) return;
  if(await patch(ids, {deleted:true})) await load();
}
const VIBS = [['STRONG','חזק'],['SHORT','קצר'],['PULSE','פולסים'],['NONE','ללא']];
const REPS = [['NONE','חד-פעמי'],['REC','חוזרת'],['LIST','מספר חזרות מוגדר']];
const UNITS = [['DAILY','יום'],['SCHEDULE','שבוע'],['MONTHLY','חודש']];
const isRec = r => r === 'DAILY' || r === 'SCHEDULE' || r === 'MONTHLY';
const DAY_N = ['ראשון','שני','שלישי','רביעי','חמישי','שישי','שבת'];
const rid = () => Math.floor(1e9 + Math.random() * 1.0e9);

function toggleDone(){ showDone = !showDone; LS.setItem('showDone', showDone ? '1' : '0'); render(); }
function toggleSel(id){ sel.has(id) ? sel.delete(id) : sel.add(id); render(); }

async function patch(ids, fields){
  const r = await api('/rest/v1/rem_tasks?id=in.(' + ids.join(',') + ')', {method:'PATCH', headers:{Prefer:'return=minimal'},
    body:JSON.stringify(Object.assign({updated_at:Date.now()}, fields))});
  if(!r.ok){ toast('השמירה נכשלה (' + r.status + '). האם הרצת את עדכון ה-SQL ב-Supabase?'); return false; }
  return true;
}
async function bulk(fields, ok){
  if(await patch([...sel], fields)){ sel = new Set(); await load(); if(ok) toast(ok); }
}
function renderSelBar(){
  const b = $('selbar'); b.innerHTML = '';
  b.classList.toggle('hide', !sel.size);
  if(!sel.size) return;
  b.appendChild(el('b', '', sel.size + ' נבחרו'));
  const add = (label, fn, cls) => { const x = el('button', cls || 'sec', label); x.onclick = fn; b.appendChild(x); };
  add('הושלמו', () => bulk({done:true}));
  add('בטל השלמה', () => bulk({done:false, fired:false}));
  const s = el('select'); s.appendChild(new Option('קטגוריה…', ''));
  s.appendChild(new Option('ללא קטגוריה', '0'));
  cats.forEach(c => s.appendChild(new Option(c.name, String(c.id))));
  s.onchange = () => { if(s.value !== '') bulk({category_id:+s.value}); };
  b.appendChild(s);
  if(tasks.some(t => sel.has(t.id) && t.alert_mode === 'NONE')) add('העבר לרשימה', () => {
    const names = [...new Set(tasks.filter(t => t.alert_mode === 'NONE').map(t => (t.list_name || '').trim()).filter(Boolean))].sort();
    const n = prompt('העבר לרשימה (השאר ריק = כללי).\nרשימות קיימות: ' + (names.join(', ') || '—'));
    if(n !== null) bulk({list_name:n.trim()}, 'הועבר');
  });
  add('מחק', () => { if(confirm('למחוק ' + sel.size + ' תזכורות?')) bulk({deleted:true}); }, 'danger');
  add('ביטול', () => { sel = new Set(); render(); });
}
async function clearDone(){
  const ids = tasks.filter(t => t.done).map(t => t.id);
  if(!ids.length){ toast('אין משימות שהושלמו'); return; }
  if(!confirm('למחוק ' + ids.length + ' משימות שהושלמו?')) return;
  if(await patch(ids, {deleted:true})) await load();
}

// ---------- editor
function nextOcc(m, after){
  const base = new Date(after); base.setHours(0,0,0,0);
  let maxN = 1; Object.values(m).forEach(ts => ts.forEach(k => { maxN = Math.max(maxN, parseTok(k).n); }));
  for(let d = 0; d <= 7 * maxN + 8; d++){
    const day = new Date(base); day.setDate(base.getDate() + d);
    const toks = m[day.getDay()]; if(!toks) continue;
    const ep = epochDayOf(day.getTime());
    const times = toks.map(parseTok).filter(o => slotActive(o, ep)).map(o => o.t).sort();
    for(const t of times){
      const [h, mi] = t.split(':'); const x = new Date(day); x.setHours(+h, +mi, 0, 0);
      if(x.getTime() > after) return x.getTime();
    }
  }
  return null;
}
const pad = n => String(n).padStart(2, '0');
function toLocalInput(ms){ const d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function encodeSlots(m){
  return Object.keys(m).map(Number).sort().filter(d => m[d].length).map(d => d + '=' + [...m[d]].sort().join(',')).join(';');
}
function renderEdDocs(){
  const list = $('edDocsList'), add = $('edDocsAdd'); list.innerHTML = ''; add.innerHTML = '';
  ed.docs.forEach((l, i) => {
    const row = el('div', 'bar'); row.style.margin = '4px 0';
    const b = el('button', 'sec', linkIcon(l) + ' ' + linkLabel(l)); b.style.flex = '1'; b.onclick = () => openLink(l);
    const x = el('button', 'ghost', '✕'); x.onclick = () => { syncEdInputs(); ed.docs.splice(i, 1); renderEd(); };
    row.appendChild(b); row.appendChild(x); list.appendChild(row);
  });
  if(ed.docs.length >= 3) return;
  if(!docs.length && !docsMissing) loadDocs().then(() => { if(ed && !$('modal').classList.contains('hide')) renderEdDocs(); });
  const sel = el('select'); sel.appendChild(new Option('＋ מסמך מהרשימה…', ''));
  docs.forEach(d => sel.appendChild(new Option(d.name, d.name)));
  sel.onchange = () => { if(!sel.value) return; syncEdInputs(); ed.docs.push({t:'doc', n:sel.value}); renderEd(); };
  add.appendChild(sel);
  const r = el('div', 'bar'); r.style.margin = '6px 0 0';
  const u = el('input'); u.placeholder = 'קישור Drive / OneDrive'; u.style.flex = '1';
  const n = el('input'); n.placeholder = 'שם (לא חובה)'; n.style.flex = '1';
  const go = el('button', 'sec', 'הוסף קישור'); go.onclick = () => {
    const v = u.value.trim(); if(!/^https?:\/\//i.test(v)) return toast('הדבק קישור שמתחיל ב-https');
    syncEdInputs(); ed.docs.push({t:'url', u:v, n:n.value.trim()}); renderEd();
  };
  r.appendChild(u); r.appendChild(n); r.appendChild(go); add.appendChild(r);
}
function openEd(t, preset){
  const isNew = !t;
  const now = new Date(); now.setHours(now.getHours() + 1, 0, 0, 0);
  ed = isNew
    ? {id:rid(), alert:(preset && preset.alert) || (filter === -1 ? 'NONE' : 'ONCE'), list:(preset && preset.list) || (filter === -1 && listFilter ? listFilter : ''), imp:(filter === -3), every:1, anchor:0, origRep:'NONE', origEvery:1, dates:[0,1,2].map(i => toLocalInput(now.getTime() + i * 864e5)), title:'', notes:'', loc:'', travel:0, docs:[], cat:0, rep:'NONE', dt:toLocalInput(now.getTime()), sch:{}, vib:'STRONG', sound:'', done:false, isNew:true}
    : {id:t.id, alert:t.alert_mode || 'ONCE', list:(t.list_name || ''), imp:!!t.important, every:t.every_n || 1, anchor:t.anchor || 0, origRep:t.repeat_mode, origEvery:t.every_n || 1, lastRec:isRec(t.repeat_mode) ? t.repeat_mode : 'SCHEDULE', dates:(t.repeat_mode === 'LIST' && dateList(t).length ? dateList(t) : [0,1,2].map(i => t.trigger_at + i * 864e5)).map(toLocalInput), title:t.title, notes:t.notes || '', loc:t.location || '', travel:t.travel_min || 0, docs:parseLinks(t.docs), cat:t.category_id, rep:t.repeat_mode, dt:toLocalInput(t.trigger_at), sch:schedule(t), vib:t.vibration, sound:t.sound || '', done:t.done, isNew:false, origNone:t.alert_mode === 'NONE', origTrig:t.trigger_at};
  $('edTitleH').textContent = isNew ? 'תזכורת חדשה' : 'עריכת תזכורת';
  $('edTitle').value = ed.title; $('edNotes').value = ed.notes; $('edLoc').value = ed.loc || ''; $('edTravel').value = ed.travel || ''; $('edDt').value = ed.dt; $('edErr').textContent = '';
  $('edDel').classList.toggle('hide', isNew); $('edDone').classList.toggle('hide', isNew);
  $('edDone').textContent = ed.done ? 'בטל השלמה' : 'סמן כהושלמה';
  renderEd(); $('modal').classList.remove('hide');
  if(isNew) setTimeout(() => { try{ $('edTitle').focus(); }catch(e){} }, 50);
}
function closeEd(){ $('modal').classList.add('hide'); ed = null; }
function chip(label, on, fn, color){
  const c = el('div', 'chip' + (on ? ' on' : ''));
  if(color){ const d = el('span', 'dot'); d.style.background = color; c.appendChild(d); }
  c.appendChild(document.createTextNode(label)); c.onclick = fn; return c;
}
function renderEd(){
  renderEdDocs();
  const cc = $('edCats'); cc.innerHTML = '';
  cc.appendChild(chip('ללא', !ed.cat, () => { ed.cat = 0; renderEd(); }));
  cats.forEach(c => cc.appendChild(chip(c.name, ed.cat === c.id, () => { ed.cat = c.id; renderEd(); }, colorOf(c.color))));
  const rr = $('edRep'); rr.innerHTML = '';
  REPS.forEach(([k, l]) => rr.appendChild(chip(l, k === 'REC' ? isRec(ed.rep) : ed.rep === k, () => { syncEdInputs(); ed.rep = k === 'REC' ? (ed.lastRec || 'SCHEDULE') : k; renderEd(); })));
  $('edRec').classList.toggle('hide', !isRec(ed.rep));
  $('edEveryBox').classList.toggle('hide', ed.rep === 'SCHEDULE');
  const uu = $('edUnit'); uu.innerHTML = '';
  UNITS.forEach(([k, l]) => uu.appendChild(chip(l, ed.rep === k, () => { syncEdInputs(); ed.rep = k; ed.lastRec = k; renderEd(); })));
  $('edEveryN').value = ed.every || 1; renderEdLabel();
  const al = $('edAlert'); al.innerHTML = '';
  [['ONCE','עם התראה'],['NONE','ללא התראה']].forEach(([k, l]) => al.appendChild(chip(l, ed.alert === k, () => { syncEdInputs(); ed.alert = k; renderEd(); })));
  al.appendChild(chip('⭐ חשוב', ed.imp, () => { syncEdInputs(); ed.imp = !ed.imp; renderEd(); }));
  $('edWhen').classList.toggle('hide', ed.alert === 'NONE');
  $('edListBox').classList.toggle('hide', ed.alert !== 'NONE');
  { const lc = $('edListChips'); lc.innerHTML = '';
    const names = [...new Set(tasks.filter(t => t.alert_mode === 'NONE').map(t => (t.list_name || '').trim()).filter(Boolean))].sort();
    if(ed.list && !names.includes(ed.list.trim())) { /* typed new name */ }
    lc.appendChild(chip('כללי', !ed.list.trim(), () => { syncEdInputs(); ed.list = ''; $('edListNew').value = ''; renderEd(); }));
    names.forEach(n => lc.appendChild(chip(n, ed.list.trim() === n, () => { syncEdInputs(); ed.list = n; $('edListNew').value = ''; renderEd(); })));
    if(!names.includes(ed.list.trim())) $('edListNew').value = ed.list; }
  $('edVibBox').classList.toggle('hide', ed.alert === 'NONE');
  $('edList').classList.toggle('hide', ed.rep !== 'LIST');
  const cn = $('edCnt'); cn.innerHTML = '';
  for(let n = 1; n <= 10; n++) cn.appendChild(chip(String(n), ed.dates.length === n, () => {
    syncEdInputs();
    while(ed.dates.length < n){ const last = ed.dates.length ? new Date(ed.dates[ed.dates.length - 1]) : new Date(); last.setDate(last.getDate() + 1); ed.dates.push(toLocalInput(last.getTime())); }
    ed.dates.length = n; renderEd();
  }));
  const dd2 = $('edDates'); dd2.innerHTML = '';
  ed.dates.forEach((v, i) => {
    const row = el('div', 'dayrow'); row.appendChild(el('b', '', 'התראה ' + (i + 1)));
    const inp = el('input'); inp.type = 'datetime-local'; inp.value = v; inp.onchange = () => { ed.dates[i] = inp.value; };
    row.appendChild(inp); dd2.appendChild(row);
  });
  const vv = $('edVib'); vv.innerHTML = '';
  VIBS.forEach(([k, l]) => vv.appendChild(chip(l, ed.vib === k, () => { ed.vib = k; renderEd(); })));
  $('edOnce').classList.toggle('hide', ed.rep === 'SCHEDULE' || ed.rep === 'LIST');
  $('edSch').classList.toggle('hide', ed.rep !== 'SCHEDULE');
  const dd = $('edDays'); dd.innerHTML = '';
  for(let d = 0; d < 7; d++){
    const x = el('div', 'day' + (ed.sch[d] ? ' on' : ''), DAY_L[d]);
    x.title = DAY_N[d];
    x.onclick = () => { syncEdInputs(); if(ed.sch[d]) delete ed.sch[d]; else ed.sch[d] = ['08:00']; renderEd(); };
    dd.appendChild(x);
  }
  const tt = $('edTimes'); tt.innerHTML = '';
  Object.keys(ed.sch).map(Number).sort().forEach(d => {
    const row = el('div', 'dayrow'); row.appendChild(el('b', '', 'יום ' + DAY_N[d]));
    row.style.flexWrap = 'wrap';
    ed.sch[d].forEach((tok, i) => {
      const o = parseTok(tok);
      const grp = el('div'); grp.style.cssText = 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:4px 0';
      const inp = el('input'); inp.type = 'time'; inp.value = o.t; inp.dir = 'ltr';
      inp.onchange = () => { const x = parseTok(ed.sch[d][i]); x.t = inp.value; ed.sch[d][i] = mkTok(x); };
      const ev = el('input'); ev.type = 'number'; ev.min = 1; ev.max = 52; ev.value = o.n; ev.style.width = '64px'; ev.title = 'כל כמה שבועות';
      ev.onchange = () => {
        syncEdInputs();
        const x = parseTok(ed.sch[d][i]); x.n = Math.max(1, Math.min(52, +ev.value || 1));
        if(x.n > 1 && !x.a) x.a = epochDayOf(Date.now());
        ed.sch[d][i] = mkTok(x); renderEd();
      };
      grp.appendChild(inp); grp.appendChild(el('span', '', 'כל')); grp.appendChild(ev); grp.appendChild(el('span', '', o.n === 1 ? 'שבוע' : 'שבועות'));
      if(o.n > 1){
        const dt = el('input'); dt.type = 'date'; dt.value = fromEpochDay(o.a);
        dt.onchange = () => { const x = parseTok(ed.sch[d][i]); if(dt.value) x.a = toEpochDay(dt.value); ed.sch[d][i] = mkTok(x); };
        grp.appendChild(el('span', '', 'מתאריך')); grp.appendChild(dt);
      }
      const rm = el('button', 'ghost', '✕'); rm.onclick = () => { syncEdInputs(); ed.sch[d].splice(i, 1); if(!ed.sch[d].length) delete ed.sch[d]; renderEd(); };
      grp.appendChild(rm); row.appendChild(grp);
    });
    const add = el('button', 'sec', '+ שעה'); add.onclick = () => { syncEdInputs(); ed.sch[d].push('12:00'); renderEd(); };
    row.appendChild(add); tt.appendChild(row);
  });
}
function renderEdLabel(){ const n = Math.max(1, Math.min(99, +$('edEveryN').value || 1)); $('edEveryLbl').textContent = ed.rep === 'DAILY' ? (n === 1 ? 'יום' : 'ימים') : ed.rep === 'SCHEDULE' ? (n === 1 ? 'שבוע' : 'שבועות') : (n === 1 ? 'חודש' : 'חודשים'); }
function syncEdInputs(){ ed.title = $('edTitle').value; ed.notes = $('edNotes').value; ed.loc = $('edLoc').value; ed.travel = Math.max(0, Math.min(999, +$('edTravel').value || 0)); ed.dt = $('edDt').value; ed.every = Math.max(1, Math.min(99, +$('edEveryN').value || 1)); }
async function saveEd(){
  syncEdInputs();
  const err = m => { $('edErr').textContent = m; };
  if(!ed.title.trim()) return err('חסרה כותרת');
  const sch = {}; if(ed.alert !== 'NONE') Object.keys(ed.sch).forEach(d => { const ts = ed.sch[d].filter(Boolean); if(ts.length) sch[d] = ts; });
  let trig, slotsOut = '', fired = false;
  if(ed.alert === 'NONE'){
    trig = ed.origNone && ed.origTrig ? ed.origTrig : Date.now(); ed.rep = 'NONE';
  } else if(ed.rep === 'LIST'){
    const ms = ed.dates.map(v => new Date(v).getTime()).filter(x => x > 0).sort((a, b) => a - b);
    if(!ms.length || ms.length !== ed.dates.length) return err('חסר תאריך באחת ההתראות');
    slotsOut = ms.join(',');
    const nx = ms.find(x => x > Date.now()); trig = nx || ms[ms.length - 1]; fired = !nx;
  } else if(ed.rep === 'SCHEDULE'){
    if(!Object.keys(sch).length) return err('בחר לפחות יום אחד עם שעה');
    trig = nextOcc(sch, Date.now()) || Date.now() + 60000;
  } else {
    if(!ed.dt) return err('חסר תאריך ושעה');
    trig = new Date(ed.dt).getTime();
  }
  const row = {id:ed.id, title:ed.title.trim(), notes:ed.notes.trim(), category_id:ed.cat, trigger_at:trig,
    repeat_mode:ed.rep, days:0, times:'', slots:ed.rep === 'SCHEDULE' ? encodeSlots(sch) : slotsOut, sound:ed.sound, vibration:ed.vib,
    done:false, fired:fired, snooze_until:0, updated_at:Date.now(), deleted:false,
    alert_mode:ed.alert, important:!!ed.imp, list_name:(ed.alert === 'NONE' ? (ed.list || '').trim() : ''), docs:(ed.docs && ed.docs.length ? JSON.stringify(ed.docs) : ''),
    location:(ed.alert === 'NONE' ? '' : (ed.loc || '').trim()), travel_min:(ed.alert === 'NONE' || !(ed.loc || '').trim() ? 0 : (ed.travel || 0)),
    every_n:(ed.alert !== 'NONE' && (ed.rep === 'DAILY' || ed.rep === 'MONTHLY')) ? (ed.every || 1) : 1, anchor:0};
  let r = await api('/rest/v1/rem_tasks?on_conflict=id', {method:'POST', headers:{Prefer:'resolution=merge-duplicates,return=minimal'}, body:JSON.stringify([row])});
  if(r.status === 400 && !row.location && !row.travel_min){ delete row.location; delete row.travel_min; r = await api('/rest/v1/rem_tasks?on_conflict=id', {method:'POST', headers:{Prefer:'resolution=merge-duplicates,return=minimal'}, body:JSON.stringify([row])}); }
  if(r.status === 400 && !row.docs){ delete row.docs; r = await api('/rest/v1/rem_tasks?on_conflict=id', {method:'POST', headers:{Prefer:'resolution=merge-duplicates,return=minimal'}, body:JSON.stringify([row])}); }
  if(!r.ok) return err('השמירה נכשלה (' + r.status + '). האם הרצת את עדכון ה-SQL ב-Supabase?');
  closeEd(); await load(); toast('נשמר. בטלפון זה מתעדכן תוך כ-15 שניות כשהאפליקציה פתוחה, ובכל מקרה עד 15 דקות');
}
async function edToggleDone(){
  const id = ed.id, done = !ed.done; closeEd();
  if(await patch([id], done ? {done:true} : {done:false, fired:false})) await load();
}
async function edDelete(){
  if(!confirm('למחוק את התזכורת?')) return;
  const id = ed.id; closeEd();
  if(await patch([id], {deleted:true})) await load();
}

// ---------- notes ----------
let notes = [], notesMissing = false, nCat = null, nd = null, nEd = null;
// ?tab=… comes from the shared bar on the "אנשי הקשר שלי" site
const urlTab = new URLSearchParams(location.search).get('tab');
let tab = ['notes', 'docs', 'rem', 'diary', 'contacts', 'tr'].includes(urlTab) ? urlTab : ['notes', 'docs', 'rem', 'diary', 'contacts', 'tr'].includes(LS.getItem('tab')) ? LS.getItem('tab') : 'diary';
if(urlTab) history.replaceState(null, '', location.pathname + location.hash);
const NOTE_COLORS = {red:['#F9D0CC','#5C2B29'], orange:['#FCDDB5','#614A19'], yellow:['#FFF2B3','#635D19'], green:['#D4EFC2','#345128'],
  teal:['#BFEBE4','#16504B'], blue:['#CBE3F8','#2D4F6B'], purple:['#E1D4F5','#4B3A6F'], pink:['#F8D1E6','#5F3150'], gray:['#E3E5EA','#3C3F44']};
const isDark = () => uiDark();
const ncolor = k => NOTE_COLORS[k] ? NOTE_COLORS[k][isDark() ? 1 : 0] : '';
function setTab(t){
  tab = t; LS.setItem('tab', t); document.querySelector('.wrap').classList.toggle('wide', t === 'diary' || t === 'contacts');
  $('contactsView').classList.toggle('hide', t !== 'contacts'); $('tabContacts').classList.toggle('on', t === 'contacts');
  if(t === 'contacts') showContacts();
  $('diaryView').classList.toggle('hide', t !== 'diary'); $('tabDiary').classList.toggle('on', t === 'diary');
  $('remView').classList.toggle('hide', t !== 'rem'); $('notesView').classList.toggle('hide', t !== 'notes'); $('docsView').classList.toggle('hide', t !== 'docs');
  $('tabRem').classList.toggle('on', t === 'rem'); $('tabNotes').classList.toggle('on', t === 'notes'); $('tabDocs').classList.toggle('on', t === 'docs');
  $('trView').classList.toggle('hide', t !== 'tr'); $('tabTr').classList.toggle('on', t === 'tr');
  if(t === 'tr') loadTr();
  if(t === 'notes') renderNotes();
  if(t === 'docs') loadDocs();
  if(t === 'diary'){ dyWarnPending = true; loadDiary(); }
}


// ---------- voice-message transcripts: the phone mirrors the latest ones as the hidden row key=__tr ----------
let trItems = [];
async function loadTr(force){
  $('trMsg').textContent = '';
  try{
    const r = await api('/rest/v1/rem_events?select=location&key=eq.__tr&limit=1');
    if(r.ok){ const j = await r.json(); trItems = (j[0] && j[0].location) ? (JSON.parse(j[0].location) || []) : []; }
    else $('trMsg').textContent = 'טעינה נכשלה (' + r.status + ')';
  }catch(e){ $('trMsg').textContent = 'טעינה נכשלה'; }
  renderTr(); if(force) toast('עודכן');
}

async function trUpload(inp){
  const f = inp.files && inp.files[0]; inp.value = ''; if(!f) return;
  if(f.size > 4 * 1024 * 1024){ toast('הקובץ גדול מדי (עד 4MB)'); return; }
  toast('מעלה…');
  try{
    const b64 = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = rej; fr.readAsDataURL(f); });
    const row = {key:'__up_' + Date.now(), title:f.name, start_ms:4102444800000, end_ms:4102444800000, all_day:false, color:0, location:'', cal:'', rep:false, docs:b64, travel_min:0};
    let r = await api('/rest/v1/rem_events?on_conflict=user_id,key', {method:'POST', headers:{Prefer:'resolution=merge-duplicates,return=minimal'}, body:JSON.stringify([row])});
    if(r.status === 400){ delete row.travel_min; r = await api('/rest/v1/rem_events?on_conflict=user_id,key', {method:'POST', headers:{Prefer:'resolution=merge-duplicates,return=minimal'}, body:JSON.stringify([row])}); }
    if(r.ok) toast('הועלה ✓ הטלפון יתמלל בסנכרון הבא (עד 15 דק׳) והתמלול יופיע כאן');
    else toast('ההעלאה נכשלה (' + r.status + ')');
  }catch(e){ toast('ההעלאה נכשלה'); }
}
function renderTr(){
  const q = ($('trQ').value || '').trim().toLowerCase(), box = $('trList'); box.innerHTML = '';
  $('trCount').textContent = trItems.length ? trItems.length + ' תמלולים אחרונים' : 'אין תמלולים עדיין – הם יופיעו כאן אחרי הסנכרון הבא מהטלפון';
  trItems.filter(t => !q || ((t.txt || '') + ' ' + (t.n || '')).toLowerCase().includes(q)).forEach(t => {
    const c = el('div', 'card'); c.style.cssText = 'box-sizing:border-box;width:100%;max-width:100%;min-width:0;overflow:hidden;padding:12px 14px;margin:8px 0;border-radius:12px;background:var(--card,#fff);border:1px solid #0001';
    const d = new Date(t.at), dur = t.d ? ' · ' + Math.floor(t.d / 60000) + ':' + String(Math.floor(t.d / 1000) % 60).padStart(2, '0') : '';
    const h = el('div', '', ''); h.style.cssText = 'font-weight:700;margin-bottom:4px';
    h.textContent = '🎙️ ' + (t.s || 'הודעה קולית') + ' · ' + d.toLocaleDateString('he-IL') + ' ' + d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) + dur;
    const p = el('div', '', ''); p.style.cssText = 'white-space:pre-wrap;line-height:1.55;overflow-wrap:anywhere;word-break:break-word;max-width:100%'; p.textContent = t.txt || '';
    const b = el('button', 'ghost', 'העתק'); b.style.marginTop = '8px'; b.onclick = () => { navigator.clipboard && navigator.clipboard.writeText(t.txt || '').then(() => toast('הועתק')); };
    c.appendChild(h); c.appendChild(p); c.appendChild(b); box.appendChild(c);
  });
}

// ---------- contacts: the Contacts web page, shown inside this window (same site, so login and display settings are shared) ----------
function ctFit(){ const f = $('ctFrame'); if(f && !f.closest('.hide')) f.style.height = Math.max(400, innerHeight - f.getBoundingClientRect().top - 6) + 'px'; }
function showContacts(){
  if(!$('ctFrame')){ const f = document.createElement('iframe'); f.id = 'ctFrame'; f.title = 'אנשי קשר'; f.src = 'https://ilanshahaf-droid.github.io/Contacts-web/'; $('contactsView').appendChild(f); addEventListener('resize', ctFit); }
  requestAnimationFrame(ctFit);
}
addEventListener('storage', e => { if(e.key === 'ui') uiApply(); });

// ---------- linked documents (reminders and diary events): app documents or Drive / OneDrive links, up to 3 ----------
function parseLinks(s){ try{ const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a.filter(x => x && ((x.t === 'doc' && x.n) || (x.t === 'url' && x.u))).slice(0, 3) : []; }catch(e){ return []; } }
const linkIcon = l => l.t === 'url' ? '🔗' : (/\.pdf$/i.test(l.n) ? '📕' : /\.xlsx$/i.test(l.n) ? '📗' : /\.pptx$/i.test(l.n) ? '📙' : '📘');
const linkLabel = l => l.t === 'url' ? (l.n || l.u.replace(/^https?:\/\//, '').slice(0, 40)) : l.n;
function openLink(l){ if(l.t === 'url') window.open(l.u, '_blank', 'noopener'); else openDoc({name:l.n}, /\.pdf$/i.test(l.n)); }
function linkChips(links){
  const box = el('div', 'bar'); box.style.margin = '6px 0 0'; box.style.flexWrap = 'wrap';
  links.forEach(l => { const b = el('button', 'sec', linkIcon(l) + ' ' + linkLabel(l)); b.style.maxWidth = '100%'; b.onclick = e => { e.stopPropagation(); openLink(l); }; box.appendChild(b); });
  return box;
}

// ---------- documents ----------
let docs = [], docsMissing = false;
async function loadDocs(){
  try{
    const r = await api('/rest/v1/rem_docs?select=name,size,updated_at,deleted&deleted=eq.false&order=updated_at.desc');
    if(r.ok){ docs = await r.json(); docsMissing = false; } else docsMissing = r.status === 404 || r.status === 400;
  }catch(e){}
  renderDocs();
}
const niceName = n => { try { return /%[0-9A-Fa-f]{2}/.test(n) ? decodeURIComponent(n) : n; } catch(e) { return n; } };
const fmtSize = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
function renderDocs(){
  $('dmsg').textContent = docsMissing ? 'טבלת המסמכים עוד לא קיימת ב-Supabase. הרץ את הקובץ docs.sql ב-SQL Editor.' : '';
  $('dcount').textContent = docs.length ? docs.length + ' מסמכים' : 'אין מסמכים עדיין';
  const q = ($('dq').value || '').trim().toLowerCase(), box = $('dlist'); box.innerHTML = '';
  docs.filter(d => !q || niceName(d.name).toLowerCase().includes(q)).forEach(d => {
    const pdf = /\.pdf$/i.test(d.name), row = el('div', 'card');
    row.appendChild(el('div', '', pdf ? '📕' : '📄'));
    const mid = el('div', ''); mid.style.flex = '1'; mid.style.minWidth = '0';
    { const nt = el('div', 'nt', niceName(d.name).replace(/\.(pdf|docx)$/i, '')); nt.style.overflowWrap = 'anywhere'; mid.appendChild(nt); }
    mid.appendChild(el('div', 'sub', fmtSize(d.size || 0) + ' · ' + new Date(d.updated_at).toLocaleDateString('he-IL')));
    row.appendChild(mid);
    const open = el('button', 'sec', pdf ? 'פתח' : 'הורד'); open.onclick = e => { e.stopPropagation(); openDoc(d, pdf); };
    const dl = el('button', 'ghost', '⬇'); dl.onclick = e => { e.stopPropagation(); openDoc(d, false); };
    const del = el('button', 'ghost', '🗑'); del.onclick = e => { e.stopPropagation(); delDoc(d); };
    row.appendChild(open); if(pdf) row.appendChild(dl); row.appendChild(del);
    row.onclick = () => openDoc(d, pdf);
    box.appendChild(row);
  });
}
async function docBlob(d){
  const r = await api('/rest/v1/rem_docs?select=data&name=eq.' + encodeURIComponent(d.name));
  if(!r.ok) throw new Error(r.status);
  const a = await r.json(); if(!a.length) throw new Error('missing');
  const bin = atob(a[0].data), u = new Uint8Array(bin.length); for(let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], {type: /\.pdf$/i.test(d.name) ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
}
async function openDoc(d, view){
  try{
    toast('מוריד…'); const b = await docBlob(d), url = URL.createObjectURL(b);
    if(view) window.open(url, '_blank');
    else { const a = document.createElement('a'); a.href = url; a.download = niceName(d.name); document.body.appendChild(a); a.click(); a.remove(); }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }catch(e){ toast('הפתיחה נכשלה'); }
}
async function delDoc(d){
  if(!confirm('למחוק את "' + d.name + '"? הוא יימחק גם מהטלפון בסנכרון הבא.')) return;
  const r = await api('/rest/v1/rem_docs?name=eq.' + encodeURIComponent(d.name), {method:'PATCH', headers:{Prefer:'return=minimal'}, body:JSON.stringify({deleted:true, data:'', size:0, updated_at:Date.now()})});
  if(r.ok) toast('נמחק'); else toast('המחיקה נכשלה');
  loadDocs();
}
function uploadDoc(inp){
  const f = inp.files[0]; inp.value = ''; if(!f) return;
  if(f.size > 6 * 1024 * 1024){ toast('הקובץ גדול מדי (עד 6MB)'); return; }
  const rd = new FileReader();
  rd.onload = async () => {
    const data = String(rd.result).split(',')[1] || '';
    const row = {name:f.name, size:f.size, updated_at:Date.now(), deleted:false, data};
    const r = await api('/rest/v1/rem_docs?on_conflict=user_id,name', {method:'POST', headers:{Prefer:'resolution=merge-duplicates,return=minimal'}, body:JSON.stringify([row])});
    if(r.ok) toast('הועלה. יופיע בטלפון בסנכרון הבא'); else toast('ההעלאה נכשלה');
    loadDocs();
  };
  rd.readAsDataURL(f);
}
async function loadNotes(){
  try{
    const r = await api('/rest/v1/rem_notes?select=*&order=updated_at.desc');
    if(r.ok){ notes = (await r.json()).filter(x => !x.deleted); notesMissing = false; }
    else notesMissing = r.status === 404 || r.status === 400;
  }catch(e){}
  renderNotes();
}
function renderNotes(){
  $('nmsg').textContent = notesMissing ? 'טבלת הפתקים עוד לא קיימת ב-Supabase. הרץ את הקובץ notes.sql ב-SQL Editor.' : '';
  const vis = notes.filter(n => !n.deleted_at);
  $('ncount').textContent = vis.length ? vis.length + ' פתקים' : 'אין פתקים עדיין';
  const chips = $('nchips'); chips.innerHTML = '';
  if(cats.length){
    const mk = (label, id, color) => {
      const c = el('div', 'chip' + (nCat === id ? ' on' : ''));
      if(color){ const d = el('span', 'dot'); d.style.background = color; c.appendChild(d); }
      c.appendChild(document.createTextNode(label)); c.onclick = () => { nCat = id; renderNotes(); }; chips.appendChild(c);
    };
    mk('הכל', null); cats.forEach(c => mk(c.name, c.id, colorOf(c.color)));
  }
  const q = ($('nq').value || '').trim().toLowerCase();
  const shown = vis.filter(n => (nCat === null || n.category_id === nCat) && (!q || (n.title + ' ' + (n.locked ? '' : n.plain)).toLowerCase().includes(q)))
    .sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
  const byCat = Object.fromEntries(cats.map(c => [c.id, c]));
  const fill = (box, arr) => {
    box.innerHTML = '';
    arr.forEach(n => {
      const d = el('div', 'note'); const bg = ncolor(n.color); if(bg) d.style.background = bg;
      if(n.pinned) d.appendChild(el('span', 'pin', '📌'));
      if(n.title) d.appendChild(el('div', 'nt', n.title));
      if(n.locked){ d.appendChild(el('div', 'np', '🔒 פתק נעול')); d.onclick = () => toast('פתק נעול נפתח רק באפליקציה בטלפון'); box.appendChild(d); return; }
      const im = /<img[^>]+src="(data:image\/[^"]+)"/i.exec(n.html || '');
      if(im){ const i = document.createElement('img'); i.src = im[1]; i.style.cssText = 'width:100%;border-radius:10px;margin:4px 0'; d.appendChild(i); }
      if(n.plain) d.appendChild(el('div', 'np', n.plain.replace(/\[תמונה\]\n?/g, '').trim() || (im ? '' : n.plain)));
      if(!n.title && !n.plain) d.appendChild(el('div', 'np', 'פתק ריק'));
      const c = byCat[n.category_id];
      if(c){ const t = el('div', 'ncat'); const dt = el('span', 'dot'); dt.style.background = colorOf(c.color); t.appendChild(dt); t.appendChild(document.createTextNode(c.name)); d.appendChild(t); }
      d.onclick = () => openNote(n);
      box.appendChild(d);
    });
  };
  const pins = shown.filter(n => n.pinned), rest = shown.filter(n => !n.pinned);
  fill($('nlistPin'), pins); fill($('nlist'), rest);
  $('npinH').classList.toggle('hide', !pins.length); $('nothH').classList.toggle('hide', !pins.length || !rest.length);
}
function openNote(n){
  const now = Date.now();
  nd = n ? Object.assign({}, n, {isNew:false}) : {id:now, title:'', html:'', plain:'', color:'', pinned:false, category_id:cats.length && nCat !== null ? nCat : 0, created_at:now, deleted_at:0, isNew:true};
  $('ntTitle').value = nd.title || '';
  nEd = createNoteEditor($('ntEd'), {placeholder:'כתוב כאן…', onError:toast, loadBar:() => { try { return localStorage.getItem('noteBar') || ''; } catch(e){ return ''; } }, saveBar:v => { try { localStorage.setItem('noteBar', v); } catch(e){} }, onChange:(h, t) => { nd.html = h; nd.plain = t; }});
  nEd.setHtml(nd.html || '');
  $('ntDel').classList.toggle('hide', nd.isNew);
  renderNoteBar(); $('noteModal').classList.remove('hide');
  setTimeout(() => (nd.isNew ? $('ntTitle') : nEd).focus(), 60);
}
function renderNoteBar(){
  const bar = $('ntBar'); bar.innerHTML = '';
  const sw = (key) => {
    const s = el('span', 'swatch' + (nd.color === key ? ' on' : '')); s.style.background = ncolor(key) || 'var(--card)'; s.title = key || 'ללא צבע';
    s.onclick = () => { nd.color = key; renderNoteBar(); }; bar.appendChild(s);
  };
  sw(''); Object.keys(NOTE_COLORS).forEach(sw);
  const pin = el('button', 'sec', nd.pinned ? '📌 מוצמד' : '📌 הצמד'); pin.onclick = () => { nd.pinned = !nd.pinned; renderNoteBar(); }; bar.appendChild(pin);
  if(cats.length){
    const sel = document.createElement('select');
    const o0 = document.createElement('option'); o0.value = 0; o0.textContent = 'ללא קטגוריה'; sel.appendChild(o0);
    cats.forEach(c => { const o = document.createElement('option'); o.value = c.id; o.textContent = c.name; sel.appendChild(o); });
    sel.value = nd.category_id || 0; sel.onchange = () => { nd.category_id = +sel.value; };
    bar.appendChild(sel);
  }
  $('notePanel').style.background = ncolor(nd.color) || '';
}
function closeNote(){ $('noteModal').classList.add('hide'); nd = null; nEd = null; $('ntEd').innerHTML = ''; }
async function saveNote(){
  nEd.flush(); nd.title = $('ntTitle').value.trim();
  const plain = nEd.getText(), html = nEd.getHtml();
  if(nd.isNew && !nd.title && !plain){ closeNote(); return; }
  const row = {id:nd.id, title:nd.title, html:html, plain:plain, color:nd.color || '', pinned:!!nd.pinned, category_id:nd.category_id || 0,
    created_at:nd.created_at || Date.now(), updated_at:Date.now(), deleted_at:nd.deleted_at || 0, deleted:false};
  const r = await api('/rest/v1/rem_notes?on_conflict=id', {method:'POST', headers:{Prefer:'resolution=merge-duplicates,return=minimal'}, body:JSON.stringify([row])});
  if(!r.ok){ toast('השמירה נכשלה (' + r.status + '). האם הרצת את notes.sql ב-Supabase?'); return; }
  closeNote(); await loadNotes(); toast('הפתק נשמר');
}
async function deleteNote(){
  if(!confirm('להעביר את הפתק לסל המחזור? בטלפון אפשר לשחזר אותו תוך 30 יום.')) return;
  const id = nd.id; closeNote();
  const r = await api('/rest/v1/rem_notes?id=eq.' + id, {method:'PATCH', headers:{Prefer:'return=minimal'}, body:JSON.stringify({deleted_at:Date.now(), updated_at:Date.now()})});
  if(!r.ok) toast('המחיקה נכשלה (' + r.status + ')');
  await loadNotes();
}
function exportNote(){
  nEd.flush(); const title = $('ntTitle').value.trim(), text = (title ? title + '\r\n\r\n' : '') + nEd.getText().replace(/\n/g, '\r\n') + '\r\n';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + text], {type:'text/plain;charset=utf-8'})); a.download = (title || 'פתק') + '.txt';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- diary (read-only copy of the phone calendar, table rem_events) ----------
let dyEvents = [], dyMissing = false, dyMode = ['week', 'day'].includes(LS.getItem('dyMode')) ? LS.getItem('dyMode') : 'month', dyDate = new Date();
dyDate.setHours(0, 0, 0, 0);
const DY_DAYS = ['ראשון','שני','שלישי','רביעי','חמישי','שישי','שבת'];
const DY_MONTHS = ['ינואר','פברואר','מרץ','אפריל','מאי','יוני','יולי','אוגוסט','ספטמבר','אוקטובר','נובמבר','דצמבר'];
const dyAddDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const dyWeekStart = d => dyAddDays(d, -d.getDay());
const dyKey = d => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
const dyTxt = e => uiGet().evText || dyPhone.t || dyCol(e);
const dyCol = e => { const c = e.color ? (e.color >>> 0) & 0xFFFFFF : 0x4A7391; return '#' + c.toString(16).padStart(6, '0'); };
const dyHM = ms => new Date(ms).toLocaleTimeString('he-IL', {hour:'2-digit', minute:'2-digit', hour12:false});
function dyRange(){
  if(dyMode === 'day') return [dyDate, dyAddDays(dyDate, 1)];
  if(dyMode === 'week'){ const a = dyWeekStart(dyDate); return [a, dyAddDays(a, 7)]; }
  const first = new Date(dyDate.getFullYear(), dyDate.getMonth(), 1), a = dyWeekStart(first);
  const last = new Date(dyDate.getFullYear(), dyDate.getMonth() + 1, 0);
  return [a, dyAddDays(dyWeekStart(last), 7)];
}
// the local calendar days an event covers (all-day events are stored as UTC midnights, end exclusive)
function dyDaysOf(e){
  let a, b;
  if(e.all_day){
    const s = new Date(e.start_ms), en = new Date(Math.max(e.end_ms - 1, e.start_ms));
    a = new Date(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()); b = new Date(en.getUTCFullYear(), en.getUTCMonth(), en.getUTCDate());
  } else {
    const s = new Date(e.start_ms), en = new Date(Math.max(e.end_ms - 1, e.start_ms));
    a = new Date(s.getFullYear(), s.getMonth(), s.getDate()); b = new Date(en.getFullYear(), en.getMonth(), en.getDate());
  }
  return [a, b];
}
function dyOn(d){
  const k = dyKey(d);
  return dyEvents.filter(e => { const [a, b] = dyDaysOf(e); return dyKey(a) <= k && k <= dyKey(b); })
    .sort((x, y) => (y.all_day - x.all_day) || (x.start_ms - y.start_ms));
}
let dyWarnPending = false;
const dyCache = new Map(); // range -> {t, ev}; makes month/week/day navigation instant
const dyKeyR = (a, b) => (gOn() ? 'g' : 's') + a.getTime() + '|' + b.getTime();
async function dyFetch(a, b){
  if(gOn()){ const ev = await gLoad(a, b); await dyAttachDocs(ev); return ev; }
  const r = await api('/rest/v1/rem_events?select=*&start_ms=lt.' + (b.getTime() + 86400000) + '&end_ms=gte.' + (a.getTime() - 86400000) + '&order=start_ms&limit=2000');
  if(!r.ok){ const er = new Error('missing'); er.missing = r.status === 404 || r.status === 400; throw er; }
  return await r.json();
}
function dyStamp(){ $('dyupd').textContent = (gOn() ? 'יומן גוגל · ' : '') + 'עודכן ' + new Date().toLocaleTimeString('he-IL', {hour:'2-digit', minute:'2-digit'}); }
function dyPrefetch(){
  if(!sess) return; const keep = dyMode, d0 = dyDate;
  [-1, 1].forEach(n => {
    const d = keep === 'day' ? dyAddDays(d0, n) : keep === 'week' ? dyAddDays(d0, 7 * n) : new Date(d0.getFullYear(), d0.getMonth() + n, 1);
    const sv = dyDate; dyDate = d; const [a, b] = dyRange(); dyDate = sv;
    const k = dyKeyR(a, b), c = dyCache.get(k);
    if(c && Date.now() - c.t < 120000) return;
    dyFetch(a, b).then(ev => dyCache.set(k, {t: Date.now(), ev})).catch(() => {});
  });
}
async function loadDiary(useCache){
  // on every entry to the diary: make sure Google Calendar is connected, otherwise say so
  if(dyWarnPending && sess){ dyWarnPending = false; if(!gOn()) toast('⚠ יומן גוגל לא מחובר – נא להתחבר ליומן גוגל'); }
  await dyLoadPhone();
  const [a, b] = dyRange(), k = dyKeyR(a, b), c = dyCache.get(k), mine = ++dyLoadId;
  if(!useCache) dyCache.clear();
  else if(c){
    dyEvents = c.ev; dyMissing = false; renderDiary(); dyPrefetch();
    if(Date.now() - c.t < 60000) return;
  }
  try{
    const ev = await dyFetch(a, b); dyCache.set(k, {t: Date.now(), ev});
    if(mine !== dyLoadId) return; // user already moved on
    dyEvents = ev; dyMissing = false; dyStamp();
  }catch(e){
    if(mine !== dyLoadId) return;
    if(e.missing !== undefined) dyMissing = e.missing; else if(gOn()) $('dyupd').textContent = e.message; else $('dyupd').textContent = 'שגיאת רשת';
  }
  renderDiary(); dyPrefetch();
}
let dyLoadId = 0, dyWkScrolled = false;
// documents linked on the phone are stored with the mirrored diary rows; match them to the live Google events by title and start
let dyDocMap = null, dyTravelMap = {}, dyDocT = 0;
async function dyAttachDocs(list){
  try{
    if(!dyDocMap || Date.now() - dyDocT > 300000){
      let r = await api('/rest/v1/rem_events?select=title,start_ms,docs,travel_min&or=(docs.neq.,travel_min.gt.0)&limit=1000');
      if(!r.ok) r = await api('/rest/v1/rem_events?select=title,start_ms,docs&docs=neq.&limit=1000');   // travel_min column not added yet
      if(!r.ok) return; const rows = await r.json(), mm = {}, tm = {};
      rows.forEach(x => { const k = x.title + '|' + x.start_ms; if(x.docs) mm[k] = x.docs; if(x.travel_min > 0) tm[k] = x.travel_min; });
      dyDocMap = mm; dyTravelMap = tm; dyDocT = Date.now();
    }
    const m = dyDocMap;
    list.forEach(e => { const k = e.title + '|' + e.start_ms, d = m[k]; if(d) e.docs = d; if(dyTravelMap[k]) e.travel = dyTravelMap[k]; });
  }catch(e){}
}
// ---- search over the diary's events (a year back, two years ahead) ----
let dyQt = 0;
function dySearchOpen(){ $('dySearch').classList.remove('hide'); $('dyQ').focus(); }
function dySearchClose(){ $('dySearch').classList.add('hide'); $('dyQ').value = ''; $('dyRes').innerHTML = ''; }
function dySearchGo(){ clearTimeout(dyQt); dyQt = setTimeout(dyDoSearch, 300); }
async function dyDoSearch(){
  const q = $('dyQ').value.trim(), box = $('dyRes'); box.innerHTML = '';
  if(!q) return;
  box.appendChild(el('div', 'sub', 'מחפש…'));
  const now = Date.now(); let list = [];
  try{
    if(gOn()){
      const lo = new Date(now - 365 * 864e5).toISOString(), hi = new Date(now + 730 * 864e5).toISOString();
      const cl = await gApi('/users/me/calendarList?minAccessRole=reader');
      const all = await Promise.all(cl.items.filter(c => c.selected !== false).map(async c => {
        try{
          const r = await gApi('/calendars/' + encodeURIComponent(c.id) + '/events?singleEvents=true&orderBy=startTime&maxResults=250&q=' + encodeURIComponent(q) + '&timeMin=' + encodeURIComponent(lo) + '&timeMax=' + encodeURIComponent(hi));
          return r.items.filter(x => x.status !== 'cancelled' && x.start && x.end).map(x => gMap(x, c));
        }catch(e){ return []; }
      }));
      list = all.flat();
    } else {
      const p = encodeURIComponent('*' + q.replace(/[,()*%]/g, ' ') + '*');
      const r = await api('/rest/v1/rem_events?select=*&title=ilike.' + p + '&start_ms=gte.' + (now - 365 * 864e5) + '&start_ms=lt.' + (now + 730 * 864e5) + '&order=start_ms&limit=200');
      if(r.ok) list = await r.json();
    }
  }catch(e){ if($('dyQ').value.trim() !== q) return; box.innerHTML = ''; box.appendChild(el('div', 'err', e.message)); return; }
  if($('dyQ').value.trim() !== q) return;
  box.innerHTML = '';
  if(!list.length){ box.appendChild(el('div', 'sub', 'לא נמצא כלום' + (gOn() ? '' : ' (היומן לא מחובר – החיפוש בהעתק מהטלפון)'))); return; }
  list = list.filter((e, i, a) => a.findIndex(x => (x.gid || x.id) === (e.gid || e.id) && x.start_ms === e.start_ms) === i);
  list.sort((x, y) => { const fx = x.end_ms >= now, fy = y.end_ms >= now; return fx !== fy ? (fx ? -1 : 1) : fx ? x.start_ms - y.start_ms : y.start_ms - x.start_ms; });
  list.slice(0, 100).forEach(e => {
    const [a] = dyDaysOf(e), row = el('div', 'dcard'); row.style.cssText = 'padding:10px 12px;margin:6px 0;border-radius:12px;cursor:pointer;border:1px solid var(--line, #8883)';
    const t = el('div', '', e.title); t.style.cssText = 'font-weight:600;color:' + dyTxt(e); row.appendChild(t);
    row.appendChild(el('div', 'sub', DY_DAYS[a.getDay()] + ' ' + a.toLocaleDateString('he-IL') + ' · ' + (e.all_day ? 'כל היום' : dyHM(e.start_ms)) + (e.cal ? ' · ' + e.cal : '')));
    if(e.location) row.appendChild(el('div', 'sub', '📍 ' + e.location));
    row.onclick = () => { dyDate = new Date(a); dyDate.setHours(0, 0, 0, 0); dyMode = 'day'; LS.setItem('dyMode', 'day'); dySearchClose(); loadDiary(); };
    box.appendChild(row);
  });
}
function dyStep(n){ dyDate = dyMode === 'day' ? dyAddDays(dyDate, n) : dyMode === 'week' ? dyAddDays(dyDate, 7 * n) : new Date(dyDate.getFullYear(), dyDate.getMonth() + n, 1); loadDiary(true); }
function dyToday(){ dyDate = new Date(); dyDate.setHours(0, 0, 0, 0); loadDiary(true); }
function dySet(m){ dyMode = m; LS.setItem('dyMode', m); loadDiary(true); }
function dyLine(e, withTime){
  const ad = e.all_day, d = el('div', 'de' + (ad ? ' ad' : ''), (ad || !withTime ? '' : dyHM(e.start_ms) + ' ') + e.title + (e.rep ? ' ⇄' : ''));
  if(ad) { d.style.background = dyCol(e) + '4d'; d.style.color = uiGet().evText || dyPhone.t || ''; } else d.style.color = dyTxt(e);
  return d;
}
// places the timed events of one day on a timeline element (overlapping events share the width)
function dyPlace(tl, a, tm, H, padS, withTime){
  const d0 = a.getTime(), d1 = dyAddDays(a, 1).getTime();
  const items = tm.map(e => ({e, s: Math.max(e.start_ms, d0), f: Math.min(Math.max(e.end_ms, e.start_ms + 20 * 60000), d1)})).sort((x, y) => x.s - y.s || y.f - x.f);
  const cols = []; let grp = [];
  const flush = () => { grp.forEach(it => it.n = cols.length); cols.length = 0; grp = []; };
  items.forEach(it => {
    if(grp.length && cols.every(c => c <= it.s)) flush();
    let k = cols.findIndex(c => c <= it.s); if(k < 0){ k = cols.length; cols.push(0); }
    cols[k] = it.f; it.k = k; grp.push(it);
  });
  flush();
  items.forEach(it => {
    const ev = el('div', 'ev', dyHM(it.e.start_ms) + ' ' + it.e.title + (it.e.rep ? ' ⇄' : '')), top = (it.s - d0) / 60000 * H / 60, hgt = Math.max((it.f - it.s) / 60000 * H / 60, withTime ? 22 : 18);
    ev.style.top = top + 'px'; ev.style.height = hgt + 'px';
    const w = 100 / (it.n || 1);
    ev.style.insetInlineStart = 'calc(' + padS + 'px + (100% - ' + (padS + 4) + 'px) * ' + (it.k * w / 100) + ')';
    ev.style.width = 'calc((100% - ' + (padS + 4) + 'px) * ' + (w / 100) + ' - 2px)';
    ev.style.background = dyCol(it.e) + 'cc'; ev.style.color = uiGet().evText || '#111';
    ev.onclick = ev2 => { ev2.stopPropagation(); dayPop(a, it.e); }; tl.appendChild(ev);
  });
}
function renderDiary(){
  gConnBar(); $('dyNote').classList.toggle('hide', gOn());
  $('dymsg').textContent = dyMissing ? 'טבלת היומן עוד לא קיימת ב-Supabase. הרץ את הקובץ diary.sql ב-SQL Editor, ופתח את האפליקציה בטלפון.' : '';
  ['month', 'week', 'day'].forEach(m => $('dyM_' + m).classList.toggle('on', dyMode === m));
  const box = $('dybody'); box.innerHTML = ''; const todayK = dyKey(new Date());
  const [a, b] = dyRange();
  if(dyMode === 'day'){
    $('dyTitle').textContent = 'יום ' + DY_DAYS[a.getDay()] + ', ' + a.getDate() + ' ב' + DY_MONTHS[a.getMonth()] + ' ' + a.getFullYear();
    const evs = dyOn(a), ad = evs.filter(e => e.all_day), tm = evs.filter(e => !e.all_day);
    if(ad.length){ const l = el('div', 'dadl'); ad.forEach(e => { const d = dyLine(e, false); d.onclick = () => dayPop(a, e); l.appendChild(d); }); box.appendChild(l); }
    const tl = el('div', 'dtl'), H = 48;
    for(let h = 0; h < 24; h++){ const r = el('div', 'hr'); r.style.top = (h * H) + 'px'; r.appendChild(el('span', '', String(h).padStart(2, '0') + ':00')); tl.appendChild(r); }
    dyPlace(tl, a, tm, H, 52, true);
    if(dyKey(a) === todayK){ const n = new Date(), nl = el('div', 'now'); nl.style.top = ((n.getHours() * 60 + n.getMinutes()) * H / 60) + 'px'; tl.appendChild(nl); }
    box.appendChild(tl);
  } else if(dyMode === 'week'){
    const e = dyAddDays(a, 6);
    $('dyTitle').textContent = a.getDate() + ' ' + DY_MONTHS[a.getMonth()] + ' – ' + e.getDate() + ' ' + DY_MONTHS[e.getMonth()] + ' ' + e.getFullYear();
    const wm = uiGet().week || 'phone';
    if(wm === 'time'){
      const H = 38, uu = uiGet(), h0 = Math.min(+uu.h0 || 0, 22), h1 = Math.max(+uu.h1 || 24, h0 + 1), wrap = el('div', 'wkt'), hdr = el('div', 'wkth'), body = el('div', 'wktb');
      hdr.appendChild(el('div', 'wkax')); body.appendChild(el('div', 'wkax'));
      const ax = body.firstChild; ax.style.height = ((h1 - h0) * H) + 'px'; ax.style.position = 'relative';
      for(let h = h0; h < h1; h++){ const r = el('div', 'wkhr', String(h).padStart(2, '0')); r.style.top = ((h - h0) * H) + 'px'; if(h === h0) r.style.transform = 'translateY(1px)'; ax.appendChild(r); }
      for(let d = new Date(a); d < b; d = dyAddDays(d, 1)){
        const dd = new Date(d), isT = dyKey(dd) === todayK, evs = dyOn(dd);
        const h = el('div', 'wkdh' + (isT ? ' today' : '')); h.appendChild(el('b', '', DY_DAYS[dd.getDay()])); h.appendChild(el('span', 'sub', dd.getDate() + ' ' + DY_MONTHS[dd.getMonth()]));
        evs.filter(e => e.all_day).forEach(e => { const l = dyLine(e, false); l.onclick = () => dayPop(dd, e); h.appendChild(l); });
        h.onclick = () => dayPop(dd); hdr.appendChild(h);
        const col = el('div', 'wkcol' + (isT ? ' today' : '')); col.style.height = ((h1 - h0) * H) + 'px'; col.style.overflow = 'hidden';
        const inn = el('div'); inn.style.cssText = 'position:absolute;left:0;right:0;height:' + (24 * H) + 'px;top:' + (-h0 * H) + 'px'; col.appendChild(inn);
        for(let k = h0 + 1; k < h1; k++){ const ln = el('div', 'wkln'); ln.style.top = (k * H) + 'px'; inn.appendChild(ln); }
        dyPlace(inn, dd, evs.filter(e => !e.all_day), H, 2, false);
        if(isT){ const n = new Date(), nl = el('div', 'now'); nl.style.top = ((n.getHours() * 60 + n.getMinutes()) * H / 60) + 'px'; inn.appendChild(nl); }
        body.appendChild(col);
      }
      wrap.appendChild(hdr); wrap.appendChild(body); box.appendChild(wrap);
      if(!dyWkScrolled){ dyWkScrolled = true; setTimeout(() => body.scrollIntoView({block:'start'}), 0); }
    } else if(wm === 'list'){
      for(let d = new Date(a); d < b; d = dyAddDays(d, 1)){
        const dd = new Date(d), card = el('div', 'dwk' + (dyKey(dd) === todayK ? ' today' : ''));
        card.appendChild(el('div', 'dt', 'יום ' + DY_DAYS[dd.getDay()] + ', ' + dd.getDate() + ' ב' + DY_MONTHS[dd.getMonth()]));
        const evs = dyOn(dd);
        if(!evs.length) card.appendChild(el('div', 'sub', '—'));
        evs.forEach(ev => card.appendChild(dyLine(ev, true)));
        card.onclick = () => dayPop(dd); box.appendChild(card);
      }
    } else if(wm === 'phone'){
      const z = uiGet().zoom || 1, gap = 6, top = box.getBoundingClientRect().top;
      const cellH = Math.max(110, Math.floor(((window.innerHeight - top) / z - 24 - gap * 3) / 4));
      const grid = el('div', 'wkph'); grid.style.setProperty('--ch', cellH + 'px'); box.appendChild(grid);
      const cap = Math.max(1, Math.floor((cellH - 52) / 22));
      for(let d = new Date(a); d < b; d = dyAddDays(d, 1)){
        const dd = new Date(d), dow = dd.getDay(), isT = dyKey(dd) === todayK;
        const c = el('div', 'wpc' + (isT ? ' today' : '') + (dow >= 5 ? ' we' : '') + (dow === 6 ? ' sat' : ''));
        const h = el('div', 'wph'); h.appendChild(el('span', 'wpn', String(dd.getDate())));
        const t = el('span', 'wpd', 'יום ' + DY_DAYS[dow]); h.appendChild(t);
        if(isT) h.appendChild(el('span', 'wpm', DY_MONTHS[dd.getMonth()].slice(0, 3)));
        c.appendChild(h);
        const evs = dyOn(dd), body = el('div', 'wpb');
        const allCap = evs.slice(0, cap);
        allCap.forEach(ev => body.appendChild(dyLine(ev, false)));
        c.appendChild(body);
        if(evs.length > cap) c.appendChild(el('div', 'wpmore', '\u2066' + (evs.length - cap) + '+\u2069'));
        c.onclick = () => dayPop(dd); grid.appendChild(c);
      }
      const sc = el('div', 'wpc wpsc');
      [['⏰', 'תזכורות', 'rem'], ['📝', 'פתקים', 'notes'], ['📄', 'מסמכים', 'docs']].forEach(x => {
        const bt = el('div', 'wpbtn', x[0] + ' ' + x[1]); bt.onclick = () => setTab(x[2]); sc.appendChild(bt);
      });
      grid.appendChild(sc);
    } else {
    const grid = el('div', 'wkgrid'), z = uiGet().zoom || 1;
    grid.style.setProperty('--wkh', Math.max(260, Math.floor((window.innerHeight - box.getBoundingClientRect().top) / z - 30)) + 'px');
    box.appendChild(grid);
    for(let d = new Date(a); d < b; d = dyAddDays(d, 1)){
      const dd = new Date(d), card = el('div', 'dwk' + (dyKey(dd) === todayK ? ' today' : ''));
      const h = el('div', 'dt'); h.appendChild(el('span', 'dn', DY_DAYS[dd.getDay()])); h.appendChild(el('span', 'dd', dd.getDate() + ' ' + DY_MONTHS[dd.getMonth()])); card.appendChild(h);
      const evs = dyOn(dd);
      if(!evs.length) card.appendChild(el('div', 'sub', '—'));
      evs.forEach(ev => card.appendChild(dyLine(ev, true)));
      card.onclick = () => dayPop(dd); grid.appendChild(card);
    }
    }
  } else {
    $('dyTitle').textContent = DY_MONTHS[dyDate.getMonth()] + ' ' + dyDate.getFullYear();
    const weeks = Math.round((b - a) / 604800000), rowH = Math.max(80, Math.floor(((window.innerHeight - box.getBoundingClientRect().top) / (uiGet().zoom || 1) - 92) / weeks));
    const g = el('div', 'dgrid');
    DY_DAYS.forEach(n => g.appendChild(el('div', 'dh', n)));
    for(let d = new Date(a); d < b; d = dyAddDays(d, 1)){
      const dd = new Date(d), c = el('div', 'dc' + (dd.getMonth() !== dyDate.getMonth() ? ' out' : '') + (dd.getDay() >= 5 ? ' we' : '') + (dyKey(dd) === todayK ? ' today' : ''));
      c.appendChild(el('span', 'dn', String(dd.getDate())));
      const evs = dyOn(dd), cap = Math.max(2, Math.floor((rowH - 26) / 17));
      c.style.minHeight = rowH + 'px';
      evs.slice(0, cap).forEach(ev => c.appendChild(dyLine(ev, false)));
      if(evs.length > cap) c.appendChild(el('div', 'dmore', '+' + (evs.length - cap)));
      c.onclick = () => dayPop(dd); g.appendChild(c);
    }
    box.appendChild(g);
  }
}
// organizer, attendees (with their reply), meeting link and description of a Google event
function gPeople(bd, r){
  const nm = p => (p.displayName || p.email || '') + (p.self ? ' (אני)' : '');
  const og = r.organizer;
  if(og && (og.email || og.displayName) && !(r.creator && r.creator.self && og.self && !(r.attendees || []).length)) bd.appendChild(el('div', '', '👤 מארגן: ' + nm(og)));
  const at = (r.attendees || []).filter(a => !a.resource);
  if(at.length){
    const ST = {accepted:'✅', declined:'❌', tentative:'❔', needsAction:'⏳'};
    const box = el('div', 'sub'); box.style.fontSize = '14px'; box.style.marginTop = '4px';
    box.appendChild(el('div', '', '👥 משתתפים (' + at.length + '):'));
    at.forEach(a => box.appendChild(el('div', '', (ST[a.responseStatus] || '⏳') + ' ' + nm(a) + (a.organizer ? ' · מארגן' : '') + (a.optional ? ' · אופציונלי' : ''))));
    bd.appendChild(box);
  }
  const link = r.hangoutLink || (r.conferenceData && (r.conferenceData.entryPoints || []).map(x => x.uri).find(Boolean));
  if(link){ const a = el('a', '', '🎥 הצטרפות לפגישה'); a.href = link; a.target = '_blank'; a.rel = 'noopener'; a.style.display = 'block'; a.onclick = ev => ev.stopPropagation(); bd.appendChild(a); }
  if(r.description){ const t = document.createElement('div'); t.className = 'sub'; t.style.cssText = 'font-size:14px;margin-top:4px;white-space:pre-wrap;max-height:160px;overflow:auto'; t.textContent = r.description.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''); bd.appendChild(t); }
}
function dayPop(d, only){
  const p = $('dayPanel'); p.innerHTML = '';
  p.appendChild(el('h1', '', 'יום ' + DY_DAYS[d.getDay()] + ', ' + d.getDate() + ' ב' + DY_MONTHS[d.getMonth()] + ' ' + d.getFullYear())).style.fontSize = '22px';
  const evs = only ? [only] : dyOn(d);
  if(!evs.length) p.appendChild(el('div', 'sub', 'אין אירועים ביום הזה'));
  evs.forEach(e => {
    const c = el('div', 'dcard'), bar = el('div', 'bar'); bar.style.background = dyCol(e); c.appendChild(bar);
    const bd = el('div', 'bd');
    bd.appendChild(el('div', 'tt', e.title + (e.rep ? ' ⇄' : '')));
    bd.appendChild(el('div', '', e.all_day ? 'כל היום' : '🕐 \u2066' + dyHM(e.start_ms) + ' – ' + dyHM(e.end_ms) + '\u2069'));
    if(e.location) bd.appendChild(el('div', '', '📍 ' + e.location));
    if(e.travel) bd.appendChild(el('div', 'sub', '🚗 זמן נסיעה: ' + e.travel + ' דק׳')).style.fontSize = '14px';
    if(e.cal) bd.appendChild(el('div', 'sub', e.cal)).style.fontSize = '14px';
    if(e.docs) { const ls = parseLinks(e.docs); if(ls.length) bd.appendChild(linkChips(ls)); }
    if(e.raw) gPeople(bd, e.raw);
    if(gOn() && e.gid && e.writable){
      const ac = el('div', 'bar'); ac.style.margin = '6px 0 0';
      const ed = el('button', 'sec', '✏️ עריכה'); ed.onclick = ev => { ev.stopPropagation(); gOpenEd(e, d); };
      const dl = el('button', 'ghost', '🗑'); dl.onclick = ev => { ev.stopPropagation(); $('dayModal').classList.add('hide'); gDelete(e); };
      ac.appendChild(ed); ac.appendChild(dl); bd.appendChild(ac);
    }
    c.appendChild(bd); p.appendChild(c);
  });
  if(gOn()){ const nw = el('button', '', '+ אירוע'); nw.style.marginInlineEnd = '8px'; nw.onclick = () => gOpenEd(null, d); p.appendChild(nw); }
  if(!only && dyMode !== 'day'){ const v = el('button', 'sec', 'תצוגת יום'); v.style.marginInlineEnd = '8px'; v.onclick = () => { $('dayModal').classList.add('hide'); dyDate = new Date(d); dySet('day'); }; p.appendChild(v); }
  const x = el('button', 'ghost', 'סגירה'); x.onclick = () => $('dayModal').classList.add('hide'); p.appendChild(x);
  $('dayModal').classList.remove('hide');
}


// ---------- Google Calendar: live read + edit (option 3; needs an OAuth Web client ID, entered once) ----------
let gTok = null, gExp = 0, gCals = [], gEd = null;
try{ const t = JSON.parse(localStorage.getItem('gtok') || sessionStorage.getItem('gtok') || 'null'); if(t && t.exp > Date.now() + 60000){ gTok = t.t; gExp = t.exp; } }catch(e){}
const gOn = () => !!gTok && Date.now() < gExp;
const gTZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const G_API = 'https://www.googleapis.com/calendar/v3';
function gLoadLib(){
  return new Promise((res, rej) => {
    if(window.google && google.accounts && google.accounts.oauth2) return res();
    const x = document.createElement('script'); x.src = 'https://accounts.google.com/gsi/client'; x.onload = res; x.onerror = () => rej(new Error('טעינת ספריית Google נכשלה'));
    document.head.appendChild(x);
  });
}
// ----- permanent connection: the long-lived Google grant is kept by the Supabase edge function "google-auth" -----
const gSrv = () => LS.getItem('gsrv') === '1';
async function gFn(body){
  try{ const r = await api('/functions/v1/google-auth', {method:'POST', body:JSON.stringify(body)}); let j = {}; try{ j = await r.json(); }catch(e){} return {status:r.status, j}; }
  catch(e){ return {status:0, j:{error:'network'}}; }
}
function gGot(j){
  gTok = j.access_token; gExp = Date.now() + (j.expires_in || 3600) * 1000 - 60000;
  try{ const v = JSON.stringify({t:gTok, exp:gExp}); sessionStorage.setItem('gtok', v); localStorage.setItem('gtok', v); }catch(e){}
  LS.setItem('gconn', '1'); gSchedule();
}
let gSrvBusy = null;
function gRefreshSrv(){
  if(gSrvBusy) return gSrvBusy;
  return gSrvBusy = (async () => {
    try{
      const {status, j} = await gFn({action:'refresh'});
      if(status === 200 && j.access_token){ gGot(j); if(tab === 'diary') loadDiary(); return true; }
      if(status === 401 || status === 404){ LS.removeItem('gsrv'); gTok = null; gExp = 0; if(tab === 'diary') renderDiary(); }   // grant revoked: needs one new connection
      else { clearTimeout(gRefTimer); gRefTimer = setTimeout(gRefreshSrv, 30000); }                                          // temporary (network): try again soon
    }finally{ gSrvBusy = null; }
    return false;
  })();
}
async function gConnectCode(cid){
  await gLoadLib();
  const cc = google.accounts.oauth2.initCodeClient({client_id:cid, scope:'https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/contacts.other.readonly', ux_mode:'popup', callback: async r => {
    if(!r.code){ toast('חיבור Google נכשל: ' + (r.error || '')); return; }
    const {status, j} = await gFn({action:'exchange', code:r.code});
    if(status === 200 && j.access_token){ LS.setItem('gsrv', '1'); gGot(j); toast('✅ מחובר ליומן גוגל – חיבור קבוע'); if(tab === 'diary') loadDiary(); return; }
    if(j.error === 'no_refresh_token'){ toast('גוגל לא החזירה אישור ארוך. יש להסיר את הגישה של האפליקציה ב-myaccount.google.com/permissions ולהתחבר שוב'); return; }
    if(status === 404 || status === 0 || j.error === 'server_not_configured'){ toast('פונקציית השרת עוד לא מותקנת, מתחבר בדרך הרגילה (שעה)'); gConnectLegacy(); return; }
    toast('חיבור קבוע נכשל: ' + (j.error || status));
  }, error_callback: er => toast('חיבור Google נכשל: ' + (er && er.type || ''))});
  cc.requestCode();
}
let gTC = null, gRefTimer = 0, gGestureArm = false;
async function gTokenClient(){
  if(gTC) return gTC;
  const cid = LS.getItem('gcid'); if(!cid) return null;
  await gLoadLib();
  gTC = google.accounts.oauth2.initTokenClient({client_id:cid, scope:'https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/contacts.other.readonly', callback: r => {
    if(r.error){ if(!gTC._silent) toast('חיבור Google נכשל: ' + r.error); return; }
    gTok = r.access_token; gExp = Date.now() + (r.expires_in || 3600) * 1000 - 60000;
    try{ const v = JSON.stringify({t:gTok, exp:gExp}); sessionStorage.setItem('gtok', v); localStorage.setItem('gtok', v); }catch(e){}
    LS.setItem('gconn', '1'); gSchedule();
    if(tab === 'diary') loadDiary();
  }, error_callback: er => { if(!gTC._silent) toast('חיבור Google נכשל: ' + (er && er.type || '')); else gArmGesture(); }});
  return gTC;
}
// renew the access token a few minutes before it expires (silently if Google still remembers the consent)
function gSchedule(){
  clearTimeout(gRefTimer);
  if(!gTok || !LS.getItem('gconn')) return;
  gRefTimer = setTimeout(() => gSilent(), Math.max(5000, gExp - Date.now() - 4 * 60000));
}
async function gSilent(){
  if(gSrv()){ gRefreshSrv(); return; }
  if(!LS.getItem('gconn') || !LS.getItem('gcid')) return;
  try{ const tc = await gTokenClient(); if(!tc) return; tc._silent = true; tc.requestAccessToken({prompt: ''}); }catch(e){}
}
// if the browser blocked the silent renewal (no user gesture), retry on the first tap/click
function gArmGesture(){
  if(gGestureArm) return; gGestureArm = true;
  const f = () => { gGestureArm = false; document.removeEventListener('pointerdown', f, true); if(!gOn()) gSilent(); };
  document.addEventListener('pointerdown', f, true);
}
document.addEventListener('visibilitychange', () => { if(!document.hidden && LS.getItem('gconn') && (!gTok || gExp - Date.now() < 5 * 60000)) gSilent(); });
if(LS.getItem('gconn')){ if(gTok) gSchedule(); else setTimeout(gSilent, 1500); }
async function gConnect(){
  const cid = LS.getItem('gcid');
  if(!cid){ gSetup(); return; }
  if(gSrv() && await gRefreshSrv()) return;      // already permanent: just renew
  try{ await gConnectCode(cid); }catch(e){ toast(e.message); }
}
async function gConnectLegacy(){
  try{ const tc = await gTokenClient(); tc._silent = false; tc.requestAccessToken({prompt: LS.getItem('gconn') ? '' : 'consent'}); }catch(e){ toast(e.message); }
}
function gDisconnect(){ if(gSrv()){ gFn({action:'disconnect'}); LS.removeItem('gsrv'); } gTok = null; gExp = 0; clearTimeout(gRefTimer); try{ sessionStorage.removeItem('gtok'); localStorage.removeItem('gtok'); }catch(e){} LS.removeItem('gconn'); loadDiary(); }
function gSetup(){
  const p = $('evPanel'); p.innerHTML = '';
  p.appendChild(el('h1', '', 'חיבור ליומן גוגל')).style.fontSize = '24px';
  const ol = el('ol', ''); ol.style.lineHeight = '1.7'; ol.style.paddingInlineStart = '22px';
  ['ב-console.cloud.google.com בוחרים את הפרויקט של ההתחברות עם Google (אותו אחד שמחובר ל-Supabase).',
   'APIs & Services ← Library ← מחפשים Google Calendar API ולוחצים Enable.',
   'Credentials ← פותחים את ה-OAuth Client ID מסוג Web ← בשדה Authorized JavaScript origins מוסיפים ' + location.origin + ' ושומרים.',
   'OAuth consent screen (או Google Auth Platform) ← Data access ← Add scope: ‏.../auth/calendar. וב-Audience ← Test users מוסיפים את כתובת ה-Gmail שלך.',
   'מעתיקים את ה-Client ID ומדביקים כאן:'].forEach(t => ol.appendChild(el('li', '', t)));
  p.appendChild(ol);
  const inp = el('input', ''); inp.placeholder = 'xxxx.apps.googleusercontent.com'; inp.dir = 'ltr'; inp.value = LS.getItem('gcid') || ''; p.appendChild(inp);
  const row = el('div', 'bar');
  const ok = el('button', '', 'שמירה והתחברות'); ok.onclick = () => { const v = inp.value.trim(); if(!/\.apps\.googleusercontent\.com$/.test(v)){ toast('ה-Client ID לא נראה תקין'); return; } LS.setItem('gcid', v); $('evModal').classList.add('hide'); gConnect(); };
  const no = el('button', 'ghost', 'ביטול'); no.onclick = () => $('evModal').classList.add('hide');
  row.appendChild(ok); row.appendChild(no); p.appendChild(row);
  $('evModal').classList.remove('hide');
}
async function gApi(path, opt = {}, again = true){
  let r = await fetch(G_API + path, {method:opt.method || 'GET', headers:{Authorization:'Bearer ' + gTok, 'Content-Type':'application/json'}, body:opt.body ? JSON.stringify(opt.body) : undefined});
  if(r.status === 401 && again && gSrv() && await gRefreshSrv()) return gApi(path, opt, false);
  if(r.status === 401){ gTok = null; try{ sessionStorage.removeItem('gtok'); }catch(e){} renderDiary(); throw new Error('החיבור ל-Google פג, צריך לחדש'); }
  if(!r.ok){ let m = r.status; try{ m = (await r.json()).error.message; }catch(e){} throw new Error(String(m)); }
  return r.status === 204 ? null : r.json();
}
const gDay = d => { const [y, m, dd] = d.split('-').map(Number); return Date.UTC(y, m - 1, dd); };
function gMap(ev, cal){
  const ad = !!ev.start.date;
  return {gid:ev.id, calId:cal.id, rid:ev.recurringEventId || null, title:ev.summary || '(ללא כותרת)', all_day:ad,
    start_ms: ad ? gDay(ev.start.date) : Date.parse(ev.start.dateTime), end_ms: ad ? gDay(ev.end.date) : Date.parse(ev.end.dateTime),
    color: parseInt(((ev.colorId && gEvCols[ev.colorId]) || (dyPhone.c && dyPhone.c[cal.summary]) || cal.backgroundColor || '#4a7391').slice(1), 16), location:ev.location || '', cal:cal.summary || '', rep:!!(ev.recurringEventId || ev.recurrence),
    writable: cal.accessRole === 'owner' || cal.accessRole === 'writer', raw:ev};
}
let gCalT = 0, gEvCols = {}, gEvColsT = 0, dyPhone = {};
// phone display settings + calendar colours, synced by the phone as the hidden row key=__ds; Google event colours from /colors
async function dyLoadPhone(){
  if(Date.now() - gEvColsT < 600000) return; gEvColsT = Date.now();
  try{ const r = await api('/rest/v1/rem_events?select=location&key=eq.__ds&limit=1'); if(r.ok){ const j = await r.json(); if(j[0] && j[0].location) dyPhone = JSON.parse(j[0].location) || {}; } }catch(e){}
  try{ if(gOn()){ const c = await gApi('/colors'); gEvCols = {}; Object.keys(c.event || {}).forEach(k => gEvCols[k] = c.event[k].background); } }catch(e){}
}
async function gLoad(a, b){
  if(!gCals || !gCals.length || Date.now() - gCalT > 600000){ const cl = await gApi('/users/me/calendarList?minAccessRole=reader'); gCals = cl.items.filter(c => c.selected !== false); gCalT = Date.now(); }
  const lo = new Date(a.getTime() - 86400000).toISOString(), hi = new Date(b.getTime() + 86400000).toISOString();
  const all = await Promise.all(gCals.map(async c => {
    try{
      const r = await gApi('/calendars/' + encodeURIComponent(c.id) + '/events?singleEvents=true&orderBy=startTime&maxResults=2500&timeMin=' + encodeURIComponent(lo) + '&timeMax=' + encodeURIComponent(hi));
      return r.items.filter(x => x.status !== 'cancelled' && x.start && x.end).map(x => gMap(x, c));
    }catch(e){ if(/פג/.test(e.message)) throw e; return []; }
  }));
  return all.flat();
}
function gConnBar(){
  const b = $('dyConn'); if(!b) return; b.innerHTML = '';
  if(gOn()){
    b.appendChild(el('span', 'sub', '🟢 מחובר ליומן גוגל, אפשר לערוך' + (gSrv() ? ' · חיבור קבוע 🔒 ' : ' · חיבור זמני (שעה) ')));
    if(!gSrv()){ const perm = el('button', 'sec', '🔒 הפוך לחיבור קבוע'); perm.onclick = gConnect; b.appendChild(perm); }
    const add = el('button', '', '+ אירוע'); add.onclick = () => gOpenEd(null, dyDate); b.appendChild(add);
    const out = el('button', 'ghost', 'נתק'); out.onclick = gDisconnect; b.appendChild(out);
  } else {
    const was = !!LS.getItem('gconn');
    const w = el('div', '', '⚠ יומן גוגל לא מחובר – לצפייה בלבד, בלי עריכה.');
    w.style.cssText = 'border:1px solid var(--err);color:var(--err);border-radius:12px;padding:4px 10px;font-weight:600;font-size:13px';
    b.appendChild(w);
    const c = el('button', '', was ? '🔄 חידוש החיבור ליומן גוגל' : '🔗 התחבר ליומן גוגל'); c.onclick = gConnect; b.appendChild(c);
  }
}
function gAskScope(title){
  return new Promise(res => {
    const p = $('scopePanel'); p.innerHTML = ''; let v = 1;
    p.appendChild(el('h1', '', title)).style.fontSize = '24px';
    [[1, 'רק האירוע הזה'], [2, 'האירוע הזה ואירועים עתידיים'], [0, 'כל האירועים']].forEach(([k, l]) => {
      const r = el('label', 'rad'), i = document.createElement('input'); i.type = 'radio'; i.name = 'scp'; i.checked = k === 1; i.onchange = () => { v = k; };
      r.appendChild(i); r.appendChild(el('span', '', l)); p.appendChild(r);
    });
    const row = el('div', 'bar'), ok = el('button', '', 'אישור'), no = el('button', 'ghost', 'ביטול');
    ok.onclick = () => { $('scopeModal').classList.add('hide'); res(v); }; no.onclick = () => { $('scopeModal').classList.add('hide'); res(null); };
    row.appendChild(ok); row.appendChild(no); p.appendChild(row); $('scopeModal').classList.remove('hide');
  });
}
const G_REM = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080];
const gRemLabel = m => m === 0 ? 'בזמן האירוע' : m % 10080 === 0 ? (m / 10080 === 1 ? 'שבוע' : m / 10080 + ' שבועות') + ' לפני' : m % 1440 === 0 ? (m / 1440 === 1 ? 'יום' : m / 1440 + ' ימים') + ' לפני' : m % 60 === 0 ? (m / 60 === 1 ? 'שעה' : m / 60 + ' שעות') + ' לפני' : m + ' דקות לפני';
const G_DOW = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'], G_DOWN = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
function gPresets(d){
  const dw = G_DOW[d.getDay()], nth = Math.floor((d.getDate() - 1) / 7) + 1;
  return [['', 'לא חוזר'], ['FREQ=DAILY', 'כל יום'], ['FREQ=WEEKLY;BYDAY=' + dw, 'כל שבוע ביום ' + G_DOWN[d.getDay()]], ['FREQ=MONTHLY;BYMONTHDAY=' + d.getDate(), 'כל חודש ביום ' + d.getDate()],
    ['FREQ=MONTHLY;BYDAY=' + nth + dw, 'כל חודש ביום ' + G_DOWN[d.getDay()] + ' ה-' + nth], ['FREQ=YEARLY', 'כל שנה ב-' + d.getDate() + ' ב' + DY_MONTHS[d.getMonth()]], ['FREQ=WEEKLY;BYDAY=SU,MO,TU,WE,TH', 'כל יום חול (א׳–ה׳)']];
}
const pad2 = n => String(n).padStart(2, '0');
const gYMD = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
const gHM = d => pad2(d.getHours()) + ':' + pad2(d.getMinutes());
function gOpenEd(e, date){
  const writable = gCals.filter(c => c.accessRole === 'owner' || c.accessRole === 'writer');
  if(!writable.length){ toast('אין יומן עם הרשאת כתיבה'); return; }
  const p = $('evPanel'); p.innerHTML = ''; $('dayModal').classList.add('hide');
  let s0, e0;
  if(e){
    if(e.all_day){ const a = new Date(e.start_ms), b = new Date(e.end_ms - 86400000); s0 = new Date(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate()); e0 = new Date(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate()); }
    else { s0 = new Date(e.start_ms); e0 = new Date(e.end_ms); }
  } else { const n = new Date(); s0 = new Date(date.getFullYear(), date.getMonth(), date.getDate(), Math.min(n.getHours() + 1, 23), 0); e0 = new Date(s0.getTime() + 3600000); }
  const calDef = e ? gCals.find(c => c.id === e.calId) : null;
  const rem = e ? ((e.raw.reminders && !e.raw.reminders.useDefault) ? (e.raw.reminders.overrides || []).filter(x => x.method === 'popup').map(x => x.minutes) : (calDef && calDef.defaultReminders || []).map(x => x.minutes)) : [10];
  gEd = {e, rem: rem.slice()};
  p.appendChild(el('h1', '', e ? 'עריכת אירוע' : 'אירוע חדש')).style.fontSize = '26px';
  const title = el('input', ''); title.placeholder = 'כותרת'; title.value = e ? e.title : ''; p.appendChild(title);
  const cal = document.createElement('select'); writable.forEach(c => { const o = el('option', '', c.summary); o.value = c.id; cal.appendChild(o); });
  cal.value = e ? e.calId : (writable.find(c => c.primary) || writable[0]).id; p.appendChild(cal);
  if(e && e.rep){ const n = el('div', 'sub', 'שינוי יומן באירוע חוזר מעביר את כל הסדרה'); n.style.fontSize = '13px'; n.style.display = 'none'; p.appendChild(n); cal.onchange = () => { n.style.display = cal.value !== e.calId ? '' : 'none'; }; }
  const adL = el('label', 'ck2'), ad = document.createElement('input'); ad.type = 'checkbox'; ad.checked = e ? e.all_day : false; adL.appendChild(ad); adL.appendChild(el('span', '', 'כל היום')); p.appendChild(adL);
  const r1 = el('div', 'row2'), sd = el('input', ''), st = el('input', ''); sd.type = 'date'; st.type = 'time'; sd.value = gYMD(s0); st.value = gHM(s0); r1.appendChild(sd); r1.appendChild(st); p.appendChild(r1);
  const r2 = el('div', 'row2'), ed = el('input', ''), et = el('input', ''); ed.type = 'date'; et.type = 'time'; ed.value = gYMD(e0); et.value = gHM(e0); r2.appendChild(ed); r2.appendChild(et); p.appendChild(r2);
  const tog = () => { st.style.display = et.style.display = ad.checked ? 'none' : ''; }; ad.onchange = tog; tog();
  sd.onchange = () => { if(ed.value < sd.value) ed.value = sd.value; };
  const loc = el('input', ''); loc.placeholder = 'מיקום'; loc.value = e ? e.location : ''; p.appendChild(loc);
  const desc = document.createElement('textarea'); desc.placeholder = 'תיאור'; desc.value = e && e.raw.description || ''; p.appendChild(desc);
  p.appendChild(el('div', 'lbl', 'תזכורות'));
  const rbox = el('div', ''); p.appendChild(rbox);
  const drawRem = () => {
    rbox.innerHTML = '';
    gEd.rem.forEach((m, i) => {
      const r = el('div', 'remrow'), sel = document.createElement('select'); const opts = G_REM.includes(m) ? G_REM : G_REM.concat([m]).sort((a, b) => a - b);
      opts.forEach(v => { const o = el('option', '', gRemLabel(v)); o.value = v; sel.appendChild(o); }); sel.value = m; sel.onchange = () => { gEd.rem[i] = +sel.value; };
      const x = el('button', 'ghost', '✕'); x.onclick = () => { gEd.rem.splice(i, 1); drawRem(); }; r.appendChild(sel); r.appendChild(x); rbox.appendChild(r);
    });
    const add = el('button', 'ghost', '+ הוסף תזכורת'); add.onclick = () => { gEd.rem.push(10); drawRem(); }; rbox.appendChild(add);
  };
  drawRem();
  let rep = null;
  if(!e || !e.rep){
    p.appendChild(el('div', 'lbl', 'חזרה'));
    rep = document.createElement('select'); gPresets(s0).forEach(([v, l]) => { const o = el('option', '', l); o.value = v; rep.appendChild(o); });
    sd.onchange = () => { if(ed.value < sd.value) ed.value = sd.value; const d = new Date(sd.value + 'T12:00'), cur = rep.value; rep.innerHTML = ''; gPresets(d).forEach(([v, l]) => { const o = el('option', '', l); o.value = v; rep.appendChild(o); }); rep.value = cur && [...rep.options].some(o => o.value === cur) ? cur : ''; };
    p.appendChild(rep);
  } else p.appendChild(el('div', 'sub', '🔁 אירוע חוזר (הגדרות החזרה נערכות ביומן גוגל)'));
  const msg = el('div', 'err'); p.appendChild(msg);
  const row = el('div', 'bar'), ok = el('button', '', 'שמירה'), no = el('button', 'ghost', 'ביטול');
  no.onclick = () => $('evModal').classList.add('hide');
  ok.onclick = async () => {
    const t = title.value.trim() || '(ללא כותרת)';
    let start, end, ms0, ms1;
    if(ad.checked){
      const ex = new Date(ed.value + 'T12:00'); ex.setDate(ex.getDate() + 1);
      start = {date: sd.value}; end = {date: gYMD(ex)}; ms0 = gDay(sd.value); ms1 = gDay(gYMD(ex));
    } else {
      const a = new Date(sd.value + 'T' + st.value), b = new Date(ed.value + 'T' + et.value);
      if(!(b > a)){ msg.textContent = 'סיום האירוע חייב להיות אחרי ההתחלה'; return; }
      start = {dateTime: a.toISOString(), timeZone: gTZ}; end = {dateTime: b.toISOString(), timeZone: gTZ}; ms0 = a.getTime(); ms1 = b.getTime();
    }
    const body = {summary: t, location: loc.value.trim(), description: desc.value, start, end, reminders: {useDefault: false, overrides: gEd.rem.map(m => ({method: 'popup', minutes: m}))}};
    ok.disabled = true; msg.textContent = '';
    try{ await gSaveEv(e, cal.value, body, rep && rep.value, ms0, ms1, ad.checked); $('evModal').classList.add('hide'); loadDiary(); }
    catch(er){ msg.textContent = er.message === 'cancel' ? '' : 'השמירה נכשלה: ' + er.message; ok.disabled = false; }
  };
  row.appendChild(ok); row.appendChild(no);
  if(e && e.writable){ const del = el('button', 'ghost', '🗑 מחיקה'); del.style.color = 'var(--err)'; del.onclick = () => { $('evModal').classList.add('hide'); gDelete(e); }; row.appendChild(del); }
  p.appendChild(row); $('evModal').classList.remove('hide');
}
const gUntil = (ms, allDay) => { const d = new Date(allDay ? ms - 86400000 : ms - 1000); return allDay ? d.toISOString().slice(0, 10).replace(/-/g, '') : d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); };
const gStrip = r => r.split(';').filter(x => !/^(UNTIL|COUNT)=/.test(x)).join(';');
async function gTruncate(cal, master, instMs, allDay){
  const rec = (master.recurrence || []).map(r => /^RRULE:/.test(r) ? 'RRULE:' + gStrip(r.slice(6)) + ';UNTIL=' + gUntil(instMs, allDay) : r);
  await gApi('/calendars/' + encodeURIComponent(cal) + '/events/' + master.id, {method:'PATCH', body:{recurrence: rec}});
}
async function gSaveEv(e, calId, body, repRule, ms0, ms1, allDay){
  if(e && calId !== e.calId){
    // events.move: a recurring event moves as a whole series (through its master)
    await gApi('/calendars/' + encodeURIComponent(e.calId) + '/events/' + (e.rep ? e.rid : e.gid) + '/move?destination=' + encodeURIComponent(calId), {method:'POST'});
    e = Object.assign({}, e, {calId});
  }
  const cal = encodeURIComponent(calId);
  if(!e){ if(repRule) body.recurrence = ['RRULE:' + repRule]; await gApi('/calendars/' + cal + '/events', {method:'POST', body}); return; }
  if(!e.rep){ await gApi('/calendars/' + cal + '/events/' + e.gid, {method:'PATCH', body}); return; }
  const sc = await gAskScope('עריכת אירוע חוזר'); if(sc === null) throw new Error('cancel');
  if(sc === 1){ await gApi('/calendars/' + cal + '/events/' + e.gid, {method:'PATCH', body}); return; }
  const master = await gApi('/calendars/' + cal + '/events/' + e.rid);
  const mStart = master.start.date ? gDay(master.start.date) : Date.parse(master.start.dateTime);
  if(sc === 2 && e.start_ms > mStart){
    const rule = (master.recurrence || []).filter(r => /^RRULE:/.test(r)).map(r => 'RRULE:' + gStrip(r.slice(6)));
    await gTruncate(calId, master, e.start_ms, e.all_day);
    await gApi('/calendars/' + cal + '/events', {method:'POST', body: Object.assign({}, body, {recurrence: rule})});
    return;
  }
  // whole series: shift the master by the same amount the occurrence moved
  const delta = ms0 - e.start_ms, mb = {summary: body.summary, location: body.location, description: body.description, reminders: body.reminders};
  if(allDay){
    const a = new Date(mStart + delta), b = new Date(mStart + delta + (ms1 - ms0));
    mb.start = {date: a.toISOString().slice(0, 10)}; mb.end = {date: b.toISOString().slice(0, 10)};
  } else {
    const ns = (master.start.date ? mStart : Date.parse(master.start.dateTime)) + delta;
    mb.start = {dateTime: new Date(ns).toISOString(), timeZone: master.start.timeZone || gTZ}; mb.end = {dateTime: new Date(ns + (ms1 - ms0)).toISOString(), timeZone: master.end.timeZone || gTZ};
  }
  await gApi('/calendars/' + cal + '/events/' + e.rid, {method:'PATCH', body: mb});
}
async function gDelete(e){
  try{
    const cal = encodeURIComponent(e.calId);
    if(!e.rep){
      if(!confirm('למחוק את האירוע?')) return;
      await gApi('/calendars/' + cal + '/events/' + e.gid, {method:'DELETE'});
    } else {
      const sc = await gAskScope('מחיקה'); if(sc === null) return;
      if(sc === 1) await gApi('/calendars/' + cal + '/events/' + e.gid, {method:'DELETE'});
      else {
        const master = await gApi('/calendars/' + cal + '/events/' + e.rid);
        const mStart = master.start.date ? gDay(master.start.date) : Date.parse(master.start.dateTime);
        if(sc === 0 || e.start_ms <= mStart) await gApi('/calendars/' + cal + '/events/' + e.rid, {method:'DELETE'});
        else await gTruncate(e.calId, master, e.start_ms, e.all_day);
      }
    }
    toast('האירוע נמחק'); loadDiary();
  }catch(er){ toast('המחיקה נכשלה: ' + er.message); }
}

setInterval(() => { if(tab === 'diary' && !document.hidden && sess) loadDiary(); }, 60000);

if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
let instEv = null;
addEventListener('resize', () => { if(tab === 'diary' && dyMode === 'month') renderDiary(); });
addEventListener('beforeinstallprompt', e => { e.preventDefault(); instEv = e; const b = $('instBtn'); if(b) b.classList.remove('hide'); });
async function installApp(){ if(!instEv) return; instEv.prompt(); await instEv.userChoice; instEv = null; $('instBtn').classList.add('hide'); }
setTab(tab);
start();
