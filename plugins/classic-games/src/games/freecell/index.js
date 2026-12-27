/** 原生 DOM / Canvas 游戏模块；玩法与关卡沿用本地已有源码，来源见 ../../../NOTICE.md。 */
import view from './view.js'
import styles from './style.css?inline'

/** @param {import('../runtime').GameModule extends { default: infer F } ? Parameters<F>[0] : never} env */
export default function mountGame(env) {
const { document, window, requestAnimationFrame, cancelAnimationFrame, setTimeout, clearTimeout, setInterval, clearInterval, ResizeObserver, FileReader, URL, performance, getComputedStyle, getGameRect, getGamePoint, confirm, alert } = env
env.installStyles(styles)
env.render(view, []);
(function () {
  'use strict';

  // ==================== 音效合成 ====================
  var soundOn = true,
    audioCtx = null;
  var soundBtn = document.getElementById('soundBtn');
  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? '🔊 音效' : '🔇 静音';
  });
  function sfx(type, pitchIdx) {
    if (!soundOn) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var now = audioCtx.currentTime;
      if (type === 'card') {
        var o = audioCtx.createOscillator(),
          g = audioCtx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(420, now);
        o.frequency.exponentialRampToValueAtTime(170, now + 0.045);
        g.gain.setValueAtTime(0.08, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
        o.connect(g);
        g.connect(audioCtx.destination);
        o.start(now);
        o.stop(now + 0.055);
      } else if (type === 'found') {
        var o2 = audioCtx.createOscillator(),
          g2 = audioCtx.createGain();
        o2.type = 'sine';
        var f = 440 * Math.pow(1.06, Math.min(14, pitchIdx || 0));
        o2.frequency.setValueAtTime(f, now);
        g2.gain.setValueAtTime(0.1, now);
        g2.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
        o2.connect(g2);
        g2.connect(audioCtx.destination);
        o2.start(now);
        o2.stop(now + 0.13);
      } else if (type === 'win') {
        [523, 659, 784, 1046, 1318].forEach(function (fr, idx) {
          var o3 = audioCtx.createOscillator(),
            g3 = audioCtx.createGain();
          o3.type = 'sine';
          o3.frequency.setValueAtTime(fr, now + idx * 0.08);
          g3.gain.setValueAtTime(0.11, now + idx * 0.08);
          g3.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.24);
          o3.connect(g3);
          g3.connect(audioCtx.destination);
          o3.start(now + idx * 0.08);
          o3.stop(now + idx * 0.08 + 0.25);
        });
      }
    } catch (e) {}
  }
  var toastEl = document.getElementById('toast'),
    toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('show');
    }, 2200);
  }

  // ==================== 微软官方 FreeCell #1~#32000 发牌算法 (1:1) ====================
  var SUITS = {
    s: '♠',
    h: '♥',
    c: '♣',
    d: '♦'
  };
  var FOUND_SUITS = ['s', 'h', 'c', 'd'];
  var RANKS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  function isRed(suit) {
    return suit === 'h' || suit === 'd';
  }
  function dealMicrosoftFreeCell(gameNo) {
    var seed = gameNo >>> 0;
    function msRand() {
      seed = Math.imul(seed, 214013) + 2531011 & 0x7fffffff;
      return seed >>> 16 & 0x7fff;
    }
    // 微软标准初始牌序：A♣ A♦ A♥ A♠, 2♣ 2♦ 2♥ 2♠, ..., K♠
    var orderSuits = ['c', 'd', 'h', 's'];
    var deck = [];
    for (var r = 1; r <= 13; r++) {
      for (var s = 0; s < 4; s++) deck.push({
        suit: orderSuits[s],
        rank: r
      });
    }
    var cols = [[], [], [], [], [], [], [], []];
    for (var len = 52; len > 0; len--) {
      var j = msRand() % len;
      cols[(52 - len) % 8].push(deck[j]);
      deck[j] = deck[len - 1];
    }
    return cols;
  }

  // ==================== 游戏状态 ====================
  var gameNumber = 1;
  var freecells = [null, null, null, null];
  var foundations = [[], [], [], []]; // 对应 s, h, c, d
  var columns = [[], [], [], [], [], [], [], []];
  var moves = 0,
    elapsedSec = 0,
    timerId = null;
  var selected = null; // { zone: 'free'|'col', idx, cardIdx }
  var hintMove = null; // { fromZone, fromIdx, fromCardIdx, toZone, toIdx }
  var history = [],
    historyIndex = -1;
  var isAutoFlying = false,
    fxTimers = [],
    winAnimId = null;
  var tableauEl = document.getElementById('tableau');
  var topSlotsEl = document.getElementById('topSlots');
  var kingBox = document.getElementById('kingBox');
  var dragLayer = document.getElementById('dragLayer');
  var fxLayer = document.getElementById('fxLayer');
  function fmtTime(s) {
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }
  function stopTimer() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }
  function ensureTimer() {
    if (timerId) return;
    timerId = setInterval(function () {
      elapsedSec++;
      document.getElementById('timeVal').textContent = fmtTime(elapsedSec);
    }, 1000);
  }
  function clearFx() {
    fxTimers.forEach(function (id) {
      clearTimeout(id);
    });
    fxTimers = [];
    fxLayer.innerHTML = '';
    isAutoFlying = false;
    if (winAnimId) {
      cancelAnimationFrame(winAnimId);
      winAnimId = null;
    }
  }
  function cloneState() {
    return {
      freecells: freecells.map(function (c) {
        return c ? {
          suit: c.suit,
          rank: c.rank
        } : null;
      }),
      foundations: foundations.map(function (f) {
        return f.map(function (c) {
          return {
            suit: c.suit,
            rank: c.rank
          };
        });
      }),
      columns: columns.map(function (col) {
        return col.map(function (c) {
          return {
            suit: c.suit,
            rank: c.rank
          };
        });
      }),
      moves: moves
    };
  }
  function pushHistory() {
    history = history.slice(0, historyIndex + 1);
    history.push(cloneState());
    historyIndex = history.length - 1;
  }
  function restoreHistory(idx) {
    clearFx();
    historyIndex = idx;
    var s = history[idx];
    freecells = s.freecells.map(function (c) {
      return c ? {
        suit: c.suit,
        rank: c.rank
      } : null;
    });
    foundations = s.foundations.map(function (f) {
      return f.map(function (c) {
        return {
          suit: c.suit,
          rank: c.rank
        };
      });
    });
    columns = s.columns.map(function (col) {
      return col.map(function (c) {
        return {
          suit: c.suit,
          rank: c.rank
        };
      });
    });
    moves = s.moves;
    selected = null;
    hintMove = null;
    document.getElementById('winMask').classList.remove('show');
    render();
  }
  function startGame(num) {
    clearFx();
    stopTimer();
    gameNumber = Math.max(1, Math.min(32000, parseInt(num, 10) || 1));
    freecells = [null, null, null, null];
    foundations = [[], [], [], []];
    columns = dealMicrosoftFreeCell(gameNumber);
    moves = 0;
    elapsedSec = 0;
    selected = null;
    hintMove = null;
    history = [];
    historyIndex = -1;
    document.getElementById('gameNumVal').textContent = gameNumber;
    document.getElementById('timeVal').textContent = '00:00';
    document.getElementById('winMask').classList.remove('show');
    pushHistory();
    render();
    sfx('card');
    scheduleAutoFoundations();
  }

  // ==================== 空当接龙核心规则与超级移动 ====================
  function isValidRun(colIdx, cardIdx) {
    var col = columns[colIdx];
    if (!col || cardIdx < 0 || cardIdx >= col.length) return false;
    for (var i = cardIdx; i < col.length - 1; i++) {
      if (isRed(col[i].suit) === isRed(col[i + 1].suit) || col[i].rank !== col[i + 1].rank + 1) return false;
    }
    return true;
  }

  // 超级移动上限：(1 + 空闲中转位数) * 2^(除目标列外的空列数)
  function maxSuperMove(targetColIdx) {
    var emptyFree = freecells.filter(function (c) {
      return !c;
    }).length;
    var emptyCols = 0;
    for (var c = 0; c < 8; c++) {
      if (c !== targetColIdx && columns[c].length === 0) emptyCols++;
    }
    return (1 + emptyFree) * Math.pow(2, emptyCols);
  }
  function canMoveToFound(card, fIdx) {
    if (!card) return false;
    if (FOUND_SUITS[fIdx] !== card.suit) return false;
    var pile = foundations[fIdx];
    var expect = pile.length + 1;
    return card.rank === expect;
  }
  function canMoveToCol(movingCards, toCol) {
    if (!movingCards || !movingCards.length) return false;
    if (movingCards.length > maxSuperMove(toCol)) return false;
    var dst = columns[toCol];
    if (dst.length === 0) return true;
    var top = dst[dst.length - 1];
    var lead = movingCards[0];
    return isRed(top.suit) !== isRed(lead.suit) && top.rank === lead.rank + 1;
  }
  function getMovingCards(zone, idx, cardIdx) {
    if (zone === 'free') return freecells[idx] ? [freecells[idx]] : [];
    if (zone === 'col') {
      if (!isValidRun(idx, cardIdx)) return [];
      return columns[idx].slice(cardIdx);
    }
    return [];
  }
  function executeMove(fromZone, fromIdx, fromCardIdx, toZone, toIdx) {
    if (fromZone === toZone && fromIdx === toIdx) return false;
    var moving = getMovingCards(fromZone, fromIdx, fromCardIdx);
    if (!moving.length) return false;
    if (toZone === 'free') {
      if (moving.length !== 1 || freecells[toIdx] !== null) return false;
      ensureTimer();
      if (fromZone === 'free') freecells[fromIdx] = null;else columns[fromIdx].splice(fromCardIdx);
      freecells[toIdx] = moving[0];
    } else if (toZone === 'found') {
      if (moving.length !== 1 || !canMoveToFound(moving[0], toIdx)) return false;
      ensureTimer();
      if (fromZone === 'free') freecells[fromIdx] = null;else columns[fromIdx].splice(fromCardIdx);
      foundations[toIdx].push(moving[0]);
      sfx('found', foundations[toIdx].length);
    } else if (toZone === 'col') {
      if (!canMoveToCol(moving, toIdx)) return false;
      ensureTimer();
      if (fromZone === 'free') freecells[fromIdx] = null;else columns[fromIdx].splice(fromCardIdx);
      columns[toIdx] = columns[toIdx].concat(moving);
    } else {
      return false;
    }
    moves++;
    selected = null;
    hintMove = null;
    if (toZone !== 'found') sfx('card');
    pushHistory();
    render();
    if (!checkVictory()) scheduleAutoFoundations();
    return true;
  }

  // ==================== WinXP 经典安全自动双飞收牌动效 ====================
  function isSafeToAutoCollect(card) {
    if (card.rank <= 2) return true;
    var oppSuits = isRed(card.suit) ? ['s', 'c'] : ['h', 'd'];
    return oppSuits.every(function (st) {
      var fi = FOUND_SUITS.indexOf(st);
      return foundations[fi].length >= card.rank - 1;
    });
  }
  function findOneSafeAutoCollect() {
    for (var i = 0; i < 4; i++) {
      var fc = freecells[i];
      if (fc) {
        var fi = FOUND_SUITS.indexOf(fc.suit);
        if (canMoveToFound(fc, fi) && isSafeToAutoCollect(fc)) {
          return {
            zone: 'free',
            idx: i,
            card: fc,
            fIdx: fi
          };
        }
      }
    }
    for (var c = 0; c < 8; c++) {
      var col = columns[c];
      if (col.length) {
        var top = col[col.length - 1];
        var fi2 = FOUND_SUITS.indexOf(top.suit);
        if (canMoveToFound(top, fi2) && isSafeToAutoCollect(top)) {
          return {
            zone: 'col',
            idx: c,
            cardIdx: col.length - 1,
            card: top,
            fIdx: fi2
          };
        }
      }
    }
    return null;
  }
  function scheduleAutoFoundations() {
    var next = findOneSafeAutoCollect();
    if (!next) {
      isAutoFlying = false;
      return;
    }
    isAutoFlying = true;

    // 找到源牌 DOM 坐标与目标回收位坐标，执行经典双飞动画
    var srcEl = next.zone === 'free' ? topSlotsEl.querySelector('.slot.free[data-idx="' + next.idx + '"] .card') : tableauEl.children[next.idx] ? tableauEl.children[next.idx].lastElementChild : null;
    var dstSlot = topSlotsEl.querySelector('.slot.found[data-idx="' + next.fIdx + '"]');
    var sRect = srcEl ? getGameRect(srcEl) : null;
    var dRect = dstSlot ? getGameRect(dstSlot) : null;

    // 立即更新数据并重绘，同时放飞视觉牌
    if (next.zone === 'free') freecells[next.idx] = null;else columns[next.idx].pop();
    foundations[next.fIdx].push(next.card);
    if (historyIndex >= 0) history[historyIndex] = cloneState();
    render();
    sfx('found', foundations[next.fIdx].length);
    if (sRect && dRect) {
      var fly = makeCardEl(next.card);
      fly.classList.add('fly-card');
      fly.style.width = sRect.width + 'px';
      fly.style.height = sRect.height + 'px';
      fly.style.transform = 'translate(' + sRect.left + 'px, ' + sRect.top + 'px) scale(1)';
      fxLayer.appendChild(fly);
      getGameRect(fly);
      fly.style.transform = 'translate(' + dRect.left + 'px, ' + dRect.top + 'px) scale(' + (dRect.width / sRect.width).toFixed(3) + ')';
      var tClean = setTimeout(function () {
        if (fly.parentNode) fly.parentNode.removeChild(fly);
      }, 235);
      fxTimers.push(tClean);
    }
    if (checkVictory()) {
      isAutoFlying = false;
      return;
    }
    var tNext = setTimeout(scheduleAutoFoundations, 95);
    fxTimers.push(tNext);
  }
  function checkVictory() {
    var totalDone = foundations.reduce(function (s, f) {
      return s + f.length;
    }, 0);
    if (totalDone < 52) return false;
    stopTimer();
    sfx('win');
    document.getElementById('winDesc').innerHTML = '牌局 <b>#' + gameNumber + '</b> 完美通关！<br>总步数：<b>' + moves + '</b>　用时：<b>' + fmtTime(elapsedSec) + '</b>';
    document.getElementById('winMask').classList.add('show');
    startWinFx();
    return true;
  }
  function startWinFx() {
    var wc = document.getElementById('winCanvas');
    var wctx = wc.getContext('2d');
    wc.width = window.innerWidth;
    wc.height = window.innerHeight;
    var cards = [];
    var syms = ['♠', '♥', '♣', '♦'];
    for (var i = 0; i < 28; i++) {
      cards.push({
        x: Math.random() * wc.width,
        y: -Math.random() * 240,
        vx: (Math.random() - 0.5) * 6,
        vy: 2 + Math.random() * 4,
        sym: syms[i % 4],
        rank: RANKS[1 + i % 13]
      });
    }
    function step() {
      wctx.fillStyle = 'rgba(6, 22, 13, 0.14)';
      wctx.fillRect(0, 0, wc.width, wc.height);
      cards.forEach(function (c) {
        c.vy += 0.25;
        c.x += c.vx;
        c.y += c.vy;
        if (c.y > wc.height - 26) {
          c.y = wc.height - 26;
          c.vy = -Math.abs(c.vy) * 0.78;
        }
        if (c.x < -30 || c.x > wc.width + 30) {
          c.x = Math.random() * wc.width;
          c.y = -30;
          c.vy = 2;
        }
        wctx.fillStyle = '#fff';
        wctx.fillRect(c.x - 16, c.y - 22, 32, 44);
        wctx.strokeStyle = '#94a3b8';
        wctx.strokeRect(c.x - 16, c.y - 22, 32, 44);
        wctx.fillStyle = c.sym === '♥' || c.sym === '♦' ? '#dc2626' : '#111827';
        wctx.font = 'bold 13px sans-serif';
        wctx.textAlign = 'center';
        wctx.fillText(c.rank + c.sym, c.x, c.y + 4);
      });
      winAnimId = requestAnimationFrame(step);
    }
    step();
  }

  // ==================== 智能提示 ====================
  function findHint() {
    // 1. 优先可收牌
    for (var i = 0; i < 4; i++) {
      if (freecells[i]) {
        var fi = FOUND_SUITS.indexOf(freecells[i].suit);
        if (canMoveToFound(freecells[i], fi)) return {
          fromZone: 'free',
          fromIdx: i,
          fromCardIdx: 0,
          toZone: 'found',
          toIdx: fi
        };
      }
    }
    for (var c = 0; c < 8; c++) {
      var col = columns[c];
      if (col.length) {
        var top = col[col.length - 1],
          fi2 = FOUND_SUITS.indexOf(top.suit);
        if (canMoveToFound(top, fi2)) return {
          fromZone: 'col',
          fromIdx: c,
          fromCardIdx: col.length - 1,
          toZone: 'found',
          toIdx: fi2
        };
      }
    }
    // 2. 中转位回落到非空列
    for (var i2 = 0; i2 < 4; i2++) {
      if (!freecells[i2]) continue;
      for (var t = 0; t < 8; t++) {
        if (columns[t].length && canMoveToCol([freecells[i2]], t)) {
          return {
            fromZone: 'free',
            fromIdx: i2,
            fromCardIdx: 0,
            toZone: 'col',
            toIdx: t
          };
        }
      }
    }
    // 3. 列间衔接
    for (var c2 = 0; c2 < 8; c2++) {
      var col2 = columns[c2];
      var st = col2.length - 1;
      while (st > 0 && isValidRun(c2, st - 1)) st--;
      if (st < 0 || !isValidRun(c2, st)) continue;
      var mv = col2.slice(st);
      for (var t2 = 0; t2 < 8; t2++) {
        if (t2 === c2) continue;
        if (columns[t2].length > 0 && canMoveToCol(mv, t2)) {
          return {
            fromZone: 'col',
            fromIdx: c2,
            fromCardIdx: st,
            toZone: 'col',
            toIdx: t2
          };
        }
      }
    }
    // 4. 移到空列或中转位
    for (var c3 = 0; c3 < 8; c3++) {
      if (columns[c3].length > 1) {
        var ef = freecells.indexOf(null);
        if (ef >= 0) return {
          fromZone: 'col',
          fromIdx: c3,
          fromCardIdx: columns[c3].length - 1,
          toZone: 'free',
          toIdx: ef
        };
      }
    }
    return null;
  }

  // ==================== 渲染与拖拽/双击交互 ====================
  function makeCardEl(card) {
    var el = document.createElement('div');
    el.className = 'card' + (isRed(card.suit) ? ' red' : '');
    var rStr = RANKS[card.rank],
      sStr = SUITS[card.suit];
    el.innerHTML = '<div class="card-top"><span>' + rStr + '</span><span class="card-suit-sm">' + sStr + '</span></div>' + '<div class="card-center">' + sStr + '</div>';
    return el;
  }
  function render() {
    // 上排 4 中转位
    for (var i = 0; i < 4; i++) {
      var slot = topSlotsEl.querySelector('.slot.free[data-idx="' + i + '"]');
      slot.innerHTML = '<span class="slot-mark"></span>';
      slot.classList.toggle('drop-ok', !!(hintMove && hintMove.toZone === 'free' && hintMove.toIdx === i));
      if (freecells[i]) {
        var ce = makeCardEl(freecells[i]);
        ce.dataset.zone = 'free';
        ce.dataset.idx = i;
        ce.dataset.cardIdx = 0;
        if (selected && selected.zone === 'free' && selected.idx === i) ce.classList.add('selected');
        if (hintMove && hintMove.fromZone === 'free' && hintMove.fromIdx === i) ce.classList.add('hint-glow');
        slot.appendChild(ce);
      }
    }
    // 上排 4 回收位
    for (var f = 0; f < 4; f++) {
      var fSlot = topSlotsEl.querySelector('.slot.found[data-idx="' + f + '"]');
      fSlot.innerHTML = '<span class="slot-mark">' + SUITS[FOUND_SUITS[f]] + '</span>';
      fSlot.classList.toggle('drop-ok', !!(hintMove && hintMove.toZone === 'found' && hintMove.toIdx === f));
      var pile = foundations[f];
      if (pile.length) {
        var fe = makeCardEl(pile[pile.length - 1]);
        fe.style.cursor = 'default';
        fSlot.appendChild(fe);
      }
    }
    // 下排 8 列明牌
    tableauEl.innerHTML = '';
    var compact = window.innerWidth < 640;
    for (var c = 0; c < 8; c++) {
      var colEl = document.createElement('div');
      colEl.className = 'col';
      colEl.dataset.zone = 'col';
      colEl.dataset.idx = c;
      var col = columns[c];
      var gap = compact ? col.length > 10 ? 17 : 21 : col.length > 12 ? 22 : 28;
      var y = 0;
      for (var k = 0; k < col.length; k++) {
        var el = makeCardEl(col[k]);
        el.style.top = y + 'px';
        el.dataset.zone = 'col';
        el.dataset.idx = c;
        el.dataset.cardIdx = k;
        if (selected && selected.zone === 'col' && selected.idx === c && k >= selected.cardIdx) el.classList.add('selected');
        if (hintMove && (hintMove.fromZone === 'col' && hintMove.fromIdx === c && k >= hintMove.fromCardIdx || hintMove.toZone === 'col' && hintMove.toIdx === c && k === col.length - 1)) {
          el.classList.add('hint-glow');
        }
        colEl.appendChild(el);
        y += gap;
      }
      if (hintMove && hintMove.toZone === 'col' && hintMove.toIdx === c && col.length === 0) colEl.classList.add('drop-ok');
      colEl.style.minHeight = Math.max(135, y + 120) + 'px';
      tableauEl.appendChild(colEl);
    }
    var doneCnt = foundations.reduce(function (s, p) {
      return s + p.length;
    }, 0);
    document.getElementById('leftVal').textContent = 52 - doneCnt;
    document.getElementById('movesVal').textContent = moves;
    document.getElementById('undoBtn').disabled = historyIndex <= 0;
    document.getElementById('redoBtn').disabled = historyIndex >= history.length - 1;
  }

  // 国王跟随鼠标左右转头彩蛋
  document.addEventListener('pointermove', function (e) {
    var rect = getGameRect(kingBox);
    kingBox.classList.toggle('look-left', getGamePoint(e, "clientX") < rect.left + rect.width / 2);
  });

  // 拖拽 + 点选 + 双击快移（优先收牌，其次进空当）
  var drag = null,
    lastTapT = 0,
    lastTapK = '';
  function handleZoneDown(e) {
    if (isAutoFlying) return;
    var cardEl = e.target.closest('.card');
    var targetZoneEl = e.target.closest('[data-zone]');

    // 若已选中某张/组牌，点到目标区域 -> 尝试移动
    if (selected && targetZoneEl) {
      var tz = targetZoneEl.dataset.zone,
        ti = +targetZoneEl.dataset.idx;
      if (!(selected.zone === tz && selected.idx === ti)) {
        if (executeMove(selected.zone, selected.idx, selected.cardIdx, tz, ti)) return;
      }
    }
    if (!cardEl || !cardEl.dataset.zone) {
      if (selected) {
        selected = null;
        render();
      }
      return;
    }
    var zone = cardEl.dataset.zone,
      idx = +cardEl.dataset.idx,
      cIdx = +cardEl.dataset.cardIdx;
    var moving = getMovingCards(zone, idx, cIdx);
    if (!moving.length) return;
    var rect = getGameRect(cardEl);
    drag = {
      zone: zone,
      idx: idx,
      cardIdx: cIdx,
      moving: moving,
      startX: getGamePoint(e, "clientX"),
      startY: getGamePoint(e, "clientY"),
      offX: getGamePoint(e, "clientX") - rect.left,
      offY: getGamePoint(e, "clientY") - rect.top,
      moved: false,
      srcEls: []
    };
  }
  tableauEl.addEventListener('pointerdown', handleZoneDown);
  topSlotsEl.addEventListener('pointerdown', handleZoneDown);
  window.addEventListener('pointermove', function (e) {
    if (!drag) return;
    if (!drag.moved) {
      if (Math.hypot(getGamePoint(e, "clientX") - drag.startX, getGamePoint(e, "clientY") - drag.startY) < 6) return;
      drag.moved = true;
      selected = null;
      hintMove = null;
      dragLayer.innerHTML = '';
      var gap = window.innerWidth < 640 ? 20 : 27;
      if (drag.zone === 'free') {
        var fCard = topSlotsEl.querySelector('.slot.free[data-idx="' + drag.idx + '"] .card');
        if (fCard) {
          fCard.style.visibility = 'hidden';
          drag.srcEls.push(fCard);
        }
        dragLayer.appendChild(makeCardEl(drag.moving[0]));
      } else {
        var colEl = tableauEl.children[drag.idx];
        for (var i = 0; i < drag.moving.length; i++) {
          var orig = colEl.children[drag.cardIdx + i];
          if (orig) {
            orig.style.visibility = 'hidden';
            drag.srcEls.push(orig);
          }
          var cl = makeCardEl(drag.moving[i]);
          cl.style.top = i * gap + 'px';
          dragLayer.appendChild(cl);
        }
      }
    }
    dragLayer.style.transform = 'translate(' + (getGamePoint(e, "clientX") - drag.offX) + 'px, ' + (getGamePoint(e, "clientY") - drag.offY) + 'px)';
    document.querySelectorAll('.drop-ok').forEach(function (el) {
      el.classList.remove('drop-ok');
    });
    var hit = document.elementFromPoint(getGamePoint(e, "clientX"), getGamePoint(e, "clientY"));
    var dst = hit && hit.closest ? hit.closest('[data-zone]') : null;
    if (dst) {
      var dz = dst.dataset.zone,
        di = +dst.dataset.idx;
      var ok = dz === 'free' && drag.moving.length === 1 && freecells[di] === null || dz === 'found' && drag.moving.length === 1 && canMoveToFound(drag.moving[0], di) || dz === 'col' && !(drag.zone === 'col' && drag.idx === di) && canMoveToCol(drag.moving, di);
      if (ok) dst.classList.add('drop-ok');
    }
  });
  window.addEventListener('pointerup', function (e) {
    if (!drag) return;
    var d = drag;
    drag = null;
    dragLayer.innerHTML = '';
    document.querySelectorAll('.drop-ok').forEach(function (el) {
      el.classList.remove('drop-ok');
    });
    if (d.moved) {
      var hit = document.elementFromPoint(getGamePoint(e, "clientX"), getGamePoint(e, "clientY"));
      var dst = hit && hit.closest ? hit.closest('[data-zone]') : null;
      if (dst && executeMove(d.zone, d.idx, d.cardIdx, dst.dataset.zone, +dst.dataset.idx)) return;
      d.srcEls.forEach(function (el) {
        el.style.visibility = '';
      });
      return;
    }

    // 双击快速移牌（单张：优先回收位 -> 其次空闲中转位）
    var now = Date.now(),
      key = d.zone + ':' + d.idx + ':' + d.cardIdx;
    if (key === lastTapK && now - lastTapT < 340 && d.moving.length === 1) {
      lastTapK = '';
      var card = d.moving[0];
      var fi = FOUND_SUITS.indexOf(card.suit);
      if (canMoveToFound(card, fi)) {
        executeMove(d.zone, d.idx, d.cardIdx, 'found', fi);
        return;
      }
      if (d.zone === 'col') {
        var ef = freecells.indexOf(null);
        if (ef >= 0) {
          executeMove(d.zone, d.idx, d.cardIdx, 'free', ef);
          return;
        }
      }
    }
    lastTapT = now;
    lastTapK = key;
    if (selected && selected.zone === d.zone && selected.idx === d.idx && selected.cardIdx === d.cardIdx) {
      selected = null;
    } else {
      selected = {
        zone: d.zone,
        idx: d.idx,
        cardIdx: d.cardIdx
      };
    }
    render();
  });

  // ==================== 按钮与弹窗 ====================
  var pickModal = document.getElementById('pickModal');
  var gameNumInp = document.getElementById('gameNumInp');
  document.getElementById('pickGameBtn').addEventListener('click', function () {
    gameNumInp.value = gameNumber;
    pickModal.classList.add('show');
    gameNumInp.focus();
  });
  document.getElementById('pickCancelBtn').addEventListener('click', function () {
    pickModal.classList.remove('show');
  });
  document.getElementById('pickOkBtn').addEventListener('click', function () {
    pickModal.classList.remove('show');
    startGame(gameNumInp.value);
  });
  document.querySelectorAll('.p-chip').forEach(function (btn) {
    btn.addEventListener('click', function () {
      pickModal.classList.remove('show');
      startGame(btn.getAttribute('data-num'));
    });
  });
  document.getElementById('randomBtn').addEventListener('click', function () {
    startGame(1 + Math.floor(Math.random() * 32000));
  });
  document.getElementById('replayBtn').addEventListener('click', function () {
    startGame(gameNumber);
    showToast('已重新开始牌局 #' + gameNumber);
  });
  document.getElementById('winNextBtn').addEventListener('click', function () {
    startGame(gameNumber >= 32000 ? 1 : gameNumber + 1);
  });
  document.getElementById('winRandBtn').addEventListener('click', function () {
    startGame(1 + Math.floor(Math.random() * 32000));
  });
  document.getElementById('undoBtn').addEventListener('click', function () {
    if (!isAutoFlying && historyIndex > 0) restoreHistory(historyIndex - 1);
  });
  document.getElementById('redoBtn').addEventListener('click', function () {
    if (!isAutoFlying && historyIndex < history.length - 1) restoreHistory(historyIndex + 1);
  });
  document.getElementById('hintBtn').addEventListener('click', function () {
    if (isAutoFlying) return;
    var h = findHint();
    if (h) {
      hintMove = h;
      selected = null;
      render();
    } else showToast('当前已无明显可走步，可尝试撤销');
  });
  kingBox.addEventListener('click', function () {
    document.getElementById('hintBtn').click();
  });
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (!isAutoFlying && historyIndex > 0) restoreHistory(historyIndex - 1);
    } else if (e.key.toLowerCase() === 'm') {
      if (!isAutoFlying) document.getElementById('hintBtn').click();
    } else if (e.key === 'F2') {
      e.preventDefault();
      startGame(1 + Math.floor(Math.random() * 32000));
    }
  });
  window.addEventListener('resize', render);
  startGame(1);
})();
env.installKeyboardBoundary()
}
