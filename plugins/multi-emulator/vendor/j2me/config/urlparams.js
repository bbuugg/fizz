
Object.assign(config, window.javaGameConfig);
config.args = [];
if (config.midletClassName) config._midletClassNameFromURL = true;
try { if (localStorage.getItem('j2me.player.hdText') === '0') config.hires = 1; } catch (_) {}
// No external socket proxy for local games.
window.evalNative = function (command, params, callback) {
  if (command === 'request' && callback) setTimeout(function () { callback({statusCode: -1, error: 'offline'}); }, 0);
  return null;
};
