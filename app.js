/* =========================================================
   이치방쿠지 손익 계산기 — app.js
   계산 규칙
   - 회수액 = Σ(등급 잔여 × 시세) + 라스트원상 + (남은 매수 − 상위상 합) × 하위상 평균
   - 라스트원상은 잔여를 전부 인수할 때만 지급 → N회 기대값에서는 제외
   - N회 상위상 1개 이상 확률 = 1 − ((남은 매수 − 상위상 잔여) / 남은 매수)^N
   - 손익분기 잔여 = (상위상 회수 + 라스트원 − 하위상 단가 × 상위상 잔여) / (1회 가격 − 하위상 단가)

   보안 원칙
   - 동적 텍스트는 textContent / createTextNode 로만 그립니다(innerHTML 미사용).
   - 외부로 나가는 요청은 같은 폴더의 data/kuji-series.json 하나뿐입니다.
   - API 키·개인정보·서버 저장·쿠키 저장이 없습니다.
   ========================================================= */
(function () {
  'use strict';

  /* ---------- helpers ---------- */
  const NF = new Intl.NumberFormat('ko-KR');
  const fmt = (n) => NF.format(Math.round(Number.isFinite(n) ? n : 0));
  const won = (n) => fmt(n) + '원';
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '-' : '') + fmt(Math.abs(n)) + '원';
  const el = (id) => document.getElementById(id);

  function clampInt(v, lo, hi) {
    const n = parseInt(v, 10);
    if (!Number.isFinite(n)) return lo;
    return Math.min(hi, Math.max(lo, n));
  }
  function readMoney(node) {
    const digits = String(node.value || '').replace(/[^\d]/g, '');
    return digits ? parseInt(digits, 10) : 0;
  }
  function pctText(v) {
    if (!Number.isFinite(v)) return '—';
    if (v > 99.9 && v < 100) return '99.9%';
    if (v >= 10) return v.toFixed(1).replace(/\.0$/, '') + '%';
    if (v >= 1) return v.toFixed(1) + '%';
    return v.toFixed(2) + '%';
  }
  function makeEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function setUnitText(node, value, unit) {
    if (!node) return;
    node.textContent = '';
    node.appendChild(document.createTextNode(value));
    const small = document.createElement('small');
    small.textContent = unit;
    node.appendChild(small);
  }
  function safeHref(url) {
    const s = String(url || '');
    return /^https:\/\//i.test(s) ? s : '#';
  }

  /* ---------- 프리셋 (예시 구성) ---------- */
  const PRESETS = {
    standard: {
      price: 12000,
      total: 80,
      remain: 80,
      grades: [
        { id: 'A', name: 'A상', desc: '피규어', qty: 2, price: 45000 },
        { id: 'B', name: 'B상', desc: '피규어', qty: 4, price: 25000 },
        { id: 'C', name: 'C상', desc: '미니피규어', qty: 10, price: 12000 }
      ],
      lastOn: true,
      lastPrice: 90000,
      low: 4000,
      includeLow: true
    },
    large: {
      price: 13000,
      total: 85,
      remain: 85,
      grades: [
        { id: 'A', name: 'A상', desc: '대형 피규어', qty: 2, price: 65000 },
        { id: 'B', name: 'B상', desc: '피규어', qty: 4, price: 30000 },
        { id: 'C', name: 'C상', desc: '미니피규어', qty: 8, price: 15000 }
      ],
      lastOn: true,
      lastPrice: 120000,
      low: 4500,
      includeLow: true
    },
    mini: {
      price: 10000,
      total: 70,
      remain: 70,
      grades: [
        { id: 'A', name: 'A상', desc: '피규어', qty: 3, price: 30000 },
        { id: 'B', name: 'B상', desc: '피규어', qty: 6, price: 18000 },
        { id: 'C', name: 'C상', desc: '러버·소품', qty: 12, price: 8000 }
      ],
      lastOn: true,
      lastPrice: 55000,
      low: 3000,
      includeLow: true
    }
  };

  const EXTRA_LETTERS = ['D', 'E', 'F', 'G'];
  const TABS = ['calc', 'lineup'];

  /* ---------- 상태 ---------- */
  const state = {
    price: 0,
    total: 0,
    remain: 0,
    drawn: 0,
    grades: [],
    lastOn: true,
    lastPrice: 0,
    low: 0,
    includeLow: true,
    lineup: [],
    lineupMeta: null,
    filter: 'all'
  };

  let lastCalc = null;
  let toastTimer = null;
  let copyTimer = null;

  /* ---------- 등급 행 ---------- */
  const chipClass = (id) => (id === 'A' ? 'chip-a' : id === 'B' ? 'chip-b' : id === 'C' ? 'chip-c' : 'chip-extra');

  function renderGrades() {
    const box = el('grade-rows');
    if (!box) return;
    box.textContent = '';
    const frag = document.createDocumentFragment();

    state.grades.forEach((g) => {
      const row = makeEl('div', 'grade-row');
      row.dataset.id = g.id;

      const nameWrap = makeEl('div', 'g-name');
      nameWrap.appendChild(makeEl('span', 'chip ' + chipClass(g.id), g.name));
      const desc = makeEl('span', 'g-desc', g.desc || '추가 등급');
      desc.title = g.desc || '추가 등급';
      nameWrap.appendChild(desc);

      if (g.removable) {
        const remove = makeEl('button', 'g-remove', '삭제');
        remove.type = 'button';
        remove.dataset.act = 'remove';
        remove.dataset.id = g.id;
        remove.setAttribute('aria-label', g.name + ' 행 삭제');
        nameWrap.appendChild(remove);
      }

      const prob = makeEl('div', 'g-prob');
      prob.appendChild(makeEl('span', null, '1뽑'));
      const probValue = makeEl('b', null, '—');
      probValue.dataset.prob = g.id;
      prob.appendChild(probValue);

      const qtyWrap = makeEl('div', 'g-qty');
      qtyWrap.appendChild(makeEl('span', 'mini-label', '남은 수량'));
      const stepper = makeEl('div', 'stepper');
      const dec = makeEl('button', null, '−');
      dec.type = 'button';
      dec.dataset.act = 'dec';
      dec.dataset.id = g.id;
      dec.setAttribute('aria-label', g.name + ' 남은 수량 1장 줄이기');
      const qtyInput = document.createElement('input');
      qtyInput.type = 'number';
      qtyInput.inputMode = 'numeric';
      qtyInput.min = '0';
      qtyInput.step = '1';
      qtyInput.value = String(g.qty);
      qtyInput.dataset.role = 'qty';
      qtyInput.dataset.id = g.id;
      qtyInput.setAttribute('aria-label', g.name + ' 남은 수량');
      const inc = makeEl('button', null, '+');
      inc.type = 'button';
      inc.dataset.act = 'inc';
      inc.dataset.id = g.id;
      inc.setAttribute('aria-label', g.name + ' 남은 수량 1장 늘리기');
      stepper.appendChild(dec);
      stepper.appendChild(qtyInput);
      stepper.appendChild(inc);
      qtyWrap.appendChild(stepper);

      const priceWrap = makeEl('div', 'g-price');
      priceWrap.appendChild(makeEl('span', 'mini-label', '중고 시세(원)'));
      const moneyWrap = makeEl('span', 'input-money');
      const priceInput = document.createElement('input');
      priceInput.type = 'text';
      priceInput.inputMode = 'numeric';
      priceInput.autocomplete = 'off';
      priceInput.value = fmt(g.price);
      priceInput.dataset.role = 'gprice';
      priceInput.dataset.id = g.id;
      priceInput.setAttribute('aria-label', g.name + ' 중고 시세');
      moneyWrap.appendChild(priceInput);
      moneyWrap.appendChild(makeEl('span', 'unit', '원'));
      priceWrap.appendChild(moneyWrap);

      row.appendChild(nameWrap);
      row.appendChild(prob);
      row.appendChild(qtyWrap);
      row.appendChild(priceWrap);
      frag.appendChild(row);
    });

    box.appendChild(frag);
  }

  function setGradeQty(grade, next) {
    grade.qty = clampInt(next, 0, state.remain);
    const input = document.querySelector('[data-role="qty"][data-id="' + grade.id + '"]');
    if (input && document.activeElement !== input) input.value = String(grade.qty);
    refresh();
  }

  /* ---------- 입력 동기화 ---------- */
  function syncInputs() {
    el('in-price').value = fmt(state.price);
    el('in-total').value = state.total;
    el('in-remain').value = state.remain;
    el('in-drawn').value = state.drawn;
    el('in-low').value = fmt(state.low);
    el('in-include-low').checked = state.includeLow;
  }

  function setRemain(value, source) {
    state.remain = clampInt(value, 0, Math.max(0, state.total));
    state.drawn = Math.max(0, state.total - state.remain);
    if (source !== 'remain') el('in-remain').value = state.remain;
    if (source !== 'drawn') el('in-drawn').value = state.drawn;
    refresh();
  }

  function setLastUi() {
    document.querySelectorAll('[data-last]').forEach((btn) => {
      const on = (btn.dataset.last === '1') === state.lastOn;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    const block = el('last-block');
    if (block) block.classList.toggle('is-off', !state.lastOn);
    const priceInput = el('in-last-price');
    if (priceInput) priceInput.disabled = !state.lastOn;
  }

  /* ---------- 프리셋 ---------- */
  function setPresetActive(key) {
    document.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.preset === key);
    });
  }

  function applyPreset(key) {
    const p = PRESETS[key] || PRESETS.standard;
    state.price = p.price;
    state.total = p.total;
    state.remain = p.remain;
    state.drawn = p.total - p.remain;
    state.grades = p.grades.map((g) => ({ id: g.id, name: g.name, desc: g.desc, qty: g.qty, price: g.price }));
    state.lastOn = p.lastOn;
    state.lastPrice = p.lastPrice;
    state.low = p.low;
    state.includeLow = p.includeLow;
    syncInputs();
    setLastUi();
    renderGrades();
    refresh();
    setPresetActive(key);
    el('loaded-bar').hidden = true;
  }

  function clearPreset() {
    setPresetActive('');
  }

  /* ---------- 계산 + 화면 반영 ---------- */
  function refresh() {
    const price = state.price;
    const R = state.remain;
    const topQty = state.grades.reduce((s, g) => s + g.qty, 0);
    const topValue = state.grades.reduce((s, g) => s + g.qty * g.price, 0);
    const lowQty = Math.max(0, R - topQty);
    const lowValue = state.includeLow ? lowQty * state.low : 0;
    const lastValue = state.lastOn && R > 0 ? state.lastPrice : 0;

    const recovery = R > 0 ? topValue + lastValue + lowValue : 0;
    const cost = R * price;
    const net = recovery - cost;
    const rate = cost > 0 ? (recovery / cost) * 100 : 0;
    const ev = R > 0 ? recovery / R : 0;
    // 등급 잔여 합이 남은 매수보다 많으면 계산 자체가 성립하지 않음
    const invalid = R > 0 && topQty > R;

    /* --- 판정 카드 --- */
    el('vp-remain').textContent = fmt(R);
    setUnitText(el('remain-value'), fmt(R), '매');
    if (invalid) {
      el('ev-value').textContent = '—';
      el('recovery-value').textContent = '—';
      el('net-value').textContent = '—';
    } else {
      setUnitText(el('ev-value'), fmt(ev), '원');
      setUnitText(el('recovery-value'), fmt(recovery), '원');
      setUnitText(el('net-value'), (net > 0 ? '+' : net < 0 ? '-' : '') + fmt(Math.abs(net)), '원');
    }
    el('net-sub').textContent = invalid
      ? '등급 잔여 합 ' + fmt(topQty) + '매 > 남은 ' + fmt(R) + '매 — 수량을 먼저 맞춰 주세요'
      : '총 비용 ' + won(cost) + ' · 기대 회수 ' + won(recovery);
    el('rate-value').textContent = invalid ? '—' : rate.toFixed(1) + '%';
    el('gauge-fill').style.width = invalid ? '0%' : Math.min(100, Math.max(0, rate / 1.5)) + '%';

    let cls = 'is-red';
    let badge = '🔴 과금 주의';
    if (R === 0) {
      cls = 'is-amber';
      badge = '⚪ 판 종료';
    } else if (invalid) {
      cls = 'is-amber';
      badge = '⚠️ 구성 확인 필요';
    } else if (rate >= 100) {
      cls = 'is-green';
      badge = '🟢 이득 구간';
    } else if (rate >= 85) {
      cls = 'is-amber';
      badge = '🟡 본전·취향 구간';
    }
    const verdict = el('verdict');
    verdict.classList.remove('is-red', 'is-amber', 'is-green');
    verdict.classList.add(cls);
    el('state-badge').textContent = badge;

    /* --- 쿠팡 타깃 버튼 강조 --- */
    const promoBtn = document.querySelector('[data-coupang-slot="price-compare"]');
    if (promoBtn) promoBtn.classList.toggle('is-emphasis', R > 0 && rate < 85);
    const promoHint = el('promo-hint');
    if (promoHint) {
      if (R === 0) promoHint.textContent = '판이 끝났다면 다음 판을 기다리거나 단품 시세를 확인해 보세요.';
      else if (rate < 85) promoHint.textContent = '환수율 ' + rate.toFixed(0) + '% — 뽑기 전에 원하는 상의 단품 가격을 먼저 확인해 보세요.';
      else if (rate < 100) promoHint.textContent = '환수율 ' + rate.toFixed(0) + '% — 본전 근처입니다. 원하는 상이 있으면 단품이 더 쌀 수 있어요.';
      else promoHint.textContent = '환수율 ' + rate.toFixed(0) + '% — 이득 구간이지만, 시세 변동을 꼭 확인하세요.';
    }

    /* --- 기본 정보 --- */
    const remainPct = state.total > 0 ? (R / state.total) * 100 : 0;
    el('remain-pct').textContent = '판의 ' + remainPct.toFixed(0) + '%';
    el('remain-bar-fill').style.width = Math.min(100, Math.max(0, remainPct)) + '%';
    el('remain-foot').textContent =
      '뽑은 ' + fmt(state.drawn) + '회 · 사용 ' + won(state.drawn * price) + ' · 남은 ' + fmt(R) + '매';

    /* --- 등급 확률 --- */
    document.querySelectorAll('[data-prob]').forEach((node) => {
      const g = state.grades.find((x) => x.id === node.dataset.prob);
      if (!g) return;
      node.textContent = R > 0 ? pctText((g.qty / R) * 100) : '—';
    });

    el('grade-warn').hidden = !(topQty > R);
    el('low-summary').textContent =
      '상위상 잔여 ' + fmt(topQty) + '매 · 하위상 ' + fmt(lowQty) + '매 × ' + won(state.low) +
      (state.includeLow ? '' : ' (회수 미포함)');

    /* --- 전량 인수 표 --- */
    el('cmp-cost-formula').textContent = won(price) + ' × ' + fmt(R) + '매';
    el('cmp-cost').textContent = won(cost);
    const names = state.grades.filter((g) => g.qty > 0).map((g) => g.name).join('·');
    el('cmp-top-formula').textContent = (names || '상위상') + ' ' + fmt(topQty) + '매';
    el('cmp-top').textContent = invalid ? '—' : R > 0 ? won(topValue) : '—';
    el('cmp-last').textContent = invalid ? '—' : !state.lastOn ? '미포함' : R > 0 ? won(lastValue) : '—';
    el('cmp-low-formula').textContent = state.includeLow
      ? fmt(lowQty) + '매 × ' + won(state.low)
      : '회수 미포함';
    el('cmp-low').textContent = invalid ? '—' : R > 0 ? won(lowValue) : '—';
    el('cmp-recovery').textContent = invalid ? '—' : won(recovery);
    const netNode = el('cmp-net');
    netNode.textContent = invalid ? '—' : signed(net);
    netNode.classList.toggle('is-neg', !invalid && net < 0);
    netNode.classList.toggle('is-pos', !invalid && net > 0);

    /* --- N회 카드 --- */
    const unitValue = R > 0 ? (topValue + lowValue) / R : 0;
    [1, 3, 5, 10].forEach((n) => {
      const isFull = R > 0 && n >= R;
      const eff = Math.min(n, R);
      const nCost = eff * price;
      const nRec = isFull ? recovery : eff * unitValue;
      const nNet = nRec - nCost;
      const safeTop = Math.min(topQty, R);
      const nProb = R > 0 ? (1 - Math.pow((R - safeTop) / R, eff)) * 100 : 0;

      el('n-cost-' + n).textContent = won(nCost);
      if (invalid) {
        el('n-rec-' + n).textContent = '—';
        el('n-net-' + n).textContent = '—';
        el('n-prob-' + n).textContent = '—';
        el('n-prob-' + n).parentNode.classList.add('is-muted');
      } else {
        el('n-rec-' + n).textContent = won(nRec);
        const nNetNode = el('n-net-' + n);
        nNetNode.textContent = signed(nNet);
        nNetNode.classList.toggle('is-neg', nNet < 0);
        nNetNode.classList.toggle('is-pos', nNet > 0);
        el('n-prob-' + n).textContent = pctText(nProb);
        el('n-prob-' + n).parentNode.classList.remove('is-muted');
      }
      el('n-note-' + n).textContent = isFull ? '전량' : '';
    });

    /* --- 손익분기 --- */
    const lowUnit = state.includeLow ? state.low : 0;
    const fixedRecovery = topValue + (state.lastOn ? state.lastPrice : 0);
    let beNum = 0;
    let beInfinite = false;
    if (price > 0) {
      const denom = price - lowUnit;
      if (denom <= 0) beInfinite = true;
      else beNum = Math.floor((fixedRecovery - lowUnit * topQty) / denom);
    }
    beNum = Math.max(0, beNum);
    const feasible = beInfinite || (beNum >= topQty && beNum > 0);

    const beNumNode = el('be-num');
    const beDesc = el('be-desc');
    const beSub = el('be-sub');

    if (R === 0) {
      beNumNode.textContent = '—';
      beDesc.textContent = '잔여가 없어 판이 끝났습니다.';
      beSub.textContent = '남은 매수를 입력하면 다시 계산합니다.';
    } else if (invalid) {
      beNumNode.textContent = '—';
      beDesc.textContent = '등급 잔여 수량 합이 남은 매수보다 큽니다. 수량을 먼저 맞춰 주세요.';
      beSub.textContent = '상위상 잔여 ' + fmt(topQty) + '매 > 남은 ' + fmt(R) + '매';
    } else if (beInfinite) {
      beNumNode.textContent = '0';
      beDesc.textContent = '하위상 평균 시세만으로 1회 가격을 넘어, 어느 잔여에서도 전량 인수가 본전 이상입니다.';
      beSub.textContent = '하위상 ' + won(state.low) + ' ≥ 1회 ' + won(price);
    } else if (!feasible) {
      beNumNode.textContent = '—';
      beDesc.textContent = '현재 상위상 시세 합계로는 전량 인수가 본전에 닿지 않습니다.';
      beSub.textContent = '상위상+라스트원 ' + won(fixedRecovery) + ' < 남은 ' + fmt(R) + '매 비용 ' + won(cost);
    } else {
      beNumNode.textContent = fmt(beNum);
      if (R <= beNum) {
        beDesc.textContent = '지금 잔여 ' + fmt(R) + '매는 손익분기(' + fmt(beNum) + '매) 이하 — 전량 인수가 본전 이상입니다.';
        beSub.textContent = '현재 ' + fmt(R) + '매 · 손익분기까지 여유 ' + fmt(beNum - R) + '매';
      } else {
        beDesc.textContent = '남은 매수가 ' + fmt(beNum) + '매 이하로 줄면 전량 인수가 본전 이상입니다.';
        beSub.textContent = '현재 ' + fmt(R) + '매 · ' + fmt(R - beNum) + '매 더 줄여야 본전';
      }
    }

    lastCalc = {
      price: price, R: R, topQty: topQty, topValue: topValue,
      lowQty: lowQty, lowValue: lowValue, lastValue: lastValue,
      recovery: recovery, cost: cost, net: net, rate: rate, ev: ev, invalid: invalid
    };
  }

  /* ---------- 결과 한 줄 복사 ---------- */
  function buildShareText() {
    if (!lastCalc) return '';
    const c = lastCalc;
    const bits = state.grades.filter((g) => g.qty > 0).map((g) => g.id + g.qty).join('·');
    const lastBit = state.lastOn && c.R > 0 ? '라스트원1' : '';
    const inside = [bits, lastBit].filter(Boolean).join('·') || '상위상 없음';
    let verdict = '본전';
    if (c.R === 0) verdict = '판 종료';
    else if (c.net > 0) verdict = signed(c.net) + ' 이득';
    else if (c.net < 0) verdict = signed(c.net) + ' 손실';
    return '[이치방쿠지 손익 계산기] 남은 ' + fmt(c.R) + '매 (' + inside + ') → 전량 인수 ' + verdict +
      ' / 1뽑 기댓값 ' + won(c.ev) + '\n' + location.href.split('#')[0];
  }

  function legacyCopy(text) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try { document.execCommand('copy'); } catch (err) { /* 구형 브라우저 무시 */ }
    document.body.removeChild(area);
  }

  function copyResult() {
    const text = buildShareText();
    if (!text) return;
    if (lastCalc && lastCalc.invalid) {
      toast('등급 잔여 수량을 먼저 맞춰 주세요');
      return;
    }
    const done = () => {
      toast('복사되었습니다!');
      const btn = el('copy-result');
      const label = el('copy-label');
      if (btn) btn.classList.add('is-done');
      if (label) label.textContent = '복사되었습니다!';
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        if (btn) btn.classList.remove('is-done');
        if (label) label.textContent = '현재 판 결과 한 줄 복사';
      }, 2400);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => { legacyCopy(text); done(); });
    } else {
      legacyCopy(text);
      done();
    }
  }

  /* ---------- 탭 ---------- */
  function switchTab(name, opts) {
    if (TABS.indexOf(name) === -1) name = 'calc';
    document.querySelectorAll('[data-tab]').forEach((tab) => {
      const on = tab.dataset.tab === name;
      tab.classList.toggle('is-active', on);
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    });
    document.querySelectorAll('.panel').forEach((panel) => {
      const on = panel.id === 'panel-' + name;
      panel.hidden = !on;
      panel.classList.toggle('is-active', on);
    });
    if (!opts || !opts.silent) {
      try {
        if (name === 'lineup') history.replaceState(null, '', '#lineup');
        else history.replaceState(null, '', location.pathname + location.search);
      } catch (err) { /* file:// 등에서 실패해도 무시 */ }
    }
  }

  /* ---------- 토스트 ---------- */
  function toast(message) {
    const node = el('toast');
    if (!node) return;
    node.textContent = message;
    node.hidden = false;
    requestAnimationFrame(() => node.classList.add('is-show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      node.classList.remove('is-show');
      setTimeout(() => { node.hidden = true; }, 240);
    }, 3400);
  }

  /* ---------- 라인업 ---------- */
  function buildSeriesCard(s) {
    const card = makeEl('article', 'series-card');
    card.dataset.series = s.id;

    const top = makeEl('div', 'sc-top');
    top.appendChild(makeEl('span', 'sc-badge sc-' + (s.badge || 'hot'), s.badgeLabel || ''));
    top.appendChild(makeEl('span', 'sc-release', s.releaseLabel || ''));
    card.appendChild(top);

    card.appendChild(makeEl('h3', 'sc-title', s.title));
    card.appendChild(makeEl('p', 'sc-jp', s.titleJp));

    const meta = makeEl('p', 'sc-meta');
    meta.appendChild(makeEl('b', null, '1회 ' + fmt(s.priceKrw) + '원'));
    meta.appendChild(makeEl('span', null, fmt(s.priceJpy) + '엔'));
    meta.appendChild(makeEl('span', null, '총 ' + fmt(s.totalTickets) + '매*'));
    card.appendChild(meta);

    const list = makeEl('ul', 'sc-grades');
    (s.grades || []).forEach((g) => {
      const li = document.createElement('li');
      li.appendChild(makeEl('span', 'chip ' + chipClass(g.id), g.name));
      const item = makeEl('span', 'sc-item', g.item);
      item.title = g.item;
      li.appendChild(item);
      li.appendChild(makeEl('span', 'sc-price', fmt(g.price) + '원'));
      list.appendChild(li);
    });
    if (s.lastOne) {
      const li = makeEl('li', 'is-last');
      li.appendChild(makeEl('span', 'chip chip-last', '라스트'));
      const item = makeEl('span', 'sc-item', s.lastOne.item);
      item.title = s.lastOne.item;
      li.appendChild(item);
      li.appendChild(makeEl('span', 'sc-price', fmt(s.lastOne.price) + '원'));
      list.appendChild(li);
    }
    card.appendChild(list);

    card.appendChild(makeEl('p', 'sc-note', (s.note ? s.note + ' · ' : '') + '참고 시세·수량 예시'));

    const foot = makeEl('div', 'sc-foot');
    const loadBtn = makeEl('button', 'sc-load', '계산기에 불러오기');
    loadBtn.type = 'button';
    loadBtn.dataset.load = s.id;
    const link = makeEl('a', 'sc-link', '공식 페이지 ↗');
    link.href = safeHref(s.officialUrl);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    foot.appendChild(loadBtn);
    foot.appendChild(link);
    card.appendChild(foot);

    return card;
  }

  function renderLineup() {
    const grid = el('series-grid');
    if (!grid) return;
    const list = state.lineup.filter((s) => {
      if (state.filter === 'all') return true;
      return s.badge === state.filter;
    });

    grid.textContent = '';
    if (!list.length) {
      grid.appendChild(makeEl('p', 'series-empty', '해당하는 시리즈가 없습니다.'));
      return;
    }
    const frag = document.createDocumentFragment();
    list.forEach((s) => frag.appendChild(buildSeriesCard(s)));
    grid.appendChild(frag);
  }

  function loadSeries(id) {
    const s = state.lineup.find((x) => x.id === id);
    if (!s) return;
    state.price = s.priceKrw;
    state.total = s.totalTickets;
    state.remain = s.totalTickets;
    state.drawn = 0;
    state.grades = s.grades.map((g) => ({ id: g.id, name: g.name, desc: g.item, qty: g.qty, price: g.price }));
    state.lastOn = !!(s.lastOne && s.lastOne.price > 0);
    state.lastPrice = s.lastOne ? s.lastOne.price : 0;
    state.low = s.low || 0;
    state.includeLow = true;
    syncInputs();
    setLastUi();
    renderGrades();
    refresh();
    setPresetActive('');
    el('loaded-title').textContent = s.title;
    el('loaded-bar').hidden = false;
    switchTab('calc');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    toast('‘' + s.title + '’ 구성을 불러왔습니다. 남은 매수만 조정하세요.');
  }

  function loadLineup() {
    const grid = el('series-grid');
    if (grid) {
      grid.textContent = '';
      grid.appendChild(makeEl('p', 'series-empty', '라인업을 불러오는 중…'));
    }
    fetch('data/kuji-series.json', { cache: 'no-cache' })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then((data) => {
        state.lineup = Array.isArray(data.series) ? data.series : [];
        state.lineupMeta = data.meta || {};
        renderLineup();
        const meta = state.lineupMeta;
        const note = el('data-note');
        if (note) {
          note.textContent = (meta.sourceNote ? meta.sourceNote + ' ' : '') +
            (meta.estimateNote ? meta.estimateNote + ' ' : '') +
            (meta.priceNote ? meta.priceNote + ' ' : '') +
            '기준일 ' + (meta.updatedAt || '-') + '.';
        }
      })
      .catch(() => {
        if (!grid) return;
        grid.textContent = '';
        grid.appendChild(makeEl('p', 'series-empty', '라인업을 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.'));
      });
  }

  /* ---------- 이벤트 ---------- */
  function bindMoneyInput(id) {
    const node = el(id);
    node.addEventListener('input', () => {
      const v = readMoney(node);
      if (node.value !== '') node.value = fmt(v);
      if (id === 'in-price') state.price = v;
      else if (id === 'in-low') state.low = v;
      else if (id === 'in-last-price') state.lastPrice = v;
      clearPreset();
      refresh();
    });
    node.addEventListener('blur', () => {
      if (id === 'in-price') node.value = fmt(state.price);
      else if (id === 'in-low') node.value = fmt(state.low);
      else if (id === 'in-last-price') node.value = fmt(state.lastPrice);
    });
  }

  function bindNumberInput(id, apply) {
    const node = el(id);
    node.addEventListener('input', () => {
      if (node.value === '') return;
      apply(node);
      clearPreset();
    });
    node.addEventListener('blur', () => {
      if (node.value === '') node.value = id === 'in-total' ? state.total : 0;
    });
  }

  function init() {
    /* 탭 */
    document.querySelectorAll('[data-tab]').forEach((tab) => {
      tab.addEventListener('click', () => switchTab(tab.dataset.tab));
      tab.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        const i = TABS.indexOf(tab.dataset.tab);
        const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
        switchTab(next);
        const node = document.querySelector('[data-tab="' + next + '"]');
        if (node) node.focus();
      });
    });

    /* 프리셋 */
    document.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyPreset(btn.dataset.preset === 'reset' ? 'standard' : btn.dataset.preset);
      });
    });

    /* 기본 입력 */
    bindMoneyInput('in-price');
    bindMoneyInput('in-low');
    bindMoneyInput('in-last-price');

    bindNumberInput('in-total', (node) => {
      state.total = clampInt(node.value, 1, 999);
      state.drawn = Math.min(state.drawn, state.total);
      state.remain = state.total - state.drawn;
      el('in-remain').value = state.remain;
      el('in-drawn').value = state.drawn;
      refresh();
    });
    bindNumberInput('in-drawn', (node) => {
      state.drawn = clampInt(node.value, 0, state.total);
      setRemain(state.total - state.drawn, 'drawn');
    });
    bindNumberInput('in-remain', (node) => {
      setRemain(clampInt(node.value, 0, Math.max(0, state.total)), 'remain');
    });

    /* 남은 매수 퀵 버튼 */
    document.querySelectorAll('[data-remain]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setRemain(state.remain + parseInt(btn.dataset.remain, 10), 'button');
        clearPreset();
      });
    });

    /* 등급 행 */
    el('grade-rows').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const grade = state.grades.find((g) => g.id === btn.dataset.id);
      if (!grade) return;
      const act = btn.dataset.act;
      if (act === 'inc') setGradeQty(grade, grade.qty + 1);
      else if (act === 'dec') setGradeQty(grade, grade.qty - 1);
      else if (act === 'remove') {
        state.grades = state.grades.filter((g) => g.id !== grade.id);
        renderGrades();
        refresh();
        clearPreset();
      }
    });

    el('grade-rows').addEventListener('input', (e) => {
      const t = e.target;
      const grade = state.grades.find((g) => g.id === t.dataset.id);
      if (!grade) return;
      if (t.dataset.role === 'qty') {
        grade.qty = clampInt(t.value, 0, state.remain);
        if (t.value !== '' && String(grade.qty) !== t.value) t.value = String(grade.qty);
      } else if (t.dataset.role === 'gprice') {
        grade.price = readMoney(t);
        if (t.value !== '') t.value = fmt(grade.price);
      }
      clearPreset();
      refresh();
    });

    el('grade-rows').addEventListener('blur', (e) => {
      const t = e.target;
      if (t.dataset && t.dataset.role === 'gprice') {
        const grade = state.grades.find((g) => g.id === t.dataset.id);
        if (grade) t.value = fmt(grade.price);
      }
    }, true);

    /* 등급 행 추가 */
    el('add-grade').addEventListener('click', () => {
      const used = state.grades.map((g) => g.id);
      const next = EXTRA_LETTERS.find((l) => used.indexOf(l) === -1);
      if (!next) return;
      state.grades.push({ id: next, name: next + '상', desc: '추가 등급', qty: 1, price: 10000, removable: true });
      renderGrades();
      refresh();
      clearPreset();
    });

    /* 라스트원 토글 */
    document.querySelectorAll('[data-last]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.lastOn = btn.dataset.last === '1';
        setLastUi();
        clearPreset();
        refresh();
      });
    });

    /* 하위상 포함 */
    el('in-include-low').addEventListener('change', (e) => {
      state.includeLow = e.target.checked;
      clearPreset();
      refresh();
    });

    /* 불러온 구성 바 */
    const clearLoaded = el('loaded-clear');
    if (clearLoaded) {
      clearLoaded.addEventListener('click', () => {
        el('loaded-bar').hidden = true;
      });
    }

    /* 결과 한 줄 복사 */
    const copyBtn = el('copy-result');
    if (copyBtn) copyBtn.addEventListener('click', copyResult);

    /* 라인업 필터 */
    document.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filter = btn.dataset.filter;
        document.querySelectorAll('[data-filter]').forEach((b) => b.classList.toggle('is-active', b === btn));
        renderLineup();
      });
    });

    /* 라인업 카드 */
    el('series-grid').addEventListener('click', (e) => {
      const loadBtn = e.target.closest('[data-load]');
      if (loadBtn) {
        loadSeries(loadBtn.dataset.load);
        return;
      }
      const card = e.target.closest('.series-card');
      if (card && !e.target.closest('a')) loadSeries(card.dataset.series);
    });

    const initialTab = location.hash === '#lineup' ? 'lineup' : 'calc';
    switchTab(initialTab, { silent: true });

    applyPreset('standard');
    loadLineup();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
