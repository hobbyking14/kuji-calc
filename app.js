/* =========================================================
   이치방쿠지 손익 계산기 — app.js  (2026-12-11 현장 간편 모드)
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

  /* ---------- 초기 판 : 매장에서 흔한 '20매 남은 판' ---------- */
  const INITIAL = {
    price: 12000,
    total: 80,
    remain: 20,
    grades: [
      { id: 'A', name: 'A상', desc: '피규어', qty: 1, price: 45000 },
      { id: 'B', name: 'B상', desc: '피규어', qty: 1, price: 25000 },
      { id: 'C', name: 'C상', desc: '미니피규어', qty: 3, price: 12000 }
    ],
    lastOn: true,
    lastPrice: 90000,
    low: 4000,
    includeLow: true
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
    loadedSeriesId: null,
    lineup: [],
    lineupMeta: null,
    filter: 'all'
  };

  let lastCalc = null;
  let toastTimer = null;
  let copyTimer = null;
  let miniOn = false;

  /* ---------- 등급 배지 ---------- */
  function badgeClass(id) {
    if (id === 'A') return 'gb-a';
    if (id === 'B') return 'gb-b';
    if (id === 'C') return 'gb-c';
    if (id === 'LAST') return 'gb-last';
    return 'gb-extra';
  }
  function chipClass(id) {
    if (id === 'A') return 'chip-a';
    if (id === 'B') return 'chip-b';
    if (id === 'C') return 'chip-c';
    return 'chip-extra';
  }

  /* ---------- 간편 3단계: 등급 타일 ---------- */
  function renderSimpleGrades() {
    const box = el('simple-grades');
    if (!box) return;
    box.textContent = '';
    const frag = document.createDocumentFragment();

    state.grades.forEach((g) => {
      const card = makeEl('div', 'gcard');
      card.dataset.gcard = g.id;

      card.appendChild(makeEl('span', 'gbadge ' + badgeClass(g.id), g.name));

      const info = makeEl('div', 'ginfo');
      const line = makeEl('b', 'gname');

      const price = makeEl('span', 'gprice', fmt(g.price) + '원');
      price.dataset.sprice = g.id;
      line.appendChild(price);

      const prob = makeEl('span', 'gprob', '—');
      prob.dataset.sprob = g.id;
      line.appendChild(prob);

      const out = makeEl('span', 'gout', '종료(0)');
      line.appendChild(out);

      info.appendChild(line);
      info.appendChild(makeEl('span', 'gmeta', g.desc || '등급 상품'));

      const stepper = makeEl('div', 'qstepper');
      const dec = makeEl('button', null, '−');
      dec.type = 'button';
      dec.dataset.act = 'dec';
      dec.dataset.id = g.id;
      dec.setAttribute('aria-label', g.name + ' 남은 수량 1장 줄이기');

      const input = document.createElement('input');
      input.type = 'number';
      input.inputMode = 'numeric';
      input.min = '0';
      input.step = '1';
      input.value = String(g.qty);
      input.dataset.role = 'qty';
      input.dataset.id = g.id;
      input.setAttribute('aria-label', g.name + ' 남은 수량');

      const inc = makeEl('button', null, '+');
      inc.type = 'button';
      inc.dataset.act = 'inc';
      inc.dataset.id = g.id;
      inc.setAttribute('aria-label', g.name + ' 남은 수량 1장 늘리기');

      stepper.appendChild(dec);
      stepper.appendChild(input);
      stepper.appendChild(inc);

      card.appendChild(info);
      card.appendChild(stepper);
      frag.appendChild(card);
    });

    box.appendChild(frag);
  }

  /* ---------- 상세 모드: 등급 표 ---------- */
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
    grade.qty = clampInt(next, 0, 999);
    refresh();
  }

  /* ---------- 입력 동기화 ---------- */
  function syncInputs() {
    el('in-price').value = fmt(state.price);
    el('in-total').value = state.total;
    el('in-drawn').value = state.drawn;
    el('in-low').value = fmt(state.low);
    el('in-last-price').value = fmt(state.lastPrice);
    el('in-include-low').checked = state.includeLow;
    if (document.activeElement !== el('in-remain')) el('in-remain').value = state.remain;
  }

  function setRemain(value) {
    const v = clampInt(value, 0, 999);
    if (v > state.total) state.total = v;
    state.remain = v;
    state.drawn = Math.max(0, state.total - state.remain);
    el('in-total').value = state.total;
    el('in-drawn').value = state.drawn;
    if (document.activeElement !== el('in-remain')) el('in-remain').value = state.remain;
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
    const simpleLast = el('simple-last');
    if (simpleLast) simpleLast.classList.toggle('is-out', !state.lastOn);
  }

  /* ---------- 프리셋 · 시리즈 ---------- */
  function loadConfig(cfg) {
    state.price = cfg.price;
    state.total = cfg.total;
    state.remain = cfg.remain;
    state.drawn = Math.max(0, cfg.total - cfg.remain);
    state.grades = cfg.grades.map((g) => ({ id: g.id, name: g.name, desc: g.desc, qty: g.qty, price: g.price }));
    state.lastOn = cfg.lastOn;
    state.lastPrice = cfg.lastPrice;
    state.low = cfg.low;
    state.includeLow = cfg.includeLow;
    state.loadedSeriesId = null;
    syncInputs();
    setLastUi();
    renderGrades();
    renderSimpleGrades();
    renderSeriesPicked();
    refresh();
  }

  function applyPrice(value) {
    const v = Math.max(0, parseInt(value, 10) || 0);
    state.price = v;
    syncInputs();
    refresh();
    toast('1회 가격을 ' + won(v) + '으로 바꿨습니다');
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
    state.loadedSeriesId = s.id;
    syncInputs();
    setLastUi();
    renderGrades();
    renderSimpleGrades();
    renderSeriesPicked();
    refresh();
    switchTab('calc');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    toast('‘' + s.title + '’ 구성을 불러왔습니다');
  }

  /* ---------- 선택한 시리즈 안내 ---------- */
  function renderSeriesPicked() {
    const box = el('series-picked');
    if (!box) return;
    const s = state.lineup.find((x) => x.id === state.loadedSeriesId);
    const url = s ? String(s.officialUrl || '') : '';
    if (!s || !/^https:\/\//i.test(url)) {
      box.hidden = true;
      box.removeAttribute('href');
      return;
    }
    box.hidden = false;
    box.href = url;
    box.title = s.title + ' 공식 라인업(1kuji.com) 새 탭에서 열기';
    box.textContent = '';
    box.appendChild(makeEl('span', 'sp-k', '선택됨'));
    box.appendChild(makeEl('b', 'sp-name', s.title));
    box.appendChild(makeEl('span', 'sp-link', '공식 라인업 사진 보기 ↗'));
  }

  /* ---------- 시리즈 칩 ---------- */
  function renderSeriesChips() {
    const box = el('series-chips');
    if (!box) return;
    box.textContent = '';
    if (!state.lineup.length) {
      box.appendChild(makeEl('span', 'schip-empty', '라인업을 불러오지 못했습니다'));
      return;
    }
    const frag = document.createDocumentFragment();
    state.lineup.slice(0, 8).forEach((s) => {
      const b = makeEl('button', 'schip');
      b.type = 'button';
      b.dataset.series = s.id;
      b.appendChild(makeEl('b', null, s.chipLabel || s.title));
      b.appendChild(makeEl('span', null, fmt(s.priceKrw)));
      frag.appendChild(b);
    });
    box.appendChild(frag);
    markChips();
  }

  function markChips() {
    document.querySelectorAll('[data-price]').forEach((btn) => {
      const on = Number(btn.dataset.price) === state.price;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    document.querySelectorAll('[data-series]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.series === state.loadedSeriesId);
    });
    document.querySelectorAll('[data-remain-set]').forEach((btn) => {
      btn.classList.toggle('is-active', Number(btn.dataset.remainSet) === state.remain);
    });
  }

  /* ---------- 메인 티켓 '이득 컷' 배지 ---------- */
  function setCutBadge(cutState, beNum, R) {
    const node = el('verdict-cut');
    if (!node) return;
    let head = '';
    let sub = '';
    if (cutState === 'ok') {
      if (R <= beNum) {
        head = '이득 컷: ' + fmt(beNum) + '매 이하부터 본전';
        sub = fmt(beNum - R) + '매 여유';
      } else {
        head = '이득 컷: ' + fmt(beNum) + '매 이하';
        sub = fmt(R - beNum) + '매 더 빠지면 본전';
      }
    } else if (cutState === 'never') {
      head = '이득 컷: 없음';
      sub = '지금 시세로는 본전 불가';
    } else if (cutState === 'any') {
      head = '이득 컷: 전 구간 본전 이상';
      sub = '하위상 ' + won(state.low) + ' ≥ 1회 ' + won(state.price);
    } else if (cutState === 'invalid') {
      head = '이득 컷: 확인 필요';
      sub = '상위상 수량을 먼저 맞춰 주세요';
    }
    if (!head) {
      node.hidden = true;
      return;
    }
    node.hidden = false;
    node.textContent = '';
    node.appendChild(makeEl('span', 'vc-ico', '🎯'));
    node.appendChild(makeEl('b', 'vc-head', head));
    node.appendChild(makeEl('span', 'vc-sub', sub));
  }

  /* ---------- 상단 고정 미니 결과 바 ---------- */
  function updateMiniBar(cutState, beNum, R, net, rate, invalid) {
    const remainNode = el('mini-remain');
    if (remainNode) remainNode.textContent = fmt(R);

    const netNode = el('mini-net');
    if (netNode) {
      const dead = R === 0 || invalid;
      netNode.textContent = dead ? '—' : signed(net);
      netNode.classList.toggle('is-pos', !dead && net > 0);
      netNode.classList.toggle('is-neg', !dead && net < 0);
    }

    const rateNode = el('mini-rate');
    if (rateNode) rateNode.textContent = (R === 0 || invalid) ? '' : rate.toFixed(1) + '%';

    const cutNode = el('mini-cut');
    if (cutNode) {
      cutNode.textContent = cutState === 'ok' ? fmt(beNum) + '매'
        : cutState === 'any' ? '전부'
          : cutState === 'never' ? '불가'
            : '—';
    }
  }

  function setMiniVisible(on) {
    if (on === miniOn) return;
    miniOn = on;
    const bar = el('mini-summary');
    if (bar) bar.classList.toggle('is-on', on);
  }

  function syncMiniVisible() {
    const bar = el('mini-summary');
    const verdict = el('verdict');
    const calc = el('panel-calc');
    if (!bar || !verdict || !calc) return;
    if (calc.hidden) {
      setMiniVisible(false);
      return;
    }
    setMiniVisible(verdict.getBoundingClientRect().bottom <= 0);
  }

  function bindMiniScroll() {
    let ticking = false;
    const run = () => {
      ticking = false;
      syncMiniVisible();
    };
    window.addEventListener('scroll', () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(run);
    }, { passive: true });
    window.addEventListener('resize', run, { passive: true });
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
    const invalid = R > 0 && topQty > R;

    /* --- 손익분기(이득 컷) — 메인 티켓·미니 바·상세가 함께 쓴다 --- */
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
    const cutState = R === 0 ? 'ended'
      : invalid ? 'invalid'
        : beInfinite ? 'any'
          : !feasible ? 'never'
            : 'ok';

    /* --- 티켓 --- */
    el('vt-no').textContent = 'NO. ' + String(R).padStart(4, '0');
    el('vp-remain').textContent = fmt(R);

    const netNode = el('net-value');
    netNode.textContent = '';
    if (R === 0 || invalid) {
      netNode.appendChild(document.createTextNode('—'));
    } else {
      const sign = net > 0 ? '+' : net < 0 ? '-' : '';
      if (sign) {
        const s = document.createElement('span');
        s.className = 'vsign';
        s.textContent = sign;
        netNode.appendChild(s);
      }
      netNode.appendChild(document.createTextNode(fmt(Math.abs(net))));
      const unit = document.createElement('small');
      unit.textContent = '원';
      netNode.appendChild(unit);
      const word = document.createElement('span');
      word.className = 'vword';
      word.textContent = net > 0 ? '이득' : net < 0 ? '손해' : '본전';
      netNode.appendChild(word);
    }

    if (invalid) {
      el('cost-value').textContent = '—';
      el('recovery-value').textContent = '—';
      el('ev-value').textContent = '—';
    } else {
      setUnitText(el('cost-value'), fmt(cost), '원');
      setUnitText(el('recovery-value'), fmt(recovery), '원');
      setUnitText(el('ev-value'), fmt(ev), '원');
    }

    el('rate-value').textContent = invalid ? '—' : rate.toFixed(1) + '%';

    /* --- 메인 티켓 이득 컷 배지 + 상단 미니 바 --- */
    setCutBadge(cutState, beNum, R);
    updateMiniBar(cutState, beNum, R, net, rate, invalid);

    let cls = 'is-red';
    let badge = '🔴 패스 권장';
    if (R === 0) {
      cls = 'is-amber';
      badge = '⚪ 판 종료';
    } else if (invalid) {
      cls = 'is-amber';
      badge = '⚠️ 수량 확인';
    } else if (net > 0) {
      cls = 'is-green';
      badge = '🟢 들어가도 좋음';
    } else if (rate >= 85) {
      cls = 'is-amber';
      badge = '🟡 취향껏';
    }
    const verdict = el('verdict');
    verdict.classList.remove('is-red', 'is-amber', 'is-green');
    verdict.classList.add(cls);
    el('state-badge').textContent = badge;

    /* --- 쿠팡 타깃 버튼 --- */
    const promoBtn = document.querySelector('[data-coupang-slot="price-compare"]');
    if (promoBtn) promoBtn.classList.toggle('is-emphasis', R > 0 && rate < 85);
    const promoHint = el('promo-hint');
    if (promoHint) {
      if (R === 0) promoHint.textContent = '판이 끝났다면 다음 판이나 단품 시세를 확인해 보세요.';
      else if (invalid) promoHint.textContent = '등급 잔여 수량을 먼저 맞춰 주세요.';
      else if (rate < 85) promoHint.textContent = '환수율 ' + rate.toFixed(0) + '% — 뽑기 전에 원하는 상 단품 가격을 확인해 보세요.';
      else if (rate < 100) promoHint.textContent = '환수율 ' + rate.toFixed(0) + '% — 본전 근처, 원하는 상은 단품이 더 쌀 수 있어요.';
      else promoHint.textContent = '환수율 ' + rate.toFixed(0) + '% — 이득 구간이지만 시세 변동을 꼭 확인하세요.';
    }

    /* --- 1단계 힌트 --- */
    el('step1-hint').textContent = fmt(state.total) + '매 · ' + fmt(price) + '원';

    /* --- 2단계 --- */
    if (document.activeElement !== el('in-remain')) el('in-remain').value = R;
    const remainPct = state.total > 0 ? (R / state.total) * 100 : 0;
    el('remain-pct').textContent = '판의 ' + remainPct.toFixed(0) + '%';
    el('remain-foot').textContent =
      '총 ' + fmt(state.total) + '매 중 ' + fmt(R) + '매 남음 · 뽑은 ' + fmt(state.drawn) + '회';

    /* --- 3단계: 등급 타일 --- */
    document.querySelectorAll('[data-sprice]').forEach((node) => {
      const g = state.grades.find((x) => x.id === node.dataset.sprice);
      if (g) node.textContent = fmt(g.price) + '원';
    });
    document.querySelectorAll('[data-sprob]').forEach((node) => {
      const g = state.grades.find((x) => x.id === node.dataset.sprob);
      if (!g) return;
      node.textContent = R > 0 ? '· 1뽑 ' + pctText((g.qty / R) * 100) : '· 1뽑 —';
    });
    document.querySelectorAll('[data-gcard]').forEach((node) => {
      const g = state.grades.find((x) => x.id === node.dataset.gcard);
      node.classList.toggle('is-out', !!g && g.qty === 0);
    });
    const simpleLastPrice = el('simple-last-price');
    if (simpleLastPrice) simpleLastPrice.textContent = fmt(state.lastPrice) + '원';
    el('simple-warn').hidden = !invalid;

    const names = state.grades.map((g) => g.name).join('·');
    el('simple-foot').textContent =
      (names || '상위상') + ' ' + fmt(topQty) + '매 · 시세 합 ' + won(topValue) +
      ' · 하위 ' + fmt(lowQty) + '매 × ' + won(state.low) + (state.includeLow ? '' : ' (미포함)');

    /* --- 상세: 확률 --- */
    document.querySelectorAll('[data-prob]').forEach((node) => {
      const g = state.grades.find((x) => x.id === node.dataset.prob);
      if (!g) return;
      node.textContent = R > 0 ? pctText((g.qty / R) * 100) : '—';
    });

    /* --- 상세: 등급 수량 입력 동기화 --- */
    document.querySelectorAll('[data-role="qty"]').forEach((input) => {
      const g = state.grades.find((x) => x.id === input.dataset.id);
      if (g && document.activeElement !== input) input.value = String(g.qty);
    });

    el('grade-warn').hidden = !(topQty > R);
    el('low-summary').textContent =
      '상위상 잔여 ' + fmt(topQty) + '매 · 하위상 ' + fmt(lowQty) + '매 × ' + won(state.low) +
      (state.includeLow ? '' : ' (회수 미포함)');

    /* --- 상세: 전량 인수 표 --- */
    el('cmp-cost-formula').textContent = won(price) + ' × ' + fmt(R) + '매';
    el('cmp-cost').textContent = won(cost);
    el('cmp-top-formula').textContent = (names || '상위상') + ' ' + fmt(topQty) + '매';
    el('cmp-top').textContent = invalid || R === 0 ? '—' : won(topValue);
    el('cmp-last').textContent = !state.lastOn ? '미포함' : R === 0 ? '—' : won(lastValue);
    el('cmp-low-formula').textContent = state.includeLow
      ? fmt(lowQty) + '매 × ' + won(state.low)
      : '회수 미포함';
    el('cmp-low').textContent = invalid || R === 0 ? '—' : won(lowValue);
    el('cmp-recovery').textContent = invalid || R === 0 ? '—' : won(recovery);
    const netNode2 = el('cmp-net');
    netNode2.textContent = invalid || R === 0 ? '—' : signed(net);
    netNode2.classList.toggle('is-neg', !invalid && R > 0 && net < 0);
    netNode2.classList.toggle('is-pos', !invalid && R > 0 && net > 0);

    /* --- 상세: N회 --- */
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

    /* --- 상세: 손익분기 --- */
    const beNumNode = el('be-num');
    const beDesc = el('be-desc');
    const beSub = el('be-sub');

    if (cutState === 'ended') {
      beNumNode.textContent = '—';
      beDesc.textContent = '잔여가 없어 판이 끝났습니다.';
      beSub.textContent = '남은 매수를 입력하면 다시 계산합니다.';
    } else if (cutState === 'invalid') {
      beNumNode.textContent = '—';
      beDesc.textContent = '등급 잔여 수량 합이 남은 매수보다 큽니다. 수량을 먼저 맞춰 주세요.';
      beSub.textContent = '상위상 잔여 ' + fmt(topQty) + '매 > 남은 ' + fmt(R) + '매';
    } else if (cutState === 'any') {
      beNumNode.textContent = '0';
      beDesc.textContent = '하위상 평균 시세만으로 1회 가격을 넘어, 어느 잔여에서도 전량 인수가 본전 이상입니다.';
      beSub.textContent = '하위상 ' + won(state.low) + ' ≥ 1회 ' + won(price);
    } else if (cutState === 'never') {
      beNumNode.textContent = '—';
      beDesc.textContent = '현재 상위상 시세 합계로는 전량 인수가 본전에 닿지 않습니다.';
      beSub.textContent = '상위상+라스트원 ' + won(fixedRecovery) + ' < 비용 ' + won(cost);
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

    markChips();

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
    else if (c.net < 0) verdict = signed(c.net) + ' 손해';
    return '[이치방쿠지 손익 계산기] ' + (state.loadedSeriesId ? '현장 ' : '') +
      '남은 ' + fmt(c.R) + '매 (' + inside + ') → 전량 인수 ' + verdict +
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
      if (label) label.textContent = '복사 완료';
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        if (btn) btn.classList.remove('is-done');
        if (label) label.textContent = '결과 복사';
      }, 2200);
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
    syncMiniVisible();
    if (!opts || !opts.silent) {
      try {
        if (name === 'lineup') history.replaceState(null, '', '#lineup');
        else history.replaceState(null, '', location.pathname + location.search);
      } catch (err) { /* file:// 등에서 실패해도 무시 */ }
    }
  }

  /* ---------- 홈 화면에 추가(PWA) ---------- */
  let installEvent = null;
  let installTipTimer = null;

  function isStandaloneApp() {
    const mq = window.matchMedia ? window.matchMedia('(display-mode: standalone)').matches : false;
    return mq || window.navigator.standalone === true;
  }

  function hideInstallTip() {
    const tip = el('install-tip');
    if (!tip) return;
    tip.hidden = true;
    clearTimeout(installTipTimer);
  }

  function showInstallTip() {
    const tip = el('install-tip');
    const text = el('install-tip-text');
    if (!tip || !text) return;
    const iOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    text.textContent = iOS
      ? '하단 공유 버튼(□↑) → ‘홈 화면에 추가’를 누르면 매장 앞에서 앱처럼 바로 열려요!'
      : '브라우저 메뉴(⋮) → ‘앱 설치’ 또는 ‘홈 화면에 추가’를 선택하면 앱처럼 바로 열려요!';
    tip.hidden = false;
    clearTimeout(installTipTimer);
    installTipTimer = setTimeout(hideInstallTip, 9000);
  }

  function hideInstallUi() {
    const box = el('install-box');
    if (box) box.hidden = true;
    hideInstallTip();
  }

  function bindInstall() {
    const box = el('install-box');
    const btn = el('install-btn');
    const close = el('install-tip-close');
    if (!box || !btn) return;

    if (isStandaloneApp()) {
      box.hidden = true;
      return;
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      installEvent = e;
      if (!isStandaloneApp()) box.hidden = false;
    });

    window.addEventListener('appinstalled', () => {
      installEvent = null;
      hideInstallUi();
      toast('홈 화면에 추가되었습니다');
    });

    btn.addEventListener('click', () => {
      if (installEvent && typeof installEvent.prompt === 'function') {
        const ev = installEvent;
        installEvent = null;
        ev.prompt();
        if (ev.userChoice && typeof ev.userChoice.then === 'function') {
          ev.userChoice.then((choice) => {
            if (choice && choice.outcome === 'accepted') toast('홈 화면에 추가되었습니다');
          }).catch(() => {});
        }
        return;
      }
      showInstallTip();
    });

    if (close) close.addEventListener('click', hideInstallTip);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') hideInstallTip();
    });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const secure = location.protocol === 'https:' ||
      location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!secure) return;
    try {
      navigator.serviceWorker.register('sw.js').catch(() => { /* 설치 지원 실패는 무시 */ });
    } catch (err) { /* 구형 브라우저 무시 */ }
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
    }, 2600);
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
        renderSeriesChips();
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
        renderSeriesChips();
        if (!grid) return;
        grid.textContent = '';
        grid.appendChild(makeEl('p', 'series-empty', '라인업을 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.'));
      });
  }

  /* ---------- 이벤트 ---------- */
  function bindMoneyInput(id, key) {
    const node = el(id);
    node.addEventListener('input', () => {
      const v = readMoney(node);
      if (node.value !== '') node.value = fmt(v);
      state[key] = v;
      refresh();
    });
    node.addEventListener('blur', () => {
      node.value = fmt(state[key]);
    });
  }

  function applyQtyFromInput(input) {
    const grade = state.grades.find((g) => g.id === input.dataset.id);
    if (!grade) return;
    const v = clampInt(input.value, 0, 999);
    grade.qty = v;
    if (input.value !== '' && String(v) !== input.value) input.value = String(v);
    refresh();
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

    /* 1단계 가격 칩 */
    document.querySelectorAll('[data-price]').forEach((btn) => {
      btn.addEventListener('click', () => applyPrice(btn.dataset.price));
    });

    /* 1단계 시리즈 칩 */
    el('series-chips').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-series]');
      if (btn) loadSeries(btn.dataset.series);
    });

    /* 2단계 남은 매수 */
    el('in-remain').addEventListener('input', (e) => {
      const node = e.target;
      if (node.value === '') return;
      setRemain(clampInt(node.value, 0, 999));
    });
    el('in-remain').addEventListener('blur', () => {
      el('in-remain').value = state.remain;
    });

    document.querySelectorAll('[data-remain-set]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = parseInt(btn.dataset.remainSet, 10);
        if (!Number.isFinite(v)) return;
        setRemain(v);
      });
    });

    document.querySelectorAll('[data-remain]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setRemain(state.remain + parseInt(btn.dataset.remain, 10));
      });
    });

    /* 3단계 등급 타일 · 상세 등급 행 공통 버튼 */
    ['simple-grades', 'grade-rows'].forEach((boxId) => {
      el(boxId).addEventListener('click', (e) => {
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
          renderSimpleGrades();
          refresh();
        }
      });
    });

    ['simple-grades', 'grade-rows'].forEach((boxId) => {
      el(boxId).addEventListener('input', (e) => {
        const t = e.target;
        if (!t.dataset) return;
        if (t.dataset.role === 'qty') {
          applyQtyFromInput(t);
        } else if (t.dataset.role === 'gprice') {
          const grade = state.grades.find((g) => g.id === t.dataset.id);
          if (!grade) return;
          grade.price = readMoney(t);
          if (t.value !== '') t.value = fmt(grade.price);
          refresh();
        }
      });
      el(boxId).addEventListener('blur', (e) => {
        const t = e.target;
        if (t.dataset && t.dataset.role === 'gprice') {
          const grade = state.grades.find((g) => g.id === t.dataset.id);
          if (grade) t.value = fmt(grade.price);
        }
      }, true);
    });

    /* 등급 행 추가 */
    el('add-grade').addEventListener('click', () => {
      const used = state.grades.map((g) => g.id);
      const next = EXTRA_LETTERS.find((l) => used.indexOf(l) === -1);
      if (!next) return;
      state.grades.push({ id: next, name: next + '상', desc: '추가 등급', qty: 1, price: 10000, removable: true });
      renderGrades();
      renderSimpleGrades();
      refresh();
    });

    /* 라스트원 토글 */
    document.querySelectorAll('[data-last]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.lastOn = btn.dataset.last === '1';
        setLastUi();
        refresh();
      });
    });

    /* 상세 입력 */
    bindMoneyInput('in-price', 'price');
    bindMoneyInput('in-low', 'low');
    bindMoneyInput('in-last-price', 'lastPrice');

    el('in-total').addEventListener('input', (e) => {
      const node = e.target;
      if (node.value === '') return;
      state.total = clampInt(node.value, 1, 999);
      state.drawn = Math.min(state.drawn, state.total);
      state.remain = state.total - state.drawn;
      el('in-drawn').value = state.drawn;
      if (document.activeElement !== el('in-remain')) el('in-remain').value = state.remain;
      refresh();
    });
    el('in-drawn').addEventListener('input', (e) => {
      const node = e.target;
      if (node.value === '') return;
      state.drawn = clampInt(node.value, 0, state.total);
      setRemain(state.total - state.drawn);
    });

    el('in-include-low').addEventListener('change', (e) => {
      state.includeLow = e.target.checked;
      refresh();
    });

    /* 상세 모드 아코디언 */
    const toggle = el('detail-toggle');
    const body = el('detail-body');
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!open));
      body.hidden = open;
    });

    /* 결과 복사 */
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

    /* 초기 상태 : 매장에서 흔한 20매 남은 판 */
    const initialTab = location.hash === '#lineup' ? 'lineup' : 'calc';
    switchTab(initialTab, { silent: true });
    loadConfig(INITIAL);
    bindMiniScroll();
    bindInstall();
    registerServiceWorker();
    loadLineup();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
