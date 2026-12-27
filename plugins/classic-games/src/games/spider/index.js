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
  function sfx(type) {
    if (!soundOn) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var now = audioCtx.currentTime;
      if (type === 'card' || type === 'deal') {
        var o = audioCtx.createOscillator(),
          g = audioCtx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(type === 'deal' ? 320 : 440, now);
        o.frequency.exponentialRampToValueAtTime(160, now + 0.045);
        g.gain.setValueAtTime(0.08, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
        o.connect(g);
        g.connect(audioCtx.destination);
        o.start(now);
        o.stop(now + 0.055);
      } else if (type === 'complete' || type === 'win') {
        var notes = type === 'win' ? [523, 659, 784, 1046, 1318] : [523, 659, 784, 1046];
        notes.forEach(function (f, idx) {
          var o2 = audioCtx.createOscillator(),
            g2 = audioCtx.createGain();
          o2.type = 'sine';
          o2.frequency.setValueAtTime(f, now + idx * 0.075);
          g2.gain.setValueAtTime(0.11, now + idx * 0.075);
          g2.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.075 + 0.22);
          o2.connect(g2);
          g2.connect(audioCtx.destination);
          o2.start(now + idx * 0.075);
          o2.stop(now + idx * 0.075 + 0.24);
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

  // ==================== 纸牌与规则引擎 ====================
  var SUITS = {
    s: '♠',
    h: '♥',
    c: '♣',
    d: '♦'
  };
  var RANKS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  function isRed(suit) {
    return suit === 'h' || suit === 'd';
  }
  var suitCount = 1; // 1 | 2 | 4
  var columns = []; // 10 columns, each array of { suit, rank, up }
  var stock = []; // 5 packs of 10 cards
  var completed = []; // array of suit chars ('s','h',...)
  var score = 500,
    moves = 0,
    elapsedSec = 0,
    timerId = null;
  var BEST_KEY = 'onenav_spider_best';
  var bestScores = {
    1: 0,
    2: 0,
    4: 0
  };
  try {
    Object.assign(bestScores, JSON.parse(localStorage.getItem(BEST_KEY) || '{}'));
  } catch (e) {}
  var flippedKeys = {}; // 本帧刚翻开的牌（触发翻牌动效）
  var selected = null; // { col, idx }
  var hintPair = null; // { fromCol, fromIdx, toCol }
  var history = [],
    historyIndex = -1;
  var isDealing = false;
  var fxTimers = [];
  var fxLayer = document.getElementById('fxLayer');
  var winAnimId = null;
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
  function stopWinFx() {
    if (winAnimId) {
      cancelAnimationFrame(winAnimId);
      winAnimId = null;
    }
  }
  function startWinFx() {
    stopWinFx();
    var wc = document.getElementById('winCanvas');
    var wctx = wc.getContext('2d');
    wc.width = window.innerWidth;
    wc.height = window.innerHeight;
    var pieces = [];
    var colors = ['#fde047', '#4ade80', '#38bdf8', '#f472b6', '#ffffff', '#fb923c'];
    var syms = ['♠', '♥', '♣', '♦'];
    for (var i = 0; i < 64; i++) {
      pieces.push({
        x: Math.random() * wc.width,
        y: -Math.random() * wc.height * 0.6,
        vx: (Math.random() - 0.5) * 3.2,
        vy: 2 + Math.random() * 3.5,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.14,
        col: colors[i % colors.length],
        sym: syms[i % 4],
        isCard: i < 16
      });
    }
    function step() {
      wctx.clearRect(0, 0, wc.width, wc.height);
      pieces.forEach(function (p) {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vrot;
        if (p.y > wc.height + 30) {
          p.y = -24;
          p.x = Math.random() * wc.width;
        }
        wctx.save();
        wctx.translate(p.x, p.y);
        wctx.rotate(p.rot);
        if (p.isCard) {
          wctx.fillStyle = '#fff';
          wctx.fillRect(-13, -18, 26, 36);
          wctx.strokeStyle = '#cbd5e1';
          wctx.strokeRect(-13, -18, 26, 36);
          wctx.fillStyle = p.sym === '♥' || p.sym === '♦' ? '#dc2626' : '#111827';
          wctx.font = 'bold 16px sans-serif';
          wctx.textAlign = 'center';
          wctx.textBaseline = 'middle';
          wctx.fillText(p.sym, 0, 1);
        } else {
          wctx.fillStyle = p.col;
          wctx.fillRect(-4, -4, 8, 8);
        }
        wctx.restore();
      });
      winAnimId = requestAnimationFrame(step);
    }
    step();
  }

  // 收齐 K→A 时 13 张牌依次飞向左下角收牌堆
  function animateCollectSuit(colIdx, startIdx, suitChar) {
    var colEl = tableauEl.children[colIdx];
    var compEl = document.getElementById('completedPile');
    if (!colEl || !compEl) return;
    var dstRect = getGameRect(compEl);
    var dstX = dstRect.left + Math.min(completed.length * 22, 160);
    var dstY = dstRect.top;
    for (var i = 0; i < 13; i++) {
      var srcEl = colEl.children[startIdx + i];
      if (!srcEl) continue;
      (function (cardRank, sRect, delay) {
        var t1 = setTimeout(function () {
          var fly = makeCardEl({
            suit: suitChar,
            rank: cardRank,
            up: true
          });
          fly.classList.add('fly-card');
          fly.style.width = sRect.width + 'px';
          fly.style.height = sRect.height + 'px';
          fly.style.transform = 'translate(' + sRect.left + 'px, ' + sRect.top + 'px) scale(1)';
          fxLayer.appendChild(fly);
          getGameRect(fly);
          fly.style.transform = 'translate(' + dstX + 'px, ' + dstY + 'px) scale(0.58) rotate(-12deg)';
          var t2 = setTimeout(function () {
            if (fly.parentNode) fly.parentNode.removeChild(fly);
          }, 240);
          fxTimers.push(t2);
        }, delay);
        fxTimers.push(t1);
      })(13 - i, getGameRect(srcEl), (12 - i) * 26);
    }
  }
  function cancelDealAnim() {
    fxTimers.forEach(function (id) {
      clearTimeout(id);
    });
    fxTimers = [];
    fxLayer.innerHTML = '';
    isDealing = false;
  }

  // 原版 WinXP 蜘蛛纸牌逐张飞牌发牌动效
  function animateDealCards(targetCols, staggerMs, onDone) {
    cancelDealAnim();
    isDealing = true;
    var stockEl = document.getElementById('stockPile');
    var sRect = getGameRect(stockEl);
    var startX = sRect.width ? sRect.left + sRect.width / 2 - 25 : window.innerWidth - 80;
    var startY = sRect.height ? sRect.top + sRect.height / 2 - 34 : window.innerHeight - 90;
    var items = [];
    targetCols.forEach(function (c) {
      var colEl = tableauEl.children[c];
      if (!colEl || !colEl.lastElementChild) return;
      var cardEl = colEl.lastElementChild;
      var dstRect = getGameRect(cardEl);
      cardEl.style.opacity = '0';
      items.push({
        col: c,
        cardEl: cardEl,
        card: columns[c][columns[c].length - 1],
        dst: dstRect
      });
    });
    if (!items.length) {
      isDealing = false;
      if (onDone) onDone();
      return;
    }
    var finished = 0;
    items.forEach(function (it, idx) {
      var t1 = setTimeout(function () {
        var fly = makeCardEl(it.card);
        fly.classList.add('fly-card');
        fly.style.width = it.dst.width + 'px';
        fly.style.height = it.dst.height + 'px';
        fly.style.transform = 'translate(' + startX + 'px, ' + startY + 'px) scale(0.72) rotate(-10deg)';
        fxLayer.appendChild(fly);
        sfx('deal');

        // 触发强制重排后执行丝滑飞行过渡
        getGameRect(fly);
        fly.style.transform = 'translate(' + it.dst.left + 'px, ' + it.dst.top + 'px) scale(1) rotate(0deg)';
        var t2 = setTimeout(function () {
          if (fly.parentNode) fly.parentNode.removeChild(fly);
          it.cardEl.style.opacity = '1';
          finished++;
          if (finished === items.length) {
            isDealing = false;
            fxTimers = [];
            if (onDone) onDone();
          }
        }, 235);
        fxTimers.push(t2);
      }, idx * staggerMs);
      fxTimers.push(t1);
    });
  }
  function cloneState() {
    return {
      columns: columns.map(function (col) {
        return col.map(function (c) {
          return {
            suit: c.suit,
            rank: c.rank,
            up: c.up
          };
        });
      }),
      stock: stock.map(function (c) {
        return {
          suit: c.suit,
          rank: c.rank,
          up: c.up
        };
      }),
      completed: completed.slice(),
      score: score,
      moves: moves
    };
  }
  function pushHistory() {
    history = history.slice(0, historyIndex + 1);
    history.push(cloneState());
    historyIndex = history.length - 1;
  }
  function restoreHistory(idx) {
    historyIndex = idx;
    var s = history[idx];
    columns = s.columns.map(function (col) {
      return col.map(function (c) {
        return {
          suit: c.suit,
          rank: c.rank,
          up: c.up
        };
      });
    });
    stock = s.stock.map(function (c) {
      return {
        suit: c.suit,
        rank: c.rank,
        up: c.up
      };
    });
    completed = s.completed.slice();
    score = s.score;
    moves = s.moves;
    selected = null;
    hintPair = null;
    document.getElementById('winMask').classList.remove('show');
    render();
  }
  function buildDeck(nSuits) {
    var suitPool = nSuits === 1 ? ['s', 's', 's', 's', 's', 's', 's', 's'] : nSuits === 2 ? ['s', 's', 's', 's', 'h', 'h', 'h', 'h'] : ['s', 's', 'h', 'h', 'c', 'c', 'd', 'd'];
    var deck = [];
    suitPool.forEach(function (st) {
      for (var r = 1; r <= 13; r++) deck.push({
        suit: st,
        rank: r,
        up: false
      });
    });
    // Fisher-Yates 洗牌
    for (var i = deck.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = deck[i];
      deck[i] = deck[j];
      deck[j] = t;
    }
    return deck;
  }
  function newGame() {
    cancelDealAnim();
    stopWinFx();
    stopTimer();
    elapsedSec = 0;
    document.getElementById('timeVal').textContent = '00:00';
    var deck = buildDeck(suitCount);
    columns = [];
    for (var c = 0; c < 10; c++) columns.push([]);
    var ptr = 0;
    for (var c2 = 0; c2 < 10; c2++) {
      var count = c2 < 4 ? 6 : 5;
      for (var k = 0; k < count; k++) {
        var card = deck[ptr++];
        card.up = k === count - 1;
        columns[c2].push(card);
      }
    }
    stock = deck.slice(ptr);
    completed = [];
    score = 500;
    moves = 0;
    selected = null;
    hintPair = null;
    history = [];
    historyIndex = -1;
    document.getElementById('winMask').classList.remove('show');
    pushHistory();
    render();
    animateDealCards([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 45);
  }

  // 检查从 (col, idx) 开始到底部是否为同花色严格递减的可移动序列
  function isMovableRun(colIdx, cardIdx) {
    var col = columns[colIdx];
    if (!col || cardIdx < 0 || cardIdx >= col.length || !col[cardIdx].up) return false;
    for (var i = cardIdx; i < col.length - 1; i++) {
      if (col[i].suit !== col[i + 1].suit || col[i].rank !== col[i + 1].rank + 1) return false;
    }
    return true;
  }
  function canDrop(fromCol, fromIdx, toCol) {
    if (fromCol === toCol) return false;
    var movingTop = columns[fromCol][fromIdx];
    var dst = columns[toCol];
    if (dst.length === 0) return true;
    var dstTop = dst[dst.length - 1];
    return dstTop.up && dstTop.rank === movingTop.rank + 1;
  }
  function checkCompleteRun(colIdx) {
    var col = columns[colIdx];
    if (col.length < 13) return false;
    var start = col.length - 13;
    var st = col[start].suit;
    if (!col[start].up || col[start].rank !== 13) return false;
    for (var i = 0; i < 13; i++) {
      var c = col[start + i];
      if (!c.up || c.suit !== st || c.rank !== 13 - i) return false;
    }
    animateCollectSuit(colIdx, start, st);
    col.splice(start, 13);
    if (col.length > 0 && !col[col.length - 1].up) {
      col[col.length - 1].up = true;
      flippedKeys[colIdx + ':' + (col.length - 1)] = true;
    }
    completed.push(st);
    score += 100;
    if (completed.length === 8) {
      stopTimer();
      if (score > (bestScores[suitCount] || 0)) {
        bestScores[suitCount] = score;
        try {
          localStorage.setItem(BEST_KEY, JSON.stringify(bestScores));
        } catch (e) {}
      }
      sfx('win');
      document.getElementById('winDesc').innerHTML = '最终得分：<b>' + score + '</b>（历史最高：<b>' + bestScores[suitCount] + '</b>）<br>' + '总步数：<b>' + moves + '</b>　用时：<b>' + fmtTime(elapsedSec) + '</b>';
      document.getElementById('winMask').classList.add('show');
      startWinFx();
    } else {
      sfx('complete');
      showToast('✨ 收齐一套 ' + SUITS[st] + ' K→A！+100 分');
    }
    return true;
  }
  function performMove(fromCol, fromIdx, toCol) {
    if (!isMovableRun(fromCol, fromIdx) || !canDrop(fromCol, fromIdx, toCol)) return false;
    ensureTimer();
    var moving = columns[fromCol].splice(fromIdx);
    columns[toCol] = columns[toCol].concat(moving);
    if (columns[fromCol].length > 0 && !columns[fromCol][columns[fromCol].length - 1].up) {
      columns[fromCol][columns[fromCol].length - 1].up = true;
      flippedKeys[fromCol + ':' + (columns[fromCol].length - 1)] = true;
    }
    moves++;
    score = Math.max(0, score - 1);
    selected = null;
    hintPair = null;
    sfx('card');
    checkCompleteRun(toCol);
    pushHistory();
    render();
    return true;
  }
  function dealRow() {
    if (isDealing) return;
    if (stock.length < 10) {
      showToast('发牌堆已空');
      return;
    }
    var totalOnBoard = columns.reduce(function (sum, c) {
      return sum + c.length;
    }, 0);
    var hasEmpty = columns.some(function (c) {
      return c.length === 0;
    });
    if (hasEmpty && totalOnBoard >= 10) {
      showToast('有空列时不能发牌，请先向空列移入一张牌');
      return;
    }
    for (var c = 0; c < 10; c++) {
      var card = stock.pop();
      card.up = true;
      columns[c].push(card);
    }
    selected = null;
    hintPair = null;
    render();
    animateDealCards([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 55, function () {
      var anyCompleted = false;
      for (var c2 = 0; c2 < 10; c2++) {
        if (checkCompleteRun(c2)) anyCompleted = true;
      }
      pushHistory();
      if (anyCompleted) render();else {
        document.getElementById('undoBtn').disabled = historyIndex <= 0;
        document.getElementById('redoBtn').disabled = historyIndex >= history.length - 1;
      }
    });
  }

  // 智能查找最佳可移动目标（用于双击自动移牌 & 提示按钮）
  function findBestTarget(fromCol, fromIdx) {
    var moving = columns[fromCol][fromIdx];
    var sameSuitCol = -1,
      diffSuitCol = -1,
      emptyCol = -1;
    for (var t = 0; t < 10; t++) {
      if (t === fromCol || !canDrop(fromCol, fromIdx, t)) continue;
      if (columns[t].length === 0) {
        if (emptyCol < 0) emptyCol = t;
      } else if (columns[t][columns[t].length - 1].suit === moving.suit) {
        if (sameSuitCol < 0) sameSuitCol = t;
      } else {
        if (diffSuitCol < 0) diffSuitCol = t;
      }
    }
    if (sameSuitCol >= 0) return sameSuitCol;
    if (diffSuitCol >= 0) return diffSuitCol;
    return emptyCol;
  }
  function findHint() {
    var best = null,
      bestPri = -1;
    for (var c = 0; c < 10; c++) {
      var col = columns[c];
      // 找到该列最长的可移动同花顺起点
      var start = col.length - 1;
      while (start > 0 && isMovableRun(c, start - 1)) start--;
      if (start < 0 || !isMovableRun(c, start)) continue;
      var topCard = col[start];
      for (var t = 0; t < 10; t++) {
        if (t === c || !canDrop(c, start, t)) continue;
        var dst = columns[t];
        var pri = 0;
        if (dst.length > 0 && dst[dst.length - 1].suit === topCard.suit) pri = 30;else if (dst.length > 0) pri = 15;else if (start > 0) pri = 10; // 移到空列仅当能露出下方牌时有意义
        else continue;
        // 如果原牌已经在同花顺里且移到非同花，降权避免原地打转
        if (start > 0 && col[start - 1].up && col[start - 1].suit === topCard.suit && col[start - 1].rank === topCard.rank + 1) continue;
        if (start > 0 && !col[start - 1].up) pri += 12; // 能翻开暗牌加分
        if (pri > bestPri) {
          bestPri = pri;
          best = {
            fromCol: c,
            fromIdx: start,
            toCol: t
          };
        }
      }
    }
    return best;
  }

  // ==================== 渲染与丝滑拖拽交互 ====================
  var tableauEl = document.getElementById('tableau');
  var dragLayer = document.getElementById('dragLayer');
  var drag = null;
  function makeCardEl(card) {
    var el = document.createElement('div');
    el.className = 'card' + (card.up ? isRed(card.suit) ? ' red' : '' : ' down');
    if (card.up) {
      var rStr = RANKS[card.rank],
        sStr = SUITS[card.suit];
      el.innerHTML = '<div class="card-top"><span>' + rStr + '</span><span class="card-suit-sm">' + sStr + '</span></div>' + '<div class="card-center">' + sStr + '</div>';
    }
    return el;
  }
  function render() {
    tableauEl.innerHTML = '';
    var compact = window.innerWidth < 640;
    for (var c = 0; c < 10; c++) {
      var colEl = document.createElement('div');
      colEl.className = 'col';
      colEl.dataset.col = c;
      var col = columns[c];
      var y = 0;
      // 根据列长度动态压缩牌间距，避免超长列溢出屏幕太远
      var downGap = compact ? 6 : col.length > 14 ? 7 : 10;
      var upGap = compact ? col.length > 12 ? 15 : 19 : col.length > 15 ? 20 : 27;
      for (var i = 0; i < col.length; i++) {
        var card = col[i];
        var el = makeCardEl(card);
        el.style.top = y + 'px';
        el.dataset.col = c;
        el.dataset.idx = i;
        if (card.up && !isMovableRun(c, i)) el.classList.add('locked');
        if (flippedKeys[c + ':' + i]) el.classList.add('flipping');
        if (selected && selected.col === c && i >= selected.idx) el.classList.add('selected');
        if (hintPair && (hintPair.fromCol === c && i >= hintPair.fromIdx || hintPair.toCol === c && i === col.length - 1)) {
          el.classList.add('hint-glow');
        }
        colEl.appendChild(el);
        y += card.up ? upGap : downGap;
      }
      if (hintPair && hintPair.toCol === c && col.length === 0) colEl.classList.add('drop-ok');
      colEl.style.minHeight = Math.max(130, y + 115) + 'px';
      tableauEl.appendChild(colEl);
    }

    // 底部已收套牌与发牌堆
    var compEl = document.getElementById('completedPile');
    compEl.innerHTML = '';
    completed.forEach(function (st) {
      var d = document.createElement('div');
      d.className = 'done-card' + (isRed(st) ? ' red' : '');
      d.innerHTML = '<span>K</span><span>' + SUITS[st] + '</span>';
      compEl.appendChild(d);
    });
    var stockEl = document.getElementById('stockPile');
    stockEl.innerHTML = '';
    var packs = Math.floor(stock.length / 10);
    for (var p = 0; p < packs; p++) {
      var pk = document.createElement('div');
      pk.className = 'stock-pack';
      stockEl.appendChild(pk);
    }
    if (packs > 0) {
      var bd = document.createElement('span');
      bd.className = 'stock-badge';
      bd.textContent = '发牌 ×' + packs;
      stockEl.appendChild(bd);
    }
    flippedKeys = {};
    document.getElementById('scoreVal').textContent = score;
    document.getElementById('movesVal').textContent = moves;
    document.getElementById('doneVal').textContent = completed.length + '/8';
    document.getElementById('undoBtn').disabled = historyIndex <= 0;
    document.getElementById('redoBtn').disabled = historyIndex >= history.length - 1;
  }

  // 拖拽 + 点选 + 双击自动移牌
  var lastTapTime = 0,
    lastTapKey = '';
  tableauEl.addEventListener('pointerdown', function (e) {
    if (isDealing) return;
    var cardEl = e.target.closest('.card');
    if (!cardEl) {
      var colEl = e.target.closest('.col');
      if (colEl && selected) {
        var tc = +colEl.dataset.col;
        if (!performMove(selected.col, selected.idx, tc)) {
          selected = null;
          render();
        }
      }
      return;
    }
    var col = +cardEl.dataset.col,
      idx = +cardEl.dataset.idx;
    // 若已有选中牌且点到另一列 -> 尝试直接移牌
    if (selected && selected.col !== col) {
      if (performMove(selected.col, selected.idx, col)) return;
    }
    if (!isMovableRun(col, idx)) return;
    var rect = getGameRect(cardEl);
    drag = {
      col: col,
      idx: idx,
      startX: getGamePoint(e, "clientX"),
      startY: getGamePoint(e, "clientY"),
      offX: getGamePoint(e, "clientX") - rect.left,
      offY: getGamePoint(e, "clientY") - rect.top,
      moved: false,
      srcEls: []
    };
  });
  window.addEventListener('pointermove', function (e) {
    if (!drag) return;
    if (!drag.moved) {
      if (Math.hypot(getGamePoint(e, "clientX") - drag.startX, getGamePoint(e, "clientY") - drag.startY) < 6) return;
      drag.moved = true;
      selected = null;
      hintPair = null;
      // 构建拖拽浮层
      dragLayer.innerHTML = '';
      var gap = window.innerWidth < 640 ? 18 : 26;
      var colEl = tableauEl.children[drag.col];
      for (var i = drag.idx; i < columns[drag.col].length; i++) {
        var orig = colEl.children[i];
        if (orig) {
          orig.style.visibility = 'hidden';
          drag.srcEls.push(orig);
        }
        var clone = makeCardEl(columns[drag.col][i]);
        clone.style.top = (i - drag.idx) * gap + 'px';
        dragLayer.appendChild(clone);
      }
    }
    dragLayer.style.transform = 'translate(' + (getGamePoint(e, "clientX") - drag.offX) + 'px, ' + (getGamePoint(e, "clientY") - drag.offY) + 'px)';
    // 高亮可放置目标列
    document.querySelectorAll('.col.drop-ok').forEach(function (el) {
      el.classList.remove('drop-ok');
    });
    var hit = document.elementFromPoint(getGamePoint(e, "clientX"), getGamePoint(e, "clientY"));
    var dstCol = hit && hit.closest ? hit.closest('.col') : null;
    if (dstCol && canDrop(drag.col, drag.idx, +dstCol.dataset.col)) {
      dstCol.classList.add('drop-ok');
    }
  });
  window.addEventListener('pointerup', function (e) {
    if (!drag) return;
    var d = drag;
    drag = null;
    dragLayer.innerHTML = '';
    document.querySelectorAll('.col.drop-ok').forEach(function (el) {
      el.classList.remove('drop-ok');
    });
    if (d.moved) {
      var hit = document.elementFromPoint(getGamePoint(e, "clientX"), getGamePoint(e, "clientY"));
      var dstCol = hit && hit.closest ? hit.closest('.col') : null;
      if (dstCol && performMove(d.col, d.idx, +dstCol.dataset.col)) return;
      d.srcEls.forEach(function (el) {
        el.style.visibility = '';
      });
      return;
    }

    // 未拖动 -> 单击选中 / 双击自动智能移牌
    var now = Date.now(),
      key = d.col + ':' + d.idx;
    if (key === lastTapKey && now - lastTapTime < 340) {
      lastTapKey = '';
      var best = findBestTarget(d.col, d.idx);
      if (best >= 0) {
        performMove(d.col, d.idx, best);
        return;
      }
    }
    lastTapTime = now;
    lastTapKey = key;
    if (selected && selected.col === d.col && selected.idx === d.idx) selected = null;else selected = {
      col: d.col,
      idx: d.idx
    };
    render();
  });

  // ==================== 按钮与快捷键 ====================
  document.getElementById('stockPile').addEventListener('click', dealRow);
  document.getElementById('newBtn').addEventListener('click', newGame);
  document.getElementById('winAgainBtn').addEventListener('click', newGame);
  document.getElementById('replayBtn').addEventListener('click', function () {
    if (isDealing || !history.length) return;
    stopWinFx();
    stopTimer();
    elapsedSec = 0;
    document.getElementById('timeVal').textContent = '00:00';
    history = [history[0]];
    restoreHistory(0);
    showToast('已重置为本局初始牌面');
  });
  document.getElementById('undoBtn').addEventListener('click', function () {
    if (!isDealing && historyIndex > 0) restoreHistory(historyIndex - 1);
  });
  document.getElementById('redoBtn').addEventListener('click', function () {
    if (!isDealing && historyIndex < history.length - 1) restoreHistory(historyIndex + 1);
  });
  document.getElementById('hintBtn').addEventListener('click', function () {
    var h = findHint();
    if (h) {
      hintPair = h;
      selected = null;
      render();
    } else if (stock.length >= 10) {
      showToast('当前无明显可合牌，建议点击右下角发牌');
    } else {
      showToast('当前暂无可用提示，可尝试撤销调整策略');
    }
  });
  document.getElementById('suitGroup').addEventListener('click', function (e) {
    var btn = e.target.closest('.pill-btn');
    if (!btn) return;
    suitCount = parseInt(btn.getAttribute('data-suits'), 10) || 1;
    document.querySelectorAll('#suitGroup .pill-btn').forEach(function (b) {
      b.classList.toggle('active', b === btn);
    });
    newGame();
  });
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (!isDealing && historyIndex > 0) restoreHistory(historyIndex - 1);
    } else if (e.key.toLowerCase() === 'm') {
      if (!isDealing) document.getElementById('hintBtn').click();
    } else if (e.key.toLowerCase() === 'd') {
      dealRow();
    }
  });
  window.addEventListener('resize', render);
  newGame();
})();
env.installKeyboardBoundary()
}
