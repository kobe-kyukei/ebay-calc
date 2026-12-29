// 計算とCSV読み取りだけを行う部品(画面には触らない)。途中では丸めない。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Calc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DESTS = { US: '米国', UK: '英国', DE: 'ドイツ', AU: 'オーストラリア' };
  const CHECK = '要確認', TEMP = '仮の値';
  const INDIVIDUAL_LIMIT = 2500; // これ以上の商品は計算せず「個別に確認」
  const EPS = 1e-7; // コンピューターの小数の誤差を吸収するための、ごく小さな値

  // unit: pct=% / usd=ドル / yen=円 / bool=切り替え
  const SETTINGS = [
    { key: 'fvf', label: '落札手数料', unit: 'pct', init: '13.25', note: 'カード類、ストア契約なし' },
    { key: 'fvfLimit', label: '落札手数料が変わる境目', unit: 'usd', init: '7500', note: '購入者の支払総額で判定' },
    { key: 'fvfOver', label: '境目を超えた部分の落札手数料', unit: 'pct', init: '2.35' },
    { key: 'feeLow', label: '注文ごとの手数料(少額)', unit: 'usd', init: '0.30', note: '支払総額が下の境目以下のとき' },
    { key: 'feeBorder', label: '注文ごとの手数料の境目', unit: 'usd', init: '10' },
    { key: 'feeHigh', label: '注文ごとの手数料(通常)', unit: 'usd', init: '0.40', note: '支払総額が境目を超えるとき' },
    { key: 'intlFee', label: '海外決済手数料', unit: 'pct', init: '1.35', flag: CHECK, note: 'ご自身のeBayの画面で確認' },
    { key: 'feeTax', label: 'eBay手数料にかかる日本の消費税', unit: 'pct', init: '0', flag: CHECK, note: '10%かかる可能性あり。明細(Tax Invoice)で確認' },
    { key: 'ad', label: '広告費', unit: 'pct', init: '0', note: '使う場合だけ入力' },
    { key: 'fxLoss', label: '円に替えるときの目減り', unit: 'pct', init: '2', note: '上限寄りの値。過去の調べでは1.2〜2%' },
    { key: 'pack', label: '梱包費', unit: 'yen', init: '100', flag: TEMP },
    { key: 'mFee', label: 'メルカリ手数料', unit: 'pct', init: '10' },
    { key: 'mShip', label: 'メルカリ送料', unit: 'yen', init: '210', flag: TEMP },
  ];
  const SHIP = { US: ['2565', '17'], UK: ['1018', '11'], DE: ['1656', '11'], AU: ['1239', '11'] };
  for (const d of Object.keys(DESTS)) {
    const us = d === 'US';
    SETTINGS.push(
      { key: d + '.ship', dest: d, label: '国際送料', unit: 'yen', init: SHIP[d][0], note: '2026年11月調べ。商品価格65ドル、18×12×2cm、0.1kg' },
      { key: d + '.charge', dest: d, label: '購入者への請求送料の実績', unit: 'usd', init: SHIP[d][1], note: '参考の表示用' },
      { key: d + '.inc', dest: d, label: '送料に関税が含まれる', unit: 'bool', init: us, flag: CHECK, note: us ? '2,565円の内訳が未確認' : '未確認' },
      { key: d + '.tax', dest: d, label: us ? '購入者の州税(想定)' : '購入者が払う税', unit: 'pct', init: us ? '8' : '', flag: us ? TEMP : CHECK, note: us ? '州によって違う' : '未確認のため空欄' },
      { key: d + '.duty', dest: d, label: '関税', unit: 'pct', init: us ? '12.5' : '', flag: CHECK, note: us ? '日本製品の原則。トレカの税率は配送会社に確認' : '未確認のため空欄' },
      { key: d + '.broker', dest: d, label: '関税の代行手数料', unit: 'usd', init: '', flag: CHECK, note: 'かからない場合は0を入力' }
    );
  }
  const BY_KEY = Object.fromEntries(SETTINGS.map(s => [s.key, s]));

  function defaultSettings() {
    return Object.fromEntries(SETTINGS.map(s => [s.key, { v: s.init, ok: false, date: '' }]));
  }

  // 空欄は null、数字として読めない・マイナスは NaN
  function parseNum(x) {
    if (x === null || x === undefined) return null;
    const t = String(x).normalize('NFKC').replace(/[\s¥\\$円]/g, '');
    if (t === '') return null;
    if (!/^(\d+|\d{1,3}(,\d{3})+)?(\.\d*)?$/.test(t) || !/\d/.test(t)) return NaN;
    return Number(t.replace(/,/g, ''));
  }
  const good = n => typeof n === 'number' && Number.isFinite(n);

  // p: すべて数字。率は 0.1325 のような小数
  function ebay(price, p) {
    const total = (price + p.charge) * (1 + p.tax);
    const sale = Math.min(total, p.fvfLimit) * p.fvf + Math.max(0, total - p.fvfLimit) * p.fvfOver;
    const order = total <= p.feeBorder + EPS ? p.feeLow : p.feeHigh;
    const fee = (sale + total * (p.intlFee + p.ad) + order) * (1 + p.feeTax);
    const duty = p.inc ? 0 : price * p.duty + p.broker;
    const usd = price + p.charge - fee - duty;
    const yen = usd * p.fx * (1 - p.fxLoss);
    const profit = yen - p.intl - p.pack - p.cost;
    return { total, fee, duty, usd, yen, profit, margin: profit / ((price + p.charge) * p.fx) };
  }

  function mercari(price, m) {
    return price * (1 - m.fee) - m.ship - m.cost;
  }

  // 利益が target 円以上になる一番安い価格(1セント単位)。2,500ドル未満に無ければ null
  function minPrice(p, target) {
    const profit = c => ebay(c / 100, p).profit;
    const reach = c => profit(c) >= target - EPS;
    const last = INDIVIDUAL_LIMIT * 100 - 1;
    // 注文ごとの手数料は支払総額の境目で変わるので、その前後を分けて探す
    let edge = Math.floor(((p.feeBorder + EPS) / (1 + p.tax) - p.charge) * 100 + EPS);
    edge = Math.max(0, Math.min(last, edge));
    for (const [from, to] of [[1, edge], [edge + 1, last]]) {
      if (from > to) continue;
      if (reach(from)) return from / 100;
      if (!reach(to)) continue;
      let lo = from, hi = to; // lo は届かない、hi は届く
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (reach(mid)) hi = mid; else lo = mid; }
      return hi / 100;
    }
    return null;
  }

  function newCard(o) {
    // intl と inc は null の間、発送先ごとの設定値を使う
    return Object.assign({
      id: '', src: 'manual', key: '', number: '', name: '', date: '', costRaw: '', buyRaw: null, kind: '',
      price: '', charge: '0', dest: 'US', intl: null, inc: null, mPrice: '',
      en: null, set: null, grade: '', cert: '', draftNo: '', // 出品の下書き用
    }, o);
  }

  function evaluate(card, settings, fxRaw, targetRaw) {
    const stops = [], mStops = [], warnings = [], used = new Set();
    const destName = DESTS[card.dest];
    const nameOf = k => (BY_KEY[k].dest ? destName + 'の' : '') + BY_KEY[k].label;
    const need = (raw, label, list) => {
      const n = parseNum(raw);
      if (n === null) list.push(label + 'が未入力');
      else if (!good(n)) list.push(label + 'が数字として読めない');
      return n;
    };
    const set = (k, list) => {
      used.add(k);
      let n = need(settings[k].v, nameOf(k), list);
      if (BY_KEY[k].unit === 'pct' && good(n)) {
        if (n > 100) { list.push(nameOf(k) + 'が100%を超えている'); n = NaN; }
        n /= 100;
      }
      return n;
    };

    const costList = [];
    const cost = need(card.costRaw, '原価', costList);
    stops.push(...costList); mStops.push(...costList);

    const fx = parseNum(fxRaw);
    if (fx === null) stops.push('為替が未入力');
    else if (!good(fx) || fx <= 0) stops.push('為替が正しくない');

    const d = card.dest + '.';
    const inc = card.inc === null ? settings[d + 'inc'].v === true : card.inc;
    used.add(d + 'inc');
    const p = { fx, cost, inc };
    for (const k of ['fvf', 'fvfLimit', 'fvfOver', 'feeLow', 'feeBorder', 'feeHigh', 'intlFee', 'feeTax', 'ad', 'fxLoss', 'pack']) p[k] = set(k, stops);
    p.tax = set(d + 'tax', stops);
    p.duty = inc ? 0 : set(d + 'duty', stops);
    p.broker = inc ? 0 : set(d + 'broker', stops);
    p.charge = need(card.charge, '請求送料', stops);
    p.intl = need(card.intl === null ? settings[d + 'ship'].v : card.intl, '国際送料', stops);

    const out = { inc, params: p, ebay: null, min: null, target: null, mercari: null };
    const price = parseNum(card.price);
    const target = parseNum(targetRaw);
    const individual = good(price) && price >= INDIVIDUAL_LIMIT;

    if (!stops.length && !individual) {
      const wrap = x => (x === null ? '個別に確認' : x);
      out.min = wrap(minPrice(p, 0));
      if (good(target)) out.target = wrap(minPrice(p, target));
    }
    if (Number.isNaN(target)) warnings.push('希望利益が数字として読めない');
    const priceStops = [];
    if (price === null) priceStops.push('eBayの販売価格が未入力');
    else if (!good(price) || price <= 0) priceStops.push('eBayの販売価格が正しくない');
    if (individual) { out.min = '個別に確認'; if (good(target)) out.target = '個別に確認'; }
    else if (!stops.length && !priceStops.length) out.ebay = ebay(price, p);
    out.individual = individual;

    const m = { cost, fee: set('mFee', mStops), ship: set('mShip', mStops) };
    const mp = need(card.mPrice, 'メルカリの想定価格', mStops);
    if (!mStops.length) out.mercari = mercari(mp, m);

    out.verdict = '要確認'; out.better = '';
    if (out.ebay && out.mercari !== null) {
      const e = out.ebay.profit, diff = e - out.mercari;
      if (Math.abs(diff) < EPS) out.better = '同額';
      else out.better = diff > 0 ? 'eBay' : 'メルカリ';
      if (e < -EPS && out.mercari < -EPS) out.verdict = 'どちらも赤字';
      else if (out.better !== '同額') out.verdict = out.better;
    }

    if (card.src === 'csv' && parseNum(card.buyRaw) === null) warnings.push('原価が不完全(仕入金額が空欄。実際の利益はこれより少ない)');
    else if (card.src === 'csv' && !good(parseNum(card.buyRaw))) warnings.push('仕入金額が数字として読めない');
    if (individual) warnings.push('2,500ドル以上は関税の扱いが変わるため個別に確認');
    for (const s of new Set([...stops, ...priceStops, ...mStops])) warnings.push(s);
    if (card.dest !== 'US') warnings.push(destName + 'の関税や税金の扱いは要確認');
    if (inc && card.dest === 'US' && card.intl === null && good(price) && price !== 65) warnings.push('国際送料は商品価格65ドルで調べた金額。価格が大きく違う場合は調べ直す');
    if (!card.kind) warnings.push('種類が未確認');

    out.unconfirmed = [...used].filter(k => BY_KEY[k].flag && !settings[k].ok).map(nameOf);
    out.provisional = out.unconfirmed.length > 0;
    if (out.provisional) warnings.push('未確認の設定:' + out.unconfirmed.join('、'));
    out.warnings = warnings;
    return out;
  }

  // 「"」で囲まれた中のカンマや改行にも対応
  function parseCSV(text) {
    const rows = []; let row = [], cell = '', q = false;
    text = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"' && cell === '') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (q) throw new Error('CSVが途中で切れているようです。もう一度書き出してください。');
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  const NEEDED = ['カード名', '仕入金額', '原価合計', '在庫区分', 'カード番号'];
  function readInventory(text) {
    const rows = parseCSV(text);
    const norm = s => s.normalize('NFKC').replace(/\s/g, '');
    const h = rows.findIndex(r => { const n = r.map(norm); return n.includes('在庫区分') && n.includes('カード名'); });
    if (h < 0) throw new Error('見出しの行(カード名、在庫区分など)が見つかりません。「仕入・在庫元帳」のCSVか確認してください。');
    const head = rows[h].map(norm);
    const missing = NEEDED.filter(n => !head.includes(n));
    if (missing.length) throw new Error('必要な列がありません:' + missing.join('、'));
    const col = Object.fromEntries(head.map((n, i) => [n, i]).reverse());
    const cards = []; let blank = 0, other = 0;
    for (const r of rows.slice(h + 1)) {
      const g = n => (col[n] === undefined ? '' : (r[col[n]] || '').trim());
      const stock = norm(g('在庫区分'));
      if (stock !== '在庫中') {
        if (stock) other++; else if (g('カード名')) blank++;
        continue;
      }
      cards.push(newCard({
        src: 'csv', number: g('カード番号'), name: g('カード名'), date: g('購入日'),
        costRaw: g('原価合計'), buyRaw: g('仕入金額'),
        key: JSON.stringify([g('取引番号'), g('購入日'), g('カード名'), g('カード番号')]),
      }));
    }
    return { cards, other, blank };
  }

  // 在庫表を読み直したとき、前に入れた価格などを引き継ぐ。
  // 見分けがつかない同じカードの枚数が変わった場合は、取り違えを防ぐため引き継がない。
  function carryOver(oldCards, newCards) {
    const group = list => {
      const m = new Map();
      for (const c of list) { if (!m.has(c.key)) m.set(c.key, []); m.get(c.key).push(c); }
      return m;
    };
    const before = group(oldCards); let skipped = 0;
    for (const [k, list] of group(newCards)) {
      const old = before.get(k);
      if (!old) continue;
      if (old.length !== list.length) { skipped += list.length; continue; }
      list.forEach((c, i) => { for (const f of ['id', 'kind', 'price', 'charge', 'dest', 'intl', 'inc', 'mPrice', 'en', 'set', 'grade', 'cert', 'draftNo']) c[f] = old[i][f]; });
    }
    return skipped;
  }

  const int = n => { const r = Math.sign(n) * Math.round(Math.abs(n)); return r === 0 ? 0 : r; };
  const yen = n => int(n).toLocaleString('ja-JP') + '円';
  const usd = n => (n < -0.005 ? '-' : '') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + 'ドル';

  function toCSV(rows) {
    const cell = v => {
      let s = v === null || v === undefined ? '' : String(v);
      // 表計算ソフトで、文字が計算式として動くのを防ぐ
      if (typeof v === 'string' && /^[=+\-@\t]/.test(s)) s = "'" + s;
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  return { DESTS, SETTINGS, BY_KEY, INDIVIDUAL_LIMIT, defaultSettings, parseNum, ebay, mercari, minPrice, newCard, evaluate, parseCSV, readInventory, carryOver, int, yen, usd, toCSV };
});
