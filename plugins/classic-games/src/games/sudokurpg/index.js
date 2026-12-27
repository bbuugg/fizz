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

  var SAVE_KEY = 'onenav_sudokurpg_save_v1';
  var BOSSES = [{
    name: '史莱姆之王',
    ico: '🟢',
    atk: 18,
    holes: 34,
    diff: '入门',
    gold: 80,
    exp: 70
  }, {
    name: '骷髅领主',
    ico: '💀',
    atk: 24,
    holes: 39,
    diff: '普通',
    gold: 120,
    exp: 100
  }, {
    name: '暗影巫师',
    ico: '🧙',
    atk: 30,
    holes: 44,
    diff: '进阶',
    gold: 170,
    exp: 140
  }, {
    name: '炎魔骑士',
    ico: '👹',
    atk: 36,
    holes: 48,
    diff: '困难',
    gold: 230,
    exp: 180
  }, {
    name: '冰霜巨龙',
    ico: '🐉',
    atk: 42,
    holes: 52,
    diff: '史诗',
    gold: 320,
    exp: 240
  }, {
    name: '深渊魔王',
    ico: '👑',
    atk: 50,
    holes: 55,
    diff: '传奇',
    gold: 450,
    exp: 320
  }];
  var boardGridEl = document.getElementById('boardGrid');
  var numPadEl = document.getElementById('numPad');
  var battleLog = document.getElementById('battleLog');
  var modal = document.getElementById('modal');
  var modalTitle = document.getElementById('modalTitle');
  var modalBody = document.getElementById('modalBody');
  var soundBtn = document.getElementById('soundBtn');
  var noteModeBtn = document.getElementById('noteModeBtn');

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
    g.gain.setValueAtTime(v || 0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + d);
    o.connect(g);
    g.connect(ac.destination);
    o.start(now);
    o.stop(now + d);
  }
  var SFX = {
    slash: function (combo) {
      tone(440 + Math.min(combo, 10) * 35, 0.09, 'triangle', 0.11, 680);
    },
    crit: function () {
      tone(523, 0.08, 'sawtooth', 0.1);
      setTimeout(function () {
        tone(784, 0.1, 'sawtooth', 0.1);
      }, 65);
      setTimeout(function () {
        tone(1046, 0.16, 'triangle', 0.12);
      }, 130);
    },
    hurt: function () {
      tone(180, 0.18, 'sawtooth', 0.13, 85);
    },
    shield: function () {
      tone(620, 0.12, 'sine', 0.11, 980);
    },
    skill: function () {
      tone(587, 0.12, 'sine', 0.11, 1174);
    },
    buy: function () {
      tone(523, 0.07, 'triangle', 0.11);
      setTimeout(function () {
        tone(784, 0.1, 'triangle', 0.11);
      }, 70);
    },
    win: function () {
      [523, 659, 784, 1046].forEach(function (f, i) {
        setTimeout(function () {
          tone(f, 0.15, 'triangle', 0.12);
        }, i * 95);
      });
    },
    die: function () {
      [320, 260, 200, 140].forEach(function (f, i) {
        setTimeout(function () {
          tone(f, 0.18, 'sawtooth', 0.1);
        }, i * 120);
      });
    }
  };

  // ==================== 数独生成引擎（保证有解且均衡） ====================
  function shuffle(arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    return arr;
  }
  function generateFullBoard() {
    var grid = [];
    for (var i = 0; i < 81; i++) grid.push(0);
    function ok(idx, num) {
      var r = Math.floor(idx / 9),
        c = idx % 9;
      var br = Math.floor(r / 3) * 3,
        bc = Math.floor(c / 3) * 3;
      for (var k = 0; k < 9; k++) {
        if (grid[r * 9 + k] === num || grid[k * 9 + c] === num) return false;
        if (grid[(br + Math.floor(k / 3)) * 9 + (bc + k % 3)] === num) return false;
      }
      return true;
    }
    function solve(idx) {
      if (idx === 81) return true;
      var nums = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      for (var i = 0; i < 9; i++) {
        if (ok(idx, nums[i])) {
          grid[idx] = nums[i];
          if (solve(idx + 1)) return true;
          grid[idx] = 0;
        }
      }
      return false;
    }
    solve(0);
    return grid;
  }
  function countSolutions(puzzle, limit) {
    var g = puzzle.slice();
    var count = 0;
    function ok(idx, num) {
      var r = Math.floor(idx / 9),
        c = idx % 9;
      var br = Math.floor(r / 3) * 3,
        bc = Math.floor(c / 3) * 3;
      for (var k = 0; k < 9; k++) {
        if (g[r * 9 + k] === num || g[k * 9 + c] === num) return false;
        if (g[(br + Math.floor(k / 3)) * 9 + (bc + k % 3)] === num) return false;
      }
      return true;
    }
    function dfs() {
      if (count >= limit) return;
      var bestIdx = -1,
        bestOpts = null;
      for (var i = 0; i < 81; i++) {
        if (g[i] !== 0) continue;
        var opts = [];
        for (var n = 1; n <= 9; n++) if (ok(i, n)) opts.push(n);
        if (opts.length === 0) return;
        if (!bestOpts || opts.length < bestOpts.length) {
          bestOpts = opts;
          bestIdx = i;
          if (opts.length === 1) break;
        }
      }
      if (bestIdx === -1) {
        count++;
        return;
      }
      for (var j = 0; j < bestOpts.length; j++) {
        g[bestIdx] = bestOpts[j];
        dfs();
        if (count >= limit) return;
      }
      g[bestIdx] = 0;
    }
    dfs();
    return count;
  }
  function makePuzzle(holes) {
    var sol = generateFullBoard();
    var puz = sol.slice();
    var indices = shuffle(Array.from({
      length: 81
    }, function (_, i) {
      return i;
    }));
    var removed = 0;
    for (var i = 0; i < indices.length && removed < holes; i++) {
      var idx = indices[i];
      var bak = puz[idx];
      puz[idx] = 0;
      if (countSolutions(puz, 2) !== 1) {
        puz[idx] = bak;
      } else {
        removed++;
      }
    }
    return {
      solution: sol,
      puzzle: puz,
      holes: removed
    };
  }

  // ==================== 游戏状态 ====================
  var hero,
    stage,
    boss,
    puzzle,
    solution,
    fixed,
    notes,
    selectedIdx = -1,
    noteMode = false,
    fastMode = false,
    lockedNum = 0,
    combo = 0,
    maxCombo = 0,
    mistakes = 0,
    stageSec = 0,
    weakNum = 1,
    totalHoles = 34,
    remainHoles = 34,
    completedUnits = {};
  var upgradeLevels = {
    sword: 0,
    armor: 0,
    chalice: 0
  };
  var fastModeBtn = document.getElementById('fastModeBtn');
  var drinkPotBtn = document.getElementById('drinkPotBtn');
  function pickWeakNum() {
    var counts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (var i = 0; i < 81; i++) if (puzzle[i] > 0) counts[puzzle[i]]++;
    var cands = [];
    for (var n = 1; n <= 9; n++) if (counts[n] < 9) cands.push(n);
    if (!cands.length) return 0;
    return cands[Math.floor(Math.random() * cands.length)];
  }
  function formatTime(s) {
    var m = Math.floor(s / 60),
      sec = s % 60;
    return String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
  }
  function getBossForStage(st) {
    var base = BOSSES[Math.min(BOSSES.length - 1, st - 1)];
    var extra = Math.max(0, st - BOSSES.length);
    return {
      name: extra > 0 ? base.name + ' +' + extra : base.name,
      ico: base.ico,
      atk: base.atk + extra * 8,
      holes: Math.min(58, base.holes + extra),
      diff: base.diff,
      gold: base.gold + extra * 90,
      exp: base.exp + extra * 60
    };
  }
  function saveGame() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        hero: hero,
        stage: stage,
        boss: boss,
        puzzle: puzzle,
        solution: solution,
        fixed: fixed,
        notes: notes,
        combo: combo,
        maxCombo: maxCombo,
        mistakes: mistakes,
        stageSec: stageSec,
        weakNum: weakNum,
        totalHoles: totalHoles,
        remainHoles: remainHoles,
        completedUnits: completedUnits,
        upgradeLevels: upgradeLevels
      }));
    } catch (e) {}
  }
  function startNewAdventure() {
    hero = {
      lv: 1,
      hp: 120,
      maxHp: 120,
      mp: 50,
      maxMp: 100,
      atk: 18,
      def: 5,
      gold: 40,
      exp: 0,
      nextExp: 100,
      shield: 0,
      potions: 1
    };
    upgradeLevels = {
      sword: 0,
      armor: 0,
      chalice: 0
    };
    stage = 1;
    closeModal();
    startStage(1);
  }
  function startStage(st) {
    stage = st;
    boss = getBossForStage(st);
    var gen = makePuzzle(boss.holes);
    solution = gen.solution;
    puzzle = gen.puzzle.slice();
    fixed = gen.puzzle.map(function (v) {
      return v !== 0;
    });
    notes = Array.from({
      length: 81
    }, function () {
      return [];
    });
    totalHoles = gen.holes;
    remainHoles = gen.holes;
    completedUnits = {};
    combo = 0;
    maxCombo = 0;
    mistakes = 0;
    stageSec = 0;
    weakNum = pickWeakNum();
    selectedIdx = puzzle.indexOf(0);
    setLog('🏰 进入地牢第 ' + st + ' 层，遭遇【' + boss.name + '】！优先寻找弱点数字「' + weakNum + '」可触发双倍打击！');
    renderBoard();
    syncUI();
    saveGame();
  }
  function setLog(txt) {
    battleLog.textContent = txt;
  }
  function spawnFloatDmg(targetEl, txt, col) {
    var div = document.createElement('div');
    div.className = 'float-dmg';
    div.style.color = col || '#fde047';
    div.textContent = txt;
    targetEl.appendChild(div);
    setTimeout(function () {
      div.remove();
    }, 880);
  }
  function animateHit(isHeroAttack) {
    var hSp = document.getElementById('heroSprite');
    var bSp = document.getElementById('bossSprite');
    if (isHeroAttack) {
      hSp.classList.add('atk-right');
      bSp.classList.remove('hurt');
      void bSp.offsetWidth;
      bSp.classList.add('hurt');
      setTimeout(function () {
        hSp.classList.remove('atk-right');
      }, 170);
    } else {
      bSp.classList.add('atk-left');
      hSp.classList.remove('hurt');
      void hSp.offsetWidth;
      hSp.classList.add('hurt');
      setTimeout(function () {
        bSp.classList.remove('atk-left');
      }, 170);
    }
  }
  function checkLevelUp() {
    var leveled = false;
    while (hero.exp >= hero.nextExp) {
      hero.exp -= hero.nextExp;
      hero.lv++;
      hero.nextExp = Math.round(hero.nextExp * 1.35);
      hero.maxHp += 25;
      hero.hp = Math.min(hero.maxHp, hero.hp + 45);
      hero.atk += 5;
      hero.def += 2;
      leveled = true;
    }
    if (leveled) {
      spawnFloatDmg(document.getElementById('heroBox'), 'LEVEL UP! Lv.' + hero.lv, '#4ade80');
    }
  }

  // 检查刚填入的格子是否完成了整行 / 整列 / 九宫格 -> 触发三倍暴击
  function checkCompletedUnits(idx) {
    var r = Math.floor(idx / 9),
      c = idx % 9;
    var b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
    var crits = [];
    var flashCells = [];
    if (!completedUnits['r' + r]) {
      var okR = true;
      for (var i = 0; i < 9; i++) if (puzzle[r * 9 + i] === 0) {
        okR = false;
        break;
      }
      if (okR) {
        completedUnits['r' + r] = true;
        crits.push('整行完成');
        for (var i2 = 0; i2 < 9; i2++) flashCells.push(r * 9 + i2);
      }
    }
    if (!completedUnits['c' + c]) {
      var okC = true;
      for (var j = 0; j < 9; j++) if (puzzle[j * 9 + c] === 0) {
        okC = false;
        break;
      }
      if (okC) {
        completedUnits['c' + c] = true;
        crits.push('整列完成');
        for (var j2 = 0; j2 < 9; j2++) flashCells.push(j2 * 9 + c);
      }
    }
    if (!completedUnits['b' + b]) {
      var br = Math.floor(r / 3) * 3,
        bc = Math.floor(c / 3) * 3;
      var okB = true;
      for (var k = 0; k < 9; k++) if (puzzle[(br + Math.floor(k / 3)) * 9 + (bc + k % 3)] === 0) {
        okB = false;
        break;
      }
      if (okB) {
        completedUnits['b' + b] = true;
        crits.push('九宫完成');
        for (var k2 = 0; k2 < 9; k2++) flashCells.push((br + Math.floor(k2 / 3)) * 9 + (bc + k2 % 3));
      }
    }
    return {
      names: crits,
      cells: flashCells
    };
  }
  function clearPeerNotes(idx, num) {
    var r = Math.floor(idx / 9),
      c = idx % 9;
    var br = Math.floor(r / 3) * 3,
      bc = Math.floor(c / 3) * 3;
    for (var k = 0; k < 9; k++) {
      var targets = [r * 9 + k, k * 9 + c, (br + Math.floor(k / 3)) * 9 + (bc + k % 3)];
      targets.forEach(function (ti) {
        var pos = notes[ti].indexOf(num);
        if (pos !== -1) notes[ti].splice(pos, 1);
      });
    }
  }
  function placeCorrect(idx, num, fromSkill) {
    puzzle[idx] = num;
    notes[idx] = [];
    clearPeerNotes(idx, num);
    remainHoles--;
    combo++;
    if (combo > maxCombo) maxCombo = combo;
    var unitRes = checkCompletedUnits(idx);
    var isCrit = unitRes.names.length > 0;
    var isWeak = num === weakNum;
    var mult = (isCrit ? 3 : 1) * (isWeak ? 2 : 1);
    var dmg = Math.round(hero.atk * (1 + Math.min(combo, 15) * 0.08) * mult);
    var mpGain = fromSkill ? 0 : (isCrit ? 20 : 8) + (isWeak ? 10 : 0);
    var goldGain = (isCrit ? 20 : 4) + (isWeak ? 10 : 0);
    hero.mp = Math.min(hero.maxMp, hero.mp + mpGain);
    hero.gold += goldGain;
    hero.exp += (isCrit ? 15 : 4) + (isWeak ? 6 : 0);

    // 若弱点数字已全部填完，切换下一个弱点
    if (isWeak) {
      var cnt = 0;
      for (var ci = 0; ci < 81; ci++) if (puzzle[ci] === weakNum) cnt++;
      if (cnt >= 9) weakNum = pickWeakNum();
    }
    if (isCrit) {
      hero.hp = Math.min(hero.maxHp, hero.hp + 12);
      SFX.crit();
      spawnFloatDmg(document.getElementById('bossBox'), '⚡ 暴击 -' + dmg, '#fde047');
      setLog('⚡ ' + unitRes.names.join(' + ') + (isWeak ? ' + 弱点命中' : '') + '！暴击伤害 ' + dmg + '，回复 12 HP、+' + goldGain + ' 金币！');
    } else if (isWeak) {
      SFX.crit();
      spawnFloatDmg(document.getElementById('bossBox'), '🎯 弱点 -' + dmg, '#fbbf24');
      setLog('🎯 命中 Boss 弱点数字 ' + num + '！双倍伤害 ' + dmg + '，额外回蓝 +' + mpGain + ' MP、+' + goldGain + ' 金币！');
    } else {
      SFX.slash(combo);
      spawnFloatDmg(document.getElementById('bossBox'), '-' + dmg, '#38bdf8');
      setLog('⚔️ 填入 ' + num + ' 命中【' + boss.name + '】！造成 ' + dmg + ' 伤害（' + combo + ' 连击）');
    }
    animateHit(true);
    checkLevelUp();
    renderBoard(unitRes.cells);
    syncUI();
    saveGame();
    if (remainHoles <= 0) {
      setTimeout(handleStageClear, 420);
    }
  }
  function inputNumber(num) {
    if (modal.classList.contains('show') || selectedIdx < 0 || fixed[selectedIdx] || puzzle[selectedIdx] !== 0) return;
    if (noteMode) {
      var arr = notes[selectedIdx];
      var p = arr.indexOf(num);
      if (p === -1) {
        arr.push(num);
        arr.sort();
      } else arr.splice(p, 1);
      renderBoard();
      saveGame();
      return;
    }
    if (solution[selectedIdx] === num) {
      placeCorrect(selectedIdx, num, false);
    } else {
      // 填错 -> 怪物反击！
      var cellEl = boardGridEl.children[selectedIdx];
      if (cellEl) {
        cellEl.textContent = num;
        cellEl.classList.add('wrong');
        setTimeout(function () {
          renderBoard();
        }, 460);
      }
      if (hero.shield > 0) {
        hero.shield--;
        SFX.shield();
        spawnFloatDmg(document.getElementById('heroBox'), '🛡️ 圣盾抵挡!', '#67e8f9');
        setLog('🛡️ 填错了数字 ' + num + '，但【圣盾护体】帮你完全抵挡了反击伤害并保住了连击！');
      } else {
        combo = 0;
        mistakes++;
        var dmg = Math.max(5, boss.atk - hero.def);
        hero.hp = Math.max(0, hero.hp - dmg);
        SFX.hurt();
        animateHit(false);
        spawnFloatDmg(document.getElementById('heroBox'), '-' + dmg + ' HP', '#f87171');
        setLog('💥 填入 ' + num + ' 错误！【' + boss.name + '】反击造成 ' + dmg + ' 点伤害，连击中断！');
        if (hero.hp <= 0) {
          SFX.die();
          openDefeatModal();
        }
      }
      syncUI();
      saveGame();
    }
  }

  // ==================== RPG 技能 ====================
  function findEmptyTarget(preferSelected) {
    if (preferSelected && selectedIdx >= 0 && puzzle[selectedIdx] === 0) return selectedIdx;
    var empties = [];
    for (var i = 0; i < 81; i++) if (puzzle[i] === 0) empties.push(i);
    if (!empties.length) return -1;
    return empties[Math.floor(Math.random() * empties.length)];
  }
  document.getElementById('skHint').addEventListener('click', function () {
    if (hero.mp < 30 || remainHoles <= 0) return;
    var idx = findEmptyTarget(true);
    if (idx < 0) return;
    hero.mp -= 30;
    selectedIdx = idx;
    SFX.skill();
    placeCorrect(idx, solution[idx], true);
  });
  document.getElementById('skShield').addEventListener('click', function () {
    if (hero.mp < 25) return;
    hero.mp -= 25;
    hero.shield++;
    SFX.shield();
    spawnFloatDmg(document.getElementById('heroBox'), '🛡️ 圣盾 +1', '#67e8f9');
    setLog('🛡️ 释放【圣盾护体】！当前拥有 ' + hero.shield + ' 层护盾，可抵挡填错反击。');
    syncUI();
    saveGame();
  });
  document.getElementById('skBolt').addEventListener('click', function () {
    if (hero.mp < 55 || remainHoles <= 0) return;
    hero.mp -= 55;
    SFX.crit();
    var count = Math.min(2, remainHoles);
    for (var k = 0; k < count; k++) {
      var idx = findEmptyTarget(k === 0);
      if (idx >= 0) {
        selectedIdx = idx;
        placeCorrect(idx, solution[idx], true);
      }
    }
  });
  function drinkPotion() {
    if (modal.classList.contains('show')) return;
    if ((hero.potions || 0) <= 0 || hero.hp >= hero.maxHp) return;
    hero.potions--;
    var heal = Math.min(hero.maxHp - hero.hp, 60);
    hero.hp += heal;
    SFX.shield();
    spawnFloatDmg(document.getElementById('heroBox'), '🧪 +' + heal + ' HP', '#4ade80');
    setLog('🧪 饮下治疗药水，恢复 ' + heal + ' 点生命值！（剩余 ' + hero.potions + ' 瓶）');
    syncUI();
    saveGame();
  }
  drinkPotBtn.addEventListener('click', drinkPotion);
  function fillAutoCandidates() {
    var filled = 0;
    for (var i = 0; i < 81; i++) {
      if (puzzle[i] !== 0) continue;
      var r = Math.floor(i / 9),
        c = i % 9;
      var br = Math.floor(r / 3) * 3,
        bc = Math.floor(c / 3) * 3;
      var used = {};
      for (var k = 0; k < 9; k++) {
        used[puzzle[r * 9 + k]] = true;
        used[puzzle[k * 9 + c]] = true;
        used[puzzle[(br + Math.floor(k / 3)) * 9 + (bc + k % 3)]] = true;
      }
      var cands = [];
      for (var n = 1; n <= 9; n++) if (!used[n]) cands.push(n);
      notes[i] = cands;
      filled++;
    }
    SFX.skill();
    setLog('📝 已为全部 ' + filled + ' 个空格自动标出合法候选数字！');
    renderBoard();
    saveGame();
  }
  document.getElementById('autoNoteBtn').addEventListener('click', fillAutoCandidates);

  // ==================== 营地商店与过关/战败弹窗 ====================
  function openModal(title, html) {
    modalTitle.textContent = title;
    modalBody.innerHTML = html;
    modal.classList.add('show');
  }
  function closeModal() {
    modal.classList.remove('show');
  }
  function openCampShop(isBetweenStage, clearSummaryHtml) {
    function renderShop() {
      var swCost = 45 + upgradeLevels.sword * 35;
      var arCost = 45 + upgradeLevels.armor * 35;
      var chCost = 55 + upgradeLevels.chalice * 40;
      var potCost = 35;
      var html = (clearSummaryHtml || '') + '<p style="font-size:13px;color:#cbd5e1;margin-bottom:12px;">持有金币：<b style="color:#fde047;font-size:15px;">🪙 ' + hero.gold + '</b> · 随身药水：<b style="color:#86efac;">🧪 ×' + (hero.potions || 0) + '</b></p>';
      html += '<button class="shop-item" data-up="pot" ' + (hero.gold < potCost ? 'disabled' : '') + '><div>🧪 随身治疗药水 +1<small>战斗中随时按 H 饮用回复 60 HP</small></div><span style="color:#fde047;">' + potCost + ' G</span></button>';
      html += '<button class="shop-item" data-up="sword" ' + (hero.gold < swCost ? 'disabled' : '') + '><div>⚔ 锻造长剑 Lv.' + (upgradeLevels.sword + 1) + '<small>永久攻击力 +6</small></div><span style="color:#fde047;">' + swCost + ' G</span></button>';
      html += '<button class="shop-item" data-up="armor" ' + (hero.gold < arCost ? 'disabled' : '') + '><div>🛡️ 强化护甲 Lv.' + (upgradeLevels.armor + 1) + '<small>永久防御力 +3（显著降低填错反击伤害）</small></div><span style="color:#fde047;">' + arCost + ' G</span></button>';
      html += '<button class="shop-item" data-up="chalice" ' + (hero.gold < chCost ? 'disabled' : '') + '><div>❤️ 生命圣杯 Lv.' + (upgradeLevels.chalice + 1) + '<small>最大生命值 +30 并回复 30 HP</small></div><span style="color:#fde047;">' + chCost + ' G</span></button>';
      if (isBetweenStage) {
        html += '<div style="text-align:center;margin-top:14px;"><button type="button" class="primary-btn" id="goNextStage">⚔️ 挑战第 ' + (stage + 1) + ' 层 →</button></div>';
      }
      openModal(isBetweenStage ? '🎉 击败【' + boss.name + '】· 营地整备' : '⛺ 营地铁匠铺', html);
      modalBody.querySelectorAll('[data-up]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var k = btn.getAttribute('data-up');
          if (k === 'pot' && hero.gold >= potCost) {
            hero.gold -= potCost;
            hero.potions = (hero.potions || 0) + 1;
          } else if (k === 'sword' && hero.gold >= swCost) {
            hero.gold -= swCost;
            upgradeLevels.sword++;
            hero.atk += 6;
          } else if (k === 'armor' && hero.gold >= arCost) {
            hero.gold -= arCost;
            upgradeLevels.armor++;
            hero.def += 3;
          } else if (k === 'chalice' && hero.gold >= chCost) {
            hero.gold -= chCost;
            upgradeLevels.chalice++;
            hero.maxHp += 30;
            hero.hp += 30;
          } else return;
          SFX.buy();
          syncUI();
          saveGame();
          renderShop();
        });
      });
      var nextBtn = document.getElementById('goNextStage');
      if (nextBtn) {
        nextBtn.addEventListener('click', function () {
          closeModal();
          startStage(stage + 1);
        });
      }
    }
    renderShop();
  }
  function handleStageClear() {
    SFX.win();
    var perfect = mistakes === 0;
    var bonusGold = perfect ? Math.round(boss.gold * 0.5) : 0;
    hero.gold += boss.gold + bonusGold;
    hero.exp += boss.exp;
    hero.hp = Math.min(hero.maxHp, hero.hp + 30);
    hero.mp = Math.min(hero.maxMp, hero.mp + 30);
    if (perfect) hero.potions = (hero.potions || 0) + 1;
    checkLevelUp();
    syncUI();
    saveGame();
    var summary = '<div style="background:rgba(168,85,247,0.16);border:1px solid rgba(192,132,252,0.35);border-radius:10px;padding:9px 11px;margin-bottom:12px;font-size:12px;line-height:1.6;color:#e9d5ff;">' + '⏱ 用时 <b>' + formatTime(stageSec) + '</b> · 最高 <b>' + maxCombo + '</b> 连击 · 失误 <b>' + mistakes + '</b> 次<br>' + '💰 战利品：<b>+' + (boss.gold + bonusGold) + ' 金币</b>、<b>+' + boss.exp + ' 经验</b>' + (perfect ? ' · <b style="color:#4ade80;">🏆 无伤完美通关（额外 +50% 金币 & 赠药水 +1）！</b>' : '') + '</div>';
    openCampShop(true, summary);
  }
  function openDefeatModal() {
    openModal('💀 勇者力竭倒下', '<div style="text-align:center;">' + '<p style="font-size:13.5px;color:#fecaca;line-height:1.7;margin-bottom:16px;">你在地牢第 <b>' + stage + '</b> 层倒在了【' + boss.name + '】的反击之下！<br>已到达等级：<b>Lv.' + hero.lv + '</b></p>' + '<div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">' + '<button type="button" class="primary-btn" id="reviveBtn">💖 满血重试本层</button>' + '<button type="button" class="top-btn" id="fullRestartBtn" style="height:40px;padding:0 18px;">从第 1 层重来</button>' + '</div></div>');
    document.getElementById('reviveBtn').addEventListener('click', function () {
      hero.hp = hero.maxHp;
      hero.mp = Math.max(hero.mp, 40);
      closeModal();
      startStage(stage);
    });
    document.getElementById('fullRestartBtn').addEventListener('click', startNewAdventure);
  }

  // ==================== 棋盘与 UI 渲染 ====================
  function renderBoard(flashCells) {
    var flashSet = {};
    if (flashCells) flashCells.forEach(function (i) {
      flashSet[i] = true;
    });
    var selVal = fastMode && lockedNum ? lockedNum : selectedIdx >= 0 && puzzle[selectedIdx] !== 0 ? puzzle[selectedIdx] : 0;
    var sr = selectedIdx >= 0 ? Math.floor(selectedIdx / 9) : -1;
    var sc = selectedIdx >= 0 ? selectedIdx % 9 : -1;
    var sb = selectedIdx >= 0 ? Math.floor(sr / 3) * 3 + Math.floor(sc / 3) : -1;
    boardGridEl.innerHTML = '';
    for (var i = 0; i < 81; i++) {
      var r = Math.floor(i / 9),
        c = i % 9;
      var b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
      var div = document.createElement('div');
      var cls = 'cell';
      if (c === 2 || c === 5) cls += ' b-right';
      if (r === 2 || r === 5) cls += ' b-bottom';
      if (fixed[i]) cls += ' given';else if (puzzle[i] !== 0) cls += ' filled';
      if (i === selectedIdx) cls += ' selected';else if (selVal && puzzle[i] === selVal) cls += ' same-num';else if (selectedIdx >= 0 && (r === sr || c === sc || b === sb)) cls += ' peer';
      if (flashSet[i]) cls += ' crit-flash';
      div.className = cls;
      if (puzzle[i] !== 0) {
        div.textContent = puzzle[i];
      } else if (notes[i].length > 0) {
        var ng = document.createElement('div');
        ng.className = 'notes-grid';
        for (var n = 1; n <= 9; n++) {
          var sp = document.createElement('span');
          sp.textContent = notes[i].indexOf(n) !== -1 ? n : '';
          ng.appendChild(sp);
        }
        div.appendChild(ng);
      }
      (function (idx) {
        div.addEventListener('click', function () {
          selectedIdx = idx;
          if (fastMode && lockedNum > 0 && puzzle[idx] === 0 && !fixed[idx]) {
            inputNumber(lockedNum);
          } else {
            renderBoard();
          }
        });
      })(i);
      boardGridEl.appendChild(div);
    }
    renderNumPad();
  }
  function renderNumPad() {
    var counts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (var i = 0; i < 81; i++) if (puzzle[i] > 0) counts[puzzle[i]]++;
    if (fastMode && lockedNum && counts[lockedNum] >= 9) lockedNum = 0;
    numPadEl.innerHTML = '';
    for (var n = 1; n <= 9; n++) {
      var rem = 9 - counts[n];
      var btn = document.createElement('button');
      btn.type = 'button';
      var cls = 'num-btn';
      if (fastMode && lockedNum === n) cls += ' locked';
      if (n === weakNum && rem > 0) cls += ' weak-num';
      btn.className = cls;
      btn.disabled = rem <= 0;
      btn.innerHTML = '<strong>' + n + '</strong><span>' + (rem > 0 ? n === weakNum ? '🎯剩' + rem : '剩' + rem : '✓') + '</span>';
      (function (num) {
        btn.addEventListener('click', function () {
          if (fastMode) {
            lockedNum = lockedNum === num ? 0 : num;
            renderBoard();
          } else {
            inputNumber(num);
          }
        });
      })(n);
      numPadEl.appendChild(btn);
    }
  }
  function syncUI() {
    document.getElementById('stageEl').textContent = '🏰 地牢第 ' + stage + ' 层';
    document.getElementById('diffEl').textContent = boss.diff + ' · 剩 ' + remainHoles + ' 格';
    document.getElementById('heroLvEl').textContent = 'Lv.' + hero.lv;
    document.getElementById('atkInline').textContent = hero.atk;
    document.getElementById('defInline').textContent = hero.def;
    document.getElementById('heroHpBar').style.width = Math.max(0, Math.min(100, hero.hp / hero.maxHp * 100)) + '%';
    document.getElementById('heroHpTxt').textContent = 'HP ' + hero.hp + ' / ' + hero.maxHp;
    document.getElementById('heroMpBar').style.width = Math.max(0, Math.min(100, hero.mp / hero.maxMp * 100)) + '%';
    document.getElementById('heroMpTxt').textContent = 'MP ' + hero.mp + ' / ' + hero.maxMp;
    var shieldTag = document.getElementById('shieldTag');
    if (hero.shield > 0) {
      shieldTag.style.display = 'inline-block';
      shieldTag.textContent = '🛡️ ×' + hero.shield;
    } else shieldTag.style.display = 'none';
    document.getElementById('bossSprite').textContent = boss.ico;
    document.getElementById('bossName').textContent = boss.name;
    document.getElementById('bossAtkEl').textContent = boss.atk;
    document.getElementById('weakNumEl').textContent = weakNum ? '🎯 弱点: ' + weakNum : '🎯 已击破';
    var bossPct = totalHoles > 0 ? remainHoles / totalHoles * 100 : 0;
    document.getElementById('bossHpBar').style.width = Math.max(0, bossPct) + '%';
    document.getElementById('bossHpTxt').textContent = 'Boss HP ' + remainHoles + ' / ' + totalHoles;
    document.getElementById('comboEl').textContent = combo + ' 连击';
    document.getElementById('timerEl').textContent = formatTime(stageSec);
    document.getElementById('mistakeEl').textContent = mistakes;
    document.getElementById('maxComboEl').textContent = maxCombo;
    document.getElementById('goldEl').textContent = hero.gold;
    document.getElementById('expEl').textContent = hero.exp + '/' + hero.nextExp;
    document.getElementById('atkEl').textContent = hero.atk;
    document.getElementById('defEl').textContent = hero.def;
    var pots = hero.potions || 0;
    document.getElementById('potCountEl').textContent = pots;
    drinkPotBtn.disabled = pots <= 0 || hero.hp >= hero.maxHp;
    document.getElementById('skHint').disabled = hero.mp < 30 || remainHoles <= 0;
    document.getElementById('skShield').disabled = hero.mp < 25;
    document.getElementById('skBolt').disabled = hero.mp < 55 || remainHoles <= 0;
  }

  // 每秒计时器
  setInterval(function () {
    if (hero && hero.hp > 0 && remainHoles > 0 && !modal.classList.contains('show')) {
      stageSec++;
      document.getElementById('timerEl').textContent = formatTime(stageSec);
    }
  }, 1000);

  // ==================== 交互事件 ====================
  noteModeBtn.addEventListener('click', function () {
    noteMode = !noteMode;
    noteModeBtn.textContent = noteMode ? '✏️ 笔记: 开 (N)' : '✏️ 笔记: 关 (N)';
    noteModeBtn.classList.toggle('active', noteMode);
  });
  fastModeBtn.addEventListener('click', function () {
    fastMode = !fastMode;
    if (!fastMode) lockedNum = 0;
    fastModeBtn.textContent = fastMode ? '⚡ 连填: 开 (F)' : '⚡ 连填: 关 (F)';
    fastModeBtn.classList.toggle('active', fastMode);
    renderBoard();
  });
  document.getElementById('eraseBtn').addEventListener('click', function () {
    if (selectedIdx >= 0 && puzzle[selectedIdx] === 0) {
      notes[selectedIdx] = [];
      renderBoard();
      saveGame();
    }
  });
  document.getElementById('shopBtn').addEventListener('click', function () {
    openCampShop(false);
  });
  document.getElementById('modalClose').addEventListener('click', closeModal);
  modal.addEventListener('click', function (e) {
    if (e.target === modal) closeModal();
  });
  document.getElementById('newRunBtn').addEventListener('click', async function () {
    if (await confirm('确定放弃当前进度，从第 1 层重新开始冒险吗？')) startNewAdventure();
    this.blur();
  });
  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? '🔊 音效' : '🔇 静音';
    soundBtn.classList.toggle('on', soundOn);
    this.blur();
  });
  window.addEventListener('keydown', function (e) {
    if (modal.classList.contains('show')) {
      if (e.key === 'Escape') closeModal();
      return;
    }
    if (e.key >= '1' && e.key <= '9') {
      var n = parseInt(e.key, 10);
      if (fastMode) {
        lockedNum = n;
        renderBoard();
      } else inputNumber(n);
      return;
    }
    if (e.key === 'n' || e.key === 'N') {
      noteModeBtn.click();
      return;
    }
    if (e.key === 'f' || e.key === 'F') {
      fastModeBtn.click();
      return;
    }
    if (e.key === 'q' || e.key === 'Q') {
      document.getElementById('skHint').click();
      return;
    }
    if (e.key === 'e' || e.key === 'E') {
      document.getElementById('skShield').click();
      return;
    }
    if (e.key === 'r' || e.key === 'R') {
      document.getElementById('skBolt').click();
      return;
    }
    if (e.key === 'h' || e.key === 'H') {
      drinkPotion();
      return;
    }
    if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') {
      if (selectedIdx >= 0 && puzzle[selectedIdx] === 0) {
        notes[selectedIdx] = [];
        renderBoard();
        saveGame();
      }
      return;
    }
    if (selectedIdx < 0) selectedIdx = 0;
    var r = Math.floor(selectedIdx / 9),
      c = selectedIdx % 9;
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
      e.preventDefault();
      selectedIdx = (r + 8) % 9 * 9 + c;
      renderBoard();
    } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
      e.preventDefault();
      selectedIdx = (r + 1) % 9 * 9 + c;
      renderBoard();
    } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      e.preventDefault();
      selectedIdx = r * 9 + (c + 8) % 9;
      renderBoard();
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      e.preventDefault();
      selectedIdx = r * 9 + (c + 1) % 9;
      renderBoard();
    }
  });

  // 启动：自动恢复存档或开启新冒险
  var loaded = false;
  try {
    var raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      var d = JSON.parse(raw);
      if (d && d.hero && d.puzzle && d.puzzle.length === 81 && d.hero.hp > 0) {
        hero = d.hero;
        stage = d.stage;
        boss = d.boss;
        if (typeof hero.potions !== 'number') hero.potions = 1;
        puzzle = d.puzzle;
        solution = d.solution;
        fixed = d.fixed;
        notes = d.notes || Array.from({
          length: 81
        }, function () {
          return [];
        });
        combo = d.combo || 0;
        maxCombo = d.maxCombo || combo;
        mistakes = d.mistakes || 0;
        stageSec = d.stageSec || 0;
        weakNum = d.weakNum || pickWeakNum();
        totalHoles = d.totalHoles;
        remainHoles = d.remainHoles;
        completedUnits = d.completedUnits || {};
        upgradeLevels = d.upgradeLevels || {
          sword: 0,
          armor: 0,
          chalice: 0
        };
        selectedIdx = puzzle.indexOf(0);
        renderBoard();
        syncUI();
        setLog('📂 已恢复地牢第 ' + stage + ' 层进度，继续对抗【' + boss.name + '】！');
        loaded = true;
      }
    }
  } catch (e) {}
  if (!loaded) startNewAdventure();
})();
env.installKeyboardBoundary()
}
