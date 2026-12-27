/** DOS / Flash 共用的 iframe 虚拟键盘；按住、多指、键盘激活与失焦释放走同一状态机。 */
const KEYS = [
  ['ArrowUp', '▲', 'ArrowUp', 38], ['ArrowLeft', '◀', 'ArrowLeft', 37],
  ['ArrowDown', '▼', 'ArrowDown', 40], ['ArrowRight', '▶', 'ArrowRight', 39],
  ['Enter', 'Enter', 'Enter', 13], ['Space', 'Space', ' ', 32], ['Escape', 'Esc', 'Escape', 27],
  ['Tab', 'Tab', 'Tab', 9], ['ControlLeft', 'Ctrl', 'Control', 17], ['AltLeft', 'Alt', 'Alt', 18],
  ['KeyZ', 'Z', 'z', 90], ['KeyX', 'X', 'x', 88],
  ...Array.from({ length: 10 }, (_, n) => [`Digit${n}`, String(n), String(n), 48 + n])
] as const

export const runtimeControlsHtml = `<div id="runtime-keys" aria-label="游戏按键 / Game controls">${KEYS.map(([code, label]) =>
  `<button type="button" data-emulator-key="${code}" aria-label="${label}">${label}</button>`
).join('')}</div>`

export const runtimeControlsCss = `
#runtime-stage { display:flex; flex-direction:column; width:100%; height:100%; }
#runtime-screen { position:relative; flex:1; min-height:0; overflow:hidden; }
#runtime-keys { display:none; flex:none; gap:4px; flex-wrap:wrap; justify-content:center; padding:6px; background:#151a22; }
#runtime-keys button { min-width:44px; min-height:44px; padding:4px 8px; border:1px solid #667085; border-radius:8px; color:#fff; background:#273244; touch-action:none; user-select:none; }
#runtime-keys button:hover { background:#35455e; }
#runtime-keys button:active, #runtime-keys button.pressed { background:#205bcc; }
#runtime-keys button:focus-visible { outline:2px solid #fff; outline-offset:1px; }
@media (any-pointer:coarse) { #runtime-keys { display:flex; max-height:45%; overflow:auto; } }
`

export const runtimeControlsScript = String.raw`
(function () {
  var defs = __KEYS__;
  var sink = null;
  var held = new Map();
  var counts = new Map();
  function release(token) {
    var item = held.get(token);
    if (!item) return;
    held.delete(token);
    var count = (counts.get(item.def[0]) || 1) - 1;
    counts.set(item.def[0], count);
    if (!count && sink) sink({ code:item.def[0], key:item.def[2], keyCode:item.def[3] }, false);
    if (!Array.from(held.values()).some(function (value) { return value.button === item.button; })) item.button.classList.remove('pressed');
  }
  function releaseAll() { Array.from(held.keys()).forEach(release); }
  window.__setEmulatorKeySink = function (next) { releaseAll(); sink = next; };
  var buttons = document.querySelectorAll('#runtime-keys button[data-emulator-key]');
  Array.prototype.forEach.call(buttons, function (button) {
    var def = defs.find(function (item) { return item[0] === button.getAttribute('data-emulator-key'); });
    function press(token) {
      if (!sink || held.has(token)) return;
      held.set(token, { def:def, button:button });
      var count = counts.get(def[0]) || 0;
      counts.set(def[0], count + 1);
      button.classList.add('pressed');
      if (!count) sink({ code:def[0], key:def[2], keyCode:def[3], focus:token.indexOf('pointer:') === 0 }, true);
    }
    button.addEventListener('pointerdown', function (event) {
      if (event.button !== 0) return;
      event.preventDefault();
      try { button.setPointerCapture(event.pointerId); } catch (e) {}
      press('pointer:' + event.pointerId);
    });
    function pointerRelease(event) { release('pointer:' + event.pointerId); }
    button.addEventListener('pointerup', pointerRelease);
    button.addEventListener('pointercancel', pointerRelease);
    button.addEventListener('lostpointercapture', pointerRelease);
    button.addEventListener('keydown', function (event) {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      if (!event.repeat) press('keyboard:' + def[0]);
    });
    button.addEventListener('keyup', function (event) {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      release('keyboard:' + def[0]);
    });
    button.addEventListener('blur', function () { release('keyboard:' + def[0]); });
    button.addEventListener('click', function (event) {
      // 屏幕阅读器的无指针激活仍可发出一次按键。
      if (event.detail !== 0) return;
      var token = 'assistive:' + def[0];
      press(token);
      setTimeout(function () { release(token); }, 80);
    });
  });
  window.addEventListener('pointerup', function (event) { release('pointer:' + event.pointerId); });
  window.addEventListener('pointercancel', function (event) { release('pointer:' + event.pointerId); });
  window.addEventListener('blur', releaseAll);
  window.addEventListener('pagehide', releaseAll);
  document.addEventListener('visibilitychange', function () { if (document.hidden) releaseAll(); });
})();
`.replace('__KEYS__', JSON.stringify(KEYS))
