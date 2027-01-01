(function (Scratch) {
  "use strict";

  if (!Scratch.extensions.unsandboxed) {
    throw new Error("Watch Blocks requires an unsandboxed extension for Web Bluetooth.");
  }

  const UART_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9d";
  const WRITE = "6e400002-b5a3-f393-e0a9-e50e24dcca9d";
  const NOTIFY = "6e400003-b5a3-f393-e0a9-e50e24dcca9d";
  const BATTERY_SERVICE = "0000180f-0000-1000-8000-00805f9b34fb";
  const BATTERY_LEVEL = "00002a19-0000-1000-8000-00805f9b34fb";
  const DEVICE_INFO_SERVICE = "0000180a-0000-1000-8000-00805f9b34fb";
  const DEVICE_INFO = new Map([
    ["firmware", "00002a26-0000-1000-8000-00805f9b34fb"],
    ["hardware", "00002a27-0000-1000-8000-00805f9b34fb"],
    ["software", "00002a28-0000-1000-8000-00805f9b34fb"],
    ["manufacturer", "00002a29-0000-1000-8000-00805f9b34fb"],
    ["model", "00002a24-0000-1000-8000-00805f9b34fb"]
  ]);
  const MUSIC_BUTTONS = new Map([[0x0a, "previous"], [0x0b, "play/pause"], [0x0c, "next"]]);
  const WEATHER_CODES = new Map([["sunny", 1], ["cloudy", 2], ["partly cloudy", 3], ["rain", 4], ["snow", 8]]);
  const GROUP_PREFIX = "@fitpro-group:";
  const NAMED_GROUP_PREFIX = "@fitpro-named:";
  const GROUP_COMMANDS = new Set([
    "reconnect", "disconnect", "syncTime", "setTime", "changeTime", "vibrate", "vibrateFor", "startHeartTest",
    "enableMessages", "disableMessages", "sendMessage", "setWatchWeather",
    "checkLowBattery", "startBatteryMonitor", "stopBatteryMonitor",
    "buzzPattern", "buzzMorse", "countdownBuzz", "countdownMessage", "alarmBuzz",
    "startBuzzReminder", "startMessageReminder", "stopReminders",
    "openWatchCamera", "closeWatchCamera", "setStepGoal", "showWatchCall", "endWatchCall",
    "setDoNotDisturb", "setWristLight", "goToWatchPage", "sendWatchDrawing"
  ]);
  const STOPPABLE_COMMANDS = new Set([
    "vibrateFor", "buzzPattern", "buzzMorse", "countdownBuzz", "countdownMessage", "alarmBuzz"
  ]);
  // "." is a short buzz, "-" a long buzz and a space a pause.
  const BUZZ_PATTERNS = new Map([
    ["double", ".."], ["triple", "..."], ["long", "-"], ["heartbeat", ".. .. .."],
    ["long short long", "-.-"], ["SOS", "... --- ..."], ["drumroll", "......."], ["alert", "-- --"]
  ]);
  const MORSE = new Map(Object.entries({
    A: ".-", B: "-...", C: "-.-.", D: "-..", E: ".", F: "..-.", G: "--.", H: "....", I: "..", J: ".---",
    K: "-.-", L: ".-..", M: "--", N: "-.", O: "---", P: ".--.", Q: "--.-", R: ".-.", S: "...", T: "-",
    U: "..-", V: "...-", W: ".--", X: "-..-", Y: "-.--", Z: "--..", 0: "-----", 1: ".----", 2: "..---",
    3: "...--", 4: "....-", 5: ".....", 6: "-....", 7: "--...", 8: "---..", 9: "----."
  }));
  const GROUP_REPORTERS = new Set(["bluetoothName", "battery", "version", "accessibleServices", "watchMusicButton"]);
  const MESSAGING_BLOCKS = new Set([
    "enableMessages", "disableMessages", "messagesEnabled", "messagesEnabledResults", "sendMessage", "whenMessageAcknowledged",
    "messageByteLength", "messageFits", "sendDifferentMessages"
  ]);
  const TIME_BLOCKS = new Set(["syncTime", "setTime", "changeTime"]);
  const HEALTH_BLOCKS = new Set(["startHeartTest"]);
  const BATTERY_BLOCKS = new Set(["battery", "isCharging", "batteryBelow", "batteryAbove", "batteryBelowResults", "batteryAboveResults",
    "checkLowBattery", "startBatteryMonitor", "stopBatteryMonitor", "whenLowBattery"]);
  const INFO_BLOCKS = new Set(["version", "accessibleServices"]);
  const WATCH_BLOCKS = new Set([
    "syncTime", "setTime", "changeTime", "vibrate", "vibrateFor", "startHeartTest", "factoryReset",
    "battery", "isCharging", "batteryBelow", "batteryAbove", "batteryBelowResults", "batteryAboveResults",
    "checkLowBattery", "startBatteryMonitor", "stopBatteryMonitor", "whenLowBattery",
    "version", "accessibleServices", "whenFindPhone"
  ]);
  const MOVED_WATCH_BLOCKS = new Set([...TIME_BLOCKS, ...HEALTH_BLOCKS, ...BATTERY_BLOCKS, ...INFO_BLOCKS]);
  const ICONS = {
    connecting: '<path d="M12 2v20l8-6-5-4 5-4-8-6zm2 4 3 2-3 2V6zm0 8 3 2-3 2v-4zM5 6l12 12M5 18 17 6"/>',
    messaging: '<path d="M4 5h16v12H9l-5 4V5zm2 3 6 5 6-5"/>',
    watch: '<path d="M9 2h6l1 4H8l1-4zm-1 16h8l-1 4H9l-1-4zm-2-9a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V9zm6-1v4l3 2"/>',
    time: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
    health: '<path d="M12 21 4 13C-1 7 6 2 12 8c6-6 13-1 8 5zM4 12h4l2-3 2 6 2-3h6"/>',
    battery: '<rect x="3" y="7" width="17" height="10" rx="2"/><path d="M20 10h2v4h-2M6 10v4m3-4v4m3-4v4"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/>'
  };
  const icon = path => `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`
  )}`;

  function makePacket(group, key, payload) {
    const data = new Uint8Array(8 + payload.length);
    const length = payload.length + 5;
    data.set([0xcd, length >> 8, length & 255, group, 1, key,
      payload.length >> 8, payload.length & 255]);
    data.set(payload, 8);
    return data;
  }

  function timePayload(date) {
    const year = date.getFullYear();
    if (Number.isNaN(date.getTime()) || year < 2000 || year > 2063) {
      throw new Error("Enter a valid local date between 2000 and 2063.");
    }
    const value = (((year - 2000) << 26) | ((date.getMonth() + 1) << 22) |
      (date.getDate() << 17) | (date.getHours() << 12) |
      (date.getMinutes() << 6) | date.getSeconds()) >>> 0;
    const payload = new Uint8Array(4);
    new DataView(payload.buffer).setUint32(0, value, false);
    return payload;
  }

  function parseLocalDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(value);
    if (!match) {
      throw new Error("Use YYYY-MM-DD HH:MM:SS for the watch time.");
    }
    const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
    const date = new Date(year, month - 1, day, hour, minute, second);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 ||
        date.getDate() !== day || date.getHours() !== hour ||
        date.getMinutes() !== minute || date.getSeconds() !== second) {
      throw new Error("That date or time does not exist.");
    }
    return date;
  }

  class LocalBridge {
    constructor(socket, reportError) {
      this.socket = socket;
      this.reportError = reportError;
      this.pending = new Map();
      this.devices = new Map();
      this.nextId = 0;
    }

    static open(code, reportError) {
      return new Promise((resolve, reject) => {
        const socket = new WebSocket("ws://127.0.0.1:8765");
        const bridge = new LocalBridge(socket, reportError);
        let ready = false;
        const timeout = setTimeout(() => {
          if (!ready) {
            reject(new Error("The watch bridge did not respond."));
            socket.close();
          }
        }, 10000);
        socket.onopen = () => socket.send(JSON.stringify({ code }));
        socket.onmessage = event => {
          let message;
          try {
            message = JSON.parse(event.data);
          } catch (error) {
            bridge.reportError(new Error("The watch bridge sent invalid data."));
            socket.close();
            return;
          }
          if (message.event === "ready" && !ready) {
            if (!Array.isArray(message.watches) || !message.watches.length ||
                message.watches.some(name => typeof name !== "string" || !name.trim()) ||
                new Set(message.watches.map(name => name.trim().toLowerCase())).size !== message.watches.length) {
              reject(new Error("The watch bridge returned an invalid watch list."));
              socket.close();
              return;
            }
            ready = true;
            clearTimeout(timeout);
            resolve({ bridge, names: message.watches });
          } else if (message.event === "notification") {
            const device = bridge.devices.get(message.watch);
            if (device && Array.isArray(message.data)) device.notify(message.data);
          } else if (message.event === "disconnected") {
            const device = bridge.devices.get(message.watch);
            if (device) device.markDisconnected();
          } else if (bridge.pending.has(message.id)) {
            const pending = bridge.pending.get(message.id);
            bridge.pending.delete(message.id);
            if (message.error) pending.reject(new Error(message.error));
            else pending.resolve(message.result);
          }
        };
        socket.onerror = () => {
          if (!ready) reject(new Error("Cannot reach the watch bridge. Start it and allow local network access."));
        };
        socket.onclose = () => {
          clearTimeout(timeout);
          const error = new Error(ready ? "The watch bridge disconnected." : "Watch bridge unavailable or incorrect code.");
          if (!ready) reject(error);
          for (const pending of bridge.pending.values()) pending.reject(error);
          bridge.pending.clear();
          for (const device of bridge.devices.values()) device.markDisconnected();
          if (ready && !bridge.closing) bridge.reportError(error);
        };
      });
    }

    request(operation, watch, extra = {}) {
      if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error("The watch bridge is not connected."));
      const id = ++this.nextId;
      return new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        try {
          this.socket.send(JSON.stringify({ id, operation, watch, ...extra }));
        } catch (error) {
          this.pending.delete(id);
          reject(error);
        }
      });
    }

    close() {
      this.closing = true;
      this.socket.close();
    }
  }

  class BridgeDevice {
    constructor(bridge, name) {
      this.bridge = bridge;
      this.name = name;
      this.id = `bridge:${name}`;
      this.listeners = new Map();
      this.notificationListeners = new Set();
      this.disconnecting = Promise.resolve();
      this.gatt = {
        connected: false,
        connect: () => this.connect(),
        disconnect: () => this.disconnect()
      };
      bridge.devices.set(name, this);
    }

    addEventListener(name, callback) { this.listeners.set(name, callback); }
    removeEventListener(name, callback) {
      if (this.listeners.get(name) === callback) this.listeners.delete(name);
    }
    markDisconnected() {
      if (!this.gatt.connected) return;
      this.gatt.connected = false;
      const callback = this.listeners.get("gattserverdisconnected");
      if (callback) callback();
    }
    disconnect() {
      if (!this.gatt.connected) return;
      this.markDisconnected();
      this.disconnecting = this.bridge.request("disconnect", this.name).catch(error => {
        this.bridge.reportError(error);
        throw error;
      });
      this.disconnecting.catch(() => {});
    }
    notify(data) {
      const bytes = Uint8Array.from(data);
      for (const callback of this.notificationListeners) callback({ target: { value: new DataView(bytes.buffer) } });
    }
    async connect() {
      await this.disconnecting;
      await this.bridge.request("connect", this.name);
      this.gatt.connected = true;
      const server = {
        getPrimaryServices: async () => (await this.bridge.request("services", this.name)).map(uuid => ({ uuid })),
        getPrimaryService: async uuid => {
          const services = await this.bridge.request("services", this.name);
          if (!services.includes(uuid)) throw new Error("Bluetooth service unavailable.");
          return {
            getCharacteristic: async characteristic => {
              await this.bridge.request("characteristic", this.name, { uuid: characteristic });
              return {
                startNotifications: async () => {},
                addEventListener: (event, callback) => {
                  if (event === "characteristicvaluechanged") this.notificationListeners.add(callback);
                },
                removeEventListener: (event, callback) => {
                  if (event === "characteristicvaluechanged") this.notificationListeners.delete(callback);
                },
                writeValueWithResponse: value => this.bridge.request("write", this.name, { data: Array.from(value) }),
                readValue: async () => {
                  const bytes = Uint8Array.from(await this.bridge.request("read", this.name, { uuid: characteristic }));
                  return new DataView(bytes.buffer);
                }
              };
            }
          };
        }
      };
      return server;
    }
  }

  class WatchExtension {
    constructor() {
      this.sessions = new Map();
      this.namedGroups = new Map();
      this.failedConnections = new Set();
      this.batteryMonitors = new Map();
      this.runGeneration = 0;
      this.pauses = new Set();
      this.reminders = new Set();
      this.clearWatchDrawing();
      this.lastAddedSession = null;
      this.error = "";
      Scratch.vm.runtime.on("PROJECT_STOP_ALL", () => {
        this.runGeneration++;
        for (const stop of this.pauses) stop();
        for (const reminder of this.reminders) this.cancelReminder(reminder);
        for (const session of this.batteryMonitors.keys()) this.cancelBatteryMonitor(session);
      });
      for (const opcode of [...GROUP_COMMANDS, ...GROUP_REPORTERS]) {
        const action = this[opcode].bind(this);
        this[opcode] = (args, ...rest) => {
          const generation = this.runGeneration;
          return this.runForTargets(args, selected => {
            if (STOPPABLE_COMMANDS.has(opcode) && generation !== this.runGeneration) return;
            return action(selected, ...rest);
          }, GROUP_REPORTERS.has(opcode));
        };
      }
    }

    getInfo() {
      const watch = { type: Scratch.ArgumentType.STRING, menu: "watchNames" };
      const info = {
        id: "louisfitprowatch",
        name: "FitPro Connecting",
        color1: "#347db5",
        menuIconURI: icon(ICONS.connecting),
        menus: {
          watchNames: { acceptReporters: true, items: "watchNames" },
          watchTargets: { acceptReporters: true, items: "watchTargets" },
          watchEventNames: { acceptReporters: false, items: "watchNames" },
          versionTypes: { acceptReporters: true, items: ["firmware", "hardware", "software", "manufacturer", "model"] },
        },
        blocks: [
          { opcode: "connect", blockType: Scratch.BlockType.COMMAND,
            text: "connect and name new watch [WATCH] (choose device)",
            arguments: { WATCH: { type: Scratch.ArgumentType.STRING, defaultValue: "ower" } } },
          { opcode: "connectSavedWatches", blockType: Scratch.BlockType.COMMAND,
            text: "connect all saved watches using computer bridge" },
          { opcode: "reconnect", blockType: Scratch.BlockType.COMMAND,
            text: "reconnect [WATCH] watch", arguments: { WATCH: watch } },
          { opcode: "retryFailedConnections", blockType: Scratch.BlockType.COMMAND,
            text: "retry failed watch connections" },
          { opcode: "disconnect", blockType: Scratch.BlockType.COMMAND,
            text: "disconnect [WATCH] watch", arguments: { WATCH: watch } },
          { opcode: "connected", blockType: Scratch.BlockType.BOOLEAN,
            text: "[WATCH] watch connected?", arguments: { WATCH: watch } },
          { opcode: "connectedResults", blockType: Scratch.BlockType.REPORTER,
            text: "connection results for [WATCH] (JSON)", arguments: { WATCH: watch } },
          { opcode: "watchAdded", blockType: Scratch.BlockType.BOOLEAN,
            text: "[WATCH] watch added to extension?", arguments: { WATCH: watch } },
          { opcode: "connectedWatchNames", blockType: Scratch.BlockType.REPORTER,
            text: "connected watch names" },
          { opcode: "connectedWatchCount", blockType: Scratch.BlockType.REPORTER,
            text: "number of connected watches" },
          { opcode: "disconnectAll", blockType: Scratch.BlockType.COMMAND,
            text: "disconnect all watches" },
          { opcode: "whenDisconnected", blockType: Scratch.BlockType.EVENT,
            text: "when [WATCH] watch disconnects", isEdgeActivated: false,
            arguments: { WATCH: { type: Scratch.ArgumentType.STRING, menu: "watchEventNames" } } },
          { opcode: "whenReconnected", blockType: Scratch.BlockType.EVENT,
            text: "when [WATCH] watch reconnects", isEdgeActivated: false,
            arguments: { WATCH: { type: Scratch.ArgumentType.STRING, menu: "watchEventNames" } } },
          { opcode: "bluetoothName", blockType: Scratch.BlockType.REPORTER,
            text: "[WATCH] watch Bluetooth name", arguments: { WATCH: watch } },
          { opcode: "listWatches", blockType: Scratch.BlockType.REPORTER,
            text: "added watch names" },
          { opcode: "lastAddedWatch", blockType: Scratch.BlockType.REPORTER,
            text: "last newly added watch name" },
          { opcode: "createNamedGroup", blockType: Scratch.BlockType.COMMAND,
            text: "name [WATCH] watch selection [NAME]",
            arguments: { WATCH: { ...watch, menu: "watchTargets" },
              NAME: { type: Scratch.ArgumentType.STRING, defaultValue: "family" } } },
          { opcode: "deleteNamedGroup", blockType: Scratch.BlockType.COMMAND,
            text: "delete named watch group [NAME]",
            arguments: { NAME: { type: Scratch.ArgumentType.STRING, defaultValue: "family" } } },
          { opcode: "listNamedGroups", blockType: Scratch.BlockType.REPORTER, text: "named watch groups" },
          { opcode: "renameWatch", blockType: Scratch.BlockType.COMMAND,
            text: "rename [WATCH] watch to [NAME]",
            arguments: { WATCH: watch, NAME: { type: Scratch.ArgumentType.STRING, defaultValue: "new name" } } },
          { opcode: "removeWatch", blockType: Scratch.BlockType.COMMAND,
            text: "remove [WATCH] watch from extension", arguments: { WATCH: watch } },
          { opcode: "syncTime", blockType: Scratch.BlockType.COMMAND,
            text: "set [WATCH] watch to computer time", arguments: { WATCH: watch } },
          { opcode: "setTime", blockType: Scratch.BlockType.COMMAND,
            text: "set [WATCH] watch time to [TIME]",
            arguments: { WATCH: watch, TIME: { type: Scratch.ArgumentType.STRING, defaultValue: "2026-01-01 13:30:00" } } },
          { opcode: "changeTime", blockType: Scratch.BlockType.COMMAND,
            text: "set [WATCH] watch to computer time plus [MINUTES] minutes",
            arguments: { WATCH: watch, MINUTES: { type: Scratch.ArgumentType.NUMBER, defaultValue: 0 } } },
          { opcode: "vibrate", blockType: Scratch.BlockType.COMMAND,
            text: "find / vibrate [WATCH] watch", arguments: { WATCH: watch } },
          { opcode: "vibrateFor", blockType: Scratch.BlockType.COMMAND,
            text: "repeat [WATCH] watch vibration for [SECONDS] seconds (gaps possible)",
            arguments: { WATCH: watch, SECONDS: { type: Scratch.ArgumentType.NUMBER, defaultValue: 3 } } },
          { opcode: "startHeartTest", blockType: Scratch.BlockType.COMMAND,
            text: "start heart-rate test on [WATCH] watch", arguments: { WATCH: watch } },
          { opcode: "factoryReset", blockType: Scratch.BlockType.COMMAND,
            text: "factory reset [WATCH] watch and erase its data (type [CONFIRM])",
            arguments: { WATCH: watch, CONFIRM: { type: Scratch.ArgumentType.STRING, defaultValue: "type ERASE" } } },
          { opcode: "battery", blockType: Scratch.BlockType.REPORTER,
            text: "NOT WORKING (watch sends 95%): [WATCH] watch battery %", arguments: { WATCH: watch } },
          { opcode: "isCharging", blockType: Scratch.BlockType.BOOLEAN,
            text: "NOT WORKING (always false): [WATCH] watch is charging?", arguments: { WATCH: watch } },
          { opcode: "batteryBelow", blockType: Scratch.BlockType.BOOLEAN,
            text: "NOT WORKING (watch sends 95%): [WATCH] watch battery below [PERCENT] %?",
            arguments: { WATCH: watch, PERCENT: { type: Scratch.ArgumentType.NUMBER, defaultValue: 20 } } },
          { opcode: "batteryAbove", blockType: Scratch.BlockType.BOOLEAN,
            text: "NOT WORKING (watch sends 95%): [WATCH] watch battery above [PERCENT] %?",
            arguments: { WATCH: watch, PERCENT: { type: Scratch.ArgumentType.NUMBER, defaultValue: 80 } } },
          { opcode: "batteryBelowResults", blockType: Scratch.BlockType.REPORTER,
            text: "NOT WORKING (watch sends 95%): battery below [PERCENT] % for [WATCH] (JSON)",
            arguments: { WATCH: watch, PERCENT: { type: Scratch.ArgumentType.NUMBER, defaultValue: 20 } } },
          { opcode: "batteryAboveResults", blockType: Scratch.BlockType.REPORTER,
            text: "NOT WORKING (watch sends 95%): battery above [PERCENT] % for [WATCH] (JSON)",
            arguments: { WATCH: watch, PERCENT: { type: Scratch.ArgumentType.NUMBER, defaultValue: 80 } } },
          { opcode: "checkLowBattery", blockType: Scratch.BlockType.COMMAND,
            text: "NOT WORKING (watch sends 95%): check [WATCH] watch battery below [PERCENT] % and trigger event",
            arguments: { WATCH: watch, PERCENT: { type: Scratch.ArgumentType.NUMBER, defaultValue: 20 } } },
          { opcode: "startBatteryMonitor", blockType: Scratch.BlockType.COMMAND,
            text: "NOT WORKING (watch sends 95%): monitor [WATCH] battery below [PERCENT] % every [SECONDS] seconds",
            arguments: { WATCH: watch, PERCENT: { type: Scratch.ArgumentType.NUMBER, defaultValue: 20 },
              SECONDS: { type: Scratch.ArgumentType.NUMBER, defaultValue: 60 } } },
          { opcode: "stopBatteryMonitor", blockType: Scratch.BlockType.COMMAND,
            text: "stop battery monitoring for [WATCH]", arguments: { WATCH: watch } },
          { opcode: "whenLowBattery", blockType: Scratch.BlockType.EVENT,
            text: "NOT WORKING (watch sends 95%): when [WATCH] watch battery is reported low", isEdgeActivated: false,
            arguments: { WATCH: { type: Scratch.ArgumentType.STRING, menu: "watchEventNames" } } },
          { opcode: "version", blockType: Scratch.BlockType.REPORTER,
            text: "[WATCH] watch [VERSION] information",
            arguments: { WATCH: watch, VERSION: { type: Scratch.ArgumentType.STRING, menu: "versionTypes" } } },
          { opcode: "accessibleServices", blockType: Scratch.BlockType.REPORTER,
            text: "[WATCH] watch allowed Bluetooth service UUIDs", arguments: { WATCH: watch } },
          { opcode: "enableMessages", blockType: Scratch.BlockType.COMMAND,
            text: "enable SMS messages on [WATCH] watch", arguments: { WATCH: watch } },
          { opcode: "disableMessages", blockType: Scratch.BlockType.COMMAND,
            text: "disable SMS messages on [WATCH] watch", arguments: { WATCH: watch } },
          { opcode: "messagesEnabled", blockType: Scratch.BlockType.BOOLEAN,
            text: "SMS messages enabled on [WATCH] watch?", arguments: { WATCH: watch } },
          { opcode: "messagesEnabledResults", blockType: Scratch.BlockType.REPORTER,
            text: "SMS enabled for [WATCH] (JSON)", arguments: { WATCH: watch } },
          { opcode: "sendMessage", blockType: Scratch.BlockType.COMMAND,
            text: "send message [MESSAGE] to [WATCH] watch",
            arguments: { WATCH: watch, MESSAGE: { type: Scratch.ArgumentType.STRING, defaultValue: "Hello!" } } },
          { opcode: "sendDifferentMessages", blockType: Scratch.BlockType.COMMAND,
            text: "send different watch messages from JSON [MESSAGES]",
            arguments: { MESSAGES: { type: Scratch.ArgumentType.STRING,
              defaultValue: '[{"watch":"Louis","message":"Hello!"},{"watch":"Andrew","message":"Hi!"}]' } } },
          { opcode: "messageByteLength", blockType: Scratch.BlockType.REPORTER,
            text: "UTF-8 bytes in watch message [MESSAGE]",
            arguments: { MESSAGE: { type: Scratch.ArgumentType.STRING, defaultValue: "Hello!" } } },
          { opcode: "messageFits", blockType: Scratch.BlockType.BOOLEAN,
            text: "watch message [MESSAGE] has valid text and length?",
            arguments: { MESSAGE: { type: Scratch.ArgumentType.STRING, defaultValue: "Hello!" } } },
          { opcode: "whenMessageAcknowledged", blockType: Scratch.BlockType.EVENT,
            text: "when [WATCH] watch acknowledges a message", isEdgeActivated: false,
            arguments: { WATCH: { type: Scratch.ArgumentType.STRING, menu: "watchEventNames" } } },
          { opcode: "whenFindPhone", blockType: Scratch.BlockType.EVENT,
            text: "when [WATCH] watch requests find phone", isEdgeActivated: false,
            arguments: { WATCH: { type: Scratch.ArgumentType.STRING, menu: "watchEventNames" } } },
          { opcode: "lastError", blockType: Scratch.BlockType.REPORTER, text: "last watch error" },
          { opcode: "clearError", blockType: Scratch.BlockType.COMMAND, text: "clear last watch error" }
        ]
      };
      const groupResults = new Set(["connectedResults", "batteryBelowResults", "batteryAboveResults", "messagesEnabledResults"]);
      info.blocks = info.blocks.map(block => {
        const grouped = GROUP_COMMANDS.has(block.opcode) || GROUP_REPORTERS.has(block.opcode) || groupResults.has(block.opcode);
        return {
          ...block,
          ...(grouped ? { arguments: { ...block.arguments, WATCH: { ...block.arguments.WATCH, menu: "watchTargets" } } } : {}),
          ...(MESSAGING_BLOCKS.has(block.opcode) || WATCH_BLOCKS.has(block.opcode) ? { hideFromPalette: true } : {})
        };
      });
      return info;
    }

    watchNames() {
      const names = Array.from(this.sessions.values(), session => session.name);
      return names.length ? names : ["(connect a watch first)"];
    }

    watchTargets() {
      const names = Array.from(this.sessions.values(), session => session.name);
      if (!names.length) return ["(connect a watch first)"];
      if (names.length > 12) return this.fail(new Error("At most 12 watches can be used in the combination menu."));
      const options = names.map(name => ({ text: name, value: name }));
      for (const [label, group] of this.namedGroups) {
        const value = NAMED_GROUP_PREFIX + encodeURIComponent(label);
        if (this.sessions.has(this.label(value))) {
          return this.fail(new Error("A watch name conflicts with a group selection. Rename that watch."));
        }
        options.push({ text: `Group: ${group.name}`, value });
      }
      const addGroups = (start, remaining, group) => {
        if (remaining === 0) {
          const value = GROUP_PREFIX + encodeURIComponent(JSON.stringify(group));
          if (this.sessions.has(this.label(value))) {
            throw new Error("A watch name conflicts with a group selection. Rename that watch.");
          }
          const text = group.length === names.length ? `All watches (${group.join(", ")})` : group.join(", ");
          options.push({ text, value });
          return;
        }
        for (let i = start; i <= names.length - remaining; i++) {
          addGroups(i + 1, remaining - 1, [...group, names[i]]);
        }
      };
      try {
        for (let size = 2; size <= names.length; size++) addGroups(0, size, []);
      } catch (error) {
        this.fail(error);
      }
      return options;
    }

    resolveTargets(value) {
      const label = this.label(value);
      const single = this.sessions.get(label);
      if (single) return [single.name];
      const text = String(value).trim();
      let names;
      if (text.startsWith(NAMED_GROUP_PREFIX)) {
        let group;
        try {
          group = this.namedGroups.get(decodeURIComponent(text.slice(NAMED_GROUP_PREFIX.length)));
        } catch (error) {
          if (error instanceof URIError) throw new Error("Invalid named watch group.");
          throw error;
        }
        if (!group) throw new Error("That named watch group was deleted. Choose a group again.");
        names = group.members.map(member => {
          const session = this.sessions.get(this.label(member.name));
          if (member.removed || !session || session.device.id !== member.deviceId) {
            throw new Error("A watch in this group was removed or replaced. Create the group again.");
          }
          return session.name;
        });
      } else {
        if (!text.startsWith(GROUP_PREFIX)) throw new Error("Choose a watch that was added to the extension.");
        try {
          names = JSON.parse(decodeURIComponent(text.slice(GROUP_PREFIX.length)));
        } catch (error) {
          if (error instanceof SyntaxError || error instanceof URIError) {
            throw new Error("Invalid watch group. Choose it again from the dropdown.");
          }
          throw error;
        }
      }
      if (!Array.isArray(names) || !names.length || names.some(name => typeof name !== "string" || !name.trim())) {
        throw new Error("Invalid watch group. Choose it again from the dropdown.");
      }
      const labels = names.map(name => this.label(name));
      if (new Set(labels).size !== labels.length) throw new Error("A watch group cannot contain duplicate watches.");
      return labels.map(name => {
        const session = this.sessions.get(name);
        if (!session) throw new Error("A watch in this group was removed or renamed. Choose the group again.");
        return session.name;
      });
    }

    runForTargets(args, action, reporter, alwaysArray = false) {
      const value = String(args.WATCH).trim();
      if (!alwaysArray && ((!value.startsWith(GROUP_PREFIX) && !value.startsWith(NAMED_GROUP_PREFIX)) ||
          this.sessions.has(this.label(value)))) {
        return action(args);
      }
      let names;
      try {
        names = this.resolveTargets(value);
      } catch (error) {
        this.fail(error);
      }
      return Promise.allSettled(names.map(name => Promise.resolve().then(() => action({ ...args, WATCH: name }))))
        .then(results => {
          const failures = results.flatMap((result, index) => result.status === "rejected"
            ? [`${names[index]}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`] : []);
          if (reporter) {
            if (failures.length) {
              this.error = failures.join("; ");
              console.error("FitPro Watch:", this.error);
            } else {
              this.error = "";
            }
            return JSON.stringify(results.map((result, index) => result.status === "fulfilled"
              ? { watch: names[index], value: result.value }
              : { watch: names[index], error: result.reason instanceof Error ? result.reason.message : String(result.reason) }));
          }
          if (failures.length) return this.fail(new Error(`Watch group failed: ${failures.join("; ")}`));
          this.error = "";
        });
    }

    label(value) {
      const label = String(value).trim().toLowerCase();
      if (!label) throw new Error("Enter a name for the watch.");
      return label;
    }

    fail(error) {
      this.error = error instanceof Error ? error.message : String(error);
      console.error("FitPro Watch:", this.error);
      throw error instanceof Error ? error : new Error(this.error);
    }

    lastError() {
      return this.error;
    }

    clearError() {
      this.error = "";
    }

    async connect(args) {
      let label;
      let session;
      try {
        label = this.label(args.WATCH);
        if (!navigator.bluetooth) throw new Error("Web Bluetooth is unavailable. Use a supported browser on HTTPS.");
        const device = await navigator.bluetooth.requestDevice({
          acceptAllDevices: true,
          optionalServices: [UART_SERVICE, BATTERY_SERVICE, DEVICE_INFO_SERVICE]
        });
        session = this.registerDevice(args.WATCH, device);
        await this.open(session);
        this.failedConnections.delete(label);
        this.error = "";
      } catch (error) {
        if (session && this.sessions.get(label) === session) this.failedConnections.add(label);
        this.fail(error);
      }
    }

    registerDevice(name, device) {
      const label = this.label(name);
      for (const [otherLabel, other] of this.sessions) {
        if (otherLabel !== label && other.device.id === device.id) {
          throw new Error("That device is already assigned to another watch name.");
        }
      }
      const previous = this.sessions.get(label);
      if (previous) {
        this.cancelBatteryMonitor(previous);
        if (previous.device.gatt && previous.device.gatt.connected) previous.device.gatt.disconnect();
        previous.device.removeEventListener("gattserverdisconnected", previous.onDisconnected);
        if (previous.rx && previous.onNotification) {
          previous.rx.removeEventListener("characteristicvaluechanged", previous.onNotification);
        }
      }
      const session = { name: String(name).trim(), device, server: null, tx: null, rx: null,
        onNotification: null, buffer: [], pending: null, pendingResponse: null, chain: Promise.resolve(),
        lastFindTime: 0, lastShutterTime: 0, lastMusicButton: null, musicEventTimes: new Map() };
      session.onDisconnected = () => {
        if (this.batteryMonitors.has(session)) {
          this.cancelBatteryMonitor(session);
          this.error = `Battery monitoring stopped because ${session.name} disconnected.`;
          console.error("FitPro Watch:", this.error);
        }
        session.server = null;
        session.tx = null;
        if (session.pending) session.pending.reject(new Error("Watch disconnected."));
        if (session.pendingResponse) session.pendingResponse.reject(new Error("Watch disconnected."));
        if (this.sessions.get(this.label(session.name)) === session) {
          Scratch.vm.runtime.startHats("louisfitprowatch_whenDisconnected", { WATCH: session.name });
        }
      };
      device.addEventListener("gattserverdisconnected", session.onDisconnected);
      this.sessions.set(label, session);
      if (!previous || previous.device.id !== device.id || this.lastAddedSession === previous) {
        this.lastAddedSession = session;
      }
      return session;
    }

    async connectSavedWatches() {
      let bridge;
      try {
        let opened;
        if (this.bridge && this.bridge.socket.readyState === WebSocket.OPEN) {
          opened = { bridge: this.bridge, names: Array.from(this.bridge.devices.keys()) };
        } else {
          const code = prompt("Paste the code shown in the FitPro bridge window:");
          if (code === null) return;
          if (!String(code).trim()) throw new Error("Enter the code from the FitPro bridge window.");
          opened = await LocalBridge.open(String(code).trim(), error => {
            this.error = error instanceof Error ? error.message : String(error);
            console.error("FitPro Watch:", this.error);
          });
        }
        bridge = opened.bridge;
        const targetLabels = new Set();
        const targets = opened.names.map(name => {
          const existing = Array.from(this.sessions.values()).find(session => session.device.id === `bridge:${name}`);
          const targetName = existing ? existing.name : name;
          const label = this.label(targetName);
          const collision = this.sessions.get(label);
          if (collision && collision !== existing) throw new Error(`The watch name "${targetName}" is already in use.`);
          if (targetLabels.has(label)) throw new Error(`More than one watch uses the name "${targetName}".`);
          targetLabels.add(label);
          return { name, targetName, existing };
        });
        if (this.bridge && this.bridge !== bridge) this.bridge.close();
        this.bridge = bridge;
        const sessions = targets.map(target => target.existing && target.existing.device.bridge === bridge
          ? target.existing : this.registerDevice(target.targetName, new BridgeDevice(bridge, target.name)));
        const results = await Promise.allSettled(sessions.map(async session => {
          try {
            if (!session.device.gatt.connected) await this.open(session);
            this.failedConnections.delete(this.label(session.name));
          } catch (error) {
            this.failedConnections.add(this.label(session.name));
            throw error;
          }
        }));
        const failures = results.flatMap((result, index) => result.status === "rejected"
          ? [`${sessions[index].name}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`] : []);
        if (failures.length) throw new Error(`Some watches did not connect: ${failures.join("; ")}`);
        this.error = "";
      } catch (error) {
        if (bridge && this.bridge !== bridge) bridge.close();
        this.fail(error);
      }
    }

    async open(session) {
      if (!session.device.gatt) throw new Error("The selected device does not support Bluetooth GATT.");
      try {
        session.server = await session.device.gatt.connect();
        const service = await session.server.getPrimaryService(UART_SERVICE);
        session.tx = await service.getCharacteristic(WRITE);
        const rx = await service.getCharacteristic(NOTIFY);
        await rx.startNotifications();
        if (session.rx && session.onNotification) {
          session.rx.removeEventListener("characteristicvaluechanged", session.onNotification);
        }
        session.rx = rx;
        session.onNotification = event => this.receive(session, event.target.value);
        rx.addEventListener("characteristicvaluechanged", session.onNotification);
      } catch (error) {
        if (session.device.gatt.connected) session.device.gatt.disconnect();
        throw error;
      }
    }

    async reconnect(args) {
      let label;
      let session;
      try {
        label = this.label(args.WATCH);
        session = this.sessions.get(label);
        if (!session) throw new Error("Choose this watch with the connect block first.");
        if (!session.device.gatt.connected) {
          await this.open(session);
          Scratch.vm.runtime.startHats("louisfitprowatch_whenReconnected", { WATCH: session.name });
        }
        this.failedConnections.delete(label);
        this.error = "";
      } catch (error) {
        if (session && this.sessions.get(label) === session) this.failedConnections.add(label);
        this.fail(error);
      }
    }

    async retryFailedConnections() {
      const names = Array.from(this.failedConnections, label => this.sessions.get(label).name);
      const results = await Promise.allSettled(names.map(name => this.reconnect({ WATCH: name })));
      const failures = results.flatMap((result, index) => result.status === "rejected"
        ? [`${names[index]}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`] : []);
      if (failures.length) return this.fail(new Error(`Reconnect failed: ${failures.join("; ")}`));
      this.error = "";
    }

    disconnect(args) {
      try {
        const session = this.sessions.get(this.label(args.WATCH));
        if (!session) throw new Error("This watch has not been chosen.");
        if (session.device.gatt.connected) session.device.gatt.disconnect();
        this.error = "";
      } catch (error) {
        this.fail(error);
      }
    }

    connected(args) {
      const session = this.sessions.get(String(args.WATCH).trim().toLowerCase());
      return Boolean(session && session.device.gatt && session.device.gatt.connected);
    }

    connectedResults(args) {
      return this.runForTargets(args, selected => this.connected(selected), true, true);
    }

    watchAdded(args) {
      try {
        return this.sessions.has(this.label(args.WATCH));
      } catch (error) {
        this.fail(error);
      }
    }

    connectedSessions() {
      return Array.from(this.sessions.values()).filter(session => session.device.gatt && session.device.gatt.connected);
    }

    connectedWatchNames() {
      return this.connectedSessions().map(session => session.name).join(", ");
    }

    connectedWatchCount() {
      return this.connectedSessions().length;
    }

    disconnectAll() {
      for (const session of this.connectedSessions()) {
        this.disconnect({ WATCH: session.name });
      }
      this.error = "";
    }

    bluetoothName(args) {
      try {
        const session = this.sessions.get(this.label(args.WATCH));
        if (!session) throw new Error("Choose this watch with the connect block first.");
        if (!session.device.name) throw new Error("The watch did not provide a Bluetooth name.");
        this.error = "";
        return session.device.name;
      } catch (error) {
        this.fail(error);
      }
    }

    listWatches() {
      return Array.from(this.sessions.values(), session => session.name).join(", ");
    }

    lastAddedWatch() {
      return this.lastAddedSession ? this.lastAddedSession.name : "";
    }

    createNamedGroup(args) {
      try {
        const label = this.label(args.NAME);
        if (this.namedGroups.has(label)) throw new Error("That watch group name is already in use.");
        const members = this.resolveTargets(args.WATCH).map(name => ({
          name, deviceId: this.sessions.get(this.label(name)).device.id
        }));
        this.namedGroups.set(label, { name: String(args.NAME).trim(), members });
        this.error = "";
      } catch (error) {
        this.fail(error);
      }
    }

    deleteNamedGroup(args) {
      try {
        if (!this.namedGroups.delete(this.label(args.NAME))) throw new Error("That watch group does not exist.");
        this.error = "";
      } catch (error) {
        this.fail(error);
      }
    }

    listNamedGroups() {
      return Array.from(this.namedGroups.values(), group => group.name).join(", ");
    }

    renameWatch(args) {
      try {
        const oldLabel = this.label(args.WATCH);
        const newLabel = this.label(args.NAME);
        const session = this.sessions.get(oldLabel);
        if (!session) throw new Error("Choose this watch with the connect block first.");
        if (newLabel !== oldLabel && this.sessions.has(newLabel)) throw new Error("That watch name is already in use.");
        this.sessions.delete(oldLabel);
        session.name = String(args.NAME).trim();
        this.sessions.set(newLabel, session);
        if (this.failedConnections.delete(oldLabel)) this.failedConnections.add(newLabel);
        for (const group of this.namedGroups.values()) {
          group.members = group.members.map(member => this.label(member.name) === oldLabel
            ? { ...member, name: session.name } : member);
        }
        this.error = "";
      } catch (error) {
        this.fail(error);
      }
    }

    removeWatch(args) {
      try {
        const label = this.label(args.WATCH);
        const session = this.sessions.get(label);
        if (!session) throw new Error("This watch has not been chosen.");
        this.sessions.delete(label);
        this.failedConnections.delete(label);
        this.cancelBatteryMonitor(session);
        this.cancelReminders(session);
        for (const group of this.namedGroups.values()) {
          for (const member of group.members) {
            if (this.label(member.name) === label && member.deviceId === session.device.id) member.removed = true;
          }
        }
        if (this.lastAddedSession === session) this.lastAddedSession = null;
        if (session.pending) session.pending.reject(new Error("Watch removed."));
        if (session.pendingResponse) session.pendingResponse.reject(new Error("Watch removed."));
        if (session.device.gatt && session.device.gatt.connected) session.device.gatt.disconnect();
        session.device.removeEventListener("gattserverdisconnected", session.onDisconnected);
        if (session.rx && session.onNotification) {
          session.rx.removeEventListener("characteristicvaluechanged", session.onNotification);
        }
        this.error = "";
      } catch (error) {
        this.fail(error);
      }
    }

    receive(session, value) {
      for (let i = 0; i < value.byteLength; i++) session.buffer.push(value.getUint8(i));
      while (session.buffer.length >= 3) {
        if (session.buffer[0] !== 0xcd && session.buffer[0] !== 0xdc) {
          session.buffer.shift();
          continue;
        }
        const length = (session.buffer[1] << 8) + session.buffer[2] + 3;
        if (length < 8) {
          session.buffer.shift();
          continue;
        }
        if (session.buffer.length < length) break;
        const frame = session.buffer.splice(0, length);
        const pending = session.pending;
        if (pending && frame[0] === 0xdc && frame[3] === pending.group && frame[4] === pending.key) {
          if (frame[frame.length - 1] === 1) pending.resolve();
          else pending.reject(new Error("The watch rejected the command."));
        } else if (frame[0] === 0xcd) {
          const response = session.pendingResponse;
          if (response && frame[3] === response.group && frame[5] === response.key) {
            session.pendingResponse = null;
            response.resolve(frame);
          } else {
            const result = session.chain.then(() => this.acknowledge(session, frame));
            session.chain = result.then(() => undefined, error => {
              this.error = error instanceof Error ? error.message : String(error);
              console.error("FitPro Watch:", this.error);
            });
          }
          if (frame[3] === 0x1c && frame[5] === 0x01) {
            const now = Date.now();
            if (now - session.lastFindTime >= 1000) {
              Scratch.vm.runtime.startHats("louisfitprowatch_whenFindPhone", { WATCH: session.name });
              Scratch.vm.runtime.startHats("louisfitprocontrols_whenFindPhone", { WATCH: session.name });
            }
            session.lastFindTime = now;
          }
          if (frame[3] === 0x1c && frame[5] === 0x02) {
            const now = Date.now();
            if (now - session.lastShutterTime >= 1000) {
              Scratch.vm.runtime.startHats("louisfitprocamera_whenCameraShutter", { WATCH: session.name });
            }
            session.lastShutterTime = now;
          }
          if (frame[3] === 0x1c && MUSIC_BUTTONS.has(frame[5])) {
            const button = MUSIC_BUTTONS.get(frame[5]);
            const now = Date.now();
            const previous = session.musicEventTimes.get(button);
            session.musicEventTimes.set(button, now);
            if (previous === undefined || now - previous >= 1000) {
              session.lastMusicButton = button;
              Scratch.vm.runtime.startHats("louisfitpromusic_whenMusicButton", { WATCH: session.name, BUTTON: button });
            }
          }
        }
      }
    }

    acknowledge(session, frame) {
      if (!session.tx) throw new Error("Watch disconnected before its event could be acknowledged.");
      const length = frame.length;
      const ack = Uint8Array.from([0xdc, 0, 5, frame[3], 1, length >> 8, length & 255, 1]);
      return session.tx.writeValueWithResponse
        ? session.tx.writeValueWithResponse(ack) : session.tx.writeValue(ack);
    }

    async withWatch(label, action) {
      try {
        const session = this.sessions.get(this.label(label));
        if (!session || !session.device.gatt.connected || !session.tx) {
          throw new Error("Connect the watch first.");
        }
        const result = session.chain.then(() => action(session));
        session.chain = result.then(() => undefined, () => undefined);
        const value = await result;
        this.error = "";
        return value;
      } catch (error) {
        this.fail(error);
      }
    }

    async command(session, group, key, payload, chunkDelay = 0) {
      let timer;
      const ack = new Promise((resolve, reject) => {
        session.pending = { group, key, resolve, reject };
        timer = setTimeout(() => reject(new Error("No response from the watch.")), 6000);
      });
      ack.catch(() => {});
      try {
        const data = makePacket(group, key, payload);
        for (let offset = 0; offset < data.length; offset += 20) {
          const chunk = data.slice(offset, offset + 20);
          if (session.tx.writeValueWithResponse) await session.tx.writeValueWithResponse(chunk);
          else await session.tx.writeValue(chunk);
          if (chunkDelay && offset + 20 < data.length) {
            await new Promise(resolve => setTimeout(resolve, chunkDelay));
          }
        }
        await ack;
      } finally {
        clearTimeout(timer);
        session.pending = null;
      }
    }

    async syncTime(args) {
      return this.withWatch(args.WATCH, session => this.command(session, 0x12, 0x01, timePayload(new Date())));
    }

    async setTime(args) {
      return this.withWatch(args.WATCH, session => this.command(session, 0x12, 0x01, timePayload(parseLocalDate(String(args.TIME)))));
    }

    async changeTime(args) {
      return this.withWatch(args.WATCH, session => {
        const minutes = Number(args.MINUTES);
        if (!Number.isFinite(minutes)) throw new Error("Minutes must be a number.");
        return this.command(session, 0x12, 0x01, timePayload(new Date(Date.now() + minutes * 60000)));
      });
    }

    async vibrate(args) {
      return this.withWatch(args.WATCH, session => this.command(session, 0x12, 0x0b, new Uint8Array([1])));
    }

    async vibrateFor(args) {
      const generation = this.runGeneration;
      return this.withWatch(args.WATCH, async session => {
        const milliseconds = Number(args.SECONDS) * 1000;
        if (!Number.isFinite(milliseconds) || milliseconds <= 0 ||
            Date.now() + milliseconds > Number.MAX_SAFE_INTEGER) {
          throw new Error("Vibration duration must be a positive number of seconds.");
        }
        if (generation !== this.runGeneration) return;
        const until = Date.now() + milliseconds;
        do {
          const started = Date.now();
          await this.command(session, 0x12, 0x0b, new Uint8Array([1]));
          if (generation !== this.runGeneration) break;
          const delay = Math.min(100 - (Date.now() - started), until - Date.now());
          if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
        } while (generation === this.runGeneration && Date.now() < until);
      });
    }

    pause(milliseconds) {
      return new Promise(resolve => {
        const stop = () => {
          clearTimeout(timer);
          this.pauses.delete(stop);
          resolve();
        };
        const timer = setTimeout(stop, milliseconds);
        this.pauses.add(stop);
      });
    }

    // Short pauses keep the wait accurate if the computer sleeps or the tab is slowed down.
    async waitUntil(time, generation) {
      while (generation === this.runGeneration && Date.now() < time) {
        await this.pause(Math.min(time - Date.now(), 1000));
      }
      return generation === this.runGeneration;
    }

    playBuzzes(watchName, pattern) {
      const generation = this.runGeneration;
      return this.withWatch(watchName, async session => {
        for (const symbol of pattern) {
          if (generation !== this.runGeneration) return;
          if (symbol === " " || symbol === "/") {
            await this.pause(symbol === "/" ? 1400 : 800);
            continue;
          }
          await this.command(session, 0x12, 0x0b, new Uint8Array([1]));
          await this.pause(symbol === "-" ? 900 : 250);
          await this.command(session, 0x12, 0x0b, new Uint8Array([0]));
          await this.pause(350);
        }
      });
    }

    async buzzPattern(args) {
      const choice = String(args.PATTERN);
      const pattern = BUZZ_PATTERNS.get(choice) || choice;
      if (pattern.length > 60 || !/^[ .\-]*[.\-][ .\-]*$/.test(pattern)) {
        return this.fail(new Error('Choose a pattern, or type up to 60 dots, dashes and spaces, such as ".. -".'));
      }
      return this.playBuzzes(args.WATCH, pattern);
    }

    async buzzMorse(args) {
      const words = String(args.WORD).trim().toUpperCase().split(/\s+/);
      const text = words.join(" ");
      if (!text || text.length > 20 || [...text].some(letter => letter !== " " && !MORSE.has(letter))) {
        return this.fail(new Error("Morse text must be 1 to 20 letters, numbers or spaces."));
      }
      return this.playBuzzes(args.WATCH,
        words.map(word => [...word].map(letter => MORSE.get(letter)).join(" ")).join("/"));
    }

    delayTime(args) {
      const seconds = Number(args.SECONDS);
      if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 86400) {
        this.fail(new Error("Countdown must be more than 0 and at most 86400 seconds."));
      }
      return Date.now() + seconds * 1000;
    }

    async countdownBuzz(args) {
      const generation = this.runGeneration;
      if (await this.waitUntil(this.delayTime(args), generation)) return this.vibrate(args);
    }

    async countdownMessage(args, util) {
      const generation = this.runGeneration;
      const time = this.delayTime(args);
      if (!this.messageFits(args)) return this.fail(new Error("The message must be 1 to 180 UTF-8 bytes."));
      if (await this.waitUntil(time, generation)) return this.sendMessage(args, util);
    }

    async alarmBuzz(args) {
      const generation = this.runGeneration;
      const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(args.TIME).trim());
      if (!match) return this.fail(new Error("Enter the alarm time as 24-hour HH:MM, such as 07:30 or 19:30."));
      const time = new Date();
      time.setHours(Number(match[1]), Number(match[2]), 0, 0);
      if (time.getTime() <= Date.now()) time.setDate(time.getDate() + 1);
      if (await this.waitUntil(time.getTime(), generation)) return this.vibrate(args);
    }

    randomWatch() {
      const names = Array.from(this.sessions.values())
        .filter(session => session.device.gatt.connected && session.tx)
        .map(session => session.name);
      if (!names.length) return this.fail(new Error("Connect a watch first."));
      this.error = "";
      return names[Math.floor(Math.random() * names.length)];
    }

    cancelReminder(reminder) {
      clearTimeout(reminder.timer);
      this.reminders.delete(reminder);
    }

    cancelReminders(session, kind) {
      for (const reminder of this.reminders) {
        if (reminder.session === session && (!kind || reminder.kind === kind)) this.cancelReminder(reminder);
      }
    }

    startReminder(args, kind, action) {
      const session = this.sessions.get(this.label(args.WATCH));
      if (!session) return this.fail(new Error("Choose a watch that was added to the extension."));
      const minutes = Number(args.MINUTES);
      if (!Number.isFinite(minutes) || minutes < 0.1 || minutes > 1440) {
        return this.fail(new Error("Reminder minutes must be from 0.1 to 1440."));
      }
      this.cancelReminders(session, kind);
      const reminder = { session, kind };
      const schedule = () => {
        reminder.timer = setTimeout(async () => {
          try {
            await action(session.name);
          } catch (error) {
            // fail() has already recorded the error; try again next time in case the watch reconnects.
          }
          if (this.reminders.has(reminder)) schedule();
        }, minutes * 60000);
      };
      this.reminders.add(reminder);
      schedule();
      this.error = "";
    }

    startBuzzReminder(args) {
      return this.startReminder(args, "buzz", name => this.vibrate({ WATCH: name }));
    }

    startMessageReminder(args) {
      const message = String(args.MESSAGE);
      if (!this.messageFits({ MESSAGE: message })) {
        return this.fail(new Error("The message must be 1 to 180 UTF-8 bytes."));
      }
      const util = { startHats: (opcode, fields) => Scratch.vm.runtime.startHats(opcode, fields) };
      return this.startReminder(args, "message", name => this.sendMessage({ WATCH: name, MESSAGE: message }, util));
    }

    stopReminders(args) {
      const session = this.sessions.get(this.label(args.WATCH));
      if (!session) return this.fail(new Error("Choose a watch that was added to the extension."));
      this.cancelReminders(session);
      this.error = "";
    }

    async townWeather(town) {
      const [name, ...rest] = String(town).split(",").map(part => part.trim());
      const region = rest.join(",").toLowerCase();
      if (!name) throw new Error("Enter a town name.");
      const getJson = async url => {
        const response = Scratch.fetch ? await Scratch.fetch(url) : await fetch(url);
        if (!response.ok) throw new Error("The weather service is unavailable. Try again later.");
        return response.json();
      };
      const found = await getJson("https://geocoding-api.open-meteo.com/v1/search?count=20&name=" +
        encodeURIComponent(name));
      const place = (found.results || []).find(result => !region ||
        [result.admin1, result.country, result.country_code].some(value => value && value.toLowerCase() === region));
      if (!place) throw new Error(`Could not find the town "${town}".`);
      const forecast = await getJson("https://api.open-meteo.com/v1/forecast?current=temperature_2m,weather_code" +
        `&latitude=${place.latitude}&longitude=${place.longitude}`);
      const code = forecast.current.weather_code;
      let weather = "rain";
      if (code <= 1) weather = "sunny";
      else if (code === 2) weather = "partly cloudy";
      else if (code <= 48) weather = "cloudy";
      else if ((code >= 71 && code <= 77) || code === 85 || code === 86) weather = "snow";
      return {
        place: [place.name, place.admin1, place.country].filter(Boolean).join(", "),
        weather, temperature: Math.round(forecast.current.temperature_2m)
      };
    }

    async townWeatherReport(args) {
      try {
        const report = await this.townWeather(args.TOWN);
        this.error = "";
        return `${report.place}: ${report.weather}, ${report.temperature} C`;
      } catch (error) {
        this.fail(error);
      }
    }

    async sendTownWeather(args) {
      let report;
      try {
        report = await this.townWeather(args.TOWN);
      } catch (error) {
        this.fail(error);
      }
      return this.runForTargets(args, selected => this.setWatchWeather(
        { ...selected, WEATHER: report.weather, TEMP: report.temperature }), false);
    }

    // The commands below follow the public FitPro driver. Camera open and incoming call were
    // confirmed on a watch; the rest are untested.
    openWatchCamera(args) {
      return this.withWatch(args.WATCH, session => this.command(session, 0x12, 0x0c, new Uint8Array([1])));
    }

    closeWatchCamera(args) {
      return this.withWatch(args.WATCH, session => this.command(session, 0x12, 0x0c, new Uint8Array([0])));
    }

    setStepGoal(args) {
      return this.withWatch(args.WATCH, session => {
        const steps = Number(args.STEPS);
        if (!Number.isInteger(steps) || steps < 1 || steps > 100000) {
          throw new Error("Step goal must be a whole number from 1 to 100000.");
        }
        return this.command(session, 0x12, 0x03, Uint8Array.from([0, steps >> 16, (steps >> 8) & 255, steps & 255]));
      });
    }

    showWatchCall(args) {
      return this.withWatch(args.WATCH, async session => {
        const name = new TextEncoder().encode(String(args.NAME).trim());
        if (!name.length || name.length > 40) throw new Error("The caller name must be 1 to 40 UTF-8 bytes.");
        await this.setNotification(session, 0, 1);
        await this.command(session, 0x12, 0x11, Uint8Array.from([1, 0, 0, ...name, 0x20]), 100);
      });
    }

    endWatchCall(args) {
      return this.withWatch(args.WATCH, session => this.command(session, 0x12, 0x11, new Uint8Array([0])));
    }

    setSchedule(args, key) {
      return this.withWatch(args.WATCH, session => {
        const state = String(args.STATE);
        if (state !== "on" && state !== "off") throw new Error("Choose on or off.");
        const times = [args.START, args.END].flatMap(value => {
          const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value).trim());
          if (!match) throw new Error("Enter times as 24-hour HH:MM, such as 22:00.");
          const minutes = Number(match[1]) * 60 + Number(match[2]);
          return [minutes >> 8, minutes & 255];
        });
        return this.command(session, 0x12, key, Uint8Array.from([state === "on" ? 1 : 0, ...times]));
      });
    }

    setDoNotDisturb(args) {
      return this.setSchedule(args, 0x14);
    }

    setWristLight(args) {
      return this.setSchedule(args, 0x09);
    }

    goToWatchPage(args) {
      const page = String(args.PAGE);
      if (page === "camera") return this.openWatchCamera(args);
      if (page === "heart rate") return this.startHeartTest(args);
      return this.fail(new Error("Only the camera and heart rate pages can be opened."));
    }

    // Pictures are sent as messages: the watch shows 21 characters per line and 64 in total.
    plot(x, y) {
      this.drawing[y][x] = "#";
    }

    drawingPoint(x, y) {
      const point = [Number(x), Number(y)];
      if (!point.every(Number.isInteger) || point[0] < 0 || point[0] > 20 || point[1] < 0 || point[1] > 2) {
        this.fail(new Error("Drawing x must be 0 to 20 and y must be 0 to 2."));
      }
      return point;
    }

    drawWatchPoint(args) {
      this.plot(...this.drawingPoint(args.X, args.Y));
      this.error = "";
    }

    drawWatchLine(args) {
      const [x1, y1] = this.drawingPoint(args.X1, args.Y1);
      const [x2, y2] = this.drawingPoint(args.X2, args.Y2);
      const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), 1);
      for (let i = 0; i <= steps; i++) {
        this.plot(Math.round(x1 + (x2 - x1) * i / steps), Math.round(y1 + (y2 - y1) * i / steps));
      }
      this.error = "";
    }

    clearWatchDrawing() {
      this.drawing = Array.from({ length: 3 }, () => Array(21).fill("."));
      this.error = "";
    }

    sendWatchDrawing(args) {
      const picture = this.drawing.map(row => row.join("")).join("");
      return this.withWatch(args.WATCH, async session => {
        await this.setNotification(session, 1, 1);
        const payload = Uint8Array.from([1, 0, 0, ...new TextEncoder().encode(picture)]);
        await this.command(session, 0x12, 0x12, payload, 100);
      });
    }

    async startHeartTest(args) {
      return this.withWatch(args.WATCH, session => this.command(session, 0x12, 0x18, new Uint8Array([1])));
    }

    async factoryReset(args) {
      return this.withWatch(args.WATCH, session => {
        if (String(args.CONFIRM) !== "ERASE") throw new Error("Type ERASE to confirm factory reset.");
        return this.command(session, 0x1d, 0x01, new Uint8Array());
      });
    }

    async battery(args) {
      return this.withWatch(args.WATCH, async session => {
        const service = await session.server.getPrimaryService(BATTERY_SERVICE);
        const characteristic = await service.getCharacteristic(BATTERY_LEVEL);
        const value = await characteristic.readValue();
        if (value.byteLength < 1) throw new Error("The watch returned no battery value.");
        return value.getUint8(0);
      });
    }

    // No charging signal has been found: the watch replies the same way on the charger.
    isCharging() {
      return false;
    }

    batteryThreshold(args) {
      try {
        const threshold = Number(args.PERCENT);
        if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) {
          throw new Error("Battery percentage must be between 0 and 100.");
        }
        return threshold;
      } catch (error) {
        this.fail(error);
      }
    }

    async batteryBelow(args) {
      const threshold = this.batteryThreshold(args);
      return (await this.battery(args)) < threshold;
    }

    async batteryAbove(args) {
      const threshold = this.batteryThreshold(args);
      return (await this.battery(args)) > threshold;
    }

    batteryBelowResults(args) {
      return this.runForTargets(args, selected => this.batteryBelow(selected), true, true);
    }

    batteryAboveResults(args) {
      return this.runForTargets(args, selected => this.batteryAbove(selected), true, true);
    }

    async checkLowBattery(args) {
      if (await this.batteryBelow(args)) {
        const session = this.sessions.get(this.label(args.WATCH));
        Scratch.vm.runtime.startHats("louisfitprobattery_whenLowBattery", { WATCH: session.name });
      }
    }

    cancelBatteryMonitor(session) {
      const monitor = this.batteryMonitors.get(session);
      if (monitor) {
        monitor.active = false;
        clearTimeout(monitor.timer);
        this.batteryMonitors.delete(session);
      }
    }

    async startBatteryMonitor(args) {
      const threshold = this.batteryThreshold(args);
      const milliseconds = Number(args.SECONDS) * 1000;
      if (!Number.isFinite(milliseconds) || milliseconds < 1000 || milliseconds > 2147483647) {
        return this.fail(new Error("Battery check interval must be between 1 and 2147483 seconds."));
      }
      const session = this.sessions.get(this.label(args.WATCH));
      if (!session || !session.device.gatt.connected || !session.tx) return this.fail(new Error("Connect the watch first."));
      this.cancelBatteryMonitor(session);
      const monitor = { active: true, timer: null, low: false };
      this.batteryMonitors.set(session, monitor);
      const check = async () => {
        try {
          const value = await this.battery({ WATCH: session.name });
          if (!monitor.active) return;
          const low = value < threshold;
          if (low && !monitor.low) {
            Scratch.vm.runtime.startHats("louisfitprobattery_whenLowBattery", { WATCH: session.name });
          }
          if (!monitor.active) return;
          monitor.low = low;
          monitor.timer = setTimeout(() => {
            check().catch(error => {
              this.error = error instanceof Error ? error.message : String(error);
              console.error("FitPro Watch:", this.error);
            });
          }, milliseconds);
        } catch (error) {
          if (this.batteryMonitors.get(session) === monitor) this.cancelBatteryMonitor(session);
          throw error;
        }
      };
      await check();
    }

    stopBatteryMonitor(args) {
      try {
        const session = this.sessions.get(this.label(args.WATCH));
        if (!session) throw new Error("This watch has not been chosen.");
        this.cancelBatteryMonitor(session);
        this.error = "";
      } catch (error) {
        this.fail(error);
      }
    }

    async version(args) {
      return this.withWatch(args.WATCH, async session => {
        const uuid = DEVICE_INFO.get(String(args.VERSION));
        if (!uuid) throw new Error("Choose firmware, hardware, software, manufacturer, or model.");
        const service = await session.server.getPrimaryService(DEVICE_INFO_SERVICE);
        const characteristic = await service.getCharacteristic(uuid);
        const value = await characteristic.readValue();
        const text = new TextDecoder("utf-8", { fatal: true }).decode(value).replace(/\0+$/, "");
        if (!text) throw new Error("The watch returned no device information.");
        return text;
      });
    }

    async accessibleServices(args) {
      return this.withWatch(args.WATCH, async session => {
        const services = await session.server.getPrimaryServices();
        return services.map(service => service.uuid).join(", ");
      });
    }

    async readSetting(session, key) {
      let timer;
      const response = new Promise((resolve, reject) => {
        session.pendingResponse = { group: 0x1a, key, resolve, reject };
        timer = setTimeout(() => reject(new Error("No setting received from the watch.")), 6000);
      });
      response.catch(() => {});
      try {
        const request = makePacket(0x1a, key, new Uint8Array());
        if (session.tx.writeValueWithResponse) await session.tx.writeValueWithResponse(request);
        else await session.tx.writeValue(request);
        const frame = await response;
        await this.acknowledge(session, frame);
        const payloadLength = (frame[6] << 8) | frame[7];
        const values = frame.slice(8);
        if (payloadLength !== values.length) {
          throw new Error("The watch returned a malformed setting.");
        }
        return Uint8Array.from(values);
      } finally {
        clearTimeout(timer);
        session.pendingResponse = null;
      }
    }

    async notificationSettings(session) {
      const values = await this.readSetting(session, 0x04);
      if (values.length !== 11 || values.some(value => value !== 0 && value !== 1)) {
        throw new Error("The watch returned unexpected notification settings.");
      }
      return values;
    }

    async enableMessages(args) {
      return this.setMessages(args.WATCH, true);
    }

    async disableMessages(args) {
      return this.setMessages(args.WATCH, false);
    }

    async messagesEnabled(args) {
      return this.withWatch(args.WATCH, async session => (await this.notificationSettings(session))[1] === 1);
    }

    messagesEnabledResults(args) {
      return this.runForTargets(args, selected => this.messagesEnabled(selected), true, true);
    }

    async setMessages(watch, enabled) {
      return this.withWatch(watch, session => this.setNotification(session, 1, enabled ? 1 : 0));
    }

    // Switch 0 is incoming calls and switch 1 is SMS; the others are preserved.
    async setNotification(session, index, value) {
      const settings = await this.notificationSettings(session);
      if (settings[index] === value) return;
      settings[index] = value;
      await this.command(session, 0x12, 0x07, settings);
      const verified = await this.notificationSettings(session);
      if (verified.some((value, index) => value !== settings[index])) {
        throw new Error("The watch did not retain the requested notification settings.");
      }
    }

    async sendMessage(args, util) {
      return this.withWatch(args.WATCH, async session => {
        const text = String(args.MESSAGE);
        const encoded = new TextEncoder().encode(text);
        if (!text.trim()) throw new Error("The message cannot be empty.");
        if (encoded.length > 180) throw new Error("The message must be at most 180 UTF-8 bytes.");
        const payload = new Uint8Array(3 + encoded.length);
        payload[0] = 1;
        payload.set(encoded, 3);
        await this.command(session, 0x12, 0x12, payload, 100);
        util.startHats("louisfitprowatch_whenMessageAcknowledged", { WATCH: session.name });
        util.startHats("louisfitpromessaging_whenMessageAcknowledged", { WATCH: session.name });
      });
    }

    async sendDifferentMessages(args, util) {
      let messages;
      try {
        messages = JSON.parse(String(args.MESSAGES));
        if (!Array.isArray(messages) || !messages.length) throw new Error("Enter a nonempty JSON array of watch messages.");
        const used = new Set();
        messages = messages.map(entry => {
          if (!entry || typeof entry.watch !== "string" || typeof entry.message !== "string") {
            throw new Error("Each message needs a watch name and message text.");
          }
          const label = this.label(entry.watch);
          const session = this.sessions.get(label);
          if (!session) throw new Error(`Watch "${entry.watch}" has not been added.`);
          if (used.has(label)) throw new Error(`Watch "${session.name}" appears more than once.`);
          used.add(label);
          if (!this.messageFits({ MESSAGE: entry.message })) {
            throw new Error(`Message for ${session.name} must not be empty or exceed 180 UTF-8 bytes.`);
          }
          return { WATCH: session.name, MESSAGE: entry.message };
        });
      } catch (error) {
        return this.fail(error);
      }
      const results = await Promise.allSettled(messages.map(message => this.sendMessage(message, util)));
      const failures = results.flatMap((result, index) => result.status === "rejected"
        ? [`${messages[index].WATCH}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`] : []);
      if (failures.length) return this.fail(new Error(`Messages failed: ${failures.join("; ")}`));
      this.error = "";
    }

    messageByteLength(args) {
      return new TextEncoder().encode(String(args.MESSAGE)).length;
    }

    messageFits(args) {
      return Boolean(String(args.MESSAGE).trim()) && this.messageByteLength(args) <= 180;
    }

    async watchMusicButton(args) {
      return this.withWatch(args.WATCH, session => {
        if (!session.lastMusicButton) throw new Error("No music button event has been received from this watch.");
        return session.lastMusicButton;
      });
    }

    async setWatchWeather(args) {
      return this.withWatch(args.WATCH, session => {
        const condition = WEATHER_CODES.get(String(args.WEATHER).trim().toLowerCase());
        if (condition === undefined) throw new Error("Choose sunny, cloudy, partly cloudy, rain, or snow.");
        const temperature = Number(args.TEMP);
        if (!Number.isInteger(temperature) || temperature < -128 || temperature > 127) {
          throw new Error("Temperature must be a whole number from -128 to 127 degrees Celsius.");
        }
        return this.command(session, 0x12, 0x20,
          Uint8Array.from([temperature & 255, temperature & 255, condition, 0]));
      });
    }

  }

  const watch = new WatchExtension();
  Scratch.extensions.register(watch);

  function registerCategory(id, name, color, iconPath, opcodes, hidden = new Set()) {
    const category = {
      getInfo() {
        const info = watch.getInfo();
        return {
          id, name, color1: color, menuIconURI: icon(iconPath), menus: info.menus,
          blocks: info.blocks.filter(block => opcodes.has(block.opcode))
            .map(block => ({ ...block, hideFromPalette: hidden.has(block.opcode) }))
        };
      },
      watchNames: () => watch.watchNames(),
      watchTargets: () => watch.watchTargets()
    };
    for (const opcode of opcodes) {
      if (typeof watch[opcode] === "function") category[opcode] = (...args) => watch[opcode](...args);
    }
    Scratch.extensions.register(category);
  }

  registerCategory("louisfitpromessaging", "FitPro Messaging", "#a24db4", ICONS.messaging, MESSAGING_BLOCKS);
  registerCategory("louisfitprocontrols", "FitPro Watch", "#d08027", ICONS.watch, WATCH_BLOCKS, MOVED_WATCH_BLOCKS);
  registerCategory("louisfitprotime", "FitPro Time", "#278c98", ICONS.time, TIME_BLOCKS);
  registerCategory("louisfitprohealth", "FitPro Health", "#d44862", ICONS.health, HEALTH_BLOCKS);
  registerCategory("louisfitprobattery", "FitPro Battery", "#579b39", ICONS.battery, BATTERY_BLOCKS);
  registerCategory("louisfitproinfo", "FitPro Info", "#7764b8", ICONS.info, INFO_BLOCKS);

  const watchInput = { type: Scratch.ArgumentType.STRING, menu: "watchNames" };
  const textInput = value => ({ type: Scratch.ArgumentType.STRING, defaultValue: value });
  const numberInput = value => ({ type: Scratch.ArgumentType.NUMBER, defaultValue: value });
  const unavailable = (opcode, blockType, text, args) => ({
    opcode, blockType, text: `NOT WORKING (unverified): ${text}`, arguments: args
  });
  const command = Scratch.BlockType.COMMAND;
  const reporter = Scratch.BlockType.REPORTER;

  function registerExtraCategory(id, name, color, iconPath, blocks, menus = {}) {
    const category = {
      getInfo() {
        return {
          id, name, color1: color, menuIconURI: icon(iconPath),
          blocks: blocks.map(block => block.blockType !== Scratch.BlockType.EVENT && block.arguments && block.arguments.WATCH
            ? { ...block, arguments: { ...block.arguments, WATCH: { ...block.arguments.WATCH, menu: "watchTargets" } } }
            : block),
          menus: { ...watch.getInfo().menus, ...menus }
        };
      },
      watchNames: () => watch.watchNames(),
      watchTargets: () => watch.watchTargets()
    };
    for (const block of blocks) {
      if (block.blockType !== Scratch.BlockType.EVENT) {
        category[block.opcode] = typeof watch[block.opcode] === "function"
          ? (...args) => watch[block.opcode](...args)
          : () => watch.fail(new Error(`${name}: ${block.text}`));
      }
    }
    Scratch.extensions.register(category);
  }

  registerExtraCategory("louisfitprofun", "FitPro Fun", "#c2577a",
    '<path d="m12 3 3 6 6 1-4 5 1 6-6-3-6 3 1-6-4-5 6-1z"/>', [
      { opcode: "buzzPattern", blockType: command,
        text: "UNVERIFIED: buzz [WATCH] watch with [PATTERN] pattern",
        arguments: { WATCH: watchInput, PATTERN: { type: Scratch.ArgumentType.STRING, menu: "buzzPatterns" } } },
      { opcode: "buzzMorse", blockType: command,
        text: "UNVERIFIED: buzz [WORD] in Morse code on [WATCH] watch",
        arguments: { WATCH: watchInput, WORD: textInput("SOS") } },
      { opcode: "countdownBuzz", blockType: command, text: "after [SECONDS] seconds vibrate [WATCH] watch",
        arguments: { WATCH: watchInput, SECONDS: numberInput(10) } },
      { opcode: "countdownMessage", blockType: command,
        text: "after [SECONDS] seconds send message [MESSAGE] to [WATCH] watch",
        arguments: { WATCH: watchInput, SECONDS: numberInput(10), MESSAGE: textInput("Time is up!") } },
      { opcode: "alarmBuzz", blockType: command, text: "wait until [TIME] (24h) then vibrate [WATCH] watch",
        arguments: { WATCH: watchInput, TIME: textInput("07:30") } },
      { opcode: "randomWatch", blockType: reporter, text: "random connected watch" },
      { opcode: "startBuzzReminder", blockType: command, text: "every [MINUTES] minutes vibrate [WATCH] watch",
        arguments: { WATCH: watchInput, MINUTES: numberInput(5) } },
      { opcode: "startMessageReminder", blockType: command,
        text: "every [MINUTES] minutes send message [MESSAGE] to [WATCH] watch",
        arguments: { WATCH: watchInput, MINUTES: numberInput(5), MESSAGE: textInput("Drink water") } },
      { opcode: "stopReminders", blockType: command, text: "stop reminders for [WATCH] watch",
        arguments: { WATCH: watchInput } }
    ], { buzzPatterns: { acceptReporters: true, items: Array.from(BUZZ_PATTERNS.keys()) } });

  const scheduleInputs = (start, end) => ({ WATCH: watchInput,
    STATE: { type: Scratch.ArgumentType.STRING, menu: "onOff" }, START: textInput(start), END: textInput(end) });
  registerExtraCategory("louisfitprosettings", "FitPro Settings", "#6d7f8f",
    '<path d="M4 6h16M4 12h16M4 18h16M9 4v4m6 2v4m-8 2v4"/>', [
      { opcode: "showWatchCall", blockType: command,
        text: "show incoming call from [NAME] on [WATCH] watch",
        arguments: { WATCH: watchInput, NAME: textInput("Mom") } },
      { opcode: "endWatchCall", blockType: command,
        text: "UNVERIFIED: end call screen on [WATCH] watch", arguments: { WATCH: watchInput } },
      { opcode: "setDoNotDisturb", blockType: command,
        text: "UNVERIFIED: turn [STATE] do not disturb from [START] to [END] on [WATCH] watch",
        arguments: scheduleInputs("22:00", "07:00") },
      { opcode: "setWristLight", blockType: command,
        text: "UNVERIFIED: turn [STATE] raise-wrist light from [START] to [END] on [WATCH] watch",
        arguments: scheduleInputs("08:00", "20:00") }
    ], { onOff: { acceptReporters: true, items: ["on", "off"] } });

  registerExtraCategory("louisfitpromusic", "FitPro Music", "#a6587d",
    '<path d="M9 18V5l10-2v13M9 8l10-2M9 18c0 3-5 3-5 1s5-3 5-1zm10-2c0 3-5 3-5 1s5-3 5-1z"/>', [
      unavailable("uploadMusic", command, "upload MP3 [FILE] to [WATCH] watch",
        { WATCH: watchInput, FILE: textInput("song.mp3") }),
      unavailable("playWatchMusic", command, "play music on [WATCH] watch", { WATCH: watchInput }),
      unavailable("stopWatchMusic", command, "stop music on [WATCH] watch", { WATCH: watchInput }),
      { opcode: "watchMusicButton", blockType: reporter,
        text: "UNVERIFIED: last music button pressed on [WATCH] watch", arguments: { WATCH: watchInput } },
      { opcode: "whenMusicButton", blockType: Scratch.BlockType.EVENT, isEdgeActivated: false,
        text: "UNVERIFIED: when [WATCH] watch music [BUTTON] is pressed",
        arguments: { WATCH: { type: Scratch.ArgumentType.STRING, menu: "watchEventNames" },
          BUTTON: { type: Scratch.ArgumentType.STRING, menu: "musicButtons" } } }
    ], { musicButtons: { acceptReporters: false, items: ["previous", "play/pause", "next"] } });

  registerExtraCategory("louisfitprocamera", "FitPro Camera", "#ae7953",
    '<path d="M3 7h4l2-3h6l2 3h4v12H3z"/><circle cx="12" cy="13" r="3"/>', [
      { opcode: "whenCameraShutter", blockType: Scratch.BlockType.EVENT,
        text: "when [WATCH] watch camera shutter is pressed", isEdgeActivated: false,
        arguments: { WATCH: { type: Scratch.ArgumentType.STRING, menu: "watchEventNames" } } },
      { opcode: "openWatchCamera", blockType: command,
        text: "open camera on [WATCH] watch", arguments: { WATCH: watchInput } },
      { opcode: "closeWatchCamera", blockType: command,
        text: "UNVERIFIED: close camera on [WATCH] watch", arguments: { WATCH: watchInput } },
      unavailable("takeWatchPhoto", command, "take a photo using [WATCH] watch", { WATCH: watchInput })
    ]);

  registerExtraCategory("louisfitprosteps", "FitPro Steps", "#668f48",
    '<path d="M7 3c-2 0-3 3-3 5s2 3 3 2 2-3 2-4-1-3-2-3zm9 7c-2 0-3 3-3 5s2 3 3 2 2-3 2-4-1-3-2-3zM5 12c-2 1-2 4 0 4s3-2 3-4m6 7c-2 1-2 3 0 3s3-2 3-3"/>', [
      { opcode: "setStepGoal", blockType: command,
        text: "UNVERIFIED: set [WATCH] watch step goal to [STEPS]",
        arguments: { WATCH: watchInput, STEPS: numberInput(5000) } },
      unavailable("watchSteps", reporter, "[WATCH] watch step count", { WATCH: watchInput }),
      unavailable("setWatchSteps", command, "set [WATCH] watch steps to [STEPS]",
        { WATCH: watchInput, STEPS: numberInput(0) }),
      unavailable("resetWatchSteps", command, "reset [WATCH] watch steps", { WATCH: watchInput })
    ]);

  registerExtraCategory("louisfitprosports", "FitPro Sports", "#cb6847",
    '<circle cx="15" cy="4" r="2"/><path d="m8 10 5-3 3 3 4 1m-8-3-2 6 4 2 1 5m-5-7-4 3-2 4"/>', [
      unavailable("startWatchSport", command, "start [SPORT] on [WATCH] watch",
        { WATCH: watchInput, SPORT: textInput("running") }),
      unavailable("stopWatchSport", command, "stop sport on [WATCH] watch", { WATCH: watchInput }),
      unavailable("currentWatchSport", reporter, "[WATCH] watch current sport", { WATCH: watchInput })
    ]);

  registerExtraCategory("louisfitprofaces", "FitPro Faces", "#8271b4",
    '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2M8 3V1m8 2V1M8 21v2m8-2v2"/>', [
      unavailable("setWatchFace", command, "set [WATCH] watch face to [FACE]",
        { WATCH: watchInput, FACE: textInput("1") }),
      unavailable("currentWatchFace", reporter, "[WATCH] watch face", { WATCH: watchInput })
    ]);

  registerExtraCategory("louisfitprosleep", "FitPro Sleep", "#5469a8",
    '<path d="M17 3a9 9 0 1 0 4 15A8 8 0 0 1 17 3z"/>', [
      unavailable("watchSleep", reporter, "[WATCH] watch sleep duration", { WATCH: watchInput }),
      unavailable("watchSleepMode", command, "start sleep mode on [WATCH] watch", { WATCH: watchInput })
    ]);

  registerExtraCategory("louisfitproweather", "FitPro Weather", "#499cb0",
    '<circle cx="8" cy="8" r="4"/><path d="M7 18a4 4 0 0 1 1-8 5 5 0 0 1 9 1 4 4 0 1 1 1 7z"/>', [
      { opcode: "setWatchWeather", blockType: command,
        text: "send [WEATHER] and temperature [TEMP] degrees C (min and max) to [WATCH]",
        arguments: { WATCH: watchInput, WEATHER: { type: Scratch.ArgumentType.STRING, menu: "weatherTypes" },
          TEMP: numberInput(20) } },
      { opcode: "sendTownWeather", blockType: command, text: "send real weather for [TOWN] to [WATCH] watch",
        arguments: { WATCH: watchInput, TOWN: textInput("London") } },
      { opcode: "townWeatherReport", blockType: reporter, text: "real weather in [TOWN]",
        arguments: { TOWN: textInput("London") } },
      unavailable("watchWeather", reporter, "[WATCH] watch weather", { WATCH: watchInput })
    ], { weatherTypes: { acceptReporters: true, items: ["sunny", "cloudy", "partly cloudy", "rain", "snow"] } });

  registerExtraCategory("louisfitpropen", "FitPro Pen", "#a853a8",
    '<path d="m4 20 1-5L16 4l4 4L9 19zm10-14 4 4M4 20l5-1"/>', [
      { opcode: "drawWatchPoint", blockType: command, text: "drawing: dot at x [X] (0-20) y [Y] (0-2)",
        arguments: { X: numberInput(0), Y: numberInput(0) } },
      { opcode: "drawWatchLine", blockType: command, text: "drawing: line from x [X1] y [Y1] to x [X2] y [Y2]",
        arguments: { X1: numberInput(0), Y1: numberInput(0), X2: numberInput(20), Y2: numberInput(2) } },
      { opcode: "clearWatchDrawing", blockType: command, text: "drawing: clear" },
      { opcode: "sendWatchDrawing", blockType: command, text: "send drawing to [WATCH] watch",
        arguments: { WATCH: watchInput } }
    ]);

  registerExtraCategory("louisfitpropage", "FitPro Page", "#bd9844",
    '<path d="M5 3h10l4 4v14H5zM15 3v5h4M8 12h8M8 16h8"/>', [
      unavailable("currentWatchPage", reporter, "[WATCH] watch current page", { WATCH: watchInput }),
      { opcode: "goToWatchPage", blockType: command, text: "go to [PAGE] page on [WATCH] watch",
        arguments: { WATCH: watchInput, PAGE: { type: Scratch.ArgumentType.STRING, menu: "pages" } } }
    ], { pages: { acceptReporters: true, items: ["camera", "heart rate"] } });
})(Scratch);
