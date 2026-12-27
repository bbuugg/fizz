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

  var W = 480,
    H = 680;
  var HI_KEY = 'onenav_raiden_hi';
  var canvas = document.getElementById('gameCanvas');
  var ctx = canvas.getContext('2d');
  var startOverlay = document.getElementById('startOverlay');
  var overOverlay = document.getElementById('overOverlay');
  var soundBtn = document.getElementById('soundBtn');
  var pauseBtn = document.getElementById('pauseBtn');
  var bombBtn = document.getElementById('bombBtn');
  var bombCntEl = document.getElementById('bombCntEl');
  var startStageSel = document.getElementById('startStageSel');

  // ==================== 8 大主题关卡配置 ====================
  var STAGES = [{
    name: '碧空海港',
    sub: 'COASTAL BASE',
    bg1: '#0a2e5c',
    bg2: '#0d4a8a',
    accent: '#38bdf8',
    ground: '#15803d',
    bossName: '海神号空母',
    bossHp: 1100,
    bossCol: '#0ea5e9'
  }, {
    name: '钢铁要塞',
    sub: 'IRON FORTRESS',
    bg1: '#1e293b',
    bg2: '#334155',
    accent: '#94a3b8',
    ground: '#475569',
    bossName: '铁壁鹰巨舰',
    bossHp: 1550,
    bossCol: '#64748b'
  }, {
    name: '沙漠峡谷',
    sub: 'RED CANYON',
    bg1: '#451a03',
    bg2: '#7c2d12',
    accent: '#fb923c',
    ground: '#9a3412',
    bossName: '赤沙蝎战车',
    bossHp: 2050,
    bossCol: '#f97316'
  }, {
    name: '暗夜雷云',
    sub: 'THUNDER STORM',
    bg1: '#0f172a',
    bg2: '#1e1b4b',
    accent: '#818cf8',
    ground: '#312e81',
    bossName: '宙斯盾母舰',
    bossHp: 2600,
    bossCol: '#6366f1'
  }, {
    name: '熔岩火山',
    sub: 'VOLCANO CORE',
    bg1: '#2a0808',
    bg2: '#5c1111',
    accent: '#f87171',
    ground: '#7f1d1d',
    bossName: '炼狱龙战舰',
    bossHp: 3200,
    bossCol: '#ef4444'
  }, {
    name: '冰霜极地',
    sub: 'FROZEN ORBIT',
    bg1: '#082f49',
    bg2: '#0c4a6e',
    accent: '#67e8f9',
    ground: '#bae6fd',
    bossName: '极光核棱镜',
    bossHp: 3900,
    bossCol: '#06b6d4'
  }, {
    name: '近地轨道',
    sub: 'SPACE STATION',
    bg1: '#030712',
    bg2: '#111827',
    accent: '#c084fc',
    ground: '#374151',
    bossName: '天穹眼轨道炮',
    bossHp: 4600,
    bossCol: '#a855f7'
  }, {
    name: '终极母星',
    sub: 'FINAL CORE',
    bg1: '#1a0526',
    bg2: '#090212',
    accent: '#f43f5e',
    ground: '#4c0519',
    bossName: '银河霸主旗舰',
    bossHp: 5800,
    bossCol: '#ec4899'
  }];

  // ==================== 街机 Web Audio 音效引擎 ====================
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
    o.type = t || 'sawtooth';
    o.frequency.setValueAtTime(f, now);
    if (endF) o.frequency.exponentialRampToValueAtTime(endF, now + d);
    g.gain.setValueAtTime(v || 0.06, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + d);
    o.connect(g);
    g.connect(ac.destination);
    o.start(now);
    o.stop(now + d);
  }
  function noiseBurst(dur, vol, freqStart) {
    var ac = getAC();
    if (!ac) return;
    var now = ac.currentTime;
    var len = Math.floor(ac.sampleRate * dur);
    var buf = ac.createBuffer(1, len, ac.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.4);
    var src = ac.createBufferSource();
    src.buffer = buf;
    var flt = ac.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(freqStart || 900, now);
    flt.frequency.exponentialRampToValueAtTime(80, now + dur);
    var g = ac.createGain();
    g.gain.setValueAtTime(vol || 0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(ac.destination);
    src.start(now);
  }
  var SFX = {
    vulcan: function () {
      tone(760, 0.04, 'square', 0.025, 280);
    },
    laser: function () {
      tone(1280, 0.06, 'sawtooth', 0.03, 520);
    },
    plasma: function () {
      tone(540 + Math.random() * 220, 0.05, 'triangle', 0.035, 980);
    },
    boomS: function () {
      noiseBurst(0.18, 0.12, 800);
      tone(140, 0.14, 'sine', 0.1, 45);
    },
    boomL: function () {
      noiseBurst(0.45, 0.24, 650);
      tone(110, 0.35, 'sine', 0.18, 32);
    },
    bomb: function () {
      noiseBurst(0.85, 0.32, 1100);
      tone(95, 0.65, 'sawtooth', 0.2, 24);
    },
    power: function () {
      tone(523, 0.07, 'triangle', 0.12);
      setTimeout(function () {
        tone(784, 0.08, 'triangle', 0.12);
      }, 60);
      setTimeout(function () {
        tone(1046, 0.12, 'triangle', 0.12);
      }, 120);
    },
    medal: function () {
      tone(1174, 0.06, 'sine', 0.08, 1568);
    },
    warn: function () {
      tone(440, 0.22, 'sawtooth', 0.11, 880);
    },
    clear: function () {
      [523, 659, 784, 1046, 1318].forEach(function (f, i) {
        setTimeout(function () {
          tone(f, 0.15, 'triangle', 0.12);
        }, i * 95);
      });
    }
  };

  // ==================== 游戏全局状态 ====================
  var state = 'start'; // start | playing | paused | gameover
  var score = 0;
  var hiScore = 0;
  try {
    hiScore = parseInt(localStorage.getItem(HI_KEY) || '0', 10) || 0;
  } catch (e) {}
  var stageIdx = 0;
  var loopCount = 1;
  var stageTime = 0;
  var stageDuration = 26; // 每关 26 秒道中后触发巨型 Boss 战！
  var bossSpawned = false;
  var boss = null;
  var bossDyingTimer = 0;
  var warningTimer = 0;
  var stageBanner = null;
  var shake = 0;
  var lightningFlash = 0;

  // 玩家战机
  var player = {
    x: W / 2,
    y: H - 96,
    vx: 0,
    tilt: 0,
    lives: 3,
    bombs: 3,
    weapon: 'red',
    // red | blue | purple
    wepLv: 1,
    // 1..6
    missile: null,
    // null | 'M' | 'H'
    misLv: 0,
    // 1..4
    invuln: 2.0,
    fireCD: 0,
    misCD: 0
  };
  var pBullets = [];
  var eBullets = [];
  var enemies = [];
  var items = [];
  var particles = [];
  var shockwaves = [];
  var popups = [];
  var plasmaBeams = []; // 紫色追踪闪电视觉链
  var bgProps = []; // 视差背景元素
  var turrets = []; // 地面炮台 / 海军炮艇
  var craters = []; // 击毁后留在地表的焦黑冒烟弹坑
  var fireballs = []; // 体积爆炸火球云
  var debris = []; // 旋转飞溅金属残骸
  var wingTrails = []; // 战机翼尖拉烟流光
  var turretTimer = 3.2;
  var comboCount = 0;
  var comboTimer = 0;
  var spawnTimer = 0;
  var carrierTimer = 8;
  var keys = {
    up: false,
    down: false,
    left: false,
    right: false
  };
  var pointerTarget = null;
  var controlMode = 'keyboard';
  function saveHi() {
    if (score > hiScore) {
      hiScore = score;
      try {
        localStorage.setItem(HI_KEY, String(hiScore));
      } catch (e) {}
    }
  }
  var bgScrollY = 0;
  function initBgProps() {
    bgProps = [];
    for (var i = 0; i < 46; i++) {
      bgProps.push({
        x: Math.random() * W,
        y: Math.random() * (H + 160) - 80,
        s: 1.5 + Math.random() * 4,
        spd: i < 8 ? 56 : i < 22 ? 95 + Math.random() * 35 : 155 + Math.random() * 75,
        layer: i < 8 ? 0 : i < 22 ? 1 : 2,
        w: 44 + Math.random() * 76,
        h: 34 + Math.random() * 58,
        seed: Math.random() * 10
      });
    }
  }
  initBgProps();
  function startStage(idx) {
    stageIdx = idx % STAGES.length;
    stageTime = 0;
    bossSpawned = false;
    boss = null;
    bossDyingTimer = 0;
    warningTimer = 0;
    eBullets = [];
    enemies = [];
    turrets = [];
    craters = [];
    spawnTimer = 0.8;
    turretTimer = 2.6;
    carrierTimer = 7.5;
    var st = STAGES[stageIdx];
    stageBanner = {
      title: 'STAGE ' + (stageIdx + 1) + (loopCount > 1 ? '-' + loopCount : ''),
      sub: st.name + ' · ' + st.sub,
      timer: 2.3
    };
    updateBombBtn();
  }
  function startNewGame() {
    score = 0;
    loopCount = 1;
    player = {
      x: W / 2,
      y: H - 96,
      vx: 0,
      tilt: 0,
      lives: 3,
      bombs: 3,
      weapon: 'red',
      wepLv: 1,
      missile: null,
      misLv: 0,
      invuln: 2.2,
      fireCD: 0,
      misCD: 0
    };
    pBullets = [];
    eBullets = [];
    enemies = [];
    items = [];
    turrets = [];
    craters = [];
    fireballs = [];
    debris = [];
    wingTrails = [];
    particles = [];
    shockwaves = [];
    popups = [];
    plasmaBeams = [];
    comboCount = 0;
    comboTimer = 0;
    startOverlay.classList.remove('show');
    overOverlay.classList.remove('show');
    state = 'playing';
    var chosen = parseInt(startStageSel.value, 10) || 0;
    startStage(chosen);
  }
  function updateBombBtn() {
    bombCntEl.textContent = player.bombs;
    bombBtn.disabled = state !== 'playing' || player.bombs <= 0;
  }

  // ==================== 特效工具（体积火球云 + 旋转金属残骸 + 冲击波） ====================
  function spawnExplosion(x, y, size, col) {
    shockwaves.push({
      x: x,
      y: y,
      r: 6,
      maxR: size * 2.2,
      col: col || '#fb923c',
      life: 0.36,
      maxLife: 0.36
    });
    // 体积火球烟云
    var puffs = Math.min(8, Math.max(3, Math.round(size / 7)));
    for (var p = 0; p < puffs; p++) {
      if (fireballs.length >= 90) break;
      var pa = Math.random() * Math.PI * 2;
      var pd = Math.random() * size * 0.45;
      var pr = size * (0.38 + Math.random() * 0.34);
      fireballs.push({
        x: x + Math.cos(pa) * pd,
        y: y + Math.sin(pa) * pd,
        vx: Math.cos(pa) * (18 + Math.random() * 35),
        vy: Math.sin(pa) * (18 + Math.random() * 35) - 14,
        r: pr,
        life: 0.42 + Math.random() * 0.25,
        maxLife: 0.67
      });
    }
    // 旋转金属残骸碎片
    var shards = Math.min(7, Math.round(size / 6));
    for (var s = 0; s < shards; s++) {
      if (debris.length >= 70) break;
      var sa = Math.random() * Math.PI * 2;
      var ssp = 65 + Math.random() * 160;
      debris.push({
        x: x,
        y: y,
        vx: Math.cos(sa) * ssp,
        vy: Math.sin(sa) * ssp,
        rot: Math.random() * 6,
        vrot: (Math.random() - 0.5) * 18,
        len: 4 + Math.random() * 5,
        col: s % 2 === 0 ? '#cbd5e1' : col || '#fb923c',
        life: 0.48 + Math.random() * 0.25,
        maxLife: 0.73
      });
    }
    var count = Math.round(size * 0.75);
    var cols = [col || '#fb923c', '#fde047', '#ffffff', '#ef4444'];
    for (var i = 0; i < count; i++) {
      if (particles.length >= 360) break;
      var a = Math.random() * Math.PI * 2;
      var sp = 40 + Math.random() * (size * 5.2);
      particles.push({
        x: x,
        y: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        r: 1.8 + Math.random() * (size * 0.14),
        col: cols[i % cols.length],
        life: 0.3 + Math.random() * 0.4,
        maxLife: 0.7
      });
    }
  }
  function addPopup(x, y, txt, col) {
    popups.push({
      x: x,
      y: y,
      txt: txt,
      col: col || '#fde047',
      life: 0.95
    });
  }

  // ==================== 全屏核爆清屏 (BOMB) ====================
  function triggerBomb() {
    if (state !== 'playing' || player.bombs <= 0) return;
    player.bombs--;
    player.invuln = Math.max(player.invuln, 2.2);
    shake = 0.55;
    SFX.bomb();
    updateBombBtn();

    // 3 层巨型冲击波
    shockwaves.push({
      x: player.x,
      y: player.y - 60,
      r: 20,
      maxR: 540,
      col: '#fef08a',
      life: 0.65,
      maxLife: 0.65
    });
    shockwaves.push({
      x: player.x,
      y: player.y - 60,
      r: 10,
      maxR: 460,
      col: '#fb923c',
      life: 0.78,
      maxLife: 0.78
    });
    shockwaves.push({
      x: player.x,
      y: player.y - 60,
      r: 5,
      maxR: 380,
      col: '#38bdf8',
      life: 0.52,
      maxLife: 0.52
    });

    // 清除全屏敌弹并化作光点
    for (var i = 0; i < eBullets.length; i++) {
      particles.push({
        x: eBullets[i].x,
        y: eBullets[i].y,
        vx: (Math.random() - 0.5) * 90,
        vy: (Math.random() - 0.5) * 90,
        r: 3,
        col: '#fef08a',
        life: 0.35,
        maxLife: 0.35
      });
    }
    eBullets = [];

    // 对全屏敌机、地面炮台与 Boss 造成巨额核爆伤害
    for (var e = enemies.length - 1; e >= 0; e--) {
      damageEnemy(enemies[e], 260);
    }
    for (var ti = turrets.length - 1; ti >= 0; ti--) {
      damageTurret(turrets[ti], 260);
    }
    if (boss && boss.hp > 0) {
      damageBoss(320);
      addPopup(boss.x, boss.y, 'NUCLEAR -320!', '#fef08a');
    }
  }

  // ==================== 玩家武器火力系统 ====================
  function fireWeapons() {
    var lv = player.wepLv;
    var px = player.x,
      py = player.y - 16;
    if (player.weapon === 'red') {
      // 经典红弹 · 火山散射炮（1 -> 7 道扇形火力）
      var count = Math.min(7, 1 + lv);
      var spread = 0.11 + lv * 0.015;
      for (var i = 0; i < count; i++) {
        var off = i - (count - 1) / 2;
        var ang = -Math.PI / 2 + off * spread;
        pBullets.push({
          type: 'red',
          x: px + off * 4,
          y: py,
          vx: Math.cos(ang) * 740,
          vy: Math.sin(ang) * 740,
          dmg: 14 + lv * 2,
          r: 4.5 + lv * 0.3
        });
      }
      SFX.vulcan();
    } else if (player.weapon === 'blue') {
      // 经典蓝弹 · 高能离子激光（超快高伤窄束）
      var beams = lv >= 5 ? 3 : lv >= 3 ? 2 : 1;
      for (var b = 0; b < beams; b++) {
        var bx = beams === 1 ? px : px + (b - (beams - 1) / 2) * 16;
        pBullets.push({
          type: 'blue',
          x: bx,
          y: py - 10,
          vx: 0,
          vy: -980,
          dmg: 22 + lv * 5,
          r: 5 + lv * 0.7,
          h: 36 + lv * 4
        });
      }
      SFX.laser();
    } else {
      // 经典紫弹 · 等离子追踪电弧（自动锁定最近敌机弯曲电击！）
      var target = findNearestTarget(px, py);
      var bolts = Math.min(3, 1 + Math.floor(lv / 2));
      for (var k = 0; k < bolts; k++) {
        var tx = target ? target.x : px + (k - (bolts - 1) / 2) * 50;
        var ty = target ? target.y : -10;
        plasmaBeams.push({
          x1: px + (k - (bolts - 1) / 2) * 8,
          y1: py,
          x2: tx,
          y2: ty,
          life: 0.11,
          w: 2.2 + lv * 0.4
        });
        if (target) {
          if (target === boss) damageBoss(14 + lv * 4);else if (target.isTurret) damageTurret(target, 14 + lv * 4);else damageEnemy(target, 14 + lv * 4);
          particles.push({
            x: tx,
            y: ty,
            vx: (Math.random() - 0.5) * 120,
            vy: (Math.random() - 0.5) * 120,
            r: 2.5,
            col: '#d8b4fe',
            life: 0.2,
            maxLife: 0.2
          });
        }
      }
      SFX.plasma();
    }
    // Lv.3+ 双侧浮游僚机同步发射副火力！
    if (lv >= 3) {
      var podNow = performance.now() * 0.006;
      [-34, 34].forEach(function (ox, idx) {
        var wx = player.x + ox + Math.sin(podNow + idx * Math.PI) * 3;
        var wy = player.y + 4;
        if (player.weapon === 'red') {
          pBullets.push({
            type: 'red',
            x: wx,
            y: wy - 8,
            vx: ox * 1.1,
            vy: -720,
            dmg: 11 + lv,
            r: 3.8
          });
        } else if (player.weapon === 'blue') {
          pBullets.push({
            type: 'blue',
            x: wx,
            y: wy - 12,
            vx: 0,
            vy: -960,
            dmg: 13 + lv * 2,
            r: 3.6,
            h: 26
          });
        } else {
          var pTgt = findNearestTarget(wx, wy);
          var ptx = pTgt ? pTgt.x : wx;
          var pty = pTgt ? pTgt.y : -10;
          plasmaBeams.push({
            x1: wx,
            y1: wy - 6,
            x2: ptx,
            y2: pty,
            life: 0.09,
            w: 1.8
          });
          if (pTgt) {
            if (pTgt === boss) damageBoss(8 + lv * 2);else if (pTgt.isTurret) damageTurret(pTgt, 8 + lv * 2);else damageEnemy(pTgt, 8 + lv * 2);
          }
        }
      });
    }
  }
  function fireMissiles() {
    if (!player.missile || player.misLv <= 0) return;
    var cnt = player.misLv >= 3 ? 4 : 2;
    for (var i = 0; i < cnt; i++) {
      var side = i % 2 === 0 ? -1 : 1;
      var tier = Math.floor(i / 2);
      pBullets.push({
        type: player.missile === 'H' ? 'homing' : 'nuclear',
        x: player.x + side * (16 + tier * 9),
        y: player.y + 4,
        vx: side * (player.missile === 'H' ? 120 : 25),
        vy: -260,
        dmg: player.missile === 'H' ? 24 + player.misLv * 5 : 42 + player.misLv * 8,
        r: 5.5
      });
    }
  }
  function findNearestTarget(x, y) {
    var best = null,
      bestD = 1e9;
    for (var i = 0; i < enemies.length; i++) {
      var e = enemies[i];
      if (e.hp <= 0 || e.y < 0) continue;
      var d = Math.hypot(e.x - x, e.y - y);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    for (var t = 0; t < turrets.length; t++) {
      var tr = turrets[t];
      if (tr.hp <= 0 || tr.y < 0) continue;
      var td = Math.hypot(tr.x - x, tr.y - y);
      if (td < bestD) {
        bestD = td;
        best = tr;
      }
    }
    if (boss && boss.hp > 0) {
      var bd = Math.hypot(boss.x - x, boss.y - y);
      if (bd < bestD) best = boss;
    }
    return best;
  }
  function spawnGroundTurret() {
    var tier = stageIdx + (loopCount - 1) * 4;
    var minX = stageIdx === 0 ? 96 : 68;
    var tx = minX + Math.random() * (W - minX - 68);
    turrets.push({
      isTurret: true,
      style: stageIdx === 0 ? 'boat' : stageIdx === 3 || stageIdx >= 5 ? 'prism' : 'bunker',
      x: tx,
      y: -32,
      r: 20,
      hp: 75 + tier * 20,
      maxHp: 75 + tier * 20,
      fireCD: 1.1 + Math.random() * 0.8,
      hitFlash: 0,
      score: 350
    });
  }
  function damageTurret(tr, dmg) {
    if (tr.hp <= 0) return;
    tr.hp -= dmg;
    tr.hitFlash = 0.08;
    if (tr.hp <= 0) {
      comboCount++;
      comboTimer = 3.2;
      var mult = 1 + Math.min(2, comboCount * 0.05);
      score += Math.round(tr.score * loopCount * mult);
      saveHi();
      spawnExplosion(tr.x, tr.y, 26, '#fb923c');
      SFX.boomL();
      craters.push({
        x: tr.x,
        y: tr.y,
        r: 19,
        smokeCD: 0.1
      });
      dropItem(tr.x, tr.y, 'medal');
    }
  }

  // ==================== 敌机与巨型 Boss 系统 ====================
  function spawnWave() {
    var tier = stageIdx + (loopCount - 1) * 4;
    var roll = Math.random();
    if (roll < 0.42) {
      // 5 架 V 字编队轻型战机
      var sx = 70 + Math.random() * (W - 140);
      for (var i = 0; i < 5; i++) {
        enemies.push({
          kind: 'scout',
          x: sx + (i - 2) * 30,
          y: -24 - Math.abs(i - 2) * 26,
          vx: sx > W / 2 ? -35 : 35,
          vy: 135 + tier * 6,
          hp: 24 + tier * 8,
          maxHp: 24 + tier * 8,
          r: 15,
          fireCD: 0.9 + Math.random() * 1.1,
          score: 150
        });
      }
    } else if (roll < 0.74) {
      // 2 架重型炮艇（扇形弹幕）
      for (var j = 0; j < 2; j++) {
        enemies.push({
          kind: 'heavy',
          x: j === 0 ? 120 : W - 120,
          y: -36,
          vx: j === 0 ? 28 : -28,
          vy: 72 + tier * 3,
          hp: 110 + tier * 24,
          maxHp: 110 + tier * 24,
          r: 24,
          fireCD: 0.8 + j * 0.4,
          score: 500
        });
      }
    } else {
      // 3 架高速拦截机（瞄准自机狙）
      for (var k = 0; k < 3; k++) {
        enemies.push({
          kind: 'ace',
          x: 90 + k * 150,
          y: -30 - k * 25,
          vx: 0,
          vy: 165 + tier * 7,
          hp: 45 + tier * 12,
          maxHp: 45 + tier * 12,
          r: 18,
          fireCD: 0.65,
          score: 300
        });
      }
    }
  }
  function spawnCarrier() {
    // 经典红色补给运输机（击毁必掉三色武器胶囊或导弹/炸弹）
    var fromLeft = Math.random() > 0.5;
    enemies.push({
      kind: 'carrier',
      x: fromLeft ? -30 : W + 30,
      y: 110 + Math.random() * 110,
      vx: fromLeft ? 95 : -95,
      vy: 18,
      hp: 80 + stageIdx * 18,
      maxHp: 80 + stageIdx * 18,
      r: 22,
      fireCD: 99,
      score: 400
    });
  }
  function spawnBoss() {
    var st = STAGES[stageIdx];
    var hpScale = 1 + (loopCount - 1) * 0.55;
    var maxHp = Math.round(st.bossHp * hpScale);
    boss = {
      x: W / 2,
      y: -90,
      targetY: 132,
      vx: 72 + stageIdx * 6,
      hp: maxHp,
      maxHp: maxHp,
      w: 156,
      h: 78,
      col: st.bossCol,
      name: st.bossName,
      styleIdx: stageIdx,
      patternTimer: 1.2,
      patternIdx: 0,
      laserMode: 'none',
      // none | charge | beam
      laserTimer: 0,
      hitFlash: 0
    };
  }
  function shootEnemyBullet(x, y, ang, spd, col, r) {
    eBullets.push({
      x: x,
      y: y,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd,
      col: col || '#fb7185',
      r: r || 4.5
    });
  }
  function dropItem(x, y, forceKind) {
    var kind = forceKind;
    if (!kind) {
      var r = Math.random();
      if (r < 0.52) kind = 'weapon';else if (r < 0.72) kind = 'M';else if (r < 0.90) kind = 'H';else kind = 'B';
    }
    items.push({
      kind: kind,
      x: x,
      y: y,
      vx: (Math.random() - 0.5) * 45,
      vy: 75,
      colorIdx: Math.floor(Math.random() * 3),
      // 0=red, 1=blue, 2=purple
      cycleTimer: 2.2
    });
  }
  function damageEnemy(e, dmg) {
    if (e.hp <= 0) return;
    e.hp -= dmg;
    e.hitFlash = 0.08;
    if (e.hp <= 0) {
      comboCount++;
      comboTimer = 3.2;
      var mult = 1 + Math.min(2, comboCount * 0.05);
      score += Math.round(e.score * loopCount * mult);
      saveHi();
      spawnExplosion(e.x, e.y, e.r * 1.15, e.kind === 'carrier' ? '#38bdf8' : '#fb923c');
      if (e.kind === 'heavy' || e.kind === 'carrier') SFX.boomL();else SFX.boomS();
      if (e.kind === 'carrier') {
        dropItem(e.x, e.y);
      } else if (e.kind === 'heavy') {
        if (Math.random() < 0.45) dropItem(e.x, e.y, 'medal');else if (Math.random() < 0.25) dropItem(e.x, e.y);
      }
    }
  }
  function damageBoss(dmg) {
    if (!boss || boss.hp <= 0) return;
    boss.hp -= dmg;
    boss.hitFlash = 0.06;
    if (boss.hp <= 0) {
      boss.hp = 0;
      bossDyingTimer = 1.65;
      eBullets = [];
      shake = 0.8;
      SFX.boomL();
      score += (3500 + stageIdx * 1000) * loopCount;
      saveHi();
      addPopup(boss.x, boss.y, 'BOSS DESTROYED!', '#fde047');
    }
  }
  function hurtPlayer() {
    if (player.invuln > 0) return;
    spawnExplosion(player.x, player.y, 34, '#ef4444');
    SFX.boomL();
    shake = 0.45;
    player.lives--;
    player.wepLv = Math.max(1, player.wepLv - 1);
    eBullets = [];
    if (player.lives <= 0) {
      state = 'gameover';
      saveHi();
      document.getElementById('overTitle').textContent = 'MISSION OVER';
      document.getElementById('overDesc').textContent = '到达第 ' + (stageIdx + 1) + ' 关（' + STAGES[stageIdx].name + '）· 得分 ' + score + ' · 最高 ' + hiScore;
      overOverlay.classList.add('show');
      updateBombBtn();
    } else {
      player.x = W / 2;
      player.y = H - 96;
      player.invuln = 2.6;
      player.bombs = Math.max(player.bombs, 2);
      updateBombBtn();
    }
  }

  // ==================== 主更新循环 ====================
  function update(dt) {
    if (shake > 0) shake = Math.max(0, shake - dt);
    if (lightningFlash > 0) lightningFlash = Math.max(0, lightningFlash - dt * 3);
    if (stageBanner) {
      stageBanner.timer -= dt;
      if (stageBanner.timer <= 0) stageBanner = null;
    }

    // 视差背景滚动
    bgScrollY = (bgScrollY + 64 * dt) % 160;
    for (var bi = 0; bi < bgProps.length; bi++) {
      var bp = bgProps[bi];
      bp.y += bp.spd * dt;
      if (bp.y > H + 80) {
        bp.y = -80;
        bp.x = Math.random() * W;
      }
    }
    // 第 4 关暗夜雷云偶发闪电
    if (stageIdx === 3 && Math.random() < dt * 0.35) lightningFlash = 0.65;
    for (var pi = particles.length - 1; pi >= 0; pi--) {
      var pt = particles[pi];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.life -= dt;
      if (pt.life <= 0) particles.splice(pi, 1);
    }
    for (var si = shockwaves.length - 1; si >= 0; si--) {
      var sw = shockwaves[si];
      sw.life -= dt;
      sw.r = sw.maxR * (1 - sw.life / sw.maxLife);
      if (sw.life <= 0) shockwaves.splice(si, 1);
    }
    for (var fi = popups.length - 1; fi >= 0; fi--) {
      popups[fi].y -= 32 * dt;
      popups[fi].life -= dt;
      if (popups[fi].life <= 0) popups.splice(fi, 1);
    }
    for (var li = plasmaBeams.length - 1; li >= 0; li--) {
      plasmaBeams[li].life -= dt;
      if (plasmaBeams[li].life <= 0) plasmaBeams.splice(li, 1);
    }
    for (var fbi = fireballs.length - 1; fbi >= 0; fbi--) {
      var fb = fireballs[fbi];
      fb.x += fb.vx * dt;
      fb.y += fb.vy * dt;
      fb.r += 22 * dt;
      fb.life -= dt;
      if (fb.life <= 0) fireballs.splice(fbi, 1);
    }
    for (var dbi = debris.length - 1; dbi >= 0; dbi--) {
      var db = debris[dbi];
      db.x += db.vx * dt;
      db.y += db.vy * dt;
      db.vy += 180 * dt;
      db.rot += db.vrot * dt;
      db.life -= dt;
      if (db.life <= 0) debris.splice(dbi, 1);
    }
    for (var wti = wingTrails.length - 1; wti >= 0; wti--) {
      wingTrails[wti].y += 140 * dt;
      wingTrails[wti].life -= dt;
      if (wingTrails[wti].life <= 0) wingTrails.splice(wti, 1);
    }
    for (var cri = craters.length - 1; cri >= 0; cri--) {
      var cr = craters[cri];
      cr.y += 64 * dt;
      cr.smokeCD -= dt;
      if (cr.smokeCD <= 0 && particles.length < 350) {
        cr.smokeCD = 0.16;
        particles.push({
          x: cr.x + (Math.random() - 0.5) * 10,
          y: cr.y,
          vx: (Math.random() - 0.5) * 18,
          vy: -28,
          r: 4.5,
          col: '#475569',
          life: 0.45,
          maxLife: 0.45
        });
      }
      if (cr.y > H + 40) craters.splice(cri, 1);
    }
    if (comboTimer > 0) {
      comboTimer -= dt;
      if (comboTimer <= 0) comboCount = 0;
    }
    if (state !== 'playing') return;

    // 玩家移动与机翼倾斜
    var prevX = player.x;
    var kSpd = 320;
    if (controlMode === 'keyboard') {
      if (keys.left) player.x -= kSpd * dt;
      if (keys.right) player.x += kSpd * dt;
      if (keys.up) player.y -= kSpd * dt;
      if (keys.down) player.y += kSpd * dt;
    } else if (pointerTarget) {
      player.x += (pointerTarget.x - player.x) * Math.min(1, dt * 20);
      player.y += (pointerTarget.y - player.y) * Math.min(1, dt * 20);
    }
    player.x = Math.max(20, Math.min(W - 20, player.x));
    player.y = Math.max(40, Math.min(H - 26, player.y));
    var targetTilt = Math.max(-1, Math.min(1, (player.x - prevX) * 0.25));
    player.tilt += (targetTilt - player.tilt) * Math.min(1, dt * 14);
    if (player.invuln > 0) player.invuln = Math.max(0, player.invuln - dt);

    // 翼尖流光拉烟轨迹
    if (wingTrails.length < 60) {
      var wSpan = 22 * (1 - Math.abs(player.tilt) * 0.15);
      var wtCol = player.wepLv >= 6 ? '#fde047' : player.weapon === 'blue' ? '#38bdf8' : player.weapon === 'purple' ? '#c084fc' : '#fb923c';
      wingTrails.push({
        x1: player.x - wSpan,
        x2: player.x + wSpan,
        y: player.y + 13,
        col: wtCol,
        life: 0.24,
        maxLife: 0.24
      });
    }

    // 自动连射主武器 + 副武器导弹
    player.fireCD -= dt;
    if (player.fireCD <= 0) {
      player.fireCD = player.weapon === 'blue' ? 0.105 : player.weapon === 'purple' ? 0.095 : 0.115;
      fireWeapons();
    }
    if (player.missile) {
      player.misCD -= dt;
      if (player.misCD <= 0) {
        player.misCD = 0.55;
        fireMissiles();
      }
    }

    // 关卡进度 & 刷怪 & Boss 预警
    if (!bossSpawned) {
      stageTime += dt;
      spawnTimer -= dt;
      if (spawnTimer <= 0 && stageTime < stageDuration - 2) {
        spawnWave();
        spawnTimer = Math.max(1.2, 2.35 - stageIdx * 0.12);
      }
      turretTimer -= dt;
      if (turretTimer <= 0 && stageTime < stageDuration - 3) {
        spawnGroundTurret();
        turretTimer = 3.4;
      }
      carrierTimer -= dt;
      if (carrierTimer <= 0) {
        spawnCarrier();
        carrierTimer = 10.5;
      }
      if (stageTime >= stageDuration) {
        bossSpawned = true;
        warningTimer = 2.4;
        SFX.warn();
        setTimeout(function () {
          if (state === 'playing') SFX.warn();
        }, 700);
        setTimeout(function () {
          if (state === 'playing') SFX.warn();
        }, 1400);
      }
    } else if (warningTimer > 0) {
      warningTimer -= dt;
      if (warningTimer <= 0) spawnBoss();
    }

    // Boss 死亡连环大爆炸演艺 -> 自动进入下一关
    if (boss && bossDyingTimer > 0) {
      bossDyingTimer -= dt;
      if (Math.random() < dt * 11) {
        spawnExplosion(boss.x + (Math.random() - 0.5) * boss.w, boss.y + (Math.random() - 0.5) * boss.h, 24 + Math.random() * 20, '#fde047');
        SFX.boomS();
      }
      if (bossDyingTimer <= 0) {
        spawnExplosion(boss.x, boss.y, 75, '#fef08a');
        SFX.clear();
        boss = null;
        var nextIdx = stageIdx + 1;
        if (nextIdx >= STAGES.length) {
          nextIdx = 0;
          loopCount++;
        }
        startStage(nextIdx);
      }
    }

    // 玩家子弹更新
    for (var i = pBullets.length - 1; i >= 0; i--) {
      var b = pBullets[i];
      if (b.type === 'homing') {
        var tgt = findNearestTarget(b.x, b.y);
        if (tgt) {
          var ang = Math.atan2(tgt.y - b.y, tgt.x - b.x);
          b.vx += (Math.cos(ang) * 460 - b.vx) * Math.min(1, dt * 7);
          b.vy += (Math.sin(ang) * 460 - b.vy) * Math.min(1, dt * 7);
        } else {
          b.vy -= 420 * dt;
        }
        if (Math.random() < 0.45) particles.push({
          x: b.x,
          y: b.y + 4,
          vx: 0,
          vy: 40,
          r: 2,
          col: '#cbd5e1',
          life: 0.2,
          maxLife: 0.2
        });
      } else if (b.type === 'nuclear') {
        b.vy -= 520 * dt;
        if (Math.random() < 0.5) particles.push({
          x: b.x,
          y: b.y + 5,
          vx: 0,
          vy: 50,
          r: 2.4,
          col: '#fb923c',
          life: 0.2,
          maxLife: 0.2
        });
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.y < -40 || b.y > H + 40 || b.x < -40 || b.x > W + 40) {
        pBullets.splice(i, 1);
        continue;
      }
      var hit = false;
      for (var ei = enemies.length - 1; ei >= 0; ei--) {
        var en = enemies[ei];
        if (en.hp <= 0) continue;
        if (Math.hypot(b.x - en.x, b.y - en.y) <= en.r + b.r) {
          damageEnemy(en, b.dmg);
          if (b.type === 'nuclear') spawnExplosion(b.x, b.y, 26, '#fb923c');else particles.push({
            x: b.x,
            y: b.y,
            vx: (Math.random() - 0.5) * 90,
            vy: 50,
            r: 2,
            col: '#fef08a',
            life: 0.16,
            maxLife: 0.16
          });
          hit = true;
          break;
        }
      }
      if (!hit) {
        for (var ti2 = turrets.length - 1; ti2 >= 0; ti2--) {
          var tr2 = turrets[ti2];
          if (tr2.hp <= 0) continue;
          if (Math.hypot(b.x - tr2.x, b.y - tr2.y) <= tr2.r + b.r) {
            damageTurret(tr2, b.dmg);
            if (b.type === 'nuclear') spawnExplosion(b.x, b.y, 24, '#fb923c');
            hit = true;
            break;
          }
        }
      }
      if (!hit && boss && boss.hp > 0) {
        if (Math.abs(b.x - boss.x) <= boss.w * 0.48 && Math.abs(b.y - boss.y) <= boss.h * 0.48) {
          damageBoss(b.dmg);
          if (b.type === 'nuclear') spawnExplosion(b.x, b.y, 22, '#fb923c');else particles.push({
            x: b.x,
            y: b.y,
            vx: (Math.random() - 0.5) * 90,
            vy: 60,
            r: 2,
            col: '#7dd3fc',
            life: 0.15,
            maxLife: 0.15
          });
          hit = true;
        }
      }
      if (hit) pBullets.splice(i, 1);
    }

    // 敌机更新
    for (var e = enemies.length - 1; e >= 0; e--) {
      var en = enemies[e];
      if (en.hp <= 0) {
        enemies.splice(e, 1);
        continue;
      }
      en.x += en.vx * dt;
      en.y += en.vy * dt;
      if (en.hitFlash > 0) en.hitFlash -= dt;
      if (en.y > H + 50 || en.x < -80 || en.x > W + 80) {
        enemies.splice(e, 1);
        continue;
      }

      // 敌机开火
      en.fireCD -= dt;
      if (en.fireCD <= 0 && en.y > 20 && en.y < H - 150) {
        var bSpd = 185 + stageIdx * 14 + (loopCount - 1) * 30;
        var aim = Math.atan2(player.y - en.y, player.x - en.x);
        if (en.kind === 'heavy') {
          for (var s = -2; s <= 2; s++) shootEnemyBullet(en.x, en.y + 12, aim + s * 0.24, bSpd, '#fb923c', 5);
          en.fireCD = 1.65;
        } else if (en.kind === 'ace') {
          shootEnemyBullet(en.x, en.y + 10, aim, bSpd * 1.15, '#f43f5e', 4.5);
          en.fireCD = 1.2;
        } else if (en.kind === 'scout') {
          shootEnemyBullet(en.x, en.y + 8, aim, bSpd * 0.9, '#fde047', 4);
          en.fireCD = 1.9;
        }
      }
      if (Math.hypot(en.x - player.x, en.y - player.y) < en.r + 9) {
        damageEnemy(en, 60);
        hurtPlayer();
        if (state !== 'playing') return;
      }
    }

    // 地面装甲炮台更新
    for (var trI = turrets.length - 1; trI >= 0; trI--) {
      var tr = turrets[trI];
      if (tr.hp <= 0) {
        turrets.splice(trI, 1);
        continue;
      }
      tr.y += 64 * dt;
      if (tr.hitFlash > 0) tr.hitFlash -= dt;
      if (tr.y > H + 40) {
        turrets.splice(trI, 1);
        continue;
      }
      tr.fireCD -= dt;
      if (tr.fireCD <= 0 && tr.y > 35 && tr.y < H - 170) {
        var tAim = Math.atan2(player.y - tr.y, player.x - tr.x);
        var tSpd = 170 + stageIdx * 12;
        shootEnemyBullet(tr.x, tr.y, tAim - 0.12, tSpd, '#38bdf8', 4.2);
        shootEnemyBullet(tr.x, tr.y, tAim + 0.12, tSpd, '#38bdf8', 4.2);
        tr.fireCD = 2.0;
      }
    }

    // Boss AI 与多阶段炫酷弹幕 + 巨型主炮蓄力激光束
    if (boss && boss.hp > 0) {
      if (boss.hitFlash > 0) boss.hitFlash -= dt;
      if (boss.y < boss.targetY) {
        boss.y += 85 * dt;
      } else {
        var rage = boss.hp < boss.maxHp * 0.45;
        // 蓄力与发射巨型主炮期间减缓横移
        var moveScale = boss.laserMode === 'beam' ? 0.25 : boss.laserMode === 'charge' ? 0.4 : 1;
        boss.x += boss.vx * moveScale * dt;
        if (boss.x < 92) {
          boss.x = 92;
          boss.vx = Math.abs(boss.vx);
        }
        if (boss.x > W - 92) {
          boss.x = W - 92;
          boss.vx = -Math.abs(boss.vx);
        }
        if (boss.laserMode === 'charge') {
          boss.laserTimer -= dt;
          // 向主炮口吸聚能量粒子
          if (particles.length < 350) {
            var ca = Math.random() * Math.PI * 2;
            particles.push({
              x: boss.x + Math.cos(ca) * 52,
              y: boss.y + 34 + Math.sin(ca) * 52,
              vx: -Math.cos(ca) * 145,
              vy: -Math.sin(ca) * 145,
              r: 3,
              col: '#fef08a',
              life: 0.34,
              maxLife: 0.34
            });
          }
          if (boss.laserTimer <= 0) {
            boss.laserMode = 'beam';
            boss.laserTimer = 1.05;
            shake = 0.45;
            SFX.bomb();
          }
        } else if (boss.laserMode === 'beam') {
          boss.laserTimer -= dt;
          // 巨型主炮激光柱伤害判定
          if (player.y > boss.y + 24 && Math.abs(player.x - boss.x) < 22) {
            hurtPlayer();
            if (state !== 'playing') return;
          }
          if (boss.laserTimer <= 0) {
            boss.laserMode = 'none';
            boss.patternTimer = 0.7;
          }
        } else {
          boss.patternTimer -= dt;
          if (boss.patternTimer <= 0) {
            var bSpd = 195 + stageIdx * 12 + (rage ? 35 : 0);
            var pat = boss.patternIdx % 4;
            boss.patternIdx++;
            if (pat === 0) {
              var cnt = rage ? 16 : 12;
              var rot = performance.now() * 0.002;
              for (var c = 0; c < cnt; c++) {
                shootEnemyBullet(boss.x, boss.y + 14, rot + c / cnt * Math.PI * 2, bSpd * 0.9, boss.col, 5);
              }
              boss.patternTimer = rage ? 0.72 : 1.05;
            } else if (pat === 1) {
              var aimL = Math.atan2(player.y - boss.y, player.x - (boss.x - 48));
              var aimR = Math.atan2(player.y - boss.y, player.x - (boss.x + 48));
              for (var f = -2; f <= 2; f++) {
                shootEnemyBullet(boss.x - 48, boss.y + 20, aimL + f * 0.18, bSpd, '#fde047', 4.5);
                shootEnemyBullet(boss.x + 48, boss.y + 20, aimR + f * 0.18, bSpd, '#fde047', 4.5);
              }
              boss.patternTimer = rage ? 0.85 : 1.25;
            } else if (pat === 2) {
              var aimC = Math.atan2(player.y - boss.y, player.x - boss.x);
              for (var m = -1; m <= 1; m++) {
                shootEnemyBullet(boss.x, boss.y + 28, aimC + m * 0.12, bSpd * 1.25, '#f43f5e', 5.5);
              }
              boss.patternTimer = rage ? 0.65 : 0.95;
            } else {
              // 第 4 拍：蓄力发射毁天灭地主激光束！
              boss.laserMode = 'charge';
              boss.laserTimer = 0.95;
              SFX.warn();
            }
          }
        }
      }
    }

    // 敌弹更新（雷电小判定点 r=6，精准擦弹手感！）
    for (var eb = eBullets.length - 1; eb >= 0; eb--) {
      var u = eBullets[eb];
      if (!u) continue;
      u.x += u.vx * dt;
      u.y += u.vy * dt;
      if (u.y > H + 20 || u.y < -20 || u.x < -20 || u.x > W + 20) {
        eBullets.splice(eb, 1);
        continue;
      }
      if (Math.hypot(u.x - player.x, u.y - player.y) < u.r + 5) {
        eBullets.splice(eb, 1);
        hurtPlayer();
        break; // hurtPlayer() 会清空全屏 eBullets，必须立即跳出循环防止越界崩溃
      }
    }

    // 道具胶囊更新（武器胶囊每 2.2 秒红/蓝/紫自动变色！）
    var wepMap = ['red', 'blue', 'purple'];
    for (var ii = items.length - 1; ii >= 0; ii--) {
      var it = items[ii];
      it.x += it.vx * dt;
      it.y += it.vy * dt;
      if (it.x < 20 || it.x > W - 20) it.vx = -it.vx;
      if (it.kind === 'weapon') {
        it.cycleTimer -= dt;
        if (it.cycleTimer <= 0) {
          it.cycleTimer = 2.2;
          it.colorIdx = (it.colorIdx + 1) % 3;
        }
      }
      if (it.y > H + 26) {
        items.splice(ii, 1);
        continue;
      }
      if (Math.hypot(it.x - player.x, it.y - player.y) < 26) {
        if (it.kind === 'weapon') {
          var picked = wepMap[it.colorIdx];
          if (player.weapon === picked) {
            player.wepLv = Math.min(6, player.wepLv + 1);
            addPopup(player.x, player.y - 24, 'POWER UP Lv.' + player.wepLv, '#fde047');
          } else {
            player.weapon = picked;
            var wName = picked === 'red' ? '红·散射火炮' : picked === 'blue' ? '蓝·离子激光' : '紫·追踪闪电';
            addPopup(player.x, player.y - 24, wName, '#7dd3fc');
          }
          score += 500;
          SFX.power();
        } else if (it.kind === 'M' || it.kind === 'H') {
          player.missile = it.kind;
          player.misLv = Math.min(4, player.misLv + 1);
          addPopup(player.x, player.y - 24, (it.kind === 'H' ? '追踪导弹' : '重型核弹') + ' Lv.' + player.misLv, '#86efac');
          score += 500;
          SFX.power();
        } else if (it.kind === 'B') {
          player.bombs = Math.min(6, player.bombs + 1);
          updateBombBtn();
          addPopup(player.x, player.y - 24, '💣 核爆 +1', '#fca5a5');
          SFX.power();
        } else if (it.kind === 'medal') {
          score += 1000 * loopCount;
          addPopup(player.x, player.y - 24, '🏅 +1000', '#fde047');
          SFX.medal();
        }
        saveHi();
        items.splice(ii, 1);
      }
    }
  }

  // ==================== 炫酷街机画面渲染（高精度战机 / 8 大地貌 / 科幻 HUD） ====================
  function drawBackground() {
    var st = STAGES[stageIdx];
    var now = performance.now() * 0.001;
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, st.bg1);
    g.addColorStop(1, st.bg2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // 1. 各关专属精细地表纹理层
    ctx.save();
    if (stageIdx === 0) {
      // 碧空海港：动态深海波浪、海面阳光碎钻波光 + 左侧海港飞行甲板栈桥
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.14)';
      ctx.lineWidth = 1.2;
      for (var wy = bgScrollY % 32 - 32; wy < H + 32; wy += 32) {
        ctx.beginPath();
        for (var wx = 0; wx <= W; wx += 24) {
          var sy = wy + Math.sin(wx * 0.05 + now * 2.2) * 3.5;
          if (wx === 0) ctx.moveTo(wx, sy);else ctx.lineTo(wx, sy);
        }
        ctx.stroke();
      }
      // 海面微光白浪纹
      for (var gl = 0; gl < 10; gl++) {
        var gp = bgProps[gl];
        var glintA = 0.12 + 0.12 * Math.sin(now * 3 + gl);
        ctx.fillStyle = 'rgba(224, 242, 254,' + glintA.toFixed(2) + ')';
        ctx.fillRect(gp.x - 10, gp.y, 20, 2);
      }
      // 左侧海港军用起降栈桥（带跑道虚线与停机坪标识）
      ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
      ctx.fillRect(0, 0, 62, H);
      ctx.fillStyle = '#334155';
      ctx.fillRect(0, 0, 54, H);
      ctx.fillStyle = '#475569';
      ctx.fillRect(50, 0, 4, H);
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.45)';
      ctx.lineWidth = 2;
      ctx.setLineDash([14, 12]);
      ctx.lineDashOffset = -bgScrollY * 2;
      ctx.beginPath();
      ctx.moveTo(25, 0);
      ctx.lineTo(25, H);
      ctx.stroke();
      ctx.setLineDash([]);
      for (var py0 = bgScrollY % 160 - 160; py0 < H + 160; py0 += 160) {
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.5)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(25, py0 + 80, 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(56, 189, 248, 0.75)';
        ctx.beginPath();
        ctx.arc(48, py0 + 24, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (stageIdx === 1) {
      // 钢铁要塞：装甲甲板格栅 + 发光能量沟槽
      var step1 = 80;
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(W * 0.36, 0, W * 0.28, H);
      // 沟槽能量管线
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(W * 0.42, 0);
      ctx.lineTo(W * 0.42, H);
      ctx.moveTo(W * 0.58, 0);
      ctx.lineTo(W * 0.58, H);
      ctx.stroke();
      for (var fy = bgScrollY % step1 - step1; fy < H + step1; fy += step1) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(8, fy, W * 0.28 - 8, step1 - 4);
        ctx.strokeRect(W * 0.64, fy, W * 0.36 - 8, step1 - 4);
        // 装甲铆钉与散热栅
        ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
        ctx.fillRect(24, fy + 16, 46, 14);
        ctx.fillRect(W - 72, fy + 36, 46, 14);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.fillRect(W * 0.46, fy + 24, W * 0.08, 5);
      }
    } else if (stageIdx === 2) {
      // 沙漠峡谷：左右蜿蜒红岩峭壁 + 沙丘波纹
      ctx.strokeStyle = 'rgba(251, 146, 60, 0.16)';
      ctx.lineWidth = 2;
      for (var dy = bgScrollY % 40 - 40; dy < H + 40; dy += 40) {
        ctx.beginPath();
        ctx.moveTo(60, dy);
        ctx.quadraticCurveTo(W * 0.5, dy + 18, W - 60, dy - 6);
        ctx.stroke();
      }
      ctx.fillStyle = '#9a3412';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      for (var cy1 = 0; cy1 <= H; cy1 += 40) {
        ctx.lineTo(54 + Math.sin((cy1 - bgScrollY) * 0.025) * 24, cy1);
      }
      ctx.lineTo(0, H);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(W, 0);
      for (var cy2 = 0; cy2 <= H; cy2 += 40) {
        ctx.lineTo(W - 54 + Math.cos((cy2 - bgScrollY) * 0.025) * 24, cy2);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fill();
    } else if (stageIdx === 4) {
      // 熔岩火山：炽热岩浆河蜿蜒流淌 + 龟裂玄武岩
      ctx.lineCap = 'round';
      for (var rIdx = -1; rIdx <= 1; rIdx += 2) {
        ctx.strokeStyle = 'rgba(249, 115, 22, 0.35)';
        ctx.lineWidth = 26;
        ctx.beginPath();
        for (var ly = 0; ly <= H; ly += 32) {
          var lx = W * 0.5 + rIdx * 115 + Math.sin((ly - bgScrollY * 2) * 0.022 + rIdx) * 34;
          if (ly === 0) ctx.moveTo(lx, ly);else ctx.lineTo(lx, ly);
        }
        ctx.stroke();
        ctx.strokeStyle = 'rgba(254, 240, 138, 0.48)';
        ctx.lineWidth = 8;
        ctx.stroke();
      }
    } else if (stageIdx === 5) {
      // 冰霜极地：冰川裂隙与晶莹浮冰
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.22)';
      ctx.lineWidth = 1.5;
      for (var iy = bgScrollY % 80 - 80; iy < H + 80; iy += 80) {
        ctx.beginPath();
        ctx.moveTo(0, iy);
        ctx.lineTo(W * 0.35, iy + 22);
        ctx.lineTo(W * 0.68, iy + 8);
        ctx.lineTo(W, iy + 30);
        ctx.stroke();
      }
      for (var i5 = 0; i5 < 8; i5++) {
        var ice = bgProps[i5];
        ctx.fillStyle = 'rgba(186, 230, 253, 0.16)';
        ctx.beginPath();
        ctx.moveTo(ice.x, ice.y - ice.h * 0.5);
        ctx.lineTo(ice.x + ice.w * 0.5, ice.y);
        ctx.lineTo(ice.x, ice.y + ice.h * 0.5);
        ctx.lineTo(ice.x - ice.w * 0.5, ice.y);
        ctx.closePath();
        ctx.fill();
      }
    } else if (stageIdx >= 6) {
      // 近地轨道 / 终极母星：绚丽星云光晕 + 赛博轨道桁架
      var neb = ctx.createRadialGradient(W * 0.72, H * 0.32, 10, W * 0.72, H * 0.32, 260);
      neb.addColorStop(0, stageIdx === 7 ? 'rgba(244, 63, 94, 0.26)' : 'rgba(168, 85, 247, 0.25)');
      neb.addColorStop(0.5, 'rgba(56, 189, 248, 0.1)');
      neb.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = neb;
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = stageIdx === 7 ? 'rgba(244, 63, 94, 0.16)' : 'rgba(192, 132, 252, 0.15)';
      ctx.lineWidth = 1.2;
      for (var gy = bgScrollY % 40 - 40; gy < H + 40; gy += 40) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(W, gy);
        ctx.stroke();
      }
      for (var gx = 40; gx < W; gx += 80) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, H);
        ctx.stroke();
      }
    }
    ctx.restore();

    // 2. 中高层视差云团 / 星尘 / 火星微粒
    for (var i = 8; i < bgProps.length; i++) {
      var bp = bgProps[i];
      if (bp.layer === 1) {
        if (stageIdx <= 3) {
          // 高空立体半透明云朵 + 地面云影
          ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
          ctx.beginPath();
          ctx.arc(bp.x + 18, bp.y + 22, bp.s * 5.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = stageIdx === 3 ? 'rgba(148, 163, 184, 0.18)' : 'rgba(255, 255, 255, 0.16)';
          ctx.beginPath();
          ctx.arc(bp.x, bp.y, bp.s * 5.4, 0, Math.PI * 2);
          ctx.arc(bp.x + bp.s * 3.8, bp.y + 4, bp.s * 4.1, 0, Math.PI * 2);
          ctx.arc(bp.x - bp.s * 3.6, bp.y + 5, bp.s * 3.8, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = st.accent;
          ctx.globalAlpha = 0.22;
          ctx.beginPath();
          ctx.arc(bp.x, bp.y, bp.s * 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        ctx.globalAlpha = stageIdx >= 6 ? 0.75 : 0.35;
        ctx.fillStyle = stageIdx === 4 ? '#fde047' : stageIdx === 2 ? '#fed7aa' : '#ffffff';
        ctx.fillRect(bp.x, bp.y, bp.s * 0.6, stageIdx === 3 ? bp.s * 4.5 : bp.s * 1.8);
      }
    }
    ctx.globalAlpha = 1;

    // 第 4 关暗夜雷云：撕裂夜空的锯齿闪电束
    if (lightningFlash > 0) {
      ctx.fillStyle = 'rgba(224, 231, 255,' + lightningFlash * 0.3 + ')';
      ctx.fillRect(0, 0, W, H);
      if (lightningFlash > 0.35) {
        ctx.save();
        ctx.strokeStyle = '#e0e7ff';
        ctx.shadowColor = '#818cf8';
        ctx.shadowBlur = 18;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        var lx0 = 90 + Math.floor(now * 7) * 97 % (W - 180);
        ctx.moveTo(lx0, 0);
        for (var seg = 1; seg <= 8; seg++) {
          ctx.lineTo(lx0 + Math.sin(seg * 3.7 + now * 20) * 36, seg * (H / 8));
        }
        ctx.stroke();
        ctx.restore();
      }
    }
  }
  function drawPlayer() {
    if (state === 'gameover') return;
    if (player.invuln > 0 && Math.floor(performance.now() / 70) % 2 === 0) return;
    var now = performance.now() * 0.006;

    // 1. 战机地面平行投影（经典街机纵深感）
    ctx.save();
    ctx.translate(player.x + 22, player.y + 26);
    ctx.scale((1 - Math.abs(player.tilt) * 0.14) * 0.72, 0.72);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    ctx.beginPath();
    ctx.moveTo(0, -24);
    ctx.lineTo(8, -6);
    ctx.lineTo(26, 9);
    ctx.lineTo(7, 13);
    ctx.lineTo(0, 20);
    ctx.lineTo(-7, 13);
    ctx.lineTo(-26, 9);
    ctx.lineTo(-8, -6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 2. Lv.3+ 自动解锁双侧浮游僚机 (Wingman Pods)
    if (player.wepLv >= 3) {
      var podCols = {
        red: '#fb923c',
        blue: '#38bdf8',
        purple: '#c084fc'
      };
      var pCol = podCols[player.weapon] || '#38bdf8';
      [-34, 34].forEach(function (ox, idx) {
        var px = player.x + ox + Math.sin(now + idx * Math.PI) * 3;
        var py = player.y + 4 + Math.cos(now + idx * Math.PI) * 2.5;
        ctx.save();
        ctx.translate(px, py);
        ctx.fillStyle = pCol;
        ctx.shadowColor = pCol;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.moveTo(0, -9);
        ctx.lineTo(6, 3);
        ctx.lineTo(0, 8);
        ctx.lineTo(-6, 3);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
    }

    // 3. 雷电 MK-II 精细机体（Lv.6 满级解锁黄金超载能量光翼！）
    ctx.save();
    ctx.translate(player.x, player.y);
    ctx.scale(1 - Math.abs(player.tilt) * 0.15, 1);
    if (player.wepLv >= 6) {
      ctx.save();
      ctx.globalAlpha = 0.36 + Math.sin(now * 2.5) * 0.12;
      ctx.fillStyle = '#fde047';
      ctx.shadowColor = '#f59e0b';
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.moveTo(0, -30);
      ctx.lineTo(36, 12);
      ctx.lineTo(14, 18);
      ctx.lineTo(0, 6);
      ctx.lineTo(-14, 18);
      ctx.lineTo(-36, 12);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 机头火炮枪口闪光
    if (player.fireCD > 0.06) {
      var mCol = player.weapon === 'blue' ? '#38bdf8' : player.weapon === 'purple' ? '#d8b4fe' : '#fde047';
      ctx.fillStyle = mCol;
      ctx.globalAlpha = 0.75;
      ctx.beginPath();
      ctx.arc(0, -25, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // 双矢量喷口高温渐变尾焰
    var flame = 15 + Math.random() * 11;
    [-5.5, 5.5].forEach(function (fx) {
      var fg = ctx.createLinearGradient(fx, 15, fx, 15 + flame);
      fg.addColorStop(0, '#ffffff');
      fg.addColorStop(0.35, '#38bdf8');
      fg.addColorStop(0.75, '#f97316');
      fg.addColorStop(1, 'rgba(239, 68, 68, 0)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(fx - 3.6, 15);
      ctx.lineTo(fx, 16 + flame);
      ctx.lineTo(fx + 3.6, 15);
      ctx.closePath();
      ctx.fill();
    });

    // 外层金属三角主翼 + 前鸭翼
    var wingG = ctx.createLinearGradient(-26, 0, 26, 0);
    wingG.addColorStop(0, '#94a3b8');
    wingG.addColorStop(0.5, '#f8fafc');
    wingG.addColorStop(1, '#94a3b8');
    ctx.fillStyle = wingG;
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -25);
    ctx.lineTo(5, -13);
    ctx.lineTo(13, -9);
    ctx.lineTo(7, -5); // 右鸭翼
    ctx.lineTo(26, 8);
    ctx.lineTo(24, 15);
    ctx.lineTo(9, 11); // 右主翼
    ctx.lineTo(8, 18);
    ctx.lineTo(3, 16);
    ctx.lineTo(-3, 16);
    ctx.lineTo(-8, 18); // 双垂尾
    ctx.lineTo(-9, 11);
    ctx.lineTo(-24, 15);
    ctx.lineTo(-26, 8); // 左主翼
    ctx.lineTo(-7, -5);
    ctx.lineTo(-13, -9);
    ctx.lineTo(-5, -13); // 左鸭翼
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 雷电经典鲜红脊背涂装与翼尖识别条
    var redG = ctx.createLinearGradient(0, -24, 0, 16);
    redG.addColorStop(0, '#f87171');
    redG.addColorStop(0.5, '#dc2626');
    redG.addColorStop(1, '#991b1b');
    ctx.fillStyle = redG;
    ctx.beginPath();
    ctx.moveTo(0, -24);
    ctx.lineTo(4.5, -8);
    ctx.lineTo(5.5, 15);
    ctx.lineTo(-5.5, 15);
    ctx.lineTo(-4.5, -8);
    ctx.closePath();
    ctx.fill();
    // 主翼红纹
    ctx.beginPath();
    ctx.moveTo(11, 1);
    ctx.lineTo(22, 8);
    ctx.lineTo(20, 12);
    ctx.lineTo(10, 7);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-11, 1);
    ctx.lineTo(-22, 8);
    ctx.lineTo(-20, 12);
    ctx.lineTo(-10, 7);
    ctx.closePath();
    ctx.fill();

    // 气泡流线型玻璃座舱 + 高光反光条
    var capG = ctx.createLinearGradient(0, -13, 0, 2);
    capG.addColorStop(0, '#bae6fd');
    capG.addColorStop(0.5, '#0284c7');
    capG.addColorStop(1, '#1e3a8a');
    ctx.fillStyle = capG;
    ctx.beginPath();
    ctx.ellipse(0, -5, 3.4, 7.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.ellipse(-1, -7.5, 1.1, 3.2, -0.15, 0, Math.PI * 2);
    ctx.fill();

    // 受击判定发光微核（方便高难弹幕精准擦弹）
    ctx.fillStyle = '#fef08a';
    ctx.shadowColor = '#38bdf8';
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.arc(0, 2, 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // 无敌能量六边形护盾
    if (player.invuln > 0) {
      ctx.strokeStyle = 'rgba(103, 232, 249, 0.78)';
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, 29, now, now + Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }
  function drawEnemy(e) {
    // 敌机地面阴影
    ctx.fillStyle = 'rgba(0, 0, 0, 0.26)';
    ctx.beginPath();
    ctx.ellipse(e.x + 16, e.y + 20, e.r * 0.75, e.r * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(e.x, e.y);
    var flash = e.hitFlash > 0;
    if (e.kind === 'carrier') {
      // 红色双发重型补给运输机（中心带三色能量反应炉）
      ctx.fillStyle = flash ? '#ffffff' : '#b91c1c';
      ctx.strokeStyle = '#450a0a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(-26, -10, 52, 20, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = flash ? '#ffffff' : '#ef4444';
      ctx.beginPath();
      ctx.roundRect(-12, -17, 24, 34, 6);
      ctx.fill();
      ctx.stroke();
      // 左右引擎舱
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(-23, -15, 6, 28);
      ctx.fillRect(17, -15, 6, 28);
      // 中心旋转能量核
      var cCols = ['#fde047', '#38bdf8', '#e879f9'];
      var cCol = cCols[Math.floor(performance.now() / 260) % 3];
      ctx.fillStyle = cCol;
      ctx.shadowColor = cCol;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#1e293b';
      ctx.font = '900 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('P', 0, 0.5);
    } else if (e.kind === 'heavy') {
      // 重型双旋翼装甲炮艇 + 独立小血条
      ctx.fillStyle = flash ? '#ffffff' : '#334155';
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, 24);
      ctx.lineTo(14, 18);
      ctx.lineTo(27, 4);
      ctx.lineTo(22, -18);
      ctx.lineTo(-22, -18);
      ctx.lineTo(-27, 4);
      ctx.lineTo(-14, 18);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // 装甲条纹与双侧推进器
      ctx.fillStyle = '#64748b';
      ctx.fillRect(-18, -12, 36, 10);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(-21, -22, 7, 5);
      ctx.fillRect(14, -22, 7, 5);
      // 追踪玩家方向的旋转炮塔
      var aim = Math.atan2(player.y - e.y, player.x - e.x);
      ctx.save();
      ctx.rotate(aim - Math.PI / 2);
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(-3.5, 4, 2.5, 11);
      ctx.fillRect(1, 4, 2.5, 11);
      ctx.restore();
      // 残血小血条
      if (e.hp < e.maxHp) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(-18, -26, 36, 4);
        ctx.fillStyle = '#22c55e';
        ctx.fillRect(-18, -26, 36 * (e.hp / e.maxHp), 4);
      }
    } else if (e.kind === 'ace') {
      // 紫电前掠翼王牌截击机
      ctx.fillStyle = '#f472b6';
      ctx.beginPath();
      ctx.moveTo(-4, -15);
      ctx.lineTo(0, -23 - Math.random() * 5);
      ctx.lineTo(4, -15);
      ctx.fill();
      ctx.fillStyle = flash ? '#ffffff' : '#7e22ce';
      ctx.strokeStyle = '#d8b4fe';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, 20);
      ctx.lineTo(6, 5);
      ctx.lineTo(20, 11);
      ctx.lineTo(15, -10);
      ctx.lineTo(5, -15);
      ctx.lineTo(-5, -15);
      ctx.lineTo(-15, -10);
      ctx.lineTo(-20, 11);
      ctx.lineTo(-6, 5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.ellipse(0, 2, 2.8, 6, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // 轻型高速侦察机
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(-3, -12);
      ctx.lineTo(0, -19 - Math.random() * 4);
      ctx.lineTo(3, -12);
      ctx.fill();
      ctx.fillStyle = flash ? '#ffffff' : '#0284c7';
      ctx.strokeStyle = '#bae6fd';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 16);
      ctx.lineTo(16, -5);
      ctx.lineTo(14, -10);
      ctx.lineTo(4, -7);
      ctx.lineTo(0, -13);
      ctx.lineTo(-4, -7);
      ctx.lineTo(-14, -10);
      ctx.lineTo(-16, -5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(0, 1, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  function drawGroundObjects() {
    // 1. 地面焦黑弹坑
    for (var c = 0; c < craters.length; c++) {
      var cr = craters[c];
      ctx.save();
      ctx.fillStyle = 'rgba(10, 10, 14, 0.72)';
      ctx.beginPath();
      ctx.arc(cr.x, cr.y, cr.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(120, 113, 108, 0.5)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = 'rgba(249, 115, 22, 0.45)';
      ctx.beginPath();
      ctx.arc(cr.x, cr.y, cr.r * 0.38, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // 2. 地面装甲炮台 / 海军炮艇 / 棱镜防空塔
    for (var i = 0; i < turrets.length; i++) {
      var tr = turrets[i];
      ctx.save();
      ctx.translate(tr.x, tr.y);
      var flash = tr.hitFlash > 0;
      if (tr.style === 'boat') {
        // 海军导弹护卫艇 + 白色浪花尾迹
        ctx.strokeStyle = 'rgba(255,255,255,0.38)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-10, -24);
        ctx.lineTo(-15, -36);
        ctx.moveTo(10, -24);
        ctx.lineTo(15, -36);
        ctx.stroke();
        ctx.fillStyle = flash ? '#fff' : '#334155';
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(0, 24);
        ctx.lineTo(13, 10);
        ctx.lineTo(12, -20);
        ctx.lineTo(-12, -20);
        ctx.lineTo(-13, 10);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (tr.style === 'prism') {
        // 棱镜能量防空塔
        ctx.fillStyle = flash ? '#fff' : '#1e1b4b';
        ctx.strokeStyle = '#818cf8';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (var h = 0; h < 6; h++) {
          var ha = h / 6 * Math.PI * 2;
          var hx = Math.cos(ha) * 18,
            hy = Math.sin(ha) * 18;
          h === 0 ? ctx.moveTo(hx, hy) : ctx.lineTo(hx, hy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        // 八角钢筋地堡
        ctx.fillStyle = flash ? '#fff' : '#292524';
        ctx.strokeStyle = '#78716c';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-18, -18, 36, 36, 7);
        ctx.fill();
        ctx.stroke();
      }
      // 旋转双联防空炮管
      var aim = Math.atan2(player.y - tr.y, player.x - tr.x);
      ctx.rotate(aim - Math.PI / 2);
      ctx.fillStyle = '#64748b';
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(-4, 5, 2.5, 12);
      ctx.fillRect(1.5, 5, 2.5, 12);
      ctx.restore();
    }
  }
  function drawBoss() {
    if (!boss) return;
    var now = performance.now() * 0.004;
    var flash = boss.hitFlash > 0;
    var rage = boss.hp < boss.maxHp * 0.45;
    var stIdx = boss.styleIdx || 0;

    // 0. 蓄力红线预警 / 贯穿全屏的高能主激光束！
    if (boss.hp > 0 && boss.laserMode === 'charge') {
      ctx.save();
      var blink = Math.floor(performance.now() / 60) % 2 === 0;
      ctx.strokeStyle = blink ? '#ef4444' : '#fde047';
      ctx.lineWidth = blink ? 3 : 1.5;
      ctx.setLineDash([10, 6]);
      ctx.beginPath();
      ctx.moveTo(boss.x, boss.y + 34);
      ctx.lineTo(boss.x, H);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
      ctx.fillRect(boss.x - 22, boss.y + 34, 44, H - boss.y);
      ctx.restore();
    } else if (boss.hp > 0 && boss.laserMode === 'beam') {
      ctx.save();
      var bw = 38 + Math.sin(now * 25) * 6;
      var lg = ctx.createLinearGradient(boss.x - bw, 0, boss.x + bw, 0);
      lg.addColorStop(0, 'rgba(239, 68, 68, 0)');
      lg.addColorStop(0.25, boss.col);
      lg.addColorStop(0.5, '#ffffff');
      lg.addColorStop(0.75, boss.col);
      lg.addColorStop(1, 'rgba(239, 68, 68, 0)');
      ctx.fillStyle = lg;
      ctx.fillRect(boss.x - bw, boss.y + 28, bw * 2, H - boss.y);
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = boss.col;
      ctx.shadowBlur = 22;
      ctx.beginPath();
      ctx.arc(boss.x, boss.y + 32, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 巨舰地面巨大投影
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.beginPath();
    ctx.ellipse(boss.x + 24, boss.y + 34, boss.w * 0.52, boss.h * 0.48, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(boss.x, boss.y);

    // 尾部四联推进火焰
    [-48, -22, 22, 48].forEach(function (tx) {
      var fl = 14 + Math.random() * 9;
      ctx.fillStyle = rage ? '#f43f5e' : boss.col;
      ctx.beginPath();
      ctx.moveTo(tx - 5, -34);
      ctx.lineTo(tx, -34 - fl);
      ctx.lineTo(tx + 5, -34);
      ctx.fill();
    });

    // 各关专属差异化 Boss 外装组件（蝎钳 / 棱镜浮游晶 / 双环轨道圈 / 终极四浮游炮）
    if (stIdx === 2) {
      // 赤沙蝎：左右摆动机械巨钳
      var pinch = Math.sin(now * 2) * 0.18;
      [-1, 1].forEach(function (dir) {
        ctx.save();
        ctx.translate(dir * 58, 18);
        ctx.rotate(dir * pinch);
        ctx.fillStyle = flash ? '#fff' : '#9a3412';
        ctx.strokeStyle = '#fb923c';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(dir * 22, 24);
        ctx.lineTo(dir * 8, 38);
        ctx.lineTo(-dir * 4, 20);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      });
    } else if (stIdx === 5) {
      // 极光核：4 枚环绕旋转冰晶棱镜
      for (var cr = 0; cr < 4; cr++) {
        var ca = now * 1.4 + cr / 4 * Math.PI * 2;
        var cx = Math.cos(ca) * 76,
          cy = Math.sin(ca) * 42;
        ctx.fillStyle = '#67e8f9';
        ctx.beginPath();
        ctx.moveTo(cx, cy - 11);
        ctx.lineTo(cx + 9, cy);
        ctx.lineTo(cx, cy + 11);
        ctx.lineTo(cx - 9, cy);
        ctx.closePath();
        ctx.fill();
      }
    } else if (stIdx === 6 || stIdx === 7) {
      // 天穹眼 / 银河霸主：反向旋转巨型轨道能量环 + 悬浮翼炮
      ctx.save();
      ctx.rotate(-now * 0.8);
      ctx.strokeStyle = stIdx === 7 ? '#f43f5e' : '#c084fc';
      ctx.lineWidth = 3;
      ctx.setLineDash([18, 10]);
      ctx.beginPath();
      ctx.arc(0, 0, 74, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 外层重装甲翼展（根据关卡切换舰体轮廓）
    var hullG = ctx.createLinearGradient(0, -38, 0, 42);
    hullG.addColorStop(0, flash ? '#ffffff' : '#475569');
    hullG.addColorStop(0.5, flash ? '#ffffff' : '#1e293b');
    hullG.addColorStop(1, flash ? '#ffffff' : '#0f172a');
    ctx.fillStyle = hullG;
    ctx.strokeStyle = rage ? '#f43f5e' : boss.col;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    if (stIdx === 0) {
      // 双甲板重装航母造型
      ctx.roundRect(-72, -32, 144, 66, 12);
    } else if (stIdx === 3 || stIdx === 5) {
      // 六边形神盾/棱镜母舰造型
      for (var h6 = 0; h6 < 6; h6++) {
        var a6 = h6 / 6 * Math.PI * 2;
        var x6 = Math.cos(a6) * 72,
          y6 = Math.sin(a6) * 44;
        h6 === 0 ? ctx.moveTo(x6, y6) : ctx.lineTo(x6, y6);
      }
      ctx.closePath();
    } else {
      // 掠翼重型旗舰造型
      ctx.moveTo(0, 42);
      ctx.lineTo(24, 34);
      ctx.lineTo(42, 22);
      ctx.lineTo(86, 12);
      ctx.lineTo(74, -22);
      ctx.lineTo(46, -34);
      ctx.lineTo(-46, -34);
      ctx.lineTo(-74, -22);
      ctx.lineTo(-86, 12);
      ctx.lineTo(-42, 22);
      ctx.lineTo(-24, 34);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();

    // 内层机械装甲接缝与散热格栅
    ctx.fillStyle = flash ? '#ffffff' : '#334155';
    ctx.beginPath();
    ctx.moveTo(0, 30);
    ctx.lineTo(34, 12);
    ctx.lineTo(26, -24);
    ctx.lineTo(-26, -24);
    ctx.lineTo(-34, 12);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 左右追踪玩家的双联旋转副炮塔
    [-48, 48].forEach(function (tx) {
      var ang = Math.atan2(player.y - boss.y, player.x - (boss.x + tx));
      ctx.save();
      ctx.translate(tx, 6);
      ctx.rotate(ang - Math.PI / 2);
      ctx.fillStyle = '#64748b';
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#fde047';
      ctx.fillRect(-4.5, 6, 3, 13);
      ctx.fillRect(1.5, 6, 3, 13);
      ctx.restore();
    });

    // 多环旋转高能反应堆核心
    var pulse = 14 + Math.sin(now * 3) * 2.5;
    ctx.save();
    ctx.rotate(now);
    ctx.strokeStyle = rage ? '#fda4af' : '#bae6fd';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.arc(0, 2, 20, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    ctx.shadowColor = rage ? '#ef4444' : boss.col;
    ctx.shadowBlur = 20;
    ctx.fillStyle = rage ? '#f43f5e' : boss.col;
    ctx.beginPath();
    ctx.arc(0, 2, pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 2, pulse * 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 狂暴阶段冒烟与电火花
    if (rage && state === 'playing' && Math.random() < 0.35 && particles.length < 350) {
      particles.push({
        x: boss.x + (Math.random() - 0.5) * 110,
        y: boss.y + (Math.random() - 0.5) * 44,
        vx: (Math.random() - 0.5) * 40,
        vy: -35,
        r: 4.5,
        col: Math.random() > 0.4 ? '#64748b' : '#fb923c',
        life: 0.35,
        maxLife: 0.35
      });
    }

    // 顶部科幻分段式 Boss 装甲血条
    if (boss.hp > 0) {
      var pct = boss.hp / boss.maxHp;
      var bx = 34,
        by = 52,
        bw = W - 68,
        bh = 12;
      ctx.fillStyle = 'rgba(7, 11, 24, 0.82)';
      ctx.beginPath();
      ctx.roundRect(bx - 2, by - 2, bw + 4, bh + 4, 6);
      ctx.fill();
      var barG = ctx.createLinearGradient(bx, 0, bx + bw, 0);
      barG.addColorStop(0, rage ? '#ef4444' : boss.col);
      barG.addColorStop(1, rage ? '#fde047' : '#e0f2fe');
      ctx.fillStyle = barG;
      ctx.beginPath();
      ctx.roundRect(bx, by, Math.max(4, bw * pct), bh, 4);
      ctx.fill();
      // 分段刻度线
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
      ctx.lineWidth = 1.5;
      for (var seg = 1; seg < 10; seg++) {
        var sx = bx + bw / 10 * seg;
        ctx.beginPath();
        ctx.moveTo(sx, by);
        ctx.lineTo(sx, by + bh);
        ctx.stroke();
      }
      ctx.strokeStyle = rage ? '#f87171' : '#7dd3fc';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(bx - 2, by - 2, bw + 4, bh + 4, 6);
      ctx.stroke();
      ctx.fillStyle = rage ? '#fca5a5' : '#fef08a';
      ctx.font = '900 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText((rage ? '⚡ RAGE · ' : 'BOSS · ') + boss.name + '  ' + Math.ceil(pct * 100) + '%', W / 2, by - 9);
    }
  }
  function render() {
    ctx.save();
    if (shake > 0) {
      var s = 10 * (shake / 0.6);
      ctx.translate((Math.random() - 0.5) * s, (Math.random() - 0.5) * s);
    }
    drawBackground();
    drawGroundObjects();

    // 翼尖流光拉烟轨迹
    for (var w = 0; w < wingTrails.length; w++) {
      var wt = wingTrails[w];
      ctx.save();
      ctx.globalAlpha = wt.life / wt.maxLife * 0.42;
      ctx.fillStyle = wt.col;
      ctx.fillRect(wt.x1 - 1.2, wt.y, 2.4, 7);
      ctx.fillRect(wt.x2 - 1.2, wt.y, 2.4, 7);
      ctx.restore();
    }

    // 紫色追踪等离子闪电链（双层发光锯齿电弧）
    for (var l = 0; l < plasmaBeams.length; l++) {
      var pb = plasmaBeams[l];
      ctx.save();
      ctx.strokeStyle = '#a855f7';
      ctx.shadowColor = '#d946ef';
      ctx.shadowBlur = 16;
      ctx.lineWidth = pb.w * 1.6;
      ctx.beginPath();
      ctx.moveTo(pb.x1, pb.y1);
      var pts = [];
      var segs = 8;
      for (var sg = 1; sg < segs; sg++) {
        var t = sg / segs;
        var mx = pb.x1 + (pb.x2 - pb.x1) * t + (Math.random() - 0.5) * 26;
        var my = pb.y1 + (pb.y2 - pb.y1) * t;
        pts.push([mx, my]);
        ctx.lineTo(mx, my);
      }
      ctx.lineTo(pb.x2, pb.y2);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = pb.w * 0.55;
      ctx.beginPath();
      ctx.moveTo(pb.x1, pb.y1);
      for (var p2 = 0; p2 < pts.length; p2++) ctx.lineTo(pts[p2][0], pts[p2][1]);
      ctx.lineTo(pb.x2, pb.y2);
      ctx.stroke();
      ctx.restore();
    }

    // 玩家高精度子弹与导弹
    for (var i = 0; i < pBullets.length; i++) {
      var b = pBullets[i];
      ctx.save();
      if (b.type === 'red') {
        // 水滴状炽热火神机炮弹
        var ang = Math.atan2(b.vy, b.vx) + Math.PI / 2;
        ctx.translate(b.x, b.y);
        ctx.rotate(ang);
        ctx.fillStyle = '#ef4444';
        ctx.shadowColor = '#f97316';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.ellipse(0, 2, b.r * 0.9, b.r * 2.1, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.ellipse(0, -1, b.r * 0.5, b.r * 1.1, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (b.type === 'blue') {
        // 脉冲光环离子激光束
        ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
        ctx.fillRect(b.x - b.r * 1.1, b.y - b.h / 2, b.r * 2.2, b.h);
        ctx.fillStyle = '#38bdf8';
        ctx.shadowColor = '#0ea5e9';
        ctx.shadowBlur = 14;
        ctx.fillRect(b.x - b.r / 2, b.y - b.h / 2, b.r, b.h);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(b.x - b.r * 0.22, b.y - b.h / 2, b.r * 0.44, b.h);
      } else {
        // 带尾翼与推进火光的精密导弹
        var mang = Math.atan2(b.vy, b.vx) + Math.PI / 2;
        ctx.translate(b.x, b.y);
        ctx.rotate(mang);
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.moveTo(-2.5, 7);
        ctx.lineTo(0, 14);
        ctx.lineTo(2.5, 7);
        ctx.fill();
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(-2.6, -6, 5.2, 13);
        ctx.fillStyle = b.type === 'homing' ? '#22c55e' : '#ef4444';
        ctx.beginPath();
        ctx.moveTo(-2.6, -6);
        ctx.lineTo(0, -11);
        ctx.lineTo(2.6, -6);
        ctx.fill();
        ctx.fillRect(-5, 3, 10, 3);
      }
      ctx.restore();
    }

    // 立体金属发光道具胶囊
    var capCols = ['#ef4444', '#3b82f6', '#a855f7'];
    var nowSec = performance.now() * 0.004;
    for (var ii = 0; ii < items.length; ii++) {
      var it = items[ii];
      ctx.save();
      ctx.translate(it.x, it.y);
      if (it.kind === 'medal') {
        var spin = Math.abs(Math.cos(nowSec * 1.6 + ii));
        ctx.scale(Math.max(0.35, spin), 1);
        ctx.fillStyle = '#facc15';
        ctx.strokeStyle = '#b45309';
        ctx.lineWidth = 2;
        ctx.shadowColor = '#fde047';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(0, 0, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#92400e';
        ctx.font = '900 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('★', 0, 0.5);
      } else {
        var col = it.kind === 'weapon' ? capCols[it.colorIdx] : it.kind === 'B' ? '#f43f5e' : '#10b981';
        // 外圈旋转能量光环
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, 16, nowSec, nowSec + Math.PI * 1.35);
        ctx.stroke();
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.roundRect(-13, -10, 26, 20, 6);
        ctx.fill();
        ctx.fillStyle = col;
        ctx.shadowColor = col;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.roundRect(-10, -7, 20, 14, 4);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.roundRect(-13, -10, 26, 20, 6);
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.font = '900 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(it.kind === 'weapon' ? 'P' : it.kind, 0, 0.5);
      }
      ctx.restore();
    }

    // 敌机 & Boss & 玩家
    for (var e = 0; e < enemies.length; e++) drawEnemy(enemies[e]);
    drawBoss();
    drawPlayer();

    // 敌弹（双层发光能量弹）
    for (var eb = 0; eb < eBullets.length; eb++) {
      var u = eBullets[eb];
      ctx.save();
      ctx.fillStyle = u.col;
      ctx.shadowColor = u.col;
      ctx.shadowBlur = 9;
      ctx.beginPath();
      ctx.arc(u.x, u.y, u.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(u.x, u.y, u.r * 0.48, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 体积火球爆炸云 & 旋转残骸 & 爆炸冲击波 & 粒子
    for (var fbi2 = 0; fbi2 < fireballs.length; fbi2++) {
      var fb2 = fireballs[fbi2];
      var ft = fb2.life / fb2.maxLife;
      ctx.save();
      var fg2 = ctx.createRadialGradient(fb2.x, fb2.y, 1, fb2.x, fb2.y, fb2.r);
      if (ft > 0.55) {
        fg2.addColorStop(0, 'rgba(255, 255, 255,' + ft + ')');
        fg2.addColorStop(0.45, 'rgba(251, 146, 60,' + ft * 0.9 + ')');
        fg2.addColorStop(1, 'rgba(220, 38, 38, 0)');
      } else {
        fg2.addColorStop(0, 'rgba(249, 115, 22,' + ft * 1.1 + ')');
        fg2.addColorStop(0.5, 'rgba(71, 85, 105,' + ft * 0.85 + ')');
        fg2.addColorStop(1, 'rgba(15, 23, 42, 0)');
      }
      ctx.fillStyle = fg2;
      ctx.beginPath();
      ctx.arc(fb2.x, fb2.y, fb2.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    for (var dbi2 = 0; dbi2 < debris.length; dbi2++) {
      var db2 = debris[dbi2];
      ctx.save();
      ctx.globalAlpha = Math.max(0, db2.life / db2.maxLife);
      ctx.translate(db2.x, db2.y);
      ctx.rotate(db2.rot);
      ctx.fillStyle = db2.col;
      ctx.fillRect(-db2.len / 2, -1.5, db2.len, 3);
      ctx.restore();
    }
    for (var s = 0; s < shockwaves.length; s++) {
      var sw = shockwaves[s];
      if (sw.r <= 0) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, sw.life / sw.maxLife);
      ctx.strokeStyle = sw.col;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    for (var p = 0; p < particles.length; p++) {
      var pt = particles[p];
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.col;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r * 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 飘字
    for (var f = 0; f < popups.length; f++) {
      var pp = popups[f];
      ctx.save();
      ctx.globalAlpha = Math.min(1, pp.life * 1.4);
      ctx.font = '900 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.lineWidth = 3;
      ctx.strokeText(pp.txt, pp.x, pp.y);
      ctx.fillStyle = pp.col;
      ctx.fillText(pp.txt, pp.x, pp.y);
      ctx.restore();
    }

    // 顶部科幻战术仪表盘 HUD
    ctx.fillStyle = 'rgba(6, 10, 24, 0.72)';
    ctx.fillRect(0, 0, W, 32);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.fillRect(0, 31, W, 1);
    ctx.font = '900 12.5px Consolas, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fde047';
    ctx.fillText('SCORE ' + String(score).padStart(7, '0'), 10, 16);
    var wTag = player.weapon === 'red' ? ['VULCAN', '#f87171'] : player.weapon === 'blue' ? ['LASER', '#38bdf8'] : ['PLASMA', '#c084fc'];
    ctx.textAlign = 'center';
    ctx.fillStyle = '#bae6fd';
    ctx.fillText('ST-' + (stageIdx + 1) + ' ' + STAGES[stageIdx].name, W / 2 - 42, 16);
    ctx.fillStyle = wTag[1];
    ctx.fillText(wTag[0] + ' Lv.' + player.wepLv + (player.missile ? '+' + player.missile + player.misLv : ''), W / 2 + 58, 16);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#f87171';
    ctx.fillText('✈'.repeat(Math.max(0, player.lives)) + ' 💣' + player.bombs, W - 10, 16);

    // 连杀倍率能量条 (CHAIN COMBO)
    if (comboCount >= 2) {
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.beginPath();
      ctx.roundRect(10, 38, 104, 22, 6);
      ctx.fill();
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(13, 55, 98 * Math.max(0, comboTimer / 3.2), 3);
      ctx.fillStyle = '#fde047';
      ctx.font = '900 11.5px Consolas, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('🔥 CHAIN ×' + comboCount, 16, 48);
      ctx.restore();
    }

    // Boss 来袭红黑斜纹滚动 WARNING 警示动画
    if (warningTimer > 0) {
      var blink = Math.floor(performance.now() / 150) % 2 === 0;
      ctx.fillStyle = blink ? 'rgba(220, 38, 38, 0.82)' : 'rgba(127, 29, 29, 0.55)';
      ctx.fillRect(0, H / 2 - 50, W, 100);
      // 滚动警戒黄黑斜纹条
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, H / 2 - 50, W, 8);
      ctx.rect(0, H / 2 + 42, W, 8);
      ctx.clip();
      ctx.fillStyle = '#facc15';
      var stripeOff = performance.now() * 0.12 % 24;
      for (var sx2 = -24 + stripeOff; sx2 < W + 24; sx2 += 24) {
        ctx.fillRect(sx2, H / 2 - 52, 12, 104);
      }
      ctx.restore();
      ctx.fillStyle = '#fef08a';
      ctx.font = '900 32px Impact, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('⚠ WARNING ⚠', W / 2, H / 2 - 8);
      ctx.fillStyle = '#fff';
      ctx.font = '700 14px sans-serif';
      ctx.fillText('巨型敌舰「' + STAGES[stageIdx].bossName + '」高能反应接近！', W / 2, H / 2 + 22);
    }

    // 关卡标题横幅
    if (stageBanner) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, stageBanner.timer * 1.2);
      ctx.fillStyle = 'rgba(7, 12, 28, 0.84)';
      ctx.fillRect(0, H / 2 - 44, W, 88);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(40, H / 2 - 44, W - 80, 2);
      ctx.fillRect(40, H / 2 + 42, W - 80, 2);
      ctx.font = '900 28px Consolas, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(stageBanner.title, W / 2, H / 2 - 10);
      ctx.fillStyle = '#fde047';
      ctx.font = '700 15px sans-serif';
      ctx.fillText(stageBanner.sub, W / 2, H / 2 + 20);
      ctx.restore();
    }
    if (state === 'paused') {
      ctx.fillStyle = 'rgba(4, 7, 18, 0.72)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#fde047';
      ctx.font = '900 30px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('已暂停 (按 P 继续)', W / 2, H / 2);
    }
    ctx.restore();
  }
  var lastTs = performance.now();
  function loop(ts) {
    requestAnimationFrame(loop);
    var dt = Math.min(0.035, (ts - lastTs) / 1000);
    lastTs = ts;
    update(dt);
    render();
  }
  requestAnimationFrame(loop);

  // ==================== 交互控制 ====================
  function togglePause() {
    if (state === 'playing') {
      state = 'paused';
      pauseBtn.textContent = '▶ 继续';
    } else if (state === 'paused') {
      state = 'playing';
      pauseBtn.textContent = '⏸ 暂停';
    }
  }
  function updatePointer(e) {
    var rect = getGameRect(canvas);
    var x = (getGamePoint(e, "clientX") - rect.left) * (W / rect.width);
    var y = (getGamePoint(e, "clientY") - rect.top) * (H / rect.height) - (e.pointerType === 'touch' ? 42 : 0);
    pointerTarget = {
      x: x,
      y: y
    };
    controlMode = 'pointer';
  }
  canvas.addEventListener('pointerdown', function (e) {
    if (state !== 'playing') return;
    if (e.button === 2) {
      triggerBomb();
      return;
    }
    updatePointer(e);
  });
  canvas.addEventListener('pointermove', function (e) {
    if (state !== 'playing') return;
    if (e.pointerType === 'touch' || e.buttons === 1 || controlMode === 'pointer') {
      updatePointer(e);
    }
  });
  canvas.addEventListener('contextmenu', function (e) {
    e.preventDefault();
  });
  document.getElementById('startBtn').addEventListener('click', startNewGame);
  document.getElementById('retryBtn').addEventListener('click', startNewGame);
  document.getElementById('restartBtn').addEventListener('click', function () {
    startNewGame();
    this.blur();
  });
  bombBtn.addEventListener('click', function () {
    triggerBomb();
    this.blur();
  });
  pauseBtn.addEventListener('click', function () {
    togglePause();
    this.blur();
  });
  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? '🔊 音效' : '🔇 静音';
    soundBtn.classList.toggle('on', soundOn);
    this.blur();
  });
  window.addEventListener('keydown', function (e) {
    var k = e.key;
    if (k === 'ArrowUp' || k === 'w' || k === 'W') {
      e.preventDefault();
      keys.up = true;
      controlMode = 'keyboard';
    } else if (k === 'ArrowDown' || k === 's' || k === 'S') {
      e.preventDefault();
      keys.down = true;
      controlMode = 'keyboard';
    } else if (k === 'ArrowLeft' || k === 'a' || k === 'A') {
      e.preventDefault();
      keys.left = true;
      controlMode = 'keyboard';
    } else if (k === 'ArrowRight' || k === 'd' || k === 'D') {
      e.preventDefault();
      keys.right = true;
      controlMode = 'keyboard';
    } else if (e.code === 'Space' || k === 'b' || k === 'B') {
      if (state === 'playing') {
        e.preventDefault();
        triggerBomb();
      }
    } else if (k === 'p' || k === 'P') togglePause();
  });
  window.addEventListener('keyup', function (e) {
    var k = e.key;
    if (k === 'ArrowUp' || k === 'w' || k === 'W') keys.up = false;else if (k === 'ArrowDown' || k === 's' || k === 'S') keys.down = false;else if (k === 'ArrowLeft' || k === 'a' || k === 'A') keys.left = false;else if (k === 'ArrowRight' || k === 'd' || k === 'D') keys.right = false;
  });
  updateBombBtn();
})();
env.installKeyboardBoundary()
}
