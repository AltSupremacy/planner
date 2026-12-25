/* Аккаунт и синхронизация с Supabase. Без сторонних библиотек.
   Приложение всегда работает с локальными данными; здесь на сервер уходит только изменённое. */
(function (root) {
  'use strict';
  const URL_BASE = 'https://zbfjrfrmsfdiwopmzafu.supabase.co';
  const KEY = 'sb_publishable_f2pkGbikjBcKCAu2Ic-Kig_-meIRO1z'; // публичный: доступ ограничивают правила в базе

  function create(store, fetchFn) {
    const read = k => { try { return JSON.parse(store.getItem(k)); } catch (e) { return null; } };
    const write = (k, v) => v === null ? store.removeItem(k) : store.setItem(k, JSON.stringify(v));
    const session = () => read('planner_session');

    async function call(path, { method = 'GET', body, token, prefer } = {}) {
      const headers = path.startsWith('/functions/') ? {} : { apikey: KEY, 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      if (prefer) headers.Prefer = prefer;
      const res = await fetchFn(URL_BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
      const text = await res.text();
      const json = text ? JSON.parse(text) : null;
      if (!res.ok) {
        const err = new Error((json && (json.msg || json.message || json.error_description)) || 'Ошибка ' + res.status);
        err.status = res.status;
        throw err;
      }
      return json;
    }

    const keep = r => write('planner_session', { access: r.access_token, refresh: r.refresh_token,
      until: Date.now() + (r.expires_in - 60) * 1000, user: { id: r.user.id, email: r.user.email } });

    async function token() {
      let s = session();
      if (!s) throw new Error('Нужно войти');
      if (Date.now() > s.until) {
        keep(await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: s.refresh } }));
        s = session();
      }
      return s.access;
    }
    const rest = async (path, opts = {}) => call('/rest/v1/' + path, Object.assign({ token: await token() }, opts));

    async function signIn(email, password) {
      keep(await call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } }));
    }
    // Возвращает false, если сначала нужно подтвердить почту.
    async function signUp(email, password, name) {
      const r = await call('/auth/v1/signup', { method: 'POST', body: { email, password, data: { name } } });
      if (!r.access_token) return false;
      keep(r);
      return true;
    }
    const reset = () => write('planner_synced', null);
    const signOut = () => { write('planner_session', null); reset(); };

    const taskRow = t => { const body = Object.assign({}, t); delete body.owner; delete body.shared; return { id: t.id, shared: !!t.shared, body }; };
    const shiftRow = s => ({ id: s.id, body: s });
    const TAX = ['amPercent', 'aSkatPercent', 'fradragMonthly', 'fradragUsedOther'];
    const privateBody = d => ({ tx: d.tx, bills: d.bills, habits: d.habits, settings: d.settings });
    const union = (server, local) => server.concat(local.filter(x => !server.some(y => y.id === x.id)));

    async function pushRows(table, items, toRow, known) {
      const here = new Set();
      for (const item of items) {
        here.add(item.id);
        const row = toRow(item), json = JSON.stringify(row);
        if (known[item.id] === json) continue;
        // Чужую общую запись только обновляем: вставить её заново от своего имени нельзя.
        if (item.owner) await rest(`${table}?id=eq.${encodeURIComponent(item.id)}`, { method: 'PATCH', body: row });
        else await rest(table, { method: 'POST', body: row, prefer: 'resolution=merge-duplicates' });
        known[item.id] = json;
      }
      for (const id of Object.keys(known)) {
        if (here.has(id)) continue;
        await rest(`${table}?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
        delete known[id];
      }
    }

    // data — копия локальных данных. Сначала отправляет свои изменения, потом возвращает свежие.
    async function sync(data) {
      await token();
      const me = session().user.id;
      let known = read('planner_synced');
      if (!known || known.user !== me) {
        // Первый вход на этом устройстве: расходы и платежи объединяем с уже лежащими на сервере.
        const [remote] = await rest('private?select=body');
        if (remote) {
          const b = remote.body;
          for (const k of ['tx', 'bills', 'habits']) data[k] = union(b[k] || [], data[k]);
          data.settings = Object.assign({}, data.settings, b.settings);
        }
        known = { user: me, tasks: {}, shifts: {}, private: '' };
      }
      try {
        await pushRows('tasks', data.tasks, taskRow, known.tasks);
        await pushRows('shifts', data.shifts, shiftRow, known.shifts);
        const priv = JSON.stringify(privateBody(data));
        if (known.private !== priv) {
          await rest('private?on_conflict=owner', { method: 'POST', body: { owner: me, body: privateBody(data) }, prefer: 'resolution=merge-duplicates' });
          const tax = {};
          TAX.forEach(k => tax[k] = data.settings[k]);
          await rest('profiles?id=eq.' + me, { method: 'PATCH', body: { tax } });
          known.private = priv;
        }
      } finally { write('planner_synced', known); }

      const [tasks, shifts, profiles, friends, priv] = await Promise.all([
        rest('tasks?select=*'), rest('shifts?select=*'), rest('profiles?select=*'), rest('friends?select=b'), rest('private?select=body')]);
      const out = Object.assign({}, data);
      out.tasks = tasks.map(r => Object.assign({}, r.body, { id: r.id, shared: r.shared }, r.owner === me ? {} : { owner: r.owner }));
      out.shifts = shifts.filter(r => r.owner === me).map(r => r.body);
      out.friendShifts = shifts.filter(r => r.owner !== me).map(r => Object.assign({}, r.body, { owner: r.owner }));
      out.friends = profiles.filter(p => friends.some(f => f.b === p.id)).map(p => ({ id: p.id, name: p.name || 'Друг', tax: p.tax }));
      const mine = profiles.find(p => p.id === me);
      out.me = mine ? { name: mine.name, code: mine.code } : null;
      if (priv[0]) Object.assign(out, priv[0].body);
      const next = { user: me, tasks: {}, shifts: {}, private: JSON.stringify(privateBody(out)) };
      out.tasks.forEach(t => next.tasks[t.id] = JSON.stringify(taskRow(t)));
      out.shifts.forEach(s => next.shifts[s.id] = JSON.stringify(shiftRow(s)));
      // Снимок сохраняет вызывающий — только если данные действительно применены.
      return { data: out, commit: () => write('planner_synced', next) };
    }

    // Уведомления: открытый ключ отдаёт серверная функция, подписка телефона хранится в базе.
    const pushKey = async () => (await call('/functions/v1/remind')).key;
    const savePush = async (sub, tz) => rest('push_subs', { method: 'POST', body: { endpoint: sub.endpoint, owner: session().user.id, sub, tz }, prefer: 'resolution=merge-duplicates' });
    const dropPush = endpoint => rest('push_subs?endpoint=eq.' + encodeURIComponent(endpoint), { method: 'DELETE' });

    return { pushKey, savePush, dropPush, session, signIn, signUp, signOut, reset, sync,
      addFriend: code => rest('rpc/add_friend', { method: 'POST', body: { friend_code: code } }),
      removeFriend: id => rest('rpc/remove_friend', { method: 'POST', body: { other: id } }) };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { create };
  else root.Sync = create(root.localStorage, root.fetch.bind(root));
})(this);
