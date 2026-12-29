const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../calc.js');
const D = require('../draft.js');

// カード名・番号・証明番号はすべて架空の値
const card = o => C.newCard(Object.assign({ src: 'csv', name: '架空カード', number: 'ZZ01-001', costRaw: '4472', kind: '通常', en: 'Test Hero', set: 'Sample Set', grade: '10', cert: '00000001' }, o));

test('タイトルに必要な項目がすべて入る', () => {
  const r = D.build(card(), {});
  assert.equal(r.title, 'PSA 10 Test Hero ZZ01-001 Sample Set Japanese');
  assert.equal(r.length, 45); assert.equal(r.over, false); assert.deepEqual(r.check, []);
});

test('パラレルは Alternate Art と書き、重ねて書かない', () => {
  const r = D.build(card({ kind: 'パラレル' }), {});
  assert.equal(r.title, 'PSA 10 Test Hero Alternate Art ZZ01-001 Sample Set Japanese');
  assert.match(r.description, /Version: Alternate Art/);
  const t = D.build(card({ kind: 'パラレル', en: 'Test Hero Alternate Art', set: 'Japanese Sample' }), {}).title;
  assert.equal(t, 'PSA 10 Test Hero Alternate Art ZZ01-001 Japanese Sample');
  assert.doesNotMatch(D.build(card(), {}).description, /Version/);
});

test('80文字ちょうどは警告せず、81文字で警告する', () => {
  const pad = 80 - 45;
  assert.deepEqual([80, false], (r => [r.length, r.over])(D.build(card({ en: 'Test Hero' + 'x'.repeat(pad) }), {})));
  assert.deepEqual([81, true], (r => [r.length, r.over])(D.build(card({ en: 'Test Hero' + 'x'.repeat(pad + 1) }), {})));
});

test('足りない項目があれば要確認にして文を作らない', () => {
  for (const [o, w] of [[{ en: null }, '英語名'], [{ set: '' }, 'セット名'], [{ grade: '' }, '評価'], [{ number: '' }, '番号'], [{ kind: '' }, '種類'], [{ en: 'テスト' }, '日本語']]) {
    const r = D.build(card(o), {});
    assert.equal(r.title, ''); assert.equal(r.description, ''); assert.ok(r.check.some(x => x.includes(w)), w);
  }
  for (const cert of ['', '12a']) {
    const r = D.build(card({ cert }), {});
    assert.ok(r.title); assert.equal(r.description, ''); assert.ok(r.check.some(x => x.includes('証明番号')));
  }
  assert.ok(D.build(card({ number: '', draftNo: 'ZZ01-009' }), {}).title.includes('ZZ01-009'));
});

test('説明文に、状態・特典・発送方法を書かない', () => {
  const t = D.build(card({ kind: 'パラレル' }), {}).description;
  assert.match(t, /PSA certification number: 00000001/);
  assert.doesNotMatch(t, /mint|condition|perfect|scratch|ship|deliver|free|bonus|gift|tracking|speedpak|return/i);
  assert.doesNotMatch(t, /[ぁ-んァ-ヶ一-龠]/);
});

test('在庫表からは種類も評価も決めつけない', () => {
  const c = C.newCard({ src: 'csv', name: '架空カード★ PSA10', number: 'ZZ01-001' });
  assert.equal(c.kind, ''); assert.equal(c.grade, '');
  assert.equal(D.kindHint(c), 'パラレル'); assert.equal(D.gradeHint(c), '10');
  assert.equal(D.kindHint({ ...c, name: '架空カード' }), '通常');
  for (const name of ['架空', 'PSA100', 'PSA9 PSA10']) assert.equal(D.gradeHint({ ...c, name }), '');
});

test('同じ番号と種類だけで英語名とセット名を使い回す', () => {
  const names = {}, a = card();
  D.register(a, names);
  const look = o => D.build(card(Object.assign({ en: null, set: null }, o)), names).title;
  assert.equal(look({ number: 'ｚｚ01-001' }) !== '', true);
  assert.equal(look({ kind: 'パラレル' }), ''); assert.equal(look({ number: 'ZZ01-002' }), '');
  const p = card({ en: null, set: null, grade: '', cert: '' });
  assert.equal(D.build(p, names).check.length, 2); // 評価と証明番号は使い回さない
});

test('1枚だけ直しても登録は変わらず、登録し直すと変わる', () => {
  const names = {}; D.register(card(), names);
  const b = card({ set: 'Other Set' }); D.register(b, names);
  assert.equal(b.set, 'Other Set'); assert.equal(D.saved(b, names, 'set'), 'Sample Set');
  D.register(b, names, true);
  assert.equal(b.set, null); assert.equal(D.nameOf(card({ set: null }), names, 'set'), 'Other Set');
});

test('種類か番号が決まるまで登録しない', () => {
  const names = {};
  D.register(card({ kind: '' }), names); D.register(card({ number: '' }), names);
  assert.deepEqual(names, {});
});

test('販売価格が最低価格を下回ると出品しない', () => {
  const s = C.defaultSettings();
  const go = (price, fx = '150') => { const c = card({ price, charge: '17' }); return D.listing(c, C.evaluate(c, s, fx, '')); };
  assert.equal(go('41.11'), '出品しない'); assert.equal(go('41.12'), '最低価格以上');
  assert.equal(go(''), '要確認'); assert.equal(go('60', ''), '要確認'); assert.equal(go('2500'), '個別に確認');
});

test('在庫表を読み直しても下書きの入力を引き継ぐ', () => {
  const csv = 'カード名,仕入金額,原価合計,在庫区分,カード番号\n架空,1,2,在庫中,ZZ01-001';
  const a = C.readInventory(csv).cards, b = C.readInventory(csv).cards;
  Object.assign(a[0], { grade: '9', cert: '00000002', en: 'X', set: 'Y', draftNo: 'Z' });
  C.carryOver(a, b);
  assert.deepEqual([b[0].grade, b[0].cert, b[0].en, b[0].set, b[0].draftNo], ['9', '00000002', 'X', 'Y', 'Z']);
});
