// 英語の出品下書き(タイトルと説明文)を組み立てる部品。画面にも通信にも触らない。
// 分からない項目は推測せず、足りない間は文を作らない。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calc.js'));
  else root.Draft = factory(root.Calc);
})(typeof self !== 'undefined' ? self : this, function (Calc) {
  'use strict';

  const TITLE_MAX = 80;
  const GRADES = ['10', '9', '8.5', '8', '7.5', '7', '6.5', '6', '5.5', '5', '4.5', '4', '3.5', '3', '2.5', '2', '1.5', '1', 'Authentic'];
  const VERSION = { 'パラレル': 'Alternate Art' };

  const clean = x => String(x === null || x === undefined ? '' : x).normalize('NFKC').replace(/\s+/g, ' ').trim();
  const hasJapanese = s => /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}ー★☆]/u.test(s);
  const length = s => [...s].length;

  // 在庫表に番号がないカードは、本人が入れた番号を使う
  const numberOf = c => clean(c.number) || clean(c.draftNo);

  // 英語名とセット名を使い回すための目印。番号か種類が決まっていなければ使い回さない
  function nameKey(c) {
    const no = numberOf(c).replace(/\s/g, '').toUpperCase();
    return no && c.kind ? JSON.stringify([no, c.kind]) : null;
  }
  const saved = (c, names, f) => { const k = nameKey(c); return (k && names[k] && names[k][f]) || ''; };
  // c.en と c.set は null の間、登録済みの内容を使う
  const nameOf = (c, names, f) => (c[f] === null ? saved(c, names, f) : c[f]);

  // 初めての番号と種類なら登録する。登録済みと違う内容は、force のときだけ置き換える
  function register(c, names, force) {
    const k = nameKey(c);
    if (!k) return;
    for (const f of ['en', 'set']) {
      const v = clean(c[f]);
      if (!v || hasJapanese(v)) continue;
      const e = names[k] || (names[k] = {});
      if (!e[f] || force) e[f] = v;
      if (e[f] === v) c[f] = null;
    }
  }

  // 参考の表示だけに使う。自動では決めない
  const kindHint = c => (c.src === 'csv' ? (c.name.includes('★') ? 'パラレル' : '通常') : '');
  function gradeHint(c) {
    const found = [...c.name.normalize('NFKC').matchAll(/PSA\s*(\d+(?:\.\d+)?)/gi)].map(m => m[1]);
    const one = [...new Set(found)];
    return one.length === 1 && GRADES.includes(one[0]) ? one[0] : '';
  }

  function build(c, names) {
    const check = [], d = {};
    const text = (key, label, value) => {
      d[key] = clean(value);
      if (!d[key]) check.push(label + 'が未入力');
      else if (hasJapanese(d[key])) { check.push(label + 'に日本語が入っている'); d[key] = ''; }
    };
    d.grade = GRADES.includes(c.grade) ? c.grade : '';
    if (!d.grade) check.push('PSAの評価が未入力');
    text('en', 'カードの英語名', nameOf(c, names, 'en'));
    text('no', 'カード番号', numberOf(c));
    text('set', 'セット名', nameOf(c, names, 'set'));
    if (!c.kind) check.push('種類が未確認');
    const titleReady = !check.length;
    d.cert = clean(c.cert).replace(/\s/g, '');
    if (!d.cert) check.push('PSAの証明番号が未入力');
    else if (!/^\d+$/.test(d.cert)) { check.push('PSAの証明番号に数字以外が入っている'); d.cert = ''; }

    const notes = [], version = VERSION[c.kind] || '';
    if (c.kind === 'その他') notes.push('種類が「その他」のため、種類の英語は入れていません');
    let title = '', description = '';
    if (titleReady) {
      const has = w => new RegExp('\\b' + w + '\\b', 'i').test(d.en + ' ' + d.set);
      title = ['PSA ' + d.grade, d.en, version && !has(version) ? version : '', d.no, d.set, has('Japanese') ? '' : 'Japanese'].filter(Boolean).join(' ');
    }
    if (titleReady && d.cert) {
      description = [
        'Card name: ' + d.en, 'Card number: ' + d.no, 'Set: ' + d.set, version && 'Version: ' + version,
        'Language: Japanese', 'Grade: PSA ' + d.grade, 'PSA certification number: ' + d.cert,
      ].filter(Boolean).join('\n') + '\n\nPlease check the photos and the PSA certification number before buying.';
    }
    const n = length(title);
    return { title, length: n, over: n > TITLE_MAX, description, check, notes };
  }

  // 販売価格と最低価格の比較。result は Calc.evaluate の結果
  function listing(c, result) {
    if (result.individual) return '個別に確認';
    const price = Calc.parseNum(c.price);
    if (typeof result.min !== 'number' || !(price > 0)) return '要確認';
    return price < result.min - 1e-9 ? '出品しない' : '最低価格以上';
  }

  return { TITLE_MAX, GRADES, build, listing, register, nameKey, nameOf, saved, numberOf, clean, kindHint, gradeHint };
});
