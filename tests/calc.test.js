// 実行方法: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../calc.js');

// 為替・送料・カードはすべてテスト用の架空の値
const base = o => C.newCard(Object.assign({ costRaw: '4,472', kind: '通常' }, o));
const run = (card, change = {}, fx = '150', target = '') => {
  const s = C.defaultSettings();
  for (const k in change) s[k].v = change[k];
  return C.evaluate(card, s, fx, target);
};
const ex1 = o => base(Object.assign({ price: '60', charge: '0', intl: '1300', inc: false, mPrice: '5500' }, o));

test('例1:関税が送料に含まれない場合', () => {
  const r = run(ex1(), { 'US.broker': '0' });
  assert.equal(C.usd(r.ebay.total), '64.80ドル');
  assert.equal(C.usd(r.ebay.fee), '9.86ドル');
  assert.equal(C.usd(r.ebay.duty), '7.50ドル');
  assert.equal(C.usd(r.ebay.usd), '42.64ドル');
  assert.equal(C.yen(r.ebay.yen), '6,268円');
  assert.equal(C.yen(r.ebay.profit), '396円');
  assert.equal(C.usd(r.min), '56.25ドル');
  assert.equal(C.yen(r.mercari), '268円');
  assert.equal(r.verdict, 'eBay');
});

test('例2:米国向けSpeedPAK(初期設定のまま、関税は送料に含む)', () => {
  const r = run(base({ price: '40', charge: '17' }));
  assert.equal(C.usd(r.ebay.total), '61.56ドル');
  assert.equal(C.usd(r.ebay.fee), '9.39ドル');
  assert.equal(r.ebay.duty, 0);
  assert.equal(C.usd(r.ebay.usd), '47.61ドル');
  assert.equal(C.yen(r.ebay.yen), '6,999円');
  assert.equal(C.yen(r.ebay.profit), '-138円');
  assert.equal(C.usd(r.min), '41.12ドル');
});

test('例3:消費税10%・広告2%・代行手数料3ドルを含む場合(手計算と照合)', () => {
  // 支払総額 (100+10)*1.08=118.8 / 手数料 (118.8*0.166+0.4)*1.1=22.13288 / 関税 12.5+3
  // 手取り 72.36712ドル → *150*0.98=10637.96664円 → -1300-100-4472 = 4765.96664
  const r = run(ex1({ price: '100', charge: '10' }), { 'US.broker': '3', feeTax: '10', ad: '2' });
  assert.ok(Math.abs(r.ebay.fee - 22.13288) < 1e-9);
  assert.ok(Math.abs(r.ebay.profit - 4765.96664) < 1e-6);
});

test('為替が空欄や0なら計算しない', () => {
  for (const fx of ['', '0', 'abc']) {
    const r = run(ex1(), { 'US.broker': '0' }, fx);
    assert.equal(r.ebay, null); assert.equal(r.min, null); assert.equal(r.verdict, '要確認');
  }
});

test('空欄を0とみなさず、要確認で止める', () => {
  const r = run(ex1());
  assert.equal(r.ebay, null);
  assert.ok(r.warnings.includes('米国の関税の代行手数料が未入力'));
  assert.equal(run(ex1({ costRaw: '' }), { 'US.broker': '0' }).mercari, null);
  assert.equal(run(ex1({ mPrice: '' }), { 'US.broker': '0' }).verdict, '要確認');
});

test('米国以外は、税や関税を入れるまで計算しない', () => {
  const c = base({ price: '60', dest: 'UK' });
  assert.equal(run(c).ebay, null);
  const r = run(c, { 'UK.tax': '20', 'UK.duty': '0', 'UK.broker': '0' });
  assert.ok(r.ebay); assert.equal(r.params.intl, 1018);
  assert.ok(r.warnings.some(w => w.includes('英国の関税や税金の扱いは要確認')));
});

test('最低価格は1セントずつ全部試した結果と一致する', () => {
  const brute = (p, t) => { for (let c = 1; c < 250000; c++) if (C.ebay(c / 100, p).profit >= t - 1e-7) return c / 100; return null; };
  let seed = 7; const rnd = (a, b) => { seed = (seed * 16807) % 2147483647; return a + (seed / 2147483647) * (b - a); };
  const b = run(ex1(), { 'US.broker': '0' }).params;
  for (let i = 0; i < 300; i++) {
    const p = { ...b, inc: i % 2 === 0, cost: i % 3 ? rnd(0, 60000) : rnd(0, 900), intl: i % 3 ? rnd(500, 4000) : rnd(0, 300), pack: i % 3 ? 100 : 0,
      charge: rnd(0, 20), tax: rnd(0, 0.2), broker: i % 3 ? rnd(0, 10) : 0, feeTax: i % 2 ? 0.1 : 0, feeHigh: i % 5 ? 0.4 : 1.4 };
    const t = i % 4 ? 0 : 1000;
    assert.equal(C.minPrice(p, t), brute(p, t));
  }
  assert.equal(C.minPrice({ ...b, cost: 1e7 }, 0), null);
});

test('希望利益を入れると、その利益が残る価格が出る', () => {
  const r = run(ex1(), { 'US.broker': '0' }, '150', '1,000');
  assert.ok(C.ebay(r.target, r.params).profit >= 1000);
  assert.ok(C.ebay(r.target - 0.01, r.params).profit < 1000);
});

test('10ドルと7,500ドルの境目', () => {
  const p = { ...run(ex1(), { 'US.broker': '0' }).params, tax: 0, intlFee: 0 };
  assert.ok(Math.abs(C.ebay(10, p).fee - (1.325 + 0.3)) < 1e-9);
  assert.ok(Math.abs(C.ebay(10.01, p).fee - (1.326325 + 0.4)) < 1e-9);
  assert.ok(Math.abs(C.ebay(8000, p).fee - (993.75 + 11.75 + 0.4)) < 1e-9);
});

test('2,500ドル以上は計算せず個別に確認', () => {
  assert.ok(run(base({ price: '2499.99' })).ebay);
  const r = run(base({ price: '2,500', mPrice: '9000' }));
  assert.equal(r.ebay, null); assert.equal(r.min, '個別に確認'); assert.equal(r.verdict, '要確認');
});

test('判定:メルカリ、どちらも赤字', () => {
  assert.equal(run(ex1({ mPrice: '9000' }), { 'US.broker': '0' }).verdict, 'メルカリ');
  const r = run(ex1({ price: '40', mPrice: '5000' }), { 'US.broker': '0' });
  assert.equal(r.verdict, 'どちらも赤字'); assert.equal(r.better, 'メルカリ');
});

test('未確認の設定が残る間は仮計算、使わない設定は数えない', () => {
  const s = C.defaultSettings(), c = base({ price: '40' });
  assert.equal(C.evaluate(c, s, '150').provisional, true);
  for (const k of ['intlFee', 'feeTax', 'pack', 'mShip', 'US.inc', 'US.tax']) s[k].ok = true;
  assert.equal(C.evaluate(c, s, '150').provisional, false);
  assert.equal(C.evaluate({ ...c, inc: false }, s, '150').provisional, true);
});

const HEAD = '担当者,購入日,カテゴリ,カード名,購入先,取引番号,仕入金額,購入時送料,発送時送料,その他,鑑定費,原価合計,販売日,販売価格,販売先,在庫区分,粗利,仕入年月,カード番号';
const CSV = [HEAD,
  '架空,2026/10/01,カード,"テストA, ""特別""",店,T1,"3,250,461",0,0,0,"5,000","3,255,461",,,,在庫中,,2026/10,AA-001',
  '架空,2026/10/02,カード,テストB,店,T2,,0,0,0,"3,000","3,000",,,,在庫中,,2026/10,AA-002',
  '架空,2026/10/03,カード,テストC,店,T3,"1,000",0,0,0,0,"1,000",2026/11/01,"2,000",他,販売済,,2026/10,AA-003',
  '架空,2026/10/04,BOX,テストBOX,店,T4,"9,000",0,0,0,0,"9,000",,,,在庫中,,2026/10,',
  '架空,2026/10/05,カード,テストD,店,T5,"1,000",0,0,0,0,"1,000",,,,,,2026/10,AA-005', ''].join('\r\n');

test('CSV:在庫中だけ、カンマ入り金額、空欄の扱い', () => {
  const r = C.readInventory('\uFEFF仕入・在庫元帳\r\n' + CSV);
  assert.deepEqual(r.cards.map(c => c.name), ['テストA, "特別"', 'テストB', 'テストBOX']);
  assert.equal(C.parseNum(r.cards[0].costRaw), 3255461);
  assert.deepEqual([r.other, r.blank], [1, 1]);
  const w = r.cards.map(c => run(c).warnings.some(x => x.startsWith('原価が不完全')));
  assert.deepEqual(w, [false, true, false]);
  assert.ok(run(r.cards[0]).warnings.includes('種類が未確認'));
  assert.equal('担当者' in r.cards[0], false);
});

test('CSV:列が足りない、途中で切れている場合は止める', () => {
  assert.throws(() => C.readInventory('カード名,在庫区分\nA,在庫中'), /原価合計/);
  assert.throws(() => C.readInventory('a,b\n1,2'), /見出し/);
  assert.throws(() => C.parseCSV('a,"b'), /途中/);
});

test('CSVの読み直しで入力を引き継ぎ、枚数が変わった同じカードは引き継がない', () => {
  const a = C.readInventory(CSV).cards; a[0].price = '99';
  const b = C.readInventory(CSV).cards;
  assert.equal(C.carryOver(a, b), 0); assert.equal(b[0].price, '99');
  const c = C.readInventory(CSV).cards; c.push({ ...c[0], price: '' }); c[0].price = '';
  assert.equal(C.carryOver(a, c), 2); assert.equal(c[0].price, '');
});

test('数字の読み取り', () => {
  assert.equal(C.parseNum('3,255,461'), 3255461);
  assert.equal(C.parseNum('¥1,000'), 1000);
  assert.equal(C.parseNum('１２.５'), 12.5);
  assert.equal(C.parseNum(' '), null);
  for (const x of ['#REF!', '-5', '1,2', '.', '1e5']) assert.ok(Number.isNaN(C.parseNum(x)), x);
});

test('表示と保存', () => {
  assert.equal(C.yen(-0.4), '0円'); assert.equal(C.yen(-137.6), '-138円');
  assert.equal(C.toCSV([['=1+1', -5, 'a,"b"']]), "\uFEFF'=1+1,-5,\"a,\"\"b\"\"\"\r\n");
});
