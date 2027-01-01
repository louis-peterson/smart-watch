const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { spawn } = require("node:child_process");
const path = require("node:path");

function setup(options = {}) {
  const listeners = new Map();
  const received = [];
  const hats = [];
  const runtimeListeners = new Map();
  const timers = new Map();
  let nextTimer = 0;
  let settings = options.settings || [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  let packet = [];
  let extension;
  const categories = new Map();
  const rx = {
    async startNotifications() {},
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name, callback) {
      if (listeners.get(name) === callback) listeners.delete(name);
    }
  };
  const tx = {
    async writeValueWithResponse(value) {
      const data = Array.from(value);
      received.push(data);
      if (!packet.length && data[0] !== 0xcd) return;
      packet = packet.concat(data);
      const length = (packet[1] << 8) + packet[2] + 3;
      if (packet.length < length) return;
      const ack = [0xdc, 0, 5, packet[3], packet[5], length >> 8, length & 255, 1];
      const request = packet;
      packet = [];
      const listener = listeners.get("characteristicvaluechanged");
      if (request[3] === 0x12 && request[5] === 0x07 && !options.ignoreWrites) {
        settings = request.slice(8);
      }
      const readData = request[3] === 0x1a && request[5] === 0x04 ? settings : null;
      const response = readData
        ? [0xcd, 0, 5 + readData.length, 0x1a, 1, request[5], 0, readData.length, ...readData] : ack;
      for (const piece of [response.slice(0, 3), response.slice(3)]) {
        const bytes = Uint8Array.from(piece);
        listener({ target: { value: new DataView(bytes.buffer) } });
      }
    }
  };
  const service = {
    async getCharacteristic(uuid) {
      return uuid.startsWith("6e400002") ? tx : rx;
    }
  };
  const batteryService = {
    async getCharacteristic() {
      return { async readValue() {
        if (options.batteryError) throw new Error("Battery unavailable");
        return new DataView(Uint8Array.from([options.batteryLevel ?? 87]).buffer);
      } };
    }
  };
  const infoService = {
    async getCharacteristic(uuid) {
      const versions = { "00002a26": "V26178", "00002a27": "01", "00002a28": "001000010000011",
        "00002a29": "Maker", "00002a24": "Model Number" };
      const value = versions[uuid.slice(0, 8)];
      if (value === undefined) throw new Error("Characteristic unavailable");
      return { async readValue() {
        const bytes = new TextEncoder().encode(value);
        return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      } };
    }
  };
  const deviceListeners = new Map();
  let connectionFailures = options.connectFailures || 0;
  const gatt = {
    connected: false,
    async connect() {
      if (connectionFailures > 0) {
        connectionFailures--;
        throw new Error("Bluetooth connection failed");
      }
      this.connected = true;
      return {
        async getPrimaryService(uuid) {
          if (uuid.startsWith("0000180f")) return batteryService;
          if (uuid.startsWith("0000180a")) return infoService;
          return service;
        },
        async getPrimaryServices() {
          if (options.serviceError) throw new Error("Bluetooth services unavailable");
          return [{ uuid: "6e400001-b5a3-f393-e0a9-e50e24dcca9d" },
            { uuid: "0000180f-0000-1000-8000-00805f9b34fb" }];
        }
      };
    },
    disconnect() {
      this.connected = false;
      const listener = deviceListeners.get("gattserverdisconnected");
      if (listener) listener();
    }
  };
  const device = { id: "fake-watch", name: "716", gatt,
    addEventListener(name, callback) { deviceListeners.set(name, callback); },
    removeEventListener(name, callback) {
      if (deviceListeners.get(name) === callback) deviceListeners.delete(name);
    } };
  const Scratch = {
    fetch: options.fetch,
    extensions: { unsandboxed: true, register(value) {
      categories.set(value.getInfo().id, value);
      if (value.getInfo().id === "louisfitprowatch") extension = value;
    } },
    BlockType: { COMMAND: "command", BOOLEAN: "boolean", REPORTER: "reporter", EVENT: "event" },
    ArgumentType: { STRING: "string", NUMBER: "number" },
    vm: { runtime: { on(event, callback) { runtimeListeners.set(event, callback); }, startHats(opcode, args) {
      hats.push({ opcode, watch: args.WATCH, ...(args.STATE ? { state: args.STATE } : {}),
        ...(args.BUTTON ? { button: args.BUTTON } : {}) });
    } } }
  };
  let selected = 0;
  const secondListeners = new Map();
  const secondGatt = {
    connected: false,
    async connect() {
      this.connected = true;
      return { async getPrimaryService() { return service; } };
    },
    disconnect() {
      this.connected = false;
      const listener = secondListeners.get("gattserverdisconnected");
      if (listener) listener();
    }
  };
  const secondDevice = { id: "another-watch", name: "716", gatt: secondGatt,
    addEventListener(name, callback) { secondListeners.set(name, callback); },
    removeEventListener(name, callback) {
      if (secondListeners.get(name) === callback) secondListeners.delete(name);
    } };
  const navigator = { bluetooth: { async requestDevice() {
    if (options.selectionOrder) return options.selectionOrder[selected++] === 1 ? secondDevice : device;
    return options.twoWatches && selected++ > 0 ? secondDevice : device;
  } } };
  vm.runInNewContext(fs.readFileSync("penguinmod_watch.js", "utf8"), {
    Scratch, navigator, console: { error() {} },
    WebSocket: options.WebSocket, prompt: options.prompt,
    setTimeout: options.fakeTimers ? (callback, delay) => {
      const id = ++nextTimer;
      timers.set(id, { callback, delay });
      return id;
    } : setTimeout,
    clearTimeout: options.fakeTimers ? id => timers.delete(id) : clearTimeout,
    Uint8Array, DataView, Date, Number, Map, Promise, Error, TextEncoder, TextDecoder
  });
  return { extension, categories, received, listeners, deviceListeners, hats,
    emit(event) { runtimeListeners.get(event)(); },
    async fireTimer(delay) {
      const entry = Array.from(timers).find(([, timer]) => timer.delay === delay);
      assert.ok(entry, `No ${delay}ms timer scheduled`);
      timers.delete(entry[0]);
      entry[1].callback();
      await new Promise(resolve => setImmediate(resolve));
    },
    timerCount() { return timers.size; } };
}

test("computer bridge connects saved watches and supports existing blocks", async () => {
  const requests = [];
  let andrewFailures = 1;
  class FakeWebSocket {
    static OPEN = 1;
    constructor(url) {
      assert.equal(url, "ws://127.0.0.1:8765");
      this.readyState = 1;
      queueMicrotask(() => this.onopen());
    }
    send(text) {
      const request = JSON.parse(text);
      if (request.code) {
        assert.equal(request.code, "temporary-code");
        queueMicrotask(() => this.onmessage({ data: JSON.stringify({ event: "ready", watches: ["Louis", "Andrew"] }) }));
        return;
      }
      requests.push(request);
      queueMicrotask(() => {
        let result = true;
        let error;
        if (request.operation === "connect" && request.watch === "Andrew" && andrewFailures-- > 0) {
          error = "Out of range";
        } else if (request.operation === "services") {
          result = ["6e400001-b5a3-f393-e0a9-e50e24dcca9d", "0000180f-0000-1000-8000-00805f9b34fb"];
        } else if (request.operation === "read") {
          result = [76];
        } else if (request.operation === "write") {
          const bytes = request.data;
          if (bytes[0] === 0xcd) {
            const ack = [0xdc, 0, 5, bytes[3], bytes[5], 0, bytes.length, 1];
            this.onmessage({ data: JSON.stringify({ event: "notification", watch: request.watch, data: ack }) });
          }
        }
        this.onmessage({ data: JSON.stringify({ id: request.id, result, error }) });
      });
    }
    close() {
      this.readyState = 3;
      queueMicrotask(() => this.onclose());
    }
  }
  const { extension } = setup({ WebSocket: FakeWebSocket, prompt: () => "temporary-code" });
  await assert.rejects(extension.connectSavedWatches(), /Andrew: Out of range/);
  assert.equal(extension.listWatches(), "Louis, Andrew");
  assert.equal(extension.connected({ WATCH: "Louis" }), true);
  assert.equal(extension.connected({ WATCH: "Andrew" }), false);
  const connectRequests = requests.filter(request => request.operation === "connect");
  assert.deepEqual(connectRequests.map(request => request.watch), ["Louis", "Andrew"]);
  await extension.retryFailedConnections();
  assert.equal(extension.connected({ WATCH: "Andrew" }), true);
  await extension.vibrate({ WATCH: "Louis" });
  assert.deepEqual(requests.find(request => request.operation === "write").data, [0xcd, 0, 6, 0x12, 1, 0x0b, 0, 1, 1]);
  assert.equal(await extension.battery({ WATCH: "Andrew" }), 76);
  const before = requests.filter(request => request.operation === "connect").length;
  await extension.connectSavedWatches();
  assert.equal(requests.filter(request => request.operation === "connect").length, before);
});

test("PenguinMod and the Python bridge communicate end to end with simulated watches", async () => {
  const script = [
    "import asyncio, sys",
    "from websockets.asyncio.server import serve",
    "from penguinmod_bridge import handle_socket",
    "from test_penguinmod_bridge import FakeClient",
    "async def main():",
    "    async with serve(lambda ws: handle_socket(ws, 'test-code', {'Louis': 'a', 'Andrew': 'offline'}, FakeClient), '127.0.0.1', 0) as server:",
    "        print('PORT:' + str(server.sockets[0].getsockname()[1]), flush=True)",
    "        await asyncio.to_thread(sys.stdin.readline)",
    "asyncio.run(main())"
  ].join("\n");
  const child = spawn(path.join(__dirname, ".venv", "Scripts", "python.exe"), ["-u", "-c", script],
    { cwd: __dirname, stdio: ["pipe", "pipe", "pipe"] });
  let extension;
  try {
    const port = await new Promise((resolve, reject) => {
      let output = "";
      let errors = "";
      const timer = setTimeout(() => reject(new Error(`Bridge did not start: ${errors}`)), 10000);
      child.stderr.on("data", data => { errors += data; });
      child.on("error", error => { clearTimeout(timer); reject(error); });
      child.on("exit", () => { clearTimeout(timer); reject(new Error(`Bridge exited: ${errors}`)); });
      child.stdout.on("data", data => {
        output += data;
        const match = /PORT:(\d+)/.exec(output);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    class TestWebSocket extends WebSocket {
      constructor() { super(`ws://127.0.0.1:${port}`); }
    }
    ({ extension } = setup({ WebSocket: TestWebSocket, prompt: () => "test-code" }));
    await assert.rejects(extension.connectSavedWatches(), /Andrew: Out of range/);
    await extension.vibrate({ WATCH: "Louis" });
    assert.equal(await extension.battery({ WATCH: "Louis" }), 72);
    assert.equal(extension.connected({ WATCH: "Andrew" }), false);
  } finally {
    if (extension && extension.bridge) extension.bridge.close();
    child.stdin.end("\n");
    if (child.exitCode === null) await new Promise(resolve => child.once("exit", resolve));
  }
});

function setupMany(names, options = {}) {
  let extension;
  const categories = new Map();
  const writes = [];
  const releases = [];
  const hats = [];
  const runtimeListeners = new Map();
  const devices = names.map((name, index) => {
    const listeners = new Map();
    const deviceListeners = new Map();
    const rx = {
      async startNotifications() {},
      addEventListener(type, fn) { listeners.set(type, fn); },
      removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); }
    };
    const tx = {
      async writeValueWithResponse(value) {
        const bytes = Array.from(value);
        writes.push({ name, bytes });
        if (options.failWatch === name) throw new Error("Write failed");
        const respond = () => {
          const ack = Uint8Array.from([0xdc, 0, 5, bytes[3], bytes[5], 0, bytes.length, 1]);
          listeners.get("characteristicvaluechanged")({ target: { value: new DataView(ack.buffer) } });
        };
        if (options.holdWrites) {
          await new Promise(resolve => releases.push(() => { respond(); resolve(); }));
        } else {
          respond();
        }
      }
    };
    const service = { async getCharacteristic(uuid) { return uuid.startsWith("6e400002") ? tx : rx; } };
    const battery = { async getCharacteristic() {
      return { async readValue() {
        return new DataView(Uint8Array.from([options.batteryLevels?.[name] ?? 80 + index]).buffer);
      } };
    } };
    const gatt = {
      connected: false,
      async connect() {
        this.connected = true;
        return { async getPrimaryService(uuid) { return uuid.startsWith("0000180f") ? battery : service; } };
      },
      disconnect() {
        this.connected = false;
        const callback = deviceListeners.get("gattserverdisconnected");
        if (callback) callback();
      }
    };
    return { id: `device-${index}`, name, gatt,
      addEventListener(type, fn) { deviceListeners.set(type, fn); },
      removeEventListener(type, fn) { if (deviceListeners.get(type) === fn) deviceListeners.delete(type); } };
  });
  let next = 0;
  const Scratch = {
    extensions: { unsandboxed: true, register(value) {
      categories.set(value.getInfo().id, value);
      if (value.getInfo().id === "louisfitprowatch") extension = value;
    } },
    BlockType: { COMMAND: "command", BOOLEAN: "boolean", REPORTER: "reporter", EVENT: "event" },
    ArgumentType: { STRING: "string", NUMBER: "number" },
    vm: { runtime: { on(event, callback) { runtimeListeners.set(event, callback); },
      startHats(opcode, args) { hats.push({ opcode, watch: args.WATCH }); } } }
  };
  const navigator = { bluetooth: { async requestDevice() { return devices[next++]; } } };
  vm.runInNewContext(fs.readFileSync("penguinmod_watch.js", "utf8"), {
    Scratch, navigator, console: { error() {} }, setTimeout, clearTimeout,
    Uint8Array, DataView, Date, Number, Map, Promise, Error, TextEncoder, TextDecoder
  });
  return { extension, categories, devices, writes, releases, hats,
    emit(event) { runtimeListeners.get(event)(); } };
}

test("named groups follow renames and reject removed or replaced members", async () => {
  const { extension } = setup({ twoWatches: true });
  await extension.connect({ WATCH: "Louis" });
  extension.createNamedGroup({ WATCH: "Louis", NAME: "family" });
  const group = extension.watchTargets().find(option => option.text === "Group: family").value;
  assert.equal(extension.listNamedGroups(), "family");
  extension.renameWatch({ WATCH: "Louis", NAME: "Renamed" });
  await extension.vibrate({ WATCH: group });
  await extension.connect({ WATCH: "Renamed" });
  assert.throws(() => extension.vibrate({ WATCH: group }), /removed or replaced/);
  extension.deleteNamedGroup({ NAME: "family" });
  assert.throws(() => extension.vibrate({ WATCH: group }), /deleted/);
  extension.createNamedGroup({ WATCH: "Renamed", NAME: "family" });
  extension.removeWatch({ WATCH: "Renamed" });
  assert.throws(() => extension.vibrate({ WATCH: group }), /removed or replaced/);
});

test("retry only retries failed connections and keeps failures after a rename", async () => {
  const { extension } = setup({ connectFailures: 2 });
  await assert.rejects(extension.connect({ WATCH: "Louis" }), /Bluetooth connection failed/);
  extension.renameWatch({ WATCH: "Louis", NAME: "Renamed" });
  await assert.rejects(extension.retryFailedConnections(), /Renamed: Bluetooth connection failed/);
  await extension.retryFailedConnections();
  assert.equal(extension.connected({ WATCH: "Renamed" }), true);
  extension.disconnect({ WATCH: "Renamed" });
  await extension.retryFailedConnections();
  assert.equal(extension.connected({ WATCH: "Renamed" }), false);
});

test("timed vibration repeats the verified packet and stops with the project", async () => {
  const { extension, received, emit } = setup();
  await extension.connect({ WATCH: "Louis" });
  await assert.rejects(extension.vibrateFor({ WATCH: "Louis", SECONDS: 0 }), /positive/);
  assert.equal(received.length, 0);
  await extension.vibrateFor({ WATCH: "Louis", SECONDS: 0.26 });
  assert.ok(received.length >= 2 && received.length <= 3);
  for (const packet of received) assert.deepEqual(packet, [0xcd, 0, 6, 0x12, 1, 0x0b, 0, 1, 1]);
  const before = received.length;
  const operation = extension.vibrateFor({ WATCH: "Louis", SECONDS: 1 });
  await new Promise(resolve => setTimeout(resolve, 20));
  emit("PROJECT_STOP_ALL");
  await operation;
  assert.equal(received.length, before + 1);
});

test("timed group vibration waits for acknowledgements and cancels queued starts", async () => {
  const { extension, writes, releases, emit } = setupMany(["Louis", "Andrew"], { holdWrites: true });
  await extension.connect({ WATCH: "Louis" });
  await extension.connect({ WATCH: "Andrew" });
  const group = extension.watchTargets().find(option => option.text.startsWith("All watches")).value;
  const cancelled = extension.vibrateFor({ WATCH: group, SECONDS: 1 });
  emit("PROJECT_STOP_ALL");
  await cancelled;
  assert.equal(writes.length, 0);
  const running = extension.vibrateFor({ WATCH: group, SECONDS: 1 });
  try {
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(writes.length, 2);
  } finally {
    emit("PROJECT_STOP_ALL");
    releases.forEach(release => release());
  }
  await running;
  assert.equal(writes.length, 2);
});

test("buzz patterns and Morse start and stop each buzz", async () => {
  const { extension, received, emit } = setup();
  await extension.connect({ WATCH: "Louis" });
  const values = () => received.map(packet => packet[8]);
  await extension.buzzPattern({ WATCH: "Louis", PATTERN: "double" });
  assert.deepEqual(values(), [1, 0, 1, 0]);
  received.length = 0;
  await extension.buzzMorse({ WATCH: "Louis", WORD: "et" });
  assert.deepEqual(values(), [1, 0, 1, 0]);
  await assert.rejects(extension.buzzPattern({ WATCH: "Louis", PATTERN: "abc" }), /pattern/);
  await assert.rejects(extension.buzzMorse({ WATCH: "Louis", WORD: "?" }), /Morse/);
  received.length = 0;
  const running = extension.buzzPattern({ WATCH: "Louis", PATTERN: "SOS" });
  await new Promise(resolve => setTimeout(resolve, 20));
  emit("PROJECT_STOP_ALL");
  await running;
  assert.deepEqual(values(), [1, 0]);
});

test("countdowns and alarms wait, then act unless the project stops", async () => {
  const { extension, received, emit } = setup();
  await extension.connect({ WATCH: "Louis" });
  const util = { startHats() {} };
  await extension.countdownBuzz({ WATCH: "Louis", SECONDS: 0.05 });
  assert.equal(received.length, 1);
  await extension.countdownMessage({ WATCH: "Louis", SECONDS: 0.05, MESSAGE: "Hi" }, util);
  assert.ok(received.length > 1);
  await assert.rejects(extension.alarmBuzz({ WATCH: "Louis", TIME: "25:00" }), /HH:MM/);
  const before = received.length;
  const waiting = [
    extension.countdownBuzz({ WATCH: "Louis", SECONDS: 60 }),
    extension.alarmBuzz({ WATCH: "Louis", TIME: "07:30" })
  ];
  await new Promise(resolve => setTimeout(resolve, 20));
  emit("PROJECT_STOP_ALL");
  await Promise.all(waiting);
  assert.equal(received.length, before);
  assert.equal(extension.randomWatch(), "Louis");
});

test("repeat reminders fire again until stopped", async () => {
  const { extension, received, emit, fireTimer, timerCount } = setup({ fakeTimers: true });
  await extension.connect({ WATCH: "Louis" });
  assert.throws(() => extension.startBuzzReminder({ WATCH: "Louis", MINUTES: 0 }), /minutes/);
  extension.startBuzzReminder({ WATCH: "Louis", MINUTES: 2 });
  assert.equal(received.length, 0);
  await fireTimer(120000);
  await fireTimer(120000);
  assert.equal(received.length, 2);
  extension.startMessageReminder({ WATCH: "Louis", MINUTES: 3, MESSAGE: "Drink water" });
  extension.stopReminders({ WATCH: "Louis" });
  assert.equal(timerCount(), 0);
  extension.startBuzzReminder({ WATCH: "Louis", MINUTES: 2 });
  emit("PROJECT_STOP_ALL");
  assert.equal(timerCount(), 0);
});

test("driver-based settings blocks send the documented bytes", async () => {
  const { categories, extension, received } = setup();
  await extension.connect({ WATCH: "Louis" });
  const settings = categories.get("louisfitprosettings");
  await categories.get("louisfitprosteps").setStepGoal({ WATCH: "Louis", STEPS: 1500 });
  assert.deepEqual(received.at(-1), [0xcd, 0, 9, 0x12, 1, 0x03, 0, 4, 0, 0, 0x05, 0xdc]);
  await settings.setDoNotDisturb({ WATCH: "Louis", STATE: "on", START: "22:00", END: "07:30" });
  assert.deepEqual(received.at(-1), [0xcd, 0, 10, 0x12, 1, 0x14, 0, 5, 1, 5, 40, 1, 194]);
  await settings.showWatchCall({ WATCH: "Louis", NAME: "Al" });
  assert.deepEqual(received.at(-1), [0xcd, 0, 11, 0x12, 1, 0x11, 0, 6, 1, 0, 0, 65, 108, 32]);
  await assert.rejects(settings.setWristLight({ WATCH: "Louis", STATE: "on", START: "8", END: "20:00" }), /HH:MM/);
});

test("drawings are padded to watch lines, and pages and calls use confirmed commands", async () => {
  const { categories, extension, received } = setup();
  await extension.connect({ WATCH: "Louis" });
  const pen = categories.get("louisfitpropen");
  const page = categories.get("louisfitpropage");
  pen.drawWatchLine({ X1: 0, Y1: 0, X2: 2, Y2: 2 });
  assert.throws(() => pen.drawWatchPoint({ X: 0, Y: 3 }), /0 to 2/);
  await pen.sendWatchDrawing({ WATCH: "Louis" });
  const bytes = received.flat();
  const picture = ["#", ".#", "..#"].map(row => row.padEnd(21, ".")).join("");
  assert.ok(Buffer.from(bytes).includes(picture));
  await categories.get("louisfitprosettings").showWatchCall({ WATCH: "Louis", NAME: "Al" });
  assert.ok(Buffer.from(received.flat()).includes(Buffer.from([0x12, 1, 0x07, 0, 11, 1, 1])));
  await page.goToWatchPage({ WATCH: "Louis", PAGE: "camera" });
  assert.deepEqual(received.at(-1), [0xcd, 0, 6, 0x12, 1, 0x0c, 0, 1, 1]);
  await assert.rejects(async () => page.goToWatchPage({ WATCH: "Louis", PAGE: "sleep" }), /camera and heart rate/);
});

test("real town weather is looked up and sent to the watch", async () => {
  const fetch = async url => ({ ok: true, async json() {
    return url.includes("geocoding")
      ? { results: [{ name: "Paris", admin1: "Ile-de-France", country: "France", latitude: 1, longitude: 2 },
        { name: "Paris", admin1: "Texas", country: "United States", latitude: 3, longitude: 4 }] }
      : { current: { temperature_2m: -2.6, weather_code: 73 } };
  } });
  const { extension, categories, received } = setup({ fetch });
  await extension.connect({ WATCH: "Louis" });
  const weather = categories.get("louisfitproweather");
  assert.equal(await weather.townWeatherReport({ TOWN: "Paris, Texas" }), "Paris, Texas, United States: snow, -3 C");
  await weather.sendTownWeather({ WATCH: "Louis", TOWN: "Paris" });
  assert.deepEqual(received.at(-1).slice(-4), [253, 253, 8, 0]);
  await assert.rejects(weather.sendTownWeather({ WATCH: "Louis", TOWN: "Paris, Nowhere" }), /Could not find/);
});

test("low battery checks and monitors alert on a new low and stop cleanly", async () => {
  const options = { fakeTimers: true, batteryLevel: 15 };
  const { extension, hats, emit, fireTimer, timerCount } = setup(options);
  await extension.connect({ WATCH: "Louis" });
  const alerts = () => hats.filter(hat => hat.opcode === "louisfitprobattery_whenLowBattery");
  await extension.checkLowBattery({ WATCH: "Louis", PERCENT: 20 });
  assert.equal(alerts().length, 1);
  await extension.startBatteryMonitor({ WATCH: "Louis", PERCENT: 20, SECONDS: 1 });
  assert.equal(alerts().length, 2);
  await fireTimer(1000);
  assert.equal(alerts().length, 2);
  options.batteryLevel = 30;
  await fireTimer(1000);
  options.batteryLevel = 10;
  await fireTimer(1000);
  assert.equal(alerts().length, 3);
  emit("PROJECT_STOP_ALL");
  assert.equal(timerCount(), 0);
  await extension.startBatteryMonitor({ WATCH: "Louis", PERCENT: 20, SECONDS: 1 });
  extension.stopBatteryMonitor({ WATCH: "Louis" });
  assert.equal(timerCount(), 0);
  options.batteryError = true;
  await assert.rejects(extension.startBatteryMonitor({ WATCH: "Louis", PERCENT: 20, SECONDS: 1 }), /Battery unavailable/);
  assert.equal(timerCount(), 0);
  options.batteryError = false;
  await extension.startBatteryMonitor({ WATCH: "Louis", PERCENT: 20, SECONDS: 1 });
  options.batteryError = true;
  await fireTimer(1000);
  assert.match(extension.lastError(), /Battery unavailable/);
  assert.equal(timerCount(), 0);
  options.batteryError = false;
  await extension.startBatteryMonitor({ WATCH: "Louis", PERCENT: 20, SECONDS: 1 });
  extension.disconnect({ WATCH: "Louis" });
  assert.equal(timerCount(), 0);
  await assert.rejects(extension.startBatteryMonitor({ WATCH: "Louis", PERCENT: 20, SECONDS: 0 }), /interval/);
});

test("different messages are validated before sending and report partial failures", async () => {
  const { extension, categories, writes, hats } = setupMany(["Louis", "Andrew"], { failWatch: "Andrew" });
  await extension.connect({ WATCH: "Louis" });
  await extension.connect({ WATCH: "Andrew" });
  const messaging = categories.get("louisfitpromessaging");
  const util = { startHats(opcode, args) { hats.push({ opcode, watch: args.WATCH }); } };
  const send = messages => messaging.sendDifferentMessages({ MESSAGES: JSON.stringify(messages) }, util);
  await assert.rejects(send([{ watch: "Louis", message: "hi" }, { watch: "louis", message: "again" }]), /more than once/);
  await assert.rejects(send([{ watch: "Louis", message: "hi" }, { watch: "Andrew", message: "é".repeat(91) }]), /180/);
  assert.equal(writes.length, 0);
  await assert.rejects(send([{ watch: "Louis", message: "hi" }, { watch: "Andrew", message: "hello" }]), /Andrew: Write failed/);
  assert.deepEqual(writes.map(write => write.name), ["Louis", "Andrew"]);
  assert.ok(hats.some(hat => hat.opcode === "louisfitpromessaging_whenMessageAcknowledged" && hat.watch === "Louis"));
});

test("lists every selection for six watches and runs group actions concurrently", async () => {
  const names = ["Louis", "Landon", "Alma", "Andrew", "Aaron", "George"];
  const { extension, categories, writes, releases } = setupMany(names, { holdWrites: true });
  for (const name of names) await extension.connect({ WATCH: name });
  const options = extension.watchTargets();
  assert.equal(options.length, 63);
  assert.equal(options.filter(option => option.text.startsWith("All watches")).length, 1);
  const group = options.find(option => option.text === "Louis, Andrew, George").value;
  const info = extension.getInfo();
  assert.equal(info.blocks.find(block => block.opcode === "vibrate").arguments.WATCH.menu, "watchTargets");
  assert.equal(info.blocks.find(block => block.opcode === "factoryReset").arguments.WATCH.menu, "watchNames");
  assert.equal(info.blocks.find(block => block.opcode === "connected").arguments.WATCH.menu, "watchNames");
  assert.equal(categories.get("louisfitprocontrols").watchTargets().length, 63);
  const operation = extension.vibrate({ WATCH: group });
  await new Promise(resolve => setImmediate(resolve));
  try {
    assert.deepEqual(writes.map(write => write.name), ["Louis", "Andrew", "George"]);
    for (const write of writes) assert.deepEqual(write.bytes, [0xcd, 0, 6, 0x12, 1, 0x0b, 0, 1, 1]);
  } finally {
    releases.forEach(release => release());
  }
  await operation;
  const battery = JSON.parse(await extension.battery({ WATCH: group }));
  assert.deepEqual(battery, [
    { watch: "Louis", value: 80 }, { watch: "Andrew", value: 83 }, { watch: "George", value: 85 }
  ]);
  assert.deepEqual(JSON.parse(await extension.batteryBelowResults({ WATCH: group, PERCENT: 84 })), [
    { watch: "Louis", value: true }, { watch: "Andrew", value: true }, { watch: "George", value: false }
  ]);
  assert.equal(await extension.battery({ WATCH: "Louis" }), 80);
});

test("reports group failures, reconnects groups, and rejects stale group names", async () => {
  const { extension, writes } = setupMany(["Louis", "Andrew"], { failWatch: "Andrew" });
  await extension.connect({ WATCH: "Louis" });
  await extension.connect({ WATCH: "Andrew" });
  const group = extension.watchTargets().find(option => option.text.startsWith("All watches")).value;
  await assert.rejects(extension.vibrate({ WATCH: group }), /Andrew: Write failed/);
  assert.deepEqual(writes.map(write => write.name), ["Louis", "Andrew"]);
  extension.disconnect({ WATCH: "Andrew" });
  const result = JSON.parse(await extension.battery({ WATCH: group }));
  assert.equal(result[0].value, 80);
  assert.match(result[1].error, /Connect the watch first/);
  assert.match(extension.lastError(), /Andrew/);
  await extension.reconnect({ WATCH: group });
  assert.equal(extension.connected({ WATCH: "Andrew" }), true);
  extension.renameWatch({ WATCH: "Andrew", NAME: "Renamed" });
  assert.throws(() => extension.vibrate({ WATCH: group }), /removed or renamed/);
  assert.equal(writes.length, 2);
});

test("group encoding distinguishes names containing commas and reports invalid selections", async () => {
  const { extension } = setupMany(["Louis, Jr", "Andrew"]);
  await extension.connect({ WATCH: "Louis, Jr" });
  await extension.connect({ WATCH: "Andrew" });
  const group = extension.watchTargets().find(option => option.text.startsWith("All watches")).value;
  assert.deepEqual(JSON.parse(await extension.connectedResults({ WATCH: group })), [
    { watch: "Louis, Jr", value: true }, { watch: "Andrew", value: true }
  ]);
  assert.throws(() => extension.connectedResults({ WATCH: "@fitpro-group:invalid" }), /Invalid watch group/);
});

test("registers separate categories with icons while retaining old block IDs", async () => {
  const { extension, categories, hats } = setup();
  assert.deepEqual(Array.from(categories.keys()), [
    "louisfitprowatch", "louisfitpromessaging", "louisfitprocontrols", "louisfitprotime",
    "louisfitprohealth", "louisfitprobattery", "louisfitproinfo", "louisfitprofun", "louisfitprosettings",
    "louisfitpromusic",
    "louisfitprocamera", "louisfitprosteps", "louisfitprosports", "louisfitprofaces",
    "louisfitprosleep", "louisfitproweather", "louisfitpropen", "louisfitpropage"
  ]);
  const original = extension.getInfo();
  const messaging = categories.get("louisfitpromessaging");
  const controls = categories.get("louisfitprocontrols");
  for (const category of categories.values()) {
    assert.match(category.getInfo().menuIconURI, /^data:image\/svg\+xml,/);
  }
  const visible = Array.from(categories.values()).flatMap(category =>
    category.getInfo().blocks.filter(block => !block.hideFromPalette).map(block => block.opcode));
  assert.equal(new Set(visible).size, visible.length);
  for (const block of original.blocks) assert.equal(visible.filter(opcode => opcode === block.opcode).length, 1);
  assert.equal(original.blocks.find(block => block.opcode === "sendMessage").hideFromPalette, true);
  await extension.connect({ WATCH: "Louis" });
  assert.deepEqual(Array.from(messaging.watchNames()), ["Louis"]);
  assert.equal(await categories.get("louisfitprobattery").battery({ WATCH: "Louis" }), 87);
  assert.equal(controls.getInfo().blocks.find(block => block.opcode === "battery").hideFromPalette, true);
  const util = { startHats(opcode, args) { hats.push({ opcode, watch: args.WATCH }); } };
  await messaging.sendMessage({ WATCH: "Louis", MESSAGE: "Hi" }, util);
  assert.deepEqual(hats, [
    { opcode: "louisfitprowatch_whenMessageAcknowledged", watch: "Louis" },
    { opcode: "louisfitpromessaging_whenMessageAcknowledged", watch: "Louis" }
  ]);
});

test("unverified feature blocks report an error without sending commands", async () => {
  const { extension, categories, received } = setup();
  await extension.connect({ WATCH: "Louis" });
  for (const id of ["louisfitpromusic", "louisfitprocamera", "louisfitprosteps", "louisfitprosports",
    "louisfitprofaces", "louisfitprosleep", "louisfitproweather", "louisfitpropen", "louisfitpropage"]) {
    const category = categories.get(id);
    for (const block of category.getInfo().blocks) {
      if (block.blockType === "event") continue;
      if (["setWatchWeather", "sendTownWeather", "townWeatherReport"].includes(block.opcode)) continue;
      if (["openWatchCamera", "closeWatchCamera", "setStepGoal", "goToWatchPage", "sendWatchDrawing",
        "drawWatchPoint", "drawWatchLine", "clearWatchDrawing"].includes(block.opcode)) continue;
      if (block.opcode === "watchMusicButton") {
        assert.match(block.text, /^UNVERIFIED:/);
        continue;
      }
      assert.match(block.text, /^NOT WORKING \(unverified\):/);
      assert.throws(() => category[block.opcode]({ WATCH: "Louis" }), /NOT WORKING \(unverified\)/);
      assert.match(extension.lastError(), /NOT WORKING \(unverified\)/);
    }
  }
  assert.equal(received.length, 0);
});

test("music events report watch remote buttons and ignore duplicates", async () => {
  const { extension, categories, listeners, hats } = setup();
  await extension.connect({ WATCH: "Louis" });
  const music = categories.get("louisfitpromusic");
  await assert.rejects(music.watchMusicButton({ WATCH: "Louis" }), /No music button event/);
  const info = music.getInfo();
  const event = info.blocks.find(block => block.opcode === "whenMusicButton");
  assert.equal(info.menus[event.arguments.BUTTON.menu].acceptReporters, false);
  const notify = listeners.get("characteristicvaluechanged");
  function send(key) {
    const bytes = Uint8Array.from([0xcd, 0, 5, 0x1c, 1, key, 0, 0]);
    notify({ target: { value: new DataView(bytes.buffer) } });
  }
  send(0x0b);
  send(0x0b);
  send(0x0c);
  send(0x0a);
  assert.deepEqual(hats, [
    { opcode: "louisfitpromusic_whenMusicButton", watch: "Louis", button: "play/pause" },
    { opcode: "louisfitpromusic_whenMusicButton", watch: "Louis", button: "next" },
    { opcode: "louisfitpromusic_whenMusicButton", watch: "Louis", button: "previous" }
  ]);
  assert.equal(await music.watchMusicButton({ WATCH: "Louis" }), "previous");
});

test("experimental weather sends the documented packet and validates inputs", async () => {
  const { extension, categories, received } = setup();
  await extension.connect({ WATCH: "Louis" });
  const weather = categories.get("louisfitproweather");
  await weather.setWatchWeather({ WATCH: "Louis", WEATHER: "rain", TEMP: -5 });
  assert.deepEqual(received[0], [0xcd, 0, 9, 0x12, 1, 0x20, 0, 4, 251, 251, 4, 0]);
  await assert.rejects(weather.setWatchWeather({ WATCH: "Louis", WEATHER: "fog", TEMP: 20 }), /Choose sunny/);
  await assert.rejects(weather.setWatchWeather({ WATCH: "Louis", WEATHER: "sunny", TEMP: 20.5 }), /whole number/);
  await assert.rejects(weather.setWatchWeather({ WATCH: "Louis", WEATHER: "sunny", TEMP: 128 }), /whole number/);
  assert.equal(received.length, 1);
});

test("camera shutter event handles fragmented notifications and debounces repeats", async () => {
  const { extension, categories, listeners, hats, received } = setup();
  await extension.connect({ WATCH: "Louis" });
  const camera = categories.get("louisfitprocamera").getInfo();
  const block = camera.blocks.find(item => item.opcode === "whenCameraShutter");
  assert.equal(block.blockType, "event");
  assert.equal(camera.menus[block.arguments.WATCH.menu].acceptReporters, false);
  const notify = listeners.get("characteristicvaluechanged");
  const send = bytes => {
    const data = Uint8Array.from(bytes);
    notify({ target: { value: new DataView(data.buffer) } });
  };
  send([0xcd, 0, 5, 0x1c]);
  assert.equal(hats.length, 0);
  send([1, 2, 0, 0]);
  send([0xcd, 0, 5, 0x1c, 1, 2, 0, 0]);
  send([0xcd, 0, 5, 0x1c, 1, 4, 0, 0]);
  assert.deepEqual(hats, [{ opcode: "louisfitprocamera_whenCameraShutter", watch: "Louis" }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(received[0], [0xdc, 0, 5, 0x1c, 1, 0, 8, 1]);
});

test("tracks connected watches separately from added watches and disconnects all", async () => {
  const { extension } = setup({ twoWatches: true });
  assert.equal(extension.connectedWatchCount(), 0);
  assert.equal(extension.watchAdded({ WATCH: "Louis" }), false);
  await extension.connect({ WATCH: "Louis" });
  await extension.connect({ WATCH: "Other" });
  assert.equal(extension.connectedWatchCount(), 2);
  assert.equal(extension.connectedWatchNames(), "Louis, Other");
  extension.disconnectAll();
  assert.equal(extension.connectedWatchCount(), 0);
  assert.equal(extension.connectedWatchNames(), "");
  assert.equal(extension.watchAdded({ WATCH: "louis" }), true);
  assert.equal(extension.watchAdded({ WATCH: "Other" }), true);
  extension.disconnectAll();
  assert.throws(() => extension.watchAdded({ WATCH: " " }), /Enter a name/);
  assert.match(extension.lastError(), /Enter a name/);
  extension.clearError();
  assert.equal(extension.lastError(), "");
});

test("reports the most recently added watch without changing on reconnect", async () => {
  const { extension } = setup({ selectionOrder: [0, 1, 0] });
  assert.equal(extension.lastAddedWatch(), "");
  const block = extension.getInfo().blocks.find(item => item.opcode === "lastAddedWatch");
  assert.equal(block.blockType, "reporter");
  assert.notEqual(block.hideFromPalette, true);
  await extension.connect({ WATCH: "First" });
  assert.equal(extension.lastAddedWatch(), "First");
  await extension.connect({ WATCH: "Second" });
  assert.equal(extension.lastAddedWatch(), "Second");
  extension.disconnect({ WATCH: "First" });
  await extension.reconnect({ WATCH: "First" });
  assert.equal(extension.lastAddedWatch(), "Second");
  await extension.connect({ WATCH: "First" });
  assert.equal(extension.lastAddedWatch(), "Second");
  extension.renameWatch({ WATCH: "Second", NAME: "Renamed" });
  assert.equal(extension.lastAddedWatch(), "Renamed");
  extension.removeWatch({ WATCH: "Renamed" });
  assert.equal(extension.lastAddedWatch(), "");
});

test("keeps a selected watch after its first connection fails so it can reconnect", async () => {
  const { extension } = setup({ connectFailures: 1 });
  await assert.rejects(extension.connect({ WATCH: "Louis" }), /Bluetooth connection failed/);
  assert.deepEqual(Array.from(extension.watchNames()), ["Louis"]);
  assert.equal(extension.lastAddedWatch(), "Louis");
  assert.equal(extension.connected({ WATCH: "Louis" }), false);
  await extension.reconnect({ WATCH: "Louis" });
  assert.equal(extension.connected({ WATCH: "Louis" }), true);
});

test("checks message byte limits, battery threshold, and accessible Bluetooth services", async () => {
  const { extension, categories } = setup();
  const messaging = categories.get("louisfitpromessaging");
  assert.equal(messaging.messageByteLength({ MESSAGE: "é" }), 2);
  assert.equal(messaging.messageFits({ MESSAGE: "é".repeat(90) }), true);
  assert.equal(messaging.messageFits({ MESSAGE: "é".repeat(91) }), false);
  assert.equal(messaging.messageFits({ MESSAGE: "  " }), false);
  await extension.connect({ WATCH: "Louis" });
  const battery = categories.get("louisfitprobattery");
  assert.equal(await battery.batteryAbove({ WATCH: "Louis", PERCENT: 80 }), true);
  assert.equal(await battery.batteryAbove({ WATCH: "Louis", PERCENT: 87 }), false);
  await assert.rejects(battery.batteryAbove({ WATCH: "Louis", PERCENT: -1 }), /between 0 and 100/);
  const info = categories.get("louisfitproinfo");
  assert.equal(await info.accessibleServices({ WATCH: "Louis" }),
    "6e400001-b5a3-f393-e0a9-e50e24dcca9d, 0000180f-0000-1000-8000-00805f9b34fb");
  const unavailable = setup({ serviceError: true });
  await unavailable.extension.connect({ WATCH: "Louis" });
  await assert.rejects(unavailable.extension.accessibleServices({ WATCH: "Louis" }), /services unavailable/);
});

test("connects, sends watch-specific commands, reads battery, and disconnects", async () => {
  const { extension, received } = setup();
  const info = extension.getInfo();
  assert.equal(info.id, "louisfitprowatch");
  await extension.connect({ WATCH: "Louis" });
  assert.equal(extension.connected({ WATCH: "Louis" }), true);
  await extension.setTime({ WATCH: "Louis", TIME: "2026-12-26 13:30:00" });
  assert.deepEqual(received[0].slice(0, 8), [0xcd, 0, 9, 0x12, 1, 1, 0, 4]);
  const packed = (((26 << 26) | (12 << 22) | (26 << 17) | (13 << 12) | (30 << 6)) >>> 0);
  assert.equal(new DataView(Uint8Array.from(received[0].slice(8)).buffer).getUint32(0), packed);
  await extension.vibrate({ WATCH: "Louis" });
  assert.deepEqual(received[1], [0xcd, 0, 6, 0x12, 1, 0x0b, 0, 1, 1]);
  assert.equal(await extension.battery({ WATCH: "Louis" }), 87);
  extension.disconnect({ WATCH: "Louis" });
  assert.equal(extension.connected({ WATCH: "Louis" }), false);
});

test("reads watch firmware, hardware, and software version information", async () => {
  const { extension } = setup();
  await extension.connect({ WATCH: "Louis" });
  assert.equal(await extension.version({ WATCH: "Louis", VERSION: "firmware" }), "V26178");
  assert.equal(await extension.version({ WATCH: "Louis", VERSION: "hardware" }), "01");
  assert.equal(await extension.version({ WATCH: "Louis", VERSION: "software" }), "001000010000011");
  assert.equal(await extension.version({ WATCH: "Louis", VERSION: "manufacturer" }), "Maker");
  assert.equal(await extension.version({ WATCH: "Louis", VERSION: "model" }), "Model Number");
  await assert.rejects(extension.version({ WATCH: "Louis", VERSION: "other" }), /Choose firmware/);
});

test("rejects invalid time and keeps old unsupported audio and camera opcodes absent", async () => {
  const { extension, received } = setup();
  await extension.connect({ WATCH: "Louis" });
  await assert.rejects(extension.setTime({ WATCH: "Louis", TIME: "2026-02-30 00:00:00" }));
  assert.match(extension.lastError(), /does not exist/);
  const opcodes = extension.getInfo().blocks.map(block => block.opcode);
  assert.equal(opcodes.includes("uploadAudio"), false);
  assert.equal(opcodes.includes("pairAudio"), false);
  assert.equal(opcodes.includes("watchMusicControl"), false);
  assert.equal(opcodes.includes("chooseAudio"), false);
  assert.equal(opcodes.includes("playComputerAudio"), false);
  assert.equal(opcodes.includes("whenCameraShutter"), false);
  assert.equal(opcodes.includes("whenCameraState"), false);
  assert.equal(received.length, 0);
});

test("starts a watch heart-rate test", async () => {
  const { extension, received } = setup();
  await extension.connect({ WATCH: "Louis" });
  await extension.startHeartTest({ WATCH: "Louis" });
  assert.deepEqual(received[0], [0xcd, 0, 6, 0x12, 1, 0x18, 0, 1, 1]);
});

test("requires explicit confirmation before sending a factory reset", async () => {
  const { extension, received } = setup();
  await extension.connect({ WATCH: "Louis" });
  await assert.rejects(extension.factoryReset({ WATCH: "Louis", CONFIRM: "type ERASE" }), /Type ERASE/);
  assert.equal(received.length, 0);
  await extension.factoryReset({ WATCH: "Louis", CONFIRM: "ERASE" });
  assert.deepEqual(received[0], [0xcd, 0, 5, 0x1d, 1, 1, 0, 0]);
});

test("sends UTF-8 messages in paced chunks and rejects invalid text", async () => {
  const { extension, received, hats } = setup();
  await extension.connect({ WATCH: "Louis" });
  const util = { startHats(opcode, args) { hats.push({ opcode, watch: args.WATCH }); } };
  await extension.sendMessage({ WATCH: "Louis", MESSAGE: "Hello watch! \u00e9" }, util);
  assert.deepEqual(hats, [
    { opcode: "louisfitprowatch_whenMessageAcknowledged", watch: "Louis" },
    { opcode: "louisfitpromessaging_whenMessageAcknowledged", watch: "Louis" }
  ]);
  assert.deepEqual(received.flat(), Array.from(Uint8Array.from([
    0xcd, 0, 23, 0x12, 1, 0x12, 0, 18, 1, 0, 0,
    ...new TextEncoder().encode("Hello watch! \u00e9")
  ])));
  assert.equal(received.length, 2);
  await assert.rejects(extension.sendMessage({ WATCH: "Louis", MESSAGE: "  " }, util), /empty/);
  await assert.rejects(extension.sendMessage({ WATCH: "Louis", MESSAGE: "\u00e9".repeat(91) }, util), /180 UTF-8 bytes/);
  assert.equal(received.length, 2);
});

test("reports watch name and battery threshold and manages session names", async () => {
  const { extension, listeners, deviceListeners } = setup();
  await extension.connect({ WATCH: "Louis" });
  assert.equal(extension.bluetoothName({ WATCH: "Louis" }), "716");
  assert.equal(extension.listWatches(), "Louis");
  assert.equal(await extension.batteryBelow({ WATCH: "Louis", PERCENT: 90 }), true);
  assert.equal(await extension.batteryBelow({ WATCH: "Louis", PERCENT: 87 }), false);
  await assert.rejects(extension.batteryBelow({ WATCH: "Louis", PERCENT: 101 }), /between 0 and 100/);
  extension.renameWatch({ WATCH: "Louis", NAME: "ower" });
  assert.equal(extension.listWatches(), "ower");
  assert.equal(extension.connected({ WATCH: "ower" }), true);
  extension.removeWatch({ WATCH: "ower" });
  assert.equal(extension.listWatches(), "");
  assert.equal(extension.connected({ WATCH: "ower" }), false);
  assert.equal(listeners.size, 0);
  assert.equal(deviceListeners.size, 0);
});

test("fires watch disconnect and successful reconnect events", async () => {
  const { extension, hats } = setup();
  await extension.connect({ WATCH: "Louis" });
  extension.disconnect({ WATCH: "Louis" });
  await extension.reconnect({ WATCH: "Louis" });
  assert.deepEqual(hats, [
    { opcode: "louisfitprowatch_whenDisconnected", watch: "Louis" },
    { opcode: "louisfitprowatch_whenReconnected", watch: "Louis" }
  ]);
});

test("enables SMS while preserving and verifying other notification switches", async () => {
  const { extension, received } = setup({ settings: [1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0] });
  await extension.connect({ WATCH: "Louis" });
  await extension.enableMessages({ WATCH: "Louis" });
  const writes = received.filter(bytes => bytes[0] === 0xcd && bytes[3] === 0x12 && bytes[5] === 7);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].slice(8), [1, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0]);
  const reads = received.filter(bytes => bytes[0] === 0xcd && bytes[3] === 0x1a && bytes[5] === 4);
  assert.equal(reads.length, 2);
  await extension.enableMessages({ WATCH: "Louis" });
  assert.equal(received.filter(bytes => bytes[0] === 0xcd && bytes[3] === 0x12 && bytes[5] === 7).length, 1);
  assert.equal(await extension.messagesEnabled({ WATCH: "Louis" }), true);
  await extension.disableMessages({ WATCH: "Louis" });
  assert.equal(await extension.messagesEnabled({ WATCH: "Louis" }), false);
  const finalWrite = received.filter(bytes => bytes[0] === 0xcd && bytes[3] === 0x12 && bytes[5] === 7).at(-1);
  assert.deepEqual(finalWrite.slice(8), [1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0]);
});

test("refuses malformed notification settings and detects an unsuccessful write", async () => {
  const malformed = setup({ settings: [0, 0, 0] });
  await malformed.extension.connect({ WATCH: "Louis" });
  await assert.rejects(malformed.extension.enableMessages({ WATCH: "Louis" }), /unexpected notification settings/);
  assert.equal(malformed.received.some(bytes => bytes[0] === 0xcd && bytes[3] === 0x12), false);
  const unchanged = setup({ ignoreWrites: true });
  await unchanged.extension.connect({ WATCH: "Louis" });
  await assert.rejects(unchanged.extension.enableMessages({ WATCH: "Louis" }), /did not retain/);
});

test("find phone event starts the named watch's hat and debounces repeats", async () => {
  const { extension, listeners, hats } = setup();
  const info = extension.getInfo();
  const block = info.blocks.find(item => item.opcode === "whenFindPhone");
  assert.equal(info.menus[block.arguments.WATCH.menu].acceptReporters, false);
  await extension.connect({ WATCH: "Louis" });
  const frame = Uint8Array.from([0xcd, 0, 5, 0x1c, 1, 1, 0, 0]);
  const notify = listeners.get("characteristicvaluechanged");
  notify({ target: { value: new DataView(frame.buffer) } });
  notify({ target: { value: new DataView(frame.buffer) } });
  assert.deepEqual(hats, [
    { opcode: "louisfitprowatch_whenFindPhone", watch: "Louis" },
    { opcode: "louisfitprocontrols_whenFindPhone", watch: "Louis" }
  ]);
});

test("reconnect does not accumulate duplicate notification listeners", async () => {
  const { extension, listeners } = setup();
  await extension.connect({ WATCH: "Louis" });
  extension.disconnect({ WATCH: "Louis" });
  await extension.reconnect({ WATCH: "Louis" });
  assert.equal(listeners.size, 1);
  await extension.vibrate({ WATCH: "Louis" });
});

test("new watch name is editable and connected names populate the dropdown", async () => {
  const { extension } = setup();
  const info = extension.getInfo();
  const connect = info.blocks.find(block => block.opcode === "connect");
  const disconnect = info.blocks.find(block => block.opcode === "disconnect");
  assert.equal(connect.arguments.WATCH.defaultValue, "ower");
  assert.equal(connect.arguments.WATCH.menu, undefined);
  assert.equal(disconnect.arguments.WATCH.menu, "watchTargets");
  assert.deepEqual(Array.from(extension.watchNames()), ["(connect a watch first)"]);
  await extension.connect({ WATCH: "My Watch" });
  assert.deepEqual(Array.from(extension.watchNames()), ["My Watch"]);
  extension.disconnect({ WATCH: "My Watch" });
  assert.deepEqual(Array.from(extension.watchNames()), ["My Watch"]);
});

