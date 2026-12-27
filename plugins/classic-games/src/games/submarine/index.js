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

  var canvas = document.getElementById('gameCanvas');
  var ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  var W = 480,
    H = 360;
  var SEA_Y = 76; // 水面 Y 坐标

  // ==================== 90年代复古合成音效 (Web Audio) ====================
  var soundOn = true,
    crtOn = true,
    audioCtx = null;
  var soundBtn = document.getElementById('soundBtn');
  var crtBtn = document.getElementById('crtBtn');
  var crtOverlay = document.getElementById('crtOverlay');
  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? '🔊 复古音效' : '🔇 静音';
    soundBtn.classList.toggle('on', soundOn);
  });
  crtBtn.addEventListener('click', function () {
    crtOn = !crtOn;
    crtOverlay.classList.toggle('off', !crtOn);
    crtBtn.classList.toggle('on', crtOn);
  });
  function ensureAudio() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }
  function sfx(type, chain) {
    if (!soundOn) return;
    var ac = ensureAudio();
    if (!ac) return;
    var now = ac.currentTime;
    if (type === 'drop') {
      var o = ac.createOscillator(),
        g = ac.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(480, now);
      o.frequency.exponentialRampToValueAtTime(140, now + 0.11);
      g.gain.setValueAtTime(0.11, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      o.connect(g);
      g.connect(ac.destination);
      o.start(now);
      o.stop(now + 0.125);
    } else if (type === 'boom' || type === 'chain' || type === 'shiphit') {
      var dur = type === 'shiphit' ? 0.42 : 0.26;
      var len = Math.floor(ac.sampleRate * dur);
      var buf = ac.createBuffer(1, len, ac.sampleRate);
      var ch = buf.getChannelData(0);
      for (var i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.45);
      var src = ac.createBufferSource();
      src.buffer = buf;
      var flt = ac.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(type === 'shiphit' ? 380 : 620 + Math.min(6, chain || 0) * 140, now);
      flt.frequency.exponentialRampToValueAtTime(75, now + dur);
      var g2 = ac.createGain();
      g2.gain.setValueAtTime(type === 'shiphit' ? 0.26 : 0.18, now);
      g2.gain.exponentialRampToValueAtTime(0.001, now + dur);
      src.connect(flt);
      flt.connect(g2);
      g2.connect(ac.destination);
      src.start(now);
      // 连锁连击时叠加升调音阶，越连越爽！
      if (type === 'chain' && chain >= 2) {
        var oC = ac.createOscillator(),
          gC = ac.createGain();
        oC.type = 'square';
        var freq = 330 * Math.pow(1.12246, Math.min(12, chain * 2));
        oC.frequency.setValueAtTime(freq, now);
        gC.gain.setValueAtTime(0.08, now);
        gC.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        oC.connect(gC);
        gC.connect(ac.destination);
        oC.start(now);
        oC.stop(now + 0.17);
      }
    } else if (type === 'plane') {
      var oP = ac.createOscillator(),
        gP = ac.createGain();
      oP.type = 'sawtooth';
      oP.frequency.setValueAtTime(110, now);
      oP.frequency.linearRampToValueAtTime(145, now + 0.35);
      gP.gain.setValueAtTime(0.05, now);
      gP.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      oP.connect(gP);
      gP.connect(ac.destination);
      oP.start(now);
      oP.stop(now + 0.4);
    } else if (type === 'stage' || type === 'powerup') {
      var notes = type === 'stage' ? [392, 523, 659, 784, 1046] : [587, 784, 1046];
      notes.forEach(function (f, idx) {
        var oS = ac.createOscillator(),
          gS = ac.createGain();
        oS.type = 'square';
        oS.frequency.setValueAtTime(f, now + idx * 0.07);
        gS.gain.setValueAtTime(0.075, now + idx * 0.07);
        gS.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.13);
        oS.connect(gS);
        gS.connect(ac.destination);
        oS.start(now + idx * 0.07);
        oS.stop(now + idx * 0.07 + 0.14);
      });
    }
  }

  // ==================== 游戏状态与常量 ====================
  var HI_KEY = 'onenav_windepth95_hi';
  var hiScore = 0;
  try {
    hiScore = parseInt(localStorage.getItem(HI_KEY) || '0', 10) || 0;
  } catch (e) {}
  var state = 'title'; // title | playing | paused | gameover
  var score = 0,
    stage = 1,
    lives = 3;
  var stageTarget = 10,
    stageKilled = 0;
  var isBonusStage = false,
    bonusTimer = 0,
    pendingAdvanceStage = false;
  var bannerText = '',
    bannerTimer = 0;
  var shakeTimer = 0,
    tick = 0,
    nextEnemyId = 1;
  var ship = {
    x: W / 2,
    y: SEA_Y - 6,
    w: 44,
    h: 14,
    vx: 0,
    maxSpeed: 2.8,
    accel: 0.32,
    friction: 0.86,
    dir: 1,
    invul: 0,
    fireCd: 0,
    ammo: 5,
    maxAmmo: 5,
    ammoRegen: 0
  };
  var charges = []; // 深水炸弹 { x, y, vx, vy, big, fromPlane }
  var fireballs = []; // 连锁烈焰火球 { x, y, r, maxR, life, maxLife, chain }
  var enemies = []; // 潜艇与水母 { kind, x, y, w, h, vx, vy, hp, maxHp, pts, fireCd, flash }
  var hazards = []; // 水雷、鱼雷、追踪导弹 { kind, x, y, vx, vy, life }
  var plane = null; // 空中支援轰炸机 { x, y, vx, dropCd }
  var pickups = []; // 上浮补给箱
  var particles = []; // 水花、气泡、碎片
  var popups = []; // 飘字分数 / 连锁提示
  var clouds = [{
    x: 40,
    y: 20,
    w: 44,
    sp: 0.12
  }, {
    x: 195,
    y: 14,
    w: 56,
    sp: 0.09
  }, {
    x: 355,
    y: 26,
    w: 38,
    sp: 0.14
  }];
  var keys = {
    left: false,
    right: false
  };
  var spawnTimer = 0,
    planeTimer = 780;

  // ==================== 核心机制：WinDepth 弹药、连锁火球与空中支援 ====================
  function addScore(pts, x, y, color, label) {
    score += pts;
    if (score > hiScore) {
      hiScore = score;
      try {
        localStorage.setItem(HI_KEY, String(hiScore));
      } catch (e) {}
    }
    popups.push({
      x: x,
      y: y,
      txt: label || '+' + pts,
      color: color || '#fde047',
      life: 48
    });
  }
  function triggerFireball(x, y, maxR, chainLevel) {
    fireballs.push({
      x: x,
      y: y,
      r: 4,
      maxR: maxR,
      life: 28,
      maxLife: 28,
      chain: chainLevel,
      hitIds: {}
    });
    var count = maxR > 30 ? 16 : 10;
    for (var i = 0; i < count; i++) {
      var ang = Math.random() * Math.PI * 2;
      var spd = 0.7 + Math.random() * 1.6;
      particles.push({
        x: x,
        y: y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#fde047' : '#f97316',
        size: i < 4 ? 3 : 2,
        life: 16 + Math.floor(Math.random() * 14)
      });
    }
    if (chainLevel >= 2 || maxR > 30) shakeTimer = Math.max(shakeTimer, 8);
  }
  function dropCharge() {
    if (state !== 'playing' || ship.fireCd > 0) return;
    if (ship.ammo <= 0) return;
    ship.ammo--;
    ship.fireCd = 10;
    var offsetX = ship.dir * 19;
    charges.push({
      x: ship.x + offsetX,
      y: SEA_Y + 2,
      vx: ship.dir * 0.45 + ship.vx * 0.18,
      vy: 0.7,
      fromPlane: false
    });
    // 入水水花
    for (var i = 0; i < 5; i++) {
      particles.push({
        x: ship.x + offsetX,
        y: SEA_Y,
        vx: (Math.random() - 0.5) * 1.4,
        vy: -(0.7 + Math.random() * 1.1),
        color: '#e0f2fe',
        size: 2,
        life: 14
      });
    }
    sfx('drop');
  }
  function callAirSupport() {
    if (plane) return;
    var dir = Math.random() < 0.5 ? 1 : -1;
    plane = {
      x: dir === 1 ? -46 : W + 46,
      y: 26,
      vx: dir * 2.4,
      dropCd: 18
    };
    bannerText = 'AIR SUPPORT! 空中支援轰炸机';
    bannerTimer = 85;
    sfx('plane');
  }
  function spawnEnemy() {
    var dir = Math.random() < 0.5 ? 1 : -1;
    var r = Math.random();
    // WinDepth 后期经典粉红水母（第 4 关起登场）
    if (stage >= 4 && r < 0.14) {
      enemies.push({
        id: nextEnemyId++,
        kind: 'medusa',
        x: 40 + Math.random() * (W - 80),
        y: H - 14,
        w: 20,
        h: 18,
        vx: (Math.random() - 0.5) * 0.7,
        vy: -0.45,
        hp: 1,
        maxHp: 1,
        pts: 300,
        fireCd: 999,
        flash: 0
      });
      return;
    }
    var kind = 'blue';
    if (r < 0.1) kind = 'gold';else if (r < 0.34 && stage >= 2) kind = 'heavy';else if (r < 0.65) kind = 'red';
    var cfg = {
      blue: {
        w: 36,
        h: 12,
        sp: 0.85,
        hp: 1,
        pts: 100,
        minD: 34,
        maxD: 195,
        cd: 175
      },
      red: {
        w: 32,
        h: 11,
        sp: 1.45,
        hp: 1,
        pts: 200,
        minD: 30,
        maxD: 180,
        cd: 130
      },
      heavy: {
        w: 46,
        h: 15,
        sp: 0.65,
        hp: 2,
        pts: 400,
        minD: 95,
        maxD: 235,
        cd: 145
      },
      gold: {
        w: 34,
        h: 12,
        sp: 1.25,
        hp: 1,
        pts: 500,
        minD: 120,
        maxD: 245,
        cd: 195
      }
    }[kind];
    var boost = 1 + Math.min(0.85, (stage - 1) * 0.08);
    enemies.push({
      id: nextEnemyId++,
      kind: kind,
      x: dir === 1 ? -46 : W + 46,
      y: SEA_Y + cfg.minD + Math.random() * (cfg.maxD - cfg.minD),
      w: cfg.w,
      h: cfg.h,
      vx: dir * cfg.sp * boost,
      vy: 0,
      hp: cfg.hp,
      maxHp: cfg.hp,
      pts: cfg.pts,
      fireCd: Math.max(55, Math.floor(cfg.cd / boost * (0.6 + Math.random() * 0.6))),
      flash: 0
    });
  }

  // WinDepth 经典特色：几何阵型连锁奖励关！
  function setupBonusFormation() {
    isBonusStage = true;
    bonusTimer = 520;
    enemies = [];
    hazards = [];
    charges = [];
    fireballs = [];
    ship.ammo = ship.maxAmmo;
    bannerText = 'BONUS STAGE! 一弹引爆几何阵型';
    bannerTimer = 110;
    sfx('stage');

    // 菱形 / V 字密集阵型，算准一发深水炸弹即可全屏连锁清光！
    var pattern = Math.floor(stage / 3) % 2;
    var cx = W / 2,
      cy = SEA_Y + 145;
    var pts = pattern === 0 ? [[0, -42], [-34, -21], [34, -21], [-68, 0], [0, 0], [68, 0], [-34, 21], [34, 21], [0, 42]] : [[-90, -30], [-45, -10], [0, 10], [45, -10], [90, -30], [-45, 35], [0, 55], [45, 35]];
    pts.forEach(function (off, idx) {
      enemies.push({
        id: nextEnemyId++,
        kind: idx % 2 === 0 ? 'gold' : 'red',
        x: cx + off[0],
        y: cy + off[1],
        w: 32,
        h: 11,
        vx: 0.72,
        vy: 0,
        hp: 1,
        maxHp: 1,
        pts: 200,
        fireCd: 9999,
        flash: 0,
        bonus: true
      });
    });
  }
  function killEnemy(idx, chainLevel) {
    var e = enemies[idx];
    enemies.splice(idx, 1);
    // 连锁倍率：1x, 2x, 3x, 4x... 最高 8x
    var mult = Math.min(8, Math.max(1, chainLevel));
    var pts = e.pts * mult;
    var label = mult >= 2 ? mult + ' CHAIN! +' + pts : '+' + pts;
    var col = mult >= 3 ? '#ff6b6b' : mult === 2 ? '#fde047' : '#ffffff';
    addScore(pts, e.x, e.y - 8, col, label);

    // WinDepth 核心：每击沉 1 艘立刻补弹 +1！
    ship.ammo = Math.min(ship.maxAmmo, ship.ammo + 1);

    // 产生较大烈焰火球以继续引发连锁爆炸！
    var blastR = e.kind === 'heavy' || e.kind === 'gold' ? 44 : 38;
    triggerFireball(e.x, e.y, blastR, chainLevel + 1);
    sfx(chainLevel >= 2 ? 'chain' : 'boom', chainLevel);

    // 黄金潜艇触发空中支援或掉落补给
    if (e.kind === 'gold' && !isBonusStage) {
      if (Math.random() < 0.55) callAirSupport();else pickups.push({
        x: e.x,
        y: e.y,
        vy: -0.65,
        kind: Math.random() < 0.5 ? 'ammo' : 'life'
      });
    }
    // 3 连击以上也有概率召唤空中支援！
    if (chainLevel >= 3 && !isBonusStage && !plane) {
      callAirSupport();
    }
    if (!isBonusStage) {
      stageKilled++;
      if (stageKilled >= stageTarget) {
        pendingAdvanceStage = true;
      }
    }
  }
  function advanceStage() {
    stage++;
    stageKilled = 0;
    stageTarget = 9 + stage * 2;
    ship.ammo = ship.maxAmmo;
    if (stage % 3 === 0) {
      setupBonusFormation();
    } else {
      isBonusStage = false;
      bannerText = 'STAGE ' + stage + ' START!';
      bannerTimer = 95;
      sfx('stage');
    }
  }

  // ==================== 启动与暂停 ====================
  var overlay = document.getElementById('overlay');
  var ovDesc = document.getElementById('ovDesc');
  var startBtn = document.getElementById('startBtn');
  function startNewGame() {
    ensureAudio();
    score = 0;
    stage = 1;
    lives = 3;
    stageTarget = 10;
    stageKilled = 0;
    isBonusStage = false;
    pendingAdvanceStage = false;
    charges = [];
    fireballs = [];
    enemies = [];
    hazards = [];
    pickups = [];
    particles = [];
    popups = [];
    plane = null;
    ship.x = W / 2;
    ship.vx = 0;
    ship.invul = 60;
    ship.maxAmmo = 5;
    ship.ammo = 5;
    ship.fireCd = 0;
    spawnTimer = 25;
    planeTimer = 800;
    bannerText = 'STAGE 1 START!';
    bannerTimer = 85;
    state = 'playing';
    overlay.classList.add('hidden');
  }
  function togglePause() {
    if (state === 'playing') {
      state = 'paused';
      ovDesc.innerHTML = '游戏已暂停<br>当前关卡：<b>STAGE ' + stage + '</b>　当前得分：<b>' + score + '</b>';
      startBtn.textContent = '▶ 继续游戏 (RESUME)';
      overlay.classList.remove('hidden');
    } else if (state === 'paused') {
      state = 'playing';
      overlay.classList.add('hidden');
    }
  }
  startBtn.addEventListener('click', function () {
    if (state === 'paused') togglePause();else startNewGame();
  });
  document.getElementById('pauseWinBtn').addEventListener('click', togglePause);
  document.getElementById('resetWinBtn').addEventListener('click', startNewGame);

  // ==================== 键鼠与触控 ====================
  document.addEventListener('keydown', function (e) {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.left = true;
    if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.right = true;
    if (e.code === 'Space' || e.code === 'ArrowDown' || e.code === 'KeyZ' || e.code === 'KeyJ' || e.code === 'KeyX' || e.code === 'KeyK') {
      e.preventDefault();
      if (state === 'title' || state === 'gameover') {
        startNewGame();
        return;
      }
      dropCharge();
    }
    if (e.code === 'KeyP') togglePause();
  });
  document.addEventListener('keyup', function (e) {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.left = false;
    if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.right = false;
  });
  function bindHold(id, prop) {
    var el = document.getElementById(id);
    function on(e) {
      e.preventDefault();
      keys[prop] = true;
      el.classList.add('pressed');
    }
    function off(e) {
      e.preventDefault();
      keys[prop] = false;
      el.classList.remove('pressed');
    }
    el.addEventListener('pointerdown', on);
    el.addEventListener('pointerup', off);
    el.addEventListener('pointerleave', off);
    el.addEventListener('pointercancel', off);
  }
  bindHold('btnLeft', 'left');
  bindHold('btnRight', 'right');
  document.getElementById('btnDrop').addEventListener('pointerdown', function (e) {
    e.preventDefault();
    if (state === 'title' || state === 'gameover') startNewGame();else dropCharge();
  });

  // ==================== 主循环更新 ====================
  function update() {
    tick++;
    clouds.forEach(function (cl) {
      cl.x += cl.sp;
      if (cl.x > W + 20) cl.x = -cl.w - 10;
    });
    if (state !== 'playing') return;
    if (shakeTimer > 0) shakeTimer--;
    if (bannerTimer > 0) bannerTimer--;

    // 驱逐舰惯性物理移动（自动调头）
    if (keys.left) {
      ship.vx -= ship.accel;
      ship.dir = -1;
    }
    if (keys.right) {
      ship.vx += ship.accel;
      ship.dir = 1;
    }
    ship.vx *= ship.friction;
    ship.vx = Math.max(-ship.maxSpeed, Math.min(ship.maxSpeed, ship.vx));
    ship.x = Math.max(26, Math.min(W - 26, ship.x + ship.vx));
    if (ship.fireCd > 0) ship.fireCd--;
    if (ship.invul > 0) ship.invul--;

    // 弹仓缓慢自然回复（避免打空卡死）
    if (ship.ammo < ship.maxAmmo) {
      ship.ammoRegen++;
      if (ship.ammoRegen >= 95) {
        ship.ammoRegen = 0;
        ship.ammo++;
      }
    } else {
      ship.ammoRegen = 0;
    }

    // 奖励关逻辑
    if (isBonusStage) {
      bonusTimer--;
      // 阵型触边整体折返
      var hitEdge = enemies.some(function (e) {
        return e.vx > 0 && e.x > W - 28 || e.vx < 0 && e.x < 28;
      });
      if (hitEdge) enemies.forEach(function (e) {
        e.vx = -e.vx;
      });
      if (enemies.length === 0) {
        addScore(1500, W / 2, SEA_Y + 90, '#4ade80', 'PERFECT! +1500');
        isBonusStage = false;
        advanceStage();
      } else if (bonusTimer <= 0) {
        isBonusStage = false;
        advanceStage();
      }
    } else {
      // 正常关卡刷潜艇
      spawnTimer--;
      var maxE = Math.min(9, 4 + Math.floor(stage * 0.8));
      if (spawnTimer <= 0 && enemies.length < maxE) {
        spawnEnemy();
        spawnTimer = Math.max(36, 98 - stage * 6);
      }
      // 定时空中支援
      planeTimer--;
      if (planeTimer <= 0 && !plane) {
        callAirSupport();
        planeTimer = 1100;
      }
    }

    // 空中支援轰炸机
    if (plane) {
      plane.x += plane.vx;
      plane.dropCd--;
      if (plane.dropCd <= 0 && plane.x > 40 && plane.x < W - 40) {
        plane.dropCd = 24;
        charges.push({
          x: plane.x,
          y: plane.y + 8,
          vx: plane.vx * 0.25,
          vy: 1.8,
          fromPlane: true
        });
        sfx('drop');
      }
      if (plane.x < -70 || plane.x > W + 70) plane = null;
    }

    // 深水炸弹物理下沉
    for (var i = charges.length - 1; i >= 0; i--) {
      var c = charges[i];
      c.x += c.vx;
      c.vx *= 0.96;
      c.vy = Math.min(c.y < SEA_Y ? 3.2 : 1.75, c.vy + (c.y < SEA_Y ? 0.14 : 0.045));
      c.y += c.vy;
      if (c.y > SEA_Y && tick % 6 === 0) {
        particles.push({
          x: c.x,
          y: c.y - 3,
          vx: (Math.random() - 0.5) * 0.25,
          vy: -0.45,
          color: '#bae6fd',
          size: 1,
          life: 15
        });
      }
      // 检测击中潜艇
      var detonated = false;
      for (var ei = enemies.length - 1; ei >= 0; ei--) {
        var e = enemies[ei];
        if (Math.abs(c.x - e.x) < e.w / 2 + 5 && Math.abs(c.y - e.y) < e.h / 2 + 5) {
          detonated = true;
          e.hp--;
          e.flash = 8;
          if (e.hp <= 0) killEnemy(ei, 1);else {
            triggerFireball(c.x, c.y, 22, 1);
            sfx('boom', 1);
          }
          break;
        }
      }
      // 检测击中敌方水雷/导弹
      if (!detonated) {
        for (var hi = hazards.length - 1; hi >= 0; hi--) {
          var hz = hazards[hi];
          if (Math.hypot(c.x - hz.x, c.y - hz.y) < 10) {
            hazards.splice(hi, 1);
            detonated = true;
            triggerFireball(c.x, c.y, 24, 1);
            sfx('boom', 1);
            addScore(50, c.x, c.y - 6, '#7dd3fc');
            break;
          }
        }
      }
      if (detonated || c.y >= H - 10) {
        if (!detonated) {
          triggerFireball(c.x, H - 10, 18, 1);
          if (!c.fromPlane) ship.ammo = Math.min(ship.maxAmmo, ship.ammo + 1);
        }
        charges.splice(i, 1);
      }
    }

    // 🔥 连锁爆炸火球判定（WinDepth 灵魂！）
    for (var fi = fireballs.length - 1; fi >= 0; fi--) {
      var fb = fireballs[fi];
      fb.r += (fb.maxR - fb.r) * 0.28;
      fb.life--;
      if (fb.life > 6) {
        // 火球范围内的其他潜艇会被直接引爆，触发连锁！（同一火球对同一潜艇仅造成 1 次伤害）
        for (var ek = enemies.length - 1; ek >= 0; ek--) {
          var en = enemies[ek];
          if (!en || fb.hitIds[en.id]) continue;
          if (Math.hypot(fb.x - en.x, fb.y - en.y) < fb.r + en.w * 0.32) {
            fb.hitIds[en.id] = true;
            en.hp--;
            en.flash = 8;
            if (en.hp <= 0) killEnemy(ek, fb.chain);
          }
        }
        // 火球也会顺带清掉范围内的水雷与导弹
        for (var hk = hazards.length - 1; hk >= 0; hk--) {
          if (Math.hypot(fb.x - hazards[hk].x, fb.y - hazards[hk].y) < fb.r + 5) {
            hazards.splice(hk, 1);
          }
        }
      }
      if (fb.life <= 0) fireballs.splice(fi, 1);
    }

    // 潜艇与粉红水母移动、攻击
    for (var j = enemies.length - 1; j >= 0; j--) {
      var sb = enemies[j];
      sb.x += sb.vx;
      sb.y += sb.vy;
      if (sb.flash > 0) sb.flash--;
      if (sb.kind === 'medusa') {
        sb.x += Math.sin(tick * 0.08 + j) * 0.55;
        if (sb.y <= SEA_Y + 4) {
          if (Math.abs(sb.x - ship.x) < ship.w / 2 + 6) hitWarship();
          enemies.splice(j, 1);
          continue;
        }
      } else if (!sb.bonus && (sb.vx > 0 && sb.x > W + 56 || sb.vx < 0 && sb.x < -56)) {
        enemies.splice(j, 1);
        continue;
      }
      if (!isBonusStage && sb.kind !== 'medusa') {
        sb.fireCd--;
        if (sb.fireCd <= 0 && sb.x > 24 && sb.x < W - 24) {
          if (sb.kind === 'heavy' && stage >= 2) {
            // 追踪导弹
            hazards.push({
              kind: 'homing',
              x: sb.x,
              y: sb.y - 6,
              vx: 0,
              vy: -1.05,
              life: 360
            });
          } else if (sb.kind === 'red') {
            // 高速直上鱼雷
            hazards.push({
              kind: 'torp',
              x: sb.x,
              y: sb.y - 6,
              vx: 0,
              vy: -1.45,
              life: 320
            });
          } else {
            // 漂浮水雷
            hazards.push({
              kind: 'mine',
              x: sb.x,
              y: sb.y - 6,
              vx: 0,
              vy: -0.68,
              life: 440
            });
          }
          sb.fireCd = Math.max(65, 180 - stage * 8 + Math.floor(Math.random() * 65));
        }
      }
    }

    // 水雷、鱼雷、追踪导弹更新
    for (var hi2 = hazards.length - 1; hi2 >= 0; hi2--) {
      var h = hazards[hi2];
      if (h.kind === 'homing') {
        var dx = ship.x - h.x;
        h.vx += Math.max(-0.045, Math.min(0.045, dx * 0.0012));
        h.vx = Math.max(-1.0, Math.min(1.0, h.vx));
      } else if (h.kind === 'mine') {
        h.vx = Math.sin(tick * 0.06 + hi2) * 0.35;
      }
      h.x += h.vx;
      h.y += h.vy;
      h.life--;
      if (h.kind !== 'mine' && tick % 6 === 0) {
        particles.push({
          x: h.x,
          y: h.y + 4,
          vx: 0,
          vy: 0.25,
          color: h.kind === 'homing' ? '#fca5a5' : '#e0f2fe',
          size: 1,
          life: 12
        });
      }
      if (h.y <= SEA_Y + 4 || h.life <= 0) {
        if (h.y <= SEA_Y + 4 && Math.abs(h.x - ship.x) < ship.w / 2 + 4) {
          hitWarship();
        } else {
          triggerFireball(h.x, SEA_Y + 2, 12, 1);
        }
        hazards.splice(hi2, 1);
      }
    }

    // 补给箱上浮拾取
    for (var pi = pickups.length - 1; pi >= 0; pi--) {
      var pk = pickups[pi];
      if (pk.y > SEA_Y + 2) pk.y += pk.vy;
      if (Math.abs(pk.x - ship.x) < ship.w / 2 + 8 && Math.abs(pk.y - SEA_Y) < 12) {
        sfx('powerup');
        if (pk.kind === 'ammo') {
          ship.maxAmmo = Math.min(8, ship.maxAmmo + 1);
          ship.ammo = ship.maxAmmo;
          addScore(200, ship.x, SEA_Y - 16, '#4ade80', '弹仓扩容! MAX ' + ship.maxAmmo);
        } else {
          lives = Math.min(5, lives + 1);
          addScore(200, ship.x, SEA_Y - 16, '#4ade80', '+1 驱逐舰');
        }
        pickups.splice(pi, 1);
      }
    }

    // 粒子与飘字
    for (var k = particles.length - 1; k >= 0; k--) {
      particles[k].x += particles[k].vx;
      particles[k].y += particles[k].vy;
      particles[k].life--;
      if (particles[k].life <= 0) particles.splice(k, 1);
    }
    for (var q = popups.length - 1; q >= 0; q--) {
      popups[q].y -= 0.45;
      popups[q].life--;
      if (popups[q].life <= 0) popups.splice(q, 1);
    }

    // 本帧所有碰撞/连锁结算完后，再统一切换下一关（避免循环中途清空数组导致崩溃卡死）
    if (pendingAdvanceStage) {
      pendingAdvanceStage = false;
      advanceStage();
    }
    syncHud();
  }
  function hitWarship() {
    if (ship.invul > 0) return;
    lives--;
    ship.invul = 100;
    shakeTimer = 14;
    triggerFireball(ship.x, SEA_Y - 2, 28, 1);
    sfx('shiphit');
    if (lives <= 0) {
      state = 'gameover';
      ovDesc.innerHTML = '<b>GAME OVER</b><br>最终得分：<b>' + score + '</b>　最高纪录：<b>' + hiScore + '</b><br>到达关卡：STAGE ' + stage;
      startBtn.textContent = '↻ 再来一局 (RETRY)';
      overlay.classList.remove('hidden');
    }
    // 本帧所有碰撞/连锁结算完后，再统一切换下一关（避免循环中途清空数组导致崩溃卡死）
    if (pendingAdvanceStage) {
      pendingAdvanceStage = false;
      advanceStage();
    }
    syncHud();
  }
  function syncHud() {
    document.getElementById('hudScore').textContent = String(score).padStart(6, '0');
    document.getElementById('hudHigh').textContent = String(hiScore).padStart(6, '0');
    document.getElementById('hudStage').textContent = isBonusStage ? 'BONUS ' + stage : stage + ' (' + stageKilled + '/' + stageTarget + ')';
    document.getElementById('hudShipBomb').textContent = '♥' + Math.max(0, lives) + ' · 💣' + ship.ammo + '/' + ship.maxAmmo;
  }

  // ==================== 1995 WinDepth 像素画面绘制 ====================
  function drawWarship(x, y) {
    if (ship.invul > 0 && Math.floor(tick / 4) % 2 === 0) return;
    var sx = Math.round(x),
      sy = Math.round(y + Math.sin(tick * 0.1) * 1.1);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(ship.dir, 1); // 随移动方向自动调头（右侧为船头）
    // 尖翘船头 + 船体
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(-19, -2, 37, 4);
    ctx.fillRect(16, -4, 6, 3); // 上翘船艏
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(-19, 2, 36, 4);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-17, 6, 32, 2); // 红吃水线
    // 舰桥偏船尾、视野朝船头
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(-11, -9, 17, 7);
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(-1, -7, 5, 3); // 前向驾驶窗
    ctx.fillRect(-8, -7, 4, 3);
    // 雷达桅杆
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(-5, -16, 2, 7);
    ctx.fillStyle = '#fde047';
    if (Math.floor(tick / 10) % 2 === 0) ctx.fillRect(-9, -16, 10, 2);else ctx.fillRect(-6, -16, 4, 2);
    // 船头单侧深水炸弹抛射炮
    ctx.fillStyle = '#475569';
    ctx.fillRect(10, -5, 6, 3);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(15, -5, 2, 2);
    // 船尾航迹浪花
    if (Math.abs(ship.vx) > 0.25) {
      ctx.fillStyle = tick % 6 < 3 ? '#ffffff' : '#bae6fd';
      ctx.fillRect(-24, 4, 5, 2);
    }
    ctx.restore();
  }
  function drawEnemy(e) {
    var sx = Math.round(e.x),
      sy = Math.round(e.y);
    if (e.kind === 'medusa') {
      // 经典 WinDepth 深海粉红水母
      ctx.fillStyle = e.flash > 0 ? '#ffffff' : '#f472b6';
      ctx.beginPath();
      ctx.arc(sx, sy - 2, 8, Math.PI, 0);
      ctx.fill();
      ctx.fillRect(sx - 8, sy - 2, 16, 4);
      ctx.fillStyle = '#fbcfe8';
      ctx.fillRect(sx - 4, sy - 6, 3, 2);
      ctx.fillRect(sx + 2, sy - 6, 3, 2);
      // 飘动触须
      ctx.fillStyle = '#ec4899';
      for (var t = -6; t <= 6; t += 4) {
        var sw = Math.round(Math.sin(tick * 0.14 + t) * 2);
        ctx.fillRect(sx + t, sy + 2, 2, 5);
        ctx.fillRect(sx + t + sw, sy + 7, 2, 4);
      }
      return;
    }
    var dir = e.vx >= 0 ? 1 : -1;
    var hw = Math.floor(e.w / 2),
      hh = Math.floor(e.h / 2);
    var colMap = {
      blue: ['#38bdf8', '#0284c7'],
      red: ['#f87171', '#dc2626'],
      heavy: ['#a78bfa', '#5b21b6'],
      gold: ['#fef08a', '#eab308']
    }[e.kind];
    var hiC = e.flash > 0 ? '#ffffff' : colMap[0];
    var loC = e.flash > 0 ? '#ffffff' : colMap[1];

    // 潜艇流线型双色壳体
    ctx.fillStyle = loC;
    ctx.fillRect(sx - hw + 3, sy - hh, e.w - 6, e.h);
    ctx.fillRect(sx - hw, sy - hh + 3, e.w, e.h - 6);
    ctx.fillStyle = hiC;
    ctx.fillRect(sx - hw + 4, sy - hh + 1, e.w - 8, Math.ceil(e.h * 0.45));
    // 指挥塔与潜望镜
    ctx.fillStyle = hiC;
    ctx.fillRect(sx - 5, sy - hh - 5, 10, 5);
    ctx.fillRect(sx + dir * 2, sy - hh - 8, 2, 3);
    ctx.fillRect(sx + dir * 3, sy - hh - 8, 3, 1);
    // 亮黄舷窗
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(sx - 8, sy - 1, 3, 3);
    ctx.fillRect(sx - 1, sy - 1, 3, 3);
    ctx.fillRect(sx + 6, sy - 1, 3, 3);
    // 尾部螺旋桨泡
    ctx.fillStyle = tick % 6 < 3 ? '#ffffff' : '#7dd3fc';
    ctx.fillRect(sx - dir * (hw + 3), sy - 2, 3, 4);
    // 装甲血条
    if (e.maxHp > 1) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(sx - 14, sy - hh - 11, 28, 3);
      ctx.fillStyle = '#4ade80';
      ctx.fillRect(sx - 14, sy - hh - 11, Math.round(28 * e.hp / e.maxHp), 3);
    }
  }
  function render() {
    ctx.save();
    if (shakeTimer > 0) ctx.translate((Math.random() - 0.5) * 5, (Math.random() - 0.5) * 5);

    // 1. 晴朗复古天空
    var skyG = ctx.createLinearGradient(0, 0, 0, SEA_Y);
    skyG.addColorStop(0, '#38bdf8');
    skyG.addColorStop(0.7, '#bae6fd');
    skyG.addColorStop(1, '#fef3c7');
    ctx.fillStyle = skyG;
    ctx.fillRect(0, 0, W, SEA_Y);

    // 云朵
    ctx.fillStyle = '#ffffff';
    clouds.forEach(function (cl) {
      var cx = Math.round(cl.x),
        cy = Math.round(cl.y);
      ctx.fillRect(cx, cy, cl.w, 8);
      ctx.fillRect(cx + 8, cy - 5, cl.w - 16, 5);
    });

    // 空中支援轰炸机
    if (plane) {
      var px = Math.round(plane.x),
        py = Math.round(plane.y),
        d = plane.vx >= 0 ? 1 : -1;
      ctx.fillStyle = '#475569';
      ctx.fillRect(px - 18, py - 3, 36, 6);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(px - 6, py - 7, 12, 14);
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(px - d * 17, py - 8, 5, 6);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(px + d * 10, py - 2, 5, 3);
    }

    // 2. 深海渐变 + 复古深度刻度线
    var seaG = ctx.createLinearGradient(0, SEA_Y, 0, H);
    seaG.addColorStop(0, '#0284c7');
    seaG.addColorStop(0.35, '#035388');
    seaG.addColorStop(0.75, '#082f49');
    seaG.addColorStop(1, '#021526');
    ctx.fillStyle = seaG;
    ctx.fillRect(0, SEA_Y, W, H - SEA_Y);

    // 水面波光
    for (var wx = 0; wx < W; wx += 12) {
      var wy = SEA_Y + (Math.floor((wx + tick * 0.8) / 12) % 2 === 0 ? 0 : 2);
      ctx.fillStyle = '#e0f2fe';
      ctx.fillRect(wx, wy, 7, 2);
    }

    // 海底沙岩
    ctx.fillStyle = '#1e293b';
    for (var rx = 0; rx < W; rx += 20) {
      var rh = 7 + rx * 17 % 9;
      ctx.fillRect(rx, H - rh, 20, rh);
    }

    // 3. 实体绘制
    drawWarship(ship.x, ship.y);

    // 深水炸弹（经典桶装深弹）
    charges.forEach(function (c) {
      var cx = Math.round(c.x),
        cy = Math.round(c.y);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(cx - 3, cy - 4, 6, 8);
      ctx.fillStyle = tick % 8 < 4 ? '#ef4444' : '#fde047';
      ctx.fillRect(cx - 2, cy - 1, 4, 2);
    });
    enemies.forEach(drawEnemy);

    // 敌方水雷 / 鱼雷 / 追踪导弹
    hazards.forEach(function (h) {
      var hx = Math.round(h.x),
        hy = Math.round(h.y);
      if (h.kind === 'mine') {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(hx - 4, hy - 4, 8, 8);
        ctx.fillStyle = tick % 10 < 5 ? '#ef4444' : '#fde047';
        ctx.fillRect(hx - 1, hy - 1, 2, 2);
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(hx - 6, hy, 2, 1);
        ctx.fillRect(hx + 4, hy, 2, 1);
        ctx.fillRect(hx, hy - 6, 1, 2);
        ctx.fillRect(hx, hy + 4, 1, 2);
      } else if (h.kind === 'homing') {
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(hx - 2, hy - 5, 4, 9);
        ctx.fillStyle = '#fde047';
        ctx.fillRect(hx - 1, hy - 6, 2, 2);
      } else {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(hx - 1, hy - 5, 3, 9);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(hx - 1, hy - 6, 3, 2);
      }
    });

    // 补给箱
    pickups.forEach(function (pk) {
      var px = Math.round(pk.x),
        py = Math.round(pk.y);
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(px - 6, py - 6, 12, 12);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 9px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(pk.kind === 'ammo' ? 'B' : '♥', px, py + 3);
    });

    // 连锁烈焰火球（亮白核心 → 金黄 → 橙红渐变，还原 WinDepth 标志性爆破！）
    fireballs.forEach(function (fb) {
      var a = fb.life / fb.maxLife;
      var g = ctx.createRadialGradient(fb.x, fb.y, 1, fb.x, fb.y, fb.r);
      g.addColorStop(0, 'rgba(255, 255, 255, ' + a + ')');
      g.addColorStop(0.4, 'rgba(253, 224, 71, ' + a * 0.92 + ')');
      g.addColorStop(0.75, 'rgba(249, 115, 22, ' + a * 0.78 + ')');
      g.addColorStop(1, 'rgba(220, 38, 38, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(fb.x, fb.y, fb.r, 0, Math.PI * 2);
      ctx.fill();
    });

    // 碎片与水花
    particles.forEach(function (pt) {
      ctx.fillStyle = pt.color;
      ctx.fillRect(Math.round(pt.x), Math.round(pt.y), pt.size, pt.size);
    });

    // 飘字分数 / CHAIN 连击提示
    ctx.font = 'bold 11px Consolas, "Microsoft YaHei", monospace';
    ctx.textAlign = 'center';
    popups.forEach(function (pp) {
      ctx.fillStyle = '#000';
      ctx.fillText(pp.txt, Math.round(pp.x) + 1, Math.round(pp.y) + 1);
      ctx.fillStyle = pp.color;
      ctx.fillText(pp.txt, Math.round(pp.x), Math.round(pp.y));
    });

    // 关卡 / 空中支援横幅
    if (bannerTimer > 0) {
      ctx.fillStyle = 'rgba(0, 0, 80, 0.78)';
      ctx.fillRect(80, 142, 320, 34);
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2;
      ctx.strokeRect(80, 142, 320, 34);
      ctx.font = 'bold 14px Consolas, "Microsoft YaHei", monospace';
      ctx.fillStyle = '#fde047';
      ctx.fillText(bannerText, W / 2, 164);
    }
    ctx.restore();
  }
  syncHud();
  function loop() {
    update();
    render();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
env.installKeyboardBoundary()
}
