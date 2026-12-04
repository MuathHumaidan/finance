/* =====================================================================
   المدير المالي — التحليل (1.5.0)
   كل رقم هنا محسوب وقت العرض من العمليات والأغراض، وكل رقم يرجع معه العناصر اللي كوّنته (ما فيه رقم بدون مصدر).
   الأقسام:
     1. الدورات المكتملة ومعدل الإنفاق المتغير
     2. الالتزامات المتكررة (الاكتشاف والتأكيد) والقادم منها
     3. توقع نهاية الدورة
     4. الأموال المحجوزة
     5. السيولة القابلة للصرف
     6. الضروري والكمالي
     7. فرص التوفير
     8. المنتجات
     9. المدن
    10. المقارنات
    11. العرض السنوي
    12. مركز التنبيهات
   ===================================================================== */
(function (root) {
'use strict';
const E = root.Engine || (typeof require === 'function' ? require('./engine.js') : null);
const { round2, addDays, daysBetween, todayISO, uid, txDate, isExcluded, spendParts, spendAnchor, effective, catChain, CHAIN, isKnownCommitment,
  listCycles, currentCycle, dataRange, inSpendPeriod, computePeriod, pad2, daysInMonth, isoDate, latestSnapshot, snapKey, cashBalance,
  itemNet, canHaveItems, cityOf, weekOf, itemCatPair, unitemizedParts } = E;
const has = (v) => v !== null && v !== undefined && v !== '';
const sum = (a, f) => round2(a.reduce((s, x) => s + (f ? f(x) : x), 0));
function median(a) {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y), m = Math.floor(s.length / 2);
  return s.length % 2 ? round2(s[m]) : round2((s[m - 1] + s[m]) / 2);
}
const minD = (a, b) => (a < b ? a : b);

/* ---------- 1. الدورات المكتملة ومعدل الإنفاق المتغير ----------
   الدورة المكتملة: انتهت قبل اليوم، وبياناتك تغطيها من أولها (أول عملية عندك قبلها أو في يومها).
   الإنفاق المتغير = الإنفاق الحقيقي (قواعد 1.4.1: السحب والخارج غير المعروف صرف) ناقص: الالتزامات المتكررة المعروفة،
   واستثناءاتك (تصنيف/تاجر/مستفيد/عملية). التحويل الداخلي وسداد البطاقة والعمليات بأثر صفر ما تدخل أصلًا. */
function completeCycles(store, today, n) {
  today = today || todayISO();
  const range = dataRange(store); if (!range) return [];
  return listCycles(store, today).filter(c => c.end < today && c.start >= range.min).slice(0, n || 12);
}
function rateExcludedTx(store, tx) {
  const a = spendAnchor(store, tx), ex = store.settings.rateExclusions || [];
  return ex.some(e => (e.type === 'transaction' && (e.id === tx.id || e.id === a.id)) || (e.type === 'merchant' && a.merchantId && e.id === a.merchantId) || (e.type === 'beneficiary' && a.beneficiaryId && e.id === a.beneficiaryId));
}
function variableParts(store, tx) {
  const parts = spendParts(store, tx); if (!parts.length) return parts;
  const a = spendAnchor(store, tx);
  if (isKnownCommitment(store, a) || rateExcludedTx(store, tx)) return [];
  const cats = new Set((store.settings.rateExclusions || []).filter(e => e.type === 'category').map(e => e.id));
  return cats.size ? parts.filter(p => !cats.has(p.cat)) : parts;
}
const allParts = (store, tx) => spendParts(store, tx);
// مجموع الأجزاء في مدى (بتاريخ الإنفاق: الاسترداد المربوط على تاريخ شرائه)
function spendBetween(store, range, pick) {
  let s = 0; const ids = [], byCat = new Map();
  if (!range || range.start > range.end) return { amount: 0, txIds: ids, byCat };
  store.all('transactions').forEach(t => {
    if (!inSpendPeriod(store, t, range)) return;
    const ps = pick(store, t); if (!ps.length) return;
    let v = 0; ps.forEach(p => { v += p.amt; byCat.set(p.cat, round2((byCat.get(p.cat) || 0) + p.amt)); });
    if (Math.abs(v) > 0.004) { s += v; ids.push(t.id); }
  });
  return { amount: round2(s), txIds: ids, byCat };
}
function addRateExclusion(store, e) {
  const s = store.settings, list = (s.rateExclusions || []).slice();
  if (!['category', 'merchant', 'beneficiary', 'transaction'].includes(e.type) || !e.id) return null;
  if (!list.some(x => x.type === e.type && x.id === e.id)) list.push({ type: e.type, id: e.id, at: new Date().toISOString() });
  s.rateExclusions = list; store.put('settings', s); store.touch(); return list;
}
function removeRateExclusion(store, type, id) {
  const s = store.settings; s.rateExclusions = (s.rateExclusions || []).filter(x => !(x.type === type && x.id === id)); store.put('settings', s); store.touch(); return s.rateExclusions;
}
function isRateExcluded(store, type, id) { return (store.settings.rateExclusions || []).some(x => x.type === type && x.id === id); }
// المعدلات الثلاثة للدورة الحالية
function cycleRates(store, today) {
  today = today || todayISO();
  const cyc = currentCycle(store, today); if (!cyc) return null;
  const elapsed = daysBetween(cyc.start, today) + 1, totalDays = daysBetween(cyc.start, cyc.end) + 1, remaining = Math.max(0, daysBetween(today, cyc.end));
  const toDate = { start: cyc.start, end: today };
  const variable = spendBetween(store, toDate, variableParts), all = spendBetween(store, toDate, allParts);
  let last7 = null;
  if (elapsed >= 7) { const r7 = { start: addDays(today, -6), end: today }, v7 = spendBetween(store, r7, variableParts); last7 = { range: r7, amount: v7.amount, rate: round2(v7.amount / 7), txIds: v7.txIds }; }
  return { cycle: cyc, today, elapsed, totalDays, remaining, toDate, variable, all, cycleRate: round2(variable.amount / elapsed), last7, elapsedRate: round2(all.amount / elapsed) };
}
function historyRates(store, today, n) {
  return completeCycles(store, today, n || 3).map(c => { const days = daysBetween(c.start, c.end) + 1, v = spendBetween(store, c, variableParts); return { cycle: c, days, amount: v.amount, rate: round2(v.amount / days), txIds: v.txIds }; });
}
/* معدل التوقع: ما يستخدم أيام الدورة السابقة أبدًا.
   7 أيام أو أكثر من الدورة: معدل الدورة الحالية. أقل: وسيط معدلات آخر 3 دورات مكتملة. ما فيه 3 دورات: بيانات الدورة الحالية بثقة منخفضة. */
function forecastRate(store, today) {
  const cr = cycleRates(store, today); if (!cr) return null;
  if (cr.elapsed >= 7) return { rate: cr.cycleRate, source: 'current', confidence: 'normal', rates: cr, history: [] };
  const h = historyRates(store, today, 3);
  if (h.length >= 3) return { rate: median(h.map(x => x.rate)), source: 'history', confidence: 'normal', rates: cr, history: h };
  return { rate: cr.cycleRate, source: 'current_low', confidence: 'low', rates: cr, history: h };
}

/* ---------- 2. الالتزامات المتكررة ----------
   الاكتشاف الآلي يكتب «مقترح» فقط، وما يصير التزام مؤكد إلا بموافقتك. المرفوض ما يرجع يقترح.
   النمط: نفس التاجر أو المستفيد ونفس الحساب، فاصل منتظم، ومبلغ قريب (60%–140% من الوسيط). */
const CAD = { monthly: { min: 26, max: 35, n: 3, fresh: 45 }, weekly: { min: 6, max: 8, n: 4, fresh: 11 }, yearly: { min: 350, max: 380, n: 2, fresh: 400 } };
// anchorDay: يوم الشهر المعتاد (مثل 31)، عشان الموعد ما ينزاح بعد فبراير (28 ← 31 مو 28)
function addCadence(d, cadence, k, anchorDay) {
  k = k == null ? 1 : k;
  if (cadence === 'weekly') return addDays(d, 7 * k);
  const [y, m, d0] = d.split('-').map(Number), dd = anchorDay || d0;
  if (cadence === 'yearly') { const yy = y + k; return isoDate(yy, m, Math.min(dd, daysInMonth(yy, m))); }
  let mm = m + k, yy = y; while (mm > 12) { mm -= 12; yy++; } while (mm < 1) { mm += 12; yy--; }
  return isoDate(yy, mm, Math.min(dd, daysInMonth(yy, mm)));
}
const recKey = (r) => r.subjectType + ':' + r.subjectId + ':' + (r.accountId || '');
function recurringCandidates(store) {
  const groups = new Map();
  store.all('transactions').forEach(t => {
    if (t.direction !== 'out' || !['Payment', 'PersonTransfer'].includes(t.transactionType) || isExcluded(store, t)) return;
    const st = t.merchantId ? 'merchant' : t.beneficiaryId ? 'beneficiary' : null; if (!st) return;
    if (st === 'beneficiary') { const b = store.get('beneficiaries', t.beneficiaryId); if (b && b.isMyAccount) return; }
    const k = st + ':' + (t.merchantId || t.beneficiaryId) + ':' + (t.accountId || '');
    if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t);
  });
  groups.forEach(l => l.sort((a, b) => (txDate(a) + (a.time || '')).localeCompare(txDate(b) + (b.time || ''))));
  return groups;
}
function detectPattern(list, today) {
  for (const cad of ['monthly', 'weekly', 'yearly']) {
    const c = CAD[cad]; if (list.length < c.n) continue;
    const tail = list.slice(-6); const ev = [tail[tail.length - 1]];
    for (let i = tail.length - 2; i >= 0; i--) { const d = daysBetween(txDate(tail[i]), txDate(ev[0])); if (d >= c.min && d <= c.max) ev.unshift(tail[i]); else break; }
    if (ev.length < c.n) continue;
    const amts = ev.map(t => t.principalAmount), med = median(amts);
    if (!(med > 0) || amts.some(a => a < med * 0.6 || a > med * 1.4)) continue;
    const last = ev[ev.length - 1]; if (daysBetween(txDate(last), today) > c.fresh) continue;
    const anchorDay = cad === 'weekly' ? null : median(ev.slice(-3).map(t => Number(txDate(t).slice(8, 10))));
    return { cadence: cad, ev, expectedAmount: median(amts.slice(-3)), amountMin: round2(Math.min.apply(null, amts)), amountMax: round2(Math.max.apply(null, amts)), lastDate: txDate(last), anchorDay: anchorDay ? Math.round(anchorDay) : null };
  }
  return null;
}
function detectRecurring(store, today) {
  today = today || todayISO();
  const groups = recurringCandidates(store), existing = new Map(store.all('recurring').map(r => [recKey(r), r]));
  let created = 0, updated = 0; const now = new Date().toISOString();
  groups.forEach((list, k) => {
    const f = detectPattern(list, today), r = existing.get(k);
    if (r && r.status === 'dismissed') return; // رفضته: ما يرجع يقترح
    if (f) {
      const fields = { cadence: f.cadence, expectedAmount: f.expectedAmount, amountMin: f.amountMin, amountMax: f.amountMax, lastDate: f.lastDate, anchorDay: f.anchorDay, nextDate: addCadence(f.lastDate, f.cadence, 1, f.anchorDay), evidenceTxIds: f.ev.map(t => t.id) };
      if (!r) {
        const [st, sid, acc] = k.split(':'), last = f.ev[f.ev.length - 1];
        store.put('recurring', Object.assign({ id: 'rc-' + uid().replace(/[^a-z0-9]/gi, '').slice(0, 10), subjectType: st, subjectId: sid, accountId: acc || null, status: 'suggested',
          isCommitment: effective(store, Object.assign({}, last, { isCommitment: null }), 'commit') === true, reserve: false, createdAt: now, detectedAt: now }, fields));
        created++;
      } else {
        // المؤكد: التكرار والمبلغ المعتاد اللي عدلته بنفسك يبقى، بس آخر عملية والدليل يتحدثون
        const keep = r.status === 'confirmed' && r.userEdited ? { cadence: r.cadence, expectedAmount: r.expectedAmount } : {};
        const next = Object.assign({}, fields, keep, { nextDate: addCadence(f.lastDate, keep.cadence || f.cadence, 1, f.anchorDay) });
        if (JSON.stringify(Object.keys(next).map(x => r[x])) !== JSON.stringify(Object.keys(next).map(x => next[x]))) { Object.assign(r, next, { updatedAt: now }); store.put('recurring', r); updated++; }
      }
      return;
    }
    // المؤكد اللي ما انطبق عليه النمط هالمرة (مثلًا تغيّر المبلغ): آخر عملية قريبة المبلغ تحدّث موعده
    if (r && r.status === 'confirmed') {
      const lo = Number(r.amountMin || r.expectedAmount) * 0.7, hi = Number(r.amountMax || r.expectedAmount) * 1.3;
      const last = list.filter(t => txDate(t) > (r.lastDate || '') && t.principalAmount >= lo && t.principalAmount <= hi).pop();
      if (last) { r.lastDate = txDate(last); r.nextDate = addCadence(r.lastDate, r.cadence, 1, r.anchorDay); r.evidenceTxIds = (r.evidenceTxIds || []).concat(last.id).slice(-6); r.updatedAt = now; store.put('recurring', r); updated++; }
    }
  });
  const plans = syncCommitPlans(store); // 1.7.1: خطة كل جهة التزام دائم جديدة (تنتظر جوابك، أو معتمدة إذا آخر 3 دفعات متساوية)
  if (created || updated || plans) store.touch();
  return { created, updated, plans };
}
function subjectName(store, r) {
  const o = r.subjectType === 'merchant' ? store.get('merchants', r.subjectId) : store.get('beneficiaries', r.subjectId);
  return o ? String((r.subjectType === 'merchant' && o.userName) || o.name) : '—'; // 1.6.0: اسم المحل اللي سميته
}
function recurringOfTx(store, tx) {
  const st = tx.merchantId ? 'merchant' : tx.beneficiaryId ? 'beneficiary' : null; if (!st) return null;
  const k = st + ':' + (tx.merchantId || tx.beneficiaryId) + ':' + (tx.accountId || '');
  return store.all('recurring').find(r => recKey(r) === k) || null;
}
function confirmRecurring(store, id, opts) {
  const r = store.get('recurring', id); if (!r) return null; opts = opts || {};
  r.status = 'confirmed'; r.confirmedAt = new Date().toISOString();
  // 1.7.0: «التزام دائم» ينحفظ على الجهة نفسها (التاجر أو المستفيد)، فيشمل كل عملياتها حتى لو تغيّر المبلغ.
  // «نعم» = التزام دائم. «لا» تنحفظ بس إذا قلتها صراحة (مربع «التزام دائم» في نافذة المتكرر)، و«متكرر بس» ما يغيّر شي
  if (opts.isCommitment === true || (opts.isCommitment === false && opts.explicit)) {
    r.isCommitment = !!opts.isCommitment;
    const o = r.subjectType === 'merchant' ? store.get('merchants', r.subjectId) : store.get('beneficiaries', r.subjectId);
    if (o && o.isCommitment !== r.isCommitment) { o.isCommitment = r.isCommitment; store.put(r.subjectType === 'merchant' ? 'merchants' : 'beneficiaries', o); }
  }
  if (opts.reserve !== undefined) r.reserve = !!opts.reserve;
  if (opts.cadence && CAD[opts.cadence] && opts.cadence !== r.cadence) { r.cadence = opts.cadence; r.userEdited = true; }
  if (opts.expectedAmount != null && opts.expectedAmount > 0 && round2(opts.expectedAmount) !== r.expectedAmount) { r.expectedAmount = round2(opts.expectedAmount); r.userEdited = true; }
  if (r.lastDate) r.nextDate = addCadence(r.lastDate, r.cadence, 1, r.cadence === 'weekly' ? null : r.anchorDay);
  store.put('recurring', r); store.touch(); return r;
}
// آخر دفعة فعلية للمتكرر من العمليات الموجودة الحين (مو المحفوظ وقت الاكتشاف): عشان دفعة أدخلتها يدويًا أو حذفتها تنعكس فورًا
function recEvidence(store, r) {
  const groups = store.cached('recGroups', () => recurringCandidates(store)), list = groups.get(recKey(r)) || [];
  const lo = Number(r.amountMin || r.expectedAmount || 0) * 0.7, hi = Number(r.amountMax || r.expectedAmount || 0) * 1.3;
  // 1.7.1: دفعة عليها قرارك في الالتزام (استثناء، تعثر، مقدم) هي دفعة المتكرر حتى لو مبلغها بعيد عن المعتاد
  const plan = (store.settings.commitPlans || {})[r.subjectType + ':' + r.subjectId], marks = (plan && plan.marks) || {};
  return list.filter(t => (t.principalAmount >= lo - 0.004 && t.principalAmount <= hi + 0.004) || !!marks[t.id]);
}
function liveLastDate(store, r) { if (!store) return r.lastDate; const ev = recEvidence(store, r); return ev.length ? txDate(ev[ev.length - 1]) : r.lastDate; }
function dismissRecurring(store, id) { const r = store.get('recurring', id); if (!r) return null; r.status = 'dismissed'; r.dismissedAt = new Date().toISOString(); store.put('recurring', r); store.touch(); return r; }
function setRecurringReserve(store, id, on) { const r = store.get('recurring', id); if (!r) return null; r.reserve = !!on; store.put('recurring', r); store.touch(); return r; }
// الموعد المستحق القادم: أول تاريخ متوقع بعد آخر عملية ولسا ما انسدد (المتأخر لين 7 أيام يبقى مستحق)
function nextDue(r, today, store) {
  const last = liveLastDate(store, r); if (!last) return null;
  const ad = r.cadence === 'weekly' ? null : r.anchorDay;
  for (let k = 1; k < 800; k++) { const d = addCadence(last, r.cadence, k, ad); if (d >= addDays(today, -7)) return d; }
  return null;
}
// 1.7.0: المتكرر المؤكد «التزام دائم» إذا آخر دفعة منه التزام دائم (بنفس سلسلة الأولوية: العملية ← الجهة ← الفرعي ← التصنيف)
function recIsCommitment(store, r) {
  const ev = recEvidence(store, r), last = ev[ev.length - 1] || store.get('transactions', (r.evidenceTxIds || []).slice(-1)[0]);
  if (last) return isKnownCommitment(store, last);
  const o = r.subjectType === 'merchant' ? store.get('merchants', r.subjectId) : store.get('beneficiaries', r.subjectId);
  return o && typeof o.isCommitment === 'boolean' ? o.isCommitment : !!r.isCommitment;
}
// معلّم «التزام دائم» (حتى لو مبلغه ينتظر اعتمادك): لعلامة وخانة «التزام دائم» في صفحة المتكرر
function recIsFlagged(store, r) {
  const ev = recEvidence(store, r), last = ev[ev.length - 1] || store.get('transactions', (r.evidenceTxIds || []).slice(-1)[0]);
  if (last) return E.isCommitFlagged(store, last);
  const o = r.subjectType === 'merchant' ? store.get('merchants', r.subjectId) : store.get('beneficiaries', r.subjectId);
  return o && typeof o.isCommitment === 'boolean' ? o.isCommitment : !!r.isCommitment;
}
// 1.8.1: المتكرر المقترح لجهة «معروفة»: commitment = الجهة معلّمة التزام دائم أصلًا · recurring = لها متكرر مؤكد (من حساب ثاني). null = جديدة.
// المعروفة ما ينسأل عنها «تبدو متكررة — تضيفها التزام؟»: ينطلب اعتماد جدول الدفع بس
function recKnown(store, r) {
  if (!r) return null;
  if (recIsFlagged(store, r)) return 'commitment';
  return store.all('recurring').some(x => x.id !== r.id && x.status === 'confirmed' && x.subjectType === r.subjectType && x.subjectId === r.subjectId) ? 'recurring' : null;
}
// الالتزامات القادمة: المؤكدة والتزام دائم فقط (المقترح ما يدخل)، من «from» إلى «to». المتأخر لين 7 أيام ينحسب مرة وحدة
function upcomingCommitments(store, from, to, today) {
  today = today || todayISO(); const out = [];
  store.all('recurring').filter(r => r.status === 'confirmed' && r.lastDate && r.expectedAmount > 0 && recIsCommitment(store, r)).forEach(r => {
    let overdueTaken = false; const last = liveLastDate(store, r), ad = r.cadence === 'weekly' ? null : r.anchorDay;
    // 1.7.1: دورة دفعتها مقدم («دفعة مقدمة») تعتبر مدفوعة، فما تنذكر في القادمة
    const cm = commitmentOf(store, r.subjectType + ':' + r.subjectId, today), cov = cm ? cm.covered : null, C = cov && cov.size ? commitCycles(store, today) : null;
    for (let k = 1; k < 800; k++) {
      const d = addCadence(last, r.cadence, k, ad);
      if (d > to) break;
      if (C) { const ci = cycleIdx(C, d); if (ci >= 0 && cov.has(C.list[ci].start)) continue; }
      if (d < from) { if (!overdueTaken && d >= addDays(today, -7) && from <= today) { out.push({ recurringId: r.id, rec: r, name: subjectName(store, r), date: d, amount: r.expectedAmount, overdue: true }); overdueTaken = true; } continue; }
      out.push({ recurringId: r.id, rec: r, name: subjectName(store, r), date: d, amount: r.expectedAmount, overdue: false });
    }
  });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/* ---------- 2ب. الالتزامات الدائمة لكل جهة (1.7.1) ----------
   الجهة = التاجر أو المستفيد اللي عملياته معلّمة «التزام دائم». لكل جهة خطة في settings.commitPlans[key]:
   {v: 2, status: pending|approved, value: fixed|variable (القيمة), pay: monthly|variable (نظام الدفعات), amount (المبلغ المعتمد),
    auto, at, ackTxId, alert: {mode, value}|null (حد تنبيه خاص), marks: {txId: {kind: exception|arrears|advance, split: [{k, amount}]}},
    multi: {بداية الدورة: {kind: 'exception', n}}}.
   سؤال الاعتماد: أول ما تصير الجهة التزام يقترح آخر فاتورة وتجاوب: «نعم اعتمده» / «مبلغ ثاني» / «قيمته متغيرة».
     لين تجاوب (pending) ما تنحسب التزام، ومبالغها مع «غير محدد». آخر 3 دفعات متساوية بالضبط = يعتمد بدون سؤال.
   وش ينعرض: شهري + ثابت = المعتمد · شهري + متغير = متوسط آخر N دفعات · دفعات متغيرة + ثابت = المعتمد لكل دفعة ومتوسط الدورة
     بعد أول دورة كاملة · دفعات متغيرة + قيمة متغيرة = متوسط آخر N دورات كاملة (ما يطلع قبل اكتمال دورة).
   مبلغ الدفعة = اللي اندفع كامل (مع رسومه). الدورة = دورة الراتب (أو الشهر في وضع الشهر الميلادي).
   تنبيه «تغيّر السعر» (للقيمة الثابتة): آخر دفعة تختلف عن المعتمد بأكثر من الحد (نسبة أو ريال، عام أو خاص بالجهة).
   دفعتين أو أكثر في نفس الدورة (نظام شهري) = علامة تنبيه، وتختار: متغير / تعثر من شهر سابق / دفعة مقدمة / استثناء.
   التعثر والمقدم يقسمون الدفعة على دورات في «سجل الالتزام» بس: الصرف الفعلي يبقى بتاريخ الدفع. */
const COMMIT_RANGE = { pct: [0.5, 100], sar: [1, 100000], n: [1, 24] };
const ALERT_DEF = { pct: 5, sar: 10 };
const inRange = (v, r) => v !== null && isFinite(v) && v >= r[0] && v <= r[1];
function alertNorm(mode, value, fallback) {
  const m = mode === 'sar' ? 'sar' : 'pct', v = Number(value);
  return { mode: m, value: inRange(v, COMMIT_RANGE[m]) ? round2(v) : (fallback != null ? fallback : ALERT_DEF[m]) };
}
function commitCfg(store) {
  const c = store.settings.commitCfg || {};
  const al = alertNorm(c.alertMode, c.alertValue != null ? c.alertValue : (c.alertMode === 'sar' ? null : c.pct));
  const n = Number(c.n != null ? c.n : c.months);
  return { alertMode: al.mode, alertValue: al.value, n: inRange(n, COMMIT_RANGE.n) ? Math.round(n) : 3 };
}
// d = {alertMode, alertValue, n}. الرقم الغلط ما ينقبل: يبقى السابق (ولو تغيّر النوع والرقم غلط: الافتراضي للنوع الجديد)
function setCommitCfg(store, d) {
  const s = store.settings, cur = commitCfg(store), nx = Object.assign({}, cur); d = d || {};
  const mode = d.alertMode === 'sar' || d.alertMode === 'pct' ? d.alertMode : cur.alertMode;
  const raw = d.alertValue === undefined || d.alertValue === null || d.alertValue === '' ? null : Number(E.parseNum(d.alertValue));
  nx.alertMode = mode;
  nx.alertValue = raw !== null && inRange(raw, COMMIT_RANGE[mode]) ? round2(raw) : (mode === cur.alertMode ? cur.alertValue : ALERT_DEF[mode]);
  if (d.n !== undefined && d.n !== null && d.n !== '') { const v = Number(E.parseNum(d.n)); if (inRange(v, COMMIT_RANGE.n)) nx.n = Math.round(v); }
  s.commitCfg = nx; store.put('settings', s); store.touch(); return commitCfg(store);
}
const subjKey = (t) => t.merchantId ? 'merchant:' + t.merchantId : t.beneficiaryId ? 'beneficiary:' + t.beneficiaryId : null;
// مبلغ الدفعة: اللي اندفع كامل (المبلغ ورسومه)
const payAmt = (t) => round2((t.principalAmount || 0) + E.feeOf(t));
function commitmentGroups(store) {
  return store.cached('commitGroups', () => {
    const m = new Map(), none = [];
    store.all('transactions').forEach(t => {
      if (isExcluded(store, t) || !E.isCommitFlagged(store, t)) return;
      const k = subjKey(t); if (!k) { none.push(t); return; }
      if (!m.has(k)) m.set(k, []); m.get(k).push(t);
    });
    m.forEach(l => l.sort((a, b) => (txDate(a) + (a.time || '')).localeCompare(txDate(b) + (b.time || ''))));
    m.none = none;
    return m;
  });
}
function last3Equal(list) {
  if (list.length < 3) return false;
  const a = list.slice(-3).map(t => Math.round(payAmt(t) * 100));
  return a[0] > 0 && a[0] === a[1] && a[1] === a[2];
}
const PLAN_DEF = () => ({ v: 2, status: 'pending', value: 'fixed', pay: 'monthly', amount: null, auto: false, ackTxId: null, alert: null, marks: {}, multi: {}, at: null });
function normPlan(p) {
  if (!p) return null;
  if (p.v === 2) return Object.assign(PLAN_DEF(), p, { marks: Object.assign({}, p.marks || {}), multi: Object.assign({}, p.multi || {}) });
  // خطة من 1.7.0 ما مرت على الترقية: معتمدة بمبلغها (الترقية تحولها)
  return Object.assign(PLAN_DEF(), { v: 1, status: 'approved', value: p.mode === 'avg' ? 'variable' : 'fixed', amount: p.mode === 'avg' ? null : (p.amount != null ? p.amount : null), ackTxId: p.ackTxId || null, at: p.at || null });
}
// حالة كل جهة الحين. اللي تنتظر وآخر 3 دفعات لها متساوية = معتمدة تلقائيًا (حتى قبل ما تنحفظ)
function commitStates(store) {
  return store.cached('commitStates', () => {
    const plans = store.settings.commitPlans || {}, m = new Map();
    commitmentGroups(store).forEach((list, k) => {
      let p = normPlan(plans[k]) || PLAN_DEF();
      if (p.status !== 'approved') {
        if (last3Equal(list)) p = Object.assign(p, { status: 'approved', value: 'fixed', amount: payAmt(list[list.length - 1]), auto: true, virtual: true });
        else p.status = 'pending';
      }
      m.set(k, p);
    });
    return m;
  });
}
function commitStateOf(store, key) { return commitStates(store).get(key) || normPlan((store.settings.commitPlans || {})[key]) || null; }
// العملية المعلّمة «التزام دائم» تنحسب التزام؟ (جهتها معتمدة، أو ما لها جهة)
function commitCounted(store, tx) {
  const k = subjKey(tx); if (!k) return true;
  const p = commitStateOf(store, k); return !!(p && p.status === 'approved');
}
function planRec(store, key) {
  const st = commitStateOf(store, key) || PLAN_DEF();
  return { v: 2, status: st.status, value: st.value, pay: st.pay, amount: st.amount, prevAmount: st.prevAmount || null, auto: !!st.auto, ackTxId: st.ackTxId || null, alert: st.alert || null,
    marks: Object.assign({}, st.marks || {}), multi: Object.assign({}, st.multi || {}), at: st.at || null };
}
function putPlan(store, key, p) {
  const s = store.settings, plans = Object.assign({}, s.commitPlans || {});
  p.at = new Date().toISOString(); plans[key] = p; s.commitPlans = plans; store.put('settings', s);
}
// الجهات الجديدة تنحفظ خطتها (تنتظر أو معتمدة تلقائيًا)، واللي تنتظر وصارت آخر 3 دفعات لها متساوية تنعتمد
function syncCommitPlans(store) {
  const plans = store.settings.commitPlans || {}; let n = 0; const todo = [];
  commitStates(store).forEach((st, k) => {
    const rec = plans[k];
    if (!rec || (rec.v === 2 && rec.status !== 'approved' && st.status === 'approved')) todo.push([k, st]);
  });
  todo.forEach(([k, st]) => {
    const rec = plans[k] && plans[k].v === 2 ? Object.assign(PLAN_DEF(), plans[k]) : PLAN_DEF();
    if (st.status === 'approved') { const list = commitmentGroups(store).get(k) || []; Object.assign(rec, { status: 'approved', value: 'fixed', amount: st.amount, auto: true, ackTxId: list.length ? list[list.length - 1].id : null }); }
    putPlan(store, k, rec); n++;
  });
  return n;
}
/* الدورات اللي ينحسب عليها الالتزام: دورات الراتب (أو الشهور)، وقبلها 6 شهور تقريبية للتعثر القديم، وبعدها سنة للمقدم */
function commitCycles(store, today) {
  return store.cached('commitCycles:' + today, () => {
    const cs = listCycles(store, addDays(today, 400)).slice().reverse();
    if (cs.length) { let st = cs[0].start; for (let j = 0; j < 6; j++) { const ps = addCadence(st, 'monthly', -1); cs.unshift({ start: ps, end: addDays(st, -1), kind: 'cycle', approx: true }); st = ps; } }
    const idx = new Map(); cs.forEach((c, i) => idx.set(c.start, i));
    return { list: cs, idx };
  });
}
function cycleIdx(C, date) { const l = C.list; for (let i = 0; i < l.length; i++) if (l[i].start <= date && l[i].end >= date) return i; return -1; }
function validSplit(split, amt) {
  if (!Array.isArray(split) || !split.length) return false;
  const ks = new Set(); let tot = 0;
  for (const p of split) { if (!p || !Number.isInteger(p.k) || ks.has(p.k) || !(Number(p.amount) >= 0)) return false; ks.add(p.k); tot += Number(p.amount); }
  return Math.abs(tot - amt) <= 0.005 && split.some(p => p.amount > 0);
}
// تقسيم محفوظ ومبلغ الدفعة تغيّر بعده (مثلًا الكشف أضاف رسومها): يتوزع بنفس النسب بدل ما يضيع قرارك
function fitSplit(split, amt) {
  if (validSplit(split, amt)) return split;
  if (!Array.isArray(split) || !split.length || !(amt > 0)) return null;
  const ks = new Set(); let tot = 0;
  for (const p of split) { if (!p || !Number.isInteger(p.k) || ks.has(p.k) || !(Number(p.amount) >= 0)) return null; ks.add(p.k); tot += Number(p.amount); }
  if (!(tot > 0)) return null;
  const out = split.map(p => ({ k: p.k, amount: round2(Number(p.amount) * amt / tot) })), big = out.reduce((a, b) => (b.amount > a.amount ? b : a), out[0]);
  big.amount = round2(big.amount + (amt - sum(out, q => q.amount)));
  return out;
}
/* سجل الالتزام: كل دفعة على دورتها. الدفعة المقسومة (تعثر أو مقدم) تتوزع على دوراتها. */
function commitLedger(store, key, today) {
  today = today || todayISO();
  return store.cached('commitLedger:' + key + ':' + today, () => {
    const list = commitmentGroups(store).get(key) || [], st = commitStateOf(store, key) || PLAN_DEF(), C = commitCycles(store, today);
    const entries = [], byTx = new Map();
    list.forEach(t => {
      const d = txDate(t), i = cycleIdx(C, d), amt = payAmt(t), mk = (st.marks || {})[t.id] || null;
      const split = mk && mk.split ? fitSplit(mk.split, amt) : null, mine = [];
      // دورة خارج القائمة (بيانات قديمة انحذفت مثلًا): تنحسب على أقرب دورة موجودة بدل ما تضيع
      if (split) split.forEach(p => { if (!(p.amount > 0)) return; const c = i >= 0 ? C.list[Math.max(0, Math.min(C.list.length - 1, i + p.k))] : null; mine.push({ txId: t.id, date: d, k: p.k, cycleStart: c ? c.start : null, amount: round2(p.amount), kind: mk.kind }); });
      else mine.push({ txId: t.id, date: d, k: 0, cycleStart: i >= 0 ? C.list[i].start : null, amount: amt, kind: mk && !mk.split ? mk.kind : 'normal' });
      mine.forEach(e => entries.push(e));
      byTx.set(t.id, { tx: t, date: d, idx: i, amount: amt, mark: mk, split, pieces: mine });
    });
    entries.sort((a, b) => String(a.cycleStart || '').localeCompare(String(b.cycleStart || '')) || a.date.localeCompare(b.date));
    return { list, entries, byTx, C };
  });
}
function exceedsAlert(diffAbs, base, al) { return al.mode === 'sar' ? diffAbs > al.value + 0.004 : (base > 0 && diffAbs / base * 100 > al.value + 1e-9); }
function commitAlertOf(store, key) { const p = commitStateOf(store, key), cfg = commitCfg(store); return p && p.alert ? alertNorm(p.alert.mode, p.alert.value) : { mode: cfg.alertMode, value: cfg.alertValue }; }
function commitItem(store, k, list, cfg, today) {
  const p = commitStateOf(store, k) || PLAN_DEF(), L = commitLedger(store, k, today), C = L.C, last = list[list.length - 1], i0 = k.indexOf(':'), st = k.slice(0, i0), id = k.slice(i0 + 1);
  const lastAmt = payAmt(last), curIdx = cycleIdx(C, today), marks = p.marks || {};
  const byCycle = new Map(), notes = new Map();
  L.entries.forEach(e => { if (!e.cycleStart) return; byCycle.set(e.cycleStart, round2((byCycle.get(e.cycleStart) || 0) + e.amount)); if (!notes.has(e.cycleStart)) notes.set(e.cycleStart, []); notes.get(e.cycleStart).push(e); });
  const idxs = L.entries.filter(e => e.cycleStart).map(e => C.idx.get(e.cycleStart)), firstIdx = idxs.length ? Math.min.apply(null, idxs) : -1, lastIdx = idxs.length ? Math.max.apply(null, idxs) : -1;
  const complete = []; if (firstIdx >= 0) for (let j = firstIdx; j < C.list.length && C.list[j].end < today; j++) complete.push(C.list[j]);
  const useC = complete.slice(-cfg.n), cycleAvg = useC.length ? round2(sum(useC, c => byCycle.get(c.start) || 0) / useC.length) : null;
  const lastN = L.entries.slice(-cfg.n), payAvg = lastN.length ? round2(sum(lastN, e => e.amount) / lastN.length) : null;
  const approved = p.status === 'approved';
  let shown = null, shownKind = 'none', perCycle = null;
  if (approved) {
    if (p.pay === 'variable') {
      if (p.value === 'fixed') { shown = p.amount; shownKind = 'approved'; perCycle = cycleAvg; }
      else { shown = cycleAvg; shownKind = cycleAvg == null ? 'none' : 'avgCycle'; }
    } else if (p.value === 'variable') { shown = payAvg; shownKind = 'avgPay'; }
    else { shown = p.amount; shownKind = 'approved'; }
  }
  const al = p.alert ? alertNorm(p.alert.mode, p.alert.value) : { mode: cfg.alertMode, value: cfg.alertValue };
  const diffAbs = approved && p.value === 'fixed' && p.amount > 0 ? round2(lastAmt - p.amount) : null;
  const changed = diffAbs != null && last.id !== p.ackTxId && !marks[last.id] && exceedsAlert(Math.abs(diffAbs), p.amount, al);
  const nearDouble = !!(changed && p.amount > 0 && Math.abs(lastAmt - 2 * p.amount) <= 0.2 * p.amount);
  // أكثر من دفعة في نفس الدورة (نظام شهري): الدورة الحالية ثم اللي قبلها. الدفعة المنقولة كلها لدورة ثانية ما تنعد
  let multi = null;
  if (approved && p.pay !== 'variable' && curIdx >= 0) {
    for (const j of [curIdx, curIdx - 1]) {
      if (j < 0 || multi) continue;
      const c = C.list[j], ids = [];
      // الدفعة اللي علّمتها «تعثر» أو «مقدم» جاوبت عنها (حتى لو جزء منها باقي في دورتها): ما تنعد
      L.byTx.forEach((x, txId) => { if (x.idx === j && !(x.mark && (x.mark.kind === 'arrears' || x.mark.kind === 'advance'))) ids.push(txId); });
      // «استثناء»: محفوظ بالدفعات نفسها. لو جات دفعة جديدة غيرها يرجع يسأل
      const okIds = new Set(); Object.values(p.multi || {}).forEach(x => { if (x && x.kind === 'exception') (x.ids || []).forEach(q => okIds.add(q)); });
      if (ids.length >= 2 && !ids.every(q => okIds.has(q))) multi = { cycleStart: c.start, cycleEnd: c.end, count: ids.length, txIds: ids, current: j === curIdx };
    }
  }
  // سجل الدورات: من آخر دورة فيها شي (أو الحالية) ورجوع 6 دورات
  const hi = Math.max(curIdx, lastIdx), cyclesView = [];
  if (hi >= 0 && firstIdx >= 0) for (let j = hi; j >= Math.max(firstIdx, hi - 5); j--) {
    const c = C.list[j], es = notes.get(c.start) || [];
    cyclesView.push({ start: c.start, end: c.end, amount: byCycle.get(c.start) || 0, entries: es, open: j === curIdx, future: j > curIdx, approx: !!c.approx });
  }
  const covered = new Set(L.entries.filter(e => e.kind === 'advance' && e.k > 0 && e.cycleStart).map(e => e.cycleStart));
  return { key: k, subjectType: st, subjectId: id, name: subjectName(store, { subjectType: st, subjectId: id }), count: list.length,
    last: { id: last.id, amount: lastAmt, date: txDate(last) }, plan: p, status: p.status, pay: p.pay, value: p.value, auto: !!p.auto,
    approved: p.value === 'fixed' ? p.amount : null, shown, shownKind, perCycle, payAvg, cycleAvg, cyclesUsed: useC.length, paysUsed: lastN.length, completeCycles: complete.length,
    suggest: lastAmt, alert: al, alertOwn: !!p.alert, changed, diffAbs, diffPct: diffAbs != null && p.amount ? round2(diffAbs / p.amount * 100) : null, nearDouble,
    multi, cycles: cyclesView, covered, txIds: list.map(t => t.id) };
}
function commitmentList(store, today) {
  today = today || todayISO();
  return store.cached('commitList:' + today, () => {
    const cfg = commitCfg(store), out = [];
    commitmentGroups(store).forEach((list, k) => out.push(commitItem(store, k, list, cfg, today)));
    const rank = (c) => c.status !== 'approved' ? 0 : (c.changed || c.multi) ? 1 : 2;
    return out.sort((a, b) => rank(a) - rank(b) || b.last.date.localeCompare(a.last.date));
  });
}
function commitmentOf(store, key, today) { return commitmentList(store, today).find(c => c.key === key) || null; }
// المتكرر المؤكد لنفس الجهة يمشي على نفس المبلغ (التوقع والحجز)
function syncRecurringAmount(store, key, amt0) {
  if (!(amt0 > 0)) return;
  const i = key.indexOf(':'), st = key.slice(0, i), id = key.slice(i + 1);
  store.all('recurring').filter(r => r.status === 'confirmed' && r.subjectType === st && r.subjectId === id).forEach(r => {
    const amt = round2(amt0);
    r.expectedAmount = amt; r.amountMin = round2(Math.min(Number(r.amountMin || amt), amt)); r.amountMax = round2(Math.max(Number(r.amountMax || amt), amt)); r.userEdited = true; r.updatedAt = new Date().toISOString(); store.put('recurring', r);
  });
}
function syncRecFor(store, key) {
  const c = commitmentOf(store, key); if (!c || c.status !== 'approved' || c.pay === 'variable') return;
  syncRecurringAmount(store, key, c.value === 'fixed' ? c.approved : c.payAvg);
}
const lastOf = (store, key) => { const l = commitmentGroups(store).get(key); return l && l.length ? l[l.length - 1] : null; };
// سؤال الاعتماد. how: approve = آخر فاتورة · amount = مبلغ تكتبه · variable = قيمته متغيرة
function commitApprove(store, key, how, amount) {
  const last = lastOf(store, key); if (!last) return null;
  const p = planRec(store, key);
  if (how === 'approve') { p.value = 'fixed'; p.amount = payAmt(last); }
  else if (how === 'amount') { const a = E.parseNum(amount); if (!(round2(a) > 0)) return { error: 'amount' }; p.value = 'fixed'; p.amount = round2(a); }
  else if (how === 'variable') { p.value = 'variable'; p.amount = null; }
  else return null;
  // «مبلغ ثاني»: آخر فاتورة ما تعتبر مجاوب عنها. لو تختلف عن المبلغ اللي كتبته بأكثر من الحد يطلع تنبيه «تغيّر السعر» ويسألك وش كانت (ما نفترض)
  p.status = 'approved'; p.auto = false; p.ackTxId = how === 'amount' ? null : last.id;
  putPlan(store, key, p); syncRecFor(store, key); store.touch(); return p;
}
// how: update = «تحديث بالسعر» · variable = «قيمته متغيرة» · fixed = رجّعه ثابت · amount = مبلغ تكتبه · exception = «استثناء هالشهر»
function commitPriceDecision(store, key, how, amount) {
  const last = lastOf(store, key); if (!last) return null;
  const p = planRec(store, key);
  if (how === 'variable') { if (p.value === 'variable' && p.status === 'approved') return p; if (p.amount > 0) p.prevAmount = p.amount; p.value = 'variable'; p.amount = null; }
  else if (how === 'update') { p.value = 'fixed'; p.amount = payAmt(last); }
  // «ثابت»: لو هو ثابت أصلًا ما يتغير شي. من متغير إلى ثابت: يرجع مبلغه المعتمد السابق (وإلا آخر فاتورة)، وما يعتبر جواب عن آخر دفعة
  else if (how === 'fixed') { if (p.value === 'fixed' && p.amount > 0 && p.status === 'approved') return p; p.value = 'fixed'; if (!(p.amount > 0)) p.amount = p.prevAmount > 0 ? p.prevAmount : payAmt(last); }
  else if (how === 'amount') { const a = E.parseNum(amount); if (!(round2(a) > 0)) return { error: 'amount' }; p.value = 'fixed'; p.amount = round2(a); }
  else if (how === 'exception') { if (p.status !== 'approved' || !(p.amount > 0)) return null; p.marks[last.id] = { kind: 'exception', at: new Date().toISOString() }; }
  else return null;
  // تعديل المبلغ بيدك (أو ترجيعه ثابت) ما يغيّر اللي جاوبت عنه: لو آخر دفعة ما جاوبت عنها وتختلف عن المبلغ يبقى التنبيه
  p.status = 'approved'; p.auto = false; if (how !== 'amount' && how !== 'fixed') p.ackTxId = last.id;
  putPlan(store, key, p); syncRecFor(store, key); store.touch(); return p;
}
function setCommitPay(store, key, pay) {
  if (!lastOf(store, key) || (pay !== 'monthly' && pay !== 'variable')) return null;
  const p = planRec(store, key); p.pay = pay; putPlan(store, key, p); syncRecFor(store, key); store.touch(); return p;
}
// حد تنبيه خاص بالجهة. d = null: مثل العام
function setCommitAlert(store, key, d) {
  if (!lastOf(store, key)) return null;
  const p = planRec(store, key);
  if (!d) p.alert = null;
  else { const mode = d.mode === 'sar' ? 'sar' : 'pct', v = Number(E.parseNum(d.value)); if (!inRange(v, COMMIT_RANGE[mode])) return { error: 'value' }; p.alert = { mode, value: round2(v) }; }
  putPlan(store, key, p); store.touch(); return p;
}
// تقسيم مقترح: بالتساوي على عدد الدورات (الباقي من التقريب على آخر وحدة). arrears: الدورات السابقة ثم الحالية · advance: الحالية ثم الجاية
function defaultSplit(amt, kind, months) {
  const m = Math.max(2, Math.min(12, Math.round(months || 2))), each = Math.floor(amt / m * 100) / 100, out = [];
  for (let j = 0; j < m; j++) out.push({ k: kind === 'arrears' ? j - (m - 1) : j, amount: j === m - 1 ? round2(amt - each * (m - 1)) : each });
  return out;
}
// kind: arrears (تعثر: الدورات السابقة k ≤ 0) · advance (مقدم: الجاية k ≥ 0). المجموع لازم يساوي مبلغ الدفعة
function setCommitSplit(store, key, txId, kind, split) {
  const L = commitLedger(store, key), x = L.byTx.get(txId); if (!x || (kind !== 'arrears' && kind !== 'advance')) return null;
  const clean = (split || []).map(p => ({ k: Math.round(Number(p.k)), amount: round2(Number(E.parseNum(p.amount)) || 0) })).filter(p => p.amount > 0);
  if (!validSplit(clean, x.amount)) return { error: 'sum', amount: x.amount, total: round2(sum(clean, q => q.amount)) };
  if (clean.some(q => kind === 'arrears' ? q.k > 0 : q.k < 0) || clean.some(q => Math.abs(q.k) > 11)) return { error: 'range' };
  if (x.idx < 0 || clean.some(q => !L.C.list[x.idx + q.k])) return { error: 'range' };
  const p = planRec(store, key), last = lastOf(store, key);
  p.marks[txId] = { kind, split: clean.sort((a, b) => a.k - b.k), at: new Date().toISOString() };
  if (last && last.id === txId) p.ackTxId = txId;
  putPlan(store, key, p); store.touch(); return p;
}
function clearCommitMark(store, key, txId) {
  const p = planRec(store, key); if (!p.marks[txId]) return null;
  delete p.marks[txId]; if (p.ackTxId === txId) p.ackTxId = null; // شلت العلامة: يرجع يسألك عنها لو مبلغها يختلف عن المعتمد
  putPlan(store, key, p); store.touch(); return p;
}
// أكثر من دفعة في نفس الدورة. how: variable = نظام الدفعات متغير · arrears = أول دفعة للدورة السابقة · advance = آخر دفعة للدورة الجاية · exception = هالدورة بس
function commitMultiDecision(store, key, how) {
  const c = commitmentOf(store, key); if (!c || !c.multi) return null;
  const p = planRec(store, key), L = commitLedger(store, key), ids = c.multi.txIds.slice().sort((a, b) => { const x = L.byTx.get(a), y = L.byTx.get(b); return (x.date + (x.tx.time || '')).localeCompare(y.date + (y.tx.time || '')); });
  let txId = null;
  if (how === 'variable') p.pay = 'variable';
  else if (how === 'exception') p.multi[c.multi.cycleStart] = { kind: 'exception', n: c.multi.count, ids: c.multi.txIds.slice(), at: new Date().toISOString() };
  else if (how === 'arrears' || how === 'advance') {
    txId = how === 'arrears' ? ids[0] : ids[ids.length - 1];
    const x = L.byTx.get(txId); if (!L.C.list[x.idx + (how === 'arrears' ? -1 : 1)]) return { error: 'range' };
    p.marks[txId] = { kind: how, split: [{ k: how === 'arrears' ? -1 : 1, amount: x.amount }], at: new Date().toISOString() };
  } else return null;
  putPlan(store, key, p); syncRecFor(store, key); store.touch(); return { plan: p, txId };
}

/* ترقية 1.7.1 للالتزامات: إعداد التنبيه يصير {نوع الحد، قيمته، عدد المتوسط} (والمبلغ المبدئي من آخر N ينشال)،
   والخطط: كل التزامات 1.7.0 تنسأل من جديد بآخر فاتورة وما تنحسب لين تجاوب (إلا إذا آخر 3 دفعات متساوية: تنعتمد بدون سؤال). */
function migrateCommit171(store) {
  const s = store.settings, c = s.commitCfg || {}, old = s.commitPlans || {}, out = { asked: 0, auto: 0, kept: 0 };
  if (c.alertMode !== 'pct' && c.alertMode !== 'sar') {
    const pct = Number(c.pct), n = Number(c.months);
    s.commitCfg = { alertMode: 'pct', alertValue: inRange(pct, COMMIT_RANGE.pct) ? round2(pct) : 5, n: inRange(n, COMMIT_RANGE.n) ? Math.round(n) : 3 };
  }
  const plans = {};
  Object.keys(old).forEach(k => {
    const p = old[k]; if (!p) return;
    if (p.v === 2) { plans[k] = p; return; }
    plans[k] = PLAN_DEF(); // كل التزامات 1.7.0 تنسأل من جديد بآخر فاتورة (واللي آخر 3 دفعات لها متساوية تنعتمد تلقائي تحت)
  });
  s.commitPlans = plans; store.put('settings', s);
  syncCommitPlans(store);
  commitStates(store).forEach(st => { if (st.status !== 'approved') out.asked++; else if (st.auto) out.auto++; });
  return out;
}

/* ---------- 2ج. المتبقي من الالتزامات للدورة (1.8.1) ----------
   لكل التزام معتمد:  المتبقي المتوقع للدورة = المتوقع للدورة − المدفوع المنسوب للدورة (بحد أدنى صفر).
   المدفوع المنسوب للدورة من سجل الالتزام نفسه (الدفعة المقسومة «تعثر» أو «مقدم» تنحسب على دوراتها).
   المتوقع للدورة حسب خطة الالتزام (نفس اللي ينعرض في صفحته):
     شهري + ثابت = المبلغ المعتمد · شهري + متغير = متوسط آخر N دفعات · دفعات متغيرة = متوسط آخر N دورات كاملة.
     متكرر مؤكد «سنوي»: المبلغ في الدورة اللي يطيح فيها موعده بس · «أسبوعي» (ونظامه شهري): المبلغ × عدد مواعيده في الدورة.
   ما نخترع مبلغ: لو ما فيه مبلغ دورة موثوق (ما اكتملت دورة لالتزام دفعاته متغيرة، أو ما اندفع في الدورتين الأخيرتين) الالتزام
   يطلع «توقعه غير مكتمل» وما ينضاف للتوقع. والموعد القادم ما يضيف المبلغ كامل لحاله: اللي اندفع من الالتزام في الدورة ينطرح. */
function commitRemaining(store, today) {
  today = today || todayISO();
  return store.cached('commitRemaining:' + today, () => {
    const out = { cycle: null, items: [], total: 0, expectedTotal: 0, paidTotal: 0, incomplete: 0 };
    const C = commitCycles(store, today), ci = cycleIdx(C, today); if (ci < 0) return out;
    const cyc = C.list[ci], prev = ci > 0 ? C.list[ci - 1] : null; out.cycle = { start: cyc.start, end: cyc.end };
    const recs = store.all('recurring').filter(r => r.status === 'confirmed');
    commitmentList(store, today).forEach(c => {
      if (c.status !== 'approved') return; // اللي ينتظر اعتماد مبلغه ينحسب صرف عادي في المعدل
      const L = commitLedger(store, c.key, today);
      let paid = 0, nPaid = 0, lastIdx = -1; const prior = [];
      L.entries.forEach(e => { if (!e.cycleStart) return; const j = C.idx.get(e.cycleStart); if (j > lastIdx) lastIdx = j; if (e.cycleStart === cyc.start) { paid = round2(paid + e.amount); nPaid++; } else if (j < ci) prior.push(e); });
      let expected = null, basis = null, why = null;
      if (c.pay === 'variable') { expected = c.cycleAvg; basis = 'avgCycle'; }
      else if (c.value === 'variable') {
        // شهري (دفعة كل دورة) وقيمته متغيرة. المتوقع = متوسط آخر دفعاته اللي قبل هالدورة: دفعات الدورة نفسها ما تدخل المتوسط، عشان المتوقع ما يتحرك وأنت تدفع.
        // لو اندفعت فاتورة الدورة (دفعة وحدة): هي مبلغ الدورة الفعلي وما يبقى شي، حتى لو أقل من متوسطها. دفعتين وطالع: المتوقع ناقص المدفوع.
        const lastN = prior.slice(-commitCfg(store).n);
        expected = lastN.length ? round2(sum(lastN, e => e.amount) / lastN.length) : (paid > 0 ? paid : null); basis = 'avgPay';
        if (nPaid === 1) { expected = paid; basis = 'paidBill'; }
      }
      else { expected = c.approved; basis = 'approved'; }
      const rec = recs.filter(r => r.subjectType === c.subjectType && r.subjectId === c.subjectId).sort((a, b) => String(b.lastDate || '').localeCompare(String(a.lastDate || '')))[0] || null;
      // نمط دفع مقترح غير شهري (سنوي أو أسبوعي) وما اعتمدته للحين: ما ندري جدوله، فما ينضاف له رقم لين تجاوب «تعتمد الجدول؟»
      const sug = rec ? null : store.all('recurring').find(r => r.status === 'suggested' && r.subjectType === c.subjectType && r.subjectId === c.subjectId && (r.cadence === 'yearly' || r.cadence === 'weekly')) || null;
      const lastPay = c.last.date;
      let cadence = null;
      if (rec && c.pay !== 'variable' && expected > 0 && (rec.cadence === 'yearly' || rec.cadence === 'weekly')) {
        cadence = rec.cadence;
        const ad = rec.cadence === 'weekly' ? null : rec.anchorDay;
        if (rec.cadence === 'yearly') {
          // أول موعد بعد آخر دفعة. لو آخر دفعة في هالدورة فالموعد انسدد
          const due = addCadence(lastPay, 'yearly', 1, ad), paidHere = lastPay >= cyc.start && lastPay <= cyc.end;
          if (paidHere || (due >= cyc.start && due <= cyc.end)) basis = 'yearly';
          else if (due > cyc.end) { expected = 0; basis = 'yearly_later'; }
          else { why = 'stale'; }
        } else {
          let n = 0; for (let k = -60; k <= 60; k++) { const d = addCadence(lastPay, 'weekly', k); if (d >= cyc.start && d <= cyc.end) n++; }
          if (lastIdx < ci - 1) why = 'stale'; else { expected = round2(expected * n); basis = 'weekly'; }
        }
      } else if (sug && c.pay !== 'variable') why = 'schedule';
      else if (expected == null || !(expected > 0)) why = 'history';
      else if (lastIdx < ci - 1) why = 'stale'; // ما اندفع ولا انحسب له شي في هالدورة ولا اللي قبلها
      const incomplete = !!why;
      const remaining = incomplete ? null : round2(Math.max(0, expected - paid));
      if (!incomplete && expected === 0 && paid === 0) return; // سنوي موعده مو في هالدورة: ما له سطر
      out.items.push({ key: c.key, name: c.name, subjectType: c.subjectType, subjectId: c.subjectId, expected: incomplete ? (expected > 0 ? expected : null) : expected, paid, remaining, basis, cadence, incomplete, why,
        pay: c.pay, value: c.value, lastTxId: c.last.id, lastDate: lastPay, prevPaid: prev ? round2(sum(L.entries.filter(e => e.cycleStart === prev.start), e => e.amount)) : 0 });
      if (incomplete) out.incomplete++;
      else { out.total = round2(out.total + remaining); out.expectedTotal = round2(out.expectedTotal + expected); out.paidTotal = round2(out.paidTotal + paid); }
    });
    out.items.sort((a, b) => Number(a.incomplete) - Number(b.incomplete) || (b.remaining || 0) - (a.remaining || 0) || String(a.name).localeCompare(String(b.name)));
    return out;
  });
}

/* ---------- 3. توقع نهاية الدورة ----------
   = الصرف الفعلي حتى اليوم + المتبقي المتوقع من الالتزامات للدورة + معدل الإنفاق المتغير × الأيام المتبقية. كل رقم مستقبلي «توقع».
   1.8.1: المتبقي من الالتزام = المتوقع للدورة − المدفوع المنسوب للدورة (commitRemaining)، مو المبلغ كامل لكل موعد قادم. */
function cycleForecast(store, today) {
  today = today || todayISO();
  const fr = forecastRate(store, today); if (!fr) return null;
  const cr = fr.rates, cyc = cr.cycle;
  const CR = commitRemaining(store, today), upcoming = CR.items, upcomingTotal = CR.total;
  const variableExpected = round2(fr.rate * cr.remaining), total = round2(cr.all.amount + upcomingTotal + variableExpected);
  const R = computePeriod(store, cyc);
  return { cycle: cyc, today, elapsed: cr.elapsed, remainingDays: cr.remaining, totalDays: cr.totalDays,
    spent: cr.all.amount, spentTxIds: cr.all.txIds, variableSoFar: cr.variable.amount, variableTxIds: cr.variable.txIds,
    upcoming, upcomingTotal, commitIncomplete: CR.incomplete, commitExpected: CR.expectedTotal, commitPaid: CR.paidTotal, rate: fr.rate, rateSource: fr.source, confidence: fr.confidence, history: fr.history, rates: cr,
    variableExpected, total, income: R.income, incomeTxIds: R.incomeItems, surplus: round2(R.income - total) };
}

/* ---------- 4. الأموال المحجوزة ----------
   الحجوزات اليدوية مستقلة. المتكرر المؤكد اللي عليه «احجز له» يولّد حجز بقيمة دفعته القادمة.
   إذا فيه حجز يدوي مربوط بنفس المتكرر، ينحسب اليدوي بس (ما ينخصم نفس الالتزام مرتين). */
function saveReserve(store, d) {
  const name = String(d.name || '').replace(/\s+/g, ' ').trim().slice(0, 60); if (!name) return { error: 'name' };
  const amount = E.parseNum(d.amount); if (!(amount > 0)) return { error: 'amount' };
  if (d.recurringId && !store.get('recurring', d.recurringId)) return { error: 'recurring' };
  const r = d.id ? store.get('reserves', d.id) : { id: 'rs-' + uid().replace(/[^a-z0-9]/gi, '').slice(0, 10), active: true, createdAt: new Date().toISOString() };
  if (!r) return { error: 'missing' };
  Object.assign(r, { name, amount: round2(amount), dueDate: d.dueDate || null, recurringId: d.recurringId || null });
  if (d.active !== undefined) r.active = !!d.active;
  store.put('reserves', r); store.touch(); return { reserve: r };
}
function deleteReserve(store, id) { if (!store.get('reserves', id)) return null; store.remove('reserves', id); store.touch(); return true; }
function reservesTotal(store, today) {
  today = today || todayISO();
  const manual = store.all('reserves').filter(r => r.active !== false && Number(r.amount) > 0);
  const covered = new Set(manual.filter(r => r.recurringId).map(r => r.recurringId));
  const items = manual.map(r => ({ kind: 'manual', id: r.id, name: r.name, amount: round2(r.amount), dueDate: r.dueDate || null, recurringId: r.recurringId || null }));
  const skipped = [];
  store.all('recurring').filter(r => r.status === 'confirmed' && r.reserve && r.expectedAmount > 0).forEach(r => {
    if (covered.has(r.id)) { skipped.push({ recurringId: r.id, name: subjectName(store, r), amount: r.expectedAmount, reason: 'manual' }); return; }
    items.push({ kind: 'recurring', id: r.id, name: subjectName(store, r), amount: round2(r.expectedAmount), dueDate: nextDue(r, today, store), recurringId: r.id });
  });
  return { total: sum(items, i => i.amount), items, skipped, coveredRecurring: new Set(items.map(i => i.recurringId).filter(Boolean)) };
}

/* ---------- 5. السيولة القابلة للصرف ----------
   = الحسابات الجارية والمحافظ القابلة للصرف + النقد − أرصدة البطاقات المستحقة − الأموال المحجوزة.
   رصيد كل حساب = آخر سجل رصيد (كشف أو رسالة) + العمليات اللي بعده على نفس الحساب (تقديري).
   الادخار ما يدخل افتراضيًا. الحساب غير المحدد (مثل حساب جا من تحويل) يظهر «سيولة غير محددة» وما ينجمع.
   الحد الائتماني والمتاح في البطاقة مو سيولة. الرصيد الدائن في البطاقة (سداد زيادة) يظهر لحاله وما ينضاف. */
const AUTO_CLASS = { checking: 'spendable', wallet: 'spendable', savings: 'savings', cash: 'spendable' };
function liquidityClassOf(a) { if (has(a.liquidityClass)) return a.liquidityClass; if (a.autoCreated) return null; return AUTO_CLASS[a.type] || null; }
function afterSnap(t, snap, sDate, sTime) {
  const d = txDate(t); if (!d) return false;
  if (snap.txId && t.id === snap.txId) return false;
  if (snap.importId && (t.sourceLinks || []).some(sl => sl.importId === snap.importId)) return false;
  return d > sDate || (d === sDate && !!sTime && !!t.time && t.time > sTime);
}
function accountNow(store, a) {
  const snap = latestSnapshot(store, a.id);
  if (!snap) return { balance: null, snapshot: null, rolled: 0, rolledTxIds: [] };
  const k = snapKey(snap), sDate = k.slice(0, 10), sTime = String(snap.asOf).length > 10 ? k.slice(11) : null;
  let delta = 0; const ids = [];
  store.all('transactions').forEach(t => { if (t.accountId !== a.id || !afterSnap(t, snap, sDate, sTime)) return; delta += t.direction === 'in' ? t.grossAmount : -t.grossAmount; ids.push(t.id); });
  return { balance: round2(snap.balance + delta), snapshot: snap, rolled: round2(delta), rolledTxIds: ids };
}
// البطاقة: موجب = مستحق عليك. بعد الكشف: المشتريات تزيد، والاستردادات والسداد (من الحساب الجاري) تنقص
function cardNow(store, a) {
  const snap = latestSnapshot(store, a.id);
  if (!snap) return { balance: null, snapshot: null, rolled: 0, rolledTxIds: [] };
  const k = snapKey(snap), sDate = k.slice(0, 10), sTime = String(snap.asOf).length > 10 ? k.slice(11) : null;
  let delta = 0; const ids = [], counted = new Set();
  store.all('transactions').forEach(t => {
    if (t.accountId !== a.id || !afterSnap(t, snap, sDate, sTime)) return;
    delta += t.direction === 'out' ? t.grossAmount : -t.grossAmount; ids.push(t.id); counted.add(t.id);
  });
  store.all('transactions').forEach(t => {
    // 1.8.2: سداد البطاقة ينقص المستحق عليها سواء ينحسب صرف («دفع» بعلامة 1.8.2) أو لا («سداد بطاقة»): الفلوس وصلت البطاقة في الحالتين. السداد القديم المحسوب يبقى مثل 1.8.1
    if (!E.cardLeg(t) || t.direction !== 'out' || t.targetCardId !== a.id || !afterSnap(t, snap, sDate, sTime)) return;
    if ((t.linkedTransactionIds || []).some(x => counted.has(x))) return; // طرفها الثاني على البطاقة انحسب فوق
    delta -= t.principalAmount; ids.push(t.id);
  });
  return { balance: round2(snap.balance + delta), snapshot: snap, rolled: round2(delta), rolledTxIds: ids };
}
function liquidity(store, today) {
  today = today || todayISO();
  const accs = store.all('accounts').filter(a => a.isMine !== false && a.active !== false && a.type !== 'none'); // 1.8.9: «بدون حساب» ما له رصيد
  const out = { spendable: [], savings: [], excluded: [], unknown: [], cards: [], cardCredit: [], unknownCards: [], cash: 0, cashAccountId: null, cashIncluded: true };
  const stale = (snap) => snap ? daysBetween(String(snap.asOf).slice(0, 10), today) > 7 : false;
  accs.forEach(a => {
    if (a.type === 'cash') { out.cashAccountId = a.id; out.cash = cashBalance(store, a.id); out.cashIncluded = liquidityClassOf(a) === 'spendable'; return; }
    if (a.type === 'credit_card') {
      const n = cardNow(store, a), row = Object.assign({ account: a, stale: stale(n.snapshot) }, n);
      if (n.balance == null) out.unknownCards.push(row); else if (n.balance > 0.004) out.cards.push(row); else if (n.balance < -0.004) out.cardCredit.push(row);
      return;
    }
    const cls = liquidityClassOf(a), n = accountNow(store, a), row = Object.assign({ account: a, cls, stale: stale(n.snapshot) }, n);
    (cls === 'spendable' ? out.spendable : cls === 'savings' ? out.savings : cls === 'excluded' ? out.excluded : out.unknown).push(row);
  });
  out.spendableSum = sum(out.spendable.filter(r => r.balance != null), r => r.balance);
  out.spendableUnknownBalance = out.spendable.filter(r => r.balance == null);
  out.savingsSum = sum(out.savings.filter(r => r.balance != null), r => r.balance);
  out.unknownSum = sum(out.unknown.filter(r => r.balance != null), r => r.balance);
  out.due = sum(out.cards, r => r.balance);
  out.cardCreditTotal = sum(out.cardCredit, r => -r.balance);
  out.reserves = reservesTotal(store, today);
  out.cashCounted = out.cashIncluded ? round2(out.cash) : 0;
  out.total = round2(out.spendableSum + out.cashCounted - out.due - out.reserves.total);
  out.known = out.spendable.some(r => r.balance != null) || out.cash > 0;
  return out;
}
function setLiquidityClass(store, accountId, cls) {
  const a = store.get('accounts', accountId); if (!a) return null;
  a.liquidityClass = ['spendable', 'savings', 'excluded'].includes(cls) ? cls : null; store.put('accounts', a); store.touch(); return a;
}

/* ---------- 6. الضروري والكمالي ----------
   الضرورة من سلسلة الأولوية لكل جزء من الإنفاق. أجزاء السحب المقسّم تاخذ ضرورة تصنيف الجزء، والرسوم (1.7.0) مع عمليتها.
   اللي ما له ضرورة محددة يبقى «غير محدد» (ما نخمّن). raw = true: الالتزام وفرص التوفير غير المحددة ترجع null */
function partAttr(store, tx, p, field, raw) {
  const a = spendAnchor(store, tx);
  // السحب النقدي: كل جزء (والباقي تحت «سحب نقدي» أو تصنيف السحب) ياخذ خصائص تصنيفه، إلا إذا حددتها للعملية نفسها
  if (p.partId || a.transactionType === 'CashWithdrawal') { const tf = CHAIN[field][0]; if (has(a[tf])) return a[tf]; return catChain(store, String(p.cat).startsWith('__') ? null : p.cat, p.sub, field, raw); }
  return effective(store, a, field, raw);
}
// 1.7.0: «غير محدد» لكل خاصية (الضرورة، الالتزام، فرص التوفير): الإنفاق اللي ما تحددت خاصيته في أي مستوى، موزع على التصنيفات
// 1.7.1: الالتزام اللي ينتظر «سؤال الاعتماد» مبالغه هنا كمان (pending)، لحالها عن التصنيفات: ينحل بجوابك على السؤال مو بتحديد التصنيف
function undefinedSpend(store, period, field) {
  const byCat = new Map(), ids = new Set(), pendKeys = new Set(); let total = 0, pending = 0;
  store.all('transactions').forEach(t => {
    if (!inSpendPeriod(store, t, period)) return;
    spendParts(store, t).forEach(p => {
      if (!(p.amt > 0)) return;
      if (field === 'save' && partAttr(store, t, p, 'nec') !== 'discretionary') return; // فرص التوفير تخص الكمالي بس
      const a = spendAnchor(store, t);
      if (field === 'commit' && !['Payment', 'PersonTransfer', 'CashExpense'].includes(a.transactionType)) return;
      const v = partAttr(store, t, p, field, true);
      if (field === 'commit' && v === true && a.direction === 'out' && !commitCounted(store, a)) { total += p.amt; pending += p.amt; ids.add(t.id); pendKeys.add(subjKey(a)); return; }
      if (v !== null && v !== undefined && v !== '' && !(field === 'nec' && v !== 'essential' && v !== 'discretionary')) return;
      total += p.amt; ids.add(t.id); const k = p.cat; byCat.set(k, round2((byCat.get(k) || 0) + p.amt));
    });
  });
  return { amount: round2(total), pending: round2(pending), pendingKeys: Array.from(pendKeys), txIds: Array.from(ids), categories: Array.from(byCat.entries()).map(([categoryId, amount]) => ({ categoryId, amount })).filter(x => x.amount > 0.004).sort((a, b) => b.amount - a.amount) };
}
const NEC = ['essential', 'discretionary', 'undefined'];
function necOfPart(store, tx, p) { const v = partAttr(store, tx, p, 'nec'); return v === 'essential' || v === 'discretionary' ? v : 'undefined'; }
function necessityBreakdown(store, period) {
  const out = { period, total: 0 }; NEC.forEach(k => { out[k] = { amount: 0, cats: new Map(), txIds: new Set() }; });
  store.all('transactions').forEach(t => {
    if (!inSpendPeriod(store, t, period)) return;
    spendParts(store, t).forEach(p => { const k = necOfPart(store, t, p), o = out[k]; o.amount += p.amt; o.cats.set(p.cat, (o.cats.get(p.cat) || 0) + p.amt); o.txIds.add(t.id); });
  });
  NEC.forEach(k => { const o = out[k]; o.amount = round2(o.amount); out.total += o.amount; o.categories = Array.from(o.cats.entries()).map(([c, v]) => ({ categoryId: c, amount: round2(v) })).filter(x => Math.abs(x.amount) > 0.004).sort((a, b) => b.amount - a.amount); o.txIds = Array.from(o.txIds); delete o.cats; });
  out.total = round2(out.total);
  NEC.forEach(k => { out[k].pct = out.total ? Math.round(out[k].amount / out.total * 1000) / 10 : 0; });
  return out;
}
function monthPeriod(y, m) { return { start: isoDate(y, m, 1), end: isoDate(y, m, daysInMonth(y, m)), kind: 'month' }; }
function necessityTrendMonths(store, year) { const out = []; for (let m = 1; m <= 12; m++) { const p = monthPeriod(year, m), b = necessityBreakdown(store, p); out.push({ period: p, essential: b.essential.amount, discretionary: b.discretionary.amount, undefined: b.undefined.amount, total: b.total }); } return out; }
function necessityTrendCycles(store, today, n) {
  today = today || todayISO();
  return listCycles(store, today).filter(c => c.start <= today).slice(0, n || 6).reverse().map(c => { const b = necessityBreakdown(store, c); return { period: c, open: c.end >= today, essential: b.essential.amount, discretionary: b.discretionary.amount, undefined: b.undefined.amount, total: b.total }; });
}

/* ---------- 7. فرص التوفير ----------
   الهدف: الرجوع للسلوك الطبيعي، مو تخفيض عشوائي. تدخل فقط الأجزاء الكمالية (necessity = discretionary) والمؤهلة للتوفير (savingsEligible = true).
   التبرعات ما تدخل أبدًا. لكل تصنيف: الفعلي (أو التوقع لنهاية الدورة الحالية) − الطبيعي التاريخي؛ الموجب فرصة والسالب صفر،
   وما يعوّض تصنيف تصنيف. الطبيعي: دورة مكتملة وحدة = مقارنة بس، دورتان = تقدير أولي (تحذير)، 3 أو أكثر = وسيط آخر 3 دورات. */
function eligibleParts(store, tx) {
  return spendParts(store, tx).filter(p => {
    if (p.cat === 'donations') return false;
    return partAttr(store, tx, p, 'nec') === 'discretionary' && partAttr(store, tx, p, 'save') === true;
  });
}
function eligibleVariableParts(store, tx) {
  const a = spendAnchor(store, tx);
  if (isKnownCommitment(store, a) || rateExcludedTx(store, tx)) return [];
  const cats = new Set((store.settings.rateExclusions || []).filter(e => e.type === 'category').map(e => e.id));
  return eligibleParts(store, tx).filter(p => !cats.has(p.cat));
}
function savingsOpportunities(store, today, opts) {
  today = today || todayISO(); opts = opts || {};
  let target, hist, isForecast;
  if (opts.cycle) { target = opts.cycle; const all = completeCycles(store, today, 24); hist = all.filter(c => c.end < target.start).slice(0, 3); isForecast = target.end >= today; }
  else { target = currentCycle(store, today); if (!target) return null; hist = completeCycles(store, today, 3); isForecast = true; }
  const mode = hist.length >= 3 ? 'median' : hist.length === 2 ? 'preliminary' : hist.length === 1 ? 'compare' : 'none';
  const histCats = hist.map(c => spendBetween(store, c, eligibleParts));
  let actualRange = target, elapsed = daysBetween(target.start, target.end) + 1, remaining = 0;
  if (isForecast) { actualRange = { start: target.start, end: minD(today, target.end) }; elapsed = daysBetween(target.start, actualRange.end) + 1; remaining = Math.max(0, daysBetween(actualRange.end, target.end)); }
  const actual = spendBetween(store, actualRange, eligibleParts), actualVar = spendBetween(store, actualRange, eligibleVariableParts);
  // الالتزامات المعتمدة المؤهلة (مثل اشتراك): المتبقي المتوقع منها للدورة (1.8.1: المتوقع − المدفوع، مو المبلغ كامل لكل موعد)
  const upByCat = new Map();
  if (isForecast) commitRemaining(store, today).items.forEach(u => {
    if (u.incomplete || !(u.remaining > 0)) return;
    const last = store.get('transactions', u.lastTxId); if (!last) return;
    const ps = eligibleParts(store, last); if (!ps.length) return;
    const c = ps[0].cat; upByCat.set(c, round2((upByCat.get(c) || 0) + u.remaining));
  });
  const histVar = hist.map(c => ({ c, days: daysBetween(c.start, c.end) + 1, v: spendBetween(store, c, eligibleVariableParts) }));
  const cats = new Set(); actual.byCat.forEach((v, k) => cats.add(k)); histCats.forEach(h => h.byCat.forEach((v, k) => cats.add(k))); upByCat.forEach((v, k) => cats.add(k));
  const rows = []; let lowConfidence = false;
  cats.forEach(cat => {
    const act = round2(actual.byCat.get(cat) || 0), history = histCats.map((h, i) => ({ cycle: hist[i], amount: round2(h.byCat.get(cat) || 0) }));
    let forecast = act, rate = null, rateSource = null;
    if (isForecast && remaining > 0) {
      const curVar = round2(actualVar.byCat.get(cat) || 0);
      if (elapsed >= 7) { rate = round2(curVar / elapsed); rateSource = 'current'; }
      else if (histVar.length >= 3) { rate = median(histVar.map(h => round2((h.v.byCat.get(cat) || 0) / h.days))); rateSource = 'history'; }
      else { rate = round2(curVar / elapsed); rateSource = 'current_low'; lowConfidence = true; }
      forecast = round2(act + (upByCat.get(cat) || 0) + rate * remaining);
    }
    const normal = mode === 'median' ? median(history.map(h => h.amount)) : mode === 'preliminary' ? median(history.map(h => h.amount)) : mode === 'compare' ? history[0].amount : null;
    const opportunity = (mode === 'median' || mode === 'preliminary') ? round2(Math.max(0, forecast - normal)) : null;
    if (Math.abs(act) < 0.005 && Math.abs(forecast) < 0.005 && history.every(h => Math.abs(h.amount) < 0.005)) return;
    rows.push({ categoryId: cat, actual: act, upcoming: upByCat.get(cat) || 0, rate, rateSource, forecast, normal, history, opportunity, diff: normal != null ? round2(forecast - normal) : null });
  });
  rows.sort((a, b) => (b.opportunity || 0) - (a.opportunity || 0) || b.forecast - a.forecast);
  const total = mode === 'median' || mode === 'preliminary' ? sum(rows.filter(r => r.opportunity > 0), r => r.opportunity) : null;
  const eligibleForecast = sum(rows, r => r.forecast);
  return { target, isForecast, elapsed, remaining, mode, hist, rows, total, eligibleForecast, lowConfidence, actualTxIds: actual.txIds,
    whatIf: [10, 20, 30].map(p => ({ pct: p, amount: round2(eligibleForecast * p / 100) })) };
}

/* ---------- 8. المنتجات ----------
   تحليل المنتجات يقرأ الأغراض (صافي كل غرض بعد الاستردادات) بتاريخ إنفاق العملية الأم، ويضيف لها (1.6.0) «غير مفصّل»:
   باقي كل عملية تقبل أغراض على تصنيف فاتورتها، عشان الفاتورة اللي ما قسمتها ما تبين كأنها ما فيها صرف.
   تصنيف الغرض من القائمة الموحدة (رئيسي أو فرعي). الأرقام المالية تبقى على تصنيف الفاتورة، فرقم المنتجات لتصنيف ممكن يختلف عن رقم صرفه. */
function itemRows(store, period, f) {
  f = f || {}; const out = [];
  const catOk = (cat, sub) => {
    if (f.productCategoryId === undefined) return true;
    const want = f.productCategoryId || '__none';
    if (want === '__none') return cat === '__none';
    const c = store.get('categories', want);
    return c && c.parentId ? sub === want : cat === want;
  };
  store.all('transactions').forEach(t => {
    if (!canHaveItems(t) || isExcluded(store, t)) return;
    if (period && !inSpendPeriod(store, t, period)) return;
    if (f.cityId !== undefined) { const c = cityOf(store, t, f.cityMode).cityId || '__unknown'; if (c !== f.cityId) return; }
    const txIn = (g) => (t.groupIds || []).includes(g);
    if (!f.restOnly) itemNet(store, t).forEach(o => {
      const it = o.item, cs = itemCatPair(store, E.itemCatId(t, it)); // 1.7.0: الغرض اللي يتبع الفاتورة على تصنيفها الحالي
      if (!catOk(cs.cat, cs.sub)) return;
      if (f.productId && it.productId !== f.productId) return;
      if (f.groupId && !(it.groupIds || []).includes(f.groupId) && !txIn(f.groupId)) return;
      out.push({ kind: 'item', tx: t, item: it, cat: cs.cat, sub: cs.sub, partId: it.partId || null, total: o.total, allocated: o.allocated, estimated: o.estimated, net: o.net, over: o.over, date: txDate(t) });
    });
    if (f.itemsOnly || f.productId) return;
    if (f.groupId && !txIn(f.groupId)) return;
    unitemizedParts(store, t).forEach(u => {
      if (!catOk(u.cat, u.sub)) return;
      out.push({ kind: 'rest', tx: t, item: null, cat: u.cat, sub: u.sub, partId: u.partId, total: u.total, allocated: 0, estimated: u.estimated, net: u.net, over: false, date: txDate(t) });
    });
  });
  return out.sort((a, b) => b.date.localeCompare(a.date));
}
function productSpend(store, period, f) {
  const rows = itemRows(store, period, f), byCat = new Map(), bySub = new Map(), byProduct = new Map();
  const add = (m, k, r) => { const o = m.get(k) || { productCategoryId: k, amount: 0, count: 0, items: 0, rest: 0, restTxs: new Set() }; o.amount = round2(o.amount + r.net); if (r.kind === 'item') { o.items = round2(o.items + r.net); o.count++; } else { o.rest = round2(o.rest + r.net); o.restTxs.add(r.tx.id); } m.set(k, o); };
  rows.forEach(r => {
    if (r.net < 0.005 && r.kind === 'rest') return;
    add(byCat, r.cat, r); if (r.sub) add(bySub, r.sub, r);
    if (r.kind !== 'item') return;
    const k = r.item.productId || r.item.name, p = byProduct.get(k) || { productId: r.item.productId || null, name: r.item.name, amount: 0, qty: 0, count: 0 };
    p.amount = round2(p.amount + r.net); p.qty = round2(p.qty + Number(r.item.qty || 1)); p.count++; byProduct.set(k, p);
  });
  const fin = (m) => { m.forEach(o => { o.restCount = o.restTxs.size; delete o.restTxs; }); return m; };
  fin(byCat); fin(bySub);
  return { rows, total: sum(rows, r => r.net), itemsTotal: sum(rows.filter(r => r.kind === 'item'), r => r.net), restTotal: sum(rows.filter(r => r.kind === 'rest'), r => r.net),
    estimated: rows.some(r => r.estimated > 0), byCat, bySub, categories: Array.from(byCat.values()).filter(c => c.amount > 0.004).sort((a, b) => b.amount - a.amount),
    products: Array.from(byProduct.values()).sort((a, b) => b.amount - a.amount) };
}

/* ---------- 9. المدن ----------
   الافتراضي (1.5.1): المدن المعتمدة فقط (الرقم الرسمي). اقتراح موقع الجوال غير المعتمد يدخل فقط مع mode = 'withGps'
   («تضمين اقتراحات الموقع»). «مدينتي الحالية» ما تعتبر حقيقة فما تدخل. */
function cityStats(store, cityId, period, track, mode) {
  if (track === 'products') {
    const ps = productSpend(store, period, { cityId, cityMode: mode });
    const txs = new Set(ps.rows.filter(r => r.net > 0.004).map(r => r.tx.id));
    return { cityId, track, total: ps.total, count: txs.size, avg: txs.size ? round2(ps.total / txs.size) : 0, categories: ps.categories.slice(0, 5), txIds: Array.from(txs), estimated: ps.estimated };
  }
  // العدد بالعملية الأصلية: الاسترداد المربوط ينقص شراءه وما ينعد عملية ثانية
  let total = 0; const ids = [], cats = new Map(), anchors = new Set(), gpsA = new Set();
  store.all('transactions').forEach(t => {
    if (period && !inSpendPeriod(store, t, period)) return;
    const c = cityOf(store, t, mode); if ((c.cityId || '__unknown') !== cityId) return;
    const ps = spendParts(store, t); if (!ps.length) return;
    let v = 0; ps.forEach(p => { v += p.amt; cats.set(p.cat, round2((cats.get(p.cat) || 0) + p.amt)); });
    if (Math.abs(v) < 0.005) return;
    total += v; ids.push(t.id); const aid = spendAnchor(store, t).id; anchors.add(aid); if (c.source === 'gps') gpsA.add(aid);
  });
  total = round2(total);
  return { cityId, track, total, count: anchors.size, avg: anchors.size ? round2(total / anchors.size) : 0, gpsCount: gpsA.size, txIds: ids,
    categories: Array.from(cats.entries()).map(([k, v]) => ({ categoryId: k, amount: v })).filter(x => x.amount > 0.004).sort((a, b) => b.amount - a.amount).slice(0, 5) };
}
function citiesSummary(store, period, mode) {
  const m = new Map();
  store.all('transactions').forEach(t => {
    if (period && !inSpendPeriod(store, t, period)) return;
    const ps = spendParts(store, t); if (!ps.length) return;
    const c = cityOf(store, t, mode).cityId || '__unknown', v = sum(ps, p => p.amt);
    if (Math.abs(v) < 0.005) return;
    const o = m.get(c) || { cityId: c, amount: 0, anchors: new Set() }; o.amount = round2(o.amount + v); o.anchors.add(spendAnchor(store, t).id); m.set(c, o);
  });
  return Array.from(m.values()).map(o => ({ cityId: o.cityId, amount: o.amount, count: o.anchors.size })).sort((a, b) => b.amount - a.amount);
}

/* ---------- 10. المقارنات ----------
   مساران ما ينخلطون: العمليات المالية (الإنفاق الحقيقي) أو المنتجات (الأغراض). المتوسط اليومي = الإجمالي ÷ عدد أيام الفترة
   (للفترة اللي ما انتهت: الأيام اللي مضت حتى اليوم). */
function periodSummary(store, p, track, today) {
  today = today || todayISO();
  const end = minD(p.end, today), days = p.start > today ? 0 : daysBetween(p.start, end) + 1;
  if (track === 'products') { const ps = productSpend(store, p); return { period: p, track, total: ps.total, days, daily: days ? round2(ps.total / days) : 0, categories: ps.categories.slice(0, 5), count: ps.rows.length, estimated: ps.estimated, open: p.end > today }; }
  const R = computePeriod(store, p);
  return { period: p, track, total: R.spend, days, daily: days ? round2(R.spend / days) : 0, categories: R.categories.filter(c => c.amount > 0).slice(0, 5).map(c => ({ categoryId: c.categoryId || '__none', amount: c.amount })), count: R.topTx.length, open: p.end > today, coverage: R.coverage };
}
function comparePeriodsFull(store, a, b, track, today) {
  const A = periodSummary(store, a, track, today), B = periodSummary(store, b, track, today);
  const diff = round2(B.total - A.total);
  return { a: A, b: B, diff, pct: A.total ? Math.round(diff / A.total * 1000) / 10 : null, dailyDiff: round2(B.daily - A.daily) };
}
function acrossPeriods(store, unit, n, track, today) {
  today = today || todayISO(); n = n || 6;
  let periods = [];
  if (unit === 'week') { let w = weekOf(today); for (let i = 0; i < n; i++) { periods.push(w); w = weekOf(addDays(w.start, -7)); } }
  else if (unit === 'month') { let [y, m] = today.split('-').map(Number); for (let i = 0; i < n; i++) { periods.push(monthPeriod(y, m)); m--; if (m < 1) { m = 12; y--; } } }
  else periods = listCycles(store, today).filter(c => c.start <= today).slice(0, n);
  const rows = periods.reverse().map(p => { const s = periodSummary(store, p, track, today); return Object.assign(s, { complete: p.end < today }); });
  const done = rows.filter(r => r.complete);
  return { unit, track, rows, average: done.length ? round2(sum(done, r => r.total) / done.length) : null, completeCount: done.length };
}

/* ---------- 11. العرض السنوي (يناير ← ديسمبر) ---------- */
function annualView(store, year) {
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const p = monthPeriod(year, m), R = computePeriod(store, p), nb = necessityBreakdown(store, p);
    months.push({ month: m, period: p, income: R.income, spend: R.spend, surplus: R.surplus, essential: nb.essential.amount, discretionary: nb.discretionary.amount, undefined: nb.undefined.amount,
      top: R.categories.filter(c => c.amount > 0).slice(0, 3).map(c => ({ categoryId: c.categoryId || '__none', amount: c.amount })), txCount: R.txCount });
  }
  months.forEach((x, i) => { const pv = i ? months[i - 1] : null; x.vsPrev = pv && pv.spend ? round2(x.spend - pv.spend) : null; x.vsPrevPct = pv && pv.spend ? Math.round((x.spend - pv.spend) / pv.spend * 1000) / 10 : null; });
  const yp = { start: `${year}-01-01`, end: `${year}-12-31`, kind: 'year' }, RY = computePeriod(store, yp);
  return { year, months, income: RY.income, spend: RY.spend, surplus: RY.surplus, topMerchants: RY.topMerchants.slice(0, 10), topCategories: RY.categories.filter(c => c.amount > 0).slice(0, 8) };
}

/* ---------- 12. مركز التنبيهات ----------
   التنبيه يُحسب من البيانات وقت العرض. جدول alertStates يحفظ بس الإخفاء (dismiss) والتأجيل (snooze) لكل تنبيه بمفتاحه،
   والمفتاح فيه الدورة أو الموعد، فما يتكرر نفس التنبيه. */
function computeAlerts(store, today) {
  today = today || todayISO();
  const list = [], cur = currentCycle(store, today), fm = (x) => Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const catName = (id) => id === '__none' ? 'بدون تصنيف' : id === '__person' ? 'تحويلات لأشخاص' : id === '__roundup' ? 'تقريب' : E.catName(store, id);
  if (cur) E.limitsStatus(store, cur).forEach(l => {
    if (l.level === 'ok') return;
    const nm = l.scope === 'total' ? 'الإنفاق الكلي' : l.basis === 'products' ? ((store.get('categories', l.categoryId) || {}).name || 'منتجات') + ' (منتجات)' : catName(l.categoryId);
    list.push({ id: `limit:${l.id}:${cur.start}:${l.level}`, kind: 'limit', level: l.level === 'over' ? 'high' : 'mid', title: l.level === 'over' ? `تجاوزت حد «${nm}»` : `وصلت ${Math.floor(l.pct)}% من حد «${nm}»`, body: `${fm(l.spent)} من ${fm(l.amount)}`, ref: { limitId: l.id } });
  });
  store.all('groups').filter(g => E.groupState(g, today) !== 'ended' && g.budget).forEach(g => { // 1.8.0: المخفية تنبه، والمنتهية (بزر أو بتاريخها) لا
    const s = E.groupStats(store, g.id); if (!s || !(s.level === 'over' || s.level === 'warn')) return;
    list.push({ id: `group:${g.id}:${s.level}`, kind: 'group', level: s.level === 'over' ? 'high' : 'mid', title: s.level === 'over' ? `تجاوزت ميزانية «${g.name}»` : `وصلت ${Math.floor(s.pct)}% من ميزانية «${g.name}»`, body: `${fm(s.spend)} من ${fm(s.budget)}`, ref: { groupId: g.id } });
  });
  upcomingCommitments(store, today, addDays(today, 3), today).forEach(u => list.push({ id: `due:${u.recurringId}:${u.date}`, kind: 'due', level: 'mid', title: u.overdue ? `التزام متأخر: ${u.name}` : `التزام قريب: ${u.name}`, body: `${fm(u.amount)} · ${u.date}`, ref: { recurringId: u.recurringId } }));
  store.all('recurring').filter(r => r.status === 'suggested').forEach(r => list.push({ id: `rec:${r.id}`, kind: 'recurring', level: 'low', title: recKnown(store, r) ? `نمط دفع لـ«${subjectName(store, r)}» — تعتمد الجدول؟` : `متكرر: ${subjectName(store, r)} — تضيفه التزام دائم؟`, body: `${CAD_L[r.cadence] || r.cadence} · ${fm(r.expectedAmount)} تقريبًا`, ref: { recurringId: r.id } }));
  // 1.7.1: الالتزامات الدائمة: ينتظر اعتماد مبلغه · تغيّر سعره (أكثر من الحد عن المعتمد) · أكثر من دفعة في نفس الدورة
  commitmentList(store, today).forEach(c => {
    if (c.status !== 'approved') list.push({ id: `capprove:${c.key}`, kind: 'commitApprove', level: 'mid', title: `«${c.name}» ينتظر اعتماد مبلغه`, body: `آخر فاتورة ${fm(c.suggest)}. ما ينحسب التزام لين تجاوب`, ref: { commitKey: c.key } });
    if (c.changed) list.push({ id: `cprice:${c.key}:${c.last.id}`, kind: 'commitPrice', level: 'mid', title: `تغيّر سعر «${c.name}»`, body: `آخر مبلغ ${fm(c.last.amount)}، والمعتمد ${fm(c.approved)}`, ref: { commitKey: c.key } });
    if (c.multi) list.push({ id: `cmulti:${c.key}:${c.multi.cycleStart}:${c.multi.count}`, kind: 'commitMulti', level: 'mid', title: `أكثر من دفعة لـ«${c.name}» في نفس الدورة`, body: `${c.multi.count === 2 ? 'دفعتين' : c.multi.count + ' دفعات'} في الدورة اللي تبدأ ${c.multi.cycleStart}`, ref: { commitKey: c.key } });
  });
  // 1.7.0: «الفترات»: عمليات سجّل الجوال لها مدينة غير مدينة الفترة (ما تتغير إلا بقرارك)
  (E.periodsList(store) || []).forEach(p => { if (!p.cityId) return; const n = E.periodConflicts(store, p).length; if (n) list.push({ id: `pcity:${p.id}:${n}`, kind: 'periodCity', level: 'low', title: `${n === 1 ? 'عملية' : n + ' عمليات'} موقعها مختلف عن مدينة الفترة`, body: `${p.from} ← ${p.to}`, ref: { periodId: p.id } }); });
  const hist = cur ? completeCycles(store, today, 3) : [];
  if (cur && hist.length >= 3) {
    const elapsed = daysBetween(cur.start, today) + 1;
    const curC = spendBetween(store, { start: cur.start, end: today }, allParts).byCat;
    const histC = hist.map(c => spendBetween(store, { start: c.start, end: minD(c.end, addDays(c.start, elapsed - 1)) }, allParts).byCat);
    curC.forEach((v, cat) => {
      if (cat === '__none') return; // 1.7.0: «رسوم» تصنيف عادي
      const med = median(histC.map(h => h.get(cat) || 0));
      if (v > med * 1.5 && v - med >= 100) list.push({ id: `rise:${cat}:${cur.start}`, kind: 'rise', level: 'mid', title: `ارتفاع غير معتاد في «${catName(cat)}»`, body: `${fm(v)} حتى اليوم، والمعتاد لنفس الأيام ${fm(med)}`, ref: { categoryId: cat } });
    });
    const fc = cycleForecast(store, today), normal = median(hist.map(c => spendBetween(store, c, allParts).amount));
    if (fc && fc.total > normal * 1.1 && fc.total - normal >= 200) list.push({ id: `fcst:${cur.start}`, kind: 'forecast', level: 'mid', title: 'التوقع يتجاوز صرفك المعتاد', body: `توقع نهاية الدورة ${fm(fc.total)}، والمعتاد ${fm(normal)}`, ref: {} });
  }
  if (cur) {
    const L = liquidity(store, today), up = upcomingCommitments(store, today, cur.end, today);
    const unreserved = sum(up.filter(u => !L.reserves.coveredRecurring.has(u.recurringId)), u => u.amount);
    if (L.known && unreserved > 0 && L.total < unreserved) list.push({ id: `liq:${cur.start}`, kind: 'liquidity', level: 'high', title: 'السيولة أقل من التزاماتك القادمة', body: `السيولة القابلة للصرف ${fm(L.total)}، والتزامات قبل نهاية الدورة ${fm(unreserved)}`, ref: {} });
  }
  const states = new Map(store.all('alertStates').map(s => [s.id, s])), nowIso = new Date().toISOString();
  list.forEach(a => { const s = states.get(a.id); a.hidden = !!(s && (s.dismissedAt || (s.snoozeUntil && s.snoozeUntil > nowIso))); a.snoozed = !!(s && s.snoozeUntil && s.snoozeUntil > nowIso); });
  const RANK = { high: 0, mid: 1, low: 2 };
  return list.sort((a, b) => RANK[a.level] - RANK[b.level]);
}
const CAD_L = { weekly: 'أسبوعي', monthly: 'شهري', yearly: 'سنوي' };
function dismissAlert(store, id) { store.put('alertStates', { id, dismissedAt: new Date().toISOString(), snoozeUntil: null }); store.touch(); }
function snoozeAlert(store, id, days) { store.put('alertStates', { id, dismissedAt: null, snoozeUntil: new Date(Date.now() + (days || 1) * 86400000).toISOString() }); store.touch(); }
function restoreAlert(store, id) { if (store.get('alertStates', id)) { store.remove('alertStates', id); store.touch(); } }

Object.assign(E, {
  median, completeCycles, variableParts, spendBetween, addRateExclusion, removeRateExclusion, isRateExcluded, cycleRates, historyRates, forecastRate,
  CAD, CAD_L, addCadence, detectRecurring, recIsCommitment, recIsFlagged, recKnown, commitCfg, setCommitCfg, COMMIT_RANGE, commitmentGroups, commitRemaining, commitStates, commitStateOf, commitCounted, commitLedger, commitCycles, syncCommitPlans, commitmentList, commitmentOf, commitApprove, commitPriceDecision, setCommitPay, setCommitAlert, defaultSplit, setCommitSplit, clearCommitMark, commitMultiDecision, commitAlertOf, payAmt, commitSubjKey: subjKey, migrateCommit171, syncRecurringAmount, liveLastDate, subjectName, recurringOfTx, confirmRecurring, dismissRecurring, setRecurringReserve, nextDue, upcomingCommitments,
  cycleForecast, saveReserve, deleteReserve, reservesTotal, liquidityClassOf, accountNow, cardNow, liquidity, setLiquidityClass,
  partAttr, undefinedSpend, necOfPart, necessityBreakdown, necessityTrendMonths, necessityTrendCycles, monthPeriod, eligibleParts, savingsOpportunities,
  itemRows, productSpend, cityStats, citiesSummary, periodSummary, comparePeriodsFull, acrossPeriods, annualView,
  computeAlerts, dismissAlert, snoozeAlert, restoreAlert,
});
if (typeof module !== 'undefined' && module.exports) module.exports = E;
})(typeof globalThis !== 'undefined' ? globalThis : this);
