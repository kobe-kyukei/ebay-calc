// 画面の表示と、この端末内への保存。通信は行わない。
(function () {
  'use strict';
  const C = window.Calc, D = window.Draft, $ = id => document.getElementById(id);
  const KEY = 'ebay-calc-v1';
  const UNIT = { pct: '%', usd: 'ドル', yen: '円' };
  let settings = C.defaultSettings(), cards = [], names = {}, seq = 1, saveFailed = false;
  const views = new Map(), setViews = [];

  function el(tag, props, ...kids) {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids.filter(k => k !== null));
    return e;
  }
  function today() {
    const d = new Date();
    return d.getFullYear() + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + String(d.getDate()).padStart(2, '0');
  }

  // ---- 保存と読み出し(為替は毎回入力のため保存しない)
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ settings, cards, names, seq, target: $('target').value }));
      saveFailed = false;
    } catch (e) { saveFailed = true; }
  }
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY));
      if (!d) return;
      for (const k in settings) if (d.settings && d.settings[k]) Object.assign(settings[k], d.settings[k]);
      cards = (d.cards || []).map(c => C.newCard(c));
      names = d.names || {};
      seq = d.seq || 1;
      $('target').value = d.target || '';
    } catch (e) { msg('csvMsg', '前回の内容を読み出せませんでした。', true); }
  }
  function msg(id, text, bad) { $(id).textContent = text; $(id).classList.toggle('red', !!bad); }

  const evalCard = c => C.evaluate(c, settings, $('fx').value, $('target').value);

  // ---- 設定
  function buildSettings() {
    const root = $('setList'); root.textContent = ''; setViews.length = 0;
    const groups = [['手数料など', undefined], ...Object.entries(C.DESTS).map(([k, n]) => ['発送先:' + n, k])];
    for (const [title, dest] of groups) {
      const box = el('div', { className: 'sets' });
      for (const s of C.SETTINGS.filter(x => x.dest === dest)) box.append(settingRow(s));
      root.append(el('h3', { textContent: title }));
      if (dest && dest !== 'US') root.append(el('p', { className: 'warn', textContent: '要確認:' + title.slice(4) + '向けの関税や税金の扱いは未確認です。空欄を埋めるまで計算しません。' }));
      root.append(box);
    }
    refreshSettings();
  }
  function settingRow(s) {
    const st = settings[s.key], id = 's-' + s.key;
    const input = s.unit === 'bool'
      ? el('input', { type: 'checkbox', id, checked: st.v === true })
      : el('input', { id, inputMode: 'decimal', autocomplete: 'off', value: st.v });
    input.addEventListener('input', () => {
      st.v = s.unit === 'bool' ? input.checked : input.value;
      st.ok = false; st.date = '';
      changed();
    });
    const badge = el('span'), date = el('span');
    const btn = el('button', { type: 'button', className: 'small' });
    btn.addEventListener('click', () => { st.ok = !st.ok; st.date = st.ok ? today() : ''; changed(); });
    btn.setAttribute('aria-label', s.label + 'を確認済みにする/取り消す');
    setViews.push({ s, st, badge, date, btn });
    return el('div', { className: 'set' },
      el('label', { htmlFor: id, textContent: s.label + (UNIT[s.unit] ? '(' + UNIT[s.unit] + ')' : '') }), input,
      el('div', { className: 'st' }, badge, s.note ? el('span', { textContent: s.note }) : null, date, btn));
  }
  function refreshSettings() {
    let n = 0;
    for (const { s, st, badge, date, btn } of setViews) {
      const n0 = C.parseNum(st.v), empty = s.unit !== 'bool' && (n0 === null || Number.isNaN(n0));
      if (s.flag && !st.ok) n++;
      badge.className = st.ok ? 'badge ok' : 'badge';
      badge.textContent = st.ok ? '確認済み' : (s.flag || '');
      badge.hidden = !st.ok && !s.flag;
      date.textContent = '最終確認日:' + (st.date || 'なし');
      btn.textContent = st.ok ? '取り消す' : '確認済みにする';
      btn.disabled = empty;
    }
    $('setCount').textContent = n ? ' 未確認 ' + n + '件' : ' すべて確認済み';
  }

  // ---- カード1枚分の表示
  function field(label, input) { return el('div', {}, el('label', { htmlFor: input.id, textContent: label }), input); }
  function buildCard(c) {
    const v = { c }, pre = 'c' + c.id + '-';
    const text = (f, mode) => {
      const i = el('input', { id: pre + f, inputMode: mode, autocomplete: 'off', value: c[f] === null ? '' : c[f] });
      i.addEventListener('input', () => { c[f] = i.value; changed(); });
      if (f === 'number') i.addEventListener('change', () => { D.register(c, names); changed(); });
      return i;
    };
    v.verdict = el('div', { className: 'verdict' });
    const title = el('div', {});
    if (c.src === 'manual') {
      title.append(el('div', { className: 'note', textContent: '手入力' }));
    } else {
      title.append(el('div', { className: 'note', textContent: [c.number || 'カード番号なし', c.date].filter(Boolean).join(' / ') }),
        el('div', { className: 'name', textContent: c.name || '(カード名なし)' }));
    }
    v.nums = {};
    const nums = el('div', { className: 'nums' });
    for (const [k, l] of [['cost', '原価'], ['profit', 'eBay利益'], ['margin', '利益率(売上に対して)'], ['min', '最低価格(商品のみ)'], ['target', '希望利益が残る価格'], ['merc', 'メルカリ利益']]) {
      v.nums[k] = el('b', {}); nums.append(el('div', {}, el('span', { textContent: l }), v.nums[k]));
    }

    const kind = el('select', { id: pre + 'kind' });
    for (const [val, t] of [['', '未確認'], ['通常', '通常'], ['パラレル', 'パラレル'], ['その他', 'その他']]) kind.append(el('option', { value: val, textContent: t }));
    kind.value = c.kind;
    kind.addEventListener('change', () => { c.kind = kind.value; D.register(c, names); changed(); });
    const dest = el('select', { id: pre + 'dest' });
    for (const [val, t] of Object.entries(C.DESTS)) dest.append(el('option', { value: val, textContent: t }));
    dest.value = c.dest;
    dest.addEventListener('change', () => { c.dest = dest.value; c.intl = null; c.inc = null; changed(); });
    v.intl = text('intl', 'numeric');
    v.inc = el('input', { type: 'checkbox', id: pre + 'inc' });
    v.inc.addEventListener('change', () => { c.inc = v.inc.checked; changed(); });
    const charge = text('charge', 'decimal');
    v.useCharge = el('button', { type: 'button', className: 'small' });
    v.useCharge.addEventListener('click', () => { c.charge = charge.value = settings[c.dest + '.charge'].v; changed(); });

    const fields = el('div', { className: 'fields' });
    if (c.src === 'manual') fields.append(field('カード名', text('name', 'text')), field('カード番号', text('number', 'text')), field('原価(円)鑑定費込み', text('costRaw', 'numeric')));
    fields.append(field('eBayの販売価格(ドル)', text('price', 'decimal')), field('メルカリの想定価格(円)', text('mPrice', 'numeric')),
      field('発送先', dest), field('国際送料(円)', v.intl), field('請求送料(ドル)', charge), field('種類', kind));

    // 在庫表のルールは参考として見せるだけ。決めるのは本人
    v.kindHint = el('p', { className: 'hint' });
    const hint = D.kindHint(c);
    if (hint) {
      const use = el('button', { type: 'button', className: 'small', textContent: '「' + hint + '」にする' });
      use.addEventListener('click', () => { c.kind = kind.value = hint; D.register(c, names); changed(); });
      v.kindHint.append('在庫表のルールでは「' + hint + '」です。カードを見て確かめてください。', use);
    }
    v.stop = el('p', { className: 'stop', textContent: '出品しない:販売価格が最低価格を下回っています' });
    buildDraft(v, text);

    v.warn = el('ul', {});
    v.warnBox = el('div', { className: 'warn' }, v.warn);
    v.table = el('table', {});
    v.more = el('details', {}, el('summary', { textContent: '費用の内訳' }), v.table);
    const del = el('button', { type: 'button', className: 'small', textContent: '一覧から消す' });
    del.addEventListener('click', () => {
      if (!confirm('このカードを一覧から消しますか?(在庫表は変わりません)')) return;
      cards = cards.filter(x => x !== c); views.delete(c.id); v.root.remove(); changed();
    });
    v.root = el('article', { className: 'item' },
      el('div', { className: 'top' }, title, v.verdict), nums, v.stop,
      el('div', { className: 'edit' }, fields, v.kindHint,
        el('div', { className: 'row' }, el('label', { className: 'check' }, v.inc, '送料に関税が含まれる'), v.useCharge, del)),
      v.warnBox, v.more, v.draft);
    return v;
  }

  // ---- 出品の下書き
  function buildDraft(v, text) {
    const c = v.c, pre = 'c' + c.id + '-';
    const need = (label, input) => {
      const badge = el('span', { className: 'badge', textContent: '要確認' });
      return { box: el('div', {}, el('label', { htmlFor: input.id }, label + ' ', badge), input), badge, input };
    };
    v.d = {};
    for (const [f, label] of [['en', 'カードの英語名'], ['set', 'セット名(英語)']]) {
      const i = text(f, 'text');
      i.addEventListener('change', () => { D.register(c, names); changed(); });
      v.d[f] = need(label, i);
    }
    const no = text('draftNo', 'text');
    no.addEventListener('change', () => { D.register(c, names); changed(); });
    v.d.no = need('カード番号', no);
    v.d.no.box.hidden = c.src === 'manual' || !!D.clean(c.number);
    const grade = el('select', { id: pre + 'grade' });
    grade.append(el('option', { value: '', textContent: '未入力' }), ...D.GRADES.map(g => el('option', { value: g, textContent: 'PSA ' + g })));
    grade.value = c.grade;
    grade.addEventListener('change', () => { c.grade = grade.value; changed(); });
    v.d.grade = need('PSAの評価', grade);
    v.d.cert = need('PSAの証明番号', text('cert', 'numeric'));

    v.gradeHint = el('p', { className: 'hint' });
    const g = D.gradeHint(c);
    if (g) {
      const use = el('button', { type: 'button', className: 'small', textContent: 'PSA ' + g + 'にする' });
      use.addEventListener('click', () => { c.grade = grade.value = g; changed(); });
      v.gradeHint.append('在庫表のカード名に「PSA' + g + '」とあります。ケースの表示を確かめてください。', use);
    }
    const again = el('button', { type: 'button', className: 'small', textContent: '次からこの内容を使う' });
    again.addEventListener('click', () => { D.register(c, names, true); changed(); });
    const back = el('button', { type: 'button', className: 'small', textContent: '登録済みに戻す' });
    back.addEventListener('click', () => { c.en = c.set = null; changed(); });
    v.regText = el('span'); v.reg = el('p', { className: 'hint' }, v.regText, again, back);

    const out = (id, label, rows) => {
      const area = el('textarea', { id: pre + id, readOnly: true, rows, lang: 'en' });
      const btn = el('button', { type: 'button', className: 'small', textContent: label + 'をコピー' });
      btn.addEventListener('click', () => copy(area, btn, label + 'をコピー'));
      const info = el('span', { className: 'note' });
      return { area, btn, info, box: el('div', { className: 'out' }, el('label', { htmlFor: area.id, textContent: '英語の' + label }), area, el('div', { className: 'row' }, btn, info)) };
    };
    v.title = out('title', 'タイトル', 2); v.desc = out('desc', '説明文', 11);
    v.prices = el('div', { className: 'prices' });
    v.dWarn = el('div', { className: 'warn' });
    v.dState = el('span');
    v.draft = el('details', { className: 'draft', open: $('openDraft').checked }, el('summary', {}, '出品の下書き(英語) ', v.dState),
      el('div', { className: 'fields' }, v.d.en.box, v.d.set.box, v.d.no.box, v.d.grade.box, v.d.cert.box),
      v.gradeHint, v.reg, v.prices, v.dWarn, v.title.box, v.desc.box);
  }
  async function copy(area, btn, label) {
    let ok = false;
    try { await navigator.clipboard.writeText(area.value); ok = true; } catch (e) {
      area.focus(); area.select();
      try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
    }
    btn.textContent = ok ? 'コピーしました' : 'コピーできません。文を長押ししてください';
    setTimeout(() => { btn.textContent = label; }, 2000);
  }
  function refreshDraft(v) {
    const c = v.c, r = v.r, b = v.b = D.build(c, names);
    v.listing = D.listing(c, r);
    v.stop.hidden = v.listing !== '出品しない';
    v.kindHint.hidden = !!c.kind || !v.kindHint.childNodes.length;
    v.gradeHint.hidden = !!c.grade || !v.gradeHint.childNodes.length;
    const bad = w => b.check.some(x => x.startsWith(w));
    const mark = { en: 'カードの英語名', set: 'セット名', no: 'カード番号', grade: 'PSAの評価', cert: 'PSAの証明番号' };
    for (const f in mark) v.d[f].badge.hidden = !bad(mark[f]);
    for (const f of ['en', 'set']) if (document.activeElement !== v.d[f].input) v.d[f].input.value = D.nameOf(c, names, f);
    const diff = ['en', 'set'].filter(f => c[f] !== null && D.saved(c, names, f) && D.clean(c[f]) !== D.saved(c, names, f));
    v.reg.hidden = !diff.length;
    v.regText.textContent = '登録済みの内容(' + diff.map(f => D.saved(c, names, f)).join(' / ') + ')と違います。今の内容はこのカードだけに使います。';
    const none = r.individual ? '個別に確認' : '要確認', price = C.parseNum(c.price);
    v.prices.textContent = '';
    v.prices.append(el('span', {}, '販売価格 ', el('b', { className: v.listing === '出品しない' ? 'red' : '', textContent: price > 0 ? C.usd(price) : '要確認' })),
      el('span', {}, '最低価格 ', el('b', { textContent: typeof r.min === 'number' ? C.usd(r.min) + (r.provisional ? '(仮計算)' : '') : none })));
    v.dState.className = b.check.length || b.over || v.listing === '出品しない' ? 'badge' : 'badge ok';
    v.dState.textContent = v.listing === '出品しない' ? '出品しない' : b.check.length ? '要確認' : b.over ? '文字数オーバー' : 'できました';
    const lines = [...b.check.map(x => '要確認:' + x), ...b.notes];
    v.dWarn.replaceChildren(el('ul', {}, ...lines.map(x => el('li', { textContent: x }))));
    v.dWarn.hidden = !lines.length;
    for (const [o, t] of [[v.title, b.title], [v.desc, b.description]]) {
      if (o.area.value !== t) o.area.value = t;
      o.area.placeholder = '要確認の項目を埋めると表示されます';
      o.btn.disabled = !t;
    }
    v.title.info.textContent = b.title ? b.length + ' / ' + D.TITLE_MAX + '文字' + (b.over ? '。' + (b.length - D.TITLE_MAX) + '文字超えています' : '') : '';
    v.title.info.classList.toggle('red', b.over);
  }

  function setNum(node, value, fmt, none) {
    const isNum = typeof value === 'number';
    node.textContent = isNum ? fmt(value) : (value || none || '要確認');
    node.classList.toggle('red', isNum && value < -1e-7);
  }
  function verdictText(r) {
    return r.verdict === 'どちらも赤字' ? 'どちらも赤字' + (r.better === '同額' ? '(同額)' : '(' + r.better + 'のほうが赤字が小さい)') : r.verdict;
  }
  const pct = n => (Math.round(n * 1000) / 10).toFixed(1).replace(/^-0\.0$/, '0.0') + '%';

  function refreshCard(v) {
    const c = v.c, r = v.r = evalCard(c), e = r.ebay;
    v.verdict.textContent = '';
    v.verdict.append(verdictText(r));
    v.verdict.classList.toggle('red', r.verdict === 'どちらも赤字');
    if (r.provisional && (e || r.mercari !== null || typeof r.min === 'number')) v.verdict.append(el('br'), el('span', { className: 'badge', textContent: '仮計算' }));
    const none = r.individual ? '個別に確認' : '要確認';
    const cost = C.parseNum(c.costRaw);
    setNum(v.nums.cost, Number.isNaN(cost) ? null : cost, C.yen);
    setNum(v.nums.profit, e && e.profit, C.yen, none);
    setNum(v.nums.margin, e && e.margin, pct, none);
    setNum(v.nums.min, r.min, C.usd, none);
    setNum(v.nums.target, r.target, C.usd, $('target').value.trim() ? none : '—');
    setNum(v.nums.merc, r.mercari, C.yen);
    if (c.intl === null && document.activeElement !== v.intl) v.intl.value = settings[c.dest + '.ship'].v;
    v.inc.checked = r.inc;
    const ch = settings[c.dest + '.charge'].v;
    v.useCharge.hidden = !ch || c.charge === ch;
    v.useCharge.textContent = '請求送料に実績の' + ch + 'ドルを入れる';
    v.warn.textContent = '';
    // 未確認の設定は全カード共通なので、一覧の上に1回だけ出す(CSVには1件ずつ残す)
    const shown = r.warnings.filter(w => !w.startsWith('未確認の設定:'));
    for (const w of shown) v.warn.append(el('li', { textContent: w }));
    v.warnBox.hidden = !shown.length;
    v.more.hidden = !e;
    v.table.textContent = '';
    if (e) {
      const p = r.params;
      for (const [l, t] of [
        ['購入者の支払総額(税込み)', C.usd(e.total)], ['あなたの売上(販売価格+請求送料)', C.usd(C.parseNum(c.price) + p.charge)],
        ['eBayに引かれる額(広告費・海外決済込み)', '−' + C.usd(e.fee)],
        ['関税と代行手数料', r.inc ? '送料に含む' : '−' + C.usd(e.duty)], ['ドルの手取り', C.usd(e.usd)],
        ['円の手取り', C.yen(e.yen)], ['国際送料', '−' + C.yen(p.intl)], ['梱包費', '−' + C.yen(p.pack)], ['原価', '−' + C.yen(p.cost)], ['eBay利益', C.yen(e.profit)],
      ]) v.table.append(el('tr', {}, el('td', { textContent: l }), el('td', { textContent: t })));
    }
  }

  function changed() {
    for (const c of cards) { const v = views.get(c.id); refreshCard(v); refreshDraft(v); }
    refreshSettings(); fxMessage(); count(); save();
    if (saveFailed) msg('csvMsg', 'この端末に保存できませんでした。閉じる前に結果をCSVで保存してください。', true);
  }
  function fxMessage() {
    const n = C.parseNum($('fx').value);
    msg('fxMsg', n === null ? '為替を入れるまで、eBayの利益は計算しません。' : !(n > 0) ? '為替は0より大きい数字で入れてください。' : '', true);
  }
  function count() {
    const shown = cards.filter(c => views.get(c.id).root.isConnected).length;
    $('count').textContent = cards.length ? shown + '件を表示(全' + cards.length + '件)' : 'まだカードがありません';
    $('provMsg').hidden = !cards.some(c => views.get(c.id).r.provisional);
    $('save').disabled = $('saveDraft').disabled = !shown;
    $('clear').disabled = !cards.length;
  }

  // ---- 並べ替えと絞り込み
  function arrange() {
    const q = $('q').value.normalize('NFKC').toLowerCase().trim(), fv = $('fv').value, sort = $('sort').value;
    let list = cards.map(c => views.get(c.id)).filter(v =>
      (!q || (v.c.name + ' ' + v.c.number).normalize('NFKC').toLowerCase().includes(q)) && (!fv || v.r.verdict === fv));
    if (sort) {
      const get = { profit: v => v.r.ebay && v.r.ebay.profit, margin: v => v.r.ebay && v.r.ebay.margin, min: v => v.r.min, merc: v => v.r.mercari, cost: v => C.parseNum(v.c.costRaw) }[sort.slice(0, -1)];
      const dir = sort.endsWith('-') ? -1 : 1;
      const ok = x => typeof x === 'number' && !Number.isNaN(x);
      list = list.map(v => [get(v), v]).sort(([a], [b]) => (ok(a) && ok(b) ? (a - b) * dir : ok(b) - ok(a))).map(x => x[1]);
    }
    $('list').replaceChildren(...list.map(v => v.root));
    count();
  }
  function rebuild() {
    views.clear();
    for (const c of cards) { if (!c.id) c.id = String(seq++); views.set(c.id, buildCard(c)); }
    changed(); arrange();
  }

  // ---- 操作
  $('fx').addEventListener('input', changed);
  $('target').addEventListener('input', changed);
  for (const id of ['q', 'fv', 'sort']) $(id).addEventListener('input', arrange);
  $('again').addEventListener('click', arrange);
  $('openDraft').addEventListener('change', () => { for (const v of views.values()) v.draft.open = $('openDraft').checked; });
  $('compact').addEventListener('change', () => $('list').classList.toggle('compact', $('compact').checked));

  $('csv').addEventListener('change', async ev => {
    const file = ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
      catch (e) { text = new TextDecoder('shift_jis').decode(buf); }
      const r = C.readInventory(text);
      if (!r.cards.length) throw new Error('「在庫中」の行がありませんでした。今の一覧はそのまま残しています。');
      const skipped = C.carryOver(cards.filter(c => c.src === 'csv'), r.cards);
      cards = [...r.cards, ...cards.filter(c => c.src === 'manual')];
      for (const id of ['q', 'fv']) $(id).value = '';
      msg('csvMsg', '在庫中 ' + r.cards.length + '件を読み込みました。在庫中以外の ' + r.other + '件は除きました。'
        + (r.blank ? '在庫区分が空欄の ' + r.blank + '件も除いたので、在庫表を確認してください。' : '')
        + (skipped ? '見分けがつかない同じカードの枚数が変わったため、' + skipped + '件は前の入力を引き継いでいません。' : ''), r.blank || skipped);
      rebuild();
    } catch (e) { msg('csvMsg', '読み込めませんでした。' + e.message, true); }
  });

  $('add').addEventListener('click', () => {
    const c = C.newCard({ id: String(seq++) });
    cards.push(c); views.set(c.id, buildCard(c));
    for (const id of ['q', 'fv']) $(id).value = '';
    changed(); arrange();
    const v = views.get(c.id); v.root.scrollIntoView({ block: 'start' }); v.root.querySelector('input').focus();
  });

  $('clear').addEventListener('click', () => {
    if (!confirm('カードと入力した価格を全部消しますか?(在庫表、設定、登録した英語名は残ります)')) return;
    cards = []; msg('csvMsg', ''); rebuild();
  });
  $('resetSet').addEventListener('click', () => {
    if (!confirm('設定を最初の値に戻しますか?確認済みの印も消えます。')) return;
    settings = C.defaultSettings(); buildSettings(); changed();
  });

  const num = (x, d) => (typeof x === 'number' ? (d ? Number(x.toFixed(d)) : C.int(x)) : x || '要確認');
  const inp = x => { const n = C.parseNum(x); return n === null ? '' : Number.isNaN(n) ? '要確認' : n; };
  const shownViews = () => [...$('list').children].map(root => [...views.values()].find(v => v.root === root));
  function download(name, rows) {
    const url = URL.createObjectURL(new Blob([C.toCSV(rows)], { type: 'text/csv;charset=utf-8' }));
    const a = el('a', { href: url, download: name + '_' + today().replace(/\//g, '') + '.csv' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  $('saveDraft').addEventListener('click', () => {
    const rows = [['カード番号', 'カード名', '種類', 'PSAの評価', 'PSAの証明番号', '英語名', 'セット名(英語)', '英語タイトル', '文字数', '英語説明文', '販売価格(ドル)', '最低価格(ドル)', '出品の判定', '計算の状態', '下書きの要確認', '計算の警告']];
    for (const { c, r, b, listing } of shownViews()) {
      rows.push([D.numberOf(c) || '要確認', c.name, c.kind || '要確認', c.grade || '要確認', D.clean(c.cert) || '要確認',
        D.clean(D.nameOf(c, names, 'en')) || '要確認', D.clean(D.nameOf(c, names, 'set')) || '要確認',
        b.title || '要確認', b.title ? b.length : '', b.description || '要確認', inp(c.price) || '要確認', num(r.min || (r.individual ? '個別に確認' : '要確認'), 2),
        listing, r.provisional ? '仮計算' : '確認済み', [...b.check, ...(b.over ? ['タイトルが80文字を超えている'] : []), ...b.notes].join(' / '), r.warnings.join(' / ')]);
    }
    download('ebay出品下書き', rows);
  });

  $('save').addEventListener('click', () => {
    const rows = [['カード番号', 'カード名', '種類', '原価(円)', '発送先', '販売価格(ドル)', '請求送料(ドル)', '国際送料(円)', '送料に関税を含む', '為替', 'eBay利益(円)', '利益率(%)', '最低価格(ドル)', '希望利益(円)', '希望利益が残る価格(ドル)', 'メルカリ想定価格(円)', 'メルカリ利益(円)', '判定', '計算の状態', '警告']];
    for (const { c, r } of shownViews()) {
      const none = r.individual ? '個別に確認' : '要確認';
      rows.push([c.number, c.name, c.kind || '未確認', num(C.parseNum(c.costRaw)), C.DESTS[c.dest], inp(c.price), inp(c.charge),
        inp(c.intl === null ? settings[c.dest + '.ship'].v : c.intl), r.inc ? 'はい' : 'いいえ', inp($('fx').value),
        num(r.ebay ? r.ebay.profit : none), r.ebay ? num(r.ebay.margin * 100, 1) : none, num(r.min || none, 2),
        inp($('target').value), $('target').value.trim() ? num(r.target || none, 2) : '', inp(c.mPrice), num(r.mercari),
        verdictText(r), r.provisional ? '仮計算' : '確認済み', r.warnings.join(' / ')]);
    }
    download('ebay利益計算', rows);
  });

  load(); buildSettings(); rebuild();
})();
