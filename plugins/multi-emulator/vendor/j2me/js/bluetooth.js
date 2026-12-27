/* JSR-82 relay transport shared by the browser and WeChat hosts. */
(function (factory) {
  if (typeof module === 'object' && module.exports) {
    factory.forWeChat = function (api) {
      return factory({
        room: function (suggested) {
          return new Promise(function (resolve) {
            if (!api.showModal) { resolve(null); return; }
            api.showModal({
              title: '蓝牙对战：输入相同房间码',
              editable: true,
              placeholderText: suggested,
              success: function (result) {
                resolve(result.confirm ? (result.content || '').trim() || suggested : null);
              },
              fail: function () { resolve(null); }
            });
          });
        },
        invalidRoom: function () {
          if (api.showToast) api.showToast({ title: '使用 4–32 位字母、数字或短横线', icon: 'none' });
        },
        open: function (events) {
          var socket = api.connectSocket({ url: 'wss://qq.zixing.fun/ws/bt', fail: events.close });
          socket.onOpen(events.open);
          socket.onMessage(function (result) { events.message(result.data); });
          socket.onError(events.close);
          socket.onClose(events.close);
          return {
            send: function (data) {
              socket.send({ data: data, fail: events.close });
              return true;
            },
            close: function () { socket.close({ fail: function () {} }); }
          };
        },
        encode: function (bytes) { return api.arrayBufferToBase64(new Uint8Array(bytes).buffer); },
        decode: function (base64) {
          return String.fromCharCode.apply(null, new Uint8Array(api.base64ToArrayBuffer(base64)));
        }
      });
    };
    module.exports = factory;
    return;
  }
  window.installJ2MEBluetooth = function (Native, J2ME, asyncImpl, adapter) {
    var session = factory({
      room: function (suggested) {
        var match = /(?:^|[?&])btRoom=([^&]*)/.exec(window.location.search);
        return match ? decodeURIComponent(match[1]) : window.prompt(
          '蓝牙对战：请双方输入同一个房间码，或把下面的房间码发给对方。', suggested);
      },
      open: function (events) {
        var socket = new window.WebSocket(window.j2meBluetoothRelay || 'wss://qq.zixing.fun/ws/bt');
        socket.binaryType = 'arraybuffer';
        socket.onopen = events.open;
        socket.onmessage = function (e) {
          events.message(e.data);
          scheduleBackgroundFrame(true);
        };
        socket.onclose = socket.onerror = events.close;
        return {
          send: function (data) {
            if (socket.readyState !== 1 || socket.bufferedAmount > 524288) return false;
            socket.send(data);
            return true;
          },
          close: function () { socket.close(); }
        };
      },
      invalidRoom: function () { window.alert('房间码需包含 4–32 位字母、数字或短横线。'); },
      random: window.crypto && window.crypto.getRandomValues ? function (bytes) {
        window.crypto.getRandomValues(bytes);
      } : null,
      encode: function (bytes) { return window.btoa(String.fromCharCode.apply(null, new Uint8Array(bytes))); },
      decode: function (base64) { return window.atob(base64); }
    });
    // A MIDlet can handle multiplayer traffic on the same thread that waits
    // for LCDUI presentation. Browsers stop delivering animation frames to
    // hidden tabs, so let live links advance the pending Java frame.
    var frames = [], backgroundTimer = null, backgroundTask = false;
    function presentInBackground() {
      clearTimeout(backgroundTimer);
      backgroundTimer = null;
      if (document.hidden && session.linked()) {
        frames.slice().forEach(function (frame) { frame(true); });
      }
    }
    function scheduleBackgroundFrame(networkEvent) {
      if (!document.hidden || !session.linked() || !frames.length) return;
      if (backgroundTimer === null) backgroundTimer = setTimeout(presentInBackground, 50);
      if (networkEvent && !backgroundTask) {
        backgroundTask = true;
        window.nextTickDuringEvents(function () {
          backgroundTask = false;
          presentInBackground();
        });
      }
    }
    window.__j2meBluetoothFrame = function (run) {
      function finish(background) {
        var index = frames.indexOf(finish);
        if (index < 0) return;
        frames.splice(index, 1);
        if (background) window.cancelAnimationFrame(raf);
        run();
      }
      var raf = window.requestAnimationFrame(function () { finish(false); });
      frames.push(finish);
      scheduleBackgroundFrame(false);
    };
    document.addEventListener('visibilitychange', function () { scheduleBackgroundFrame(true); });
    window.addEventListener('pagehide', session.disconnect);
    window.__j2meBluetoothActive = session.active;
    session.install(Native, J2ME, asyncImpl, adapter);
  };
})(function createBluetooth(transport) {
  'use strict';
  var maxPacket = 8192;
  var session = null, opening = null, room = null, disposed = false;
  var ports = Object.create(null), links = Object.create(null);
  var nextLink = 0, nextQuery = 0;
  var adapter;

  function hexByte(byte) { return ('0' + byte.toString(16)).slice(-2); }

  function randomHex(size) {
    var bytes = new Uint8Array(size);
    if (transport.random) {
      transport.random(bytes);
    } else {
      for (var i = 0; i < size; i++) bytes[i] = Math.random() * 256;
    }
    return Array.prototype.map.call(bytes, hexByte).join('').toUpperCase();
  }

  function send(state, data) {
    if (state !== session) return false;
    try {
      if (state.socket.send(data)) return true;
    } catch (error) {
      // A send may race with the platform closing the socket.
    }
    leave(state);
    return false;
  }

  function control(state, message) {
    return send(state, JSON.stringify(message));
  }

  function request(state, message, transform) {
    return new Promise(function (resolve) {
      var q = message.q = ++nextQuery;
      var timer = setTimeout(function () { leave(state); }, 8000);
      state.pending[q] = function (value) {
        delete state.pending[q];
        clearTimeout(timer);
        resolve(transform && value != null ? transform(value) : value);
      };
      if (!control(state, message) && state.pending[q]) state.pending[q](null);
    });
  }

  function endLink(link, notify) {
    if (!link || link.closed) return;
    link.closed = true;
    clearTimeout(link.flushTimer);
    link.output = null;
    delete link.state.links[link.wireId];
    if (notify) control(link.state, { t: 'close', link: link.wireId });
    if (link.reader) link.reader();
    if (!link.chunks.length) delete links[link.id];
  }

  function closeLink(id) {
    var link = links[id];
    if (!link) return;
    if (!link.closed) flush(link);
    link.chunks.length = link.size = 0;
    endLink(link, true);
    delete links[id];
  }

  function leave(state) {
    if (!state || state !== session) return;
    session = null;
    clearTimeout(state.timer);
    clearInterval(state.heartbeat);
    state.connected(null);
    Object.keys(state.pending).forEach(function (q) { state.pending[q](null); });
    Object.keys(ports).forEach(function (port) {
      var service = ports[port];
      service.queued.splice(0).forEach(closeLink);
      if (service.accept) service.accept(-1);
    });
    Object.keys(state.links).forEach(function (id) { endLink(state.links[id], false); });
    if (state.socket) state.socket.close();
  }

  function addLink(state, wireId, address, mtu, packet) {
    var link = {
      id: ++nextLink, wireId: wireId, state: state, address: address, mtu: mtu, packet: packet,
      chunks: [], size: 0, offset: 0, closed: false, reader: null, output: null, written: 0
    };
    links[link.id] = state.links[wireId] = link;
    return link.id;
  }

  function onBinary(state, frame) {
    if (frame.byteLength < 4 || frame.byteLength > maxPacket + 4) return;
    var link = state.links[new DataView(frame).getUint32(0)];
    var data = new Uint8Array(frame, 4);
    if (!link || (!link.packet && !data.length)) return;
    if (link.size + data.length > 524288 || link.chunks.length >= 512) {
      endLink(link, true);
      return;
    }
    link.chunks.push(data);
    link.size += data.length;
    if (link.reader) link.reader();
  }

  function onMessage(state, data) {
    if (state !== session) return;
    if (typeof data !== 'string') {
      if (data instanceof ArrayBuffer) onBinary(state, data);
      return;
    }
    var message;
    try { message = JSON.parse(data); } catch (error) { return; }
    if (!message) return;
    if (message.q) {
      if (state.pending[message.q]) state.pending[message.q](message.value);
    } else if (message.t === 'close') {
      endLink(state.links[message.link], false);
    } else if (message.t === 'in') {
      var port = Number(message.key.slice(1));
      var service = ports[port];
      if (service) {
        service.queued = service.queued.filter(function (id) {
          if (links[id] && !links[id].closed) return true;
          closeLink(id);
          return false;
        });
      }
      if (!service || (!service.accept && service.queued.length >= 4)) {
        control(state, { t: 'close', link: message.link });
        return;
      }
      var id = addLink(state, message.link, message.addr, message.mtu, port > 30);
      if (service.accept) service.accept(id);
      else service.queued.push(id);
    }
  }

  function presence(type) {
    return { t: type, addr: adapter.address, room: room,
      visible: adapter.accessCode !== 0, class: adapter.serviceClasses };
  }

  function enter() {
    return new Promise(function (resolve) {
      var state = { connected: resolve, pending: Object.create(null), links: Object.create(null) };
      session = state;
      state.timer = setTimeout(function () { leave(state); }, 8000);
      try {
        state.socket = transport.open({
          open: function () {
            if (state !== session) return;
            state.timer && clearTimeout(state.timer);
            request(state, presence('join')).then(function (joined) {
              if (!joined || state !== session) {
                if (joined === false) room = null;
                leave(state);
                return;
              }
              state.ready = true;
              state.heartbeat = setInterval(function () { control(state, { t: 'ping' }); }, 20000);
              resolve(state);
            });
          },
          message: function (data) { onMessage(state, data); },
          close: function () { leave(state); }
        });
      } catch (error) {
        leave(state);
      }
    });
  }

  function ensure() {
    if (disposed) return Promise.resolve(null);
    if (session && session.ready) return Promise.resolve(session);
    if (opening) return opening;
    opening = Promise.resolve().then(function () {
      return room || transport.room(randomHex(8));
    }).then(function (value) {
      if (!value || disposed) return null;
      var code = value.trim().toUpperCase();
      if (!/^[A-Z0-9-]{4,32}$/.test(code)) {
        if (transport.invalidRoom) transport.invalidRoom();
        return null;
      }
      room = code;
      return enter();
    }).catch(function () { return null; }).then(function (state) {
      opening = null;
      return state;
    });
    return opening;
  }

  function query(message, transform) {
    return ensure().then(function (state) { return state ? request(state, message, transform) : null; });
  }

  function inquiry(state, until) {
    return request(state, { t: 'inq' }).then(function (devices) {
      if (!devices || devices.length || Date.now() >= until) return devices;
      return new Promise(function (resolve) {
        setTimeout(function () { resolve(state === session ? inquiry(state, until) : null); }, 450);
      });
    });
  }

  function key(port) { return (port > 30 ? 'l' : 's') + port; }

  function accept(port) {
    var service = ports[port];
    if (!service || service.accept || !session || !session.ready) return Promise.resolve(-1);
    while (service.queued.length) {
      var id = service.queued.shift();
      if (links[id] && !links[id].closed) return Promise.resolve(id);
      closeLink(id);
    }
    return new Promise(function (resolve) {
      service.accept = function (id) {
        service.accept = null;
        resolve(id);
      };
    });
  }

  function read(link, vm, array, offset, length) {
    if (!link.chunks.length) return link.closed ? -1 : null;
    var target = vm.getArrayFromAddr(array);
    var size = 0;
    do {
      var chunk = link.chunks[0];
      var remaining = chunk.length - link.offset;
      var copied = Math.min(remaining, length - size);
      target.set(chunk.subarray(link.offset, link.offset + copied), offset + size);
      size += copied;
      if (link.packet || copied === remaining) {
        link.chunks.shift();
        link.offset = 0;
        link.size -= remaining;
      } else {
        link.offset += copied;
        link.size -= copied;
      }
    } while (!link.packet && link.chunks.length && size < length);
    if (link.closed && !link.chunks.length) delete links[link.id];
    return size;
  }

  function frame(link, data) {
    var buffer = new ArrayBuffer(data.length + 4);
    new DataView(buffer).setUint32(0, link.wireId);
    new Uint8Array(buffer, 4).set(data);
    return send(link.state, buffer);
  }

  function flush(link) {
    clearTimeout(link.flushTimer);
    link.flushTimer = null;
    if (link.closed) return false;
    if (!link.written) return true;
    var data = link.output.subarray(0, link.written);
    link.written = 0;
    return frame(link, data);
  }

  function install(Native, vm, asyncImpl, local) {
    adapter = local;
    adapter.address = '02' + randomHex(5);
    adapter.name = 'J2ME ' + adapter.address.slice(6);
    adapter.accessCode = 0x9e8b33;
    var base = 'com/sun/jsr082/bluetooth/';
    function bind(signature, fn, kind) {
      var name = base + 'VirtualBluetooth.' + signature;
      Native[name] = fn;
      if (kind && vm.yieldMap) vm.yieldMap[name] = 1;
    }
    function asyncStrings(promise) {
      var result = 0;
      asyncImpl('[Ljava/lang/String;', promise.then(function (values) {
        if (!values) return 0;
        result = vm.newStringArray(values.length);
        vm.setUncollectable(result);
        var array = vm.getArrayFromAddr(result);
        values.forEach(function (value, i) { array[i] = vm.newString(value); });
        return result;
      }), function () {
        if (result) vm.unsetUncollectable(result);
      });
    }
    function sdpRows(records) {
      if (!records) return null;
      return Object.keys(records).map(function (key) {
        var bytes = transport.decode(records[key].record);
        var hex = '';
        for (var i = 0; i < bytes.length; i++) hex += hexByte(bytes.charCodeAt(i));
        return hex;
      });
    }
    var accessCode = base + 'BluetoothStack.setAccessCode.(I)Z';
    var setAccessCode = Native[accessCode];
    Native[accessCode] = function (self, code) {
      var result = setAccessCode(self, code);
      if (session && session.ready) control(session, presence('visible'));
      return result;
    };
    var serviceClasses = base + 'BluetoothStack.setServiceClasses.(I)Z';
    var setServiceClasses = Native[serviceClasses];
    Native[serviceClasses] = function (self, classes) {
      var result = setServiceClasses(self, classes);
      if (session && session.ready) control(session, presence('visible'));
      return result;
    };
    var bcc = base + 'NativeBCC.';
    Native[bcc + 'getPreknown.()Ljava/lang/String;'] = function () { return 0; };
    Native[bcc + 'getPasskey.(Ljava/lang/String;)Ljava/lang/String;'] = function () { return 0; };
    ['isPaired', 'isAuthenticated', 'isTrusted', 'isEncrypted'].forEach(function (method) {
      Native[bcc + method + '.(Ljava/lang/String;)Z'] = function () { return 0; };
    });
    Native[bcc + 'setEncryption.(Ljava/lang/String;Z)Z'] = function () { return 0; };
    Native[bcc + 'isConnected.(Ljava/lang/String;)Z'] = function (self, addr) {
      var address = vm.fromStringAddr(addr);
      return Object.keys(links).some(function (id) {
        return !links[id].closed && links[id].address === address;
      }) ? 1 : 0;
    };
    bind('inquiry.()[Ljava/lang/String;', function () {
      asyncStrings(ensure().then(function (state) {
        return state ? inquiry(state, Date.now() + 6000) : null;
      }).then(function (devices) {
        return devices && devices.map(function (row) { return row[0] + row[1]; });
      }));
    }, true);
    bind('records.(Ljava/lang/String;)[Ljava/lang/String;', function (self, address) {
      asyncStrings(query({ t: 'sdp', addr: vm.fromStringAddr(address) }).then(sdpRows));
    }, true);
    bind('reserve.(Z)I', function (self, packet) {
      if (Object.keys(ports).length >= 12) return -1;
      var port = packet ? 4097 : 1;
      while (ports[port]) port += packet ? 2 : 1;
      ports[port] = { queued: [], accept: null };
      return port;
    });
    bind('publish.(II[B)Z', function (self, port, mtu, array) {
      var service = ports[port];
      var bytes = vm.getArrayFromAddr(array);
      if (!service || !bytes.length || bytes.length > maxPacket) return 0;
      var record = transport.encode(bytes);
      asyncImpl('Z', ensure().then(function (state) {
        if (!state || ports[port] !== service) return 0;
        return request(state, { t: 'reg', key: key(port), record: record, mtu: mtu }).then(function (ok) {
          return ok && ports[port] === service ? 1 : 0;
        });
      }));
    }, true);
    bind('releasePort.(I)V', function (self, port) {
      var service = ports[port];
      if (!service) return;
      delete ports[port];
      if (session && session.ready) control(session, { t: 'unreg', key: key(port) });
      service.queued.splice(0).forEach(closeLink);
      if (service.accept) service.accept(-1);
    });
    bind('accept.(I)I', function (self, port) { asyncImpl('I', accept(port)); }, true);
    bind('connect0.(Ljava/lang/String;II)I', function (self, address, port, mtu) {
      var peer = vm.fromStringAddr(address).toUpperCase();
      asyncImpl('I', ensure().then(function (state) {
        if (!state) return -1;
        return request(state, { t: 'conn', addr: peer, key: key(port), mtu: mtu }, function (result) {
          return addLink(state, result.link, peer, result.mtu, port > 30);
        }).then(function (id) { return id || -1; });
      }));
    }, true);
    bind('peer.(I)Ljava/lang/String;', function (self, id) { return links[id] ? vm.newString(links[id].address) : 0; });
    bind('mtu.(I)I', function (self, id) { return links[id] ? links[id].mtu : 0; });
    bind('receive.(I[BIIZ)I', function (self, id, array, offset, length) {
      var link = links[id];
      if (!link) return -1;
      var result = read(link, vm, array, offset, length);
      if (result !== null) return result;
      asyncImpl('I', new Promise(function (resolve) {
        link.reader = function () {
          link.reader = null;
          resolve(read(link, vm, array, offset, length));
        };
      }));
    }, true);
    bind('available.(I)I', function (self, id) {
      var link = links[id];
      if (!link || (link.closed && !link.chunks.length)) return -1;
      return link.packet ? (link.chunks.length ? 1 : 0) : link.size;
    });
    bind('send.(I[BIIZ)I', function (self, id, array, offset, length) {
      var link = links[id];
      if (!link || link.closed) return -1;
      var bytes = vm.getArrayFromAddr(array);
      if (link.packet) return frame(link, bytes.subarray(offset, offset + length)) ? length : -1;
      if (!link.output) link.output = new Uint8Array(maxPacket);
      var count = Math.min(length, maxPacket - link.written);
      link.output.set(bytes.subarray(offset, offset + count), link.written);
      link.written += count;
      if (link.written === maxPacket) return flush(link) ? count : -1;
      if (!link.flushTimer) link.flushTimer = setTimeout(function () { flush(link); }, 0);
      return count;
    });
    bind('flush.(I)Z', function (self, id) { return links[id] && flush(links[id]) ? 1 : 0; });
    bind('close.(I)V', function (self, id) { closeLink(id); });
  }

  return {
    install: install,
    linked: function () { return !!(session && Object.keys(session.links).length); },
    disconnect: function () { leave(session); },
    dispose: function () { disposed = true; leave(session); },
    active: function () {
      return !!(opening || Object.keys(ports).length || Object.keys(links).length ||
        (session && Object.keys(session.pending).length));
    }
  };
});
