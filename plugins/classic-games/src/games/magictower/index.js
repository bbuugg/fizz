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

  var N = 11;
  var TILE = 44;
  var W = N * TILE,
    H = N * TILE; // 484 x 484
  var SAVE_KEY = 'onenav_magictower_save_v1';
  var AUTO_KEY = 'onenav_magictower_auto_v1';
  var canvas = document.getElementById('gameCanvas');
  var ctx = canvas.getContext('2d');
  var modal = document.getElementById('modal');
  var modalTitle = document.getElementById('modalTitle');
  var modalBody = document.getElementById('modalBody');
  var logBox = document.getElementById('logBox');
  var dmgToggleBtn = document.getElementById('dmgToggleBtn');
  var soundBtn = document.getElementById('soundBtn');
  var undoBtn = document.getElementById('undoBtn');

  // ==================== 音效引擎 ====================
  var soundOn = true,
    audioCtx = null;
  function getAC() {
    if (!soundOn) return null;
    if (!audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }
  function tone(f, d, t, v, endF) {
    var ac = getAC();
    if (!ac) return;
    var now = ac.currentTime;
    var o = ac.createOscillator(),
      g = ac.createGain();
    o.type = t || 'triangle';
    o.frequency.setValueAtTime(f, now);
    if (endF) o.frequency.exponentialRampToValueAtTime(endF, now + d);
    g.gain.setValueAtTime(v || 0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + d);
    o.connect(g);
    g.connect(ac.destination);
    o.start(now);
    o.stop(now + d);
  }
  var SFX = {
    step: function () {
      tone(180, 0.03, 'sine', 0.04);
    },
    item: function () {
      tone(660, 0.06, 'triangle', 0.1);
      setTimeout(function () {
        tone(990, 0.09, 'triangle', 0.1);
      }, 55);
    },
    door: function () {
      tone(240, 0.12, 'sawtooth', 0.08, 420);
    },
    hit: function () {
      tone(190, 0.07, 'square', 0.09, 90);
    },
    cant: function () {
      tone(140, 0.12, 'sawtooth', 0.09, 100);
    },
    stair: function () {
      tone(440, 0.07, 'sine', 0.08, 660);
    },
    buy: function () {
      tone(523, 0.06, 'triangle', 0.1);
      setTimeout(function () {
        tone(784, 0.1, 'triangle', 0.1);
      }, 60);
    },
    win: function () {
      [523, 659, 784, 1046, 1318].forEach(function (f, i) {
        setTimeout(function () {
          tone(f, 0.16, 'triangle', 0.12);
        }, i * 100);
      });
    }
  };

  // ==================== 经典魔塔怪物数值表（严格平衡，1F~10F 100% 可通关） ====================
  var MONSTERS = {
    'a': {
      name: '绿史莱姆',
      ico: '🟢',
      col: '#22c55e',
      hp: 45,
      atk: 18,
      def: 2,
      gold: 5,
      exp: 3
    },
    'b': {
      name: '红史莱姆',
      ico: '🔴',
      col: '#ef4444',
      hp: 65,
      atk: 24,
      def: 4,
      gold: 8,
      exp: 5
    },
    'c': {
      name: '小蝙蝠',
      ico: '🦇',
      col: '#a855f7',
      hp: 85,
      atk: 30,
      def: 6,
      gold: 12,
      exp: 7
    },
    'd': {
      name: '骷髅兵',
      ico: '💀',
      col: '#cbd5e1',
      hp: 120,
      atk: 38,
      def: 10,
      gold: 18,
      exp: 10
    },
    'e': {
      name: '骷髅战士',
      ico: '☠️',
      col: '#94a3b8',
      hp: 170,
      atk: 48,
      def: 16,
      gold: 25,
      exp: 14
    },
    'f': {
      name: '兽人武士',
      ico: '👹',
      col: '#f97316',
      hp: 230,
      atk: 58,
      def: 22,
      gold: 34,
      exp: 18
    },
    'g': {
      name: '黑袍法师',
      ico: '🧙',
      col: '#6366f1',
      hp: 220,
      atk: 74,
      def: 26,
      gold: 44,
      exp: 24
    },
    'h': {
      name: '幽灵骑士',
      ico: '🛡️',
      col: '#38bdf8',
      hp: 360,
      atk: 88,
      def: 38,
      gold: 60,
      exp: 32
    },
    'i': {
      name: '红衣魔卫',
      ico: '👿',
      col: '#dc2626',
      hp: 520,
      atk: 118,
      def: 52,
      gold: 85,
      exp: 45
    },
    'j': {
      name: '金甲禁卫',
      ico: '⚔️',
      col: '#eab308',
      hp: 760,
      atk: 152,
      def: 72,
      gold: 120,
      exp: 65
    },
    'B': {
      name: '暗黑魔王',
      ico: '👑',
      col: '#ec4899',
      hp: 1600,
      atk: 195,
      def: 96,
      gold: 999,
      exp: 999,
      boss: true
    }
  };

  // ==================== 道具与机关图例 ====================
  // # 墙 | . 地板 | U 上楼 | D 下楼 | 1/2/3 黄/蓝/红门 | y/l/r 黄/蓝/红钥匙 | k 钥匙串
  // p 红血瓶(+220) | P 蓝血瓶(+550) | H 圣水(+1400) | R 红宝石(+4攻) | L 蓝宝石(+4防)
  // w 铁剑(+12攻) | W 青钢剑(+28攻) | X 圣光剑(+55攻) | s 铁盾(+12防) | S 秘银盾(+28防) | Z 神圣盾(+55防)
  // F 仙子 | $ 祭坛商店(3F) | % 高级祭坛(7F) | E 经验老人(5F) | K 钥匙商人(4F) | Q 公主(10F)
  var ITEMS = {
    'y': {
      name: '黄钥匙',
      ico: '🔑',
      col: '#fde047',
      fn: function (h) {
        h.keyY++;
        return '获得 黄钥匙 ×1';
      }
    },
    'l': {
      name: '蓝钥匙',
      ico: '🗝️',
      col: '#38bdf8',
      fn: function (h) {
        h.keyB++;
        return '获得 蓝钥匙 ×1';
      }
    },
    'r': {
      name: '红钥匙',
      ico: '🗝️',
      col: '#f87171',
      fn: function (h) {
        h.keyR++;
        return '获得 红钥匙 ×1';
      }
    },
    'k': {
      name: '万能钥匙串',
      ico: '🎁',
      col: '#fbbf24',
      fn: function (h) {
        h.keyY++;
        h.keyB++;
        h.keyR++;
        return '获得 黄/蓝/红钥匙 各 +1！';
      }
    },
    'p': {
      name: '红血瓶',
      ico: '🧪',
      col: '#ef4444',
      fn: function (h) {
        h.hp += 220;
        return '生命值 +220';
      }
    },
    'P': {
      name: '蓝血瓶',
      ico: '⚗️',
      col: '#3b82f6',
      fn: function (h) {
        h.hp += 550;
        return '生命值 +550';
      }
    },
    'H': {
      name: '圣水',
      ico: '🏺',
      col: '#22d3ee',
      fn: function (h) {
        h.hp += 1400;
        return '饮下圣水，生命值 +1400！';
      }
    },
    'R': {
      name: '红宝石',
      ico: '♦️',
      col: '#f43f5e',
      fn: function (h) {
        h.atk += 4;
        return '攻击力 +4！';
      }
    },
    'L': {
      name: '蓝宝石',
      ico: '💎',
      col: '#38bdf8',
      fn: function (h) {
        h.def += 4;
        return '防御力 +4！';
      }
    },
    'w': {
      name: '铁剑',
      ico: '🗡️',
      col: '#e2e8f0',
      fn: function (h) {
        h.atk += 12;
        return '装备【铁剑】攻击力 +12！';
      }
    },
    'W': {
      name: '青钢剑',
      ico: '⚔️',
      col: '#67e8f9',
      fn: function (h) {
        h.atk += 28;
        return '装备【青钢剑】攻击力 +28！';
      }
    },
    'X': {
      name: '圣光剑',
      ico: '🌟',
      col: '#fde047',
      fn: function (h) {
        h.atk += 55;
        return '装备神兵【圣光剑】攻击力 +55！';
      }
    },
    's': {
      name: '铁盾',
      ico: '🛡️',
      col: '#cbd5e1',
      fn: function (h) {
        h.def += 12;
        return '装备【铁盾】防御力 +12！';
      }
    },
    'S': {
      name: '秘银盾',
      ico: '🔰',
      col: '#93c5fd',
      fn: function (h) {
        h.def += 28;
        return '装备【秘银盾】防御力 +28！';
      }
    },
    'Z': {
      name: '神圣盾',
      ico: '💠',
      col: '#a855f7',
      fn: function (h) {
        h.def += 55;
        return '装备神器【神圣盾】防御力 +55！';
      }
    }
  };

  // ==================== 10 层手工设计魔塔地图（每层严格 11×11） ====================
  var FLOOR_TEMPLATES = [{
    name: '入口大厅',
    upPos: [1, 1],
    downPos: [5, 9],
    map: ['###########', '#U.a.b.a.y#', '#####.#####', '#p.R#.#L.y#', '#.#1#.#1#.#', '#y.a...a.p#', '###.#.#.###', '#R.b#.#c.L#', '#.#1#F#1#.#', '#y...D...y#', '###########']
  }, {
    name: '幽暗地牢',
    upPos: [9, 1],
    downPos: [1, 1],
    map: ['###########', '#D.a.c.b.U#', '#.#.###.#.#', '#y#w#.#y#p#', '#.#2#.#1#.#', '#b..d.d..c#', '###.###.###', '#p.R#l#L.p#', '#.#1#.#1#.#', '#y..b.c..y#', '###########']
  }, {
    name: '祭坛回廊',
    upPos: [1, 9],
    downPos: [9, 1],
    map: ['###########', '#y.d.$.d.D#', '#.#.###.#.#', '#R#P#.#s#L#', '#.#1#.#2#.#', '#c..e.e..d#', '###.#.#.###', '#p.y#.#y.P#', '#.#1#.#1#.#', '#U.d.f.d.l#', '###########']
  }, {
    name: '商人密室',
    upPos: [9, 9],
    downPos: [1, 9],
    map: ['###########', '#l.R.K.L.r#', '###1###1###', '#P.e#.#e.P#', '#.#.#.#.#.#', '#y..f.f..y#', '###.###.###', '#R.e#l#e.L#', '#.#1#.#1#.#', '#D..d.f..U#', '###########']
  }, {
    name: '智者神殿',
    upPos: [1, 1],
    downPos: [9, 9],
    map: ['###########', '#U.g.E.g.l#', '###2###1###', '#W.f#.#P.R#', '#.#.#.#.#.#', '#P..g.f..L#', '###.###.###', '#y.e#.#f.y#', '#.#1#.#1#.#', '#R..f.g..D#', '###########']
  }, {
    name: '秘银宝库',
    upPos: [9, 1],
    downPos: [1, 1],
    map: ['###########', '#D.g.h.g.U#', '#.#.###.#.#', '#S#H#.#r#P#', '#.#3#.#2#.#', '#f..h.h..g#', '###.###.###', '#R.g#k#g.L#', '#.#2#.#1#.#', '#y..f.h..P#', '###########']
  }, {
    name: '烈焰祭坛',
    upPos: [1, 9],
    downPos: [9, 1],
    map: ['###########', '#H.h.%.h.D#', '###2###2###', '#R.R#.#L.L#', '#.#1#.#1#.#', '#P..i.h..P#', '###.###.###', '#l.h#.#h.r#', '#.#2#.#2#.#', '#U..i.i..H#', '###########']
  }, {
    name: '皇家禁卫',
    upPos: [9, 9],
    downPos: [1, 9],
    map: ['###########', '#X.i#.#i.Z#', '#.#3#.#3#.#', '#H.h#.#h.H#', '###2###2###', '#R..j.j..L#', '###.###.###', '#P.i#k#i.P#', '#.#2#.#2#.#', '#D..i.j..U#', '###########']
  }, {
    name: '魔王前厅',
    upPos: [5, 1],
    downPos: [9, 9],
    map: ['###########', '#H.j.U.j.H#', '###.#3#.###', '#R.i#.#i.L#', '#.#2#.#2#.#', '#P..j.j..P#', '###.###.###', '#r.i#H#i.r#', '#.#2#.#2#.#', '#L..j.j..D#', '###########']
  }, {
    name: '魔王大殿',
    upPos: [5, 1],
    downPos: [5, 9],
    map: ['###########', '#....Q....#', '#.##.#.##.#', '#.#..B..#.#', '#.#.###.#.#', '#H..j.j..H#', '###.###.###', '#R.L#.#R.L#', '#.#.#.#.#.#', '#....D....#', '###########']
  }];

  // ==================== 游戏状态 ====================
  var hero,
    floors,
    curFloor,
    maxFloor,
    shopUses,
    showDmg = true;
  var historyStack = [];
  var flashEffect = null; // { x, y, txt, col, life }
  var walkQueue = [];
  var walkTimer = 0;
  function cloneState() {
    return JSON.stringify({
      hero: hero,
      floors: floors,
      curFloor: curFloor,
      maxFloor: maxFloor,
      shopUses: shopUses
    });
  }
  function restoreState(jsonStr) {
    var d = JSON.parse(jsonStr);
    hero = d.hero;
    floors = d.floors;
    curFloor = d.curFloor;
    maxFloor = d.maxFloor;
    shopUses = d.shopUses || {
      f3: 0,
      f7: 0
    };
    walkQueue = [];
    syncUI();
  }
  function pushUndo() {
    historyStack.push(cloneState());
    if (historyStack.length > 60) historyStack.shift();
    undoBtn.disabled = historyStack.length === 0;
  }
  function autoSave() {
    try {
      localStorage.setItem(AUTO_KEY, cloneState());
    } catch (e) {}
  }
  function initNewGame() {
    hero = {
      x: 5,
      y: 9,
      hp: 1000,
      atk: 12,
      def: 10,
      gold: 0,
      exp: 0,
      keyY: 1,
      keyB: 0,
      keyR: 0,
      fairyDone: false,
      won: false
    };
    floors = FLOOR_TEMPLATES.map(function (ft) {
      return ft.map.map(function (row) {
        return row.split('');
      });
    });
    curFloor = 0;
    maxFloor = 0;
    shopUses = {
      f3: 0,
      f7: 0
    };
    historyStack = [];
    walkQueue = [];
    closeModal();
    setLog('踏入魔塔第 1 层！建议先找仙子对话领取钥匙，点击怪物或打开「怪物手册」查看精确战损。');
    syncUI();
    autoSave();
  }

  // ==================== 固定数值战损计算 ====================
  function calcBattle(mon) {
    var heroDmg = hero.atk - mon.def;
    if (heroDmg <= 0) return {
      canWin: false,
      loss: Infinity,
      reason: '攻击不足，无法破防'
    };
    var monDmg = Math.max(0, mon.atk - hero.def);
    var turns = Math.ceil(mon.hp / heroDmg);
    var loss = (turns - 1) * monDmg;
    return {
      canWin: loss < hero.hp,
      loss: loss,
      turns: turns,
      reason: loss >= hero.hp ? '战损 ' + loss + '，当前血量不足' : ''
    };
  }
  function setLog(msg) {
    logBox.textContent = msg;
  }
  function spawnFlash(tx, ty, txt, col) {
    flashEffect = {
      x: tx * TILE + TILE / 2,
      y: ty * TILE + 12,
      txt: txt,
      col: col || '#fde047',
      life: 0.95
    };
  }

  // ==================== 移动与交互核心 ====================
  function tryStep(dx, dy) {
    if (modal.classList.contains('show') || hero.won) return false;
    var nx = hero.x + dx,
      ny = hero.y + dy;
    if (nx < 0 || nx >= N || ny < 0 || ny >= N) return false;
    var grid = floors[curFloor];
    var ch = grid[ny][nx];
    if (ch === '#') return false;

    // 1. 怪物战斗
    if (MONSTERS[ch]) {
      var mon = MONSTERS[ch];
      var res = calcBattle(mon);
      if (!res.canWin) {
        SFX.cant();
        setLog('⚠️ 无法击败【' + mon.name + '】：' + res.reason + '（需先提升攻防或补血）');
        spawnFlash(nx, ny, '不可敌!', '#f87171');
        walkQueue = [];
        return false;
      }
      pushUndo();
      hero.hp -= res.loss;
      hero.gold += mon.gold;
      hero.exp += mon.exp;
      grid[ny][nx] = '.';
      hero.x = nx;
      hero.y = ny;
      SFX.hit();
      setLog('⚔️ 击败【' + mon.name + '】！损失 ' + res.loss + ' HP，获得 ' + mon.gold + ' 金币、' + mon.exp + ' 经验。');
      spawnFlash(nx, ny, res.loss === 0 ? '无伤!' : '-' + res.loss, res.loss === 0 ? '#4ade80' : '#fde047');
      if (mon.boss) {
        setLog('🎉 暗黑魔王已倒下！快上前救出公主吧！');
      }
      syncUI();
      autoSave();
      return true;
    }

    // 2. 三色钥匙门
    if (ch === '1' || ch === '2' || ch === '3') {
      var kName = ch === '1' ? '黄钥匙' : ch === '2' ? '蓝钥匙' : '红钥匙';
      var kProp = ch === '1' ? 'keyY' : ch === '2' ? 'keyB' : 'keyR';
      if (hero[kProp] <= 0) {
        SFX.cant();
        setLog('🔒 需要 1 把' + kName + '才能打开这扇门。');
        spawnFlash(nx, ny, '缺' + kName, '#f87171');
        walkQueue = [];
        return false;
      }
      pushUndo();
      hero[kProp]--;
      grid[ny][nx] = '.';
      hero.x = nx;
      hero.y = ny;
      SFX.door();
      setLog('🔓 使用 1 把' + kName + '打开了大门。');
      syncUI();
      autoSave();
      return true;
    }

    // 3. 道具拾取
    if (ITEMS[ch]) {
      pushUndo();
      var tip = ITEMS[ch].fn(hero);
      grid[ny][nx] = '.';
      hero.x = nx;
      hero.y = ny;
      SFX.item();
      setLog('✨ ' + tip);
      spawnFlash(nx, ny, ITEMS[ch].name, ITEMS[ch].col);
      syncUI();
      autoSave();
      return true;
    }

    // 4. 上下楼梯
    if (ch === 'U') {
      if (curFloor + 1 < floors.length) {
        pushUndo();
        curFloor++;
        if (curFloor > maxFloor) maxFloor = curFloor;
        var dp = FLOOR_TEMPLATES[curFloor].downPos;
        hero.x = dp[0];
        hero.y = dp[1];
        walkQueue = [];
        SFX.stair();
        setLog('🪜 来到第 ' + (curFloor + 1) + ' 层 · ' + FLOOR_TEMPLATES[curFloor].name);
        syncUI();
        autoSave();
        return true;
      }
    }
    if (ch === 'D') {
      if (curFloor > 0) {
        pushUndo();
        curFloor--;
        var up = FLOOR_TEMPLATES[curFloor].upPos;
        hero.x = up[0];
        hero.y = up[1];
        walkQueue = [];
        SFX.stair();
        setLog('🪜 返回第 ' + (curFloor + 1) + ' 层 · ' + FLOOR_TEMPLATES[curFloor].name);
        syncUI();
        autoSave();
        return true;
      }
    }

    // 5. NPC 与商店
    if (ch === 'F') {
      walkQueue = [];
      openFairyDialog();
      return false;
    }
    if (ch === '$') {
      walkQueue = [];
      openAltarShop('f3');
      return false;
    }
    if (ch === '%') {
      walkQueue = [];
      openAltarShop('f7');
      return false;
    }
    if (ch === 'E') {
      walkQueue = [];
      openExpShop();
      return false;
    }
    if (ch === 'K') {
      walkQueue = [];
      openKeyShop();
      return false;
    }
    if (ch === 'Q') {
      walkQueue = [];
      hero.won = true;
      SFX.win();
      openVictoryModal();
      return false;
    }

    // 6. 普通空地移动
    pushUndo();
    hero.x = nx;
    hero.y = ny;
    SFX.step();
    syncUI();
    autoSave();
    return true;
  }

  // ==================== 弹窗面板（怪物手册 / 商店 / 传送 / 存档 / 胜利） ====================
  function openModal(title, html) {
    modalTitle.textContent = title;
    modalBody.innerHTML = html;
    modal.classList.add('show');
  }
  function closeModal() {
    modal.classList.remove('show');
  }
  function openMonsterBook() {
    var grid = floors[curFloor];
    var seen = {};
    for (var r = 0; r < N; r++) {
      for (var c = 0; c < N; c++) {
        var ch = grid[r][c];
        if (MONSTERS[ch]) seen[ch] = true;
      }
    }
    var keys = Object.keys(seen);
    if (keys.length === 0) {
      openModal('📖 怪物手册（第 ' + (curFloor + 1) + ' 层）', '<p style="color:#cbd5e1;font-size:13px;text-align:center;padding:18px 0;">本层怪物已全部清空！</p>');
      return;
    }
    var html = '';
    keys.forEach(function (k) {
      var m = MONSTERS[k];
      var res = calcBattle(m);
      var dmgCls = !res.canWin ? 'dmg-dead' : res.loss === 0 ? 'dmg-zero' : 'dmg-ok';
      var dmgTxt = !res.canWin ? res.loss === Infinity ? '无法破防' : '损 ' + res.loss + ' ☠' : res.loss === 0 ? '无伤 (0)' : '损 ' + res.loss + ' HP';
      html += '<div class="book-row">' + '<div class="book-ico">' + m.ico + '</div>' + '<div><div class="book-name">' + m.name + '</div>' + '<div class="book-stats">血:' + m.hp + '  攻:' + m.atk + '  防:' + m.def + '  |  金:' + m.gold + ' 经:' + m.exp + '</div></div>' + '<div class="book-dmg ' + dmgCls + '">' + dmgTxt + '</div>' + '</div>';
    });
    openModal('📖 怪物手册（第 ' + (curFloor + 1) + ' 层）', html);
  }
  function openFairyDialog() {
    if (!hero.fairyDone) {
      pushUndo();
      hero.fairyDone = true;
      hero.keyY += 1;
      SFX.item();
      syncUI();
      autoSave();
      openModal('🧚 魔塔仙子', '<p style="font-size:13.5px;line-height:1.75;color:#e2e8f0;margin-bottom:14px;">勇者，魔王将公主囚禁在第 <b>10 层</b> 魔王大殿！<br>这把额外的 <b>黄钥匙</b> 送给你，请善用 <b>怪物手册</b>、<b>3F/7F 金币祭坛</b> 和 <b>5F 经验智者</b> 规划最强路线！</p>' + '<div style="text-align:center;"><button type="button" class="primary-btn" id="okDlg">收到！出发</button></div>');
    } else {
      openModal('🧚 魔塔仙子', '<p style="font-size:13.5px;line-height:1.75;color:#e2e8f0;margin-bottom:14px;">提示：防御高于怪物攻击时即可<b>无伤击杀</b>！优先拿取每层的红蓝宝石与武器防具，能省下大量血量哦~</p>' + '<div style="text-align:center;"><button type="button" class="primary-btn" id="okDlg">明白了</button></div>');
    }
    document.getElementById('okDlg').addEventListener('click', closeModal);
  }
  function openAltarShop(tier) {
    var isHigh = tier === 'f7';
    var used = shopUses[tier] || 0;
    var cost = isHigh ? 70 + used * 20 : 25 + used * 10;
    var hpGain = isHigh ? 1800 : 750;
    var atkGain = isHigh ? 10 : 4;
    var defGain = isHigh ? 10 : 4;
    function renderShop() {
      cost = isHigh ? 70 + (shopUses[tier] || 0) * 20 : 25 + (shopUses[tier] || 0) * 10;
      var cant = hero.gold < cost ? 'disabled' : '';
      openModal(isHigh ? '🔥 7F 烈焰祭坛商店' : '⛩️ 3F 贪婪之神祭坛', '<p style="font-size:12.5px;color:#cbd5e1;margin-bottom:12px;">当前持有金币：<b style="color:#fde047;">' + hero.gold + '</b>（每次强化后价格递增）</p>' + '<button class="shop-opt" data-buy="hp" ' + cant + '><span>❤ 增加生命 +' + hpGain + '</span><span class="shop-cost">' + cost + ' 金币</span></button>' + '<button class="shop-opt" data-buy="atk" ' + cant + '><span>⚔ 增加攻击 +' + atkGain + '</span><span class="shop-cost">' + cost + ' 金币</span></button>' + '<button class="shop-opt" data-buy="def" ' + cant + '><span>🛡 增加防御 +' + defGain + '</span><span class="shop-cost">' + cost + ' 金币</span></button>');
      modalBody.querySelectorAll('[data-buy]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (hero.gold < cost) return;
          pushUndo();
          hero.gold -= cost;
          shopUses[tier] = (shopUses[tier] || 0) + 1;
          var t = btn.getAttribute('data-buy');
          if (t === 'hp') hero.hp += hpGain;else if (t === 'atk') hero.atk += atkGain;else hero.def += defGain;
          SFX.buy();
          syncUI();
          autoSave();
          renderShop();
        });
      });
    }
    renderShop();
  }
  function openExpShop() {
    function renderExp() {
      openModal('🧙‍♂️ 5F 经验智者', '<p style="font-size:12.5px;color:#cbd5e1;margin-bottom:12px;">当前经验值：<b style="color:#c084fc;">' + hero.exp + '</b></p>' + '<button class="shop-opt" data-exp="lv" ' + (hero.exp < 60 ? 'disabled' : '') + '><span>⭐ 综合晋升（血+600 攻+6 防+6）</span><span class="shop-cost">60 经验</span></button>' + '<button class="shop-opt" data-exp="atk" ' + (hero.exp < 25 ? 'disabled' : '') + '><span>⚔ 剑术修炼（攻击 +5）</span><span class="shop-cost">25 经验</span></button>' + '<button class="shop-opt" data-exp="def" ' + (hero.exp < 25 ? 'disabled' : '') + '><span>🛡 铁壁修炼（防御 +5）</span><span class="shop-cost">25 经验</span></button>');
      modalBody.querySelectorAll('[data-exp]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var k = btn.getAttribute('data-exp');
          var c = k === 'lv' ? 60 : 25;
          if (hero.exp < c) return;
          pushUndo();
          hero.exp -= c;
          if (k === 'lv') {
            hero.hp += 600;
            hero.atk += 6;
            hero.def += 6;
          } else if (k === 'atk') hero.atk += 5;else hero.def += 5;
          SFX.buy();
          syncUI();
          autoSave();
          renderExp();
        });
      });
    }
    renderExp();
  }
  function openKeyShop() {
    function renderKeys() {
      openModal('🗝️ 4F 神秘钥匙商人', '<p style="font-size:12.5px;color:#cbd5e1;margin-bottom:12px;">当前持有金币：<b style="color:#fde047;">' + hero.gold + '</b></p>' + '<button class="shop-opt" data-k="y" ' + (hero.gold < 15 ? 'disabled' : '') + '><span>🔑 购买 黄钥匙 ×1</span><span class="shop-cost">15 金币</span></button>' + '<button class="shop-opt" data-k="b" ' + (hero.gold < 45 ? 'disabled' : '') + '><span>🗝️ 购买 蓝钥匙 ×1</span><span class="shop-cost">45 金币</span></button>' + '<button class="shop-opt" data-k="r" ' + (hero.gold < 110 ? 'disabled' : '') + '><span>🗝️ 购买 红钥匙 ×1</span><span class="shop-cost">110 金币</span></button>');
      modalBody.querySelectorAll('[data-k]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var k = btn.getAttribute('data-k');
          var c = k === 'y' ? 15 : k === 'b' ? 45 : 110;
          if (hero.gold < c) return;
          pushUndo();
          hero.gold -= c;
          if (k === 'y') hero.keyY++;else if (k === 'b') hero.keyB++;else hero.keyR++;
          SFX.buy();
          syncUI();
          autoSave();
          renderKeys();
        });
      });
    }
    renderKeys();
  }
  function openFlyModal() {
    var html = '<p style="font-size:12px;color:#cbd5e1;margin-bottom:10px;">选择已探索过的楼层瞬间传送：</p><div class="fly-grid">';
    for (var i = 0; i < floors.length; i++) {
      var unlocked = i <= maxFloor;
      html += '<button class="fly-btn ' + (i === curFloor ? 'cur' : '') + '" data-fl="' + i + '" ' + (unlocked ? '' : 'disabled') + '>' + (i + 1) + 'F</button>';
    }
    html += '</div>';
    openModal('🪽 楼层传送器', html);
    modalBody.querySelectorAll('[data-fl]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var fl = parseInt(btn.getAttribute('data-fl'), 10);
        if (fl === curFloor) {
          closeModal();
          return;
        }
        pushUndo();
        curFloor = fl;
        var dp = FLOOR_TEMPLATES[fl].downPos;
        hero.x = dp[0];
        hero.y = dp[1];
        SFX.stair();
        setLog('🪽 已传送至第 ' + (fl + 1) + ' 层 · ' + FLOOR_TEMPLATES[fl].name);
        closeModal();
        syncUI();
        autoSave();
      });
    });
  }
  function openSaveModal() {
    var hasManual = false;
    try {
      hasManual = !!localStorage.getItem(SAVE_KEY);
    } catch (e) {}
    openModal('💾 存档与读档', '<p style="font-size:12.5px;color:#cbd5e1;margin-bottom:12px;">游戏每一步都会自动保存，你也可以在此创建手动存档点（推荐在商店升级或开红门前存档）：</p>' + '<button class="shop-opt" id="doSave"><span>💾 写入手动存档（当前：第 ' + (curFloor + 1) + ' 层 · ' + hero.hp + ' HP）</span><span class="shop-cost">保存</span></button>' + '<button class="shop-opt" id="doLoad" ' + (hasManual ? '' : 'disabled') + '><span>📂 读取手动存档</span><span class="shop-cost">' + (hasManual ? '读取' : '暂无存档') + '</span></button>');
    document.getElementById('doSave').addEventListener('click', function () {
      try {
        localStorage.setItem(SAVE_KEY, cloneState());
      } catch (e) {}
      SFX.buy();
      setLog('💾 手动存档成功！');
      closeModal();
    });
    document.getElementById('doLoad').addEventListener('click', function () {
      try {
        var raw = localStorage.getItem(SAVE_KEY);
        if (raw) {
          restoreState(raw);
          SFX.stair();
          setLog('📂 已读取手动存档！');
          closeModal();
        }
      } catch (e) {}
    });
  }
  function openVictoryModal() {
    var finalScore = hero.hp + hero.atk * 25 + hero.def * 25 + hero.gold * 2;
    openModal('🏆 恭喜通关魔塔！', '<div style="text-align:center;">' + '<div style="font-size:44px;margin-bottom:8px;">👑👸🗡️</div>' + '<p style="font-size:14px;color:#fef3c7;line-height:1.7;margin-bottom:12px;">你成功击败了第 10 层的<b>暗黑魔王</b>，救出了公主！</p>' + '<p style="font-size:13px;color:#86efac;margin-bottom:16px;">通关血量：<b>' + hero.hp + '</b> · 攻击：<b>' + hero.atk + '</b> · 防御：<b>' + hero.def + '</b><br>最终勇者评分：<b style="color:#fde047;font-size:18px;">' + finalScore + '</b></p>' + '<button type="button" class="primary-btn" id="winRestart">↻ 再挑战更高评分</button>' + '</div>');
    document.getElementById('winRestart').addEventListener('click', initNewGame);
  }

  // ==================== 点击自动寻路（BFS） ====================
  function findPath(tx, ty) {
    var grid = floors[curFloor];
    if (tx === hero.x && ty === hero.y) return [];
    var q = [[hero.x, hero.y]];
    var prev = {};
    prev[hero.x + ',' + hero.y] = null;
    var dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
    while (q.length) {
      var cur = q.shift();
      var cx = cur[0],
        cy = cur[1];
      for (var i = 0; i < 4; i++) {
        var nx = cx + dirs[i][0],
          ny = cy + dirs[i][1];
        if (nx < 0 || nx >= N || ny < 0 || ny >= N) continue;
        var key = nx + ',' + ny;
        if (prev.hasOwnProperty(key)) continue;
        var ch = grid[ny][nx];
        if (nx === tx && ny === ty) {
          if (ch === '#') return [];
          prev[key] = cur;
          // 回溯路径
          var path = [];
          var p = [nx, ny];
          while (p && !(p[0] === hero.x && p[1] === hero.y)) {
            var pr = prev[p[0] + ',' + p[1]];
            path.unshift([p[0] - pr[0], p[1] - pr[1]]);
            p = pr;
          }
          return path;
        }
        if (ch === '.') {
          prev[key] = cur;
          q.push([nx, ny]);
        }
      }
    }
    return [];
  }

  // ==================== 渲染画面 ====================
  function render() {
    var grid = floors[curFloor];
    ctx.clearRect(0, 0, W, H);
    for (var r = 0; r < N; r++) {
      for (var c = 0; c < N; c++) {
        var x = c * TILE,
          y = r * TILE;
        var ch = grid[r][c];

        // 地板底色
        ctx.fillStyle = r + c & 1 ? '#1c1828' : '#211c30';
        ctx.fillRect(x, y, TILE, TILE);
        if (ch === '#') {
          // 复古石砖墙
          ctx.fillStyle = '#3f3654';
          ctx.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);
          ctx.fillStyle = '#574b75';
          ctx.fillRect(x + 1, y + 1, TILE - 2, 4);
          ctx.fillStyle = '#282138';
          ctx.fillRect(x + 1, y + TILE - 4, TILE - 2, 3);
          ctx.strokeStyle = '#211b30';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x + 1, y + TILE / 2);
          ctx.lineTo(x + TILE - 1, y + TILE / 2);
          ctx.moveTo(x + TILE / 2, y + 1);
          ctx.lineTo(x + TILE / 2, y + TILE / 2);
          ctx.stroke();
        } else if (ch === '1' || ch === '2' || ch === '3') {
          var dCol = ch === '1' ? '#eab308' : ch === '2' ? '#3b82f6' : '#ef4444';
          ctx.fillStyle = dCol;
          ctx.beginPath();
          ctx.roundRect(x + 4, y + 3, TILE - 8, TILE - 6, 5);
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.45)';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = '#1e1b2e';
          ctx.beginPath();
          ctx.arc(x + TILE / 2, y + TILE / 2, 4.5, 0, Math.PI * 2);
          ctx.fill();
        } else if (ch === 'U' || ch === 'D') {
          ctx.fillStyle = ch === 'U' ? 'rgba(250, 204, 21, 0.22)' : 'rgba(56, 189, 248, 0.22)';
          ctx.fillRect(x + 2, y + 2, TILE - 4, TILE - 4);
          ctx.font = '22px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ch === 'U' ? '🪜' : '⬇️', x + TILE / 2, y + TILE / 2 - 4);
          ctx.fillStyle = ch === 'U' ? '#fde047' : '#7dd3fc';
          ctx.font = '900 10px sans-serif';
          ctx.fillText(ch === 'U' ? '上楼' : '下楼', x + TILE / 2, y + TILE - 7);
        } else if (ch === 'F' || ch === '$' || ch === '%' || ch === 'E' || ch === 'K' || ch === 'Q') {
          var npcMap = {
            'F': ['🧚', '仙子', '#f472b6'],
            '$': ['⛩️', '祭坛', '#fde047'],
            '%': ['🔥', '烈焰', '#fb923c'],
            'E': ['🧙‍♂️', '智者', '#c084fc'],
            'K': ['🗝️', '商人', '#38bdf8'],
            'Q': ['👸', '公主', '#f9a8d4']
          };
          var info = npcMap[ch];
          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          ctx.beginPath();
          ctx.roundRect(x + 3, y + 3, TILE - 6, TILE - 6, 7);
          ctx.fill();
          ctx.font = '22px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(info[0], x + TILE / 2, y + TILE / 2 - 4);
          ctx.fillStyle = info[2];
          ctx.font = '900 10px sans-serif';
          ctx.fillText(info[1], x + TILE / 2, y + TILE - 7);
        } else if (ITEMS[ch]) {
          ctx.font = '24px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ITEMS[ch].ico, x + TILE / 2, y + TILE / 2);
        } else if (MONSTERS[ch]) {
          var mon = MONSTERS[ch];
          var bob = Math.sin(performance.now() * 0.005 + r + c) * 1.5;
          ctx.font = (mon.boss ? '30px' : '24px') + ' sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(mon.ico, x + TILE / 2, y + TILE / 2 - 3 + bob);

          // 实时显伤角标
          if (showDmg) {
            var res = calcBattle(mon);
            var txt = !res.canWin ? res.loss === Infinity ? '×' : String(res.loss) : String(res.loss);
            ctx.fillStyle = 'rgba(0,0,0,0.78)';
            ctx.fillRect(x + 2, y + TILE - 14, TILE - 4, 13);
            ctx.fillStyle = !res.canWin ? '#f87171' : res.loss === 0 ? '#4ade80' : '#fde047';
            ctx.font = '900 10px Consolas, monospace';
            ctx.fillText(txt, x + TILE / 2, y + TILE - 7);
          }
        }
      }
    }

    // 绘制勇者
    var hx = hero.x * TILE,
      hy = hero.y * TILE;
    ctx.save();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(hx + 3, hy + 3, TILE - 6, TILE - 6, 8);
    ctx.fill();
    ctx.stroke();
    ctx.font = '26px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🦸', hx + TILE / 2, hy + TILE / 2 + 1);
    ctx.restore();

    // 战斗/拾取浮字
    if (flashEffect) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, flashEffect.life * 1.4);
      ctx.font = '900 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 3;
      ctx.strokeText(flashEffect.txt, flashEffect.x, flashEffect.y);
      ctx.fillStyle = flashEffect.col;
      ctx.fillText(flashEffect.txt, flashEffect.x, flashEffect.y);
      ctx.restore();
    }
  }
  function syncUI() {
    document.getElementById('floorNumEl').textContent = '第 ' + (curFloor + 1) + ' 层';
    document.getElementById('floorNameEl').textContent = FLOOR_TEMPLATES[curFloor].name;
    document.getElementById('hpEl').textContent = hero.hp;
    document.getElementById('atkEl').textContent = hero.atk;
    document.getElementById('defEl').textContent = hero.def;
    document.getElementById('goldEl').textContent = hero.gold;
    document.getElementById('expEl').textContent = hero.exp;
    document.getElementById('keyYEl').textContent = hero.keyY;
    document.getElementById('keyBEl').textContent = hero.keyB;
    document.getElementById('keyREl').textContent = hero.keyR;
    undoBtn.disabled = historyStack.length === 0;
  }
  var lastTs = performance.now();
  function loop(ts) {
    var dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    if (flashEffect) {
      flashEffect.y -= 26 * dt;
      flashEffect.life -= dt;
      if (flashEffect.life <= 0) flashEffect = null;
    }
    if (walkQueue.length > 0 && !modal.classList.contains('show')) {
      walkTimer -= dt;
      if (walkTimer <= 0) {
        walkTimer = 0.085;
        var step = walkQueue.shift();
        if (!tryStep(step[0], step[1])) walkQueue = [];
      }
    }
    render();
    requestAnimationFrame(loop);
  }

  // ==================== 交互绑定 ====================
  canvas.addEventListener('pointerdown', function (e) {
    if (modal.classList.contains('show') || hero.won) return;
    var rect = getGameRect(canvas);
    var tx = Math.floor((getGamePoint(e, "clientX") - rect.left) / rect.width * N);
    var ty = Math.floor((getGamePoint(e, "clientY") - rect.top) / rect.height * N);
    if (Math.abs(tx - hero.x) + Math.abs(ty - hero.y) === 1) {
      walkQueue = [];
      tryStep(tx - hero.x, ty - hero.y);
    } else {
      walkQueue = findPath(tx, ty);
      walkTimer = 0;
    }
  });
  document.querySelectorAll('.dpad button').forEach(function (b) {
    b.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      walkQueue = [];
      var d = b.getAttribute('data-dir');
      if (d === 'up') tryStep(0, -1);else if (d === 'down') tryStep(0, 1);else if (d === 'left') tryStep(-1, 0);else if (d === 'right') tryStep(1, 0);
    });
  });
  document.getElementById('bookBtn').addEventListener('click', openMonsterBook);
  document.getElementById('flyBtn').addEventListener('click', openFlyModal);
  document.getElementById('saveBtn').addEventListener('click', openSaveModal);
  undoBtn.addEventListener('click', function () {
    if (!historyStack.length) return;
    restoreState(historyStack.pop());
    setLog('↩ 已撤回上一步。');
    autoSave();
  });
  document.getElementById('modalClose').addEventListener('click', closeModal);
  modal.addEventListener('click', function (e) {
    if (e.target === modal) closeModal();
  });
  dmgToggleBtn.addEventListener('click', function () {
    showDmg = !showDmg;
    dmgToggleBtn.textContent = showDmg ? '👁 显伤: 开' : '👁 显伤: 关';
    dmgToggleBtn.classList.toggle('on', showDmg);
    this.blur();
  });
  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? '🔊 音效' : '🔇 静音';
    soundBtn.classList.toggle('on', soundOn);
    this.blur();
  });
  document.getElementById('restartBtn').addEventListener('click', async function () {
    if (await confirm('确定要重新开始新的魔塔冒险吗？（手动存档不会被清除）')) initNewGame();
    this.blur();
  });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && modal.classList.contains('show')) {
      closeModal();
      return;
    }
    if (e.key === 'm' || e.key === 'M') {
      if (modal.classList.contains('show')) closeModal();else openMonsterBook();
      return;
    }
    if (e.key === 'f' || e.key === 'F') {
      if (modal.classList.contains('show')) closeModal();else openFlyModal();
      return;
    }
    if (e.key === 'z' || e.key === 'Z') {
      if (!modal.classList.contains('show') && historyStack.length) {
        restoreState(historyStack.pop());
        setLog('↩ 已撤回上一步。');
        autoSave();
      }
      return;
    }
    if (modal.classList.contains('show')) return;
    walkQueue = [];
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
      e.preventDefault();
      tryStep(0, -1);
    } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
      e.preventDefault();
      tryStep(0, 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      e.preventDefault();
      tryStep(-1, 0);
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      e.preventDefault();
      tryStep(1, 0);
    }
  });

  // 启动：若有自动存档则自动恢复
  var resumed = false;
  try {
    var autoRaw = localStorage.getItem(AUTO_KEY);
    if (autoRaw) {
      restoreState(autoRaw);
      setLog('📂 已自动恢复上次进度（第 ' + (curFloor + 1) + ' 层），继续你的魔塔闯关！');
      resumed = true;
    }
  } catch (e) {}
  if (!resumed) initNewGame();
  requestAnimationFrame(loop);
})();
env.installKeyboardBoundary()
}
