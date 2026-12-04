/* قراءة رسائل البنوك — بدون أي اتصال
   1) فرز الرسالة: financial / otp / informational / unknown
   2) قراءة عامة لرسائل البنوك السعودية (المبلغ، الاتجاه، التاجر أو المستفيد، البطاقة، الحساب، التاريخ، الرصيد)
   3) تعلّم صيغة بنك جديدة من مثال واحد، وتطبيقها على الرسائل القادمة */
(function (root) {
'use strict';

/* ---------- التنظيف ---------- */
function norm(text) {
  return String(text == null ? '' : text)
    .replace(/[‎‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
    .replace(/٫/g, '.').replace(/٬/g, ',').replace(/\r\n?/g, '\n')
    .split('\n').map(l => l.replace(/[ \t ]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
/* ---------- فصل عدة رسائل ملصوقة (فكرة «مصروفي») ----------
   1) السطر الفاضي أولًا، وهو الأضمن.
   2) إذا ما فيه سطر فاضي: رسالة جديدة تبدأ عند سطر أوله كلمة نوع (شراء، حوالة، سحب…).
   3) أي مقطع ما فيه مبلغ ولا تاريخ ولا وقت يرجع يلتصق باللي قبله، عشان ما نقسم رسالة وحدة بالغلط.
   4) إذا الفصل مشكوك فيه نرجع تنبيهات، والواجهة تطلب تأكيد عدد الرسائل قبل المعالجة. */
const MSG_STARTERS = ['شراء', 'مشتريات', 'نقاط البيع', 'سحب', 'إيداع', 'ايداع', 'راتب', 'حوالة', 'حواله', 'تحويل', 'استرداد', 'مسترد', 'سداد', 'دفع', 'عملية', 'عمليه',
  'purchase', 'refund', 'pos', 'withdrawal', 'deposit', 'transfer', 'payment', 'رمز التحقق', 'رمز تحقق', 'otp'];
const SEG_AMT = new RegExp('\\d[\\d,]*\\.\\d{2}(?!\\d)|' + NUM_SRC() + '\\s*' + CUR_SRC() + '|' + CUR_SRC() + '\\s*\\d', 'i');
const SEG_DAY = /\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/;
const SEG_TIME = /\d{1,2}:\d{2}/;
function NUM_SRC() { return '\\d[\\d,]*(?:\\.\\d{1,3})?'; }
function CUR_SRC() { return '(?:SAR|SR|ر\\.?\\s?س|ريال|USD|EUR|AED|GBP|US\\$|\\$)'; }
function isStarterLine(line) {
  const n = String(line).toLowerCase().replace(/^[\s*•\-–:：.)(]+/, '');
  return MSG_STARTERS.some(w => { const j = n.indexOf(w); return j >= 0 && j <= 3; });
}
const hasAnchor = (g) => SEG_AMT.test(g) || SEG_DAY.test(g) || SEG_TIME.test(g);
// تنبيه لمقطع مشكوك فيه (يمكن فيه أكثر من رسالة)
function segWarn(g) {
  const lines = g.split('\n');
  const heads = lines.filter(isStarterLine).length;
  const dates = (g.match(/\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/g) || []).length;
  const amts = allAmounts(g).filter(a => a.value > 0);
  const main = amts.filter(a => !NOT_MAIN_AMOUNT.test(a.before)).length;
  if (heads > 1) return 'فيه أكثر من بداية رسالة';
  if (dates > 1) return 'فيه أكثر من تاريخ';
  if (main > 2 || amts.length > 4) return 'فيه مبالغ كثيرة';
  return '';
}
function splitDetails(text) {
  const t = norm(text);
  if (!t) return { parts: [], method: 'empty', warns: [] };
  let parts, method;
  if (/\n\s*\n/.test(t)) { parts = t.split(/\n\s*\n+/).map(s => s.trim()).filter(Boolean); method = 'blank'; }
  if (!parts || parts.length < 2) {
    const lines = t.split('\n'), starts = [];
    lines.forEach((l, i) => { if (isStarterLine(l)) starts.push(i); });
    if (starts.length < 2) { parts = [t]; method = 'single'; }
    else {
      const segs = [];
      for (let k = 0; k < starts.length; k++) segs.push(lines.slice(k === 0 ? 0 : starts[k], k + 1 < starts.length ? starts[k + 1] : lines.length).join('\n').trim());
      parts = [];
      segs.forEach(g => { if (!g) return; if (parts.length && !hasAnchor(g)) parts[parts.length - 1] += '\n' + g; else parts.push(g); });
      method = parts.length > 1 ? 'starters' : 'single';
    }
  }
  parts = parts.filter(s => s.length >= 8);
  const warns = parts.map(segWarn);
  // الفصل بكلمات البداية تخمين، فنطلب التأكيد دائمًا. والسطر الفاضي نطلب التأكيد فقط إذا فيه تنبيه
  const confirm = method === 'starters' || warns.some(Boolean);
  return { parts, method, warns, confirm };
}
function splitMessages(text) { return splitDetails(text).parts; }

/* ---------- الفرز ---------- */
// عبارات قوية فقط لرسائل الرموز (نفس قائمة الـ Script). كلمة مفردة ما تكفي.
const OTP_STRONG = [
  /رمز\s*(ال)?تحقق/, /كلمة\s*(ال)?مرور\s*(ل)?مرة\s*واحدة/, /كلمة\s*(ال)?سر\s*(ل)?مرة\s*واحدة/, /\bOTP\b/i,
  /verification\s*code/i, /لا\s*تشارك\s*(هذا\s*)?(ال)?رمز/, /login\s*code/i, /one[\s-]*time\s*(pass(word|code)|code)/i,
  /رمز\s*(ال)?دخول/, /رمز\s*تسجيل\s*(ال)?دخول/, /رمز\s*(ال)?تفعيل/, /activation\s*code/i, /security\s*code/i,
];
// مؤشرات ضعيفة: تخلي الرسالة «غير معروفة» للمراجعة بدل حذفها
const OTP_WEAK = /(رمز|كود|code|pin|passcode)/i;
const CUR = '(?:SAR|SR|ر\\.?\\s?س\\.?|ريال(?:ا|ًا)?|USD|EUR|AED|GBP|KWD|BHD|QAR|OMR|EGP|US\\$|\\$)';
const NUM = '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,3})?|\\d+(?:\\.\\d{1,3})?)';
const AMOUNT_RES = [
  new RegExp('(?:مبلغ|المبلغ|بمبلغ|قيمة|بقيمة|Amount|Amt)\\s*[:：]?\\s*(' + CUR + ')?\\s*' + NUM + '\\s*(' + CUR + ')?', 'i'),
  new RegExp('(' + CUR + ')\\s*' + NUM, 'i'),
  new RegExp(NUM + '\\s*(' + CUR + ')', 'i'),
];
const NOT_MAIN_AMOUNT = /(رصيد|الرصيد|balance|bal\b|متاح|المتاح|available|avail|الحد|limit|رسوم|fee|ضريبة|vat|المستحق|due)\s*[:：]?\s*$/i;
const FIN_VERB = /(شراء|مشتريات|سحب|إيداع|ايداع|حوالة|حواله|تحويل|سداد|دفع|خصم|استرداد|مسترد|راتب|قسط|purchase|payment|paid|transfer|withdraw|deposit|refund|debit|credit(?:ed)?\b|salary|POS|Apple\s?Pay|مدى|mada)/i;
const DECLINED = /(مرفوض|رفضت|رفض\s|declined|failed|لم\s*تتم|فشل|غير\s*ناجح|insufficient)/i;
const REMINDER = /(المبلغ\s*المستحق|الحد\s*الأدنى|الحد\s*الادنى|آخر\s*موعد|موعد\s*السداد|تاريخ\s*الاستحقاق\s*القادم|due\s*date|minimum\s*(amount\s*)?due|payment\s*due|will\s*be\s*deducted|سيتم\s*خصم)/i;
const DONE = /(تم\s|تمت|was\s|has\s*been|successful|بنجاح|completed)/i;
const INFO = /(عرض|خصم\s*خاص|تهانينا|تم\s*تحديث|تم\s*تفعيل|تم\s*إيقاف|تم\s*ايقاف|تنبيه\s*أمني|تم\s*تسجيل\s*الدخول|كشف\s*الحساب|تذكير|offer|promo|welcome|مرحب|تم\s*إصدار|تم\s*اصدار|تم\s*تغيير|logged\s*in)/i;

function extractAmount(t) {
  for (const re of AMOUNT_RES) {
    const g = new RegExp(re.source, 'gi'); let m;
    while ((m = g.exec(t))) {
      const before = t.slice(Math.max(0, m.index - 22), m.index);
      if (NOT_MAIN_AMOUNT.test(before)) continue;
      const num = m.find((x, i) => i > 0 && x && /^\d/.test(x));
      const cur = m.find((x, i) => i > 0 && x && !/^\d/.test(x));
      const value = Number(String(num).replace(/,/g, ''));
      if (!(value > 0)) continue;
      return { value: Math.round(value * 100) / 100, currency: normCur(cur), raw: m[0], index: m.index };
    }
  }
  return null;
}
function allAmounts(t) {
  const out = [], g = new RegExp('(' + CUR + ')\\s*' + NUM + '|' + NUM + '\\s*(' + CUR + ')', 'gi'); let m;
  while ((m = g.exec(t))) {
    const num = m[2] || m[3], cur = m[1] || m[4];
    out.push({ value: Number(String(num).replace(/,/g, '')), currency: normCur(cur), index: m.index, before: t.slice(Math.max(0, m.index - 22), m.index) });
  }
  return out;
}
// 1.7.1: فيه أي مبلغ بعملة في النص؟ (حتى لو مو المبلغ الرئيسي، مثل «المبلغ المستحق»)
function hasMoney(t) { const x = norm(t); return !!extractAmount(x) || allAmounts(x).some(a => a.value > 0) || /(?<![\d:/.\-])\d[\d,]*\.\d{2}(?![\d:/\-])/.test(x); }
function normCur(c) {
  if (!c) return 'SAR';
  if (/^(SAR|SR|ر|ريال)/i.test(c)) return 'SAR';
  if (/\$/.test(c)) return 'USD';
  return c.toUpperCase();
}

function classify(text, W) {
  const t = norm(text);
  if (OTP_STRONG.some(r => r.test(t))) return { cls: 'otp', code: 'otp', reason: 'عبارة رمز تحقق أو دخول' };
  const amt = extractAmount(t), verb = FIN_VERB.test(t) || !!(W && W.extraVerb && W.extraVerb.test(t)); // 1.6.1: الكلمات اللي أضفتها لنوع العملية تكفي
  if (amt && DECLINED.test(t)) return { cls: 'informational', code: 'declined', reason: 'عملية مرفوضة أو غير مكتملة' };
  if (amt && REMINDER.test(t) && !DONE.test(t)) return { cls: 'informational', code: 'reminder', reason: 'تذكير بمبلغ مستحق' };
  if (amt && verb) return { cls: 'financial', code: 'financial', reason: '' };
  if (OTP_WEAK.test(t) && /\b\d{4,8}\b/.test(t)) return { cls: 'unknown', code: 'otp_weak', reason: 'فيها رمز أو رقم قصير؛ تحتاج تأكيدك' };
  // 1.6.2: «فيها مبلغ بدون حركة» منفصلة عن «رسالة معلومات» عشان رسائل البنك الجديد من هالنوع تنعرض عليك
  if (INFO.test(t) || (amt && !verb)) return { cls: 'informational', code: INFO.test(t) ? 'info' : 'amount_no_verb', reason: amt ? 'فيها مبلغ بدون حركة' : 'رسالة معلومات' };
  return { cls: 'unknown', code: 'unknown', reason: 'ما تعرفت على نوعها' };
}

/* ---------- 1.6.1: كلمات قراءة الرسائل ----------
   مجموعات كلمات يقدر المستخدم يعدلها من «المزيد ← كلمات قراءة الرسائل»، ولها نسخ بالتاريخ (الرسالة تنقرأ بنسخة تاريخها).
   المطابقة: الحروف الكبيرة والصغيرة سوا، وأ/ا/إ/آ وة/ه وى/ي سوا، والمسافات مرنة. الكلمة الإنجليزية لازم تكون بداية كلمة
   (فـ POS ما تنطبق داخل deposited). كلمات رسائل الرمز (OTP) مقفلة وما تنعدل.
   ترتيب «نوع العملية» ثابت: أول مجموعة تنطبق تكسب. */
const WORD_GROUPS = [
  { key: 'card_payment', kind: 'family', dir: 'out', label: 'سداد بطاقة ائتمانية', words: ['سداد بطاق', 'سداد البطاق', 'سداد مستحقات بطاق', 'سداد مستحقات البطاق', 'credit card payment', 'card payment'] },
  { key: 'bill_payment', kind: 'family', dir: 'out', label: 'سداد فاتورة', words: ['سداد فاتور', 'فاتورة', 'SADAD', 'bill payment'] },
  { key: 'sms_refund', kind: 'family', dir: 'in', label: 'استرداد', words: ['استرداد', 'مسترد', 'إرجاع', 'refund', 'reversal', 'عكس عملية'] },
  { key: 'salary', kind: 'family', dir: 'in', label: 'راتب', words: ['إيداع راتب', 'راتب', 'salary', 'payroll'] },
  { key: 'sms_transfer_in', kind: 'family', dir: 'in', label: 'حوالة واردة', words: ['حوالة وارد', 'تحويل وارد', 'إيداع حوال', 'incoming transfer', 'transfer from', 'received transfer', 'حوالة داخلية وارد'] },
  { key: 'sms_transfer_out', kind: 'family', dir: 'out', label: 'حوالة صادرة', words: ['حوالة صادر', 'تحويل صادر', 'تحويل إلى', 'حوالة إلى', 'outgoing transfer', 'transfer to', 'سريع صادر', 'حوالة محلي', 'حوالة دولي'] },
  { key: 'sms_cash_withdrawal', kind: 'family', dir: 'out', label: 'سحب نقدي', words: ['سحب نقد', 'سحب من صراف', 'سحب من الصراف', 'صراف', 'ATM', 'cash withdrawal'] },
  { key: 'sms_cash_deposit', kind: 'family', dir: 'in', label: 'إيداع نقدي', words: ['إيداع نقد', 'cash deposit'] },
  { key: 'sms_purchase', kind: 'family', dir: 'out', label: 'شراء', words: ['شراء', 'مشتريات', 'نقاط بيع', 'نقاط البيع', 'POS', 'purchase', 'apple pay', 'mada pay', 'مدى', 'أونلاين', 'عبر إنترنت', 'عبر الإنترنت', 'online', 'ecommerce', 'e-commerce', 'دفع'] },
  { key: 'sms_debit', kind: 'family', dir: 'out', label: 'خصم (مبلغ طالع نوعه غير واضح)', words: ['خصم', 'مدين', 'debit', 'withdrawn'] },
  { key: 'sms_credit', kind: 'family', dir: 'in', label: 'إيداع (مبلغ داخل نوعه غير واضح)', words: ['إيداع', 'دائن', 'credit', 'deposited'], not: ['credit card'] },
  { key: 'm_applepay', kind: 'method', value: 'Apple Pay', label: 'وسيلة الدفع: Apple Pay', words: ['apple pay', 'أبل'] },
  { key: 'm_online', kind: 'method', value: 'Online', label: 'وسيلة الدفع: أونلاين', words: ['إنترنت', 'online', 'أونلاين', 'ecommerce', 'e-commerce'] },
  { key: 'l_merchant', kind: 'label', label: 'قبل اسم المحل', words: ['لدى', 'عند', 'التاجر', 'المتجر', 'Merchant', 'at'] },
  { key: 'l_merchant2', kind: 'label', label: 'قبل اسم المحل إذا ما لقى اللي فوق (للشراء والاسترداد)', words: ['من', 'في'] },
  { key: 'l_beneficiary', kind: 'label', label: 'قبل اسم المستفيد (حوالة صادرة)', words: ['إلى', 'لـ', 'المستفيد', 'اسم المستفيد', 'to', 'Beneficiary'] },
  { key: 'l_sender', kind: 'label', label: 'قبل اسم المرسل (حوالة واردة وراتب)', words: ['من', 'المرسل', 'اسم المرسل', 'from', 'Sender', 'By'] },
  { key: 'l_balance', kind: 'label', label: 'قبل الرصيد', words: ['الرصيد المتاح', 'الرصيد المتبقي', 'الرصيد', 'رصيد', 'Available Balance', 'Available Bal', 'Avail Balance', 'Avail Bal', 'Balance', 'Bal'] },
];
// مفتاح الكلمة لمنع التكرار: نفس قواعد المطابقة (الحروف الكبيرة والصغيرة، أ/ا/إ/آ، ة/ه، ى/ي في آخر الكلمة، والمسافات)،
// بدون ما يشيل الشرطة أو النقطة لأنها تفرق في المطابقة («e-commerce» غير «ecommerce»)
const wordKey = (w) => String(w || '').trim().toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى(?=\s|$)/g, 'ي').replace(/\s+/g, '');
function defaultWords() { const o = {}; WORD_GROUPS.forEach(g => { o[g.key] = { words: g.words.slice(), not: (g.not || []).slice() }; }); return o; }
const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// كلمة ← نمط: أ/ا/إ/آ سوا، ة/ه سوا، والياء والألف المقصورة في آخر الكلمة سوا. والمسافات مرنة.
// الكلمة اللي آخرها «ى» لازم تكون آخر الكلمة في الرسالة (عشان «مدى» ما تنطبق على «مدين» و«إلى» على «اليوم»)،
// واللي آخرها «ي» تنطبق مثل أي كلمة ثانية («حوالة محلي» تنطبق على «حوالة محلية»، مثل 1.6.0)
function flexPart(p) {
  let x = escRe(p).replace(/[اأإآ]/g, '[اأإآ]').replace(/[ةه]/g, '[ةه]');
  if (/ى$/.test(p)) x = x.slice(0, -1) + '[ىي](?![\\u0621-\\u064A])';
  else if (/ي$/.test(p)) x = x.slice(0, -1) + '[ىي]';
  return x;
}
const phraseSrc = (w) => String(w).trim().split(/\s+/).map(flexPart).join('\\s*');
function wordSrc(w) { const src = phraseSrc(w); return /^[a-z0-9]/i.test(String(w).trim()) ? '(?:^|[^a-z0-9])' + src : src; }
const altSrc = (list) => (list || []).map(w => String(w || '').trim()).filter(Boolean).sort((a, b) => b.length - a.length).map(phraseSrc).join('|');
const DEF_FAMILY_KEYS = new Set(WORD_GROUPS.filter(g => g.kind === 'family').flatMap(g => g.words).map(wordKey));
function compileWords(map) {
  const W = { family: [], method: {}, labels: {}, extraVerb: null }, extra = [];
  WORD_GROUPS.forEach(g => {
    const cur = (map && map[g.key]) || { words: g.words, not: g.not || [] };
    const list = (cur.words || []).filter(w => String(w || '').trim());
    // كلمات نوع العملية اللي أضفتها (مو من الافتراضية) تكفي عشان الرسالة تعتبر مالية. الافتراضية ما تغيّر الفرز عن 1.6.0
    if (g.kind === 'family') list.forEach(w => { if (!DEF_FAMILY_KEYS.has(wordKey(w))) extra.push(w); }); // كلمة افتراضية نقلتها لمجموعة ثانية ما تحسب جديدة
    if (g.kind === 'family') W.family.push({ key: g.key, dir: g.dir, re: list.length ? new RegExp('(?:' + list.map(wordSrc).join('|') + ')', 'i') : null, not: (cur.not || []).filter(w => String(w || '').trim()).length ? new RegExp(cur.not.map(wordSrc).join('|'), 'gi') : null });
    else if (g.kind === 'method') W.method[g.key] = list.length ? new RegExp('(?:' + list.map(wordSrc).join('|') + ')', 'i') : null;
    else W.labels[g.key] = altSrc(list) || '(?!)';
  });
  if (extra.length) W.extraVerb = new RegExp('(?:' + extra.map(wordSrc).join('|') + ')', 'i');
  return W;
}
const DEFAULT_W = compileWords(null);
const useW = (W) => W || DEFAULT_W;
// نوع العملية من الكلمات (أول مجموعة تنطبق)
function familyOf(t, W) {
  W = useW(W);
  for (const f of W.family) { if (!f.re) continue; const x = f.not ? t.replace(f.not, ' ') : t; if (f.re.test(x)) return f; }
  return null;
}
// وسيلة الدفع من الكلمات: Apple Pay ثم أونلاين، وإلا null
// شراء أونلاين حتى لو الدفع بـ Apple Pay (مثل «شراء إنترنت … مدى-ApplePay»)
function onlineByWords(t, W) { W = useW(W); return !!(W.method.m_online && W.method.m_online.test(t)); }
function methodByWords(t, W) { W = useW(W); if (W.method.m_applepay && W.method.m_applepay.test(t)) return 'Apple Pay'; if (W.method.m_online && W.method.m_online.test(t)) return 'Online'; return null; }

/* ---------- القراءة العامة ---------- */
const FAMILY_RULES = [
  ['card_payment', 'out', /(سداد\s*(ال)?بطاق|سداد\s*مستحقات\s*(ال)?بطاق|credit\s*card\s*payment|card\s*payment)/i],
  ['bill_payment', 'out', /(سداد\s*فاتور|فاتورة|SADAD|bill\s*payment)/i],
  ['sms_refund', 'in', /(استرداد|مسترد|إرجاع|ارجاع|refund|reversal|عكس\s*عملية)/i],
  ['salary', 'in', /(إيداع\s*راتب|ايداع\s*راتب|راتب|salary|payroll)/i],
  ['sms_transfer_in', 'in', /(حوال[ةه]\s*وارد|تحويل\s*وارد|إيداع\s*حوال|ايداع\s*حوال|incoming\s*transfer|transfer\s*from|received\s*transfer|حوال[ةه]\s*داخلية\s*وارد)/i],
  ['sms_transfer_out', 'out', /(حوال[ةه]\s*صادر|تحويل\s*صادر|تحويل\s*(إلى|الى)|حوال[ةه]\s*(إلى|الى)|outgoing\s*transfer|transfer\s*to|سريع\s*صادر|حوال[ةه]\s*محلي|حوال[ةه]\s*دولي)/i],
  ['sms_cash_withdrawal', 'out', /(سحب\s*نقد|سحب\s*من\s*(ال)?صراف|صراف|ATM|cash\s*withdrawal)/i],
  ['sms_cash_deposit', 'in', /(إيداع\s*نقد|ايداع\s*نقد|cash\s*deposit)/i],
  ['sms_purchase', 'out', /(شراء|مشتريات|نقاط\s*(ال)?بيع|POS|purchase|apple\s?pay|mada\s*pay|مدى|أونلاين|اونلاين|عبر\s*(ال)?إنترنت|عبر\s*(ال)?انترنت|online|e-?commerce|دفع)/i],
  ['sms_debit', 'out', /(خصم|مدين|debited|\bdebit\b|withdrawn)/i],
  ['sms_credit', 'in', /(إيداع|ايداع|دائن|credited|deposited|\bcredit\b(?!\s*card))/i],
];
const MASKED4 = /(?:[*xX•#]{1,}\s?(\d{4})\b|\b(\d{4})\s?[*xX•#]{1,})/g;
const ACC_KW = /(حساب|الحساب|account|acc\b|من\s*[:：]|IBAN|آيبان|ايبان)/i;
const CARD_KW = /(بطاق|card|مدى|mada|visa|فيزا|ماستر|master|apple|أبل|ابل|ائتمان|credit)/i;

function findLast4s(t) {
  const out = { card: null, account: null, others: [] }; let m;
  const g = new RegExp(MASKED4.source, 'g');
  while ((m = g.exec(t))) {
    const d = m[1] || m[2], before = t.slice(Math.max(0, m.index - 28), m.index);
    const isAcc = ACC_KW.test(before) && !CARD_KW.test(before.slice(-14));
    const isCard = CARD_KW.test(before);
    if (/SA\s*[*•]+\s*$/i.test(t.slice(Math.max(0, m.index - 6), m.index + 1))) { out.others.push({ d, kind: 'iban' }); continue; }
    if (isCard && !out.card) out.card = d; else if (isAcc && !out.account) out.account = d; else out.others.push({ d, kind: 'unknown' });
  }
  // آخر 4 أرقام بدون نجوم بعد كلمة «بطاقة» أو «حساب» مباشرة
  if (!out.card) { const c = t.match(/(?:بطاقة|البطاقة|card)\s*[:：]?\s*(\d{4})(?!\d)/i); if (c) out.card = c[1]; }
  if (!out.account) { const a = t.match(/(?:حساب|الحساب|account)\s*[:：]?\s*(\d{4})(?!\d)/i); if (a) out.account = a[1]; }
  return out;
}
function findDate(t) {
  let m, date = null, time = null;
  if ((m = t.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/))) date = ymd(+m[1], +m[2], +m[3]);
  else if ((m = t.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2}|\d{2})\b/))) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; date = ymd(y, +m[2], +m[1]) || ymd(y, +m[1], +m[2]); }
  if ((m = t.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*(AM|PM|am|pm|ص|م)(?![\p{L}]))?(?![\d:])/u))) {
    let h = +m[1]; const mi = +m[2], ap = m[3];
    if (ap && /PM|pm|م/.test(ap) && h < 12) h += 12; if (ap && /AM|am|ص/.test(ap) && h === 12) h = 0;
    if (h < 24 && mi < 60) time = String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
  }
  return { date, time };
}
/* ---------- شكل التاريخ في الرسالة (مستقل عن اسم البنك) ----------
   أول تاريخ رقمي في الرسالة + شكله: نوع الأجزاء (n = رقم أو رقمين، Y = أربعة أرقام) والفاصل،
   وموضع الوقت (قبل التاريخ T> أو بعده >T)، والكلمة اللي قبله. مثال: «في 19:03 26-09-28» = في|T>|n-n-n
   الترتيب (سنة-شهر-يوم وغيره) ما ينحفظ هنا؛ يختاره المستخدم مرة لكل شكل. */
const ORDER_L = { YMD: 'سنة-شهر-يوم', DMY: 'يوم-شهر-سنة', MDY: 'شهر-يوم-سنة' };
function ordersFor(pat) {
  const k = pat.replace(/[-/.]/g, '');
  return k === 'Ynn' ? ['YMD'] : k === 'nnY' ? ['DMY', 'MDY'] : ['DMY', 'MDY', 'YMD'];
}
function readParts(a, b, c, order) {
  let y, mo, d;
  if (order === 'YMD') { y = a; mo = b; d = c; } else if (order === 'DMY') { d = a; mo = b; y = c; } else if (order === 'MDY') { mo = a; d = b; y = c; } else return null;
  y = String(y).length <= 2 ? 2000 + Number(y) : Number(y);
  return ymd(y, Number(mo), Number(d));
}
function findDateToken(text) {
  const t = norm(text), g = /(^|[^\d])(\d{1,4})([-/.])(\d{1,2})\3(\d{1,4})(?!\d)/g; let m;
  while ((m = g.exec(t))) {
    const a = m[2], sep = m[3], b = m[4], c = m[5];
    const idx = m.index + m[1].length, end = idx + a.length + b.length + c.length + 2;
    let pat;
    if (a.length === 4 && c.length <= 2) pat = 'Y' + sep + 'n' + sep + 'n';
    else if (a.length <= 2 && c.length === 4) pat = 'n' + sep + 'n' + sep + 'Y';
    else if (a.length <= 2 && c.length <= 2) pat = 'n' + sep + 'n' + sep + 'n';
    else { g.lastIndex = m.index + m[0].length - c.length; continue; }
    const candidates = ordersFor(pat).map(o => ({ order: o, date: readParts(a, b, c, o) })).filter(x => x.date);
    if (!candidates.length) continue;
    const ls = t.lastIndexOf('\n', idx - 1) + 1, le0 = t.indexOf('\n', end), le = le0 < 0 ? t.length : le0;
    const before = t.slice(ls, idx), after = t.slice(end, le);
    let timePos = '', pre = before;
    const tb = before.match(/(\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM|am|pm|ص|م)?)[\s,،]*$/);
    if (tb) { timePos = 'T>'; pre = before.slice(0, tb.index); }
    else if (/^[\s,،\-]*(?:في|at|الساعة|الساعه)?\s*\d{1,2}:\d{2}/.test(after)) timePos = '>T';
    const w = pre.match(/([\p{L}]+)[\s:：\-–]*$/u);
    const prefix = w ? w[1].toLowerCase() : (pre.trim() ? '?' : '^');
    const sig = [prefix, timePos, pat].join('|');
    // مثال قصير حول التاريخ للعرض (الوقت والكلمة اللي قبله)
    let s0 = Math.max(ls, idx - 26); if (s0 > ls) { const sp = t.indexOf(' ', s0); s0 = sp >= 0 && sp < idx ? sp + 1 : idx; }
    let e0 = Math.min(le, end + 14); if (e0 < le) { const sp = t.lastIndexOf(' ', e0); e0 = sp > end ? sp : end; }
    const sample = (s0 > ls ? '… ' : '') + t.slice(s0, e0).trim() + (e0 < le ? ' …' : '');
    return { raw: t.slice(idx, end), a, b, c, sep, pat, sig, prefix, timePos, candidates, sample };
  }
  return null;
}
function readDateOrder(tok, order) { return tok ? readParts(tok.a, tok.b, tok.c, order) : null; }
function ymd(y, mo, d) {
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d)); if (dt.getUTCMonth() !== mo - 1) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
const STOP = '(?=\\n|$|\\s+(?:في|بتاريخ|تاريخ|on|at|بمبلغ|مبلغ|المبلغ|بطاقة|البطاقة|الرصيد|رصيد|الوقت|التاريخ|من\\s*حساب|عبر|via|SAR|ر\\.س)\\b|\\s*[؛;|]|\\s+\\d{1,2}[:/.-]\\d)';
function labeled(t, labels) {
  const re = new RegExp('(?:^|\\s|\\n)(?:' + labels + ')\\s*[:：]?\\s*(.+?)' + STOP, 'i');
  const m = t.match(re); if (!m) return null;
  const v = m[1].replace(/^[\s:：\-–]+|[\s:：\-–.,،]+$/g, '').trim();
  return v && v.length <= 80 && !/^[\d.,\s]+$/.test(v) ? v : null;
}
function parseGeneric(text, W) {
  W = useW(W);
  const t = norm(text), out = { parser: 'generic', missing: [] };
  const amt = extractAmount(t);
  if (amt) { out.grossAmount = amt.value; out.currency = amt.currency; }
  // مبلغ بعملة أجنبية مع مقابله بالريال
  const amts = allAmounts(t).filter(a => a.value > 0 && !NOT_MAIN_AMOUNT.test(a.before));
  const sar = amts.find(a => a.currency === 'SAR'), fx = amts.find(a => a.currency !== 'SAR');
  if (fx && sar) { out.grossAmount = sar.value; out.currency = 'SAR'; out.foreignAmount = fx.value; out.foreignCurrency = fx.currency; }
  else if (fx && !sar) { out.foreignAmount = fx.value; out.foreignCurrency = fx.currency; }
  const fam = familyOf(t, W);
  if (fam) { out.family = fam.key; out.direction = fam.dir; }
  if (out.family === 'sms_purchase' || out.family === 'sms_refund') { const pm = methodByWords(t, W); if (pm) out.paymentMethod = pm; }
  const l4 = findLast4s(t);
  if (l4.card) out.instrumentLast4 = l4.card;
  if (l4.account) out.accountLast4 = l4.account;
  if (!l4.card && !l4.account && l4.others.length) { if (out.family === 'sms_purchase') out.instrumentLast4 = l4.others[0].d; else out.accountLast4 = l4.others[0].d; }
  const dt = findDate(t); out.transactionDate = dt.date; out.time = dt.time;
  const bm = t.match(new RegExp('(?:' + W.labels.l_balance + ')\\s*[:：]?\\s*(?:' + CUR + ')?\\s*' + NUM, 'i'));
  if (bm) out.balanceAfter = Number(bm[1].replace(/,/g, ''));
  const rm = t.match(/(?:رقم\s*(ال)?مرجع|(ال)?مرجع|رقم\s*(ال)?عملية|Ref(?:erence)?\.?(?:\s*No\.?)?)\s*[:：]?\s*([A-Z0-9][A-Z0-9-]{5,})/i);
  if (rm) out.reference = rm[4];
  const fm = t.match(/(?:رسوم|Fees?)\s*[:：]?\s*(?:SAR|ر\.?\s?س)?\s*(\d+(?:\.\d{1,2})?)/i); if (fm) out.feeAmount = Number(fm[1]);
  const vm = t.match(/(?:ضريبة(?:\s*القيمة\s*المضافة)?|VAT)\s*[:：]?\s*(?:SAR|ر\.?\s?س)?\s*(\d+(?:\.\d{1,2})?)/i); if (vm) out.vatAmount = Number(vm[1]);
  const im = t.match(/\bSA\d{22}\b/i); if (im) out.iban = im[0].toUpperCase();
  const im2 = t.match(/SA\s*[*•x]+\s*(\d{4})/i); if (im2) out.beneficiaryLast4 = im2[1];
  // التاجر أو الطرف الآخر حسب نوع العملية
  if (out.family === 'sms_transfer_out') out.beneficiaryRaw = labeled(t, W.labels.l_beneficiary);
  else if (out.family === 'sms_transfer_in' || out.family === 'salary') out.counterpartyName = labeled(t, W.labels.l_sender);
  else out.merchantRaw = labeled(t, W.labels.l_merchant) || (out.family === 'sms_purchase' || out.family === 'sms_refund' ? labeled(t, W.labels.l_merchant2) : null);
  if (out.family === 'sms_transfer_out' && !out.beneficiaryLast4) { const bl = t.match(/(?:إلى|الى|to)[^\n]{0,40}?[*•x]+\s?(\d{4})/i); if (bl) out.beneficiaryLast4 = bl[1]; } // نفس 1.6.0
  // 1.8.9: «لـ فلان» وبعده (في نفس السطر أو اللي بعده) «لحساب *1234» = حساب المستفيد، مو حسابك
  if (out.family === 'sms_transfer_out' && !out.beneficiaryLast4) { const bl = t.match(/(?:^|\s)لـ\s*[^\n*•]{1,60}?\s*(?:لل?|إلى\s*|الى\s*)?حساب\s*[:：]?\s*[*•xX]+\s?(\d{4})(?!\d)/); if (bl) out.beneficiaryLast4 = bl[1]; }
  if (out.family === 'sms_transfer_out' && out.beneficiaryLast4 && out.accountLast4 === out.beneficiaryLast4) delete out.accountLast4;
  if (!out.grossAmount) out.missing.push('amount');
  if (!out.direction) out.missing.push('direction');
  out.ok = out.missing.length === 0;
  return out;
}

/* ---------- تعلّم صيغة من مثال ----------
   لكل حقل نحفظ السياق قبله وبعده (داخل نفس السطر) بدل Regex جامد، ومعه رقم السطر كبديل.
   الأرقام داخل السياق تُعامل كشكل (أي رقم يطابق أي رقم) لأنها تتغير من رسالة لرسالة. */
// 1.8.9: benLast4 = آخر 4 لحساب الطرف الثاني في الحوالة (المستفيد في الصادرة، والمرسل في الواردة)، مو حسابك
const FIELD_TYPE = { amount: 'number', balance: 'number', fee: 'number', cardLast4: 'last4', accountLast4: 'last4', benLast4: 'last4', merchant: 'text', beneficiary: 'text', counterparty: 'text', date: 'date', time: 'time', method: 'text' };
/* التاريخ والوقت ووسيلة الدفع (اختيارية في التعليم، مثل «مصروفي").
   التاريخ الملتبس (مثل 05/09/26) يختار المستخدم ترتيبه مرة وحدة وينحفظ مع الصيغة. */
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const DATE_TOKEN = /(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})|(\d{1,2})[\s\-/]*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s\-/,]*(\d{2,4})/i;
const TIME_TOKEN = /(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm|صباحا|صباحًا|مساء|مساءً|ص|م)?(?![\p{L}\d])/iu;
function dateCands(v) {
  const res = [], s = norm(v);
  const add = (o, y, mo, d) => { y = +y; if (y < 100) y += 2000; const r = y >= 2000 && y <= 2100 ? ymd(y, +mo, +d) : null; if (r) res.push({ o, date: r }); };
  const m = s.match(DATE_TOKEN); if (!m) return res;
  if (m[1]) {
    const a = m[1], b = m[2], c = m[3];
    if (a.length === 4) add('YMD', a, b, c);
    else if (c.length === 4) { add('DMY', c, b, a); add('MDY', c, a, b); }
    else { add('DMY', c, b, a); add('MDY', c, a, b); add('YMD', a, b, c); }
  } else add('TXT', m[6], MON[m[5].toLowerCase().slice(0, 3)], m[4]);
  return res;
}
// التواريخ المختلفة فعلًا (إذا أكثر من وحدة، المستخدم يختار)
function dateChoices(v) { const seen = new Map(); dateCands(v).forEach(c => { if (!seen.has(c.date)) seen.set(c.date, c); }); return Array.from(seen.values()); }
function parseDateOrder(v, order, strict) { const cs = dateCands(v); if (!cs.length) return null; const f = cs.find(c => c.o === order); if (strict && order && !f) return null; return (f || cs[0]).date; }
// شكل كتابة التاريخ (مكان السنة والفواصل): الصيغة الثابتة تقبل نفس الشكل بس
function dateLayout(v) {
  const m = norm(v).match(DATE_TOKEN); if (!m) return null;
  if (!m[1]) return 'TXT';
  const sep = (m[0].match(/[-/.]/) || ['-'])[0];
  return (m[1].length === 4 ? 'Y' : 'n') + sep + 'n' + sep + (m[3].length === 4 ? 'Y' : 'n');
}
function parseTime(v) {
  const m = norm(v).match(TIME_TOKEN); if (!m) return null;
  let h = +m[1]; const mi = +m[2], ap = m[3];
  if (ap) { const pm = /^(pm|م|مساء)/i.test(ap); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
  return h < 24 && mi < 60 ? String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0') : null;
}
// وسيلة الدفع من النص اللي حدده المستخدم
function methodOf(v, W) {
  const t = String(v || '');
  const byW = methodByWords(t, W); if (byW) return byW; // 1.6.1: كلماتك لـ Apple Pay والأونلاين
  if (/(سداد|فاتور|sadad|bill)/i.test(t)) return 'Bill Payment';
  if (/(حوال|تحويل|transfer)/i.test(t)) return 'Bank Transfer';
  if (/(نقد|كاش|cash|صراف|atm)/i.test(t)) return 'Cash';
  if (/(نقاط\s*(ال)?بيع|pos|مدى|mada|شراء|بطاق|card|visa|فيزا|ماستر)/i.test(t)) return 'POS';
  return 'Other';
}
const shape = (x) => String(x).replace(/\d/g, '0');
const lineOf = (t, pos) => t.slice(0, pos).split('\n').length - 1;
function wordsOf(t) { return Array.from(new Set((norm(t).match(/[\p{L}]{3,}/gu) || []).map(w => w.toLowerCase()))); }
function locateValue(t, key, val, taken) {
  const free = (a, b) => !taken.some(([x, y]) => a < y && b > x);
  const v = String(val == null ? '' : val).trim(); if (!v) return null;
  if (FIELD_TYPE[key] === 'number') {
    // 1.7.1: الرقم اللي جنبه عملة أولى من رقم يشبهه (مثل آخر 4 أرقام البطاقة)، والرقم اللي يبدأ بصفر مو مبلغ
    const target = Number(v.replace(/,/g, '')); const g = /\d[\d,]*(?:\.\d+)?/g; let m, first = null;
    const CUR = '(?:sar|usd|eur|gbp|aed|kwd|bhd|qar|omr|egp|ريال|ر\\.س|ر\\.س\\.|دولار|درهم)';
    const before = new RegExp(CUR + '[ \\t:]*$', 'i'), after = new RegExp('^[ \\t]*' + CUR, 'i');
    while ((m = g.exec(t))) {
      const a = m.index, b = a + m[0].length;
      if (Number(m[0].replace(/,/g, '')) !== target || !free(a, b)) continue;
      if (/^0\d/.test(m[0]) || /[\d*•]/.test(t[a - 1] || '') || /[*•]/.test(t[b] || '')) continue;
      if (before.test(t.slice(Math.max(0, a - 12), a)) || after.test(t.slice(b, b + 12))) return [a, b];
      if (!first) first = [a, b];
    }
    return first;
  }
  if (FIELD_TYPE[key] === 'last4') {
    const g = new RegExp('(?<!\\d)' + v.replace(/\D/g, '') + '(?!\\d)', 'g'); let m;
    while ((m = g.exec(t))) if (free(m.index, m.index + 4)) return [m.index, m.index + 4];
    return null;
  }
  // 1.7.1: الاسم ممكن يتكرر داخل كلمة ثانية (مثل «Apple» داخل «Apple Pay»): نختار المكان اللي كلمة كاملة، وبعد «من/لدى/إلى»، وآخر السطر
  const low = t.toLowerCase(), needle = v.toLowerCase(); let best = null, bs = -1, from = 0, i;
  const edge = (c) => !c || !/[\p{L}\d]/u.test(c);
  while ((i = low.indexOf(needle, from)) >= 0) {
    from = i + 1; const b = i + v.length; if (!free(i, b)) continue;
    let sc = 0;
    if (edge(t[i - 1]) && edge(t[b])) sc += 2;
    if (/(?:^|[\s:،,])(?:من|لدى|لدي|عند|إلى|الى|الي|لـ|المتجر|التاجر|المستفيد|from|to|at|merchant)[ \t]*:?[ \t]*$/i.test(t.slice(Math.max(0, i - 16), i))) sc += 3;
    if (!t[b] || t[b] === '\n') sc += 1;
    if (sc > bs) { bs = sc; best = [i, b]; }
  }
  return best;
}
// fields: لكل حقل إما {start,end} (من تحديد المستخدم في النص) أو القيمة كنص
function learnTemplate(text, fields, meta) {
  meta = meta || {};
  const t = norm(text), lines = t.split('\n'), spans = [], notFound = [];
  Object.keys(FIELD_TYPE).forEach(k => {
    const f = fields[k]; if (f == null || f === '') return;
    let pos = null;
    if (typeof f === 'object' && f.start != null) pos = [f.start, f.end];
    else pos = locateValue(t, k, f, spans.map(x => [x.a, x.b]));
    if (pos) spans.push({ k, a: pos[0], b: pos[1] }); else notFound.push(k);
  });
  if (notFound.length) return { error: 'not_found', fields: notFound };
  if (!spans.some(x => x.k === 'amount')) return { error: 'no_amount' };
  const valueSet = spans.map(x => t.slice(x.a, x.b).toLowerCase());
  const fieldsOut = {}, sorted = spans.slice().sort((p, q) => p.a - q.a);
  sorted.forEach((x, idx) => {
    const li = lineOf(t, x.a), lineStart = t.lastIndexOf('\n', x.a - 1) + 1, lineEnd = (t.indexOf('\n', x.b) + 1 || t.length + 1) - 1;
    // السياق = النص الثابت بين هذا الحقل والحقل اللي قبله/بعده (بدون قيم الحقول الثانية)
    const prev = sorted[idx - 1], next = sorted[idx + 1];
    const from = prev && prev.b > lineStart ? prev.b : lineStart, to = next && next.a < lineEnd ? next.a : lineEnd;
    const before = t.slice(from, x.a), after = t.slice(x.b, to);
    const alone = !(prev && lineOf(t, prev.a) === li) && !(next && lineOf(t, next.a) === li);
    fieldsOut[x.k] = { type: FIELD_TYPE[x.k], line: li, order: idx, before: before.slice(-16), after: after.slice(0, 10), alone, linePrefix: alone ? t.slice(lineStart, x.a) : '', lineSuffix: alone ? t.slice(x.b, lineEnd) : '' };
  });
  // التاريخ: لازم يكون تاريخ مقروء، وإذا ملتبس لازم يكون ترتيبه محدد
  const dSpan = spans.find(x => x.k === 'date');
  if (dSpan) {
    const ch = dateChoices(t.slice(dSpan.a, dSpan.b));
    if (!ch.length) return { error: 'bad_date' };
    const order = meta.dateOrder || (ch.length === 1 ? ch[0].o : null);
    if (!order) return { error: 'date_order', choices: ch };
    fieldsOut.date.dateOrder = order;
  }
  const tSpan = spans.find(x => x.k === 'time');
  if (tSpan && !parseTime(t.slice(tSpan.a, tSpan.b))) return { error: 'bad_time' };
  const signature = wordsOf(t).filter(w => !valueSet.some(v => v.includes(w))).slice(0, 30);
  if (signature.length < 2) return { error: 'too_generic' };
  const tpl = { kind: 'sms', version: 2, fields: fieldsOut, lineCount: lines.length, signature, family: meta.family, direction: meta.direction, bank: meta.bank || null, sender: meta.sender || null };
  const test = applyTemplate(tpl, t);
  if (!test || !test.ok || Math.abs(test.grossAmount - Number(t.slice(spans.find(x => x.k === 'amount').a, spans.find(x => x.k === 'amount').b).replace(/,/g, ''))) > 0.001) return { error: 'self_test_failed' };
  return { template: tpl, preview: test };
}
function valid(type, v, f) {
  v = String(v || '').trim();
  if (type === 'date') { if (f && f.strict && f.datePat && dateLayout(v) !== f.datePat) return null; return parseDateOrder(v, f && f.dateOrder, !!(f && f.strict)); }
  if (type === 'time') return parseTime(v);
  if (type === 'number') { const n = Number(v.replace(/,/g, '')); return (f && f.strict ? /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/ : /^\d[\d,]*(\.\d+)?$/).test(v) && n >= 0 ? n : null; }
  if (type === 'last4') { const d = v.replace(/[^\d]/g, ''); return d.length === 4 ? d : null; }
  return v && v.length <= 80 ? v.replace(/^[\s:：\-–]+|[\s:：\-–.,،]+$/g, '') || null : null;
}
// شكل القيمة لكل نوع (بعد السياق اللي قبلها)
const VALUE_AT = {
  number: /^\s*[\d,]+(?:\.\d+)?/, last4: /^\s*[*•x#]*\s*\d{4}/,
  date: new RegExp('^\\s*(?:' + DATE_TOKEN.source + ')(?:\\s+\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\s*(?:am|pm|ص|م|صباحا|مساء))?)?', 'i'),
  time: /^\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:am|pm|AM|PM|صباحا|مساء|ص|م)(?![\p{L}]))?/u,
};
// يبحث عن الحقل بعد موضع start (الحقول تنقرأ بالترتيب اللي كانت عليه في المثال)
function extractField(t, lines, f, start) {
  const st = shape(t);
  const cut = (a, eol) => {
    let b = eol;
    if (f.after) { const j = st.indexOf(shape(f.after), a); if (j >= 0 && j <= eol) b = j; }
    if (f.type !== 'text') { const m = t.slice(a, b).match(VALUE_AT[f.type]); b = m ? a + m[0].length : a; }
    return b;
  };
  // 1) السياق قبل وبعد
  if (f.before && f.before.trim()) {
    let from = start || 0;
    while (true) {
      const i = st.indexOf(shape(f.before), from); if (i < 0) break;
      const a = i + f.before.length, eol = t.indexOf('\n', a) < 0 ? t.length : t.indexOf('\n', a), b = cut(a, eol);
      const v = valid(f.type, t.slice(a, b), f); if (v != null) return { value: v, raw: t.slice(a, b), via: 'context', end: b };
      from = i + 1;
    }
  } else if (f.after && f.after.trim()) {
    // الحقل في بداية السطر: نقرأ من بداية السطر لين السياق اللي بعده
    const lnStart = t.split('\n').slice(0, f.line).join('\n').length + (f.line ? 1 : 0);
    const a = Math.max(start || 0, lnStart), eol = t.indexOf('\n', a) < 0 ? t.length : t.indexOf('\n', a), b = cut(a, eol);
    const v = valid(f.type, t.slice(a, b), f); if (v != null) return { value: v, raw: t.slice(a, b), via: 'context', end: b };
  }
  // 2) رقم السطر (إذا الحقل كان لحاله في سطره): نشيل نفس البادئة واللاحقة
  const ln = lines[f.line];
  if (ln != null && f.alone) {
    let seg = ln;
    const pre = shape(f.linePrefix || ''), suf = shape(f.lineSuffix || '');
    if (pre && shape(seg).startsWith(pre)) seg = seg.slice(pre.length);
    else if (pre && pre.trim()) { const lab = pre.replace(/[\s:：]+$/, ''); const k = shape(seg).indexOf(lab); if (k >= 0) seg = seg.slice(k + lab.length).replace(/^[\s:：]+/, ''); }
    if (suf && shape(seg).endsWith(suf)) seg = seg.slice(0, seg.length - suf.length);
    if (f.type === 'number') { const m = seg.match(/[\d,]+(?:\.\d+)?/); seg = m ? m[0] : ''; }
    if (f.type === 'last4') { const m = seg.match(/\d{4}/); seg = m ? m[0] : ''; }
    if (f.type === 'date' || f.type === 'time') { const m = seg.match(f.type === 'date' ? DATE_TOKEN : TIME_TOKEN); seg = m ? seg.slice(m.index) : ''; }
    const v = valid(f.type, seg, f); if (v != null) return { value: v, raw: seg, via: 'line', end: null };
  }
  return null;
}
// مدى تطابق الرسالة مع الصيغة (نسبة كلمات الصيغة الموجودة في الرسالة)
function templateScore(tpl, text) {
  const w = new Set(wordsOf(text)); if (!tpl.signature || !tpl.signature.length) return 0;
  return tpl.signature.filter(x => w.has(x)).length / tpl.signature.length;
}
function applyTemplate(tpl, text, W) {
  const t = norm(text), lines = t.split('\n');
  const out = { parser: 'template', family: tpl.family, direction: tpl.direction, currency: 'SAR', missing: [], via: {} };
  let pos = 0;
  Object.entries(tpl.fields || {}).sort((x, y) => (x[1].order || 0) - (y[1].order || 0)).forEach(([k, f]) => {
    const r = extractField(t, lines, f, pos) || (pos ? extractField(t, lines, f, 0) : null);
    if (!r) { out.missing.push(k); return; }
    if (r.end != null) pos = r.end;
    out.via[k] = r.via;
    if (k === 'amount') out.grossAmount = r.value; else if (k === 'balance') out.balanceAfter = r.value; else if (k === 'fee') out.feeAmount = r.value;
    else if (k === 'cardLast4') out.instrumentLast4 = r.value; else if (k === 'accountLast4') out.accountLast4 = r.value;
    else if (k === 'merchant') out.merchantRaw = r.value; else if (k === 'beneficiary') out.beneficiaryRaw = r.value; else if (k === 'counterparty') out.counterpartyName = r.value;
    else if (k === 'date') { out.transactionDate = r.value; const tm = parseTime(r.raw || ''); if (tm && !out.time) out.time = tm; }
    else if (k === 'time') out.time = r.value;
    else if (k === 'method') { out.methodRaw = r.value; out.paymentMethod = methodOf(r.value, W); }
  });
  // اللي ما تحدد في الصيغة يكمله القارئ العام
  const dt = findDate(t); if (!out.transactionDate) out.transactionDate = dt.date; if (!out.time) out.time = dt.time;
  out.ok = out.grossAmount > 0 && !!out.direction;
  return out;
}


/* ---------- 1.7.1: الصيغ الثابتة (مطابقة صارمة، بدون تخمين) ----------
   الصيغة = «هيكل» الرسالة سطر بسطر: نص ثابت + خانات المتغيرات اللي حددها المستخدم (المبلغ، التاريخ، المحل…).
   الرسالة تطابق الصيغة بس إذا نفس عدد السطور ونفس النص الثابت بنفس الترتيب: سطر زايد أو كلمة ثابتة جديدة = شكل جديد.
   الأرقام داخل النص الثابت ما تنحفظ: أي رقم يطابق أي رقم (№)، ويطابق الرقم المخفي كمان. ونجوم الإخفاء (• أو *) تطابق بعض.
   parts: [[{l: نص ثابت} | {f: الحقل, t: نوعه}]]. «skip» = نص يتغير وما يهم (مثل رقم مرجع). */
const NUM_MARK = '№';
// الخانات: الرقم بفواصل آلاف صحيحة بس (1,250.50)، و«نص يتغير» = نفس عدد الكلمات اللي حددتها (ما يبلع جملة زايدة)
const SLOT_SRC = {
  number: '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)(?![\\d,]*\\d)',
  last4: '(\\d{4})(?!\\d)',
  date: '((?:\\d{1,4}[-/.]\\d{1,2}[-/.]\\d{1,4})|(?:\\d{1,2}[\\s\\-/]*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\\s\\-/,]*\\d{2,4}))(?!\\d)',
  time: '(\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\s*(?:am|pm|صباحا|صباحًا|مساء|مساءً|ص|م)(?![\\p{L}]))?)',
  text: '(\\S(?:.*?\\S)?)',
};
const skipSrc = (n) => '(?:\\S+' + (n > 1 ? '(?:\\s+\\S+){' + (n - 1) + '}' : '') + ')';
const VALUE_IN = { number: /\d[\d,]*(?:\.\d+)?/, last4: /\d{4}(?!\d)/, date: DATE_TOKEN, time: TIME_TOKEN };
const typeOfField = (k) => (k === 'skip' ? 'skip' : FIELD_TYPE[k] || null);
const fmtLines = (t) => norm(t).split('\n').map(l => l.trim()).filter(Boolean);
// النص الثابت: الأرقام = أي رقم (№)، ونجوم الإخفاء تتوحد. المسافة على طرف النص (جنب خانة) تنحفظ: لازم تكون موجودة في الرسالة
function litNorm(x) { return String(x).replace(/\d[\d,.]*\d|\d/g, NUM_MARK).replace(/[•*]+/g, '•').replace(/\s+/g, ' '); }
function litSrc(l) {
  let out = '';
  for (const ch of String(l)) {
    // 1.8.1: الرقم في النص الثابت يطابق كمان نفس الرقم وهو مخفي (••••12، 5••••1234): صيغة تعلّمت قبل توسيع الإخفاء تبقى تطابق رسائلها
    if (ch === NUM_MARK) out += '(?<![\\d.,])(?:\\d[\\d,.]*(?!\\d)|\\d{0,2}[•*]+\\d*(?!\\d))';
    else if (ch === '•') out += '[•*]+';
    else if (ch === ' ') out += '\\s+';
    else if (/[اأإآ]/.test(ch)) out += '[اأإآ]';
    else if (/[ةه]/.test(ch)) out += '[ةه]';
    else if (/[ىي]/.test(ch)) out += '[ىي]';
    else out += escRe(ch);
  }
  return out;
}
// المتغيرات الرقمية والتاريخ والوقت: الخانة = الرقم نفسه داخل الكلمة المحددة، والباقي نص ثابت (مثل «**1234» أو «SAR250.00»)
function refineSpan(t, sp) {
  const type = typeOfField(sp.k); if (!type) return null;
  if (type === 'text' || type === 'skip') return sp.b > sp.a ? sp : null;
  const m = t.slice(sp.a, sp.b).match(VALUE_IN[type]); if (!m) return null;
  const out = { k: sp.k, a: sp.a + m.index, b: sp.a + m.index + m[0].length };
  // الوقت: «ص/م» أو AM/PM اللي بعده جزء منه (حتى لو كلمة لحالها)، عشان 10:54PM ما تنقرأ 10:54 الصبح
  if (type === 'time' && !/(am|pm|صباحا|صباحًا|مساء|مساءً|ص|م)\s*$/i.test(m[0])) { const x = t.slice(out.b).match(/^[ \t]*(am|pm|صباحا|صباحًا|مساء|مساءً|ص|م)(?![\p{L}\d])/iu); if (x) out.b += x[0].length; }
  return out;
}
function buildParts(t, spans) {
  const out = []; let off = 0;
  t.split('\n').forEach(line => {
    const ls = off, le = off + line.length; off = le + 1;
    if (!line.trim()) return;
    const parts = []; let pos = ls;
    spans.filter(sp => sp.a >= ls && sp.b <= le).forEach(sp => {
      let lit = litNorm(t.slice(pos, sp.a)); if (!parts.length) lit = lit.replace(/^ +/, '');
      if (lit) parts.push({ l: lit });
      const type = typeOfField(sp.k), part = { f: sp.k, t: type };
      if (type === 'skip') part.n = Math.max(1, t.slice(sp.a, sp.b).trim().split(/\s+/).length);
      parts.push(part); pos = sp.b;
    });
    const tail = litNorm(t.slice(pos, le)).replace(/ +$/, ''); const tl = parts.length ? tail : tail.replace(/^ +/, ''); if (tl) parts.push({ l: tl });
    out.push(parts);
  });
  return out;
}
// بصمة الشكل (للتجميع والمقارنة): النص الثابت بعد توحيد الحروف + نوع كل خانة
function shapeSigOf(parts) {
  return (parts || []).map(ps => ps.map(p => p.l != null ? p.l.trim().toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي') : '{' + p.t + '}').filter(x => x !== '').join(' ')).join('\n');
}
const FMT_C = new Map();
const FMT_MAX_LINE = 300, FMT_MAX_TEXT = 2400; // أطول من كذا مو رسالة بنكية عادية: ما تطابق أي صيغة (تروح المراجعة)
function compileFormat(tpl) {
  const key = JSON.stringify(tpl.parts || []);
  if (!FMT_C.has(key)) {
    if (FMT_C.size > 400) FMT_C.delete(FMT_C.keys().next().value);
    FMT_C.set(key, (tpl.parts || []).map(ps => {
      const keys = [], src = ps.map(p => { if (p.l != null) return litSrc(p.l); if (p.t === 'skip') return skipSrc(p.n || 1); keys.push(p.f); return SLOT_SRC[p.t] || SLOT_SRC.text; }).join('');
      return { re: new RegExp('^' + src + '$', 'iu'), keys };
    }));
  }
  return FMT_C.get(key);
}
const fmtLiteralLen = (tpl) => (tpl.parts || []).reduce((s, ps) => s + ps.reduce((a, p) => a + (p.l != null ? p.l.trim().length : 0), 0), 0);
// يرجع قيم الخانات إذا الرسالة تطابق الصيغة بالضبط، وإلا null.
// خانة النص (اسم المحل مثلًا) ما تبلع كلام زايد فيه مبلغ بعملة (مثل «رسوم SAR 5.00»)، والرسالة اللي فيها «مرفوضة/فشل» ما تطابق صيغة مثالها ما فيه: شكل جديد
function matchFormat(tpl, text) {
  if (!tpl || !Array.isArray(tpl.parts) || !tpl.parts.length) return null;
  const t = norm(text); if (t.length > FMT_MAX_TEXT) return null;
  const lines = fmtLines(t); if (lines.some(l => l.length > FMT_MAX_LINE)) return null;
  let C; try { C = compileFormat(tpl); } catch (e) { return null; }
  if (lines.length !== C.length) return null;
  const vals = {};
  try {
    for (let i = 0; i < C.length; i++) { const m = C[i].re.exec(lines[i]); if (!m) return null; C[i].keys.forEach((k, j) => { vals[k] = m[j + 1]; }); }
  } catch (e) { return null; }
  for (const k of Object.keys(vals)) if (FIELD_TYPE[k] === 'text' && k !== 'method' && allAmounts(vals[k]).length) return null;
  if (DECLINED.test(t) && !tpl.declined) return null;
  return vals;
}
// مواضع متغيرات الصيغة داخل رسالة تطابقها (لصفحة التعديل: نفس تحديدك السابق على هالرسالة). null لو ما تطابق
function formatSpansIn(tpl, text) {
  const t = norm(text); if (!matchFormat(tpl, t)) return null;
  const out = { spans: {}, skips: [] }; let off = 0, li = 0;
  try {
    for (const line of t.split('\n')) {
      const ls = off; off += line.length + 1; if (!line.trim()) continue;
      const ps = tpl.parts[li++], keys = [];
      const src = ps.map(p => { if (p.l != null) return litSrc(p.l); keys.push(p.t === 'skip' ? 'skip' : p.f); return p.t === 'skip' ? '(' + skipSrc(p.n || 1) + ')' : (SLOT_SRC[p.t] || SLOT_SRC.text); }).join('');
      const m = new RegExp('^' + src + '$', 'iud').exec(line); if (!m || !m.indices) return null;
      keys.forEach((k, j) => { const ix = m.indices[j + 1]; if (!ix) return; const r = [ls + ix[0], ls + ix[1]]; if (k === 'skip') out.skips.push(r); else out.spans[k] = r; });
    }
  } catch (e) { return null; }
  return out;
}
function applyFormat(tpl, text, W) {
  const t = norm(text), vals = matchFormat(tpl, t); if (!vals) return null;
  const out = { parser: 'format', templateId: tpl.id || null, family: tpl.family, direction: tpl.direction, currency: 'SAR', missing: [], via: {} };
  Object.keys(vals).forEach(k => {
    const type = FIELD_TYPE[k]; if (!type) return;
    const v = valid(type, vals[k], { dateOrder: tpl.dateOrder, datePat: tpl.datePat || null, strict: true });
    if (v == null) { out.missing.push(k); return; }
    out.via[k] = 'format';
    if (k === 'amount') out.grossAmount = v; else if (k === 'balance') out.balanceAfter = v; else if (k === 'fee') out.feeAmount = v;
    else if (k === 'cardLast4') out.instrumentLast4 = v; else if (k === 'accountLast4') out.accountLast4 = v; else if (k === 'benLast4') out.beneficiaryLast4 = v;
    else if (k === 'merchant') out.merchantRaw = v; else if (k === 'beneficiary') out.beneficiaryRaw = v; else if (k === 'counterparty') out.counterpartyName = v;
    else if (k === 'date') out.transactionDate = v;
    else if (k === 'time') out.time = v;
    else if (k === 'method') { out.methodRaw = v; out.paymentMethod = methodOf(v, W); }
  });
  // الرسوم «فوق المبلغ»: العملية تنحسب بالمبلغ + الرسوم. «داخل المبلغ»: المبلغ المحدد شاملها (ولو الرسوم أكبر من المبلغ فالقراءة غلط: مراجعة)
  if (out.feeAmount != null && tpl.feeMode === 'top' && out.grossAmount > 0) { out.amountRead = out.grossAmount; out.grossAmount = Math.round((out.grossAmount + out.feeAmount) * 100) / 100; out.feeOnTop = true; }
  else if (out.feeAmount != null && out.grossAmount > 0 && out.feeAmount > out.grossAmount + 0.001 && !out.missing.includes('fee')) { out.missing.push('fee'); }
  if (!out.time && !(tpl.spans && tpl.spans.time)) out.time = findDate(t).time; // الوقت لو ما حددته: أول وقت مكتوب في الرسالة
  out.ok = out.grossAmount > 0 && !!out.direction && !out.missing.length;
  return out;
}
/* تعريف صيغة من مثال. fields: {الحقل: {start, end}} (مواضع في النص بعد norm)، meta: {role: tx|info, family, direction, bank, sender, skips: [{start,end}], dateOrder, feeMode} */
function learnFormat(text, fields, meta) {
  meta = meta || {}; fields = fields || {};
  const t = norm(text), role = meta.role === 'info' ? 'info' : 'tx', raw = [], notFound = [];
  Object.keys(FIELD_TYPE).forEach(k => { const f = fields[k]; if (!f || f.start == null) return; raw.push({ k, a: f.start, b: f.end }); });
  (meta.skips || []).forEach(r => raw.push({ k: 'skip', a: r.start, b: r.end }));
  const spans = [];
  raw.forEach(sp => { const r = sp.a >= 0 && sp.b <= t.length && !t.slice(sp.a, sp.b).includes('\n') ? refineSpan(t, sp) : null; if (r) spans.push(r); else if (sp.k !== 'skip') notFound.push(sp.k); });
  if (notFound.length) return { error: 'not_found', fields: notFound };
  spans.sort((x, y) => x.a - y.a);
  for (let i = 1; i < spans.length; i++) if (spans[i].a < spans[i - 1].b) return { error: 'overlap', fields: [spans[i - 1].k, spans[i].k] };
  const of = (k) => spans.find(x => x.k === k);
  if (t.length > FMT_MAX_TEXT || t.split('\n').some(l => l.length > FMT_MAX_LINE)) return { error: 'too_long' };
  if (role === 'tx' && !of('amount')) return { error: 'no_amount' };
  // المبلغ لازم يكون بالريال: لو العملة اللي جنبه أجنبية (USD 100) ما نحسبه ريال
  if (role === 'tx') {
    const A = of('amount'), ls = t.lastIndexOf('\n', A.a - 1) + 1, le0 = t.indexOf('\n', A.b), le = le0 < 0 ? t.length : le0;
    const cb = t.slice(ls, A.a).match(new RegExp('(' + CUR + ')\\s*$', 'i')), ca = t.slice(A.b, le).match(new RegExp('^\\s*(' + CUR + ')', 'i'));
    const cur = cb ? cb[1] : ca ? ca[1] : null;
    if (cur && normCur(cur) !== 'SAR') return { error: 'amount_currency', currency: normCur(cur) };
  }
  let dateOrder = null, datePat = null;
  if (of('date')) {
    const ch = dateChoices(t.slice(of('date').a, of('date').b));
    if (!ch.length) return { error: 'bad_date' };
    datePat = dateLayout(t.slice(of('date').a, of('date').b));
    dateOrder = meta.dateOrder && ch.some(c => c.o === meta.dateOrder) ? meta.dateOrder : (ch.length === 1 ? ch[0].o : null);
    if (!dateOrder) return { error: 'date_order', choices: ch };
  }
  if (of('time') && !parseTime(t.slice(of('time').a, of('time').b))) return { error: 'bad_time' };
  const feeMode = of('fee') ? (meta.feeMode === 'top' ? 'top' : meta.feeMode === 'in' ? 'in' : null) : null;
  if (role === 'tx' && of('fee') && !feeMode) return { error: 'fee_mode' };
  const parts = buildParts(t, spans);
  if (!parts.length || !parts.some(ps => ps.some(p => p.l != null && /[\p{L}]{2,}/u.test(p.l)))) return { error: 'too_generic' };
  const sp = {}, skips = [], fl = {};
  spans.forEach(x => { if (x.k === 'skip') skips.push([x.a, x.b]); else { sp[x.k] = [x.a, x.b]; fl[x.k] = { type: FIELD_TYPE[x.k] }; } });
  const tpl = { kind: 'sms', v: 3, version: 3, role, family: role === 'tx' ? meta.family : null, direction: role === 'tx' ? meta.direction : null, bank: meta.bank || null, sender: meta.sender || null,
    feeMode, dateOrder, datePat, declined: DECLINED.test(t), parts, spans: sp, skips, fields: fl, sig: shapeSigOf(parts), lineCount: parts.length };
  const vals = matchFormat(tpl, t); if (!vals) return { error: 'self_test_failed' };
  let preview = null;
  if (role === 'tx') {
    preview = applyFormat(tpl, t);
    const a = of('amount'), want = Number(t.slice(a.a, a.b).replace(/,/g, ''));
    if (!preview || !preview.ok || !tpl.family || !tpl.direction || Math.abs((preview.amountRead != null ? preview.amountRead : preview.grossAmount) - want) > 0.001) return { error: 'self_test_failed' };
  }
  return { template: tpl, preview };
}
// اقتراح مبدئي للمتغيرات من قراءة مخمّنة (للتعبئة بس: المستخدم يصحح ويعتمد)
function suggestSpans(text, info) {
  const t = norm(text), taken = [], spans = {}, skips = [];
  const put = (k, pos) => { if (pos && !taken.some(([x, y]) => pos[0] < y && pos[1] > x)) { spans[k] = pos; taken.push(pos); return true; } return false; };
  const tok = findDateToken(t); if (tok) { const g = /(^|[^\d])(\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4})(?!\d)/g; let m; while ((m = g.exec(t))) { if (m[2] === tok.raw) { const a = m.index + m[1].length; put('date', [a, a + tok.raw.length]); break; } } }
  { const g = /\d{1,2}:\d{2}(?::\d{2})?(?:[ \t]*(?:am|pm|صباحا|صباحًا|مساء|مساءً|ص|م)(?![\p{L}\d]))?/giu; let m; while ((m = g.exec(t))) { if (parseTime(m[0]) && put('time', [m.index, m.index + m[0].length])) break; } }
  info = info || {};
  const loc = (k, v) => { if (v == null || v === '') return; put(k, locateValue(t, k, v, taken)); };
  loc('amount', info.amountRead != null ? info.amountRead : info.grossAmount);
  if (info.feeAmount) loc('fee', info.feeAmount);
  if (info.balanceAfter != null) loc('balance', info.balanceAfter);
  if (info.family === 'sms_transfer_out' || info.family === 'sms_transfer_in') loc('benLast4', info.beneficiaryLast4); // 1.8.9: قبل حسابك، عشان رقم المستفيد ما ينحسب لك
  loc('cardLast4', info.instrumentLast4); loc('accountLast4', info.accountLast4);
  const nameKey = info.family === 'sms_transfer_out' ? 'beneficiary' : (info.family === 'sms_transfer_in' || info.family === 'salary') ? 'counterparty' : 'merchant';
  const nameVal = nameKey === 'beneficiary' ? info.beneficiaryRaw : nameKey === 'counterparty' ? info.counterpartyName : info.merchantRaw;
  if (nameVal) {
    // الاسم المخمّن ممكن يبلع كلمة ثابتة بعده (مثل «BOOKING رسوم SAR 2.30»): نشيلها من الاقتراح
    let pos = locateValue(t, nameKey, nameVal, taken);
    if (pos) { const v = t.slice(pos[0], pos[1]), cut = v.match(/\s+(?:رسوم|الرسوم|عموله|عمولة|ضريبه|ضريبة|مبلغ|المبلغ|رصيد|الرصيد|fees?|vat|amount|balance)\s*:?$/i); if (cut && cut.index > 0 && new RegExp('^\\s*:?\\s*(?:' + CUR + '|\\d)', 'i').test(t.slice(pos[1]))) pos = [pos[0], pos[0] + cut.index]; }
    put(nameKey, pos);
  }
  // أكواد فيها حروف وأرقام (مثل رقم مرجع): نص يتغير من رسالة لرسالة
  { const g = /[A-Za-z0-9][A-Za-z0-9\-_/]{5,}/g; let m; while ((m = g.exec(t))) { const x = m[0]; if (/\d/.test(x) && /[A-Za-z]/.test(x)) { const pos = [m.index, m.index + x.length]; if (!taken.some(([a, b]) => pos[0] < b && pos[1] > a)) { skips.push(pos); taken.push(pos); } } } }
  // الرسوم فوق المبلغ؟ إذا المبلغ + الرسوم = رقم ثالث مكتوب في الرسالة (مثل «المبلغ المستحق»)
  let feeTop = null;
  if (spans.amount && spans.fee) {
    const num = (r) => Number(t.slice(r[0], r[1]).replace(/,/g, '')), tot = Math.round((num(spans.amount) + num(spans.fee)) * 100);
    const g = /\d[\d,]*(?:\.\d+)?/g; let m;
    while ((m = g.exec(t))) { if (m.index === spans.amount[0] || m.index === spans.fee[0]) continue; if (Math.round(Number(m[0].replace(/,/g, '')) * 100) === tot && tot > 0) { feeTop = [m.index, m.index + m[0].length]; break; } }
  }
  return { spans, skips, feeTop };
}

/* ---------- 1.9.1: «أقرب صيغة» ----------
   رسالة ما طابقت أي صيغة: نقارنها بصيغة وحدة (نفس عدد الأسطر) ونقول وش اختلف.
   لو الفرق كلمة أو كلمتين في النص الثابت (مثل اسم الشهر)، نقترح تصليح: الكلمة تصير «تخطّ» (أي كلمة) في الصيغة.
   ما ينطبق شي لحاله: التصليح يحتاج ضغطتك. */
function lineSrcOf(ps, cap) { return ps.map(p => { if (p.l != null) return litSrc(p.l); if (p.t === 'skip') return cap && p._new ? '(' + skipSrc(p.n || 1) + ')' : skipSrc(p.n || 1); return SLOT_SRC[p.t] || SLOT_SRC.text; }).join(''); }
function lineOk(ps, line) { try { return new RegExp('^' + lineSrcOf(ps) + '$', 'iu').test(line); } catch (e) { return false; } }
// تصليح سطر: كلمة (أو كلمتين متتاليتين) من النص الثابت تصير «تخطّ» بعدد كلمات الرسالة (1 إلى 3)
function fixLine(ps, line) {
  const tries = [];
  ps.forEach((p, pi) => {
    if (p.l == null) return;
    const tok = String(p.l).split(/(\s+)/);
    const wordIx = tok.map((w, i) => (i % 2 === 0 && w !== '' ? i : -1)).filter(i => i >= 0);
    wordIx.forEach((wi, k0) => {
      for (let k = 1; k <= 2 && k0 + k - 1 < wordIx.length; k++) {
        const last = wordIx[k0 + k - 1];
        const was = tok.slice(wi, last + 1).join('');
        if (/[№•]/.test(was)) continue; // الأرقام أصلًا أي رقم
        for (let n = 1; n <= 3; n++) tries.push({ pi, wi, last, k, n, was, tok });
      }
    });
  });
  tries.sort((a, b) => (a.k + a.n) - (b.k + b.n));
  for (const t of tries) {
    const before = t.tok.slice(0, t.wi).join(''), after = t.tok.slice(t.last + 1).join('');
    const mid = [before ? { l: before } : null, { f: 'skip', t: 'skip', n: t.n, _new: true }, after ? { l: after } : null].filter(Boolean);
    const nps = ps.slice(0, t.pi).concat(mid, ps.slice(t.pi + 1));
    let m = null; try { m = new RegExp('^' + lineSrcOf(nps, true) + '$', 'iu').exec(line); } catch (e) { m = null; }
    if (!m) continue;
    return { parts: nps.map(p => { const c = Object.assign({}, p); delete c._new; return c; }), was: t.was.trim(), now: (m[1] || '').trim() };
  }
  return null;
}
// النتيجة: {bad: أرقام الأسطر المختلفة (من 0), fixes: [{line, was, now}], parts: الصيغة بعد التصليح أو null, extraLine: نص سطر زايد}
function nearFormat(tpl, text) {
  if (!tpl || !Array.isArray(tpl.parts) || !tpl.parts.length) return null;
  const t = norm(text); if (t.length > FMT_MAX_TEXT) return null;
  const lines = fmtLines(t); if (!lines.length || lines.some(l => l.length > FMT_MAX_LINE)) return null;
  const P = tpl.parts;
  if (lines.length === P.length + 1) { // سطر زايد في الرسالة: لو شلناه يطابق الباقي
    for (let x = 0; x < lines.length; x++) { const rest = lines.slice(0, x).concat(lines.slice(x + 1)); if (P.every((ps, i) => lineOk(ps, rest[i]))) return { bad: [], fixes: [], parts: null, extraLine: lines[x], ok: P.length }; }
    return null;
  }
  if (lines.length !== P.length) return null;
  const bad = []; P.forEach((ps, i) => { if (!lineOk(ps, lines[i])) bad.push(i); });
  if (!bad.length || bad.length > 2 || bad.length >= P.length && P.length > 1) return null;
  const fixes = [], parts = P.slice();
  for (const i of bad) { const f = fixLine(P[i], lines[i]); if (!f) { fixes.length = 0; break; } fixes.push({ line: i, was: f.was, now: f.now }); parts[i] = f.parts; }
  return { bad, fixes, parts: fixes.length === bad.length ? parts : null, ok: P.length - bad.length, lines: bad.map(i => lines[i]), sig: fixes.length === bad.length ? shapeSigOf(parts) : null };
}

root.SmsReader = { nearFormat, WORD_GROUPS, wordKey, defaultWords, compileWords, DEFAULT_W, familyOf, methodByWords, onlineByWords, norm, splitMessages, splitDetails, segWarn, dateChoices, parseTime, methodOf, findDateToken, readDateOrder, ordersFor, ORDER_L, classify, extractAmount, parseGeneric, learnTemplate, applyTemplate, templateScore, learnFormat, matchFormat, formatSpansIn, applyFormat, suggestSpans, shapeSigOf, hasMoney, fmtLiteralLen, FIELD_TYPE, findDate, wordsOf, OTP_STRONG, FAMILY_RULES };
if (typeof module !== 'undefined' && module.exports) module.exports = root.SmsReader;
})(typeof globalThis !== 'undefined' ? globalThis : this);
