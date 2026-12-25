/* Чистая логика без DOM: разбор быстрого ввода, расчёты Wolt и денег.
   Работает и в браузере, и в Node (для тестов). */
(function (root) {
  'use strict';

  const pad = n => String(n).padStart(2, '0');
  const dayKey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const monthKey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1);
  const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();
  const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;

  /* ---------- Быстрый ввод ---------- */

  const CATEGORIES = [
    ['Еда', /ед[аыу]|кофе|обед|ужин|завтрак|продукт|netto|rema|lidl|f[øo]tex|пицц|бургер|кебаб|снюс|сигарет/i],
    ['Транспорт', /бензин|топлив|такси|метро|автобус|поезд|билет|вел(ик|о)|самокат|парков|rejsekort/i],
    ['Дом', /аренд|квартир|свет|электрич|вода|мебел|husleje/i],
    ['Связь и подписки', /телефон|интернет|связь|подписк|spotify|netflix|icloud|youtube/i],
    ['Здоровье', /аптек|лекарств|таблетк|врач|стоматолог|спортзал|качалк/i],
    ['Развлечения', /бар|пиво|кино|игр[аыу]|клуб|steam|вечеринк/i]
  ];
  const guessCategory = text => {
    const hit = CATEGORIES.find(c => c[1].test(text));
    return hit ? hit[0] : 'Другое';
  };

  const NUM = '(\\d{1,3}(?:[ \\u00a0]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)';
  const CUR = '(?:\\s*(?:dkk|kr|крон[аы]?|кр)\\.?)?';
  const toNum = s => Number(s.replace(/[ \u00a0]/g, '').replace(',', '.'));
  const WEEKDAYS = [['воскресенье', 'вс'], ['понедельник', 'пн'], ['вторник', 'вт'], ['среду', 'среда', 'ср'],
    ['четверг', 'чт'], ['пятницу', 'пятница', 'пт'], ['субботу', 'суббота', 'сб']];
  const word = w => new RegExp('(^|\\s)(?:' + w + ')(?=\\s|$)', 'i');
  const cut = (text, re) => text.replace(re, ' ').replace(/\s+/g, ' ').trim();

  function parseTask(text, now) {
    let title = text, date = dayKey(now), time = '';
    const rel = [['послезавтра', 2], ['завтра', 1], ['сегодня', 0]];
    let found = false;
    for (const [w, n] of rel) {
      const re = word(w);
      if (re.test(title)) { date = dayKey(addDays(now, n)); title = cut(title, re); found = true; break; }
    }
    if (!found) {
      for (let i = 0; i < 7; i++) {
        const re = word('(?:(?:в|во)\\s+)?(?:' + WEEKDAYS[i].join('|') + ')');
        if (re.test(title)) {
          const diff = (i - now.getDay() + 7) % 7 || 7;
          date = dayKey(addDays(now, diff)); title = cut(title, re); found = true; break;
        }
      }
    }
    if (!found && word('потом').test(title)) { date = null; title = cut(title, word('потом')); }
    const t = /(^|\s)(?:(?:в|к)\s+)?([01]?\d|2[0-3]):([0-5]\d)(?=\s|$)/i.exec(title) ||
      /(^|\s)(?:в|к)\s+([01]?\d|2[0-3])()(?=\s|$)/i.exec(title);
    if (t) { time = pad(Number(t[2])) + ':' + (t[3] || '00'); title = cut(title, t[0].trim()); }
    return { kind: 'task', title: title || text, date: date, time: time };
  }

  function parseMoney(text, now, type) {
    let rest = text, date = dayKey(now);
    if (word('вчера').test(rest)) { date = dayKey(addDays(now, -1)); rest = cut(rest, word('вчера')); }
    if (word('сегодня').test(rest)) rest = cut(rest, word('сегодня'));
    rest = rest.replace(/^\+\s*/, '');
    const tail = new RegExp('(?:^|\\s)\\+?\\s*' + NUM + CUR + '$', 'i').exec(rest);
    const head = new RegExp('^' + NUM + CUR + '(?=\\s|$)', 'i').exec(rest);
    const m = tail || head;
    if (!m) return null;
    const amount = toNum(m[1]);
    if (!(amount > 0)) return null;
    const label = (tail ? rest.slice(0, m.index) : rest.slice(m[0].length)).replace(/\+\s*$/, '').trim();
    const income = type === 'income';
    return { kind: type, amount: round2(amount), title: label || (income ? 'Доход' : 'Расход'), date: date,
      category: income ? 'Доход' : guessCategory(label) };
  }

  // forced: 'task' | 'expense' | 'income' — если пользователь переключил тип вручную.
  function parseQuick(raw, now, forced) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const habit = /^(?:каждый день|ежедневно)\s+(.+)$/i.exec(text);
    if (habit && !forced) return { kind: 'habit', title: habit[1] };
    if (forced === 'task') return parseTask(text, now);
    if (forced) return parseMoney(text, now, forced) || parseTask(text, now);

    const plus = /(^|\s)\+\s*\d/.test(text);
    if (plus) return parseMoney(text, now, 'income') || parseTask(text, now);
    if (word('зарплата|зп|аванс|su').test(text)) return parseMoney(text, now, 'income') || parseTask(text, now);

    const hasCurrency = /\d\s*(dkk|kr|крон|кр)(?![а-яa-z])/i.test(text);
    const looksTask =
      /(^|\s)(послезавтра|завтра|потом)(\s|$)/i.test(text) ||
      /\d:\d\d/.test(text) ||
      /(^|\s)(в|к|на)\s+\d{1,2}$/i.test(text) ||
      /^\d+\s*(час|мин|раз|шт|дн|недел)/i.test(text) ||
      /^(купить|позвонить|написать|сделать|сходить|отправить|забрать|оплатить|записаться|помыть|убрать)(\s|$)/i.test(text);
    if (looksTask && !hasCurrency) return parseTask(text, now);
    return parseMoney(text, now, 'expense') || parseTask(text, now);
  }

  /* ---------- Wolt (формулы из WoltPartner-Helper) ---------- */

  const DEFAULT_TAX = { amPercent: 8, aSkatPercent: 38, fradragMonthly: 7000, fradragUsedOther: 0 };
  const hasAmount = s => typeof s.base === 'number' && Number.isFinite(s.base);
  const shiftGross = s => hasAmount(s) ? s.base + (s.tip || 0) : 0;

  function monthTax(shifts, year, month, tax) {
    let sum = 0;
    for (const s of shifts) {
      const d = new Date(s.start);
      if (d.getFullYear() === year && d.getMonth() === month) sum += shiftGross(s);
    }
    const gross = round2(sum);
    const am = round2(gross * tax.amPercent / 100);
    const fradrag = Math.max(0, tax.fradragMonthly - tax.fradragUsedOther);
    const aSkat = round2(Math.max(0, gross - am - fradrag) * tax.aSkatPercent / 100);
    const net = round2(gross - am - aSkat);
    return { gross: gross, am: am, aSkat: aSkat, net: net, factor: gross > 0 ? net / gross : 0,
      fradrag: fradrag, fradragLeft: Math.max(0, fradrag - Math.max(0, gross - am)) };
  }

  // Статистика за [from, to): чистыми = брутто × доля «чистыми» того месяца, где началась смена.
  function periodStats(shifts, from, to, tax) {
    let ms = 0, paidMs = 0, gross = 0, net = 0, tips = 0, pending = 0, count = 0;
    const cache = {};
    for (const s of shifts) {
      if (s.start < from.getTime() || s.start >= to.getTime()) continue;
      const dur = Math.max(0, s.end - s.start);
      ms += dur; count++;
      if (!hasAmount(s)) { pending++; continue; }
      const d = new Date(s.start), k = monthKey(d);
      cache[k] = cache[k] || monthTax(shifts, d.getFullYear(), d.getMonth(), tax);
      paidMs += dur; gross += shiftGross(s); tips += s.tip || 0;
      net += shiftGross(s) * cache[k].factor;
    }
    const hours = paidMs / 3600000;
    return { ms: ms, count: count, pending: pending, gross: round2(gross), net: round2(net), tips: round2(tips),
      grossPerHour: paidMs >= 60000 ? gross / hours : null, netPerHour: paidMs >= 60000 ? net / hours : null };
  }

  /* ---------- Деньги ---------- */

  const billDate = (bill, y, m) => new Date(y, m, Math.min(bill.day, daysInMonth(y, m)));

  // Неоплаченные платежи: этого месяца и (в конце месяца) ближайшие из следующего.
  function dueBills(bills, now, horizonDays) {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const out = [];
    for (const b of bills) {
      for (let i = 0; i < 2; i++) {
        const first = new Date(today.getFullYear(), today.getMonth() + i, 1);
        const date = billDate(b, first.getFullYear(), first.getMonth());
        const key = monthKey(date);
        if ((b.paid || []).includes(key)) continue;
        const inDays = Math.round((date - today) / 86400000);
        if (inDays <= horizonDays) out.push({ bill: b, key: key, inDays: inDays });
      }
    }
    return out;
  }

  function monthMoney(data, year, month) {
    const mk = year + '-' + pad(month + 1);
    let income = 0, expense = 0;
    const byCategory = {};
    for (const t of data.tx) {
      if (!t.date.startsWith(mk)) continue;
      if (t.type === 'income') income += t.amount;
      else { expense += t.amount; byCategory[t.category] = round2((byCategory[t.category] || 0) + t.amount); }
    }
    const wolt = monthTax(data.shifts, year, month, data.settings).net;
    return { wolt: wolt, income: round2(income + wolt), expense: round2(expense),
      left: round2(income + wolt - expense), byCategory: byCategory };
  }

  // Сколько можно потратить сегодня: остаток месяца минус платежи и копилка, поровну на оставшиеся дни.
  function safeToSpend(data, now) {
    const y = now.getFullYear(), m = now.getMonth(), today = dayKey(now);
    const mm = monthMoney(data, y, m);
    if (mm.income <= 0) return null;
    const unpaid = data.bills.reduce((a, b) => a + ((b.paid || []).includes(monthKey(now)) ? 0 : b.amount), 0);
    const spentToday = data.tx.filter(t => t.date === today && t.type === 'expense' && !t.billId)
      .reduce((a, t) => a + t.amount, 0);
    const free = mm.left + spentToday - unpaid - (data.settings.saveMonthly || 0);
    const daysLeft = daysInMonth(y, m) - now.getDate() + 1;
    return { today: round2(free / daysLeft - spentToday), perDay: round2(free / daysLeft), daysLeft: daysLeft };
  }

  // Следующая дата повтора — всегда в будущем, чтобы не копить пропущенные.
  function nextDate(key, repeat, today) {
    const [y, m, d] = key.split('-').map(Number);
    let next, i = 0;
    do {
      i++;
      next = dayKey(repeat === 'month'
        ? new Date(y, m - 1 + i, Math.min(d, daysInMonth(y, m - 1 + i)))
        : new Date(y, m - 1, d + i * (repeat === 'week' ? 7 : 1)));
    } while (next <= today);
    return next;
  }

  const api = { nextDate, pad, dayKey, addDays, monthKey, daysInMonth, round2, parseQuick, guessCategory,
    DEFAULT_TAX, hasAmount, shiftGross, monthTax, periodStats, billDate, dueBills, monthMoney, safeToSpend };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(this);
