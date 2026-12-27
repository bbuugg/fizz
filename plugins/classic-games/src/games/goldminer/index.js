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

  var W = 900,
    H = 620;
  var SURFACE_Y = 122;
  var ORIGIN_X = 450,
    ORIGIN_Y = 104;
  var MAX_ANGLE = 76 * Math.PI / 180;
  var SWING_SPEED = 1.68; // rad/s
  var EXTEND_SPEED = 540;
  var EMPTY_RETRACT_SPEED = 680;
  var HI_KEY = 'onenav_goldminer_hi';
  var canvas = document.getElementById('gameCanvas');
  var ctx = canvas.getContext('2d');

  // 离线背景缓存（地表+土层纹理，每帧直接 blit，保证 60fps 丝滑）
  var bgCanvas = document.createElement('canvas');
  bgCanvas.width = W;
  bgCanvas.height = H;
  var bgCtx = bgCanvas.getContext('2d');

  // UI 元素
  var startOverlay = document.getElementById('startOverlay');
  var pauseOverlay = document.getElementById('pauseOverlay');
  var shopOverlay = document.getElementById('shopOverlay');
  var gameOverOverlay = document.getElementById('gameOverOverlay');
  var soundBtn = document.getElementById('soundBtn');
  var pauseBtn = document.getElementById('pauseBtn');
  var restartBtn = document.getElementById('restartBtn');
  var dropBtn = document.getElementById('dropBtn');
  var dynamiteBtn = document.getElementById('dynamiteBtn');
  var tntCountBtn = document.getElementById('tntCountBtn');
  var startHiBadge = document.getElementById('startHiBadge');

  // ==================== 音效引擎（纯 Web Audio 合成） ====================
  var soundOn = true;
  var audioCtx = null;
  function getAudio() {
    if (!soundOn) return null;
    if (!audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }
  function playTone(freq, dur, type, vol, slideTo) {
    var ac = getAudio();
    if (!ac) return;
    var now = ac.currentTime;
    var osc = ac.createOscillator();
    var gain = ac.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
    gain.gain.setValueAtTime(vol || 0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + dur);
  }
  var SFX = {
    launch: function () {
      playTone(320, 0.12, 'triangle', 0.12, 160);
    },
    grabGold: function () {
      playTone(520, 0.09, 'triangle', 0.16, 680);
    },
    grabDiamond: function () {
      playTone(880, 0.08, 'sine', 0.14, 1320);
      setTimeout(function () {
        playTone(1320, 0.12, 'sine', 0.12, 1760);
      }, 65);
    },
    grabRock: function () {
      playTone(135, 0.12, 'sawtooth', 0.14, 75);
    },
    grabBag: function () {
      playTone(420, 0.1, 'sine', 0.13, 560);
    },
    score: function (big) {
      playTone(660, 0.08, 'triangle', 0.16);
      setTimeout(function () {
        playTone(880, 0.1, 'triangle', 0.16);
      }, 70);
      if (big) setTimeout(function () {
        playTone(1174, 0.16, 'triangle', 0.16);
      }, 145);
    },
    explosion: function () {
      var ac = getAudio();
      if (!ac) return;
      var now = ac.currentTime;
      var bufSize = ac.sampleRate * 0.42;
      var buf = ac.createBuffer(1, bufSize, ac.sampleRate);
      var data = buf.getChannelData(0);
      for (var i = 0; i < bufSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / bufSize, 1.5);
      }
      var noise = ac.createBufferSource();
      noise.buffer = buf;
      var filter = ac.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(780, now);
      filter.frequency.exponentialRampToValueAtTime(90, now + 0.4);
      var gain = ac.createGain();
      gain.gain.setValueAtTime(0.32, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ac.destination);
      noise.start(now);
      playTone(110, 0.28, 'sine', 0.24, 34);
    },
    tick: function () {
      playTone(920, 0.04, 'square', 0.06);
    },
    buy: function () {
      playTone(587, 0.07, 'triangle', 0.15);
      setTimeout(function () {
        playTone(880, 0.12, 'triangle', 0.16);
      }, 75);
    },
    levelClear: function () {
      var notes = [523, 659, 784, 1046];
      notes.forEach(function (f, idx) {
        setTimeout(function () {
          playTone(f, 0.16, 'triangle', 0.16);
        }, idx * 95);
      });
    },
    gameOver: function () {
      var notes = [392, 349, 311, 261];
      notes.forEach(function (f, idx) {
        setTimeout(function () {
          playTone(f, 0.22, 'sawtooth', 0.11);
        }, idx * 140);
      });
    },
    reelTick: function () {
      playTone(210, 0.025, 'square', 0.035);
    }
  };

  // ==================== 绘制静态矿井背景 ====================
  function buildBackground() {
    // 西部天空
    var sky = bgCtx.createLinearGradient(0, 0, 0, SURFACE_Y);
    sky.addColorStop(0, '#f59e0b');
    sky.addColorStop(0.55, '#fcd34d');
    sky.addColorStop(1, '#fde68a');
    bgCtx.fillStyle = sky;
    bgCtx.fillRect(0, 0, W, SURFACE_Y);

    // 远山剪影
    bgCtx.fillStyle = '#d97706';
    bgCtx.beginPath();
    bgCtx.moveTo(0, SURFACE_Y);
    bgCtx.lineTo(0, 88);
    bgCtx.lineTo(95, 58);
    bgCtx.lineTo(175, 86);
    bgCtx.lineTo(270, 52);
    bgCtx.lineTo(350, 92);
    bgCtx.lineTo(540, 90);
    bgCtx.lineTo(640, 48);
    bgCtx.lineTo(740, 82);
    bgCtx.lineTo(835, 56);
    bgCtx.lineTo(W, 84);
    bgCtx.lineTo(W, SURFACE_Y);
    bgCtx.closePath();
    bgCtx.fill();

    // 矿井木架装饰
    bgCtx.fillStyle = '#6b3e1b';
    bgCtx.fillRect(365, 54, 10, 68);
    bgCtx.fillRect(525, 54, 10, 68);
    bgCtx.fillRect(352, 48, 196, 10);
    // 地面木板平台
    bgCtx.fillStyle = '#7c4a21';
    bgCtx.fillRect(0, SURFACE_Y - 10, W, 14);
    bgCtx.fillStyle = '#4a2810';
    bgCtx.fillRect(0, SURFACE_Y + 2, W, 4);

    // 地下分层土壤
    var earth = bgCtx.createLinearGradient(0, SURFACE_Y + 4, 0, H);
    earth.addColorStop(0, '#a16228');
    earth.addColorStop(0.28, '#854d1e');
    earth.addColorStop(0.68, '#663815');
    earth.addColorStop(1, '#47240c');
    bgCtx.fillStyle = earth;
    bgCtx.fillRect(0, SURFACE_Y + 4, W, H - SURFACE_Y - 4);

    // 土壤波浪分层与碎石纹理
    bgCtx.fillStyle = 'rgba(0,0,0,0.12)';
    for (var layer = 0; layer < 4; layer++) {
      var ly = SURFACE_Y + 95 + layer * 115;
      bgCtx.beginPath();
      bgCtx.moveTo(0, ly);
      for (var x = 0; x <= W; x += 60) {
        bgCtx.lineTo(x, ly + Math.sin(x * 0.015 + layer * 1.7) * 14);
      }
      bgCtx.lineTo(W, ly + 40);
      bgCtx.lineTo(0, ly + 40);
      bgCtx.closePath();
      bgCtx.fill();
    }
    // 固定随机种子绘制小砾石点缀
    var seed = 4399;
    function rand() {
      seed = seed * 16807 % 2147483647;
      return (seed - 1) / 2147483646;
    }
    for (var i = 0; i < 160; i++) {
      var px = rand() * W;
      var py = SURFACE_Y + 18 + rand() * (H - SURFACE_Y - 26);
      var pr = 1.5 + rand() * 4.5;
      bgCtx.fillStyle = rand() > 0.5 ? 'rgba(255,220,170,0.08)' : 'rgba(30,14,4,0.18)';
      bgCtx.beginPath();
      bgCtx.ellipse(px, py, pr * 1.3, pr, rand() * Math.PI, 0, Math.PI * 2);
      bgCtx.fill();
    }
  }
  buildBackground();

  // ==================== 游戏状态 ====================
  var state = 'start'; // start | playing | paused | levelClear | shop | gameover
  var score = 0;
  var highScore = 0;
  try {
    highScore = parseInt(localStorage.getItem(HI_KEY) || '0', 10) || 0;
  } catch (e) {}
  startHiBadge.textContent = '历史最高：$' + highScore;
  var level = 1;
  var targetScore = 650;
  var timeLeft = 60;
  var lastWholeSec = 60;

  // 道具/增益状态
  var dynamites = 0;
  var buffs = {
    strength: false,
    // 大力药水（下关有效）
    clover: false,
    // 四叶草（下关有效）
    rockBook: false,
    // 石头收藏书（下关有效）
    diamondPol: false // 优质钻石水（下关有效）
  };
  var tempStrength = false; // 钱袋开出的本关临时大力

  // 抓钩状态
  var hook = {
    angle: 0,
    dir: 1,
    len: 46,
    state: 'swing',
    // swing | extend | retract
    grabbed: null,
    winchRot: 0
  };

  // 扔炸药飞行动画
  var flyingTnt = null; // { progress: 0..1 }

  // 场上物体、特效与浮字
  var items = [];
  var particles = [];
  var popups = [];
  var explosions = [];
  var shakeTimer = 0;
  var shakeMag = 0;
  var levelBanner = null; // { text, sub, timer, color }
  var minerAnim = {
    mood: 'idle',
    timer: 0,
    crank: 0
  };
  var reelTickTimer = 0;
  var nextId = 1;

  // ==================== 关卡目标与物品生成 ====================
  function getLevelTarget(lv) {
    // 经典 4399 递增目标曲线
    var presets = [0, 650, 1195, 2010, 3095, 4450, 6075, 7970, 10135, 12570, 15275];
    if (lv < presets.length) return presets[lv];
    return 15275 + (lv - 10) * 2950 + (lv - 10) * (lv - 10) * 180;
  }
  function makeItem(type, x, y) {
    var it = {
      id: nextId++,
      type: type,
      x: x,
      y: y,
      vx: 0,
      dir: 1,
      rot: (Math.random() - 0.5) * 0.6,
      phase: Math.random() * Math.PI * 2,
      removed: false
    };
    switch (type) {
      case 'gold_big':
        it.r = 35;
        it.weight = 5.2;
        it.value = 500;
        break;
      case 'gold_med':
        it.r = 23;
        it.weight = 2.9;
        it.value = 250;
        break;
      case 'gold_small':
        it.r = 15;
        it.weight = 1.5;
        it.value = 100;
        break;
      case 'gold_tiny':
        it.r = 10;
        it.weight = 1.1;
        it.value = 50;
        break;
      case 'diamond':
        it.r = 12;
        it.weight = 1.05;
        it.value = 600;
        break;
      case 'rock_big':
        it.r = 29;
        it.weight = 5.6;
        it.value = 20;
        break;
      case 'rock_small':
        it.r = 18;
        it.weight = 3.3;
        it.value = 11;
        break;
      case 'tnt':
        it.r = 21;
        it.weight = 1.0;
        it.value = 1;
        it.rot = 0;
        break;
      case 'bag':
        it.r = 18;
        it.weight = 1.4 + Math.random() * 2.2;
        it.value = 0;
        it.rot = 0;
        break;
      case 'pig':
        it.r = 17;
        it.weight = 1.25;
        it.value = 2;
        it.vx = 68;
        it.dir = Math.random() > 0.5 ? 1 : -1;
        it.minX = Math.max(55, x - 130);
        it.maxX = Math.min(W - 55, x + 130);
        it.rot = 0;
        break;
      case 'pig_diamond':
        it.r = 18;
        it.weight = 1.3;
        it.value = 602;
        it.vx = 84;
        it.dir = Math.random() > 0.5 ? 1 : -1;
        it.minX = Math.max(55, x - 150);
        it.maxX = Math.min(W - 55, x + 150);
        it.rot = 0;
        break;
    }
    // 预生成不规则多边形顶点，避免每帧抖动
    if (type.indexOf('gold') === 0 || type.indexOf('rock') === 0) {
      var pts = [];
      var sides = type.indexOf('gold') === 0 ? 8 : 7;
      for (var i = 0; i < sides; i++) {
        var a = i / sides * Math.PI * 2;
        var rr = it.r * (0.82 + Math.random() * 0.24);
        pts.push({
          x: Math.cos(a) * rr,
          y: Math.sin(a) * rr
        });
      }
      it.pts = pts;
    }
    return it;
  }
  function canPlace(x, y, r, list) {
    if (x - r < 34 || x + r > W - 34 || y - r < SURFACE_Y + 46 || y + r > H - 24) return false;
    for (var i = 0; i < list.length; i++) {
      var o = list[i];
      var dx = x - o.x,
        dy = y - o.y;
      var minDist = r + o.r + 12;
      if (dx * dx + dy * dy < minDist * minDist) return false;
    }
    return true;
  }
  function spawnRandomItems(spec, list) {
    for (var k = 0; k < spec.length; k++) {
      var type = spec[k][0],
        count = spec[k][1],
        minY = spec[k][2] || SURFACE_Y + 60,
        maxY = spec[k][3] || H - 35;
      for (var c = 0; c < count; c++) {
        var sample = makeItem(type, 0, 0);
        for (var tries = 0; tries < 80; tries++) {
          var rx = 48 + Math.random() * (W - 96);
          var ry = minY + Math.random() * (maxY - minY);
          if (canPlace(rx, ry, sample.r, list)) {
            sample.x = rx;
            sample.y = ry;
            if (type === 'pig' || type === 'pig_diamond') {
              sample.minX = Math.max(55, rx - 140);
              sample.maxX = Math.min(W - 55, rx + 140);
            }
            list.push(sample);
            break;
          }
        }
      }
    }
  }
  function generateLevel(lv) {
    var list = [];
    if (lv === 1) {
      // 经典第 1 关：易上手，两块大金块+若干中小金块+石块+1个神秘钱袋
      list.push(makeItem('gold_big', 175, 455));
      list.push(makeItem('gold_big', 720, 445));
      list.push(makeItem('gold_med', 450, 390));
      list.push(makeItem('gold_med', 295, 295));
      list.push(makeItem('gold_med', 610, 315));
      list.push(makeItem('gold_small', 145, 250));
      list.push(makeItem('gold_small', 765, 260));
      list.push(makeItem('gold_small', 485, 255));
      list.push(makeItem('gold_tiny', 355, 215));
      list.push(makeItem('gold_tiny', 555, 220));
      list.push(makeItem('rock_big', 355, 485));
      list.push(makeItem('rock_small', 565, 470));
      list.push(makeItem('rock_small', 235, 360));
      list.push(makeItem('bag', 665, 515));
    } else if (lv === 2) {
      // 第 2 关：更多金块与石块遮挡，两个钱袋
      list.push(makeItem('gold_big', 165, 490));
      list.push(makeItem('gold_big', 450, 515));
      list.push(makeItem('gold_big', 745, 470));
      list.push(makeItem('rock_big', 450, 365));
      list.push(makeItem('rock_big', 235, 355));
      list.push(makeItem('rock_small', 655, 350));
      list.push(makeItem('gold_med', 310, 275));
      list.push(makeItem('gold_med', 590, 265));
      list.push(makeItem('gold_small', 150, 270));
      list.push(makeItem('gold_small', 760, 285));
      list.push(makeItem('bag', 340, 450));
      list.push(makeItem('bag', 585, 455));
      list.push(makeItem('gold_tiny', 465, 235));
    } else if (lv === 3) {
      // 第 3 关：首次出现钻石与奔跑的小猪 + 炸药桶
      list.push(makeItem('diamond', 145, 510));
      list.push(makeItem('diamond', 760, 495));
      list.push(makeItem('gold_big', 450, 510));
      list.push(makeItem('tnt', 360, 430));
      list.push(makeItem('rock_big', 310, 445));
      list.push(makeItem('rock_big', 410, 420));
      list.push(makeItem('gold_med', 200, 315));
      list.push(makeItem('gold_med', 690, 325));
      list.push(makeItem('pig', 450, 275));
      list.push(makeItem('pig_diamond', 450, 365));
      list.push(makeItem('bag', 610, 480));
      list.push(makeItem('rock_small', 555, 415));
      list.push(makeItem('gold_small', 295, 225));
      list.push(makeItem('gold_small', 610, 225));
    } else if (lv === 4) {
      // 第 4 关：TNT 爆破主题 + 钻石矿脉
      list.push(makeItem('tnt', 230, 360));
      list.push(makeItem('tnt', 670, 360));
      list.push(makeItem('tnt', 450, 445));
      list.push(makeItem('diamond', 120, 480));
      list.push(makeItem('diamond', 780, 480));
      list.push(makeItem('diamond', 450, 545));
      list.push(makeItem('gold_big', 320, 505));
      list.push(makeItem('gold_big', 580, 505));
      list.push(makeItem('rock_big', 230, 430));
      list.push(makeItem('rock_big', 670, 430));
      list.push(makeItem('rock_small', 375, 365));
      list.push(makeItem('rock_small', 525, 365));
      list.push(makeItem('pig_diamond', 450, 260));
      list.push(makeItem('bag', 155, 275));
      list.push(makeItem('bag', 745, 275));
    } else {
      // 第 5 关及以上：丰富随机矿脉（保证总价值远高于目标，充满策略性）
      var bigGold = Math.min(4, 2 + Math.floor(lv / 3));
      var diamonds = Math.min(5, 2 + Math.floor(lv / 2));
      var tnts = Math.min(4, 1 + Math.floor(lv / 2));
      var dpigs = Math.min(3, 1 + Math.floor((lv - 2) / 3));
      var pigs = 1 + lv % 2;
      var bags = 2;
      var bigRocks = Math.min(5, 2 + Math.floor(lv / 3));
      var smallRocks = 3;
      spawnRandomItems([['gold_big', bigGold, SURFACE_Y + 260, H - 45], ['diamond', diamonds, SURFACE_Y + 220, H - 35], ['tnt', tnts, SURFACE_Y + 130, H - 100], ['pig_diamond', dpigs, SURFACE_Y + 95, SURFACE_Y + 280], ['pig', pigs, SURFACE_Y + 85, SURFACE_Y + 240], ['bag', bags, SURFACE_Y + 160, H - 50], ['gold_med', 3, SURFACE_Y + 110, H - 120], ['rock_big', bigRocks, SURFACE_Y + 140, H - 70], ['rock_small', smallRocks, SURFACE_Y + 100, H - 120], ['gold_small', 3, SURFACE_Y + 75, SURFACE_Y + 260]], list);
    }
    return list;
  }

  // ==================== 关间商店系统 ====================
  var SHOP_CATALOG = [{
    id: 'dynamite',
    name: '炸药',
    ico: '🧨',
    desc: '拉重物时按 ↑ 立即炸毁，可跨关保留',
    minPrice: 120,
    maxPrice: 320,
    say: '炸药可是好东西！不小心勾到沉重的大石头时，按 ↑ 一秒炸碎！',
    buySay: '成交！关键时刻按 ↑ 或点右下角按钮就能扔出炸药！',
    multi: true
  }, {
    id: 'strength',
    name: '大力药水',
    ico: '🧪',
    desc: '下一关拉取金块与重物速度大幅提升',
    minPrice: 160,
    maxPrice: 380,
    say: '喝了这瓶秘制大力药水，下一关拉大金块就像拉羽毛一样轻快！',
    buySay: '咕噜咕噜！下一关你的臂力将暴增，尽情抓大金块吧！'
  }, {
    id: 'clover',
    name: '幸运四叶草',
    ico: '🍀',
    desc: '下一关大幅提高神秘钱袋开出大奖概率',
    minPrice: 100,
    maxPrice: 280,
    say: '带着幸运四叶草，下一关抓神秘钱袋更容易开出巨额金币和道具！',
    buySay: '好运加持！下一关记得多抓几个问号钱袋试试手气！'
  }, {
    id: 'rockBook',
    name: '石头收藏书',
    ico: '📖',
    desc: '下一关所有石块的卖出价值变为 3 倍',
    minPrice: 90,
    maxPrice: 220,
    say: '石头收藏家高价收石头，买了这本书下一关石块也能卖 3 倍价！',
    buySay: '好眼光！下一关就算抓到石头也不算太亏啦！'
  }, {
    id: 'diamondPol',
    name: '优质钻石水',
    ico: '💎',
    desc: '下一关所有钻石价值飙升至 $900',
    minPrice: 200,
    maxPrice: 440,
    say: '擦亮钻石的神水！下一关每颗钻石都能卖出 $900 的天价！',
    buySay: '亮晶晶！下一关看到钻石和钻石猪千万别放过！'
  }];
  var currentShopItems = [];
  function openShop() {
    state = 'shop';
    // 重置单关增益（炸药跨关保留）
    buffs.strength = false;
    buffs.clover = false;
    buffs.rockBook = false;
    buffs.diamondPol = false;
    tempStrength = false;
    var nextTarget = getLevelTarget(level + 1);
    currentShopItems = SHOP_CATALOG.map(function (item) {
      // 价格随关卡略微浮动，经典 4399 风格
      var base = item.minPrice + Math.floor(Math.random() * (item.maxPrice - item.minPrice));
      var scale = 1 + Math.min(0.6, (level - 1) * 0.08);
      var price = Math.round(base * scale / 5) * 5;
      return {
        id: item.id,
        name: item.name,
        ico: item.ico,
        desc: item.desc,
        say: item.say,
        buySay: item.buySay,
        multi: !!item.multi,
        price: price,
        sold: false
      };
    });
    document.getElementById('shopNextGoal').textContent = '第 ' + (level + 1) + ' 关目标：$' + nextTarget;
    document.getElementById('shopkeeperSay').textContent = '干得漂亮！第 ' + level + ' 关顺利通过！挑几件装备备战第 ' + (level + 1) + ' 关吧~';
    renderShop();
    shopOverlay.classList.add('show');
    updateTouchButtons();
  }
  function renderShop() {
    document.getElementById('shopMoney').textContent = '金钱：$' + score;
    var owned = ['炸药 ×' + dynamites];
    if (buffs.strength) owned.push('💪 大力药水');
    if (buffs.clover) owned.push('🍀 四叶草');
    if (buffs.rockBook) owned.push('📖 石头书');
    if (buffs.diamondPol) owned.push('💎 钻石水');
    document.getElementById('shopOwnedText').textContent = '已装备：' + owned.join('  ·  ');
    var grid = document.getElementById('shopGrid');
    grid.innerHTML = '';
    currentShopItems.forEach(function (it) {
      var card = document.createElement('div');
      var cantAfford = !it.sold && score < it.price;
      card.className = 'shop-card' + (it.sold ? ' sold' : '') + (cantAfford ? ' cant-afford' : '');
      card.innerHTML = '<div class="shop-ico">' + it.ico + '</div>' + '<div class="shop-name">' + it.name + '</div>' + '<div class="shop-desc">' + it.desc + '</div>' + '<div class="shop-price">' + (it.sold ? '已售罄' : '$' + it.price) + '</div>';
      card.addEventListener('mouseenter', function () {
        if (!it.sold) document.getElementById('shopkeeperSay').textContent = it.say;
      });
      card.addEventListener('click', function () {
        if (it.sold) return;
        if (score < it.price) {
          document.getElementById('shopkeeperSay').textContent = '哎呀，你的钱不够买「' + it.name + '」啦，留着下关再赚吧！';
          return;
        }
        score -= it.price;
        SFX.buy();
        if (it.id === 'dynamite') {
          dynamites++;
          if (dynamites >= 5) it.sold = true; // 单次最多备 5 根防止点错
        } else {
          buffs[it.id] = true;
          it.sold = true;
        }
        document.getElementById('shopkeeperSay').textContent = it.buySay;
        renderShop();
      });
      grid.appendChild(card);
    });
  }

  // ==================== 游戏流程控制 ====================
  function saveHighScore() {
    if (score > highScore) {
      highScore = score;
      try {
        localStorage.setItem(HI_KEY, String(highScore));
      } catch (e) {}
      startHiBadge.textContent = '历史最高：$' + highScore;
    }
  }
  function startNewGame() {
    score = 0;
    level = 1;
    dynamites = 0;
    buffs = {
      strength: false,
      clover: false,
      rockBook: false,
      diamondPol: false
    };
    tempStrength = false;
    startOverlay.classList.remove('show');
    pauseOverlay.classList.remove('show');
    shopOverlay.classList.remove('show');
    gameOverOverlay.classList.remove('show');
    startLevel(1);
  }
  function startLevel(lv) {
    level = lv;
    targetScore = getLevelTarget(lv);
    timeLeft = 60;
    lastWholeSec = 60;
    tempStrength = false;
    items = generateLevel(lv);
    particles = [];
    popups = [];
    explosions = [];
    flyingTnt = null;
    hook = {
      angle: -0.25,
      dir: 1,
      len: 46,
      state: 'swing',
      grabbed: null,
      winchRot: 0
    };
    minerAnim = {
      mood: 'idle',
      timer: 0,
      crank: 0
    };
    state = 'playing';
    levelBanner = {
      text: '第 ' + lv + ' 关',
      sub: '目标金额：$' + targetScore,
      timer: 1.9,
      color: '#fde047'
    };
    shopOverlay.classList.remove('show');
    updateTouchButtons();
  }
  function finishLevel() {
    saveHighScore();
    if (score >= targetScore) {
      state = 'levelClear';
      SFX.levelClear();
      levelBanner = {
        text: '🎉 过关成功！',
        sub: '即将进入矿工商店...',
        timer: 1.7,
        color: '#4ade80'
      };
      setTimeout(function () {
        if (state === 'levelClear') openShop();
      }, 1650);
    } else {
      state = 'gameover';
      SFX.gameOver();
      document.getElementById('overTitle').textContent = '⏰ 未达成目标';
      document.getElementById('overDesc').textContent = '第 ' + level + ' 关目标 $' + targetScore + '，还差 $' + (targetScore - score) + '！';
      document.getElementById('overScore').textContent = '最终金钱：$' + score;
      document.getElementById('overLevel').textContent = '到达：第 ' + level + ' 关';
      document.getElementById('overBest').textContent = '历史最高：$' + highScore;
      gameOverOverlay.classList.add('show');
      updateTouchButtons();
    }
  }
  function launchHook() {
    if (state !== 'playing') return;
    if (hook.state !== 'swing') return;
    hook.state = 'extend';
    SFX.launch();
  }
  function useDynamite() {
    if (state !== 'playing') return;
    if (dynamites <= 0 || hook.state !== 'retract' || !hook.grabbed || flyingTnt) return;
    dynamites--;
    flyingTnt = {
      progress: 0
    };
    playTone(460, 0.14, 'sawtooth', 0.08, 280);
    updateTouchButtons();
  }
  function updateTouchButtons() {
    tntCountBtn.textContent = dynamites;
    var canTnt = state === 'playing' && dynamites > 0 && hook.state === 'retract' && !!hook.grabbed && !flyingTnt;
    dynamiteBtn.disabled = !canTnt;
    dropBtn.disabled = state !== 'playing' || hook.state !== 'swing';
  }

  // ==================== 爆炸与粒子特效 ====================
  function spawnParticles(x, y, color, count, speed) {
    for (var i = 0; i < count; i++) {
      var a = Math.random() * Math.PI * 2;
      var sp = (0.3 + Math.random() * 0.7) * (speed || 160);
      particles.push({
        x: x,
        y: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 30,
        r: 2.5 + Math.random() * 4.5,
        color: color,
        life: 0.45 + Math.random() * 0.35,
        maxLife: 0.8
      });
    }
  }
  function addPopup(x, y, text, color, big) {
    popups.push({
      x: x,
      y: y,
      text: text,
      color: color || '#fde047',
      life: 1.35,
      maxLife: 1.35,
      big: !!big
    });
  }
  function triggerTNTExplosion(tntItem) {
    if (tntItem.removed) return;
    tntItem.removed = true;
    SFX.explosion();
    shakeTimer = 0.42;
    shakeMag = 11;
    explosions.push({
      x: tntItem.x,
      y: tntItem.y,
      r: 16,
      maxR: 132,
      life: 0.48,
      maxLife: 0.48
    });
    spawnParticles(tntItem.x, tntItem.y, '#fb923c', 26, 260);
    spawnParticles(tntItem.x, tntItem.y, '#fde047', 18, 210);
    spawnParticles(tntItem.x, tntItem.y, '#57534e', 14, 150);
    addPopup(tntItem.x, tntItem.y - 16, 'BOOM!', '#fb923c', true);

    // 摧毁半径 128px 内的所有物体，并引爆连锁 TNT
    var blastR = 128;
    var chainList = [];
    for (var i = 0; i < items.length; i++) {
      var o = items[i];
      if (o.removed || o === tntItem) continue;
      var dx = o.x - tntItem.x,
        dy = o.y - tntItem.y;
      if (Math.hypot(dx, dy) <= blastR + o.r * 0.5) {
        if (o.type === 'tnt') {
          chainList.push(o);
        } else {
          o.removed = true;
          spawnParticles(o.x, o.y, o.type.indexOf('gold') === 0 ? '#facc15' : '#9ca3af', 10, 140);
        }
      }
    }
    for (var c = 0; c < chainList.length; c++) {
      triggerTNTExplosion(chainList[c]);
    }
  }
  function collectGrabbedItem(it) {
    var gained = 0;
    var label = '';
    var color = '#86efac';
    var bigCelebrate = false;
    if (it.type === 'bag') {
      var roll = Math.random();
      var lucky = buffs.clover;
      if (roll < (lucky ? 0.16 : 0.14)) {
        dynamites++;
        label = '获得 炸药 +1 🧨';
        color = '#fca5a5';
        SFX.score(false);
      } else if (roll < (lucky ? 0.34 : 0.28)) {
        tempStrength = true;
        label = '获得 临时大力水 💪';
        color = '#67e8f9';
        SFX.score(true);
        bigCelebrate = true;
      } else {
        gained = lucky ? 420 + Math.floor(Math.random() * 11) * 45 : 80 + Math.floor(Math.random() * 12) * 50;
        label = '+$' + gained + (lucky ? ' 🍀' : '');
        SFX.score(gained >= 400);
        bigCelebrate = gained >= 400;
      }
    } else if (it.type === 'rock_big' || it.type === 'rock_small') {
      gained = buffs.rockBook ? it.value * 3 : it.value;
      label = '+$' + gained + (buffs.rockBook ? ' 📖' : '');
      color = '#e5e7eb';
      SFX.score(false);
    } else if (it.type === 'diamond') {
      gained = buffs.diamondPol ? 900 : 600;
      label = '+$' + gained + ' 💎';
      color = '#67e8f9';
      SFX.score(true);
      bigCelebrate = true;
    } else if (it.type === 'pig_diamond') {
      gained = buffs.diamondPol ? 902 : 602;
      label = '+$' + gained + ' 💎🐷';
      color = '#67e8f9';
      SFX.score(true);
      bigCelebrate = true;
    } else {
      gained = it.value;
      label = '+$' + gained;
      if (gained >= 500) {
        color = '#fde047';
        bigCelebrate = true;
      }
      SFX.score(gained >= 250);
    }
    score += gained;
    saveHighScore();
    addPopup(ORIGIN_X, ORIGIN_Y - 12, label, color, bigCelebrate);
    spawnParticles(ORIGIN_X, ORIGIN_Y, color, bigCelebrate ? 18 : 9, 130);
    minerAnim.mood = bigCelebrate ? 'happy' : 'idle';
    minerAnim.timer = bigCelebrate ? 0.9 : 0;

    // 检查是否场上所有高价值物品已清空且已达标 -> 提前欢呼过关
    var remainingValuable = items.some(function (o) {
      return !o.removed && o.type !== 'rock_big' && o.type !== 'rock_small' && o.type !== 'tnt' && o.type !== 'pig';
    });
    if (!remainingValuable && score >= targetScore && timeLeft > 1.5) {
      timeLeft = 0.2;
    }
  }

  // ==================== 主更新循环 ====================
  function update(dt) {
    if (shakeTimer > 0) shakeTimer = Math.max(0, shakeTimer - dt);
    if (levelBanner) {
      levelBanner.timer -= dt;
      if (levelBanner.timer <= 0) levelBanner = null;
    }
    if (minerAnim.timer > 0) {
      minerAnim.timer -= dt;
      if (minerAnim.timer <= 0) minerAnim.mood = 'idle';
    }

    // 粒子、浮字、爆炸波始终更新
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 320 * dt;
      p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
    }
    for (var j = popups.length - 1; j >= 0; j--) {
      var pop = popups[j];
      pop.y -= 48 * dt;
      pop.life -= dt;
      if (pop.life <= 0) popups.splice(j, 1);
    }
    for (var e = explosions.length - 1; e >= 0; e--) {
      var ex = explosions[e];
      ex.life -= dt;
      ex.r = ex.maxR * (1 - ex.life / ex.maxLife);
      if (ex.life <= 0) explosions.splice(e, 1);
    }
    if (state !== 'playing') return;

    // 倒计时
    timeLeft -= dt;
    var sec = Math.ceil(timeLeft);
    if (sec < lastWholeSec && sec <= 10 && sec > 0) {
      SFX.tick();
    }
    lastWholeSec = sec;
    if (timeLeft <= 0) {
      timeLeft = 0;
      finishLevel();
      return;
    }

    // 跑动的小猪更新
    for (var k = 0; k < items.length; k++) {
      var it = items[k];
      if (it.removed || it === hook.grabbed) continue;
      if (it.type === 'pig' || it.type === 'pig_diamond') {
        it.x += it.vx * it.dir * dt;
        it.phase += dt * 11;
        if (it.x <= it.minX) {
          it.x = it.minX;
          it.dir = 1;
        }
        if (it.x >= it.maxX) {
          it.x = it.maxX;
          it.dir = -1;
        }
      }
    }

    // 扔炸药动画更新
    if (flyingTnt) {
      flyingTnt.progress += dt * 5.2;
      if (flyingTnt.progress >= 1) {
        var tipX = ORIGIN_X + Math.sin(hook.angle) * hook.len;
        var tipY = ORIGIN_Y + Math.cos(hook.angle) * hook.len;
        SFX.explosion();
        shakeTimer = 0.25;
        shakeMag = 7;
        explosions.push({
          x: tipX,
          y: tipY,
          r: 10,
          maxR: 62,
          life: 0.34,
          maxLife: 0.34
        });
        spawnParticles(tipX, tipY, '#fb923c', 18, 200);
        spawnParticles(tipX, tipY, '#9ca3af', 14, 150);
        if (hook.grabbed) {
          hook.grabbed.removed = true;
          hook.grabbed = null;
        }
        flyingTnt = null;
        updateTouchButtons();
      }
    }

    // 抓钩物理状态机
    if (hook.state === 'swing') {
      hook.angle += hook.dir * SWING_SPEED * dt;
      if (hook.angle > MAX_ANGLE) {
        hook.angle = MAX_ANGLE;
        hook.dir = -1;
      }
      if (hook.angle < -MAX_ANGLE) {
        hook.angle = -MAX_ANGLE;
        hook.dir = 1;
      }
    } else if (hook.state === 'extend') {
      hook.len += EXTEND_SPEED * dt;
      hook.winchRot += dt * 9;
      var hx = ORIGIN_X + Math.sin(hook.angle) * hook.len;
      var hy = ORIGIN_Y + Math.cos(hook.angle) * hook.len;

      // 边界检测
      if (hx < 16 || hx > W - 16 || hy > H - 16) {
        hook.state = 'retract';
        updateTouchButtons();
      } else {
        // 物品碰撞检测
        for (var m = 0; m < items.length; m++) {
          var target = items[m];
          if (target.removed) continue;
          var dist = Math.hypot(hx - target.x, hy - target.y);
          if (dist <= target.r + 11) {
            if (target.type === 'tnt') {
              triggerTNTExplosion(target);
              hook.grabbed = null;
              hook.state = 'retract';
            } else {
              hook.grabbed = target;
              hook.state = 'retract';
              if (target.type === 'diamond' || target.type === 'pig_diamond') SFX.grabDiamond();else if (target.type.indexOf('gold') === 0) SFX.grabGold();else if (target.type.indexOf('rock') === 0) SFX.grabRock();else SFX.grabBag();
            }
            updateTouchButtons();
            break;
          }
        }
      }
    } else if (hook.state === 'retract') {
      var spd = EMPTY_RETRACT_SPEED;
      if (hook.grabbed) {
        var w = hook.grabbed.weight;
        var boost = buffs.strength || tempStrength ? 2.15 : 1.0;
        spd = Math.max(72, 460 / w * boost);
        minerAnim.crank += dt * (spd * 0.045);
        minerAnim.mood = w >= 4 && !buffs.strength && !tempStrength ? 'strain' : 'pull';
        reelTickTimer -= dt;
        if (reelTickTimer <= 0) {
          SFX.reelTick();
          reelTickTimer = Math.max(0.08, 0.28 - spd / 1800);
        }
      } else {
        minerAnim.crank += dt * 16;
      }
      hook.len -= spd * dt;
      hook.winchRot -= dt * (spd * 0.025);
      if (hook.grabbed) {
        hook.grabbed.x = ORIGIN_X + Math.sin(hook.angle) * (hook.len + hook.grabbed.r * 0.55);
        hook.grabbed.y = ORIGIN_Y + Math.cos(hook.angle) * (hook.len + hook.grabbed.r * 0.55);
      }
      if (hook.len <= 46) {
        hook.len = 46;
        hook.state = 'swing';
        if (hook.grabbed) {
          var collected = hook.grabbed;
          collected.removed = true;
          hook.grabbed = null;
          collectGrabbedItem(collected);
        }
        if (minerAnim.mood === 'pull' || minerAnim.mood === 'strain') minerAnim.mood = 'idle';
        updateTouchButtons();
      }
    }
  }

  // ==================== 渲染绘制 ====================
  function drawMiner() {
    var cx = ORIGIN_X,
      cy = 78;
    ctx.save();

    // 矿车底座
    ctx.fillStyle = '#475569';
    ctx.fillRect(cx - 38, cy + 16, 76, 18);
    ctx.fillStyle = '#334155';
    ctx.fillRect(cx - 42, cy + 12, 84, 7);
    // 车轮
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(cx - 24, cy + 34, 8, 0, Math.PI * 2);
    ctx.arc(cx + 24, cy + 34, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.arc(cx - 24, cy + 34, 3, 0, Math.PI * 2);
    ctx.arc(cx + 24, cy + 34, 3, 0, Math.PI * 2);
    ctx.fill();

    // 老矿工身体（红衬衫 + 蓝背带裤）
    var bounce = minerAnim.mood === 'strain' ? Math.sin(performance.now() * 0.03) * 1.8 : 0;
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.roundRect(cx - 18, cy - 8 + bounce, 36, 26, 6);
    ctx.fill();
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(cx - 14, cy + 4 + bounce, 28, 14);
    ctx.fillRect(cx - 12, cy - 6 + bounce, 5, 12);
    ctx.fillRect(cx + 7, cy - 6 + bounce, 5, 12);

    // 头部与白胡子
    ctx.fillStyle = '#fed7aa';
    ctx.beginPath();
    ctx.arc(cx, cy - 18 + bounce, 14, 0, Math.PI * 2);
    ctx.fill();
    // 蓬松白胡子
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(cx - 6, cy - 10 + bounce, 7, 0, Math.PI * 2);
    ctx.arc(cx + 6, cy - 10 + bounce, 7, 0, Math.PI * 2);
    ctx.arc(cx, cy - 7 + bounce, 8, 0, Math.PI * 2);
    ctx.fill();
    // 眼睛
    ctx.fillStyle = '#1e293b';
    if (minerAnim.mood === 'strain') {
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#1e293b';
      ctx.beginPath();
      ctx.moveTo(cx - 7, cy - 21 + bounce);
      ctx.lineTo(cx - 3, cy - 19 + bounce);
      ctx.lineTo(cx - 7, cy - 17 + bounce);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx + 7, cy - 21 + bounce);
      ctx.lineTo(cx + 3, cy - 19 + bounce);
      ctx.lineTo(cx + 7, cy - 17 + bounce);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(cx - 5, cy - 20 + bounce, 2, 0, Math.PI * 2);
      ctx.arc(cx + 5, cy - 20 + bounce, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    // 矿工帽
    ctx.fillStyle = '#eab308';
    ctx.beginPath();
    ctx.arc(cx, cy - 26 + bounce, 14, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = '#ca8a04';
    ctx.fillRect(cx - 18, cy - 27 + bounce, 36, 4);
    // 帽灯
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.arc(cx, cy - 31 + bounce, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // 摇杆手臂
    var crankX = cx + 22 + Math.cos(minerAnim.crank) * 7;
    var crankY = cy + 6 + Math.sin(minerAnim.crank) * 7;
    ctx.strokeStyle = '#b91c1c';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx + 12, cy + 2 + bounce);
    ctx.lineTo(crankX, crankY);
    ctx.stroke();

    // 绞盘滚轮
    ctx.save();
    ctx.translate(ORIGIN_X, ORIGIN_Y);
    ctx.rotate(hook.winchRot);
    ctx.fillStyle = '#64748b';
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-8, 0);
    ctx.lineTo(8, 0);
    ctx.moveTo(0, -8);
    ctx.lineTo(0, 8);
    ctx.stroke();
    ctx.restore();

    // 矿工身旁的炸药堆显示
    if (dynamites > 0) {
      var dx = cx + 52,
        dy = cy + 16;
      for (var d = 0; d < Math.min(dynamites, 5); d++) {
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(dx + d * 9, dy, 6, 18);
        ctx.fillStyle = '#fde047';
        ctx.fillRect(dx + d * 9, dy + 6, 6, 3);
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(dx + d * 9 + 3, dy);
        ctx.lineTo(dx + d * 9 + 5, dy - 5);
        ctx.stroke();
      }
    }

    // 大力药水激活光环
    if (buffs.strength || tempStrength) {
      ctx.fillStyle = '#22d3ee';
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('💪 大力生效中', cx - 72, cy + 22);
    }
    ctx.restore();
  }
  function drawItem(it) {
    ctx.save();
    ctx.translate(it.x, it.y);
    ctx.rotate(it.rot);
    if (it.type.indexOf('gold') === 0) {
      var g = ctx.createRadialGradient(-it.r * 0.3, -it.r * 0.3, it.r * 0.1, 0, 0, it.r * 1.15);
      g.addColorStop(0, '#fef08a');
      g.addColorStop(0.5, '#f59e0b');
      g.addColorStop(1, '#92400e');
      ctx.fillStyle = g;
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      it.pts.forEach(function (pt, idx) {
        idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // 金属高光
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.beginPath();
      ctx.ellipse(-it.r * 0.28, -it.r * 0.25, it.r * 0.26, it.r * 0.14, -0.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (it.type.indexOf('rock') === 0) {
      var rg = ctx.createRadialGradient(-it.r * 0.25, -it.r * 0.25, 2, 0, 0, it.r * 1.1);
      rg.addColorStop(0, '#a8a29e');
      rg.addColorStop(0.65, '#78716c');
      rg.addColorStop(1, '#44403c');
      ctx.fillStyle = rg;
      ctx.strokeStyle = '#292524';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      it.pts.forEach(function (pt, idx) {
        idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // 石头裂纹
      ctx.strokeStyle = 'rgba(28,25,23,0.4)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-it.r * 0.3, -it.r * 0.1);
      ctx.lineTo(it.r * 0.1, it.r * 0.2);
      ctx.lineTo(it.r * 0.35, -it.r * 0.05);
      ctx.stroke();
    } else if (it.type === 'diamond') {
      var r = it.r;
      var dg = ctx.createLinearGradient(-r, -r, r, r);
      dg.addColorStop(0, '#ecfeff');
      dg.addColorStop(0.45, '#38bdf8');
      dg.addColorStop(1, '#0284c7');
      ctx.fillStyle = dg;
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.95);
      ctx.lineTo(r * 1.1, -r * 0.2);
      ctx.lineTo(0, r * 1.05);
      ctx.lineTo(-r * 1.1, -r * 0.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // 闪烁星芒
      var twinkle = 0.55 + 0.45 * Math.sin(performance.now() * 0.008 + it.phase);
      ctx.fillStyle = 'rgba(255,255,255,' + twinkle + ')';
      ctx.beginPath();
      ctx.arc(-r * 0.3, -r * 0.3, 2.6, 0, Math.PI * 2);
      ctx.fill();
    } else if (it.type === 'tnt') {
      var tr = it.r;
      ctx.fillStyle = '#dc2626';
      ctx.strokeStyle = '#450a0a';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.roundRect(-tr * 0.85, -tr, tr * 1.7, tr * 2, 5);
      ctx.fill();
      ctx.stroke();
      // 铁箍
      ctx.fillStyle = '#374151';
      ctx.fillRect(-tr * 0.88, -tr * 0.65, tr * 1.76, 4);
      ctx.fillRect(-tr * 0.88, tr * 0.45, tr * 1.76, 4);
      // TNT 字标
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(-tr * 0.72, -8, tr * 1.44, 16);
      ctx.fillStyle = '#991b1b';
      ctx.font = '900 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('TNT', 0, 1);
    } else if (it.type === 'bag') {
      var br = it.r;
      ctx.fillStyle = '#c28b4e';
      ctx.strokeStyle = '#5c3a1e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 3, br * 0.92, br * 0.88, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // 袋口扎绳
      ctx.fillStyle = '#a16228';
      ctx.beginPath();
      ctx.moveTo(-8, -br * 0.55);
      ctx.lineTo(-12, -br * 1.05);
      ctx.lineTo(12, -br * 1.05);
      ctx.lineTo(8, -br * 0.55);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-8, -br * 0.55);
      ctx.lineTo(8, -br * 0.55);
      ctx.stroke();
      // 问号
      ctx.fillStyle = '#fef08a';
      ctx.font = '900 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', 0, 5);
    } else if (it.type === 'pig' || it.type === 'pig_diamond') {
      ctx.scale(it.dir, 1);
      var bob = Math.sin(it.phase) * 2;
      // 身体
      ctx.fillStyle = '#f9a8d4';
      ctx.strokeStyle = '#9d174d';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.ellipse(0, bob, 16, 11, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // 猪鼻
      ctx.fillStyle = '#f472b6';
      ctx.beginPath();
      ctx.ellipse(15, 1 + bob, 5, 4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // 眼睛
      ctx.fillStyle = '#1f2937';
      ctx.beginPath();
      ctx.arc(9, -3 + bob, 2, 0, Math.PI * 2);
      ctx.fill();
      // 耳朵
      ctx.fillStyle = '#f472b6';
      ctx.beginPath();
      ctx.moveTo(4, -9 + bob);
      ctx.lineTo(8, -16 + bob);
      ctx.lineTo(11, -8 + bob);
      ctx.closePath();
      ctx.fill();
      // 奔跑小腿
      var leg = Math.sin(it.phase) * 4;
      ctx.strokeStyle = '#9d174d';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-7, 9 + bob);
      ctx.lineTo(-7 + leg, 15);
      ctx.moveTo(6, 9 + bob);
      ctx.lineTo(6 - leg, 15);
      ctx.stroke();
      // 钻石猪嘴里叼着钻石
      if (it.type === 'pig_diamond') {
        ctx.fillStyle = '#38bdf8';
        ctx.strokeStyle = '#e0f2fe';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(22, -5 + bob);
        ctx.lineTo(28, 1 + bob);
        ctx.lineTo(22, 8 + bob);
        ctx.lineTo(16, 1 + bob);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  function drawHook() {
    var tipX = ORIGIN_X + Math.sin(hook.angle) * hook.len;
    var tipY = ORIGIN_Y + Math.cos(hook.angle) * hook.len;

    // 绳索
    ctx.save();
    ctx.strokeStyle = '#292524';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(ORIGIN_X, ORIGIN_Y);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    ctx.strokeStyle = '#d6d3d1';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(ORIGIN_X, ORIGIN_Y);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    ctx.setLineDash([]);

    // 抓钩金属爪
    ctx.translate(tipX, tipY);
    ctx.rotate(-hook.angle);
    var open = hook.grabbed ? 0.25 : 0.62;
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // 左爪
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-13 * open - 5, 11);
    ctx.lineTo(-7 * open - 3, 20);
    ctx.stroke();
    // 右爪
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(13 * open + 5, 11);
    ctx.lineTo(7 * open + 3, 20);
    ctx.stroke();
    // 钩环
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 飞行中的炸药
    if (flyingTnt) {
      var fx = ORIGIN_X + Math.sin(hook.angle) * (hook.len * flyingTnt.progress);
      var fy = ORIGIN_Y + Math.cos(hook.angle) * (hook.len * flyingTnt.progress);
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(flyingTnt.progress * 12);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(-5, -10, 10, 20);
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(0, -13, 4 + Math.random() * 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  function drawHUD() {
    ctx.save();
    // 左侧木牌：金钱 & 目标
    ctx.fillStyle = 'rgba(42, 23, 9, 0.82)';
    ctx.strokeStyle = '#d99b38';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(14, 12, 224, 86, 10);
    ctx.fill();
    ctx.stroke();
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fed7aa';
    ctx.fillText('金钱', 28, 36);
    ctx.font = '900 24px sans-serif';
    ctx.fillStyle = score >= targetScore ? '#4ade80' : '#fef08a';
    ctx.fillText('$' + score, 74, 36);
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = '#fed7aa';
    ctx.fillText('目标', 28, 68);
    ctx.font = '900 22px sans-serif';
    ctx.fillStyle = '#fb923c';
    ctx.fillText('$' + targetScore, 74, 68);

    // 生效道具小图标栏
    var activeIcons = [];
    if (buffs.strength || tempStrength) activeIcons.push('💪');
    if (buffs.clover) activeIcons.push('🍀');
    if (buffs.rockBook) activeIcons.push('📖');
    if (buffs.diamondPol) activeIcons.push('💎');
    if (activeIcons.length) {
      ctx.font = '16px sans-serif';
      ctx.fillText(activeIcons.join(' '), 246, 32);
    }

    // 右侧木牌：时间 & 关卡
    ctx.fillStyle = 'rgba(42, 23, 9, 0.82)';
    ctx.strokeStyle = '#d99b38';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(W - 216, 12, 202, 86, 10);
    ctx.fill();
    ctx.stroke();
    var sec = Math.ceil(timeLeft);
    var urgent = sec <= 10 && state === 'playing';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = '#fed7aa';
    ctx.fillText('时间', W - 200, 36);
    ctx.font = '900 26px sans-serif';
    ctx.fillStyle = urgent ? Math.floor(performance.now() / 220) % 2 === 0 ? '#f87171' : '#fef08a' : '#fef3c7';
    ctx.fillText(sec + 's', W - 150, 36);
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = '#fed7aa';
    ctx.fillText('关卡', W - 200, 68);
    ctx.font = '900 20px sans-serif';
    ctx.fillStyle = '#fde047';
    ctx.fillText('第 ' + level + ' 关', W - 150, 68);
    ctx.restore();
  }
  function render() {
    ctx.save();
    if (shakeTimer > 0) {
      var s = shakeMag * (shakeTimer / 0.42);
      ctx.translate((Math.random() - 0.5) * s * 2, (Math.random() - 0.5) * s * 2);
    }

    // 1. 背景
    ctx.drawImage(bgCanvas, 0, 0);

    // 2. 场上物体（未被抓起的先画）
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it.removed && it !== hook.grabbed) drawItem(it);
    }

    // 3. 抓钩与被抓物体
    if (hook.grabbed && !hook.grabbed.removed) drawItem(hook.grabbed);
    drawHook();

    // 4. 矿工与绞盘
    drawMiner();

    // 5. 爆炸冲击波
    for (var e = 0; e < explosions.length; e++) {
      var ex = explosions[e];
      var alpha = ex.life / ex.maxLife;
      var eg = ctx.createRadialGradient(ex.x, ex.y, ex.r * 0.1, ex.x, ex.y, ex.r);
      eg.addColorStop(0, 'rgba(255, 251, 235,' + alpha + ')');
      eg.addColorStop(0.45, 'rgba(251, 146, 60,' + alpha * 0.85 + ')');
      eg.addColorStop(1, 'rgba(220, 38, 38, 0)');
      ctx.fillStyle = eg;
      ctx.beginPath();
      ctx.arc(ex.x, ex.y, ex.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 6. 粒子
    for (var p = 0; p < particles.length; p++) {
      var pt = particles[p];
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 7. 浮字得分提示
    for (var f = 0; f < popups.length; f++) {
      var pop = popups[f];
      ctx.save();
      ctx.globalAlpha = Math.min(1, pop.life / 0.45);
      ctx.font = (pop.big ? '900 28px' : '800 20px') + ' sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(28, 14, 4, 0.85)';
      ctx.strokeText(pop.text, pop.x, pop.y);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
      ctx.restore();
    }

    // 8. HUD
    drawHUD();

    // 9. 开关/过关横幅
    if (levelBanner) {
      ctx.save();
      var ba = Math.min(1, levelBanner.timer * 1.4);
      ctx.globalAlpha = ba;
      ctx.fillStyle = 'rgba(24, 13, 5, 0.84)';
      ctx.strokeStyle = levelBanner.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(W / 2 - 200, H / 2 - 58, 400, 112, 16);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 34px sans-serif';
      ctx.fillStyle = levelBanner.color;
      ctx.fillText(levelBanner.text, W / 2, H / 2 - 14);
      ctx.font = '700 17px sans-serif';
      ctx.fillStyle = '#fef3c7';
      ctx.fillText(levelBanner.sub, W / 2, H / 2 + 28);
      ctx.restore();
    }
    ctx.restore();
  }

  // ==================== 主循环 ====================
  var lastTs = performance.now();
  function loop(ts) {
    var dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    update(dt);
    render();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // ==================== 交互绑定 ====================
  function togglePause() {
    if (state === 'playing') {
      state = 'paused';
      pauseOverlay.classList.add('show');
      pauseBtn.textContent = '▶ 继续';
    } else if (state === 'paused') {
      state = 'playing';
      pauseOverlay.classList.remove('show');
      pauseBtn.textContent = '⏸ 暂停';
    }
    updateTouchButtons();
  }
  document.getElementById('startGameBtn').addEventListener('click', startNewGame);
  document.getElementById('retryBtn').addEventListener('click', startNewGame);
  document.getElementById('nextLevelBtn').addEventListener('click', function () {
    startLevel(level + 1);
  });
  document.getElementById('resumeBtn').addEventListener('click', togglePause);
  document.getElementById('pauseRestartBtn').addEventListener('click', startNewGame);
  pauseBtn.addEventListener('click', togglePause);
  restartBtn.addEventListener('click', startNewGame);
  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? '🔊 音效' : '🔇 静音';
    soundBtn.classList.toggle('active', soundOn);
  });
  dropBtn.addEventListener('click', launchHook);
  dynamiteBtn.addEventListener('click', useDynamite);

  // 画布点击/触摸放钩（若点击矿工身旁的炸药堆则扔炸药）
  canvas.addEventListener('pointerdown', function (e) {
    if (state !== 'playing') return;
    var rect = getGameRect(canvas);
    var cx = (getGamePoint(e, "clientX") - rect.left) * (W / rect.width);
    var cy = (getGamePoint(e, "clientY") - rect.top) * (H / rect.height);
    if (dynamites > 0 && hook.state === 'retract' && hook.grabbed && cx >= ORIGIN_X + 40 && cx <= ORIGIN_X + 120 && cy >= 60 && cy <= 122) {
      useDynamite();
      return;
    }
    launchHook();
  });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S' || e.code === 'Space') {
      if (state === 'playing') {
        e.preventDefault();
        launchHook();
      }
    } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W' || e.key === 'e' || e.key === 'E') {
      if (state === 'playing') {
        e.preventDefault();
        useDynamite();
      }
    } else if (e.key === 'p' || e.key === 'P') {
      if (state === 'playing' || state === 'paused') {
        e.preventDefault();
        togglePause();
      }
    }
  });
})();
env.installKeyboardBoundary()
}
