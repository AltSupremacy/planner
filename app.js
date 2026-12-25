(function () {
  'use strict';
  const C = window.Core, S = window.Sync;
  const KEY = 'planner_v1';
  const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => Math.round(n).toLocaleString('ru-RU') + ' kr';
  const money2 = n => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' kr';
  const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const now = () => new Date();
  const today = () => C.dayKey(now());
  const hm = ts => { const d = new Date(ts); return C.pad(d.getHours()) + ':' + C.pad(d.getMinutes()); };
  const dur = ms => { const m = Math.floor(ms / 60000); return Math.floor(m / 60) + ' ч ' + (m % 60) + ' м'; };
  const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + C.pad(Math.floor(s / 60) % 60) + ':' + C.pad(s % 60); };
  const niceDate = key => {
    if (!key) return 'потом';
    if (key === today()) return 'сегодня';
    if (key === C.dayKey(C.addDays(now(), 1))) return 'завтра';
    if (key === C.dayKey(C.addDays(now(), -1))) return 'вчера';
    const d = new Date(key + 'T12:00');
    return WD[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS_GEN[d.getMonth()];
  };

  /* ---------- Данные ---------- */

  const blank = () => ({ v: 1, tasks: [], habits: [], tx: [], bills: [], shifts: [], active: null, friends: [], friendShifts: [], me: null,
    settings: Object.assign({ saveMonthly: 0 }, C.DEFAULT_TAX) });

  function normalize(raw) {
    const d = blank();
    if (!raw || typeof raw !== 'object') return d;
    d.me = raw.me || null;
    for (const k of ['tasks', 'habits', 'tx', 'bills', 'shifts', 'friends', 'friendShifts']) if (Array.isArray(raw[k])) d[k] = raw[k].filter(x => x && typeof x === 'object');
    d.active = raw.active && Number(raw.active.start) > 0 ? { start: Number(raw.active.start) } : null;
    for (const k in d.settings) {
      const n = Number(raw.settings && raw.settings[k]);
      if (raw.settings && raw.settings[k] !== undefined && Number.isFinite(n) && n >= 0) d.settings[k] = n;
    }
    return d;
  }

  let data = blank();
  let loadFailed = false;
  try {
    const stored = localStorage.getItem(KEY);
    if (stored) data = normalize(JSON.parse(stored));
  } catch (e) { loadFailed = true; }

  let tab = 'today', day = today(), who = 'me', mode = 'task', goalOffset = 0, rev = 0, syncing = false, syncError = '', syncTimer, moneyOffset = 0, period = 'week', periodOffset = 0;

  function save() {
    // Если старые данные не прочитались, не затираем их пустыми.
    if (loadFailed) { toast('Данные повреждены — сохранение отключено. Восстанови копию в настройках.'); return; }
    rev++;
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { toast('Не удалось сохранить: нет места или приватный режим'); }
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, 800);
  }

  async function syncNow() {
    if (!S.session() || syncing || loadFailed) return !S.session();
    syncing = true;
    const started = rev, before = JSON.stringify(data);
    let ok = false;
    try {
      const result = await S.sync(JSON.parse(before));
      // Пока шёл обмен, что-то изменили: не затираем, повторим.
      if (rev !== started) { syncTimer = setTimeout(syncNow, 800); }
      else {
        result.commit();
        const next = normalize(result.data);
        if (JSON.stringify(next) !== before) {
          data = next;
          try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* покажет следующее сохранение */ }
          // Старое «Отменить» откатило бы и чужие изменения — убираем.
          $('#toast').classList.remove('show');
          render();
        }
        ok = true;
      }
      if (syncError) { syncError = ''; render(); }
    } catch (e) {
      const text = e.status === 400 || e.status === 401 ? 'Войди заново в настройках' : 'Нет связи с сервером';
      if (syncError !== text) { syncError = text; render(); }
    }
    syncing = false;
    return ok;
  }

  // Любое изменение можно отменить — поэтому нигде нет вопросов «вы уверены?».
  function change(message, fn) {
    const before = JSON.stringify(data);
    fn();
    save();
    render();
    if (message) toast(message, () => { data = JSON.parse(before); save(); render(); });
  }

  let toastTimer;
  function toast(text, undo) {
    const el = $('#toast');
    el.innerHTML = '<span></span>' + (undo ? '<button>Отменить</button>' : '');
    el.firstChild.textContent = text;
    if (undo) el.lastChild.onclick = () => { el.classList.remove('show'); closeSheet(); undo(); };
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), undo ? 5000 : 3000);
  }

  /* ---------- Сегодня ---------- */

  const inView = t => !t.kind && (!data.friends.length || who === 'me' ? !t.owner || t.shared : who === 'friend' ? t.owner && !t.shared : t.shared);
  const openTasks = () => data.tasks.filter(t => !t.done && inView(t));
  const readOnly = t => t.owner && !t.shared;
  const friendName = id => (data.friends.find(f => f.id === id) || {}).name || 'Друг';
  const byTime = (a, b) => (a.time || '99').localeCompare(b.time || '99') || (b.important ? 1 : 0) - (a.important ? 1 : 0) || a.created - b.created;
  const REPEAT = { day: 'каждый день', week: 'каждую неделю', month: 'каждый месяц' };

  function taskRow(t, showDate) {
    const meta = [showDate && t.date ? niceDate(t.date) : '', t.repeat ? '↻ ' + REPEAT[t.repeat] : '', t.shared ? 'общее' : '', readOnly(t) && data.friends.length > 1 ? friendName(t.owner) : ''].filter(Boolean).join(' · ');
    const late = !t.done && t.date === today() && t.time && t.time < hm(Date.now());
    return `<li class="${t.done ? 'done ' : ''}${t.shared ? 'c-shared' : t.owner ? 'c-friend' : 'c-mine'}"><button class="check ${t.done ? 'on' : ''}" data-a="toggle" data-id="${esc(t.id)}" aria-label="Готово" ${readOnly(t) ? 'disabled' : ''}></button>
      <button class="grow" data-a="edit-task" data-id="${esc(t.id)}" ${readOnly(t) ? 'disabled' : ''}><span class="title">${t.important ? '<em class="bang">!</em> ' : ''}${esc(t.title)}</span>${meta ? `<small>${esc(meta)}</small>` : ''}</button>
      ${t.time ? `<span class="time ${late ? 'late' : ''}">${esc(t.time)}</span>` : ''}</li>`;
  }

  const section = (title, rows, extra = '') => rows.length ? `<h3>${title}${extra}</h3><ul class="card list">${rows.join('')}</ul>` : '';

  function viewToday() {
    const mine = !data.friends.length || who === 'me';
    const isToday = day === today();
    const monday = C.addDays(new Date(day + 'T12:00'), -((new Date(day + 'T12:00').getDay() + 6) % 7));
    let h = `<div class="week"><button data-a="week" data-d="-7" aria-label="Прошлая неделя">‹</button>` + [0, 1, 2, 3, 4, 5, 6].map(i => {
      const d = C.addDays(monday, i), k = C.dayKey(d);
      return `<button class="d ${k === day ? 'on' : ''} ${k === today() ? 'now' : ''}" data-a="day" data-day="${k}">${WD[d.getDay()]}<b>${d.getDate()}</b><i class="${openTasks().some(t => t.date === k) ? 'dot' : ''}"></i></button>`;
    }).join('') + `<button data-a="week" data-d="7" aria-label="Следующая неделя">›</button></div>`;

    if (data.friends.length) {
      const name = data.friends.length === 1 ? data.friends[0].name : 'Друзья';
      h = `<div class="seg three">${[['me', 'Мои'], ['friend', name], ['shared', 'Общие']].map(x => `<button class="c-${x[0] === 'me' ? 'mine' : x[0]} ${who === x[0] ? 'on' : ''}" data-a="who" data-who="${x[0]}">${esc(x[1])}</button>`).join('')}</div>` + h;
    }
    if (syncError) h += `<button class="strip bad" data-a="settings"><span>⚠︎ ${esc(syncError)}. Всё сохранено на телефоне</span></button>`;

    const safe = mine && C.safeToSpend(data, now());
    if (isToday && safe) h += `<button class="strip ${safe.today < 0 ? 'bad' : ''}" data-a="tab" data-tab="money"><span>Можно потратить сегодня</span><b>${money(safe.today)}</b></button>`;
    if (isToday && mine && data.active) h += `<button class="strip live" data-a="tab" data-tab="wolt"><span>● Смена Wolt идёт</span><b data-timer="shift">${clock(Date.now() - data.active.start)}</b></button>`;

    const planned = openTasks().filter(t => t.date === day).sort(byTime);
    const done = data.tasks.filter(t => inView(t) && t.done && (t.date ? t.date === day : C.dayKey(new Date(t.done)) === day)).sort(byTime);
    const overdue = isToday ? openTasks().filter(t => t.date && t.date < today()).sort((a, b) => a.date.localeCompare(b.date) || byTime(a, b)) : [];
    const habitsDone = isToday && mine ? data.habits.filter(x => x.last === today()).length : 0;
    const total = planned.length + done.length + overdue.length + (isToday && mine ? data.habits.length : 0);
    const ready = done.length + habitsDone;
    if (total) h += `<div class="progress"><span>${ready === total ? 'Всё сделано 🎉' : `Сделано ${ready} из ${total}`}</span><i><u style="width:${ready / total * 100}%"></u></i></div>`;

    h += section('Просрочено', overdue.map(t => taskRow(t, true)), who === 'friend' ? '' : '<button data-a="move-all">всё на сегодня</button>');
    h += section(isToday ? 'План на сегодня' : 'План · ' + niceDate(day), planned.map(t => taskRow(t)));
    if (!planned.length && !overdue.length) h += `<div class="empty">На ${isToday ? 'сегодня' : 'этот день'} дел нет</div>`;
    if (who !== 'friend') h += '<button class="add" data-a="new-task">+ Добавить дело</button>';

    if (isToday && mine) h += section('Каждый день', data.habits.map(x => {
      const on = x.last === today();
      return `<li class="${on ? 'done' : ''}"><button class="check ${on ? 'on' : ''}" data-a="habit" data-id="${esc(x.id)}" aria-label="Готово"></button><button class="grow" data-a="habit" data-id="${esc(x.id)}"><span class="title">${esc(x.title)}</span></button></li>`;
    }));

    if (isToday && mine) h += section('Пора платить', C.dueBills(data.bills, now(), 3).map(x =>
      `<li><span class="grow">${esc(x.bill.name)}<small>${x.inDays < 0 ? 'просрочено' : x.inDays === 0 ? 'сегодня' : 'через ' + x.inDays + ' дн.'} · ${money2(x.bill.amount)}</small></span>
       <button class="chip" data-a="pay" data-id="${esc(x.bill.id)}" data-key="${x.key}">Оплатил</button></li>`));

    h += section('Выполнено', done.map(t => taskRow(t)));
    h += section('Без даты', openTasks().filter(t => !t.date).sort(byTime).map(t => taskRow(t)));
    return h;
  }

  /* ---------- Деньги ---------- */

  function viewMoney() {
    const base = new Date(now().getFullYear(), now().getMonth() + moneyOffset, 1);
    const y = base.getFullYear(), m = base.getMonth();
    const mm = C.monthMoney(data, y, m);
    const tx = data.tx.filter(t => t.date.startsWith(C.monthKey(base))).sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
    let h = `<div class="nav"><button data-a="month" data-d="-1">‹</button><b>${MONTHS[m]} ${y}</b><button data-a="month" data-d="1" ${moneyOffset >= 0 ? 'disabled' : ''}>›</button></div>
      <div class="card hero ${mm.left < 0 ? 'bad' : ''}"><small>Осталось</small><b>${money(mm.left)}</b></div>
      <div class="grid"><div class="card"><small>Доход</small><b class="plus">${money(mm.income)}</b>${mm.wolt ? `<small>из них Wolt ${money(mm.wolt)}</small>` : ''}</div>
      <div class="card"><small>Расход</small><b>${money(mm.expense)}</b></div></div>`;

    const cats = Object.entries(mm.byCategory).sort((a, b) => b[1] - a[1]);
    if (cats.length) h += '<h3>Куда уходит</h3><div class="card">' + cats.map(([c, v]) =>
      `<div class="bar"><span>${esc(c)}</span><span>${money(v)}</span><i style="width:${v / cats[0][1] * 100}%"></i></div>`).join('') + '</div>';

    h += '<h3>Платежи каждый месяц</h3><ul class="card list">' + data.bills.slice().sort((a, b) => a.day - b.day).map(b =>
      `<li><button class="grow" data-a="edit-bill" data-id="${esc(b.id)}">${esc(b.name)}<small>${b.day}-го числа${(b.paid || []).includes(C.monthKey(now())) ? ' · оплачено ✓' : ''}</small></button><span>${money2(b.amount)}</span></li>`).join('') +
      '<li><button class="link" data-a="edit-bill">+ Добавить платёж</button></li></ul>';

    h += '<h3>Операции</h3>' + (tx.length ? '<ul class="card list">' + tx.map(t =>
      `<li><button class="grow" data-a="edit-tx" data-id="${esc(t.id)}">${esc(t.title)}<small>${esc(niceDate(t.date))} · ${esc(t.category)}</small></button>
       <span class="${t.type === 'income' ? 'plus' : ''}">${t.type === 'income' ? '+' : '−'}${money2(t.amount)}</span></li>`).join('') + '</ul>'
      : '<div class="empty">Пока пусто. Напиши внизу <i>обед 85</i></div>');
    return h;
  }

  /* ---------- Wolt ---------- */

  function periodRange() {
    const n = now(), y = n.getFullYear(), m = n.getMonth();
    let from, to;
    if (period === 'day') { from = C.addDays(n, periodOffset); to = C.addDays(from, 1); }
    else if (period === 'week') { from = C.addDays(n, -((n.getDay() + 6) % 7) + periodOffset * 7); to = C.addDays(from, 7); }
    else if (period === 'month') { from = new Date(y, m + periodOffset, 1); to = new Date(y, m + periodOffset + 1, 1); }
    else {
      const i = y * 24 + m * 2 + (n.getDate() > 15 ? 1 : 0) + periodOffset;
      const yy = Math.floor(i / 24), mm = Math.floor((i % 24) / 2), second = i % 2;
      from = new Date(yy, mm, second ? 16 : 1);
      to = second ? new Date(yy, mm + 1, 1) : new Date(yy, mm, 16);
    }
    return { from, to };
  }

  function viewWolt() {
    const n = now();
    const month = C.monthTax(data.shifts, n.getFullYear(), n.getMonth(), data.settings);
    const { from, to } = periodRange();
    const st = C.periodStats(data.shifts, from, to, data.settings);
    const last = C.addDays(to, -1);
    const short = d => d.getDate() + ' ' + MONTHS_GEN[d.getMonth()];
    const label = period === 'day' ? niceDate(C.dayKey(from)) : period === 'month' ? MONTHS[from.getMonth()] + ' ' + from.getFullYear() : short(from) + ' – ' + short(last);
    const rate = v => v === null ? '—' : money(v) + '/ч';
    const pending = data.shifts.filter(s => !C.hasAmount(s));

    let h = data.active
      ? `<div class="card hero live-big"><small>Смена с ${hm(data.active.start)}</small><b data-timer="shift">${clock(Date.now() - data.active.start)}</b>
          <button class="btn stop" data-a="checkout">■ Check out</button><button class="link" data-a="discard">Отменить смену</button></div>`
      : `<button class="btn primary big" data-a="checkin">▶ Check in</button>`;
    if (pending.length) h += `<button class="card warn" data-a="edit-shift" data-id="${esc(pending[0].id)}">Без суммы: ${pending.length}. Нажми и впиши →</button>`;

    h += `<div class="seg">${[['day', 'День'], ['week', 'Неделя'], ['half', 'Полмес.'], ['month', 'Месяц']].map(p =>
      `<button class="${period === p[0] ? 'on' : ''}" data-a="period" data-p="${p[0]}">${p[1]}</button>`).join('')}</div>
      <div class="nav"><button data-a="shiftp" data-d="-1">‹</button><b>${label}</b><button data-a="shiftp" data-d="1" ${periodOffset >= 0 ? 'disabled' : ''}>›</button></div>
      <div class="card hero"><small>Чистыми</small><b class="plus">${money2(st.net)}</b><small>грязными ${money2(st.gross)} · чаевые ${money2(st.tips)}</small></div>
      <div class="grid"><div class="card"><small>Отработано</small><b>${dur(st.ms)}</b></div>
      <div class="card"><small>В час чистыми</small><b>${rate(st.netPerHour)}</b><small>грязными ${rate(st.grossPerHour)}</small></div></div>
      <div class="card"><small>Налоги за ${MONTHS[n.getMonth()].toLowerCase()}</small>
        <p class="kv"><span>AM-bidrag</span><span>−${money2(month.am)}</span></p><p class="kv"><span>A-skat</span><span>−${money2(month.aSkat)}</span></p>
        <p class="kv"><span>Fradrag осталось</span><span>${money2(month.fradragLeft)}</span></p></div>`;

    if (data.friends.length) {
      let total = st.net;
      const rows = data.friends.map(f => {
        const other = C.periodStats(data.friendShifts.filter(x => x.owner === f.id), from, to, Object.assign({}, C.DEFAULT_TAX, f.tax));
        total += other.net;
        return `<p class="kv"><span>${esc(f.name)} · ${dur(other.ms)}</span><span>${money2(other.net)}</span></p>`;
      }).join('');
      h += `<div class="card"><small>Вдвоём за период, чистыми</small><p class="kv"><span>Ты · ${dur(st.ms)}</span><span>${money2(st.net)}</span></p>${rows}<p class="kv"><b>Всего</b><b class="plus">${money2(total)}</b></p></div>`;
    }

    const list = data.shifts.filter(s => s.start >= from.getTime() && s.start < to.getTime()).sort((a, b) => b.start - a.start);
    h += '<h3>Смены</h3><ul class="card list">' + list.map(s =>
      `<li><button class="grow" data-a="edit-shift" data-id="${esc(s.id)}">${esc(niceDate(C.dayKey(new Date(s.start))))}<small>${hm(s.start)}–${hm(s.end)} · ${dur(s.end - s.start)}</small></button>
       <span>${C.hasAmount(s) ? money2(C.shiftGross(s)) : '<em>сумма?</em>'}</span></li>`).join('') +
      '<li><button class="link" data-a="edit-shift">+ Добавить прошлую смену</button></li></ul>';
    return h;
  }

  /* ---------- Уведомления ---------- */

  let pushOn = false;
  const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  const currentSub = async () => canPush ? (await navigator.serviceWorker.ready).pushManager.getSubscription() : null;

  // Подписка уже есть — заново записываем её в базу (могли смениться аккаунт или часовой пояс).
  async function refreshPush() {
    try {
      const sub = await currentSub();
      if (sub && S.session() && Notification.permission === 'granted') { await S.savePush(sub.toJSON(), zone()); pushOn = true; if (tab === 'us') render(); }
    } catch (e) { /* повторим при следующем запуске */ }
  }

  async function enablePush() {
    if (!canPush) return toast('Открой приложение с иконки на экране «Домой» (iPhone: iOS 16.4+)');
    try {
      // Разрешение спрашиваем первым: iPhone даёт это сделать только сразу после нажатия.
      if (await Notification.requestPermission() !== 'granted') return toast('Разреши уведомления в настройках телефона');
      const reg = await navigator.serviceWorker.ready;
      const raw = atob((await S.pushKey()).replace(/-/g, '+').replace(/_/g, '/'));
      const sub = await reg.pushManager.getSubscription() ||
        await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0)) });
      await S.savePush(sub.toJSON(), zone());
      pushOn = true; render(); toast('Уведомления включены');
    } catch (e) { toast('Не получилось включить: ' + e.message); }
  }

  async function disablePush() {
    const sub = await currentSub();
    if (sub) { await S.dropPush(sub.endpoint); await sub.unsubscribe(); }
    pushOn = false;
  }

  /* ---------- Мы: аккаунт и друг ---------- */

  function viewUs() {
    const session = S.session();
    if (!session) return `<div class="card hero"><h2>Планер на двоих</h2><p class="note">Войди, чтобы добавить друга, видеть дела друг друга и общий заработок.</p>
      <button class="btn primary" data-a="auth">Войти или зарегистрироваться</button></div>`;
    let h = `<div class="card me"><span class="avatar">${esc(((data.me && data.me.name) || '?')[0])}</span><span><b>${esc(data.me ? data.me.name : 'Загружаю…')}</b><small>${esc(session.user.email)}</small></span></div>`;
    if (syncError) h += `<div class="card warn">${esc(syncError)}</div>`;
    h += pushOn ? '<div class="card">Напоминания за час включены ✓<button class="link" data-a="push-off">Выключить на этом телефоне</button></div>'
      : '<button class="btn primary" data-a="push-on">Включить уведомления</button>';
    h += data.friends.map(f => `<div class="card me friend"><span class="avatar">${esc(f.name[0])}</span><span><b>${esc(f.name)}</b><small>в связке с тобой</small></span>
      <button class="link danger" data-a="del-friend" data-id="${esc(f.id)}">отключить</button></div>`).join('');
    if (data.me) h += `<h3>Твой код для друга</h3><div class="card hero"><p class="code">${esc(data.me.code)}</p><button class="btn" data-a="copy">Скопировать</button></div>`;
    h += `<h3>Добавить друга</h3><div class="card"><input id="friend-code" placeholder="Код друга" autocapitalize="characters" autocomplete="off">
      <button class="btn primary" data-a="add-friend">Добавить</button></div><button class="link danger" data-a="logout">Выйти из аккаунта</button>`;
    return h;
  }

  /* ---------- Цели на месяц ---------- */

  const goalMonth = () => C.monthKey(new Date(now().getFullYear(), now().getMonth() + goalOffset, 1));

  function viewGoals() {
    const key = goalMonth(), m = Number(key.slice(5)) - 1;
    const goals = data.tasks.filter(t => t.kind === 'goal');
    const list = goals.filter(t => t.month === key).sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || a.created - b.created);
    const ready = list.filter(t => t.done).length;
    let h = `<div class="nav"><button data-a="goal-month" data-d="-1">‹</button><b>${MONTHS[m]} ${key.slice(0, 4)}</b><button data-a="goal-month" data-d="1">›</button></div>`;
    if (list.length) h += `<div class="progress"><span>${ready === list.length ? 'Все цели выполнены 🎉' : `Выполнено ${ready} из ${list.length}`}</span><i><u style="width:${ready / list.length * 100}%"></u></i></div>`;
    h += list.length ? '<ul class="card list">' + list.map(t =>
      `<li class="${t.done ? 'done ' : ''}${t.shared ? 'c-shared' : t.owner ? 'c-friend' : 'c-mine'}"><button class="check ${t.done ? 'on' : ''}" data-a="toggle" data-id="${esc(t.id)}" aria-label="Готово" ${readOnly(t) ? 'disabled' : ''}></button>
        <button class="grow" data-a="edit-goal" data-id="${esc(t.id)}" ${readOnly(t) ? 'disabled' : ''}><span class="title">${esc(t.title)}</span>${t.shared ? '<small>общая</small>' : t.owner ? `<small>${esc(friendName(t.owner))}</small>` : ''}</button></li>`).join('') + '</ul>'
      : '<div class="empty">Целей на этот месяц пока нет.<br>Например: <i>накопить 5000</i> или <i>10 смен в Wolt</i></div>';
    h += '<button class="add" data-a="new-goal">+ Добавить цель</button>';
    const left = goals.filter(t => !t.done && t.month < key && !readOnly(t));
    if (goalOffset === 0 && left.length) h += `<button class="link" data-a="carry-goals">Перенести невыполненные из прошлых месяцев (${left.length})</button>`;
    return h;
  }

  function editGoal(itemId) {
    const old = data.tasks.find(x => x.id === itemId);
    sheet(old ? 'Цель' : 'Новая цель', field('Чего хочу за месяц', 'title', old ? old.title : '', 'required') +
      (data.friends.length ? `<label class="tick"><input type="checkbox" name="shared" ${old && old.shared ? 'checked' : ''} ${old && old.owner ? 'disabled' : ''}> Общая с другом</label>` : ''),
      f => {
        if (!f.title.trim()) return fail('Напиши цель');
        const month = old ? old.month : goalMonth();
        change(old ? 'Сохранено' : 'Цель записана', () => {
          let row = data.tasks.find(x => x.id === itemId);
          if (!row) data.tasks.push(row = { id: id(), kind: 'goal', month, done: null, created: Date.now() });
          row.title = f.title.trim();
          row.shared = row.owner ? true : data.friends.length ? !!f.shared : !!row.shared;
        });
      }, old ? remove('tasks', itemId, 'Цель удалена') : null);
    if (!old) setTimeout(() => $('#sheet input[name=title]')?.focus(), 50);
  }

  /* ---------- Общие заметки ---------- */

  function viewNotes() {
    const notes = data.tasks.filter(t => t.kind === 'note').sort((a, b) => b.updated - a.updated);
    return '<button class="add" data-a="new-note">+ Новая заметка</button>' + (notes.length
      ? notes.map(n => `<button class="card note-card" data-a="edit-note" data-id="${esc(n.id)}"><b>${esc(n.title)}</b><span>${esc(n.text)}</span>
          <small>${esc(n.by || '')}${n.by ? ' · ' : ''}${esc(niceDate(C.dayKey(new Date(n.updated))))}</small></button>`).join('')
      : `<div class="empty">Здесь общие заметки${data.friends.length ? '' : ': друг увидит их, когда вы соединитесь'}.<br>Списки покупок, идеи, пароль от вайфая.</div>`);
  }

  function editNote(itemId) {
    const old = data.tasks.find(x => x.id === itemId);
    sheet(old ? 'Заметка' : 'Новая заметка', field('Название', 'title', old ? old.title : '') +
      `<label><span>Текст</span><textarea name="text" rows="9">${esc(old ? old.text : '')}</textarea></label>`,
      f => {
        const text = f.text.trim(), title = f.title.trim() || text.split('\n')[0].slice(0, 40);
        if (!title) return fail('Заметка пустая');
        change(old ? 'Сохранено' : 'Заметка записана', () => {
          let row = data.tasks.find(x => x.id === itemId);
          if (!row) data.tasks.push(row = { id: id(), kind: 'note', created: Date.now() });
          Object.assign(row, { title, text, shared: true, updated: Date.now(), by: data.me ? data.me.name : '' });
        });
      }, old ? remove('tasks', itemId, 'Заметка удалена') : null);
    if (!old) setTimeout(() => $('#sheet input[name=title]')?.focus(), 50);
  }

  /* ---------- Листы редактирования ---------- */

  const field = (label, name, value, extra = '') => `<label><span>${label}</span><input name="${name}" value="${esc(value)}" ${extra}></label>`;
  const num = 'inputmode="decimal" autocomplete="off"';
  const parseNum = v => { const s = String(v).replace(/\s/g, '').replace(',', '.'); return s === '' ? null : Number(s); };
  const okNum = v => v !== null && Number.isFinite(v) && v >= 0;
  const localInput = ts => { const d = new Date(ts); return C.dayKey(d) + 'T' + C.pad(d.getHours()) + ':' + C.pad(d.getMinutes()); };
  let submitSheet = null, deleteSheet = null;

  function sheet(title, body, onSave, onDelete) {
    submitSheet = onSave; deleteSheet = onDelete || null;
    $('#sheet').innerHTML = `<form><div class="head"><h2>${title}</h2><button type="button" data-a="close" aria-label="Закрыть">×</button></div>${body}
      <p class="error" hidden></p>${onSave ? '<button class="btn primary">Сохранить</button>' : ''}${onDelete ? '<button type="button" class="link danger" data-a="delete">Удалить</button>' : ''}</form>`;
    $('#toast').classList.remove('show');
    $('#sheet').hidden = false;
  }
  const closeSheet = () => { $('#sheet').hidden = true; $('#sheet').innerHTML = ''; };
  const fail = text => { const e = $('#sheet .error'); if (!e) { toast(text); return false; } e.textContent = text; e.hidden = false; return false; };
  const remove = (list, itemId, message) => () => change(message, () => { data[list] = data[list].filter(x => x.id !== itemId); });

  function editTask(itemId) {
    const old = data.tasks.find(x => x.id === itemId);
    const t = old || { title: '', date: day, time: '', repeat: '', important: false, shared: who === 'shared' };
    const options = [['', 'не повторять'], ['day', 'каждый день'], ['week', 'каждую неделю'], ['month', 'каждый месяц']]
      .map(o => `<option value="${o[0]}" ${(t.repeat || '') === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('');
    sheet(old ? 'Дело' : 'Новое дело', field('Что сделать', 'title', t.title, 'required') +
      '<div class="grid">' + field('День', 'date', t.date || '', 'type="date"') + field('Время', 'time', t.time || '', 'type="time"') + '</div>' +
      `<label><span>Повтор</span><select name="repeat">${options}</select></label>
       <label class="tick"><input type="checkbox" name="important" ${t.important ? 'checked' : ''}> Важное</label>` +
      (data.friends.length ? `<label class="tick"><input type="checkbox" name="shared" ${t.shared ? 'checked' : ''} ${t.owner ? 'disabled' : ''}> Общее: друг видит и отмечает</label>` : ''),
      f => {
        if (!f.title.trim()) return fail('Напиши, что сделать');
        if (f.repeat && !f.date) return fail('Для повтора выбери день');
        change(old ? 'Сохранено' : 'Дело записано', () => {
          let row = data.tasks.find(x => x.id === itemId);
          if (!row) data.tasks.push(row = { id: id(), done: null, created: Date.now() });
          Object.assign(row, { title: f.title.trim(), date: f.date || null, time: f.time, repeat: f.repeat, important: !!f.important,
            shared: row.owner ? true : data.friends.length ? !!f.shared : !!row.shared });
        });
      }, old ? remove('tasks', itemId, 'Дело удалено') : null);
    if (!old) setTimeout(() => $('#sheet input[name=title]')?.focus(), 50);
  }

  function editTx(itemId) {
    const t = data.tx.find(x => x.id === itemId);
    if (!t) return;
    sheet(t.type === 'income' ? 'Доход' : 'Расход', field('Сумма, kr', 'amount', t.amount, num) + field('Название', 'title', t.title) +
      field('Категория', 'category', t.category) + field('Дата', 'date', t.date, 'type="date" required'),
      f => {
        const a = parseNum(f.amount);
        if (!okNum(a) || !f.date) return fail('Нужны сумма и дата');
        change('Сохранено', () => Object.assign(data.tx.find(x => x.id === itemId), { amount: a, title: f.title.trim() || t.title, category: f.category.trim() || 'Другое', date: f.date }));
      }, () => change('Операция удалена', () => {
        data.tx = data.tx.filter(x => x.id !== itemId);
        const bill = data.bills.find(b => b.id === t.billId);
        if (bill) bill.paid = (bill.paid || []).filter(k => k !== t.billKey);
      }));
  }

  function editBill(itemId) {
    const b = data.bills.find(x => x.id === itemId);
    const paidNow = b && (b.paid || []).includes(C.monthKey(now()));
    sheet(b ? 'Платёж' : 'Новый платёж', field('Название', 'name', b ? b.name : '', 'placeholder="Аренда" required') +
      field('Сумма, kr', 'amount', b ? b.amount : '', num) + field('Число месяца', 'day', b ? b.day : 1, 'inputmode="numeric"') +
      `<label class="tick"><input type="checkbox" name="paid" ${paidNow ? 'checked' : ''}> В этом месяце уже оплачено</label>`,
      f => {
        const a = parseNum(f.amount), d = parseNum(f.day);
        if (!f.name.trim() || !okNum(a) || !Number.isInteger(d) || d < 1 || d > 31) return fail('Нужны название, сумма и число от 1 до 31');
        change('Платёж сохранён', () => {
          let bill = data.bills.find(x => x.id === itemId);
          if (!bill) data.bills.push(bill = { id: id(), paid: [] });
          const k = C.monthKey(now());
          bill.paid = (bill.paid || []).filter(x => x !== k).concat(f.paid ? [k] : []);
          Object.assign(bill, { name: f.name.trim(), amount: a, day: d });
        });
      }, b ? remove('bills', itemId, 'Платёж удалён') : null);
  }

  function editShift(itemId) {
    const s = data.shifts.find(x => x.id === itemId);
    const end = s ? s.end : Math.floor(Date.now() / 300000) * 300000;
    const start = s ? s.start : end - 3 * 3600000;
    const amounts = field('Заработок, kr (без чаевых)', 'base', s && C.hasAmount(s) ? s.base : '', num + ' placeholder="впишу позже"') + field('Чаевые, kr', 'tip', s && s.tip ? s.tip : '', num + ' placeholder="0"');
    const times = field('Начало', 'start', localInput(start), 'type="datetime-local" required') + field('Конец', 'end', localInput(end), 'type="datetime-local" required');
    sheet(s ? 'Смена' : 'Прошлая смена', s ? amounts + times : times + amounts, f => {
      const from = new Date(f.start).getTime(), to = new Date(f.end).getTime();
      const base = parseNum(f.base), tip = parseNum(f.tip) ?? 0;
      if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return fail('Конец должен быть позже начала');
      if ((base !== null && !okNum(base)) || !okNum(tip)) return fail('Сумму пиши числом');
      if (base === null && tip > 0) return fail('Сначала впиши заработок');
      // Поля времени не хранят секунды: если их не меняли, оставляем исходные.
      const keep = (value, ts) => s && value === localInput(ts);
      const row = { id: s ? s.id : id(), start: keep(f.start, start) ? start : from, end: keep(f.end, end) ? end : to, base: base, tip: base === null ? 0 : tip };
      change('Смена сохранена', () => { data.shifts = data.shifts.filter(x => x.id !== row.id).concat(row); });
    }, s ? remove('shifts', itemId, 'Смена удалена') : null);
    if (s && !C.hasAmount(s)) setTimeout(() => $('#sheet input[name=base]')?.focus(), 50);
  }

  function authSheet() {
    sheet('Аккаунт', field('Имя (для новой регистрации)', 'name', '', 'autocomplete="name"') + field('Почта', 'email', '', 'type="email" autocomplete="email" autocapitalize="off"') +
      field('Пароль (от 8 символов)', 'password', '', 'type="password" autocomplete="current-password"') +
      '<button class="btn primary">Войти</button><button type="button" class="btn" data-a="register">Создать аккаунт</button>',
      () => { auth(false); return false; });
    submitOnly();
  }
  // У листа входа свои кнопки: общую «Сохранить» убираем.
  function submitOnly() { const all = $('#sheet').querySelectorAll('button.btn.primary'); if (all.length > 1) all[all.length - 1].remove(); }

  async function auth(isNew) {
    const f = Object.fromEntries(new FormData($('#sheet form')));
    if (!/.+@.+\..+/.test(f.email) || f.password.length < 8) return fail('Нужна почта и пароль от 8 символов');
    try {
      if (isNew) {
        if (!f.name.trim()) return fail('Впиши имя — его увидит друг');
        if (!await S.signUp(f.email, f.password, f.name.trim())) return fail('Открой письмо и подтверди почту, потом нажми «Войти»');
      } else await S.signIn(f.email, f.password);
      closeSheet();
      await syncNow();
      render();
      refreshPush();
      toast(syncError || 'Ты в аккаунте');
    } catch (e) {
      fail(e.message === 'Invalid login credentials' ? 'Неверная почта или пароль' : e.message);
    }
  }

  function settings() {
    const s = data.settings;
    sheet('Настройки', field('Откладывать в месяц, kr', 'saveMonthly', s.saveMonthly, num) +
      '<h3>Налоги Wolt</h3>' + field('AM-bidrag, %', 'amPercent', s.amPercent, num) + field('A-skat (trækprocent), %', 'aSkatPercent', s.aSkatPercent, num) +
      field('Fradrag в месяц, kr', 'fradragMonthly', s.fradragMonthly, num) + field('Fradrag занят другой работой, kr', 'fradragUsedOther', s.fradragUsedOther, num) +
      (data.habits.length ? '<h3>Привычки</h3>' + data.habits.map(h => `<p class="kv"><span>${esc(h.title)}</span><button type="button" class="link danger" data-a="del-habit" data-id="${esc(h.id)}">убрать</button></p>`).join('') : '') +
      `<h3>Данные</h3><p class="note">Копия на всякий случай: без аккаунта всё лежит только на телефоне.</p>
       <button type="button" class="btn" data-a="backup">Сохранить копию</button>
       <label class="btn">Восстановить копию<input type="file" id="restore" accept=".json,application/json" hidden></label>`,
      f => {
        const next = {};
        for (const k in s) {
          const v = parseNum(f[k]) ?? 0;
          if (!okNum(v) || (k.endsWith('Percent') && v > 100)) return fail('Проверь числа (проценты — от 0 до 100)');
          next[k] = v;
        }
        change('Настройки сохранены', () => { data.settings = next; });
      });
  }

  async function backup() {
    const name = 'planner-' + today() + '.json';
    const file = new File([JSON.stringify(data)], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // Принимает копию планера или копию из WoltPartner-Helper (тогда переносит только смены и налоги).
  function restore(file) {
    file.text().then(text => {
      const raw = JSON.parse(text);
      if (raw && raw.app === 'wolt-courier-dk' && Array.isArray(raw.sessions)) {
        const known = new Set(data.shifts.map(s => s.id));
        const add = raw.sessions.filter(s => s && Number(s.start) > 0 && Number(s.end) >= Number(s.start) && !known.has(s.id))
          .map(s => ({ id: s.id || id(), start: Number(s.start), end: Number(s.end), base: s.base === null || s.base === undefined ? null : Number(s.base), tip: Number(s.tip) || 0 }));
        closeSheet();
        change('Перенесено смен: ' + add.length, () => { data.shifts = data.shifts.concat(add); data.settings = normalize({ settings: Object.assign({}, data.settings, raw.settings) }).settings; });
      } else if (raw && raw.v === 1 && Array.isArray(raw.tasks)) {
        closeSheet();
        loadFailed = false;
        S.reset();
        change('Копия восстановлена', () => { data = normalize(raw); data.tasks = data.tasks.filter(t => !t.owner); });
      } else fail('Это не копия планера');
    }).catch(() => fail('Файл не читается'));
  }

  let pad = null;
  function drawPad() {
    ['base', 'tip'].forEach(k => {
      const el = $(`#sheet [data-k="${k}"]`);
      el.classList.toggle('on', pad.field === k);
      el.querySelector('b').textContent = (pad[k] || '0') + ' kr';
    });
  }
  function payPad(shiftId) {
    pad = { id: shiftId, field: 'base', base: '', tip: '' };
    const box = (k, label) => `<button type="button" class="amount" data-a="pad-field" data-k="${k}"><small>${label}</small><b></b></button>`;
    sheet('Сколько заработано?', `<div class="grid">${box('base', 'Заработок')}${box('tip', 'Чаевые')}</div><div class="keys">` +
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', '⌫'].map(k => `<button type="button" data-a="key" data-key="${k}">${k}</button>`).join('') +
      '</div><button class="btn primary big">Готово</button><button type="button" class="link" data-a="close">Впишу позже</button>', () => {
      const base = parseNum(pad.base), tip = parseNum(pad.tip) ?? 0;
      if (base === null) return fail('Впиши заработок или нажми «Впишу позже»');
      change('Смена сохранена', () => Object.assign(data.shifts.find(x => x.id === pad.id), { base, tip }));
    });
    // Общую кнопку «Сохранить» убираем: здесь своя «Готово».
    const buttons = $('#sheet').querySelectorAll('button.btn.primary');
    buttons[buttons.length - 1].remove();
    drawPad();
  }

  /* ---------- Быстрый ввод ---------- */

  const input = $('#quick'), preview = $('#preview'), modes = $('#modes');
  const HINTS = { task: 'Что сделать? завтра в 10…', expense: 'Сумма и на что: 35 кофе', income: 'Сумма и откуда: 1200 велик' };
  function setMode(next) {
    mode = next;
    input.placeholder = HINTS[mode];
    modes.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
    updatePreview();
  }
  function quick() {
    const habit = mode === 'task' && /^\s*(каждый день|ежедневно)\s/i.test(input.value);
    const p = C.parseQuick(input.value, now(), habit ? null : mode);
    if (p && p.kind === 'task' && tab === 'today' && p.date === today() && !/сегодня/i.test(input.value)) p.date = day;
    return p;
  }
  // Расход или доход без суммы не превращаем молча в дело.
  const noAmount = p => mode !== 'task' && p.kind === 'task';
  function updatePreview() {
    const p = quick();
    if (!p) { preview.hidden = true; return; }
    preview.textContent = noAmount(p) ? 'Впиши сумму'
      : p.kind === 'task' ? `Дело · ${niceDate(p.date)}${p.time ? ' ' + p.time : ''} — ${p.title}`
      : p.kind === 'habit' ? `Каждый день — ${p.title}`
      : `${p.kind === 'income' ? 'Доход' : 'Расход'} ${money2(p.amount)} — ${p.title}`;
    preview.hidden = false;
  }

  function addQuick() {
    const p = quick();
    if (!p || noAmount(p)) { input.focus(); return updatePreview(); }
    const created = Date.now();
    const names = { task: 'Дело записано', habit: 'Привычка добавлена', expense: 'Расход записан', income: 'Доход записан' };
    input.value = ''; updatePreview();
    if (who === 'friend') who = 'me';
    change(names[p.kind] + (p.kind === 'task' && p.date !== day ? ' · ' + niceDate(p.date) : ''), () => {
      if (p.kind === 'task') data.tasks.push({ id: id(), title: p.title, date: p.date, time: p.time, done: null, created, shared: who === 'shared' && tab === 'today' });
      else if (p.kind === 'habit') data.habits.push({ id: id(), title: p.title, last: '' });
      else data.tx.push({ id: id(), type: p.kind, amount: p.amount, title: p.title, category: p.category, date: p.date, created });
    });
  }

  /* ---------- Отрисовка и события ---------- */

  function render() {
    const typing = document.activeElement && document.activeElement.id === 'friend-code';
    if (tab === 'us' && typing && document.activeElement.value) return;
    const n = now();
    const shown = new Date(day + 'T12:00');
    $('#title').textContent = tab === 'today' ? (day === today() ? 'Сегодня, ' : WD[shown.getDay()] + ', ') + shown.getDate() + ' ' + MONTHS_GEN[shown.getMonth()] : tab === 'money' ? 'Деньги' : tab === 'us' ? 'Мы' : tab === 'goals' ? 'Цели' : tab === 'notes' ? 'Заметки' : 'Wolt';
    $('.dock').classList.toggle('no-input', tab !== 'today' && tab !== 'money');
    $('#view').innerHTML = tab === 'today' ? viewToday() : tab === 'money' ? viewMoney() : tab === 'us' ? viewUs() : tab === 'goals' ? viewGoals() : tab === 'notes' ? viewNotes() : viewWolt();
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  }

  const actions = {
    tab: el => { tab = el.dataset.tab; day = today(); setMode(tab === 'money' ? 'expense' : 'task'); render(); scrollTo(0, 0); },
    settings, auth: authSheet, close: closeSheet, backup,
    delete: () => { const fn = deleteSheet; closeSheet(); fn && fn(); },
    'del-habit': el => { closeSheet(); change('Привычка убрана', () => { data.habits = data.habits.filter(h => h.id !== el.dataset.id); }); },
    toggle: el => {
      const t = data.tasks.find(x => x.id === el.dataset.id);
      change('', () => {
        if (t.done) {
          t.done = null;
          data.tasks = data.tasks.filter(x => !(x.from === t.id && !x.done));
          return;
        }
        t.done = Date.now();
        if (t.repeat && t.date) {
          const next = Object.assign({}, t, { id: id(), from: t.id, done: null, date: C.nextDate(t.date, t.repeat, today()), created: Date.now() });
          delete next.owner;
          data.tasks.push(next);
        }
      });
    },
    day: el => { day = el.dataset.day; render(); },
    week: el => { day = C.dayKey(C.addDays(new Date(day + 'T12:00'), Number(el.dataset.d))); render(); },
    'new-task': () => editTask(null),
    'new-goal': () => editGoal(null), 'edit-goal': el => editGoal(el.dataset.id),
    'new-note': () => editNote(null), 'edit-note': el => editNote(el.dataset.id),
    'goal-month': el => { goalOffset += Number(el.dataset.d); render(); },
    'carry-goals': () => change('Перенесено на этот месяц', () => { data.tasks.forEach(t => { if (t.kind === 'goal' && !t.done && t.month < goalMonth() && !readOnly(t)) t.month = goalMonth(); }); }),
    who: el => { who = el.dataset.who; render(); },
    register: () => auth(true),
    'push-on': enablePush,
    'push-off': async () => { try { await disablePush(); render(); toast('Выключено'); } catch (e) { toast('Нет связи, попробуй ещё раз'); } },
    'pad-field': el => { pad.field = el.dataset.k; drawPad(); },
    key: el => {
      const k = el.dataset.key, old = pad[pad.field];
      const next = k === '⌫' ? old.slice(0, -1) : old + k;
      if (k === '⌫' || /^\d{0,6}(,\d{0,2})?$/.test(next)) pad[pad.field] = next;
      drawPad();
    },
    copy: () => navigator.clipboard.writeText(data.me.code).then(() => toast('Код скопирован'), () => toast('Выдели код пальцем и скопируй')),
    'add-friend': async () => {
      const code = $('#friend-code').value.trim();
      if (!code) return fail('Впиши код друга');
      try { const name = await S.addFriend(code); $('#friend-code').value = ''; await syncNow(); render(); toast('Теперь вы в связке: ' + (name || 'друг')); }
      catch (e) { fail(e.message); }
    },
    'del-friend': async el => {
      try { await S.removeFriend(el.dataset.id); who = 'me'; await syncNow(); toast('Друг отключён'); }
      catch (e) { fail(e.message); }
    },
    logout: async () => {
      if (!await syncNow()) return fail('Сначала нужна связь, иначе несохранённое пропадёт');
      try { await disablePush(); } catch (e) { return fail('Нет связи, попробуй ещё раз'); }
      S.signOut();
      data = blank(); who = 'me';
      localStorage.removeItem(KEY);
      closeSheet(); render(); toast('Вышел. Данные остались в аккаунте');
    },
    'move-all': () => change('Перенесено на сегодня', () => { openTasks().forEach(t => { if (!readOnly(t) && t.date && t.date < today()) t.date = today(); }); }),
    habit: el => { const h = data.habits.find(x => x.id === el.dataset.id); change('', () => { h.last = h.last === today() ? '' : today(); }); },
    pay: el => change('Оплата записана в расходы', () => {
      const b = data.bills.find(x => x.id === el.dataset.id);
      b.paid = (b.paid || []).concat(el.dataset.key);
      data.tx.push({ id: id(), type: 'expense', amount: b.amount, title: b.name, category: C.guessCategory(b.name), date: today(), created: Date.now(), billId: b.id, billKey: el.dataset.key });
    }),
    'edit-task': el => editTask(el.dataset.id), 'edit-tx': el => editTx(el.dataset.id),
    'edit-bill': el => editBill(el.dataset.id), 'edit-shift': el => editShift(el.dataset.id),
    month: el => { moneyOffset = Math.min(0, moneyOffset + Number(el.dataset.d)); render(); },
    period: el => { period = el.dataset.p; periodOffset = 0; render(); },
    shiftp: el => { periodOffset = Math.min(0, periodOffset + Number(el.dataset.d)); render(); },
    checkin: () => change('Смена начата', () => { data.active = { start: Date.now() }; }),
    checkout: () => {
      const row = { id: id(), start: data.active.start, end: Math.max(Date.now(), data.active.start), base: null, tip: 0 };
      const before = JSON.stringify(data);
      change('', () => { data.shifts.push(row); data.active = null; });
      payPad(row.id);
      // Случайный Check out должен отменяться: таймер продолжится.
      toast('Смена завершена', () => { data = JSON.parse(before); save(); render(); });
    },
    discard: () => change('Смена отменена', () => { data.active = null; })
  };

  document.addEventListener('click', e => {
    if (e.target.id === 'sheet') return closeSheet();
    const el = e.target.closest('[data-a]');
    if (el && !el.disabled) actions[el.dataset.a](el);
  });
  document.addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.id === 'bar') return addQuick();
    if (submitSheet && submitSheet(Object.fromEntries(new FormData(e.target))) !== false) closeSheet();
  });
  document.addEventListener('change', e => { if (e.target.id === 'restore' && e.target.files[0]) restore(e.target.files[0]); });
  input.addEventListener('input', updatePreview);
  modes.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { setMode(b.dataset.mode); input.focus(); } });

  let shownDay = today();
  function tick() {
    if (today() !== shownDay) { if (day === shownDay) day = today(); shownDay = today(); render(); }
    document.querySelectorAll('[data-timer]').forEach(el => {
      el.textContent = clock(data.active ? Date.now() - data.active.start : 0);
    });
  }

  setMode('task');
  render();
  syncNow();
  setInterval(() => { if (!document.hidden) syncNow(); }, 20000);
  window.addEventListener('online', syncNow);
  if (loadFailed) toast('Не удалось прочитать данные. Восстанови копию в настройках.');
  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); syncNow(); } });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').then(refreshPush).catch(() => {});
})();
