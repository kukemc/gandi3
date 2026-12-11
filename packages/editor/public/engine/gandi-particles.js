globalThis.__GANDI_ENGINE_BUILD__ = '2026-12-10T02:20:59.860Z';
(() => {
  // core/src/registry.js
  var REGISTRY_KEY = Symbol.for("gandi.fx.v1");
  var ISOLATED_REGISTRY_KEY = Symbol.for("gandi.fx.v1.isolated");
  var compatible = (value) => value?.version === 1 && ["registerProvider", "getCapability", "getProviders", "subscribe", "notify"].every((key) => typeof value[key] === "function");
  function getRegistry(runtime) {
    if (!runtime || typeof runtime !== "object") throw new TypeError("A runtime is required");
    const isolated = runtime[ISOLATED_REGISTRY_KEY];
    if (compatible(isolated)) return isolated;
    const existing = runtime[REGISTRY_KEY];
    if (compatible(existing)) return existing;
    const isolation = Boolean(existing), key = isolation ? ISOLATED_REGISTRY_KEY : REGISTRY_KEY;
    const providers = /* @__PURE__ */ new Map(), listeners = /* @__PURE__ */ new Set();
    const registry = {
      version: 1,
      runtime,
      providers,
      revision: 0,
      editor: null,
      protocol: { isolated: isolation, foreignVersion: isolation && ["number", "string"].includes(typeof existing.version) ? existing.version : null },
      protocolWarning: isolation ? "\u6709\u65E7\u7248\u7279\u6548\u6269\u5C55\u65E0\u6CD5\u8054\u52A8\uFF0C\u5DF2\u4FDD\u7559\u72EC\u7ACB\u8FD0\u884C\u3002\u8BF7\u66F4\u65B0\u65E7\u7248\u6269\u5C55\u5E76\u5237\u65B0\u4F5C\u54C1\u3002" : "",
      notify() {
        registry.revision++;
        for (const fn of [...listeners]) {
          try {
            fn(registry);
          } catch (error) {
            registry.lastError = String(error);
          }
        }
      },
      subscribe(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      registerProvider(id, capabilities, provider) {
        if (!id || !provider) throw new TypeError("Provider ID and implementation are required");
        const entry = { id, capabilities: { ...capabilities }, provider };
        providers.set(id, entry);
        registry.notify();
        return () => {
          if (providers.get(id) === entry) {
            providers.delete(id);
            registry.notify();
          }
        };
      },
      getCapability(name) {
        for (const entry of providers.values()) if (entry.capabilities[name]) return entry.provider;
        return null;
      },
      getProviders(name) {
        return [...providers.values()].filter((e) => !name || e.capabilities[name]).map((e) => e.provider);
      },
      inspect() {
        return { version: 1, revision: registry.revision, protocol: { ...registry.protocol }, providers: [...providers.values()].map((e) => ({ id: e.id, capabilities: e.capabilities })) };
      }
    };
    Object.defineProperty(runtime, key, { value: registry, configurable: true });
    return registry;
  }
  var FixedClock = class {
    constructor({ step = 1 / 60, maxSteps = 5, maxDelta = 0.25 } = {}) {
      this.step = step;
      this.maxSteps = maxSteps;
      this.maxDelta = maxDelta;
      this.remainder = 0;
      this.droppedTime = 0;
    }
    reset() {
      this.remainder = 0;
    }
    advance(delta, callback) {
      if (!Number.isFinite(delta) || delta <= 0) return 0;
      const accepted = Math.min(delta, this.maxDelta);
      this.droppedTime += delta - accepted;
      this.remainder += accepted;
      let count = 0;
      while (this.remainder + 1e-10 >= this.step && count < this.maxSteps) {
        this.remainder -= this.step;
        callback(this.step);
        count++;
      }
      if (this.remainder >= this.step) {
        const discard = Math.floor(this.remainder / this.step) * this.step;
        this.droppedTime += discard;
        this.remainder -= discard;
      }
      this.remainder = Math.max(0, this.remainder);
      return count;
    }
  };

  // ../../node_modules/.pnpm/acorn@8.18.0/node_modules/acorn/dist/acorn.mjs
  var astralIdentifierCodes = [509, 0, 227, 0, 150, 4, 294, 9, 1368, 2, 2, 1, 6, 3, 41, 2, 5, 0, 166, 1, 574, 3, 9, 9, 7, 9, 32, 4, 318, 1, 78, 5, 71, 10, 50, 3, 123, 2, 54, 14, 32, 10, 3, 1, 11, 3, 46, 10, 8, 0, 46, 9, 7, 2, 37, 13, 2, 9, 6, 1, 45, 0, 13, 2, 49, 13, 9, 3, 2, 11, 83, 11, 7, 0, 3, 0, 158, 11, 6, 9, 7, 3, 56, 1, 2, 6, 3, 1, 3, 2, 10, 0, 11, 1, 3, 6, 4, 4, 68, 8, 2, 0, 3, 0, 2, 3, 2, 4, 2, 0, 15, 1, 83, 17, 10, 9, 5, 0, 82, 19, 13, 9, 214, 6, 3, 8, 28, 1, 83, 16, 16, 9, 82, 12, 9, 9, 7, 19, 58, 14, 5, 9, 243, 14, 166, 9, 71, 5, 2, 1, 3, 3, 2, 0, 2, 1, 13, 9, 120, 6, 3, 6, 4, 0, 29, 9, 41, 6, 2, 3, 9, 0, 10, 10, 47, 15, 199, 7, 137, 9, 54, 7, 2, 7, 17, 9, 57, 21, 2, 13, 123, 5, 4, 0, 2, 1, 2, 6, 2, 0, 9, 9, 49, 4, 2, 1, 2, 4, 9, 9, 55, 9, 266, 3, 10, 1, 2, 0, 49, 6, 4, 4, 14, 10, 5350, 0, 7, 14, 11465, 27, 2343, 9, 87, 9, 39, 4, 60, 6, 26, 9, 535, 9, 470, 0, 2, 54, 8, 3, 82, 0, 12, 1, 19628, 1, 4178, 9, 519, 45, 3, 22, 543, 4, 4, 5, 9, 7, 3, 6, 31, 3, 149, 2, 1418, 49, 513, 54, 5, 49, 9, 0, 15, 0, 23, 4, 2, 14, 1361, 6, 2, 16, 3, 6, 2, 1, 2, 4, 101, 0, 161, 6, 10, 9, 357, 0, 62, 13, 499, 13, 245, 1, 2, 9, 233, 0, 3, 0, 8, 1, 6, 0, 475, 6, 110, 6, 6, 9, 4759, 9, 787719, 239];
  var astralIdentifierStartCodes = [0, 11, 2, 25, 2, 18, 2, 1, 2, 14, 3, 13, 35, 122, 70, 52, 268, 28, 4, 48, 48, 31, 14, 29, 6, 37, 11, 29, 3, 35, 5, 7, 2, 4, 43, 157, 19, 35, 5, 35, 5, 39, 9, 51, 13, 10, 2, 14, 2, 6, 2, 1, 2, 10, 2, 14, 2, 6, 2, 1, 4, 51, 13, 310, 10, 21, 11, 7, 25, 5, 2, 41, 2, 8, 70, 5, 3, 0, 2, 43, 2, 1, 4, 0, 3, 22, 11, 22, 10, 30, 66, 18, 2, 1, 11, 21, 11, 25, 7, 25, 39, 55, 7, 1, 65, 0, 16, 3, 2, 2, 2, 28, 43, 28, 4, 28, 36, 7, 2, 27, 28, 53, 11, 21, 11, 18, 14, 17, 111, 72, 56, 50, 14, 50, 14, 35, 39, 27, 10, 22, 251, 41, 7, 1, 17, 5, 57, 28, 11, 0, 9, 21, 43, 17, 47, 20, 28, 22, 13, 52, 58, 1, 3, 0, 14, 44, 33, 24, 27, 35, 30, 0, 3, 0, 9, 34, 4, 0, 13, 47, 15, 3, 22, 0, 2, 0, 36, 17, 2, 24, 20, 1, 64, 6, 2, 0, 2, 3, 2, 14, 2, 9, 8, 46, 39, 7, 3, 1, 3, 21, 2, 6, 2, 1, 2, 4, 4, 0, 19, 0, 13, 4, 31, 9, 2, 0, 3, 0, 2, 37, 2, 0, 26, 0, 2, 0, 45, 52, 19, 3, 21, 2, 31, 47, 21, 1, 2, 0, 185, 46, 42, 3, 37, 47, 21, 0, 60, 42, 14, 0, 72, 26, 38, 6, 186, 43, 117, 63, 32, 7, 3, 0, 3, 7, 2, 1, 2, 23, 16, 0, 2, 0, 95, 7, 3, 38, 17, 0, 2, 0, 29, 0, 11, 39, 8, 0, 22, 0, 12, 45, 20, 0, 19, 72, 200, 32, 32, 8, 2, 36, 18, 0, 50, 29, 113, 6, 2, 1, 2, 37, 22, 0, 26, 5, 2, 1, 2, 31, 15, 0, 24, 43, 261, 18, 16, 0, 2, 12, 2, 33, 125, 0, 80, 921, 103, 110, 18, 195, 2637, 96, 16, 1071, 18, 5, 26, 3994, 6, 582, 6842, 29, 1763, 568, 8, 30, 18, 78, 18, 29, 19, 47, 17, 3, 32, 20, 6, 18, 433, 44, 212, 63, 33, 24, 3, 24, 45, 74, 6, 0, 67, 12, 65, 1, 2, 0, 15, 4, 10, 7381, 42, 31, 98, 114, 8702, 3, 2, 6, 2, 1, 2, 290, 16, 0, 30, 2, 3, 0, 15, 3, 9, 395, 2309, 106, 6, 12, 4, 8, 8, 9, 5991, 84, 2, 70, 2, 1, 3, 0, 3, 1, 3, 3, 2, 11, 2, 0, 2, 6, 2, 64, 2, 3, 3, 7, 2, 6, 2, 27, 2, 3, 2, 4, 2, 0, 4, 6, 2, 339, 3, 24, 2, 24, 2, 30, 2, 24, 2, 30, 2, 24, 2, 30, 2, 24, 2, 30, 2, 24, 2, 7, 1845, 30, 7, 5, 262, 61, 147, 44, 11, 6, 17, 0, 322, 29, 19, 43, 485, 27, 229, 29, 3, 0, 208, 30, 2, 2, 2, 1, 2, 6, 3, 4, 10, 1, 225, 6, 2, 3, 2, 1, 2, 14, 2, 196, 60, 67, 8, 0, 1205, 3, 2, 26, 2, 1, 2, 0, 3, 0, 2, 9, 2, 3, 2, 0, 2, 0, 7, 0, 5, 0, 2, 0, 2, 0, 2, 2, 2, 1, 2, 0, 3, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 1, 2, 0, 3, 3, 2, 6, 2, 3, 2, 3, 2, 0, 2, 9, 2, 16, 6, 2, 2, 4, 2, 16, 4421, 42719, 33, 4381, 3, 5773, 3, 7472, 16, 621, 2467, 541, 1507, 4938, 6, 8489];
  var nonASCIIidentifierChars = "\u200C\u200D\xB7\u0300-\u036F\u0387\u0483-\u0487\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7\u0610-\u061A\u064B-\u0669\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7\u06E8\u06EA-\u06ED\u06F0-\u06F9\u0711\u0730-\u074A\u07A6-\u07B0\u07C0-\u07C9\u07EB-\u07F3\u07FD\u0816-\u0819\u081B-\u0823\u0825-\u0827\u0829-\u082D\u0859-\u085B\u0897-\u089F\u08CA-\u08E1\u08E3-\u0903\u093A-\u093C\u093E-\u094F\u0951-\u0957\u0962\u0963\u0966-\u096F\u0981-\u0983\u09BC\u09BE-\u09C4\u09C7\u09C8\u09CB-\u09CD\u09D7\u09E2\u09E3\u09E6-\u09EF\u09FE\u0A01-\u0A03\u0A3C\u0A3E-\u0A42\u0A47\u0A48\u0A4B-\u0A4D\u0A51\u0A66-\u0A71\u0A75\u0A81-\u0A83\u0ABC\u0ABE-\u0AC5\u0AC7-\u0AC9\u0ACB-\u0ACD\u0AE2\u0AE3\u0AE6-\u0AEF\u0AFA-\u0AFF\u0B01-\u0B03\u0B3C\u0B3E-\u0B44\u0B47\u0B48\u0B4B-\u0B4D\u0B55-\u0B57\u0B62\u0B63\u0B66-\u0B6F\u0B82\u0BBE-\u0BC2\u0BC6-\u0BC8\u0BCA-\u0BCD\u0BD7\u0BE6-\u0BEF\u0C00-\u0C04\u0C3C\u0C3E-\u0C44\u0C46-\u0C48\u0C4A-\u0C4D\u0C55\u0C56\u0C62\u0C63\u0C66-\u0C6F\u0C81-\u0C83\u0CBC\u0CBE-\u0CC4\u0CC6-\u0CC8\u0CCA-\u0CCD\u0CD5\u0CD6\u0CE2\u0CE3\u0CE6-\u0CEF\u0CF3\u0D00-\u0D03\u0D3B\u0D3C\u0D3E-\u0D44\u0D46-\u0D48\u0D4A-\u0D4D\u0D57\u0D62\u0D63\u0D66-\u0D6F\u0D81-\u0D83\u0DCA\u0DCF-\u0DD4\u0DD6\u0DD8-\u0DDF\u0DE6-\u0DEF\u0DF2\u0DF3\u0E31\u0E34-\u0E3A\u0E47-\u0E4E\u0E50-\u0E59\u0EB1\u0EB4-\u0EBC\u0EC8-\u0ECE\u0ED0-\u0ED9\u0F18\u0F19\u0F20-\u0F29\u0F35\u0F37\u0F39\u0F3E\u0F3F\u0F71-\u0F84\u0F86\u0F87\u0F8D-\u0F97\u0F99-\u0FBC\u0FC6\u102B-\u103E\u1040-\u1049\u1056-\u1059\u105E-\u1060\u1062-\u1064\u1067-\u106D\u1071-\u1074\u1082-\u108D\u108F-\u109D\u135D-\u135F\u1369-\u1371\u1712-\u1715\u1732-\u1734\u1752\u1753\u1772\u1773\u17B4-\u17D3\u17DD\u17E0-\u17E9\u180B-\u180D\u180F-\u1819\u18A9\u1920-\u192B\u1930-\u193B\u1946-\u194F\u19D0-\u19DA\u1A17-\u1A1B\u1A55-\u1A5E\u1A60-\u1A7C\u1A7F-\u1A89\u1A90-\u1A99\u1AB0-\u1ABD\u1ABF-\u1ADD\u1AE0-\u1AEB\u1B00-\u1B04\u1B34-\u1B44\u1B50-\u1B59\u1B6B-\u1B73\u1B80-\u1B82\u1BA1-\u1BAD\u1BB0-\u1BB9\u1BE6-\u1BF3\u1C24-\u1C37\u1C40-\u1C49\u1C50-\u1C59\u1CD0-\u1CD2\u1CD4-\u1CE8\u1CED\u1CF4\u1CF7-\u1CF9\u1DC0-\u1DFF\u200C\u200D\u203F\u2040\u2054\u20D0-\u20DC\u20E1\u20E5-\u20F0\u2CEF-\u2CF1\u2D7F\u2DE0-\u2DFF\u302A-\u302F\u3099\u309A\u30FB\uA620-\uA629\uA66F\uA674-\uA67D\uA69E\uA69F\uA6F0\uA6F1\uA802\uA806\uA80B\uA823-\uA827\uA82C\uA880\uA881\uA8B4-\uA8C5\uA8D0-\uA8D9\uA8E0-\uA8F1\uA8FF-\uA909\uA926-\uA92D\uA947-\uA953\uA980-\uA983\uA9B3-\uA9C0\uA9D0-\uA9D9\uA9E5\uA9F0-\uA9F9\uAA29-\uAA36\uAA43\uAA4C\uAA4D\uAA50-\uAA59\uAA7B-\uAA7D\uAAB0\uAAB2-\uAAB4\uAAB7\uAAB8\uAABE\uAABF\uAAC1\uAAEB-\uAAEF\uAAF5\uAAF6\uABE3-\uABEA\uABEC\uABED\uABF0-\uABF9\uFB1E\uFE00-\uFE0F\uFE20-\uFE2F\uFE33\uFE34\uFE4D-\uFE4F\uFF10-\uFF19\uFF3F\uFF65";
  var nonASCIIidentifierStartChars = "\xAA\xB5\xBA\xC0-\xD6\xD8-\xF6\xF8-\u02C1\u02C6-\u02D1\u02E0-\u02E4\u02EC\u02EE\u0370-\u0374\u0376\u0377\u037A-\u037D\u037F\u0386\u0388-\u038A\u038C\u038E-\u03A1\u03A3-\u03F5\u03F7-\u0481\u048A-\u052F\u0531-\u0556\u0559\u0560-\u0588\u05D0-\u05EA\u05EF-\u05F2\u0620-\u064A\u066E\u066F\u0671-\u06D3\u06D5\u06E5\u06E6\u06EE\u06EF\u06FA-\u06FC\u06FF\u0710\u0712-\u072F\u074D-\u07A5\u07B1\u07CA-\u07EA\u07F4\u07F5\u07FA\u0800-\u0815\u081A\u0824\u0828\u0840-\u0858\u0860-\u086A\u0870-\u0887\u0889-\u088F\u08A0-\u08C9\u0904-\u0939\u093D\u0950\u0958-\u0961\u0971-\u0980\u0985-\u098C\u098F\u0990\u0993-\u09A8\u09AA-\u09B0\u09B2\u09B6-\u09B9\u09BD\u09CE\u09DC\u09DD\u09DF-\u09E1\u09F0\u09F1\u09FC\u0A05-\u0A0A\u0A0F\u0A10\u0A13-\u0A28\u0A2A-\u0A30\u0A32\u0A33\u0A35\u0A36\u0A38\u0A39\u0A59-\u0A5C\u0A5E\u0A72-\u0A74\u0A85-\u0A8D\u0A8F-\u0A91\u0A93-\u0AA8\u0AAA-\u0AB0\u0AB2\u0AB3\u0AB5-\u0AB9\u0ABD\u0AD0\u0AE0\u0AE1\u0AF9\u0B05-\u0B0C\u0B0F\u0B10\u0B13-\u0B28\u0B2A-\u0B30\u0B32\u0B33\u0B35-\u0B39\u0B3D\u0B5C\u0B5D\u0B5F-\u0B61\u0B71\u0B83\u0B85-\u0B8A\u0B8E-\u0B90\u0B92-\u0B95\u0B99\u0B9A\u0B9C\u0B9E\u0B9F\u0BA3\u0BA4\u0BA8-\u0BAA\u0BAE-\u0BB9\u0BD0\u0C05-\u0C0C\u0C0E-\u0C10\u0C12-\u0C28\u0C2A-\u0C39\u0C3D\u0C58-\u0C5A\u0C5C\u0C5D\u0C60\u0C61\u0C80\u0C85-\u0C8C\u0C8E-\u0C90\u0C92-\u0CA8\u0CAA-\u0CB3\u0CB5-\u0CB9\u0CBD\u0CDC-\u0CDE\u0CE0\u0CE1\u0CF1\u0CF2\u0D04-\u0D0C\u0D0E-\u0D10\u0D12-\u0D3A\u0D3D\u0D4E\u0D54-\u0D56\u0D5F-\u0D61\u0D7A-\u0D7F\u0D85-\u0D96\u0D9A-\u0DB1\u0DB3-\u0DBB\u0DBD\u0DC0-\u0DC6\u0E01-\u0E30\u0E32\u0E33\u0E40-\u0E46\u0E81\u0E82\u0E84\u0E86-\u0E8A\u0E8C-\u0EA3\u0EA5\u0EA7-\u0EB0\u0EB2\u0EB3\u0EBD\u0EC0-\u0EC4\u0EC6\u0EDC-\u0EDF\u0F00\u0F40-\u0F47\u0F49-\u0F6C\u0F88-\u0F8C\u1000-\u102A\u103F\u1050-\u1055\u105A-\u105D\u1061\u1065\u1066\u106E-\u1070\u1075-\u1081\u108E\u10A0-\u10C5\u10C7\u10CD\u10D0-\u10FA\u10FC-\u1248\u124A-\u124D\u1250-\u1256\u1258\u125A-\u125D\u1260-\u1288\u128A-\u128D\u1290-\u12B0\u12B2-\u12B5\u12B8-\u12BE\u12C0\u12C2-\u12C5\u12C8-\u12D6\u12D8-\u1310\u1312-\u1315\u1318-\u135A\u1380-\u138F\u13A0-\u13F5\u13F8-\u13FD\u1401-\u166C\u166F-\u167F\u1681-\u169A\u16A0-\u16EA\u16EE-\u16F8\u1700-\u1711\u171F-\u1731\u1740-\u1751\u1760-\u176C\u176E-\u1770\u1780-\u17B3\u17D7\u17DC\u1820-\u1878\u1880-\u18A8\u18AA\u18B0-\u18F5\u1900-\u191E\u1950-\u196D\u1970-\u1974\u1980-\u19AB\u19B0-\u19C9\u1A00-\u1A16\u1A20-\u1A54\u1AA7\u1B05-\u1B33\u1B45-\u1B4C\u1B83-\u1BA0\u1BAE\u1BAF\u1BBA-\u1BE5\u1C00-\u1C23\u1C4D-\u1C4F\u1C5A-\u1C7D\u1C80-\u1C8A\u1C90-\u1CBA\u1CBD-\u1CBF\u1CE9-\u1CEC\u1CEE-\u1CF3\u1CF5\u1CF6\u1CFA\u1D00-\u1DBF\u1E00-\u1F15\u1F18-\u1F1D\u1F20-\u1F45\u1F48-\u1F4D\u1F50-\u1F57\u1F59\u1F5B\u1F5D\u1F5F-\u1F7D\u1F80-\u1FB4\u1FB6-\u1FBC\u1FBE\u1FC2-\u1FC4\u1FC6-\u1FCC\u1FD0-\u1FD3\u1FD6-\u1FDB\u1FE0-\u1FEC\u1FF2-\u1FF4\u1FF6-\u1FFC\u2071\u207F\u2090-\u209C\u2102\u2107\u210A-\u2113\u2115\u2118-\u211D\u2124\u2126\u2128\u212A-\u2139\u213C-\u213F\u2145-\u2149\u214E\u2160-\u2188\u2C00-\u2CE4\u2CEB-\u2CEE\u2CF2\u2CF3\u2D00-\u2D25\u2D27\u2D2D\u2D30-\u2D67\u2D6F\u2D80-\u2D96\u2DA0-\u2DA6\u2DA8-\u2DAE\u2DB0-\u2DB6\u2DB8-\u2DBE\u2DC0-\u2DC6\u2DC8-\u2DCE\u2DD0-\u2DD6\u2DD8-\u2DDE\u3005-\u3007\u3021-\u3029\u3031-\u3035\u3038-\u303C\u3041-\u3096\u309B-\u309F\u30A1-\u30FA\u30FC-\u30FF\u3105-\u312F\u3131-\u318E\u31A0-\u31BF\u31F0-\u31FF\u3400-\u4DBF\u4E00-\uA48C\uA4D0-\uA4FD\uA500-\uA60C\uA610-\uA61F\uA62A\uA62B\uA640-\uA66E\uA67F-\uA69D\uA6A0-\uA6EF\uA717-\uA71F\uA722-\uA788\uA78B-\uA7DC\uA7F1-\uA801\uA803-\uA805\uA807-\uA80A\uA80C-\uA822\uA840-\uA873\uA882-\uA8B3\uA8F2-\uA8F7\uA8FB\uA8FD\uA8FE\uA90A-\uA925\uA930-\uA946\uA960-\uA97C\uA984-\uA9B2\uA9CF\uA9E0-\uA9E4\uA9E6-\uA9EF\uA9FA-\uA9FE\uAA00-\uAA28\uAA40-\uAA42\uAA44-\uAA4B\uAA60-\uAA76\uAA7A\uAA7E-\uAAAF\uAAB1\uAAB5\uAAB6\uAAB9-\uAABD\uAAC0\uAAC2\uAADB-\uAADD\uAAE0-\uAAEA\uAAF2-\uAAF4\uAB01-\uAB06\uAB09-\uAB0E\uAB11-\uAB16\uAB20-\uAB26\uAB28-\uAB2E\uAB30-\uAB5A\uAB5C-\uAB69\uAB70-\uABE2\uAC00-\uD7A3\uD7B0-\uD7C6\uD7CB-\uD7FB\uF900-\uFA6D\uFA70-\uFAD9\uFB00-\uFB06\uFB13-\uFB17\uFB1D\uFB1F-\uFB28\uFB2A-\uFB36\uFB38-\uFB3C\uFB3E\uFB40\uFB41\uFB43\uFB44\uFB46-\uFBB1\uFBD3-\uFD3D\uFD50-\uFD8F\uFD92-\uFDC7\uFDF0-\uFDFB\uFE70-\uFE74\uFE76-\uFEFC\uFF21-\uFF3A\uFF41-\uFF5A\uFF66-\uFFBE\uFFC2-\uFFC7\uFFCA-\uFFCF\uFFD2-\uFFD7\uFFDA-\uFFDC";
  var reservedWords = {
    3: "abstract boolean byte char class double enum export extends final float goto implements import int interface long native package private protected public short static super synchronized throws transient volatile",
    5: "class enum extends super const export import",
    6: "enum",
    strict: "implements interface let package private protected public static yield",
    strictBind: "eval arguments"
  };
  var ecma5AndLessKeywords = "break case catch continue debugger default do else finally for function if return switch throw try var while with null true false instanceof typeof void delete new in this";
  var keywords$1 = {
    5: ecma5AndLessKeywords,
    "5module": ecma5AndLessKeywords + " export import",
    6: ecma5AndLessKeywords + " const class extends export import super"
  };
  var keywordRelationalOperator = /^in(stanceof)?$/;
  var nonASCIIidentifierStart = new RegExp("[" + nonASCIIidentifierStartChars + "]");
  var nonASCIIidentifier = new RegExp("[" + nonASCIIidentifierStartChars + nonASCIIidentifierChars + "]");
  function isInAstralSet(code, set2) {
    var pos = 65536;
    for (var i = 0; i < set2.length; i += 2) {
      pos += set2[i];
      if (pos > code) {
        return false;
      }
      pos += set2[i + 1];
      if (pos >= code) {
        return true;
      }
    }
    return false;
  }
  function isIdentifierStart(code, astral) {
    if (code < 65) {
      return code === 36;
    }
    if (code < 91) {
      return true;
    }
    if (code < 97) {
      return code === 95;
    }
    if (code < 123) {
      return true;
    }
    if (code <= 65535) {
      return code >= 170 && nonASCIIidentifierStart.test(String.fromCharCode(code));
    }
    if (astral === false) {
      return false;
    }
    return isInAstralSet(code, astralIdentifierStartCodes);
  }
  function isIdentifierChar(code, astral) {
    if (code < 48) {
      return code === 36;
    }
    if (code < 58) {
      return true;
    }
    if (code < 65) {
      return false;
    }
    if (code < 91) {
      return true;
    }
    if (code < 97) {
      return code === 95;
    }
    if (code < 123) {
      return true;
    }
    if (code <= 65535) {
      return code >= 170 && nonASCIIidentifier.test(String.fromCharCode(code));
    }
    if (astral === false) {
      return false;
    }
    return isInAstralSet(code, astralIdentifierStartCodes) || isInAstralSet(code, astralIdentifierCodes);
  }
  var TokenType = function TokenType2(label, conf) {
    if (conf === void 0) conf = {};
    this.label = label;
    this.keyword = conf.keyword;
    this.beforeExpr = !!conf.beforeExpr;
    this.startsExpr = !!conf.startsExpr;
    this.isLoop = !!conf.isLoop;
    this.isAssign = !!conf.isAssign;
    this.prefix = !!conf.prefix;
    this.postfix = !!conf.postfix;
    this.binop = conf.binop || null;
    this.updateContext = null;
  };
  function binop(name, prec) {
    return new TokenType(name, { beforeExpr: true, binop: prec });
  }
  var beforeExpr = { beforeExpr: true };
  var startsExpr = { startsExpr: true };
  var keywords = {};
  function kw(name, options) {
    if (options === void 0) options = {};
    options.keyword = name;
    return keywords[name] = new TokenType(name, options);
  }
  var types$1 = {
    num: new TokenType("num", startsExpr),
    regexp: new TokenType("regexp", startsExpr),
    string: new TokenType("string", startsExpr),
    name: new TokenType("name", startsExpr),
    privateId: new TokenType("privateId", startsExpr),
    eof: new TokenType("eof"),
    // Punctuation token types.
    bracketL: new TokenType("[", { beforeExpr: true, startsExpr: true }),
    bracketR: new TokenType("]"),
    braceL: new TokenType("{", { beforeExpr: true, startsExpr: true }),
    braceR: new TokenType("}"),
    parenL: new TokenType("(", { beforeExpr: true, startsExpr: true }),
    parenR: new TokenType(")"),
    comma: new TokenType(",", beforeExpr),
    semi: new TokenType(";", beforeExpr),
    colon: new TokenType(":", beforeExpr),
    dot: new TokenType("."),
    question: new TokenType("?", beforeExpr),
    questionDot: new TokenType("?."),
    arrow: new TokenType("=>", beforeExpr),
    template: new TokenType("template"),
    invalidTemplate: new TokenType("invalidTemplate"),
    ellipsis: new TokenType("...", beforeExpr),
    backQuote: new TokenType("`", startsExpr),
    dollarBraceL: new TokenType("${", { beforeExpr: true, startsExpr: true }),
    // Operators. These carry several kinds of properties to help the
    // parser use them properly (the presence of these properties is
    // what categorizes them as operators).
    //
    // `binop`, when present, specifies that this operator is a binary
    // operator, and will refer to its precedence.
    //
    // `prefix` and `postfix` mark the operator as a prefix or postfix
    // unary operator.
    //
    // `isAssign` marks all of `=`, `+=`, `-=` etcetera, which act as
    // binary operators with a very low precedence, that should result
    // in AssignmentExpression nodes.
    eq: new TokenType("=", { beforeExpr: true, isAssign: true }),
    assign: new TokenType("_=", { beforeExpr: true, isAssign: true }),
    incDec: new TokenType("++/--", { prefix: true, postfix: true, startsExpr: true }),
    prefix: new TokenType("!/~", { beforeExpr: true, prefix: true, startsExpr: true }),
    logicalOR: binop("||", 1),
    logicalAND: binop("&&", 2),
    bitwiseOR: binop("|", 3),
    bitwiseXOR: binop("^", 4),
    bitwiseAND: binop("&", 5),
    equality: binop("==/!=/===/!==", 6),
    relational: binop("</>/<=/>=", 7),
    bitShift: binop("<</>>/>>>", 8),
    plusMin: new TokenType("+/-", { beforeExpr: true, binop: 9, prefix: true, startsExpr: true }),
    modulo: binop("%", 10),
    star: binop("*", 10),
    slash: binop("/", 10),
    starstar: new TokenType("**", { beforeExpr: true }),
    coalesce: binop("??", 1),
    // Keyword token types.
    _break: kw("break"),
    _case: kw("case", beforeExpr),
    _catch: kw("catch"),
    _continue: kw("continue"),
    _debugger: kw("debugger"),
    _default: kw("default", beforeExpr),
    _do: kw("do", { isLoop: true, beforeExpr: true }),
    _else: kw("else", beforeExpr),
    _finally: kw("finally"),
    _for: kw("for", { isLoop: true }),
    _function: kw("function", startsExpr),
    _if: kw("if"),
    _return: kw("return", beforeExpr),
    _switch: kw("switch"),
    _throw: kw("throw", beforeExpr),
    _try: kw("try"),
    _var: kw("var"),
    _const: kw("const"),
    _while: kw("while", { isLoop: true }),
    _with: kw("with"),
    _new: kw("new", { beforeExpr: true, startsExpr: true }),
    _this: kw("this", startsExpr),
    _super: kw("super", startsExpr),
    _class: kw("class", startsExpr),
    _extends: kw("extends", beforeExpr),
    _export: kw("export"),
    _import: kw("import", startsExpr),
    _null: kw("null", startsExpr),
    _true: kw("true", startsExpr),
    _false: kw("false", startsExpr),
    _in: kw("in", { beforeExpr: true, binop: 7 }),
    _instanceof: kw("instanceof", { beforeExpr: true, binop: 7 }),
    _typeof: kw("typeof", { beforeExpr: true, prefix: true, startsExpr: true }),
    _void: kw("void", { beforeExpr: true, prefix: true, startsExpr: true }),
    _delete: kw("delete", { beforeExpr: true, prefix: true, startsExpr: true })
  };
  var lineBreak = /\r\n?|\n|\u2028|\u2029/;
  var lineBreakG = new RegExp(lineBreak.source, "g");
  function isNewLine(code) {
    return code === 10 || code === 13 || code === 8232 || code === 8233;
  }
  function nextLineBreak(code, from, end) {
    if (end === void 0) end = code.length;
    for (var i = from; i < end; i++) {
      var next = code.charCodeAt(i);
      if (isNewLine(next)) {
        return i < end - 1 && next === 13 && code.charCodeAt(i + 1) === 10 ? i + 2 : i + 1;
      }
    }
    return -1;
  }
  var nonASCIIwhitespace = /[\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]/;
  var skipWhiteSpace = /(?:\s|\/\/.*|\/\*[^]*?\*\/)*/g;
  var ref = Object.prototype;
  var hasOwnProperty = ref.hasOwnProperty;
  var toString = ref.toString;
  var hasOwn = Object.hasOwn || function(obj, propName) {
    return hasOwnProperty.call(obj, propName);
  };
  var isArray = Array.isArray || function(obj) {
    return toString.call(obj) === "[object Array]";
  };
  var regexpCache = /* @__PURE__ */ Object.create(null);
  function wordsRegexp(words) {
    return regexpCache[words] || (regexpCache[words] = new RegExp("^(?:" + words.replace(/ /g, "|") + ")$"));
  }
  function codePointToString(code) {
    if (code <= 65535) {
      return String.fromCharCode(code);
    }
    code -= 65536;
    return String.fromCharCode((code >> 10) + 55296, (code & 1023) + 56320);
  }
  var loneSurrogate = /(?:[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF])/;
  var Position = function Position2(line, col) {
    this.line = line;
    this.column = col;
  };
  Position.prototype.offset = function offset(n) {
    return new Position(this.line, this.column + n);
  };
  var SourceLocation = function SourceLocation2(p, start, end) {
    this.start = start;
    this.end = end;
    if (p.sourceFile !== null) {
      this.source = p.sourceFile;
    }
  };
  function getLineInfo(input, offset2) {
    for (var line = 1, cur = 0; ; ) {
      var nextBreak = nextLineBreak(input, cur, offset2);
      if (nextBreak < 0) {
        return new Position(line, offset2 - cur);
      }
      ++line;
      cur = nextBreak;
    }
  }
  var defaultOptions = {
    // `ecmaVersion` indicates the ECMAScript version to parse. Must be
    // either 3, 5, 6 (or 2015), 7 (2016), 8 (2017), 9 (2018), 10
    // (2019), 11 (2020), 12 (2021), 13 (2022), 14 (2023), or `"latest"`
    // (the latest version the library supports). This influences
    // support for strict mode, the set of reserved words, and support
    // for new syntax features.
    ecmaVersion: null,
    // `sourceType` indicates the mode the code should be parsed in.
    // Can be either `"script"`, `"module"` or `"commonjs"`. This influences global
    // strict mode and parsing of `import` and `export` declarations.
    sourceType: "script",
    // When set to true, enable strict parsing mode even if `sourceType`
    // is `"script"`.
    strict: false,
    // `onInsertedSemicolon` can be a callback that will be called when
    // a semicolon is automatically inserted. It will be passed the
    // position of the inserted semicolon as an offset, and if
    // `locations` is enabled, it is given the location as a `{line,
    // column}` object as second argument.
    onInsertedSemicolon: null,
    // `onTrailingComma` is similar to `onInsertedSemicolon`, but for
    // trailing commas.
    onTrailingComma: null,
    // By default, reserved words are only enforced if ecmaVersion >= 5.
    // Set `allowReserved` to a boolean value to explicitly turn this on
    // an off. When this option has the value "never", reserved words
    // and keywords can also not be used as property names.
    allowReserved: null,
    // When enabled, a return at the top level is not considered an
    // error.
    allowReturnOutsideFunction: false,
    // When enabled, import/export statements are not constrained to
    // appearing at the top of the program, and an import.meta expression
    // in a script isn't considered an error.
    allowImportExportEverywhere: false,
    // By default, await identifiers are allowed to appear at the top-level scope only if ecmaVersion >= 2022.
    // When enabled, await identifiers are allowed to appear at the top-level scope,
    // but they are still not allowed in non-async functions.
    allowAwaitOutsideFunction: null,
    // When enabled, super identifiers are not constrained to
    // appearing in methods and do not raise an error when they appear elsewhere.
    allowSuperOutsideMethod: null,
    // When enabled, hashbang directive in the beginning of file is
    // allowed and treated as a line comment. Enabled by default when
    // `ecmaVersion` >= 2023.
    allowHashBang: false,
    // By default, the parser will verify that private properties are
    // only used in places where they are valid and have been declared.
    // Set this to false to turn such checks off.
    checkPrivateFields: true,
    // When `locations` is on, `loc` properties holding objects with
    // `start` and `end` properties in `{line, column}` form (with
    // line being 1-based and column 0-based) will be attached to the
    // nodes.
    locations: false,
    // Pass an optional `{line, column}` object to use for the start of
    // the parse. This is mostly useful when using `parseExpressionAt`
    // with `locations: true`, to prevent the parser from having to
    // determine the line position at the start position.
    startLocation: null,
    // A function can be passed as `onToken` option, which will
    // cause Acorn to call that function with object in the same
    // format as tokens returned from `tokenizer().getToken()`. Note
    // that you are not allowed to call the parser from the
    // callback—that will corrupt its internal state.
    onToken: null,
    // A function can be passed as `onComment` option, which will
    // cause Acorn to call that function with `(block, text, start,
    // end)` parameters whenever a comment is skipped. `block` is a
    // boolean indicating whether this is a block (`/* */`) comment,
    // `text` is the content of the comment, and `start` and `end` are
    // character offsets that denote the start and end of the comment.
    // When the `locations` option is on, two more parameters are
    // passed, the full `{line, column}` locations of the start and
    // end of the comments. Note that you are not allowed to call the
    // parser from the callback—that will corrupt its internal state.
    // When this option has an array as value, objects representing the
    // comments are pushed to it.
    onComment: null,
    // Nodes have their start and end characters offsets recorded in
    // `start` and `end` properties (directly on the node, rather than
    // the `loc` object, which holds line/column data. To also add a
    // [semi-standardized][range] `range` property holding a `[start,
    // end]` array with the same numbers, set the `ranges` option to
    // `true`.
    //
    // [range]: https://bugzilla.mozilla.org/show_bug.cgi?id=745678
    ranges: false,
    // It is possible to parse multiple files into a single AST by
    // passing the tree produced by parsing the first file as
    // `program` option in subsequent parses. This will add the
    // toplevel forms of the parsed file to the `Program` (top) node
    // of an existing parse tree.
    program: null,
    // When `locations` is on, you can pass this to record the source
    // file in every node's `loc` object.
    sourceFile: null,
    // This value, if given, is stored in every node, whether
    // `locations` is on or off.
    directSourceFile: null,
    // When enabled, parenthesized expressions are represented by
    // (non-standard) ParenthesizedExpression nodes
    preserveParens: false
  };
  var warnedAboutEcmaVersion = false;
  function getOptions(opts) {
    var options = {};
    for (var opt in defaultOptions) {
      options[opt] = opts && hasOwn(opts, opt) ? opts[opt] : defaultOptions[opt];
    }
    if (options.ecmaVersion === "latest") {
      options.ecmaVersion = 1e8;
    } else if (options.ecmaVersion == null) {
      if (!warnedAboutEcmaVersion && typeof console === "object" && console.warn) {
        warnedAboutEcmaVersion = true;
        console.warn("Since Acorn 8.0.0, options.ecmaVersion is required.\nDefaulting to 2020, but this will stop working in the future.");
      }
      options.ecmaVersion = 11;
    } else if (options.ecmaVersion >= 2015) {
      options.ecmaVersion -= 2009;
    }
    if (options.allowReserved == null) {
      options.allowReserved = options.ecmaVersion < 5;
    }
    if (!opts || opts.allowHashBang == null) {
      options.allowHashBang = options.ecmaVersion >= 14;
    }
    if (isArray(options.onToken)) {
      var tokens = options.onToken;
      options.onToken = function(token) {
        return tokens.push(token);
      };
    }
    if (isArray(options.onComment)) {
      options.onComment = pushComment(options, options.onComment);
    }
    if (options.sourceType === "commonjs" && options.allowAwaitOutsideFunction) {
      throw new Error("Cannot use allowAwaitOutsideFunction with sourceType: commonjs");
    }
    return options;
  }
  function pushComment(options, array) {
    return function(block, text, start, end, startLoc, endLoc) {
      var comment = {
        type: block ? "Block" : "Line",
        value: text,
        start,
        end
      };
      if (options.locations) {
        comment.loc = new SourceLocation(this, startLoc, endLoc);
      }
      if (options.ranges) {
        comment.range = [start, end];
      }
      array.push(comment);
    };
  }
  var SCOPE_TOP = 1;
  var SCOPE_FUNCTION = 2;
  var SCOPE_ASYNC = 4;
  var SCOPE_GENERATOR = 8;
  var SCOPE_ARROW = 16;
  var SCOPE_SIMPLE_CATCH = 32;
  var SCOPE_SUPER = 64;
  var SCOPE_DIRECT_SUPER = 128;
  var SCOPE_CLASS_STATIC_BLOCK = 256;
  var SCOPE_CLASS_FIELD_INIT = 512;
  var SCOPE_SWITCH = 1024;
  var SCOPE_VAR = SCOPE_TOP | SCOPE_FUNCTION | SCOPE_CLASS_STATIC_BLOCK;
  function functionFlags(async, generator) {
    return SCOPE_FUNCTION | (async ? SCOPE_ASYNC : 0) | (generator ? SCOPE_GENERATOR : 0);
  }
  var BIND_NONE = 0;
  var BIND_VAR = 1;
  var BIND_LEXICAL = 2;
  var BIND_FUNCTION = 3;
  var BIND_SIMPLE_CATCH = 4;
  var BIND_OUTSIDE = 5;
  var Parser = function Parser2(options, input, startPos) {
    this.options = options = getOptions(options);
    this.sourceFile = options.sourceFile;
    this.keywords = wordsRegexp(keywords$1[options.ecmaVersion >= 6 ? 6 : options.sourceType === "module" ? "5module" : 5]);
    var reserved = "";
    if (options.allowReserved !== true) {
      reserved = reservedWords[options.ecmaVersion >= 6 ? 6 : options.ecmaVersion === 5 ? 5 : 3];
      if (options.sourceType === "module") {
        reserved += " await";
      }
    }
    this.reservedWords = wordsRegexp(reserved);
    var reservedStrict = (reserved ? reserved + " " : "") + reservedWords.strict;
    this.reservedWordsStrict = wordsRegexp(reservedStrict);
    this.reservedWordsStrictBind = wordsRegexp(reservedStrict + " " + reservedWords.strictBind);
    this.input = String(input);
    this.containsEsc = false;
    this.pos = startPos || 0;
    this.curLine = 1;
    if (options.startLocation) {
      this.lineStart = this.pos - options.startLocation.column;
      this.curLine = options.startLocation.line;
    } else if (startPos) {
      this.lineStart = this.input.lastIndexOf("\n", startPos - 1) + 1;
      if (this.options.locations) {
        this.curLine = this.input.slice(0, this.lineStart).split(lineBreak).length;
      }
    } else {
      this.lineStart = 0;
    }
    this.type = types$1.eof;
    this.value = null;
    this.start = this.end = this.pos;
    this.startLoc = this.endLoc = this.curPosition();
    this.lastTokEndLoc = this.lastTokStartLoc = null;
    this.lastTokStart = this.lastTokEnd = this.pos;
    this.context = this.initialContext();
    this.exprAllowed = true;
    this.inModule = options.sourceType === "module";
    this.strict = this.inModule || options.strict === true || this.strictDirective(this.pos);
    this.potentialArrowAt = -1;
    this.potentialArrowInForAwait = false;
    this.yieldPos = this.awaitPos = this.awaitIdentPos = 0;
    this.labels = [];
    this.undefinedExports = /* @__PURE__ */ Object.create(null);
    if (this.pos === 0 && options.allowHashBang && this.input.slice(0, 2) === "#!") {
      this.skipLineComment(2);
    }
    this.scopeStack = [];
    this.enterScope(
      this.options.sourceType === "commonjs" ? SCOPE_FUNCTION : SCOPE_TOP
    );
    this.regexpState = null;
    this.privateNameStack = [];
  };
  var prototypeAccessors = { inFunction: { configurable: true }, inGenerator: { configurable: true }, inAsync: { configurable: true }, canAwait: { configurable: true }, allowReturn: { configurable: true }, allowSuper: { configurable: true }, allowDirectSuper: { configurable: true }, treatFunctionsAsVar: { configurable: true }, allowNewDotTarget: { configurable: true }, allowUsing: { configurable: true }, inClassStaticBlock: { configurable: true } };
  Parser.prototype.parse = function parse() {
    var this$1$1 = this;
    var node = this.options.program || this.startNode();
    this.nextToken();
    return this.catchStackOverflow(function() {
      return this$1$1.parseTopLevel(node);
    });
  };
  prototypeAccessors.inFunction.get = function() {
    return (this.currentVarScope().flags & SCOPE_FUNCTION) > 0;
  };
  prototypeAccessors.inGenerator.get = function() {
    return (this.currentVarScope().flags & SCOPE_GENERATOR) > 0;
  };
  prototypeAccessors.inAsync.get = function() {
    return (this.currentVarScope().flags & SCOPE_ASYNC) > 0;
  };
  prototypeAccessors.canAwait.get = function() {
    for (var i = this.scopeStack.length - 1; i >= 0; i--) {
      var ref2 = this.scopeStack[i];
      var flags = ref2.flags;
      if (flags & (SCOPE_CLASS_STATIC_BLOCK | SCOPE_CLASS_FIELD_INIT)) {
        return false;
      }
      if (flags & SCOPE_FUNCTION) {
        return (flags & SCOPE_ASYNC) > 0;
      }
    }
    return this.inModule && this.options.ecmaVersion >= 13 || this.options.allowAwaitOutsideFunction;
  };
  prototypeAccessors.allowReturn.get = function() {
    if (this.inFunction) {
      return true;
    }
    if (this.options.allowReturnOutsideFunction && this.currentVarScope().flags & SCOPE_TOP) {
      return true;
    }
    return false;
  };
  prototypeAccessors.allowSuper.get = function() {
    var ref2 = this.currentThisScope();
    var flags = ref2.flags;
    return (flags & SCOPE_SUPER) > 0 || this.options.allowSuperOutsideMethod;
  };
  prototypeAccessors.allowDirectSuper.get = function() {
    return (this.currentThisScope().flags & SCOPE_DIRECT_SUPER) > 0;
  };
  prototypeAccessors.treatFunctionsAsVar.get = function() {
    return this.treatFunctionsAsVarInScope(this.currentScope());
  };
  prototypeAccessors.allowNewDotTarget.get = function() {
    for (var i = this.scopeStack.length - 1; i >= 0; i--) {
      var ref2 = this.scopeStack[i];
      var flags = ref2.flags;
      if (flags & (SCOPE_CLASS_STATIC_BLOCK | SCOPE_CLASS_FIELD_INIT) || flags & SCOPE_FUNCTION && !(flags & SCOPE_ARROW)) {
        return true;
      }
    }
    return false;
  };
  prototypeAccessors.allowUsing.get = function() {
    var ref2 = this.currentScope();
    var flags = ref2.flags;
    if (flags & SCOPE_SWITCH) {
      return false;
    }
    if (!this.inModule && flags & SCOPE_TOP) {
      return false;
    }
    return true;
  };
  prototypeAccessors.inClassStaticBlock.get = function() {
    return (this.currentVarScope().flags & SCOPE_CLASS_STATIC_BLOCK) > 0;
  };
  Parser.extend = function extend() {
    var plugins = [], len = arguments.length;
    while (len--) plugins[len] = arguments[len];
    var cls = this;
    for (var i = 0; i < plugins.length; i++) {
      cls = plugins[i](cls);
    }
    return cls;
  };
  Parser.parse = function parse2(input, options) {
    return new this(options, input).parse();
  };
  Parser.parseExpressionAt = function parseExpressionAt(input, pos, options) {
    var parser = new this(options, input, pos);
    parser.nextToken();
    return parser.parseExpression();
  };
  Parser.tokenizer = function tokenizer(input, options) {
    return new this(options, input);
  };
  Object.defineProperties(Parser.prototype, prototypeAccessors);
  var pp$9 = Parser.prototype;
  var literal = /^(?:'((?:\\[^]|[^'\\])*?)'|"((?:\\[^]|[^"\\])*?)")/;
  pp$9.strictDirective = function(start) {
    if (this.options.ecmaVersion < 5) {
      return false;
    }
    for (; ; ) {
      skipWhiteSpace.lastIndex = start;
      start += skipWhiteSpace.exec(this.input)[0].length;
      var match = literal.exec(this.input.slice(start));
      if (!match) {
        return false;
      }
      if ((match[1] || match[2]) === "use strict") {
        skipWhiteSpace.lastIndex = start + match[0].length;
        var spaceAfter = skipWhiteSpace.exec(this.input), end = spaceAfter.index + spaceAfter[0].length;
        var next = this.input.charAt(end);
        return next === ";" || next === "}" || lineBreak.test(spaceAfter[0]) && !(/[(`.[+\-/*%<>=,?^&]/.test(next) || next === "!" && this.input.charAt(end + 1) === "=");
      }
      start += match[0].length;
      skipWhiteSpace.lastIndex = start;
      start += skipWhiteSpace.exec(this.input)[0].length;
      if (this.input[start] === ";") {
        start++;
      }
    }
  };
  pp$9.eat = function(type) {
    if (this.type === type) {
      this.next();
      return true;
    } else {
      return false;
    }
  };
  pp$9.isContextual = function(name) {
    return this.type === types$1.name && this.value === name && !this.containsEsc;
  };
  pp$9.eatContextual = function(name) {
    if (!this.isContextual(name)) {
      return false;
    }
    this.next();
    return true;
  };
  pp$9.catchStackOverflow = function(f) {
    try {
      return f();
    } catch (e) {
      if (e instanceof Error && (/\bstack\b.*\b(exceeded|overflow)\b/i.test(e.message) || /\btoo much recursion\b/i.test(e.message))) {
        this.raise(this.start, "Not enough stack space to parse input");
      } else {
        throw e;
      }
    }
  };
  pp$9.expectContextual = function(name) {
    if (!this.eatContextual(name)) {
      this.unexpected();
    }
  };
  pp$9.canInsertSemicolon = function() {
    return this.type === types$1.eof || this.type === types$1.braceR || lineBreak.test(this.input.slice(this.lastTokEnd, this.start));
  };
  pp$9.insertSemicolon = function() {
    if (this.canInsertSemicolon()) {
      if (this.options.onInsertedSemicolon) {
        this.options.onInsertedSemicolon(this.lastTokEnd, this.lastTokEndLoc);
      }
      return true;
    }
  };
  pp$9.semicolon = function() {
    if (!this.eat(types$1.semi) && !this.insertSemicolon()) {
      this.unexpected();
    }
  };
  pp$9.afterTrailingComma = function(tokType, notNext) {
    if (this.type === tokType) {
      if (this.options.onTrailingComma) {
        this.options.onTrailingComma(this.lastTokStart, this.lastTokStartLoc);
      }
      if (!notNext) {
        this.next();
      }
      return true;
    }
  };
  pp$9.expect = function(type) {
    this.eat(type) || this.unexpected();
  };
  pp$9.unexpected = function(pos) {
    this.raise(pos != null ? pos : this.start, "Unexpected token");
  };
  var DestructuringErrors = function DestructuringErrors2() {
    this.shorthandAssign = this.trailingComma = this.parenthesizedAssign = this.parenthesizedBind = this.doubleProto = -1;
  };
  pp$9.checkPatternErrors = function(refDestructuringErrors, isAssign) {
    if (!refDestructuringErrors) {
      return;
    }
    if (refDestructuringErrors.trailingComma > -1) {
      this.raiseRecoverable(refDestructuringErrors.trailingComma, "Comma is not permitted after the rest element");
    }
    var parens = isAssign ? refDestructuringErrors.parenthesizedAssign : refDestructuringErrors.parenthesizedBind;
    if (parens > -1) {
      this.raiseRecoverable(parens, isAssign ? "Assigning to rvalue" : "Parenthesized pattern");
    }
  };
  pp$9.checkExpressionErrors = function(refDestructuringErrors, andThrow) {
    if (!refDestructuringErrors) {
      return false;
    }
    var shorthandAssign = refDestructuringErrors.shorthandAssign;
    var doubleProto = refDestructuringErrors.doubleProto;
    if (!andThrow) {
      return shorthandAssign >= 0 || doubleProto >= 0;
    }
    if (shorthandAssign >= 0) {
      this.raise(shorthandAssign, "Shorthand property assignments are valid only in destructuring patterns");
    }
    if (doubleProto >= 0) {
      this.raiseRecoverable(doubleProto, "Redefinition of __proto__ property");
    }
  };
  pp$9.checkYieldAwaitInDefaultParams = function() {
    if (this.yieldPos && (!this.awaitPos || this.yieldPos < this.awaitPos)) {
      this.raise(this.yieldPos, "Yield expression cannot be a default value");
    }
    if (this.awaitPos) {
      this.raise(this.awaitPos, "Await expression cannot be a default value");
    }
  };
  pp$9.isSimpleAssignTarget = function(expr) {
    if (expr.type === "ParenthesizedExpression") {
      return this.isSimpleAssignTarget(expr.expression);
    }
    return expr.type === "Identifier" || expr.type === "MemberExpression";
  };
  var pp$8 = Parser.prototype;
  pp$8.parseTopLevel = function(node) {
    var exports$1 = /* @__PURE__ */ Object.create(null);
    if (!node.body) {
      node.body = [];
    }
    while (this.type !== types$1.eof) {
      var stmt = this.parseStatement(null, true, exports$1);
      node.body.push(stmt);
    }
    if (this.inModule) {
      for (var i = 0, list = Object.keys(this.undefinedExports); i < list.length; i += 1) {
        var name = list[i];
        this.raiseRecoverable(this.undefinedExports[name].start, "Export '" + name + "' is not defined");
      }
    }
    this.adaptDirectivePrologue(node.body);
    this.next();
    node.sourceType = this.options.sourceType === "commonjs" ? "script" : this.options.sourceType;
    return this.finishNode(node, "Program");
  };
  var loopLabel = { kind: "loop" };
  var switchLabel = { kind: "switch" };
  pp$8.isLet = function(context) {
    if (this.options.ecmaVersion < 6 || !this.isContextual("let")) {
      return false;
    }
    skipWhiteSpace.lastIndex = this.pos;
    var skip = skipWhiteSpace.exec(this.input);
    var next = this.pos + skip[0].length, nextCh = this.fullCharCodeAt(next);
    if (nextCh === 91 || nextCh === 92) {
      return true;
    }
    if (context) {
      return false;
    }
    if (nextCh === 123) {
      return true;
    }
    if (isIdentifierStart(nextCh)) {
      var start = next;
      do {
        next += nextCh <= 65535 ? 1 : 2;
      } while (isIdentifierChar(nextCh = this.fullCharCodeAt(next)));
      if (nextCh === 92) {
        return true;
      }
      var ident = this.input.slice(start, next);
      if (!keywordRelationalOperator.test(ident)) {
        return true;
      }
    }
    return false;
  };
  pp$8.isAsyncFunction = function() {
    if (this.options.ecmaVersion < 8 || !this.isContextual("async")) {
      return false;
    }
    skipWhiteSpace.lastIndex = this.pos;
    var skip = skipWhiteSpace.exec(this.input);
    var next = this.pos + skip[0].length, after;
    return !lineBreak.test(this.input.slice(this.pos, next)) && this.input.slice(next, next + 8) === "function" && (next + 8 === this.input.length || !(isIdentifierChar(after = this.fullCharCodeAt(next + 8)) || after === 92));
  };
  pp$8.isUsingKeyword = function(isAwaitUsing, isFor) {
    if (this.options.ecmaVersion < 17 || !this.isContextual(isAwaitUsing ? "await" : "using")) {
      return false;
    }
    skipWhiteSpace.lastIndex = this.pos;
    var skip = skipWhiteSpace.exec(this.input);
    var next = this.pos + skip[0].length;
    if (lineBreak.test(this.input.slice(this.pos, next))) {
      return false;
    }
    if (isAwaitUsing) {
      var usingEndPos = next + 5, after;
      if (this.input.slice(next, usingEndPos) !== "using" || usingEndPos === this.input.length || isIdentifierChar(after = this.fullCharCodeAt(usingEndPos)) || after === 92) {
        return false;
      }
      skipWhiteSpace.lastIndex = usingEndPos;
      var skipAfterUsing = skipWhiteSpace.exec(this.input);
      next = usingEndPos + skipAfterUsing[0].length;
      if (skipAfterUsing && lineBreak.test(this.input.slice(usingEndPos, next))) {
        return false;
      }
    }
    var ch = this.fullCharCodeAt(next);
    if (!isIdentifierStart(ch) && ch !== 92) {
      return false;
    }
    var idStart = next;
    do {
      next += ch <= 65535 ? 1 : 2;
    } while (isIdentifierChar(ch = this.fullCharCodeAt(next)));
    if (ch === 92) {
      return true;
    }
    var id = this.input.slice(idStart, next);
    if (keywordRelationalOperator.test(id)) {
      return false;
    }
    if (isFor && !isAwaitUsing && id === "of") {
      skipWhiteSpace.lastIndex = next;
      var skipAfterOf = skipWhiteSpace.exec(this.input);
      next = next + skipAfterOf[0].length;
      if (this.input.charCodeAt(next) !== 61 || // Check for ==, === and => operators
      (ch = this.input.charCodeAt(next + 1)) === 61 || ch === 62) {
        return false;
      }
    }
    return true;
  };
  pp$8.isAwaitUsing = function(isFor) {
    return this.isUsingKeyword(true, isFor);
  };
  pp$8.isUsing = function(isFor) {
    return this.isUsingKeyword(false, isFor);
  };
  pp$8.parseStatement = function(context, topLevel, exports$1) {
    var starttype = this.type, node = this.startNode(), kind;
    if (this.isLet(context)) {
      starttype = types$1._var;
      kind = "let";
    }
    switch (starttype) {
      case types$1._break:
      case types$1._continue:
        return this.parseBreakContinueStatement(node, starttype.keyword);
      case types$1._debugger:
        return this.parseDebuggerStatement(node);
      case types$1._do:
        return this.parseDoStatement(node);
      case types$1._for:
        return this.parseForStatement(node);
      case types$1._function:
        if (context && (this.strict || context !== "if" && context !== "label") && this.options.ecmaVersion >= 6) {
          this.unexpected();
        }
        return this.parseFunctionStatement(node, false, !context);
      case types$1._class:
        if (context) {
          this.unexpected();
        }
        return this.parseClass(node, true);
      case types$1._if:
        return this.parseIfStatement(node);
      case types$1._return:
        return this.parseReturnStatement(node);
      case types$1._switch:
        return this.parseSwitchStatement(node);
      case types$1._throw:
        return this.parseThrowStatement(node);
      case types$1._try:
        return this.parseTryStatement(node);
      case types$1._const:
      case types$1._var:
        kind = kind || this.value;
        if (context && kind !== "var") {
          this.unexpected();
        }
        return this.parseVarStatement(node, kind);
      case types$1._while:
        return this.parseWhileStatement(node);
      case types$1._with:
        return this.parseWithStatement(node);
      case types$1.braceL:
        return this.parseBlock(true, node);
      case types$1.semi:
        return this.parseEmptyStatement(node);
      case types$1._export:
      case types$1._import:
        if (this.options.ecmaVersion > 10 && starttype === types$1._import) {
          skipWhiteSpace.lastIndex = this.pos;
          var skip = skipWhiteSpace.exec(this.input);
          var next = this.pos + skip[0].length, nextCh = this.input.charCodeAt(next);
          if (nextCh === 40 || nextCh === 46) {
            return this.parseExpressionStatement(node, this.parseExpression());
          }
        }
        if (!this.options.allowImportExportEverywhere) {
          if (!topLevel) {
            this.raise(this.start, "'import' and 'export' may only appear at the top level");
          }
          if (!this.inModule) {
            this.raise(this.start, "'import' and 'export' may appear only with 'sourceType: module'");
          }
        }
        return starttype === types$1._import ? this.parseImport(node) : this.parseExport(node, exports$1);
      default:
        if (this.isAsyncFunction()) {
          if (context) {
            this.unexpected();
          }
          this.next();
          return this.parseFunctionStatement(node, true, !context);
        }
        var usingKind = this.isAwaitUsing(false) ? "await using" : this.isUsing(false) ? "using" : null;
        if (usingKind) {
          if (!this.allowUsing) {
            this.raise(this.start, "Using declaration cannot appear in the top level when source type is `script` or in the bare case statement");
          }
          if (context) {
            this.raise(this.start, "Using declaration is not allowed in single-statement positions");
          }
          if (usingKind === "await using") {
            if (!this.canAwait) {
              this.raise(this.start, "Await using cannot appear outside of async function");
            }
            this.next();
          }
          this.next();
          this.parseVar(node, false, usingKind);
          this.semicolon();
          return this.finishNode(node, "VariableDeclaration");
        }
        var maybeName = this.value, expr = this.parseExpression();
        if (starttype === types$1.name && expr.type === "Identifier" && this.eat(types$1.colon)) {
          return this.parseLabeledStatement(node, maybeName, expr, context);
        } else {
          return this.parseExpressionStatement(node, expr);
        }
    }
  };
  pp$8.parseBreakContinueStatement = function(node, keyword) {
    var isBreak = keyword === "break";
    this.next();
    if (this.eat(types$1.semi) || this.insertSemicolon()) {
      node.label = null;
    } else if (this.type !== types$1.name) {
      this.unexpected();
    } else {
      node.label = this.parseIdent();
      this.semicolon();
    }
    var i = 0;
    for (; i < this.labels.length; ++i) {
      var lab = this.labels[i];
      if (node.label == null || lab.name === node.label.name) {
        if (lab.kind != null && (isBreak || lab.kind === "loop")) {
          break;
        }
        if (node.label && isBreak) {
          break;
        }
      }
    }
    if (i === this.labels.length) {
      this.raise(node.start, "Unsyntactic " + keyword);
    }
    return this.finishNode(node, isBreak ? "BreakStatement" : "ContinueStatement");
  };
  pp$8.parseDebuggerStatement = function(node) {
    this.next();
    this.semicolon();
    return this.finishNode(node, "DebuggerStatement");
  };
  pp$8.parseDoStatement = function(node) {
    this.next();
    this.labels.push(loopLabel);
    node.body = this.parseStatement("do");
    this.labels.pop();
    this.expect(types$1._while);
    node.test = this.parseParenExpression();
    if (this.options.ecmaVersion >= 6) {
      this.eat(types$1.semi);
    } else {
      this.semicolon();
    }
    return this.finishNode(node, "DoWhileStatement");
  };
  pp$8.parseForStatement = function(node) {
    this.next();
    var awaitAt = this.options.ecmaVersion >= 9 && this.canAwait && this.eatContextual("await") ? this.lastTokStart : -1;
    this.labels.push(loopLabel);
    this.enterScope(0);
    this.expect(types$1.parenL);
    if (this.type === types$1.semi) {
      if (awaitAt > -1) {
        this.unexpected(awaitAt);
      }
      return this.parseFor(node, null);
    }
    var isLet = this.isLet();
    if (this.type === types$1._var || this.type === types$1._const || isLet) {
      var init$1 = this.startNode(), kind = isLet ? "let" : this.value;
      this.next();
      this.parseVar(init$1, true, kind);
      this.finishNode(init$1, "VariableDeclaration");
      return this.parseForAfterInit(node, init$1, awaitAt);
    }
    var startsWithLet = this.isContextual("let"), isForOf = false;
    var usingKind = this.isUsing(true) ? "using" : this.isAwaitUsing(true) ? "await using" : null;
    if (usingKind) {
      var init$2 = this.startNode();
      this.next();
      if (usingKind === "await using") {
        if (!this.canAwait) {
          this.raise(this.start, "Await using cannot appear outside of async function");
        }
        this.next();
      }
      this.parseVar(init$2, true, usingKind);
      this.finishNode(init$2, "VariableDeclaration");
      return this.parseForAfterInit(node, init$2, awaitAt);
    }
    var containsEsc = this.containsEsc;
    var refDestructuringErrors = new DestructuringErrors();
    var initPos = this.start;
    var init = awaitAt > -1 ? this.parseExprSubscripts(refDestructuringErrors, "await") : this.parseExpression(true, refDestructuringErrors);
    if (this.type === types$1._in || (isForOf = this.options.ecmaVersion >= 6 && this.isContextual("of"))) {
      if (awaitAt > -1) {
        if (this.type === types$1._in) {
          this.unexpected(awaitAt);
        }
        node.await = true;
      } else if (isForOf && this.options.ecmaVersion >= 8) {
        if (init.start === initPos && !containsEsc && init.type === "Identifier" && init.name === "async") {
          this.unexpected();
        } else if (this.options.ecmaVersion >= 9) {
          node.await = false;
        }
      }
      if (startsWithLet && isForOf) {
        this.raise(init.start, "The left-hand side of a for-of loop may not start with 'let'.");
      }
      this.toAssignable(init, false, refDestructuringErrors);
      this.checkLValPattern(init);
      return this.parseForIn(node, init);
    } else {
      this.checkExpressionErrors(refDestructuringErrors, true);
    }
    if (awaitAt > -1) {
      this.unexpected(awaitAt);
    }
    return this.parseFor(node, init);
  };
  pp$8.parseForAfterInit = function(node, init, awaitAt) {
    if ((this.type === types$1._in || this.options.ecmaVersion >= 6 && this.isContextual("of")) && init.declarations.length === 1) {
      if (this.type === types$1._in) {
        if ((init.kind === "using" || init.kind === "await using") && !init.declarations[0].init) {
          this.raise(this.start, "Using declaration is not allowed in for-in loops");
        }
        if (this.options.ecmaVersion >= 9 && awaitAt > -1) {
          this.unexpected(awaitAt);
        }
      } else if (this.options.ecmaVersion >= 9) {
        node.await = awaitAt > -1;
      }
      return this.parseForIn(node, init);
    }
    if (awaitAt > -1) {
      this.unexpected(awaitAt);
    }
    return this.parseFor(node, init);
  };
  pp$8.parseFunctionStatement = function(node, isAsync, declarationPosition) {
    this.next();
    return this.parseFunction(node, FUNC_STATEMENT | (declarationPosition ? 0 : FUNC_HANGING_STATEMENT), false, isAsync);
  };
  pp$8.parseIfStatement = function(node) {
    this.next();
    node.test = this.parseParenExpression();
    node.consequent = this.parseStatement("if");
    node.alternate = this.eat(types$1._else) ? this.parseStatement("if") : null;
    return this.finishNode(node, "IfStatement");
  };
  pp$8.parseReturnStatement = function(node) {
    if (!this.allowReturn) {
      this.raise(this.start, "'return' outside of function");
    }
    this.next();
    if (this.eat(types$1.semi) || this.insertSemicolon()) {
      node.argument = null;
    } else {
      node.argument = this.parseExpression();
      this.semicolon();
    }
    return this.finishNode(node, "ReturnStatement");
  };
  pp$8.parseSwitchStatement = function(node) {
    this.next();
    node.discriminant = this.parseParenExpression();
    node.cases = [];
    this.expect(types$1.braceL);
    this.labels.push(switchLabel);
    this.enterScope(SCOPE_SWITCH);
    var cur;
    for (var sawDefault = false; this.type !== types$1.braceR; ) {
      if (this.type === types$1._case || this.type === types$1._default) {
        var isCase = this.type === types$1._case;
        if (cur) {
          this.finishNode(cur, "SwitchCase");
        }
        node.cases.push(cur = this.startNode());
        cur.consequent = [];
        this.next();
        if (isCase) {
          cur.test = this.parseExpression();
        } else {
          if (sawDefault) {
            this.raiseRecoverable(this.lastTokStart, "Multiple default clauses");
          }
          sawDefault = true;
          cur.test = null;
        }
        this.expect(types$1.colon);
      } else {
        if (!cur) {
          this.unexpected();
        }
        cur.consequent.push(this.parseStatement(null));
      }
    }
    this.exitScope();
    if (cur) {
      this.finishNode(cur, "SwitchCase");
    }
    this.next();
    this.labels.pop();
    return this.finishNode(node, "SwitchStatement");
  };
  pp$8.parseThrowStatement = function(node) {
    this.next();
    if (lineBreak.test(this.input.slice(this.lastTokEnd, this.start))) {
      this.raise(this.lastTokEnd, "Illegal newline after throw");
    }
    node.argument = this.parseExpression();
    this.semicolon();
    return this.finishNode(node, "ThrowStatement");
  };
  var empty$1 = [];
  pp$8.parseCatchClauseParam = function() {
    var param = this.parseBindingAtom();
    var simple = param.type === "Identifier";
    this.enterScope(simple ? SCOPE_SIMPLE_CATCH : 0);
    this.checkLValPattern(param, simple ? BIND_SIMPLE_CATCH : BIND_LEXICAL);
    this.expect(types$1.parenR);
    return param;
  };
  pp$8.parseTryStatement = function(node) {
    this.next();
    node.block = this.parseBlock();
    node.handler = null;
    if (this.type === types$1._catch) {
      var clause = this.startNode();
      this.next();
      if (this.eat(types$1.parenL)) {
        clause.param = this.parseCatchClauseParam();
      } else {
        if (this.options.ecmaVersion < 10) {
          this.unexpected();
        }
        clause.param = null;
        this.enterScope(0);
      }
      clause.body = this.parseBlock(false);
      this.exitScope();
      node.handler = this.finishNode(clause, "CatchClause");
    }
    node.finalizer = this.eat(types$1._finally) ? this.parseBlock() : null;
    if (!node.handler && !node.finalizer) {
      this.raise(node.start, "Missing catch or finally clause");
    }
    return this.finishNode(node, "TryStatement");
  };
  pp$8.parseVarStatement = function(node, kind, allowMissingInitializer) {
    this.next();
    this.parseVar(node, false, kind, allowMissingInitializer);
    this.semicolon();
    return this.finishNode(node, "VariableDeclaration");
  };
  pp$8.parseWhileStatement = function(node) {
    this.next();
    node.test = this.parseParenExpression();
    this.labels.push(loopLabel);
    node.body = this.parseStatement("while");
    this.labels.pop();
    return this.finishNode(node, "WhileStatement");
  };
  pp$8.parseWithStatement = function(node) {
    if (this.strict) {
      this.raise(this.start, "'with' in strict mode");
    }
    this.next();
    node.object = this.parseParenExpression();
    node.body = this.parseStatement("with");
    return this.finishNode(node, "WithStatement");
  };
  pp$8.parseEmptyStatement = function(node) {
    this.next();
    return this.finishNode(node, "EmptyStatement");
  };
  pp$8.parseLabeledStatement = function(node, maybeName, expr, context) {
    for (var i$1 = 0, list = this.labels; i$1 < list.length; i$1 += 1) {
      var label = list[i$1];
      if (label.name === maybeName) {
        this.raise(expr.start, "Label '" + maybeName + "' is already declared");
      }
    }
    var kind = this.type.isLoop ? "loop" : this.type === types$1._switch ? "switch" : null;
    for (var i = this.labels.length - 1; i >= 0; i--) {
      var label$1 = this.labels[i];
      if (label$1.statementStart === node.start) {
        label$1.statementStart = this.start;
        label$1.kind = kind;
      } else {
        break;
      }
    }
    this.labels.push({ name: maybeName, kind, statementStart: this.start });
    node.body = this.parseStatement(context ? context.indexOf("label") === -1 ? context + "label" : context : "label");
    this.labels.pop();
    node.label = expr;
    return this.finishNode(node, "LabeledStatement");
  };
  pp$8.parseExpressionStatement = function(node, expr) {
    node.expression = expr;
    this.semicolon();
    return this.finishNode(node, "ExpressionStatement");
  };
  pp$8.parseBlock = function(createNewLexicalScope, node, exitStrict) {
    if (createNewLexicalScope === void 0) createNewLexicalScope = true;
    if (node === void 0) node = this.startNode();
    node.body = [];
    this.expect(types$1.braceL);
    if (createNewLexicalScope) {
      this.enterScope(0);
    }
    while (this.type !== types$1.braceR) {
      var stmt = this.parseStatement(null);
      node.body.push(stmt);
    }
    if (exitStrict) {
      this.strict = false;
    }
    this.next();
    if (createNewLexicalScope) {
      this.exitScope();
    }
    return this.finishNode(node, "BlockStatement");
  };
  pp$8.parseFor = function(node, init) {
    node.init = init;
    this.expect(types$1.semi);
    node.test = this.type === types$1.semi ? null : this.parseExpression();
    this.expect(types$1.semi);
    node.update = this.type === types$1.parenR ? null : this.parseExpression();
    this.expect(types$1.parenR);
    node.body = this.parseStatement("for");
    this.exitScope();
    this.labels.pop();
    return this.finishNode(node, "ForStatement");
  };
  pp$8.parseForIn = function(node, init) {
    var isForIn = this.type === types$1._in;
    this.next();
    if (init.type === "VariableDeclaration" && init.declarations[0].init != null && (!isForIn || this.options.ecmaVersion < 8 || this.strict || init.kind !== "var" || init.declarations[0].id.type !== "Identifier")) {
      this.raise(
        init.start,
        (isForIn ? "for-in" : "for-of") + " loop variable declaration may not have an initializer"
      );
    }
    node.left = init;
    node.right = isForIn ? this.parseExpression() : this.parseMaybeAssign();
    this.expect(types$1.parenR);
    node.body = this.parseStatement("for");
    this.exitScope();
    this.labels.pop();
    return this.finishNode(node, isForIn ? "ForInStatement" : "ForOfStatement");
  };
  pp$8.parseVar = function(node, isFor, kind, allowMissingInitializer) {
    node.declarations = [];
    node.kind = kind;
    for (; ; ) {
      var decl = this.startNode();
      this.parseVarId(decl, kind);
      if (this.eat(types$1.eq)) {
        decl.init = this.parseMaybeAssign(isFor);
      } else if (!allowMissingInitializer && kind === "const" && !(this.type === types$1._in || this.options.ecmaVersion >= 6 && this.isContextual("of"))) {
        this.unexpected();
      } else if (!allowMissingInitializer && (kind === "using" || kind === "await using") && this.options.ecmaVersion >= 17 && this.type !== types$1._in && !this.isContextual("of")) {
        this.raise(this.lastTokEnd, "Missing initializer in " + kind + " declaration");
      } else if (!allowMissingInitializer && decl.id.type !== "Identifier" && !(isFor && (this.type === types$1._in || this.isContextual("of")))) {
        this.raise(this.lastTokEnd, "Complex binding patterns require an initialization value");
      } else {
        decl.init = null;
      }
      node.declarations.push(this.finishNode(decl, "VariableDeclarator"));
      if (!this.eat(types$1.comma)) {
        break;
      }
    }
    return node;
  };
  pp$8.parseVarId = function(decl, kind) {
    decl.id = kind === "using" || kind === "await using" ? this.parseIdent() : this.parseBindingAtom();
    this.checkLValPattern(decl.id, kind === "var" ? BIND_VAR : BIND_LEXICAL, false);
  };
  var FUNC_STATEMENT = 1;
  var FUNC_HANGING_STATEMENT = 2;
  var FUNC_NULLABLE_ID = 4;
  pp$8.parseFunction = function(node, statement, allowExpressionBody, isAsync, forInit) {
    this.initFunction(node);
    if (this.options.ecmaVersion >= 9 || this.options.ecmaVersion >= 6 && !isAsync) {
      if (this.type === types$1.star && statement & FUNC_HANGING_STATEMENT) {
        this.unexpected();
      }
      node.generator = this.eat(types$1.star);
    }
    if (this.options.ecmaVersion >= 8) {
      node.async = !!isAsync;
    }
    if (statement & FUNC_STATEMENT) {
      node.id = statement & FUNC_NULLABLE_ID && this.type !== types$1.name ? null : this.parseIdent();
      if (node.id && !(statement & FUNC_HANGING_STATEMENT)) {
        this.checkLValSimple(node.id, this.strict || node.generator || node.async ? this.treatFunctionsAsVar ? BIND_VAR : BIND_LEXICAL : BIND_FUNCTION);
      }
    }
    var oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, oldAwaitIdentPos = this.awaitIdentPos;
    this.yieldPos = 0;
    this.awaitPos = 0;
    this.awaitIdentPos = 0;
    this.enterScope(functionFlags(node.async, node.generator));
    if (!(statement & FUNC_STATEMENT)) {
      node.id = this.type === types$1.name ? this.parseIdent() : null;
    }
    this.parseFunctionParams(node);
    this.parseFunctionBody(node, allowExpressionBody, false, forInit);
    this.yieldPos = oldYieldPos;
    this.awaitPos = oldAwaitPos;
    this.awaitIdentPos = oldAwaitIdentPos;
    return this.finishNode(node, statement & FUNC_STATEMENT ? "FunctionDeclaration" : "FunctionExpression");
  };
  pp$8.parseFunctionParams = function(node) {
    this.expect(types$1.parenL);
    node.params = this.parseBindingList(types$1.parenR, false, this.options.ecmaVersion >= 8);
    this.checkYieldAwaitInDefaultParams();
  };
  pp$8.parseClass = function(node, isStatement) {
    this.next();
    var oldStrict = this.strict;
    this.strict = true;
    this.parseClassId(node, isStatement);
    this.parseClassSuper(node);
    var privateNameMap = this.enterClassBody();
    var classBody = this.startNode();
    var hadConstructor = false;
    classBody.body = [];
    this.expect(types$1.braceL);
    while (this.type !== types$1.braceR) {
      var element = this.parseClassElement(node.superClass !== null);
      if (element) {
        classBody.body.push(element);
        if (element.type === "MethodDefinition" && element.kind === "constructor") {
          if (hadConstructor) {
            this.raiseRecoverable(element.start, "Duplicate constructor in the same class");
          }
          hadConstructor = true;
        } else if (element.key && element.key.type === "PrivateIdentifier" && isPrivateNameConflicted(privateNameMap, element)) {
          this.raiseRecoverable(element.key.start, "Identifier '#" + element.key.name + "' has already been declared");
        }
      }
    }
    this.strict = oldStrict;
    this.next();
    node.body = this.finishNode(classBody, "ClassBody");
    this.exitClassBody();
    return this.finishNode(node, isStatement ? "ClassDeclaration" : "ClassExpression");
  };
  pp$8.parseClassElement = function(constructorAllowsSuper) {
    if (this.eat(types$1.semi)) {
      return null;
    }
    var ecmaVersion = this.options.ecmaVersion;
    var node = this.startNode();
    var keyName = "";
    var isGenerator = false;
    var isAsync = false;
    var kind = "method";
    var isStatic = false;
    if (this.eatContextual("static")) {
      if (ecmaVersion >= 13 && this.eat(types$1.braceL)) {
        this.parseClassStaticBlock(node);
        return node;
      }
      if (this.isClassElementNameStart() || this.type === types$1.star) {
        isStatic = true;
      } else {
        keyName = "static";
      }
    }
    node.static = isStatic;
    if (!keyName && ecmaVersion >= 8 && this.eatContextual("async")) {
      if ((this.isClassElementNameStart() || this.type === types$1.star) && !this.canInsertSemicolon()) {
        isAsync = true;
      } else {
        keyName = "async";
      }
    }
    if (!keyName && (ecmaVersion >= 9 || !isAsync) && this.eat(types$1.star)) {
      isGenerator = true;
    }
    if (!keyName && !isAsync && !isGenerator) {
      var lastValue = this.value;
      if (this.eatContextual("get") || this.eatContextual("set")) {
        if (this.isClassElementNameStart()) {
          kind = lastValue;
        } else {
          keyName = lastValue;
        }
      }
    }
    if (keyName) {
      node.computed = false;
      node.key = this.startNodeAt(this.lastTokStart, this.lastTokStartLoc);
      node.key.name = keyName;
      this.finishNode(node.key, "Identifier");
    } else {
      this.parseClassElementName(node);
    }
    if (ecmaVersion < 13 || this.type === types$1.parenL || kind !== "method" || isGenerator || isAsync) {
      var isConstructor = !node.static && checkKeyName(node, "constructor");
      var allowsDirectSuper = isConstructor && constructorAllowsSuper;
      if (isConstructor && kind !== "method") {
        this.raise(node.key.start, "Constructor can't have get/set modifier");
      }
      node.kind = isConstructor ? "constructor" : kind;
      this.parseClassMethod(node, isGenerator, isAsync, allowsDirectSuper);
    } else {
      this.parseClassField(node);
    }
    return node;
  };
  pp$8.isClassElementNameStart = function() {
    return this.type === types$1.name || this.type === types$1.privateId || this.type === types$1.num || this.type === types$1.string || this.type === types$1.bracketL || this.type.keyword;
  };
  pp$8.parseClassElementName = function(element) {
    if (this.type === types$1.privateId) {
      if (this.value === "constructor") {
        this.raise(this.start, "Classes can't have an element named '#constructor'");
      }
      element.computed = false;
      element.key = this.parsePrivateIdent();
    } else {
      this.parsePropertyName(element);
    }
  };
  pp$8.parseClassMethod = function(method, isGenerator, isAsync, allowsDirectSuper) {
    var key = method.key;
    if (method.kind === "constructor") {
      if (isGenerator) {
        this.raise(key.start, "Constructor can't be a generator");
      }
      if (isAsync) {
        this.raise(key.start, "Constructor can't be an async method");
      }
    } else if (method.static && checkKeyName(method, "prototype")) {
      this.raise(key.start, "Classes may not have a static property named prototype");
    }
    var value = method.value = this.parseMethod(isGenerator, isAsync, allowsDirectSuper);
    if (method.kind === "get" && value.params.length !== 0) {
      this.raiseRecoverable(value.start, "getter should have no params");
    }
    if (method.kind === "set" && value.params.length !== 1) {
      this.raiseRecoverable(value.start, "setter should have exactly one param");
    }
    if (method.kind === "set" && value.params[0].type === "RestElement") {
      this.raiseRecoverable(value.params[0].start, "Setter cannot use rest params");
    }
    return this.finishNode(method, "MethodDefinition");
  };
  pp$8.parseClassField = function(field) {
    if (checkKeyName(field, "constructor")) {
      this.raise(field.key.start, "Classes can't have a field named 'constructor'");
    } else if (field.static && checkKeyName(field, "prototype")) {
      this.raise(field.key.start, "Classes can't have a static field named 'prototype'");
    }
    if (this.eat(types$1.eq)) {
      this.enterScope(SCOPE_CLASS_FIELD_INIT | SCOPE_SUPER);
      field.value = this.parseMaybeAssign();
      this.exitScope();
    } else {
      field.value = null;
    }
    this.semicolon();
    return this.finishNode(field, "PropertyDefinition");
  };
  pp$8.parseClassStaticBlock = function(node) {
    node.body = [];
    var oldLabels = this.labels;
    this.labels = [];
    this.enterScope(SCOPE_CLASS_STATIC_BLOCK | SCOPE_SUPER);
    while (this.type !== types$1.braceR) {
      var stmt = this.parseStatement(null);
      node.body.push(stmt);
    }
    this.next();
    this.exitScope();
    this.labels = oldLabels;
    return this.finishNode(node, "StaticBlock");
  };
  pp$8.parseClassId = function(node, isStatement) {
    if (this.type === types$1.name) {
      node.id = this.parseIdent();
      if (isStatement) {
        this.checkLValSimple(node.id, BIND_LEXICAL, false);
      }
    } else {
      if (isStatement === true) {
        this.unexpected();
      }
      node.id = null;
    }
  };
  pp$8.parseClassSuper = function(node) {
    node.superClass = this.eat(types$1._extends) ? this.parseExprSubscripts(null, false) : null;
  };
  pp$8.enterClassBody = function() {
    var element = { declared: /* @__PURE__ */ Object.create(null), used: [] };
    this.privateNameStack.push(element);
    return element.declared;
  };
  pp$8.exitClassBody = function() {
    var ref2 = this.privateNameStack.pop();
    var declared = ref2.declared;
    var used = ref2.used;
    if (!this.options.checkPrivateFields) {
      return;
    }
    var len = this.privateNameStack.length;
    var parent = len === 0 ? null : this.privateNameStack[len - 1];
    for (var i = 0; i < used.length; ++i) {
      var id = used[i];
      if (!hasOwn(declared, id.name)) {
        if (parent) {
          parent.used.push(id);
        } else {
          this.raiseRecoverable(id.start, "Private field '#" + id.name + "' must be declared in an enclosing class");
        }
      }
    }
  };
  function isPrivateNameConflicted(privateNameMap, element) {
    var name = element.key.name;
    var curr = privateNameMap[name];
    var next = "true";
    if (element.type === "MethodDefinition" && (element.kind === "get" || element.kind === "set")) {
      next = (element.static ? "s" : "i") + element.kind;
    }
    if (curr === "iget" && next === "iset" || curr === "iset" && next === "iget" || curr === "sget" && next === "sset" || curr === "sset" && next === "sget") {
      privateNameMap[name] = "true";
      return false;
    } else if (!curr) {
      privateNameMap[name] = next;
      return false;
    } else {
      return true;
    }
  }
  function checkKeyName(node, name) {
    var computed = node.computed;
    var key = node.key;
    return !computed && (key.type === "Identifier" && key.name === name || key.type === "Literal" && key.value === name);
  }
  pp$8.parseExportAllDeclaration = function(node, exports$1) {
    if (this.options.ecmaVersion >= 11) {
      if (this.eatContextual("as")) {
        node.exported = this.parseModuleExportName();
        this.checkExport(exports$1, node.exported, this.lastTokStart);
      } else {
        node.exported = null;
      }
    }
    this.expectContextual("from");
    if (this.type !== types$1.string) {
      this.unexpected();
    }
    node.source = this.parseExprAtom();
    if (this.options.ecmaVersion >= 16) {
      node.attributes = this.parseWithClause();
    }
    this.semicolon();
    return this.finishNode(node, "ExportAllDeclaration");
  };
  pp$8.parseExport = function(node, exports$1) {
    this.next();
    if (this.eat(types$1.star)) {
      return this.parseExportAllDeclaration(node, exports$1);
    }
    if (this.eat(types$1._default)) {
      this.checkExport(exports$1, "default", this.lastTokStart);
      node.declaration = this.parseExportDefaultDeclaration();
      return this.finishNode(node, "ExportDefaultDeclaration");
    }
    if (this.shouldParseExportStatement()) {
      node.declaration = this.parseExportDeclaration(node);
      if (node.declaration.type === "VariableDeclaration") {
        this.checkVariableExport(exports$1, node.declaration.declarations);
      } else {
        this.checkExport(exports$1, node.declaration.id, node.declaration.id.start);
      }
      node.specifiers = [];
      node.source = null;
      if (this.options.ecmaVersion >= 16) {
        node.attributes = [];
      }
    } else {
      node.declaration = null;
      node.specifiers = this.parseExportSpecifiers(exports$1);
      if (this.eatContextual("from")) {
        if (this.type !== types$1.string) {
          this.unexpected();
        }
        node.source = this.parseExprAtom();
        if (this.options.ecmaVersion >= 16) {
          node.attributes = this.parseWithClause();
        }
      } else {
        for (var i = 0, list = node.specifiers; i < list.length; i += 1) {
          var spec = list[i];
          this.checkUnreserved(spec.local);
          this.checkLocalExport(spec.local);
          if (spec.local.type === "Literal") {
            this.raise(spec.local.start, "A string literal cannot be used as an exported binding without `from`.");
          }
        }
        node.source = null;
        if (this.options.ecmaVersion >= 16) {
          node.attributes = [];
        }
      }
      this.semicolon();
    }
    return this.finishNode(node, "ExportNamedDeclaration");
  };
  pp$8.parseExportDeclaration = function(node) {
    return this.parseStatement(null);
  };
  pp$8.parseExportDefaultDeclaration = function() {
    var isAsync;
    if (this.type === types$1._function || (isAsync = this.isAsyncFunction())) {
      var fNode = this.startNode();
      this.next();
      if (isAsync) {
        this.next();
      }
      return this.parseFunction(fNode, FUNC_STATEMENT | FUNC_NULLABLE_ID, false, isAsync);
    } else if (this.type === types$1._class) {
      var cNode = this.startNode();
      return this.parseClass(cNode, "nullableID");
    } else {
      var declaration = this.parseMaybeAssign();
      this.semicolon();
      return declaration;
    }
  };
  pp$8.checkExport = function(exports$1, name, pos) {
    if (!exports$1) {
      return;
    }
    if (typeof name !== "string") {
      name = name.type === "Identifier" ? name.name : name.value;
    }
    if (hasOwn(exports$1, name)) {
      this.raiseRecoverable(pos, "Duplicate export '" + name + "'");
    }
    exports$1[name] = true;
  };
  pp$8.checkPatternExport = function(exports$1, pat) {
    var type = pat.type;
    if (type === "Identifier") {
      this.checkExport(exports$1, pat, pat.start);
    } else if (type === "ObjectPattern") {
      for (var i = 0, list = pat.properties; i < list.length; i += 1) {
        var prop = list[i];
        this.checkPatternExport(exports$1, prop);
      }
    } else if (type === "ArrayPattern") {
      for (var i$1 = 0, list$1 = pat.elements; i$1 < list$1.length; i$1 += 1) {
        var elt = list$1[i$1];
        if (elt) {
          this.checkPatternExport(exports$1, elt);
        }
      }
    } else if (type === "Property") {
      this.checkPatternExport(exports$1, pat.value);
    } else if (type === "AssignmentPattern") {
      this.checkPatternExport(exports$1, pat.left);
    } else if (type === "RestElement") {
      this.checkPatternExport(exports$1, pat.argument);
    }
  };
  pp$8.checkVariableExport = function(exports$1, decls) {
    if (!exports$1) {
      return;
    }
    for (var i = 0, list = decls; i < list.length; i += 1) {
      var decl = list[i];
      this.checkPatternExport(exports$1, decl.id);
    }
  };
  pp$8.shouldParseExportStatement = function() {
    return this.type.keyword === "var" || this.type.keyword === "const" || this.type.keyword === "class" || this.type.keyword === "function" || this.isLet() || this.isAsyncFunction();
  };
  pp$8.parseExportSpecifier = function(exports$1) {
    var node = this.startNode();
    node.local = this.parseModuleExportName();
    node.exported = this.eatContextual("as") ? this.parseModuleExportName() : node.local;
    this.checkExport(
      exports$1,
      node.exported,
      node.exported.start
    );
    return this.finishNode(node, "ExportSpecifier");
  };
  pp$8.parseExportSpecifiers = function(exports$1) {
    var nodes = [], first = true;
    this.expect(types$1.braceL);
    while (!this.eat(types$1.braceR)) {
      if (!first) {
        this.expect(types$1.comma);
        if (this.afterTrailingComma(types$1.braceR)) {
          break;
        }
      } else {
        first = false;
      }
      nodes.push(this.parseExportSpecifier(exports$1));
    }
    return nodes;
  };
  pp$8.parseImport = function(node) {
    this.next();
    if (this.type === types$1.string) {
      node.specifiers = empty$1;
      node.source = this.parseExprAtom();
    } else {
      node.specifiers = this.parseImportSpecifiers();
      this.expectContextual("from");
      node.source = this.type === types$1.string ? this.parseExprAtom() : this.unexpected();
    }
    if (this.options.ecmaVersion >= 16) {
      node.attributes = this.parseWithClause();
    }
    this.semicolon();
    return this.finishNode(node, "ImportDeclaration");
  };
  pp$8.parseImportSpecifier = function() {
    var node = this.startNode();
    node.imported = this.parseModuleExportName();
    if (this.eatContextual("as")) {
      node.local = this.parseIdent();
    } else {
      this.checkUnreserved(node.imported);
      node.local = node.imported;
    }
    this.checkLValSimple(node.local, BIND_LEXICAL);
    return this.finishNode(node, "ImportSpecifier");
  };
  pp$8.parseImportDefaultSpecifier = function() {
    var node = this.startNode();
    node.local = this.parseIdent();
    this.checkLValSimple(node.local, BIND_LEXICAL);
    return this.finishNode(node, "ImportDefaultSpecifier");
  };
  pp$8.parseImportNamespaceSpecifier = function() {
    var node = this.startNode();
    this.next();
    this.expectContextual("as");
    node.local = this.parseIdent();
    this.checkLValSimple(node.local, BIND_LEXICAL);
    return this.finishNode(node, "ImportNamespaceSpecifier");
  };
  pp$8.parseImportSpecifiers = function() {
    var nodes = [], first = true;
    if (this.type === types$1.name) {
      nodes.push(this.parseImportDefaultSpecifier());
      if (!this.eat(types$1.comma)) {
        return nodes;
      }
    }
    if (this.type === types$1.star) {
      nodes.push(this.parseImportNamespaceSpecifier());
      return nodes;
    }
    this.expect(types$1.braceL);
    while (!this.eat(types$1.braceR)) {
      if (!first) {
        this.expect(types$1.comma);
        if (this.afterTrailingComma(types$1.braceR)) {
          break;
        }
      } else {
        first = false;
      }
      nodes.push(this.parseImportSpecifier());
    }
    return nodes;
  };
  pp$8.parseWithClause = function() {
    var nodes = [];
    if (!this.eat(types$1._with)) {
      return nodes;
    }
    this.expect(types$1.braceL);
    var attributeKeys = {};
    var first = true;
    while (!this.eat(types$1.braceR)) {
      if (!first) {
        this.expect(types$1.comma);
        if (this.afterTrailingComma(types$1.braceR)) {
          break;
        }
      } else {
        first = false;
      }
      var attr = this.parseImportAttribute();
      var keyName = attr.key.type === "Identifier" ? attr.key.name : attr.key.value;
      if (hasOwn(attributeKeys, keyName)) {
        this.raiseRecoverable(attr.key.start, "Duplicate attribute key '" + keyName + "'");
      }
      attributeKeys[keyName] = true;
      nodes.push(attr);
    }
    return nodes;
  };
  pp$8.parseImportAttribute = function() {
    var node = this.startNode();
    node.key = this.type === types$1.string ? this.parseExprAtom() : this.parseIdent(this.options.allowReserved !== "never");
    this.expect(types$1.colon);
    if (this.type !== types$1.string) {
      this.unexpected();
    }
    node.value = this.parseExprAtom();
    return this.finishNode(node, "ImportAttribute");
  };
  pp$8.parseModuleExportName = function() {
    if (this.options.ecmaVersion >= 13 && this.type === types$1.string) {
      var stringLiteral = this.parseLiteral(this.value);
      if (loneSurrogate.test(stringLiteral.value)) {
        this.raise(stringLiteral.start, "An export name cannot include a lone surrogate.");
      }
      return stringLiteral;
    }
    return this.parseIdent(true);
  };
  pp$8.adaptDirectivePrologue = function(statements) {
    for (var i = 0; i < statements.length && this.isDirectiveCandidate(statements[i]); ++i) {
      statements[i].directive = statements[i].expression.raw.slice(1, -1);
    }
  };
  pp$8.isDirectiveCandidate = function(statement) {
    return this.options.ecmaVersion >= 5 && statement.type === "ExpressionStatement" && statement.expression.type === "Literal" && typeof statement.expression.value === "string" && // Reject parenthesized strings.
    (this.input[statement.start] === '"' || this.input[statement.start] === "'");
  };
  var pp$7 = Parser.prototype;
  pp$7.toAssignable = function(node, isBinding, refDestructuringErrors) {
    if (this.options.ecmaVersion >= 6 && node) {
      switch (node.type) {
        case "Identifier":
          if (this.inAsync && node.name === "await") {
            this.raise(node.start, "Cannot use 'await' as identifier inside an async function");
          }
          break;
        case "ObjectPattern":
        case "ArrayPattern":
        case "AssignmentPattern":
        case "RestElement":
          break;
        case "ObjectExpression":
          node.type = "ObjectPattern";
          if (refDestructuringErrors) {
            this.checkPatternErrors(refDestructuringErrors, true);
          }
          for (var i = 0, list = node.properties; i < list.length; i += 1) {
            var prop = list[i];
            this.toAssignable(prop, isBinding);
            if (prop.type === "RestElement" && (prop.argument.type === "ArrayPattern" || prop.argument.type === "ObjectPattern")) {
              this.raise(prop.argument.start, "Unexpected token");
            }
          }
          break;
        case "Property":
          if (node.kind !== "init") {
            this.raise(node.key.start, "Object pattern can't contain getter or setter");
          }
          this.toAssignable(node.value, isBinding);
          break;
        case "ArrayExpression":
          node.type = "ArrayPattern";
          if (refDestructuringErrors) {
            this.checkPatternErrors(refDestructuringErrors, true);
          }
          this.toAssignableList(node.elements, isBinding);
          break;
        case "SpreadElement":
          node.type = "RestElement";
          this.toAssignable(node.argument, isBinding);
          if (node.argument.type === "AssignmentPattern") {
            this.raise(node.argument.start, "Rest elements cannot have a default value");
          }
          break;
        case "AssignmentExpression":
          if (node.operator !== "=") {
            this.raise(node.left.end, "Only '=' operator can be used for specifying default value.");
          }
          node.type = "AssignmentPattern";
          delete node.operator;
          this.toAssignable(node.left, isBinding);
          break;
        case "ParenthesizedExpression":
          this.toAssignable(node.expression, isBinding, refDestructuringErrors);
          break;
        case "ChainExpression":
          this.raiseRecoverable(node.start, "Optional chaining cannot appear in left-hand side");
          break;
        case "MemberExpression":
          if (!isBinding) {
            break;
          }
        default:
          this.raise(node.start, "Assigning to rvalue");
      }
    } else if (refDestructuringErrors) {
      this.checkPatternErrors(refDestructuringErrors, true);
    }
    return node;
  };
  pp$7.toAssignableList = function(exprList, isBinding) {
    var end = exprList.length;
    for (var i = 0; i < end; i++) {
      var elt = exprList[i];
      if (elt) {
        this.toAssignable(elt, isBinding);
      }
    }
    if (end) {
      var last = exprList[end - 1];
      if (this.options.ecmaVersion === 6 && isBinding && last && last.type === "RestElement" && last.argument.type !== "Identifier") {
        this.unexpected(last.argument.start);
      }
    }
    return exprList;
  };
  pp$7.parseSpread = function(refDestructuringErrors) {
    var node = this.startNode();
    this.next();
    node.argument = this.parseMaybeAssign(false, refDestructuringErrors);
    return this.finishNode(node, "SpreadElement");
  };
  pp$7.parseRestBinding = function() {
    var node = this.startNode();
    this.next();
    if (this.options.ecmaVersion === 6 && this.type !== types$1.name) {
      this.unexpected();
    }
    node.argument = this.parseBindingAtom();
    return this.finishNode(node, "RestElement");
  };
  pp$7.parseBindingAtom = function() {
    if (this.options.ecmaVersion >= 6) {
      switch (this.type) {
        case types$1.bracketL:
          var node = this.startNode();
          this.next();
          node.elements = this.parseBindingList(types$1.bracketR, true, true);
          return this.finishNode(node, "ArrayPattern");
        case types$1.braceL:
          return this.parseObj(true);
      }
    }
    return this.parseIdent();
  };
  pp$7.parseBindingList = function(close, allowEmpty, allowTrailingComma, allowModifiers) {
    var elts = [], first = true;
    while (!this.eat(close)) {
      if (first) {
        first = false;
      } else {
        this.expect(types$1.comma);
      }
      if (allowEmpty && this.type === types$1.comma) {
        elts.push(null);
      } else if (allowTrailingComma && this.afterTrailingComma(close)) {
        break;
      } else if (this.type === types$1.ellipsis) {
        var rest = this.parseRestBinding();
        this.parseBindingListItem(rest);
        elts.push(rest);
        if (this.type === types$1.comma) {
          this.raiseRecoverable(this.start, "Comma is not permitted after the rest element");
        }
        this.expect(close);
        break;
      } else {
        elts.push(this.parseAssignableListItem(allowModifiers));
      }
    }
    return elts;
  };
  pp$7.parseAssignableListItem = function(allowModifiers) {
    var elem = this.parseMaybeDefault(this.start, this.startLoc);
    this.parseBindingListItem(elem);
    return elem;
  };
  pp$7.parseBindingListItem = function(param) {
    return param;
  };
  pp$7.parseMaybeDefault = function(startPos, startLoc, left) {
    left = left || this.parseBindingAtom();
    if (this.options.ecmaVersion < 6 || !this.eat(types$1.eq)) {
      return left;
    }
    var node = this.startNodeAt(startPos, startLoc);
    node.left = left;
    node.right = this.parseMaybeAssign();
    return this.finishNode(node, "AssignmentPattern");
  };
  pp$7.checkLValSimple = function(expr, bindingType, checkClashes) {
    if (bindingType === void 0) bindingType = BIND_NONE;
    var isBind = bindingType !== BIND_NONE;
    switch (expr.type) {
      case "Identifier":
        if (this.strict && this.reservedWordsStrictBind.test(expr.name)) {
          this.raiseRecoverable(expr.start, (isBind ? "Binding " : "Assigning to ") + expr.name + " in strict mode");
        }
        if (isBind) {
          if (bindingType === BIND_LEXICAL && expr.name === "let") {
            this.raiseRecoverable(expr.start, "let is disallowed as a lexically bound name");
          }
          if (checkClashes) {
            if (hasOwn(checkClashes, expr.name)) {
              this.raiseRecoverable(expr.start, "Argument name clash");
            }
            checkClashes[expr.name] = true;
          }
          if (bindingType !== BIND_OUTSIDE) {
            this.declareName(expr.name, bindingType, expr.start);
          }
        }
        break;
      case "ChainExpression":
        this.raiseRecoverable(expr.start, "Optional chaining cannot appear in left-hand side");
        break;
      case "MemberExpression":
        if (isBind) {
          this.raiseRecoverable(expr.start, "Binding member expression");
        }
        break;
      case "ParenthesizedExpression":
        if (isBind) {
          this.raiseRecoverable(expr.start, "Binding parenthesized expression");
        }
        return this.checkLValSimple(expr.expression, bindingType, checkClashes);
      default:
        this.raise(expr.start, (isBind ? "Binding" : "Assigning to") + " rvalue");
    }
  };
  pp$7.checkLValPattern = function(expr, bindingType, checkClashes) {
    if (bindingType === void 0) bindingType = BIND_NONE;
    switch (expr.type) {
      case "ObjectPattern":
        for (var i = 0, list = expr.properties; i < list.length; i += 1) {
          var prop = list[i];
          this.checkLValInnerPattern(prop, bindingType, checkClashes);
        }
        break;
      case "ArrayPattern":
        for (var i$1 = 0, list$1 = expr.elements; i$1 < list$1.length; i$1 += 1) {
          var elem = list$1[i$1];
          if (elem) {
            this.checkLValInnerPattern(elem, bindingType, checkClashes);
          }
        }
        break;
      default:
        this.checkLValSimple(expr, bindingType, checkClashes);
    }
  };
  pp$7.checkLValInnerPattern = function(expr, bindingType, checkClashes) {
    if (bindingType === void 0) bindingType = BIND_NONE;
    switch (expr.type) {
      case "Property":
        this.checkLValInnerPattern(expr.value, bindingType, checkClashes);
        break;
      case "AssignmentPattern":
        this.checkLValPattern(expr.left, bindingType, checkClashes);
        break;
      case "RestElement":
        this.checkLValPattern(expr.argument, bindingType, checkClashes);
        break;
      default:
        this.checkLValPattern(expr, bindingType, checkClashes);
    }
  };
  var TokContext = function TokContext2(token, isExpr, preserveSpace, override, generator) {
    this.token = token;
    this.isExpr = !!isExpr;
    this.preserveSpace = !!preserveSpace;
    this.override = override;
    this.generator = !!generator;
  };
  var types = {
    b_stat: new TokContext("{", false),
    b_expr: new TokContext("{", true),
    b_tmpl: new TokContext("${", false),
    p_stat: new TokContext("(", false),
    p_expr: new TokContext("(", true),
    q_tmpl: new TokContext("`", true, true, function(p) {
      return p.tryReadTemplateToken();
    }),
    f_stat: new TokContext("function", false),
    f_expr: new TokContext("function", true),
    f_expr_gen: new TokContext("function", true, false, null, true),
    f_gen: new TokContext("function", false, false, null, true)
  };
  var pp$6 = Parser.prototype;
  pp$6.initialContext = function() {
    return [types.b_stat];
  };
  pp$6.curContext = function() {
    return this.context[this.context.length - 1];
  };
  pp$6.braceIsBlock = function(prevType) {
    var parent = this.curContext();
    if (parent === types.f_expr || parent === types.f_stat) {
      return true;
    }
    if (prevType === types$1.colon && (parent === types.b_stat || parent === types.b_expr)) {
      return !parent.isExpr;
    }
    if (prevType === types$1._return || prevType === types$1.name && this.exprAllowed) {
      return lineBreak.test(this.input.slice(this.lastTokEnd, this.start));
    }
    if (prevType === types$1._else || prevType === types$1.semi || prevType === types$1.eof || prevType === types$1.parenR || prevType === types$1.arrow) {
      return true;
    }
    if (prevType === types$1.braceL) {
      return parent === types.b_stat;
    }
    if (prevType === types$1._var || prevType === types$1._const || prevType === types$1.name) {
      return false;
    }
    return !this.exprAllowed;
  };
  pp$6.inGeneratorContext = function() {
    for (var i = this.context.length - 1; i >= 1; i--) {
      var context = this.context[i];
      if (context.token === "function") {
        return context.generator;
      }
    }
    return false;
  };
  pp$6.updateContext = function(prevType) {
    var update, type = this.type;
    if (type.keyword && prevType === types$1.dot) {
      this.exprAllowed = false;
    } else if (update = type.updateContext) {
      update.call(this, prevType);
    } else {
      this.exprAllowed = type.beforeExpr;
    }
  };
  pp$6.overrideContext = function(tokenCtx) {
    if (this.curContext() !== tokenCtx) {
      this.context[this.context.length - 1] = tokenCtx;
    }
  };
  types$1.parenR.updateContext = types$1.braceR.updateContext = function() {
    if (this.context.length === 1) {
      this.exprAllowed = true;
      return;
    }
    var out = this.context.pop();
    if (out === types.b_stat && this.curContext().token === "function") {
      out = this.context.pop();
    }
    this.exprAllowed = !out.isExpr;
  };
  types$1.braceL.updateContext = function(prevType) {
    this.context.push(this.braceIsBlock(prevType) ? types.b_stat : types.b_expr);
    this.exprAllowed = true;
  };
  types$1.dollarBraceL.updateContext = function() {
    this.context.push(types.b_tmpl);
    this.exprAllowed = true;
  };
  types$1.parenL.updateContext = function(prevType) {
    var statementParens = prevType === types$1._if || prevType === types$1._for || prevType === types$1._with || prevType === types$1._while;
    this.context.push(statementParens ? types.p_stat : types.p_expr);
    this.exprAllowed = true;
  };
  types$1.incDec.updateContext = function() {
  };
  types$1._function.updateContext = types$1._class.updateContext = function(prevType) {
    if (prevType.beforeExpr && prevType !== types$1._else && !(prevType === types$1.semi && this.curContext() !== types.p_stat) && !(prevType === types$1._return && lineBreak.test(this.input.slice(this.lastTokEnd, this.start))) && !((prevType === types$1.colon || prevType === types$1.braceL) && this.curContext() === types.b_stat)) {
      this.context.push(types.f_expr);
    } else {
      this.context.push(types.f_stat);
    }
    this.exprAllowed = false;
  };
  types$1.colon.updateContext = function() {
    if (this.curContext().token === "function") {
      this.context.pop();
    }
    this.exprAllowed = true;
  };
  types$1.backQuote.updateContext = function() {
    if (this.curContext() === types.q_tmpl) {
      this.context.pop();
    } else {
      this.context.push(types.q_tmpl);
    }
    this.exprAllowed = false;
  };
  types$1.star.updateContext = function(prevType) {
    if (prevType === types$1._function) {
      var index = this.context.length - 1;
      if (this.context[index] === types.f_expr) {
        this.context[index] = types.f_expr_gen;
      } else {
        this.context[index] = types.f_gen;
      }
    }
    this.exprAllowed = true;
  };
  types$1.name.updateContext = function(prevType) {
    var allowed = false;
    if (this.options.ecmaVersion >= 6 && prevType !== types$1.dot) {
      if (this.value === "of" && !this.exprAllowed || this.value === "yield" && this.inGeneratorContext()) {
        allowed = true;
      }
    }
    this.exprAllowed = allowed;
  };
  var pp$5 = Parser.prototype;
  pp$5.checkPropClash = function(prop, propHash, refDestructuringErrors) {
    if (this.options.ecmaVersion >= 9 && prop.type === "SpreadElement") {
      return;
    }
    if (this.options.ecmaVersion >= 6 && (prop.computed || prop.method || prop.shorthand)) {
      return;
    }
    var key = prop.key;
    var name;
    switch (key.type) {
      case "Identifier":
        name = key.name;
        break;
      case "Literal":
        name = String(key.value);
        break;
      default:
        return;
    }
    var kind = prop.kind;
    if (this.options.ecmaVersion >= 6) {
      if (name === "__proto__" && kind === "init") {
        if (propHash.proto) {
          if (refDestructuringErrors) {
            if (refDestructuringErrors.doubleProto < 0) {
              refDestructuringErrors.doubleProto = key.start;
            }
          } else {
            this.raiseRecoverable(key.start, "Redefinition of __proto__ property");
          }
        }
        propHash.proto = true;
      }
      return;
    }
    name = "$" + name;
    var other = propHash[name];
    if (other) {
      var redefinition;
      if (kind === "init") {
        redefinition = this.strict && other.init || other.get || other.set;
      } else {
        redefinition = other.init || other[kind];
      }
      if (redefinition) {
        this.raiseRecoverable(key.start, "Redefinition of property");
      }
    } else {
      other = propHash[name] = {
        init: false,
        get: false,
        set: false
      };
    }
    other[kind] = true;
  };
  pp$5.parseExpression = function(forInit, refDestructuringErrors) {
    var this$1$1 = this;
    return this.catchStackOverflow(function() {
      var startPos = this$1$1.start, startLoc = this$1$1.startLoc;
      var expr = this$1$1.parseMaybeAssign(forInit, refDestructuringErrors);
      if (this$1$1.type === types$1.comma) {
        var node = this$1$1.startNodeAt(startPos, startLoc);
        node.expressions = [expr];
        while (this$1$1.eat(types$1.comma)) {
          node.expressions.push(this$1$1.parseMaybeAssign(forInit, refDestructuringErrors));
        }
        return this$1$1.finishNode(node, "SequenceExpression");
      }
      return expr;
    });
  };
  pp$5.parseMaybeAssign = function(forInit, refDestructuringErrors, afterLeftParse) {
    if (this.isContextual("yield")) {
      if (this.inGenerator) {
        return this.parseYield(forInit);
      } else {
        this.exprAllowed = false;
      }
    }
    var ownDestructuringErrors = false, oldParenAssign = -1, oldTrailingComma = -1, oldDoubleProto = -1;
    if (refDestructuringErrors) {
      oldParenAssign = refDestructuringErrors.parenthesizedAssign;
      oldTrailingComma = refDestructuringErrors.trailingComma;
      oldDoubleProto = refDestructuringErrors.doubleProto;
      refDestructuringErrors.parenthesizedAssign = refDestructuringErrors.trailingComma = -1;
    } else {
      refDestructuringErrors = new DestructuringErrors();
      ownDestructuringErrors = true;
    }
    var startPos = this.start, startLoc = this.startLoc;
    if (this.type === types$1.parenL || this.type === types$1.name) {
      this.potentialArrowAt = this.start;
      this.potentialArrowInForAwait = forInit === "await";
    }
    var left = this.parseMaybeConditional(forInit, refDestructuringErrors);
    if (afterLeftParse) {
      left = afterLeftParse.call(this, left, startPos, startLoc);
    }
    if (this.type.isAssign) {
      var node = this.startNodeAt(startPos, startLoc);
      node.operator = this.value;
      if (this.type === types$1.eq) {
        left = this.toAssignable(left, false, refDestructuringErrors);
      }
      if (!ownDestructuringErrors) {
        refDestructuringErrors.parenthesizedAssign = refDestructuringErrors.trailingComma = refDestructuringErrors.doubleProto = -1;
      }
      if (refDestructuringErrors.shorthandAssign >= left.start) {
        refDestructuringErrors.shorthandAssign = -1;
      }
      if (this.type === types$1.eq) {
        this.checkLValPattern(left);
      } else {
        this.checkLValSimple(left);
      }
      node.left = left;
      this.next();
      node.right = this.parseMaybeAssign(forInit);
      if (oldDoubleProto > -1) {
        refDestructuringErrors.doubleProto = oldDoubleProto;
      }
      return this.finishNode(node, "AssignmentExpression");
    } else {
      if (ownDestructuringErrors) {
        this.checkExpressionErrors(refDestructuringErrors, true);
      }
    }
    if (oldParenAssign > -1) {
      refDestructuringErrors.parenthesizedAssign = oldParenAssign;
    }
    if (oldTrailingComma > -1) {
      refDestructuringErrors.trailingComma = oldTrailingComma;
    }
    return left;
  };
  pp$5.parseMaybeConditional = function(forInit, refDestructuringErrors) {
    var startPos = this.start, startLoc = this.startLoc;
    var expr = this.parseExprOps(forInit, refDestructuringErrors);
    if (this.checkExpressionErrors(refDestructuringErrors)) {
      return expr;
    }
    if (!(expr.type === "ArrowFunctionExpression" && expr.start === startPos) && this.eat(types$1.question)) {
      var node = this.startNodeAt(startPos, startLoc);
      node.test = expr;
      node.consequent = this.parseMaybeAssign();
      this.expect(types$1.colon);
      node.alternate = this.parseMaybeAssign(forInit);
      return this.finishNode(node, "ConditionalExpression");
    }
    return expr;
  };
  pp$5.parseExprOps = function(forInit, refDestructuringErrors) {
    var startPos = this.start, startLoc = this.startLoc;
    var expr = this.parseMaybeUnary(refDestructuringErrors, false, false, forInit);
    if (this.checkExpressionErrors(refDestructuringErrors)) {
      return expr;
    }
    return expr.start === startPos && expr.type === "ArrowFunctionExpression" ? expr : this.parseExprOp(expr, startPos, startLoc, -1, forInit);
  };
  pp$5.parseExprOp = function(left, leftStartPos, leftStartLoc, minPrec, forInit) {
    var prec = this.type.binop;
    if (prec != null && (!forInit || this.type !== types$1._in)) {
      if (prec > minPrec) {
        var logical = this.type === types$1.logicalOR || this.type === types$1.logicalAND;
        var coalesce = this.type === types$1.coalesce;
        if (coalesce) {
          prec = types$1.logicalAND.binop;
        }
        var op = this.value;
        this.next();
        var startPos = this.start, startLoc = this.startLoc;
        var right = this.parseExprOp(this.parseMaybeUnary(null, false, false, forInit), startPos, startLoc, prec, forInit);
        var node = this.buildBinary(leftStartPos, leftStartLoc, left, right, op, logical || coalesce);
        if (logical && this.type === types$1.coalesce || coalesce && (this.type === types$1.logicalOR || this.type === types$1.logicalAND)) {
          this.raiseRecoverable(this.start, "Logical expressions and coalesce expressions cannot be mixed. Wrap either by parentheses");
        }
        return this.parseExprOp(node, leftStartPos, leftStartLoc, minPrec, forInit);
      }
    }
    return left;
  };
  pp$5.buildBinary = function(startPos, startLoc, left, right, op, logical) {
    if (right.type === "PrivateIdentifier") {
      this.raise(right.start, "Private identifier can only be left side of binary expression");
    }
    var node = this.startNodeAt(startPos, startLoc);
    node.left = left;
    node.operator = op;
    node.right = right;
    return this.finishNode(node, logical ? "LogicalExpression" : "BinaryExpression");
  };
  pp$5.parseMaybeUnary = function(refDestructuringErrors, sawUnary, incDec, forInit) {
    var startPos = this.start, startLoc = this.startLoc, expr;
    if (this.isContextual("await") && this.canAwait) {
      expr = this.parseAwait(forInit);
      sawUnary = true;
    } else if (this.type.prefix) {
      var node = this.startNode(), update = this.type === types$1.incDec;
      node.operator = this.value;
      node.prefix = true;
      this.next();
      node.argument = this.parseMaybeUnary(null, true, update, forInit);
      this.checkExpressionErrors(refDestructuringErrors, true);
      if (update) {
        this.checkLValSimple(node.argument);
      } else if (this.strict && node.operator === "delete" && isLocalVariableAccess(node.argument)) {
        this.raiseRecoverable(node.start, "Deleting local variable in strict mode");
      } else if (node.operator === "delete" && isPrivateFieldAccess(node.argument)) {
        this.raiseRecoverable(node.start, "Private fields can not be deleted");
      } else {
        sawUnary = true;
      }
      expr = this.finishNode(node, update ? "UpdateExpression" : "UnaryExpression");
    } else if (!sawUnary && this.type === types$1.privateId) {
      if ((forInit || this.privateNameStack.length === 0) && this.options.checkPrivateFields) {
        this.unexpected();
      }
      expr = this.parsePrivateIdent();
      if (this.type !== types$1._in) {
        this.unexpected();
      }
    } else {
      expr = this.parseExprSubscripts(refDestructuringErrors, forInit);
      if (this.checkExpressionErrors(refDestructuringErrors)) {
        return expr;
      }
      while (this.type.postfix && !this.canInsertSemicolon()) {
        var node$1 = this.startNodeAt(startPos, startLoc);
        node$1.operator = this.value;
        node$1.prefix = false;
        node$1.argument = expr;
        this.checkLValSimple(expr);
        this.next();
        expr = this.finishNode(node$1, "UpdateExpression");
      }
    }
    if (!incDec && !(expr.type === "ArrowFunctionExpression" && expr.start === startPos) && this.eat(types$1.starstar)) {
      if (sawUnary) {
        this.unexpected(this.lastTokStart);
      } else {
        return this.buildBinary(startPos, startLoc, expr, this.parseMaybeUnary(null, false, false, forInit), "**", false);
      }
    } else {
      return expr;
    }
  };
  function isLocalVariableAccess(node) {
    return node.type === "Identifier" || node.type === "ParenthesizedExpression" && isLocalVariableAccess(node.expression);
  }
  function isPrivateFieldAccess(node) {
    return node.type === "MemberExpression" && node.property.type === "PrivateIdentifier" || node.type === "ChainExpression" && isPrivateFieldAccess(node.expression) || node.type === "ParenthesizedExpression" && isPrivateFieldAccess(node.expression);
  }
  pp$5.parseExprSubscripts = function(refDestructuringErrors, forInit) {
    var startPos = this.start, startLoc = this.startLoc;
    var expr = this.parseExprAtom(refDestructuringErrors, forInit);
    if (expr.type === "ArrowFunctionExpression" && this.input.slice(this.lastTokStart, this.lastTokEnd) !== ")") {
      return expr;
    }
    var result = this.parseSubscripts(expr, startPos, startLoc, false, forInit);
    if (refDestructuringErrors && result.type === "MemberExpression") {
      if (refDestructuringErrors.parenthesizedAssign >= result.start) {
        refDestructuringErrors.parenthesizedAssign = -1;
      }
      if (refDestructuringErrors.parenthesizedBind >= result.start) {
        refDestructuringErrors.parenthesizedBind = -1;
      }
      if (refDestructuringErrors.trailingComma >= result.start) {
        refDestructuringErrors.trailingComma = -1;
      }
    }
    return result;
  };
  pp$5.parseSubscripts = function(base, startPos, startLoc, noCalls, forInit) {
    var maybeAsyncArrow = this.options.ecmaVersion >= 8 && base.type === "Identifier" && base.name === "async" && this.lastTokEnd === base.end && !this.canInsertSemicolon() && base.end - base.start === 5 && this.potentialArrowAt === base.start;
    var optionalChained = false;
    while (true) {
      var element = this.parseSubscript(base, startPos, startLoc, noCalls, maybeAsyncArrow, optionalChained, forInit);
      if (element.optional) {
        optionalChained = true;
      }
      if (element === base || element.type === "ArrowFunctionExpression") {
        if (optionalChained) {
          var chainNode = this.startNodeAt(startPos, startLoc);
          chainNode.expression = element;
          element = this.finishNode(chainNode, "ChainExpression");
        }
        return element;
      }
      base = element;
    }
  };
  pp$5.shouldParseAsyncArrow = function() {
    return !this.canInsertSemicolon() && this.eat(types$1.arrow);
  };
  pp$5.parseSubscriptAsyncArrow = function(startPos, startLoc, exprList, forInit) {
    return this.parseArrowExpression(this.startNodeAt(startPos, startLoc), exprList, true, forInit);
  };
  pp$5.parseSubscript = function(base, startPos, startLoc, noCalls, maybeAsyncArrow, optionalChained, forInit) {
    var optionalSupported = this.options.ecmaVersion >= 11;
    var optional = optionalSupported && this.eat(types$1.questionDot);
    if (noCalls && optional) {
      this.raise(this.lastTokStart, "Optional chaining cannot appear in the callee of new expressions");
    }
    var computed = this.eat(types$1.bracketL);
    if (computed || optional && this.type !== types$1.parenL && this.type !== types$1.backQuote || this.eat(types$1.dot)) {
      var node = this.startNodeAt(startPos, startLoc);
      node.object = base;
      if (computed) {
        node.property = this.parseExpression();
        this.expect(types$1.bracketR);
      } else if (this.type === types$1.privateId && base.type !== "Super") {
        node.property = this.parsePrivateIdent();
      } else {
        node.property = this.parseIdent(this.options.allowReserved !== "never");
      }
      node.computed = !!computed;
      if (optionalSupported) {
        node.optional = optional;
      }
      base = this.finishNode(node, "MemberExpression");
    } else if (!noCalls && this.eat(types$1.parenL)) {
      var refDestructuringErrors = new DestructuringErrors(), oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, oldAwaitIdentPos = this.awaitIdentPos;
      this.yieldPos = 0;
      this.awaitPos = 0;
      this.awaitIdentPos = 0;
      var exprList = this.parseExprList(types$1.parenR, this.options.ecmaVersion >= 8, false, refDestructuringErrors);
      if (maybeAsyncArrow && !optional && this.shouldParseAsyncArrow()) {
        this.checkPatternErrors(refDestructuringErrors, false);
        this.checkYieldAwaitInDefaultParams();
        if (this.awaitIdentPos > 0) {
          this.raise(this.awaitIdentPos, "Cannot use 'await' as identifier inside an async function");
        }
        this.yieldPos = oldYieldPos;
        this.awaitPos = oldAwaitPos;
        this.awaitIdentPos = oldAwaitIdentPos;
        return this.parseSubscriptAsyncArrow(startPos, startLoc, exprList, forInit);
      }
      this.checkExpressionErrors(refDestructuringErrors, true);
      this.yieldPos = oldYieldPos || this.yieldPos;
      this.awaitPos = oldAwaitPos || this.awaitPos;
      this.awaitIdentPos = oldAwaitIdentPos || this.awaitIdentPos;
      var node$1 = this.startNodeAt(startPos, startLoc);
      node$1.callee = base;
      node$1.arguments = exprList;
      if (optionalSupported) {
        node$1.optional = optional;
      }
      base = this.finishNode(node$1, "CallExpression");
    } else if (this.type === types$1.backQuote) {
      if (optional || optionalChained) {
        this.raise(this.start, "Optional chaining cannot appear in the tag of tagged template expressions");
      }
      var node$2 = this.startNodeAt(startPos, startLoc);
      node$2.tag = base;
      node$2.quasi = this.parseTemplate({ isTagged: true });
      base = this.finishNode(node$2, "TaggedTemplateExpression");
    }
    return base;
  };
  pp$5.parseExprAtom = function(refDestructuringErrors, forInit, forNew) {
    if (this.type === types$1.slash) {
      this.readRegexp();
    }
    var node, canBeArrow = this.potentialArrowAt === this.start;
    switch (this.type) {
      case types$1._super:
        if (!this.allowSuper) {
          this.raise(this.start, "'super' keyword outside a method");
        }
        node = this.startNode();
        this.next();
        if (this.type === types$1.parenL && !this.allowDirectSuper) {
          this.raise(node.start, "super() call outside constructor of a subclass");
        }
        if (this.type !== types$1.dot && this.type !== types$1.bracketL && this.type !== types$1.parenL) {
          this.unexpected();
        }
        return this.finishNode(node, "Super");
      case types$1._this:
        node = this.startNode();
        this.next();
        return this.finishNode(node, "ThisExpression");
      case types$1.name:
        var startPos = this.start, startLoc = this.startLoc, containsEsc = this.containsEsc;
        var id = this.parseIdent(false);
        if (this.options.ecmaVersion >= 8 && !containsEsc && id.name === "async" && !this.canInsertSemicolon() && this.eat(types$1._function)) {
          this.overrideContext(types.f_expr);
          return this.parseFunction(this.startNodeAt(startPos, startLoc), 0, false, true, forInit);
        }
        if (canBeArrow && !this.canInsertSemicolon()) {
          if (this.eat(types$1.arrow)) {
            return this.parseArrowExpression(this.startNodeAt(startPos, startLoc), [id], false, forInit);
          }
          if (this.options.ecmaVersion >= 8 && id.name === "async" && this.type === types$1.name && !containsEsc && (!this.potentialArrowInForAwait || this.value !== "of" || this.containsEsc)) {
            id = this.parseIdent(false);
            if (this.canInsertSemicolon() || !this.eat(types$1.arrow)) {
              this.unexpected();
            }
            return this.parseArrowExpression(this.startNodeAt(startPos, startLoc), [id], true, forInit);
          }
        }
        return id;
      case types$1.regexp:
        var value = this.value;
        node = this.parseLiteral(value.value);
        node.regex = { pattern: value.pattern, flags: value.flags };
        return node;
      case types$1.num:
      case types$1.string:
        return this.parseLiteral(this.value);
      case types$1._null:
      case types$1._true:
      case types$1._false:
        node = this.startNode();
        node.value = this.type === types$1._null ? null : this.type === types$1._true;
        node.raw = this.type.keyword;
        this.next();
        return this.finishNode(node, "Literal");
      case types$1.parenL:
        var start = this.start, expr = this.parseParenAndDistinguishExpression(canBeArrow, forInit);
        if (refDestructuringErrors) {
          if (refDestructuringErrors.parenthesizedAssign < 0 && !this.isSimpleAssignTarget(expr)) {
            refDestructuringErrors.parenthesizedAssign = start;
          }
          if (refDestructuringErrors.parenthesizedBind < 0) {
            refDestructuringErrors.parenthesizedBind = start;
          }
        }
        return expr;
      case types$1.bracketL:
        node = this.startNode();
        this.next();
        node.elements = this.parseExprList(types$1.bracketR, true, true, refDestructuringErrors);
        return this.finishNode(node, "ArrayExpression");
      case types$1.braceL:
        this.overrideContext(types.b_expr);
        return this.parseObj(false, refDestructuringErrors);
      case types$1._function:
        node = this.startNode();
        this.next();
        return this.parseFunction(node, 0);
      case types$1._class:
        return this.parseClass(this.startNode(), false);
      case types$1._new:
        return this.parseNew();
      case types$1.backQuote:
        return this.parseTemplate();
      case types$1._import:
        if (this.options.ecmaVersion >= 11) {
          return this.parseExprImport(forNew);
        } else {
          return this.unexpected();
        }
      default:
        return this.parseExprAtomDefault();
    }
  };
  pp$5.parseExprAtomDefault = function() {
    this.unexpected();
  };
  pp$5.parseExprImport = function(forNew) {
    var node = this.startNode();
    if (this.containsEsc) {
      this.raiseRecoverable(this.start, "Escape sequence in keyword import");
    }
    this.next();
    if (this.type === types$1.parenL && !forNew) {
      return this.parseDynamicImport(node);
    } else if (this.type === types$1.dot) {
      var meta = this.startNodeAt(node.start, node.loc && node.loc.start);
      meta.name = "import";
      node.meta = this.finishNode(meta, "Identifier");
      return this.parseImportMeta(node);
    } else {
      this.unexpected();
    }
  };
  pp$5.parseDynamicImport = function(node) {
    this.next();
    node.source = this.parseMaybeAssign();
    if (this.options.ecmaVersion >= 16) {
      if (!this.eat(types$1.parenR)) {
        this.expect(types$1.comma);
        if (!this.afterTrailingComma(types$1.parenR)) {
          node.options = this.parseMaybeAssign();
          if (!this.eat(types$1.parenR)) {
            this.expect(types$1.comma);
            if (!this.afterTrailingComma(types$1.parenR)) {
              this.unexpected();
            }
          }
        } else {
          node.options = null;
        }
      } else {
        node.options = null;
      }
    } else {
      if (!this.eat(types$1.parenR)) {
        var errorPos = this.start;
        if (this.eat(types$1.comma) && this.eat(types$1.parenR)) {
          this.raiseRecoverable(errorPos, "Trailing comma is not allowed in import()");
        } else {
          this.unexpected(errorPos);
        }
      }
    }
    return this.finishNode(node, "ImportExpression");
  };
  pp$5.parseImportMeta = function(node) {
    this.next();
    var containsEsc = this.containsEsc;
    node.property = this.parseIdent(true);
    if (node.property.name !== "meta") {
      this.raiseRecoverable(node.property.start, "The only valid meta property for import is 'import.meta'");
    }
    if (containsEsc) {
      this.raiseRecoverable(node.start, "'import.meta' must not contain escaped characters");
    }
    if (this.options.sourceType !== "module" && !this.options.allowImportExportEverywhere) {
      this.raiseRecoverable(node.start, "Cannot use 'import.meta' outside a module");
    }
    return this.finishNode(node, "MetaProperty");
  };
  pp$5.parseLiteral = function(value) {
    var node = this.startNode();
    node.value = value;
    node.raw = this.input.slice(this.start, this.end);
    if (node.raw.charCodeAt(node.raw.length - 1) === 110) {
      node.bigint = node.value != null ? node.value.toString() : node.raw.slice(0, -1).replace(/_/g, "");
    }
    this.next();
    return this.finishNode(node, "Literal");
  };
  pp$5.parseParenExpression = function() {
    this.expect(types$1.parenL);
    var val = this.parseExpression();
    this.expect(types$1.parenR);
    return val;
  };
  pp$5.shouldParseArrow = function(exprList) {
    return !this.canInsertSemicolon();
  };
  pp$5.parseParenAndDistinguishExpression = function(canBeArrow, forInit) {
    var startPos = this.start, startLoc = this.startLoc, val, allowTrailingComma = this.options.ecmaVersion >= 8;
    if (this.options.ecmaVersion >= 6) {
      this.next();
      var innerStartPos = this.start, innerStartLoc = this.startLoc;
      var exprList = [], first = true, lastIsComma = false;
      var refDestructuringErrors = new DestructuringErrors(), oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, spreadStart;
      this.yieldPos = 0;
      this.awaitPos = 0;
      while (this.type !== types$1.parenR) {
        first ? first = false : this.expect(types$1.comma);
        if (allowTrailingComma && this.afterTrailingComma(types$1.parenR, true)) {
          lastIsComma = true;
          break;
        } else if (this.type === types$1.ellipsis) {
          spreadStart = this.start;
          exprList.push(this.parseParenItem(this.parseRestBinding()));
          if (this.type === types$1.comma) {
            this.raiseRecoverable(
              this.start,
              "Comma is not permitted after the rest element"
            );
          }
          break;
        } else {
          exprList.push(this.parseMaybeAssign(false, refDestructuringErrors, this.parseParenItem));
        }
      }
      var innerEndPos = this.lastTokEnd, innerEndLoc = this.lastTokEndLoc;
      this.expect(types$1.parenR);
      if (canBeArrow && this.shouldParseArrow(exprList) && this.eat(types$1.arrow)) {
        this.checkPatternErrors(refDestructuringErrors, false);
        this.checkYieldAwaitInDefaultParams();
        this.yieldPos = oldYieldPos;
        this.awaitPos = oldAwaitPos;
        return this.parseParenArrowList(startPos, startLoc, exprList, forInit);
      }
      if (!exprList.length || lastIsComma) {
        this.unexpected(this.lastTokStart);
      }
      if (spreadStart) {
        this.unexpected(spreadStart);
      }
      this.checkExpressionErrors(refDestructuringErrors, true);
      this.yieldPos = oldYieldPos || this.yieldPos;
      this.awaitPos = oldAwaitPos || this.awaitPos;
      if (exprList.length > 1) {
        val = this.startNodeAt(innerStartPos, innerStartLoc);
        val.expressions = exprList;
        this.finishNodeAt(val, "SequenceExpression", innerEndPos, innerEndLoc);
      } else {
        val = exprList[0];
      }
    } else {
      val = this.parseParenExpression();
    }
    if (this.options.preserveParens) {
      var par = this.startNodeAt(startPos, startLoc);
      par.expression = val;
      return this.finishNode(par, "ParenthesizedExpression");
    } else {
      return val;
    }
  };
  pp$5.parseParenItem = function(item) {
    return item;
  };
  pp$5.parseParenArrowList = function(startPos, startLoc, exprList, forInit) {
    return this.parseArrowExpression(this.startNodeAt(startPos, startLoc), exprList, false, forInit);
  };
  var empty = [];
  pp$5.parseNew = function() {
    if (this.containsEsc) {
      this.raiseRecoverable(this.start, "Escape sequence in keyword new");
    }
    var node = this.startNode();
    this.next();
    if (this.options.ecmaVersion >= 6 && this.type === types$1.dot) {
      var meta = this.startNodeAt(node.start, node.loc && node.loc.start);
      meta.name = "new";
      node.meta = this.finishNode(meta, "Identifier");
      this.next();
      var containsEsc = this.containsEsc;
      node.property = this.parseIdent(true);
      if (node.property.name !== "target") {
        this.raiseRecoverable(node.property.start, "The only valid meta property for new is 'new.target'");
      }
      if (containsEsc) {
        this.raiseRecoverable(node.start, "'new.target' must not contain escaped characters");
      }
      if (!this.allowNewDotTarget) {
        this.raiseRecoverable(node.start, "'new.target' can only be used in functions and class static block");
      }
      return this.finishNode(node, "MetaProperty");
    }
    var startPos = this.start, startLoc = this.startLoc;
    node.callee = this.parseSubscripts(this.parseExprAtom(null, false, true), startPos, startLoc, true, false);
    if (node.callee.type === "Super") {
      this.raiseRecoverable(startPos, "Invalid use of 'super'");
    }
    if (this.eat(types$1.parenL)) {
      node.arguments = this.parseExprList(types$1.parenR, this.options.ecmaVersion >= 8, false);
    } else {
      node.arguments = empty;
    }
    return this.finishNode(node, "NewExpression");
  };
  pp$5.parseTemplateElement = function(ref2) {
    var isTagged = ref2.isTagged;
    var elem = this.startNode();
    if (this.type === types$1.invalidTemplate) {
      if (!isTagged) {
        this.raiseRecoverable(this.start, "Bad escape sequence in untagged template literal");
      }
      elem.value = {
        raw: this.value.replace(/\r\n?/g, "\n"),
        cooked: null
      };
    } else {
      elem.value = {
        raw: this.input.slice(this.start, this.end).replace(/\r\n?/g, "\n"),
        cooked: this.value
      };
    }
    this.next();
    elem.tail = this.type === types$1.backQuote;
    return this.finishNode(elem, "TemplateElement");
  };
  pp$5.parseTemplate = function(ref2) {
    if (ref2 === void 0) ref2 = {};
    var isTagged = ref2.isTagged;
    if (isTagged === void 0) isTagged = false;
    var node = this.startNode();
    this.next();
    node.expressions = [];
    var curElt = this.parseTemplateElement({ isTagged });
    node.quasis = [curElt];
    while (!curElt.tail) {
      if (this.type === types$1.eof) {
        this.raise(this.pos, "Unterminated template literal");
      }
      this.expect(types$1.dollarBraceL);
      node.expressions.push(this.parseExpression());
      this.expect(types$1.braceR);
      node.quasis.push(curElt = this.parseTemplateElement({ isTagged }));
    }
    this.next();
    return this.finishNode(node, "TemplateLiteral");
  };
  pp$5.isAsyncProp = function(prop) {
    return !prop.computed && prop.key.type === "Identifier" && prop.key.name === "async" && (this.type === types$1.name || this.type === types$1.num || this.type === types$1.string || this.type === types$1.bracketL || this.type.keyword || this.options.ecmaVersion >= 9 && this.type === types$1.star) && !lineBreak.test(this.input.slice(this.lastTokEnd, this.start));
  };
  pp$5.parseObj = function(isPattern, refDestructuringErrors) {
    var node = this.startNode(), first = true, propHash = {};
    node.properties = [];
    this.next();
    while (!this.eat(types$1.braceR)) {
      if (!first) {
        this.expect(types$1.comma);
        if (this.options.ecmaVersion >= 5 && this.afterTrailingComma(types$1.braceR)) {
          break;
        }
      } else {
        first = false;
      }
      var prop = this.parseProperty(isPattern, refDestructuringErrors);
      if (!isPattern) {
        this.checkPropClash(prop, propHash, refDestructuringErrors);
      }
      node.properties.push(prop);
    }
    return this.finishNode(node, isPattern ? "ObjectPattern" : "ObjectExpression");
  };
  pp$5.parseProperty = function(isPattern, refDestructuringErrors) {
    var prop = this.startNode(), isGenerator, isAsync, startPos, startLoc;
    if (this.options.ecmaVersion >= 9 && this.eat(types$1.ellipsis)) {
      if (isPattern) {
        prop.argument = this.parseIdent(false);
        if (this.type === types$1.comma) {
          this.raiseRecoverable(this.start, "Comma is not permitted after the rest element");
        }
        return this.finishNode(prop, "RestElement");
      }
      prop.argument = this.parseMaybeAssign(false, refDestructuringErrors);
      if (this.type === types$1.comma && refDestructuringErrors && refDestructuringErrors.trailingComma < 0) {
        refDestructuringErrors.trailingComma = this.start;
      }
      return this.finishNode(prop, "SpreadElement");
    }
    if (this.options.ecmaVersion >= 6) {
      prop.method = false;
      prop.shorthand = false;
      if (isPattern || refDestructuringErrors) {
        startPos = this.start;
        startLoc = this.startLoc;
      }
      if (!isPattern) {
        isGenerator = this.eat(types$1.star);
      }
    }
    var containsEsc = this.containsEsc;
    this.parsePropertyName(prop);
    if (!isPattern && !containsEsc && this.options.ecmaVersion >= 8 && !isGenerator && this.isAsyncProp(prop)) {
      isAsync = true;
      isGenerator = this.options.ecmaVersion >= 9 && this.eat(types$1.star);
      this.parsePropertyName(prop);
    } else {
      isAsync = false;
    }
    this.parsePropertyValue(prop, isPattern, isGenerator, isAsync, startPos, startLoc, refDestructuringErrors, containsEsc);
    return this.finishNode(prop, "Property");
  };
  pp$5.parseGetterSetter = function(prop) {
    var kind = prop.key.name;
    this.parsePropertyName(prop);
    prop.value = this.parseMethod(false);
    prop.kind = kind;
    var paramCount = prop.kind === "get" ? 0 : 1;
    if (prop.value.params.length !== paramCount) {
      var start = prop.value.start;
      if (prop.kind === "get") {
        this.raiseRecoverable(start, "getter should have no params");
      } else {
        this.raiseRecoverable(start, "setter should have exactly one param");
      }
    } else {
      if (prop.kind === "set" && prop.value.params[0].type === "RestElement") {
        this.raiseRecoverable(prop.value.params[0].start, "Setter cannot use rest params");
      }
    }
  };
  pp$5.parsePropertyValue = function(prop, isPattern, isGenerator, isAsync, startPos, startLoc, refDestructuringErrors, containsEsc) {
    if ((isGenerator || isAsync) && this.type === types$1.colon) {
      this.unexpected();
    }
    if (this.eat(types$1.colon)) {
      prop.value = isPattern ? this.parseMaybeDefault(this.start, this.startLoc) : this.parseMaybeAssign(false, refDestructuringErrors);
      prop.kind = "init";
    } else if (this.options.ecmaVersion >= 6 && this.type === types$1.parenL) {
      if (isPattern) {
        this.unexpected();
      }
      prop.method = true;
      prop.value = this.parseMethod(isGenerator, isAsync);
      prop.kind = "init";
    } else if (!isPattern && !containsEsc && this.options.ecmaVersion >= 5 && !prop.computed && prop.key.type === "Identifier" && (prop.key.name === "get" || prop.key.name === "set") && (this.type !== types$1.comma && this.type !== types$1.braceR && this.type !== types$1.eq)) {
      if (isGenerator || isAsync) {
        this.unexpected();
      }
      this.parseGetterSetter(prop);
    } else if (this.options.ecmaVersion >= 6 && !prop.computed && prop.key.type === "Identifier") {
      if (isGenerator || isAsync) {
        this.unexpected();
      }
      this.checkUnreserved(prop.key);
      if (prop.key.name === "await" && !this.awaitIdentPos) {
        this.awaitIdentPos = startPos;
      }
      if (isPattern) {
        prop.value = this.parseMaybeDefault(startPos, startLoc, this.copyNode(prop.key));
      } else if (this.type === types$1.eq && refDestructuringErrors) {
        if (refDestructuringErrors.shorthandAssign < 0) {
          refDestructuringErrors.shorthandAssign = this.start;
        }
        prop.value = this.parseMaybeDefault(startPos, startLoc, this.copyNode(prop.key));
      } else {
        prop.value = this.copyNode(prop.key);
      }
      prop.kind = "init";
      prop.shorthand = true;
    } else {
      this.unexpected();
    }
  };
  pp$5.parsePropertyName = function(prop) {
    if (this.options.ecmaVersion >= 6) {
      if (this.eat(types$1.bracketL)) {
        prop.computed = true;
        prop.key = this.parseMaybeAssign();
        this.expect(types$1.bracketR);
        return prop.key;
      } else {
        prop.computed = false;
      }
    }
    return prop.key = this.type === types$1.num || this.type === types$1.string ? this.parseExprAtom() : this.parseIdent(this.options.allowReserved !== "never");
  };
  pp$5.initFunction = function(node) {
    node.id = null;
    if (this.options.ecmaVersion >= 6) {
      node.generator = node.expression = false;
    }
    if (this.options.ecmaVersion >= 8) {
      node.async = false;
    }
  };
  pp$5.parseMethod = function(isGenerator, isAsync, allowDirectSuper) {
    var node = this.startNode(), oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, oldAwaitIdentPos = this.awaitIdentPos;
    this.initFunction(node);
    if (this.options.ecmaVersion >= 6) {
      node.generator = isGenerator;
    }
    if (this.options.ecmaVersion >= 8) {
      node.async = !!isAsync;
    }
    this.yieldPos = 0;
    this.awaitPos = 0;
    this.awaitIdentPos = 0;
    this.enterScope(functionFlags(isAsync, node.generator) | SCOPE_SUPER | (allowDirectSuper ? SCOPE_DIRECT_SUPER : 0));
    this.expect(types$1.parenL);
    node.params = this.parseBindingList(types$1.parenR, false, this.options.ecmaVersion >= 8);
    this.checkYieldAwaitInDefaultParams();
    this.parseFunctionBody(node, false, true, false);
    this.yieldPos = oldYieldPos;
    this.awaitPos = oldAwaitPos;
    this.awaitIdentPos = oldAwaitIdentPos;
    return this.finishNode(node, "FunctionExpression");
  };
  pp$5.parseArrowExpression = function(node, params, isAsync, forInit) {
    var oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, oldAwaitIdentPos = this.awaitIdentPos;
    this.enterScope(functionFlags(isAsync, false) | SCOPE_ARROW);
    this.initFunction(node);
    if (this.options.ecmaVersion >= 8) {
      node.async = !!isAsync;
    }
    this.yieldPos = 0;
    this.awaitPos = 0;
    this.awaitIdentPos = 0;
    node.params = this.toAssignableList(params, true);
    this.parseFunctionBody(node, true, false, forInit);
    this.yieldPos = oldYieldPos;
    this.awaitPos = oldAwaitPos;
    this.awaitIdentPos = oldAwaitIdentPos;
    return this.finishNode(node, "ArrowFunctionExpression");
  };
  pp$5.parseFunctionBody = function(node, isArrowFunction, isMethod, forInit) {
    var isExpression = isArrowFunction && this.type !== types$1.braceL;
    var oldStrict = this.strict, useStrict = false;
    if (isExpression) {
      node.body = this.parseMaybeAssign(forInit);
      node.expression = true;
      this.checkParams(node, false);
    } else {
      var nonSimple = this.options.ecmaVersion >= 7 && !this.isSimpleParamList(node.params);
      if (!oldStrict || nonSimple) {
        useStrict = this.strictDirective(this.end);
        if (useStrict && nonSimple) {
          this.raiseRecoverable(node.start, "Illegal 'use strict' directive in function with non-simple parameter list");
        }
      }
      var oldLabels = this.labels;
      this.labels = [];
      if (useStrict) {
        this.strict = true;
      }
      this.checkParams(node, !oldStrict && !useStrict && !isArrowFunction && !isMethod && this.isSimpleParamList(node.params));
      if (this.strict && node.id) {
        this.checkLValSimple(node.id, BIND_OUTSIDE);
      }
      node.body = this.parseBlock(false, void 0, useStrict && !oldStrict);
      node.expression = false;
      this.adaptDirectivePrologue(node.body.body);
      this.labels = oldLabels;
    }
    this.exitScope();
  };
  pp$5.isSimpleParamList = function(params) {
    for (var i = 0, list = params; i < list.length; i += 1) {
      var param = list[i];
      if (param.type !== "Identifier") {
        return false;
      }
    }
    return true;
  };
  pp$5.checkParams = function(node, allowDuplicates) {
    var nameHash = /* @__PURE__ */ Object.create(null);
    for (var i = 0, list = node.params; i < list.length; i += 1) {
      var param = list[i];
      this.checkLValInnerPattern(param, BIND_VAR, allowDuplicates ? null : nameHash);
    }
  };
  pp$5.parseExprList = function(close, allowTrailingComma, allowEmpty, refDestructuringErrors) {
    var elts = [], first = true;
    while (!this.eat(close)) {
      if (!first) {
        this.expect(types$1.comma);
        if (allowTrailingComma && this.afterTrailingComma(close)) {
          break;
        }
      } else {
        first = false;
      }
      var elt = void 0;
      if (allowEmpty && this.type === types$1.comma) {
        elt = null;
      } else if (this.type === types$1.ellipsis) {
        elt = this.parseSpread(refDestructuringErrors);
        if (refDestructuringErrors && this.type === types$1.comma && refDestructuringErrors.trailingComma < 0) {
          refDestructuringErrors.trailingComma = this.start;
        }
      } else {
        elt = this.parseMaybeAssign(false, refDestructuringErrors);
      }
      elts.push(elt);
    }
    return elts;
  };
  pp$5.checkUnreserved = function(ref2) {
    var start = ref2.start;
    var end = ref2.end;
    var name = ref2.name;
    if (this.inGenerator && name === "yield") {
      this.raiseRecoverable(start, "Cannot use 'yield' as identifier inside a generator");
    }
    if (this.inAsync && name === "await") {
      this.raiseRecoverable(start, "Cannot use 'await' as identifier inside an async function");
    }
    if (!(this.currentThisScope().flags & SCOPE_VAR) && name === "arguments") {
      this.raiseRecoverable(start, "Cannot use 'arguments' in class field initializer");
    }
    if (this.inClassStaticBlock && (name === "arguments" || name === "await")) {
      this.raise(start, "Cannot use " + name + " in class static initialization block");
    }
    if (this.keywords.test(name)) {
      this.raise(start, "Unexpected keyword '" + name + "'");
    }
    if (this.options.ecmaVersion < 6 && this.input.slice(start, end).indexOf("\\") !== -1) {
      return;
    }
    var re = this.strict ? this.reservedWordsStrict : this.reservedWords;
    if (re.test(name)) {
      if (!this.inAsync && name === "await") {
        this.raiseRecoverable(start, "Cannot use keyword 'await' outside an async function");
      }
      this.raiseRecoverable(start, "The keyword '" + name + "' is reserved");
    }
  };
  pp$5.parseIdent = function(liberal) {
    var node = this.parseIdentNode();
    this.next(!!liberal);
    this.finishNode(node, "Identifier");
    if (!liberal) {
      this.checkUnreserved(node);
      if (node.name === "await" && !this.awaitIdentPos) {
        this.awaitIdentPos = node.start;
      }
    }
    return node;
  };
  pp$5.parseIdentNode = function() {
    var node = this.startNode();
    if (this.type === types$1.name) {
      node.name = this.value;
    } else if (this.type.keyword) {
      node.name = this.type.keyword;
      if ((node.name === "class" || node.name === "function") && (this.lastTokEnd !== this.lastTokStart + 1 || this.input.charCodeAt(this.lastTokStart) !== 46)) {
        this.context.pop();
      }
      this.type = types$1.name;
    } else {
      this.unexpected();
    }
    return node;
  };
  pp$5.parsePrivateIdent = function() {
    var node = this.startNode();
    if (this.type === types$1.privateId) {
      node.name = this.value;
    } else {
      this.unexpected();
    }
    this.next();
    this.finishNode(node, "PrivateIdentifier");
    if (this.options.checkPrivateFields) {
      if (this.privateNameStack.length === 0) {
        this.raise(node.start, "Private field '#" + node.name + "' must be declared in an enclosing class");
      } else {
        this.privateNameStack[this.privateNameStack.length - 1].used.push(node);
      }
    }
    return node;
  };
  pp$5.parseYield = function(forInit) {
    if (!this.yieldPos) {
      this.yieldPos = this.start;
    }
    var node = this.startNode();
    this.next();
    if (this.type === types$1.semi || this.canInsertSemicolon() || this.type !== types$1.star && !this.type.startsExpr) {
      node.delegate = false;
      node.argument = null;
    } else {
      node.delegate = this.eat(types$1.star);
      node.argument = this.parseMaybeAssign(forInit);
    }
    return this.finishNode(node, "YieldExpression");
  };
  pp$5.parseAwait = function(forInit) {
    if (!this.awaitPos) {
      this.awaitPos = this.start;
    }
    var node = this.startNode();
    this.next();
    node.argument = this.parseMaybeUnary(null, true, false, forInit);
    return this.finishNode(node, "AwaitExpression");
  };
  var pp$4 = Parser.prototype;
  pp$4.raise = function(pos, message) {
    var loc = getLineInfo(this.input, pos);
    message += " (" + loc.line + ":" + loc.column + ")";
    if (this.sourceFile) {
      message += " in " + this.sourceFile;
    }
    var err = new SyntaxError(message);
    err.pos = pos;
    err.loc = loc;
    err.raisedAt = this.pos;
    throw err;
  };
  pp$4.raiseRecoverable = pp$4.raise;
  pp$4.curPosition = function() {
    if (this.options.locations) {
      return new Position(this.curLine, this.pos - this.lineStart);
    }
  };
  var pp$3 = Parser.prototype;
  var Scope = function Scope2(flags) {
    this.flags = flags;
    this.var = [];
    this.lexical = [];
    this.functions = [];
  };
  pp$3.enterScope = function(flags) {
    this.scopeStack.push(new Scope(flags));
  };
  pp$3.exitScope = function() {
    this.scopeStack.pop();
  };
  pp$3.treatFunctionsAsVarInScope = function(scope) {
    return scope.flags & SCOPE_FUNCTION || !this.inModule && scope.flags & SCOPE_TOP;
  };
  pp$3.declareName = function(name, bindingType, pos) {
    var redeclared = false;
    if (bindingType === BIND_LEXICAL) {
      var scope = this.currentScope();
      redeclared = scope.lexical.indexOf(name) > -1 || scope.functions.indexOf(name) > -1 || scope.var.indexOf(name) > -1;
      scope.lexical.push(name);
      if (this.inModule && scope.flags & SCOPE_TOP) {
        delete this.undefinedExports[name];
      }
    } else if (bindingType === BIND_SIMPLE_CATCH) {
      var scope$1 = this.currentScope();
      scope$1.lexical.push(name);
    } else if (bindingType === BIND_FUNCTION) {
      var scope$2 = this.currentScope();
      if (this.treatFunctionsAsVar) {
        redeclared = scope$2.lexical.indexOf(name) > -1;
      } else {
        redeclared = scope$2.lexical.indexOf(name) > -1 || scope$2.var.indexOf(name) > -1;
      }
      scope$2.functions.push(name);
    } else {
      for (var i = this.scopeStack.length - 1; i >= 0; --i) {
        var scope$3 = this.scopeStack[i];
        if (scope$3.lexical.indexOf(name) > -1 && !(scope$3.flags & SCOPE_SIMPLE_CATCH && scope$3.lexical[0] === name) || !this.treatFunctionsAsVarInScope(scope$3) && scope$3.functions.indexOf(name) > -1) {
          redeclared = true;
          break;
        }
        scope$3.var.push(name);
        if (this.inModule && scope$3.flags & SCOPE_TOP) {
          delete this.undefinedExports[name];
        }
        if (scope$3.flags & SCOPE_VAR) {
          break;
        }
      }
    }
    if (redeclared) {
      this.raiseRecoverable(pos, "Identifier '" + name + "' has already been declared");
    }
  };
  pp$3.checkLocalExport = function(id) {
    if (this.scopeStack[0].lexical.indexOf(id.name) === -1 && this.scopeStack[0].var.indexOf(id.name) === -1) {
      this.undefinedExports[id.name] = id;
    }
  };
  pp$3.currentScope = function() {
    return this.scopeStack[this.scopeStack.length - 1];
  };
  pp$3.currentVarScope = function() {
    for (var i = this.scopeStack.length - 1; ; i--) {
      var scope = this.scopeStack[i];
      if (scope.flags & (SCOPE_VAR | SCOPE_CLASS_FIELD_INIT | SCOPE_CLASS_STATIC_BLOCK)) {
        return scope;
      }
    }
  };
  pp$3.currentThisScope = function() {
    for (var i = this.scopeStack.length - 1; ; i--) {
      var scope = this.scopeStack[i];
      if (scope.flags & (SCOPE_VAR | SCOPE_CLASS_FIELD_INIT | SCOPE_CLASS_STATIC_BLOCK) && !(scope.flags & SCOPE_ARROW)) {
        return scope;
      }
    }
  };
  var Node = function Node2(parser, pos, loc) {
    this.type = "";
    this.start = pos;
    this.end = 0;
    if (parser.options.locations) {
      this.loc = new SourceLocation(parser, loc);
    }
    if (parser.options.directSourceFile) {
      this.sourceFile = parser.options.directSourceFile;
    }
    if (parser.options.ranges) {
      this.range = [pos, 0];
    }
  };
  var pp$2 = Parser.prototype;
  pp$2.startNode = function() {
    return new Node(this, this.start, this.startLoc);
  };
  pp$2.startNodeAt = function(pos, loc) {
    return new Node(this, pos, loc);
  };
  function finishNodeAt(node, type, pos, loc) {
    node.type = type;
    node.end = pos;
    if (this.options.locations) {
      node.loc.end = loc;
    }
    if (this.options.ranges) {
      node.range[1] = pos;
    }
    return node;
  }
  pp$2.finishNode = function(node, type) {
    return finishNodeAt.call(this, node, type, this.lastTokEnd, this.lastTokEndLoc);
  };
  pp$2.finishNodeAt = function(node, type, pos, loc) {
    return finishNodeAt.call(this, node, type, pos, loc);
  };
  pp$2.copyNode = function(node) {
    var newNode = new Node(this, node.start, this.startLoc);
    for (var prop in node) {
      newNode[prop] = node[prop];
    }
    return newNode;
  };
  var scriptValuesAddedInUnicode = "Berf Beria_Erfe Gara Garay Gukh Gurung_Khema Hrkt Katakana_Or_Hiragana Kawi Kirat_Rai Krai Nag_Mundari Nagm Ol_Onal Onao Sidetic Sidt Sunu Sunuwar Tai_Yo Tayo Todhri Todr Tolong_Siki Tols Tulu_Tigalari Tutg Unknown Zzzz";
  var ecma9BinaryProperties = "ASCII ASCII_Hex_Digit AHex Alphabetic Alpha Any Assigned Bidi_Control Bidi_C Bidi_Mirrored Bidi_M Case_Ignorable CI Cased Changes_When_Casefolded CWCF Changes_When_Casemapped CWCM Changes_When_Lowercased CWL Changes_When_NFKC_Casefolded CWKCF Changes_When_Titlecased CWT Changes_When_Uppercased CWU Dash Default_Ignorable_Code_Point DI Deprecated Dep Diacritic Dia Emoji Emoji_Component Emoji_Modifier Emoji_Modifier_Base Emoji_Presentation Extender Ext Grapheme_Base Gr_Base Grapheme_Extend Gr_Ext Hex_Digit Hex IDS_Binary_Operator IDSB IDS_Trinary_Operator IDST ID_Continue IDC ID_Start IDS Ideographic Ideo Join_Control Join_C Logical_Order_Exception LOE Lowercase Lower Math Noncharacter_Code_Point NChar Pattern_Syntax Pat_Syn Pattern_White_Space Pat_WS Quotation_Mark QMark Radical Regional_Indicator RI Sentence_Terminal STerm Soft_Dotted SD Terminal_Punctuation Term Unified_Ideograph UIdeo Uppercase Upper Variation_Selector VS White_Space space XID_Continue XIDC XID_Start XIDS";
  var ecma10BinaryProperties = ecma9BinaryProperties + " Extended_Pictographic";
  var ecma11BinaryProperties = ecma10BinaryProperties;
  var ecma12BinaryProperties = ecma11BinaryProperties + " EBase EComp EMod EPres ExtPict";
  var ecma13BinaryProperties = ecma12BinaryProperties;
  var ecma14BinaryProperties = ecma13BinaryProperties;
  var unicodeBinaryProperties = {
    9: ecma9BinaryProperties,
    10: ecma10BinaryProperties,
    11: ecma11BinaryProperties,
    12: ecma12BinaryProperties,
    13: ecma13BinaryProperties,
    14: ecma14BinaryProperties
  };
  var ecma14BinaryPropertiesOfStrings = "Basic_Emoji Emoji_Keycap_Sequence RGI_Emoji_Modifier_Sequence RGI_Emoji_Flag_Sequence RGI_Emoji_Tag_Sequence RGI_Emoji_ZWJ_Sequence RGI_Emoji";
  var unicodeBinaryPropertiesOfStrings = {
    9: "",
    10: "",
    11: "",
    12: "",
    13: "",
    14: ecma14BinaryPropertiesOfStrings
  };
  var unicodeGeneralCategoryValues = "Cased_Letter LC Close_Punctuation Pe Connector_Punctuation Pc Control Cc cntrl Currency_Symbol Sc Dash_Punctuation Pd Decimal_Number Nd digit Enclosing_Mark Me Final_Punctuation Pf Format Cf Initial_Punctuation Pi Letter L Letter_Number Nl Line_Separator Zl Lowercase_Letter Ll Mark M Combining_Mark Math_Symbol Sm Modifier_Letter Lm Modifier_Symbol Sk Nonspacing_Mark Mn Number N Open_Punctuation Ps Other C Other_Letter Lo Other_Number No Other_Punctuation Po Other_Symbol So Paragraph_Separator Zp Private_Use Co Punctuation P punct Separator Z Space_Separator Zs Spacing_Mark Mc Surrogate Cs Symbol S Titlecase_Letter Lt Unassigned Cn Uppercase_Letter Lu";
  var ecma9ScriptValues = "Adlam Adlm Ahom Anatolian_Hieroglyphs Hluw Arabic Arab Armenian Armn Avestan Avst Balinese Bali Bamum Bamu Bassa_Vah Bass Batak Batk Bengali Beng Bhaiksuki Bhks Bopomofo Bopo Brahmi Brah Braille Brai Buginese Bugi Buhid Buhd Canadian_Aboriginal Cans Carian Cari Caucasian_Albanian Aghb Chakma Cakm Cham Cham Cherokee Cher Common Zyyy Coptic Copt Qaac Cuneiform Xsux Cypriot Cprt Cyrillic Cyrl Deseret Dsrt Devanagari Deva Duployan Dupl Egyptian_Hieroglyphs Egyp Elbasan Elba Ethiopic Ethi Georgian Geor Glagolitic Glag Gothic Goth Grantha Gran Greek Grek Gujarati Gujr Gurmukhi Guru Han Hani Hangul Hang Hanunoo Hano Hatran Hatr Hebrew Hebr Hiragana Hira Imperial_Aramaic Armi Inherited Zinh Qaai Inscriptional_Pahlavi Phli Inscriptional_Parthian Prti Javanese Java Kaithi Kthi Kannada Knda Katakana Kana Kayah_Li Kali Kharoshthi Khar Khmer Khmr Khojki Khoj Khudawadi Sind Lao Laoo Latin Latn Lepcha Lepc Limbu Limb Linear_A Lina Linear_B Linb Lisu Lisu Lycian Lyci Lydian Lydi Mahajani Mahj Malayalam Mlym Mandaic Mand Manichaean Mani Marchen Marc Masaram_Gondi Gonm Meetei_Mayek Mtei Mende_Kikakui Mend Meroitic_Cursive Merc Meroitic_Hieroglyphs Mero Miao Plrd Modi Mongolian Mong Mro Mroo Multani Mult Myanmar Mymr Nabataean Nbat New_Tai_Lue Talu Newa Newa Nko Nkoo Nushu Nshu Ogham Ogam Ol_Chiki Olck Old_Hungarian Hung Old_Italic Ital Old_North_Arabian Narb Old_Permic Perm Old_Persian Xpeo Old_South_Arabian Sarb Old_Turkic Orkh Oriya Orya Osage Osge Osmanya Osma Pahawh_Hmong Hmng Palmyrene Palm Pau_Cin_Hau Pauc Phags_Pa Phag Phoenician Phnx Psalter_Pahlavi Phlp Rejang Rjng Runic Runr Samaritan Samr Saurashtra Saur Sharada Shrd Shavian Shaw Siddham Sidd SignWriting Sgnw Sinhala Sinh Sora_Sompeng Sora Soyombo Soyo Sundanese Sund Syloti_Nagri Sylo Syriac Syrc Tagalog Tglg Tagbanwa Tagb Tai_Le Tale Tai_Tham Lana Tai_Viet Tavt Takri Takr Tamil Taml Tangut Tang Telugu Telu Thaana Thaa Thai Thai Tibetan Tibt Tifinagh Tfng Tirhuta Tirh Ugaritic Ugar Vai Vaii Warang_Citi Wara Yi Yiii Zanabazar_Square Zanb";
  var ecma10ScriptValues = ecma9ScriptValues + " Dogra Dogr Gunjala_Gondi Gong Hanifi_Rohingya Rohg Makasar Maka Medefaidrin Medf Old_Sogdian Sogo Sogdian Sogd";
  var ecma11ScriptValues = ecma10ScriptValues + " Elymaic Elym Nandinagari Nand Nyiakeng_Puachue_Hmong Hmnp Wancho Wcho";
  var ecma12ScriptValues = ecma11ScriptValues + " Chorasmian Chrs Diak Dives_Akuru Khitan_Small_Script Kits Yezi Yezidi";
  var ecma13ScriptValues = ecma12ScriptValues + " Cypro_Minoan Cpmn Old_Uyghur Ougr Tangsa Tnsa Toto Vithkuqi Vith";
  var ecma14ScriptValues = ecma13ScriptValues + " " + scriptValuesAddedInUnicode;
  var unicodeScriptValues = {
    9: ecma9ScriptValues,
    10: ecma10ScriptValues,
    11: ecma11ScriptValues,
    12: ecma12ScriptValues,
    13: ecma13ScriptValues,
    14: ecma14ScriptValues
  };
  var data = {};
  function buildUnicodeData(ecmaVersion) {
    var d = data[ecmaVersion] = {
      binary: wordsRegexp(unicodeBinaryProperties[ecmaVersion] + " " + unicodeGeneralCategoryValues),
      binaryOfStrings: wordsRegexp(unicodeBinaryPropertiesOfStrings[ecmaVersion]),
      nonBinary: {
        General_Category: wordsRegexp(unicodeGeneralCategoryValues),
        Script: wordsRegexp(unicodeScriptValues[ecmaVersion])
      }
    };
    d.nonBinary.Script_Extensions = d.nonBinary.Script;
    d.nonBinary.gc = d.nonBinary.General_Category;
    d.nonBinary.sc = d.nonBinary.Script;
    d.nonBinary.scx = d.nonBinary.Script_Extensions;
  }
  for (i = 0, list = [9, 10, 11, 12, 13, 14]; i < list.length; i += 1) {
    ecmaVersion = list[i];
    buildUnicodeData(ecmaVersion);
  }
  var ecmaVersion;
  var i;
  var list;
  var pp$1 = Parser.prototype;
  var BranchID = function BranchID2(parent, base) {
    this.parent = parent;
    this.base = base || this;
  };
  BranchID.prototype.separatedFrom = function separatedFrom(alt) {
    for (var self = this; self; self = self.parent) {
      for (var other = alt; other; other = other.parent) {
        if (self.base === other.base && self !== other) {
          return true;
        }
      }
    }
    return false;
  };
  BranchID.prototype.sibling = function sibling() {
    return new BranchID(this.parent, this.base);
  };
  var RegExpValidationState = function RegExpValidationState2(parser) {
    this.parser = parser;
    this.validFlags = "gim" + (parser.options.ecmaVersion >= 6 ? "uy" : "") + (parser.options.ecmaVersion >= 9 ? "s" : "") + (parser.options.ecmaVersion >= 13 ? "d" : "") + (parser.options.ecmaVersion >= 15 ? "v" : "");
    this.unicodeProperties = data[parser.options.ecmaVersion >= 14 ? 14 : parser.options.ecmaVersion];
    this.source = "";
    this.flags = "";
    this.start = 0;
    this.switchU = false;
    this.switchV = false;
    this.switchN = false;
    this.pos = 0;
    this.lastIntValue = 0;
    this.lastStringValue = "";
    this.lastAssertionIsQuantifiable = false;
    this.numCapturingParens = 0;
    this.maxBackReference = 0;
    this.groupNames = /* @__PURE__ */ Object.create(null);
    this.backReferenceNames = [];
    this.branchID = null;
  };
  RegExpValidationState.prototype.reset = function reset(start, pattern, flags) {
    var unicodeSets = flags.indexOf("v") !== -1;
    var unicode = flags.indexOf("u") !== -1;
    this.start = start | 0;
    this.source = pattern + "";
    this.flags = flags;
    if (unicodeSets && this.parser.options.ecmaVersion >= 15) {
      this.switchU = true;
      this.switchV = true;
      this.switchN = true;
    } else {
      this.switchU = unicode && this.parser.options.ecmaVersion >= 6;
      this.switchV = false;
      this.switchN = unicode && this.parser.options.ecmaVersion >= 9;
    }
  };
  RegExpValidationState.prototype.raise = function raise(message) {
    this.parser.raiseRecoverable(this.start, "Invalid regular expression: /" + this.source + "/: " + message);
  };
  RegExpValidationState.prototype.at = function at(i, forceU) {
    if (forceU === void 0) forceU = false;
    var s = this.source;
    var l = s.length;
    if (i >= l) {
      return -1;
    }
    var c = s.charCodeAt(i);
    if (!(forceU || this.switchU) || c <= 55295 || c >= 57344 || i + 1 >= l) {
      return c;
    }
    var next = s.charCodeAt(i + 1);
    return next >= 56320 && next <= 57343 ? (c << 10) + next - 56613888 : c;
  };
  RegExpValidationState.prototype.nextIndex = function nextIndex(i, forceU) {
    if (forceU === void 0) forceU = false;
    var s = this.source;
    var l = s.length;
    if (i >= l) {
      return l;
    }
    var c = s.charCodeAt(i), next;
    if (!(forceU || this.switchU) || c <= 55295 || c >= 57344 || i + 1 >= l || (next = s.charCodeAt(i + 1)) < 56320 || next > 57343) {
      return i + 1;
    }
    return i + 2;
  };
  RegExpValidationState.prototype.current = function current(forceU) {
    if (forceU === void 0) forceU = false;
    return this.at(this.pos, forceU);
  };
  RegExpValidationState.prototype.lookahead = function lookahead(forceU) {
    if (forceU === void 0) forceU = false;
    return this.at(this.nextIndex(this.pos, forceU), forceU);
  };
  RegExpValidationState.prototype.advance = function advance(forceU) {
    if (forceU === void 0) forceU = false;
    this.pos = this.nextIndex(this.pos, forceU);
  };
  RegExpValidationState.prototype.eat = function eat(ch, forceU) {
    if (forceU === void 0) forceU = false;
    if (this.current(forceU) === ch) {
      this.advance(forceU);
      return true;
    }
    return false;
  };
  RegExpValidationState.prototype.eatChars = function eatChars(chs, forceU) {
    if (forceU === void 0) forceU = false;
    var pos = this.pos;
    for (var i = 0, list = chs; i < list.length; i += 1) {
      var ch = list[i];
      var current2 = this.at(pos, forceU);
      if (current2 === -1 || current2 !== ch) {
        return false;
      }
      pos = this.nextIndex(pos, forceU);
    }
    this.pos = pos;
    return true;
  };
  pp$1.validateRegExpFlags = function(state2) {
    var validFlags = state2.validFlags;
    var flags = state2.flags;
    var u = false;
    var v = false;
    for (var i = 0; i < flags.length; i++) {
      var flag = flags.charAt(i);
      if (validFlags.indexOf(flag) === -1) {
        this.raise(state2.start, "Invalid regular expression flag");
      }
      if (flags.indexOf(flag, i + 1) > -1) {
        this.raise(state2.start, "Duplicate regular expression flag");
      }
      if (flag === "u") {
        u = true;
      }
      if (flag === "v") {
        v = true;
      }
    }
    if (this.options.ecmaVersion >= 15 && u && v) {
      this.raise(state2.start, "Invalid regular expression flag");
    }
  };
  function hasProp(obj) {
    for (var _ in obj) {
      return true;
    }
    return false;
  }
  pp$1.validateRegExpPattern = function(state2) {
    this.regexp_pattern(state2);
    if (!state2.switchN && this.options.ecmaVersion >= 9 && hasProp(state2.groupNames)) {
      state2.switchN = true;
      this.regexp_pattern(state2);
    }
  };
  pp$1.regexp_pattern = function(state2) {
    state2.pos = 0;
    state2.lastIntValue = 0;
    state2.lastStringValue = "";
    state2.lastAssertionIsQuantifiable = false;
    state2.numCapturingParens = 0;
    state2.maxBackReference = 0;
    state2.groupNames = /* @__PURE__ */ Object.create(null);
    state2.backReferenceNames.length = 0;
    state2.branchID = null;
    this.regexp_disjunction(state2);
    if (state2.pos !== state2.source.length) {
      if (state2.eat(
        41
        /* ) */
      )) {
        state2.raise("Unmatched ')'");
      }
      if (state2.eat(
        93
        /* ] */
      ) || state2.eat(
        125
        /* } */
      )) {
        state2.raise("Lone quantifier brackets");
      }
    }
    if (state2.maxBackReference > state2.numCapturingParens) {
      state2.raise("Invalid escape");
    }
    for (var i = 0, list = state2.backReferenceNames; i < list.length; i += 1) {
      var name = list[i];
      if (!state2.groupNames[name]) {
        state2.raise("Invalid named capture referenced");
      }
    }
  };
  pp$1.regexp_disjunction = function(state2) {
    var trackDisjunction = this.options.ecmaVersion >= 16;
    if (trackDisjunction) {
      state2.branchID = new BranchID(state2.branchID, null);
    }
    this.regexp_alternative(state2);
    while (state2.eat(
      124
      /* | */
    )) {
      if (trackDisjunction) {
        state2.branchID = state2.branchID.sibling();
      }
      this.regexp_alternative(state2);
    }
    if (trackDisjunction) {
      state2.branchID = state2.branchID.parent;
    }
    if (this.regexp_eatQuantifier(state2, true)) {
      state2.raise("Nothing to repeat");
    }
    if (state2.eat(
      123
      /* { */
    )) {
      state2.raise("Lone quantifier brackets");
    }
  };
  pp$1.regexp_alternative = function(state2) {
    while (state2.pos < state2.source.length && this.regexp_eatTerm(state2)) {
    }
  };
  pp$1.regexp_eatTerm = function(state2) {
    if (this.regexp_eatAssertion(state2)) {
      if (state2.lastAssertionIsQuantifiable && this.regexp_eatQuantifier(state2)) {
        if (state2.switchU) {
          state2.raise("Invalid quantifier");
        }
      }
      return true;
    }
    if (state2.switchU ? this.regexp_eatAtom(state2) : this.regexp_eatExtendedAtom(state2)) {
      this.regexp_eatQuantifier(state2);
      return true;
    }
    return false;
  };
  pp$1.regexp_eatAssertion = function(state2) {
    var start = state2.pos;
    state2.lastAssertionIsQuantifiable = false;
    if (state2.eat(
      94
      /* ^ */
    ) || state2.eat(
      36
      /* $ */
    )) {
      return true;
    }
    if (state2.eat(
      92
      /* \ */
    )) {
      if (state2.eat(
        66
        /* B */
      ) || state2.eat(
        98
        /* b */
      )) {
        return true;
      }
      state2.pos = start;
    }
    if (state2.eat(
      40
      /* ( */
    ) && state2.eat(
      63
      /* ? */
    )) {
      var lookbehind = false;
      if (this.options.ecmaVersion >= 9) {
        lookbehind = state2.eat(
          60
          /* < */
        );
      }
      if (state2.eat(
        61
        /* = */
      ) || state2.eat(
        33
        /* ! */
      )) {
        this.regexp_disjunction(state2);
        if (!state2.eat(
          41
          /* ) */
        )) {
          state2.raise("Unterminated group");
        }
        state2.lastAssertionIsQuantifiable = !lookbehind;
        return true;
      }
    }
    state2.pos = start;
    return false;
  };
  pp$1.regexp_eatQuantifier = function(state2, noError) {
    if (noError === void 0) noError = false;
    if (this.regexp_eatQuantifierPrefix(state2, noError)) {
      state2.eat(
        63
        /* ? */
      );
      return true;
    }
    return false;
  };
  pp$1.regexp_eatQuantifierPrefix = function(state2, noError) {
    return state2.eat(
      42
      /* * */
    ) || state2.eat(
      43
      /* + */
    ) || state2.eat(
      63
      /* ? */
    ) || this.regexp_eatBracedQuantifier(state2, noError);
  };
  pp$1.regexp_eatBracedQuantifier = function(state2, noError) {
    var start = state2.pos;
    if (state2.eat(
      123
      /* { */
    )) {
      var min = 0, max = -1;
      if (this.regexp_eatDecimalDigits(state2)) {
        min = state2.lastIntValue;
        if (state2.eat(
          44
          /* , */
        ) && this.regexp_eatDecimalDigits(state2)) {
          max = state2.lastIntValue;
        }
        if (state2.eat(
          125
          /* } */
        )) {
          if (max !== -1 && max < min && !noError) {
            state2.raise("numbers out of order in {} quantifier");
          }
          return true;
        }
      }
      if (state2.switchU && !noError) {
        state2.raise("Incomplete quantifier");
      }
      state2.pos = start;
    }
    return false;
  };
  pp$1.regexp_eatAtom = function(state2) {
    return this.regexp_eatPatternCharacters(state2) || state2.eat(
      46
      /* . */
    ) || this.regexp_eatReverseSolidusAtomEscape(state2) || this.regexp_eatCharacterClass(state2) || this.regexp_eatUncapturingGroup(state2) || this.regexp_eatCapturingGroup(state2);
  };
  pp$1.regexp_eatReverseSolidusAtomEscape = function(state2) {
    var start = state2.pos;
    if (state2.eat(
      92
      /* \ */
    )) {
      if (this.regexp_eatAtomEscape(state2)) {
        return true;
      }
      state2.pos = start;
    }
    return false;
  };
  pp$1.regexp_eatUncapturingGroup = function(state2) {
    var start = state2.pos;
    if (state2.eat(
      40
      /* ( */
    )) {
      if (state2.eat(
        63
        /* ? */
      )) {
        if (this.options.ecmaVersion >= 16) {
          var addModifiers = this.regexp_eatModifiers(state2);
          var hasHyphen = state2.eat(
            45
            /* - */
          );
          if (addModifiers || hasHyphen) {
            for (var i = 0; i < addModifiers.length; i++) {
              var modifier = addModifiers.charAt(i);
              if (addModifiers.indexOf(modifier, i + 1) > -1) {
                state2.raise("Duplicate regular expression modifiers");
              }
            }
            if (hasHyphen) {
              var removeModifiers = this.regexp_eatModifiers(state2);
              if (!addModifiers && !removeModifiers && state2.current() === 58) {
                state2.raise("Invalid regular expression modifiers");
              }
              for (var i$1 = 0; i$1 < removeModifiers.length; i$1++) {
                var modifier$1 = removeModifiers.charAt(i$1);
                if (removeModifiers.indexOf(modifier$1, i$1 + 1) > -1 || addModifiers.indexOf(modifier$1) > -1) {
                  state2.raise("Duplicate regular expression modifiers");
                }
              }
            }
          }
        }
        if (state2.eat(
          58
          /* : */
        )) {
          this.regexp_disjunction(state2);
          if (state2.eat(
            41
            /* ) */
          )) {
            return true;
          }
          state2.raise("Unterminated group");
        }
      }
      state2.pos = start;
    }
    return false;
  };
  pp$1.regexp_eatCapturingGroup = function(state2) {
    if (state2.eat(
      40
      /* ( */
    )) {
      if (this.options.ecmaVersion >= 9) {
        this.regexp_groupSpecifier(state2);
      } else if (state2.current() === 63) {
        state2.raise("Invalid group");
      }
      this.regexp_disjunction(state2);
      if (state2.eat(
        41
        /* ) */
      )) {
        state2.numCapturingParens += 1;
        return true;
      }
      state2.raise("Unterminated group");
    }
    return false;
  };
  pp$1.regexp_eatModifiers = function(state2) {
    var modifiers = "";
    var ch = 0;
    while ((ch = state2.current()) !== -1 && isRegularExpressionModifier(ch)) {
      modifiers += codePointToString(ch);
      state2.advance();
    }
    return modifiers;
  };
  function isRegularExpressionModifier(ch) {
    return ch === 105 || ch === 109 || ch === 115;
  }
  pp$1.regexp_eatExtendedAtom = function(state2) {
    return state2.eat(
      46
      /* . */
    ) || this.regexp_eatReverseSolidusAtomEscape(state2) || this.regexp_eatCharacterClass(state2) || this.regexp_eatUncapturingGroup(state2) || this.regexp_eatCapturingGroup(state2) || this.regexp_eatInvalidBracedQuantifier(state2) || this.regexp_eatExtendedPatternCharacter(state2);
  };
  pp$1.regexp_eatInvalidBracedQuantifier = function(state2) {
    if (this.regexp_eatBracedQuantifier(state2, true)) {
      state2.raise("Nothing to repeat");
    }
    return false;
  };
  pp$1.regexp_eatSyntaxCharacter = function(state2) {
    var ch = state2.current();
    if (isSyntaxCharacter(ch)) {
      state2.lastIntValue = ch;
      state2.advance();
      return true;
    }
    return false;
  };
  function isSyntaxCharacter(ch) {
    return ch === 36 || ch >= 40 && ch <= 43 || ch === 46 || ch === 63 || ch >= 91 && ch <= 94 || ch >= 123 && ch <= 125;
  }
  pp$1.regexp_eatPatternCharacters = function(state2) {
    var start = state2.pos;
    var ch = 0;
    while ((ch = state2.current()) !== -1 && !isSyntaxCharacter(ch)) {
      state2.advance();
    }
    return state2.pos !== start;
  };
  pp$1.regexp_eatExtendedPatternCharacter = function(state2) {
    var ch = state2.current();
    if (ch !== -1 && ch !== 36 && !(ch >= 40 && ch <= 43) && ch !== 46 && ch !== 63 && ch !== 91 && ch !== 94 && ch !== 124) {
      state2.advance();
      return true;
    }
    return false;
  };
  pp$1.regexp_groupSpecifier = function(state2) {
    if (state2.eat(
      63
      /* ? */
    )) {
      if (!this.regexp_eatGroupName(state2)) {
        state2.raise("Invalid group");
      }
      var trackDisjunction = this.options.ecmaVersion >= 16;
      var known = state2.groupNames[state2.lastStringValue];
      if (known) {
        if (trackDisjunction) {
          for (var i = 0, list = known; i < list.length; i += 1) {
            var altID = list[i];
            if (!altID.separatedFrom(state2.branchID)) {
              state2.raise("Duplicate capture group name");
            }
          }
        } else {
          state2.raise("Duplicate capture group name");
        }
      }
      if (trackDisjunction) {
        (known || (state2.groupNames[state2.lastStringValue] = [])).push(state2.branchID);
      } else {
        state2.groupNames[state2.lastStringValue] = true;
      }
    }
  };
  pp$1.regexp_eatGroupName = function(state2) {
    state2.lastStringValue = "";
    if (state2.eat(
      60
      /* < */
    )) {
      if (this.regexp_eatRegExpIdentifierName(state2) && state2.eat(
        62
        /* > */
      )) {
        return true;
      }
      state2.raise("Invalid capture group name");
    }
    return false;
  };
  pp$1.regexp_eatRegExpIdentifierName = function(state2) {
    state2.lastStringValue = "";
    if (this.regexp_eatRegExpIdentifierStart(state2)) {
      state2.lastStringValue += codePointToString(state2.lastIntValue);
      while (this.regexp_eatRegExpIdentifierPart(state2)) {
        state2.lastStringValue += codePointToString(state2.lastIntValue);
      }
      return true;
    }
    return false;
  };
  pp$1.regexp_eatRegExpIdentifierStart = function(state2) {
    var start = state2.pos;
    var forceU = this.options.ecmaVersion >= 11;
    var ch = state2.current(forceU);
    state2.advance(forceU);
    if (ch === 92 && this.regexp_eatRegExpUnicodeEscapeSequence(state2, forceU)) {
      ch = state2.lastIntValue;
    }
    if (isRegExpIdentifierStart(ch)) {
      state2.lastIntValue = ch;
      return true;
    }
    state2.pos = start;
    return false;
  };
  function isRegExpIdentifierStart(ch) {
    return isIdentifierStart(ch, true) || ch === 36 || ch === 95;
  }
  pp$1.regexp_eatRegExpIdentifierPart = function(state2) {
    var start = state2.pos;
    var forceU = this.options.ecmaVersion >= 11;
    var ch = state2.current(forceU);
    state2.advance(forceU);
    if (ch === 92 && this.regexp_eatRegExpUnicodeEscapeSequence(state2, forceU)) {
      ch = state2.lastIntValue;
    }
    if (isRegExpIdentifierPart(ch)) {
      state2.lastIntValue = ch;
      return true;
    }
    state2.pos = start;
    return false;
  };
  function isRegExpIdentifierPart(ch) {
    return isIdentifierChar(ch, true) || ch === 36 || ch === 95 || ch === 8204 || ch === 8205;
  }
  pp$1.regexp_eatAtomEscape = function(state2) {
    if (this.regexp_eatBackReference(state2) || this.regexp_eatCharacterClassEscape(state2) || this.regexp_eatCharacterEscape(state2) || state2.switchN && this.regexp_eatKGroupName(state2)) {
      return true;
    }
    if (state2.switchU) {
      if (state2.current() === 99) {
        state2.raise("Invalid unicode escape");
      }
      state2.raise("Invalid escape");
    }
    return false;
  };
  pp$1.regexp_eatBackReference = function(state2) {
    var start = state2.pos;
    if (this.regexp_eatDecimalEscape(state2)) {
      var n = state2.lastIntValue;
      if (state2.switchU) {
        if (n > state2.maxBackReference) {
          state2.maxBackReference = n;
        }
        return true;
      }
      if (n <= state2.numCapturingParens) {
        return true;
      }
      state2.pos = start;
    }
    return false;
  };
  pp$1.regexp_eatKGroupName = function(state2) {
    if (state2.eat(
      107
      /* k */
    )) {
      if (this.regexp_eatGroupName(state2)) {
        state2.backReferenceNames.push(state2.lastStringValue);
        return true;
      }
      state2.raise("Invalid named reference");
    }
    return false;
  };
  pp$1.regexp_eatCharacterEscape = function(state2) {
    return this.regexp_eatControlEscape(state2) || this.regexp_eatCControlLetter(state2) || this.regexp_eatZero(state2) || this.regexp_eatHexEscapeSequence(state2) || this.regexp_eatRegExpUnicodeEscapeSequence(state2, false) || !state2.switchU && this.regexp_eatLegacyOctalEscapeSequence(state2) || this.regexp_eatIdentityEscape(state2);
  };
  pp$1.regexp_eatCControlLetter = function(state2) {
    var start = state2.pos;
    if (state2.eat(
      99
      /* c */
    )) {
      if (this.regexp_eatControlLetter(state2)) {
        return true;
      }
      state2.pos = start;
    }
    return false;
  };
  pp$1.regexp_eatZero = function(state2) {
    if (state2.current() === 48 && !isDecimalDigit(state2.lookahead())) {
      state2.lastIntValue = 0;
      state2.advance();
      return true;
    }
    return false;
  };
  pp$1.regexp_eatControlEscape = function(state2) {
    var ch = state2.current();
    if (ch === 116) {
      state2.lastIntValue = 9;
      state2.advance();
      return true;
    }
    if (ch === 110) {
      state2.lastIntValue = 10;
      state2.advance();
      return true;
    }
    if (ch === 118) {
      state2.lastIntValue = 11;
      state2.advance();
      return true;
    }
    if (ch === 102) {
      state2.lastIntValue = 12;
      state2.advance();
      return true;
    }
    if (ch === 114) {
      state2.lastIntValue = 13;
      state2.advance();
      return true;
    }
    return false;
  };
  pp$1.regexp_eatControlLetter = function(state2) {
    var ch = state2.current();
    if (isControlLetter(ch)) {
      state2.lastIntValue = ch % 32;
      state2.advance();
      return true;
    }
    return false;
  };
  function isControlLetter(ch) {
    return ch >= 65 && ch <= 90 || ch >= 97 && ch <= 122;
  }
  pp$1.regexp_eatRegExpUnicodeEscapeSequence = function(state2, forceU) {
    if (forceU === void 0) forceU = false;
    var start = state2.pos;
    var switchU = forceU || state2.switchU;
    if (state2.eat(
      117
      /* u */
    )) {
      if (this.regexp_eatFixedHexDigits(state2, 4)) {
        var lead = state2.lastIntValue;
        if (switchU && lead >= 55296 && lead <= 56319) {
          var leadSurrogateEnd = state2.pos;
          if (state2.eat(
            92
            /* \ */
          ) && state2.eat(
            117
            /* u */
          ) && this.regexp_eatFixedHexDigits(state2, 4)) {
            var trail = state2.lastIntValue;
            if (trail >= 56320 && trail <= 57343) {
              state2.lastIntValue = (lead - 55296) * 1024 + (trail - 56320) + 65536;
              return true;
            }
          }
          state2.pos = leadSurrogateEnd;
          state2.lastIntValue = lead;
        }
        return true;
      }
      if (switchU && state2.eat(
        123
        /* { */
      ) && this.regexp_eatHexDigits(state2) && state2.eat(
        125
        /* } */
      ) && isValidUnicode(state2.lastIntValue)) {
        return true;
      }
      if (switchU) {
        state2.raise("Invalid unicode escape");
      }
      state2.pos = start;
    }
    return false;
  };
  function isValidUnicode(ch) {
    return ch >= 0 && ch <= 1114111;
  }
  pp$1.regexp_eatIdentityEscape = function(state2) {
    if (state2.switchU) {
      if (this.regexp_eatSyntaxCharacter(state2)) {
        return true;
      }
      if (state2.eat(
        47
        /* / */
      )) {
        state2.lastIntValue = 47;
        return true;
      }
      return false;
    }
    var ch = state2.current();
    if (ch !== 99 && (!state2.switchN || ch !== 107)) {
      state2.lastIntValue = ch;
      state2.advance();
      return true;
    }
    return false;
  };
  pp$1.regexp_eatDecimalEscape = function(state2) {
    state2.lastIntValue = 0;
    var ch = state2.current();
    if (ch >= 49 && ch <= 57) {
      do {
        state2.lastIntValue = 10 * state2.lastIntValue + (ch - 48);
        state2.advance();
      } while ((ch = state2.current()) >= 48 && ch <= 57);
      return true;
    }
    return false;
  };
  var CharSetNone = 0;
  var CharSetOk = 1;
  var CharSetString = 2;
  pp$1.regexp_eatCharacterClassEscape = function(state2) {
    var ch = state2.current();
    if (isCharacterClassEscape(ch)) {
      state2.lastIntValue = -1;
      state2.advance();
      return CharSetOk;
    }
    var negate = false;
    if (state2.switchU && this.options.ecmaVersion >= 9 && ((negate = ch === 80) || ch === 112)) {
      state2.lastIntValue = -1;
      state2.advance();
      var result;
      if (state2.eat(
        123
        /* { */
      ) && (result = this.regexp_eatUnicodePropertyValueExpression(state2)) && state2.eat(
        125
        /* } */
      )) {
        if (negate && result === CharSetString) {
          state2.raise("Invalid property name");
        }
        return result;
      }
      state2.raise("Invalid property name");
    }
    return CharSetNone;
  };
  function isCharacterClassEscape(ch) {
    return ch === 100 || ch === 68 || ch === 115 || ch === 83 || ch === 119 || ch === 87;
  }
  pp$1.regexp_eatUnicodePropertyValueExpression = function(state2) {
    var start = state2.pos;
    if (this.regexp_eatUnicodePropertyName(state2) && state2.eat(
      61
      /* = */
    )) {
      var name = state2.lastStringValue;
      if (this.regexp_eatUnicodePropertyValue(state2)) {
        var value = state2.lastStringValue;
        this.regexp_validateUnicodePropertyNameAndValue(state2, name, value);
        return CharSetOk;
      }
    }
    state2.pos = start;
    if (this.regexp_eatLoneUnicodePropertyNameOrValue(state2)) {
      var nameOrValue = state2.lastStringValue;
      return this.regexp_validateUnicodePropertyNameOrValue(state2, nameOrValue);
    }
    return CharSetNone;
  };
  pp$1.regexp_validateUnicodePropertyNameAndValue = function(state2, name, value) {
    if (!hasOwn(state2.unicodeProperties.nonBinary, name)) {
      state2.raise("Invalid property name");
    }
    if (!state2.unicodeProperties.nonBinary[name].test(value)) {
      state2.raise("Invalid property value");
    }
  };
  pp$1.regexp_validateUnicodePropertyNameOrValue = function(state2, nameOrValue) {
    if (state2.unicodeProperties.binary.test(nameOrValue)) {
      return CharSetOk;
    }
    if (state2.switchV && state2.unicodeProperties.binaryOfStrings.test(nameOrValue)) {
      return CharSetString;
    }
    state2.raise("Invalid property name");
  };
  pp$1.regexp_eatUnicodePropertyName = function(state2) {
    var ch = 0;
    state2.lastStringValue = "";
    while (isUnicodePropertyNameCharacter(ch = state2.current())) {
      state2.lastStringValue += codePointToString(ch);
      state2.advance();
    }
    return state2.lastStringValue !== "";
  };
  function isUnicodePropertyNameCharacter(ch) {
    return isControlLetter(ch) || ch === 95;
  }
  pp$1.regexp_eatUnicodePropertyValue = function(state2) {
    var ch = 0;
    state2.lastStringValue = "";
    while (isUnicodePropertyValueCharacter(ch = state2.current())) {
      state2.lastStringValue += codePointToString(ch);
      state2.advance();
    }
    return state2.lastStringValue !== "";
  };
  function isUnicodePropertyValueCharacter(ch) {
    return isUnicodePropertyNameCharacter(ch) || isDecimalDigit(ch);
  }
  pp$1.regexp_eatLoneUnicodePropertyNameOrValue = function(state2) {
    return this.regexp_eatUnicodePropertyValue(state2);
  };
  pp$1.regexp_eatCharacterClass = function(state2) {
    if (state2.eat(
      91
      /* [ */
    )) {
      var negate = state2.eat(
        94
        /* ^ */
      );
      var result = this.regexp_classContents(state2);
      if (!state2.eat(
        93
        /* ] */
      )) {
        state2.raise("Unterminated character class");
      }
      if (negate && result === CharSetString) {
        state2.raise("Negated character class may contain strings");
      }
      return true;
    }
    return false;
  };
  pp$1.regexp_classContents = function(state2) {
    if (state2.current() === 93) {
      return CharSetOk;
    }
    if (state2.switchV) {
      return this.regexp_classSetExpression(state2);
    }
    this.regexp_nonEmptyClassRanges(state2);
    return CharSetOk;
  };
  pp$1.regexp_nonEmptyClassRanges = function(state2) {
    while (this.regexp_eatClassAtom(state2)) {
      var left = state2.lastIntValue;
      if (state2.eat(
        45
        /* - */
      ) && this.regexp_eatClassAtom(state2)) {
        var right = state2.lastIntValue;
        if (state2.switchU && (left === -1 || right === -1)) {
          state2.raise("Invalid character class");
        }
        if (left !== -1 && right !== -1 && left > right) {
          state2.raise("Range out of order in character class");
        }
      }
    }
  };
  pp$1.regexp_eatClassAtom = function(state2) {
    var start = state2.pos;
    if (state2.eat(
      92
      /* \ */
    )) {
      if (this.regexp_eatClassEscape(state2)) {
        return true;
      }
      if (state2.switchU) {
        var ch$1 = state2.current();
        if (ch$1 === 99 || isOctalDigit(ch$1)) {
          state2.raise("Invalid class escape");
        }
        state2.raise("Invalid escape");
      }
      state2.pos = start;
    }
    var ch = state2.current();
    if (ch !== 93) {
      state2.lastIntValue = ch;
      state2.advance();
      return true;
    }
    return false;
  };
  pp$1.regexp_eatClassEscape = function(state2) {
    var start = state2.pos;
    if (state2.eat(
      98
      /* b */
    )) {
      state2.lastIntValue = 8;
      return true;
    }
    if (state2.switchU && state2.eat(
      45
      /* - */
    )) {
      state2.lastIntValue = 45;
      return true;
    }
    if (!state2.switchU && state2.eat(
      99
      /* c */
    )) {
      if (this.regexp_eatClassControlLetter(state2)) {
        return true;
      }
      state2.pos = start;
    }
    return this.regexp_eatCharacterClassEscape(state2) || this.regexp_eatCharacterEscape(state2);
  };
  pp$1.regexp_classSetExpression = function(state2) {
    var result = CharSetOk, subResult;
    if (this.regexp_eatClassSetRange(state2)) ;
    else if (subResult = this.regexp_eatClassSetOperand(state2)) {
      if (subResult === CharSetString) {
        result = CharSetString;
      }
      var start = state2.pos;
      while (state2.eatChars(
        [38, 38]
        /* && */
      )) {
        if (state2.current() !== 38 && (subResult = this.regexp_eatClassSetOperand(state2))) {
          if (subResult !== CharSetString) {
            result = CharSetOk;
          }
          continue;
        }
        state2.raise("Invalid character in character class");
      }
      if (start !== state2.pos) {
        return result;
      }
      while (state2.eatChars(
        [45, 45]
        /* -- */
      )) {
        if (this.regexp_eatClassSetOperand(state2)) {
          continue;
        }
        state2.raise("Invalid character in character class");
      }
      if (start !== state2.pos) {
        return result;
      }
    } else {
      state2.raise("Invalid character in character class");
    }
    for (; ; ) {
      if (this.regexp_eatClassSetRange(state2)) {
        continue;
      }
      subResult = this.regexp_eatClassSetOperand(state2);
      if (!subResult) {
        return result;
      }
      if (subResult === CharSetString) {
        result = CharSetString;
      }
    }
  };
  pp$1.regexp_eatClassSetRange = function(state2) {
    var start = state2.pos;
    if (this.regexp_eatClassSetCharacter(state2)) {
      var left = state2.lastIntValue;
      if (state2.eat(
        45
        /* - */
      ) && this.regexp_eatClassSetCharacter(state2)) {
        var right = state2.lastIntValue;
        if (left !== -1 && right !== -1 && left > right) {
          state2.raise("Range out of order in character class");
        }
        return true;
      }
      state2.pos = start;
    }
    return false;
  };
  pp$1.regexp_eatClassSetOperand = function(state2) {
    if (this.regexp_eatClassSetCharacter(state2)) {
      return CharSetOk;
    }
    return this.regexp_eatClassStringDisjunction(state2) || this.regexp_eatNestedClass(state2);
  };
  pp$1.regexp_eatNestedClass = function(state2) {
    var start = state2.pos;
    if (state2.eat(
      91
      /* [ */
    )) {
      var negate = state2.eat(
        94
        /* ^ */
      );
      var result = this.regexp_classContents(state2);
      if (state2.eat(
        93
        /* ] */
      )) {
        if (negate && result === CharSetString) {
          state2.raise("Negated character class may contain strings");
        }
        return result;
      }
      state2.pos = start;
    }
    if (state2.eat(
      92
      /* \ */
    )) {
      var result$1 = this.regexp_eatCharacterClassEscape(state2);
      if (result$1) {
        return result$1;
      }
      state2.pos = start;
    }
    return null;
  };
  pp$1.regexp_eatClassStringDisjunction = function(state2) {
    var start = state2.pos;
    if (state2.eatChars(
      [92, 113]
      /* \q */
    )) {
      if (state2.eat(
        123
        /* { */
      )) {
        var result = this.regexp_classStringDisjunctionContents(state2);
        if (state2.eat(
          125
          /* } */
        )) {
          return result;
        }
      } else {
        state2.raise("Invalid escape");
      }
      state2.pos = start;
    }
    return null;
  };
  pp$1.regexp_classStringDisjunctionContents = function(state2) {
    var result = this.regexp_classString(state2);
    while (state2.eat(
      124
      /* | */
    )) {
      if (this.regexp_classString(state2) === CharSetString) {
        result = CharSetString;
      }
    }
    return result;
  };
  pp$1.regexp_classString = function(state2) {
    var count = 0;
    while (this.regexp_eatClassSetCharacter(state2)) {
      count++;
    }
    return count === 1 ? CharSetOk : CharSetString;
  };
  pp$1.regexp_eatClassSetCharacter = function(state2) {
    var start = state2.pos;
    if (state2.eat(
      92
      /* \ */
    )) {
      if (this.regexp_eatCharacterEscape(state2) || this.regexp_eatClassSetReservedPunctuator(state2)) {
        return true;
      }
      if (state2.eat(
        98
        /* b */
      )) {
        state2.lastIntValue = 8;
        return true;
      }
      state2.pos = start;
      return false;
    }
    var ch = state2.current();
    if (ch < 0 || ch === state2.lookahead() && isClassSetReservedDoublePunctuatorCharacter(ch)) {
      return false;
    }
    if (isClassSetSyntaxCharacter(ch)) {
      return false;
    }
    state2.advance();
    state2.lastIntValue = ch;
    return true;
  };
  function isClassSetReservedDoublePunctuatorCharacter(ch) {
    return ch === 33 || ch >= 35 && ch <= 38 || ch >= 42 && ch <= 44 || ch === 46 || ch >= 58 && ch <= 64 || ch === 94 || ch === 96 || ch === 126;
  }
  function isClassSetSyntaxCharacter(ch) {
    return ch === 40 || ch === 41 || ch === 45 || ch === 47 || ch >= 91 && ch <= 93 || ch >= 123 && ch <= 125;
  }
  pp$1.regexp_eatClassSetReservedPunctuator = function(state2) {
    var ch = state2.current();
    if (isClassSetReservedPunctuator(ch)) {
      state2.lastIntValue = ch;
      state2.advance();
      return true;
    }
    return false;
  };
  function isClassSetReservedPunctuator(ch) {
    return ch === 33 || ch === 35 || ch === 37 || ch === 38 || ch === 44 || ch === 45 || ch >= 58 && ch <= 62 || ch === 64 || ch === 96 || ch === 126;
  }
  pp$1.regexp_eatClassControlLetter = function(state2) {
    var ch = state2.current();
    if (isDecimalDigit(ch) || ch === 95) {
      state2.lastIntValue = ch % 32;
      state2.advance();
      return true;
    }
    return false;
  };
  pp$1.regexp_eatHexEscapeSequence = function(state2) {
    var start = state2.pos;
    if (state2.eat(
      120
      /* x */
    )) {
      if (this.regexp_eatFixedHexDigits(state2, 2)) {
        return true;
      }
      if (state2.switchU) {
        state2.raise("Invalid escape");
      }
      state2.pos = start;
    }
    return false;
  };
  pp$1.regexp_eatDecimalDigits = function(state2) {
    var start = state2.pos;
    var ch = 0;
    state2.lastIntValue = 0;
    while (isDecimalDigit(ch = state2.current())) {
      state2.lastIntValue = 10 * state2.lastIntValue + (ch - 48);
      state2.advance();
    }
    return state2.pos !== start;
  };
  function isDecimalDigit(ch) {
    return ch >= 48 && ch <= 57;
  }
  pp$1.regexp_eatHexDigits = function(state2) {
    var start = state2.pos;
    var ch = 0;
    state2.lastIntValue = 0;
    while (isHexDigit(ch = state2.current())) {
      state2.lastIntValue = 16 * state2.lastIntValue + hexToInt(ch);
      state2.advance();
    }
    return state2.pos !== start;
  };
  function isHexDigit(ch) {
    return ch >= 48 && ch <= 57 || ch >= 65 && ch <= 70 || ch >= 97 && ch <= 102;
  }
  function hexToInt(ch) {
    if (ch >= 65 && ch <= 70) {
      return 10 + (ch - 65);
    }
    if (ch >= 97 && ch <= 102) {
      return 10 + (ch - 97);
    }
    return ch - 48;
  }
  pp$1.regexp_eatLegacyOctalEscapeSequence = function(state2) {
    if (this.regexp_eatOctalDigit(state2)) {
      var n1 = state2.lastIntValue;
      if (this.regexp_eatOctalDigit(state2)) {
        var n2 = state2.lastIntValue;
        if (n1 <= 3 && this.regexp_eatOctalDigit(state2)) {
          state2.lastIntValue = n1 * 64 + n2 * 8 + state2.lastIntValue;
        } else {
          state2.lastIntValue = n1 * 8 + n2;
        }
      } else {
        state2.lastIntValue = n1;
      }
      return true;
    }
    return false;
  };
  pp$1.regexp_eatOctalDigit = function(state2) {
    var ch = state2.current();
    if (isOctalDigit(ch)) {
      state2.lastIntValue = ch - 48;
      state2.advance();
      return true;
    }
    state2.lastIntValue = 0;
    return false;
  };
  function isOctalDigit(ch) {
    return ch >= 48 && ch <= 55;
  }
  pp$1.regexp_eatFixedHexDigits = function(state2, length) {
    var start = state2.pos;
    state2.lastIntValue = 0;
    for (var i = 0; i < length; ++i) {
      var ch = state2.current();
      if (!isHexDigit(ch)) {
        state2.pos = start;
        return false;
      }
      state2.lastIntValue = 16 * state2.lastIntValue + hexToInt(ch);
      state2.advance();
    }
    return true;
  };
  var Token = function Token2(p) {
    this.type = p.type;
    this.value = p.value;
    this.start = p.start;
    this.end = p.end;
    if (p.options.locations) {
      this.loc = new SourceLocation(p, p.startLoc, p.endLoc);
    }
    if (p.options.ranges) {
      this.range = [p.start, p.end];
    }
  };
  var pp = Parser.prototype;
  pp.next = function(ignoreEscapeSequenceInKeyword) {
    if (!ignoreEscapeSequenceInKeyword && this.type.keyword && this.containsEsc) {
      this.raiseRecoverable(this.start, "Escape sequence in keyword " + this.type.keyword);
    }
    if (this.options.onToken) {
      this.options.onToken(new Token(this));
    }
    this.lastTokEnd = this.end;
    this.lastTokStart = this.start;
    this.lastTokEndLoc = this.endLoc;
    this.lastTokStartLoc = this.startLoc;
    this.nextToken();
  };
  pp.getToken = function() {
    this.next();
    return new Token(this);
  };
  if (typeof Symbol !== "undefined") {
    pp[Symbol.iterator] = function() {
      var this$1$1 = this;
      return {
        next: function() {
          var token = this$1$1.getToken();
          return {
            done: token.type === types$1.eof,
            value: token
          };
        }
      };
    };
  }
  pp.nextToken = function() {
    var curContext = this.curContext();
    if (!curContext || !curContext.preserveSpace) {
      this.skipSpace();
    }
    this.start = this.pos;
    if (this.options.locations) {
      this.startLoc = this.curPosition();
    }
    if (this.pos >= this.input.length) {
      return this.finishToken(types$1.eof);
    }
    if (curContext.override) {
      return curContext.override(this);
    } else {
      this.readToken(this.fullCharCodeAtPos());
    }
  };
  pp.readToken = function(code) {
    if (isIdentifierStart(code, this.options.ecmaVersion >= 6) || code === 92) {
      return this.readWord();
    }
    return this.getTokenFromCode(code);
  };
  pp.fullCharCodeAt = function(pos) {
    var code = this.input.charCodeAt(pos);
    if (code <= 55295 || code >= 56320) {
      return code;
    }
    var next = this.input.charCodeAt(pos + 1);
    return next <= 56319 || next >= 57344 ? code : (code << 10) + next - 56613888;
  };
  pp.fullCharCodeAtPos = function() {
    return this.fullCharCodeAt(this.pos);
  };
  pp.skipBlockComment = function() {
    var startLoc = this.options.onComment && this.curPosition();
    var start = this.pos, end = this.input.indexOf("*/", this.pos += 2);
    if (end === -1) {
      this.raise(this.pos - 2, "Unterminated comment");
    }
    this.pos = end + 2;
    if (this.options.locations) {
      for (var nextBreak = void 0, pos = start; (nextBreak = nextLineBreak(this.input, pos, this.pos)) > -1; ) {
        ++this.curLine;
        pos = this.lineStart = nextBreak;
      }
    }
    if (this.options.onComment) {
      this.options.onComment(
        true,
        this.input.slice(start + 2, end),
        start,
        this.pos,
        startLoc,
        this.curPosition()
      );
    }
  };
  pp.skipLineComment = function(startSkip) {
    var start = this.pos;
    var startLoc = this.options.onComment && this.curPosition();
    var ch = this.input.charCodeAt(this.pos += startSkip);
    while (this.pos < this.input.length && !isNewLine(ch)) {
      ch = this.input.charCodeAt(++this.pos);
    }
    if (this.options.onComment) {
      this.options.onComment(
        false,
        this.input.slice(start + startSkip, this.pos),
        start,
        this.pos,
        startLoc,
        this.curPosition()
      );
    }
  };
  pp.skipSpace = function() {
    loop: while (this.pos < this.input.length) {
      var ch = this.input.charCodeAt(this.pos);
      switch (ch) {
        case 32:
        case 160:
          ++this.pos;
          break;
        case 13:
          if (this.input.charCodeAt(this.pos + 1) === 10) {
            ++this.pos;
          }
        case 10:
        case 8232:
        case 8233:
          ++this.pos;
          if (this.options.locations) {
            ++this.curLine;
            this.lineStart = this.pos;
          }
          break;
        case 47:
          switch (this.input.charCodeAt(this.pos + 1)) {
            case 42:
              this.skipBlockComment();
              break;
            case 47:
              this.skipLineComment(2);
              break;
            default:
              break loop;
          }
          break;
        default:
          if (ch > 8 && ch < 14 || ch >= 5760 && nonASCIIwhitespace.test(String.fromCharCode(ch))) {
            ++this.pos;
          } else {
            break loop;
          }
      }
    }
  };
  pp.finishToken = function(type, val) {
    this.end = this.pos;
    if (this.options.locations) {
      this.endLoc = this.curPosition();
    }
    var prevType = this.type;
    this.type = type;
    this.value = val;
    this.updateContext(prevType);
  };
  pp.readToken_dot = function() {
    var next = this.input.charCodeAt(this.pos + 1);
    if (next >= 48 && next <= 57) {
      return this.readNumber(true);
    }
    var next2 = this.input.charCodeAt(this.pos + 2);
    if (this.options.ecmaVersion >= 6 && next === 46 && next2 === 46) {
      this.pos += 3;
      return this.finishToken(types$1.ellipsis);
    } else {
      ++this.pos;
      return this.finishToken(types$1.dot);
    }
  };
  pp.readToken_slash = function() {
    var next = this.input.charCodeAt(this.pos + 1);
    if (this.exprAllowed) {
      ++this.pos;
      return this.readRegexp();
    }
    if (next === 61) {
      return this.finishOp(types$1.assign, 2);
    }
    return this.finishOp(types$1.slash, 1);
  };
  pp.readToken_mult_modulo_exp = function(code) {
    var next = this.input.charCodeAt(this.pos + 1);
    var size = 1;
    var tokentype = code === 42 ? types$1.star : types$1.modulo;
    if (this.options.ecmaVersion >= 7 && code === 42 && next === 42) {
      ++size;
      tokentype = types$1.starstar;
      next = this.input.charCodeAt(this.pos + 2);
    }
    if (next === 61) {
      return this.finishOp(types$1.assign, size + 1);
    }
    return this.finishOp(tokentype, size);
  };
  pp.readToken_pipe_amp = function(code) {
    var next = this.input.charCodeAt(this.pos + 1);
    if (next === code) {
      if (this.options.ecmaVersion >= 12) {
        var next2 = this.input.charCodeAt(this.pos + 2);
        if (next2 === 61) {
          return this.finishOp(types$1.assign, 3);
        }
      }
      return this.finishOp(code === 124 ? types$1.logicalOR : types$1.logicalAND, 2);
    }
    if (next === 61) {
      return this.finishOp(types$1.assign, 2);
    }
    return this.finishOp(code === 124 ? types$1.bitwiseOR : types$1.bitwiseAND, 1);
  };
  pp.readToken_caret = function() {
    var next = this.input.charCodeAt(this.pos + 1);
    if (next === 61) {
      return this.finishOp(types$1.assign, 2);
    }
    return this.finishOp(types$1.bitwiseXOR, 1);
  };
  pp.readToken_plus_min = function(code) {
    var next = this.input.charCodeAt(this.pos + 1);
    if (next === code) {
      if (next === 45 && !this.inModule && this.input.charCodeAt(this.pos + 2) === 62 && (this.lastTokEnd === 0 || lineBreak.test(this.input.slice(this.lastTokEnd, this.pos)))) {
        this.skipLineComment(3);
        this.skipSpace();
        return this.nextToken();
      }
      return this.finishOp(types$1.incDec, 2);
    }
    if (next === 61) {
      return this.finishOp(types$1.assign, 2);
    }
    return this.finishOp(types$1.plusMin, 1);
  };
  pp.readToken_lt_gt = function(code) {
    var next = this.input.charCodeAt(this.pos + 1);
    var size = 1;
    if (next === code) {
      size = code === 62 && this.input.charCodeAt(this.pos + 2) === 62 ? 3 : 2;
      if (this.input.charCodeAt(this.pos + size) === 61) {
        return this.finishOp(types$1.assign, size + 1);
      }
      return this.finishOp(types$1.bitShift, size);
    }
    if (next === 33 && code === 60 && !this.inModule && this.input.charCodeAt(this.pos + 2) === 45 && this.input.charCodeAt(this.pos + 3) === 45) {
      this.skipLineComment(4);
      this.skipSpace();
      return this.nextToken();
    }
    if (next === 61) {
      size = 2;
    }
    return this.finishOp(types$1.relational, size);
  };
  pp.readToken_eq_excl = function(code) {
    var next = this.input.charCodeAt(this.pos + 1);
    if (next === 61) {
      return this.finishOp(types$1.equality, this.input.charCodeAt(this.pos + 2) === 61 ? 3 : 2);
    }
    if (code === 61 && next === 62 && this.options.ecmaVersion >= 6) {
      this.pos += 2;
      return this.finishToken(types$1.arrow);
    }
    return this.finishOp(code === 61 ? types$1.eq : types$1.prefix, 1);
  };
  pp.readToken_question = function() {
    var ecmaVersion = this.options.ecmaVersion;
    if (ecmaVersion >= 11) {
      var next = this.input.charCodeAt(this.pos + 1);
      if (next === 46) {
        var next2 = this.input.charCodeAt(this.pos + 2);
        if (next2 < 48 || next2 > 57) {
          return this.finishOp(types$1.questionDot, 2);
        }
      }
      if (next === 63) {
        if (ecmaVersion >= 12) {
          var next2$1 = this.input.charCodeAt(this.pos + 2);
          if (next2$1 === 61) {
            return this.finishOp(types$1.assign, 3);
          }
        }
        return this.finishOp(types$1.coalesce, 2);
      }
    }
    return this.finishOp(types$1.question, 1);
  };
  pp.readToken_numberSign = function() {
    var ecmaVersion = this.options.ecmaVersion;
    var code = 35;
    if (ecmaVersion >= 13) {
      ++this.pos;
      code = this.fullCharCodeAtPos();
      if (isIdentifierStart(code, true) || code === 92) {
        return this.finishToken(types$1.privateId, this.readWord1());
      }
    }
    this.raise(this.pos, "Unexpected character '" + codePointToString(code) + "'");
  };
  pp.getTokenFromCode = function(code) {
    switch (code) {
      case 46:
        return this.readToken_dot();
      case 40:
        ++this.pos;
        return this.finishToken(types$1.parenL);
      case 41:
        ++this.pos;
        return this.finishToken(types$1.parenR);
      case 59:
        ++this.pos;
        return this.finishToken(types$1.semi);
      case 44:
        ++this.pos;
        return this.finishToken(types$1.comma);
      case 91:
        ++this.pos;
        return this.finishToken(types$1.bracketL);
      case 93:
        ++this.pos;
        return this.finishToken(types$1.bracketR);
      case 123:
        ++this.pos;
        return this.finishToken(types$1.braceL);
      case 125:
        ++this.pos;
        return this.finishToken(types$1.braceR);
      case 58:
        ++this.pos;
        return this.finishToken(types$1.colon);
      case 96:
        if (this.options.ecmaVersion < 6) {
          break;
        }
        ++this.pos;
        return this.finishToken(types$1.backQuote);
      case 48:
        var next = this.input.charCodeAt(this.pos + 1);
        if (next === 120 || next === 88) {
          return this.readRadixNumber(16);
        }
        if (this.options.ecmaVersion >= 6) {
          if (next === 111 || next === 79) {
            return this.readRadixNumber(8);
          }
          if (next === 98 || next === 66) {
            return this.readRadixNumber(2);
          }
        }
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
        return this.readNumber(false);
      case 34:
      case 39:
        return this.readString(code);
      case 47:
        return this.readToken_slash();
      case 37:
      case 42:
        return this.readToken_mult_modulo_exp(code);
      case 124:
      case 38:
        return this.readToken_pipe_amp(code);
      case 94:
        return this.readToken_caret();
      case 43:
      case 45:
        return this.readToken_plus_min(code);
      case 60:
      case 62:
        return this.readToken_lt_gt(code);
      case 61:
      case 33:
        return this.readToken_eq_excl(code);
      case 63:
        return this.readToken_question();
      case 126:
        return this.finishOp(types$1.prefix, 1);
      case 35:
        return this.readToken_numberSign();
    }
    this.raise(this.pos, "Unexpected character '" + codePointToString(code) + "'");
  };
  pp.finishOp = function(type, size) {
    var str2 = this.input.slice(this.pos, this.pos + size);
    this.pos += size;
    return this.finishToken(type, str2);
  };
  pp.readRegexp = function() {
    var escaped, inClass, start = this.pos;
    for (; ; ) {
      if (this.pos >= this.input.length) {
        this.raise(start, "Unterminated regular expression");
      }
      var ch = this.input.charAt(this.pos);
      if (lineBreak.test(ch)) {
        this.raise(start, "Unterminated regular expression");
      }
      if (!escaped) {
        if (ch === "[") {
          inClass = true;
        } else if (ch === "]" && inClass) {
          inClass = false;
        } else if (ch === "/" && !inClass) {
          break;
        }
        escaped = ch === "\\";
      } else {
        escaped = false;
      }
      ++this.pos;
    }
    var pattern = this.input.slice(start, this.pos);
    ++this.pos;
    var flagsStart = this.pos;
    var flags = this.readWord1();
    if (this.containsEsc) {
      this.unexpected(flagsStart);
    }
    var state2 = this.regexpState || (this.regexpState = new RegExpValidationState(this));
    state2.reset(start, pattern, flags);
    this.validateRegExpFlags(state2);
    this.validateRegExpPattern(state2);
    var value = null;
    try {
      value = new RegExp(pattern, flags);
    } catch (e) {
    }
    return this.finishToken(types$1.regexp, { pattern, flags, value });
  };
  pp.readInt = function(radix, len, maybeLegacyOctalNumericLiteral) {
    var allowSeparators = this.options.ecmaVersion >= 12 && len === void 0;
    var isLegacyOctalNumericLiteral = maybeLegacyOctalNumericLiteral && this.input.charCodeAt(this.pos) === 48;
    var start = this.pos, total = 0, lastCode = 0;
    for (var i = 0, e = len == null ? Infinity : len; i < e; ++i, ++this.pos) {
      var code = this.input.charCodeAt(this.pos), val = void 0;
      if (allowSeparators && code === 95) {
        if (isLegacyOctalNumericLiteral) {
          this.raiseRecoverable(this.pos, "Numeric separator is not allowed in legacy octal numeric literals");
        }
        if (lastCode === 95) {
          this.raiseRecoverable(this.pos, "Numeric separator must be exactly one underscore");
        }
        if (i === 0) {
          this.raiseRecoverable(this.pos, "Numeric separator is not allowed at the first of digits");
        }
        lastCode = code;
        continue;
      }
      if (code >= 97) {
        val = code - 97 + 10;
      } else if (code >= 65) {
        val = code - 65 + 10;
      } else if (code >= 48 && code <= 57) {
        val = code - 48;
      } else {
        val = Infinity;
      }
      if (val >= radix) {
        break;
      }
      lastCode = code;
      total = total * radix + val;
    }
    if (allowSeparators && lastCode === 95) {
      this.raiseRecoverable(this.pos - 1, "Numeric separator is not allowed at the last of digits");
    }
    if (this.pos === start || len != null && this.pos - start !== len) {
      return null;
    }
    return total;
  };
  function stringToNumber(str2, isLegacyOctalNumericLiteral) {
    if (isLegacyOctalNumericLiteral) {
      return parseInt(str2, 8);
    }
    return parseFloat(str2.replace(/_/g, ""));
  }
  function stringToBigInt(str2) {
    if (typeof BigInt !== "function") {
      return null;
    }
    return BigInt(str2.replace(/_/g, ""));
  }
  pp.readRadixNumber = function(radix) {
    var start = this.pos;
    this.pos += 2;
    var val = this.readInt(radix);
    if (val == null) {
      this.raise(this.start + 2, "Expected number in radix " + radix);
    }
    if (this.options.ecmaVersion >= 11 && this.input.charCodeAt(this.pos) === 110) {
      val = stringToBigInt(this.input.slice(start, this.pos));
      ++this.pos;
    } else if (isIdentifierStart(this.fullCharCodeAtPos())) {
      this.raise(this.pos, "Identifier directly after number");
    }
    return this.finishToken(types$1.num, val);
  };
  pp.readNumber = function(startsWithDot) {
    var start = this.pos;
    if (!startsWithDot && this.readInt(10, void 0, true) === null) {
      this.raise(start, "Invalid number");
    }
    var octal = this.pos - start >= 2 && this.input.charCodeAt(start) === 48;
    if (octal && this.strict) {
      this.raise(start, "Invalid number");
    }
    var next = this.input.charCodeAt(this.pos);
    if (!octal && !startsWithDot && this.options.ecmaVersion >= 11 && next === 110) {
      var val$1 = stringToBigInt(this.input.slice(start, this.pos));
      ++this.pos;
      if (isIdentifierStart(this.fullCharCodeAtPos())) {
        this.raise(this.pos, "Identifier directly after number");
      }
      return this.finishToken(types$1.num, val$1);
    }
    if (octal && /[89]/.test(this.input.slice(start, this.pos))) {
      octal = false;
    }
    if (next === 46 && !octal) {
      ++this.pos;
      this.readInt(10);
      next = this.input.charCodeAt(this.pos);
    }
    if ((next === 69 || next === 101) && !octal) {
      next = this.input.charCodeAt(++this.pos);
      if (next === 43 || next === 45) {
        ++this.pos;
      }
      if (this.readInt(10) === null) {
        this.raise(start, "Invalid number");
      }
    }
    if (isIdentifierStart(this.fullCharCodeAtPos())) {
      this.raise(this.pos, "Identifier directly after number");
    }
    var val = stringToNumber(this.input.slice(start, this.pos), octal);
    return this.finishToken(types$1.num, val);
  };
  pp.readCodePoint = function() {
    var ch = this.input.charCodeAt(this.pos), code;
    if (ch === 123) {
      if (this.options.ecmaVersion < 6) {
        this.unexpected();
      }
      var codePos = ++this.pos;
      code = this.readHexChar(this.input.indexOf("}", this.pos) - this.pos);
      ++this.pos;
      if (code > 1114111) {
        this.invalidStringToken(codePos, "Code point out of bounds");
      }
    } else {
      code = this.readHexChar(4);
    }
    return code;
  };
  pp.readString = function(quote) {
    var out = "", chunkStart = ++this.pos;
    for (; ; ) {
      if (this.pos >= this.input.length) {
        this.raise(this.start, "Unterminated string constant");
      }
      var ch = this.input.charCodeAt(this.pos);
      if (ch === quote) {
        break;
      }
      if (ch === 92) {
        out += this.input.slice(chunkStart, this.pos);
        out += this.readEscapedChar(false);
        chunkStart = this.pos;
      } else if (ch === 8232 || ch === 8233) {
        if (this.options.ecmaVersion < 10) {
          this.raise(this.start, "Unterminated string constant");
        }
        ++this.pos;
        if (this.options.locations) {
          this.curLine++;
          this.lineStart = this.pos;
        }
      } else {
        if (isNewLine(ch)) {
          this.raise(this.start, "Unterminated string constant");
        }
        ++this.pos;
      }
    }
    out += this.input.slice(chunkStart, this.pos++);
    return this.finishToken(types$1.string, out);
  };
  var INVALID_TEMPLATE_ESCAPE_ERROR = {};
  pp.tryReadTemplateToken = function() {
    this.inTemplateElement = true;
    try {
      this.readTmplToken();
    } catch (err) {
      if (err === INVALID_TEMPLATE_ESCAPE_ERROR) {
        this.readInvalidTemplateToken();
      } else {
        throw err;
      }
    }
    this.inTemplateElement = false;
  };
  pp.invalidStringToken = function(position2, message) {
    if (this.inTemplateElement && this.options.ecmaVersion >= 9) {
      throw INVALID_TEMPLATE_ESCAPE_ERROR;
    } else {
      this.raise(position2, message);
    }
  };
  pp.readTmplToken = function() {
    var out = "", chunkStart = this.pos;
    for (; ; ) {
      if (this.pos >= this.input.length) {
        this.raise(this.start, "Unterminated template");
      }
      var ch = this.input.charCodeAt(this.pos);
      if (ch === 96 || ch === 36 && this.input.charCodeAt(this.pos + 1) === 123) {
        if (this.pos === this.start && (this.type === types$1.template || this.type === types$1.invalidTemplate)) {
          if (ch === 36) {
            this.pos += 2;
            return this.finishToken(types$1.dollarBraceL);
          } else {
            ++this.pos;
            return this.finishToken(types$1.backQuote);
          }
        }
        out += this.input.slice(chunkStart, this.pos);
        return this.finishToken(types$1.template, out);
      }
      if (ch === 92) {
        out += this.input.slice(chunkStart, this.pos);
        out += this.readEscapedChar(true);
        chunkStart = this.pos;
      } else if (isNewLine(ch)) {
        out += this.input.slice(chunkStart, this.pos);
        ++this.pos;
        switch (ch) {
          case 13:
            if (this.input.charCodeAt(this.pos) === 10) {
              ++this.pos;
            }
          case 10:
            out += "\n";
            break;
          default:
            out += String.fromCharCode(ch);
            break;
        }
        if (this.options.locations) {
          ++this.curLine;
          this.lineStart = this.pos;
        }
        chunkStart = this.pos;
      } else {
        ++this.pos;
      }
    }
  };
  pp.readInvalidTemplateToken = function() {
    for (; this.pos < this.input.length; this.pos++) {
      switch (this.input[this.pos]) {
        case "\\":
          ++this.pos;
          break;
        case "$":
          if (this.input[this.pos + 1] !== "{") {
            break;
          }
        case "`":
          return this.finishToken(types$1.invalidTemplate, this.input.slice(this.start, this.pos));
        case "\r":
          if (this.input[this.pos + 1] === "\n") {
            ++this.pos;
          }
        case "\n":
        case "\u2028":
        case "\u2029":
          ++this.curLine;
          this.lineStart = this.pos + 1;
          break;
      }
    }
    this.raise(this.start, "Unterminated template");
  };
  pp.readEscapedChar = function(inTemplate) {
    var ch = this.input.charCodeAt(++this.pos);
    ++this.pos;
    switch (ch) {
      case 110:
        return "\n";
      case 114:
        return "\r";
      case 120:
        return String.fromCharCode(this.readHexChar(2));
      case 117:
        return codePointToString(this.readCodePoint());
      case 116:
        return "	";
      case 98:
        return "\b";
      case 118:
        return "\v";
      case 102:
        return "\f";
      case 13:
        if (this.input.charCodeAt(this.pos) === 10) {
          ++this.pos;
        }
      case 10:
        if (this.options.locations) {
          this.lineStart = this.pos;
          ++this.curLine;
        }
        return "";
      case 56:
      case 57:
        if (this.strict) {
          this.invalidStringToken(
            this.pos - 1,
            "Invalid escape sequence"
          );
        }
        if (inTemplate) {
          var codePos = this.pos - 1;
          this.invalidStringToken(
            codePos,
            "Invalid escape sequence in template string"
          );
        }
      default:
        if (ch >= 48 && ch <= 55) {
          var octalStr = this.input.substr(this.pos - 1, 3).match(/^[0-7]+/)[0];
          var octal = parseInt(octalStr, 8);
          if (octal > 255) {
            octalStr = octalStr.slice(0, -1);
            octal = parseInt(octalStr, 8);
          }
          this.pos += octalStr.length - 1;
          ch = this.input.charCodeAt(this.pos);
          if ((octalStr !== "0" || ch === 56 || ch === 57) && (this.strict || inTemplate)) {
            this.invalidStringToken(
              this.pos - 1 - octalStr.length,
              inTemplate ? "Octal literal in template string" : "Octal literal in strict mode"
            );
          }
          return String.fromCharCode(octal);
        }
        if (isNewLine(ch)) {
          if (this.options.locations) {
            this.lineStart = this.pos;
            ++this.curLine;
          }
          return "";
        }
        return String.fromCharCode(ch);
    }
  };
  pp.readHexChar = function(len) {
    var codePos = this.pos;
    var n = this.readInt(16, len);
    if (n === null) {
      this.invalidStringToken(codePos, "Bad character escape sequence");
    }
    return n;
  };
  pp.readWord1 = function() {
    this.containsEsc = false;
    var word = "", first = true, chunkStart = this.pos;
    var astral = this.options.ecmaVersion >= 6;
    while (this.pos < this.input.length) {
      var ch = this.fullCharCodeAtPos();
      if (isIdentifierChar(ch, astral)) {
        this.pos += ch <= 65535 ? 1 : 2;
      } else if (ch === 92) {
        this.containsEsc = true;
        word += this.input.slice(chunkStart, this.pos);
        var escStart = this.pos;
        if (this.input.charCodeAt(++this.pos) !== 117) {
          this.invalidStringToken(this.pos, "Expecting Unicode escape sequence \\uXXXX");
        }
        ++this.pos;
        var esc = this.readCodePoint();
        if (!(first ? isIdentifierStart : isIdentifierChar)(esc, astral)) {
          this.invalidStringToken(escStart, "Invalid Unicode escape");
        }
        word += codePointToString(esc);
        chunkStart = this.pos;
      } else {
        break;
      }
      first = false;
    }
    return word + this.input.slice(chunkStart, this.pos);
  };
  pp.readWord = function() {
    var word = this.readWord1();
    var type = types$1.name;
    if (this.keywords.test(word)) {
      type = keywords[word];
    }
    return this.finishToken(type, word);
  };
  var version = "8.18.0";
  Parser.acorn = {
    Parser,
    version,
    defaultOptions,
    Position,
    SourceLocation,
    getLineInfo,
    Node,
    TokenType,
    tokTypes: types$1,
    keywordTypes: keywords,
    TokContext,
    tokContexts: types,
    isIdentifierChar,
    isIdentifierStart,
    Token,
    isNewLine,
    lineBreak,
    lineBreakG,
    nonASCIIwhitespace
  };
  function parse3(input, options) {
    return Parser.parse(input, options);
  }

  // core/src/script/script-parameters.js
  var allowedParameterKey = (k) => /^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(k) && !["__proto__", "constructor", "prototype"].includes(k);
  function parameterValue(def, value) {
    if (def.type === "number") {
      const n = Number(value);
      if (!Number.isFinite(n)) throw Error("\u53C2\u6570\u9700\u8981\u6709\u9650\u6570\u503C");
      return Math.max(def.min ?? -1e6, Math.min(def.max ?? 1e6, n));
    }
    if (def.type === "boolean") return value === true || value === 1 || value === "true";
    const text = String(value);
    if (text.length > 256) throw Error("\u53C2\u6570\u6587\u672C\u6700\u591A 256 \u5B57\u7B26");
    if (def.type === "color" && !/^#[\da-f]{6}$/i.test(text)) throw Error("\u989C\u8272\u9700\u8981 #RRGGBB");
    return text;
  }
  function normalizeParameters(input = []) {
    if (!Array.isArray(input)) throw Error("\u53C2\u6570\u5B9A\u4E49\u9700\u8981\u6570\u7EC4");
    if (input.length > 16) throw Error("\u6A21\u5757\u6700\u591A 16 \u4E2A\u53C2\u6570");
    const keys = /* @__PURE__ */ new Set();
    return input.map((p) => {
      if (!p || typeof p !== "object" || Array.isArray(p)) throw Error("\u6BCF\u4E2A\u53C2\u6570\u9700\u8981\u666E\u901A\u5BF9\u8C61");
      for (const k of Object.keys(p)) if (!["key", "label", "type", "default", "min", "max"].includes(k)) throw Error("\u672A\u77E5\u53C2\u6570\u5B9A\u4E49\u5B57\u6BB5 " + k);
      const key = String(p.key || "");
      if (!allowedParameterKey(key) || keys.has(key)) throw Error("\u53C2\u6570\u540D\u79F0\u65E0\u6548\u6216\u91CD\u590D");
      keys.add(key);
      const type = p.type || "number";
      if (!["number", "boolean", "string", "color", "emitter"].includes(type)) throw Error("\u65E0\u6548\u53C2\u6570\u7C7B\u578B");
      const item = { key, label: String(p.label || key).slice(0, 80), type, default: p.default ?? (type === "boolean" ? false : type === "number" ? 0 : type === "color" ? "#ffffff" : "") };
      if (!["number", "string", "boolean"].includes(typeof item.default)) throw Error("\u53C2\u6570\u9ED8\u8BA4\u503C\u9700\u8981\u6570\u503C\u3001\u6587\u672C\u6216\u5E03\u5C14\u503C");
      for (const k of ["min", "max"]) if (p[k] !== void 0) {
        if (!Number.isFinite(Number(p[k]))) throw Error("\u53C2\u6570\u8303\u56F4\u9700\u8981\u6570\u503C");
        item[k] = Number(p[k]);
      }
      if (item.min > item.max) throw Error("\u6700\u5C0F\u503C\u4E0D\u80FD\u5927\u4E8E\u6700\u5927\u503C");
      item.default = parameterValue(item, item.default);
      return item;
    });
  }
  function parseScript(source) {
    if (typeof source !== "string" || source.length > 32768) throw Error("\u4EE3\u7801\u6700\u591A 32768 \u5B57\u7B26");
    try {
      return parse3(source, { ecmaVersion: 2022, locations: true });
    } catch (e) {
      e.line = e.loc?.line || 1;
      e.column = (e.loc?.column || 0) + 1;
      throw e;
    }
  }
  function scriptParameters(ast) {
    const fail = (node, message) => {
      const e = Error(message);
      e.line = node.loc.start.line;
      e.column = node.loc.start.column + 1;
      throw e;
    };
    let declaration = null, parameters = [], nodes = 0;
    const literal2 = (node, depth = 0) => {
      if (!node) throw Error("\u53C2\u6570\u58F0\u660E\u4E0D\u80FD\u5305\u542B\u7A7A\u9879");
      if (++nodes > 1024 || depth > 8) fail(node, "\u53C2\u6570\u58F0\u660E\u8FC7\u4E8E\u590D\u6742");
      if (node.type === "Literal" && !node.regex && !node.bigint) return node.value;
      if (node.type === "UnaryExpression" && ["+", "-"].includes(node.operator) && node.argument.type === "Literal" && typeof node.argument.value === "number") return node.operator === "-" ? -node.argument.value : node.argument.value;
      if (node.type === "ArrayExpression") return node.elements.map((n) => literal2(n, depth + 1));
      if (node.type === "ObjectExpression") {
        const result = /* @__PURE__ */ Object.create(null);
        for (const p of node.properties) {
          if (p.type !== "Property" || p.kind !== "init" || p.method || p.computed || p.shorthand) fail(p, "\u53C2\u6570\u58F0\u660E\u53EA\u652F\u6301\u666E\u901A\u56FA\u5B9A\u5B57\u6BB5");
          const key = p.key.name ?? p.key.value;
          if (!allowedParameterKey(key) || Object.hasOwn(result, key)) fail(p, "\u53C2\u6570\u58F0\u660E\u5B57\u6BB5\u65E0\u6548\u6216\u91CD\u590D");
          result[key] = literal2(p.value, depth + 1);
        }
        return result;
      }
      fail(node, "\u53C2\u6570\u58F0\u660E\u53EA\u652F\u6301\u9759\u6001\u5B57\u9762\u91CF\uFF0C\u4E0D\u80FD\u8C03\u7528\u51FD\u6570\u6216\u5F15\u7528\u53D8\u91CF");
    };
    for (const node of ast.body) {
      if (node.type !== "VariableDeclaration" || !node.declarations.some((d) => d.id.name === "parameters")) continue;
      if (declaration || node.kind !== "const" || node.declarations.length !== 1) fail(node, "\u53C2\u6570\u8BF7\u5355\u72EC\u58F0\u660E\u4E3A const parameters = [...]");
      declaration = node;
      const value = node.declarations[0].init;
      if (value?.type !== "ArrayExpression") fail(node, "parameters \u9700\u8981\u6570\u7EC4\u5B57\u9762\u91CF");
      try {
        parameters = normalizeParameters(literal2(value));
      } catch (e) {
        if (!e.line) {
          e.line = node.loc.start.line;
          e.column = node.loc.start.column + 1;
        }
        throw e;
      }
    }
    return { declaration, parameters };
  }
  var parameterDeclaration = (parameters) => "const parameters = [\n" + parameters.map((p) => "    " + JSON.stringify(p)).join(",\n") + "\n];\n\n";

  // core/src/script/script-language.js
  var SCRIPT_LIMITS = { source: 32768, functions: 32, nodes: 8192, depth: 24, callback: 4096, step: 1e6 };
  var natives = /* @__PURE__ */ new WeakSet();
  var views = /* @__PURE__ */ new WeakMap();
  var readonly = /* @__PURE__ */ new WeakSet();
  var opaque = /* @__PURE__ */ new WeakMap();
  var forbidden = /* @__PURE__ */ new Set(["__proto__", "prototype", "constructor"]);
  var validKey = (key) => {
    key = String(key);
    if (forbidden.has(key) || key.length > 80) throw Error("\u4E0D\u652F\u6301\u7684\u5C5E\u6027\u540D");
    return key;
  };
  var scriptFunction = (fn) => {
    natives.add(fn);
    return fn;
  };
  var scriptReadonly = (value) => {
    readonly.add(value);
    return value;
  };
  var scriptView = (get2, set2) => {
    const value = /* @__PURE__ */ Object.create(null);
    views.set(value, { get: get2, set: set2 });
    return value;
  };
  var primitive = (value) => {
    if (value !== null && typeof value === "object" || typeof value === "function") throw Error("\u8FD0\u7B97\u9700\u8981\u6570\u503C\u3001\u6587\u672C\u6216\u5E03\u5C14\u503C");
    return value;
  };
  var bounded = (value) => {
    if (typeof value === "string" && value.length > 4096) throw Error("\u6587\u672C\u8D85\u8FC7 4096 \u5B57\u7B26");
    if (typeof value === "number" && !Number.isFinite(value)) throw Error("\u8FD0\u7B97\u7ED3\u679C\u4E0D\u662F\u6709\u9650\u6570\u503C");
    return value;
  };
  var get = (object, key) => {
    key = validKey(key);
    if (views.has(object)) return views.get(object).get(key);
    if (typeof object === "string" && key === "length") return object.length;
    if (!object || typeof object !== "object" || opaque.has(object)) throw Error("\u65E0\u6CD5\u8BFB\u53D6\u6B64\u5C5E\u6027");
    return Object.hasOwn(object, key) ? object[key] : void 0;
  };
  var set = (object, key, value) => {
    key = validKey(key);
    bounded(value);
    if (views.has(object)) {
      const view = views.get(object);
      if (!view.set) throw Error("\u6B64\u5BF9\u8C61\u53EA\u8BFB");
      return view.set(key, value);
    }
    if (!object || typeof object !== "object" || readonly.has(object) || opaque.has(object)) throw Error("\u6B64\u5BF9\u8C61\u53EA\u8BFB");
    if (Array.isArray(object)) {
      if (!/^\d+$/.test(key) || Number(key) >= 64) throw Error("\u6570\u7EC4\u6700\u591A 64 \u9879");
    } else if (!Object.hasOwn(object, key) && Object.keys(object).length >= 32) throw Error("\u5BF9\u8C61\u6700\u591A 32 \u4E2A\u5B57\u6BB5");
    object[key] = value;
    return value;
  };
  var math = /* @__PURE__ */ Object.create(null);
  for (const key of ["abs", "min", "max", "floor", "ceil", "round", "sqrt", "pow", "sin", "cos", "tan", "atan2", "hypot", "sign", "exp", "log"]) math[key] = scriptFunction((...args) => bounded(Math[key](...args.map(primitive))));
  math.PI = Math.PI;
  math.E = Math.E;
  scriptReadonly(math);
  var binary = {
    "+": (a, b) => a + b,
    "-": (a, b) => a - b,
    "*": (a, b) => a * b,
    "/": (a, b) => a / b,
    "%": (a, b) => a % b,
    "**": (a, b) => a ** b,
    "<": (a, b) => a < b,
    "<=": (a, b) => a <= b,
    ">": (a, b) => a > b,
    ">=": (a, b) => a >= b,
    "===": (a, b) => a === b,
    "!==": (a, b) => a !== b,
    "==": (a, b) => a == b,
    "!=": (a, b) => a != b,
    "&": (a, b) => a & b,
    "|": (a, b) => a | b,
    "^": (a, b) => a ^ b,
    "<<": (a, b) => a << b,
    ">>": (a, b) => a >> b,
    ">>>": (a, b) => a >>> b
  };
  var RETURN = Symbol();
  var BREAK = Symbol();
  var CONTINUE = Symbol();
  var ScriptError = class extends Error {
    constructor(message, line = 1, column = 1) {
      super(message);
      this.line = line;
      this.column = column;
    }
  };
  var BudgetExhausted = class extends Error {
    constructor() {
      super("\u672C\u6B65\u811A\u672C\u6307\u4EE4\u9884\u7B97\u5DF2\u7528\u5B8C");
      this.budgetExhausted = true;
    }
  };
  function compileScript(source, { hooks = ["onSpawn", "onUpdate", "onCollision", "onContactEnd", "onDeath"] } = {}) {
    if (typeof source !== "string" || source.length > SCRIPT_LIMITS.source) throw new ScriptError("\u4EE3\u7801\u6700\u591A 32768 \u5B57\u7B26");
    const ast = parseScript(source), { declaration } = scriptParameters(ast);
    const functions = /* @__PURE__ */ new Map();
    let nodes = 0;
    const fail = (node, message) => {
      throw new ScriptError(message, node.loc.start.line, node.loc.start.column + 1);
    };
    for (const node of ast.body) {
      if (node.type === "EmptyStatement" || node === declaration) continue;
      if (node.type !== "FunctionDeclaration" || node.async || node.generator || !node.id) fail(node, "\u9876\u5C42\u53EA\u652F\u6301\u547D\u540D\u51FD\u6570\u548C const parameters \u53C2\u6570\u58F0\u660E");
      if (functions.has(node.id.name) || functions.size >= SCRIPT_LIMITS.functions) fail(node, "\u51FD\u6570\u91CD\u590D\u6216\u8D85\u8FC7 32 \u4E2A");
      const handle = /* @__PURE__ */ Object.create(null), fn = { name: node.id.name, node, handle, frames: [] };
      opaque.set(handle, fn);
      functions.set(fn.name, fn);
    }
    const globals = new Map([["Math", math], ["undefined", void 0], ...Array.from(functions, ([key, fn]) => [key, fn.handle])]);
    const charge = (state3, node) => {
      state3.line = node.loc.start.line;
      state3.column = node.loc.start.column + 1;
      if (--state3.left < 0) throw Error("\u811A\u672C\u8D85\u8FC7\u6267\u884C\u6307\u4EE4\u9884\u7B97");
      if (--state3.budget.left < 0) throw new BudgetExhausted();
    };
    for (const fn of functions.values()) {
      let slots = 0, loops = 0, scopes = [/* @__PURE__ */ new Map()];
      const declare = (node, name, constant = false) => {
        validKey(name);
        if (scopes.at(-1).has(name)) fail(node, "\u91CD\u590D\u53D8\u91CF " + name);
        const slot = { index: slots++, constant };
        scopes.at(-1).set(name, slot);
        return slot;
      };
      const resolve = (node, name) => {
        for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(name)) return scopes[i].get(name);
        if (globals.has(name)) return { global: true, value: globals.get(name), constant: true };
        fail(node, "\u672A\u77E5\u53D8\u91CF " + name);
      };
      const wrap = (node, operation) => {
        if (++nodes > SCRIPT_LIMITS.nodes) fail(node, "\u811A\u672C\u8BED\u6CD5\u8282\u70B9\u8FC7\u591A");
        return (env, state3) => {
          charge(state3, node);
          return operation(env, state3);
        };
      };
      const keyExpr = (node) => node.computed ? expr(node.property) : () => node.property.name;
      const assign = (node, right, op = "=", postfix = false) => {
        let read, write;
        if (node.type === "Identifier") {
          const slot = resolve(node, node.name);
          if (slot.constant) fail(node, "\u4E0D\u80FD\u4FEE\u6539\u5E38\u91CF " + node.name);
          read = (e) => e[slot.index];
          write = (e, s, v) => e[slot.index] = v;
        } else if (node.type === "MemberExpression") {
          const object = expr(node.object), key = keyExpr(node);
          return (env, state3) => {
            const o = object(env, state3), k = key(env, state3), old = op === "=" ? void 0 : get(o, k), value = right(env, state3);
            const result = op === "=" ? value : bounded(binary[op.slice(0, -1)](primitive(old), primitive(value)));
            set(o, k, result);
            return postfix ? old : result;
          };
        } else fail(node, "\u8D4B\u503C\u76EE\u6807\u9700\u8981\u53D8\u91CF\u6216\u7C92\u5B50\u5C5E\u6027");
        return (env, state3) => {
          const old = op === "=" ? void 0 : read(env), value = right(env, state3), result = op === "=" ? value : bounded(binary[op.slice(0, -1)](primitive(old), primitive(value)));
          write(env, state3, result);
          return postfix ? old : result;
        };
      };
      const expr = (node) => {
        if (!node) return () => void 0;
        let operation;
        switch (node.type) {
          case "Literal":
            if (node.regex || node.bigint) fail(node, "\u4E0D\u652F\u6301\u6B63\u5219\u6216 BigInt");
            bounded(node.value);
            operation = () => node.value;
            break;
          case "Identifier": {
            const slot = resolve(node, node.name);
            operation = slot.global ? () => slot.value : (e) => e[slot.index];
            break;
          }
          case "MemberExpression": {
            if (node.optional) fail(node, "\u4E0D\u652F\u6301\u53EF\u9009\u94FE");
            const object = expr(node.object), key = keyExpr(node);
            operation = (e, s) => get(object(e, s), key(e, s));
            break;
          }
          case "BinaryExpression": {
            const op = binary[node.operator];
            if (!op) fail(node, "\u4E0D\u652F\u6301\u8FD0\u7B97\u7B26 " + node.operator);
            const a = expr(node.left), b = expr(node.right);
            operation = (e, s) => bounded(op(primitive(a(e, s)), primitive(b(e, s))));
            break;
          }
          case "LogicalExpression": {
            const a = expr(node.left), b = expr(node.right);
            operation = (e, s) => {
              const v = a(e, s);
              return node.operator === "&&" ? v ? b(e, s) : v : node.operator === "||" ? v ? v : b(e, s) : v == null ? b(e, s) : v;
            };
            break;
          }
          case "UnaryExpression": {
            const a = expr(node.argument);
            if (!["!", "-", "+", "~", "typeof"].includes(node.operator)) fail(node, "\u4E0D\u652F\u6301\u6B64\u4E00\u5143\u64CD\u4F5C");
            operation = (e, s) => {
              const v = primitive(a(e, s));
              return bounded(node.operator === "!" ? !v : node.operator === "-" ? -v : node.operator === "+" ? +v : node.operator === "~" ? ~v : typeof v);
            };
            break;
          }
          case "ConditionalExpression": {
            const a = expr(node.test), b = expr(node.consequent), c = expr(node.alternate);
            operation = (e, s) => a(e, s) ? b(e, s) : c(e, s);
            break;
          }
          case "ArrayExpression": {
            if (node.elements.length > 64) fail(node, "\u6570\u7EC4\u6700\u591A 64 \u9879");
            const values = node.elements.map(expr);
            operation = (e, s) => {
              if (++s.allocations > 128) throw Error("\u5355\u6B21\u56DE\u8C03\u521B\u5EFA\u5BF9\u8C61\u8FC7\u591A");
              return values.map((v) => v(e, s));
            };
            break;
          }
          case "ObjectExpression": {
            if (node.properties.length > 32) fail(node, "\u5BF9\u8C61\u6700\u591A 32 \u4E2A\u5B57\u6BB5");
            const entries = node.properties.map((p) => {
              if (p.type !== "Property" || p.kind !== "init" || p.method || p.computed) fail(p, "\u5BF9\u8C61\u4EC5\u652F\u6301\u666E\u901A\u56FA\u5B9A\u5B57\u6BB5");
              const key = validKey(p.key.name ?? p.key.value);
              return [key, expr(p.value)];
            });
            operation = (e, s) => {
              if (++s.allocations > 128) throw Error("\u5355\u6B21\u56DE\u8C03\u521B\u5EFA\u5BF9\u8C61\u8FC7\u591A");
              const v = /* @__PURE__ */ Object.create(null);
              for (const [key, read] of entries) v[key] = read(e, s);
              return v;
            };
            break;
          }
          case "AssignmentExpression":
            if (node.operator !== "=" && !binary[node.operator.slice(0, -1)]) fail(node, "\u4E0D\u652F\u6301\u8D4B\u503C\u64CD\u4F5C");
            operation = assign(node.left, expr(node.right), node.operator);
            break;
          case "UpdateExpression":
            operation = assign(node.argument, () => 1, node.operator === "++" ? "+=" : "-=", !node.prefix);
            break;
          case "CallExpression": {
            if (node.optional || node.arguments.length > 16) fail(node, "\u8C03\u7528\u6700\u591A 16 \u4E2A\u53C2\u6570");
            const callee = expr(node.callee), args = node.arguments.map(expr);
            operation = (e, s) => {
              const callable = callee(e, s), values = args.map((a) => a(e, s));
              if (natives.has(callable)) return bounded(callable(...values));
              const target = opaque.get(callable);
              if (!target) throw Error("\u6B64\u503C\u4E0D\u53EF\u8C03\u7528");
              return invoke(target, values, s);
            };
            break;
          }
          default:
            fail(node, "\u4E0D\u652F\u6301\u7684\u8BED\u6CD5\uFF1A" + node.type);
        }
        return wrap(node, operation);
      };
      const block = (list, newScope = true) => {
        if (newScope) scopes.push(/* @__PURE__ */ new Map());
        const statements = list.map(statement);
        if (newScope) scopes.pop();
        return (e, s) => {
          for (const run of statements) {
            const result = run(e, s);
            if (result) return result;
          }
        };
      };
      const statement = (node) => {
        let run;
        switch (node.type) {
          case "EmptyStatement":
            run = () => {
            };
            break;
          case "BlockStatement":
            run = block(node.body);
            break;
          case "ExpressionStatement": {
            const value = expr(node.expression);
            run = (e, s) => {
              value(e, s);
            };
            break;
          }
          case "VariableDeclaration": {
            if (!["let", "const"].includes(node.kind)) fail(node, "\u53D8\u91CF\u8BF7\u4F7F\u7528 let \u6216 const\uFF1B\u4E0D\u652F\u6301 var \u63D0\u5347");
            const vars = node.declarations.map((d) => {
              if (d.id.type !== "Identifier") fail(d, "\u4E0D\u652F\u6301\u89E3\u6784");
              const read = expr(d.init), slot = declare(d, d.id.name, node.kind === "const");
              return [slot.index, read];
            });
            run = (e, s) => {
              for (const [index, read] of vars) e[index] = read(e, s);
            };
            break;
          }
          case "IfStatement": {
            const test = expr(node.test), yes = statement(node.consequent), no = node.alternate ? statement(node.alternate) : () => {
            };
            run = (e, s) => test(e, s) ? yes(e, s) : no(e, s);
            break;
          }
          case "ReturnStatement": {
            const value = expr(node.argument);
            run = (e, s) => {
              s.returnValue = value(e, s);
              return RETURN;
            };
            break;
          }
          case "WhileStatement":
          case "ForStatement": {
            scopes.push(/* @__PURE__ */ new Map());
            const init = node.init ? node.init.type === "VariableDeclaration" ? statement(node.init) : expr(node.init) : () => {
            }, test = node.test ? expr(node.test) : () => true, update = expr(node.update);
            loops++;
            const body = statement(node.body);
            loops--;
            scopes.pop();
            run = (e, s) => {
              init(e, s);
              while (test(e, s)) {
                charge(s, node);
                const result = body(e, s);
                if (result === RETURN) return result;
                if (result === BREAK) break;
                update(e, s);
              }
            };
            break;
          }
          case "BreakStatement":
          case "ContinueStatement":
            if (!loops || node.label) fail(node, "break/continue \u53EA\u80FD\u7528\u4E8E\u5F53\u524D\u5FAA\u73AF");
            run = () => node.type === "BreakStatement" ? BREAK : CONTINUE;
            break;
          default:
            fail(node, "\u4E0D\u652F\u6301\u7684\u8BED\u6CD5\uFF1A" + node.type);
        }
        return wrap(node, run);
      };
      fn.params = fn.node.params.map((p) => {
        if (p.type !== "Identifier") fail(p, "\u53C2\u6570\u53EA\u80FD\u662F\u540D\u79F0");
        return declare(p, p.name).index;
      });
      fn.body = block(fn.node.body.body, false);
      fn.slots = slots;
      delete fn.node;
    }
    function invoke(fn, args, state3) {
      if (++state3.depth > SCRIPT_LIMITS.depth) throw Error("\u51FD\u6570\u8C03\u7528\u5C42\u6570\u8D85\u8FC7 24");
      const frame = fn.frames[state3.depth] || (fn.frames[state3.depth] = new Array(fn.slots));
      frame.fill(void 0);
      for (let i = 0; i < fn.params.length; i++) frame[fn.params[i]] = args[i];
      try {
        state3.returnValue = void 0;
        const result = fn.body(frame, state3);
        return result === RETURN ? state3.returnValue : void 0;
      } finally {
        state3.depth--;
      }
    }
    const state2 = {};
    return {
      hooks: [...functions.keys()].filter((k) => hooks.includes(k)),
      execute(hook, args, budget = { left: SCRIPT_LIMITS.step }) {
        const fn = functions.get(hook);
        if (!fn) return;
        Object.assign(state2, { left: SCRIPT_LIMITS.callback, budget, depth: 0, line: 1, column: 1, allocations: 0, returnValue: void 0 });
        try {
          return invoke(fn, args, state2);
        } catch (error) {
          if (error?.budgetExhausted) throw error;
          throw new ScriptError(error.message, state2.line, state2.column);
        }
      }
    };
  }

  // core/src/script/script-model.js
  var SCRIPT_MODULE_LIMIT = 32;
  function normalizeModule(input = {}) {
    const id = String(input.id || "").trim().slice(0, 80);
    if (!id || ["__proto__", "constructor", "prototype"].includes(id)) throw Error("\u811A\u672C\u6A21\u5757\u9700\u8981\u6709\u6548 ID");
    let code = String(input.code || "");
    const declared = scriptParameters(parseScript(code));
    let parameters = declared.parameters;
    if (!declared.declaration && input.parameterSource !== "code" && input.parameters !== void 0) {
      parameters = normalizeParameters(input.parameters);
      if (parameters.length) code = parameterDeclaration(parameters) + code;
    }
    if (code.length > 32768) throw Error("\u4EE3\u7801\u6700\u591A 32768 \u5B57\u7B26");
    return { id, name: String(input.name || id).slice(0, 80), code, parameterSource: "code", parameters };
  }
  function normalizeScript(input = {}) {
    input = input && typeof input === "object" ? input : {};
    const params = {};
    for (const [key, value] of Object.entries(input.params || {}).slice(0, 16)) if (allowedParameterKey(key) && ["number", "boolean", "string"].includes(typeof value)) params[key] = typeof value === "string" ? value.slice(0, 256) : value;
    return { enabled: input.enabled !== false, moduleId: String(input.moduleId || "").slice(0, 80), params };
  }
  function normalizeModules(input = {}) {
    const result = {};
    for (const [id, v] of Object.entries(input || {}).slice(0, SCRIPT_MODULE_LIMIT)) {
      if (["__proto__", "constructor", "prototype"].includes(id)) continue;
      try {
        result[id] = normalizeModule({ ...v, id });
      } catch {
        result[id] = { id, name: String(v?.name || id), code: String(v?.code || "").slice(0, 32768), parameters: [] };
      }
    }
    return result;
  }
  function validateModule(input) {
    try {
      const module = normalizeModule(input), program = compileScript(module.code);
      return { ok: true, module, hooks: program.hooks };
    } catch (e) {
      return { ok: false, error: e.message, line: e.line || 1, column: e.column || 1 };
    }
  }

  // particles/src/authoring.js
  var MODULE_TYPES = {
    emitter: { stage: "spawn", fixed: true },
    rate: { stage: "spawn", neutral: { rate: 0 } },
    burst: { stage: "spawn", neutral: { burst: 0 } },
    bursts: { stage: "spawn", neutral: { bursts: [] } },
    distance: { stage: "spawn", neutral: { spawnDistance: 0 } },
    eventOnly: { stage: "spawn", neutral: { eventOnly: false } },
    shape: { stage: "init", neutral: { "shape.type": "point" } },
    initial: { stage: "init", fixed: true },
    recycle: { stage: "init", neutral: { "environment.recycle": false } },
    gravity: { stage: "update", neutral: { "motion.gravityX": 0, "motion.gravityY": 0 } },
    wind: { stage: "update", neutral: { "motion.windX": 0, "motion.windY": 0 } },
    drag: { stage: "update", neutral: { "motion.drag": 0 } },
    jitter: { stage: "update", neutral: { "motion.noise": 0 } },
    sizeLife: { stage: "update", neutral: { "curves.size": [[0, 1], [1, 1]] } },
    alphaLife: { stage: "update", neutral: { "curves.alpha": [[0, 1], [1, 1]] } },
    speedLife: { stage: "update", neutral: { "curves.speed": [[0, 1], [1, 1]] } },
    rotationLife: { stage: "update", neutral: { "curves.rotation": [[0, 0], [1, 0]] } },
    colorLife: { stage: "update", neutral: { "curves.color": [[0, "#ffffff"], [1, "#ffffff"]] } },
    collision: { stage: "update", neutral: { "collision.enabled": false } },
    physics: { stage: "update", neutral: { "physics.enabled": false } },
    // 一列里的一项：栈里一项对应列表里 id 相同的那一条
    force: { stage: "update", list: "forces" },
    setInit: { stage: "init", list: "setters", match: (it) => it.stage === "init" },
    setUpdate: { stage: "update", list: "setters", match: (it) => it.stage !== "init" },
    event: { stage: "event", list: "events" },
    look: { stage: "look", fixed: true },
    shader: { stage: "look", neutral: { "appearance.shader.enabled": false } },
    trail: { stage: "look", neutral: { "trail.mode": "none" } },
    light: { stage: "look", neutral: { "lighting.glow": 0, "lighting.illuminate": 0 } },
    transition: { stage: "event", neutral: { "transition.enabled": false } },
    script: { stage: "update", neutral: { "script.moduleId": "" } }
  };
  var DEFAULT_ORDER = Object.keys(MODULE_TYPES);
  var getPath = (o, path) => path.split(".").reduce((x, k) => x === null || x === void 0 ? void 0 : x[k], o);
  var setPath = (o, path, value) => {
    const keys = path.split(".");
    let x = o;
    for (const k of keys.slice(0, -1)) {
      if (!x[k] || typeof x[k] !== "object") {
        x[k] = {};
      }
      x = x[k];
    }
    x[keys.at(-1)] = copy(value);
  };
  var same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  var moduleInUse = (config, type) => {
    const def = MODULE_TYPES[type];
    if (!def || def.list) {
      return false;
    }
    if (def.fixed) {
      return true;
    }
    return Object.entries(def.neutral).some(([path, value]) => {
      const current2 = getPath(config, path);
      return current2 !== void 0 && !same(current2, value);
    });
  };
  var deriveStack = (config) => DEFAULT_ORDER.flatMap((type) => {
    const def = MODULE_TYPES[type];
    if (def.list) {
      return listItems(config, type).map((it) => ({ id: it.id, type, on: true }));
    }
    return moduleInUse(config, type) ? [{ id: type, type, on: true }] : [];
  });
  var listItems = (config, type) => {
    const def = MODULE_TYPES[type];
    const list = Array.isArray(config?.[def.list]) ? config[def.list] : [];
    return def.match ? list.filter(def.match) : list;
  };
  var listTypeOf = (config, id) => Object.keys(MODULE_TYPES).find((type) => MODULE_TYPES[type].list && listItems(config, type).some((it) => it.id === id));
  var hsl = (value) => {
    const n = parseInt(String(value).slice(1, 7), 16);
    const r = (n >> 16 & 255) / 255, g2 = (n >> 8 & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g2, b), min = Math.min(r, g2, b), l = (max + min) / 2, d = max - min;
    if (!d) {
      return [0, 0, l];
    }
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = max === r ? ((g2 - b) / d + 6) % 6 : max === g2 ? (b - r) / d + 2 : (r - g2) / d + 4;
    return [h * 60, s, l];
  };
  var hex = (h, s, l) => {
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(h / 60 % 2 - 1)), m = l - c / 2;
    const [r, g2, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return `#${[r, g2, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("")}`;
  };
  var recolor = (stops, color2) => {
    const [h, s] = hsl(color2);
    const n = parseInt(String(color2).slice(1, 7), 16);
    const rgb2 = [n >> 16 & 255, n >> 8 & 255, n & 255];
    return (stops || [[0, "#ffffff"]]).map(([t, c]) => {
      const [, cs, cl] = hsl(c);
      if (cs < 0.12) {
        return [t, `#${rgb2.map((v) => Math.round(v * cl).toString(16).padStart(2, "0")).join("")}`];
      }
      return [t, hex(h, s, cl)];
    });
  };
  var PARAM_TYPES = ["number", "color", "bool"];
  var RESERVED_PARAM_NAMES = /* @__PURE__ */ new Set([
    "amount",
    "size",
    "direction",
    "opacity",
    "color",
    "count",
    "\u6570\u91CF",
    "\u5927\u5C0F",
    "\u65B9\u5411",
    "\u4E0D\u900F\u660E\u5EA6",
    "\u989C\u8272",
    "\u7C92\u5B50\u6570"
  ]);
  var PARAM_ID = /^[A-Za-z0-9_一-鿿]{1,40}$/;
  var COLOR = /^#[0-9a-f]{6}$/i;
  var normalizeParams = (v) => {
    const out = [];
    for (const p of Array.isArray(v) ? v : []) {
      if (!p || typeof p !== "object" || out.length >= 16) {
        continue;
      }
      const id = String(p.id || "").trim();
      if (!PARAM_ID.test(id) || out.some((x) => x.id === id)) {
        continue;
      }
      const type = PARAM_TYPES.includes(p.type) ? p.type : "number";
      const min = number(p.min, 0), max = number(p.max, type === "number" ? 2 : 1);
      const lo = Math.min(min, max), hi = Math.max(min, max);
      let def;
      if (type === "color") {
        def = COLOR.test(String(p.default)) ? String(p.default).toLowerCase() : "#ffffff";
      } else if (type === "bool") {
        def = Boolean(p.default);
      } else {
        def = clamp(number(p.default, 1), lo, hi);
      }
      let name = String(p.name || id).trim().slice(0, 40) || id;
      for (let n = 2; RESERVED_PARAM_NAMES.has(name.toLowerCase()) || out.some((x) => x.name === name); n++) {
        name = `${String(p.name || id).trim().slice(0, 36)} ${n}`;
      }
      out.push({
        id,
        name,
        type,
        default: def,
        ...type === "number" ? { min: lo, max: hi, step: clamp(number(p.step, 0.01), 1e-4, 1e3) } : {}
      });
    }
    return out;
  };
  var normalizeStack = (v, config) => {
    if (!Array.isArray(v)) {
      return deriveStack(config);
    }
    const out = [];
    for (const it of v) {
      if (!it || typeof it !== "object" || out.length >= 64) {
        continue;
      }
      const type = String(it.type || "");
      const def = MODULE_TYPES[type];
      if (!def) {
        continue;
      }
      const id = String(it.id || type).slice(0, 40);
      if (out.some((x) => x.id === id) || !def.list && id !== type) {
        continue;
      }
      if (def.list) {
        const real = listTypeOf(config, id);
        if (!real) {
          continue;
        }
        out.push({ id, type: real, on: it.on !== false });
        continue;
      }
      out.push({ id, type, on: def.fixed ? true : it.on !== false });
    }
    for (const type of DEFAULT_ORDER) {
      if (MODULE_TYPES[type].fixed && !out.some((x) => x.type === type)) {
        out.push({ id: type, type, on: true });
      }
      if (MODULE_TYPES[type].list) {
        for (const item of listItems(config, type)) {
          if (!out.some((x) => x.id === item.id)) {
            out.push({ id: item.id, type, on: true });
          }
        }
      }
    }
    return out;
  };
  var normalizeBind = (v, params) => {
    const out = {};
    if (!v || typeof v !== "object") {
      return out;
    }
    for (const [path, b] of Object.entries(v)) {
      if (!b || typeof b !== "object" || !/^[a-zA-Z.]{1,60}$/.test(path)) {
        continue;
      }
      const param = String(b.param || "");
      if (!params.some((p) => p.id === param)) {
        continue;
      }
      out[path] = { param, scale: number(b.scale, 1) };
    }
    return out;
  };
  var EXPR_BIRTH = { life: "life", speed: "speed", size: "size", rotation: "rotation", spin: "spin" };
  var EXPR_PATHS = [
    "rate",
    "speed",
    "life",
    "size",
    "direction",
    "spread",
    "rotation",
    "spin",
    "motion.gravityX",
    "motion.gravityY",
    "motion.windX",
    "motion.windY",
    "motion.drag",
    "motion.noise",
    "shape.width",
    "shape.height"
  ];
  var normalizeExprs = (v) => {
    const out = {};
    if (!v || typeof v !== "object") {
      return out;
    }
    for (const [path, src] of Object.entries(v)) {
      if (EXPR_PATHS.includes(path) && typeof src === "string" && src.trim()) {
        out[path] = src.slice(0, 2e3);
      }
    }
    return out;
  };
  var paramValues = (params, given) => {
    const out = {};
    for (const p of params || []) {
      const v = given && Object.hasOwn(given, p.id) ? given[p.id] : void 0;
      if (p.type === "color") {
        out[p.id] = COLOR.test(String(v)) ? String(v).toLowerCase() : p.default;
      } else if (p.type === "bool") {
        out[p.id] = v === void 0 ? p.default : v === true || v === 1 || ["true", "1", "on", "\u5F00"].includes(String(v));
      } else {
        out[p.id] = v === void 0 || !Number.isFinite(Number(v)) ? p.default : Number(v);
      }
    }
    return out;
  };
  var applyBind = (config, path, b, value, param) => {
    const current2 = getPath(config, path);
    if (current2 === void 0) {
      return;
    }
    if (param.type === "color") {
      if (typeof current2 === "string") {
        setPath(config, path, value);
      } else if (Array.isArray(current2) && Array.isArray(current2[0]) && typeof current2[0][1] === "string") {
        setPath(config, path, recolor(current2, value));
      }
      return;
    }
    if (param.type === "bool") {
      if (typeof current2 === "boolean") {
        setPath(config, path, b.scale < 0 ? !value : Boolean(value));
      }
      return;
    }
    const k = Number(value) * b.scale;
    if (Array.isArray(current2) && current2.length === 2 && current2.every((n) => typeof n === "number")) {
      setPath(config, path, [current2[0] * k, current2[1] * k]);
    } else if (typeof current2 === "number") {
      setPath(config, path, k);
    }
  };
  var compileLayer = (layer, params = [], values = {}, attributes = []) => {
    const out = copy(layer);
    out.attributes = copy(attributes);
    const stack = normalizeStack(layer.stack, layer);
    const live = new Set(stack.filter((it) => it.on).map((it) => it.id));
    const order = new Map(stack.map((it, i) => [it.id, i]));
    for (const key of new Set(Object.values(MODULE_TYPES).filter((d) => d.list).map((d) => d.list))) {
      if (Array.isArray(out[key])) {
        out[key] = out[key].filter((it) => live.has(it.id)).sort((a, b) => order.get(a.id) - order.get(b.id));
      }
    }
    for (const [type, def] of Object.entries(MODULE_TYPES)) {
      if (def.fixed || def.list || live.has(type)) {
        continue;
      }
      for (const [path, value] of Object.entries(def.neutral)) {
        if (getPath(out, path) !== void 0) {
          setPath(out, path, value);
        }
      }
    }
    const bind = normalizeBind(layer.bind, params);
    for (const [path, b] of Object.entries(bind)) {
      const param = params.find((p) => p.id === b.param);
      applyBind(out, path, b, values[b.param], param);
    }
    const exprs = normalizeExprs(layer.exprs);
    for (const [path, src] of Object.entries(exprs)) {
      if (EXPR_BIRTH[path]) {
        out.setters = [...out.setters || [], { id: `expr-${path}`, stage: "init", target: EXPR_BIRTH[path], op: "set", source: { mode: "expr", expr: src } }];
      } else {
        out.modulate = [...(out.modulate || []).filter((m) => m.path !== path), { path, mode: "expr", expr: src }];
      }
    }
    out.paramValues = { ...values };
    out.paramDefs = params.map((p) => ({ id: p.id, name: p.name, type: p.type, default: p.default }));
    delete out.stack;
    delete out.bind;
    delete out.exprs;
    return out;
  };

  // particles/src/frames.js
  var MAX_FRAMES = 64;
  var FRAME_MODES = ["fps", "once", "pingpong", "life"];
  var BEAT_RANGE = [0.05, 100];
  var finite = (x, fallback) => Number.isFinite(Number(x)) ? Number(x) : fallback;
  var normalizeFrames = (raw) => (Array.isArray(raw) ? raw : []).map((f) => {
    if (typeof f === "string") {
      return f ? { source: f, d: 1 } : null;
    }
    if (!f || typeof f !== "object" || typeof f.source !== "string" || !f.source) {
      return null;
    }
    return { source: f.source, d: Math.max(BEAT_RANGE[0], Math.min(BEAT_RANGE[1], finite(f.d, 1))) };
  }).filter(Boolean).slice(0, MAX_FRAMES);
  var sequenceOf = (look2) => Array.isArray(look2?.frames) && look2.frames.length > 1 ? look2.frames : null;
  var frameCountOf = (look2) => {
    const seq = sequenceOf(look2);
    return seq ? seq.length : Math.max(1, (look2?.columns || 1) * (look2?.rows || 1));
  };
  var packLayout = (count, cell) => {
    const columns = Math.max(1, Math.min(count, Math.floor(4096 / Math.max(1, cell))));
    const rows = Math.ceil(count / columns);
    return { columns, rows, wrapCell: columns * rows > count ? count : -1 };
  };
  var cellLimitOf = (count) => count <= 16 ? 512 : 256;
  var frameClock = (look2, count = frameCountOf(look2)) => {
    const n = Math.max(1, Math.floor(count));
    if (n <= 1) {
      return () => 0;
    }
    const mode = FRAME_MODES.includes(look2.frameMode) ? look2.frameMode : "fps";
    const fps = Math.max(0, finite(look2.fps, 12));
    const blend = Boolean(look2.frameBlend);
    const seq = sequenceOf(look2);
    const beats = seq && seq.length === n ? seq.map((f) => f.d > 0 ? f.d : 1) : null;
    const uneven = Boolean(beats && beats.some((d) => Math.abs(d - 1) > 1e-9));
    const ends = new Float64Array(n);
    {
      let acc = 0;
      for (let i = 0; i < n; i++) {
        acc += uneven ? beats[i] : 1;
        ends[i] = acc;
      }
    }
    const total = ends[n - 1];
    if (!uneven && mode === "fps") {
      return blend ? (age, life, start) => (start + age * fps) % n : (age, life, start) => Math.floor((start + age * fps) % n);
    }
    if (!uneven && mode === "life") {
      return (age, life, start) => {
        const f = (Math.min(n - 1e-3, age / life * n) + start) % n;
        return blend ? f : Math.floor(f);
      };
    }
    const lenOf = (i) => uneven ? beats[i] : 1;
    const startOf = (i) => i > 0 ? ends[i - 1] : 0;
    const indexAt = (pos) => {
      if (!uneven) {
        return Math.min(n - 1, Math.floor(pos));
      }
      let lo = 0, hi = n - 1;
      while (lo < hi) {
        const mid = lo + hi >> 1;
        if (pos < ends[mid]) {
          hi = mid;
        } else {
          lo = mid + 1;
        }
      }
      return lo;
    };
    const at2 = (pos) => {
      if (!uneven) {
        return blend ? pos : Math.floor(pos);
      }
      const i = indexAt(pos);
      return blend ? i + Math.min(0.999, Math.max(0, (pos - startOf(i)) / lenOf(i))) : i;
    };
    const wrap = (pos) => (pos % total + total) % total;
    const offsetOf = (start) => {
      const k = (Math.floor(start) % n + n) % n;
      return uneven ? startOf(k) : k;
    };
    if (mode === "life") {
      return (age, life, start) => at2(wrap(Math.min(total - 1e-3, age / (life > 0 ? life : 1) * total) + offsetOf(start)));
    }
    if (mode === "once") {
      return (age, life, start) => {
        const pos = offsetOf(start) + age * fps;
        return pos >= total ? n - 1 : at2(pos);
      };
    }
    if (mode === "pingpong") {
      const span = 2 * total - lenOf(0) - lenOf(n - 1);
      return (age, life, start) => {
        let pos = offsetOf(start) + age * fps;
        pos = (pos % span + span) % span;
        if (pos < total) {
          return at2(pos);
        }
        let back = pos - total;
        for (let i = n - 2; i >= 1; i--) {
          const d = lenOf(i);
          if (back < d) {
            return i;
          }
          back -= d;
        }
        return 0;
      };
    }
    return (age, life, start) => at2(wrap(offsetOf(start) + age * fps));
  };

  // particles/src/config.js
  var VERSION = 1;
  var ID = "gandiParticles";
  var NAME = "Gandi \u7C92\u5B50\u7CFB\u7EDF";
  var CONFIG_KEY = ID[0].toLowerCase() + ID.slice(1);
  var LEGACY_CONFIG_KEYS = ["witcatParticles"];
  var isPlacedId = (id) => {
    const s = String(id);
    return s.startsWith("rig:") || s.startsWith("scene:");
  };
  var LIMITS = { emitters: 64, rigEmitters: 2048, particles: 1e4, perEmitter: 1e4, events: 1024, colliders: 256, assets: 128, assetEmitters: 16 };
  var clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  var number = (x, fallback = 0) => Number.isFinite(Number(x)) ? Number(x) : fallback;
  var copy = (value) => {
    if (Array.isArray(value)) return value.map(copy);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, copy(v)]));
    return value;
  };
  var enumValue = (v, values, fallback) => values.includes(v) ? v : fallback;
  var color = (v) => /^#[0-9a-f]{6}$/i.test(String(v)) ? String(v).toLowerCase() : "#ffffff";
  var rgb = (v) => [1, 3, 5].map((i) => parseInt(color(v).slice(i, i + 2), 16) / 255);
  var range = (v, fallback, min, max) => {
    const a = clamp(number(Array.isArray(v) ? v[0] : v, fallback[0]), min, max);
    const b = clamp(number(Array.isArray(v) ? v[1] : v, fallback[1]), min, max);
    return [Math.min(a, b), Math.max(a, b)];
  };
  var curve = (v, fallback, min = -1e5, max = 1e5) => {
    const points = Array.isArray(v) ? v.filter((x) => Array.isArray(x) && x.length >= 2).slice(0, 32) : fallback;
    const sorted = points.map(([t, n]) => [clamp(number(t), 0, 1), clamp(number(n), min, max)]).sort((a, b) => a[0] - b[0]);
    return sorted.length ? sorted : copy(fallback);
  };
  var sampleCurve = (points, t) => {
    if (t <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) if (t <= points[i][0]) {
      const a = points[i - 1], b = points[i];
      return a[1] + (b[1] - a[1]) * clamp((t - a[0]) / Math.max(b[0] - a[0], 1e-9), 0, 1);
    }
    return points.at(-1)[1];
  };
  var gradient = (v) => {
    const points = Array.isArray(v) ? v.filter((x) => Array.isArray(x) && x.length >= 2).slice(0, 16) : [[0, "#ffffff"], [1, "#ffffff"]];
    return points.length ? points.map(([t, c]) => [clamp(number(t), 0, 1), color(c)]).sort((a, b) => a[0] - b[0]) : [[0, "#ffffff"]];
  };
  var affected = (v) => v === "all" || v === void 0 ? "all" : [...new Set((Array.isArray(v) ? v : String(v).split(/[,，\s]+/)).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 16))].sort((a, b) => a - b);
  var PHYSICS_KEYS = ["world", "mode", "liquid", "radiusMode", "radiusScale", "speedCurve", "rotationCurve", "exitVelocity"];
  var normalizePhysics = (v) => {
    const input = v && typeof v === "object" ? v : {}, out = { enabled: Boolean(input.enabled) };
    for (const key of PHYSICS_KEYS) if (["string", "number"].includes(typeof input[key]) && input[key] !== "") out[key] = input[key];
    const point = {};
    if (input.point && typeof input.point === "object") {
      for (const [key, value] of Object.entries(input.point)) if (["__proto__", "prototype", "constructor"].includes(key)) continue;
      else if (["number", "string", "boolean"].includes(typeof value)) point[key] = value;
      else if (Array.isArray(value) && value.length <= 16 && value.every(Number.isInteger)) point[key] = [...value];
    }
    if (point.maximum === void 0) point.maximum = 200;
    out.point = point;
    return out;
  };
  var MODULATE_PATHS = ["rate", "speed", "life", "size", "direction", "spread", "rotation", "spin", "motion.gravityX", "motion.gravityY", "motion.windX", "motion.windY", "motion.drag", "motion.noise", "shape.width", "shape.height"];
  var RANGE_PATHS = ["speed", "life", "size", "rotation", "spin"];
  var normalizeModulate = (v) => (Array.isArray(v) ? v : []).filter((it) => it && MODULATE_PATHS.includes(it.path)).slice(0, 16).filter((it, i, a) => a.findIndex((x) => x.path === it.path) === i).map((it) => ({
    path: it.path,
    keys: curve(it.keys, [[0, 1], [1, 1]]),
    mode: enumValue(it.mode, ["set", "mul", "expr"], RANGE_PATHS.includes(it.path) ? "mul" : "set"),
    cycle: clamp(number(it.cycle, 5), 0.05, 3600),
    repeat: it.repeat !== false,
    ...it.mode === "expr" ? { expr: String(it.expr || "").slice(0, 2e3) } : {}
  }));
  var plainMap = (v, test, max = 64) => {
    const out = {};
    if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const [k, x] of Object.entries(v).slice(0, max)) if (!["__proto__", "prototype", "constructor"].includes(k) && test(x)) out[k] = x;
    }
    return out;
  };
  var normalizeParamDefs = (v) => (Array.isArray(v) ? v : []).slice(0, 16).filter((p) => p && typeof p.id === "string").map((p) => ({ id: p.id.slice(0, 40), name: String(p.name || p.id).slice(0, 40), type: enumValue(p.type, ["number", "color", "bool"], "number"), default: p.default }));
  var itemId = (v, prefix, i) => String(v?.id || `${prefix}${i + 1}`).replace(/[^A-Za-z0-9_\-\u4e00-\u9fff]/g, "").slice(0, 40) || `${prefix}${i + 1}`;
  var uniqueItems = (list) => list.filter((it, i, a) => a.findIndex((x) => x.id === it.id) === i);
  var listOf = (v, max) => (Array.isArray(v) ? v : []).filter((x) => x && typeof x === "object").slice(0, max);
  var normalizeBursts = (v) => uniqueItems(listOf(v, 16).map((b, i) => ({
    id: itemId(b, "burst", i),
    time: clamp(number(b.time), 0, 86400),
    count: Math.round(clamp(number(b.count, 30), 0, LIMITS.perEmitter)),
    cycles: Math.round(clamp(number(b.cycles, 1), 0, 1e5)),
    interval: clamp(number(b.interval, 1), 0.01, 86400),
    probability: clamp(number(b.probability, 1), 0, 1),
    even: Boolean(b.even)
  })));
  var FORCE_TYPES = ["curl", "vortex", "attract", "limit", "flow", "drag", "turbulence"];
  var normalizeForces = (v) => uniqueItems(listOf(v, 16).filter((f) => FORCE_TYPES.includes(f.type)).map((f, i) => ({
    id: itemId(f, f.type, i),
    type: f.type,
    strength: clamp(number(f.strength, f.type === "limit" ? 200 : 60), -1e5, 1e5),
    x: clamp(number(f.x), -1e5, 1e5),
    y: clamp(number(f.y), -1e5, 1e5),
    radius: clamp(number(f.radius, f.type === "curl" ? 0 : 160), 0, 1e5),
    falloff: enumValue(f.falloff, ["none", "linear", "smooth"], "linear"),
    scale: clamp(number(f.scale, 0.02), 1e-4, 10),
    speed: clamp(number(f.speed, 0.5), 0, 100),
    pull: clamp(number(f.pull), -1e5, 1e5),
    target: enumValue(f.target, ["point", "mouse", "sprite"], "point"),
    sprite: String(f.sprite || "").slice(0, 80),
    source: String(f.source || "").slice(0, 2e4),
    width: clamp(number(f.width, 480), 1, 1e5),
    height: clamp(number(f.height, 360), 1, 1e5),
    seed: number(f.seed, 7) >>> 0 || 1
  })));
  var SETTER_TARGETS = ["size", "opacity", "color", "speed", "rotation", "spin", "vx", "vy", "life"];
  var setterSource = (s) => {
    const v = s && typeof s === "object" ? s : {};
    const mode = enumValue(v.mode, ["const", "random", "curve", "curve2", "gradient", "expr"], "const");
    return {
      mode,
      value: clamp(number(v.value, 1), -1e6, 1e6),
      min: clamp(number(v.min), -1e6, 1e6),
      max: clamp(number(v.max, 1), -1e6, 1e6),
      keys: curve(v.keys, [[0, 1], [1, 0]], -1e6, 1e6),
      keys2: curve(v.keys2, [[0, 1], [1, 1]], -1e6, 1e6),
      stops: gradient(v.stops),
      over: typeof v.over === "string" && /^(progress|age|speed|time|random|attr:[A-Za-z0-9_\u4e00-\u9fff]{1,40})$/.test(v.over) ? v.over : "progress",
      span: clamp(number(v.span, 1), 1e-4, 1e6),
      expr: String(v.expr || "").slice(0, 2e3)
    };
  };
  var normalizeSetters = (v) => uniqueItems(listOf(v, 32).map((s, i) => {
    const target = typeof s.target === "string" && (SETTER_TARGETS.includes(s.target) || /^attr:[A-Za-z0-9_\u4e00-\u9fff]{1,40}$/.test(s.target)) ? s.target : "size";
    return { id: itemId(s, "set", i), stage: enumValue(s.stage, ["init", "update"], "update"), target, op: enumValue(s.op, ["set", "add", "mul"], "set"), source: setterSource(s.source), ...["look", "motion", "custom"].includes(s.group) ? { group: s.group } : {} };
  }));
  var EVENT_KINDS = ["birth", "death", "collision", "interval", "distance"];
  var normalizeEvents = (v) => uniqueItems(listOf(v, 16).map((e, i) => ({
    id: itemId(e, "event", i),
    on: enumValue(e.on, EVENT_KINDS, "death"),
    every: clamp(number(e.every, e.on === "distance" ? 20 : 0.5), 0.01, 1e5),
    target: String(e.target || "").slice(0, 80),
    count: Math.round(clamp(number(e.count, 8), 0, 1e3)),
    probability: clamp(number(e.probability, 1), 0, 1),
    inheritVelocity: clamp(number(e.inheritVelocity, 0), -10, 10),
    inheritColor: Boolean(e.inheritColor),
    inheritSize: Boolean(e.inheritSize),
    inheritAttributes: e.inheritAttributes !== false,
    broadcast: String(e.broadcast || "").slice(0, 80)
  })));
  var normalizeAttributes = (v) => uniqueItems(listOf(v, 16).map((a, i) => ({
    id: String(a.id || `attr${i + 1}`).replace(/[^A-Za-z0-9_\u4e00-\u9fff]/g, "").slice(0, 40) || `attr${i + 1}`,
    name: String(a.name || a.id || `\u5C5E\u6027${i + 1}`).slice(0, 40),
    default: clamp(number(a.default), -1e6, 1e6),
    shader: Boolean(a.shader)
  })));
  var normalizeEmitter = (input = {}, id = "emitter1") => {
    const v = input && typeof input === "object" ? input : {}, motion = v.motion || {}, shape = v.shape || {}, appearance = v.appearance || {}, light = v.lighting || {}, collision = v.collision || {}, trail = v.trail || {}, environment = v.environment || {}, transition = v.transition || {};
    return {
      id: String(v.id || id).trim().slice(0, 80) || id,
      name: String(v.name || v.id || id).slice(0, 80),
      template: String(v.template || "custom"),
      enabled: v.enabled !== false,
      x: number(v.x),
      y: number(v.y),
      angle: number(v.angle),
      space: enumValue(v.space, ["world", "local", "screen"], "world"),
      cameraMode: enumValue(v.cameraMode, ["auto", "follow", "unfollow"], "auto"),
      script: normalizeScript(v.script),
      region: { targetId: String(v.region?.targetId || ""), targetName: String(v.region?.targetName || ""), isClone: Boolean(v.region?.isClone), spawn: Boolean(v.region?.spawn), render: Boolean(v.region?.render), threshold: clamp(number(v.region?.threshold, 0.01), 0, 1) },
      binding: v.binding ? {
        targetId: String(v.binding.targetId || ""),
        targetName: String(v.binding.targetName || ""),
        isClone: Boolean(v.binding.isClone),
        x: number(v.binding.x),
        y: number(v.binding.y),
        rotate: Boolean(v.binding.rotate),
        onDelete: enumValue(v.binding.onDelete, ["detach", "delete"], "detach")
      } : null,
      order: { mode: enumValue(v.order?.mode, ["back", "front", "before", "after", "overlay"], "front"), targetId: String(v.order?.targetId || ""), targetName: String(v.order?.targetName || "") },
      rate: clamp(number(v.rate, 80), 0, 2e4),
      burst: Math.round(clamp(number(v.burst), 0, LIMITS.perEmitter)),
      burstEven: Boolean(v.burstEven),
      duration: clamp(number(v.duration), 0, 86400),
      loop: v.loop !== false,
      prewarm: clamp(number(v.prewarm), 0, 20),
      maximum: Math.round(clamp(number(v.maximum, 1e3), 1, LIMITS.perEmitter)),
      seed: number(v.seed, 12345) >>> 0 || 1,
      life: range(v.life, [1, 2], 0.01, 120),
      speed: range(v.speed, [20, 60], -1e4, 1e4),
      direction: number(v.direction),
      spread: clamp(number(v.spread, 30), 0, 360),
      size: range(v.size, [8, 16], 0.01, 2048),
      rotation: range(v.rotation, [0, 360], -36e3, 36e3),
      spin: range(v.spin, [0, 0], -36e3, 36e3),
      shape: {
        type: enumValue(shape.type, ["point", "line", "circle", "ring", "rectangle", "arc", "image", "text", "path"], "point"),
        width: clamp(number(shape.width, 80), 0, 1e5),
        height: clamp(number(shape.height, 80), 0, 1e5),
        edge: Boolean(shape.edge),
        followCamera: Boolean(shape.followCamera),
        arc: clamp(number(shape.arc, 90), 0, 360),
        arcStart: clamp(number(shape.arcStart, -45), -36e3, 36e3),
        source: String(shape.source || "").slice(0, 2e4),
        text: String(shape.text || "Gandi").slice(0, 200),
        font: String(shape.font || "sans-serif").slice(0, 80),
        mode: enumValue(shape.mode, ["fill", "edge"], "fill"),
        orient: enumValue(shape.orient, ["none", "normal", "tangent"], "none"),
        takeColor: Boolean(shape.takeColor),
        points: (Array.isArray(shape.points) ? shape.points : []).filter((q) => Array.isArray(q) && q.length >= 2).slice(0, 256).map(([x, y]) => [clamp(number(x), -1e5, 1e5), clamp(number(y), -1e5, 1e5)]),
        closed: Boolean(shape.closed)
      },
      environment: { recycle: Boolean(environment.recycle), margin: clamp(number(environment.margin, 160), 0, 1e4), delay: clamp(number(environment.delay, 0.5), 0, 30) },
      motion: {
        gravityX: clamp(number(motion.gravityX), -1e4, 1e4),
        gravityY: clamp(number(motion.gravityY), -1e4, 1e4),
        windX: clamp(number(motion.windX), -1e4, 1e4),
        windY: clamp(number(motion.windY), -1e4, 1e4),
        drag: clamp(number(motion.drag), 0, 100),
        noise: clamp(number(motion.noise), 0, 1e3),
        frequency: clamp(number(motion.frequency, 1), 0, 100)
      },
      appearance: {
        source: String(appearance.source || ""),
        normalSource: String(appearance.normalSource || ""),
        videoTargetId: String(appearance.videoTargetId || ""),
        videoTargetName: String(appearance.videoTargetName || ""),
        primitive: enumValue(appearance.primitive, ["soft", "circle", "square", "streak", "flame", "ring", "star", "spark"], "soft"),
        blend: enumValue(appearance.blend, ["alpha", "add", "multiply", "screen", "distort"], "alpha"),
        orient: enumValue(appearance.orient, ["fixed", "velocity", "stretch"], "fixed"),
        stretch: clamp(number(appearance.stretch, 0.02), 0, 10),
        frameMode: enumValue(appearance.frameMode, FRAME_MODES, "fps"),
        frameBlend: Boolean(appearance.frameBlend),
        // 多张造型的序列帧（frames.js）：两帧以上才起作用，这时 columns / rows 不看
        frames: normalizeFrames(appearance.frames),
        sources: (Array.isArray(appearance.sources) ? appearance.sources : []).map(String).filter(Boolean).slice(0, 16),
        // 外观着色器（用户写的 look()，见 shaders.js）；扭曲（混合方式 distort）的强度
        shader: { enabled: Boolean(appearance.shader?.enabled), code: String(appearance.shader?.code || "").slice(0, 8192) },
        distort: clamp(number(appearance.distort, 16), 0, 200),
        columns: Math.round(clamp(number(appearance.columns, 1), 1, 64)),
        rows: Math.round(clamp(number(appearance.rows, 1), 1, 64)),
        fps: clamp(number(appearance.fps, 12), 0, 120),
        randomFrame: Boolean(appearance.randomFrame),
        aspect: clamp(number(appearance.aspect, 1), 0.02, 50),
        normalStrength: clamp(number(appearance.normalStrength, 1), 0, 4),
        flipY: Boolean(appearance.flipY)
      },
      curves: {
        size: curve(v.curves?.size, [[0, 1], [1, 0]], 0, 20),
        alpha: curve(v.curves?.alpha, [[0, 1], [1, 0]], 0, 1),
        speed: curve(v.curves?.speed, [[0, 1], [1, 1]], 0, 20),
        rotation: curve(v.curves?.rotation, [[0, 0], [1, 0]], -36e3, 36e3),
        color: gradient(v.curves?.color)
      },
      lighting: {
        mode: enumValue(light.mode, ["area", "points"], "area"),
        shadows: light.shadows !== false,
        receive: light.receive !== false,
        glow: clamp(number(light.glow), 0, 8),
        illuminate: clamp(number(light.illuminate), 0, 8),
        radius: clamp(number(light.radius, 120), 1, 1e5),
        height: clamp(number(light.height, 20), -1e5, 1e5),
        falloff: clamp(number(light.falloff, 2), 0.1, 16),
        layer: Math.round(clamp(number(light.layer, 1), 1, 16)),
        affectsLayers: affected(light.affectsLayers),
        samples: Math.round(clamp(number(light.samples, 1), 1, 2)),
        priority: clamp(number(light.priority), -100, 100),
        occlude: Boolean(light.occlude),
        transmission: clamp(number(light.transmission), 0, 1)
      },
      transition: {
        enabled: Boolean(transition.enabled),
        targetId: String(transition.targetId || "").trim().slice(0, 80),
        unit: enumValue(transition.unit, ["life", "seconds"], "life"),
        at: clamp(number(transition.at, 0.8), 0, transition.unit === "seconds" ? 120 : 1),
        probability: clamp(number(transition.probability, 1), 0, 1),
        inheritVelocity: clamp(number(transition.inheritVelocity, 1), 0, 1),
        inheritSize: Boolean(transition.inheritSize)
      },
      collision: {
        enabled: Boolean(collision.enabled),
        mask: number(collision.mask, 65535) >>> 0 & 65535,
        radius: clamp(number(collision.radius, 2), 0, 1e3),
        response: enumValue(collision.response, ["die", "bounce", "pierce"], "die"),
        restitution: clamp(number(collision.restitution, 0.7), 0, 2),
        pierce: Math.round(clamp(number(collision.pierce, 1), 0, 100)),
        // 撞不撞舞台边缘（画面的四条边）；别的碰撞对象以后加
        edge: collision.edge !== false
      },
      trail: {
        mode: enumValue(trail.mode, ["none", "particles", "ribbon", "each"], "none"),
        segments: Math.round(clamp(number(trail.segments, 10), 2, 32)),
        spacing: clamp(number(trail.spacing, 8), 0.1, 1e3),
        lifetime: clamp(number(trail.lifetime, 0.6), 0.01, 30),
        width: clamp(number(trail.width, 8), 0.1, 1e3),
        breakDistance: clamp(number(trail.breakDistance, 200), 1, 1e5)
      },
      physics: normalizePhysics(v.physics),
      modulate: normalizeModulate(v.modulate),
      bursts: normalizeBursts(v.bursts),
      spawnDistance: clamp(number(v.spawnDistance), 0, 1e5),
      eventOnly: Boolean(v.eventOnly),
      forces: normalizeForces(v.forces),
      setters: normalizeSetters(v.setters),
      events: normalizeEvents(v.events),
      attributes: normalizeAttributes(v.attributes),
      paramValues: plainMap(v.paramValues, (x) => ["number", "string", "boolean"].includes(typeof x)),
      paramDefs: normalizeParamDefs(v.paramDefs),
      siblings: plainMap(v.siblings, (x) => typeof x === "string")
    };
  };
  var normalizeCollider = (v = {}) => ({
    id: String(v.id || "collider"),
    type: enumValue(v.type, ["rectangle", "circle", "line", "bounds", "target"], "rectangle"),
    x: number(v.x),
    y: number(v.y),
    width: Math.abs(number(v.width, 100)),
    height: Math.abs(number(v.height, 100)),
    x2: number(v.x2, 100),
    y2: number(v.y2),
    radius: Math.abs(number(v.radius, 30)),
    group: number(v.group, 1) >>> 0 & 65535,
    enabled: v.enabled !== false,
    targetId: String(v.targetId || ""),
    targetName: String(v.targetName || "")
  });
  var normalizeAsset = (v = {}, id = "asset1") => {
    const input = v && typeof v === "object" ? v : {};
    const list = (Array.isArray(input.emitters) ? input.emitters : [input]).slice(0, LIMITS.assetEmitters);
    const params = normalizeParams(input.params);
    const layer = (e, i) => {
      const config = normalizeEmitter(e, `part${i + 1}`);
      return { ...config, stack: normalizeStack(e?.stack, config), bind: normalizeBind(e?.bind, params), exprs: normalizeExprs(e?.exprs) };
    };
    const emitters = list.map(layer).filter((e, i, a) => a.findIndex((x) => x.id === e.id) === i);
    if (!emitters.length) emitters.push(layer({}, 0));
    const rootId = emitters.some((e) => e.id === input.rootId) ? String(input.rootId) : emitters[0].id;
    return {
      id: String(input.id || id).slice(0, 80),
      name: String(input.name || id).slice(0, 80),
      folder: String(input.folder || "").slice(0, 200),
      rootId,
      emitters,
      params,
      attributes: normalizeAttributes(input.attributes),
      ...input.modules && Object.keys(input.modules).length ? { modules: normalizeModules(input.modules) } : {},
      ...input.description ? { description: String(input.description).slice(0, 200) } : {},
      // 缩略图、编辑器刚打开时取第几秒（烟花这种要等一会儿才好看）
      ...input.thumbTime !== void 0 && Number.isFinite(Number(input.thumbTime)) ? { thumbTime: clamp(number(input.thumbTime), 0, 20) } : {},
      ...input.tags ? { tags: String(input.tags).slice(0, 40) } : {},
      rev: Math.max(0, Math.floor(number(input.rev, 0)))
    };
  };
  var normalizeAssets = (assets, legacy) => {
    const out = {};
    const add = (id, value) => {
      if (Object.keys(out).length >= LIMITS.assets || !id || Object.hasOwn(out, id)) return;
      out[id] = normalizeAsset({ ...value, id }, id);
    };
    for (const [id, value] of Object.entries(assets && typeof assets === "object" ? assets : {})) add(String(id).slice(0, 80), value);
    for (const [name, t] of Object.entries(legacy && typeof legacy === "object" ? legacy : {})) {
      const id = String(name).slice(0, 80);
      if (Array.isArray(t?.emitters)) add(id, { name: t.name || name, rootId: t.rootId, emitters: t.emitters, modules: t.modules });
      else if (t && typeof t === "object") add(id, { name, rootId: "main", emitters: [{ ...t, id: "main" }] });
    }
    return out;
  };
  var normalizeState = (v = {}) => ({
    version: VERSION,
    enabled: v.enabled !== false,
    timeScale: clamp(number(v.timeScale, 1), 0, 8),
    modules: normalizeModules(v.modules),
    maximum: Math.round(clamp(number(v.maximum, 1e4), 1, LIMITS.particles)),
    lightingBudget: { maximum: Math.round(clamp(number(v.lightingBudget?.maximum, 32), 0, 64)), hysteresis: clamp(number(v.lightingBudget?.hysteresis, 0.2), 0, 1), smoothingMs: clamp(number(v.lightingBudget?.smoothingMs, 80), 0, 500) },
    quality: {
      mode: enumValue(v.quality?.mode, ["fixed", "adaptive"], "fixed"),
      culling: v.quality?.culling !== false,
      gpuTiming: v.quality?.gpuTiming === true,
      fillScreens: clamp(number(v.quality?.fillScreens, 8), 0.1, 1e3),
      batches: Math.round(clamp(number(v.quality?.batches, 128), 1, 4096)),
      textureMiB: clamp(number(v.quality?.textureMiB, 256), 1, 4096)
    },
    emitters: (Array.isArray(v.emitters) ? v.emitters : []).slice(0, LIMITS.emitters).map((e, i) => normalizeEmitter(e, `emitter${i + 1}`)).filter((e, i, a) => a.findIndex((x) => x.id === e.id) === i),
    assets: normalizeAssets(v.assets, v.templates),
    colliders: (Array.isArray(v.colliders) ? v.colliders : []).slice(0, LIMITS.colliders).map(normalizeCollider)
  });
  var validateConfig = (value) => {
    let parsed = value;
    try {
      if (typeof parsed === "string") parsed = JSON.parse(parsed);
    } catch {
      return { ok: false, errors: [{ path: "$", message: "JSON \u683C\u5F0F\u65E0\u6548" }] };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, errors: [{ path: "$", message: "\u914D\u7F6E\u5FC5\u987B\u662F\u5BF9\u8C61" }] };
    const errors = [], error = (path, message) => errors.push({ path, message });
    const plain3 = (v) => v && typeof v === "object" && !Array.isArray(v);
    const validateTree = (value2, schema2, path) => {
      if (typeof schema2 === "number") {
        if (typeof value2 !== "number" || !Number.isFinite(value2)) error(path, "\u5FC5\u987B\u662F\u6709\u9650\u6570\u503C");
      } else if (typeof schema2 === "boolean") {
        if (typeof value2 !== "boolean") error(path, "\u5FC5\u987B\u662F\u5E03\u5C14\u503C");
      } else if (typeof schema2 === "string") {
        if (typeof value2 !== "string") error(path, "\u5FC5\u987B\u662F\u6587\u672C");
      } else if (Array.isArray(schema2)) {
        if (!Array.isArray(value2)) {
          error(path, "\u5FC5\u987B\u662F\u6570\u7EC4");
          return;
        }
        if (path.includes(".curves.")) {
          if (!value2.length || value2.length > 32) error(path, "\u66F2\u7EBF\u9700\u8981 1\u201332 \u4E2A\u5173\u952E\u70B9");
          for (const [i, point] of value2.entries()) if (!Array.isArray(point) || point.length !== 2 || !Number.isFinite(point[0]) || point[0] < 0 || point[0] > 1 || (path.endsWith(".color") ? !/^#[0-9a-f]{6}$/i.test(String(point[1])) : !Number.isFinite(point[1]))) error(`${path}[${i}]`, "\u5173\u952E\u70B9\u9700\u8981 0\u20131 \u7684\u65F6\u95F4\u548C\u6709\u6548\u503C");
        } else if (value2.length !== 2 || value2.some((v) => typeof v !== "number" || !Number.isFinite(v))) error(path, "\u8303\u56F4\u9700\u8981\u4E24\u4E2A\u6709\u9650\u6570\u503C");
      } else if (plain3(schema2)) {
        if (!plain3(value2)) {
          error(path, "\u5FC5\u987B\u662F\u5BF9\u8C61");
          return;
        }
        for (const [key, item] of Object.entries(value2)) {
          if (["__proto__", "prototype", "constructor"].includes(key)) {
            error(`${path}.${key}`, "\u65E0\u6548\u5B57\u6BB5");
            continue;
          }
          if (key === "params" && path.endsWith(".script")) {
            if (!plain3(item) || Object.keys(item).length > 16 || Object.values(item).some((v) => !["number", "string", "boolean"].includes(typeof v))) error(`${path}.params`, "\u811A\u672C\u53C2\u6570\u9700\u8981\u6700\u591A 16 \u4E2A\u7B80\u5355\u503C");
            continue;
          }
          if (key === "affectsLayers") {
            if (item !== "all" && (!Array.isArray(item) || item.some((n) => !Number.isInteger(n) || n < 1 || n > 16))) error(`${path}.${key}`, "\u9700\u8981 all \u6216 1\u201316 \u7684\u56FE\u5C42\u6570\u7EC4");
            continue;
          }
          if (key === "binding" && item === null) continue;
          if (key === "stack") {
            if (!Array.isArray(item) || item.length > 64 || item.some((it) => !plain3(it) || typeof it.type !== "string")) error(`${path}.stack`, "\u6A21\u5757\u6808\u9700\u8981\u6700\u591A 64 \u4E2A\u6A21\u5757");
            continue;
          }
          if (key === "bind") {
            if (!plain3(item) || Object.keys(item).length > 64) error(`${path}.bind`, "\u53C2\u6570\u7ED1\u5B9A\u65E0\u6548");
            continue;
          }
          if (["bursts", "forces", "setters", "events", "attributes"].includes(key)) {
            if (!Array.isArray(item) || item.length > 32 || item.some((it) => !plain3(it))) error(`${path}.${key}`, "\u5217\u8868\u65E0\u6548");
            continue;
          }
          if (key === "frames") {
            if (!Array.isArray(item) || item.length > MAX_FRAMES || item.some((f) => typeof f !== "string" && (!plain3(f) || typeof f.source !== "string"))) error(`${path}.frames`, "\u5E8F\u5217\u5E27\u9700\u8981\u6700\u591A 64 \u5E27\u9020\u578B");
            continue;
          }
          if (key === "points" || key === "sources") {
            if (!Array.isArray(item) || item.length > 256) error(`${path}.${key}`, "\u5217\u8868\u65E0\u6548");
            continue;
          }
          if (["paramValues", "siblings"].includes(key)) {
            if (!plain3(item)) error(`${path}.${key}`, "\u5FC5\u987B\u662F\u5BF9\u8C61");
            continue;
          }
          if (key === "paramDefs") {
            if (!Array.isArray(item)) error(`${path}.${key}`, "\u5FC5\u987B\u662F\u6570\u7EC4");
            continue;
          }
          if (key === "exprs") {
            if (!plain3(item) || Object.keys(item).length > 64 || Object.values(item).some((x) => typeof x !== "string")) error(`${path}.exprs`, "\u8868\u8FBE\u5F0F\u65E0\u6548");
            continue;
          }
          if (key === "modulate") {
            if (!Array.isArray(item) || item.length > 16 || item.some((it) => !plain3(it) || !MODULATE_PATHS.includes(it.path))) error(`${path}.modulate`, "\u968F\u65F6\u95F4\u53D8\u5316\u7684\u5B57\u6BB5\u65E0\u6548");
            continue;
          }
          if (key === "physics") {
            if (!plain3(item)) error(`${path}.physics`, "\u5FC5\u987B\u662F\u5BF9\u8C61");
            continue;
          }
          if (key in schema2) validateTree(item, schema2[key], `${path}.${key}`);
          else error(`${path}.${key}`, "\u672A\u77E5\u5B57\u6BB5");
        }
      }
    };
    const schema = normalizeEmitter({ binding: {} }), enums = {
      "space": ["world", "local", "screen"],
      "cameraMode": ["auto", "follow", "unfollow"],
      "shape.type": ["point", "line", "circle", "ring", "rectangle", "arc", "image", "text", "path"],
      "order.mode": ["back", "front", "before", "after", "overlay"],
      "appearance.blend": ["alpha", "add", "multiply", "screen", "distort"],
      "appearance.primitive": ["soft", "circle", "square", "streak", "flame", "ring", "star", "spark"],
      "collision.response": ["die", "bounce", "pierce"],
      "trail.mode": ["none", "particles", "ribbon", "each"],
      "binding.onDelete": ["detach", "delete"],
      "transition.unit": ["life", "seconds"],
      "lighting.mode": ["area", "points"]
    };
    const validateEmitter = (e, path) => {
      validateTree(e, schema, path);
      if (!plain3(e)) return;
      for (const [key, allowed] of Object.entries(enums)) {
        const v = key.split(".").reduce((x, k) => x?.[k], e);
        if (v !== void 0 && !allowed.includes(v)) error(`${path}.${key}`, "\u4E0D\u652F\u6301\u7684\u9009\u9879");
      }
      for (const key of ["id", "name"]) if (e[key] !== void 0 && (!String(e[key]).trim() || String(e[key]).length > 80)) error(`${path}.${key}`, "\u540D\u79F0\u9700\u8981 1\u201380 \u4E2A\u5B57\u7B26");
      if (e.maximum !== void 0 && (!Number.isInteger(e.maximum) || e.maximum < 1 || e.maximum > LIMITS.perEmitter)) error(`${path}.maximum`, "\u7C92\u5B50\u4E0A\u9650\u8D85\u51FA\u8303\u56F4");
      if (e.region?.threshold !== void 0 && (e.region.threshold < 0 || e.region.threshold > 1)) error(`${path}.region.threshold`, "\u900F\u660E\u5EA6\u9608\u503C\u9700\u8981 0\u20131");
      if (e.lighting?.layer !== void 0 && (!Number.isInteger(e.lighting.layer) || e.lighting.layer < 1 || e.lighting.layer > 16)) error(`${path}.lighting.layer`, "\u5149\u6E90\u5C42\u5FC5\u987B\u4E3A 1\u201316");
      if (e.transition) {
        for (const key of ["probability", "inheritVelocity"]) if (e.transition[key] !== void 0 && (e.transition[key] < 0 || e.transition[key] > 1)) error(`${path}.transition.${key}`, "\u9700\u8981 0\u20131 \u7684\u6570\u503C");
        if (e.transition.at !== void 0 && (e.transition.at < 0 || e.transition.at > (e.transition.unit === "seconds" ? 120 : 1))) error(`${path}.transition.at`, "\u8F6C\u6362\u65F6\u95F4\u8D85\u51FA\u8303\u56F4");
        if (e.transition.enabled && e.transition.targetId === e.id) error(`${path}.transition.targetId`, "\u4E0D\u80FD\u8F6C\u6362\u5230\u81EA\u8EAB");
      }
    };
    if (parsed.emitters !== void 0 && !Array.isArray(parsed.emitters)) errors.push({ path: "$.emitters", message: "\u53D1\u5C04\u5668\u5FC5\u987B\u662F\u6570\u7EC4" });
    if (parsed.emitters?.length > LIMITS.emitters) errors.push({ path: "$.emitters", message: `\u6700\u591A ${LIMITS.emitters} \u4E2A\u53D1\u5C04\u5668` });
    const ids = /* @__PURE__ */ new Set();
    for (const [i, e] of (Array.isArray(parsed.emitters) ? parsed.emitters : []).entries()) {
      validateEmitter(e, `$.emitters[${i}]`);
      if (!plain3(e)) continue;
      const id = String(e.id || `emitter${i + 1}`).trim();
      if (ids.has(id)) errors.push({ path: `$.emitters[${i}].id`, message: "\u53D1\u5C04\u5668 ID \u91CD\u590D" });
      ids.add(id);
    }
    if (parsed.assets !== void 0) {
      if (!plain3(parsed.assets)) error("$.assets", "\u7C92\u5B50\u8D44\u6E90\u5FC5\u987B\u662F\u5BF9\u8C61");
      else {
        if (Object.keys(parsed.assets).length > LIMITS.assets) error("$.assets", `\u6700\u591A ${LIMITS.assets} \u4E2A\u7C92\u5B50\u8D44\u6E90`);
        for (const [id, a] of Object.entries(parsed.assets)) {
          const path = `$.assets.${id}`;
          if (!plain3(a)) {
            error(path, "\u7C92\u5B50\u8D44\u6E90\u5FC5\u987B\u662F\u5BF9\u8C61");
            continue;
          }
          if (!Array.isArray(a.emitters) || !a.emitters.length || a.emitters.length > LIMITS.assetEmitters) {
            error(`${path}.emitters`, `\u9700\u8981 1\u2013${LIMITS.assetEmitters} \u4E2A\u53D1\u5C04\u5668`);
            continue;
          }
          const ids2 = /* @__PURE__ */ new Set();
          for (const [i, e] of a.emitters.entries()) {
            validateEmitter(e, `${path}.emitters[${i}]`);
            if (!e?.id || ids2.has(e.id)) error(`${path}.emitters[${i}].id`, "\u8D44\u6E90\u91CC\u7684\u53D1\u5C04\u5668\u9700\u8981\u552F\u4E00 ID");
            ids2.add(e?.id);
          }
          if (a.rootId !== void 0 && !ids2.has(a.rootId)) error(`${path}.rootId`, "\u4E3B\u53D1\u5C04\u5668\u4E0D\u5B58\u5728");
          if (a.modules !== void 0) {
            if (!plain3(a.modules) || Object.keys(a.modules).length > 32) error(`${path}.modules`, "\u65E0\u6548\u811A\u672C\u6A21\u5757");
            else for (const [mid, module] of Object.entries(a.modules)) {
              const result = validateModule({ ...module, id: mid });
              if (!result.ok) error(`${path}.modules.${mid}`, `${result.error}\uFF08\u7B2C ${result.line} \u884C\uFF09`);
            }
          }
          if (a.params !== void 0 && (!Array.isArray(a.params) || a.params.length > 16)) error(`${path}.params`, "\u6548\u679C\u53C2\u6570\u6700\u591A 16 \u4E2A");
          for (const key of Object.keys(a)) if (!["id", "name", "folder", "rootId", "emitters", "modules", "params", "attributes", "rev", "description", "tags", "thumbTime"].includes(key)) error(`${path}.${key}`, "\u672A\u77E5\u5B57\u6BB5");
          if (a.name !== void 0 && typeof a.name !== "string") error(`${path}.name`, "\u5FC5\u987B\u662F\u6587\u672C");
        }
      }
    }
    if (parsed.colliders !== void 0) {
      if (!Array.isArray(parsed.colliders)) error("$.colliders", "\u78B0\u649E\u4F53\u5FC5\u987B\u662F\u6570\u7EC4");
      else {
        if (parsed.colliders.length > LIMITS.colliders) error("$.colliders", "\u78B0\u649E\u4F53\u6570\u91CF\u8D85\u51FA\u4E0A\u9650");
        const ids2 = /* @__PURE__ */ new Set();
        for (const [i, c] of parsed.colliders.entries()) {
          const path = `$.colliders[${i}]`;
          validateTree(c, normalizeCollider(), path);
          if (!plain3(c)) continue;
          if (!c.id || ids2.has(c.id)) error(`${path}.id`, "\u78B0\u649E\u4F53\u9700\u8981\u552F\u4E00 ID");
          ids2.add(c.id);
          if (c.type !== void 0 && !["rectangle", "circle", "line", "bounds", "target"].includes(c.type)) error(`${path}.type`, "\u4E0D\u652F\u6301\u7684\u78B0\u649E\u5F62\u72B6");
        }
      }
    }
    for (const [key, v] of Object.entries(parsed)) {
      if (key === "modules") {
        if (!plain3(v) || Object.keys(v).length > 32) {
          error("$.modules", "\u6700\u591A 32 \u4E2A\u811A\u672C\u6A21\u5757");
          continue;
        }
        for (const [id, value2] of Object.entries(v)) {
          const result = validateModule({ ...value2, id });
          if (!result.ok) error(`$.modules.${id}`, `${result.error}\uFF08\u7B2C ${result.line} \u884C\uFF09`);
        }
        continue;
      }
      if (["emitters", "assets", "templates", "colliders"].includes(key)) continue;
      const schema2 = normalizeState();
      if (key in schema2) validateTree(v, schema2[key], `$.${key}`);
      else error(`$.${key}`, "\u672A\u77E5\u5B57\u6BB5");
    }
    if (parsed.quality?.mode !== void 0 && !["fixed", "adaptive"].includes(parsed.quality.mode)) error("$.quality.mode", "\u4E0D\u652F\u6301\u7684\u8D28\u91CF\u6A21\u5F0F");
    return errors.length ? { ok: false, errors } : { ok: true, errors, normalized: normalizeState(parsed) };
  };
  var redact = (v) => typeof v === "string" && /^data:(image|video)\//i.test(v) ? "[\u8D44\u6E90\u5185\u5BB9\u5DF2\u7701\u7565]" : Array.isArray(v) ? v.map(redact) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redact(x)])) : v;

  // core/src/script/coordinates.js
  function usesScreenCoordinates(sim) {
    const c = sim.config;
    if (c.cameraMode === "follow") return false;
    if (c.cameraMode === "unfollow" || c.space === "screen") return true;
    return Boolean(sim.boundTarget && sim.cameraRenderer?._allDrawables?.[sim.boundTarget.drawableID]?.customizedProjection);
  }
  function screenWorldMatrix(renderer, out = new Float64Array(6)) {
    const p = renderer?._projection, [w, h] = renderer?._nativeSize || [];
    if (!p || !(w > 0 && h > 0)) return null;
    const det = p[0] * p[5] - p[1] * p[4];
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
    out.set([2 * p[5] / w / det, -2 * p[1] / w / det, -2 * p[4] / h / det, 2 * p[0] / h / det, (p[4] * p[13] - p[5] * p[12]) / det, (p[1] * p[12] - p[0] * p[13]) / det]);
    return out.every(Number.isFinite) ? out : null;
  }
  function pointerInWorld(runtime) {
    const mouse = runtime?.ioDevices?.mouse;
    if (!mouse) return null;
    const x = Number(mouse.getScratchX?.()) || 0, y = Number(mouse.getScratchY?.()) || 0, m = screenWorldMatrix(runtime.renderer);
    if (!m) return { x, y };
    const tidy = (v) => Math.round(v * 1e4) / 1e4;
    return { x: tidy(m[0] * x + m[2] * y + m[4]), y: tidy(m[1] * x + m[3] * y + m[5]) };
  }
  var cameraSignature = (renderer) => {
    const p = renderer?._projection;
    return p ? [p[0], p[1], p[4], p[5], p[12], p[13], ...renderer._nativeSize || []].join(":") : "";
  };
  function screenPassProjection(renderer, projection, out) {
    const p = renderer._projection, [w, h] = renderer._nativeSize;
    out.fill(0);
    out[10] = -1;
    out[15] = 1;
    if (projection === p || [0, 1, 4, 5, 12, 13].every((i) => projection[i] === p[i])) {
      out[0] = 2 / w;
      out[5] = 2 / h;
      return out;
    }
    const m = screenWorldMatrix(renderer);
    if (!m) return null;
    out[0] = projection[0] * m[0] + projection[4] * m[1];
    out[1] = projection[1] * m[0] + projection[5] * m[1];
    out[4] = projection[0] * m[2] + projection[4] * m[3];
    out[5] = projection[1] * m[2] + projection[5] * m[3];
    out[12] = projection[0] * m[4] + projection[4] * m[5] + projection[12];
    out[13] = projection[1] * m[4] + projection[5] * m[5] + projection[13];
    return out;
  }

  // particles/src/collision.js
  var HIT = { t: 0, nx: 0, ny: 0 };
  var circleHit = (x, y, dx, dy, cx, cy, r) => {
    const ox = x - cx, oy = y - cy, a = dx * dx + dy * dy, c = ox * ox + oy * oy - r * r;
    if (c <= 0) {
      const len = Math.hypot(ox, oy);
      if (len > 1e-9) {
        HIT.t = 0;
        HIT.nx = ox / len;
        HIT.ny = oy / len;
        return true;
      }
      const speed = Math.hypot(dx, dy);
      HIT.t = 0;
      HIT.nx = speed ? -dx / speed : 1;
      HIT.ny = speed ? -dy / speed : 0;
      return true;
    }
    if (a < 1e-12) return false;
    const b = 2 * (ox * dx + oy * dy), disc = b * b - 4 * a * c;
    if (disc < 0) return false;
    const t = (-b - Math.sqrt(disc)) / (2 * a);
    if (t < 0 || t > 1) return false;
    HIT.t = t;
    HIT.nx = (x + dx * t - cx) / r;
    HIT.ny = (y + dy * t - cy) / r;
    return true;
  };
  var boxHit = (x, y, dx, dy, left, right, bottom, top, inside) => {
    let enter = 0, exit = 1, enx = 0, eny = 0, exx = 0, exy = 0;
    if (Math.abs(dx) < 1e-12) {
      if (x < left || x > right) return false;
    } else {
      let a = (left - x) / dx, b = (right - x) / dx, sign = -1;
      if (a > b) {
        const s = a;
        a = b;
        b = s;
        sign = 1;
      }
      if (a > enter) {
        enter = a;
        enx = sign;
        eny = 0;
      }
      if (b < exit) {
        exit = b;
        exx = -sign;
        exy = 0;
      }
      if (enter > exit) return false;
    }
    if (Math.abs(dy) < 1e-12) {
      if (y < bottom || y > top) return false;
    } else {
      let a = (bottom - y) / dy, b = (top - y) / dy, sign = -1;
      if (a > b) {
        const s = a;
        a = b;
        b = s;
        sign = 1;
      }
      if (a > enter) {
        enter = a;
        enx = 0;
        eny = sign;
      }
      if (b < exit) {
        exit = b;
        exx = 0;
        exy = -sign;
      }
      if (enter > exit) return false;
    }
    if (inside) {
      if (exit < 0 || exit > 1 || exx === 0 && exy === 0) return false;
      HIT.t = exit;
      HIT.nx = -exx;
      HIT.ny = -exy;
      return true;
    }
    if (enter < 0 || enter > 1) return false;
    if (enx === 0 && eny === 0) {
      const n = Math.hypot(dx, dy) || 1;
      enx = -dx / n;
      eny = -dy / n;
    }
    HIT.t = enter;
    HIT.nx = enx;
    HIT.ny = eny;
    return true;
  };
  var lineHit = (x, y, dx, dy, r, c) => {
    const lx = c.x2 - c.x, ly = c.y2 - c.y, len = Math.hypot(lx, ly);
    if (len < 1e-9) return circleHit(x, y, dx, dy, c.x, c.y, r);
    const tx = lx / len, ty = ly / len, nx = -ty, ny = tx, dist = (x - c.x) * nx + (y - c.y) * ny, velocity = dx * nx + dy * ny;
    const alongStart = (x - c.x) * tx + (y - c.y) * ty;
    if (alongStart >= 0 && alongStart <= len && Math.abs(dist) <= r) {
      const side = Math.abs(dist) > 1e-9 ? Math.sign(dist) : velocity ? -Math.sign(velocity) : 1;
      HIT.t = 0;
      HIT.nx = nx * side;
      HIT.ny = ny * side;
      return true;
    }
    let found = false, bt = Infinity, bnx = 0, bny = 0;
    if (circleHit(x, y, dx, dy, c.x, c.y, r) && HIT.t < bt) {
      found = true;
      bt = HIT.t;
      bnx = HIT.nx;
      bny = HIT.ny;
    }
    if (circleHit(x, y, dx, dy, c.x2, c.y2, r) && HIT.t < bt) {
      found = true;
      bt = HIT.t;
      bnx = HIT.nx;
      bny = HIT.ny;
    }
    if (Math.abs(velocity) > 1e-9) for (let side = -1; side <= 1; side += 2) {
      const t = (side * r - dist) / velocity, along = (x + dx * t - c.x) * tx + (y + dy * t - c.y) * ty;
      if (t >= 0 && t <= 1 && along >= 0 && along <= len && t < bt) {
        found = true;
        bt = t;
        bnx = nx * side;
        bny = ny * side;
      }
    }
    if (found) {
      HIT.t = bt;
      HIT.nx = bnx;
      HIT.ny = bny;
    }
    return found;
  };
  var sweep = (x, y, x2, y2, r, c) => {
    const dx = x2 - x, dy = y2 - y;
    if (c.type === "circle") return circleHit(x, y, dx, dy, c.x, c.y, c.radius + r);
    if (c.type === "line") return lineHit(x, y, dx, dy, r, c);
    const sign = c.type === "bounds" ? -1 : 1;
    return boxHit(x, y, dx, dy, c.x - c.width / 2 - sign * r, c.x + c.width / 2 + sign * r, c.y - c.height / 2 - sign * r, c.y + c.height / 2 + sign * r, c.type === "bounds");
  };
  var contains = (x, y, r, c) => {
    if (c.type === "circle") return Math.hypot(x - c.x, y - c.y) <= c.radius + r;
    if (c.type === "line") {
      const dx = c.x2 - c.x, dy = c.y2 - c.y, t = clamp(((x - c.x) * dx + (y - c.y) * dy) / Math.max(dx * dx + dy * dy, 1e-12), 0, 1);
      return Math.hypot(x - c.x - dx * t, y - c.y - dy * t) <= r;
    }
    if (c.type === "bounds") return Math.abs(x - c.x) >= c.width / 2 - r || Math.abs(y - c.y) >= c.height / 2 - r;
    return Math.abs(x - c.x) <= c.width / 2 + r && Math.abs(y - c.y) <= c.height / 2 + r;
  };
  var CELL = 128;
  var cellKey = (x, y) => (x + 32768 & 65535) * 65536 + (y + 32768 & 65535);
  var CollisionWorld = class {
    constructor() {
      this.cells = /* @__PURE__ */ new Map();
      this.spare = [];
      this.large = [];
      this.items = [];
      this.identities = /* @__PURE__ */ new Map();
      this.byIdentity = /* @__PURE__ */ new Map();
      this.serial = 0;
      this.targetItems = /* @__PURE__ */ new Map();
      this.marks = new Uint32Array(64);
      this.stamp = 0;
      this.candidates = [];
      this.geometry = [];
      this.rebuilds = 0;
      this.skipped = 0;
      this.nearest = { t: 0, nx: 0, ny: 0, collider: null, index: 0 };
    }
    /**
     * 按这一帧的碰撞体重建格子。
     *
     * 碰撞体的位置和上一帧一样（静止的墙、没动的角色）就不重建：以前每帧都把每个碰撞体
     * 最多 256 个格子重新拼一遍字符串键塞进 Map。
     */
    rebuild(colliders, resolve) {
      const items = this.items;
      items.length = 0;
      for (const source of colliders) {
        if (!source.enabled) continue;
        let item = source;
        if (source.type === "target") {
          const b = resolve?.(source);
          if (!b) continue;
          item = this.targetItems.get(source.id);
          if (!item || item.source !== source) {
            item = { ...source, type: "rectangle", source };
            this.targetItems.set(source.id, item);
          }
          item.x = b.x;
          item.y = b.y;
          item.width = b.width;
          item.height = b.height;
        }
        items.push(item);
      }
      const geometry = this.geometry;
      let same2 = geometry.length === items.length * 6;
      for (let i = 0, k = 0; i < items.length; i++, k += 6) {
        const c = items[i], x2 = c.x2 ?? 0, y2 = c.y2 ?? 0, w = c.width ?? c.radius ?? 0, h = c.height ?? 0;
        if (same2 && (geometry[k] !== c.x || geometry[k + 1] !== c.y || geometry[k + 2] !== w || geometry[k + 3] !== h || geometry[k + 4] !== x2 || geometry[k + 5] !== y2 || geometry.owners?.[i] !== c)) same2 = false;
        geometry[k] = c.x;
        geometry[k + 1] = c.y;
        geometry[k + 2] = w;
        geometry[k + 3] = h;
        geometry[k + 4] = x2;
        geometry[k + 5] = y2;
        (geometry.owners ||= [])[i] = c;
      }
      geometry.length = items.length * 6;
      if (geometry.owners) geometry.owners.length = items.length;
      if (same2 && this.rebuilds) {
        this.skipped++;
        return;
      }
      this.rebuilds++;
      for (const cell of this.cells.values()) {
        cell.length = 0;
        this.spare.push(cell);
      }
      this.cells.clear();
      this.large.length = 0;
      this.byIdentity.clear();
      if (this.marks.length < items.length) this.marks = new Uint32Array(Math.max(items.length, this.marks.length * 2));
      const alive = /* @__PURE__ */ new Set();
      for (let index = 0; index < items.length; index++) {
        const item = items[index];
        if (!this.identities.has(item.id)) this.identities.set(item.id, ++this.serial);
        const identity2 = this.identities.get(item.id);
        this.byIdentity.set(identity2, item);
        alive.add(item.id);
        const l = item.type === "circle" ? item.x - item.radius : item.type === "line" ? Math.min(item.x, item.x2) : item.x - item.width / 2;
        const r = item.type === "circle" ? item.x + item.radius : item.type === "line" ? Math.max(item.x, item.x2) : item.x + item.width / 2;
        const b = item.type === "circle" ? item.y - item.radius : item.type === "line" ? Math.min(item.y, item.y2) : item.y - item.height / 2;
        const t = item.type === "circle" ? item.y + item.radius : item.type === "line" ? Math.max(item.y, item.y2) : item.y + item.height / 2;
        const x0 = Math.floor(l / CELL), x1 = Math.floor(r / CELL), y0 = Math.floor(b / CELL), y1 = Math.floor(t / CELL);
        if (item.type === "bounds" || (x1 - x0 + 1) * (y1 - y0 + 1) > 256) {
          this.large.push(index);
          continue;
        }
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const key = cellKey(x, y);
          let cell = this.cells.get(key);
          if (!cell) {
            cell = this.spare.pop() || [];
            this.cells.set(key, cell);
          }
          cell.push(index);
        }
      }
      if (this.identities.size > alive.size * 2 + 64) {
        for (const id of this.identities.keys()) if (!alive.has(id)) this.identities.delete(id);
      }
      for (const [id] of this.targetItems) if (!alive.has(id)) this.targetItems.delete(id);
    }
    /**
     * (x, y) → (x2, y2) 这一段、半径 r 的粒子最先碰到哪个碰撞体。
     * @returns {?object} 复用的 nearest（下次调用会被覆盖）；没碰到是 null。
     */
    hit(x, y, x2, y2, r, mask, ignore = -1) {
      const stamp = ++this.stamp, marks = this.marks, candidates = this.candidates;
      candidates.length = 0;
      if (stamp === 4294967295) {
        marks.fill(0);
        this.stamp = 1;
      }
      const s = this.stamp;
      for (const i of this.large) if (marks[i] !== s) {
        marks[i] = s;
        candidates.push(i);
      }
      const x0 = Math.floor((Math.min(x, x2) - r) / CELL), x1 = Math.floor((Math.max(x, x2) + r) / CELL), y0 = Math.floor((Math.min(y, y2) - r) / CELL), y1 = Math.floor((Math.max(y, y2) + r) / CELL);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) {
        for (let i = 0; i < this.items.length; i++) if (marks[i] !== s) {
          marks[i] = s;
          candidates.push(i);
        }
      } else for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
        const cell = this.cells.get(cellKey(px, py));
        if (!cell) continue;
        for (let k = 0; k < cell.length; k++) {
          const i = cell[k];
          if (marks[i] !== s) {
            marks[i] = s;
            candidates.push(i);
          }
        }
      }
      let found = false;
      const nearest = this.nearest, set2 = ignore instanceof Set;
      for (let k = 0; k < candidates.length; k++) {
        const collider = this.items[candidates[k]], identity2 = this.identities.get(collider.id);
        if (identity2 === ignore || set2 && ignore.has(identity2) || !(collider.group & mask)) continue;
        if (sweep(x, y, x2, y2, r, collider) && (!found || HIT.t < nearest.t)) {
          found = true;
          nearest.t = HIT.t;
          nearest.nx = HIT.nx;
          nearest.ny = HIT.ny;
          nearest.collider = collider;
          nearest.index = identity2;
        }
      }
      return found ? nearest : null;
    }
  };
  function collisionMatrix(sim) {
    const screen = usesScreenCoordinates(sim) ? sim.screenMatrix : null;
    if (sim.config.space !== "local") return screen || [1, 0, 0, 1, 0, 0];
    const a = sim.pose.angle * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a), x = sim.pose.x, y = sim.pose.y;
    if (!screen) return [cs, -sn, sn, cs, x, y];
    return [
      screen[0] * cs - screen[2] * sn,
      screen[1] * cs - screen[3] * sn,
      screen[0] * sn + screen[2] * cs,
      screen[1] * sn + screen[3] * cs,
      screen[0] * x + screen[2] * y + screen[4],
      screen[1] * x + screen[3] * y + screen[5]
    ];
  }
  function resolveParticleMotion(sim, i, nx, ny, dt, world, matrix, previousMatrix) {
    const p = sim.pool, c = sim.config.collision, a = matrix[0], b = matrix[1], cc = matrix[2], d = matrix[3], tx = matrix[4], ty = matrix[5], old = previousMatrix || matrix, det = a * d - b * cc;
    let sx = old[0] * p.x[i] + old[2] * p.y[i] + old[4], sy = old[1] * p.x[i] + old[3] * p.y[i] + old[5], ex = a * nx + cc * ny + tx, ey = b * nx + d * ny + ty;
    const radius = c.radius * Math.max(Math.hypot(a, b), Math.hypot(cc, d));
    let remaining = 1, contacts = sim.contacts.get(i);
    const ignore = sim.hitIgnore;
    ignore.clear();
    if (contacts) for (const id of contacts) {
      const collider = world.byIdentity.get(id);
      if (collider && contains(sx, sy, radius, collider)) ignore.add(id);
      else contacts.delete(id);
    }
    for (let iteration = 0; iteration < 8; iteration++) {
      const hit = world.hit(sx, sy, ex, ey, radius, c.edge === false ? c.mask & 32767 : c.mask, ignore);
      if (!hit) break;
      const hitT = hit.t, hitNX = hit.nx, hitNY = hit.ny, collider = hit.collider, identity2 = hit.index;
      const hx = sx + (ex - sx) * hitT, hy = sy + (ey - sy) * hitT;
      sim.events.pushHit(sim.config.id, i, p.generation[i], collider.id, collider.targetId || "", hx, hy, sim.time - dt + dt * (1 - remaining + remaining * hitT));
      if (sim.eventsBy?.collision.length) {
        const px = p.x[i], py = p.y[i];
        p.x[i] = (d * (hx - tx) - cc * (hy - ty)) / det;
        p.y[i] = (-b * (hx - tx) + a * (hy - ty)) / det;
        sim.hitOther = collider.targetId || "";
        sim.collisionEvents(i);
        sim.hitOther = "";
        p.x[i] = px;
        p.y[i] = py;
      }
      if (sim.script) {
        const event = { colliderId: collider.id, targetId: collider.targetId || "", x: hx, y: hy, normalX: hitNX, normalY: hitNY };
        const px = p.x[i], py = p.y[i];
        p.x[i] = (d * (hx - tx) - cc * (hy - ty)) / det;
        p.y[i] = (-b * (hx - tx) + a * (hy - ty)) / det;
        const hitX = p.x[i], hitY = p.y[i];
        sim.script.run("onCollision", i, dt, event);
        if (sim.script.pending.has(i) || p.x[i] !== hitX || p.y[i] !== hitY) {
          sim.motionResult[0] = p.x[i];
          sim.motionResult[1] = p.y[i];
          return true;
        }
        p.x[i] = px;
        p.y[i] = py;
      }
      if (c.response === "die" || c.response === "pierce" && p.pierce[i]-- <= 0) {
        sim.contacts.delete(i);
        return false;
      }
      remaining *= 1 - hitT;
      if (c.response === "pierce") {
        if (!contacts) {
          contacts = /* @__PURE__ */ new Set();
          sim.contacts.set(i, contacts);
        }
        contacts.add(identity2);
        ignore.add(identity2);
        sx = hx;
        sy = hy;
      } else {
        const vx = a * p.vx[i] + cc * p.vy[i], vy = b * p.vx[i] + d * p.vy[i], dot = vx * hitNX + vy * hitNY;
        const rx = (vx - 2 * dot * hitNX) * c.restitution, ry = (vy - 2 * dot * hitNY) * c.restitution;
        p.vx[i] = (d * rx - cc * ry) / det;
        p.vy[i] = (-b * rx + a * ry) / det;
        const dx = ex - hx, dy = ey - hy, travelDot = dx * hitNX + dy * hitNY;
        sx = hx + hitNX * 1e-3;
        sy = hy + hitNY * 1e-3;
        ex = sx + (dx - 2 * travelDot * hitNX) * c.restitution;
        ey = sy + (dy - 2 * travelDot * hitNY) * c.restitution;
        ignore.clear();
      }
      if (iteration === 7) {
        ex = sx;
        ey = sy;
        sim.collisionLimited++;
      }
    }
    sim.motionResult[0] = (d * (ex - tx) - cc * (ey - ty)) / det;
    sim.motionResult[1] = (-b * (ex - tx) + a * (ey - ty)) / det;
    return true;
  }
  var EventQueue = class {
    constructor(capacity = 1024) {
      this.capacity = capacity;
      this.values = new Array(capacity);
      this.records = new Array(capacity);
      this.start = 0;
      this.count = 0;
      this.dropped = 0;
    }
    /** 下一个要写的格子；满了就挤掉最旧的那条。 */
    slot() {
      if (this.count === this.capacity) {
        this.start = (this.start + 1) % this.capacity;
        this.count--;
        this.dropped++;
      }
      const k = (this.start + this.count) % this.capacity;
      this.count++;
      return k;
    }
    push(event) {
      this.values[this.slot()] = event;
    }
    pushHit(emitterId2, index, generation, colliderId, targetId, x, y, time) {
      const k = this.slot();
      let r = this.records[k];
      if (!r) r = this.records[k] = { hit: true };
      r.emitterId = emitterId2;
      r.index = index;
      r.generation = generation;
      r.colliderId = colliderId;
      r.targetId = targetId;
      r.x = x;
      r.y = y;
      r.time = time;
      this.values[k] = r;
    }
    take(limit = 128) {
      const values = [];
      for (let i = 0, n = Math.min(this.count, Math.floor(clamp(Number(limit) || 0, 0, this.capacity))); i < n; i++) {
        const v = this.values[this.start];
        values.push(v?.hit ? { emitterId: v.emitterId, particleId: `${v.index}:${v.generation}`, colliderId: v.colliderId, targetId: v.targetId, x: v.x, y: v.y, time: v.time } : v);
        this.values[this.start] = void 0;
        this.start = (this.start + 1) % this.capacity;
        this.count--;
      }
      return values;
    }
    clear() {
      this.values.fill(void 0);
      this.start = this.count = 0;
    }
  };

  // particles/src/light-budget.js
  var keyOf = (sample) => `${sample.sourceTargetId}:${sample.layer}:${sample.sourceSampleIndex}`;
  var lightAffectsProjection = (sample, projection) => {
    if (!projection) return true;
    const x = projection[0] * sample.x + projection[4] * sample.y + projection[12], y = projection[1] * sample.x + projection[5] * sample.y + projection[13];
    const dx = Math.max(0, Math.abs(x) - 1.16), dy = Math.max(0, Math.abs(y) - 1.16);
    const rx = Math.max(1e-6, sample.radius * Math.hypot(projection[0], projection[4])), ry = Math.max(1e-6, sample.radius * Math.hypot(projection[1], projection[5]));
    return dx * dx / (rx * rx) + dy * dy / (ry * ry) <= 1;
  };
  var ParticleLightBudget = class {
    constructor() {
      this.reset();
    }
    reset() {
      this.selected = [];
      this.history = /* @__PURE__ */ new Map();
      this.tick = null;
      this.pending = false;
    }
    forget(id) {
      const owner = `particles:${id}`;
      this.selected = this.selected.filter((key) => this.history.get(key)?.sourceTargetId !== owner);
      for (const [key, value] of this.history) if (value.sourceTargetId === owner) this.history.delete(key);
      this.pending = false;
    }
    update(candidates, maximum, options, now) {
      maximum = Math.max(0, Math.min(64, Math.floor(maximum), options.maximum));
      const prior = new Map(this.selected.map((key, i) => [key, i])), hysteresis = options.hysteresis;
      const eligible = candidates.filter((s) => s.weight > 0 && s.intensity > 0);
      eligible.sort((a, b) => b.priority - a.priority || b.weight * (prior.has(keyOf(b)) ? 1 + hysteresis : 1) - a.weight * (prior.has(keyOf(a)) ? 1 + hysteresis : 1) || keyOf(a).localeCompare(keyOf(b)));
      const chosen = eligible.slice(0, maximum);
      chosen.sort((a, b) => (prior.get(keyOf(a)) ?? Infinity) - (prior.get(keyOf(b)) ?? Infinity));
      const tick = Math.floor(now / (1e3 / 60)), delta = this.tick === null ? Infinity : Math.max(0, (tick - this.tick) * 1e3 / 60);
      this.tick = tick;
      this.pending = false;
      const amount = options.smoothingMs > 0 ? 1 - Math.exp(-Math.min(delta, 500) / options.smoothingMs) : 1, next = /* @__PURE__ */ new Map();
      const values = chosen.map((sample) => {
        const key = keyOf(sample), old = this.history.get(key);
        const jump = old && Math.hypot(old.x - sample.x, old.y - sample.y) > Math.max(64, sample.radius * 0.5);
        const blend = old && !jump ? amount : 1, value = { ...sample, color: [...sample.color] };
        if (old && blend < 1) {
          for (const field of ["x", "y", "intensity"]) {
            const factor = field !== "intensity" && old.screenProjection !== sample.screenProjection ? 1 : blend;
            value[field] = old[field] + (sample[field] - old[field]) * factor;
          }
          for (let i = 0; i < 3; i++) value.color[i] = old.color[i] + (sample.color[i] - old.color[i]) * blend;
          const residual = Math.max(
            Math.abs(value.x - sample.x),
            Math.abs(value.y - sample.y),
            Math.abs(value.intensity - sample.intensity) * 100,
            ...value.color.map((v, i) => Math.abs(v - sample.color[i]) * 100)
          );
          if (residual > 0.05) this.pending = true;
          else Object.assign(value, sample, { color: [...sample.color] });
        }
        next.set(key, value);
        return value;
      });
      this.selected = values.map(keyOf);
      this.history = next;
      return values;
    }
  };

  // particles/src/transition.js
  function deferTransferredBirth(source, target, index) {
    target.pool.transferStep[index] = target.stepSerial;
    const sourceClock = source.motionOwner?.world || source.simulationClock, targetClock = target.motionOwner?.world || target.simulationClock;
    if (sourceClock !== targetClock && source.stepFrame === target.stepFrame && target.stepFrame?.current) target.pool.transferFrame[index] = target.stepFrame.current;
  }
  var transferParticle = (source, index, target, rule, stepSerial, initialize) => {
    const a = collisionMatrix(source), b = collisionMatrix(target), det = b[0] * b[3] - b[1] * b[2];
    if (!a.every(Number.isFinite) || !b.every(Number.isFinite) || Math.abs(det) < 1e-10 || !target.pool.available) return false;
    if (target.spawn(1, 1, target.pose, false, true) !== 1) return false;
    const p = source.pool, q = target.pool, j = q.alive[q.count - 1];
    const x = a[0] * p.x[index] + a[2] * p.y[index] + a[4] - b[4], y = a[1] * p.x[index] + a[3] * p.y[index] + a[5] - b[5];
    q.x[j] = (b[3] * x - b[2] * y) / det;
    q.y[j] = (-b[1] * x + b[0] * y) / det;
    const vx = a[0] * p.vx[index] + a[2] * p.vy[index], vy = a[1] * p.vx[index] + a[3] * p.vy[index], mix = rule.inheritVelocity;
    q.vx[j] = q.vx[j] * (1 - mix) + (b[3] * vx - b[2] * vy) / det * mix;
    q.vy[j] = q.vy[j] * (1 - mix) + (-b[1] * vx + b[0] * vy) / det * mix;
    if (rule.inheritSize) q.size[j] = p.size[index] * Math.sqrt(Math.abs(a[0] * a[3] - a[1] * a[2]) / Math.abs(det));
    deferTransferredBirth(source, target, j);
    if (!target.finishBirth(j, () => initialize?.(j))) return false;
    source.transferredThisStep++;
    return true;
  };

  // particles/src/script-runtime.js
  var scalar = (v, min = -1e6, max = 1e6) => {
    if (typeof v !== "number" || !Number.isFinite(v)) throw Error("\u7C92\u5B50\u5C5E\u6027\u9700\u8981\u6709\u9650\u6570\u503C");
    return Math.max(min, Math.min(max, v));
  };
  var numeric = { x: ["x"], y: ["y"], vx: ["vx"], vy: ["vy"], size: ["size", 0.01, 2048], life: ["life", 0.01, 120], age: ["age", 0, 120], rotation: ["angle", -36e3, 36e3, Math.PI / 180], spin: ["spin", -36e3, 36e3, Math.PI / 180], opacity: ["opacity", 0, 1] };
  var colorChannels = ["red", "green", "blue"];
  var setColor = (pool, index, value) => {
    if (typeof value !== "string" || !/^#[\da-f]{6}$/i.test(value)) throw Error("\u989C\u8272\u9700\u8981 #RRGGBB");
    for (let n = 0; n < 3; n++) pool[colorChannels[n]][index] = parseInt(value.slice(1 + n * 2, 3 + n * 2), 16) / 255;
  };
  var position = (e, index) => {
    const m = collisionMatrix(e), p = e.pool;
    return { x: m[0] * p.x[index] + m[2] * p.y[index] + m[4], y: m[1] * p.x[index] + m[3] * p.y[index] + m[5] };
  };
  var localPosition = (e, world) => {
    const m = collisionMatrix(e), det = m[0] * m[3] - m[1] * m[2];
    if (!Number.isFinite(det) || Math.abs(det) < 1e-10) return null;
    const x = world.x - m[4], y = world.y - m[5];
    return { x: (m[3] * x - m[2] * y) / det, y: (m[0] * y - m[1] * x) / det };
  };
  var plain = (v) => v && typeof v === "object" && (Object.getPrototypeOf(v) === null || Object.getPrototypeOf(v) === Object.prototype);
  var Binding = class {
    constructor(manager, e, module, program) {
      this.manager = manager;
      this.e = e;
      this.module = module;
      this.program = program;
      this.columns = /* @__PURE__ */ new Map();
      this.pending = /* @__PURE__ */ new Map();
      this.error = null;
      this.index = 0;
      this.dt = 0;
      this.hit = null;
      this.reason = "";
      this.enabled = true;
      this.data = scriptView((key) => this.columns.get(key)?.[this.index] || 0, (key, value) => this.writeData(this.index, key, value));
      this.params = scriptReadonly(/* @__PURE__ */ Object.create(null));
      const actions = { kill: scriptFunction(() => this.queue("kill")), convert: scriptFunction((id, patch = {}) => this.queue("convert", id, 1, patch)) };
      this.particle = scriptView((key) => {
        const p = e.pool, i = this.index, field = numeric[key];
        if (field) return p[field[0]][i] / (field[3] || 1);
        if (colorChannels.includes(key)) return p[key][i];
        if (key === "color") return "#" + colorChannels.map((k) => Math.round(p[k][i] * 255).toString(16).padStart(2, "0")).join("");
        if (key === "data") return this.data;
        if (key === "id") return p.handle(i);
        if (key === "progress") return Math.min(1, p.age[i] / p.life[i]);
        if (Object.hasOwn(actions, key)) return actions[key];
        const attr = this.attributeColumn(key);
        if (attr) return p[attr][i];
        throw Error("\u672A\u77E5\u7C92\u5B50\u5C5E\u6027 " + key);
      }, (key, value) => this.write(this.index, key, value));
      this.context = scriptView((key) => {
        if (key === "params") return this.params;
        if (key === "dt") return this.dt;
        if (key === "time") return e.time;
        if (key === "hit") return this.hit;
        if (key === "reason") return this.reason;
        if (key === "mouse") return scriptReadonly(manager.controller.worldApi?.mouse?.() || { x: 0, y: 0 });
        if (key === "width") return this.manager.controller.runtime.renderer?._nativeSize?.[0] || 480;
        if (key === "height") return this.manager.controller.runtime.renderer?._nativeSize?.[1] || 360;
        if (key === "camera") {
          const m = manager.controller.runtime.renderer?._projection, w = manager.controller.runtime.renderer?._nativeSize?.[0] || 480;
          const det = m ? m[0] * m[5] - m[1] * m[4] : 1;
          return scriptReadonly(m && Math.abs(det) > 1e-10 ? { x: (-m[5] * m[12] + m[4] * m[13]) / det, y: (m[1] * m[12] - m[0] * m[13]) / det, zoom: Math.hypot(m[0], m[4]) * w / 2, rotation: Math.atan2(m[4], m[0]) * 180 / Math.PI } : { x: 0, y: 0, zoom: 1, rotation: 0 });
        }
        if (Object.hasOwn(contextMethods, key)) return contextMethods[key];
        throw Error("\u672A\u77E5\u4E0A\u4E0B\u6587\u5C5E\u6027 " + key);
      });
      const contextMethods = {
        inRegion: scriptFunction((p, id = e.config.id) => {
          if (p !== this.particle) throw Error("\u53EA\u80FD\u67E5\u8BE2\u5F53\u524D\u7C92\u5B50");
          const target = manager.controller.emitters.get(String(id));
          if (!target) return false;
          manager.controller.regions.refresh(target);
          const w = position(e, this.index);
          return manager.controller.regions.contains(target, w.x, w.y);
        }),
        random: scriptFunction((min = 0, max = 1) => scalar(min) + (scalar(max) - min) * e.random()),
        clamp: scriptFunction((v, a, b) => Math.max(scalar(a), Math.min(scalar(b), scalar(v)))),
        lerp: scriptFunction((a, b, t) => scalar(a) + (scalar(b) - a) * scalar(t)),
        screenPosition: scriptFunction((p) => {
          if (p !== this.particle) throw Error("\u53EA\u80FD\u8BFB\u53D6\u5F53\u524D\u7C92\u5B50");
          const w = position(e, this.index), r = manager.controller.runtime.renderer, m = r?._projection, size = r?._nativeSize || [480, 360];
          return m ? { x: (m[0] * w.x + m[4] * w.y + m[12]) * size[0] / 2, y: (m[1] * w.x + m[5] * w.y + m[13]) * size[1] / 2 } : w;
        }),
        worldPosition: scriptFunction((p) => {
          if (p !== this.particle) throw Error("\u53EA\u80FD\u8BFB\u53D6\u5F53\u524D\u7C92\u5B50");
          return position(e, this.index);
        }),
        spawn: scriptFunction((id, count = 1, patch = {}) => this.queue("spawn", id, count, patch)),
        // 在同一个效果的另一层生成：写粒子编辑器里的层名（「火花」），不用管实际 id
        emit: scriptFunction((layer, count = 1, patch = {}) => {
          const name = String(layer ?? "");
          return this.queue("spawn", e.config.siblings?.[name] || name, count, patch);
        }),
        // 某个角色现在在哪（舞台坐标）；没有这个角色给 null
        target: scriptFunction((name) => {
          const at2 = manager.controller.worldApi?.spritePosition?.(String(name ?? ""));
          return at2 ? scriptReadonly({ x: at2.x, y: at2.y }) : null;
        })
      };
      try {
        this.refreshParameters();
      } catch (e2) {
        this.error = { message: e2.message, line: 1, column: 1, hook: "parameters" };
      }
    }
    refreshParameters() {
      for (const k of Object.keys(this.params)) delete this.params[k];
      for (const def of this.module.parameters) this.params[def.key] = parameterValue(def, this.e.config.script.params[def.key] ?? def.default);
      this.enabled = this.e.config.script.enabled;
    }
    writeData(index, key, value) {
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(key)) throw Error("\u81EA\u5B9A\u4E49\u6570\u503C\u5B57\u6BB5\u540D\u65E0\u6548");
      let data2 = this.columns.get(key);
      if (!data2) {
        if (this.columns.size >= 16) throw Error("\u6BCF\u9897\u7C92\u5B50\u6700\u591A 16 \u4E2A\u81EA\u5B9A\u4E49\u6570\u503C");
        data2 = new Float64Array(this.e.pool.x.length);
        this.columns.set(key, data2);
      }
      if (data2.length < this.e.pool.x.length) {
        const grown = new Float64Array(this.e.pool.x.length);
        grown.set(data2);
        data2 = grown;
        this.columns.set(key, data2);
      }
      data2[index] = scalar(value);
      return value;
    }
    /** 声明过的粒子属性 → 池子里那一列（a0..a15）；没有给 null。 */
    attributeColumn(key) {
      const k = (this.e.config.attributes || []).findIndex((a) => a.id === key || a.name === key);
      return k >= 0 ? `a${k}` : null;
    }
    write(index, key, value) {
      const field = numeric[key], p = this.e.pool, attr = field ? null : this.attributeColumn(key);
      if (field) p[field[0]][index] = scalar(value, field[1], field[2]) * (field[3] || 1);
      else if (attr) p[attr][index] = scalar(value);
      else if (colorChannels.includes(key)) p[key][index] = scalar(value, 0, 1);
      else if (key === "color") setColor(p, index, value);
      else throw Error("\u6B64\u7C92\u5B50\u5C5E\u6027\u4E0D\u53EF\u4FEE\u6539\uFF1A" + key);
      this.e.revision++;
      return value;
    }
    queue(kind, id, count = 1, patch = {}) {
      if (this.reason && kind !== "spawn") return false;
      if (kind !== "spawn" && this.pending.has(this.index)) return false;
      if (this.manager.queue.length >= 2048) throw Error("\u811A\u672C\u64CD\u4F5C\u961F\u5217\u5DF2\u6EE1");
      id = String(id || "");
      if (kind !== "kill" && !this.manager.target(this.e, id, kind === "convert")) return false;
      count = Math.floor(scalar(count, 0, 256));
      if (!count) return false;
      const changes = this.manager.checkPatch(patch), request = { binding: this, kind, id, count, index: this.index, generation: this.e.pool.generation[this.index], world: position(this.e, this.index), patch: changes };
      if (kind !== "spawn") this.pending.set(this.index, request);
      this.manager.queue.push(request);
      return true;
    }
    run(hook, index, dt = 0, hit = null, reason = "") {
      if (!this.enabled || this.error || !this.program?.hooks.includes(hook) || this.manager.budget.left <= 0) return;
      this.index = index;
      this.dt = dt;
      this.hit = hit ? scriptReadonly(hit) : null;
      this.reason = reason;
      const checkpoint = this.manager.queue.length;
      try {
        this.program.execute(hook, [this.particle, this.context], this.manager.budget);
      } catch (error) {
        if (!error?.budgetExhausted) this.error = { message: error.message, line: error.line, column: error.column, hook };
        for (const request of this.manager.queue.splice(checkpoint)) if (request.kind !== "spawn") request.binding.pending.delete(request.index);
      } finally {
        this.reason = "";
        this.hit = null;
      }
    }
    prepareBirth(index, initialize) {
      for (const data2 of this.columns.values()) if (index < data2.length) data2[index] = 0;
      initialize?.();
    }
    cancelBirth(index) {
      this.pending.delete(index);
      this.manager.queue = this.manager.queue.filter((r) => r.binding !== this || r.index !== index || r.generation !== this.e.pool.generation[index]);
    }
    spawn(index, initialize) {
      this.prepareBirth(index, initialize);
      this.run("onSpawn", index);
    }
    reset() {
      this.error = null;
      this.pending.clear();
      this.manager.queue = this.manager.queue.filter((r) => r.binding !== this);
      for (const data2 of this.columns.values()) data2.fill(0);
    }
    status() {
      return { moduleId: this.module.id, name: this.module.name, enabled: this.enabled, active: this.enabled && !this.error, error: this.error, fields: [...this.columns.keys()], hooks: this.program?.hooks || [] };
    }
  };
  var ParticleScripts = class {
    constructor(controller) {
      this.controller = controller;
      this.cache = /* @__PURE__ */ new Map();
      this.queue = [];
      this.beginStep();
    }
    /*
     * 两份预算：模拟一步用 step，积木发的命令（发射、立即发射、重播）用 commands。
     * 命令以前直接把 step 那份重置 —— 「移动时发射」每帧发一次命令，等于每帧多给一整份预算。
     * 两份都在每一步开头补满。
     */
    beginStep() {
      this.stepBudget = { left: SCRIPT_LIMITS.step };
      this.commandBudget = { left: SCRIPT_LIMITS.step / 4 };
      this.budget = this.stepBudget;
    }
    /** 积木命令期间跑的回调记在命令那份预算上。 */
    withCommandBudget(fn) {
      const previous = this.budget;
      this.budget = this.commandBudget;
      try {
        return fn();
      } finally {
        this.budget = previous;
      }
    }
    attach(e) {
      const module = this.controller.moduleOf(e.config.script.moduleId);
      if (!module) {
        e.script = null;
        return;
      }
      let cached = this.cache.get(module.id);
      if (!cached || cached.code !== module.code) {
        try {
          cached = { code: module.code, program: compileScript(module.code) };
        } catch (error) {
          cached = { code: module.code, error: { message: error.message, line: error.line, column: error.column, hook: "compile" } };
        }
        this.cache.set(module.id, cached);
      }
      if (e.script?.program === cached.program && e.script?.module.id === module.id && !cached.error) {
        e.script.module = module;
        try {
          e.script.refreshParameters();
        } catch (error) {
          e.script.error = { message: error.message, line: 1, column: 1, hook: "parameters" };
        }
        return;
      }
      e.script = new Binding(this, e, module, cached.program);
      if (cached.error) e.script.error = cached.error;
    }
    define(value) {
      const module = normalizeModule(value), program = compileScript(module.code), state2 = this.controller.state;
      if (!Object.hasOwn(state2.modules, module.id) && Object.keys(state2.modules).length >= 32) throw Error("\u6700\u591A 32 \u4E2A\u811A\u672C\u6A21\u5757");
      state2.modules[module.id] = module;
      this.cache.set(module.id, { code: module.code, program });
      for (const e of this.controller.emitters.values()) if (e.config.script.moduleId === module.id) {
        const previous = e.config.script.params, params = {};
        for (const def of module.parameters) if (Object.hasOwn(previous, def.key)) {
          try {
            params[def.key] = parameterValue(def, previous[def.key]);
          } catch {
            params[def.key] = def.default;
          }
        }
        e.config.script.params = params;
        this.attach(e);
      }
      this.controller.changed();
      return module;
    }
    remove(id) {
      delete this.controller.state.modules[id];
      this.cache.delete(id);
      for (const e of this.controller.emitters.values()) if (e.config.script.moduleId === id) {
        e.script = null;
        e.config.script.moduleId = "";
      }
      this.controller.changed();
    }
    target(source, id, converting = false) {
      const target = this.controller.emitters.get(id);
      if (!target || converting && target === source || !target.config.enabled || target.paused && !target.motionOwner?.world?.prewarmStepping || target.prewarming || !target.pool.available) return null;
      return target;
    }
    checkPatch(patch) {
      if (!plain(patch)) throw Error("\u7C92\u5B50\u8986\u76D6\u53C2\u6570\u9700\u8981\u5BF9\u8C61");
      const result = /* @__PURE__ */ Object.create(null);
      for (const [key, value] of Object.entries(patch)) {
        if (numeric[key]) {
          const f = numeric[key];
          result[key] = scalar(value, f[1], f[2]);
        } else if (key === "velocity") {
          if (!Array.isArray(value) || value.length !== 2) throw Error("velocity \u9700\u8981\u4E24\u4E2A\u6570");
          result.vx = scalar(value[0]);
          result.vy = scalar(value[1]);
        } else if (key === "color") {
          if (typeof value !== "string" || !/^#[\da-f]{6}$/i.test(value)) throw Error("\u989C\u8272\u9700\u8981 #RRGGBB");
          result.color = value;
        } else if (key === "data") {
          if (!plain(value) || Object.keys(value).length > 16) throw Error("\u81EA\u5B9A\u4E49\u6570\u636E\u9700\u8981\u6700\u591A 16 \u4E2A\u6570\u503C");
          result.data = Object.fromEntries(Object.entries(value).map(([k, v]) => {
            if (!/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(k) || ["__proto__", "constructor", "prototype"].includes(k)) throw Error("\u65E0\u6548\u81EA\u5B9A\u4E49\u5B57\u6BB5");
            return [k, scalar(v)];
          }));
        } else throw Error("\u672A\u77E5\u7C92\u5B50\u8986\u76D6\u53C2\u6570 " + key);
      }
      return result;
    }
    apply(target, index, patch) {
      for (const [key, value] of Object.entries(patch)) {
        if (key === "data") {
          for (const [k, v] of Object.entries(value)) target.script?.writeData(index, k, v);
        } else if (key === "color") setColor(target.pool, index, value);
        else {
          const f = numeric[key];
          target.pool[f[0]][index] = value * (f[3] || 1);
        }
      }
    }
    flush() {
      const requests = this.queue;
      this.queue = [];
      for (const request of requests) {
        const { binding, kind, index, generation, patch, world } = request, source = binding.e, p = source.pool;
        if (kind !== "spawn") binding.pending.delete(index);
        if (!this.controller.emitters.has(source.config.id) || source.script !== binding) continue;
        const at2 = kind === "spawn" ? -1 : p.slot[index];
        if (kind !== "spawn" && (at2 < 0 || p.generation[index] !== generation)) continue;
        if (kind === "kill") {
          source.removeParticle(at2, "script");
          continue;
        }
        const target = this.target(source, request.id, kind === "convert");
        if (!target) continue;
        if (kind === "convert") {
          if (transferParticle(source, index, target, { inheritVelocity: 0, inheritSize: false }, source.stepSerial, (j) => this.apply(target, j, patch))) source.removeParticle(at2, "convert");
        } else {
          const pos = localPosition(target, world);
          if (!pos) continue;
          const count = Math.min(request.count, this.controller.available(), target.pool.available);
          for (let n = 0; n < count; n++) {
            if (target.spawn(1, 1, target.pose, false, true) !== 1) break;
            const j = target.pool.alive[target.pool.count - 1];
            target.pool.x[j] = pos.x;
            target.pool.y[j] = pos.y;
            deferTransferredBirth(source, target, j);
            target.finishBirth(j, () => this.apply(target, j, patch));
          }
        }
      }
    }
    clear() {
      this.queue = [];
      this.cache.clear();
      this.beginStep();
    }
    inspect() {
      return { modules: Object.values(this.controller.state.modules).map((m) => ({ id: m.id, name: m.name, parameters: m.parameters })), pending: this.queue.length, remainingInstructions: this.budget.left, limits: SCRIPT_LIMITS };
    }
  };

  // core/src/gl-state.js
  var shadows = /* @__PURE__ */ new WeakMap();
  function glShadow(gl) {
    let s = shadows.get(gl);
    if (s) return s;
    const get2 = (p) => gl.getParameter(p);
    s = {
      srcRGB: get2(gl.BLEND_SRC_RGB),
      dstRGB: get2(gl.BLEND_DST_RGB),
      srcAlpha: get2(gl.BLEND_SRC_ALPHA),
      dstAlpha: get2(gl.BLEND_DST_ALPHA),
      eqRGB: get2(gl.BLEND_EQUATION_RGB),
      eqAlpha: get2(gl.BLEND_EQUATION_ALPHA),
      mask: get2(gl.COLOR_WRITEMASK),
      clear: get2(gl.COLOR_CLEAR_VALUE)
    };
    shadows.set(gl, s);
    const hook = (name, note) => {
      const original = gl[name];
      if (typeof original !== "function") return;
      gl[name] = function(...args) {
        note(...args);
        return original.apply(this, args);
      };
    };
    const live = () => shadows.get(gl) || s;
    hook("blendFunc", (src, dst) => Object.assign(live(), { srcRGB: src, dstRGB: dst, srcAlpha: src, dstAlpha: dst }));
    hook("blendFuncSeparate", (srcRGB, dstRGB, srcAlpha, dstAlpha) => Object.assign(live(), { srcRGB, dstRGB, srcAlpha, dstAlpha }));
    hook("blendEquation", (eq) => Object.assign(live(), { eqRGB: eq, eqAlpha: eq }));
    hook("blendEquationSeparate", (eqRGB, eqAlpha) => Object.assign(live(), { eqRGB, eqAlpha }));
    hook("colorMask", (r, g2, b, a) => {
      live().mask = [r, g2, b, a];
    });
    hook("clearColor", (r, g2, b, a) => {
      live().clear = [r, g2, b, a];
    });
    gl.canvas?.addEventListener?.("webglcontextlost", () => shadows.delete(gl), { once: true });
    return s;
  }
  var FLOAT_CACHE = Symbol.for("gandi.fx.framebufferFloat.v1");
  function withGLState(gl, callback, scope) {
    if (scope?.gl === gl && scope.active && typeof scope.restore === "function") {
      try {
        return callback(scope);
      } finally {
        scope.restore();
      }
    }
    const get2 = (p) => gl.getParameter(p), active = get2(gl.ACTIVE_TEXTURE), textures = [], samplers = [], shadow = glShadow(gl);
    for (let i = 0; i < 2; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      textures.push(get2(gl.TEXTURE_BINDING_2D));
      samplers.push(gl.bindSampler ? get2(gl.SAMPLER_BINDING) : null);
    }
    gl.activeTexture(active);
    const state2 = {
      program: get2(gl.CURRENT_PROGRAM),
      vao: gl.bindVertexArray ? get2(gl.VERTEX_ARRAY_BINDING) : null,
      buffer: get2(gl.ARRAY_BUFFER_BINDING),
      unpackPremultiply: get2(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL),
      unpackFlip: get2(gl.UNPACK_FLIP_Y_WEBGL),
      srcRGB: shadow.srcRGB,
      dstRGB: shadow.dstRGB,
      srcAlpha: shadow.srcAlpha,
      dstAlpha: shadow.dstAlpha,
      eqRGB: shadow.eqRGB,
      eqAlpha: shadow.eqAlpha,
      mask: shadow.mask,
      flags: [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE, gl.STENCIL_TEST].map((p) => [p, gl.isEnabled(p)])
    };
    const restore = () => {
      gl.useProgram(state2.program);
      gl.bindVertexArray?.(state2.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, state2.buffer);
      gl.blendFuncSeparate(state2.srcRGB, state2.dstRGB, state2.srcAlpha, state2.dstAlpha);
      gl.blendEquationSeparate(state2.eqRGB, state2.eqAlpha);
      gl.colorMask(...state2.mask);
      for (const [flag, enabled] of state2.flags) gl[enabled ? "enable" : "disable"](flag);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, state2.unpackPremultiply);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, state2.unpackFlip);
      for (let i = 0; i < 2; i++) {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, textures[i]);
        gl.bindSampler?.(i, samplers[i]);
      }
      gl.activeTexture(active);
    };
    const owned = { gl, active: true, restore };
    try {
      return callback(owned);
    } finally {
      owned.active = false;
      restore();
    }
  }
  function createProgram(gl, vertex, fragment) {
    const shaders = [];
    let program;
    try {
      for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = gl.createShader(kind);
        shaders.push(shader);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      }
      program = gl.createProgram();
      for (const shader of shaders) gl.attachShader(program, shader);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      return program;
    } catch (error) {
      if (program) gl.deleteProgram(program);
      throw error;
    } finally {
      for (const shader of shaders) gl.deleteShader(shader);
    }
  }

  // particles/src/regions.js
  var identity = [1, 0, 0, 1, 0, 0];
  var affine = (m) => [m[0], m[1], m[4], m[5], m[12], m[13]];
  var multiply = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  var inverse = (m) => {
    const d = m[0] * m[3] - m[1] * m[2];
    return Number.isFinite(d) && Math.abs(d) > 1e-12 ? [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d] : null;
  };
  var costumeModel = (model, liveSkin, costumeSkin) => {
    if (!model) return null;
    const world = affine(model);
    if (liveSkin === costumeSkin) return world;
    const a = liveSkin?.size, b = costumeSkin?.size, ac = liveSkin?.rotationCenter, bc = costumeSkin?.rotationCenter;
    if (!a || !b || !ac || !bc || !(a[0] > 0 && a[1] > 0 && b[0] > 0 && b[1] > 0)) return null;
    const x = (bc[0] - b[0] / 2 - (ac[0] - a[0] / 2)) / a[0], y = -(bc[1] - b[1] / 2 - (ac[1] - a[1] / 2)) / a[1];
    return multiply(world, [b[0] / a[0], 0, 0, b[1] / a[1], x, y]);
  };
  var sampleRegion = (region, x, y) => {
    if (!region) return true;
    if (!region.ready) return false;
    const m = region.matrix, u = m[0] * x + m[2] * y + m[4], v = m[1] * x + m[3] * y + m[5];
    if (u < 0 || v < 0 || u >= 1 || v >= 1) return false;
    const image = region.source, px = Math.min(image.width - 1, Math.floor(u * image.width)), py = Math.min(image.height - 1, Math.floor(v * image.height));
    return image.pixels[(py * image.width + px) * 4 + 3] >= Math.max(1, region.threshold * 255);
  };
  var ParticleRegions = class {
    constructor(controller) {
      this.controller = controller;
      this.runtime = controller.runtime;
      this.sources = /* @__PURE__ */ new Map();
      this.serial = 0;
      this.builds = 0;
      this.uploads = 0;
    }
    /*
     * 一帧里会被问好几次（更新位姿、画、光照采样……），角色的位置在这一帧里不会再变，
     * 所以同一帧只算一次。配置换了（upsert 会换一整个 config 对象）另算。
     */
    refresh(e) {
      const frame = this.controller.tickSerial || 0;
      if (e.regionFrame === frame && e.regionConfig === e.config.region) {
        if (e.config.region?.spawn) e.regionBirthMatrix = collisionMatrix(e);
        return e.region;
      }
      e.regionFrame = frame;
      e.regionConfig = e.config.region;
      return this.compute(e);
    }
    compute(e) {
      const config = e.config.region, old = e.region;
      let region = null;
      if (config && (config.targetId || config.targetName || config.spawn || config.render)) {
        region = { ready: false, status: "missing", threshold: config.threshold, source: null, matrix: identity };
        const targets = this.runtime.targets || [];
        let target = targets.find((t) => t.id === config.targetId);
        if (!target && !config.isClone && config.targetName) target = targets.find((t) => !t.isStage && t.isOriginal !== false && t.getName?.() === config.targetName);
        if (target) {
          const name = target.getName?.() || config.targetName, isClone = target.isOriginal === false, referenceChanged = config.targetId !== target.id || config.targetName !== name || config.isClone !== isClone;
          config.targetId = target.id;
          config.targetName = name;
          config.isClone = isClone;
          if (referenceChanged) this.controller.save(e);
          region.target = target;
          const renderer = this.runtime.renderer, drawable = renderer?._allDrawables?.[target.drawableID];
          const costume = target.getCostumes?.()?.[target.currentCostume];
          const skin = costume?.skinId === void 0 ? drawable?.skin : renderer?._allSkins?.[costume.skinId];
          const model = drawable?.getUniforms?.().u_modelMatrix;
          if (skin && model) {
            const token = costume?.assetId || costume?.asset?.assetId || skin.id;
            let source = this.sources.get(skin);
            const now = performance.now(), throttled = source && source.token === token && source.dirty && now - (source.builtAt || 0) < 100;
            if (!source || source.token !== token || source.dirty && !throttled) {
              skin.updateSilhouette?.([100, 100]);
              const silhouette = skin._silhouette, data2 = silhouette?._colorData;
              if (data2 && silhouette._width && silhouette._height) {
                const scale = Math.min(1, 512 / Math.max(silhouette._width, silhouette._height)), width = Math.max(1, Math.ceil(silhouette._width * scale)), height = Math.max(1, Math.ceil(silhouette._height * scale));
                const pixels = new Uint8Array(width * height * 4);
                for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels[(y * width + x) * 4 + 3] = data2[(Math.min(silhouette._height - 1, Math.floor((y + 0.5) / height * silhouette._height)) * silhouette._width + Math.min(silhouette._width - 1, Math.floor((x + 0.5) / width * silhouette._width))) * 4 + 3];
                this.release(source);
                source = { id: ++this.serial, token, pixels, width, height, texture: null, skin, builtAt: now };
                const current2 = source;
                source.onAltered = () => {
                  current2.dirty = true;
                  this.runtime.requestRedraw?.();
                };
                skin.on?.("WasAltered", source.onAltered);
                this.sources.set(skin, source);
                this.builds++;
              }
            }
            let world = costumeModel(model, drawable.skin, skin);
            if (world && drawable.customizedProjection) {
              const inv2 = inverse(affine(renderer._projection));
              world = inv2 ? multiply(multiply(inv2, affine(drawable.customizedProjection)), world) : null;
            }
            const inv = world && inverse(world);
            if (source && inv) {
              region.source = source;
              region.matrix = multiply([-1, 0, 0, 1, 0.5, 0.5], inv);
              region.ready = true;
              region.status = "ready";
            } else region.status = source ? "transform" : "loading";
          } else region.status = "loading";
        }
        region.signature = [region.status, region.source?.id, ...region.matrix, region.threshold, config.spawn, config.render].join(":");
      }
      if (old?.signature !== region?.signature) e.regionRevision = (e.regionRevision || 0) + 1;
      e.region = region;
      if (config?.spawn) e.regionBirthMatrix = collisionMatrix(e);
      return region;
    }
    contains(e, x, y) {
      return sampleRegion(e.region, x, y);
    }
    accepts(e, x, y) {
      if (!e.config.region?.spawn) return true;
      const m = e.regionBirthMatrix || collisionMatrix(e);
      return this.contains(e, m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
    }
    forSource(e) {
      if (!e.config.region?.render) return null;
      const region = this.refresh(e);
      if (!region?.ready) return { ready: false };
      const m = usesScreenCoordinates(e) ? screenWorldMatrix(this.runtime.renderer) : identity;
      return m ? { ...region, matrix: multiply(region.matrix, m) } : { ready: false };
    }
    texture(region) {
      const source = region?.source, gl = this.runtime.renderer?._gl;
      if (!source || !gl || gl.isContextLost()) return null;
      if (source.texture && gl.isTexture(source.texture)) return source.texture;
      withGLState(gl, () => {
        gl.activeTexture(gl.TEXTURE0);
        source.texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, source.texture);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, source.width, source.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, source.pixels);
        this.uploads++;
      });
      return source.texture;
    }
    release(source) {
      if (source?.texture) this.runtime.renderer?._gl?.deleteTexture(source.texture);
      if (source?.onAltered) source.skin?.removeListener?.("WasAltered", source.onAltered);
    }
    prune() {
      const used = new Set([...this.controller.emitters.values()].map((e) => e.region?.source));
      for (const [skin, source] of this.sources) if (!used.has(source)) {
        this.release(source);
        this.sources.delete(skin);
      }
    }
    clear() {
      for (const source of this.sources.values()) this.release(source);
      this.sources.clear();
    }
    inspect() {
      return { sources: this.sources.size, cacheBuilds: this.builds, uploads: this.uploads, cpuBytes: [...this.sources.values()].reduce((n, s) => n + s.pixels.byteLength, 0) };
    }
  };
  function withRegionUnit(gl, callback) {
    gl.activeTexture(gl.TEXTURE2);
    const texture = gl.getParameter(gl.TEXTURE_BINDING_2D), sampler = gl.getParameter(gl.SAMPLER_BINDING);
    try {
      return callback();
    } finally {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.bindSampler(2, sampler);
    }
  }

  // core/src/clone-reference.js
  var KEY = Symbol.for("gandi.fx.clone-references.v1");
  function state(runtime) {
    if (!runtime[KEY]) Object.defineProperty(runtime, KEY, { value: { token: globalThis.crypto.randomUUID(), targets: /* @__PURE__ */ new WeakMap() } });
    return runtime[KEY];
  }
  function captureCloneReference(runtime, target) {
    if (!target || target.isOriginal !== false || target.isStage || !(runtime.targets || []).includes(target)) throw Error("\u8FD0\u884C\u5B58\u6863\u514B\u9686\u5F15\u7528\u5DF2\u5931\u6548");
    const s = state(runtime);
    let identity2 = s.targets.get(target);
    if (!identity2) {
      identity2 = globalThis.crypto.randomUUID();
      s.targets.set(target, identity2);
    }
    return { runtime: s.token, targetId: target.id, identity: identity2 };
  }
  function resolveCloneReference(runtime, reference) {
    const s = runtime[KEY];
    if (!reference || !s || reference.runtime !== s.token || typeof reference.targetId !== "string" || typeof reference.identity !== "string") throw Error("\u514B\u9686\u8FD0\u884C\u5B58\u6863\u53EA\u80FD\u6062\u590D\u5230\u539F Runtime \u4E2D\u4ECD\u5B58\u5728\u7684\u514B\u9686");
    const matches = (runtime.targets || []).filter((t) => t.isOriginal === false && !t.isStage && t.id === reference.targetId && s.targets.get(t) === reference.identity);
    if (matches.length !== 1) throw Error("\u5B58\u6863\u514B\u9686\u5DF2\u5220\u9664\u6216\u88AB\u66FF\u6362\uFF0C\u4E0D\u80FD\u7ED1\u5B9A\u540C\u540D\u6216\u590D\u7528 ID \u7684\u65B0\u514B\u9686");
    return matches[0];
  }

  // particles/src/simulation-viewport.js
  function updateRecycleView(sim, renderer) {
    const c = sim.config, projection = renderer?._projection, size = renderer?._nativeSize;
    sim.recycleView = null;
    if (!c.environment.recycle || c.collision.enabled || c.lighting.occlude || !projection || !size) return;
    const [w, h] = size;
    if (!(w > 0 && h > 0)) return;
    let a = projection[0], b = projection[1], d = projection[4], e = projection[5], tx = projection[12], ty = projection[13];
    if (usesScreenCoordinates(sim)) {
      a = 2 / w;
      b = d = 0;
      e = 2 / h;
      tx = ty = 0;
    }
    if (![a, b, d, e, tx, ty].every(Number.isFinite) || Math.abs(a * e - b * d) < 1e-12) return;
    if (c.space === "local") {
      const angle = sim.pose.angle * Math.PI / 180, cs = Math.cos(angle), sn = Math.sin(angle), aa = a * cs - d * sn, bb = b * cs - e * sn;
      tx += a * sim.pose.x + d * sim.pose.y;
      ty += b * sim.pose.x + e * sim.pose.y;
      d = a * sn + d * cs;
      e = b * sn + e * cs;
      a = aa;
      b = bb;
    }
    const view = sim._recycleViewBuffer ||= new Float64Array(12), margin = c.environment.margin;
    view.set([a, b, d, e, tx, ty, 1 + 2 * margin / w, 1 + 2 * margin / h, Math.hypot(a, d), Math.hypot(b, e), Math.hypot(projection[0], projection[4]), Math.hypot(projection[1], projection[5])]);
    sim.recycleSizeFactor = 0.5 * Math.hypot(c.appearance.aspect, 1);
    sim.recycleView = view;
  }
  function outsideRecycleView(sim, index, curveOffset) {
    const v = sim.recycleView, p = sim.pool, c = sim.config;
    if (!v) return false;
    let radius = p.size[index] * sim.lut[curveOffset] * sim.recycleSizeFactor;
    if (c.lighting.glow > 0) radius *= 2.4;
    const lightRadius = c.lighting.glow > 0 || c.lighting.illuminate > 0 ? c.lighting.radius : 0;
    const x = v[0] * p.x[index] + v[2] * p.y[index] + v[4], y = v[1] * p.x[index] + v[3] * p.y[index] + v[5];
    return Math.abs(x) - Math.max(radius * v[8], lightRadius * v[10]) > v[6] || Math.abs(y) - Math.max(radius * v[9], lightRadius * v[11]) > v[7];
  }

  // particles/src/features.js
  var PERM = new Uint8Array(512);
  {
    let s = 1234567;
    const p = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) {
      s = s * 1103515245 + 12345 >>> 0;
      const j = s % (i + 1);
      [p[i], p[j]] = [p[j], p[i]];
    }
    for (let i = 0; i < 512; i++) {
      PERM[i] = p[i & 255];
    }
  }
  var GRAD = new Float32Array(512);
  for (let i = 0; i < 256; i++) {
    const a = PERM[i] / 256 * Math.PI * 2;
    GRAD[i * 2] = Math.cos(a);
    GRAD[i * 2 + 1] = Math.sin(a);
  }
  var fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  var noise2 = (x, y, seed = 0) => {
    x += seed * 17.13;
    y += seed * 31.71;
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const X = xi & 255, Y = yi & 255;
    const dot = (h, dx, dy) => GRAD[h * 2] * dx + GRAD[h * 2 + 1] * dy;
    const aa = PERM[PERM[X] + Y], ab = PERM[PERM[X] + Y + 1], ba = PERM[PERM[X + 1] + Y], bb = PERM[PERM[X + 1] + Y + 1];
    const u = fade(xf), v = fade(yf);
    const x1 = dot(aa, xf, yf) + u * (dot(ba, xf - 1, yf) - dot(aa, xf, yf));
    const x2 = dot(ab, xf, yf - 1) + u * (dot(bb, xf - 1, yf - 1) - dot(ab, xf, yf - 1));
    return x1 + v * (x2 - x1);
  };
  var curl2 = (x, y, t, seed, out) => {
    const e = 0.5;
    const n1 = noise2(x, y + e + t, seed), n2 = noise2(x, y - e + t, seed);
    const n3 = noise2(x + e + t * 0.7, y, seed), n4 = noise2(x - e + t * 0.7, y, seed);
    out[0] = (n1 - n2) / (2 * e);
    out[1] = -(n3 - n4) / (2 * e);
    return out;
  };
  var falloffOf = (f, d) => {
    if (!f.radius) {
      return 1;
    }
    const t = d / f.radius;
    if (t >= 1) {
      return f.falloff === "none" ? 0 : 0;
    }
    return f.falloff === "none" ? 1 : f.falloff === "smooth" ? 1 - t * t * (3 - 2 * t) : 1 - t;
  };
  var prepareForces = (sim, world) => {
    const c = sim.config, list = c.forces;
    if (!list || !list.length) {
      return null;
    }
    const local = c.space === "local", pose2 = sim.pose;
    const a = (pose2.angle || 0) * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a);
    const anchor = (x, y) => local ? [x, y] : [pose2.x + x * cs + y * sn, pose2.y - x * sn + y * cs];
    const fromWorld = (x, y) => {
      if (!local) {
        return [x, y];
      }
      const dx = x - pose2.x, dy = y - pose2.y;
      return [dx * cs - dy * sn, dx * sn + dy * cs];
    };
    const out = [];
    for (const f of list) {
      let center = anchor(f.x, f.y);
      if (f.type === "attract" && f.target !== "point") {
        const at2 = f.target === "mouse" ? world?.mouse?.() : world?.spritePosition?.(f.sprite);
        if (!at2) {
          continue;
        }
        center = fromWorld(at2.x, at2.y);
      }
      out.push({ f, cx: center[0], cy: center[1], flow: f.type === "flow" ? sim.flowFields?.get(f.id) : null });
    }
    return out.length ? out : null;
  };
  var scratch = [0, 0];
  var applyForces = (sim, prepared, i, dt) => {
    const p = sim.pool;
    for (const { f, cx, cy, flow } of prepared) {
      const x = p.x[i], y = p.y[i];
      if (f.type === "curl" || f.type === "turbulence") {
        const t = sim.time * f.speed;
        curl2(x * f.scale, y * f.scale, t, f.seed, scratch);
        const w = f.radius ? falloffOf(f, Math.hypot(x - cx, y - cy)) : 1;
        p.vx[i] += scratch[0] * f.strength * w * dt * (f.type === "turbulence" ? 3 : 1);
        p.vy[i] += scratch[1] * f.strength * w * dt * (f.type === "turbulence" ? 3 : 1);
      } else if (f.type === "vortex") {
        const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) || 1e-6, w = falloffOf(f, d);
        p.vx[i] += (dy / d * f.strength - dx / d * f.pull) * w * dt;
        p.vy[i] += (-dx / d * f.strength - dy / d * f.pull) * w * dt;
      } else if (f.type === "attract") {
        const dx = cx - x, dy = cy - y, d = Math.hypot(dx, dy) || 1e-6, w = falloffOf(f, d);
        p.vx[i] += dx / d * f.strength * w * dt;
        p.vy[i] += dy / d * f.strength * w * dt;
      } else if (f.type === "limit") {
        const v = Math.hypot(p.vx[i], p.vy[i]);
        if (v > f.strength && v > 0) {
          const k = f.strength / v;
          p.vx[i] *= k;
          p.vy[i] *= k;
        }
      } else if (f.type === "drag") {
        const k = Math.exp(-Math.abs(f.strength) / 100 * dt * (f.radius ? falloffOf(f, Math.hypot(x - cx, y - cy)) : 1));
        p.vx[i] *= k;
        p.vy[i] *= k;
      } else if (f.type === "flow" && flow) {
        const u = (x - cx) / f.width + 0.5, v = 0.5 - (y - cy) / f.height;
        if (u >= 0 && u < 1 && v >= 0 && v < 1) {
          const px = Math.floor(u * flow.width), py = Math.floor(v * flow.height), k = (py * flow.width + px) * 4;
          if (flow.data[k + 3] > 8) {
            p.vx[i] += (flow.data[k] / 255 - 0.5) * 2 * f.strength * dt;
            p.vy[i] += (0.5 - flow.data[k + 1] / 255) * 2 * f.strength * dt;
          }
        }
      }
    }
  };
  var LUT = 256;
  var bake = (keys) => {
    const out = new Float32Array(LUT);
    for (let i = 0; i < LUT; i++) {
      out[i] = sampleCurve(keys, i / (LUT - 1));
    }
    return out;
  };
  var bakeColor = (stops) => {
    const out = new Float32Array(LUT * 3), colors = stops.map(([t, c]) => [t, rgb(c)]);
    for (let i = 0; i < LUT; i++) {
      const t = i / (LUT - 1);
      let a = colors[0], b = a;
      for (let k = 1; k < colors.length; k++) {
        b = colors[k];
        if (t <= b[0]) {
          break;
        }
        a = b;
      }
      const m = clamp((t - a[0]) / Math.max(b[0] - a[0], 1e-9), 0, 1);
      for (let ch = 0; ch < 3; ch++) {
        out[i * 3 + ch] = a[1][ch] + (b[1][ch] - a[1][ch]) * m;
      }
    }
    return out;
  };
  var attributeIndex = (config, id) => (config.attributes || []).findIndex((a) => a.id === id);
  var compileSetters = (config, compileExpression2) => {
    const out = { init: [], update: [] };
    for (const s of config.setters || []) {
      const src = s.source;
      const target = s.target.startsWith("attr:") ? { attr: attributeIndex(config, s.target.slice(5)) } : { name: s.target };
      if (target.attr === -1) {
        continue;
      }
      let overAttr = -1;
      if (src.over.startsWith("attr:")) {
        overAttr = attributeIndex(config, src.over.slice(5));
      }
      const item = {
        stage: s.stage,
        op: s.op,
        target,
        mode: src.mode,
        value: src.value,
        min: src.min,
        max: src.max,
        over: src.over,
        overAttr,
        span: src.span,
        lut: src.mode === "curve" || src.mode === "curve2" ? bake(src.keys) : null,
        lut2: src.mode === "curve2" ? bake(src.keys2) : null,
        colour: src.mode === "gradient" ? bakeColor(src.stops) : null,
        fn: src.mode === "expr" && compileExpression2 ? compileExpression2(src.expr, config, s.stage) : null
      };
      (s.stage === "init" ? out.init : out.update).push(item);
    }
    return out.init.length || out.update.length ? out : null;
  };
  var ownRandom = (p, i) => p.random[i] / (Math.PI * 2);
  var axisOf = (sim, s, i) => {
    const p = sim.pool;
    switch (s.over) {
      case "progress":
        return p.age[i] / p.life[i];
      case "age":
        return p.age[i] / s.span;
      case "speed":
        return Math.hypot(p.vx[i], p.vy[i]) / s.span;
      case "time":
        return sim.time % s.span / s.span;
      case "random":
        return ownRandom(p, i);
      default:
        return s.overAttr >= 0 ? p[`a${s.overAttr}`][i] / s.span : 0;
    }
  };
  var sampleLut = (lut, x) => lut[Math.min(LUT - 1, Math.max(0, Math.round(clamp(x, 0, 1) * (LUT - 1))))];
  var setterValue = (sim, s, i, birth, rgbOut) => {
    const p = sim.pool;
    switch (s.mode) {
      case "const":
        return s.value;
      case "random":
        return s.min + (s.max - s.min) * (birth ? sim.random() : ownRandom(p, i));
      case "curve":
        return sampleLut(s.lut, axisOf(sim, s, i));
      case "curve2": {
        const x = axisOf(sim, s, i), r = ownRandom(p, i);
        return sampleLut(s.lut, x) * (1 - r) + sampleLut(s.lut2, x) * r;
      }
      case "gradient": {
        const x = s.over === "random" && birth ? sim.random() : axisOf(sim, s, i);
        const k = Math.min(LUT - 1, Math.max(0, Math.round(clamp(x, 0, 1) * (LUT - 1)))) * 3;
        rgbOut[0] = s.colour[k];
        rgbOut[1] = s.colour[k + 1];
        rgbOut[2] = s.colour[k + 2];
        return NaN;
      }
      case "expr":
        return s.fn ? s.fn(sim, i) : 0;
      default:
        return 0;
    }
  };
  var combine = (op, old, v) => op === "add" ? old + v : op === "mul" ? old * v : v;
  var rgbTmp = [1, 1, 1];
  var applyInitSetters = (sim, list, i) => {
    const p = sim.pool;
    for (const s of list) {
      const v = setterValue(sim, s, i, true, rgbTmp);
      if (s.target.attr !== void 0) {
        const col = p[`a${s.target.attr}`];
        col[i] = combine(s.op, col[i], v);
        continue;
      }
      switch (s.target.name) {
        case "size":
          p.size[i] = Math.max(0, combine(s.op, p.size[i], v));
          break;
        case "life":
          p.life[i] = Math.max(0.01, combine(s.op, p.life[i], v));
          break;
        case "opacity":
          p.opacity[i] = clamp(combine(s.op, p.opacity[i], v), 0, 1);
          break;
        case "rotation":
          p.angle[i] = combine(s.op, p.angle[i] * 180 / Math.PI, v) * Math.PI / 180;
          break;
        case "spin":
          p.spin[i] = combine(s.op, p.spin[i] * 180 / Math.PI, v) * Math.PI / 180;
          break;
        case "vx":
          p.vx[i] = combine(s.op, p.vx[i], v);
          break;
        case "vy":
          p.vy[i] = combine(s.op, p.vy[i], v);
          break;
        case "speed": {
          const sp = Math.hypot(p.vx[i], p.vy[i]), next = combine(s.op, sp, v);
          if (sp > 1e-9) {
            p.vx[i] *= next / sp;
            p.vy[i] *= next / sp;
          } else {
            p.vy[i] = next;
          }
          break;
        }
        case "color":
          if (Number.isNaN(v)) {
            p.red[i] = s.op === "mul" ? p.red[i] * rgbTmp[0] : rgbTmp[0];
            p.green[i] = s.op === "mul" ? p.green[i] * rgbTmp[1] : rgbTmp[1];
            p.blue[i] = s.op === "mul" ? p.blue[i] * rgbTmp[2] : rgbTmp[2];
          }
          break;
      }
    }
  };
  var applyUpdateSetters = (sim, list, i, dt) => {
    const p = sim.pool;
    let size = 1, alpha = 1, r = 1, g2 = 1, b = 1;
    for (const s of list) {
      const v = setterValue(sim, s, i, false, rgbTmp);
      if (s.target.attr !== void 0) {
        const col = p[`a${s.target.attr}`];
        col[i] = s.op === "add" ? col[i] + v * dt : combine(s.op, col[i], v);
        continue;
      }
      switch (s.target.name) {
        case "size":
          size = combine(s.op, size, v);
          break;
        case "opacity":
          alpha = combine(s.op, alpha, v);
          break;
        case "color":
          if (Number.isNaN(v)) {
            if (s.op === "mul") {
              r *= rgbTmp[0];
              g2 *= rgbTmp[1];
              b *= rgbTmp[2];
            } else {
              r = rgbTmp[0];
              g2 = rgbTmp[1];
              b = rgbTmp[2];
            }
          }
          break;
        case "rotation":
          p.angle[i] = s.op === "add" ? p.angle[i] + v * dt * Math.PI / 180 : combine(s.op, p.angle[i] * 180 / Math.PI, v) * Math.PI / 180;
          break;
        case "spin":
          p.spin[i] = combine(s.op === "add" ? "set" : s.op, p.spin[i] * 180 / Math.PI, s.op === "add" ? p.spin[i] * 180 / Math.PI + v * dt : v) * Math.PI / 180;
          break;
        case "vx":
          p.vx[i] = s.op === "add" ? p.vx[i] + v * dt : combine(s.op, p.vx[i], v);
          break;
        case "vy":
          p.vy[i] = s.op === "add" ? p.vy[i] + v * dt : combine(s.op, p.vy[i], v);
          break;
        case "speed": {
          const sp = Math.hypot(p.vx[i], p.vy[i]);
          const next = s.op === "add" ? sp + v * dt : s.op === "mul" ? sp * Math.pow(Math.max(v, 0), dt) : v;
          if (sp > 1e-9) {
            p.vx[i] *= next / sp;
            p.vy[i] *= next / sp;
          }
          break;
        }
        case "life":
          break;
      }
    }
    p.sizeMul[i] = Math.max(0, size);
    p.alphaMul[i] = clamp(alpha, 0, 1);
    p.tintR[i] = r;
    p.tintG[i] = g2;
    p.tintB[i] = b;
  };
  var samplePath = (points, closed, u, out) => {
    const n = points.length;
    if (n === 0) {
      out.x = out.y = out.angle = 0;
      return out;
    }
    if (n === 1) {
      out.x = points[0][0];
      out.y = points[0][1];
      out.angle = 0;
      return out;
    }
    const segs = closed ? n : n - 1;
    let total = 0;
    for (let k = 0; k < segs; k++) {
      const a = points[k], b = points[(k + 1) % n];
      total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    let want = u * total;
    for (let k = 0; k < segs; k++) {
      const a = points[k], b = points[(k + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (want <= len || k === segs - 1) {
        const t = len ? Math.min(1, want / len) : 0;
        out.x = a[0] + (b[0] - a[0]) * t;
        out.y = a[1] + (b[1] - a[1]) * t;
        out.angle = Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI;
        return out;
      }
      want -= len;
    }
    return out;
  };
  var buildImageSamples = (image, { mode = "fill", size = 100, threshold = 24 } = {}) => {
    const { width: w, height: h, data: data2 } = image;
    if (!w || !h) {
      return null;
    }
    const alpha = (x, y) => x < 0 || y < 0 || x >= w || y >= h ? 0 : data2[(y * w + x) * 4 + 3];
    const pts = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (alpha(x, y) <= threshold) {
          continue;
        }
        if (mode === "edge" && alpha(x - 1, y) > threshold && alpha(x + 1, y) > threshold && alpha(x, y - 1) > threshold && alpha(x, y + 1) > threshold) {
          continue;
        }
        pts.push(x, y);
      }
    }
    const count = pts.length / 2;
    if (!count) {
      return null;
    }
    const keep = Math.min(4096, count), stride = count / keep, scale = size / Math.max(w, h);
    const xs = new Float32Array(keep), ys = new Float32Array(keep), angles = new Float32Array(keep), colors = new Float32Array(keep * 3);
    for (let k = 0; k < keep; k++) {
      const j = Math.floor(k * stride), px = pts[j * 2], py = pts[j * 2 + 1];
      xs[k] = (px + 0.5 - w / 2) * scale;
      ys[k] = (h / 2 - py - 0.5) * scale;
      const gx = alpha(px + 1, py) - alpha(px - 1, py), gy = alpha(px, py - 1) - alpha(px, py + 1);
      angles[k] = gx || gy ? Math.atan2(-gx, -gy) * 180 / Math.PI : 0;
      const o = (py * w + px) * 4;
      colors[k * 3] = data2[o] / 255;
      colors[k * 3 + 1] = data2[o + 1] / 255;
      colors[k * 3 + 2] = data2[o + 2] / 255;
    }
    return { xs, ys, angles, colors, count: keep };
  };
  var EVENT_RECORDS_PER_STEP = 512;
  var EVENT_DEPTH = 3;
  var worldTmp = [0, 0];
  var recordEvent = (sim, ev, i) => {
    const p = sim.pool;
    if (p.depth[i] >= EVENT_DEPTH || ev.probability < 1 && sim.random() >= ev.probability) {
      return;
    }
    if (sim.eventOut.length >= EVENT_RECORDS_PER_STEP) {
      sim.eventsDropped++;
      return;
    }
    sim.worldPosition(i, worldTmp);
    let vx = p.vx[i], vy = p.vy[i];
    if (sim.config.space === "local" && sim.pose.angle) {
      const a = sim.pose.angle * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a);
      [vx, vy] = [vx * cs + vy * sn, -vx * sn + vy * cs];
    }
    const o = Math.min(255, Math.floor(p.age[i] / p.life[i] * 255)) * 8;
    const attrs = ev.inheritAttributes && sim.config.attributes?.length ? sim.config.attributes.map((a, k) => [a.id, p[`a${k}`][i]]) : null;
    sim.eventOut.push({
      ev,
      x: worldTmp[0],
      y: worldTmp[1],
      vx,
      vy,
      r: sim.lut[o + 4] * p.red[i] * p.tintR[i],
      g: sim.lut[o + 5] * p.green[i] * p.tintG[i],
      b: sim.lut[o + 6] * p.blue[i] * p.tintB[i],
      size: p.size[i] * sim.lut[o] * p.sizeMul[i],
      depth: p.depth[i] + 1,
      attrs,
      // 碰撞事件：碰到的那个角色的 id（碰到的不是角色是空串）
      other: sim.hitOther || ""
    });
  };

  // particles/src/expressions.js
  var FUNCS = {
    sin: [1, "Math.sin"],
    cos: [1, "Math.cos"],
    tan: [1, "Math.tan"],
    asin: [1, "Math.asin"],
    acos: [1, "Math.acos"],
    atan: [1, "Math.atan"],
    atan2: [2, "Math.atan2"],
    abs: [1, "Math.abs"],
    sqrt: [1, "Math.sqrt"],
    pow: [2, "Math.pow"],
    exp: [1, "Math.exp"],
    log: [1, "Math.log"],
    floor: [1, "Math.floor"],
    ceil: [1, "Math.ceil"],
    round: [1, "Math.round"],
    sign: [1, "Math.sign"],
    min: [-2, "Math.min"],
    max: [-2, "Math.max"],
    clamp: [3, "H.clamp"],
    lerp: [3, "H.lerp"],
    smoothstep: [3, "H.smoothstep"],
    step: [2, "H.step"],
    fract: [1, "H.fract"],
    mod: [2, "H.mod"],
    rand: [2, null],
    noise: [2, "H.noise"]
  };
  var HELPERS = {
    clamp: (v, a, b) => Math.max(a, Math.min(b, v)),
    lerp: (a, b, t) => a + (b - a) * t,
    smoothstep: (a, b, x) => {
      const t = Math.max(0, Math.min(1, (x - a) / (b - a || 1e-9)));
      return t * t * (3 - 2 * t);
    },
    step: (edge, x) => x < edge ? 0 : 1,
    fract: (x) => x - Math.floor(x),
    mod: (a, b) => a - b * Math.floor(a / (b || 1e-9)),
    noise: (x, y) => noise2(x, y) * 1.4,
    // 每帧的 rand：每颗粒子、每个调用处固定（按粒子自己的随机数和调用序号散列）
    stable: (seed, k, a, b) => {
      let h = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453;
      h -= Math.floor(h);
      return a + (b - a) * h;
    }
  };
  var PARTICLE = {
    age: "P.age[i]",
    life: "P.life[i]",
    progress: "(P.age[i]/P.life[i])",
    x: "P.x[i]",
    y: "P.y[i]",
    vx: "P.vx[i]",
    vy: "P.vy[i]",
    speed: "Math.hypot(P.vx[i],P.vy[i])",
    size: "P.size[i]",
    rotation: "(P.angle[i]*57.29577951308232)",
    spin: "(P.spin[i]*57.29577951308232)",
    opacity: "P.opacity[i]",
    random: "(P.random[i]/6.283185307179586)"
  };
  var IDENT = /[A-Za-z_一-鿿][A-Za-z0-9_一-鿿]*/y;
  var NUMBER = /(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iy;
  var OPS = ["**", "<=", ">=", "==", "!=", "&&", "||", "+", "-", "*", "/", "%", "^", "<", ">", "!", "?", ":", "(", ")", ",", "."];
  var tokenize = (src) => {
    const out = [];
    let at2 = 0;
    while (at2 < src.length) {
      const c = src[at2];
      if (/\s/.test(c)) {
        at2++;
        continue;
      }
      NUMBER.lastIndex = at2;
      let m = NUMBER.exec(src);
      if (m && /[\d.]/.test(c)) {
        out.push({ type: "num", value: Number(m[0]), at: at2 });
        at2 += m[0].length;
        continue;
      }
      IDENT.lastIndex = at2;
      m = IDENT.exec(src);
      if (m) {
        out.push({ type: "id", value: m[0], at: at2 });
        at2 += m[0].length;
        continue;
      }
      const op = OPS.find((o) => src.startsWith(o, at2));
      if (!op) {
        throw { error: `\u770B\u4E0D\u61C2\u300C${c}\u300D`, at: at2 };
      }
      out.push({ type: "op", value: op === "**" ? "^" : op, at: at2 });
      at2 += op.length;
    }
    out.push({ type: "end", at: src.length });
    return out;
  };
  var PRECEDENCE = [["||"], ["&&"], ["==", "!="], ["<", ">", "<=", ">="], ["+", "-"], ["*", "/", "%"]];
  var parse4 = (src, ctx) => {
    const toks = tokenize(src);
    let k = 0, randSites = 0;
    const peek = () => toks[k];
    const take = () => toks[k++];
    const expect = (v) => {
      const t = take();
      if (t.type !== "op" || t.value !== v) {
        throw { error: t.type === "end" ? `\u5C11\u4E86\u300C${v}\u300D` : `\u8FD9\u91CC\u5E94\u8BE5\u662F\u300C${v}\u300D`, at: t.at };
      }
    };
    const ternary = () => {
      const cond = binary2(0);
      if (peek().type === "op" && peek().value === "?") {
        take();
        const a = ternary();
        expect(":");
        const b = ternary();
        return `((${cond})?(${a}):(${b}))`;
      }
      return cond;
    };
    const binary2 = (level) => {
      if (level >= PRECEDENCE.length) {
        return power();
      }
      let left = binary2(level + 1);
      while (peek().type === "op" && PRECEDENCE[level].includes(peek().value)) {
        const op = take().value;
        const right = binary2(level + 1);
        left = op === "==" ? `(+((${left})===(${right})))` : op === "!=" ? `(+((${left})!==(${right})))` : ["<", ">", "<=", ">="].includes(op) ? `(+((${left})${op}(${right})))` : op === "&&" ? `(+(!!(${left})&&!!(${right})))` : op === "||" ? `(+(!!(${left})||!!(${right})))` : `(${left}${op}${right})`;
      }
      return left;
    };
    const power = () => {
      const base = unary();
      if (peek().type === "op" && peek().value === "^") {
        take();
        return `Math.pow(${base},${power()})`;
      }
      return base;
    };
    const unary = () => {
      const t = peek();
      if (t.type === "op" && (t.value === "-" || t.value === "+" || t.value === "!")) {
        take();
        const v = unary();
        return t.value === "!" ? `(+!(${v}))` : `(${t.value}${v})`;
      }
      return primary();
    };
    const primary = () => {
      const t = take();
      if (t.type === "num") {
        return String(t.value);
      }
      if (t.type === "op" && t.value === "(") {
        const v = ternary();
        expect(")");
        return `(${v})`;
      }
      if (t.type !== "id") {
        throw { error: t.type === "end" ? "\u5F0F\u5B50\u6CA1\u5199\u5B8C" : `\u8FD9\u91CC\u4E0D\u80FD\u662F\u300C${t.value}\u300D`, at: t.at };
      }
      const name = t.value;
      if (peek().type === "op" && peek().value === "(") {
        const f = FUNCS[name];
        if (!f) {
          throw { error: `\u6CA1\u6709\u300C${name}\u300D\u8FD9\u4E2A\u51FD\u6570`, at: t.at };
        }
        take();
        const args = [];
        if (!(peek().type === "op" && peek().value === ")")) {
          args.push(ternary());
          while (peek().type === "op" && peek().value === ",") {
            take();
            args.push(ternary());
          }
        }
        expect(")");
        if (f[0] > 0 && args.length !== f[0] && !(name === "rand" && args.length <= 2)) {
          throw { error: `${name} \u8981 ${f[0]} \u4E2A\u6570`, at: t.at };
        }
        if (f[0] < 0 && args.length < -f[0]) {
          throw { error: `${name} \u81F3\u5C11\u8981 ${-f[0]} \u4E2A\u6570`, at: t.at };
        }
        if (name === "rand") {
          const [a = "0", b = "1"] = args.length === 1 ? ["0", args[0]] : args;
          if (ctx.particle && !ctx.birth) {
            return `H.stable(P.random[i],${randSites++},${a},${b})`;
          }
          return `(${a}+((${b})-(${a}))*S.random())`;
        }
        return `${f[1]}(${args.join(",")})`;
      }
      if (name === "p") {
        if (!(peek().type === "op" && peek().value === ".")) {
          throw { error: "\u300Cp\u300D\u540E\u9762\u8981\u5199 . \u548C\u5C5E\u6027\u540D\uFF0C\u6BD4\u5982 p.age", at: t.at };
        }
        take();
        const f = take();
        if (f.type !== "id") {
          throw { error: "p. \u540E\u9762\u8981\u5199\u5C5E\u6027\u540D", at: f.at };
        }
        if (!ctx.particle) {
          throw { error: "\u8FD9\u91CC\u662F\u6574\u4E2A\u53D1\u5C04\u5668\u7684\u6570\uFF0C\u6CA1\u6709\u300C\u8FD9\u4E00\u9897\u7C92\u5B50\u300D\uFF0Cp \u7528\u4E0D\u4E86", at: t.at };
        }
        if (PARTICLE[f.value]) {
          return PARTICLE[f.value];
        }
        const attr = (ctx.attributes || []).findIndex((a) => a.id === f.value || a.name === f.value);
        if (attr >= 0) {
          return `P.a${attr}[i]`;
        }
        throw { error: `\u7C92\u5B50\u6CA1\u6709\u300C${f.value}\u300D`, at: f.at };
      }
      if (name === "time") {
        return "S.time";
      }
      if (name === "t") {
        return "(S.config.duration>0?S.elapsed/S.config.duration:0)";
      }
      if (name === "dt") {
        return "(S.lastDt||0)";
      }
      if (name === "pi") {
        return "Math.PI";
      }
      if (name === "e") {
        return "Math.E";
      }
      const param = (ctx.params || []).find((p) => p.id === name || p.name === name);
      if (param) {
        if (param.type === "color") {
          throw { error: `\u300C${name}\u300D\u662F\u989C\u8272\u53C2\u6570\uFF0C\u5F0F\u5B50\u91CC\u53EA\u80FD\u7528\u6570`, at: t.at };
        }
        return `(+(S.config.paramValues?.[${JSON.stringify(param.id)}]??${JSON.stringify(param.type === "bool" ? param.default ? 1 : 0 : param.default)}))`;
      }
      throw { error: `\u4E0D\u8BA4\u8BC6\u300C${name}\u300D`, at: t.at };
    };
    const code = ternary();
    if (peek().type !== "end") {
      throw { error: `\u591A\u4E86\u300C${peek().value}\u300D`, at: peek().at };
    }
    return code;
  };
  var cache = /* @__PURE__ */ new Map();
  var compileExpression = (src, ctx = {}) => {
    const text = String(src ?? "").slice(0, 2e3);
    const key = JSON.stringify([text, Boolean(ctx.particle), Boolean(ctx.birth), (ctx.attributes || []).map((a) => a.id), (ctx.params || []).map((p) => [p.id, p.type])]);
    if (cache.has(key)) {
      return cache.get(key);
    }
    let result;
    try {
      if (!text.trim()) {
        throw { error: "\u5F0F\u5B50\u662F\u7A7A\u7684", at: 0 };
      }
      const code = parse4(text, ctx);
      const inner = new Function("S", "P", "i", "H", `return (${code});`);
      const fn = (sim, i) => {
        const v = inner(sim, sim.pool, i, HELPERS);
        return Number.isFinite(v) ? v : 0;
      };
      result = { fn };
    } catch (err) {
      result = err && typeof err === "object" && "error" in err ? { error: err.error, at: err.at } : { error: String(err?.message || err), at: 0 };
    }
    if (cache.size > 2e3) {
      cache.clear();
    }
    cache.set(key, result);
    return result;
  };
  var checkExpression = (src, ctx = {}) => {
    const r = compileExpression(src, ctx);
    return r.error ? { ok: false, error: r.error, at: r.at } : { ok: true };
  };

  // particles/src/simulation.js
  var settersExpression = function(src, config, stage) {
    const r = compileExpression(src, { particle: true, birth: stage === "init", attributes: config.attributes, params: config.paramDefs });
    if (r.error) {
      (this.exprErrors || (this.exprErrors = [])).push({ expr: src, error: r.error });
      return () => 0;
    }
    return r.fn;
  };
  var FIELDS = ["x", "y", "vx", "vy", "age", "life", "size", "angle", "spin", "random", "frame", "outsideAge", "rotationOffset"];
  var VISUAL_FIELDS = ["opacity", "red", "green", "blue"];
  var MUL_FIELDS = ["sizeMul", "alphaMul", "tintR", "tintG", "tintB"];
  var ATTR_FIELDS = Array.from({ length: 16 }, (_, k) => `a${k}`);
  var EXTRA_FIELDS = [...MUL_FIELDS, "evClock", ...ATTR_FIELDS];
  var PARTICLE_SNAPSHOT_FIELDS = [...FIELDS, ...VISUAL_FIELDS, ...EXTRA_FIELDS, "depth", "birth", "pierce", "lightGroup", "physicalVelocity", "rotationPolicy", "transitionDecision"];
  var INITIAL_CAPACITY = 64;
  var POOL_ARRAYS = [...FIELDS, ...VISUAL_FIELDS, ...EXTRA_FIELDS, "depth", "generation", "birth", "pierce", "lastHit", "lightGroup", "physicalVelocity", "rotationPolicy", "transitionDecision", "transferStep", "transferFrame", "alive", "slot", "free", "nextAlive", "previousAlive"];
  var POOL_FILL = { lightGroup: 255, lastHit: -1, transferStep: -1, transferFrame: -1, slot: -1, nextAlive: -1, previousAlive: -1, opacity: 1, red: 1, green: 1, blue: 1, sizeMul: 1, alphaMul: 1, tintR: 1, tintG: 1, tintB: 1 };
  var ParticlePool = class {
    /*
     * maximum 是这个发射器最多能有几颗；数组的实际长度（capacity，也就是 x.length）按需增长。
     * 以前一建就按上限开满：默认上限 1000，一个发射器一套数组约 100KB，克隆体上每只一个，
     * 几百只就是几十 MB —— 而绝大多数发射器同时活着的粒子远少于上限。
     */
    constructor(maximum) {
      this.maximum = maximum;
      const capacity = Math.min(maximum, INITIAL_CAPACITY);
      this.generation = new Uint32Array(capacity);
      this.birth = new Float64Array(capacity);
      this.pierce = new Int16Array(capacity);
      this.physicalVelocity = new Uint8Array(capacity);
      this.rotationPolicy = new Uint8Array(capacity);
      this.transitionDecision = new Uint8Array(capacity);
      this.lightGroup = new Uint8Array(capacity);
      this.lastHit = new Int32Array(capacity);
      this.transferStep = new Float64Array(capacity);
      this.transferFrame = new Float64Array(capacity);
      this.alive = new Uint32Array(capacity);
      this.slot = new Int32Array(capacity);
      this.free = new Uint32Array(capacity);
      this.nextAlive = new Int32Array(capacity);
      this.previousAlive = new Int32Array(capacity);
      for (const key of [...FIELDS, ...VISUAL_FIELDS, ...EXTRA_FIELDS]) this[key] = new Float32Array(capacity);
      this.depth = new Uint8Array(capacity);
      for (const [key, value] of Object.entries(POOL_FILL)) this[key].fill(value);
      this.count = 0;
      this.freeCount = capacity;
      this.serial = 0;
      this.firstAlive = this.lastAlive = -1;
      for (let i = 0; i < capacity; i++) this.free[i] = capacity - 1 - i;
    }
    get available() {
      return Math.max(0, this.maximum - this.count);
    }
    /** 数组长度扩到 capacity，新格子按 POOL_FILL 填好、放进空闲表。 */
    grow(capacity) {
      const oldLength = this.x.length;
      if (capacity <= oldLength) return;
      for (const key of POOL_ARRAYS) {
        const old = this[key], next = new old.constructor(capacity);
        if (Object.hasOwn(POOL_FILL, key)) next.fill(POOL_FILL[key], oldLength);
        next.set(old);
        this[key] = next;
      }
      for (let i = capacity - 1; i >= oldLength; i--) this.free[this.freeCount++] = i;
      this.onGrow?.(capacity);
    }
    allocate() {
      if (this.count >= this.maximum) return -1;
      if (!this.freeCount) this.grow(Math.min(this.maximum, Math.max(INITIAL_CAPACITY, this.x.length * 2)));
      const i = this.free[--this.freeCount];
      this.slot[i] = this.count;
      this.alive[this.count++] = i;
      this.generation[i]++;
      this.birth[i] = ++this.serial;
      this.lightGroup[i] = 255;
      this.previousAlive[i] = this.lastAlive;
      this.nextAlive[i] = -1;
      if (this.lastAlive < 0) this.firstAlive = i;
      else this.nextAlive[this.lastAlive] = i;
      this.lastAlive = i;
      return i;
    }
    copyBirthOrder(output) {
      let n = 0;
      for (let i = this.firstAlive; i >= 0; i = this.nextAlive[i]) output[n++] = i;
      return output.subarray(0, n);
    }
    /** 改上限：多出来的粒子删掉；数组不预先扩，用到再长。 */
    resize(maximum) {
      while (this.count > maximum) this.removeAt(this.count - 1);
      this.maximum = maximum;
    }
    removeAt(position2) {
      const i = this.alive[position2], previous = this.previousAlive[i], next = this.nextAlive[i];
      this.onRemove?.(i, this.generation[i]);
      if (previous < 0) this.firstAlive = next;
      else this.nextAlive[previous] = next;
      if (next < 0) this.lastAlive = previous;
      else this.previousAlive[next] = previous;
      this.previousAlive[i] = this.nextAlive[i] = -1;
      const last = this.alive[--this.count];
      this.alive[position2] = last;
      this.slot[last] = position2;
      this.slot[i] = -1;
      this.free[this.freeCount++] = i;
    }
    clear() {
      while (this.count) this.removeAt(this.count - 1);
    }
    handle(i) {
      return `${i}:${this.generation[i]}`;
    }
    has(handle) {
      const [i, g2] = String(handle).split(":").map(Number);
      return Number.isInteger(i) && i >= 0 && i < this.x.length && this.generation[i] === g2 && this.slot[i] >= 0;
    }
  };
  var buildLut = (config) => {
    const data2 = new Float32Array(256 * 8), colors = config.curves.color.map(([t, c]) => [t, rgb(c)]);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let a = colors[0], b = a;
      for (let k = 1; k < colors.length; k++) {
        b = colors[k];
        if (t <= b[0]) break;
        a = b;
      }
      const mix = clamp((t - a[0]) / Math.max(b[0] - a[0], 1e-9), 0, 1), o = i * 8;
      data2[o] = sampleCurve(config.curves.size, t);
      data2[o + 1] = sampleCurve(config.curves.alpha, t);
      data2[o + 2] = sampleCurve(config.curves.speed, t);
      data2[o + 3] = sampleCurve(config.curves.rotation, t) * Math.PI / 180;
      for (let channel = 0; channel < 3; channel++) data2[o + 4 + channel] = a[1][channel] + (b[1][channel] - a[1][channel]) * mix;
    }
    return data2;
  };
  var readPath = (c, path) => {
    const dot = path.indexOf(".");
    return dot < 0 ? c[path] : c[path.slice(0, dot)]?.[path.slice(dot + 1)];
  };
  var EmitterSimulation = class {
    constructor(config) {
      this.config = config;
      this.pool = new ParticlePool(config.maximum);
      this.lut = buildLut(config);
      this.events = new EventQueue();
      this.rng = config.seed;
      this.emitting = config.enabled;
      this.paused = false;
      this.elapsed = 0;
      this.fraction = 0;
      this.revision = 0;
      this.dropped = 0;
      this.recycled = 0;
      this.transferredThisStep = 0;
      this.stepSerial = 0;
      this.resolveTransition = null;
      this.pose = { x: config.x, y: config.y, angle: config.angle };
      this.previousPose = null;
      this.trailPoints = [];
      this.trailDistance = 0;
      this.time = 0;
      this.lastOrigin = null;
      this.contacts = /* @__PURE__ */ new Map();
      this.hitIgnore = /* @__PURE__ */ new Set();
      this.motionResult = new Float64Array(2);
      this.previousCollisionMatrix = null;
      this.collisionLimited = 0;
      this.eventOut = [];
      this.eventsDropped = 0;
      this.spawnDepth = 0;
      this.burstState = [];
      this.distancePose = null;
      this.distanceLeft = 0;
      this.prepareFeatures();
    }
    /** 二期的几样：设置属性编成查表、事件按种类分好、定时爆发的计时清零。 */
    prepareFeatures() {
      const c = this.config;
      this.exprErrors = null;
      this.compiled = compileSetters(c, (src, config, stage) => settersExpression.call(this, src, config, stage));
      this.modExprs = /* @__PURE__ */ new Map();
      for (const it of c.modulate || []) if (it.mode === "expr") {
        const r = compileExpression(it.expr, { particle: false, attributes: c.attributes, params: c.paramDefs });
        if (r.error) (this.exprErrors || (this.exprErrors = [])).push({ expr: it.expr, error: r.error });
        else this.modExprs.set(it.path, r.fn);
      }
      const by = { birth: [], death: [], collision: [], interval: [], distance: [] };
      for (const ev of c.events || []) if (ev.target && ev.count > 0 || ev.broadcast) by[ev.on].push(ev);
      this.eventsBy = Object.values(by).some((list) => list.length) ? by : null;
      this.burstState = (c.bursts || []).map((b) => ({ next: b.time, done: 0 }));
    }
    /** 这一步随时间变化的字段的当前值（没有就是 null）。 */
    prepareModulate() {
      const c = this.config, list = c.modulate;
      if (!list || !list.length) {
        this.mod = null;
        return;
      }
      const map = this.mod || (this.mod = /* @__PURE__ */ new Map());
      map.clear();
      for (const it of list) {
        if (it.mode === "expr") {
          const fn = this.modExprs?.get(it.path);
          if (fn) {
            const v = fn(this, -1), base2 = readPath(c, it.path);
            map.set(it.path, Array.isArray(base2) ? [v, v] : v);
          }
          continue;
        }
        const t = c.duration > 0 ? this.elapsed / c.duration : it.repeat ? this.time % it.cycle / it.cycle : this.time / it.cycle;
        const s = sampleCurve(it.keys, clamp(t, 0, 1)), base = readPath(c, it.path);
        if (Array.isArray(base)) map.set(it.path, it.mode === "set" ? [s, s] : [base[0] * s, base[1] * s]);
        else if (typeof base === "number") map.set(it.path, it.mode === "mul" ? base * s : s);
      }
    }
    random() {
      let x = this.rng;
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      this.rng = x >>> 0;
      return this.rng / 4294967296;
    }
    randomRange(a) {
      return a[0] + (a[1] - a[0]) * this.random();
    }
    configure(config) {
      if (config.maximum !== this.pool.maximum) this.pool.resize(config.maximum);
      if (JSON.stringify(config.environment) !== JSON.stringify(this.config.environment) || config.space !== this.config.space || config.collision.enabled !== this.config.collision.enabled) this.pool.outsideAge.fill(0);
      if (config.space !== this.config.space || config.trail.mode !== this.config.trail.mode) {
        this.trailPoints = [];
        this.previousPose = null;
        this.trailDistance = 0;
      } else if (config.binding?.targetId !== this.config.binding?.targetId || config.binding?.targetName !== this.config.binding?.targetName) this.breakTrail();
      this.config = config;
      this.lut = buildLut(config);
      this.prepareFeatures();
      this.revision++;
    }
    breakTrail() {
      this.previousPose = null;
      this.trailDistance = 0;
      if (this.trailPoints.length && !this.trailPoints.at(-1).break) this.trailPoints.push({ break: true, time: this.time });
      this.revision++;
    }
    reset() {
      this.pool.clear();
      this.script?.reset();
      this.rng = this.config.seed;
      this.elapsed = this.fraction = this.time = 0;
      this.burstState = (this.config.bursts || []).map((b) => ({ next: b.time, done: 0 }));
      this.distancePose = null;
      this.distanceLeft = 0;
      this.eventOut.length = 0;
      this.emitting = this.config.enabled;
      this.paused = false;
      this.events.clear();
      this.trailPoints = [];
      this.previousPose = null;
      this.trailDistance = 0;
      this.contacts.clear();
      this.previousCollisionMatrix = null;
      this.revision++;
    }
    clear() {
      this.pool.clear();
      this.script?.reset();
      this.trailPoints = [];
      this.previousPose = null;
      this.events.clear();
      this.contacts.clear();
      this.previousCollisionMatrix = null;
      this.revision++;
    }
    removeParticle(position2, reason) {
      const i = this.pool.alive[position2];
      this.script?.run("onDeath", i, 0, null, reason);
      if (this.eventsBy && (reason === "lifetime" || reason === "collision")) for (const ev of this.eventsBy.death) recordEvent(this, ev, i);
      this.contacts.delete(i);
      this.pool.removeAt(position2);
      this.revision++;
    }
    finishBirth(index, initialize) {
      if (this.script) this.script.prepareBirth(index, initialize);
      else initialize?.();
      if (this.acceptBirth && !this.acceptBirth(this.pool.x[index], this.pool.y[index])) {
        this.pool.removeAt(this.pool.count - 1);
        return false;
      }
      this.script?.run("onSpawn", index);
      if (this.script && this.acceptBirth && !this.acceptBirth(this.pool.x[index], this.pool.y[index])) {
        this.script.cancelBirth(index);
        this.pool.removeAt(this.pool.count - 1);
        return false;
      }
      return true;
    }
    spawn(count, globalAvailable = Infinity, origin = this.pose, radial = false, deferScript = false) {
      const wanted = Number.isFinite(count) ? Math.floor(Math.max(0, count)) : 0, amount = Math.floor(Math.max(0, Math.min(wanted, this.pool.available, globalAvailable))), p = this.pool, c = this.config;
      const mod = this.mod, speedRange = mod?.get("speed") ?? c.speed, lifeRange = mod?.get("life") ?? c.life, sizeRange = mod?.get("size") ?? c.size, rotationRange = mod?.get("rotation") ?? c.rotation, spinRange = mod?.get("spin") ?? c.spin, baseDirection = mod?.get("direction") ?? c.direction, spread = mod?.get("spread") ?? c.spread, shapeWidth = mod?.get("shape.width") ?? c.shape.width, shapeHeight = mod?.get("shape.height") ?? c.shape.height;
      this.dropped += wanted - amount;
      let accepted = 0, retries = 0;
      for (let n = 0; n < amount; n++) {
        const i = p.allocate();
        this.contacts.delete(i);
        let x = 0, y = 0, sampleAngle = 0, sampled = -1;
        const shape = c.shape, sw = shapeWidth, sh = shapeHeight;
        if (shape.type === "line") x = (this.random() - 0.5) * sw;
        else if (shape.type === "circle" || shape.type === "ring") {
          const angle = this.random() * Math.PI * 2, r = shape.type === "ring" || shape.edge ? 1 : Math.sqrt(this.random());
          x = Math.cos(angle) * sw * 0.5 * r;
          y = Math.sin(angle) * sh * 0.5 * r;
        } else if (shape.type === "rectangle") {
          x = (this.random() - 0.5) * sw;
          y = (this.random() - 0.5) * sh;
          if (shape.edge) {
            const s = this.random() * (sw + sh) * 2;
            if (s < sw) y = -sh / 2;
            else if (s < sw + sh) x = sw / 2;
            else if (s < 2 * sw + sh) y = sh / 2;
            else x = -sw / 2;
          }
        } else if (shape.type === "arc") {
          const a = (shape.arcStart + this.random() * shape.arc) * Math.PI / 180, r = shape.edge ? 1 : Math.sqrt(this.random());
          x = Math.sin(a) * sw * 0.5 * r;
          y = Math.cos(a) * sh * 0.5 * r;
          sampleAngle = a * 180 / Math.PI;
        } else if (shape.type === "path" && shape.points.length) {
          const q = samplePath(shape.points, shape.closed, this.random(), this.pathTmp || (this.pathTmp = { x: 0, y: 0, angle: 0 }));
          x = q.x;
          y = q.y;
          sampleAngle = q.angle - 90;
        } else if ((shape.type === "image" || shape.type === "text") && this.shapeSamples?.count) {
          const s = this.shapeSamples;
          sampled = Math.floor(this.random() * s.count);
          x = s.xs[sampled];
          y = s.ys[sampled];
          sampleAngle = s.angles[sampled];
        }
        const rotation = origin.angle * Math.PI / 180, cs = Math.cos(rotation), sn = Math.sin(rotation);
        if (c.space === "local") {
          if (origin === this.pose) {
            p.x[i] = x;
            p.y[i] = y;
          } else {
            const dx = origin.x + x * cs + y * sn - this.pose.x, dy = origin.y - x * sn + y * cs - this.pose.y;
            const current2 = this.pose.angle * Math.PI / 180, localCos = Math.cos(current2), localSin = Math.sin(current2);
            p.x[i] = dx * localCos - dy * localSin;
            p.y[i] = dx * localSin + dy * localCos;
          }
        } else {
          p.x[i] = origin.x + x * cs + y * sn;
          p.y[i] = origin.y - x * sn + y * cs;
        }
        const oriented = shape.orient === "normal" ? sampleAngle : shape.orient === "tangent" ? sampleAngle + 90 : 0;
        const direction = (baseDirection + oriented + (radial ? n / Math.max(amount, 1) * spread : (this.random() - 0.5) * spread) + (c.space === "local" ? 0 : origin.angle)) * Math.PI / 180;
        const speed = this.randomRange(speedRange);
        p.vx[i] = Math.sin(direction) * speed;
        p.vy[i] = Math.cos(direction) * speed;
        p.age[i] = 0;
        p.outsideAge[i] = 0;
        p.life[i] = Math.max(0.01, this.randomRange(lifeRange));
        p.size[i] = this.randomRange(sizeRange);
        p.angle[i] = this.randomRange(rotationRange) * Math.PI / 180;
        p.spin[i] = this.randomRange(spinRange) * Math.PI / 180;
        p.random[i] = this.random() * Math.PI * 2;
        p.frame[i] = c.appearance.randomFrame ? Math.floor(this.random() * frameCountOf(c.appearance)) : 0;
        p.pierce[i] = c.collision.pierce;
        p.lastHit[i] = -1;
        p.transitionDecision[i] = 0;
        p.transferStep[i] = -1;
        p.transferFrame[i] = -1;
        p.physicalVelocity[i] = 0;
        p.rotationPolicy[i] = 0;
        p.rotationOffset[i] = this.lut[3];
        for (const key of VISUAL_FIELDS) p[key][i] = 1;
        for (const key of MUL_FIELDS) p[key][i] = 1;
        p.evClock[i] = 0;
        p.depth[i] = this.spawnDepth;
        if (c.trail.mode === "each") {
          const h = this.ensureHistory();
          h.count[i] = 0;
          h.head[i] = 0;
        }
        if (c.appearance.sources.length > 1 && !sequenceOf(c.appearance)) p.frame[i] = Math.floor(this.random() * c.appearance.sources.length);
        const attrs = c.attributes;
        if (attrs?.length) for (let k = 0; k < attrs.length; k++) p[ATTR_FIELDS[k]][i] = attrs[k].default;
        if (sampled >= 0 && shape.takeColor && this.shapeSamples?.colors) {
          const cs3 = this.shapeSamples.colors;
          p.red[i] = cs3[sampled * 3];
          p.green[i] = cs3[sampled * 3 + 1];
          p.blue[i] = cs3[sampled * 3 + 2];
        }
        if (this.compiled?.init.length) applyInitSetters(this, this.compiled.init, i);
        if (deferScript || this.finishBirth(i)) {
          accepted++;
          if (this.eventsBy?.birth.length && !deferScript) for (const ev of this.eventsBy.birth) recordEvent(this, ev, i);
        } else if (this.acceptBirth && retries < 8 * (n + 1) && retries < amount * 8) {
          retries++;
          n--;
        } else this.dropped++;
      }
      if (accepted) this.revision++;
      return accepted;
    }
    /** 定时爆发：到点放一把，重复几次、隔多久、概率多少（每一轮从头算）。 */
    runBursts(available) {
      const c = this.config;
      let births = 0;
      for (let k = 0; k < c.bursts.length; k++) {
        const b = c.bursts[k], st = this.burstState[k] || (this.burstState[k] = { next: b.time, done: 0 });
        let guard = 0;
        while (this.elapsed + 1e-9 >= st.next && (b.cycles === 0 || st.done < b.cycles) && guard++ < 8) {
          if (b.probability >= 1 || this.random() < b.probability) births += this.spawn(b.count, Math.max(0, available - births), this.pose, b.even);
          st.done++;
          st.next += b.interval;
        }
      }
      return births;
    }
    /** 按距离发射：发射器每走 spawnDistance 像素放一颗，沿走过的那段均匀排开。 */
    spawnAlongPath(available) {
      const c = this.config, pose2 = this.pose, old = this.distancePose;
      let births = 0;
      this.distancePose = { x: pose2.x, y: pose2.y, angle: pose2.angle };
      if (!old) return 0;
      const d = Math.hypot(pose2.x - old.x, pose2.y - old.y);
      if (d < 1e-6 || d > Math.max(c.trail.breakDistance, c.spawnDistance * 64)) return 0;
      let at2 = c.spawnDistance - this.distanceLeft, made = 0;
      for (; at2 <= d && made < 1024; at2 += c.spawnDistance, made++) {
        const t = at2 / d;
        births += this.spawn(1, Math.max(0, available - births), { x: old.x + (pose2.x - old.x) * t, y: old.y + (pose2.y - old.y) * t, angle: pose2.angle });
      }
      this.distanceLeft = (this.distanceLeft + d) % c.spawnDistance;
      return births;
    }
    /**
     * 每颗粒子一条拖尾（trail.mode = 'each'）：每颗粒子记最近 segments 个历史点（环形），走过
     * trail.spacing 像素记一个。数组跟着池子长。
     */
    ensureHistory() {
      const c = this.config;
      if (c.trail.mode !== "each") {
        this.history = null;
        return null;
      }
      const S = c.trail.segments, cap = this.pool.x.length;
      if (!this.history || this.history.S !== S || this.history.cap < cap) {
        const old = this.history, h = { S, cap, x: new Float32Array(cap * S), y: new Float32Array(cap * S), count: new Uint8Array(cap), head: new Uint8Array(cap) };
        if (old && old.S === S) {
          h.x.set(old.x);
          h.y.set(old.y);
          h.count.set(old.count);
          h.head.set(old.head);
        }
        this.history = h;
      }
      return this.history;
    }
    recordHistory(i) {
      const h = this.history, S = h.S, p = this.pool, n = h.count[i];
      if (n) {
        const last = (h.head[i] - 1 + S) % S, dx = p.x[i] - h.x[i * S + last], dy = p.y[i] - h.y[i * S + last];
        if (dx * dx + dy * dy < this.config.trail.spacing * this.config.trail.spacing) return;
      }
      h.x[i * S + h.head[i]] = p.x[i];
      h.y[i * S + h.head[i]] = p.y[i];
      h.head[i] = (h.head[i] + 1) % S;
      h.count[i] = Math.min(S, n + 1);
    }
    /** 碰撞事件（粒子撞到了、没死：反弹、穿透）：collision.js 在命中点调。 */
    collisionEvents(i) {
      if (this.eventsBy) for (const ev of this.eventsBy.collision) recordEvent(this, ev, i);
    }
    step(dt, world, available = Infinity) {
      if (this.paused) return 0;
      const birthSerial = this.pool.serial, births = this.beginEmission(dt, available);
      this.updateParticles(dt, world, { birthSerial });
      return births;
    }
    // Emission and lifetime remain owned here when a physics world owns motion.
    // The standalone step still uses the same order and conversion timing.
    beginEmission(dt, available = Infinity) {
      this.transferredThisStep = 0;
      if (this.paused && !this.motionOwner?.world?.prewarmStepping) return 0;
      const c = this.config, p = this.pool, oldElapsed = this.elapsed, hadGeometry = p.count || this.trailPoints.length;
      this.time += dt;
      this.elapsed += dt;
      let births = 0;
      this.lastDt = dt;
      this.prepareModulate();
      const mod = this.mod;
      const activeDt = c.duration && !c.loop ? Math.min(dt, Math.max(0, c.duration - oldElapsed)) : dt;
      if (this.emitting && !c.eventOnly && c.bursts.length) births += this.runBursts(Math.max(0, available - births));
      if (this.emitting && !c.eventOnly && c.spawnDistance > 0) births += this.spawnAlongPath(Math.max(0, available - births));
      if (this.emitting && !c.eventOnly) {
        this.fraction += (mod?.get("rate") ?? c.rate) * activeDt * (this.rateScale ?? 1);
        const count = Math.floor(this.fraction + 1e-10);
        this.fraction = Math.max(0, this.fraction - count);
        births = this.spawn(count, available);
      }
      if (c.duration && this.elapsed + 1e-10 >= c.duration) {
        if (c.loop) {
          const loops = Math.floor((this.elapsed + 1e-10) / c.duration);
          this.elapsed = Math.max(0, this.elapsed - loops * c.duration);
          this.burstState = c.bursts.map((b) => ({ next: b.time, done: 0 }));
          if (this.emitting && c.burst && !c.eventOnly) {
            for (let i = 0; i < Math.min(loops, 8); i++) births += this.spawn(c.burst, Math.max(0, available - births), this.pose, c.burstEven);
            this.dropped += Math.max(0, loops - 8) * c.burst;
          }
        } else this.emitting = false;
      }
      if (c.trail.mode !== "none") {
        const old = this.previousPose, pose2 = this.pose;
        if (old) {
          const distance = Math.hypot(pose2.x - old.x, pose2.y - old.y);
          if (distance > c.trail.breakDistance) {
            this.trailDistance = 0;
            if (c.trail.mode === "ribbon" && this.emitting) this.trailPoints.push({ break: true, time: this.time }, { ...pose2, time: this.time });
          } else if (distance > 1e-6) {
            const first = c.trail.spacing - this.trailDistance;
            let generated = 0;
            for (let d = first; d <= distance && generated < 1024; d += c.trail.spacing, generated++) {
              const t = d / distance, point = { x: old.x + (pose2.x - old.x) * t, y: old.y + (pose2.y - old.y) * t, angle: pose2.angle, time: this.time };
              if (c.trail.mode === "particles" && this.emitting) births += this.spawn(1, Math.max(0, available - births), point);
              else if (c.trail.mode === "ribbon" && this.emitting) this.trailPoints.push(point);
            }
            this.trailDistance = (this.trailDistance + distance) % c.trail.spacing;
          }
        } else if (c.trail.mode === "ribbon" && this.emitting) this.trailPoints.push({ ...pose2, time: this.time });
        this.previousPose = { ...pose2 };
        while (this.trailPoints.length && (this.trailPoints[0].time < this.time - c.trail.lifetime || this.trailPoints.length > 2048)) this.trailPoints.shift();
      }
      if (hadGeometry || p.count || births || this.trailPoints.length) this.revision++;
      return births;
    }
    updateParticles(dt, world, { birthSerial = this.pool.serial, externalMotion = false, motionDt = dt } = {}) {
      if (this.paused && !this.motionOwner?.world?.prewarmStepping) return;
      const c = this.config, p = this.pool, hadGeometry = p.count || this.trailPoints.length;
      const matrix = !externalMotion && c.collision.enabled ? collisionMatrix(this) : null, recycling = !externalMotion && c.environment.recycle && !c.collision.enabled && !c.lighting.occlude && this.recycleView;
      const rule = c.transition, target = rule.enabled ? this.resolveTransition?.(rule.targetId) : null;
      const mod = this.mod, mv = (key) => mod?.get("motion." + key) ?? c.motion[key];
      const m = { gravityX: mv("gravityX"), gravityY: mv("gravityY"), windX: mv("windX"), windY: mv("windY"), drag: mv("drag"), noise: mv("noise"), frequency: c.motion.frequency };
      let forceX = m.gravityX + m.windX, forceY = m.gravityY + m.windY;
      const forces = !externalMotion ? prepareForces(this, this.worldApi) : null, setters = this.compiled?.update.length ? this.compiled.update : null;
      const intervalEvents = this.eventsBy?.interval.length ? this.eventsBy.interval : null, distanceEvents = this.eventsBy?.distance.length ? this.eventsBy.distance : null;
      const trailEach = c.trail.mode === "each" ? this.ensureHistory() : null;
      if (c.space === "local" && this.pose.angle) {
        const a = this.pose.angle * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a), fx = forceX, fy = forceY;
        forceX = cs * fx - sn * fy;
        forceY = sn * fx + cs * fy;
      }
      for (let n = p.count - 1; n >= 0; n--) {
        const i = p.alive[n];
        if (this.transferPending(i)) continue;
        if (this.script?.pending.has(i)) continue;
        const oldAge = p.age[i], threshold = rule.unit === "seconds" ? rule.at : rule.at * p.life[i];
        const due = rule.enabled && threshold <= p.life[i] + 1e-8 && oldAge + dt + 1e-8 >= threshold;
        if (due && !p.transitionDecision[i]) p.transitionDecision[i] = this.random() < rule.probability ? 1 : 2;
        const converting = due && (p.transitionDecision[i] === 1 || p.transitionDecision[i] === 3) && target?.pool.available;
        const stepDt = !externalMotion && converting && p.transitionDecision[i] !== 3 ? Math.max(0, Math.min(dt, threshold - oldAge)) : dt;
        p.age[i] += stepDt;
        if (!converting && p.age[i] >= p.life[i]) {
          this.removeParticle(n, "lifetime");
          continue;
        }
        const o = Math.min(255, Math.floor(p.age[i] / p.life[i] * 255)) * 8;
        if (!externalMotion) {
          const phase = p.random[i] + this.time * m.frequency * 6.283185;
          p.vx[i] += (forceX + Math.sin(phase) * m.noise) * stepDt;
          p.vy[i] += (forceY + Math.cos(phase * 0.79) * m.noise) * stepDt;
          if (forces) applyForces(this, forces, i, stepDt);
          const drag = Math.exp(-m.drag * stepDt);
          p.vx[i] *= drag;
          p.vy[i] *= drag;
          const speedScale = p.physicalVelocity[i] ? 1 : this.lut[o + 2];
          const dx = p.vx[i] * stepDt * speedScale, dy = p.vy[i] * stepDt * speedScale;
          let nx = p.x[i] + dx, ny = p.y[i] + dy;
          if (c.collision.enabled && world) {
            const survived = resolveParticleMotion(this, i, nx, ny, stepDt, world, matrix, p.birth[i] <= birthSerial ? this.previousCollisionMatrix : null);
            if (!survived) {
              this.removeParticle(n, "collision");
              continue;
            }
            nx = this.motionResult[0];
            ny = this.motionResult[1];
          }
          p.x[i] = nx;
          p.y[i] = ny;
        }
        p.angle[i] += p.spin[i] * (externalMotion ? motionDt : stepDt);
        if (setters) applyUpdateSetters(this, setters, i, stepDt);
        if (trailEach) this.recordHistory(i);
        if (intervalEvents) {
          for (const ev of intervalEvents) if (Math.floor(p.age[i] / ev.every) > Math.floor((p.age[i] - stepDt) / ev.every)) recordEvent(this, ev, i);
        }
        if (distanceEvents) {
          const before = p.evClock[i];
          p.evClock[i] += Math.hypot(p.vx[i], p.vy[i]) * stepDt;
          for (const ev of distanceEvents) if (Math.floor(p.evClock[i] / ev.every) > Math.floor(before / ev.every)) recordEvent(this, ev, i);
        }
        if (!this.script?.pending.has(i)) this.script?.run("onUpdate", i, stepDt);
        if (this.script?.pending.has(i)) continue;
        if (converting) {
          if (transferParticle(this, i, target, rule, this.stepSerial)) {
            this.removeParticle(n, "convert");
            continue;
          }
          p.transitionDecision[i] = 3;
          if (p.age[i] >= p.life[i]) {
            this.removeParticle(n, "lifetime");
            continue;
          }
        }
        p.outsideAge[i] = recycling && outsideRecycleView(this, i, o) ? p.outsideAge[i] + stepDt : 0;
        if (p.outsideAge[i] > 0 && p.outsideAge[i] + 1e-6 >= c.environment.delay) {
          this.removeParticle(n, "recycle");
          this.recycled++;
        }
      }
      if (matrix) this.previousCollisionMatrix = matrix;
      if (hadGeometry || p.count || this.trailPoints.length) this.revision++;
    }
    transferPending(i) {
      return this.pool.transferStep[i] === this.stepSerial || Boolean(this.stepFrame?.current && this.pool.transferFrame[i] === this.stepFrame.current);
    }
    curveRotation(i, offset2) {
      const policy = this.pool.rotationPolicy[i];
      return policy === 1 ? this.pool.rotationOffset[i] : policy === 2 ? 0 : this.lut[offset2 + 3];
    }
    worldPosition(i, out) {
      const p = this.pool;
      if (this.config.space !== "local") {
        out[0] = p.x[i];
        out[1] = p.y[i];
        return out;
      }
      const a = this.pose.angle * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a);
      out[0] = this.pose.x + p.x[i] * cs + p.y[i] * sn;
      out[1] = this.pose.y - p.x[i] * sn + p.y[i] * cs;
      return out;
    }
    samples(maximum, sourceColor = null) {
      const p = this.pool, c = this.config.lighting;
      const groups = Array.from({ length: Math.min(maximum, c.samples) }, (_, index) => ({ index, x: 0, y: 0, r: 0, g: 0, b: 0, weight: 0 })), point = [0, 0];
      if (!groups.length) return [];
      const accumulate = (x, y, o, area, frame, index) => {
        if (this.config.region?.render) {
          const m = usesScreenCoordinates(this) ? this.screenMatrix : null;
          if (!sampleRegion(this.region, m ? m[0] * x + m[2] * y + m[4] : x, m ? m[1] * x + m[3] * y + m[5] : y)) return;
        }
        const texture = sourceColor ? sourceColor(frame) : null, weight = this.lut[o + 1] * (index === void 0 ? 1 : p.opacity[index]) * area * (texture ? texture[3] : 1);
        if (weight <= 0) return;
        let groupIndex = x < this.pose.x ? 0 : 1;
        if (index !== void 0 && groups.length > 1) {
          const old = p.lightGroup[index], band = Math.min(20, c.radius * 0.04);
          if (old === 0 && x < this.pose.x + band) groupIndex = 0;
          else if (old === 1 && x > this.pose.x - band) groupIndex = 1;
          p.lightGroup[index] = groupIndex;
        }
        const group = groups[groups.length === 1 ? 0 : groupIndex];
        group.weight += weight;
        group.x += x * weight;
        group.y += y * weight;
        group.r += this.lut[o + 4] * (index === void 0 ? 1 : p.red[index]) * weight * (texture ? texture[0] : 1);
        group.g += this.lut[o + 5] * (index === void 0 ? 1 : p.green[index]) * weight * (texture ? texture[1] : 1);
        group.b += this.lut[o + 6] * (index === void 0 ? 1 : p.blue[index]) * weight * (texture ? texture[2] : 1);
      };
      const look2 = this.config.appearance, clock = sourceColor && !(look2.sources.length > 1 && !sequenceOf(look2)) ? frameClock({ ...look2, frameBlend: false }) : null;
      for (let n = 0; n < p.count; n++) {
        const i = p.alive[n], o = Math.min(255, Math.floor(p.age[i] / p.life[i] * 255)) * 8;
        this.worldPosition(i, point);
        accumulate(point[0], point[1], o, p.size[i] * p.size[i] * this.lut[o] * this.lut[o], clock ? clock(p.age[i], p.life[i], p.frame[i]) : p.frame[i], i);
      }
      if (this.config.trail.mode === "ribbon") for (let i = 1; i < this.trailPoints.length; i++) {
        const a = this.trailPoints[i - 1], b = this.trailPoints[i];
        if (a.break || b.break) continue;
        const o = Math.min(255, Math.max(0, Math.floor((this.time - b.time) / this.config.trail.lifetime * 255))) * 8;
        accumulate((a.x + b.x) / 2, (a.y + b.y) / 2, o, this.config.trail.width * this.lut[o] * Math.hypot(b.x - a.x, b.y - a.y), 0);
      }
      const total = groups.reduce((sum, g2) => sum + g2.weight, 0);
      return groups.filter((g2) => g2.weight > 0).map((g2) => ({
        x: g2.x / g2.weight,
        y: g2.y / g2.weight,
        color: [g2.r / g2.weight, g2.g / g2.weight, g2.b / g2.weight],
        intensity: c.illuminate * g2.weight / total,
        weight: g2.weight * c.illuminate,
        priority: c.priority,
        radius: c.radius,
        height: c.height,
        falloff: c.falloff,
        sourceRadius: Math.min(12, c.radius * 0.08),
        layer: c.layer,
        sourceTargetId: this.target?.id || `particles:${this.config.id}`,
        sourceTargetName: this.config.name,
        sourceSampleIndex: g2.index,
        shadowGroup: `particles:${this.config.id}`
      }));
    }
  };

  // core/src/snapshot-data.js
  var MAX_BYTES = 16 * 1024 * 1024;
  var MAX_NODES = 75e4;
  function copyRuntimeSnapshot(input) {
    let bytes = 0, nodes = 0;
    const visiting = /* @__PURE__ */ new Set(), encoder = new TextEncoder(), lengths = /* @__PURE__ */ new Map();
    const charge = (n) => {
      bytes += n;
      if (bytes > MAX_BYTES) throw Error("\u8FD0\u884C\u5FEB\u7167\u8D85\u8FC7 16 MiB \u5BFC\u51FA\u9884\u7B97");
    };
    const string = (value) => {
      if (value.length > MAX_BYTES) throw Error("\u8FD0\u884C\u5FEB\u7167\u8D85\u8FC7 16 MiB \u5BFC\u51FA\u9884\u7B97");
      let length = lengths.get(value);
      if (length === void 0) {
        length = encoder.encode(JSON.stringify(value)).length;
        if (value.length < 128 && lengths.size < 512) lengths.set(value, length);
      }
      charge(length);
      return value;
    };
    const visit = (value, depth) => {
      if (++nodes > MAX_NODES || depth > 32) throw Error("\u8FD0\u884C\u5FEB\u7167\u8D85\u8FC7\u8282\u70B9\u6216\u6DF1\u5EA6\u9884\u7B97");
      if (value === null) {
        charge(4);
        return null;
      }
      if (typeof value === "number") {
        if (!Number.isFinite(value)) throw Error("\u8FD0\u884C\u5FEB\u7167\u5305\u542B\u975E\u6709\u9650\u6570\u503C");
        charge(String(value).length);
        return value === 0 ? 0 : value;
      }
      if (typeof value === "boolean") {
        charge(value ? 4 : 5);
        return value;
      }
      if (typeof value === "string") return string(value);
      if (!value || typeof value !== "object" || visiting.has(value)) throw Error("\u8FD0\u884C\u5FEB\u7167\u5305\u542B\u4E0D\u53EF\u5E8F\u5217\u5316\u6570\u636E");
      const array = Array.isArray(value), proto = Object.getPrototypeOf(value);
      if (!array && proto !== Object.prototype && proto !== null) throw Error("\u8FD0\u884C\u5FEB\u7167\u4E0D\u80FD\u5305\u542B\u5BBF\u4E3B\u5BF9\u8C61");
      const keys = Object.keys(value);
      if (array && (value.length > MAX_NODES || keys.length !== value.length || keys.some((key, i) => key !== String(i)))) throw Error("\u8FD0\u884C\u5FEB\u7167\u6570\u7EC4\u5FC5\u987B\u8FDE\u7EED\u4E14\u5728\u8282\u70B9\u9884\u7B97\u5185");
      visiting.add(value);
      charge(2);
      const result = array ? [] : {};
      for (const key of keys) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !Object.hasOwn(descriptor, "value")) throw Error("\u8FD0\u884C\u5FEB\u7167\u4E0D\u80FD\u5305\u542B\u5C5E\u6027\u8BBF\u95EE\u5668");
        if (descriptor.value === void 0 && !array) continue;
        charge(1);
        if (!array) {
          string(key);
          charge(1);
        }
        const next = visit(descriptor.value, depth + 1);
        Object.defineProperty(result, key, { value: next, enumerable: true, writable: true, configurable: true });
      }
      visiting.delete(value);
      return result;
    };
    return visit(input, 0);
  }

  // particles/src/runtime-checkpoint.js
  var FORMAT = `${ID}.emitter-runtime`;
  var LEGACY_FORMAT = "WitCatParticles.emitter-runtime";
  var scalarKeys = ["rng", "elapsed", "fraction", "dropped", "recycled", "time", "trailDistance"];
  var boolKeys = ["emitting", "paused"];
  var canonical = (v) => JSON.stringify(v, (_, x) => x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x);
  var finite2 = (v, name, min = -1e9, max = 1e9) => {
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw Error("\u7C92\u5B50\u5B58\u6863\u6570\u503C\u65E0\u6548\uFF1A" + name);
  };
  var integer = (v, name, min, max) => {
    finite2(v, name, min, max);
    if (!Number.isInteger(v)) throw Error("\u7C92\u5B50\u5B58\u6863\u6574\u6570\u65E0\u6548\uFF1A" + name);
  };
  var boolean = (v, name) => {
    if (typeof v !== "boolean") throw Error("\u7C92\u5B50\u5B58\u6863\u5F00\u5173\u65E0\u6548\uFF1A" + name);
  };
  var plain2 = (v) => v && typeof v === "object" && !Array.isArray(v);
  var pose = (v, label, nullable = false) => {
    if (v === null && nullable) return;
    if (!plain2(v)) throw Error("\u7C92\u5B50\u5B58\u6863\u4F4D\u7F6E\u65E0\u6548\uFF1A" + label);
    for (const k of ["x", "y", "angle"]) finite2(v[k], label + "." + k);
  };
  function ensureEmitterTargetReference(c, t) {
    if (!t || t.isStage || t.isOriginal === false || t.extensionStorage?.gandiPhysics?.targetRef || t.extensionStorage?.[ID]?.checkpointRef) return;
    t.extensionStorage ||= {};
    t.extensionStorage[ID] ||= {};
    t.extensionStorage[ID].checkpointRef = "particle-target:" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + Math.random().toString(36).slice(2));
    c.changed();
  }
  var targetReference = (c, t) => t ? { ...t.isOriginal === false ? { clone: captureCloneReference(c.runtime, t) } : {}, id: t.id, name: t.getName?.() || "", original: t.isOriginal !== false, stage: !!t.isStage, namespace: t.extensionStorage?.gandiPhysics?.targetRef ? "gandiPhysics" : "gandiParticles", persistentId: t.extensionStorage?.gandiPhysics?.targetRef || t.extensionStorage?.gandiParticles?.checkpointRef || "" } : null;
  function idle(c, e) {
    if (c.disposed || e?.prewarming || e?.script?.pending.size || c.scripts.queue.some((r) => r.binding.e === e)) throw Error("\u8BF7\u5728\u7C92\u5B50\u9884\u70ED\u4E0E\u811A\u672C\u961F\u5217\u5B8C\u6210\u540E\u64CD\u4F5C\u8FD0\u884C\u5B58\u6863");
  }
  function captureEmitterRuntime(c, e) {
    idle(c, e);
    const p = e.pool, rows = [];
    for (let n = 0; n < p.count; n++) {
      const i = p.alive[n], values = Object.fromEntries(PARTICLE_SNAPSHOT_FIELDS.map((k) => [k, p[k][i]]));
      rows.push({ handle: p.handle(i), values, stepDeferred: p.transferStep[i] === e.stepSerial, frameDeferred: !!e.stepFrame?.current && p.transferFrame[i] === e.stepFrame.current });
    }
    const order = [];
    for (let i = p.firstAlive; i >= 0; i = p.nextAlive[i]) order.push(p.handle(i));
    return copyRuntimeSnapshot({ format: FORMAT, version: 1, id: e.config.id, config: e.config, settings: { timeScale: c.state.timeScale }, target: targetReference(c, e.boundTarget), state: { ...Object.fromEntries([...scalarKeys, ...boolKeys].map((k) => [k, e[k]])), pose: e.pose, previousPose: e.previousPose, lastOrigin: e.lastOrigin, trailPoints: e.trailPoints, serial: p.serial }, rows, birthOrder: order, script: e.script ? { module: e.script.module, enabled: e.script.enabled, error: e.script.error, columns: Object.fromEntries([...e.script.columns].map(([k, data2]) => [k, rows.map((_, n) => data2[p.alive[n]] || 0)])) } : null });
  }
  function prepareEmitterRuntime(c, input, { included = /* @__PURE__ */ new Set([input?.id]) } = {}) {
    const saved = copyRuntimeSnapshot(input);
    if (saved?.format !== FORMAT && saved?.format !== LEGACY_FORMAT || saved.version !== 1 || typeof saved.id !== "string" || saved.config?.id !== saved.id) throw Error("\u7C92\u5B50\u8FD0\u884C\u5B58\u6863\u683C\u5F0F\u6216 ID \u65E0\u6548");
    const existing = c.emitters.get(saved.id);
    idle(c, existing);
    if (saved.settings?.timeScale !== c.state.timeScale) throw Error("\u7C92\u5B50\u7CFB\u7EDF\u65F6\u95F4\u500D\u7387\u4E0E\u5B58\u6863\u4E0D\u4E00\u81F4\uFF0C\u8BF7\u5148\u6062\u590D\u65F6\u95F4\u500D\u7387");
    const config = normalizeEmitter(saved.config, saved.id);
    if (canonical(config) !== canonical(saved.config)) throw Error("\u7C92\u5B50\u5B58\u6863\u914D\u7F6E\u4E0D\u5B8C\u6574\u6216\u8D85\u51FA\u8303\u56F4");
    if (!Array.isArray(saved.rows) || saved.rows.length > config.maximum || !Array.isArray(saved.birthOrder) || saved.birthOrder.length !== saved.rows.length || !plain2(saved.state) || !Array.isArray(saved.state.trailPoints) || saved.state.trailPoints.length > 2048) throw Error("\u7C92\u5B50\u5B58\u6863\u6570\u91CF\u6216\u7ED3\u6784\u65E0\u6548");
    if (!existing && (isPlacedId(saved.id) ? c.rigEmitterCount() >= LIMITS.rigEmitters : c.freeEmitterCount() >= LIMITS.emitters)) throw Error("\u53D1\u5C04\u5668\u6570\u91CF\u8D85\u8FC7\u9884\u7B97");
    const total = [...c.emitters.values()].filter((e) => !included.has(e.config.id)).reduce((n, e) => n + e.pool.count, 0) + saved.rows.length;
    if (total > c.state.maximum) throw Error("\u7C92\u5B50\u603B\u6570\u8D85\u8FC7\u9884\u7B97");
    if (config.binding) {
      const ref2 = saved.target;
      if (!ref2 || typeof ref2.original !== "boolean") throw Error("\u7C92\u5B50\u5B58\u6863\u7ED1\u5B9A\u4FE1\u606F\u65E0\u6548");
      const matches = ref2.original ? c.runtime.targets.filter((t) => t.isOriginal !== false && !!t.isStage === !!ref2.stage && (ref2.stage || ref2.persistentId ? ref2.stage || ((ref2.namespace || "gandiPhysics") === "gandiParticles" ? t.extensionStorage?.gandiParticles?.checkpointRef : t.extensionStorage?.gandiPhysics?.targetRef) === ref2.persistentId : t.id === ref2.id)) : [resolveCloneReference(c.runtime, ref2.clone)];
      if (matches.length !== 1) throw Error("\u7C92\u5B50\u7ED1\u5B9A\u7684\u539F\u89D2\u8272\u4E0D\u5B58\u5728\u6216\u5F15\u7528\u4E0D\u552F\u4E00");
      const target = matches[0];
      if (!ref2.original && (ref2.stage || ref2.id !== target.id)) throw Error("\u7C92\u5B50\u514B\u9686\u8FD0\u884C\u5F15\u7528\u4E0D\u4E00\u81F4");
      config.binding = { ...config.binding, targetId: target.id, targetName: target.getName?.() || target.sprite?.name || "" };
    } else if (saved.target !== null) throw Error("\u7C92\u5B50\u5B58\u6863\u7ED1\u5B9A\u4FE1\u606F\u4E0D\u4E00\u81F4");
    for (const key of scalarKeys) finite2(saved.state[key], key, 0, key === "rng" ? 4294967295 : Number.MAX_SAFE_INTEGER);
    integer(saved.state.rng, "rng", 0, 4294967295);
    for (const k of boolKeys) boolean(saved.state[k], k);
    integer(saved.state.serial, "serial", 0, Number.MAX_SAFE_INTEGER);
    pose(saved.state.pose, "pose");
    pose(saved.state.previousPose, "previousPose", true);
    if (saved.state.lastOrigin !== null) {
      if (!plain2(saved.state.lastOrigin)) throw Error("\u7C92\u5B50\u53D1\u5C04\u539F\u70B9\u65E0\u6548");
      for (const k of ["x", "y"]) finite2(saved.state.lastOrigin[k], k);
    }
    for (const row of saved.state.trailPoints) {
      if (!plain2(row)) throw Error("\u62D6\u5C3E\u8282\u70B9\u65E0\u6548");
      finite2(row.time, "trail time", 0);
      if (row.break !== true) {
        finite2(row.x, "trail x");
        finite2(row.y, "trail y");
      }
    }
    const handles = /* @__PURE__ */ new Map(), births = /* @__PURE__ */ new Set();
    saved.rows.forEach((row, index) => {
      if (typeof row.handle !== "string" || handles.has(row.handle) || !plain2(row.values)) throw Error("\u7C92\u5B50\u53E5\u67C4\u91CD\u590D\u6216\u65E0\u6548");
      handles.set(row.handle, index);
      for (const k of PARTICLE_SNAPSHOT_FIELDS) finite2(row.values[k], k, k === "age" || k === "outsideAge" ? 0 : -1e9, k === "birth" ? Number.MAX_SAFE_INTEGER : 1e9);
      for (const k of ["stepDeferred", "frameDeferred"]) boolean(row[k], k);
      const v = row.values;
      integer(v.birth, "birth", 1, saved.state.serial);
      if (births.has(v.birth)) throw Error("\u7C92\u5B50\u51FA\u751F\u5E8F\u53F7\u91CD\u590D");
      births.add(v.birth);
      integer(v.pierce, "pierce", -32768, 32767);
      integer(v.lightGroup, "lightGroup", 0, 255);
      integer(v.physicalVelocity, "physicalVelocity", 0, 1);
      integer(v.rotationPolicy, "rotationPolicy", 0, 2);
      integer(v.transitionDecision, "transitionDecision", 0, 3);
      if (v.life <= 0 || v.size <= 0) throw Error("\u7C92\u5B50\u5BFF\u547D\u4E0E\u5927\u5C0F\u5FC5\u987B\u5927\u4E8E\u96F6");
      for (const k of ["opacity", "red", "green", "blue"]) finite2(v[k], k, 0, 1);
    });
    if (new Set(saved.birthOrder).size !== handles.size || saved.birthOrder.some((h) => !handles.has(h))) throw Error("\u7C92\u5B50\u51FA\u751F\u987A\u5E8F\u65E0\u6548");
    let previous = 0;
    for (const h of saved.birthOrder) {
      const birth = saved.rows[handles.get(h)].values.birth;
      if (birth <= previous) throw Error("\u7C92\u5B50\u51FA\u751F\u987A\u5E8F\u4E0D\u9012\u589E");
      previous = birth;
    }
    let program;
    if (saved.script !== null) {
      const script = saved.script;
      if (!plain2(script) || script.module?.id !== config.script.moduleId || !plain2(script.columns) || Object.keys(script.columns).length > 16) throw Error("\u7C92\u5B50\u811A\u672C\u5B58\u6863\u65E0\u6548");
      boolean(script.enabled, "script enabled");
      if (script.error !== null && (!plain2(script.error) || typeof script.error.message !== "string")) throw Error("\u7C92\u5B50\u811A\u672C\u9519\u8BEF\u72B6\u6001\u65E0\u6548");
      const facade = { state: { modules: {} }, emitters: /* @__PURE__ */ new Map(), changed() {
      } };
      const scripts = new ParticleScripts(facade);
      scripts.define(script.module);
      program = scripts.cache.get(script.module.id);
      for (const other of c.emitters.values()) if (!included.has(other.config.id) && other.config.script.moduleId === script.module.id && canonical(c.state.modules[script.module.id]) !== canonical(script.module)) throw Error("\u7C92\u5B50\u811A\u672C\u4E0E\u5B58\u6863\u5916\u53D1\u5C04\u5668\u5171\u7528\u6A21\u5757\u51B2\u7A81");
      for (const [key, column] of Object.entries(script.columns)) {
        if (!/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(key) || !Array.isArray(column) || column.length !== saved.rows.length) throw Error("\u7C92\u5B50\u81EA\u5B9A\u4E49\u6570\u636E\u5217\u65E0\u6548");
        column.forEach((v) => finite2(v, key, -1e6, 1e6));
      }
    } else if (config.script.moduleId) throw Error("\u7C92\u5B50\u5B58\u6863\u7F3A\u5C11\u811A\u672C\u6A21\u5757");
    return { saved, config, existing, program };
  }
  function restoreEmitterRuntime(c, plan) {
    const { saved, config } = plan;
    if (saved.target?.original === false) resolveCloneReference(c.runtime, saved.target.clone);
    let e = c.emitters.get(saved.id);
    if (e !== plan.existing) throw Error("\u53D1\u5C04\u5668\u5728\u51C6\u5907\u540E\u53D1\u751F\u53D8\u5316");
    if (e?.motionOwner) throw Error("\u8BF7\u5148\u89E3\u9664\u53D1\u5C04\u5668\u7269\u7406\u63A5\u7BA1\u518D\u6062\u590D\u7C92\u5B50\u72B6\u6001");
    if (saved.script) {
      c.state.modules[saved.script.module.id] = copy(saved.script.module);
      c.scripts.cache.set(saved.script.module.id, plan.program);
    }
    if (e) {
      e.pool.clear();
      e.script?.reset();
      e.configure(copy(config));
      const at2 = c.state.emitters.findIndex((v) => v.id === saved.id);
      c.state.emitters[at2] = e.config;
      c.updatePose(e);
      c.scripts.attach(e);
    } else {
      c.state.emitters.push(copy(config));
      e = c._instantiate(c.state.emitters.at(-1), false);
    }
    const p = e.pool, mapping = {}, indices = [];
    for (const row of saved.rows) {
      const i = p.allocate();
      indices.push(i);
      mapping[row.handle] = p.handle(i);
      for (const k of PARTICLE_SNAPSHOT_FIELDS) p[k][i] = row.values[k];
      p.lastHit[i] = -1;
      p.transferStep[i] = row.stepDeferred || row.frameDeferred ? c.stepSerial : -1;
      p.transferFrame[i] = row.frameDeferred ? e.stepFrame?.current || -1 : -1;
    }
    const byHandle = new Map(saved.rows.map((r, n) => [r.handle, indices[n]])), ordered = saved.birthOrder.map((h) => byHandle.get(h));
    p.firstAlive = ordered[0] ?? -1;
    p.lastAlive = ordered.at(-1) ?? -1;
    ordered.forEach((i, n) => {
      p.previousAlive[i] = ordered[n - 1] ?? -1;
      p.nextAlive[i] = ordered[n + 1] ?? -1;
    });
    p.serial = saved.state.serial;
    for (const k of [...scalarKeys, ...boolKeys]) e[k] = saved.state[k];
    for (const k of ["pose", "previousPose", "lastOrigin", "trailPoints"]) e[k] = copy(saved.state[k]);
    e.stepSerial = c.stepSerial;
    e.transferredThisStep = 0;
    e.events.clear();
    e.contacts.clear();
    e.previousCollisionMatrix = null;
    if (saved.script) {
      e.script.columns.clear();
      for (const [key, values] of Object.entries(saved.script.columns)) {
        const column = new Float64Array(p.x.length);
        values.forEach((v, n) => column[indices[n]] = v);
        e.script.columns.set(key, column);
      }
      e.script.enabled = saved.script.enabled;
      e.script.error = copy(saved.script.error);
      e.script.pending.clear();
    }
    e.revision++;
    c.regions.prune();
    c.changed();
    c.requestDraw();
    return { emitter: e, handles: mapping };
  }

  // particles/src/physics-host.js
  var ParticlePhysicsHost = class {
    constructor(controller) {
      this.controller = controller;
      this.version = 1;
      this.sharedLiquidVersion = 1;
      this.prewarmVersion = 1;
      this.contactVersion = 1;
      this.checkpointVersion = 1;
    }
    captureCheckpoint(e) {
      return captureEmitterRuntime(this.controller, e);
    }
    prepareCheckpoint(input, options) {
      return prepareEmitterRuntime(this.controller, input, options);
    }
    restoreCheckpoint(plan) {
      return restoreEmitterRuntime(this.controller, plan);
    }
    emitter(id) {
      const e = this.controller.emitters.get(String(id));
      if (!e) throw Error("\u627E\u4E0D\u5230\u53D1\u5C04\u5668\uFF1A" + id);
      return e;
    }
    space(e) {
      return usesScreenCoordinates(e) ? "screen" : "world";
    }
    matrix(e) {
      if (e.config.space !== "local") return [1, 0, 0, 1, 0, 0];
      const angle = e.pose.angle * Math.PI / 180, cs = Math.cos(angle), sn = Math.sin(angle);
      return [cs, -sn, sn, cs, e.pose.x, e.pose.y];
    }
    active(e) {
      const c = this.controller;
      return !c.disposed && c.state.enabled && !e.prewarming && (e.motionOwner?.world?.prewarmStepping ? e.config.enabled : !c.stopped && !c.paused && !e.paused);
    }
    claim(e, owner) {
      if (e.motionOwner && e.motionOwner !== owner) throw Error("\u53D1\u5C04\u5668\u5DF2\u63A5\u5165\u53E6\u4E00\u4E2A\u7269\u7406\u4E16\u754C");
      owner.pendingPrewarm = e.prewarming ? e.prewarmRemaining / 60 : 0;
      this.controller.cancelPrewarm(e);
      e.motionOwner = owner;
      e.pool.onRemove = (index, generation) => owner.removeParticle(index, generation);
      e.pool.onGrow = () => owner.resize?.();
    }
    release(e, owner) {
      if (e.motionOwner !== owner) return;
      e.motionOwner = null;
      e.pool.onRemove = null;
      e.pool.onGrow = null;
      this.controller.requestDraw();
    }
    removeEmitter(e, removeConfiguration = false) {
      if (e.motionOwner) e.motionOwner.release(removeConfiguration);
      else if (removeConfiguration) this.controller.registry.getCapability("physics")?.particleCoupling?.detach?.(e.config.id);
    }
    begin(links, dt) {
      const c = this.controller;
      c.beginStep(links.map((link) => link.emitter));
      for (const link of links) {
        const e = link.emitter;
        c.updatePose(e);
        if (e.motionOwner !== link || !(link.active ? link.active() : this.active(e) && !link.error)) continue;
        e.rateScale = 1;
        e.beginEmission(dt * c.state.timeScale, c.available());
      }
      c.scripts.flush();
    }
    finish(links, dt) {
      const c = this.controller;
      for (const link of links) if (link.emitter.motionOwner === link && (link.active ? link.active() : this.active(link.emitter) && !link.error)) {
        link.emitter.updateParticles(dt * c.state.timeScale, null, { externalMotion: true, motionDt: dt });
      }
      c.processEvents();
      c.scripts.flush();
      c.requestDraw();
    }
    contacts(links, dt) {
      const c = this.controller;
      for (const link of links) {
        const e = link.emitter;
        if (e.motionOwner !== link || !this.active(e)) continue;
        for (const event of link.contactEvents || []) {
          const { index, generation, hit } = event;
          if (e.pool.slot[index] < 0 || e.pool.generation[index] !== generation || e.script?.pending.has(index)) continue;
          hit.targetId = hit.target?.id || (hit.body ? link.manager.controller.objects.get(hit.body)?.target?.id || "" : "");
          e.events.push({ ...hit, emitterId: e.config.id, particleId: e.pool.handle(index) });
          if (hit.phase !== "end" && e.eventsBy?.collision.length) {
            e.hitOther = hit.targetId;
            e.collisionEvents(index);
            e.hitOther = "";
          }
          e.script?.run(hit.phase === "end" ? "onContactEnd" : "onCollision", index, dt, hit);
        }
      }
      c.scripts.flush();
    }
  };

  // core/src/step-frame.js
  function acquireStepFrame(runtime) {
    const registry = getRegistry(runtime);
    let context = registry.stepFrame;
    if (!context) {
      context = {
        version: 1,
        serial: 0,
        current: 0,
        references: 0,
        run(callback) {
          if (this.current) return callback();
          this.current = ++this.serial;
          try {
            return callback();
          } finally {
            this.current = 0;
          }
        }
      };
      context.before = () => {
        const token = context.current = ++context.serial;
        Promise.resolve().then(() => {
          if (context.current === token) context.current = 0;
        });
      };
      runtime.on?.("BEFORE_EXECUTE", context.before);
      registry.stepFrame = context;
    }
    context.references++;
    let released = false;
    return { context, release() {
      if (released) return;
      released = true;
      if (--context.references === 0) {
        runtime.off?.("BEFORE_EXECUTE", context.before);
        if (registry.stepFrame === context) delete registry.stepFrame;
      }
    } };
  }

  // core/src/scene-clock.js
  var KEY2 = Symbol.for("gandi.engine.sceneClock");
  var MAX_STEP = 0.1;
  var createClock = (runtime) => {
    const times = /* @__PURE__ */ new WeakMap();
    const bare = { t: 0, dt: 0, at: 0 };
    let last = 0;
    let step = 0;
    const entry = (stage) => {
      if (!stage) {
        return bare;
      }
      let e = times.get(stage);
      if (!e) {
        e = { t: 0, dt: 0, at: 0 };
        times.set(stage, e);
      }
      return e;
    };
    const advance2 = (e, d) => {
      e.dt = d;
      e.t += d;
      e.at = step;
    };
    const deltaOf = (e) => e.at === step ? e.dt : 0;
    const foreground = () => runtime.getForegroundStage?.() ?? runtime.getTargetForStage?.() ?? null;
    const stageOf = (target) => (target && runtime.getStageForTarget?.(target)) ?? runtime.getTargetForStage?.() ?? null;
    const tick = () => {
      const now = performance.now();
      const dt = last ? Math.min((now - last) / 1e3, MAX_STEP) : 0;
      last = now;
      step++;
      advance2(bare, dt);
      const scenes = runtime.scenes;
      const list = scenes && Array.isArray(scenes.scenes) ? scenes.scenes : null;
      let any = false;
      if (list) {
        for (const scene of list) {
          if (!scene || scene.state !== "live") {
            continue;
          }
          let stage = null;
          try {
            stage = scenes.stageOfScene(scene);
          } catch {
            stage = null;
          }
          if (!stage) {
            continue;
          }
          any = true;
          advance2(entry(stage), scene.paused ? 0 : dt);
        }
      }
      if (!any) {
        const stage = foreground();
        if (stage) {
          advance2(entry(stage), dt);
        }
      }
    };
    runtime.on("BEFORE_EXECUTE", tick);
    const clock = {
      /** 这个场景的引擎时间（秒）。不给舞台就是前台的。 */
      now: (stage) => entry(stage ?? foreground()).t,
      /** 这个场景这一步走了多少秒（暂停时是 0）。 */
      delta: (stage) => deltaOf(entry(stage ?? foreground())),
      /** 这个角色所在场景的时间。积木里用：线程在跑哪个场景就是哪个。 */
      nowFor: (target) => entry(stageOf(target)).t,
      deltaFor: (target) => deltaOf(entry(stageOf(target))),
      /** 第几步（VM 每步进一次加一）。 */
      get step() {
        return step;
      },
      /** 整个 runtime 不要了才调：别家也在读同一个，扩展自己卸载时不要调。 */
      dispose() {
        runtime.off("BEFORE_EXECUTE", tick);
        if (runtime[KEY2] === clock) {
          delete runtime[KEY2];
        }
      }
    };
    return clock;
  };
  function sceneClockOf(runtime) {
    let clock = runtime[KEY2];
    if (!clock) {
      clock = createClock(runtime);
      Object.defineProperty(runtime, KEY2, { value: clock, configurable: true, enumerable: false, writable: true });
    }
    return clock;
  }

  // core/src/context-state.js
  var KEY3 = Symbol.for("gandi.fx.context.v1");
  var writable = (object, key) => {
    for (let at2 = object; at2; at2 = Object.getPrototypeOf(at2)) {
      const d = Object.getOwnPropertyDescriptor(at2, key);
      if (d) return "value" in d ? d.writable !== false : Boolean(d.set);
    }
    return Object.isExtensible(object);
  };
  function hostContextProblem(renderer, runtimes = []) {
    const gl = renderer._gl;
    if (gl.isContextLost?.()) return "context-lost";
    for (const a of Object.values(renderer._bufferInfo?.attribs || {})) if (a.buffer && gl.isBuffer && !gl.isBuffer(a.buffer)) return "host-geometry";
    for (const cache3 of Object.values(renderer._shaderManager?._shaderCache || {})) for (const shader of cache3 || []) if (shader?.program && gl.isProgram && !gl.isProgram(shader.program)) return "host-shader";
    for (const key of ["fbo", "_pickBufferInfo", "_queryBufferInfo"]) {
      const fb = renderer[key]?.framebuffer;
      if (fb && gl.isFramebuffer && !gl.isFramebuffer(fb)) return "host-framebuffer";
    }
    for (const effect of renderer._gandiShaderManager?.effectors?.values() || []) {
      const p = effect._program?.program;
      if (p && gl.isProgram && !gl.isProgram(p)) return "host-postprocessing";
    }
    for (const runtime of runtimes) for (const target of runtime.targets || []) for (const costume of target.getCostumes?.() || []) {
      const skin = renderer._allSkins?.[costume.skinId];
      if (!skin) continue;
      if (skin._texture && gl.isTexture && !gl.isTexture(skin._texture)) return "host-costume";
      for (const texture of skin._scaledMIPs || []) if (texture && gl.isTexture && !gl.isTexture(texture)) return "host-costume";
    }
    return "";
  }
  function getContextState(renderer) {
    const gl = renderer?._gl, canvas = gl?.canvas;
    if (!canvas?.addEventListener) return null;
    if (renderer[KEY3]) return renderer[KEY3];
    const owners = /* @__PURE__ */ new Set(), rebuilt = /* @__PURE__ */ new Set();
    let timer = null, notice = null, listening = false, generation = 0;
    const state2 = {
      version: 1,
      phase: "ready",
      reason: "",
      losses: 0,
      drawGuard: false,
      samplingGuard: false,
      get blocked() {
        return owners.size > 0 && this.phase !== "ready" && this.phase !== "rebuilding";
      },
      get canUpload() {
        return !gl.isContextLost?.() && (!owners.size || this.phase === "ready" || this.phase === "rebuilding");
      },
      inspect() {
        return { phase: this.phase, reason: this.reason, losses: this.losses, blocked: this.blocked, drawGuard: this.drawGuard, samplingGuard: this.samplingGuard };
      },
      retry() {
        if (!owners.size || this.phase === "ready" || gl.isContextLost?.()) return;
        clearTimeout(timer);
        this.phase = "waiting-host";
        publish();
        probe(++generation, Date.now() + 2e3);
      },
      subscribe(owner) {
        const reattached = !listening;
        owners.add(owner);
        if (!listening) {
          canvas.addEventListener("webglcontextlost", lost);
          canvas.addEventListener("webglcontextrestored", restored);
          listening = true;
        }
        installGuard("draw", "drawGuard");
        installGuard("_drawThese", "samplingGuard");
        if (gl.isContextLost?.()) {
          this.phase = "lost";
          call(owner, "lost");
          publish();
        } else if (this.phase === "needs-refresh" || reattached && this.phase !== "ready") this.retry();
        else if (this.phase !== "ready") call(owner, "changed");
        return () => {
          owners.delete(owner);
          rebuilt.delete(owner);
          if (!owners.size) {
            generation++;
            clearTimeout(timer);
            timer = null;
            canvas.removeEventListener("webglcontextlost", lost);
            canvas.removeEventListener("webglcontextrestored", restored);
            listening = false;
            notice?.remove();
            notice = null;
          }
        };
      }
    };
    const installGuard = (method, field) => {
      if (state2[field] || typeof renderer[method] !== "function" || !writable(renderer, method)) return;
      const original = renderer[method];
      renderer[method] = function(...args) {
        if (state2.blocked) return;
        return original.apply(this, args);
      };
      state2[field] = true;
    };
    const call = (owner, method) => {
      try {
        owner[method]?.(state2);
      } catch (error) {
        state2.reason = String(error?.message || error).slice(0, 500);
        return false;
      }
      return true;
    };
    const publish = () => {
      for (const owner of owners) call(owner, "changed");
      if (typeof document === "undefined") return;
      if (state2.phase === "ready" || !owners.size) {
        notice?.remove();
        notice = null;
        return;
      }
      const rect = canvas.getBoundingClientRect?.();
      if (!rect?.width || !rect.height) return;
      if (!notice) {
        notice = document.createElement("div");
        notice.dataset.gandiFxContext = "";
        notice.setAttribute("role", "status");
        Object.assign(notice.style, { position: "fixed", zIndex: "2147483100", background: "#1b1e24", color: "#e6e8ee", border: "1px solid #f0a43c", borderRadius: "6px", padding: "8px", font: '12px "Microsoft YaHei",sans-serif', boxSizing: "border-box" });
        document.body.append(notice);
      }
      notice.style.left = `${Math.max(0, rect.left + 8)}px`;
      notice.style.top = `${Math.max(0, rect.top + 8)}px`;
      notice.style.maxWidth = `${Math.max(160, Math.min(420, rect.width - 16))}px`;
      notice.textContent = state2.phase === "lost" ? "GPU \u8FDE\u63A5\u5DF2\u4E2D\u65AD\uFF0C\u6B63\u5728\u7B49\u5F85\u6062\u590D\u3002" : state2.phase === "waiting-host" || state2.phase === "rebuilding" ? "\u6B63\u5728\u7B49\u5F85\u821E\u53F0\u8D44\u6E90\u6062\u590D\u3002" : "\u821E\u53F0\u8D44\u6E90\u672A\u80FD\u6062\u590D\u3002\u8BF7\u5148\u4FDD\u5B58\u4F5C\u54C1\uFF0C\u518D\u5237\u65B0\u9875\u9762\u3002";
      if (state2.phase === "needs-refresh") {
        const retry = document.createElement("button");
        retry.textContent = "\u91CD\u8BD5\u6062\u590D";
        Object.assign(retry.style, { marginLeft: "8px", padding: "4px 8px", background: "#303640", color: "inherit", border: "1px solid #596173", borderRadius: "4px", cursor: "pointer", font: "inherit" });
        retry.onclick = () => state2.retry();
        notice.append(retry);
      }
    };
    const lost = (event) => {
      event.preventDefault();
      generation++;
      clearTimeout(timer);
      timer = null;
      rebuilt.clear();
      state2.losses++;
      state2.phase = "lost";
      state2.reason = "context-lost";
      for (const owner of [...owners]) if (owners.has(owner)) call(owner, "lost");
      publish();
    };
    const probe = (token, deadline) => {
      if (token !== generation || !owners.size) return;
      try {
        state2.reason = hostContextProblem(renderer, new Set([...owners].map((owner) => owner.runtime).filter(Boolean)));
      } catch {
        state2.reason = "host-inspection-unavailable";
      }
      if (state2.reason) {
        if (Date.now() < deadline) {
          timer = setTimeout(() => probe(token, deadline), 50);
          return;
        }
        state2.phase = "needs-refresh";
        publish();
        return;
      }
      state2.phase = "rebuilding";
      let ok = true;
      for (const owner of [...owners].sort((a, b) => (a.priority || 0) - (b.priority || 0))) if (owners.has(owner) && !rebuilt.has(owner)) {
        if (call(owner, "restored")) rebuilt.add(owner);
        else ok = false;
      }
      state2.phase = ok ? "ready" : "needs-refresh";
      if (ok) state2.reason = "";
      publish();
      renderer.dirty = true;
    };
    const restored = () => {
      state2.phase = "waiting-host";
      state2.reason = "";
      publish();
      const token = ++generation;
      timer = setTimeout(() => probe(token, Date.now() + 2e3), 0);
    };
    Object.defineProperty(renderer, KEY3, { value: state2 });
    return state2;
  }
  function watchContext(runtime, owner) {
    const state2 = getContextState(runtime?.renderer);
    return { state: state2, release: state2?.subscribe({ ...owner, runtime }) || (() => {
    }) };
  }

  // core/src/costume-sources.js
  var PREFIX = "costume-ref:";
  var costumeFullName = (c) => c?.folder ? `${String(c.folder).split("/").join("//")}//${c.name}` : c?.name;
  var costumeIs = (c, x) => c?.name === x || costumeFullName(c) === x;
  var originals = (runtime) => (runtime.targets || []).filter((t) => t.isOriginal !== false);
  function resolveCostume(runtime, source, current2) {
    let target = current2, name, assetId;
    if (source.startsWith(PREFIX)) {
      let ref2;
      try {
        ref2 = JSON.parse(decodeURIComponent(source.slice(PREFIX.length)));
      } catch {
        throw Error("\u9020\u578B\u5F15\u7528\u65E0\u6548");
      }
      const targets = originals(runtime);
      target = targets.find((t) => t.id === ref2.targetId) || targets.find((t) => ref2.stage ? t.isStage : !t.isStage && (t.getName?.() || t.sprite?.name) === ref2.targetName);
      name = ref2.costumeName;
      assetId = ref2.assetId;
    } else if (source.startsWith("costume:")) name = source.slice(8);
    else return null;
    const costumes = target?.getCostumes?.() || [];
    const costume = name === "current" && !source.startsWith(PREFIX) ? costumes[target.currentCostume] : costumes.find((c) => costumeIs(c, name)) || costumes.find((c) => assetId && (c.assetId || c.asset?.assetId) === assetId);
    if (!costume?.asset) throw Error("\u627E\u4E0D\u5230\u5F15\u7528\u7684\u89D2\u8272\u6216\u9020\u578B");
    return { target, costume };
  }

  // core/src/image-resources.js
  function getImageResources(runtime) {
    const registry = getRegistry(runtime);
    if (registry.imageResources?.version >= 4) return registry.imageResources;
    const renderer = runtime.renderer, entries = /* @__PURE__ */ new Map(), identities = /* @__PURE__ */ new WeakMap(), graphics = getContextState(renderer);
    let serial = 0, binding = null;
    let maximumTextureSize = renderer._gl.getParameter?.(renderer._gl.MAX_TEXTURE_SIZE) || 4096;
    const identity2 = (value) => {
      if (!value || typeof value !== "object") return String(value);
      if (!identities.has(value)) identities.set(value, ++serial);
      return identities.get(value);
    };
    const describe = (source, target) => {
      if (/^(data:image\/|https?:|blob:)/i.test(source)) return { key: source, url: () => source };
      if (source.startsWith("costume:") || source.startsWith("costume-ref:")) {
        const { costume } = resolveCostume(runtime, source, target);
        if (!costume?.asset) throw Error("\u627E\u4E0D\u5230\u6307\u5B9A\u9020\u578B\u56FE\u7247");
        return { key: `costume:${costume.assetId}:${identity2(costume.asset)}`, url: () => costume.asset.encodeDataURI() };
      }
      const vm = runtime.extensionManager?.vm, file = vm?.getGandiAssetsFileList?.().find((f) => f.fullName === source), asset = file && vm.getGandiAssetById(file.id)?.asset;
      if (!asset?.data) throw Error("\u56FE\u7247\u5FC5\u987B\u662F Data URL\u3001\u56FE\u7247\u7F51\u5740\u3001\u4F5C\u54C1\u6587\u4EF6\u6216 costume:\u9020\u578B\u540D");
      const mime = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml" }[source.split(".").at(-1).toLowerCase()];
      if (!mime) throw Error("\u8D44\u6E90\u4E0D\u662F\u652F\u6301\u7684\u56FE\u7247\u683C\u5F0F");
      return { key: `file:${file.id}:${identity2(asset.data)}`, revoke: true, url: () => URL.createObjectURL(new Blob([asset.data], { type: mime })) };
    };
    const upload = (resource) => {
      if (graphics && !graphics.canUpload) return false;
      return withGLState(renderer._gl, () => {
        const gl = renderer._gl, unpack = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL), flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
        try {
          gl.activeTexture(gl.TEXTURE0);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          const existing = renderer._allSkins[resource.skinId];
          if (existing) {
            if (!gl.isTexture(existing._texture)) existing._texture = null;
            renderer.updateBitmapSkin(resource.skinId, resource.pixels, 1);
          } else resource.skinId = renderer.createBitmapSkin(resource.pixels, 1);
          gl.bindTexture(gl.TEXTURE_2D, renderer._allSkins[resource.skinId].getTexture([100, 100]));
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          return true;
        } finally {
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, unpack);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
        }
      });
    };
    const restore = () => {
      maximumTextureSize = renderer._gl.getParameter(renderer._gl.MAX_TEXTURE_SIZE) || maximumTextureSize;
      for (const resource of entries.values()) if (resource.pixels && resource.refs) resource.ready = upload(resource);
      runtime.requestRedraw?.();
      renderer.dirty = true;
    };
    const manager = {
      version: 4,
      entries,
      describe,
      memory() {
        let gpuBytes = 0, pixelBytes = 0;
        for (const resource of entries.values()) {
          pixelBytes += resource.pixels?.data?.byteLength || 0;
          if (resource.skinId !== null) gpuBytes += resource.width * resource.height * 4;
        }
        return { gpuBytes, pixelBytes, count: entries.size };
      },
      acquire(source, target) {
        const descriptor = describe(source, target);
        let resource = entries.get(descriptor.key);
        if (!binding) binding = watchContext(runtime, { priority: 10, lost: () => {
          for (const resource2 of entries.values()) resource2.ready = false;
        }, restored: restore });
        if (resource) {
          resource.refs++;
          return resource;
        }
        resource = { id: `image${++serial}`, key: descriptor.key, refs: 1, ready: false, error: "", skinId: null, width: 0, height: 0 };
        entries.set(descriptor.key, resource);
        resource.promise = new Promise((resolve) => {
          const image = new Image();
          image.crossOrigin = "anonymous";
          resource.image = image;
          let settled = false, url = "";
          const finish = (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            image.onload = image.onerror = null;
            if (descriptor.revoke && url) URL.revokeObjectURL(url);
            resource.image = null;
            resolve(result);
          };
          const fail = (message, details = {}) => {
            resource.error = message;
            finish({ ok: false, error: message, ...details });
          };
          const timer = setTimeout(() => fail("\u56FE\u7247\u52A0\u8F7D\u8D85\u65F6"), 15e3);
          resource.cancel = () => {
            fail("\u56FE\u7247\u8D44\u6E90\u5DF2\u91CA\u653E");
            image.src = "";
          };
          image.onload = () => {
            try {
              if (!resource.refs) return fail("\u56FE\u7247\u8D44\u6E90\u5DF2\u91CA\u653E");
              const limit = Math.min(4096, maximumTextureSize), scale = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight));
              resource.width = Math.max(1, Math.round(image.naturalWidth * scale));
              resource.height = Math.max(1, Math.round(image.naturalHeight * scale));
              const limits = registry.getProviders("particles").map((p) => p.state?.quality?.textureMiB ?? 256), maximumMiB = limits.length ? Math.min(...limits) : 256;
              const memory = manager.memory(), usedBytes = Math.max(memory.gpuBytes, memory.pixelBytes);
              if (usedBytes + resource.width * resource.height * 4 > maximumMiB * 1048576) return fail("\u5171\u4EAB\u56FE\u7247\u7EB9\u7406\u8D85\u51FA\u5185\u5B58\u9884\u7B97\uFF0C\u8BF7\u91CA\u653E\u672A\u4F7F\u7528\u8D44\u6E90\u6216\u63D0\u9AD8\u7EB9\u7406\u9884\u7B97", { reason: "texture-budget", maximumMiB, usedBytes });
              const canvas = document.createElement("canvas");
              canvas.width = resource.width;
              canvas.height = resource.height;
              const context = canvas.getContext("2d");
              context.drawImage(image, 0, 0, canvas.width, canvas.height);
              resource.pixels = context.getImageData(0, 0, canvas.width, canvas.height);
              resource.ready = upload(resource);
              finish({ ok: true, id: resource.id, width: resource.width, height: resource.height });
              runtime.requestRedraw?.();
              renderer.dirty = true;
            } catch (error) {
              fail(error.message);
            }
          };
          image.onerror = () => fail("\u56FE\u7247\u89E3\u7801\u5931\u8D25\u6216\u8DE8\u57DF\u8BBF\u95EE\u88AB\u62D2\u7EDD");
          try {
            url = descriptor.url();
            image.src = url;
          } catch (error) {
            fail(error.message);
          }
        });
        return resource;
      },
      release(resource) {
        if (!resource || resource.refs <= 0) return;
        resource.refs--;
        if (!resource.refs) {
          resource.cancel?.();
          if (resource.skinId !== null) renderer.destroySkin(resource.skinId);
          if (entries.get(resource.key) === resource) entries.delete(resource.key);
          resource.skinId = null;
          resource.ready = false;
          resource.pixels = null;
        }
        if (!entries.size && binding) {
          binding.release();
          binding = null;
        }
      },
      texture(resource) {
        return resource?.ready ? renderer._allSkins[resource.skinId]?.getTexture([100, 100]) || null : null;
      },
      inspect() {
        return [...entries.values()].map(({ id, refs, ready, error, width, height, skinId, pixels }) => ({ id, refs, ready, error, width, height, gpuBytes: skinId !== null ? width * height * 4 : 0, pixelBytes: pixels?.data?.byteLength || 0 }));
      }
    };
    registry.imageResources = manager;
    return manager;
  }

  // core/src/gpu-timer.js
  var GpuTimer = class {
    constructor(gl) {
      this.gl = gl;
      this.ext = gl.getExtension?.("EXT_disjoint_timer_query_webgl2");
      this.pending = [];
      this.frame = null;
      this.serial = 0;
      this.last = null;
      this.disjoint = 0;
      this.lost = false;
    }
    beginFrame(enabled) {
      if (this.frame) {
        this.frame.closed = true;
        this.frame.skipped++;
      }
      this.poll();
      this.serial++;
      this.frame = null;
      if (enabled && this.ext && !this.lost && this.serial % 10 === 1) this.frame = { id: this.serial, pending: 0, calls: 0, skipped: 0, ms: 0, closed: false };
    }
    measure(callback) {
      const frame = this.frame, gl = this.gl, ext = this.ext;
      if (!frame || this.pending.length >= 256 || gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) {
        if (frame) frame.skipped++;
        return callback();
      }
      const query = gl.createQuery();
      if (!query) {
        frame.skipped++;
        return callback();
      }
      frame.calls++;
      frame.pending++;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      try {
        return callback();
      } finally {
        gl.endQuery(ext.TIME_ELAPSED_EXT);
        this.pending.push({ query, frame });
      }
    }
    endFrame() {
      if (this.frame) {
        this.frame.closed = true;
        if (!this.frame.pending) this.last = { ...this.frame, complete: !this.frame.skipped };
      }
      this.frame = null;
    }
    poll() {
      if (!this.ext || this.lost || !this.pending.length) return;
      const gl = this.gl;
      if (gl.getParameter(this.ext.GPU_DISJOINT_EXT)) {
        for (const entry of this.pending) gl.deleteQuery(entry.query);
        this.pending = [];
        this.last = null;
        this.disjoint++;
        return;
      }
      while (this.pending.length) {
        const { query, frame } = this.pending[0];
        if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
        frame.ms += gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
        frame.pending--;
        gl.deleteQuery(query);
        this.pending.shift();
        if (frame.closed && !frame.pending && (!this.last || frame.id >= this.last.id)) this.last = { ...frame, complete: !frame.skipped };
      }
    }
    inspect() {
      this.poll();
      return { supported: Boolean(this.ext), milliseconds: this.last?.ms ?? null, complete: this.last?.complete ?? false, calls: this.last?.calls || 0, skipped: this.last?.skipped || 0, pending: this.pending.length, disjoint: this.disjoint };
    }
    contextLost() {
      this.lost = true;
      this.pending = [];
      this.last = null;
      this.frame = null;
    }
    contextRestored() {
      this.lost = false;
      this.ext = this.gl.getExtension("EXT_disjoint_timer_query_webgl2");
    }
    dispose() {
      if (!this.lost) for (const { query } of this.pending) this.gl.deleteQuery(query);
      this.pending = [];
      this.frame = null;
    }
  };

  // core/src/draw-bridge.js
  var BRIDGE = Symbol.for("gandi.fx.draw.v1");
  var replaceable = (object, key) => {
    for (let at2 = object; at2; at2 = Object.getPrototypeOf(at2)) {
      const d = Object.getOwnPropertyDescriptor(at2, key);
      if (d) return "value" in d ? d.writable !== false : Boolean(d.set);
    }
    return Object.isExtensible(object);
  };
  var addNativeDraw = (bridge, renderer) => {
    bridge.interceptSupported ??= true;
    bridge.drawOriginal ||= (ids, mode, projection, opts) => {
      const saved = [];
      for (const id of ids) {
        const draw = bridge.entries.get(id);
        if (draw) {
          saved.push([id, draw]);
          bridge.entries.delete(id);
        }
      }
      try {
        return renderer._drawThese(ids, mode, projection, opts);
      } finally {
        for (const [id, draw] of saved) if (!bridge.entries.has(id)) bridge.entries.set(id, draw);
      }
    };
    return bridge;
  };
  function getDrawBridge(renderer) {
    if (renderer[BRIDGE]) return addNativeDraw(renderer[BRIDGE], renderer);
    const entries = /* @__PURE__ */ new Map(), beforeDraw = /* @__PURE__ */ new Set(), afterDraw = /* @__PURE__ */ new Map(), layouts = /* @__PURE__ */ new Set();
    const original = renderer._drawThese, originalDraw = renderer.draw;
    if (typeof originalDraw !== "function" || !replaceable(renderer, "draw")) throw new Error("\u5BBF\u4E3B\u672A\u63D0\u4F9B\u53EF\u7528\u7684\u7ED8\u5236\u8C03\u5EA6\u5165\u53E3");
    const bridge = {
      entries,
      depth: 0,
      beforeDraw,
      layoutSupported: false,
      interceptSupported: typeof original === "function" && replaceable(renderer, "_drawThese"),
      register(id, draw) {
        entries.set(id, draw);
        return () => {
          if (entries.get(id) === draw) entries.delete(id);
        };
      },
      before(callback) {
        beforeDraw.add(callback);
        return () => beforeDraw.delete(callback);
      },
      after(callback, priority = 0) {
        afterDraw.set(callback, priority);
        return () => afterDraw.delete(callback);
      },
      layout(callback) {
        layouts.add(callback);
        return () => layouts.delete(callback);
      }
    };
    let afterOrder = null;
    const after = bridge.after;
    bridge.after = (callback, priority = 0) => {
      afterOrder = null;
      const off = after(callback, priority);
      return () => {
        afterOrder = null;
        return off();
      };
    };
    const afterList = () => afterOrder || (afterOrder = [...afterDraw].sort((a, b) => a[1] - b[1]).map(([callback]) => callback));
    renderer.draw = function(...args) {
      for (const callback of beforeDraw) callback();
      bridge.depth++;
      const redraw = this.dirty || this.peDirty || this.layerManager?.needResort;
      try {
        const result = originalDraw.apply(this, args);
        if (redraw && afterDraw.size) {
          const list = afterList();
          for (let i = 0; i < list.length; i++) list[i]();
        }
        return result;
      } finally {
        bridge.depth--;
      }
    };
    const manager = renderer.layerManager;
    if (manager && typeof manager.getSortedDrawListAndUpdateSeparators === "function" && typeof manager.refreshShaderSeparators === "function" && replaceable(manager, "getSortedDrawListAndUpdateSeparators") && replaceable(manager, "refreshShaderSeparators")) {
      bridge.layoutSupported = true;
      const sorted = manager.getSortedDrawListAndUpdateSeparators, refresh = manager.refreshShaderSeparators;
      manager.getSortedDrawListAndUpdateSeparators = function(...args) {
        const list = sorted.apply(this, args);
        for (const callback of layouts) callback(list);
        return list;
      };
      manager.refreshShaderSeparators = function(list, ...args) {
        const result = refresh.call(this, list, ...args);
        for (const callback of layouts) callback(list);
        return result;
      };
    }
    if (bridge.interceptSupported) renderer._drawThese = function(drawables, mode, projection, opts = {}) {
      if (!entries.size) return original.call(this, drawables, mode, projection, opts);
      const start = Math.max(0, opts.startIndex ?? 0), end = Math.min(drawables.length, opts.endIndex ?? drawables.length);
      let runOpts = null, customOpts = null;
      for (let cursor = start; cursor < end; ) {
        const custom = entries.has(drawables[cursor]), begin = cursor++;
        while (cursor < end && entries.has(drawables[cursor]) === custom) cursor++;
        if (!custom) {
          if (begin === start && cursor === end) {
            original.call(this, drawables, mode, projection, opts);
            break;
          }
          runOpts ||= Object.assign({}, opts);
          runOpts.startIndex = begin;
          runOpts.endIndex = cursor;
          original.call(this, drawables, mode, projection, runOpts);
          continue;
        }
        const pass = opts.fxPass || (bridge.depth && mode === "default" && drawables === this._drawList && !opts.extraUniforms && !opts.filter ? "color" : null);
        if (!pass) continue;
        this._doExitDrawRegion?.();
        withGLState(this._gl, (scope) => {
          const options = customOpts ||= Object.assign({}, opts);
          options.fxGLState = scope;
          for (let i = begin; i < cursor; i++) {
            const id = drawables[i];
            if (opts.filter && !opts.filter(id)) continue;
            if (!this._allDrawables[id]?.getVisible() && !opts.ignoreVisibility) continue;
            try {
              entries.get(id)?.(projection, pass, options);
            } finally {
              scope.restore();
              this._regionId = null;
            }
          }
        }, opts.fxGLState);
      }
    };
    Object.defineProperty(renderer, BRIDGE, { value: bridge });
    return addNativeDraw(bridge, renderer);
  }

  // particles/src/draw-order.js
  function layoutParticles(list, entries, targets, start, end, separator) {
    if (!entries.length) return separator;
    const proxies = /* @__PURE__ */ new Set();
    for (const e of entries) proxies.add(e.drawableID);
    const positions = /* @__PURE__ */ new Map();
    for (let i = 0; i < list.length; i++) positions.set(list[i], i);
    const base = [], index = /* @__PURE__ */ new Map();
    for (const id of list) if (!proxies.has(id)) {
      index.set(id, base.length);
      base.push(id);
    }
    let first = 0, last = 0, boundary = 0;
    for (const id of base) {
      const at2 = positions.get(id);
      if (at2 < start) first++;
      if (at2 < end) last++;
      if (at2 < separator) boundary++;
    }
    const byId = /* @__PURE__ */ new Map(), byName = /* @__PURE__ */ new Map();
    for (const t of targets) {
      byId.set(t.id, t);
      const name = t.getName?.();
      if (name !== void 0 && !byName.has(name)) byName.set(name, t);
    }
    const buckets = /* @__PURE__ */ new Map();
    for (const entry of entries) {
      if (!positions.has(entry.drawableID)) continue;
      const order = entry.simulation.config.order, target = byId.get(order.targetId) || (!order.targetId && order.targetName ? byName.get(order.targetName) : void 0);
      const anchor = target ? index.get(target.drawableID) : void 0;
      let slot = order.mode === "back" ? first : last;
      if (anchor !== void 0 && (order.mode === "before" || order.mode === "after")) slot = Math.max(first, Math.min(last, anchor + (order.mode === "after" ? 1 : 0)));
      let shaded = slot < boundary;
      if (slot === boundary) shaded = separator === Infinity || Boolean(target && positions.get(target.drawableID) < separator && order.mode === "after");
      if (order.mode === "overlay") shaded = false;
      entry.shaded = shaded;
      let bucket = buckets.get(slot);
      if (!bucket) {
        bucket = [];
        buckets.set(slot, bucket);
      }
      bucket.push({ id: entry.drawableID, shaded });
    }
    const next = [];
    let split = 0;
    for (let i = 0; i <= base.length; i++) {
      const bucket = buckets.get(i);
      if (bucket) {
        if (bucket.length > 1) bucket.sort((a, b) => Number(b.shaded) - Number(a.shaded));
        for (const item of bucket) {
          next.push(item.id);
          if (item.shaded) split++;
        }
      }
      if (i < base.length) {
        next.push(base[i]);
        if (i < boundary) split++;
      }
    }
    list.length = next.length;
    for (let i = 0; i < next.length; i++) list[i] = next[i];
    return separator === Infinity ? Infinity : split;
  }

  // particles/src/fire-appearance.js
  var FIRE_FRAMES = 32;
  var FIRE_COLUMNS = 8;
  var FIRE_ROWS = 4;
  var builtinFire = (appearance) => appearance.primitive === "flame" && !appearance.source && !appearance.videoTargetId && !appearance.videoTargetName;
  var fireAppearance = (appearance) => builtinFire(appearance) ? { ...appearance, columns: FIRE_COLUMNS, rows: FIRE_ROWS } : appearance;
  var clamp2 = (x) => Math.max(0, Math.min(1, x));
  var smooth = (a, b, x) => {
    const t = clamp2((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  var hash = (x, y) => {
    const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return n - Math.floor(n);
  };
  var noise = (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), u = smooth(0, 1, x - ix), v = smooth(0, 1, y - iy);
    return (hash(ix, iy) * (1 - u) + hash(ix + 1, iy) * u) * (1 - v) + (hash(ix, iy + 1) * (1 - u) + hash(ix + 1, iy + 1) * u) * v;
  };
  var fbm = (x, y) => 0.57 * noise(x, y) + 0.28 * noise(x * 2.07 + 13, y * 2.07) + 0.15 * noise(x * 4.13, y * 4.13 + 7);
  var atlasURL;
  function fireAtlasURL() {
    if (atlasURL) return atlasURL;
    const tile = 128, canvas = document.createElement("canvas");
    canvas.width = tile * FIRE_COLUMNS;
    canvas.height = tile * FIRE_ROWS;
    const ctx = canvas.getContext("2d"), pixels = ctx.createImageData(canvas.width, canvas.height);
    for (let frame = 0; frame < FIRE_FRAMES; frame++) {
      const phase = frame / FIRE_FRAMES * Math.PI * 2;
      const sx = Math.cos(phase) * 0.7, sy = Math.sin(phase) * 0.7;
      for (let py = 0; py < tile; py++) for (let px = 0; px < tile; px++) {
        const x = (px + 0.5) / tile * 2 - 1, v = (py + 0.5) / tile, y = v * 2 - 1;
        const n = fbm(x * 3.5 + sx, y * 4 + sy);
        const fine = noise(x * 11 + sx * 3, y * 13 - phase * 1.5);
        const center = 0.19 * Math.sin(phase + v * 6) * (1 - v) + 0.11 * (n - 0.5);
        const width = (0.03 + 0.47 * Math.pow(v, 0.7)) * (0.85 + 0.3 * n);
        const d = Math.abs(x - center) / width;
        const edge = 1 - smooth(0.6, 0.9, d + (fine - 0.5) * 0.3);
        const tip = smooth(0.02, 0.15 + (n - 0.5) * 0.14, v);
        const base = 1 - smooth(0.68, 0.98, v);
        const alpha = edge * tip * base * (0.7 + 0.3 * fine);
        const at2 = ((Math.floor(frame / FIRE_COLUMNS) * tile + py) * canvas.width + frame % FIRE_COLUMNS * tile + px) * 4;
        pixels.data[at2] = pixels.data[at2 + 1] = pixels.data[at2 + 2] = 255;
        pixels.data[at2 + 3] = Math.round(clamp2(alpha) * 255);
      }
    }
    ctx.putImageData(pixels, 0, 0);
    atlasURL = canvas.toDataURL("image/png");
    return atlasURL;
  }

  // core/src/shader-check.js
  var SHADER_LIMIT = 8192;
  var FOR_OK = /^for\s*\(\s*int\s+([A-Za-z_]\w*)\s*=\s*-?\d+\s*;\s*\1\s*(<|<=)\s*(\d+)\s*;\s*(?:\1\s*\+\+|\+\+\s*\1|\1\s*\+=\s*[1-9]\d*)\s*\)/;
  var lintUserShader = (code, entry, entryText) => {
    const text = String(code ?? "");
    if (text.length > SHADER_LIMIT) return { line: 1, message: `\u7740\u8272\u5668\u6700\u957F ${SHADER_LIMIT / 1024}KB` };
    const lines = text.split("\n");
    const bare = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, "");
    const bareLines = bare.split("\n");
    const checks = [
      [/#/, "\u4E0D\u80FD\u5199 # \u5F00\u5934\u7684\u9884\u5904\u7406\u6307\u4EE4"],
      [/\b(uniform|layout|attribute|varying|buffer|shared)\b/, "\u4E0D\u80FD\u58F0\u660E uniform / layout \u4E4B\u7C7B\uFF08\u8981\u7528\u7684\u5916\u58F3\u91CC\u90FD\u7ED9\u4E86\uFF09"],
      [/^\s*(in|out|inout)\s+\w+\s+\w+\s*;/, "\u4E0D\u80FD\u58F0\u660E\u8F93\u5165\u8F93\u51FA"],
      [/\b(while|do)\b/, "\u4E0D\u80FD\u7528 while / do\uFF08\u5FAA\u73AF\u8BF7\u7528 for\uFF0C\u6B21\u6570\u5199\u6B7B\uFF09"],
      [/\bgl_\w*/, "\u4E0D\u80FD\u7528 gl_ \u5F00\u5934\u7684\u5185\u7F6E\u53D8\u91CF"],
      [/\b_?webgl_\w*/, "\u4E0D\u80FD\u7528 webgl_ \u5F00\u5934\u7684\u540D\u5B57"],
      [/\bmain\s*\(/, `\u4E0D\u7528\u5199 main\uFF0C\u5199 ${entryText} \u5C31\u884C`]
    ];
    for (const [re, message] of checks)
      for (let k = 0; k < bareLines.length; k++) if (re.test(bareLines[k])) return { line: k + 1, message };
    for (let k = 0; k < bareLines.length; k++) {
      const line = bareLines[k];
      let idx = line.search(/\bfor\s*\(/);
      while (idx >= 0) {
        const m = FOR_OK.exec(line.slice(idx));
        if (!m) return { line: k + 1, message: "for \u53EA\u80FD\u5199\u6210 for (int i = 0; i < 16; i++) \u8FD9\u6837\uFF0C\u6B21\u6570\u662F\u5E38\u6570" };
        if (Number(m[3]) > 64) return { line: k + 1, message: "for \u6700\u591A\u5FAA\u73AF 64 \u6B21" };
        const next = line.slice(idx + 3).search(/\bfor\s*\(/);
        idx = next < 0 ? -1 : idx + 3 + next;
      }
    }
    if (!entry.test(bare)) return { line: lines.length, message: `\u8981\u6709\u4E00\u4E2A ${entryText} \u51FD\u6570` };
    return null;
  };
  var parseShaderLog = (log) => String(log || "").split("\n").map((l) => {
    const m = /ERROR:\s*\d+:(\d+):\s*(.*)$/.exec(l.trim());
    return m ? { line: Number(m[1]), message: m[2].trim() } : null;
  }).filter(Boolean);
  var QUARANTINE_KEY = "gandi.particles.shaderQuarantine";
  var hashCode = (text) => {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  };
  var quarantine = null;
  var readQuarantine = () => {
    if (!quarantine) {
      try {
        quarantine = new Set(JSON.parse(globalThis.localStorage?.getItem(QUARANTINE_KEY) || "[]"));
      } catch {
        quarantine = /* @__PURE__ */ new Set();
      }
    }
    return quarantine;
  };
  var shaderQuarantined = (code) => readQuarantine().has(hashCode(String(code)));
  var quarantineShader = (code) => {
    try {
      const set2 = readQuarantine();
      set2.add(hashCode(String(code)));
      quarantine = set2;
      globalThis.localStorage?.setItem(QUARANTINE_KEY, JSON.stringify([...set2].slice(-64)));
    } catch {
    }
  };
  var releaseShader = (code) => {
    try {
      const set2 = readQuarantine();
      set2.delete(hashCode(String(code)));
      globalThis.localStorage?.setItem(QUARANTINE_KEY, JSON.stringify([...set2]));
    } catch {
    }
  };

  // particles/src/shader-templates.js
  var SHADER_TEMPLATES = [
    { id: "dot", name: "\u5706\u70B9", description: "\u548C\u9ED8\u8BA4\u300C\u67D4\u5149\u300D\u5DEE\u4E0D\u591A\uFF0C\u4ECE\u8FD9\u91CC\u6539\u8D77", code: `// \u4E00\u9897\u67D4\u548C\u7684\u5706\u70B9\uFF1A\u8D8A\u9760\u8FB9\u8D8A\u6DE1
vec4 look(Particle p) {
    float d = length(p.local);
    float a = 1.0 - smoothstep(0.0, 1.0, d);
    return vec4(p.color.rgb, p.color.a * a * a);
}
` },
    { id: "texture", name: "\u8D34\u56FE", description: "\u753B\u5916\u89C2\u91CC\u9009\u7684\u8D34\u56FE\uFF0C\u518D\u4E58\u4E0A\u7C92\u5B50\u989C\u8272", code: `// sampleMain(uv) \u8BFB\u5916\u89C2\u91CC\u9009\u7684\u8D34\u56FE\uFF08\u6CA1\u9009\u8D34\u56FE\u65F6\u662F\u767D\u8272\uFF09
vec4 look(Particle p) {
    vec4 t = sampleMain(p.uv);
    return vec4(t.rgb * p.color.rgb, t.a * p.color.a);
}
` },
    { id: "ring", name: "\u6269\u6563\u5149\u73AF", description: "\u968F\u5BFF\u547D\u53D8\u5927\u3001\u53D8\u6DE1\u7684\u4E00\u5708", code: `vec4 look(Particle p) {
    float r = mix(0.2, 0.9, p.progress);
    float ring = abs(length(p.local) - r);
    float a = smoothstep(0.12, 0.0, ring) * (1.0 - p.progress);
    return vec4(p.color.rgb, a * p.color.a);
}
` },
    { id: "rainbow", name: "\u5F69\u8679", description: "\u6BCF\u9897\u7684\u989C\u8272\u968F\u65F6\u95F4\u8F6C", code: `vec4 look(Particle p) {
    float d = length(p.local);
    vec3 c = hsv2rgb(vec3(p.seed + time * 0.3 + d * 0.5, 0.7, 1.0));
    float a = 1.0 - smoothstep(0.3, 1.0, d);
    return vec4(c, a * p.color.a);
}
` },
    { id: "star", name: "\u95EA\u70C1\u661F", description: "\u4E94\u89D2\u661F\uFF0C\u4E00\u95EA\u4E00\u95EA", code: `vec4 look(Particle p) {
    float star = 1.0 - smoothstep(-0.02, 0.04, sdStar(p.local, 0.55));
    float twinkle = 0.6 + 0.4 * sin(time * 10.0 + p.seed * 40.0);
    float core = exp(-dot(p.local, p.local) * 8.0);
    return vec4(p.color.rgb + core * 0.5, (star * twinkle + core * 0.6) * p.color.a);
}
` },
    { id: "smoke", name: "\u70DF", description: "\u566A\u58F0\u505A\u7684\u4E00\u56E2\u70DF\uFF0C\u8FB9\u7F18\u4E0D\u89C4\u5219", code: `vec4 look(Particle p) {
    vec2 q = p.local * 1.6 + vec2(p.seed * 10.0, -time * 0.4);
    float n = fbm(q) * 0.5 + 0.5;
    float d = length(p.local);
    float a = smoothstep(1.0, 0.2, d + (1.0 - n) * 0.6);
    return vec4(mix(p.color.rgb * 0.6, p.color.rgb, n), a * p.color.a * (1.0 - p.progress));
}
` },
    { id: "flame", name: "\u706B\u82D7", description: "\u5F80\u4E0A\u7A9C\u7684\u4E00\u7C07\u706B\uFF0C\u989C\u8272\u5199\u5728\u4EE3\u7801\u91CC", code: `vec4 look(Particle p) {
    vec2 q = vec2(p.local.x, p.local.y + 0.3);
    float n = fbm(vec2(q.x * 2.0, q.y * 2.0 - time * 3.0) + p.seed * 7.0);
    float shape = 1.0 - length(vec2(q.x * 1.6, q.y * 0.9)) + n * 0.45;
    float heat = clamp(shape * 1.8, 0.0, 1.0);
    vec3 c = mix(vec3(0.8, 0.1, 0.0), vec3(1.0, 0.9, 0.4), heat);
    float edge = 1.0 - smoothstep(0.6, 1.0, length(p.local));
    return vec4(c, smoothstep(0.0, 0.25, shape) * edge * p.color.a);
}
` },
    { id: "dissolve", name: "\u6EB6\u89E3", description: "\u8D34\u56FE\u968F\u5BFF\u547D\u88AB\u566A\u58F0\u4E00\u70B9\u70B9\u5403\u6389\uFF0C\u7F3A\u53E3\u53D1\u4EAE", code: `vec4 look(Particle p) {
    vec4 base = sampleMain(p.uv);
    float n = noise(p.uv * 8.0 + p.seed * 13.0) * 0.5 + 0.5;
    float cut = p.progress;
    if (n < cut) {
        return vec4(0.0);
    }
    float edge = smoothstep(cut + 0.08, cut, n);
    vec3 c = mix(base.rgb * p.color.rgb, vec3(1.0, 0.6, 0.1), edge);
    return vec4(c, base.a * p.color.a);
}
` },
    { id: "plasma", name: "\u7B49\u79BB\u5B50", description: "\u51E0\u9053\u6B63\u5F26\u6CE2\u53E0\u51FA\u6765\u7684\u6D41\u52A8\u8272\u5F69", code: `vec4 look(Particle p) {
    vec2 q = p.local * 3.0;
    float v = sin(q.x + time * 2.0) + sin(q.y * 1.3 - time * 1.7) + sin(length(q) * 2.0 - time * 3.0 + p.seed * 6.28);
    vec3 c = 0.5 + 0.5 * cos(vec3(0.0, 2.1, 4.2) + v + time);
    float a = 1.0 - smoothstep(0.7, 1.0, length(p.local));
    return vec4(c, a * p.color.a);
}
` },
    { id: "bubble", name: "\u6CE1\u6CE1", description: "\u900F\u660E\u7684\u6CE1\u6CE1\uFF1A\u4E00\u5708\u5F69\u8272\u8FB9\u3001\u4E00\u4E2A\u9AD8\u5149", code: `vec4 look(Particle p) {
    float d = length(p.local);
    if (d > 1.0) {
        return vec4(0.0);
    }
    float rim = smoothstep(0.75, 1.0, d) * (1.0 - smoothstep(0.95, 1.0, d));
    vec2 h = p.local - vec2(-0.35, 0.35);
    float shine = exp(-dot(h, h) * 30.0);
    vec3 film = hsv2rgb(vec3(d * 0.8 + p.seed + time * 0.1, 0.5, 1.0));
    return vec4(film + shine, (rim * 0.8 + shine + 0.05) * p.color.a);
}
` },
    { id: "cells", name: "\u7EC6\u80DE", description: "\u6C83\u7F57\u8BFA\u4F0A\u566A\u58F0\uFF1A\u4E00\u683C\u4E00\u683C\u7684\u7EB9\u7406", code: `vec4 look(Particle p) {
    float v = voronoi(p.local * 3.0 + vec2(p.seed * 9.0, time * 0.5));
    float d = length(p.local);
    float a = (1.0 - smoothstep(0.6, 1.0, d)) * smoothstep(0.05, 0.25, v);
    return vec4(p.color.rgb * (0.6 + v), a * p.color.a);
}
` },
    { id: "haze", name: "\u70ED\u6D6A", description: "\u628A\u540E\u9762\u7684\u753B\u9762\u626D\u4E00\u626D\uFF08\u6DF7\u5408\u65B9\u5F0F\u4F1A\u6362\u6210\u300C\u626D\u66F2\u300D\uFF09", blend: "distort", code: `// behind(\u504F\u79FB) \u8BFB\u7C92\u5B50\u540E\u9762\u7684\u753B\u9762\uFF1Bdistortion \u662F\u5916\u89C2\u91CC\u7684\u300C\u626D\u66F2\u5F3A\u5EA6\u300D
vec4 look(Particle p) {
    float d = length(p.local);
    float edge = 1.0 - smoothstep(0.4, 1.0, d);
    vec2 wave = vec2(noise(p.uv * 5.0 + vec2(0.0, time * 3.0)), noise(p.uv * 5.0 + vec2(7.0, time * 3.0)));
    vec4 bg = behind(wave * distortion * edge);
    return vec4(bg.rgb, bg.a * edge * p.color.a);
}
` },
    { id: "param", name: "\u7528\u6548\u679C\u53C2\u6570", description: "param(0) \u662F\u6548\u679C\u7684\u7B2C\u4E00\u4E2A\u53C2\u6570\uFF1A\u62FF\u5B83\u8C03\u4EAE\u5EA6", code: `// \u6548\u679C\u53C2\u6570\u6309\u987A\u5E8F\u662F param(0)\u3001param(1)\u2026\u2026\uFF08\u5F00\u5173\u662F 0 \u6216 1\uFF0C\u989C\u8272\u53C2\u6570\u8BFB\u4E0D\u5230\uFF09
vec4 look(Particle p) {
    float bright = param(0);
    float d = length(p.local);
    float a = 1.0 - smoothstep(0.2, 1.0, d);
    return vec4(p.color.rgb * (1.0 + bright), a * p.color.a);
}
` }
  ];
  var shaderTemplate = (id) => SHADER_TEMPLATES.find((t) => t.id === id) || SHADER_TEMPLATES[0];

  // particles/src/shaders.js
  var SHADER_EXTRA_STRIDE = 12;
  var shaderVertex = () => VERTEX.replace("layout(location=4) in vec4 a_join;", `layout(location=4) in vec4 a_join;
layout(location=5) in vec4 a_custom;
layout(location=6) in vec4 a_extra;
layout(location=7) in vec4 a_motion;
flat out vec4 v_custom;flat out vec4 v_extra;flat out vec4 v_motion;`).replace("void main(){", "void main(){\n    v_custom=a_custom;v_extra=a_extra;v_motion=a_motion;");
  var SHELL_API = `
struct Particle {
    vec2 uv;        // \u7C92\u5B50\u65B9\u5757\u91CC\u7684\u4F4D\u7F6E 0..1\uFF08\u5DE6\u4E0B 0,0\uFF09
    vec2 local;     // \u4EE5\u4E2D\u5FC3\u4E3A\u539F\u70B9 -1..1
    vec4 color;     // \u8FD9\u9897\u7C92\u5B50\u73B0\u5728\u7684\u989C\u8272\uFF08\u968F\u5BFF\u547D\u7684\u989C\u8272\u3001\u8BBE\u7F6E\u5C5E\u6027\u3001\u900F\u660E\u5EA6\u90FD\u7B97\u8FDB\u53BB\u4E86\uFF09\uFF0Crgb 0..1\u3001a \u900F\u660E\u5EA6
    float progress; // \u5BFF\u547D\u8D70\u5230\u54EA 0..1
    float age;      // \u6D3B\u4E86\u51E0\u79D2
    float life;     // \u4E00\u5171\u80FD\u6D3B\u51E0\u79D2
    float seed;     // \u8FD9\u9897\u7C92\u5B50\u81EA\u5DF1\u7684\u968F\u673A\u6570 0..1\uFF0C\u4E00\u8F88\u5B50\u4E0D\u53D8
    float size;     // \u5927\u5C0F\uFF08\u50CF\u7D20\uFF09
    vec2 velocity;  // \u901F\u5EA6\uFF08\u50CF\u7D20/\u79D2\uFF0C\u821E\u53F0\u65B9\u5411\uFF09
    vec4 custom;    // \u58F0\u660E\u4E3A\u300C\u7ED9\u7740\u8272\u5668\u300D\u7684\u5C5E\u6027\uFF08\u524D 4 \u4E2A\uFF09
    float frame;    // \u5E8F\u5217\u5E27\u7B2C\u51E0\u5E27
};
uniform float u_time;
uniform vec4 u_userParams[4];
uniform vec2 u_resolution;
uniform sampler2D u_scene;uniform vec4 u_sceneRect;uniform float u_distort;
#define time u_time
#define distortion u_distort
// \u7C92\u5B50\u540E\u9762\u7684\u753B\u9762\uFF08\u53EA\u6709\u6DF7\u5408\u65B9\u5F0F\u662F\u300C\u626D\u66F2\u300D\u65F6\u6709\uFF1Boffset \u662F\u50CF\u7D20\u504F\u79FB\uFF09
vec4 behind(vec2 offset){
    if(u_sceneRect.z<1.)return vec4(0.);
    vec4 t=texture(u_scene,clamp((gl_FragCoord.xy+offset-u_sceneRect.xy)/u_sceneRect.zw,0.,1.));
    return vec4(t.rgb/max(t.a,.00001),t.a);
}
float param(int i){return u_userParams[i/4][i-(i/4)*4];}
vec4 sampleMain(vec2 uv){
    vec2 cell=floor(v_cell+.5);
    vec4 t=u_hasTexture==1?texture(u_texture,clamp((cell+vec2(uv.x,1.-uv.y))/u_atlas,cell/u_atlas+u_texel*.5,(cell+1.)/u_atlas-u_texel*.5)):vec4(1.);
    return u_hasTexture==1?vec4(t.rgb/max(t.a,.00001),t.a):t;
}
float hash21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x),f.y)*2.-1.;}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*noise(p);p=p*2.03+vec2(17.1,3.7);a*=.5;}return v;}
float voronoi(vec2 p){vec2 i=floor(p),f=fract(p);float d=8.;
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y),o=vec2(hash21(i+g),hash21(i+g+19.7));d=min(d,length(g+o-f));}return d;}
vec3 hsv2rgb(vec3 c){vec3 p=abs(fract(c.xxx+vec3(1.,2./3.,1./3.))*6.-3.);return c.z*mix(vec3(1.),clamp(p-1.,0.,1.),c.y);}
vec3 rgb2hsv(vec3 c){vec4 K=vec4(0.,-1./3.,2./3.,-1.);vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g));
    vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r));float d=q.x-min(q.w,q.y);return vec3(abs(q.z+(q.w-q.y)/(6.*d+1e-10)),d/(q.x+1e-10),q.x);}
float sdCircle(vec2 p,float r){return length(p)-r;}
float sdBox(vec2 p,vec2 b){vec2 d=abs(p)-b;return length(max(d,0.))+min(max(d.x,d.y),0.);}
float sdStar(vec2 p,float r){const float an=3.14159265/5.,en=3.14159265/2.4;vec2 acs=vec2(cos(an),sin(an)),ecs=vec2(cos(en),sin(en));
    float bn=mod(atan(p.x,p.y),2.*an)-an;p=length(p)*vec2(cos(bn),abs(sin(bn)));p-=r*acs;p+=ecs*clamp(-dot(p,ecs),0.,r*acs.y/ecs.y);return length(p)*sign(p.x);}
`;
  var shellFragment = (code) => {
    const head = FRAGMENT.slice(0, FRAGMENT.indexOf("vec2 cellUV("));
    return `${head}flat in vec4 v_custom;flat in vec4 v_extra;flat in vec4 v_motion;
${SHELL_API}
#line 1
${code}
void main(){
    Particle p;
    p.uv=vec2(v_local.x*.5+.5,v_local.y*.5+.5);p.local=v_local;p.color=v_color;
    p.progress=v_extra.x;p.age=v_extra.y;p.seed=v_extra.z;p.size=v_extra.w;
    p.velocity=v_motion.xy;p.life=v_motion.z;p.frame=v_motion.w;p.custom=v_custom;
    vec4 c=look(p);
    c=clamp(c,0.,64.);c.a=clamp(c.a*u_gain,0.,1.);
    if(u_regionMode!=0){
        if(u_regionMode<0||any(lessThan(v_regionUV,vec2(0.)))||any(greaterThanEqual(v_regionUV,vec2(1.))))discard;
        c.a*=step(max(u_regionThreshold,1./255.),texture(u_regionTexture,v_regionUV).a);
    }
    if(u_pass==1)outColor=u_material*c.a;
    else if(u_pass==2)outColor=vec4(c.rgb*u_glow*c.a,c.a);
    else if(u_pass==3)outColor=vec4(.5*c.a,.5*c.a,c.a,c.a);
    else outColor=vec4(c.rgb*c.a*u_emissive,c.a);
}`;
  };
  var buildShader = (code) => ({ vertex: shaderVertex(), fragment: shellFragment(code) });
  var lintShader = (code) => lintUserShader(code, /\bvec4\s+look\s*\(\s*Particle\s+\w+\s*\)/, "vec4 look(Particle p)");
  var compileLookProgram = (gl, code, cache3) => {
    if (cache3.has(code)) {
      return cache3.get(code);
    }
    let result;
    const lint = lintShader(code);
    if (lint) {
      result = { error: [lint] };
    } else {
      const { vertex, fragment } = buildShader(code);
      try {
        result = { program: createProgram(gl, vertex, fragment) };
      } catch (err) {
        const problems = parseShaderLog(err.message);
        result = { error: problems.length ? problems : [{ line: 1, message: String(err.message || err).slice(0, 300) }] };
      }
    }
    if (cache3.size > 32) {
      const [oldKey, old] = cache3.entries().next().value;
      if (old?.program) {
        gl.deleteProgram(old.program);
      }
      cache3.delete(oldKey);
    }
    cache3.set(code, result);
    return result;
  };
  var checkGl = null;
  var checkCache = /* @__PURE__ */ new Map();
  var checkShaderCode = (code) => {
    const lint = lintShader(code);
    if (lint) {
      return { ok: false, problems: [lint] };
    }
    if (typeof document === "undefined") {
      return { ok: true, problems: [] };
    }
    if (!checkGl) {
      checkGl = document.createElement("canvas").getContext("webgl2");
    }
    if (!checkGl) {
      return { ok: true, problems: [] };
    }
    const r = compileLookProgram(checkGl, code, checkCache);
    return r.error ? { ok: false, problems: r.error } : { ok: true, problems: [] };
  };
  var writeShaderExtra = (sim, i, out, k, shaderAttrs, size, frame) => {
    const p = sim.pool;
    for (let n = 0; n < 4; n++) {
      out[k + n] = n < shaderAttrs.length ? p[`a${shaderAttrs[n]}`][i] : 0;
    }
    out[k + 4] = Math.min(1, p.age[i] / p.life[i]);
    out[k + 5] = p.age[i];
    out[k + 6] = p.random[i] / (Math.PI * 2);
    out[k + 7] = size;
    out[k + 8] = p.vx[i];
    out[k + 9] = p.vy[i];
    out[k + 10] = p.life[i];
    out[k + 11] = frame;
  };
  var shaderParams = (config) => {
    const out = new Float32Array(16);
    (config.paramDefs || []).slice(0, 16).forEach((def, k) => {
      const v = config.paramValues?.[def.id] ?? def.default;
      out[k] = def.type === "bool" ? v ? 1 : 0 : Number(v) || 0;
    });
    return out;
  };
  var DISTORT_LOOK = `vec4 look(Particle p) {
    float d = length(p.local);
    float edge = 1.0 - smoothstep(0.55, 1.0, d);
    vec2 push = p.local * (1.0 - d) * distortion;
    vec4 bg = behind(-push);
    return vec4(bg.rgb, bg.a * edge * p.color.a);
}`;
  var lookCodeOf = (appearance) => {
    if (appearance.shader?.enabled && appearance.shader.code && !builtinFire(appearance)) {
      return appearance.shader.code;
    }
    return appearance.blend === "distort" ? DISTORT_LOOK : "";
  };
  var LOOK_UNIFORMS = ["time", "userParams", "resolution", "scene", "sceneRect", "distort"];
  var bindShaderExtra = (gl, holder, extra, count, key) => {
    if (!extra) {
      if (holder.extraBuffer) {
        for (let k = 0; k < 3; k++) {
          gl.disableVertexAttribArray(5 + k);
        }
        gl.deleteBuffer(holder.extraBuffer);
        holder.extraBuffer = null;
      }
      return;
    }
    if (!holder.extraBuffer) {
      holder.extraBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, holder.extraBuffer);
      for (let k = 0; k < 3; k++) {
        gl.enableVertexAttribArray(5 + k);
        gl.vertexAttribPointer(5 + k, 4, gl.FLOAT, false, SHADER_EXTRA_STRIDE * 4, k * 16);
        gl.vertexAttribDivisor(5 + k, 1);
      }
      holder.extraKey = null;
    }
    if (holder.extraKey !== key) {
      gl.bindBuffer(gl.ARRAY_BUFFER, holder.extraBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, extra.subarray(0, count * SHADER_EXTRA_STRIDE), gl.DYNAMIC_DRAW);
      holder.extraKey = key;
    }
  };
  var lookUniforms = (gl, program, cache3, names) => {
    let u = cache3.get(program);
    if (!u) {
      u = {};
      for (const name of [...names, ...LOOK_UNIFORMS]) {
        u[name] = gl.getUniformLocation(program, `u_${name}`);
      }
      cache3.set(program, u);
    }
    return u;
  };
  var setLookUniforms = (gl, u, { time, config, resolution, scene }) => {
    gl.uniform1f(u.time, time % 3600);
    gl.uniform4fv(u.userParams, shaderParams(config));
    gl.uniform2f(u.resolution, resolution[0], resolution[1]);
    gl.uniform1i(u.scene, 5);
    gl.uniform4f(u.sceneRect, ...scene ? scene.rect : [0, 0, 0, 0]);
    gl.uniform1f(u.distort, config.appearance.distort ?? 16);
  };
  var SceneCopy = class {
    constructor(gl) {
      this.gl = gl;
      this.texture = null;
      this.size = [0, 0];
    }
    capture() {
      const gl = this.gl;
      const [x, y, w, h] = gl.getParameter(gl.VIEWPORT);
      if (w < 1 || h < 1) {
        return null;
      }
      gl.activeTexture(gl.TEXTURE5);
      const savedTexture = gl.getParameter(gl.TEXTURE_BINDING_2D), savedSampler = gl.getParameter(gl.SAMPLER_BINDING);
      if (!this.texture) {
        this.texture = gl.createTexture();
      }
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.bindSampler(5, null);
      if (this.size[0] !== w || this.size[1] !== h) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        this.size = [w, h];
      }
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, x, y, w, h);
      gl.activeTexture(gl.TEXTURE0);
      return {
        rect: [x, y, w, h],
        restore: () => {
          gl.activeTexture(gl.TEXTURE5);
          gl.bindTexture(gl.TEXTURE_2D, savedTexture);
          gl.bindSampler(5, savedSampler);
          gl.activeTexture(gl.TEXTURE0);
        }
      };
    }
    dispose() {
      if (this.texture) {
        this.gl.deleteTexture(this.texture);
      }
      this.texture = null;
    }
  };

  // particles/src/ribbon-geometry.js
  var shear = (a, b, c, tx, ty) => {
    if (!a || !b || !c || a.break || b.break || c.break) return 0;
    const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y, ul = Math.hypot(ux, uy), vl = Math.hypot(vx, vy);
    if (ul < 1e-6 || vl < 1e-6) return 0;
    const dot = (ux * vx + uy * vy) / ul / vl;
    if (dot < -0.8660254) return 0;
    const nx = uy / ul + vy / vl, ny = -ux / ul - vx / vl, denominator = nx * ty - ny * tx;
    return Math.abs(denominator) > 1e-6 ? (nx * tx + ny * ty) / denominator : 0;
  };
  function writeRibbonGeometry(points, index, halfA, halfB, out, k) {
    const a = points[index - 1], b = points[index];
    if (!a || !b || a.break || b.break) return false;
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    if (length < 1e-6) return false;
    const tx = dx / length, ty = dy / length;
    out[k] = (a.x + b.x) / 2;
    out[k + 1] = (a.y + b.y) / 2;
    out[k + 2] = Math.max(halfA, halfB) * 2;
    out[k + 3] = length;
    out[k + 4] = Math.atan2(dx, dy);
    out[k + 5] = 0;
    out[k + 6] = 1;
    out[k + 12] = halfA;
    out[k + 13] = halfB;
    out[k + 14] = shear(points[index - 2], a, b, tx, ty);
    out[k + 15] = shear(a, b, points[index + 1], tx, ty);
    return true;
  }
  var instanceRadius = (data2, k) => {
    const halfWidth = data2[k + 2] / 2, halfHeight = data2[k + 3] / 2;
    return Math.hypot(halfWidth, halfHeight + (data2[k + 6] ? halfWidth * Math.max(Math.abs(data2[k + 14]), Math.abs(data2[k + 15])) : 0));
  };

  // particles/src/render-visibility.js
  function projectedBounds(data2, k, projection, expand, out) {
    const cs = Math.cos(data2[k + 4]), sn = Math.sin(data2[k + 4]), ribbon = data2[k + 6];
    const px = projection[0] * data2[k] + projection[4] * data2[k + 1] + projection[12], py = projection[1] * data2[k] + projection[5] * data2[k + 1] + projection[13];
    const ax = projection[0] * cs - projection[4] * sn, ay = projection[1] * cs - projection[5] * sn;
    const bx = projection[0] * sn + projection[4] * cs, by = projection[1] * sn + projection[5] * cs;
    if (!ribbon) {
      const hx = data2[k + 2] / 2 * expand, hy = data2[k + 3] / 2 * expand;
      const dx = Math.abs(ax * hx) + Math.abs(bx * hy), dy = Math.abs(ay * hx) + Math.abs(by * hy);
      out[0] = px - dx;
      out[1] = px + dx;
      out[2] = py - dy;
      out[3] = py + dy;
      return out;
    }
    let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
    for (let end = 0; end < 2; end++) for (let side = -1; side <= 1; side += 2) {
      const lx = side * (ribbon ? data2[k + 12 + end] : data2[k + 2] / 2) * expand;
      const ly = (end ? 1 : -1) * data2[k + 3] / 2 * (ribbon ? 1 : expand) + (ribbon ? lx * data2[k + 14 + end] : 0);
      const x = px + lx * ax + ly * bx, y = py + lx * ay + ly * by;
      left = Math.min(left, x);
      right = Math.max(right, x);
      bottom = Math.min(bottom, y);
      top = Math.max(top, y);
    }
    out[0] = left;
    out[1] = right;
    out[2] = bottom;
    out[3] = top;
    return out;
  }
  function selectVisible(data2, count, projection, expand, out, { culling = true } = {}) {
    const bounds = new Float64Array(4);
    let visible = 0, culled = 0, fill = 0;
    for (let n = 0; n < count; n++) {
      const k = n * /* inlined export .INSTANCE_STRIDE */
      16;
      projectedBounds(data2, k, projection, expand, bounds);
      const width = Math.max(0, Math.min(1, bounds[1]) - Math.max(-1, bounds[0]));
      const height = Math.max(0, Math.min(1, bounds[3]) - Math.max(-1, bounds[2]));
      const transparent = data2[k + 11] <= 0 && (!data2[k + 6] || data2[k + 7] <= 0);
      if (culling && (!width || !height || transparent)) {
        culled++;
        continue;
      }
      fill += width * height / 4;
      const to = visible++ * /* inlined export .INSTANCE_STRIDE */
      16;
      if (out !== data2 || to !== k) for (let i = 0; i < /* inlined export .INSTANCE_STRIDE */
      16; i++) out[to + i] = data2[k + i];
    }
    return { count: visible, culled, fill };
  }

  // particles/src/renderer.js
  var SHRINK_RATIO = 4;
  var SHRINK_FLOATS = 65536;
  var VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_quad;
layout(location=1) in vec4 a_rect;
layout(location=2) in vec4 a_params;
layout(location=3) in vec4 a_color;
layout(location=4) in vec4 a_join;
uniform mat4 u_projection;
uniform vec2 u_atlas;
uniform float u_expand;
uniform mat3 u_regionMatrix;
out vec2 v_regionUV;
out vec2 v_uv; out vec2 v_local; out vec4 v_color; out vec2 v_rotation;flat out vec2 v_cell;flat out float v_ribbon;
flat out vec2 v_cellNext;out float v_frameBlend;
uniform float u_frameBlend;
vec2 cellOf(float f){return vec2(mod(f,u_atlas.x),floor(f/u_atlas.x));}
void main(){
    float cs=cos(a_params.x),sn=sin(a_params.x);
    vec2 p=a_quad*a_rect.zw*u_expand;
    if(a_params.z>.5){
        float t=a_quad.y+.5;
        float x=a_quad.x*2.*mix(a_join.x,a_join.y,t)*u_expand;
        p=vec2(x,a_quad.y*a_rect.w+x*mix(a_join.z,a_join.w,t));
    }
    p=vec2(p.x*cs+p.y*sn,-p.x*sn+p.y*cs)+a_rect.xy;
    gl_Position=u_projection*vec4(p,0.,1.);
    v_regionUV=(u_regionMatrix*vec3(p,1.)).xy;
    float frames=u_atlas.x*u_atlas.y,f0=floor(a_params.y+1e-4);
    vec2 cell=cellOf(f0);
    v_cell=cell;v_cellNext=cellOf(mod(f0+1.,frames));v_frameBlend=u_frameBlend*clamp(a_params.y-f0,0.,1.);
    v_uv=(vec2(a_quad.x+.5,.5-a_quad.y)+cell)/u_atlas;
    v_local=a_quad*2.;v_color=a_color;if(a_params.z>.5)v_color.a=mix(a_params.w,a_color.a,a_quad.y+.5);v_rotation=vec2(cs,sn);v_ribbon=a_params.z;
}`;
  var FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_uv;in vec2 v_local;in vec4 v_color;in vec2 v_rotation;flat in vec2 v_cell;flat in float v_ribbon;
flat in vec2 v_cellNext;in float v_frameBlend;
uniform sampler2D u_texture;uniform sampler2D u_normal;
uniform sampler2D u_regionTexture;uniform int u_regionMode;uniform float u_regionThreshold;
in vec2 v_regionUV;
uniform int u_hasTexture;uniform int u_hasNormal;uniform int u_primitive;uniform int u_pass;
uniform float u_glow;uniform float u_normalStrength;uniform float u_flipY;uniform float u_gain;
uniform float u_emissive;uniform float u_litReceive;
uniform vec4 u_material;
uniform mat2 u_normalBasis;
uniform vec2 u_atlas;uniform vec2 u_texel;uniform vec2 u_normalTexel;
out vec4 outColor;
vec2 cellUV(vec2 cell,vec2 texel){
    vec2 local=vec2(v_local.x*.5+.5,.5-v_local.y*.5);local.y=mix(local.y,1.-local.y,u_flipY);
    return clamp((cell+local)/u_atlas,cell/u_atlas+texel*.5,(cell+1.)/u_atlas-texel*.5);
}
vec2 atlasUV(vec2 texel){return cellUV(v_cell,texel);}
/* \u4E94\u89D2\u661F\u7684\u8DDD\u79BB\u573A\uFF08\u4E2D\u5FC3 0\u3001\u534A\u5F84 1 \u7684\u661F\uFF09\uFF1A\u56FE\u5143\u300C\u661F\u661F\u300D */
float starShape(vec2 p){
    const float an=3.14159265/5.,en=3.14159265/2.4;
    vec2 acs=vec2(cos(an),sin(an)),ecs=vec2(cos(en),sin(en));
    float bn=mod(atan(p.x,p.y),2.*an)-an;
    p=length(p)*vec2(cos(bn),abs(sin(bn)));
    p-=acs;p+=ecs*clamp(-dot(p,ecs),0.,acs.y/ecs.y);
    return length(p)*sign(p.x);
}
void main(){
    vec2 uv=atlasUV(u_texel);
    vec4 tex=u_hasTexture==1?texture(u_texture,uv):vec4(1.);
    if(u_hasTexture==1&&v_frameBlend>.001)tex=mix(tex,texture(u_texture,cellUV(v_cellNext,u_texel)),v_frameBlend);
    vec2 profile=v_ribbon>.5?vec2(v_local.x,0.):v_local;
    float radius=length(profile),coverage=1.;
    if(u_hasTexture==0){
        if(u_primitive==0)coverage=exp(-4.*dot(profile,profile))*(1.-smoothstep(.85,1.,radius));
        else if(u_primitive==1)coverage=1.-smoothstep(.94,1.,radius);
        else if(u_primitive==3)coverage=(1.-smoothstep(.3,1.,abs(profile.x)))*(1.-abs(profile.y));
        else if(u_primitive==4)coverage=1.-smoothstep(.1,.22,abs(radius-.78));
        else if(u_primitive==5)coverage=1.-smoothstep(-.04,.04,starShape(profile*1.05));
        else if(u_primitive==6){vec2 a=abs(profile);coverage=clamp(exp(-18.*a.x*a.x)*(1.-a.y)+exp(-18.*a.y*a.y)*(1.-a.x),0.,1.)*(1.-smoothstep(.9,1.,radius))+exp(-10.*dot(profile,profile))*.6;}
    }
    float alpha=clamp(tex.a*v_color.a*coverage*u_gain,0.,1.);
    if(u_regionMode!=0){
        if(u_regionMode<0||any(lessThan(v_regionUV,vec2(0.)))||any(greaterThanEqual(v_regionUV,vec2(1.))))discard;
        alpha*=step(max(u_regionThreshold,1./255.),texture(u_regionTexture,v_regionUV).a);
    }
    vec3 color=(u_hasTexture==1?tex.rgb/max(tex.a,.00001):tex.rgb)*v_color.rgb;
    if(u_pass==1)outColor=u_material*alpha;
    else if(u_pass==2)outColor=vec4(color*u_glow*alpha,alpha);
    else if(u_pass==3){
        vec4 normalTex=texture(u_normal,atlasUV(u_normalTexel));
        vec3 normal=u_hasNormal==1&&normalTex.a>.00001?normalTex.xyz/normalTex.a*2.-1.:vec3(0.,0.,1.);
        normal.xy*=u_normalStrength;normal.y*=1.-2.*u_flipY;
        normal.xy=vec2(normal.x*v_rotation.x+normal.y*v_rotation.y,-normal.x*v_rotation.y+normal.y*v_rotation.x);
        normal.xy=u_normalBasis*normal.xy;
        normal=normalize(normal);outColor=vec4((normal*.5+.5)*alpha,alpha);
    }else{
        vec3 lit=color*alpha;
#ifdef PARTICLE_LIT
        lit=litReceive(lit,u_litReceive);
#endif
        outColor=vec4(lit*u_emissive,alpha);
    }
}`;
  var litFragment = (glsl) => FRAGMENT.replace("precision highp float;", `precision highp float;
#define PARTICLE_LIT
${glsl}`);
  var UNIFORM_NAMES = ["projection", "atlas", "expand", "texture", "normal", "hasTexture", "hasNormal", "primitive", "pass", "glow", "normalStrength", "flipY", "gain", "material", "normalBasis", "texel", "normalTexel", "regionMatrix", "regionMode", "regionThreshold", "regionTexture", "emissive", "litReceive", "frameBlend"];
  var LIT_UNIFORMS = ["litLight", "litSunMask", "litViewport", "litAmbient", "litSun", "litSunShadow"];
  var emissiveGain = (glow) => 1 + glow * 0.75;
  var PRIMITIVES = { soft: 0, circle: 1, square: 2, streak: 3, flame: 0, ring: 4, star: 5, spark: 6 };
  var applyBlend = (gl, mode) => {
    if (mode === "add") gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    else if (mode === "multiply") gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    else if (mode === "screen") gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    else gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  };
  var atlasOf = (e, appearance) => {
    const a = fireAppearance(appearance);
    if (e.sheet && !builtinFire(appearance)) return { ...a, source: e.sheet.url, columns: e.sheet.columns, rows: e.sheet.rows || 1, fps: e.sheet.kind === "frames" ? a.fps : 0 };
    if (sequenceOf(appearance)) return { ...a, columns: 1, rows: 1 };
    return a;
  };
  var trailPoints = [];
  var trailPoint = (k) => trailPoints[k] || (trailPoints[k] = { x: 0, y: 0, break: false });
  function prepareInstances(e) {
    const s = e.simulation, c = s.config, p = s.pool, pose2 = s.pose, signature2 = `${s.revision}:${pose2.x}:${pose2.y}:${pose2.angle}`;
    if (e.revision === signature2) return;
    const fire = builtinFire(c.appearance), appearance = atlasOf(s, c.appearance), look2 = c.appearance;
    const eachTrail = c.trail.mode === "each" && s.history ? c.trail.segments : 0;
    const shaderActive = Boolean(c.appearance.shader?.enabled && c.appearance.shader.code) && !fire;
    e.shaderActive = shaderActive;
    const segments = c.trail.mode === "ribbon" ? s.trailPoints.length : 0, needed = (p.count * (1 + eachTrail) + segments) * /* inlined export .INSTANCE_STRIDE */
    16;
    if (e.data.length < needed) e.data = new Float32Array(Math.max(needed, Math.ceil(e.data.length * 1.5), 1200));
    else if (e.data.length > SHRINK_FLOATS && e.data.length > needed * SHRINK_RATIO) e.data = new Float32Array(Math.max(needed * 2, 1200));
    const data2 = e.data, point = [0, 0], indexes = p.alive.subarray(0, p.count);
    if (shaderActive && (!e.instParticle || e.instParticle.length < needed / 16)) e.instParticle = new Int32Array(Math.max(needed / 16, 64));
    const inst = shaderActive ? e.instParticle : null;
    let order = indexes;
    if (c.appearance.blend === "alpha") {
      if (!e.sort || e.sort.length < p.count) e.sort = new Uint32Array(p.x.length);
      order = p.copyBirthOrder(e.sort);
    }
    let count = 0;
    const put = (x, y, width, height, angle, frame, o, i) => {
      if (inst) inst[count] = i;
      const k = count++ * /* inlined export .INSTANCE_STRIDE */
      16;
      data2[k] = x;
      data2[k + 1] = y;
      data2[k + 2] = width;
      data2[k + 3] = height;
      data2[k + 4] = angle;
      data2[k + 5] = frame;
      data2[k + 6] = data2[k + 7] = 0;
      data2.fill(0, k + 12, k + 16);
      data2[k + 8] = s.lut[o + 4] * p.red[i] * p.tintR[i];
      data2[k + 9] = s.lut[o + 5] * p.green[i] * p.tintG[i];
      data2[k + 10] = s.lut[o + 6] * p.blue[i] * p.tintB[i];
      data2[k + 11] = s.lut[o + 1] * p.opacity[i] * p.alphaMul[i];
      return k;
    };
    const frames = appearance.rows * appearance.columns, poseAngle = c.space === "local" ? pose2.angle * Math.PI / 180 : 0;
    const multi = Boolean(s.sheet) && s.sheet.kind !== "frames" && !fire;
    const sequence = sequenceOf(look2), ready = !sequence || s.sheet?.kind === "frames" && s.sheet.count === sequence.length;
    const clock = multi || fire ? null : frameClock(look2, ready ? frameCountOf(look2) : 1);
    const frameOf = (i) => multi ? p.frame[i] % frames : clock(p.age[i], p.life[i], p.frame[i]);
    for (let n = 0; n < p.count; n++) {
      const i = order[n], o = Math.min(255, Math.floor(p.age[i] / p.life[i] * 255)) * 8;
      s.worldPosition(i, point);
      const size = p.size[i] * s.lut[o] * p.sizeMul[i];
      let angle = p.angle[i] + s.curveRotation(i, o) + poseAngle, height = size;
      if (!fire && look2.orient !== "fixed") {
        angle = Math.atan2(p.vx[i], p.vy[i]) + s.curveRotation(i, o) + poseAngle;
        if (look2.orient === "stretch") height = size * (1 + Math.hypot(p.vx[i], p.vy[i]) * look2.stretch);
      }
      if (fire) {
        const velocityAngle = Math.atan2(p.vx[i], Math.max(12, p.vy[i])) + (c.space === "local" ? pose2.angle * Math.PI / 180 : 0);
        const bend = velocityAngle * 0.65 + Math.sin(p.random[i] + s.time * 2.3) * 0.1 + p.angle[i] + s.curveRotation(i, o);
        const frame = Math.floor(p.age[i] * appearance.fps + p.random[i] * 5) % /* inlined export .FIRE_FRAMES */
        32;
        put(point[0], point[1] + size * 0.22, size * appearance.aspect * 1.3, size * 1.9, bend, frame, o, i);
      } else {
        put(point[0], point[1], size * appearance.aspect, height, angle, frameOf(i), o, i);
        if (eachTrail) {
          const before = count;
          count = writeParticleTrail(s, i, o, point, size, data2, count);
          if (inst) inst.fill(i, before, count);
        }
      }
    }
    if (segments) for (let i = 1; i < s.trailPoints.length; i++) {
      const a = s.trailPoints[i - 1], b = s.trailPoints[i];
      if (a.break || b.break) continue;
      const offset2 = (point2) => Math.min(255, Math.max(0, Math.floor((s.time - point2.time) / c.trail.lifetime * 255))) * 8;
      const oa = offset2(a), ob = offset2(b), k = count * /* inlined export .INSTANCE_STRIDE */
      16;
      if (!writeRibbonGeometry(s.trailPoints, i, c.trail.width * s.lut[oa] / 2, c.trail.width * s.lut[ob] / 2, data2, k)) continue;
      data2[k + 7] = s.lut[oa + 1];
      data2[k + 8] = s.lut[ob + 4];
      data2[k + 9] = s.lut[ob + 5];
      data2[k + 10] = s.lut[ob + 6];
      data2[k + 11] = s.lut[ob + 1];
      if (inst) inst[count] = -1;
      count++;
    }
    if (shaderActive) {
      const need = count * SHADER_EXTRA_STRIDE;
      if (!e.extra || e.extra.length < need) e.extra = new Float32Array(Math.max(need, 768));
      const attrs = (c.attributes || []).map((a, k) => a.shader ? k : -1).filter((k) => k >= 0).slice(0, 4);
      for (let k = 0; k < count; k++) {
        const i = inst[k];
        if (i >= 0) writeShaderExtra(s, i, e.extra, k * SHADER_EXTRA_STRIDE, attrs, p.size[i] * p.sizeMul[i], p.frame[i]);
        else e.extra.fill(0, k * SHADER_EXTRA_STRIDE, (k + 1) * SHADER_EXTRA_STRIDE);
      }
    }
    e.count = count;
    e.revision = signature2;
    e.needsUpload = true;
  }
  function writeParticleTrail(s, i, o, now, size, data2, count) {
    const h = s.history, c = s.config, S = c.trail.segments, n = h.count[i];
    if (n < 1) return count;
    const local = c.space === "local", a = s.pose.angle * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a);
    for (let k = 0; k < n; k++) {
      const slot = (h.head[i] - n + k + S) % S, px = h.x[i * S + slot], py = h.y[i * S + slot], q = trailPoint(k);
      if (local) {
        q.x = s.pose.x + px * cs + py * sn;
        q.y = s.pose.y - px * sn + py * cs;
      } else {
        q.x = px;
        q.y = py;
      }
      q.break = false;
    }
    const last = trailPoint(n);
    last.x = now[0];
    last.y = now[1];
    last.break = false;
    trailPoints.length = Math.max(trailPoints.length, n + 1);
    const pts = trailPoints, width = c.trail.width * (size / Math.max(1, c.size[1]));
    const r = s.lut[o + 4] * s.pool.red[i] * s.pool.tintR[i], g2 = s.lut[o + 5] * s.pool.green[i] * s.pool.tintG[i], b = s.lut[o + 6] * s.pool.blue[i] * s.pool.tintB[i], alpha = s.lut[o + 1] * s.pool.opacity[i] * s.pool.alphaMul[i];
    for (let k = 1; k <= n; k++) {
      const k0 = (k - 1) / n, k1 = k / n, at2 = count * /* inlined export .INSTANCE_STRIDE */
      16;
      const saved = pts[k + 1];
      if (k === n) pts[k + 1] = void 0;
      const ok = writeRibbonGeometry(pts, k, width * k0 / 2, width * k1 / 2, data2, at2);
      if (k === n) pts[k + 1] = saved;
      if (!ok) continue;
      data2[at2 + 7] = alpha * k0;
      data2[at2 + 8] = r;
      data2[at2 + 9] = g2;
      data2[at2 + 10] = b;
      data2[at2 + 11] = alpha * k1;
      count++;
    }
    return count;
  }
  var ParticleRenderer = class {
    constructor(runtime, registry) {
      this.runtime = runtime;
      this.registry = registry;
      this.renderer = runtime.renderer;
      this.gl = this.renderer?._gl;
      this.entries = /* @__PURE__ */ new Map();
      this.drawCalls = 0;
      this.uploads = 0;
      this.lost = false;
      this.error = "";
      this.images = this.gl ? getImageResources(runtime) : null;
      if (!this.gl || typeof this.renderer.createBitmapSkin !== "function" || typeof this.renderer._drawThese !== "function") {
        this.error = "\u5F53\u524D\u821E\u53F0\u7F3A\u5C11\u7C92\u5B50\u7EB9\u7406\u7ED8\u5236\u80FD\u529B";
        return;
      }
      const gl = this.gl;
      this.backend = "none";
      this.fallbackReason = "";
      this.timer = new GpuTimer(gl);
      this.frameStats = { drawCalls: 0, visible: 0, culled: 0, fill: 0, uploadBytes: 0 };
      try {
        this.bridge = getDrawBridge(this.renderer);
      } catch (error) {
        this.error = error.message;
        return;
      }
      this.interceptSupported = this.bridge.interceptSupported;
      this._before = this.bridge.before(() => {
        if (this.graphics?.state?.blocked) return;
        if (this.renderer.dirty || this.renderer.peDirty || this.renderer.layerManager?.needResort) {
          this.frameStats = { drawCalls: 0, visible: 0, culled: 0, fill: 0, uploadBytes: 0 };
          this.checkShaderBudget();
          this.lookLastFrame = this.lookThisFrame;
          this.lookThisFrame = false;
          this.timer.beginFrame(this.registry.getCapability("particles")?.state.quality?.gpuTiming !== false || Boolean(this.lookLastFrame));
        } else this.timer.poll();
        this.syncBackend();
        this.syncOrder();
      });
      this._layout = this.bridge.layout((list) => {
        const r = this.renderer, group = r._layerGroups?.sprite;
        if (!group || !r.layerManager?.shaderSeparators) return;
        const sep = r.layerManager.shaderSeparators[0];
        sep[2] = layoutParticles(list, [...this.entries.values()], this.runtime.targets || [], group.drawListOffset, r._endIndexForKnownLayerGroup(group), sep[2]);
      });
      this._overlay = this.bridge.after(() => {
        for (const entry of this.entries.values()) if (entry.simulation.config.order.mode === "overlay") {
          this.renderer._doExitDrawRegion?.();
          this.draw(entry, this.renderer._projection, "color", { fxOverlay: true });
          this.renderer._regionId = null;
        }
      });
      this._after = this.bridge.after(() => this.timer.endFrame(), 100);
      this._lost = () => {
        this.lost = true;
        this.timer.contextLost();
        const now = performance.now();
        for (const [code, first] of this.lookRecent || []) if (now - first < 3e3) quarantineShader(code);
        this.lookCache = null;
        this.lookUniformCache = null;
        this.sceneCopy = null;
      };
      this._restored = () => {
        this.timer.contextRestored();
        this.lost = false;
        for (const [field, valid] of [["program", "isProgram"], ["quad", "isBuffer"], ["white", "isTexture"], ["sampler", "isSampler"]]) if (!this[field] || !this.gl[valid]?.(this[field])) this[field] = null;
        for (const e of this.entries.values()) {
          for (const view of e.views) {
            if (!this.gl.isVertexArray?.(view.vao)) view.vao = null;
            if (!this.gl.isBuffer(view.buffer)) {
              view.buffer = null;
              view.capacity = 0;
            }
            view.uploaded = null;
          }
          e.revision = -1;
          const skin = this.renderer._allSkins[e.skinId];
          if (skin && !this.gl.isTexture(skin._texture)) skin._texture = null;
          this.renderer.updateBitmapSkin(e.skinId, new ImageData(1, 1), 1);
        }
        this.syncBackend(true);
        this.runtime.requestRedraw?.();
      };
      this.graphics = watchContext(runtime, { priority: 20, lost: this._lost, restored: this._restored, changed: () => this.registry.notify() });
      this.syncBackend(true);
    }
    syncBackend(force = false) {
      if (this.lost || this.graphics?.state?.blocked || !this.bridge) return;
      if (!force && this.backend !== "none") return;
      if (!this.interceptSupported) return this.disable("\u5BBF\u4E3B\u7684\u7ED8\u5236\u5165\u53E3\u4E0D\u53EF\u66FF\u6362\uFF0C\u7C92\u5B50\u4E0D\u663E\u793A");
      if (!this.gl.drawArraysInstanced || !this.gl.createVertexArray || !this.gl.createSampler) return this.disable("\u9700\u8981 WebGL2\uFF0C\u7C92\u5B50\u4E0D\u663E\u793A");
      try {
        this.init();
        this.backend = "gpu";
        this.fallbackReason = "";
        this.error = "";
      } catch (error) {
        return this.disable(`GPU \u521D\u59CB\u5316\u5931\u8D25\uFF1A${error.message}`);
      }
      for (const e of this.entries.values()) {
        e.revision = -1;
        this.renderer.updateDrawableSkinId(e.drawableID, e.skinId);
        this.renderer._allDrawables[e.drawableID].customizedProjection = null;
        this.renderer.updateDrawableVisible(e.drawableID, true);
      }
    }
    /** 画不了：不退到 CPU，直接不画，原因留在 fallbackReason / error 里给状态面板看。 */
    disable(reason) {
      this.backend = "none";
      this.fallbackReason = reason;
      this.error = reason;
      this.runtime.requestRedraw?.();
    }
    projectionFor(e, projection = this.renderer._projection) {
      if (!usesScreenCoordinates(e.simulation)) return projection;
      e.screenProjection ||= new Float32Array(16);
      return screenPassProjection(this.renderer, projection, e.screenProjection);
    }
    normalBasisFor(e, projection, size = this.renderer._nativeSize) {
      const p = this.projectionFor(e, projection);
      if (!p) return [1, 0, 0, 1];
      const [w, h] = size, a = p[0] * w, b = p[1] * h, c = p[4] * w, d = p[5] * h, nx = Math.hypot(a, b) || 1, ny = Math.hypot(c, d) || 1;
      return [a / nx, b / nx, c / ny, d / ny];
    }
    init() {
      if (this.program || this.lost) return;
      const gl = this.gl;
      let program, quad, white, sampler;
      const uniforms = {};
      try {
        withGLState(gl, () => {
          program = createProgram(gl, VERTEX, FRAGMENT);
          for (const name of UNIFORM_NAMES) uniforms[name] = gl.getUniformLocation(program, `u_${name}`);
          quad = gl.createBuffer();
          white = gl.createTexture();
          sampler = gl.createSampler();
          if (!quad || !white || !sampler) throw new Error("GPU \u8D44\u6E90\u5206\u914D\u5931\u8D25");
          gl.bindBuffer(gl.ARRAY_BUFFER, quad);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5]), gl.STATIC_DRAW);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, white);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        });
      } catch (error) {
        if (program) gl.deleteProgram(program);
        if (quad) gl.deleteBuffer(quad);
        if (white) gl.deleteTexture(white);
        if (sampler) gl.deleteSampler(sampler);
        throw error;
      }
      Object.assign(this, { program, quad, white, sampler, uniforms });
    }
    litProgramFor(glsl) {
      if (this.litProgram && this.litSource === glsl) return this.litProgram;
      const gl = this.gl;
      if (this.litProgram) gl.deleteProgram(this.litProgram);
      this.litProgram = null;
      this.litSource = glsl;
      try {
        const program = createProgram(gl, VERTEX, litFragment(glsl)), uniforms = {};
        for (const name of [...UNIFORM_NAMES, ...LIT_UNIFORMS]) uniforms[name] = gl.getUniformLocation(program, `u_${name}`);
        this.litProgram = program;
        this.litUniforms = uniforms;
      } catch (error) {
        console.warn("[\u7C92\u5B50] \u53D7\u5149\u7740\u8272\u5668\u7F16\u4E0D\u8FC7\uFF0C\u7C92\u5B50\u6309\u4E0D\u53D7\u5149\u753B", error);
      }
      return this.litProgram;
    }
    /*
     * 熔断：有外观着色器在画、粒子的 GPU 时间连续 90 帧超过 10ms，停用最近用上的那一段（退回默认外观，
     * 状态里写着为什么）。GPU 计时在有着色器的时候自动打开。
     */
    checkShaderBudget() {
      if (!this.lookRecent?.size || !this.lookThisFrame) {
        this.slowFrames = 0;
        return;
      }
      const ms = this.timer?.inspect?.().milliseconds;
      if (typeof ms !== "number") return;
      this.slowFrames = ms > 10 ? (this.slowFrames || 0) + 1 : 0;
      if (this.slowFrames < 90) return;
      this.slowFrames = 0;
      const [code] = [...this.lookRecent].sort((a, b) => b[1] - a[1])[0] || [];
      if (code) {
        (this.fusedShaders || (this.fusedShaders = /* @__PURE__ */ new Set())).add(code);
        this.lookRecent.delete(code);
        this.registry.notify?.();
      }
    }
    add(simulation) {
      if (!this.bridge) return null;
      const drawableID = this.renderer.createDrawable("sprite");
      const entry = { simulation, drawableID, revision: -1, data: new Float32Array(0), count: 0, views: [] };
      entry.skinId = this.renderer.createBitmapSkin(new ImageData(1, 1), 1);
      this.renderer.updateDrawableSkinId(drawableID, entry.skinId);
      entry.unregister = this.interceptSupported ? this.bridge.register(drawableID, (projection, pass, opts) => this.draw(entry, projection, pass, opts)) : () => {
      };
      this.entries.set(simulation.config.id, entry);
      simulation.drawableID = drawableID;
      this.configureResources(entry);
      return entry;
    }
    remove(id) {
      const e = this.entries.get(id);
      if (!e) return;
      e.unregister();
      for (const kind of ["image", "normal"]) {
        this.images?.release(e[kind]);
        this.images?.release(e[`${kind}Pending`]);
      }
      if (!this.lost) for (const view of e.views) {
        if (view.buffer) this.gl.deleteBuffer(view.buffer);
        if (view.vao) this.gl.deleteVertexArray(view.vao);
      }
      this.renderer.destroyDrawable(e.drawableID, "sprite");
      this.renderer.destroySkin(e.skinId);
      this.entries.delete(id);
    }
    syncOrder() {
      for (const e of this.entries.values()) this.configureResources(e);
    }
    configureResources(e) {
      const c = e.simulation.config, target = e.simulation.boundTarget || this.runtime.targets?.find((t) => t.id === c.binding?.targetId);
      const imageSource = builtinFire(c.appearance) ? fireAtlasURL() : e.simulation.sheet?.url || c.appearance.source;
      const costume = target?.getCostumes?.()?.[target.currentCostume];
      const memo = `${imageSource}|${c.appearance.normalSource}|${target?.id || ""}|${target?.currentCostume ?? ""}|${costume?.assetId || ""}`;
      const blocked = e.imageBudgetBlocked || e.normalBudgetBlocked;
      if (!blocked && e.resourceMemo === memo && (e.resourceMemoAge = (e.resourceMemoAge || 0) + 1) < 30) return;
      e.resourceMemo = memo;
      e.resourceMemoAge = 0;
      for (const [kind, source] of [["image", imageSource], ["normal", c.appearance.normalSource]]) {
        let key = "";
        try {
          key = source ? this.images.describe(source, target).key : "";
        } catch (error) {
          e.resourceError = error.message;
          continue;
        }
        const blocked2 = e[`${kind}BudgetBlocked`], limit = this.registry.getCapability("particles")?.state.quality?.textureMiB ?? 256;
        if (e[`${kind}Key`] === key && (!blocked2 || limit <= blocked2.maximumMiB && this.images.memory().gpuBytes >= blocked2.usedBytes)) continue;
        e[`${kind}Key`] = key;
        e[`${kind}BudgetBlocked`] = null;
        this.images.release(e[`${kind}Pending`]);
        e[`${kind}Pending`] = null;
        if (!source) {
          this.images.release(e[kind]);
          e[kind] = null;
          continue;
        }
        let resource;
        try {
          resource = this.images.acquire(source, target);
        } catch (error) {
          e.resourceError = error.message;
          continue;
        }
        e[`${kind}Pending`] = resource;
        resource.promise.then((result) => {
          if (this.entries.get(e.simulation.config.id) !== e || e[`${kind}Pending`] !== resource) return;
          e[`${kind}Pending`] = null;
          if (result.ok) {
            this.images.release(e[kind]);
            e[kind] = resource;
            e.resourceError = "";
            e.simulation.revision++;
          } else {
            this.images.release(resource);
            e.resourceError = result.error;
            if (result.reason === "texture-budget") e[`${kind}BudgetBlocked`] = result;
          }
          this.runtime.requestRedraw?.();
          this.renderer.dirty = true;
        });
      }
    }
    textureFor(e) {
      const config = e.simulation.config.appearance, lighting = this.registry.getCapability("lighting");
      if (config.videoTargetId || config.videoTargetName) {
        const target = this.runtime.targets?.find((t) => t.id === config.videoTargetId || !config.videoTargetId && t.getName?.() === config.videoTargetName);
        const video = target && lighting?.videos.entries.get(target.id), skin = video && this.renderer._allSkins[video.skinId];
        if (skin) return { texture: skin.getTexture([100, 100]), revision: video.frame, video: true, pixels: video.pixels, key: video, width: video.pixels?.width, height: video.pixels?.height };
      }
      return { texture: this.images.texture(e.image), revision: e.image?.id || 0, pixels: e.image?.pixels, key: e.image, width: e.image?.width, height: e.image?.height };
    }
    sourceSampler(e) {
      if (builtinFire(e.simulation.config.appearance)) return null;
      const source = this.textureFor(e);
      if (!source.pixels) return null;
      return (frame) => this.sourceColor(e, frame, source);
    }
    sourceColor(e, frame, source = this.textureFor(e)) {
      const appearance = atlasOf(e.simulation, e.simulation.config.appearance);
      if (!source.pixels) return [1, 1, 1, 1];
      const signature2 = `${source.revision}:${appearance.columns}:${appearance.rows}`;
      if (e.meanSource !== source.key || e.meanSignature !== signature2) {
        e.meanSource = source.key;
        e.meanSignature = signature2;
        e.meanColors = /* @__PURE__ */ new Map();
      }
      if (e.meanColors.has(frame)) return e.meanColors.get(frame);
      const { width, height, data: data2 } = source.pixels, columns = appearance.columns, rows = appearance.rows, cellWidth = width / columns, cellHeight = height / rows;
      const x0 = frame % columns * cellWidth, y0 = Math.floor(frame / columns) * cellHeight, countX = Math.max(1, Math.min(8, Math.floor(cellWidth))), countY = Math.max(1, Math.min(8, Math.floor(cellHeight)));
      let red = 0, green = 0, blue = 0, alpha = 0;
      for (let y = 0; y < countY; y++) for (let x = 0; x < countX; x++) {
        const px = Math.min(width - 1, Math.floor(x0 + (x + 0.5) / countX * cellWidth)), py = Math.min(height - 1, Math.floor(y0 + (y + 0.5) / countY * cellHeight)), i = (py * width + px) * 4, a = data2[i + 3] / 255;
        red += data2[i] / 255 * a;
        green += data2[i + 1] / 255 * a;
        blue += data2[i + 2] / 255 * a;
        alpha += a;
      }
      const result = alpha ? [red / alpha, green / alpha, blue / alpha, alpha / (countX * countY)] : [0, 0, 0, 0];
      e.meanColors.set(frame, result);
      return result;
    }
    prepare(e) {
      prepareInstances(e);
    }
    visibleView(e, projection, expand) {
      const culling = this.registry.getCapability("particles")?.state.quality?.culling !== false && !e.shaderActive;
      const key = [e.revision, projection[0], projection[1], projection[4], projection[5], projection[12], projection[13], expand, culling].join(":");
      let view = e.views.find((v) => v.key === key);
      if (view) return view;
      if (e.views.length < 2) {
        view = { storage: new Float32Array(0), vao: null, buffer: null, capacity: 0, uploaded: null };
        e.views.push(view);
      } else {
        view = e.views.shift();
        e.views.push(view);
      }
      const floats = e.count * /* inlined export .INSTANCE_STRIDE */
      16;
      if (culling && (view.storage.length < floats || view.storage.length > SHRINK_FLOATS && view.storage.length > floats * SHRINK_RATIO)) view.storage = new Float32Array(Math.max(floats, 1200));
      view.data = culling ? view.storage : e.data;
      Object.assign(view, selectVisible(e.data, e.count, projection, expand, view.data, { culling }), { key });
      view.uploadKey = view.count === e.count ? e.revision : key;
      return view;
    }
    regionFor(e) {
      return e.simulation.config.region?.render ? this.registry.getCapability("particles")?.regions.forSource(e.simulation) || { ready: false } : null;
    }
    /*
     * 光照的 CPU 计算模式要的「粒子画成一张位图」不再提供：不做兼容。光照在 GPU 模式下直接
     * 调 draw() 画粒子，这两个只留一个空壳，让 surfaces() 交出去的对象形状不变。
     */
    prepareFallback() {
    }
    withFallbackNormal(e, callback) {
      return callback();
    }
    draw(e, projection, pass, opts = {}) {
      if (this.lost || this.graphics?.state?.blocked || this.error || this.shouldRender && !this.shouldRender()) return;
      const s = e.simulation, c = s.config;
      if (s.hidden || s.prewarming) return;
      if (c.order.mode === "overlay" && !opts.fxOverlay) return;
      if (pass === "emission" && !c.lighting.glow) return;
      const passId = { color: 0, emissionSource: 0, receiver: 1, coverage: 1, emission: 2, normal: 3 }[pass];
      if (passId === void 0) return;
      this.prepare(e);
      if (!e.count) return;
      const gl = this.gl, r = this.renderer;
      const pipeline = opts.lighting === true ? r.lighting : null;
      const receiver = pipeline && c.lighting.receive && pass === "color" ? pipeline.receiverUniforms?.() : null;
      const litProgram = receiver?.u_litLight && pipeline.constructor?.RECEIVER_GLSL ? this.litProgramFor(pipeline.constructor.RECEIVER_GLSL) : null;
      let lookProgram = null, lookU = null;
      const code = pass === "color" ? lookCodeOf(c.appearance) : "";
      if (code) {
        if (this.fusedShaders?.has(code)) e.shaderError = [{ line: 1, message: "\u8FD9\u6BB5\u7740\u8272\u5668\u592A\u6162\uFF0C\u5DF2\u505C\u7528" }];
        else if (shaderQuarantined(code)) e.shaderError = [{ line: 1, message: "\u4E0A\u6B21\u7528\u8FD9\u6BB5\u7740\u8272\u5668\u65F6\u663E\u5361\u51FA\u4E86\u95EE\u9898\uFF0C\u5DF2\u505C\u7528" }];
        else {
          const r2 = compileLookProgram(gl, code, this.lookCache || (this.lookCache = /* @__PURE__ */ new Map()));
          if (r2.program) {
            lookProgram = r2.program;
            this.lookThisFrame = true;
            lookU = lookUniforms(gl, r2.program, this.lookUniformCache || (this.lookUniformCache = /* @__PURE__ */ new Map()), UNIFORM_NAMES);
            e.shaderError = null;
            (this.lookRecent || (this.lookRecent = /* @__PURE__ */ new Map())).set(code, this.lookRecent.get(code) ?? performance.now());
          } else e.shaderError = r2.error;
        }
      }
      const program = lookProgram || litProgram || this.program, u = lookProgram ? lookU : litProgram ? this.litUniforms : this.uniforms;
      projection = this.projectionFor(e, projection);
      if (!projection) return;
      const selfGlow = pass === "color" && c.lighting.glow > 0 && !pipeline && !lookProgram && (!this.registry.getCapability("lighting")?.state.enabled || usesScreenCoordinates(e.simulation) && this.registry.getCapability("lighting")?.fxScreenSurfacesVersion !== 1 || c.order.mode === "overlay" || e.shaded === false);
      const view = this.visibleView(e, projection, selfGlow ? 2.4 : 1);
      if (pass === "color" && this.bridge.depth) {
        this.frameStats.visible += view.count;
        this.frameStats.culled += view.culled;
        this.frameStats.fill += selfGlow ? view.fill * (1 + 1 / 5.76) : view.fill;
      }
      if (!view.count) return;
      const region = this.regionFor(e), regionTexture = region?.ready ? this.registry.getCapability("particles").regions.texture(region) : null;
      try {
        withGLState(gl, () => {
          const render = () => {
            if (!view.vao) {
              view.vao = gl.createVertexArray();
              view.buffer = gl.createBuffer();
              gl.bindVertexArray(view.vao);
              if (!view.vao || !view.buffer) {
                if (view.vao) gl.deleteVertexArray(view.vao);
                if (view.buffer) gl.deleteBuffer(view.buffer);
                view.vao = view.buffer = null;
                throw Error("\u65E0\u6CD5\u5206\u914D\u7C92\u5B50\u5B9E\u4F8B\u7F13\u51B2");
              }
              gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
              gl.enableVertexAttribArray(0);
              gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
              gl.bindBuffer(gl.ARRAY_BUFFER, view.buffer);
              for (let i = 1; i <= 4; i++) {
                gl.enableVertexAttribArray(i);
                gl.vertexAttribPointer(
                  i,
                  4,
                  gl.FLOAT,
                  false,
                  /* inlined export .INSTANCE_STRIDE */
                  16 * 4,
                  (i - 1) * 16
                );
                gl.vertexAttribDivisor(i, 1);
              }
              view.capacity = 0;
              view.uploaded = null;
            } else gl.bindVertexArray(view.vao);
            bindShaderExtra(gl, view, e.shaderActive ? e.extra : null, view.count, view.uploadKey);
            if (view.uploaded !== view.uploadKey) {
              gl.bindBuffer(gl.ARRAY_BUFFER, view.buffer);
              const bytes = view.count * /* inlined export .INSTANCE_STRIDE */
              16 * 4;
              if (view.capacity < bytes || view.capacity > SHRINK_FLOATS * 4 && view.capacity > bytes * SHRINK_RATIO) {
                view.capacity = view.capacity < bytes ? Math.max(bytes, Math.ceil(view.capacity * 1.5)) : bytes * 2;
                gl.bufferData(gl.ARRAY_BUFFER, view.capacity, gl.DYNAMIC_DRAW);
              }
              gl.bufferSubData(gl.ARRAY_BUFFER, 0, view.data.subarray(0, view.count * /* inlined export .INSTANCE_STRIDE */
              16));
              this.uploads++;
              this.frameStats.uploadBytes += bytes;
              view.uploaded = view.uploadKey;
            }
            gl.useProgram(program);
            gl.enable(gl.BLEND);
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.CULL_FACE);
            gl.disable(gl.STENCIL_TEST);
            gl.colorMask(true, true, true, true);
            gl.blendEquation(gl.FUNC_ADD);
            gl.uniform1i(u.regionMode, region ? region.ready && regionTexture ? 1 : -1 : 0);
            gl.uniform1i(u.regionTexture, region ? 2 : 0);
            if (region) {
              const m = region.matrix || [1, 0, 0, 1, 0, 0];
              gl.uniformMatrix3fv(u.regionMatrix, false, [m[0], m[1], 0, m[2], m[3], 0, m[4], m[5], 1]);
              gl.uniform1f(u.regionThreshold, region.threshold || 0);
              gl.activeTexture(gl.TEXTURE2);
              gl.bindTexture(gl.TEXTURE_2D, regionTexture || this.white);
              gl.bindSampler(2, null);
            }
            applyBlend(gl, pass === "color" ? c.appearance.blend : "alpha");
            const appearance = atlasOf(e.simulation, c.appearance);
            gl.uniform1f(u.frameBlend, c.appearance.frameBlend && !builtinFire(c.appearance) ? 1 : 0);
            gl.uniformMatrix4fv(u.projection, false, projection);
            gl.uniform2f(u.atlas, appearance.columns, appearance.rows);
            const source = this.textureFor(e), texture = source.texture, normal = this.images.texture(e.normal);
            gl.uniform1i(u.pass, passId);
            gl.uniform1i(u.primitive, PRIMITIVES[c.appearance.primitive]);
            gl.uniform1i(u.hasTexture, texture ? 1 : 0);
            gl.uniform1i(u.hasNormal, normal ? 1 : 0);
            gl.uniform1i(u.texture, 0);
            gl.uniform1i(u.normal, 1);
            gl.uniform1f(u.glow, c.lighting.glow);
            gl.uniform1f(u.normalStrength, c.appearance.normalStrength);
            gl.uniform1f(u.flipY, c.appearance.flipY ? 1 : 0);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, texture || this.white);
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, normal || this.white);
            gl.bindSampler(0, this.sampler);
            gl.bindSampler(1, this.sampler);
            gl.uniform2f(u.texel, 1 / (source.width || 1), 1 / (source.height || 1));
            gl.uniform2f(u.normalTexel, 1 / (e.normal?.width || 1), 1 / (e.normal?.height || 1));
            const [sw, sh] = r._nativeSize, bx = projection[0] * sw, by = projection[1] * sh, cx = projection[4] * sw, cy = projection[5] * sh, bLength = Math.hypot(bx, by) || 1, cLength = Math.hypot(cx, cy) || 1;
            gl.uniformMatrix2fv(u.normalBasis, false, [bx / bLength, by / bLength, cx / cLength, cy / cLength]);
            gl.uniform4fv(u.material, opts.fxMaterial || [c.lighting.receive ? 1 : 0, 0, 0, 1]);
            gl.uniform1f(u.expand, 1);
            gl.uniform1f(u.gain, 1);
            gl.uniform1f(u.emissive, pipeline && pass === "color" && !lookProgram ? emissiveGain(c.lighting.glow) : 1);
            const scene = lookProgram && c.appearance.blend === "distort" ? (this.sceneCopy || (this.sceneCopy = new SceneCopy(gl))).capture() : null;
            if (lookProgram) setLookUniforms(gl, u, { time: e.simulation.time, config: c, resolution: r._nativeSize, scene });
            let restoreLit = null;
            if (litProgram) {
              const saved = [3, 4].map((unit) => {
                gl.activeTexture(gl.TEXTURE0 + unit);
                return [unit, gl.getParameter(gl.TEXTURE_BINDING_2D), gl.getParameter(gl.SAMPLER_BINDING)];
              });
              gl.activeTexture(gl.TEXTURE3);
              gl.bindTexture(gl.TEXTURE_2D, receiver.u_litLight);
              gl.bindSampler(3, null);
              gl.activeTexture(gl.TEXTURE4);
              gl.bindTexture(gl.TEXTURE_2D, receiver.u_litSunMask || this.white);
              gl.bindSampler(4, null);
              gl.uniform1i(u.litLight, 3);
              gl.uniform1i(u.litSunMask, 4);
              gl.uniform2fv(u.litViewport, receiver.u_litViewport);
              gl.uniform3fv(u.litAmbient, receiver.u_litAmbient);
              gl.uniform3fv(u.litSun, receiver.u_litSun);
              gl.uniform1f(u.litSunShadow, receiver.u_litSunShadow);
              gl.uniform1f(u.litReceive, 1);
              restoreLit = () => {
                for (const [unit, texture2, sampler] of saved) {
                  gl.activeTexture(gl.TEXTURE0 + unit);
                  gl.bindTexture(gl.TEXTURE_2D, texture2);
                  gl.bindSampler(unit, sampler);
                }
                gl.activeTexture(gl.TEXTURE0);
              };
            }
            this.timer.measure(() => gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, view.count));
            this.drawCalls++;
            this.frameStats.drawCalls++;
            restoreLit?.();
            scene?.restore();
            if (selfGlow) {
              gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
              gl.uniform1i(u.primitive, 0);
              gl.uniform1f(u.expand, 2.4);
              gl.uniform1f(u.gain, Math.min(c.lighting.glow * 0.18, 0.5) * (builtinFire(c.appearance) ? 0.12 : 1));
              this.timer.measure(() => gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, view.count));
              this.drawCalls++;
              this.frameStats.drawCalls++;
            }
          };
          return region ? withRegionUnit(gl, render) : render();
        }, opts.fxGLState);
      } catch (error) {
        if (this.lost || gl.isContextLost()) return;
        this.disable(`GPU \u7ED8\u5236\u5931\u8D25\uFF1A${error.message}`);
      }
    }
    inspect() {
      return {
        available: Boolean(this.bridge) && !this.graphics?.state?.blocked,
        backend: this.backend,
        fallbackReason: this.fallbackReason,
        capabilities: { additive: this.backend === "gpu", opticalSurfaces: Boolean(this.interceptSupported), ordering: this.bridge?.layoutSupported !== false },
        interceptSupported: this.interceptSupported,
        error: this.error,
        drawCalls: this.drawCalls,
        uploads: this.uploads,
        batches: this.entries.size,
        frame: { ...this.frameStats },
        gpu: this.timer?.inspect(),
        contextLost: this.lost,
        graphics: this.graphics?.state?.inspect(),
        resources: this.images?.inspect(),
        bufferBytes: [...this.entries.values()].reduce((n, e) => n + e.views.reduce((m, v) => m + v.capacity, 0), 0),
        resourceErrors: [...this.entries.values()].filter((e) => e.resourceError).map((e) => ({ id: e.simulation.config.id, error: e.resourceError })),
        shaderErrors: [...this.entries.values()].filter((e) => e.shaderError).map((e) => ({ id: e.simulation.config.id, error: e.shaderError }))
      };
    }
    dispose() {
      this.sceneCopy?.dispose();
      this.sceneCopy = null;
      this._before?.();
      this._layout?.();
      this._overlay?.();
      this._after?.();
      this.timer?.dispose();
      for (const id of [...this.entries.keys()]) this.remove(id);
      this.graphics?.release();
      this.graphics = null;
      if (this.gl) {
        if (!this.lost) {
          if (this.program) this.gl.deleteProgram(this.program);
          if (this.quad) this.gl.deleteBuffer(this.quad);
          if (this.white) this.gl.deleteTexture(this.white);
          if (this.sampler) this.gl.deleteSampler(this.sampler);
        }
      }
    }
  };

  // particles/src/examples.js
  var heart = Array.from({ length: 28 }, (_, k) => {
    const t = k / 28 * Math.PI * 2;
    return [Math.round(16 * Math.sin(t) ** 3 * 5), Math.round((13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) * 5)];
  });
  var fade2 = [[0, 1], [1, 0]];
  var look = (id) => ({ enabled: true, code: shaderTemplate(id).code });
  var inOut = [[0, 0], [0.15, 1], [0.75, 1], [1, 0]];
  var EXAMPLES = {
    "example-firework": {
      name: "\u70DF\u82B1",
      description: "\u706B\u7BAD\u5347\u7A7A\u3001\u5230\u9876\u70B8\u5F00\u3001\u706B\u82B1\u91CC\u518D\u95EA\u51E0\u4E0B\uFF1A\u4E09\u5C42\u7528\u300C\u6D88\u5931\u65F6\u300D\u4E32\u8D77\u6765",
      tags: "\u4E8B\u4EF6\u94FE",
      thumbTime: 1.7,
      rootId: "rocket",
      emitters: [
        {
          id: "rocket",
          name: "\u706B\u7BAD",
          y: -170,
          rate: 0,
          burst: 0,
          bursts: [{ id: "b1", time: 0, count: 1, cycles: 0, interval: 1.1 }],
          life: [1.05, 1.25],
          speed: [280, 330],
          direction: 0,
          spread: 18,
          size: [3, 4],
          maximum: 30,
          motion: { gravityY: -200 },
          curves: { size: [[0, 1], [1, 1]], alpha: [[0, 1], [1, 1]], color: [[0, "#fff3c4"], [1, "#ffd580"]] },
          appearance: { primitive: "soft", blend: "add" },
          trail: { mode: "each", segments: 12, width: 3, spacing: 4 },
          lighting: { glow: 0.6 },
          events: [{ id: "boom", on: "death", target: "burst", count: 70, inheritVelocity: 0.15, broadcast: "\u70DF\u82B1\u70B8\u5F00" }]
        },
        {
          id: "burst",
          name: "\u70B8\u5F00",
          eventOnly: true,
          rate: 0,
          burst: 0,
          life: [1.1, 1.7],
          speed: [70, 160],
          spread: 360,
          size: [3, 5],
          maximum: 1200,
          motion: { gravityY: -90, drag: 1.1 },
          curves: { size: [[0, 1], [1, 0.4]], alpha: [[0, 1], [0.7, 0.8], [1, 0]], color: [[0, "#ffffff"], [1, "#ffffff"]] },
          appearance: { primitive: "soft", blend: "add" },
          trail: { mode: "each", segments: 8, width: 2.4, spacing: 3 },
          setters: [{ id: "colour", stage: "init", target: "color", op: "set", source: {
            mode: "gradient",
            over: "random",
            stops: [[0, "#ff5f6d"], [0.25, "#ffc371"], [0.5, "#fff176"], [0.75, "#47e891"], [1, "#6fb8ff"]]
          } }],
          events: [{ id: "glint", on: "death", target: "twinkle", count: 1, probability: 0.35, inheritColor: true }]
        },
        {
          id: "twinkle",
          name: "\u95EA\u5149",
          eventOnly: true,
          rate: 0,
          burst: 0,
          life: [0.3, 0.6],
          speed: [0, 8],
          spread: 360,
          size: [3, 5],
          maximum: 400,
          curves: { size: [[0, 1], [1, 1]], alpha: [[0, 1], [0.25, 0.2], [0.5, 1], [0.75, 0.2], [1, 0]], color: [[0, "#ffffff"], [1, "#ffffff"]] },
          appearance: { primitive: "spark", blend: "add" }
        }
      ]
    },
    "example-rain": {
      name: "\u96E8\u548C\u6C34\u82B1",
      description: "\u96E8\u4E1D\u6309\u901F\u5EA6\u62C9\u957F\uFF0C\u843D\u5730\u90A3\u4E00\u523B\uFF08\u6D88\u5931\u65F6\uFF09\u6E85\u8D77\u51E0\u9897\u6C34\u82B1",
      tags: "\u4E8B\u4EF6",
      rootId: "rain",
      emitters: [
        {
          id: "rain",
          name: "\u96E8",
          y: 200,
          rate: 180,
          shape: { type: "rectangle", width: 620, height: 10 },
          direction: 180,
          spread: 4,
          speed: [500, 540],
          life: [0.72, 0.76],
          size: [1.6, 2.2],
          maximum: 400,
          curves: { size: [[0, 1], [1, 1]], alpha: [[0, 0.7], [1, 0.7]], color: [[0, "#a8d4ff"], [1, "#d8ecff"]] },
          appearance: { primitive: "soft", blend: "screen", orient: "stretch", stretch: 0.03 },
          events: [{ id: "splash", on: "death", target: "splash", count: 3, inheritVelocity: 0 }]
        },
        {
          id: "splash",
          name: "\u6C34\u82B1",
          eventOnly: true,
          rate: 0,
          burst: 0,
          life: [0.25, 0.42],
          speed: [40, 100],
          direction: 0,
          spread: 130,
          size: [1.6, 2.6],
          maximum: 900,
          motion: { gravityY: -520 },
          curves: { size: [[0, 1], [1, 0.6]], alpha: fade2, color: [[0, "#d8ecff"], [1, "#a8d4ff"]] },
          appearance: { primitive: "circle", blend: "screen" }
        }
      ]
    },
    "example-portal": {
      name: "\u4F20\u9001\u95E8",
      description: "\u7C92\u5B50\u6CBF\u5706\u73AF\u5207\u7EBF\u51FA\u53D1\uFF0C\u6F29\u6DA1\u628A\u5B83\u4EEC\u5377\u8FDB\u4E2D\u5FC3\uFF1B\u6BCF\u9897\u5E26\u4E00\u6761\u5C3E\u5DF4",
      tags: "\u6F29\u6DA1",
      rootId: "ring",
      emitters: [
        {
          id: "ring",
          name: "\u5149\u73AF",
          rate: 170,
          shape: { type: "ring", width: 170, height: 170, edge: true, orient: "tangent" },
          speed: [40, 70],
          spread: 10,
          life: [1.2, 1.9],
          size: [3, 5],
          maximum: 600,
          forces: [{ id: "swirl", type: "vortex", strength: 110, pull: 55, x: 0, y: 0, radius: 0 }],
          curves: { size: [[0, 1], [1, 0.3]], alpha: inOut, color: [[0, "#7ee0ff"], [0.5, "#c58cff"], [1, "#ff6bd6"]] },
          appearance: { primitive: "soft", blend: "add" },
          trail: { mode: "each", segments: 6, width: 2, spacing: 3 },
          lighting: { glow: 0.5 }
        },
        {
          id: "core",
          name: "\u4E2D\u5FC3",
          rate: 30,
          speed: [0, 6],
          spread: 360,
          life: [0.8, 1.2],
          size: [40, 70],
          maximum: 80,
          curves: { size: [[0, 0.6], [1, 1.2]], alpha: [[0, 0], [0.3, 0.35], [1, 0]], color: [[0, "#b28cff"], [1, "#5f7bff"]] },
          appearance: { primitive: "soft", blend: "add" }
        }
      ]
    },
    "example-magic-dust": {
      name: "\u9B54\u6CD5\u5C18",
      description: "\u661F\u661F\u987A\u7740\u770B\u4E0D\u89C1\u7684\u6C14\u6D41\uFF08\u566A\u58F0\u573A\uFF09\u98D8\uFF0C\u5927\u5C0F\u5FFD\u5927\u5FFD\u5C0F",
      tags: "\u566A\u58F0\u573A",
      rootId: "dust",
      emitters: [
        {
          id: "dust",
          name: "\u661F\u5C18",
          rate: 45,
          shape: { type: "circle", width: 260, height: 150 },
          speed: [4, 14],
          spread: 360,
          life: [2.5, 4],
          size: [5, 9],
          maximum: 300,
          rotation: [0, 360],
          spin: [-60, 60],
          forces: [{ id: "flow", type: "curl", strength: 70, scale: 0.012, speed: 0.35, radius: 0 }],
          curves: { size: [[0, 1], [1, 1]], alpha: inOut, color: [[0, "#fff1a8"], [0.5, "#ffc3e1"], [1, "#b8a8ff"]] },
          setters: [{ id: "pulse", stage: "update", target: "size", op: "mul", source: {
            mode: "curve",
            over: "age",
            span: 0.9,
            keys: [[0, 0.7], [0.5, 1.3], [1, 0.7]]
          } }],
          appearance: { primitive: "star", blend: "screen" }
        }
      ]
    },
    "example-heart": {
      name: "\u7231\u5FC3",
      description: "\u6CBF\u4E00\u6761\u5FC3\u5F62\u8DEF\u5F84\u51FA\u751F\uFF0C\u671D\u5916\u98DE\uFF1A\u8DEF\u5F84\u5F62\u72B6 + \u6CD5\u7EBF\u671D\u5411",
      tags: "\u8DEF\u5F84",
      rootId: "heart",
      emitters: [
        {
          id: "heart",
          name: "\u5FC3",
          rate: 140,
          shape: { type: "path", points: heart, closed: true, orient: "normal" },
          speed: [20, 45],
          spread: 10,
          life: [0.8, 1.2],
          size: [3, 6],
          maximum: 300,
          motion: { drag: 1.2 },
          curves: { size: fade2, alpha: [[0, 1], [1, 0]], color: [[0, "#ff9ac1"], [1, "#ff3d6e"]] },
          appearance: { primitive: "soft", blend: "add" },
          lighting: { glow: 0.4 }
        }
      ]
    },
    "example-spiral": {
      name: "\u87BA\u65CB",
      description: "\u65B9\u5411\u5199\u6210\u5F0F\u5B50 time * 540\uFF1A\u53D1\u5C04\u53E3\u4E00\u76F4\u5728\u8F6C\uFF0C\u7529\u51FA\u4E00\u6761\u87BA\u65CB",
      tags: "\u5F0F\u5B50",
      rootId: "spiral",
      emitters: [
        {
          id: "spiral",
          name: "\u5149\u70B9",
          rate: 160,
          speed: [110, 120],
          spread: 4,
          life: [1.4, 1.6],
          size: [4, 6],
          maximum: 400,
          exprs: { direction: "time * 540", size: "3 + p.random * 4" },
          curves: { size: fade2, alpha: [[0, 1], [1, 0]], color: [[0, "#7ee0ff"], [0.5, "#8f7bff"], [1, "#ff6bd6"]] },
          appearance: { primitive: "soft", blend: "add" }
        }
      ]
    },
    "example-fireflies": {
      name: "\u8424\u706B\u866B",
      description: "\u4E00\u6BB5\u4EE3\u7801\uFF1A\u6BCF\u53EA\u8424\u706B\u866B\u6162\u6162\u98D8\u5411\u9F20\u6807\uFF0C\u8FD8\u4F1A\u81EA\u5DF1\u6643",
      tags: "\u4EE3\u7801",
      rootId: "fly",
      modules: { chase: { name: "\u8FFD\u7740\u9F20\u6807", code: `// \u6BCF\u5E27\uFF1A\u671D\u9F20\u6807\u52A0\u4E00\u70B9\u901F\u5EA6\uFF0C\u518D\u5DE6\u53F3\u6643
function onUpdate(p, ctx) {
    const at = ctx.worldPosition(p);
    p.vx += (ctx.mouse.x - at.x) * 0.6 * ctx.dt + Math.cos(p.age * 3 + p.size) * 40 * ctx.dt;
    p.vy += (ctx.mouse.y - at.y) * 0.6 * ctx.dt + Math.sin(p.age * 2.3 + p.size) * 40 * ctx.dt;
    p.vx *= 0.98;
    p.vy *= 0.98;
}
` } },
      emitters: [
        {
          id: "fly",
          name: "\u8424\u706B",
          rate: 8,
          shape: { type: "rectangle", width: 300, height: 200 },
          speed: [0, 10],
          spread: 360,
          life: [5, 8],
          size: [5, 8],
          maximum: 60,
          curves: { size: [[0, 1], [1, 1]], alpha: [[0, 0], [0.1, 1], [0.2, 0.4], [0.35, 1], [0.5, 0.5], [0.7, 1], [0.9, 0.6], [1, 0]], color: [[0, "#e8ff9a"], [1, "#b9ff6b"]] },
          script: { moduleId: "chase", enabled: true },
          appearance: { primitive: "soft", blend: "add" },
          lighting: { glow: 0.8, illuminate: 0.6, radius: 60 }
        }
      ]
    },
    "example-text": {
      name: "\u6587\u5B57\u7C92\u5B50",
      description: "\u4ECE\u4E00\u6BB5\u6587\u5B57\u7684\u8F6E\u5ED3\u4E0A\u53D1\u5C04\uFF1A\u6587\u5B57\u5F62\u72B6 + \u53EA\u4ECE\u8FB9\u7F18",
      tags: "\u6587\u5B57",
      rootId: "text",
      emitters: [
        {
          id: "text",
          name: "\u6587\u5B57",
          rate: 900,
          shape: { type: "text", text: "GANDI", width: 320, mode: "edge", orient: "normal" },
          speed: [2, 9],
          spread: 20,
          life: [0.35, 0.6],
          size: [2.5, 4],
          maximum: 700,
          curves: { size: fade2, alpha: [[0, 1], [1, 0]], color: [[0, "#b9f0ff"], [1, "#2d8cff"]] },
          appearance: { primitive: "spark", blend: "add" }
        }
      ]
    },
    "example-bubbles": {
      name: "\u6CE1\u6CE1",
      description: "\u5916\u89C2\u7740\u8272\u5668\u753B\u7684\u6CE1\u6CE1\uFF1A\u5F69\u8272\u8584\u819C\u8FB9\u3001\u4E00\u4E2A\u9AD8\u5149\uFF0C\u6162\u6162\u5F80\u4E0A\u98D8",
      tags: "\u7740\u8272\u5668",
      thumbTime: 2.5,
      rootId: "bubbles",
      emitters: [
        {
          id: "bubbles",
          name: "\u6CE1",
          y: -170,
          rate: 6,
          shape: { type: "rectangle", width: 360, height: 10 },
          direction: 0,
          spread: 12,
          speed: [40, 70],
          life: [4, 6],
          size: [26, 54],
          maximum: 60,
          motion: { noise: 30 },
          curves: { size: [[0, 0.6], [0.2, 1], [1, 1]], alpha: [[0, 0], [0.1, 1], [0.92, 1], [1, 0]], color: [[0, "#ffffff"], [1, "#ffffff"]] },
          appearance: { primitive: "soft", blend: "alpha", shader: look("bubble") }
        }
      ]
    },
    "example-haze": {
      name: "\u70ED\u6D6A",
      description: "\u706B\u82D7\u4E0A\u9762\u4E00\u5C42\u770B\u4E0D\u89C1\u7684\u7C92\u5B50\uFF0C\u628A\u540E\u9762\u7684\u753B\u9762\u626D\u4E00\u626D\uFF08\u6DF7\u5408\u65B9\u5F0F\uFF1A\u626D\u66F2\uFF09",
      tags: "\u7740\u8272\u5668 \xB7 \u626D\u66F2",
      thumbTime: 1.5,
      rootId: "fire",
      emitters: [
        {
          id: "fire",
          name: "\u706B",
          y: -120,
          rate: 40,
          shape: { type: "rectangle", width: 60, height: 6 },
          direction: 0,
          spread: 10,
          speed: [60, 90],
          life: [0.7, 1],
          size: [26, 36],
          maximum: 120,
          curves: { size: [[0, 1], [1, 0.4]], alpha: inOut, color: [[0, "#ffffff"], [1, "#ffffff"]] },
          appearance: { primitive: "soft", blend: "add", shader: look("flame") }
        },
        {
          id: "haze",
          name: "\u70ED\u6C14",
          y: -60,
          rate: 14,
          shape: { type: "rectangle", width: 70, height: 10 },
          direction: 0,
          spread: 8,
          speed: [50, 70],
          life: [1.4, 1.8],
          size: [70, 100],
          maximum: 60,
          curves: { size: [[0, 0.6], [1, 1.2]], alpha: inOut, color: [[0, "#ffffff"], [1, "#ffffff"]] },
          appearance: { primitive: "soft", blend: "distort", distort: 6, shader: look("haze") }
        }
      ]
    },
    "example-shockwave": {
      name: "\u51B2\u51FB\u6CE2",
      description: "\u4E00\u5708\u5F80\u5916\u6269\u7684\u626D\u66F2\uFF1A\u6DF7\u5408\u65B9\u5F0F\u9009\u300C\u626D\u66F2\u300D\u3001\u4E0D\u5199\u4EE3\u7801\u5C31\u662F\u8FD9\u6837",
      tags: "\u626D\u66F2",
      thumbTime: 0.5,
      rootId: "wave",
      emitters: [
        {
          id: "wave",
          name: "\u6CE2\u7EB9",
          rate: 0,
          burst: 0,
          bursts: [{ id: "b1", time: 0, count: 1, cycles: 0, interval: 1.2 }],
          speed: [0, 0],
          life: [0.9, 0.9],
          size: [40, 40],
          maximum: 4,
          curves: { size: [[0, 0.2], [1, 6]], alpha: [[0, 1], [1, 0]], color: [[0, "#ffffff"], [1, "#ffffff"]] },
          appearance: { primitive: "soft", blend: "distort", distort: 24 }
        },
        {
          id: "flash",
          name: "\u95EA\u5149",
          rate: 0,
          burst: 0,
          bursts: [{ id: "b1", time: 0, count: 1, cycles: 0, interval: 1.2 }],
          speed: [0, 0],
          life: [0.9, 0.9],
          size: [40, 40],
          maximum: 4,
          curves: { size: [[0, 0.2], [1, 6]], alpha: [[0, 1], [0.6, 0.7], [1, 0]], color: [[0, "#ffffff"], [0.4, "#bfe6ff"], [1, "#6fb8ff"]] },
          appearance: { primitive: "soft", blend: "add", shader: look("ring") }
        }
      ]
    },
    "example-stars": {
      name: "\u661F\u661F",
      description: "\u5916\u89C2\u7740\u8272\u5668\u753B\u4E94\u89D2\u661F\uFF0C\u6BCF\u9897\u6309\u81EA\u5DF1\u7684\u968F\u673A\u6570\u95EA",
      tags: "\u7740\u8272\u5668",
      thumbTime: 1.2,
      rootId: "stars",
      emitters: [
        {
          id: "stars",
          name: "\u661F",
          rate: 24,
          shape: { type: "rectangle", width: 420, height: 260 },
          speed: [0, 6],
          spread: 360,
          life: [1.5, 2.5],
          size: [16, 30],
          maximum: 80,
          curves: { size: [[0, 0], [0.2, 1], [0.8, 1], [1, 0]], alpha: [[0, 1], [1, 1]], color: [[0, "#fff3b0"], [1, "#ffd166"]] },
          appearance: { primitive: "soft", blend: "add", shader: look("star") }
        }
      ]
    },
    "example-plasma": {
      name: "\u80FD\u91CF\u7403",
      description: "\u5916\u89C2\u7740\u8272\u5668\uFF1A\u6BCF\u4E2A\u7403\u91CC\u7684\u989C\u8272\u81EA\u5DF1\u6D41\u52A8\uFF08\u7B49\u79BB\u5B50\uFF09",
      tags: "\u7740\u8272\u5668",
      thumbTime: 1,
      rootId: "orbs",
      emitters: [
        {
          id: "orbs",
          name: "\u5149\u7403",
          rate: 5,
          shape: { type: "circle", width: 200, height: 120 },
          speed: [10, 30],
          spread: 360,
          life: [2, 3],
          size: [50, 80],
          maximum: 20,
          curves: { size: [[0, 0], [0.15, 1], [0.85, 1], [1, 0]], alpha: [[0, 1], [1, 1]], color: [[0, "#ffffff"], [1, "#ffffff"]] },
          appearance: { primitive: "soft", blend: "screen", shader: look("plasma") }
        }
      ]
    }
  };

  // particles/src/preset-textures.js
  var cloud = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 128 128">
<defs><radialGradient id="p"><stop stop-color="white" stop-opacity=".8"/><stop offset=".45" stop-color="white" stop-opacity=".65"/><stop offset="1" stop-color="white" stop-opacity="0"/></radialGradient>
<filter id="w" x="-30%" y="-30%" width="160%" height="160%"><feTurbulence type="fractalNoise" baseFrequency=".045" numOctaves="3" seed="18" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="16" xChannelSelector="R" yChannelSelector="G"/><feGaussianBlur stdDeviation="1.2"/></filter></defs>
<g fill="url(#p)" filter="url(#w)"><ellipse cx="61" cy="64" rx="37" ry="39"/><ellipse cx="43" cy="56" rx="25" ry="31"/><ellipse cx="81" cy="47" rx="28" ry="25"/><ellipse cx="83" cy="79" rx="28" ry="27"/><ellipse cx="48" cy="84" rx="27" ry="24"/><ellipse cx="54" cy="35" rx="23" ry="21"/></g></svg>`;
  var SMOKE_TEXTURE = `data:image/svg+xml,${encodeURIComponent(cloud)}`;

  // particles/src/script-examples.js
  var RAIN_SCRIPT = normalizeModule({ id: "rainGround", name: "\u6309\u843D\u5730\u9AD8\u5EA6\u8F6C\u6362", code: `const parameters = [
    {key:'rippleEmitter',label:'\u6D9F\u6F2A\u53D1\u5C04\u5668',type:'emitter',default:'ripples'},
    {key:'farY',label:'\u8FDC\u5904\u843D\u5730 Y',type:'number',default:-20},
    {key:'nearY',label:'\u8FD1\u5904\u843D\u5730 Y',type:'number',default:-170},
    {key:'farSize',label:'\u8FDC\u5904\u6D9F\u6F2A\u5C3A\u5BF8',type:'number',default:8,min:1,max:2048},
    {key:'nearSize',label:'\u8FD1\u5904\u6D9F\u6F2A\u5C3A\u5BF8',type:'number',default:32,min:1,max:2048}
];

function onSpawn(p, ctx) {
    p.data.groundY = ctx.random(ctx.params.farY, ctx.params.nearY);
}

function onUpdate(p, ctx) {
    const y = ctx.screenPosition(p).y;
    if (y <= p.data.groundY) {
        if (!ctx.inRegion(p, ctx.params.rippleEmitter)) {
            p.kill();
            return;
        }
        const span = ctx.params.farY - ctx.params.nearY;
        const depth = span === 0 ? 0 : ctx.clamp((ctx.params.farY - p.data.groundY) / span, 0, 1);
        p.convert(ctx.params.rippleEmitter, {
            size: ctx.lerp(ctx.params.farSize, ctx.params.nearSize, depth),
            velocity: [0, 0]
        });
    }
}
` });
  var RIPPLE_TEXTURE = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><ellipse cx="64" cy="64" rx="58" ry="24" fill="none" stroke="white" stroke-width="3"/></svg>');
  var rainScriptTemplate = (rain) => ({ name: "\u96E8\u6C34\u6D9F\u6F2A\uFF08\u811A\u672C\uFF09", rootId: "rain", modules: { rainGround: RAIN_SCRIPT }, emitters: [
    { ...rain, id: "rain", name: "\u96E8\u6EF4", cameraMode: "unfollow", life: [3, 3], script: { enabled: true, moduleId: "rainGround", params: { rippleEmitter: "ripples" } }, environment: { recycle: false } },
    {
      id: "ripples",
      name: "\u6D9F\u6F2A",
      rate: 0,
      burst: 0,
      cameraMode: "unfollow",
      life: [0.45, 0.8],
      speed: [0, 0],
      rotation: [0, 0],
      spin: [0, 0],
      size: [8, 32],
      appearance: { source: RIPPLE_TEXTURE },
      curves: { size: [[0, 0.15], [1, 1]], alpha: [[0, 1], [1, 0]], color: [[0, "#b2d6ef"]] },
      lighting: { receive: true, glow: 0, illuminate: 0 }
    }
  ] });

  // particles/src/presets.js
  var flames = { receive: false, glow: 1.3, illuminate: 1, radius: 180 };
  var PRESETS = {
    fire: {
      name: "\u706B\u7130",
      rate: 100,
      life: [0.65, 1.4],
      speed: [24, 52],
      direction: 0,
      spread: 50,
      size: [18, 32],
      rotation: [-8, 8],
      spin: [-6, 6],
      shape: { type: "line", width: 18 },
      motion: { gravityY: 24, noise: 36, frequency: 1.1, drag: 0.55 },
      lighting: flames,
      appearance: { primitive: "flame", aspect: 0.75, fps: 24 },
      curves: {
        color: [[0, "#fff1b2"], [0.18, "#ffd365"], [0.5, "#ff861c"], [0.8, "#e6420d"], [1, "#642213"]],
        size: [[0, 0.7], [0.18, 1], [0.48, 0.65], [0.75, 0.28], [1, 0]],
        alpha: [[0, 0.9], [0.18, 1], [0.45, 0.45], [0.8, 0.08], [1, 0]],
        speed: [[0, 0.85], [0.4, 1], [1, 1.1]]
      }
    },
    smoke: {
      name: "\u70DF\u96FE",
      rate: 24,
      life: [1.5, 2.8],
      speed: [16, 30],
      direction: 0,
      spread: 30,
      size: [30, 50],
      spin: [-18, 18],
      motion: { gravityY: 7, windX: 5, noise: 10, frequency: 0.45, drag: 0.3 },
      appearance: { source: SMOKE_TEXTURE, blend: "alpha" },
      lighting: { receive: true, glow: 0, illuminate: 0 },
      curves: { color: [[0, "#68636b"], [0.4, "#89858d"], [1, "#aaa7af"]], size: [[0, 0.55], [0.35, 1.1], [1, 1.8]], alpha: [[0, 0], [0.14, 0.28], [0.5, 0.2], [1, 0]] }
    },
    sparks: {
      name: "\u706B\u82B1",
      rate: 30,
      life: [0.4, 1],
      speed: [100, 220],
      direction: 0,
      spread: 120,
      size: [2, 5],
      motion: { gravityY: -220, drag: 0.4 },
      lighting: flames,
      appearance: { primitive: "streak", blend: "add", aspect: 0.25 },
      curves: { color: [[0, "#fff3b0"], [1, "#ff520b"]] }
    },
    explosion: {
      name: "\u7206\u70B8",
      rate: 0,
      burst: 160,
      loop: false,
      life: [0.3, 1],
      speed: [80, 280],
      spread: 360,
      size: [8, 20],
      motion: { drag: 2, gravityY: -30 },
      lighting: flames,
      curves: { color: [[0, "#fff4bd"], [0.4, "#ff941f"], [1, "#a82a15"]], alpha: [[0, 1], [1, 0]] }
    },
    rain: {
      name: "\u96E8",
      x: 0,
      y: 210,
      rate: 220,
      life: [1.1, 1.7],
      speed: [350, 500],
      direction: 175,
      spread: 4,
      size: [12, 24],
      rotation: [175, 175],
      environment: { recycle: true },
      shape: { type: "line", width: 800, followCamera: true },
      appearance: { primitive: "streak", aspect: 0.07 },
      curves: { color: [[0, "#b2d6ef"]], size: [[0, 1], [1, 1]], alpha: [[0, 0.45], [0.9, 0.45], [1, 0]] }
    },
    snow: {
      name: "\u96EA",
      y: 210,
      rate: 70,
      life: [4, 8],
      speed: [30, 65],
      direction: 180,
      spread: 25,
      size: [2, 7],
      shape: { type: "line", width: 800, followCamera: true },
      environment: { recycle: true },
      motion: { windX: 4, noise: 9, frequency: 0.4 },
      curves: { size: [[0, 1], [1, 1]], alpha: [[0, 0], [0.1, 0.8], [0.9, 0.8], [1, 0]] }
    },
    fog: {
      name: "\u96FE",
      rate: 12,
      life: [6, 10],
      speed: [3, 10],
      direction: 90,
      spread: 40,
      size: [120, 200],
      shape: { type: "rectangle", width: 700, height: 350, followCamera: true },
      environment: { recycle: true },
      motion: { windX: 1, noise: 3 },
      curves: { size: [[0, 0.7], [1, 1.5]], color: [[0, "#adb7c5"]], alpha: [[0, 0], [0.3, 0.12], [0.7, 0.12], [1, 0]] }
    },
    dust: {
      name: "\u5C18\u57C3",
      rate: 20,
      life: [4, 8],
      speed: [2, 6],
      spread: 360,
      size: [1, 4],
      shape: { type: "rectangle", width: 640, height: 360, followCamera: true },
      motion: { noise: 3 },
      environment: { recycle: true },
      curves: { alpha: [[0, 0], [0.2, 0.5], [0.8, 0.5], [1, 0]] }
    },
    bullets: {
      name: "\u6563\u5C04\u5F39\u5E55",
      rate: 12,
      life: [3, 4],
      speed: [170, 210],
      direction: 0,
      spread: 45,
      size: [6, 9],
      appearance: { primitive: "circle" },
      lighting: { receive: false, glow: 0.5 },
      curves: { size: [[0, 1], [1, 1]], alpha: [[0, 1], [1, 1]], color: [[0, "#70c8ff"]] },
      collision: { enabled: true, response: "die", radius: 3 }
    },
    ring: {
      name: "\u73AF\u5F62\u5F39\u5E55",
      rate: 0,
      burst: 48,
      burstEven: true,
      life: [3, 3],
      speed: [150, 150],
      spread: 360,
      size: [7, 7],
      appearance: { primitive: "circle" },
      lighting: { receive: false, glow: 0.7 },
      curves: { size: [[0, 1], [1, 1]], alpha: [[0, 1], [1, 1]], color: [[0, "#d784ff"]] },
      collision: { enabled: true, radius: 3 }
    },
    impact: { name: "\u547D\u4E2D\u7206\u70B9", rate: 0, burst: 32, life: [0.15, 0.5], speed: [40, 160], spread: 360, size: [3, 8], motion: { drag: 3 }, lighting: { receive: false, glow: 1 }, curves: { color: [[0, "#ffffff"], [1, "#68c4ff"]] } },
    trail: { name: "\u7C92\u5B50\u5C3E\u8FF9", rate: 0, life: [0.2, 0.6], speed: [0, 5], spread: 360, size: [8, 14], trail: { mode: "particles", spacing: 5 }, lighting: { receive: false, glow: 0.6 }, curves: { color: [[0, "#a8edff"], [1, "#367cff"]] } },
    ribbon: { name: "\u5E26\u72B6\u62D6\u5C3E", rate: 0, trail: { mode: "ribbon", spacing: 4, lifetime: 0.6, width: 12, breakDistance: 160 }, lighting: { receive: false, glow: 0.4 }, curves: { color: [[0, "#afffff"], [1, "#3060ff"]], alpha: [[0, 1], [1, 0]] } },
    orb: {
      name: "\u6CD5\u672F\u5149\u7403",
      rate: 50,
      life: [0.4, 0.9],
      speed: [3, 15],
      spread: 360,
      size: [12, 24],
      shape: { type: "circle", width: 30, height: 30 },
      motion: { noise: 8 },
      lighting: { receive: false, glow: 1.4, illuminate: 1, radius: 180 },
      curves: { color: [[0, "#d5ffff"], [0.4, "#58bfff"], [1, "#6045df"]] }
    }
  };
  PRESETS.rainRipples = { ...PRESETS.rain, name: "\u96E8\u6C34\u6D9F\u6F2A\uFF08\u811A\u672C\uFF09" };
  var presetConfig = (name, id) => normalizeEmitter({ ...PRESETS[name] || PRESETS.fire, id, template: PRESETS[name] ? name : "fire" }, id);
  var LAYER_NAMES = { smoke: "\u70DF", sparks: "\u706B\u661F", explosion: "\u706B\u56E2", rain: "\u96E8\u4E1D", snow: "\u96EA\u82B1", fog: "\u96FE\u56E2", dust: "\u5C18\u7C92", bullets: "\u5B50\u5F39", ring: "\u5B50\u5F39", impact: "\u706B\u661F", trail: "\u5C3E\u8FF9", ribbon: "\u62D6\u5C3E", orb: "\u5149\u70B9" };
  var PRESET_GROUPS = { fire: { name: "\u706B\u7130", rootId: "main", emitters: [
    { ...PRESETS.fire, id: "main", name: "\u706B", template: "fire", transition: { enabled: true, targetId: "smoke", unit: "life", at: 0.68, probability: 0.45, inheritVelocity: 0.35, inheritSize: false } },
    { ...PRESETS.smoke, id: "smoke", name: "\u70DF", template: "smoke", rate: 0 }
  ] } };
  PRESET_GROUPS.rainRipples = rainScriptTemplate(PRESETS.rain);
  var uniqueId = (base, occupied) => {
    let id = base.slice(0, 80), n = 2;
    while (occupied.has(id)) {
      const suffix = `_${n++}`;
      id = base.slice(0, 80 - suffix.length) + suffix;
    }
    occupied.add(id);
    return id;
  };
  var presetCache = /* @__PURE__ */ new Map();
  var THUMB_TIMES = { explosion: 0.18, impact: 0.1, sparks: 0.4, ring: 0.35, rain: 1.2, rainRipples: 1.2, snow: 4, fog: 4, dust: 4 };
  var presetAsset = (name) => {
    if (presetCache.has(name)) return presetCache.get(name);
    let raw = null;
    if (PRESET_GROUPS[name]) {
      const g2 = PRESET_GROUPS[name];
      raw = { id: name, name: g2.name || PRESETS[name]?.name || name, folder: "", rootId: g2.rootId, emitters: copy(g2.emitters), ...g2.modules ? { modules: copy(g2.modules) } : {}, rev: 0 };
    } else if (PRESETS[name]) raw = { id: name, name: PRESETS[name].name || name, folder: "", rootId: "main", emitters: [{ ...copy(PRESETS[name]), id: "main", template: name, name: LAYER_NAMES[name] || "\u5C42 1" }], rev: 0 };
    if (raw && THUMB_TIMES[name]) raw.thumbTime = THUMB_TIMES[name];
    const asset = raw ? { ...normalizeAsset(raw, name), builtin: true } : null;
    if (asset) presetCache.set(name, asset);
    return asset;
  };
  var presetAssets = () => Object.keys(PRESETS).map(presetAsset).filter(Boolean);
  var exampleCache = /* @__PURE__ */ new Map();
  var exampleAsset = (id) => {
    if (exampleCache.has(id)) return exampleCache.get(id);
    const raw = EXAMPLES[id];
    const asset = raw ? { ...normalizeAsset({ ...copy(raw), id, rev: 0 }, id), builtin: true, example: true } : null;
    if (asset) exampleCache.set(id, asset);
    return asset;
  };
  var exampleAssets = () => Object.keys(EXAMPLES).map(exampleAsset).filter(Boolean);
  var resolveAsset = (id, assets = {}) => (Object.hasOwn(assets || {}, id) ? assets[id] : null) || presetAsset(id) || exampleAsset(id);
  var instantiateAsset = (asset, rootInstanceId, existing = [], separator = "_", { params } = {}) => {
    const values = paramValues(asset.params, params);
    const occupied = new Set(existing);
    occupied.add(rootInstanceId);
    const ids = /* @__PURE__ */ new Map([[asset.rootId, rootInstanceId]]);
    for (const e of asset.emitters) if (e.id !== asset.rootId) ids.set(e.id, uniqueId(`${rootInstanceId}${separator}${e.id}`, occupied));
    return asset.emitters.map((layer) => {
      const e = compileLayer(layer, asset.params || [], values, asset.attributes || []);
      const script = copy(e.script || {}), source = asset.modules?.[script.moduleId], module = source ? normalizeModule(source) : null;
      script.params ||= {};
      for (const def of module?.parameters || []) if (def.type === "emitter") {
        const old = script.params[def.key] ?? def.default;
        script.params[def.key] = ids.get(old) || old;
      }
      return normalizeEmitter({
        ...copy(e),
        id: ids.get(e.id),
        template: asset.id,
        script,
        siblings: Object.fromEntries(ids),
        transition: { ...e.transition, targetId: ids.get(e.transition?.targetId) || e.transition?.targetId || "" },
        events: (e.events || []).map((ev) => ({ ...ev, target: ids.get(ev.target) || ev.target }))
      }, ids.get(e.id));
    });
  };
  var migrateLegacyState = (value) => {
    if (!value || !Array.isArray(value.emitters)) return value;
    const state2 = copy(value), occupied = new Set(state2.emitters.map((e) => e?.id)), additions = [];
    for (const e of state2.emitters) {
      const old = e?.appearance;
      if (!old || !Object.hasOwn(old, "smoke")) continue;
      const amount = clamp(number(old.smoke, 1), 0, 3);
      delete old.smoke;
      if (!amount || old.primitive !== "flame" || old.source || old.videoTargetId || old.videoTargetName || e.transition?.enabled || e.transition?.targetId) continue;
      if (state2.emitters.length + additions.length >= LIMITS.emitters) throw Error("\u65E7\u70DF\u96FE\u914D\u7F6E\u9700\u8981\u4E00\u4E2A\u666E\u901A\u53D1\u5C04\u5668\uFF0C\u8BF7\u5148\u91CA\u653E\u53D1\u5C04\u5668\u540D\u989D");
      const id = uniqueId(`${e.id}_smoke`, occupied), smoke = presetConfig("smoke", id);
      Object.assign(smoke, { name: `${e.name || e.id}\u70DF\u96FE`.slice(0, 80), rate: 0, x: e.x, y: e.y, angle: e.angle, space: e.space, enabled: e.enabled !== false });
      smoke.order = copy(e.order || smoke.order);
      smoke.lighting.layer = e.lighting?.layer || 1;
      smoke.lighting.affectsLayers = copy(e.lighting?.affectsLayers || "all");
      smoke.motion.windX = number(e.motion?.windX, 5) * 0.6;
      smoke.motion.windY = number(e.motion?.windY) * 0.3;
      additions.push(smoke);
      e.transition = { enabled: true, targetId: id, unit: "life", at: 0.68, probability: Math.min(1, amount * 0.45), inheritVelocity: 0.35, inheritSize: false };
    }
    state2.emitters.push(...additions);
    for (const [name, t] of Object.entries(state2.templates || {})) if (t?.appearance && Object.hasOwn(t.appearance, "smoke")) {
      const emitters = migrateLegacyState({ emitters: [t] }).emitters;
      state2.templates[name] = emitters.length > 1 ? { name: t.name || name, rootId: t.id, emitters } : emitters[0];
    }
    return state2;
  };

  // core/src/l10n.js
  function uiText(text, params) {
    const translate = globalThis.__gandi3Engine?.t;
    if (typeof translate === "function") {
      try {
        return translate(text, params);
      } catch {
      }
    }
    if (!params) {
      return text;
    }
    return String(text).replace(/\{(\w+)\}/g, (whole, name) => params[name] === void 0 ? whole : String(params[name]));
  }
  function uiLocale() {
    try {
      return String(globalThis.__gandi3Engine?.locale?.() || "zh-cn").toLowerCase();
    } catch {
      return "zh-cn";
    }
  }
  function createBlockText(runtime, tables = {}) {
    const localeNow = () => {
      try {
        const fm = runtime?.getOriginalFormatMessage?.();
        return String(fm?.setup?.().locale || "zh-cn").toLowerCase();
      } catch {
        return "zh-cn";
      }
    };
    const slotsOf = (text) => {
      const names = [];
      for (const match of String(text).matchAll(/\[([^\]]+)\]/g)) {
        names.push(match[1]);
      }
      return names.join(",");
    };
    const warned = /* @__PURE__ */ new Set();
    const checked = (text, translated) => {
      if (!text.includes("[") || slotsOf(text) === slotsOf(translated)) {
        return translated;
      }
      if (!warned.has(text)) {
        warned.add(text);
        console.warn(`[l10n] \u8BD1\u6587\u91CC\u53C2\u6570\u7684\u5148\u540E\u548C\u539F\u6587\u4E0D\u4E00\u6837\uFF0C\u5148\u7528\u539F\u6587\uFF1A\u300C${text}\u300D\u2192\u300C${translated}\u300D`);
      }
      return text;
    };
    return (text) => {
      const locale = localeNow();
      const exact = tables[locale];
      if (exact && typeof exact[text] === "string") {
        return checked(text, exact[text]);
      }
      if (locale.startsWith("zh")) {
        return text;
      }
      const language = tables[locale.split("-")[0]];
      if (language && typeof language[text] === "string") {
        return checked(text, language[text]);
      }
      const english = tables.en;
      return english && typeof english[text] === "string" ? checked(text, english[text]) : text;
    };
  }

  // particles/src/pixels.js
  var cache2 = /* @__PURE__ */ new Map();
  var MAX = 512;
  var costumeUrl = (runtime, source) => {
    if (source.startsWith("costume-ref:")) {
      return resolveCostume(runtime, source, null)?.costume?.asset?.encodeDataURI?.() || null;
    }
    const name = source.slice("costume:".length);
    for (const t of runtime?.targets || []) {
      if (!t.isOriginal && t.isOriginal !== void 0) {
        continue;
      }
      const c = (t.getCostumes?.() || t.sprite?.costumes || []).find((x) => costumeIs(x, name));
      if (c?.asset) {
        return c.asset.encodeDataURI();
      }
    }
    return null;
  };
  var fileUrl = (runtime, source) => {
    const vm = runtime?.extensionManager?.vm;
    const file = vm?.getGandiAssetsFileList?.().find((f) => f.fullName === source);
    const asset = file && vm.getGandiAssetById(file.id)?.asset;
    if (!asset?.data) {
      return null;
    }
    const mime = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml" }[source.split(".").at(-1).toLowerCase()];
    return mime ? URL.createObjectURL(new Blob([asset.data], { type: mime })) : null;
  };
  var rasterize = (image, maxSide) => {
    const w = image.naturalWidth || image.width, h = image.naturalHeight || image.height;
    const scale = Math.min(1, maxSide / Math.max(w, h, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const g2 = canvas.getContext("2d", { willReadFrequently: true });
    g2.drawImage(image, 0, 0, canvas.width, canvas.height);
    return g2.getImageData(0, 0, canvas.width, canvas.height);
  };
  var textPixels = (text, font = "sans-serif", maxSide = 512) => {
    if (typeof document === "undefined") {
      return null;
    }
    const key = `text:${font}:${maxSide}:${text}`;
    if (cache2.has(key)) {
      return cache2.get(key);
    }
    const canvas = document.createElement("canvas");
    const g2 = canvas.getContext("2d", { willReadFrequently: true });
    const size = 96, face = `bold ${size}px ${font}`;
    g2.font = face;
    const w = Math.max(1, Math.ceil(g2.measureText(text).width) + 8), h = Math.ceil(size * 1.3);
    const scale = Math.min(1, maxSide / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    g2.scale(scale, scale);
    g2.font = face;
    g2.textBaseline = "middle";
    g2.fillStyle = "#fff";
    g2.fillText(text, 4, h / 2);
    const data2 = g2.getImageData(0, 0, canvas.width, canvas.height);
    remember(key, data2);
    return data2;
  };
  var remember = (key, value) => {
    if (cache2.size >= MAX) {
      cache2.delete(cache2.keys().next().value);
    }
    cache2.set(key, value);
  };
  var loadPixels = (runtime, source, maxSide = 512, stamp = "") => {
    if (typeof document === "undefined" || !source) {
      return Promise.resolve(null);
    }
    const key = `img:${maxSide}:${stamp}:${source}`;
    if (cache2.has(key)) {
      return Promise.resolve(cache2.get(key));
    }
    let url = null, revoke = false;
    try {
      if (/^(data:image\/|https?:|blob:)/i.test(source)) {
        url = source;
      } else if (source.startsWith("costume:") || source.startsWith("costume-ref:")) {
        url = costumeUrl(runtime, source);
      } else {
        url = fileUrl(runtime, source);
        revoke = Boolean(url);
      }
    } catch {
      url = null;
    }
    if (!url) {
      return Promise.resolve(null);
    }
    const job = new Promise((resolve) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      const done = (value) => {
        if (revoke) {
          URL.revokeObjectURL(url);
        }
        resolve(value);
      };
      const timer = setTimeout(() => done(null), 15e3);
      image.onload = () => {
        clearTimeout(timer);
        try {
          const data2 = rasterize(image, maxSide);
          remember(key, data2);
          done(data2);
        } catch {
          done(null);
        }
      };
      image.onerror = () => {
        clearTimeout(timer);
        done(null);
      };
      image.src = url;
    });
    return job;
  };

  // particles/src/effect-doc.js
  var EFFECT_VERSION = 2;
  var getPath2 = (o, path) => path.split(".").reduce((x, k) => x === null || x === void 0 ? void 0 : x[k], o);
  var setPath2 = (o, path, value) => {
    const keys = path.split(".");
    let x = o;
    for (const k of keys.slice(0, -1)) {
      if (!x[k] || typeof x[k] !== "object") {
        x[k] = {};
      }
      x = x[k];
    }
    x[keys.at(-1)] = copy(value);
  };
  var LAYER_DROP = [
    "template",
    "enabled",
    "cameraMode",
    "region",
    "binding",
    "order",
    "transition",
    "attributes",
    "paramValues",
    "paramDefs",
    "siblings",
    "stack"
  ];
  var LIGHT_KEYS = ["illuminate", "radius", "receive"];
  var LISTS = ["forces", "setters", "events"];
  var BECOME_ID = "become";
  var eventToDoc = (ev, on) => ({
    id: ev.id,
    on,
    when: ev.on,
    every: ev.every,
    target: ev.target,
    count: ev.count,
    probability: ev.probability,
    inheritVelocity: ev.inheritVelocity,
    inheritColor: ev.inheritColor,
    inheritSize: ev.inheritSize,
    inheritVars: ev.inheritAttributes !== false,
    notify: ev.broadcast || ""
  });
  var layerToDoc = (layer) => {
    const stack = normalizeStack(layer.stack, layer);
    const live = new Set(stack.filter((it) => it.on).map((it) => it.id));
    const order = new Map(stack.map((it, i) => [it.id, i]));
    const out = copy(layer);
    for (const [type, def] of Object.entries(MODULE_TYPES)) {
      if (def.fixed || def.list || live.has(type) || type === "transition") {
        continue;
      }
      for (const [path, value] of Object.entries(def.neutral)) {
        if (getPath2(out, path) !== void 0) {
          setPath2(out, path, value);
        }
      }
    }
    for (const key of LISTS) {
      const list = Array.isArray(out[key]) ? out[key] : [];
      list.sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
      out[key] = key === "events" ? list.map((ev) => eventToDoc(ev, live.has(ev.id))) : list.map((it) => ({ ...it, on: live.has(it.id) }));
    }
    out.bursts = (out.bursts || []).map((b) => ({ ...b, on: true }));
    const t = layer.transition;
    if (t && t.targetId) {
      out.events.push({
        id: BECOME_ID,
        on: Boolean(t.enabled) && live.has("transition"),
        when: "life",
        at: t.at,
        unit: t.unit,
        target: t.targetId,
        become: true,
        count: 1,
        probability: t.probability,
        inheritVelocity: t.inheritVelocity,
        inheritColor: false,
        inheritSize: Boolean(t.inheritSize),
        inheritVars: true,
        notify: ""
      });
    }
    const light = out.lighting || {};
    out.lighting = { emission: light.glow ?? 0 };
    for (const key of LIGHT_KEYS) {
      out.lighting[key] = light[key];
    }
    const col = out.collision || {};
    out.collision = {
      on: Boolean(col.enabled),
      response: col.response,
      restitution: col.restitution,
      pierce: col.pierce,
      radius: col.radius,
      edge: col.edge !== false
    };
    {
      const { enabled, ...rest } = out.physics || {};
      out.physics = { on: Boolean(enabled), ...rest };
      const shader = out.appearance?.shader || {};
      out.appearance = { ...out.appearance, shader: { on: Boolean(shader.enabled), code: shader.code || "" } };
    }
    out.script = { id: out.script?.moduleId || "", on: out.script?.enabled !== false };
    if (layer.cameraMode === "unfollow" && out.space === "world") {
      out.space = "screen";
    }
    for (const key of LAYER_DROP) {
      delete out[key];
    }
    return out;
  };
  var assetToEffect = (asset) => {
    if (!asset) {
      return null;
    }
    const code = {};
    for (const [id, m] of Object.entries(asset.modules || {})) {
      code[id] = { name: m.name || id, code: m.code || "" };
    }
    return {
      v: EFFECT_VERSION,
      id: asset.id,
      name: asset.name,
      folder: asset.folder || "",
      ...asset.description ? { description: asset.description } : {},
      ...asset.tags ? { tags: asset.tags } : {},
      ...asset.thumbTime === void 0 ? {} : { thumbTime: asset.thumbTime },
      rev: asset.rev || 0,
      params: copy(asset.params || []),
      vars: copy(asset.attributes || []),
      code,
      main: asset.rootId,
      layers: asset.emitters.map(layerToDoc),
      ...asset.builtin ? { builtin: true } : {},
      ...asset.example ? { example: true } : {}
    };
  };
  var layerFromDoc = (layer, off) => {
    const out = copy(layer);
    const events = [];
    let transition = null;
    for (const ev of Array.isArray(layer.events) ? layer.events : []) {
      if (!ev || typeof ev !== "object") {
        continue;
      }
      if (ev.when === "life") {
        if (!transition && ev.become !== false) {
          transition = {
            enabled: ev.on !== false,
            targetId: String(ev.target || ""),
            unit: ev.unit === "seconds" ? "seconds" : "life",
            at: number(ev.at, 0.8),
            probability: number(ev.probability, 1),
            inheritVelocity: clamp(number(ev.inheritVelocity, 1), 0, 1),
            inheritSize: Boolean(ev.inheritSize)
          };
        }
        continue;
      }
      if (ev.on === false && ev.id) {
        off.add(String(ev.id));
      }
      events.push({
        id: ev.id,
        on: ev.when,
        every: ev.every,
        target: ev.target,
        count: ev.count,
        probability: ev.probability,
        inheritVelocity: ev.inheritVelocity,
        inheritColor: ev.inheritColor,
        inheritSize: ev.inheritSize,
        inheritAttributes: ev.inheritVars !== false,
        broadcast: ev.notify || ""
      });
    }
    out.events = events;
    out.transition = transition || { enabled: false };
    for (const key of ["forces", "setters"]) {
      out[key] = (Array.isArray(layer[key]) ? layer[key] : []).filter((it) => it && typeof it === "object").map((it) => {
        if (it.on === false && it.id) {
          off.add(String(it.id));
        }
        const { on, ...rest } = it;
        return rest;
      });
    }
    out.bursts = (Array.isArray(layer.bursts) ? layer.bursts : []).filter((b) => b && b.on !== false).map(({ on, ...rest }) => rest);
    const light = layer.lighting || {};
    out.lighting = { glow: light.emission ?? light.glow ?? 0 };
    for (const key of LIGHT_KEYS) {
      if (light[key] !== void 0) {
        out.lighting[key] = light[key];
      }
    }
    out.script = { moduleId: String(layer.script?.id ?? layer.script?.moduleId ?? ""), enabled: (layer.script?.on ?? layer.script?.enabled) !== false, params: {} };
    if (layer.collision && typeof layer.collision === "object") {
      const { on, ...rest } = layer.collision;
      out.collision = { ...rest, enabled: Boolean(on ?? rest.enabled) };
    }
    if (layer.physics && typeof layer.physics === "object") {
      const { on, ...rest } = layer.physics;
      out.physics = { ...rest, enabled: Boolean(on ?? rest.enabled) };
    }
    if (layer.appearance?.shader && typeof layer.appearance.shader === "object") {
      const { on, ...rest } = layer.appearance.shader;
      out.appearance = { ...out.appearance, shader: { ...rest, enabled: Boolean(on ?? rest.enabled) } };
    }
    delete out.stack;
    return out;
  };
  var effectToAsset = (doc, id = doc?.id || "effect") => {
    if (!doc || typeof doc !== "object") {
      return normalizeAsset({}, id);
    }
    if (!Array.isArray(doc.layers)) {
      return normalizeAsset(copy(doc), id);
    }
    const offs = [];
    const emitters = doc.layers.filter((l) => l && typeof l === "object").map((layer) => {
      const off = /* @__PURE__ */ new Set();
      offs.push(off);
      return layerFromDoc(layer, off);
    });
    const modules = {};
    for (const [mid, m] of Object.entries(doc.code && typeof doc.code === "object" ? doc.code : {})) {
      modules[mid] = { id: mid, name: m?.name || mid, code: String(m?.code || "") };
    }
    const asset = normalizeAsset({
      id: doc.id || id,
      name: doc.name,
      folder: doc.folder,
      description: doc.description,
      tags: doc.tags,
      thumbTime: doc.thumbTime,
      rev: doc.rev,
      params: doc.params,
      attributes: doc.vars,
      modules,
      rootId: doc.main,
      emitters
    }, id);
    asset.emitters.forEach((layer, i) => {
      const off = offs[i];
      if (!off || !off.size) {
        return;
      }
      for (const it of layer.stack) {
        if (off.has(it.id)) {
          it.on = false;
        }
      }
    });
    return asset;
  };
  var normalizeEffect = (doc, id = doc?.id || "effect") => {
    const asset = effectToAsset(doc, id);
    const out = assetToEffect(asset);
    if (doc?.builtin) {
      out.builtin = true;
    }
    if (doc?.example) {
      out.example = true;
    }
    return out;
  };
  var assetIsFinite = (asset) => {
    if (!asset || !Array.isArray(asset.emitters) || !asset.emitters.length) {
      return true;
    }
    return asset.emitters.every((e) => {
      if (e.eventOnly) {
        return true;
      }
      if (e.duration > 0) {
        return !e.loop;
      }
      const stack = normalizeStack(e.stack, e);
      const live = (type) => stack.some((it) => it.type === type && it.on);
      const rate = live("rate") && (e.rate > 0 || (e.modulate || []).some((m) => m.path === "rate") || Boolean(e.exprs?.rate));
      const endless = live("bursts") && (e.bursts || []).some((b) => b.cycles === 0);
      const moving = live("distance") && e.spawnDistance > 0 || live("trail") && ["particles", "ribbon"].includes(e.trail?.mode);
      return !rate && !endless && !moving;
    });
  };
  var blank = (v) => v === "" || v === void 0 || v === null;
  var numOrBlank = (v) => blank(v) || !Number.isFinite(Number(v)) ? "" : Number(v);
  var LEGACY_ITEM_KEYS = ["asset", "trigger", "sizeScale", "rate", "spread", "layer"];
  var itemCache = /* @__PURE__ */ new WeakMap();
  var normalizeEmitterItem = (it) => {
    if (!it || typeof it !== "object") {
      return it;
    }
    if (!LEGACY_ITEM_KEYS.some((key) => key in it)) {
      return it;
    }
    const hit = itemCache.get(it);
    if (hit) {
      return hit;
    }
    const { asset, trigger, sizeScale, rate, spread, layer, ...rest } = it;
    const out = { ...rest, v: EFFECT_VERSION };
    if (asset !== void 0) {
      out.effect = asset;
    }
    if (layer !== void 0) {
      out.order = layer;
    }
    if (trigger !== void 0) {
      out.when = trigger;
    }
    if (!blank(sizeScale) && Number.isFinite(Number(sizeScale))) {
      out.size = Number(sizeScale) * 100;
    }
    if (!blank(rate) && Number.isFinite(Number(rate))) {
      out.legacyRate = Number(rate);
    }
    Object.freeze(out);
    itemCache.set(it, out);
    return out;
  };
  var cleanEmitterItem = (it) => {
    const out = { ...normalizeEmitterItem(it), v: EFFECT_VERSION };
    delete out.legacyRate;
    for (const key of ["amount", "size", "direction", "opacity"]) {
      const n = numOrBlank(out[key]);
      if (n === "") {
        delete out[key];
      } else {
        out[key] = n;
      }
    }
    if (blank(out.color)) {
      delete out.color;
    }
    delete out.angle;
    return out;
  };

  // particles/src/controller.js
  var TOUCH_POINT = new Float32Array(3);
  var TOUCH_CELL = 32;
  var touchKey = (x, y) => (x + 32768 & 65535) * 65536 + (y + 32768 & 65535);
  var drawIndexOf = (r, id) => {
    if (typeof r.getDrawableOrder !== "function" || typeof r._offstageOf !== "function") return r._drawList.indexOf(id);
    if (r._offstageOf(id) !== null) return -1;
    return r.getDrawableOrder(id);
  };
  var merge = (base, patch) => {
    const out = copy(base);
    for (const [key, value] of Object.entries(patch || {})) {
      if (["__proto__", "constructor", "prototype"].includes(key)) continue;
      out[key] = value && typeof value === "object" && !Array.isArray(value) && out[key] && typeof out[key] === "object" && !Array.isArray(out[key]) ? merge(out[key], value) : copy(value);
    }
    return out;
  };
  var ParticleController = class {
    constructor(runtime, { render = true, now = () => performance.now() } = {}) {
      this.runtime = runtime;
      this.version = /* inlined export .VERSION */
      1;
      this.build = /* inlined export .BUILD */
      163;
      this.registry = getRegistry(runtime);
      this.emitters = /* @__PURE__ */ new Map();
      this.clock = new FixedClock();
      this.world = new CollisionWorld();
      this.lightBudget = new ParticleLightBudget();
      this.assetListeners = /* @__PURE__ */ new Set();
      this.assetModules = /* @__PURE__ */ new Map();
      this.groupParams = /* @__PURE__ */ new Map();
      this.eventsDropped = 0;
      this.lastEvent = null;
      this.broadcasts = /* @__PURE__ */ new Map();
      this.worldApi = {
        mouse: () => pointerInWorld(this.runtime),
        spritePosition: (name) => {
          const t = this.runtime.getSpriteTargetByName?.(name);
          return t ? { x: t.x, y: t.y } : null;
        }
      };
      this.physicsAttached = /* @__PURE__ */ new Set();
      this.physicsLinkSeen = null;
      this.scripts = new ParticleScripts(this);
      this.regions = new ParticleRegions(this);
      this.physics = new ParticlePhysicsHost(this);
      this.frameLease = acquireStepFrame(runtime);
      this.stepFrame = this.frameLease.context;
      this.birthScale = 1;
      this.stepSerial = 0;
      this.now = now;
      this.lastTime = null;
      this.paused = false;
      this.stopped = false;
      this.disposed = false;
      this.errors = [];
      this.frame = 0;
      this.simulationMs = 0;
      this.beforeStep = [];
      this.sceneClock = typeof runtime.on === "function" && typeof runtime.emit === "function" ? sceneClockOf(runtime) : null;
      this.sceneDt = /* @__PURE__ */ new Map();
      this.sceneSeen = /* @__PURE__ */ new WeakMap();
      this.frameDelta = 0;
      this.renderer = render && runtime.renderer ? new ParticleRenderer(runtime, this.registry) : null;
      if (this.renderer) this.renderer.shouldRender = () => this.state?.enabled && !this.stopped;
      this.events = [];
      const on = (event, fn) => {
        runtime.on?.(event, fn);
        this.events.push([event, fn]);
      };
      on("AFTER_EXECUTE", () => this.tick());
      on("PROJECT_START", () => {
        this.previewForced = false;
        this.restart();
      });
      on("PROJECT_STOP_ALL", () => this.stopAll());
      on("PROJECT_RUN_PAUSE", () => {
        this.paused = true;
        this.lastTime = null;
      });
      on("PROJECT_RUN_RESUME", () => {
        this.paused = false;
        this.lastTime = null;
      });
      on("PROJECT_LOADED", () => this.loadState());
      on("RUNTIME_DISPOSED", () => this.dispose());
      this.unregister = this.registry.registerProvider("particles", { particles: true, editor: true, surfaces: true }, this);
      this.loadState();
    }
    loadState() {
      this.scripts.clear();
      this.regions.clear();
      if (this.saveTimer) {
        clearTimeout(this.saveTimer);
        this.saveTimer = null;
      }
      this.state = normalizeState();
      this.state.assets = this.readStored();
      this.assetModules?.clear();
      this.docCache = /* @__PURE__ */ new WeakMap();
      for (const id of this.physicsAttached) this.physicsLink()?.detach(id);
      this.physicsAttached.clear();
      for (const [id, e] of this.emitters) {
        this.physics.removeEmitter(e);
        this.cancelPrewarm(e);
        this.renderer?.remove(id);
      }
      this.emitters.clear();
      this.clock.reset();
      this.lastTime = null;
      this.stopped = false;
      this.lightBudget.reset();
      for (const config of this.state.emitters) this._instantiate(config, false);
      for (const e of this.emitters.values()) this._startEmitter(e);
      this.registry.notify();
      this.requestDraw();
    }
    /*
     * 临时发射器：只活在这次运行里，不进作品存档，改动也不算「作品已改动」。
     *
     *   - 装配在角色 / 克隆体上的（rig:）：它们是从物体的存档算出来的，存档归物体管；
     *   - 跟过克隆体的：克隆体不存档，重新打开时它不存在，存下来的发射器就成了原地发射、
     *     积木还删不掉的「幽灵发射器」。
     *
     * 以前全都写进存档：角色一动，setPosition 每帧 changed()，每 150ms 深拷贝一次整份状态
     * 并把作品标成已改动；运行时存盘还会把克隆体的发射器存下来。
     */
    isTransient(e) {
      return Boolean(e?.transient || isPlacedId(e?.config?.id));
    }
    /*
     * 作品里存的只有效果：`configs[键] = {v: 2}` 是标记，每个效果一个键 `键/<id>`（协作按键同步，
     * 两个人各改一个效果不会互相盖）。发射器、碰撞体、开关、时间倍率都是运行出来的，不存。
     *
     * 旧档是一整块（没有 v）：里面的资源读进来转一次，发射器和碰撞体不要了；下一次存档时整块换成新形状。
     */
    readStored() {
      const configs = this.runtime.gandi?.configs || {}, prefix = `${CONFIG_KEY}/`, assets = {};
      this.stored = /* @__PURE__ */ new Map();
      this.storedSig = /* @__PURE__ */ new Map();
      for (const key of [...LEGACY_CONFIG_KEYS, CONFIG_KEY]) {
        const legacy = configs[key];
        if (!legacy || typeof legacy !== "object" || legacy.v === EFFECT_VERSION) continue;
        try {
          Object.assign(assets, normalizeState(migrateLegacyState(legacy)).assets);
        } catch (error) {
          console.warn("[particles] \u65E7\u5B58\u6863\u8BFB\u4E0D\u4E86", error);
        }
      }
      for (const [key, doc] of Object.entries(configs)) {
        if (!key.startsWith(prefix) || !doc || typeof doc !== "object") continue;
        const id = key.slice(prefix.length);
        if (!id || !Object.hasOwn(assets, id) && Object.keys(assets).length >= LIMITS.assets) continue;
        try {
          assets[id] = effectToAsset({ ...doc, id }, id);
          this.stored.set(id, doc);
          this.storedSig.set(id, this.assetSig(assets[id]));
        } catch (error) {
          console.warn("[particles] \u8BFB\u4E0D\u4E86\u6548\u679C", id, error);
        }
      }
      return assets;
    }
    assetSig(asset) {
      return `${asset.rev}|${asset.name}|${asset.folder}`;
    }
    /**
     * 存档那边被换了（协作里别人改了效果、别人删了一个）：按引用看一眼，变了的重读，没了的删掉。
     * 自己还有没写出去的改动时不看 —— 那时两边本来就不一样。
     */
    reconcileStored() {
      if (this.saveTimer || this.disposed || !this.stored) return;
      const configs = this.runtime.gandi?.configs;
      if (!configs) return;
      const prefix = `${CONFIG_KEY}/`;
      let touched = null;
      for (const id of Object.keys(this.state.assets)) {
        const doc = configs[prefix + id];
        if (doc === this.stored.get(id)) continue;
        if (!doc || typeof doc !== "object") {
          delete this.state.assets[id];
          this.stored.delete(id);
          this.storedSig.delete(id);
        } else {
          try {
            this.state.assets[id] = effectToAsset({ ...doc, id }, id);
          } catch {
            continue;
          }
          this.stored.set(id, doc);
          this.storedSig.set(id, this.assetSig(this.state.assets[id]));
        }
        (touched ||= []).push(id);
      }
      for (const key of Object.keys(configs)) {
        if (!key.startsWith(prefix)) continue;
        const id = key.slice(prefix.length), doc = configs[key];
        if (!id || Object.hasOwn(this.state.assets, id) || !doc || typeof doc !== "object" || Object.keys(this.state.assets).length >= LIMITS.assets) continue;
        try {
          this.state.assets[id] = effectToAsset({ ...doc, id }, id);
        } catch {
          continue;
        }
        this.stored.set(id, doc);
        this.storedSig.set(id, this.assetSig(this.state.assets[id]));
        (touched ||= []).push(id);
      }
      if (touched) for (const id of touched) this.assetChanged(id, true, false);
    }
    freeEmitterCount() {
      let n = 0;
      for (const e of this.emitters.values()) if (!isPlacedId(e.config.id)) n++;
      return n;
    }
    rigEmitterCount() {
      return this.emitters.size - this.freeEmitterCount();
    }
    _instantiate(config, start = true) {
      const e = new EmitterSimulation(config);
      this.emitters.set(config.id, e);
      e.acceptBirth = (x, y) => this.regions.accepts(e, x, y);
      if (config.binding?.isClone) e.transient = true;
      this.updatePose(e);
      this.renderer?.add(e);
      e.stepFrame = this.stepFrame;
      e.simulationClock = this.clock;
      this.scripts.attach(e);
      e.resolveTransition = (id) => this.transitionTarget(e, id);
      e.worldApi = this.worldApi;
      this.syncFeatureAssets(e);
      this.syncPhysics(e);
      if (start) this._startEmitter(e);
      return e;
    }
    /*
     * 图片 / 文字形状、流场图要读像素（pixels.js，异步）：读好了交给模拟（shapeSamples、flowFields），
     * 没读好之前按点发、流场不起作用。同一个来源不重复读。
     */
    syncFeatureAssets(e) {
      const c = e.config, s = c.shape, runtime = this.pixelRuntime || this.runtime;
      if (s.type === "image" || s.type === "text") {
        const key = `${s.type}|${s.source}|${s.text}|${s.font}|${s.mode}|${s.width}`;
        if (e.shapeKey !== key) {
          e.shapeKey = key;
          e.shapeSamples = null;
          const build = (image) => {
            if (e.shapeKey === key && image) {
              e.shapeSamples = buildImageSamples(image, { mode: s.mode, size: s.width });
              this.requestDraw();
            }
          };
          if (s.type === "text") build(textPixels(s.text, s.font));
          else loadPixels(runtime, s.source).then(build);
        }
      } else {
        e.shapeKey = null;
        e.shapeSamples = null;
      }
      const flows = (c.forces || []).filter((f) => f.type === "flow" && f.source);
      if (flows.length) {
        e.flowFields ||= /* @__PURE__ */ new Map();
        for (const f of flows) {
          const key = `${f.id}|${f.source}`;
          if (e.flowFields.get(f.id)?.key === key) continue;
          e.flowFields.set(f.id, { key, width: 0, height: 0, data: null });
          loadPixels(runtime, f.source, 256).then((image) => {
            if (image && e.flowFields.get(f.id)?.key === key) e.flowFields.set(f.id, { key, width: image.width, height: image.height, data: image.data });
          });
        }
        for (const id of [...e.flowFields.keys()]) if (!flows.some((f) => f.id === id)) e.flowFields.delete(id);
      } else e.flowFields = null;
      const sequence = sequenceOf(c.appearance);
      if (sequence) {
        const stamps = sequence.map((f) => {
          try {
            return resolveCostume(runtime, f.source, null)?.costume?.assetId || "";
          } catch {
            return "";
          }
        });
        const side = cellLimitOf(sequence.length), key = `frames|${side}|${sequence.map((f, k) => `${f.source}@${stamps[k]}`).join("|")}`;
        if (e.sheetKey !== key) {
          e.sheetKey = key;
          e.sheet = null;
          Promise.all(sequence.map((f, k) => loadPixels(runtime, f.source, side, stamps[k]))).then((images) => {
            if (e.sheetKey !== key || typeof document === "undefined") return;
            const ok = images.filter(Boolean);
            if (!ok.length) return;
            const cell = Math.max(...ok.map((im) => Math.max(im.width, im.height))), { columns, rows, wrapCell } = packLayout(images.length, cell);
            const canvas = document.createElement("canvas");
            canvas.width = cell * columns;
            canvas.height = cell * rows;
            const g2 = canvas.getContext("2d");
            const put = (im, k) => {
              if (!im) return;
              const tmp = document.createElement("canvas");
              tmp.width = im.width;
              tmp.height = im.height;
              tmp.getContext("2d").putImageData(im, 0, 0);
              g2.drawImage(tmp, k % columns * cell + Math.floor((cell - im.width) / 2), Math.floor(k / columns) * cell + Math.floor((cell - im.height) / 2));
            };
            images.forEach(put);
            if (wrapCell >= 0) put(images[0], wrapCell);
            e.sheet = { kind: "frames", url: canvas.toDataURL("image/png"), columns, rows, count: images.length };
            e.revision++;
            this.requestDraw();
          });
        }
        return;
      }
      const sources = c.appearance.sources;
      if (sources.length > 1) {
        const key = sources.join("|");
        if (e.sheetKey !== key) {
          e.sheetKey = key;
          e.sheet = null;
          Promise.all(sources.map((src) => loadPixels(runtime, src, 256))).then((images) => {
            if (e.sheetKey !== key || typeof document === "undefined") return;
            const ok = images.filter(Boolean);
            if (!ok.length) return;
            const cell = Math.max(...ok.map((im) => Math.max(im.width, im.height)));
            const canvas = document.createElement("canvas");
            canvas.width = cell * images.length;
            canvas.height = cell;
            const g2 = canvas.getContext("2d");
            images.forEach((im, k) => {
              if (!im) return;
              const tmp = document.createElement("canvas");
              tmp.width = im.width;
              tmp.height = im.height;
              tmp.getContext("2d").putImageData(im, 0, 0);
              const s2 = cell / Math.max(im.width, im.height), w = im.width * s2, h = im.height * s2;
              g2.drawImage(tmp, k * cell + (cell - w) / 2, (cell - h) / 2, w, h);
            });
            e.sheet = { url: canvas.toDataURL("image/png"), columns: images.length };
            e.revision++;
            this.requestDraw();
          });
        }
      } else {
        e.sheetKey = null;
        e.sheet = null;
      }
    }
    /*
     * 事件：每一步所有发射器都走完之后，把它们记下的事件（sim.eventOut）变成目标层里的新粒子。
     * 一步最多生 2048 颗；事件生出来的粒子带着深度，套到第 3 层就不再触发（features.js EVENT_DEPTH）。
     * 带广播名的事件在作品运行时发一条 Scratch 广播（同一个名字一帧最多一次），位置记在 lastEvent。
     */
    processEvents() {
      let budget = 2048, available = this.available();
      for (const e of this.emitters.values()) {
        if (!e.eventOut.length) continue;
        const records = e.eventOut.splice(0);
        for (const rec of records) {
          const ev = rec.ev;
          if (ev.broadcast && !e.silent) {
            const stage = e.sceneStage || null, key = ev.broadcast + "\0" + (rec.other || "") + "\0" + (stage?.id || "");
            if (!this.broadcasts.has(key)) this.broadcasts.set(key, {
              name: ev.broadcast,
              x: rec.x,
              y: rec.y,
              vx: rec.vx,
              vy: rec.vy,
              effect: e.config.template,
              target: rec.other ? this.target({ targetId: rec.other }) : null,
              stage
            });
          }
          if (!ev.target || !ev.count) continue;
          const target = this.emitters.get(ev.target);
          if (!target || budget <= 0 || available <= 0) {
            this.eventsDropped++;
            continue;
          }
          const made = this.spawnFromEvent(target, rec, Math.min(ev.count, budget, available));
          budget -= made;
          available -= made;
        }
      }
      if (this.broadcasts.size) {
        if (!this.stopped && !this.previewForced && this.onNotify) {
          try {
            this.onNotify([...this.broadcasts.values()]);
          } catch (error) {
            console.warn("[particles] \u901A\u77E5\u79EF\u6728\u51FA\u9519", error);
          }
        }
        this.broadcasts.clear();
      }
    }
    /** 在目标层里、事件发生的位置生几颗，按事件的设定继承速度、颜色、大小、属性。返回生了几颗。 */
    spawnFromEvent(t, rec, count) {
      const p = t.pool, before = p.count, ev = rec.ev;
      t.spawnDepth = rec.depth;
      try {
        t.spawn(count, Infinity, { x: rec.x, y: rec.y, angle: 0 });
      } finally {
        t.spawnDepth = 0;
      }
      let vx = rec.vx * ev.inheritVelocity, vy = rec.vy * ev.inheritVelocity;
      if (t.config.space === "local" && t.pose.angle) {
        const a = t.pose.angle * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a);
        [vx, vy] = [vx * cs - vy * sn, vx * sn + vy * cs];
      }
      const attrs = rec.attrs ? rec.attrs.map(([id, v]) => [attributeIndex(t.config, id), v]).filter(([k]) => k >= 0) : null;
      for (let n = before; n < p.count; n++) {
        const i = p.alive[n];
        p.vx[i] += vx;
        p.vy[i] += vy;
        if (ev.inheritColor) {
          p.red[i] *= rec.r;
          p.green[i] *= rec.g;
          p.blue[i] *= rec.b;
        }
        if (ev.inheritSize) p.size[i] = rec.size;
        if (attrs) for (const [k, v] of attrs) p[`a${k}`][i] = v;
      }
      t.revision++;
      return p.count - before;
    }
    /* ---- 物理：一层打开了「物理」，建出来就接进物理世界，删掉时解开 ---- */
    physicsLink() {
      const c = this.registry.getCapability("physics")?.particleCoupling;
      return typeof c?.attach === "function" ? c : null;
    }
    physicsSpec(config) {
      const { enabled, ...spec } = config.physics;
      return spec;
    }
    /**
     * 按这一层的 physics 挂接或解开。attach 相同的参数不做事，所以每次改配置都可以放心调。
     * 物理那边拒绝（这个 id 被积木接管了、参数不对）就记在 e.physicsError 上，粒子照常跑、不走物理。
     */
    syncPhysics(e) {
      const link = this.physicsLink(), id = e.config.id;
      if (!link) return;
      if (e.config.physics?.enabled) {
        try {
          link.attach(id, this.physicsSpec(e.config));
          this.physicsAttached.add(id);
          e.physicsError = "";
        } catch (error) {
          e.physicsError = error.message;
        }
      } else if (this.physicsAttached.has(id)) {
        this.physicsAttached.delete(id);
        link.detach(id);
        e.physicsError = "";
      }
    }
    detachPhysics(id) {
      if (!this.physicsAttached.has(id)) return;
      this.physicsAttached.delete(id);
      this.physicsLink()?.detach(id);
    }
    /** 物理扩展比粒子晚装上、或者重装了：把打开了物理的都补挂一遍（每帧查一次，身份没变就什么都不做）。 */
    resyncPhysics() {
      const link = this.physicsLink();
      if (link === this.physicsLinkSeen) return;
      this.physicsLinkSeen = link;
      this.physicsAttached.clear();
      if (link) {
        for (const e of this.emitters.values()) if (e.config.physics?.enabled) this.syncPhysics(e);
      }
    }
    /** 这个发射器接物理的状态：物理那边的 status，加上被拒时的原因。 */
    physicsStatus(id) {
      const e = this.emitters.get(String(id));
      if (!e?.config.physics?.enabled) return null;
      if (e.physicsError) return { state: "error", error: e.physicsError, points: 0 };
      const link = this.physicsLink();
      if (!link) return { state: "physics-unavailable", error: "", points: 0 };
      try {
        return link.status(e.config.id);
      } catch (error) {
        return { state: "error", error: error.message, points: 0 };
      }
    }
    _startEmitter(e) {
      const config = e.config;
      if (config.enabled && config.burst) e.spawn(config.burst, this.available(), e.pose, config.burstEven);
      if (config.prewarm && config.enabled) {
        this.prewarm(config.id, config.prewarm, { automatic: true });
      }
    }
    cancelPrewarm(e) {
      if (!e) return;
      e.prewarmRequest = null;
      e.motionOwner?.cancelPrewarm?.();
      e.prewarming = false;
      e.prewarmRemaining = 0;
      e.resolvePrewarm?.({ ok: false, reason: "cancelled" });
      e.resolvePrewarm = null;
    }
    prewarm(id, seconds, { automatic = false } = {}) {
      const e = this.emitters.get(id);
      if (!e) return Promise.resolve({ ok: false, reason: "emitter-not-found" });
      if (e.motionOwner) {
        if (!e.motionOwner.prewarm) return Promise.resolve({ ok: false, reason: "\u8BF7\u66F4\u65B0\u7269\u7406\u7CFB\u7EDF\u4EE5\u652F\u6301\u4E16\u754C\u9884\u70ED" });
        const request = e.prewarmRequest = {};
        const begin = () => {
          if (e.prewarmRequest !== request || this.disposed || this.emitters.get(id) !== e) return { ok: false, reason: "cancelled" };
          try {
            return e.motionOwner?.prewarm ? e.motionOwner.prewarm(seconds) : { ok: false, reason: "physics-disconnected" };
          } catch (error) {
            return { ok: false, reason: String(error?.message || error) };
          }
        };
        e.prewarmReady = automatic ? Promise.resolve().then(begin) : Promise.resolve(begin());
        return e.prewarmReady;
      }
      this.cancelPrewarm(e);
      if (!this.state.enabled) return Promise.resolve({ ok: false, reason: "disabled" });
      e.prewarmRemaining = e.prewarmTotal = Math.ceil(Math.max(0, Math.min(20, Number(seconds) || 0)) * 60);
      e.prewarming = e.prewarmRemaining > 0;
      if (!e.prewarming) return Promise.resolve({ ok: true });
      e.prewarmReady = new Promise((resolve) => {
        e.resolvePrewarm = resolve;
      });
      this.requestDraw();
      return e.prewarmReady;
    }
    processPrewarm({ maxSteps = 60, maxMs = 4 } = {}) {
      const start = this.now();
      let steps = 0;
      for (const e of this.emitters.values()) {
        while (!e.motionOwner && e.prewarming && steps < maxSteps && this.now() - start < maxMs) {
          const paused = e.paused;
          e.paused = false;
          this.beginStep();
          e.step(1 / 60, this.world, this.available());
          this.scripts.flush();
          e.paused = paused;
          e.prewarmRemaining--;
          steps++;
          if (e.prewarmRemaining <= 0) {
            e.prewarming = false;
            e.resolvePrewarm?.({ ok: true });
            e.resolvePrewarm = null;
          }
        }
        if (steps >= maxSteps || this.now() - start >= maxMs) break;
      }
      return steps;
    }
    total() {
      let count = 0;
      for (const e of this.emitters.values()) count += e.pool.count;
      return count;
    }
    beginStep(emitters = null) {
      this.stepSerial++;
      this.scripts.beginStep();
      for (const e of emitters || this.emitters.values()) if (emitters || !e.motionOwner) e.stepSerial = this.stepSerial;
    }
    transitionState(e, id = e.config.transition.targetId) {
      const target = this.emitters.get(id);
      if (!e.config.transition.enabled) return "disabled";
      if (!target) return "missing";
      if (target === e) return "self";
      if (!target.config.enabled) return "target-disabled";
      if (target.paused && !target.motionOwner?.world?.prewarmStepping) return "target-paused";
      if (target.prewarming) return "target-prewarming";
      for (const sim of [e, target]) {
        if (usesScreenCoordinates(sim) && !sim.screenMatrix) return "coordinates";
        const m = collisionMatrix(sim);
        if (!m.every(Number.isFinite) || Math.abs(m[0] * m[3] - m[1] * m[2]) < 1e-10) return "coordinates";
      }
      return target.pool.available ? "ready" : "full";
    }
    transitionTarget(e, id) {
      return this.transitionState(e, id) === "ready" ? this.emitters.get(id) : null;
    }
    available() {
      return Math.max(0, this.state.maximum - this.total());
    }
    target(ref2) {
      if (!ref2) return null;
      const targets = this.runtime.targets || [];
      if (ref2.targetId) return targets.find((t) => t.id === ref2.targetId) || null;
      return targets.find((t) => t.isOriginal !== false && t.getName?.() === ref2.targetName) || null;
    }
    cameraOffset(config, screen) {
      if (config.shape.followCamera && config.space === "world" && !screen) {
        const p = this.runtime.renderer?._projection;
        if (p) {
          const det = p[0] * p[5] - p[1] * p[4];
          if (Math.abs(det) > 1e-10) return [(-p[5] * p[12] + p[4] * p[13]) / det, (p[1] * p[12] - p[0] * p[13]) / det];
        }
      }
      return [0, 0];
    }
    detachPose(e, config, preserveCamera = true) {
      if (preserveCamera && config.cameraMode === "auto" && e.cameraScreen && config.space !== "screen") config.cameraMode = "unfollow";
      config.binding = null;
      const screen = config.cameraMode === "unfollow" || config.cameraMode === "auto" && config.space === "screen";
      const [x, y] = this.cameraOffset(config, screen);
      config.x = e.pose.x - x;
      config.y = e.pose.y - y;
      config.angle = e.pose.angle;
    }
    updatePose(e) {
      const c = e.config, b = c.binding;
      let target = this.target(b);
      e.hidden = false;
      if (!target && b && !e.hadBinding && !b.isClone && b.targetName) {
        target = this.target({ targetName: b.targetName });
        if (target) b.targetId = target.id;
      }
      if (b && !target && e.hadBinding) {
        if (b.onDelete === "delete") {
          this.remove(c.id);
          return;
        }
        this.detachPose(e, c);
        e.hadBinding = false;
        e.breakTrail();
        this.save(e);
        return this.updatePose(e);
      }
      if (target && b) {
        ensureEmitterTargetReference(this, target);
        b.isClone = target.isOriginal === false;
        b.targetName = target.getName?.() || b.targetName;
        if (b.isClone) e.transient = true;
      }
      e.boundTarget = target || null;
      e.cameraRenderer = this.runtime.renderer;
      const screen = usesScreenCoordinates(e);
      if (e.cameraScreen !== void 0 && e.cameraScreen !== screen) {
        e.pool.outsideAge.fill(0);
        e.previousCollisionMatrix = null;
        e.breakTrail();
      }
      e.cameraScreen = screen;
      const [cameraX, cameraY] = b ? [0, 0] : this.cameraOffset(c, screen);
      e.screenMatrix = screen ? screenWorldMatrix(this.runtime.renderer) : null;
      if (b && target) {
        const angle = b.rotate ? (target.direction ?? 90) - 90 : 0, radians = angle * Math.PI / 180, cs = Math.cos(radians), sn = Math.sin(radians);
        e.pose = { x: target.x + b.x * cs + b.y * sn, y: target.y - b.x * sn + b.y * cs, angle: c.angle + angle };
        c.x = e.pose.x;
        c.y = e.pose.y;
        e.boundTarget = target;
        e.hadBinding = true;
        e.hidden = target.visible === false;
      } else e.pose = { x: c.x, y: c.y, angle: c.angle };
      e.pose.x += cameraX;
      e.pose.y += cameraY;
      if (e.offstage) e.hidden = true;
      updateRecycleView(e, this.runtime.renderer);
      this.regions.refresh(e);
    }
    /** 画面的四条边（跟着镜头走）。占第 16 组：不撞边缘的那几层在碰撞时把这一组去掉（collision.js）。 */
    edgeCollider() {
      const r = this.runtime.renderer, size = r?._nativeSize || [480, 360], p = r?._projection;
      let x = 0, y = 0, width = size[0], height = size[1];
      if (p) {
        const det = p[0] * p[5] - p[1] * p[4];
        if (Math.abs(det) > 1e-10) {
          x = (-p[5] * p[12] + p[4] * p[13]) / det;
          y = (p[1] * p[12] - p[0] * p[13]) / det;
          width = 2 / Math.hypot(p[0], p[1]) || width;
          height = 2 / Math.hypot(p[4], p[5]) || height;
        }
      }
      const c = this.edge || (this.edge = { id: "@edge", type: "bounds", group: 32768, enabled: true, targetId: "", targetName: "", x2: 0, y2: 0, radius: 0 });
      c.x = x;
      c.y = y;
      c.width = width;
      c.height = height;
      return c;
    }
    rebuildColliders() {
      let edge = false;
      for (const e of this.emitters.values()) if (e.config.collision.enabled && e.config.collision.edge && (e.pool.count || e.emitting)) {
        edge = true;
        break;
      }
      if (!this.state.colliders.length && !edge) {
        if (this.world.items.length) this.world.rebuild([]);
        return;
      }
      const list = this.colliderList || (this.colliderList = []);
      list.length = 0;
      for (const c of this.state.colliders) list.push(c);
      if (edge) list.push(this.edgeCollider());
      this.world.rebuild(list, (c) => {
        const target = this.target(c);
        if (!target || target.visible === false) return null;
        const bounds = this.runtime.renderer?.getBounds?.(target.drawableID);
        if (!bounds) return null;
        const r = this.runtime.renderer, m = r._allDrawables?.[target.drawableID]?.customizedProjection && screenWorldMatrix(r);
        if (m) {
          const x = (bounds.left + bounds.right) / 2, y = (bounds.bottom + bounds.top) / 2, w = bounds.right - bounds.left, h = bounds.top - bounds.bottom;
          return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5], width: Math.abs(m[0]) * w + Math.abs(m[2]) * h, height: Math.abs(m[1]) * w + Math.abs(m[3]) * h };
        }
        return { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2, width: bounds.right - bounds.left, height: bounds.top - bounds.bottom };
      });
    }
    /** 停着的时候有人要它动（单击了一块积木、编辑器里放一下看看）：接着走，不清东西。 */
    wake() {
      if (this.stopped) {
        this.stopped = false;
        this.lastTime = null;
      }
    }
    /**
     * 这个角色现在碰没碰到某种效果的粒子（effectId 空 = 任意效果）。按粒子中心算；角色画了碰撞体的按碰撞体，
     * 没画的按造型轮廓（和「碰到 [角色]？」同一把尺子）。remove：把碰到的清掉（照常触发效果里「消失时」的子粒子和通知）。
     * 返回碰到几颗；不清的时候碰到一颗就返回。自己身上的发射器喷出来的不算。
     */
    touchParticles(target, effectId = "", remove = false) {
      if (!target || target.isStage || target.visible === false || target.drawableID === null || target.drawableID === void 0) return 0;
      const r = this.runtime.renderer, bounds = r?.getBounds?.(target.drawableID);
      if (!bounds) return 0;
      const grid = this.touchGrid(effectId), mine = "rig:" + target.id + ":";
      let index;
      let drawable;
      let n = 0;
      const x0 = Math.floor(bounds.left / TOUCH_CELL), x1 = Math.floor(bounds.right / TOUCH_CELL), y0 = Math.floor(bounds.bottom / TOUCH_CELL), y1 = Math.floor(bounds.top / TOUCH_CELL);
      const cells = (x1 - x0 + 1) * (y1 - y0 + 1) > grid.size * 2 ? [...grid.values()] : null;
      const visit = (cell) => {
        for (let k = 0; k < cell.length; k += 5) {
          const e = cell[k], i = cell[k + 1], generation = cell[k + 2], x = cell[k + 3], y = cell[k + 4];
          if (generation < 0 || x < bounds.left || x > bounds.right || y < bounds.bottom || y > bounds.top || e.config.id.startsWith(mine)) continue;
          if (index === void 0) {
            const store = (target.isOriginal === false ? target.sprite?.clones?.[0] : target)?.extensionStorage?.["gandi3.engine"];
            index = this.runtime.getCollisionIndex && (this.runtime.collisionIndex || store) ? this.runtime.getCollisionIndex() : null;
            drawable = r._allDrawables?.[target.drawableID] || null;
            drawable?.updateCPURenderAttributes?.();
          }
          let hit = index ? index.touchingPoint(target, x, y) : -1;
          if (hit !== true && hit !== false) {
            TOUCH_POINT[0] = x;
            TOUCH_POINT[1] = y;
            hit = drawable?.isTouching ? Boolean(drawable.isTouching(TOUCH_POINT)) : true;
          }
          if (!hit) continue;
          n++;
          if (!remove) return true;
          const p = e.pool;
          cell[k + 2] = -1;
          if (p.generation[i] === generation && p.slot[i] >= 0) e.removeParticle(p.slot[i], "collision");
        }
        return false;
      };
      if (cells) {
        for (const cell of cells) if (visit(cell)) return n;
      } else for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
        const cell = grid.get(touchKey(cx, cy));
        if (cell && visit(cell)) return n;
      }
      if (n) this.requestDraw();
      return n;
    }
    /**
     * 这种效果（空 = 全部）的活粒子按格子分好：格子键 → [发射器, 槽, 代, x, y, …]（舞台坐标）。
     * 粒子在两帧之间不动，所以一帧建一次：几百只克隆体各问一句，只有第一句要过一遍全部粒子。
     */
    touchGrid(effectId) {
      if (this.touchSerial !== this.tickSerial) {
        this.touchSerial = this.tickSerial;
        this.touchGrids = /* @__PURE__ */ new Map();
      }
      const key = effectId || "";
      let grid = this.touchGrids.get(key);
      if (grid) return grid;
      grid = /* @__PURE__ */ new Map();
      for (const e of this.emitters.values()) {
        const p = e.pool;
        if (!p.count || e.offstage || effectId && e.config.template !== effectId) continue;
        const m = collisionMatrix(e);
        for (let k = 0; k < p.count; k++) {
          const i = p.alive[k], x = m[0] * p.x[i] + m[2] * p.y[i] + m[4], y = m[1] * p.x[i] + m[3] * p.y[i] + m[5], ck = touchKey(Math.floor(x / TOUCH_CELL), Math.floor(y / TOUCH_CELL));
          let cell = grid.get(ck);
          if (!cell) {
            cell = [];
            grid.set(ck, cell);
          }
          cell.push(e, i, p.generation[i], x, y);
        }
      }
      this.touchGrids.set(key, grid);
      return grid;
    }
    /**
     * 停止：清掉所有粒子，积木开的发射器都不发。挂在角色上、放在场景里的「一直」发的那些下一帧接着发
     * （装配层照存档把它们开回来，见 rig.js 的 resync）—— 和刚打开作品、还没按绿旗时一个样。
     */
    stopAll() {
      this.stopped = true;
      this.previewForced = false;
      this.lastTime = null;
      this.state.timeScale = 1;
      for (const e of this.emitters.values()) {
        this.cancelPrewarm(e);
        e.clear();
        e.emitting = false;
      }
      this.resyncPlaced();
      this.syncLights();
      this.requestDraw();
    }
    /*
     * 编辑器预览：作品停着的时候，挂在角色上、放在场景里的发射器也在真舞台上跑（发射方式一律按「一直」），
     * 放置页开着时用。按引用计数，开关要成对叫。不算作品在运行、不存档；最后一个关掉时退回停止的样子
     * （预览期间按了绿旗就交给作品，不清）。
     */
    setEditorPreview(on) {
      this.previewCount = Math.max(0, (this.previewCount || 0) + (on ? 1 : -1));
      if (!this.previewCount && this.previewForced) this.stopAll();
      this.requestDraw();
      return this.previewCount > 0;
    }
    /** 预览开着、作品停着：把装配出来的发射器（rig: / scene: 开头）都打开。 */
    applyEditorPreview() {
      if (!this.previewCount || !this.stopped && !this.previewForced) return;
      if (this.stopped) {
        this.stopped = false;
        this.previewForced = true;
        this.lastTime = null;
      }
      for (const [id, e] of this.emitters) if (isPlacedId(id) && !e.emitting) {
        e.emitting = true;
        e.paused = false;
      }
    }
    tick() {
      if (this.disposed) return;
      const now = this.now();
      let delta = this.lastTime === null ? (this.runtime.currentStepTime || 1e3 / 60) / 1e3 : (now - this.lastTime) / 1e3;
      this.lastTime = now;
      this.tickSerial = (this.tickSerial || 0) + 1;
      this.frameDelta = Math.min(Math.max(0, delta), 0.1);
      this.sceneDt.clear();
      if ((this.tickSerial & 15) === 0) this.reconcileStored();
      for (const fn of this.beforeStep) {
        try {
          fn();
        } catch (error) {
          const at2 = this.now();
          if (!(at2 - this.syncWarnedAt < 1e3)) {
            this.syncWarnedAt = at2;
            console.warn("[particles] \u53D1\u5C04\u5668\u540C\u6B65\u51FA\u9519", error);
          }
        }
      }
      this.applyEditorPreview();
      this.resyncPhysics();
      this.registry.getCapability("physics")?.particleCoupling?.sync();
      if (this.paused || this.stopped || !this.state.enabled) {
        if (!this.state.enabled) {
          for (const e of this.emitters.values()) if (e.prewarming) this.cancelPrewarm(e);
        }
        this.clock.reset();
        return;
      }
      if (this.sceneClock?.step > 0) delta = this.markScenes();
      this.advance(delta);
      this.syncLights();
    }
    /** 前台场景的舞台（没有场景记录时就是那一个舞台）。 */
    foregroundStage() {
      return this.runtime.getForegroundStage?.() || this.runtime.getTargetForStage?.() || null;
    }
    /**
     * 这个场景这一步走了多少秒：场景的时钟比上一步多出来的那一截（暂停、不在场上就是 0）。不给舞台 = 前台。
     * 没有时钟（预览）时是这一帧的真实间隔。渐变积木也读它。
     */
    sceneDelta(stage) {
      const clock = this.sceneClock;
      if (!clock || !(clock.step > 0)) return this.frameDelta;
      const key = stage || this.foregroundStage();
      if (!key) return this.frameDelta;
      let dt = this.sceneDt.get(key);
      if (dt === void 0) {
        const t = clock.now(key), prev = this.sceneSeen.get(key);
        this.sceneSeen.set(key, t);
        dt = prev === void 0 ? 0 : Math.max(0, Math.min(t - prev, clock.delta(key), 0.1));
        this.sceneDt.set(key, dt);
      }
      return dt;
    }
    /**
     * 每个发射器归一个场景（建它的人记在 sceneStage 上，没记的算前台）：它的时间是那个场景的时间，
     * 不在前台的场景不画（updatePose 里按 offstage 藏起来）。返回这一步要模拟多少秒——在走的场景走的是同一个数，
     * 不走的那些发射器整个跳过（sceneFrozen）。
     */
    markScenes() {
      const fg = this.foregroundStage(), targets = this.runtime.targets || [];
      let delta = this.sceneDelta(fg), gone = null, live = null;
      for (const e of this.emitters.values()) {
        const stage = e.sceneStage || fg, dt = this.sceneDelta(stage);
        e.offstage = Boolean(fg) && stage !== fg;
        e.sceneFrozen = !(dt > 0);
        if (dt > delta) delta = dt;
        if (e.sceneFrozen && e.sceneStage) {
          let on = (live ||= /* @__PURE__ */ new Map()).get(e.sceneStage);
          if (on === void 0) {
            on = targets.includes(e.sceneStage);
            live.set(e.sceneStage, on);
          }
          if (!on) (gone ||= []).push(e.config.id);
        }
      }
      if (gone) for (const id of gone) this.remove(id);
      return delta;
    }
    /*
     * 粒子当光源：照亮周围（「光照」里的照亮强度 > 0 的层）。每一步把代表点交给光照管线
     * （renderer.lighting.setExtraLights，和场景自己的灯分开存），不投影。没装光照、停着的时候撤掉。
     */
    syncLights() {
      const lighting = this.runtime.renderer?.lighting;
      if (typeof lighting?.setExtraLights !== "function") return;
      const quota = this.runtime[Symbol.for("gandi.lighting.runtime")]?.lighting?.particleLights?.();
      const samples = this.stopped || !this.state.enabled ? [] : this.lightSamples(Number.isFinite(quota) ? quota : this.state.lightingBudget.maximum);
      if (!samples.length) {
        if (this.lightsShown) {
          lighting.setExtraLights("particles", null);
          this.lightsShown = false;
        }
        return;
      }
      lighting.setExtraLights("particles", samples.map((s) => ({
        type: "point",
        x: s.x,
        y: s.y,
        color: s.color,
        intensity: s.intensity,
        radius: s.radius,
        falloff: s.falloff,
        height: s.height,
        sourceRadius: s.sourceRadius,
        halo: 0,
        shadows: false,
        owner: "particles"
      })));
      this.lightsShown = true;
    }
    /**
     * 按真实流逝的时间推进：这一帧过了多久就走多久，超过 1/60 秒切成几个等长的小步。
     *
     * 以前是固定 1/60 秒一步、剩下的留到下一帧：120 帧时一帧走一步、下一帧不走，粒子一顿一顿的；
     * 每帧最多 5 步，时间倍率设 8 实际只有 5 倍（30 帧时只有 2.5 倍），多出来的时间悄悄丢掉。
     * 一帧最长按 0.1 秒算（和运行时的帧间隔上限一致）：切回标签页那一帧不会一下子跳一大截。
     */
    advanceTime(delta, step) {
      const accepted = Math.min(Math.max(0, delta), 0.1);
      this.clock.droppedTime += Math.max(0, delta - accepted);
      const total = accepted * this.state.timeScale;
      if (!(total > 0)) return 0;
      const count = Math.min(64, Math.max(1, Math.ceil(total * 60 - 1e-9))), dt = total / count;
      for (let n = 0; n < count; n++) step(dt);
      return count;
    }
    advance(delta, { single = false, emitterId: emitterId2 = null } = {}) {
      return this.stepFrame.run(() => this.advanceFrame(delta, { single, emitterId: emitterId2 }));
    }
    advanceFrame(delta, { single = false, emitterId: emitterId2 = null } = {}) {
      this.registry.getCapability("physics")?.particleCoupling?.sync();
      if (single) {
        const selected = [...this.emitters.values()].filter((e) => e.motionOwner && (!emitterId2 || e.config.id === emitterId2)), worlds = new Map(selected.map((e) => [e.motionOwner.world, e.motionOwner.manager.controller]));
        const paused = this.paused, stopped = this.stopped, saved = selected.map((e) => [e, e.paused]);
        try {
          this.paused = this.stopped = false;
          for (const [e] of saved) e.paused = false;
          for (const [world, owner] of worlds) owner.stepWorld(world.id);
        } finally {
          this.paused = paused;
          this.stopped = stopped;
          for (const [e, value] of saved) e.paused = value;
        }
        if (emitterId2 && selected.length) return;
      }
      const start = this.now();
      let changed = false, work = false;
      const quality = this.state.quality, stats = this.renderer?.frameStats;
      const desired = quality.mode === "adaptive" && stats ? Math.max(0.05, Math.min(1, this.birthScale * Math.min(1.2, quality.fillScreens / Math.max(stats.fill, 1e-3)))) : 1;
      this.birthScale = quality.mode === "adaptive" ? this.birthScale + (desired - this.birthScale) * (1 - Math.exp(-Math.max(0, Math.min(delta, 0.25)) * 5)) : 1;
      for (const e of [...this.emitters.values()]) {
        e.rateScale = e.config.collision.enabled ? 1 : this.birthScale;
        const { x, y, angle } = e.pose, hidden = e.hidden, screen = e.screenMatrix, cameraScreen = e.cameraScreen;
        e.frameRevision = e.revision;
        e.framePrewarming = e.prewarming;
        const regionRevision = e.regionRevision;
        this.updatePose(e);
        if (regionRevision !== e.regionRevision) changed = true;
        if (x !== e.pose.x || y !== e.pose.y || angle !== e.pose.angle || hidden !== e.hidden || cameraScreen !== e.cameraScreen || screen?.some((value, i) => value !== e.screenMatrix?.[i])) changed = true;
        const c = e.config;
        if (e.retiring && !e.pool.count && !e.trailPoints.length) {
          this.remove(e.config.id);
          changed = true;
          continue;
        }
        e.frameWork = !e.paused && !e.sceneFrozen && (e.pool.count > 0 || e.trailPoints.length > 0 || e.emitting && !c.eventOnly && (c.rate > 0 || c.duration > 0 || c.trail.mode !== "none" || c.bursts.length > 0 || c.spawnDistance > 0 || c.modulate.length > 0));
        work ||= !e.motionOwner && (e.frameWork || e.prewarming);
      }
      if (work || single) this.rebuildColliders();
      if (!single) this.processPrewarm();
      const step = (dt) => {
        this.beginStep();
        let available = this.available();
        for (const e of this.emitters.values()) {
          if (e.motionOwner || e.prewarming || single && emitterId2 && e.config.id !== emitterId2 || !single && (e.sceneFrozen || !e.frameWork && !e.pool.count)) continue;
          const before = e.pool.count, paused = e.paused;
          if (single) e.paused = false;
          e.step(dt, this.world, available);
          e.paused = paused;
          available += before - e.pool.count - e.transferredThisStep;
        }
        this.processEvents();
        this.scripts.flush();
        this.frame++;
      };
      if (single) step(1 / 60);
      else if (work) this.advanceTime(delta, step);
      for (const e of this.emitters.values()) if (e.revision !== e.frameRevision || e.prewarming !== e.framePrewarming) changed = true;
      this.regions.prune();
      this.simulationMs = this.now() - start;
      if (changed) this.requestDraw();
    }
    lightingRevision() {
      const videos = this.registry.getCapability("lighting")?.videos?.entries;
      return `${this.lightBudget.pending ? Math.floor(this.now() / (1e3 / 60)) : 0}|` + [...this.emitters.values()].map((e) => {
        const a = e.config.appearance, target = a.videoTargetId || this.runtime.targets?.find((t) => t.getName?.() === a.videoTargetName)?.id;
        this.regions.refresh(e);
        return `${e.revision}:${e.regionRevision || 0}:${e.pose.x}:${e.pose.y}:${e.pose.angle}:${e.hidden}:${e.prewarming}:${videos?.get(target)?.frame || 0}:${usesScreenCoordinates(e) ? cameraSignature(this.runtime.renderer) : ""}`;
      }).join("|");
    }
    requestDraw() {
      this.renderRevision = (this.renderRevision || 0) + 1;
      this.runtime.requestRedraw?.();
      if (this.runtime.renderer) this.runtime.renderer.dirty = true;
    }
    /**
     * 过一会儿把存档写回作品。给了发射器、而它是临时的，就什么都不做。
     *
     * 连续改（积木每帧改参数）时不会每 150ms 都写一次：定时器在最后一次改动后 400ms 才到期，
     * 但最多拖 2 秒 —— 一直在改也至少每 2 秒写一次，运行中存盘拿到的不会太旧。
     */
    save(e = null) {
      if (e && this.isTransient(e)) return;
      const now = this.now();
      this.saveFirst ??= now;
      if (this.saveTimer) clearTimeout(this.saveTimer);
      const wait = Math.max(0, Math.min(400, this.saveFirst + 2e3 - now));
      this.saveTimer = setTimeout(() => {
        this.saveTimer = null;
        this.flush();
      }, wait);
    }
    flush() {
      if (this.saveTimer) {
        clearTimeout(this.saveTimer);
        this.saveTimer = null;
      }
      this.saveFirst = null;
      if (!this.runtime.gandi || !this.stored) return;
      const configs = this.runtime.gandi.configs ||= {}, prefix = `${CONFIG_KEY}/`;
      let changed = false;
      const mark = configs[CONFIG_KEY];
      if (!mark || mark.v !== EFFECT_VERSION || Object.keys(mark).length !== 1) {
        configs[CONFIG_KEY] = { v: EFFECT_VERSION };
        changed = true;
      }
      for (const key of LEGACY_CONFIG_KEYS) if (key !== CONFIG_KEY && Object.hasOwn(configs, key)) {
        delete configs[key];
        changed = true;
      }
      for (const [id, asset] of Object.entries(this.state.assets)) {
        const key = prefix + id, sig = this.assetSig(asset);
        if (this.storedSig.get(id) === sig && configs[key] === this.stored.get(id)) continue;
        const doc = assetToEffect(asset);
        configs[key] = doc;
        this.stored.set(id, doc);
        this.storedSig.set(id, sig);
        changed = true;
      }
      for (const key of Object.keys(configs)) {
        if (!key.startsWith(prefix) || Object.hasOwn(this.state.assets, key.slice(prefix.length))) continue;
        delete configs[key];
        this.stored.delete(key.slice(prefix.length));
        this.storedSig.delete(key.slice(prefix.length));
        changed = true;
      }
      if (changed) this.runtime.emitProjectChanged?.();
    }
    /** 配置变了：存档（临时发射器不存）、通知编辑器、重画。 */
    changed(e = null) {
      this.requestDraw();
      if (e && this.isTransient(e)) {
        if (!this.notifyQueued) {
          this.notifyQueued = true;
          queueMicrotask(() => {
            this.notifyQueued = false;
            this.registry.notify();
          });
        }
      } else this.registry.notify();
    }
    /** 只是位置变了：跟着角色走的发射器每帧都这样，只需要重画，别惊动存档和编辑器。 */
    moved(e) {
      if (this.isTransient(e)) this.requestDraw();
      else this.changed(e);
    }
    /**
     * 按资源建一组自由发射器：主发射器叫 id，其余几层叫 id_<资源里的发射器id>。
     *
     * replace：同名的已经在了就连同它那一组换掉（积木「创建发射器」反复执行时是这个意思）；
     * 否则报错。x / y 给了就把整组平移过去，主发射器落在这一点上。
     */
    create(id, preset = "fire", { x, y, replace = false, params } = {}) {
      id = String(id || "emitter1").trim().slice(0, 80);
      if (!id) throw new Error("\u53D1\u5C04\u5668 ID \u4E0D\u80FD\u4E3A\u7A7A");
      if (this.emitters.has(id)) {
        if (!replace) throw new Error(`\u53D1\u5C04\u5668 ${id} \u5DF2\u5B58\u5728`);
        this.removeGroup(id);
      }
      this.groupParams.delete(id);
      if (this.freeEmitterCount() >= LIMITS.emitters) throw new Error("\u53D1\u5C04\u5668\u6570\u91CF\u5DF2\u8FBE\u4E0A\u9650");
      const asset = this._asset(preset) || presetAsset("fire"), configs = instantiateAsset(asset, id, this.emitters.keys(), "_", { params });
      if (this.freeEmitterCount() + configs.length > LIMITS.emitters) throw new Error(`\u8FD9\u4E2A\u7C92\u5B50\u9700\u8981 ${configs.length} \u4E2A\u53D1\u5C04\u5668\uFF0C\u5269\u4F59\u540D\u989D\u4E0D\u8DB3`);
      const modules = asset.modules || {}, remap = /* @__PURE__ */ new Map();
      const fresh = Object.keys(modules).filter((old) => !Object.hasOwn(this.state.modules, `${id}_${old}`.slice(0, 70))).length;
      if (Object.keys(this.state.modules).length + fresh > 32) throw Error("\u811A\u672C\u6A21\u5757\u540D\u989D\u4E0D\u8DB3");
      for (const [old, module] of Object.entries(modules)) {
        const name = `${id}_${old}`.slice(0, 70);
        this.scripts.define({ ...module, id: name });
        remap.set(old, name);
      }
      const root = configs.find((c) => c.id === id) || configs[0], dx = x === void 0 ? 0 : Number(x) - root.x, dy = y === void 0 ? 0 : Number(y) - root.y;
      for (const config of configs) {
        if (remap.has(config.script.moduleId)) config.script.moduleId = remap.get(config.script.moduleId);
        config.x += Number.isFinite(dx) ? dx : 0;
        config.y += Number.isFinite(dy) ? dy : 0;
      }
      this.scripts.withCommandBudget(() => {
        for (const config of configs) {
          this.state.emitters.push(config);
          this._instantiate(config, false);
        }
        for (const config of configs) this._startEmitter(this.emitters.get(config.id));
        this.scripts.flush();
      });
      this.stopped = false;
      this.changed();
      return id;
    }
    /** 删掉一组：主发射器，和按它的 id 建出来、同一个资源的那几层。 */
    removeGroup(id) {
      const root = this.emitters.get(id);
      if (!root) return false;
      const asset = root.config.template, prefix = `${id}_`;
      for (const e of [...this.emitters.values()]) if (e !== root && e.config.template === asset && e.config.id.startsWith(prefix)) this.remove(e.config.id);
      return this.remove(id);
    }
    /**
     * 改一组自由发射器（积木「创建发射器」建的）的效果参数：按新的参数值把这一组重新编译一遍，
     * 位置、跟随、图层、开没开保持原样，已经飞出去的粒子不动。
     */
    setGroupParams(id, values) {
      id = String(id);
      const root = this.emitters.get(id);
      if (!root) throw new Error(`\u53D1\u5C04\u5668 ${id} \u4E0D\u5B58\u5728`);
      const asset = resolveAsset(root.config.template, this.state.assets);
      if (!asset?.params?.length) return false;
      const params = { ...this.groupParams.get(id) || {}, ...values };
      this.groupParams.set(id, params);
      const members = [...this.emitters.keys()].filter((k) => k === id || k.startsWith(id + "_") && this.emitters.get(k).config.template === asset.id);
      const configs = instantiateAsset(asset, id, [...this.emitters.keys()].filter((k) => !members.includes(k)), "_", { params });
      const fresh = configs.find((c) => c.id === id) || configs[0], dx = root.config.x - fresh.x, dy = root.config.y - fresh.y;
      for (const config of configs) {
        const old = this.emitters.get(config.id);
        if (!old) continue;
        this.upsert({ ...config, x: config.x + dx, y: config.y + dy, angle: old.config.angle, binding: old.config.binding, order: old.config.order, enabled: old.config.enabled, script: old.config.script });
      }
      return true;
    }
    /**
     * 退场：不再发，已经飞出去的粒子放完再删（advanceFrame 里删）。挂着的角色隐藏、被删时走这里 ——
     * Scratch 里「炸开」的写法就是「立即发射 → 隐藏 → 删除克隆体」，立刻删发射器的话刚放出去的粒子一起没了。
     */
    retire(id) {
      const e = this.emitters.get(id);
      if (!e) return false;
      if (!e.pool.count && !e.trailPoints.length) {
        return this.remove(id);
      }
      e.retiring = true;
      e.emitting = false;
      e.breakTrail();
      return true;
    }
    upsert(input) {
      const id = String(input?.id || "");
      if (!id) throw new Error("\u53D1\u5C04\u5668 ID \u4E0D\u80FD\u4E3A\u7A7A");
      let old = this.emitters.get(id);
      if (old?.retiring) {
        old.retiring = false;
      }
      if (old?.config.binding) {
        this.updatePose(old);
        old = this.emitters.get(id);
      }
      if (old && Object.keys(input).every((key) => ["id", "x", "y", "angle"].includes(key))) return this.setPosition(id, ...["x", "y", "angle"].map((key) => Object.hasOwn(input, key) ? input[key] : old.config[key]));
      const config = normalizeEmitter(merge(old?.config || {}, input), id);
      if (old?.config.binding && input.binding === null) {
        this.detachPose(old, config, !Object.hasOwn(input, "cameraMode"));
        for (const key of ["x", "y", "angle"]) if (Object.hasOwn(input, key)) config[key] = Number(input[key]) || 0;
      }
      if (old && input.script && Object.hasOwn(input.script, "moduleId") && input.script.moduleId !== old.config.script.moduleId) config.script.params = { ...input.script.params };
      if (old) {
        const index = this.state.emitters.findIndex((e2) => e2.id === id);
        this.state.emitters[index] = config;
        if (config.binding?.targetId !== old.config.binding?.targetId || config.binding?.targetName !== old.config.binding?.targetName) old.hadBinding = false;
        if (config.binding?.isClone) old.transient = true;
        old.configure(config);
        this.updatePose(old);
        this.scripts.attach(old);
        this.syncFeatureAssets(old);
        this.syncPhysics(old);
        if (config.binding && !Object.hasOwn(input, "binding") && ["x", "y"].some((key) => Object.hasOwn(input, key))) this.setPosition(id, input.x ?? config.x, input.y ?? config.y, config.angle);
        this.changed(old);
        return config;
      }
      if (isPlacedId(id)) {
        if (this.rigEmitterCount() >= LIMITS.rigEmitters) throw new Error("\u89D2\u8272\u4E0A\u7684\u53D1\u5C04\u5668\u6570\u91CF\u5DF2\u8FBE\u4E0A\u9650");
      } else if (this.freeEmitterCount() >= LIMITS.emitters) throw new Error("\u53D1\u5C04\u5668\u6570\u91CF\u5DF2\u8FBE\u4E0A\u9650");
      this.state.emitters.push(config);
      const e = this._instantiate(config);
      this.changed(e);
      return config;
    }
    setPosition(id, x, y, angle) {
      id = String(id);
      const e = this.emitters.get(id);
      const finite4 = (v) => Number.isFinite(Number(v)) ? Number(v) : 0;
      x = finite4(x);
      y = finite4(y);
      angle = finite4(angle);
      if (!e) return this.upsert({ id, x, y, angle });
      if (e.config.binding) {
        this.updatePose(e);
        if (!this.emitters.has(id)) return this.upsert({ id, x, y, angle });
      }
      const c = e.config;
      if (c.x === x && c.y === y && c.angle === angle) return c;
      if (c.binding && e.boundTarget) {
        const target = e.boundTarget, a = (c.binding.rotate ? (target.direction ?? 90) - 90 : 0) * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a), dx = x - target.x, dy = y - target.y;
        c.binding.x = dx * cs - dy * sn;
        c.binding.y = dx * sn + dy * cs;
      }
      c.x = x;
      c.y = y;
      c.angle = angle;
      e.revision++;
      this.updatePose(e);
      this.moved(e);
      return c;
    }
    remove(id) {
      const e = this.emitters.get(id);
      if (!e) return false;
      this.detachPhysics(id);
      this.physics.removeEmitter(e, true);
      this.lightBudget.forget(id);
      this.cancelPrewarm(e);
      this.renderer?.remove(id);
      this.emitters.delete(id);
      this.regions.prune();
      this.state.emitters = this.state.emitters.filter((c) => c.id !== id);
      this.changed(e);
      return true;
    }
    /**
     * 「立即发射 N 个」是把整个效果放一次：主层放 N 颗，同一个效果的其余几层各按自己「爆发」的数量放
     * （爆炸的闪光、烟、碎石跟着火花一起出来）。只由主层带：siblings 的第一项是主层（instantiateAsset）。
     * 没有爆发的层（持续发射的、只由事件生成的）不动。
     */
    burstSiblings(e) {
      const ids = Object.values(e.config.siblings || {});
      if (ids[0] !== e.config.id) return;
      for (const sid of ids.slice(1)) {
        const s = this.emitters.get(sid);
        if (!s || !(s.config.burst > 0) || s.config.eventOnly) continue;
        this.updatePose(s);
        s.spawn(s.config.burst, this.available(), s.pose, s.config.burstEven);
      }
    }
    command(id, action, count = 0) {
      const e = this.emitters.get(id);
      if (!e) return false;
      return this.scripts.withCommandBudget(() => this.runCommand(e, id, action, count));
    }
    runCommand(e, id, action, count) {
      if (action === "clear" || action === "restart") this.lightBudget.forget(id);
      if (action === "start") {
        const c = e.config, was = e.emitting && !e.paused;
        if (!was) {
          e.breakTrail();
          e.elapsed = 0;
          e.burstState = (c.bursts || []).map((b) => ({ next: b.time, done: 0 }));
        }
        e.emitting = true;
        e.paused = false;
        this.stopped = false;
        if (c.burst > 0 && (!was || c.rate <= 0 && !(c.duration && c.loop))) {
          this.updatePose(e);
          e.spawn(c.burst, this.available(), e.pose, c.burstEven);
        }
      } else if (action === "stop") {
        e.emitting = false;
        e.breakTrail();
      } else if (action === "pause") {
        e.paused = true;
        e.breakTrail();
      } else if (action === "resume") {
        if (e.paused) e.breakTrail();
        e.paused = false;
        this.stopped = false;
      } else if (action === "clear") {
        this.cancelPrewarm(e);
        e.clear();
      } else if (action === "restart") {
        this.cancelPrewarm(e);
        e.reset();
        this.updatePose(e);
        e.spawn(e.config.burst, this.available(), e.pose, e.config.burstEven);
        if (e.config.prewarm) this.prewarm(id, e.config.prewarm, { automatic: true });
        this.stopped = false;
      } else if (action === "burst") {
        this.updatePose(e);
        e.spawn(Number(count), this.available(), e.pose, e.config.burstEven);
        this.burstSiblings(e);
        this.stopped = false;
      } else if (action === "delete") return this.remove(id);
      else return false;
      this.scripts.flush();
      this.requestDraw();
      return true;
    }
    /** 发射器整批关 / 重开过了：让装配层按现在的样子重新记，免得它以为开着的其实关了（或者反过来再开一遍）。 */
    resyncPlaced() {
      this.emitterRig?.resync?.();
      this.sceneEmitters?.resync?.();
    }
    restart() {
      this.scripts.beginStep();
      this.lightBudget.reset();
      this.paused = this.stopped = false;
      this.lastTime = null;
      this.clock.reset();
      this.state.timeScale = 1;
      for (const e of this.emitters.values()) {
        this.cancelPrewarm(e);
        e.reset();
      }
      for (const e of this.emitters.values()) {
        this.updatePose(e);
        if (e.config.enabled) {
          e.spawn(e.config.burst, this.available(), e.pose, e.config.burstEven);
          if (e.config.prewarm) this.prewarm(e.config.id, e.config.prewarm, { automatic: true });
        }
      }
      this.resyncPlaced();
      this.requestDraw();
    }
    /* ---- 粒子资源（见 config.js 的 normalizeAsset） ---- */
    /** id → 引擎里的资源（内部形状，不对外；对外用 effect(id)）：作品里的优先，其次内置模板、示例；都没有给 null。 */
    _asset(id) {
      return resolveAsset(String(id ?? ""), this.state.assets);
    }
    /**
     * 效果的名字 ↔ id。积木下拉存的是 id；手打、变量、代码模式里写的是名字。
     * effectIdOf：给 id 原样返回，给名字先找作品里的、再找内置模板；找不到给空串。effectNameOf：id → 名字。
     */
    effectIdOf(text) {
      text = String(text ?? "");
      if (!text) return "";
      const hit = this._asset(text);
      if (hit) return hit.id;
      const named = this._assets().find((a) => a.name === text) || presetAssets().find((a) => a.name === text);
      return named ? named.id : "";
    }
    effectNameOf(id) {
      return this._asset(String(id ?? ""))?.name ?? "";
    }
    /** 作品里的效果（引擎里的形状，内部用），按名字排。 */
    _assets() {
      return Object.values(this.state.assets).sort((a, b) => a.name.localeCompare(b.name, "zh"));
    }
    /** 编辑器用：检查一行式子（语境 {particle, birth, attributes, params}）、一段代码模块（{code}）。 */
    checkExpression(src, ctx = {}) {
      return checkExpression(src, { ...ctx, attributes: ctx.attributes ?? ctx.vars });
    }
    checkModule(module) {
      return validateModule({ id: "check", name: "check", ...module });
    }
    /** 编辑器：检查一段外观着色器 → {ok, problems:[{line,message}], quarantined}；模板；解除隔离。 */
    checkShader(code) {
      return { ...checkShaderCode(code), quarantined: shaderQuarantined(code), fused: Boolean(this.renderer?.fusedShaders?.has(code)) };
    }
    shaderTemplates() {
      return SHADER_TEMPLATES.map((t) => ({ ...t }));
    }
    releaseShader(code) {
      releaseShader(code);
      this.renderer?.fusedShaders?.delete(code);
    }
    /** 舞台上各层外观着色器的错误（编不过 / 太慢被停用 / 被隔离）。 */
    shaderErrors() {
      return this.renderer?.inspect?.().shaderErrors || [];
    }
    newAssetId() {
      let id;
      do
        id = `p${Math.random().toString(36).slice(2, 8)}`;
      while (Object.hasOwn(this.state.assets, id) || PRESETS[id]);
      return id;
    }
    /** 空白 / 从模板 / 从另一个效果新建一份，返回新 id。 */
    createEffect({ from = "", name = "" } = {}) {
      if (Object.keys(this.state.assets).length >= LIMITS.assets) throw new Error("\u6548\u679C\u6570\u91CF\u5DF2\u8FBE\u4E0A\u9650");
      const source = from ? this._asset(from) : null, id = this.newAssetId();
      const base = source ? copy(source) : { rootId: "main", emitters: [{ ...this._blankLayer(), id: "main", name: uiText("\u5C42 1") }] };
      if (source?.builtin) {
        for (const e of base.emitters || []) if (e.name) e.name = uiText(e.name);
        for (const m of Object.values(base.modules || {})) if (m?.name) m.name = uiText(m.name);
        if (base.description) base.description = uiText(base.description);
        if (base.tags) base.tags = uiText(base.tags);
      }
      delete base.builtin;
      delete base.example;
      const taken = new Set([...Object.values(this.state.assets), ...presetAssets()].map((a) => a.name));
      for (const a of presetAssets()) taken.add(uiText(a.name));
      let label = String(name || (source ? source.builtin ? uiText(source.name) : `${source.name}${uiText(" \u526F\u672C")}` : uiText("\u65B0\u7C92\u5B50"))).slice(0, 76), unique = label;
      for (let n = 2; taken.has(unique); n++) unique = `${label} ${n}`;
      this.state.assets[id] = normalizeAsset({ ...base, id, name: unique, rev: 0 }, id);
      this.assetChanged(id);
      return id;
    }
    /**
     * 「从零开始」的一层（新建空白效果、编辑器里加空白的一层都用它）：栈里只有四个固定的/必需的模块，
     * 别的（随寿命变化、重力……）一个都不带 —— 没写进栈的模块编译时按关掉处理，所以就是一颗颗匀速飞出的白点。
     */
    _blankLayer() {
      return {
        rate: 30,
        life: [1, 1.5],
        speed: [40, 80],
        spread: 40,
        size: [8, 14],
        stack: [{ id: "emitter", type: "emitter", on: true }, { id: "rate", type: "rate", on: true }, { id: "initial", type: "initial", on: true }, { id: "look", type: "look", on: true }]
      };
    }
    renameEffect(id, name) {
      const a = this.state.assets[id];
      if (!a) return false;
      name = String(name || "").trim().slice(0, 80);
      if (!name || name === a.name) return false;
      this.state.assets[id] = { ...a, name };
      this.assetChanged(id, false);
      return true;
    }
    moveEffect(id, folder) {
      const a = this.state.assets[id];
      if (!a) return false;
      this.state.assets[id] = { ...a, folder: String(folder || "").slice(0, 200) };
      this.assetChanged(id, false);
      return true;
    }
    /** 删掉一个效果。还用着它的发射器什么都不发（界面上标出来）。 */
    deleteEffect(id) {
      if (!Object.hasOwn(this.state.assets, id)) return false;
      delete this.state.assets[id];
      this.assetChanged(id);
      return true;
    }
    /** 挂着这个效果的角色（一个角色挂几件也算一条，count 是件数）。effectUsage 用。 */
    _spritesUsing(id) {
      const sprites = [], seen = /* @__PURE__ */ new Set();
      for (const t of this.runtime.targets || []) {
        if (!t.isOriginal || seen.has(t.sprite)) continue;
        seen.add(t.sprite);
        const n = this.rigItemsUsing?.(t, id) || 0;
        if (n) sprites.push({ targetId: t.id, name: t.sprite?.name || "", count: n });
      }
      return sprites;
    }
    /* ---- 效果：文档形状的那组接口，给粒子编辑器、光与粒子页、资源库（形状见 effect-doc.js） ---- */
    /** 引擎里的资源 → 效果文档。按资源对象记住：没改过的效果每次拿到的是同一个文档对象（只读，要改先复制）。 */
    docOf(asset) {
      if (!asset) return null;
      let doc = this.docCache.get(asset);
      if (!doc) {
        doc = assetToEffect(asset);
        this.docCache.set(asset, doc);
      }
      return asset.builtin ? this._localDoc(doc) : doc;
    }
    /**
     * 内置模板、示例给界面看的那份文档：名字、说明、小签、层名、代码模块名按界面语言说（中文界面、播放器里就是原样）。
     * 只是给人看的：资源本身（_asset）、积木下拉里的字、按名字找效果都不经过这里。每种语言记一份，同一份文档每次拿到同一个对象。
     */
    _localDoc(doc) {
      const locale = uiLocale();
      if (locale.startsWith("zh")) return doc;
      const cache3 = this.localDocs || (this.localDocs = /* @__PURE__ */ new WeakMap()), hit = cache3.get(doc);
      if (hit && hit.locale === locale) return hit.doc;
      const local = {
        ...doc,
        name: uiText(doc.name),
        ...doc.description ? { description: uiText(doc.description) } : {},
        ...doc.tags ? { tags: uiText(doc.tags) } : {},
        layers: doc.layers.map((l) => l.name ? { ...l, name: uiText(l.name) } : l),
        code: Object.fromEntries(Object.entries(doc.code || {}).map(([id, m]) => [id, { ...m, name: uiText(m.name) }]))
      };
      cache3.set(doc, { locale, doc: local });
      return local;
    }
    /** id → 效果：作品里的优先，其次内置模板、示例（这两种带 builtin: true）；都没有给 null。 */
    effect(id) {
      return this.docOf(this._asset(id));
    }
    /** 作品里的效果，按名字排。 */
    listEffects() {
      return this._assets().map((a) => this.docOf(a));
    }
    builtinEffects() {
      return presetAssets().map((a) => this.docOf(a));
    }
    exampleEffects() {
      return exampleAssets().map((a) => this.docOf(a));
    }
    duplicateEffect(id) {
      return this.createEffect({ from: id });
    }
    /** 整份换掉一个效果（编辑器保存）。rev 加一，用它的发射器下一帧按新的重建，飞出去的粒子不动。 */
    updateEffect(id, doc) {
      const old = this.state.assets[id];
      if (!old) throw new Error("\u6548\u679C\u4E0D\u5B58\u5728");
      this.state.assets[id] = effectToAsset({ ...copy(doc), id, rev: old.rev + 1 }, id);
      this.assetChanged(id);
      return this.docOf(this.state.assets[id]);
    }
    /** 编辑器改了结构（加层、删层、加一条力）之后补齐字段、夹范围。 */
    normalizeEffect(doc) {
      return normalizeEffect(doc);
    }
    /** 「从零开始」的一层：一颗颗匀速飞出的白点，别的都是不起作用的值。 */
    newLayer(name = "\u5C42 1") {
      return assetToEffect(normalizeAsset({ rootId: "main", emitters: [{ ...this._blankLayer(), id: "main", name }] }, "blank")).layers[0];
    }
    /** 这个效果会不会自己结束（每一层都不是一直发）。给 id、文档、资源都行。 */
    isFinite(effect) {
      const asset = typeof effect === "string" ? this._asset(effect) : effect && Array.isArray(effect.layers) ? effectToAsset(effect) : effect;
      return assetIsFinite(asset);
    }
    /** 发射器的一条写成干净的 v2（新界面写回旧条目之前过一遍，旧键去掉）。 */
    cleanEmitterItem(item) {
      return cleanEmitterItem(item);
    }
    /**
     * 谁在用这个效果：挂着它的角色、场景里摆的发射器、积木下拉里选了它的角色。
     * 资源库的使用数 = sprites.length + scene + blocks.length。
     */
    effectUsage(id) {
      id = String(id);
      const sprites = this._spritesUsing(id), blocks = [];
      let scene = 0;
      const seen = /* @__PURE__ */ new Set();
      for (const t of this.runtime.targets || []) {
        if (t.isStage) scene += this.sceneItemsUsing?.(t, id) || 0;
        if (t.isOriginal === false || seen.has(t.sprite)) continue;
        seen.add(t.sprite);
        const all = t.blocks?._blocks || {};
        for (const key in all) {
          const b = all[key];
          if (!b || b.opcode !== `${ID}_menu_effects` && b.opcode !== `${ID}_menu_touchEffects`) continue;
          let hit = false;
          for (const f in b.fields) if (String(b.fields[f]?.value) === id) hit = true;
          if (hit) {
            blocks.push({ targetId: t.id, name: t.isStage ? "\u821E\u53F0" : t.sprite?.name || "" });
            break;
          }
        }
      }
      return { sprites, scene, blocks };
    }
    /**
     * 作品里每个效果的使用数（和 effectUsage 的 sprites.length + scene + blocks.length 一样算），一次扫完：id → 数。
     * 资源库每次重读都要全部效果的数，逐个调 effectUsage 是「效果数 × 全部积木」—— 八个效果、三万积木的作品一次一百多毫秒（#349）。
     */
    effectUseCounts() {
      const counts = new Map(Object.keys(this.state.assets).map((id) => [id, 0])), seen = /* @__PURE__ */ new Set(), menus = /* @__PURE__ */ new Set([`${ID}_menu_effects`, `${ID}_menu_touchEffects`]);
      const bump = (id, n) => counts.set(id, counts.get(id) + n);
      for (const t of this.runtime.targets || []) {
        if (t.isStage) for (const id of counts.keys()) bump(id, this.sceneItemsUsing?.(t, id) || 0);
        if (t.isOriginal === false || seen.has(t.sprite)) continue;
        seen.add(t.sprite);
        for (const id of counts.keys()) if (this.rigItemsUsing?.(t, id)) bump(id, 1);
        const hit = /* @__PURE__ */ new Set(), all = t.blocks?._blocks || {};
        for (const key in all) {
          const b = all[key];
          if (!b || !menus.has(b.opcode)) continue;
          for (const f in b.fields) {
            const v = String(b.fields[f]?.value);
            if (counts.has(v)) hit.add(v);
          }
        }
        for (const id of hit) bump(id, 1);
      }
      return counts;
    }
    /** 资源变了：存档、通知编辑器。rebuild=false 只是改名 / 挪文件夹，运行中的发射器不用动。 */
    assetChanged(id, rebuild = true, save = true) {
      this.assetVersion = (this.assetVersion || 0) + 1;
      if (rebuild) this.assetModules.clear();
      if (save) this.save();
      this.registry.notify();
      this.requestDraw();
      for (const fn of this.assetListeners) try {
        fn(id);
      } catch (error) {
        console.warn("[particles] \u8D44\u6E90\u76D1\u542C\u51FA\u9519", error);
      }
    }
    /**
     * 脚本模块：作品里的在 state.modules；资源自带的按 `asset:<资源>:<模块>` 引用（装配挂件用），
     * 不写进 state.modules —— 挂件是运行时的，模块跟着资源走。
     */
    moduleOf(id) {
      if (Object.hasOwn(this.state.modules, id)) return this.state.modules[id];
      if (!String(id).startsWith("asset:")) return null;
      let module = this.assetModules.get(id);
      if (module !== void 0) return module;
      const at2 = id.lastIndexOf(":"), asset = this._asset(id.slice(6, at2)), source = asset?.modules?.[id.slice(at2 + 1)];
      module = source ? { ...source, id } : null;
      this.assetModules.set(id, module);
      return module;
    }
    setCollider(config) {
      const collider = normalizeCollider(config), index = this.state.colliders.findIndex((c) => c.id === collider.id);
      if (index >= 0) this.state.colliders[index] = collider;
      else if (this.state.colliders.length < LIMITS.colliders) this.state.colliders.push(collider);
      else throw new Error("\u78B0\u649E\u4F53\u6570\u91CF\u5DF2\u8FBE\u4E0A\u9650");
      this.changed();
      return collider;
    }
    exportState() {
      return JSON.stringify(this.state, null, 2);
    }
    importState(value) {
      let parsed;
      try {
        parsed = migrateLegacyState(typeof value === "string" ? JSON.parse(value) : value);
      } catch (error) {
        return { ok: false, errors: [{ path: "$", message: error.message }] };
      }
      const result = validateConfig(parsed);
      if (!result.ok) return result;
      this.flush();
      this.runtime.gandi ||= {};
      this.runtime.gandi.configs ||= {};
      this.runtime.gandi.configs[CONFIG_KEY] = result.normalized;
      this.loadState();
      this.flush();
      return { ok: true };
    }
    lightSamples(maximum) {
      if (this.stopped || !this.state.enabled || this.renderer?.graphics?.state?.blocked || maximum <= 0 || this.state.lightingBudget.maximum <= 0) {
        this.lightBudget.reset();
        return [];
      }
      const candidates = [];
      for (const e of this.emitters.values()) {
        const entry = this.renderer?.entries.get(e.config.id), config = e.config;
        if (config.lighting.mode === "area" && this.registry.getCapability("lighting")?.areaLightingAvailable) continue;
        if (e.prewarming || e.hidden || !this.screenOpticsSupported(e) || config.order.mode === "overlay" || entry?.shaded === false || config.lighting.illuminate <= 0) continue;
        this.regions.refresh(e);
        const samples = e.samples(config.lighting.samples, entry ? this.renderer.sourceSampler(entry) : null);
        if (usesScreenCoordinates(e)) {
          const matrix = screenWorldMatrix(this.runtime.renderer);
          if (!matrix) continue;
          const signature2 = cameraSignature(this.runtime.renderer);
          for (const sample of samples) {
            const { x, y } = sample;
            sample.x = matrix[0] * x + matrix[2] * y + matrix[4];
            sample.y = matrix[1] * x + matrix[3] * y + matrix[5];
            sample.screenProjection = signature2;
          }
        }
        candidates.push(...samples.filter((sample) => lightAffectsProjection(sample, this.runtime.renderer?._projection)));
      }
      return this.lightBudget.update(candidates, maximum, this.state.lightingBudget, this.now());
    }
    areaLightSources() {
      if (!this.renderer || this.stopped || !this.state.enabled || this.renderer.graphics?.state?.blocked) return [];
      const result = [], r = this.runtime.renderer, separator = r.layerManager?.shaderSeparators?.[0]?.[2] ?? Infinity;
      for (const e of this.emitters.values()) {
        const c = e.config, entry = this.renderer.entries.get(c.id);
        if (c.lighting.mode !== "area" || c.lighting.illuminate <= 0 || !entry || e.prewarming || e.hidden || c.order.mode === "overlay" || !this.screenOpticsSupported(e) || !e.pool.count && !e.trailPoints.length || drawIndexOf(r, entry.drawableID) >= separator) continue;
        this.renderer.prepare(entry);
        this.renderer.configureResources(entry);
        const texture = this.renderer.textureFor(entry);
        const boundsKey = `${entry.revision}:${usesScreenCoordinates(e) ? cameraSignature(r) : ""}`;
        if (entry.areaBoundsKey !== boundsKey) {
          let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
          const data2 = entry.data;
          for (let n = 0; n < entry.count; n++) {
            const k = n * /* inlined export .INSTANCE_STRIDE */
            16;
            if (data2[k + 11] <= 1e-3 && (!data2[k + 6] || data2[k + 7] <= 1e-3)) continue;
            const radius = instanceRadius(data2, k);
            left = Math.min(left, data2[k] - radius);
            right = Math.max(right, data2[k] + radius);
            bottom = Math.min(bottom, data2[k + 1] - radius);
            top = Math.max(top, data2[k + 1] + radius);
          }
          let bounds = Number.isFinite(left) ? { left, right, bottom, top } : null;
          if (bounds && usesScreenCoordinates(e)) {
            const m = screenWorldMatrix(r);
            if (!m) continue;
            const corners = [[left, bottom], [left, top], [right, bottom], [right, top]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
            bounds = { left: Math.min(...corners.map((p) => p[0])), right: Math.max(...corners.map((p) => p[0])), bottom: Math.min(...corners.map((p) => p[1])), top: Math.max(...corners.map((p) => p[1])) };
          }
          entry.areaBounds = bounds;
          entry.areaBoundsKey = boundsKey;
        }
        if (!entry.areaBounds) continue;
        this.regions.refresh(e);
        result.push({
          id: `particles:${c.id}`,
          ownerId: `particles:${c.id}`,
          revision: `${e.revision}:${e.regionRevision || 0}:${e.pose.x}:${e.pose.y}:${e.pose.angle}:${texture.revision}:${cameraSignature(r)}`,
          bounds: entry.areaBounds,
          layer: c.lighting.layer,
          radius: c.lighting.radius,
          height: c.lighting.height,
          falloff: c.lighting.falloff,
          intensity: c.lighting.illuminate,
          priority: c.lighting.priority,
          shadows: c.lighting.shadows,
          draw: (projection, size, options) => this.renderer.draw(entry, projection, "emissionSource", { framebufferWidth: size[0], framebufferHeight: size[1], ...options })
        });
      }
      return result;
    }
    configureLightingBudget(patch) {
      this.state.lightingBudget = normalizeState({ lightingBudget: { ...this.state.lightingBudget, ...patch } }).lightingBudget;
      this.changed();
      return { ...this.state.lightingBudget };
    }
    configureQuality(patch) {
      this.state.quality = normalizeState({ quality: { ...this.state.quality, ...patch } }).quality;
      this.changed();
      return { ...this.state.quality };
    }
    performanceStatus() {
      const quality = this.state.quality, stats = this.renderer?.frameStats || {}, images = this.renderer?.images;
      let imageBytes = 0, pixelBytes = 0;
      for (const resource of images?.entries.values() || []) {
        if (resource.skinId !== null) imageBytes += resource.width * resource.height * 4;
        pixelBytes += resource.pixels?.data?.byteLength || 0;
      }
      return {
        quality: { ...quality },
        backend: this.renderer?.backend,
        fallbackReason: this.renderer?.fallbackReason,
        birthScale: this.birthScale,
        frame: { ...stats },
        imageBytes,
        pixelBytes,
        resourceBudgetSupported: images?.version >= 2,
        overFill: (stats.fill || 0) > quality.fillScreens,
        overBatches: (stats.drawCalls || 0) > quality.batches,
        overImages: imageBytes > quality.textureMiB * 1048576,
        gpu: this.renderer?.timer?.inspect() || null
      };
    }
    screenOpticsSupported(e) {
      return !usesScreenCoordinates(e) || this.registry.getCapability("lighting")?.fxScreenSurfacesVersion === 1;
    }
    surfaces() {
      if (!this.renderer?.interceptSupported || this.stopped || !this.state.enabled) return [];
      const result = [], r = this.runtime.renderer, separator = r.layerManager?.shaderSeparators?.[0]?.[2] ?? Infinity;
      for (const e of this.emitters.values()) {
        const c = e.config, entry = this.renderer.entries.get(c.id);
        if (!entry || e.prewarming || e.hidden || !this.screenOpticsSupported(e) || usesScreenCoordinates(e) && !screenWorldMatrix(r) || c.order.mode === "overlay" || !e.pool.count && !e.trailPoints.length || drawIndexOf(r, entry.drawableID) >= separator) continue;
        const target = e.surfaceTarget ||= { id: `particles:${c.id}`, isStage: false, isOriginal: true, visible: true, drawableID: entry.drawableID, effects: {}, sprite: { name: c.name }, getName: () => e.config.name };
        this.regions.refresh(e);
        target.currentCostume = `${e.revision}:${e.regionRevision || 0}:${e.pose.x}:${e.pose.y}:${e.pose.angle}:${this.renderer.textureFor(entry).revision}:${usesScreenCoordinates(e) ? cameraSignature(r) : ""}`;
        target.fxSurface = {
          revision: target.currentCostume,
          material: { enabled: c.lighting.occlude, participatesInLighting: c.lighting.receive, affectsLayers: c.lighting.affectsLayers, transmission: c.lighting.transmission, staticOccluder: false },
          textureLight: { enabled: c.lighting.glow > 0, intensity: c.lighting.glow, coreVisibility: 1, layer: c.lighting.layer, radius: c.lighting.radius, samples: c.lighting.samples },
          normal: Boolean(entry.normal?.ready),
          normalResource: entry.normal,
          normalBasis: usesScreenCoordinates(e) ? (projection, size) => this.renderer.normalBasisFor(entry, projection, size) : null,
          withFallbackNormal: (callback) => this.renderer.withFallbackNormal(entry, callback),
          prepareFallback: () => this.renderer.prepareFallback(entry)
        };
        result.push(target);
      }
      return result;
    }
    emitterStatus(id) {
      const e = this.emitters.get(id);
      if (!e) return null;
      const lighting = this.registry.getCapability("lighting"), requested = e.config.lighting.illuminate > 0 ? e.config.lighting.samples : 0;
      const graphicsBlocked = Boolean(this.renderer?.graphics?.state?.blocked || lighting?.graphics?.state?.blocked);
      const linked = Boolean(lighting?.state.enabled && this.state.enabled && !this.stopped && !graphicsBlocked);
      const allocated = linked ? (lighting._activeTextureEmitters || []).filter((sample) => sample.sourceTargetId === `particles:${id}`).length : 0;
      const excluded = e.config.order.mode === "overlay" || this.renderer?.entries.get(id)?.shaded === false;
      const area = e.config.lighting.mode === "area" && lighting?.areaLightingAvailable, areaActive = lighting?._activeAreaSources?.some((s) => s.id === `particles:${id}`);
      return {
        id,
        count: e.pool.count,
        emitting: e.emitting,
        paused: e.paused || this.paused,
        events: e.events.count,
        recycled: e.recycled,
        physics: this.registry.getCapability("physics")?.particleCoupling?.status(id) || { state: "unlinked", mode: "none", points: 0, error: "" },
        camera: { mode: e.config.cameraMode, effective: usesScreenCoordinates(e) ? "unfollow" : "follow", installed: Boolean(this.runtime.ext_GandiKamera) },
        transition: { state: this.transitionState(e), targetId: e.config.transition.targetId, targetName: this.emitters.get(e.config.transition.targetId)?.config.name || "" },
        script: e.script?.status() || { active: false, reason: e.config.script.moduleId ? "\u6A21\u5757\u4E0D\u5B58\u5728" : "\u672A\u7ED1\u5B9A" },
        region: { status: e.region?.status || "none", targetName: e.config.region.targetName, spawn: e.config.region.spawn, render: e.config.region.render, threshold: e.config.region.threshold },
        recycling: { requested: e.config.environment.recycle, active: Boolean(e.recycleView), collisionExcluded: e.config.collision.enabled, occlusionExcluded: e.config.lighting.occlude },
        prewarmProgress: e.motionOwner?.world?.prewarmStatus?.().prewarmProgress ?? (e.prewarmTotal ? 1 - e.prewarmRemaining / e.prewarmTotal : 1),
        state: e.motionOwner?.world?.prewarmTask ? "prewarming" : this.stopped || !this.state.enabled ? "disabled" : e.prewarming ? "prewarming" : e.paused || this.paused ? "paused" : e.emitting ? "emitting" : e.pool.count || e.trailPoints.length ? "draining" : "idle",
        binding: this.target(e.config.binding)?.getName?.() || e.config.binding?.targetName || "",
        lighting: {
          installed: Boolean(lighting),
          enabled: Boolean(lighting?.state.enabled),
          requested,
          allocated,
          state: graphicsBlocked ? "graphics-unavailable" : !lighting ? "standalone" : !lighting.state.enabled ? "disabled" : excluded ? "foreground" : !this.screenOpticsSupported(e) ? "screen-unsupported" : !requested ? "no-illumination" : !e.pool.count && !e.trailPoints.length ? "idle" : area ? areaActive ? "area" : "area-budget" : allocated ? "linked" : "no-slots"
        }
      };
    }
    inspect() {
      return {
        version: this.version,
        build: this.build,
        scripts: this.scripts.inspect(),
        regions: this.regions.inspect(),
        protocol: this.registry.inspect?.().protocol || null,
        enabled: this.state.enabled,
        paused: this.paused,
        stopped: this.stopped,
        frame: this.frame,
        particles: this.total(),
        simulationMs: this.simulationMs,
        droppedTime: this.clock.droppedTime,
        performance: this.performanceStatus(),
        lightingBudget: { ...this.state.lightingBudget, allocated: this.lightBudget.selected.length, settling: this.lightBudget.pending },
        renderer: this.renderer?.inspect() || null,
        lighting: Boolean(this.registry.getCapability("lighting")),
        emitters: [...this.emitters.values()].map((e) => ({
          id: e.config.id,
          name: e.config.name,
          count: e.pool.count,
          emitting: e.emitting,
          paused: e.paused,
          layer: e.config.lighting.layer,
          order: e.config.order.mode,
          dropped: e.dropped,
          recycled: e.recycled,
          events: e.events.count,
          droppedEvents: e.events.dropped,
          prewarming: Boolean(e.prewarming || e.motionOwner?.world?.prewarmTask),
          prewarmProgress: this.emitterStatus(e.config.id).prewarmProgress,
          collisionLimited: e.collisionLimited,
          lighting: this.emitterStatus(e.config.id).lighting,
          config: redact(e.config)
        }))
      };
    }
    dispose() {
      this.regions.clear();
      this.scripts.clear();
      if (this.disposed) return;
      this.disposed = true;
      this.frameLease.release();
      this.flush();
      try {
        this.runtime.renderer?.lighting?.setExtraLights?.("particles", null);
      } catch {
      }
      for (const id of this.physicsAttached) try {
        this.physicsLink()?.detach(id);
      } catch {
      }
      this.physicsAttached.clear();
      for (const [event, fn] of this.events) this.runtime.off?.(event, fn);
      for (const e of this.emitters.values()) {
        this.physics.removeEmitter(e);
        this.cancelPrewarm(e);
      }
      this.unregisterEditor?.();
      this.unregister?.();
      this.renderer?.dispose();
      this.emitters.clear();
    }
  };

  // particles/src/assets/icon.svg.js
  var icon_namespaceObject = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MCIgaGVpZ2h0PSI0MCIgdmlld0JveD0iMCAwIDQwIDQwIj48dGl0bGU+cGFydGljbGVzLWljb248L3RpdGxlPjxwYXRoIGQ9Ik0xOCA1UTE5LjgwMCAxOC4yMDAgMzMgMjBRMTkuODAwIDIxLjgwMCAxOCAzNVExNi4yMDAgMjEuODAwIDMgMjBRMTYuMjAwIDE4LjIwMCAxOCA1WiIgZmlsbD0iI0ZGQjNDRiIvPjxjaXJjbGUgY3g9IjMyIiBjeT0iOSIgcj0iMyIgZmlsbD0iI0ZGRDI0RCIvPjwvc3ZnPg==";

  // core/src/host.js
  var g = globalThis;
  function installEditorSide(mod) {
    if (typeof window === "undefined") {
      return;
    }
    const hook = g.__gandi3Engine;
    if (hook && hook.ready) {
      hook.install(mod);
      return;
    }
    (g.__gandi3EngineQueue = g.__gandi3EngineQueue || []).push(mod);
  }
  var hasEditor = () => Boolean(g.__gandi3Engine && g.__gandi3Engine.ready);
  var STORE_KEY = "gandi3.engine";
  var originalOf = (target) => target && target.isOriginal === false ? target.sprite?.clones?.[0] ?? target : target;
  var SEP = "//";
  var costumeFolder = (name) => {
    const at2 = name.lastIndexOf(SEP);
    return at2 > 0 ? name.slice(0, at2) : "";
  };
  var objectIdOf = (marks, costumeName) => {
    const folder = costumeFolder(costumeName);
    let best = "";
    for (const m of marks) {
      if ((folder === m || folder.startsWith(`${m}${SEP}`)) && m.length > best.length) {
        best = m;
      }
    }
    return best;
  };
  var storeOf = (target) => originalOf(target)?.extensionStorage?.[STORE_KEY] ?? null;
  var NO_MARKS = Object.freeze([]);
  var EMPTY = Object.freeze([]);
  var EMPTY_OBJ = Object.freeze({});
  var ORIGIN = Object.freeze({ x: 0, y: 0 });
  var storeVersionOf = (target) => {
    const hook = g.__gandi3Engine;
    if (!hook) {
      return 0;
    }
    if (typeof hook.storeVersion === "function") {
      const o = originalOf(target);
      return o ? hook.storeVersion(o.id) : 0;
    }
    return typeof hook.version === "function" ? hook.version() : 0;
  };
  var idCache = /* @__PURE__ */ new WeakMap();
  var objectIdOfTarget = (target) => {
    if (!target) {
      return "";
    }
    const marks = storeOf(target)?.marks ?? NO_MARKS;
    const costumes = target.sprite?.costumes;
    const ci = target.currentCostume ?? 0;
    const len = costumes?.length ?? 0;
    const name = costumeNameOf(target);
    const hit = idCache.get(target);
    if (hit && hit.ci === ci && hit.name === name && hit.marks === marks && hit.len === len) {
      return hit.id;
    }
    const id = objectIdOf(marks, name);
    idCache.set(target, { ci, name, marks, len, id });
    return id;
  };
  var mergedCache = /* @__PURE__ */ new WeakMap();
  var cachedMerge = (target, ns, defaults, compute) => {
    const s = storeOf(target);
    const holder = s ?? originalOf(target) ?? target;
    if (!holder || typeof holder !== "object") {
      return compute(null, "");
    }
    const id = objectIdOfTarget(target);
    const v = storeVersionOf(target);
    let map = mergedCache.get(holder);
    if (!map) {
      map = /* @__PURE__ */ new Map();
      mergedCache.set(holder, map);
    }
    const key = `${ns}\0${id}\0${costumeNameOf(target)}`;
    const hit = map.get(key);
    if (hit && hit.v === v && hit.defaults === defaults) {
      return hit.value;
    }
    const value = compute(s, id);
    map.set(key, { v, defaults, value });
    return value;
  };
  var objectDataOf = (target, ns, defaults = EMPTY_OBJ) => cachedMerge(target, ns, defaults, (s, id) => {
    const base = s?.objects?.[id]?.data?.[ns];
    const costume = costumeNameOf(target);
    const at2 = costume.lastIndexOf(SEP);
    const folder = at2 > 0 ? costume.slice(0, at2) : "";
    const own = s?.costumes?.[costume]?.data?.[ns];
    if (!own && folder === id) {
      return Object.freeze({ ...defaults, ...base ?? EMPTY_OBJ });
    }
    const out = { ...defaults, ...base ?? EMPTY_OBJ };
    let cur = id;
    const rest = id === "" ? folder : folder.slice(id.length + SEP.length);
    for (const part of rest ? rest.split(SEP) : []) {
      cur = cur ? `${cur}${SEP}${part}` : part;
      const one = s?.objects?.[cur]?.data?.[ns];
      if (one) {
        Object.assign(out, one);
      }
    }
    if (own) {
      Object.assign(out, own);
    }
    return Object.freeze(out);
  });
  var redrawAfterCommands = (ext, blocks) => {
    const runtime = ext?.runtime;
    if (!runtime || typeof runtime.requestRedraw !== "function") {
      return;
    }
    for (const block of blocks || []) {
      if (!block || typeof block !== "object" || block.blockType !== "command") {
        continue;
      }
      const name = block.func || block.opcode;
      const run = ext[name];
      if (typeof run !== "function" || run.redraws) {
        continue;
      }
      const wrapped = function(...args) {
        const out = run.apply(this, args);
        runtime.requestRedraw();
        return out;
      };
      wrapped.redraws = true;
      ext[name] = wrapped;
    }
  };
  var folderChainOf = (costumeName) => {
    const at2 = String(costumeName || "").lastIndexOf("//");
    const folder = at2 > 0 ? String(costumeName).slice(0, at2) : "";
    const out = [""];
    if (!folder) {
      return out;
    }
    let cur = "";
    for (const part of folder.split("//")) {
      cur = cur ? `${cur}//${part}` : part;
      out.push(cur);
    }
    return out;
  };
  var fullNames = /* @__PURE__ */ new WeakMap();
  function costumeNameOf(target) {
    return fullNameOfCostume(target?.sprite?.costumes?.[target?.currentCostume ?? 0]);
  }
  function fullNameOfCostume(c) {
    if (!c) {
      return "";
    }
    if (!c.folder) {
      return c.name ?? "";
    }
    const hit = fullNames.get(c);
    if (hit && hit.name === c.name && hit.folder === c.folder) {
      return hit.full;
    }
    const full = `${String(c.folder).split("/").join(SEP)}${SEP}${costumeDisplayName(c.name)}`;
    fullNames.set(c, { name: c.name, folder: c.folder, full });
    return full;
  }
  function costumeDisplayName(name) {
    if (typeof name !== "string" || name.startsWith("#modules/") || name.indexOf("//") === -1) {
      return name ?? "";
    }
    const parts = name.split("//");
    if (parts.some((part) => part === "")) {
      return name;
    }
    const folder = parts.slice(0, -1).join("/").split("/").map((part) => part.trim()).filter(Boolean).join("/");
    return folder ? parts[parts.length - 1] : name;
  }
  var itemReuse = /* @__PURE__ */ new WeakMap();
  var objectItemsOf = (target, ns, defaults = EMPTY_OBJ) => cachedMerge(target, ns, defaults, (s) => {
    const costume = costumeNameOf(target);
    const parts = [];
    for (const folder of folderChainOf(costume)) {
      const one = s?.objects?.[folder]?.items?.[ns];
      if (Array.isArray(one) && one.length) {
        parts.push(one);
      }
    }
    const own = s?.costumes?.[costume]?.items?.[ns];
    if (Array.isArray(own) && own.length) {
      parts.push(own);
    }
    const list = parts.length === 1 ? parts[0] : parts.length ? parts.flat() : null;
    if (!Array.isArray(list) || list.length === 0) {
      return EMPTY;
    }
    const holder = s ?? originalOf(target) ?? target;
    let box = itemReuse.get(holder);
    if (!box) {
      box = /* @__PURE__ */ new Map();
      itemReuse.set(holder, box);
    }
    const key = `${ns}\0${objectIdOfTarget(target)}\0${costume}`;
    const was = box.get(key);
    const merged = Object.freeze(list.map((it, i) => was && was.raw[i] === it && was.list[i] && was.defaults === defaults ? was.list[i] : Object.freeze({ ...defaults, ...it, ...it.frames?.[costume] ?? null })));
    box.set(key, { raw: list, list: merged, defaults });
    return merged;
  });
  var anchorsOf = (target) => {
    const s = storeOf(target);
    if (!s) {
      return EMPTY;
    }
    return s.objects?.[objectIdOfTarget(target)]?.anchors ?? EMPTY;
  };
  var anchorOf = (target, anchorId) => {
    const list = anchorsOf(target);
    let a = null;
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === anchorId) {
        a = list[i];
        break;
      }
    }
    if (!a) {
      return null;
    }
    if (a.mode === "center") {
      return ORIGIN;
    }
    if (a.mode === "fixed") {
      return a.at ?? ORIGIN;
    }
    const costumes = target?.sprite?.costumes ?? EMPTY;
    const ci = target?.currentCostume ?? 0;
    const frames = a.frames ?? EMPTY_OBJ;
    const marks = storeOf(target)?.marks ?? NO_MARKS;
    const objectId = objectIdOfTarget(target);
    for (let k = ci; k >= 0; k--) {
      const name = costumes[k]?.name ?? "";
      if (k !== ci && objectIdOf(marks, name) !== objectId) {
        continue;
      }
      const f = frames[name];
      if (f) {
        return f;
      }
    }
    for (const name in frames) {
      if (frames[name]) {
        return frames[name];
      }
    }
    return a.at ?? ORIGIN;
  };
  var anchorOnStage = (target, anchorId) => localOnStage(target, anchorOf(target, anchorId) ?? ORIGIN);
  var scaleOf = (target) => {
    const two = target?.size2d;
    if (Array.isArray(two) && two.length === 2 && Number.isFinite(two[0]) && Number.isFinite(two[1]) && (two[0] || two[1])) {
      return [two[0] / 100, two[1] / 100];
    }
    const one = (target?.size ?? 100) / 100;
    return [one, one];
  };
  var localOnStage = (target, p) => {
    const [sx, sy] = scaleOf(target);
    const rad = (90 - (target?.direction ?? 90)) * Math.PI / 180;
    const rotate = target?.rotationStyle === "all around";
    const x = p.x * sx;
    const y = -p.y * sy;
    if (!rotate) {
      const flip = target?.rotationStyle === "left-right" && (target?.direction ?? 90) < 0 ? -1 : 1;
      return { x: (target?.x ?? 0) + x * flip, y: (target?.y ?? 0) + y };
    }
    return {
      x: (target?.x ?? 0) + x * Math.cos(rad) - y * Math.sin(rad),
      y: (target?.y ?? 0) + x * Math.sin(rad) + y * Math.cos(rad)
    };
  };

  // core/src/color.js
  var parseColor = (value) => {
    if (typeof value === "number" && Number.isFinite(value)) {
      return `#${(Math.round(value) & 16777215).toString(16).padStart(6, "0")}`;
    }
    const text = String(value ?? "").trim();
    let m = /^#?([0-9a-f]{6})$/i.exec(text);
    if (m && (text.startsWith("#") || /[a-f]/i.test(m[1]))) {
      return `#${m[1].toLowerCase()}`;
    }
    m = /^#([0-9a-f]{3})$/i.exec(text);
    if (m) {
      return `#${m[1].split("").map((c) => c + c).join("").toLowerCase()}`;
    }
    if (/^\d+$/.test(text)) {
      return `#${(Number(text) & 16777215).toString(16).padStart(6, "0")}`;
    }
    return null;
  };

  // core/src/rig-sync.js
  function createRigSync(runtime, spec) {
    const many = Boolean(spec.many);
    const keepHidden = spec.hiddenPolicy === "keep";
    const hiddenPerItem = typeof spec.hiddenPolicy === "function" ? spec.hiddenPolicy : null;
    const live = /* @__PURE__ */ new Map();
    const overrides = /* @__PURE__ */ new WeakMap();
    const ovCount = /* @__PURE__ */ new WeakMap();
    const overridden = /* @__PURE__ */ new Set();
    const active = spec.active || ((d) => d.on !== false);
    const NONE = Object.freeze([]);
    const ORIGIN2 = Object.freeze({ x: 0, y: 0 });
    let stepNo = 0;
    const bumpOv = (target) => {
      ovCount.set(target, (ovCount.get(target) ?? 0) + 1);
    };
    const merged = (target, base, itemId2) => {
      const o = overrides.get(target);
      if (!o || o.objectId !== objectIdOfTarget(target)) {
        return base;
      }
      return { ...base, ...o.all, ...o.byItem[itemId2] || {} };
    };
    const itemsFor = (target) => {
      if (!many) {
        return [{ ...merged(target, objectDataOf(target, spec.ns, spec.defaults), ""), id: "" }];
      }
      const base = objectItemsOf(target, spec.ns, spec.defaults);
      if (!overrides.has(target)) {
        return base;
      }
      return base.map((it) => ({ ...merged(target, it, it.id), id: it.id }));
    };
    const dataFor = (target, itemId2 = "") => itemsFor(target).find((it) => it.id === itemId2) ?? { ...spec.defaults, id: itemId2 };
    const dropOverride = (target) => {
      if (overrides.has(target)) {
        bumpOv(target);
      }
      overrides.delete(target);
      overridden.delete(target);
    };
    const onCreated = (target, source) => {
      if (!target || !source || target === source) {
        return;
      }
      const running = runtime.sequencer?.activeThread?.target;
      const from = running && running !== target && running.sprite === target.sprite ? running : source;
      const o = overrides.get(from);
      if (!o) {
        return;
      }
      const byItem = {};
      for (const id in o.byItem) {
        byItem[id] = { ...o.byItem[id] };
      }
      overrides.set(target, { objectId: o.objectId, all: { ...o.all }, byItem });
      overridden.add(target);
      bumpOv(target);
    };
    if (spec.inheritOverrides !== false) {
      runtime.on("targetWasCreated", onCreated);
    }
    const reported = /* @__PURE__ */ new Map();
    const report = (error) => {
      const message = String(error?.message || error);
      const now = performance.now();
      if ((reported.get(message) ?? -Infinity) > now - 1e3) {
        return;
      }
      reported.set(message, now);
      if (reported.size > 64) {
        reported.clear();
      }
      console.error(`[${spec.ns}] \u540C\u6B65\u51FA\u9519`, error);
    };
    const guarded = (fn, ...args) => {
      try {
        fn(...args);
      } catch (error) {
        report(error);
      }
    };
    const removeAll = (target, had) => {
      for (const itemId2 of had.pose.keys()) {
        guarded(spec.remove, target, { objectId: had.objectId, itemId: itemId2 });
      }
    };
    const step = () => {
      const t0 = performance.now();
      const stats = globalThis.__engineStats;
      let applies = 0;
      stepNo++;
      const seen = /* @__PURE__ */ new Set();
      for (const target of runtime.targets || []) {
        if (target.isStage) {
          continue;
        }
        try {
          applies += syncTarget(target, seen);
        } catch (error) {
          if (live.has(target)) {
            seen.add(target);
          }
          report(error);
        }
      }
      for (const [target, had] of live) {
        if (!seen.has(target)) {
          removeAll(target, had);
          live.delete(target);
        }
      }
      if (overridden.size) {
        const targets = runtime.targets || [];
        for (const target of [...overridden]) {
          if (!targets.includes(target)) {
            dropOverride(target);
          }
        }
      }
      if (stats) {
        stats.syncSteps++;
        stats.syncApplies += applies;
        stats.syncMs += performance.now() - t0;
      }
    };
    const syncTarget = (target, seen) => {
      let applies = 0;
      {
        const objectId = objectIdOfTarget(target);
        let had = live.get(target);
        if (had && had.objectId !== objectId) {
          removeAll(target, had);
          live.delete(target);
          dropOverride(target);
          had = void 0;
        }
        const hidden = target.visible === false;
        const ci = target.currentCostume ?? 0;
        const v = storeVersionOf(target);
        const ov = ovCount.get(target) ?? 0;
        const changed = !had || had.ci !== ci || had.v !== v || had.ov !== ov || had.hidden !== hidden;
        let items;
        if (changed) {
          if (hidden && hiddenPerItem) {
            items = itemsFor(target).filter(active).filter((it) => hiddenPerItem(it) === "keep");
          } else {
            items = hidden && !keepHidden ? NONE : itemsFor(target).filter(active);
          }
        } else {
          items = had.items;
        }
        if (!had && items.length === 0) {
          return 0;
        }
        const now = had ?? { objectId, ci, v, ov, hidden, items, pose: /* @__PURE__ */ new Map() };
        if (changed) {
          now.ci = ci;
          now.v = v;
          now.ov = ov;
          now.hidden = hidden;
          now.items = items;
          for (const itemId2 of [...now.pose.keys()]) {
            if (!items.some((it) => it.id === itemId2)) {
              spec.remove(target, { objectId, itemId: itemId2 });
              now.pose.delete(itemId2);
            }
          }
        }
        const dir = target.direction;
        for (const it of items) {
          const base = anchorOf(target, it.anchor || "") ?? ORIGIN2;
          const at2 = localOnStage(target, { x: base.x + Number(it.dx || 0), y: base.y + Number(it.dy || 0) });
          const pose2 = now.pose.get(it.id);
          const fresh = !pose2;
          if (fresh || changed) {
            applies++;
          }
          try {
            spec.apply(target, it, at2, { objectId, itemId: it.id, fresh, changed: fresh || changed, hidden, step: stepNo });
          } catch (error) {
            report(error);
            continue;
          }
          if (fresh) {
            now.pose.set(it.id, { x: at2.x, y: at2.y, dir });
          } else if (Math.abs(pose2.x - at2.x) >= 0.5 || Math.abs(pose2.y - at2.y) >= 0.5 || pose2.dir !== dir) {
            pose2.x = at2.x;
            pose2.y = at2.y;
            pose2.dir = dir;
            if (spec.move) {
              spec.move(target, it.id, at2, { objectId, data: it, hidden });
            }
          }
        }
        if (now.pose.size) {
          live.set(target, now);
          seen.add(target);
        } else {
          live.delete(target);
        }
      }
      return applies;
    };
    const onStep = () => {
      try {
        step();
      } catch (error) {
        report(error);
      }
    };
    const onStop = () => {
      for (const target of [...overridden]) {
        dropOverride(target);
      }
    };
    if (!spec.manual) {
      runtime.on("AFTER_EXECUTE", onStep);
    }
    runtime.on("PROJECT_STOP_ALL", onStop);
    return {
      /** 这一只现在生效的数据（含覆盖）；一列的那种给 itemId。 */
      dataFor,
      /** 这一只现在的全部挂件（含覆盖）。 */
      items: itemsFor,
      /** 积木改这一只：不写回物体。不给 itemId 就改它的每一件。 */
      override(target, patch, itemId2) {
        const objectId = objectIdOfTarget(target);
        let o = overrides.get(target);
        if (!o || o.objectId !== objectId) {
          o = { objectId, all: {}, byItem: {} };
          overrides.set(target, o);
        }
        overridden.add(target);
        if (itemId2 === void 0 || itemId2 === null) {
          for (const [key, value] of Object.entries(patch)) {
            if (value === void 0) {
              delete o.all[key];
            } else {
              o.all[key] = value;
            }
          }
        } else {
          o.byItem[itemId2] = { ...o.byItem[itemId2] || {}, ...patch };
        }
        bumpOv(target);
      },
      clearOverride(target, itemId2) {
        if (itemId2 === void 0 || itemId2 === null) {
          dropOverride(target);
        } else {
          const o = overrides.get(target);
          if (o) {
            delete o.byItem[itemId2];
            bumpOv(target);
          }
        }
      },
      /**
       * 清掉一批角色的临时覆盖。场景「从头开始」时用：只清那个场景的角色，别的场景还在跑。
       * @param {(target) => boolean} pick 清不清这一只
       */
      clearOverridesWhere(pick) {
        for (const target of [...overridden]) {
          if (pick(target)) {
            dropOverride(target);
          }
        }
      },
      /** 现在有几只在生效。 */
      count: () => live.size,
      /** 立刻扫一遍（编辑器里改了配置时）。 */
      refresh: onStep,
      /**
       * 只同步这一只：积木改了它的覆盖、马上要用到结果时用。
       * 几百个克隆体各改各的，每次都扫全场就是平方级的活。
       */
      refreshTarget(target) {
        if (!target || target.isStage || !(runtime.targets || []).includes(target)) {
          return;
        }
        try {
          syncTarget(target, /* @__PURE__ */ new Set());
        } catch (error) {
          report(error);
        }
      },
      dispose() {
        if (!spec.manual) {
          runtime.off("AFTER_EXECUTE", onStep);
        }
        runtime.off("PROJECT_STOP_ALL", onStop);
        runtime.off("targetWasCreated", onCreated);
        for (const [target, had] of live) {
          removeAll(target, had);
        }
        live.clear();
        overridden.clear();
      }
    };
  }

  // core/src/scene-sync.js
  var stageVersion = (stage) => {
    const hook = globalThis.__gandi3Engine;
    if (!hook) {
      return 0;
    }
    if (typeof hook.storeVersion === "function" && stage) {
      return hook.storeVersion(stage.id);
    }
    return typeof hook.version === "function" ? hook.version() : 0;
  };
  function createSceneReader(ns, defaults) {
    const cache3 = /* @__PURE__ */ new WeakMap();
    const blank3 = Object.freeze({ ...defaults });
    return (stage) => {
      if (!stage) {
        return blank3;
      }
      const store = stage.extensionStorage?.[STORE_KEY] ?? null;
      const raw = store?.scene?.[ns] ?? null;
      const v = stageVersion(stage);
      const hit = cache3.get(stage);
      if (hit && hit.store === store && hit.raw === raw && hit.v === v) {
        return hit.data;
      }
      const data2 = raw ? Object.freeze({ ...defaults, ...raw }) : blank3;
      cache3.set(stage, { store, raw, v, data: data2 });
      return data2;
    };
  }

  // particles/src/rig.js
  var EMITTER_NS = "emitter";
  var EMITTER_DEFAULTS = {
    v: EFFECT_VERSION,
    on: true,
    name: "",
    // 空 = 用效果的名字；积木按它找，可以重名
    anchor: "",
    dx: 0,
    // 相对挂点的偏移（本地坐标，y 向下）
    dy: 0,
    effect: "fire",
    // 效果 id（作品里的或内置模板）
    when: "always",
    // always | moving | appear | disappear | manual
    order: "front",
    // front 我前面 | back 我后面
    rotate: true,
    // 跟着角色的方向转；左右翻转的角色朝左时左右镜像
    inside: false
    // 只在我的造型里出生和显示
    /*
     * 只改这里的五项，没设就不写这个键（= 按效果）。都是改整团：
     *   amount 数量 %（每层的每秒、爆发一起乘）、size 大小 %（整个效果等比放大）、color 颜色（整团换色）、
     *   direction 方向（相对我面朝的方向：0 = 正前方）、opacity 不透明度 %。
     * params：{参数 id: 值}，只存改过的。
     * 积木的临时改动（rig-sync 的 override）还可能带：effect、named（{参数名: 值}）、run（'start' | 'stop'）
     */
  };
  var TUNE_KEYS = ["amount", "size", "color", "direction", "opacity"];
  var emitterId = (target, itemId2) => `rig:${target.id}:${itemId2}`;
  var effectOf = (controller, id) => resolveAsset(String(id ?? ""), controller.state.assets) || null;
  var blank2 = (v) => v === "" || v === void 0 || v === null;
  var num = (v) => blank2(v) || !Number.isFinite(Number(v)) ? void 0 : Number(v);
  var clampTo = (v, a, b) => Math.max(a, Math.min(b, v));
  var rootOf = (asset) => asset.emitters.find((e) => e.id === asset.rootId) || asset.emitters[0];
  var amountOf = (d, asset) => {
    const v = num(d.amount);
    if (v !== void 0) {
      return clampTo(v / 100, 0, 10);
    }
    const legacy = num(d.legacyRate);
    const base = rootOf(asset)?.rate;
    return legacy !== void 0 && base > 0 ? clampTo(legacy / base, 0, 10) : 1;
  };
  var sizeOf = (d) => {
    const v = num(d.size);
    return v === void 0 ? 1 : clampTo(v / 100, 0.01, 10);
  };
  var opacityOf = (d) => {
    const v = num(d.opacity);
    return v === void 0 ? 1 : clampTo(v / 100, 0, 1);
  };
  var colorOf = (d) => /^#[0-9a-f]{6}$/i.test(String(d.color || "")) ? String(d.color).toLowerCase() : "";
  var turnOf = (d, asset, relative = false) => {
    const v = num(d.direction);
    if (v !== void 0) {
      return v + (relative ? 90 : 0) - (rootOf(asset)?.direction || 0);
    }
    return num(d.angle) || 0;
  };
  var SPATIAL = /* @__PURE__ */ new Set([
    "speed",
    "size",
    "motion.gravityX",
    "motion.gravityY",
    "motion.windX",
    "motion.windY",
    "motion.noise",
    "shape.width",
    "shape.height"
  ]);
  var scaleModulate = (list, pick, k) => (list || []).map((m) => {
    if (!pick(m.path) || k === 1) {
      return m;
    }
    if (m.mode === "expr") {
      return { ...m, expr: `(${m.expr})*${k}` };
    }
    return m.mode === "set" ? { ...m, keys: m.keys.map(([t, v]) => [t, v * k]) } : m;
  });
  var scaleConfig = (c, k) => {
    if (k === 1) {
      return c;
    }
    const s = (v) => v * k;
    return {
      ...c,
      size: c.size.map(s),
      speed: c.speed.map(s),
      spawnDistance: s(c.spawnDistance),
      shape: { ...c.shape, width: s(c.shape.width), height: s(c.shape.height), points: c.shape.points.map(([x, y]) => [x * k, y * k]) },
      motion: {
        ...c.motion,
        gravityX: s(c.motion.gravityX),
        gravityY: s(c.motion.gravityY),
        windX: s(c.motion.windX),
        windY: s(c.motion.windY),
        noise: s(c.motion.noise)
      },
      trail: { ...c.trail, width: s(c.trail.width), spacing: s(c.trail.spacing), breakDistance: s(c.trail.breakDistance) },
      collision: { ...c.collision, radius: s(c.collision.radius) },
      lighting: { ...c.lighting, radius: s(c.lighting.radius) },
      environment: { ...c.environment, margin: s(c.environment.margin) },
      appearance: { ...c.appearance, distort: s(c.appearance.distort) },
      // 力：位置、范围、强度是长度；噪声的疏密是「每像素」，反着除；区域阻力是「每秒」，不动
      forces: c.forces.map((f) => ({
        ...f,
        x: s(f.x),
        y: s(f.y),
        radius: s(f.radius),
        width: s(f.width),
        height: s(f.height),
        strength: f.type === "drag" ? f.strength : s(f.strength),
        pull: s(f.pull),
        scale: f.scale / k
      })),
      modulate: scaleModulate(c.modulate, (path) => SPATIAL.has(path), k)
    };
  };
  var mirrorConfig = (c) => ({
    ...c,
    direction: -c.direction,
    rotation: [-c.rotation[1], -c.rotation[0]],
    spin: [-c.spin[1], -c.spin[0]],
    shape: { ...c.shape, arcStart: -(c.shape.arcStart + c.shape.arc), points: c.shape.points.map(([x, y]) => [-x, y]) },
    forces: c.forces.map((f) => ({ ...f, x: -f.x }))
  });
  var tuneConfig = (c, { amount, size, opacity, color: color2 }) => {
    let out = c;
    if (amount !== 1) {
      out = {
        ...out,
        rate: out.rate * amount,
        burst: Math.round(out.burst * amount),
        bursts: out.bursts.map((b) => ({ ...b, count: Math.round(b.count * amount) })),
        // 按距离发：数量翻倍就是间距减半；数量 0 = 不发（0 是「关」）
        spawnDistance: amount > 0 ? out.spawnDistance / amount : 0,
        modulate: scaleModulate(out.modulate, (path) => path === "rate", amount)
      };
    }
    out = scaleConfig(out, size);
    if (opacity !== 1) {
      out = { ...out, curves: { ...out.curves, alpha: out.curves.alpha.map(([t, v]) => [t, v * opacity]) } };
    }
    if (color2) {
      out = { ...out, curves: { ...out.curves, color: recolor(out.curves.color, color2) } };
    }
    return out;
  };
  var NO_REGION = Object.freeze({ targetId: "", targetName: "", isClone: false, spawn: false, render: false });
  var stageOfTarget = (runtime, target) => runtime.scenes?.stageOfTarget?.(target) || null;
  var inScene = (target, stage) => {
    const sid = stage ? stage.sceneId : null;
    if (sid === null || sid === void 0) {
      return true;
    }
    const tid = target.sceneId ?? target.sprite?.clones?.[0]?.sceneId;
    if (tid === null || tid === void 0 || tid === sid) {
      return true;
    }
    if (tid !== "*") {
      return false;
    }
    const set2 = target.sceneSet ?? target.sprite?.clones?.[0]?.sceneSet;
    return !set2 || set2 === "*" || typeof set2.has !== "function" || set2.has(sid);
  };
  var sceneLeft = (runtime, target) => {
    const scene = runtime.scenes?.sceneOf?.(target);
    return Boolean(scene) && scene.state !== "live";
  };
  var buildGroup = (controller, asset, d, rootId, previous, {
    name,
    order,
    cameraMode = "auto",
    region = null,
    mirror = false,
    enabled = true,
    stage = null,
    pose: pose2 = null,
    silent = false
  }) => {
    const configs = instantiateAsset(asset, rootId, [], "~", { params: paramsFor(d, asset) });
    const root = rootOf(asset);
    for (const old of previous || []) {
      if (!configs.some((c) => c.id === old.id) && controller.emitters.has(old.id)) {
        controller.remove(old.id);
      }
    }
    const tune = { amount: amountOf(d, asset), size: sizeOf(d), opacity: opacityOf(d), color: colorOf(d) };
    const rad = pose2 ? pose2.angle * Math.PI / 180 : 0, cs = Math.cos(rad), sn = Math.sin(rad);
    const list = [];
    const created = [];
    for (const [i, layer] of asset.emitters.entries()) {
      const isRoot = layer === root;
      let value = tuneConfig(configs[i], tune);
      if (mirror) {
        value = mirrorConfig(value);
      }
      if (value.script?.moduleId && asset.modules?.[value.script.moduleId]) {
        value = { ...value, script: { ...value.script, moduleId: `asset:${asset.id}:${value.script.moduleId}` } };
      }
      let dx = isRoot ? 0 : (layer.x - root.x) * tune.size;
      const dy = isRoot ? 0 : (layer.y - root.y) * tune.size;
      let angle = isRoot ? 0 : layer.angle - root.angle;
      if (mirror) {
        dx = -dx;
        angle = -angle;
      }
      const at2 = pose2 ? { x: pose2.x + dx * cs + dy * sn, y: pose2.y - dx * sn + dy * cs, angle: pose2.angle + angle } : null;
      const existed = controller.emitters.has(configs[i].id);
      try {
        controller.upsert({ ...value, ...at2, name, enabled, binding: null, order, cameraMode, region: region || NO_REGION });
      } catch (error) {
        for (const id of created) {
          if (controller.emitters.has(id)) {
            controller.remove(id);
          }
        }
        throw error;
      }
      if (!existed) {
        created.push(configs[i].id);
      }
      const made = controller.emitters.get(configs[i].id);
      if (made) {
        made.sceneStage = stage;
        made.silent = silent;
      }
      const item = { id: configs[i].id, dx, dy, angle };
      if (isRoot) {
        list.unshift(item);
      } else {
        list.push(item);
      }
    }
    return list;
  };
  var poseGroup = (controller, list, x, y, angle) => {
    const rad = angle * Math.PI / 180, cs = Math.cos(rad), sn = Math.sin(rad);
    for (const it of list) {
      controller.setPosition(it.id, x + it.dx * cs + it.dy * sn, y - it.dx * sn + it.dy * cs, angle + it.angle);
    }
  };
  var commandGroup = (controller, list, action, count) => {
    let ok = false;
    for (const it of list || []) {
      ok = controller.command(it.id, action, count) || ok;
    }
    return ok;
  };
  var playOnce = (controller, asset, list) => {
    if (!list || !list.length) {
      return;
    }
    if (assetIsFinite(asset)) {
      commandGroup(controller, list, "start");
      return;
    }
    const root = controller.emitters.get(list[0].id);
    controller.command(list[0].id, "burst", root?.config.burst || 0);
  };
  var wantsEmitting = (d) => {
    if (d.run === "stop") {
      return false;
    }
    if (d.when === "manual") {
      return d.run === "start";
    }
    return d.when === "always" || d.when === void 0;
  };
  var signature = (asset, d, extra) => JSON.stringify([
    asset.id,
    asset.rev,
    asset.builtin ? 1 : 0,
    d.amount,
    d.size,
    d.color,
    d.opacity,
    d.legacyRate,
    d.name,
    d.order,
    d.when,
    d.inside,
    d.params ?? null,
    d.named ?? null,
    extra
  ]);
  var paramsFor = (d, asset) => {
    if (!d.named) {
      return d.params;
    }
    const out = { ...d.params || {} };
    for (const p of asset.params || []) {
      if (Object.hasOwn(d.named, p.name)) {
        out[p.id] = d.named[p.name];
      }
    }
    return out;
  };
  var itemsIn = (store) => {
    const out = [];
    for (const holder of [...Object.values(store?.objects || {}), ...Object.values(store?.costumes || {})]) {
      for (const it of holder?.items?.[EMITTER_NS] || []) {
        out.push(it);
      }
    }
    return out;
  };
  var effectIdOf = (it) => normalizeEmitterItem(it)?.effect ?? EMITTER_DEFAULTS.effect;
  var rigItemsUsing = (target, effectId) => itemsIn(target?.extensionStorage?.[STORE_KEY]).filter((it) => effectIdOf(it) === effectId).length;
  var sceneItemsUsing = (stage, effectId) => {
    const list = stage?.extensionStorage?.[STORE_KEY]?.scene?.[SCENE_NS]?.emitters;
    return (Array.isArray(list) ? list : []).filter((it) => (normalizeEmitterItem(it)?.effect ?? SCENE_EMITTER_DEFAULTS.effect) === effectId).length;
  };
  var rigAssetCounts = (targets) => {
    const counts = /* @__PURE__ */ new Map();
    const seen = /* @__PURE__ */ new Set();
    for (const t of targets || []) {
      if (t.isOriginal === false || seen.has(t.sprite)) {
        continue;
      }
      seen.add(t.sprite);
      const mine = new Set(itemsIn(t.extensionStorage?.[STORE_KEY]).map(effectIdOf));
      for (const id of mine) {
        counts.set(id, (counts.get(id) || 0) + 1);
      }
    }
    return counts;
  };
  var migrateStoredEmitters = (runtime, controller) => {
    let n = 0;
    const fix = (list) => {
      if (!Array.isArray(list)) {
        return list;
      }
      let touched = false;
      const out = list.map((it) => {
        const d = normalizeEmitterItem(it);
        if (d === it) {
          return it;
        }
        touched = true;
        n++;
        const clean = cleanEmitterItem(it);
        if (d.legacyRate !== void 0 && blank2(clean.amount)) {
          const asset = effectOf(controller, clean.effect);
          const base = asset ? rootOf(asset)?.rate : 0;
          if (base > 0) {
            clean.amount = Math.round(clampTo(d.legacyRate / base, 0, 10) * 100);
          }
        }
        return clean;
      });
      return touched ? out : list;
    };
    const seen = /* @__PURE__ */ new Set();
    for (const t of runtime.targets || []) {
      const holder = t.isOriginal === false ? null : t;
      if (!holder || seen.has(holder.sprite || holder)) {
        continue;
      }
      seen.add(holder.sprite || holder);
      const store = holder.extensionStorage?.[STORE_KEY];
      if (!store) {
        continue;
      }
      const before = n;
      for (const group of [store.objects, store.costumes]) {
        for (const key of Object.keys(group || {})) {
          const items = group[key]?.items;
          if (items && Array.isArray(items[EMITTER_NS])) {
            const fixed = fix(items[EMITTER_NS]);
            if (fixed !== items[EMITTER_NS]) {
              group[key] = { ...group[key], items: { ...items, [EMITTER_NS]: fixed } };
            }
          }
        }
      }
      const scene = store.scene?.[SCENE_NS];
      if (scene && Array.isArray(scene.emitters)) {
        const fixed = fix(scene.emitters);
        if (fixed !== scene.emitters) {
          store.scene = { ...store.scene, [SCENE_NS]: { ...scene, v: EFFECT_VERSION, emitters: fixed } };
        }
      }
      if (n !== before) {
        globalThis.__gandi3EngineNotify?.(holder.id);
      }
    }
    return n;
  };
  var MOVING_HOLD = 120;
  var emitterAngle = (target, rotate) => {
    if (!rotate) {
      return 0;
    }
    const style = target.rotationStyle;
    return style === "all around" || style === void 0 || style === null ? target.direction - 90 : 0;
  };
  var isScreenFixed = (runtime, target) => Boolean(runtime.renderer?._allDrawables?.[target?.drawableID]?.customizedProjection);
  var facesLeft = (target) => target.rotationStyle === "left-right" && (target.direction ?? 90) < 0;
  function createEmitterRig(runtime, controller, scene) {
    const built = /* @__PURE__ */ new Map();
    const motion = /* @__PURE__ */ new Map();
    controller.rigItemsUsing = rigItemsUsing;
    controller.sceneItemsUsing = sceneItemsUsing;
    controller.rigAssetCounts = () => rigAssetCounts(runtime.targets);
    const dropGroup = (list) => {
      for (const it of list || []) {
        if (controller.emitters.has(it.id)) {
          controller.remove(it.id);
        }
      }
    };
    const sync = createRigSync(runtime, {
      ns: EMITTER_NS,
      defaults: EMITTER_DEFAULTS,
      many: true,
      manual: true,
      apply(target, raw, at2, { fresh, itemId: itemId2 }) {
        const d = normalizeEmitterItem(raw);
        const id = emitterId(target, itemId2);
        const key = `${target.id}:${itemId2}`;
        const asset = effectOf(controller, d.effect);
        let entry = built.get(key);
        const mirror = d.rotate !== false && facesLeft(target);
        const base = mirror ? 0 : emitterAngle(target, d.rotate !== false);
        const angle = asset ? base + (mirror ? -1 : 1) * turnOf(d, asset, true) : base;
        const fixed = isScreenFixed(runtime, target);
        if (!asset || d.when === "disappear") {
          if (entry?.ids) {
            dropGroup(entry.ids);
          }
          if (!entry || entry.ids) {
            entry = { sig: "", ids: null };
            built.set(key, entry);
            motion.delete(key);
          }
          entry.d = d;
          entry.asset = asset;
          entry.x = at2.x;
          entry.y = at2.y;
          entry.angle = angle;
          entry.mirror = mirror;
          entry.fixed = fixed;
          return;
        }
        const emitting = wantsEmitting(d);
        const sig = signature(asset, d, [mirror, fixed]);
        const exists = controller.emitters.has(id);
        let list = entry?.ids;
        if (fresh || !exists || !list || entry.sig !== sig) {
          const order = { mode: d.order === "back" ? "before" : "after", targetId: target.id, targetName: target.sprite?.name || "" };
          const region = d.inside ? {
            targetId: target.id,
            targetName: target.sprite?.name || "",
            isClone: target.isOriginal === false,
            spawn: true,
            render: true
          } : null;
          list = buildGroup(controller, asset, d, id, entry?.ids, {
            name: `${target.sprite?.name || ""} \u7684${d.name || asset.name || "\u7C92\u5B50"}`,
            order,
            region,
            mirror,
            cameraMode: fixed ? "unfollow" : "auto",
            stage: stageOfTarget(runtime, target),
            pose: { x: at2.x, y: at2.y, angle },
            // 刚建出来时发不发；之后的开关走下面的命令（配置里的 enabled 决定绿旗重来时发不发）
            enabled: emitting
          });
          entry = { sig, ids: list, emitting: exists ? entry?.emitting : emitting };
          built.set(key, entry);
          if (!exists) {
            motion.delete(key);
          }
          if ((fresh || !exists) && d.when === "appear" && d.run !== "stop") {
            poseGroup(controller, list, at2.x, at2.y, angle);
            playOnce(controller, asset, list);
          }
        }
        entry.d = d;
        entry.asset = asset;
        entry.x = at2.x;
        entry.y = at2.y;
        entry.angle = angle;
        entry.mirror = mirror;
        entry.fixed = fixed;
        if (d.when !== "moving" && d.when !== "appear" && entry.emitting !== emitting) {
          entry.emitting = emitting;
          commandGroup(controller, list, emitting ? "start" : "stop");
        }
        poseGroup(controller, list, at2.x, at2.y, angle);
        if (d.when === "moving") {
          const now = performance.now();
          let m = motion.get(key);
          if (!m) {
            m = { x: target.x, y: target.y, moving: false, still: -Infinity };
            motion.set(key, m);
            commandGroup(controller, list, "stop");
          }
          if (d.run === "stop") {
            if (m.moving) {
              m.moving = false;
              commandGroup(controller, list, "stop");
            }
            m.x = target.x;
            m.y = target.y;
          } else if (target.x !== m.x || target.y !== m.y) {
            m.x = target.x;
            m.y = target.y;
            m.still = now;
            if (!m.moving) {
              m.moving = true;
              commandGroup(controller, list, "start");
            }
          } else if (m.moving && now - m.still > MOVING_HOLD) {
            m.moving = false;
            commandGroup(controller, list, "stop");
          }
        }
      },
      remove(target, { itemId: itemId2 }) {
        const key = `${target.id}:${itemId2}`;
        const entry = built.get(key);
        built.delete(key);
        motion.delete(key);
        const left = sceneLeft(runtime, target);
        for (const it of entry?.ids || [{ id: emitterId(target, itemId2) }]) {
          if (controller.emitters.has(it.id)) {
            if (left) {
              controller.remove(it.id);
            } else {
              controller.retire(it.id);
            }
          }
        }
        if (left) {
          return;
        }
        const d = entry?.d;
        if (d && d.when === "disappear" && entry.asset && d.run !== "stop" && scene && !controller.stopped && !controller.paused) {
          scene.place({
            effect: entry.asset.id,
            x: entry.x,
            y: entry.y,
            turn: entry.angle,
            mirror: entry.mirror,
            fixed: entry.fixed,
            once: true,
            amount: d.amount,
            size: d.size,
            color: d.color,
            opacity: d.opacity,
            legacyRate: d.legacyRate,
            params: d.params,
            named: d.named,
            order: "front",
            stage: stageOfTarget(runtime, target) || void 0
          });
        }
      }
    });
    return {
      ...sync,
      /**
       * 发射器被整批关掉 / 重开之后（停止、绿旗）叫一次：按它们现在真的在不在发重新记。
       * 下一帧同步时，「什么时候发」是「一直」的那些和记的对不上，就会被开回来 —— 停止之后它们接着发。
       */
      resync() {
        for (const entry of built.values()) {
          const root = entry.ids?.[0];
          if (root) {
            entry.emitting = Boolean(controller.emitters.get(root.id)?.emitting);
          }
        }
      },
      /** 这一只身上这一条现在建出来的那组运行时发射器（没建就是空的）。 */
      group(target, itemId2) {
        return built.get(`${target.id}:${itemId2}`)?.ids || [];
      },
      /** 这一只身上这一条用的效果（引擎里的资源）。 */
      assetFor(target, itemId2) {
        return built.get(`${target.id}:${itemId2}`)?.asset || effectOf(controller, normalizeEmitterItem(sync.dataFor(target, itemId2)).effect);
      }
    };
  }
  var SCENE_NS = "particles";
  var SCENE_EMITTER_DEFAULTS = {
    v: EFFECT_VERSION,
    id: "",
    on: true,
    name: "",
    x: 0,
    // 舞台坐标，y 向上
    y: 0,
    effect: "rain",
    when: "always",
    // always | manual
    order: "front"
    // front 所有角色前 | back 所有角色后 | screen 贴在屏幕上（最前、不随镜头）
    // 五项（amount size color direction opacity）没设就不写键；direction 是舞台方向（0 上、90 右）
  };
  var SCENE_DEFAULTS = { v: EFFECT_VERSION, emitters: [], max: LIMITS.particles, adaptive: false };
  var RUNTIME_EMITTERS = 256;
  function createSceneEmitters(runtime, controller) {
    const built = /* @__PURE__ */ new Map();
    const scenes = /* @__PURE__ */ new Map();
    const usedKeys = /* @__PURE__ */ new Map();
    const overrides = /* @__PURE__ */ new Map();
    let runtimeItems = [];
    let serial = 0;
    let stepNo = 0;
    const readScene = createSceneReader(SCENE_NS, SCENE_DEFAULTS);
    const foreground = () => runtime.getForegroundStage?.() || runtime.getTargetForStage?.() || null;
    const currentStage = () => runtime.getTargetForStage?.() || null;
    const liveStages = () => {
      const out = [];
      const manager = runtime.scenes;
      if (manager && typeof manager.liveScenes === "function") {
        for (const scene of manager.liveScenes()) {
          const stage = manager.stageOfScene(scene);
          if (stage) {
            out.push(stage);
          }
        }
      }
      if (!out.length) {
        const stage = runtime.getTargetForStage?.();
        if (stage) {
          out.push(stage);
        }
      }
      return out;
    };
    const dropGroup = (list, graceful = false) => {
      for (const it of list || []) {
        if (controller.emitters.has(it.id)) {
          if (graceful) {
            controller.retire(it.id);
          } else {
            controller.remove(it.id);
          }
        }
      }
    };
    const keyOf2 = (it) => it.rid ? `+${it.rid}` : it.key;
    const nameOf = (d) => String(d.name || effectOf(controller, d.effect)?.name || "");
    const merged = (it) => {
      const o = overrides.get(it.key);
      return o ? { ...it, ...o } : it;
    };
    const currentOf = (it) => it.rid ? it : scenes.get(it.stage)?.items.find((x) => x.key === it.key) || null;
    const angleOf = (d, asset) => d.turn !== void 0 && blank2(d.direction) ? Number(d.turn) || 0 : (d.mirror ? -1 : 1) * turnOf(d, asset);
    const stillGoing = (entry, d) => {
      for (const it of entry.ids || []) {
        const e = controller.emitters.get(it.id);
        if (!e) {
          continue;
        }
        if (e.pool.count || e.trailPoints.length || e.prewarming) {
          return true;
        }
        const c = e.config;
        if (d.once || c.eventOnly || !e.emitting) {
          continue;
        }
        if (c.duration > 0) {
          return true;
        }
        if (c.rate > 0 || c.spawnDistance > 0 || c.trail.mode === "particles" || c.trail.mode === "ribbon" || c.modulate.some((m) => m.path === "rate")) {
          return true;
        }
        if (c.bursts.some((b, k) => b.cycles === 0 || (e.burstState[k]?.done ?? 0) < b.cycles)) {
          return true;
        }
      }
      return false;
    };
    const syncOne = (key, d) => {
      const rootId = `scene:${key}`;
      const asset = effectOf(controller, d.effect);
      let entry = built.get(key);
      if (!asset) {
        if (entry?.ids) {
          dropGroup(entry.ids);
        }
        if (!entry || entry.ids) {
          entry = { sig: "", ids: null };
          built.set(key, entry);
        }
        entry.d = d;
        entry.asset = null;
        return null;
      }
      const burstOnly = Boolean(d.once) && !assetIsFinite(asset);
      const emitting = !burstOnly && wantsEmitting(d);
      const mirror = Boolean(d.mirror);
      const sig = signature(asset, d, [mirror, burstOnly, d.after || "", d.fixed ? 1 : 0]);
      const exists = controller.emitters.has(rootId);
      const angle = angleOf(d, asset);
      let list = entry?.ids;
      if (!list || !exists || entry.sig !== sig) {
        const screen = d.order === "screen";
        list = buildGroup(controller, asset, d, rootId, entry?.ids, {
          name: nameOf(d) || "\u7C92\u5B50",
          // after：画在某个角色前面（「在我这里播放」）；它没了就落到所有角色前
          order: d.after && !screen ? { mode: "after", targetId: d.after, targetName: "" } : { mode: screen ? "overlay" : d.order === "back" ? "back" : "front" },
          cameraMode: screen || d.fixed ? "unfollow" : "auto",
          mirror,
          enabled: emitting,
          stage: d.stage || null,
          pose: { x: Number(d.x) || 0, y: Number(d.y) || 0, angle },
          silent: Boolean(d.silent)
        });
        entry = { sig, ids: list, emitting: exists ? entry?.emitting : emitting };
        built.set(key, entry);
        if (!exists && burstOnly) {
          poseGroup(controller, list, Number(d.x) || 0, Number(d.y) || 0, angle);
          playOnce(controller, asset, list);
        }
      }
      entry.d = d;
      entry.asset = asset;
      if (!burstOnly && entry.emitting !== emitting) {
        entry.emitting = emitting;
        commandGroup(controller, list, emitting ? "start" : "stop");
      }
      poseGroup(controller, list, Number(d.x) || 0, Number(d.y) || 0, angle);
      return entry;
    };
    const load = (stage, data2, previous) => {
      const entry = previous || { keys: /* @__PURE__ */ new Map() };
      entry.data = data2;
      const seen = /* @__PURE__ */ new Set();
      entry.items = [];
      for (const raw of Array.isArray(data2.emitters) ? data2.emitters : []) {
        const it = { ...SCENE_EMITTER_DEFAULTS, ...normalizeEmitterItem(raw) };
        const itemId2 = String(it.id || "");
        if (!itemId2 || seen.has(itemId2)) {
          continue;
        }
        seen.add(itemId2);
        let key = entry.keys.get(itemId2);
        if (!key) {
          key = usedKeys.has(itemId2) && usedKeys.get(itemId2) !== stage ? `${stage.id}/${itemId2}` : itemId2;
          entry.keys.set(itemId2, key);
          usedKeys.set(key, stage);
        }
        it.key = key;
        it.stage = stage;
        entry.items.push(it);
      }
      for (const [itemId2, key] of [...entry.keys]) {
        if (!seen.has(itemId2)) {
          entry.keys.delete(itemId2);
          usedKeys.delete(key);
          overrides.delete(key);
        }
      }
      scenes.set(stage, entry);
      return entry;
    };
    const forget = (stage, entry) => {
      for (const key of entry.keys.values()) {
        dropGroup(built.get(key)?.ids);
        built.delete(key);
        usedKeys.delete(key);
        overrides.delete(key);
      }
      scenes.delete(stage);
    };
    const failed = /* @__PURE__ */ new Map();
    let warnedAt = -Infinity;
    const trySync = (key, d) => {
      try {
        return syncOne(key, d);
      } catch (error) {
        const now = performance.now();
        if (now - warnedAt > 1e3) {
          warnedAt = now;
          console.warn("[particles] \u53D1\u5C04\u5668\u6CA1\u5EFA\u6210", error);
        }
        return void 0;
      }
    };
    const step = () => {
      stepNo++;
      const keep = /* @__PURE__ */ new Set();
      const stages = liveStages();
      const live = new Set(stages);
      const front = foreground();
      for (const [stage, entry] of [...scenes]) {
        if (!live.has(stage)) {
          forget(stage, entry);
        }
      }
      for (const stage of stages) {
        const data2 = readScene(stage);
        let entry = scenes.get(stage);
        if (!entry || entry.data !== data2) {
          entry = load(stage, data2, entry);
        }
        if (stage === front && entry.settings !== data2) {
          entry.settings = data2;
          const max = Number(data2.max);
          controller.state.maximum = Number.isFinite(max) && max > 0 ? Math.round(clampTo(max, 1, LIMITS.particles)) : LIMITS.particles;
          controller.state.quality.mode = data2.adaptive ? "adaptive" : "fixed";
        } else if (stage !== front) {
          entry.settings = null;
        }
        for (const it of entry.items) {
          const d = merged(it);
          if (d.on === false || d.removed) {
            continue;
          }
          keep.add(it.key);
          if (failed.has(it.key)) {
            if (stepNo - failed.get(it.key) < 30) {
              continue;
            }
            failed.delete(it.key);
          }
          if (trySync(it.key, d) === void 0) {
            failed.set(it.key, stepNo);
          }
        }
      }
      const alive = [];
      for (const it of runtimeItems) {
        if (it.gone) {
          continue;
        }
        const key = keyOf2(it);
        if (it.stage && !live.has(it.stage)) {
          dropGroup(built.get(key)?.ids);
          built.delete(key);
          continue;
        }
        const entry = built.get(key);
        if (it.temp && entry?.ids && it.builtAt !== void 0 && stepNo > it.builtAt + 1 && !stillGoing(entry, it)) {
          continue;
        }
        const made = trySync(key, it);
        if (made === void 0) {
          it.gone = true;
          continue;
        }
        keep.add(key);
        alive.push(it);
        if (made && it.builtAt === void 0) {
          it.builtAt = stepNo;
        }
      }
      runtimeItems = alive;
      if (failed.size > 512) {
        failed.clear();
      }
      for (const [key, entry] of built) {
        if (!keep.has(key)) {
          dropGroup(entry.ids, true);
          built.delete(key);
        }
      }
    };
    const makeRoom = () => {
      const live = runtimeItems.filter((it) => !it.gone);
      if (live.length < RUNTIME_EMITTERS) {
        return;
      }
      const idle2 = live.find((it) => {
        const entry = built.get(keyOf2(it));
        return entry?.ids && !stillGoing(entry, it);
      });
      (idle2 || live.find((it) => it.temp) || live[0]).gone = true;
    };
    const clearRuntime = (stage) => {
      const keepItems = [];
      for (const it of runtimeItems) {
        if (stage && it.stage && it.stage !== stage) {
          keepItems.push(it);
          continue;
        }
        dropGroup(built.get(keyOf2(it))?.ids);
        built.delete(keyOf2(it));
      }
      runtimeItems = keepItems;
      if (!stage) {
        overrides.clear();
        return;
      }
      for (const key of scenes.get(stage)?.keys.values() || []) {
        overrides.delete(key);
      }
    };
    const onStop = () => clearRuntime();
    const onSwitched = (info) => {
      const scene = runtime.scenes?.get?.(info?.to);
      const stage = scene ? runtime.scenes.stageOfScene(scene) : null;
      if (stage) {
        clearRuntime(stage);
      }
    };
    runtime.on?.("PROJECT_STOP_ALL", onStop);
    runtime.on?.("PROJECT_START", onStop);
    runtime.on?.("SCENE_SWITCHED", onSwitched);
    const RESET_KEYS = [...TUNE_KEYS, "params", "named", "effect", "run", "legacyRate"];
    const handleOf = (it) => ({
      kind: it.rid ? "runtime" : "scene",
      key: keyOf2(it),
      get data() {
        const now = currentOf(it) || it;
        return it.rid ? now : merged(now);
      },
      get asset() {
        return effectOf(controller, this.data.effect);
      },
      get group() {
        return built.get(keyOf2(it))?.ids || [];
      },
      get alive() {
        if (it.rid) {
          return runtimeItems.includes(it) && !it.gone;
        }
        const now = currentOf(it);
        return Boolean(now) && now.on !== false && !merged(now).removed;
      },
      patch(p) {
        if (it.rid) {
          Object.assign(it, p);
        } else {
          overrides.set(it.key, { ...overrides.get(it.key) || {}, ...p });
        }
      },
      reset() {
        if (it.rid) {
          for (const key of RESET_KEYS) {
            if (key in it.initial) {
              it[key] = it.initial[key];
            } else {
              delete it[key];
            }
          }
          return;
        }
        const o = overrides.get(it.key);
        if (!o) {
          return;
        }
        const kept = {};
        for (const key of Object.keys(o)) {
          if (!RESET_KEYS.includes(key)) {
            kept[key] = o[key];
          }
        }
        if (Object.keys(kept).length) {
          overrides.set(it.key, kept);
        } else {
          overrides.delete(it.key);
        }
      },
      remove() {
        if (it.rid) {
          it.gone = true;
        } else {
          overrides.set(it.key, { ...overrides.get(it.key) || {}, removed: true });
        }
      },
      /** 同 remove：不再发，飞出去的放完（编辑器里的悬停预览停下来用）。 */
      stop() {
        this.remove();
      }
    });
    const itemsNamed = (name, stage) => {
      const all = name === void 0;
      const at2 = stage || currentStage() || foreground();
      const out = [];
      for (const it of scenes.get(at2)?.items || []) {
        const d = merged(it);
        if (d.on !== false && !d.removed && (all || nameOf(d) === name)) {
          out.push(it);
        }
      }
      for (const it of runtimeItems) {
        if (!it.gone && !it.temp && (!it.stage || !at2 || it.stage === at2) && (all || it.name === name)) {
          out.push(it);
        }
      }
      return out;
    };
    return {
      step,
      /**
       * 发射器被整批关掉 / 重开之后（停止、绿旗）叫一次：按它们现在真的在不在发重新记。
       * 下一帧同步时，「什么时候发」是「一直」的那些和记的对不上，就会被开回来 —— 停止之后它们接着发。
       */
      resync() {
        for (const entry of built.values()) {
          const root = entry.ids?.[0];
          if (root) {
            entry.emitting = Boolean(controller.emitters.get(root.id)?.emitting);
          }
        }
      },
      /** 前台场景这一节的数据（合并过默认值）。 */
      data: () => readScene(foreground()),
      /** 立刻重读一遍存档（一般不用调：每帧按引用看，变了自己重读）。 */
      refresh() {
        for (const entry of scenes.values()) {
          entry.data = null;
        }
        step();
      },
      /** 场景里叫这个名字的（摆的 + 放的）；不给名字就是全部（不含播放的）。场景不给就是现在说话的那个。 */
      find(name, stage) {
        return itemsNamed(name, stage).map(handleOf);
      },
      /** 积木下拉用：这个场景里发射器的名字（摆的 + 这次运行里放的）。场景不在场上也能问（读它的存档）。 */
      names(stage) {
        const at2 = stage || currentStage() || foreground();
        const out = /* @__PURE__ */ new Set();
        for (const raw of at2 ? readScene(at2).emitters || [] : []) {
          const it = normalizeEmitterItem(raw);
          const name = it && it.on !== false ? nameOf(it) : "";
          if (name) {
            out.add(name);
          }
        }
        for (const it of runtimeItems) {
          if (!it.gone && !it.temp && it.name && (!it.stage || !at2 || it.stage === at2)) {
            out.add(it.name);
          }
        }
        return [...out];
      },
      /**
       * 放一个。
       *   - 有名字：这个场景里积木已经放过一个叫这个名字的，就把它挪过来——效果一样只挪位置（改过的值、渐变、发没发都不动，
       *     放在「重复执行」里跟着鼠标走不会每帧重炸一次）；效果不一样才换，改过的值留着。没有才新放。
       *     只认积木放的：编辑器里摆的同名发射器不被它换。
       *   - 没名字：一次性的，放完自己没。
       * 属于哪个场景：options.stage，不给就是现在说话的那个（执行这块积木的线程所在的场景）。返回它的把手。
       */
      place(options) {
        const name = String(options.name || "");
        const stage = options.stage || currentStage() || null;
        const fields = { effect: String(options.effect ?? ""), x: Number(options.x) || 0, y: Number(options.y) || 0 };
        if (name) {
          const hit = runtimeItems.find((it2) => !it2.gone && !it2.temp && it2.name === name && it2.stage === stage);
          if (hit) {
            hit.x = fields.x;
            hit.y = fields.y;
            if (hit.effect !== fields.effect) {
              hit.effect = fields.effect;
              hit.initial.effect = fields.effect;
            }
            return handleOf(hit);
          }
        }
        makeRoom();
        const it = { ...SCENE_EMITTER_DEFAULTS, ...options, ...fields, name, stage, rid: ++serial, temp: !name, id: void 0 };
        it.initial = { ...it };
        runtimeItems.push(it);
        return handleOf(it);
      },
      /** 积木放的、播放的全删（「删除发射器 [全部放的]」）：不再发，飞出去的放完。给舞台就只删那个场景的。 */
      removeRuntime(stage) {
        for (const it of runtimeItems) {
          if (!stage || !it.stage || it.stage === stage) {
            it.gone = true;
          }
        }
      },
      /** 播放出来的（没名字的）立刻全拿掉，连飞着的粒子一起（「清空所有粒子」）。给舞台就只管那个场景的。 */
      clearPlays(stage) {
        const keepItems = [];
        for (const it of runtimeItems) {
          if (it.temp && (!stage || !it.stage || it.stage === stage)) {
            dropGroup(built.get(keyOf2(it))?.ids);
            built.delete(keyOf2(it));
          } else {
            keepItems.push(it);
          }
        }
        runtimeItems = keepItems;
      },
      /** 现在有几个积木放的 / 播放的（调试、验收用）。 */
      runtimeCount() {
        return runtimeItems.filter((it) => !it.gone).length;
      },
      dispose() {
        runtime.off?.("PROJECT_STOP_ALL", onStop);
        runtime.off?.("PROJECT_START", onStop);
        runtime.off?.("SCENE_SWITCHED", onSwitched);
        clearRuntime();
        for (const entry of built.values()) {
          dropGroup(entry.ids);
        }
        built.clear();
        scenes.clear();
        usedKeys.clear();
      }
    };
  }

  // particles/src/blocks.js
  var MINE = "_mine_";
  var LAST = "_last_";
  var ANY = "_any_";
  var ALL = "_all_";
  var MYSELF = "_myself_";
  var MOUSE = "_mouse_";
  var LAST_KEY = Symbol.for("gandi.particles.last");
  var NUMERIC = ["amount", "size", "direction", "opacity"];
  var RANGES = { amount: [0, 1e3], size: [1, 1e3], opacity: [0, 100], direction: [-1e6, 1e6] };
  var PROP_ALIASES = { \u6570\u91CF: "amount", \u5927\u5C0F: "size", \u65B9\u5411: "direction", \u4E0D\u900F\u660E\u5EA6: "opacity", \u989C\u8272: "color", \u7C92\u5B50\u6570: "count" };
  var num2 = (v) => ({ type: "number", defaultValue: v });
  var str = (v) => ({ type: "string", defaultValue: v });
  var menu = (name, value) => ({ type: "string", menu: name, ...value === void 0 ? {} : { defaultValue: value } });
  var finite3 = (v) => {
    const n = Number(v);
    return v === "" || v === null || v === void 0 || typeof v === "boolean" || !Number.isFinite(n) ? null : n;
  };
  var clampTo2 = (v, [a, b]) => Math.max(a, Math.min(b, v));
  var toHex = (v) => parseColor(v) || "";
  var truthy = (v) => v === true || v === 1 || ["true", "1", "on", "\u5F00", "\u662F"].includes(String(v).trim().toLowerCase());
  function particleBlocks(ext) {
    const T = ext.text;
    const cmd = (opcode, text, args = {}, extra = {}) => ({ opcode, blockType: "command", text: T(text), arguments: args, ...extra });
    const rep = (opcode, text, args = {}, extra = {}) => ({ opcode, blockType: "reporter", text: T(text), arguments: args, disableMonitor: true, ...extra });
    const boo = (opcode, text, args = {}, extra = {}) => ({ opcode, blockType: "Boolean", text: T(text), arguments: args, disableMonitor: true, ...extra });
    const hat = (opcode, text, args = {}, extra = {}) => ({
      opcode,
      blockType: "hat",
      text: T(text),
      arguments: args,
      isEdgeActivated: false,
      shouldRestartExistingThreads: false,
      ...extra
    });
    const fold = (title, closed) => `---${T(title)}|${closed ? "fold-closed" : "fold"}`;
    const items = (list) => list.map(([value, text]) => ({ value, text: T(text) }));
    const me = { filter: ["sprite"] };
    const info = {
      blocks: [
        ...hasEditor() ? [
          { blockType: "button", text: T("\u7C92\u5B50\u7F16\u8F91\u5668"), func: "openEditor" },
          { blockType: "button", text: T("\u5149\u4E0E\u7C92\u5B50"), func: "openRig" }
        ] : [],
        // 最常用的八块不进任何一节：一进分类先看到积木，不是一排标题
        cmd("play", "\u5728 [AT] \u64AD\u653E [EFFECT]", { AT: menu("places", MYSELF), EFFECT: menu("effects", "explosion") }),
        cmd("playAt", "\u5728 x [X] y [Y] \u64AD\u653E [EFFECT]", { X: num2(0), Y: num2(0), EFFECT: menu("effects", "explosion") }),
        cmd("playWait", "\u5728 [AT] \u64AD\u653E [EFFECT] \u5E76\u7B49\u5F85", { AT: menu("places", MYSELF), EFFECT: menu("effects", "explosion") }),
        cmd("controlEmitter", "\u8BA9 [NAME] [ACTION]", { NAME: menu("emitters", MINE), ACTION: menu("actions", "start") }),
        cmd("burstEmitter", "\u8BA9 [NAME] \u55B7\u51FA [COUNT] \u9897", { NAME: menu("emitters", MINE), COUNT: num2(30) }),
        cmd("setEmitter", "\u628A [NAME] \u7684 [PROP] \u8BBE\u4E3A [VALUE]", { NAME: menu("emitters", MINE), PROP: menu("props", "amount"), VALUE: num2(100) }),
        cmd("setEmitterColor", "\u628A [NAME] \u7684 [PROP] \u8BBE\u4E3A [COLOR]", {
          NAME: menu("emitters", MINE),
          PROP: menu("colorProps", "color"),
          COLOR: { type: "color", defaultValue: "#ff4d4d" }
        }),
        boo("isTouching", "\u78B0\u5230 [EFFECT] \u7684\u7C92\u5B50\uFF1F", { EFFECT: menu("touchEffects", ANY) }, me),
        fold("\u8C03\u6574"),
        cmd("changeEmitter", "\u628A [NAME] \u7684 [PROP] \u589E\u52A0 [VALUE]", { NAME: menu("emitters", MINE), PROP: menu("props", "amount"), VALUE: num2(10) }),
        cmd("fadeEmitter", "\u5728 [SECONDS] \u79D2\u5185\u628A [NAME] \u7684 [PROP] \u53D8\u4E3A [VALUE]", {
          SECONDS: num2(1),
          NAME: menu("emitters", MINE),
          PROP: menu("props", "amount"),
          VALUE: num2(0)
        }),
        rep("emitterValue", "[NAME] \u7684 [PROP]", { NAME: menu("emitters", MINE), PROP: menu("values", "amount") }),
        cmd("setEmitterEffect", "\u628A [NAME] \u6362\u6210 [EFFECT]", { NAME: menu("emitters", MINE), EFFECT: menu("effects", "fire") }),
        cmd("resetEmitter", "\u628A [NAME] \u6062\u590D\u539F\u6837", { NAME: menu("emitters", MINE) }),
        fold("\u78B0\u5230\u4E0E\u901A\u77E5"),
        cmd("removeTouching", "\u6E05\u6389\u78B0\u5230\u6211\u7684 [EFFECT] \u7C92\u5B50", { EFFECT: menu("touchEffects", ANY) }, me),
        hat("whenNotify", "\u5F53\u7C92\u5B50\u901A\u77E5 [EVENT]", { EVENT: menu("notifies") }),
        rep("notifyValue", "\u8FD9\u9897\u7C92\u5B50\u7684 [PROP]", { PROP: menu("particleValues", "x") }),
        fold("\u573A\u666F\u91CC\u7684\u53D1\u5C04\u5668", true),
        cmd("placeEmitter", "\u5728 x [X] y [Y] \u653E\u4E00\u4E2A [EFFECT] \u53EB [NAME]", { X: num2(0), Y: num2(0), EFFECT: menu("effects", "fire"), NAME: str(T("\u706B1")) }),
        cmd("moveEmitter", "\u628A\u53D1\u5C04\u5668 [NAME] \u79FB\u5230 x [X] y [Y]", { NAME: menu("sceneEmitters"), X: num2(0), Y: num2(0) }),
        cmd("removeEmitter", "\u5220\u9664\u53D1\u5C04\u5668 [NAME]", { NAME: menu("removable") }),
        fold("\u6240\u6709\u7C92\u5B50", true),
        cmd("clearAll", "\u6E05\u7A7A\u6240\u6709\u7C92\u5B50"),
        cmd("setTimeScale", "\u628A\u7C92\u5B50\u7684\u65F6\u95F4\u500D\u7387\u8BBE\u4E3A [VALUE]", { VALUE: num2(1) })
      ],
      menus: {
        // 作品里起的名字、位置能塞积木；纯枚举定死
        places: { acceptReporters: true, items: "placeMenu" },
        effects: { acceptReporters: true, items: "effectMenu" },
        touchEffects: { acceptReporters: true, items: "touchEffectMenu" },
        emitters: { acceptReporters: true, items: "emitterMenu" },
        sceneEmitters: { acceptReporters: true, items: "sceneEmitterMenu" },
        removable: { acceptReporters: true, items: "removableMenu" },
        actions: { items: items([["start", "\u5F00\u59CB"], ["stop", "\u505C\u6B62"], ["clear", "\u6E05\u7A7A"]]) },
        props: { items: "propMenu" },
        colorProps: { items: "colorPropMenu" },
        values: { items: "valueMenu" },
        notifies: { items: "notifyMenu" },
        particleValues: { items: items([["x", "x"], ["y", "y"], ["direction", "\u65B9\u5411"], ["speed", "\u901F\u5EA6"], ["effect", "\u6548\u679C"], ["other", "\u78B0\u5230\u7684\u89D2\u8272"]]) }
      }
    };
    redrawAfterCommands(ext, info.blocks);
    return info;
  }
  var particleMethods = {
    openRig() {
      globalThis.__gandi3OpenBeside?.("rig", "blocks");
    },
    // 宿主（gandi-gui 的粒子编辑器）挂的入口
    openEditor() {
      globalThis.__gandi3Particles?.open?.();
    },
    /* ---- 找效果、找发射器 ---- */
    /** 下拉给的是效果 id；手打 / 变量给的可能是名字。找不到给空串。 */
    effectId(value) {
      const text = String(value ?? "");
      if (!text || text === ANY) {
        return "";
      }
      return this.controller.effectIdOf(text);
    },
    /** 一条发射器叫什么：自己的名字，没起就是效果的名字。 */
    emitterName(d) {
      return String(d.name || effectOf(this.controller, d.effect)?.name || "");
    },
    /** 这个角色身上的发射器（开着的），规范成 v2 的键。 */
    myItems(target) {
      if (!target || target.isStage) {
        return [];
      }
      return this.emitterRig.items(target).map(normalizeEmitterItem).filter((it) => it.on !== false);
    },
    /** 角色身上的一条 → 把手（和场景里的把手同一组方法）。 */
    rigHandle(target, itemId2) {
      const ext = this;
      return {
        kind: "rig",
        key: `${target.id}:${itemId2}`,
        get data() {
          return normalizeEmitterItem(ext.emitterRig.dataFor(target, itemId2));
        },
        get asset() {
          return effectOf(ext.controller, this.data.effect);
        },
        get group() {
          return ext.emitterRig.group(target, itemId2);
        },
        get alive() {
          return (ext.runtime.targets || []).includes(target);
        },
        patch(p) {
          ext.emitterRig.override(target, p, itemId2);
        },
        reset() {
          ext.emitterRig.clearOverride(target, itemId2);
        },
        remove() {
        }
      };
    },
    /**
     * 名字 → 把手们。`_mine_`：我身上全部（舞台 = 这个场景里全部）；`_last_`：这段脚本刚播放的；
     * 其余按名字找：先我身上的，再场景里的。同名的都算。
     */
    emittersNamed(name, util) {
      const key = String(name ?? MINE);
      const target = util?.target;
      if (key === LAST) {
        const handle = util?.thread?.[LAST_KEY];
        return handle && handle.alive ? [handle] : [];
      }
      const mine = this.myItems(target);
      if (key === MINE || key === "") {
        return target && !target.isStage ? mine.map((it) => this.rigHandle(target, it.id)) : this.sceneEmitters.find();
      }
      const named = mine.filter((it) => this.emitterName(it) === key);
      if (named.length) {
        return named.map((it) => this.rigHandle(target, it.id));
      }
      return this.sceneEmitters.find(key);
    },
    /** 这一组还没建出来（这一帧刚放的）：等同步完再做。 */
    whenBuilt(handle, fn) {
      if (handle.group.length) {
        fn(handle.group);
      } else {
        this.pending.push(() => {
          if (handle.group.length) {
            fn(handle.group);
          }
        });
      }
    },
    /* ---- 播放 ---- */
    /** 「在哪」→ 舞台坐标，和要不要跟着我的朝向。 */
    placeOf(at2, util) {
      const key = String(at2 ?? MYSELF);
      const target = util?.target;
      if (key === MOUSE) {
        return pointerInWorld(this.runtime) ?? { x: 0, y: 0 };
      }
      if (!target || target.isStage) {
        return { x: 0, y: 0 };
      }
      let x = target.x, y = target.y;
      if (key !== MYSELF && key !== "") {
        const anchor = anchorsOf(target).find((a) => a.name === key || a.id === key);
        if (anchor) {
          const p = anchorOnStage(target, anchor.id);
          x = p.x;
          y = p.y;
        }
      }
      const mirror = facesLeft(target);
      return { x, y, turn: mirror ? 0 : emitterAngle(target, true), mirror, after: target.id, fixed: isScreenFixed(this.runtime, target) };
    },
    playEffect(effect, place, util, name = "") {
      const id = this.effectId(effect);
      if (!id) {
        return null;
      }
      this.controller.wake();
      const handle = this.sceneEmitters.place({ ...place, effect: id, name });
      if (util?.thread) {
        util.thread[LAST_KEY] = handle;
      }
      return handle;
    },
    play(a, util) {
      this.playEffect(a.EFFECT, this.placeOf(a.AT, util), util);
    },
    playAt(a, util) {
      this.playEffect(a.EFFECT, { x: Number(a.X) || 0, y: Number(a.Y) || 0 }, util);
    },
    playWait(a, util) {
      const handle = this.playEffect(a.EFFECT, this.placeOf(a.AT, util), util);
      if (!handle || !this.controller.isFinite(handle.asset)) {
        return void 0;
      }
      return new Promise((resolve) => this.waiting.push({ handle, resolve }));
    },
    /* ---- 开始 / 停止 / 喷 ---- */
    controlEmitter(a, util) {
      const action = String(a.ACTION);
      if (!["start", "stop", "clear"].includes(action)) {
        return;
      }
      for (const handle of this.emittersNamed(a.NAME, util)) {
        if (action === "start") {
          this.controller.wake();
          const d = handle.data;
          const was = wantsEmitting(d) || d.when === "appear";
          handle.patch({ run: "start" });
          if (was) {
            for (const it of handle.group) {
              this.controller.command(it.id, "start");
            }
          }
        } else if (action === "stop") {
          handle.patch({ run: "stop" });
          for (const it of handle.group) {
            this.controller.command(it.id, "stop");
          }
        } else {
          for (const it of handle.group) {
            this.controller.command(it.id, "clear");
          }
        }
      }
    },
    burstEmitter(a, util) {
      const count = Math.max(0, Math.round(Number(a.COUNT) || 0));
      if (!count) {
        return;
      }
      for (const handle of this.emittersNamed(a.NAME, util)) {
        this.controller.wake();
        this.whenBuilt(handle, (group) => this.controller.command(group[0].id, "burst", count));
      }
    },
    /* ---- 五项和参数 ---- */
    propKey(value) {
      const text = String(value ?? "");
      return PROP_ALIASES[text] || text;
    },
    /** 下拉给的是参数的名字（同名 = 同一个旋钮）；手打的 id 也认。 */
    paramOf(asset, key) {
      return (asset?.params || []).find((p) => p.name === key) || (asset?.params || []).find((p) => p.id === key) || null;
    },
    /**
     * 这一条现在的某一项：五项、粒子数，或者效果的一个参数。
     * 方向读的是设的那个数：身上的是相对我面朝的方向，场景里的是舞台方向；没设过就是效果里画的方向换算过来。
     */
    valueOf(handle, key) {
      const d = handle.data, asset = handle.asset;
      if (!asset) {
        return key === "count" ? 0 : "";
      }
      switch (key) {
        case "amount":
          return Math.round(amountOf(d, asset) * 1e4) / 100;
        case "size":
          return Math.round(sizeOf(d) * 1e4) / 100;
        case "opacity":
          return Math.round(opacityOf(d) * 1e4) / 100;
        case "direction": {
          const set2 = finite3(d.direction);
          return set2 === null ? (rootOf(asset)?.direction || 0) - (handle.kind === "rig" ? 90 : 0) : set2;
        }
        case "color":
          return colorOf(d);
        case "count": {
          let n = 0;
          for (const it of handle.group) {
            n += this.controller.emitters.get(it.id)?.pool.count || 0;
          }
          return n;
        }
        default: {
          const param = this.paramOf(asset, key);
          if (!param) {
            return "";
          }
          const values = paramsFor(d, asset);
          const value = values && Object.hasOwn(values, param.id) ? values[param.id] : param.default;
          return param.type === "bool" ? truthy(value) : value;
        }
      }
    },
    /** 这一条这一项正在走的渐变作废（新的设值、新的渐变顶掉它），等着它的脚本放行。 */
    cancelFade(handle, key) {
      if (!this.fades.length) {
        return;
      }
      const keep = [];
      for (const f of this.fades) {
        if (f.handle.key === handle.key && (key === void 0 || f.key === key)) {
          f.done();
        } else {
          keep.push(f);
        }
      }
      this.fades = keep;
    },
    /** 设一项。认不出的属性、给的不是数：这一块不做事。 */
    setValue(handle, key, value) {
      this.cancelFade(handle, key);
      this.writeValue(handle, key, value);
    },
    writeValue(handle, key, value) {
      if (NUMERIC.includes(key)) {
        const n = finite3(value);
        if (n !== null) {
          handle.patch({ [key]: clampTo2(n, RANGES[key]) });
        }
        return;
      }
      if (key === "color") {
        const hex2 = toHex(value);
        if (hex2) {
          handle.patch({ color: hex2 });
        }
        return;
      }
      if (key === "count") {
        return;
      }
      const param = this.paramOf(handle.asset, key);
      let v;
      if (param?.type === "color") {
        v = toHex(value);
        if (!v) {
          return;
        }
      } else if (param?.type === "bool") {
        v = truthy(value);
      } else if (param) {
        v = finite3(value);
        if (v === null) {
          return;
        }
      } else {
        return;
      }
      handle.patch({ named: { ...handle.data.named || {}, [param.name]: v } });
    },
    setEmitter(a, util) {
      const key = this.propKey(a.PROP);
      if (key === "color" || key === "count") {
        return;
      }
      for (const handle of this.emittersNamed(a.NAME, util)) {
        this.setValue(handle, key, a.VALUE);
      }
    },
    setEmitterColor(a, util) {
      const key = this.propKey(a.PROP);
      for (const handle of this.emittersNamed(a.NAME, util)) {
        if (key === "color" || this.paramOf(handle.asset, key)?.type === "color") {
          this.setValue(handle, key, a.COLOR);
        }
      }
    },
    changeEmitter(a, util) {
      const key = this.propKey(a.PROP), delta = finite3(a.VALUE);
      if (delta === null || key === "color" || key === "count") {
        return;
      }
      for (const handle of this.emittersNamed(a.NAME, util)) {
        const now = finite3(this.valueOf(handle, key));
        if (now !== null) {
          this.setValue(handle, key, now + delta);
        }
      }
    },
    /**
     * 渐变：匀速变过去，**等到做完**（和原版「在 … 秒内滑行到」一样）。
     * 停止、发射器没了、被同一项的新设值 / 新渐变顶掉时立刻放行。
     */
    fadeEmitter(a, util) {
      const key = this.propKey(a.PROP), to = finite3(a.VALUE), seconds = Number(a.SECONDS) || 0;
      if (to === null || key === "color" || key === "count") {
        return void 0;
      }
      const stage = this.runtime.getTargetForStage?.() || null;
      let left = 0;
      let release = null;
      const done = () => {
        if (--left <= 0 && release) {
          release();
        }
      };
      for (const handle of this.emittersNamed(a.NAME, util)) {
        const from = finite3(this.valueOf(handle, key));
        if (from === null) {
          continue;
        }
        this.cancelFade(handle, key);
        if (seconds <= 0) {
          this.writeValue(handle, key, to);
        } else {
          left++;
          this.fades.push({ handle, key, from, to, seconds, t: 0, done, stage });
        }
      }
      if (!left) {
        return void 0;
      }
      this.controller.wake();
      return new Promise((resolve) => {
        release = resolve;
      });
    },
    emitterValue(a, util) {
      const key = this.propKey(a.PROP);
      const handles = this.emittersNamed(a.NAME, util);
      if (key === "count") {
        let n = 0;
        for (const handle of handles) {
          n += this.valueOf(handle, "count");
        }
        return n;
      }
      if (!handles.length) {
        return "";
      }
      return this.valueOf(handles[0], key) ?? "";
    },
    setEmitterEffect(a, util) {
      const id = this.effectId(a.EFFECT);
      if (!id) {
        return;
      }
      for (const handle of this.emittersNamed(a.NAME, util)) {
        handle.patch({ effect: id });
      }
    },
    resetEmitter(a, util) {
      for (const handle of this.emittersNamed(a.NAME, util)) {
        this.cancelFade(handle);
        handle.reset();
      }
    },
    /* ---- 碰到与通知 ---- */
    isTouching(a, util) {
      return this.controller.touchParticles(util.target, this.effectId(a.EFFECT), false) > 0;
    },
    removeTouching(a, util) {
      this.controller.touchParticles(util.target, this.effectId(a.EFFECT), true);
    },
    /** 帽子：效果里某个时机「通知积木」了这个名字。载荷在线程上（见 dispatchNotify）。 */
    whenNotify(a, util) {
      const ev = util.thread?.hatParam?.particles;
      return Boolean(ev) && ev.name === String(a.EVENT);
    },
    notifyValue(a, util) {
      const ev = util.thread?.hatParam?.particles;
      if (!ev) {
        return "";
      }
      const value = ev[String(a.PROP)];
      return typeof value === "number" ? Math.round(value * 100) / 100 : value ?? "";
    },
    /** 控制器这一帧攒下的通知 → 起帽子。碰到的是一个角色时，只在它（那一只）身上起。 */
    dispatchNotify(list) {
      if (typeof this.runtime.startHats !== "function") {
        return;
      }
      for (const ev of list) {
        const payload = Object.freeze({
          name: ev.name,
          x: ev.x,
          y: ev.y,
          speed: Math.hypot(ev.vx, ev.vy),
          // Scratch 的方向：0 朝上，顺时针
          direction: ev.vx || ev.vy ? Math.atan2(ev.vx, ev.vy) * 180 / Math.PI : 0,
          effect: effectOf(this.controller, ev.effect)?.name ?? ev.effect ?? "",
          other: ev.target ? ev.target.isStage ? "" : ev.target.sprite?.name || "" : ""
        });
        try {
          const sceneId = (ev.stage || this.controller.foregroundStage())?.sceneId || void 0;
          this.runtime.startHats(`${ID}_whenNotify`, null, ev.target || null, { particles: payload }, sceneId);
        } catch (error) {
          console.warn("[particles] \u901A\u77E5\u79EF\u6728\u51FA\u9519", error);
        }
      }
    },
    /* ---- 场景里的发射器 ---- */
    placeEmitter(a, util) {
      const name = String(a.NAME ?? "").trim();
      this.playEffect(a.EFFECT, { x: Number(a.X) || 0, y: Number(a.Y) || 0 }, util, name);
    },
    moveEmitter(a) {
      const x = Number(a.X) || 0, y = Number(a.Y) || 0;
      for (const handle of this.sceneEmitters.find(String(a.NAME ?? ""))) {
        handle.patch({ x, y });
      }
    },
    removeEmitter(a) {
      const name = String(a.NAME ?? "");
      if (name === ALL) {
        this.sceneEmitters.removeRuntime(this.runtime.getTargetForStage?.() || void 0);
        return;
      }
      for (const handle of this.sceneEmitters.find(name)) {
        this.cancelFade(handle);
        handle.remove();
      }
    },
    /* ---- 所有粒子 ---- */
    /** 清空的是说话的这个场景里的粒子：别的场景（在后台跑着的）不动。 */
    clearAll() {
      const stage = this.runtime.getTargetForStage?.() || null;
      const front = this.controller.foregroundStage();
      this.sceneEmitters.clearPlays(stage || void 0);
      for (const [id, e] of [...this.controller.emitters]) {
        if (!stage || (e.sceneStage || front) === stage) {
          this.controller.command(id, "clear");
        }
      }
    },
    setTimeScale(a) {
      const n = finite3(a.VALUE);
      if (n !== null) {
        this.controller.state.timeScale = Math.max(0, Math.min(8, n));
        this.controller.requestDraw();
      }
    },
    /* ---- 每帧：渐变、等放完的、等建好的 ---- */
    /** 模拟之前、同步之前：把渐变走一步（写成覆盖，这一帧的同步就按它建）。 */
    stepBefore() {
      const c = this.controller;
      if (this.fades.length) {
        const frozen = c.paused || c.stopped;
        const keep = [];
        for (const f of this.fades) {
          if (!f.handle.alive) {
            f.done();
            continue;
          }
          f.t += frozen ? 0 : c.sceneDelta(f.stage);
          const k = Math.min(1, f.t / f.seconds);
          this.writeValue(f.handle, f.key, f.from + (f.to - f.from) * k);
          if (k < 1) {
            keep.push(f);
          } else {
            f.done();
          }
        }
        this.fades = keep;
      }
    },
    /** 同步之后：这一帧刚放的已经建出来了，把攒着的命令发掉；放完的叫醒等它的脚本。 */
    stepAfter() {
      if (this.pending.length) {
        const list = this.pending;
        this.pending = [];
        for (const fn of list) {
          try {
            fn();
          } catch (error) {
            console.warn("[particles]", error);
          }
        }
      }
      if (this.waiting.length) {
        const keep = [];
        for (const w of this.waiting) {
          if (w.handle.alive) {
            keep.push(w);
          } else {
            w.resolve();
          }
        }
        this.waiting = keep;
      }
    },
    /**
     * 一个场景从头开始（切到它、「重新开始本场景」）：只清它那一份——它的角色身上被积木改过的值、
     * 它那里正在走的渐变。别的场景（在后台跑着的）不动。积木放的、播放的由场景发射器那边清（rig.js）。
     */
    restartScene(stage) {
      this.emitterRig.clearOverridesWhere?.((target) => inScene(target, stage));
      if (this.fades.length) {
        const keep = [];
        for (const f of this.fades) {
          if (!stage || !f.stage || f.stage === stage) {
            f.done();
          } else {
            keep.push(f);
          }
        }
        this.fades = keep;
      }
    },
    /** 停止：渐变作废，等着的脚本放行（它们的线程已经被停掉了）。 */
    stopRuntime() {
      for (const f of this.fades) {
        f.done();
      }
      this.fades = [];
      this.pending = [];
      for (const w of this.waiting) {
        w.resolve();
      }
      this.waiting = [];
    },
    /* ---- 菜单 ---- */
    effectMenu() {
      const own = this.controller.listEffects().map((a) => ({ value: a.id, text: a.name }));
      return [...own, ...this.controller.builtinEffects().map((a) => ({ value: a.id, text: this.text(this.controller.effectNameOf(a.id)) }))];
    },
    touchEffectMenu() {
      return [{ value: ANY, text: this.text("\u4EFB\u610F\u6548\u679C") }, ...this.effectMenu()];
    },
    placeMenu() {
      const target = this.runtime.getEditingTarget?.();
      const anchors = target && !target.isStage ? anchorsOf(target).map((a) => a.name || a.id).filter(Boolean) : [];
      return [
        { value: MYSELF, text: this.text("\u6211") },
        { value: MOUSE, text: this.text("\u9F20\u6807\u6307\u9488") },
        ...[...new Set(anchors)].map((name) => ({ value: name, text: name }))
      ];
    },
    /** 积木「放一个 … 叫 [名字]」里直接写的名字（塞了变量的不知道值，不猜）。 */
    placedNames() {
      const names = /* @__PURE__ */ new Set();
      const scenes = this.runtime.scenes;
      const targets = scenes?.allOriginalTargets ? scenes.allOriginalTargets() : this.runtime.targets || [];
      for (const target of targets) {
        const all = target.blocks?._blocks || {};
        for (const id in all) {
          const block = all[id];
          if (block.opcode !== `${ID}_placeEmitter`) {
            continue;
          }
          const input = block.inputs?.NAME;
          if (!input || input.block !== input.shadow) {
            continue;
          }
          const text = all[input.shadow]?.fields?.TEXT?.value;
          if (typeof text === "string" && text.trim()) {
            names.add(text.trim());
          }
        }
      }
      return names;
    },
    sceneNames() {
      return [.../* @__PURE__ */ new Set([...this.sceneEmitters.names(this.runtime.getEditingStage?.() || void 0), ...this.placedNames()])];
    },
    emitterMenu() {
      const target = this.runtime.getEditingTarget?.();
      const mine = this.myItems(target).map((it) => this.emitterName(it)).filter(Boolean);
      const names = [.../* @__PURE__ */ new Set([...mine, ...this.sceneNames()])];
      return [{ value: MINE, text: this.text("\u6211\u7684\u53D1\u5C04\u5668") }, { value: LAST, text: this.text("\u521A\u64AD\u653E\u7684") }, ...names.map((name) => ({ value: name, text: name }))];
    },
    sceneEmitterMenu() {
      const names = this.sceneNames();
      return (names.length ? names : [this.text("\u706B1")]).map((name) => ({ value: name, text: name }));
    },
    removableMenu() {
      const names = this.sceneNames();
      return [...(names.length ? names : [this.text("\u706B1")]).map((name) => ({ value: name, text: name })), { value: ALL, text: this.text("\u5168\u90E8\u653E\u7684") }];
    },
    /** 效果的参数：正在编辑的角色身上那些发射器用到的在前，场景里的其次，其余效果的在后；同名的只列一次。值就是名字。 */
    paramItems(types2) {
      const c = this.controller;
      const target = this.runtime.getEditingTarget?.();
      const order = [];
      const push = (id) => {
        const asset = effectOf(c, id);
        if (asset && !order.includes(asset)) {
          order.push(asset);
        }
      };
      for (const it of this.myItems(target)) {
        push(it.effect);
      }
      for (const handle of this.sceneEmitters.find(void 0, this.runtime.getEditingStage?.() || void 0)) {
        push(handle.data.effect);
      }
      for (const doc of c.listEffects()) {
        push(doc.id);
      }
      const seen = /* @__PURE__ */ new Set(), out = [];
      for (const asset of order) {
        for (const p of asset.params || []) {
          if (types2.includes(p.type) && !seen.has(p.name)) {
            seen.add(p.name);
            out.push({ value: p.name, text: p.name });
          }
        }
      }
      return out;
    },
    propMenu() {
      const T = this.text;
      return [
        { value: "amount", text: T("\u6570\u91CF") },
        { value: "size", text: T("\u5927\u5C0F") },
        { value: "direction", text: T("\u65B9\u5411") },
        { value: "opacity", text: T("\u4E0D\u900F\u660E\u5EA6") },
        ...this.paramItems(["number", "bool"])
      ];
    },
    colorPropMenu() {
      return [{ value: "color", text: this.text("\u989C\u8272") }, ...this.paramItems(["color"])];
    },
    valueMenu() {
      const T = this.text;
      return [
        { value: "amount", text: T("\u6570\u91CF") },
        { value: "size", text: T("\u5927\u5C0F") },
        { value: "direction", text: T("\u65B9\u5411") },
        { value: "opacity", text: T("\u4E0D\u900F\u660E\u5EA6") },
        { value: "color", text: T("\u989C\u8272") },
        { value: "count", text: T("\u7C92\u5B50\u6570") },
        ...this.paramItems(["number", "bool", "color"])
      ];
    },
    notifyMenu() {
      const names = /* @__PURE__ */ new Set();
      for (const doc of this.controller.listEffects()) {
        for (const layer of doc.layers) {
          for (const ev of layer.events || []) {
            if (ev.notify) {
              names.add(ev.notify);
            }
          }
        }
      }
      return (names.size ? [...names] : [this.text("\u843D\u5730")]).map((name) => ({ value: name, text: name }));
    }
  };

  // particles/src/blocks-en.js
  var EN = {
    "\u7C92\u5B50": "Particles",
    "\u7C92\u5B50\u7F16\u8F91\u5668": "Particle editor",
    "\u5149\u4E0E\u7C92\u5B50": "Lights & particles",
    "\u5728 [AT] \u64AD\u653E [EFFECT]": "at [AT] play [EFFECT]",
    "\u5728 x [X] y [Y] \u64AD\u653E [EFFECT]": "at x [X] y [Y] play [EFFECT]",
    "\u5728 [AT] \u64AD\u653E [EFFECT] \u5E76\u7B49\u5F85": "at [AT] play [EFFECT] and wait",
    "\u8BA9 [NAME] [ACTION]": "tell [NAME] to [ACTION]",
    "\u8BA9 [NAME] \u55B7\u51FA [COUNT] \u9897": "tell [NAME] to emit [COUNT] particles",
    "\u628A [NAME] \u7684 [PROP] \u8BBE\u4E3A [VALUE]": "set [NAME] [PROP] to [VALUE]",
    "\u628A [NAME] \u7684 [PROP] \u8BBE\u4E3A [COLOR]": "set [NAME] [PROP] to [COLOR]",
    "\u78B0\u5230 [EFFECT] \u7684\u7C92\u5B50\uFF1F": "touching [EFFECT] particles?",
    "\u8C03\u6574": "Adjust",
    "\u628A [NAME] \u7684 [PROP] \u589E\u52A0 [VALUE]": "change [NAME] [PROP] by [VALUE]",
    "\u5728 [SECONDS] \u79D2\u5185\u628A [NAME] \u7684 [PROP] \u53D8\u4E3A [VALUE]": "in [SECONDS] secs fade [NAME] [PROP] to [VALUE]",
    "[NAME] \u7684 [PROP]": "[NAME] [PROP]",
    "\u628A [NAME] \u6362\u6210 [EFFECT]": "switch [NAME] to [EFFECT]",
    "\u628A [NAME] \u6062\u590D\u539F\u6837": "reset [NAME]",
    "\u78B0\u5230\u4E0E\u901A\u77E5": "Touching & signals",
    "\u6E05\u6389\u78B0\u5230\u6211\u7684 [EFFECT] \u7C92\u5B50": "remove [EFFECT] particles touching me",
    "\u5F53\u7C92\u5B50\u901A\u77E5 [EVENT]": "when a particle signals [EVENT]",
    "\u8FD9\u9897\u7C92\u5B50\u7684 [PROP]": "[PROP] of this particle",
    "\u573A\u666F\u91CC\u7684\u53D1\u5C04\u5668": "Emitters in the scene",
    "\u5728 x [X] y [Y] \u653E\u4E00\u4E2A [EFFECT] \u53EB [NAME]": "at x [X] y [Y] place a [EFFECT] named [NAME]",
    "\u628A\u53D1\u5C04\u5668 [NAME] \u79FB\u5230 x [X] y [Y]": "move emitter [NAME] to x [X] y [Y]",
    "\u5220\u9664\u53D1\u5C04\u5668 [NAME]": "remove emitter [NAME]",
    "\u706B1": "fire1",
    "\u6240\u6709\u7C92\u5B50": "All particles",
    "\u6E05\u7A7A\u6240\u6709\u7C92\u5B50": "clear all particles",
    "\u628A\u7C92\u5B50\u7684\u65F6\u95F4\u500D\u7387\u8BBE\u4E3A [VALUE]": "set particle time scale to [VALUE]",
    "\u5F00\u59CB": "start",
    "\u505C\u6B62": "stop",
    "\u6E05\u7A7A": "clear",
    "\u6570\u91CF": "amount",
    "\u5927\u5C0F": "size",
    "\u65B9\u5411": "direction",
    "\u4E0D\u900F\u660E\u5EA6": "opacity",
    "\u989C\u8272": "color",
    "\u7C92\u5B50\u6570": "particles",
    "\u901F\u5EA6": "speed",
    "\u6548\u679C": "effect",
    "\u78B0\u5230\u7684\u89D2\u8272": "sprite hit",
    "\u6211\u7684\u53D1\u5C04\u5668": "my emitters",
    "\u521A\u64AD\u653E\u7684": "last played",
    "\u4EFB\u610F\u6548\u679C": "any effect",
    "\u6211": "myself",
    "\u9F20\u6807\u6307\u9488": "mouse-pointer",
    "\u5168\u90E8\u653E\u7684": "all placed",
    "\u843D\u5730": "landed",
    // 内置模板的名字（效果下拉里显示用）
    "\u706B\u7130": "fire",
    "\u70DF\u96FE": "smoke",
    "\u706B\u82B1": "sparks",
    "\u7206\u70B8": "explosion",
    "\u96E8": "rain",
    "\u96EA": "snow",
    "\u96FE": "fog",
    "\u5C18\u57C3": "dust",
    "\u6563\u5C04\u5F39\u5E55": "bullet spray",
    "\u73AF\u5F62\u5F39\u5E55": "bullet ring",
    "\u547D\u4E2D\u7206\u70B9": "impact",
    "\u7C92\u5B50\u5C3E\u8FF9": "particle trail",
    "\u5E26\u72B6\u62D6\u5C3E": "ribbon trail",
    "\u6CD5\u672F\u5149\u7403": "magic orb",
    "\u96E8\u6C34\u6D9F\u6F2A\uFF08\u811A\u672C\uFF09": "rain ripples (script)"
  };

  // particles/src/preview.js
  var STRIDE = 16;
  var MAX_STEP2 = 0.1;
  var fakeRuntime = (hostRuntime) => {
    const size = () => {
      const s = hostRuntime?.renderer?._nativeSize;
      return Array.isArray(s) && s[0] > 0 && s[1] > 0 ? [s[0], s[1]] : [480, 360];
    };
    let key = "", projection = null;
    return {
      targets: [],
      gandi: { configs: {} },
      currentStepTime: 1e3 / 60,
      renderer: {
        get _nativeSize() {
          return size();
        },
        // 和 scratch-render 一样的正交投影：舞台中心在原点，镜头没有移动
        get _projection() {
          const [w, h] = size();
          if (key !== `${w}x${h}`) {
            key = `${w}x${h}`;
            projection = new Float32Array([2 / w, 0, 0, 0, 0, 2 / h, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1]);
          }
          return projection;
        },
        dirty: false
      },
      on() {
      },
      off() {
      },
      emitProjectChanged() {
      },
      requestRedraw() {
      }
    };
  };
  var BACKDROP_VERTEX = `#version 300 es
layout(location=0) in vec2 a_quad;
void main(){gl_Position=vec4(a_quad*2.,0.,1.);}`;
  var BACKDROP_FRAGMENT = `#version 300 es
precision highp float;
uniform int u_mode;
uniform vec4 u_base;uniform vec4 u_line;uniform vec4 u_alt;
uniform vec4 u_view;   // css \u5BBD\u3001css \u9AD8\u3001\u6BCF\u821E\u53F0\u5355\u4F4D\u51E0 css \u50CF\u7D20\u3001\u8BBE\u5907\u50CF\u7D20\u6BD4
uniform vec2 u_center; // \u753B\u9762\u4E2D\u5FC3\u7684\u821E\u53F0\u5750\u6807
uniform vec2 u_stage;  // \u821E\u53F0\u5C3A\u5BF8
uniform sampler2D u_image;
out vec4 outColor;
void main(){
    vec2 css=gl_FragCoord.xy/u_view.w;
    if(u_mode==1){
        vec2 cell=floor(css/16.);
        outColor=mod(cell.x+cell.y,2.)<1.?u_base:u_alt;return;
    }
    vec2 stage=(css-u_view.xy*.5)/u_view.z+u_center;
    if(u_mode==2){
        vec2 uv=vec2((stage.x+u_stage.x*.5)/u_stage.x,(u_stage.y*.5-stage.y)/u_stage.y);
        if(all(greaterThanEqual(uv,vec2(0.)))&&all(lessThan(uv,vec2(1.)))){outColor=texture(u_image,uv);return;}
        outColor=u_base;return;
    }
    vec2 g=mod(css,24.);
    float line=step(g.x,1.)+step(g.y,1.);
    outColor=mix(u_base,vec4(u_line.rgb*u_line.a+u_base.rgb*(1.-u_line.a),1.),min(line,1.));
}`;
  var BACKDROPS = {
    dark: { mode: 0, base: [21, 24, 31], line: [255, 255, 255, 0.04] },
    light: { mode: 0, base: [244, 245, 248], line: [0, 0, 0, 0.05] },
    checker: { mode: 1, base: [191, 195, 203], alt: [230, 232, 236] },
    stage: { mode: 2, base: [21, 24, 31] }
  };
  var ortho = (width, height, zoom, cx, cy) => {
    const sx = 2 * zoom / width, sy = 2 * zoom / height;
    return new Float32Array([sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, 1, 0, -cx * sx, -cy * sy, 0, 1]);
  };
  var ParticlePreview = class {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {object} [options]
     * @param {object} [options.hostRuntime] 作品的 runtime：贴图来源（造型、作品文件）按它解析
     */
    constructor(canvas, { hostRuntime = null } = {}) {
      this.canvas = canvas;
      this.hostRuntime = hostRuntime;
      this.gl = canvas.getContext("webgl2", { premultipliedAlpha: true, alpha: true, antialias: false, preserveDrawingBuffer: true });
      if (!this.gl) {
        throw new Error("\u9700\u8981 WebGL2");
      }
      this.runtime = fakeRuntime(hostRuntime);
      this.controller = new ParticleController(this.runtime, { render: false });
      Object.defineProperty(this.controller, "pixelRuntime", { get: () => this.hostRuntime });
      this.entries = /* @__PURE__ */ new Map();
      this.textures = /* @__PURE__ */ new Map();
      this.hidden = /* @__PURE__ */ new Set();
      this.speed = 1;
      this.playing = true;
      this.time = 0;
      this.zoom = 1;
      this.center = { x: 0, y: 0 };
      this.stats = { count: 0, simMs: 0, drawMs: 0, capped: "" };
      this.lastNow = null;
      this.asset = null;
      this.onTexture = null;
      this.background = [0, 0, 0, 0];
      this.backdrop = null;
      this.backdropTexture = null;
      this.backdropSize = [480, 360];
      this.init();
    }
    init() {
      const gl = this.gl;
      this.program = createProgram(gl, VERTEX, FRAGMENT);
      this.uniforms = {};
      this.lookCache = /* @__PURE__ */ new Map();
      this.lookUniformCache = /* @__PURE__ */ new Map();
      for (const name of UNIFORM_NAMES) {
        this.uniforms[name] = gl.getUniformLocation(this.program, `u_${name}`);
      }
      this.quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5]), gl.STATIC_DRAW);
      this.white = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.white);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      this.backdropProgram = createProgram(gl, BACKDROP_VERTEX, BACKDROP_FRAGMENT);
      this.backdropUniforms = {};
      for (const name of ["mode", "base", "line", "alt", "view", "center", "stage", "image"]) {
        this.backdropUniforms[name] = gl.getUniformLocation(this.backdropProgram, `u_${name}`);
      }
      this.backdropVao = gl.createVertexArray();
      gl.bindVertexArray(this.backdropVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
      gl.bindVertexArray(null);
      this.sampler = gl.createSampler();
      gl.samplerParameteri(this.sampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.samplerParameteri(this.sampler, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.samplerParameteri(this.sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.samplerParameteri(this.sampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    /**
     * 换一个资源，或者同一个资源改了参数。
     *
     * 同一个资源改参数时，已经在的发射器原地换配置（controller.upsert → configure），粒子不清空：
     * 拖一个滑块就能看到效果慢慢变过去。换了资源、或者 restart 为真才从头放。
     */
    setAsset(value, { restart = false } = {}) {
      const asset = normalizeAsset(copy(value), value?.id || "preview");
      const c = this.controller;
      const same2 = this.asset && this.asset.id === asset.id && !restart;
      this.asset = asset;
      for (const id of Object.keys(c.state.modules)) {
        if (!asset.modules?.[id]) {
          c.scripts.remove(id);
        }
      }
      for (const [id, module] of Object.entries(asset.modules || {})) {
        try {
          c.scripts.define({ ...module, id });
        } catch (error) {
          this.stats.error = error.message;
        }
      }
      const ids = new Set(asset.emitters.map((e) => e.id));
      for (const id of [...c.emitters.keys()]) {
        if (!ids.has(id) || !same2) {
          c.remove(id);
          this.dropEntry(id);
        }
      }
      const values = paramValues(asset.params, this.params);
      for (const layer of asset.emitters) {
        c.upsert({ ...compileLayer(layer, asset.params || [], values, asset.attributes || []), binding: null });
      }
      const order = new Map(asset.emitters.map((e, i) => [e.id, i]));
      c.emitters = new Map([...c.emitters].sort((a, b) => (order.get(a[0]) ?? 0) - (order.get(b[0]) ?? 0)));
      if (!same2) {
        this.seek(asset.thumbTime ?? THUMB_TIME);
      }
      this.draw();
    }
    /** 同 setAsset，给的是效果文档（effect-doc.js 的形状）。 */
    setEffect(doc, options) {
      this.setAsset(effectToAsset(doc, doc?.id || "preview"), options);
    }
    /**
     * 让发射器自己走：'circle' 绕一个半径 60 的圈、2 秒一圈；'none' 回到原位不动。
     * 拖尾、按距离发这类「不动就不出」的效果，不走就什么都看不见。
     */
    setMotion(mode) {
      this.motion = mode === "circle" ? "circle" : "none";
      if (this.motion === "none") {
        this.placeLayers(0, 0);
      }
    }
    /** 每一层挪到「原来的位置 + (dx, dy)」。 */
    placeLayers(dx, dy) {
      for (const layer of this.asset?.emitters || []) {
        if (this.controller.emitters.has(layer.id)) {
          this.controller.setPosition(layer.id, layer.x + dx, layer.y + dy, layer.angle);
        }
      }
    }
    /** 编辑器「参数」抽屉里试的参数值（不进资源）：同一个资源原地重编。 */
    setParams(values) {
      this.params = values && typeof values === "object" ? { ...values } : null;
      if (this.asset) {
        this.setAsset(this.asset);
      }
    }
    setHidden(ids) {
      this.hidden = new Set(ids || []);
      this.draw();
    }
    restart() {
      const c = this.controller;
      c.restart();
      c.processPrewarm({ maxSteps: 1e6, maxMs: 1e9 });
      this.time = 0;
      this.lastNow = null;
    }
    /**
     * 背景：深 / 浅 / 棋盘 / 舞台（给一张舞台的图）。null 是透明（缩略图用自己的清屏色）。
     * image 是舞台此刻的样子（和作品舞台一样大）。
     */
    setBackdrop(kind, image = null) {
      const gl = this.gl;
      this.backdrop = BACKDROPS[kind] ? kind : null;
      if (image) {
        if (!this.backdropTexture) {
          this.backdropTexture = gl.createTexture();
        }
        gl.bindTexture(gl.TEXTURE_2D, this.backdropTexture);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        this.backdropSize = this.runtime.renderer._nativeSize;
      }
      this.draw();
    }
    drawBackdrop() {
      const b = BACKDROPS[this.backdrop];
      if (!b) {
        return;
      }
      const gl = this.gl, u = this.backdropUniforms;
      const rgba = (c) => [c[0] / 255, c[1] / 255, c[2] / 255, c[3] ?? 1];
      gl.useProgram(this.backdropProgram);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(this.backdropVao);
      gl.uniform1i(u.mode, b.mode === 2 && !this.backdropTexture ? 0 : b.mode);
      gl.uniform4fv(u.base, rgba(b.base));
      gl.uniform4fv(u.line, b.line ? [b.line[0] / 255, b.line[1] / 255, b.line[2] / 255, b.line[3]] : [0, 0, 0, 0]);
      gl.uniform4fv(u.alt, rgba(b.alt || b.base));
      const dpr = this.canvas.width / (this.cssWidth || this.canvas.width);
      gl.uniform4f(u.view, this.cssWidth || this.canvas.width, this.cssHeight || this.canvas.height, this.zoom, dpr);
      gl.uniform2f(u.center, this.center.x, this.center.y);
      gl.uniform2f(u.stage, this.backdropSize[0], this.backdropSize[1]);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.backdropTexture || this.white);
      gl.bindSampler(0, this.sampler);
      gl.uniform1i(u.image, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindVertexArray(null);
    }
    /** 从头算到第 t 秒（暂停时拖播放头、缩略图取静帧用）。 */
    seek(t) {
      this.restart();
      this.advance(Math.max(0, t));
      this.draw();
    }
    advance(seconds) {
      const c = this.controller;
      let left = seconds;
      const start = performance.now();
      while (left > 1e-6) {
        const dt = Math.min(this.motion === "circle" ? 1 / 60 : MAX_STEP2, left);
        if (this.motion === "circle") {
          const a = (this.time + dt) * Math.PI;
          this.placeLayers(Math.cos(a) * 60, Math.sin(a) * 60);
        }
        c.advance(dt);
        this.time += dt;
        left -= dt;
      }
      this.stats.simMs = performance.now() - start;
    }
    /** 播放中每帧调一次。now 是 performance.now()。 */
    frame(now) {
      if (this.lastNow === null) {
        this.lastNow = now;
      }
      const dt = Math.min(MAX_STEP2, Math.max(0, (now - this.lastNow) / 1e3));
      this.lastNow = now;
      if (this.playing && dt > 0) {
        this.advance(dt * this.speed);
      }
      this.draw();
    }
    pause() {
      this.playing = false;
      this.lastNow = null;
    }
    play() {
      this.playing = true;
      this.lastNow = null;
    }
    resize(width, height, dpr = 1) {
      const w = Math.max(1, Math.round(width * dpr)), h = Math.max(1, Math.round(height * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      this.cssWidth = width;
      this.cssHeight = height;
      this.draw();
    }
    /** 画面范围：以 (x, y) 为中心，1 个舞台单位 = zoom 个 CSS 像素。 */
    view(zoom, x = 0, y = 0) {
      this.zoom = zoom;
      this.center = { x, y };
      this.draw();
    }
    entryFor(e) {
      let entry = this.entries.get(e.config.id);
      if (!entry || entry.simulation !== e) {
        if (entry) {
          this.dropEntry(e.config.id);
        }
        entry = { simulation: e, data: new Float32Array(0), sort: null, revision: -1, count: 0, vao: null, buffer: null, capacity: 0 };
        this.entries.set(e.config.id, entry);
      }
      return entry;
    }
    dropEntry(id) {
      const entry = this.entries.get(id);
      if (!entry) {
        return;
      }
      if (entry.buffer) {
        this.gl.deleteBuffer(entry.buffer);
      }
      if (entry.extraBuffer) {
        this.gl.deleteBuffer(entry.extraBuffer);
      }
      if (entry.vao) {
        this.gl.deleteVertexArray(entry.vao);
      }
      this.entries.delete(id);
    }
    /** 贴图：内置火苗图集、Data URL / 网址直接加载；造型和作品文件按作品的 runtime 解析成网址。 */
    textureOf(appearance) {
      const source = builtinFire(appearance) ? fireAtlasURL() : appearance.source;
      if (!source) {
        return null;
      }
      let entry = this.textures.get(source);
      if (entry) {
        return entry.ready ? entry : null;
      }
      entry = { texture: null, width: 1, height: 1, ready: false, error: "" };
      this.textures.set(source, entry);
      let url = source, revoke = false;
      if (!/^(data:image\/|https?:|blob:)/i.test(source)) {
        try {
          const d = this.hostRuntime?.renderer ? getImageResources(this.hostRuntime).describe(source, null) : null;
          if (!d) {
            throw new Error("\u627E\u4E0D\u5230\u56FE\u7247");
          }
          url = d.url();
          revoke = Boolean(d.revoke);
        } catch (error) {
          entry.error = error.message;
          return null;
        }
      }
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.onload = () => {
        if (this.disposed) {
          return;
        }
        const gl = this.gl;
        entry.texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, entry.texture);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        entry.width = image.naturalWidth || 1;
        entry.height = image.naturalHeight || 1;
        entry.ready = true;
        if (revoke) {
          URL.revokeObjectURL(url);
        }
        this.draw();
        this.onTexture?.();
      };
      image.onerror = () => {
        entry.error = "\u56FE\u7247\u52A0\u8F7D\u5931\u8D25";
      };
      image.src = url;
      return null;
    }
    draw() {
      if (this.disposed) {
        return;
      }
      const gl = this.gl, u = this.uniforms, c = this.controller;
      const t0 = performance.now();
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(...this.background);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.drawBackdrop();
      const width = this.cssWidth || this.canvas.width, height = this.cssHeight || this.canvas.height;
      const projection = ortho(width, height, this.zoom, this.center.x, this.center.y);
      gl.enable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.blendEquation(gl.FUNC_ADD);
      const common = (u2) => {
        gl.uniformMatrix4fv(u2.projection, false, projection);
        gl.uniform1i(u2.regionMode, 0);
        gl.uniform1i(u2.regionTexture, 2);
        gl.uniformMatrix3fv(u2.regionMatrix, false, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
        gl.uniform1i(u2.texture, 0);
        gl.uniform1i(u2.normal, 1);
        gl.uniform1i(u2.hasNormal, 0);
        gl.uniform1i(u2.pass, 0);
        gl.uniform4fv(u2.material, [0, 0, 0, 1]);
        gl.uniformMatrix2fv(u2.normalBasis, false, [1, 0, 0, 1]);
      };
      gl.useProgram(this.program);
      gl.uniformMatrix4fv(u.projection, false, projection);
      gl.uniform1i(u.regionMode, 0);
      gl.uniform1i(u.regionTexture, 2);
      gl.uniformMatrix3fv(u.regionMatrix, false, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
      gl.uniform1i(u.texture, 0);
      gl.uniform1i(u.normal, 1);
      gl.uniform1i(u.hasNormal, 0);
      gl.uniform1i(u.pass, 0);
      gl.uniform4fv(u.material, [0, 0, 0, 1]);
      gl.uniformMatrix2fv(u.normalBasis, false, [1, 0, 0, 1]);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.white);
      gl.bindSampler(1, this.sampler);
      let total = 0;
      for (const e of c.emitters.values()) {
        total += e.pool.count;
        if (this.hidden.has(e.config.id) || e.hidden) {
          continue;
        }
        const entry = this.entryFor(e);
        prepareInstances(entry);
        if (!entry.count) {
          continue;
        }
        const cfg = e.config;
        if (!entry.vao) {
          entry.vao = gl.createVertexArray();
          entry.buffer = gl.createBuffer();
          gl.bindVertexArray(entry.vao);
          gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
          gl.enableVertexAttribArray(0);
          gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, entry.buffer);
          for (let i = 1; i <= 4; i++) {
            gl.enableVertexAttribArray(i);
            gl.vertexAttribPointer(i, 4, gl.FLOAT, false, STRIDE * 4, (i - 1) * 16);
            gl.vertexAttribDivisor(i, 1);
          }
        } else {
          gl.bindVertexArray(entry.vao);
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, entry.buffer);
        if (entry.needsUpload) {
          const floats = entry.count * STRIDE;
          if (entry.capacity < floats * 4) {
            entry.capacity = Math.max(floats * 4, Math.ceil(entry.capacity * 1.5));
            gl.bufferData(gl.ARRAY_BUFFER, entry.capacity, gl.DYNAMIC_DRAW);
          }
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, entry.data.subarray(0, floats));
          entry.needsUpload = false;
          entry.uploads = (entry.uploads || 0) + 1;
        }
        bindShaderExtra(gl, entry, entry.shaderActive ? entry.extra : null, entry.count, entry.uploads);
        const code = lookCodeOf(cfg.appearance);
        let look2 = null;
        entry.shaderError = null;
        if (code && shaderQuarantined(code)) {
          entry.shaderError = [{ line: 1, message: "\u4E0A\u6B21\u7528\u8FD9\u6BB5\u7740\u8272\u5668\u65F6\u663E\u5361\u51FA\u4E86\u95EE\u9898\uFF0C\u5DF2\u505C\u7528" }];
        } else if (code) {
          const r = compileLookProgram(gl, code, this.lookCache);
          entry.shaderError = r.error || null;
          if (r.program) {
            look2 = lookUniforms(gl, r.program, this.lookUniformCache, UNIFORM_NAMES);
            gl.useProgram(r.program);
            common(look2);
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, this.white);
          }
        }
        const programU = look2 || u;
        const appearance = atlasOf(e, cfg.appearance);
        const tex = this.textureOf(e.sheet && !builtinFire(cfg.appearance) ? { ...cfg.appearance, source: e.sheet.url } : cfg.appearance);
        gl.uniform1f(programU.frameBlend, cfg.appearance.frameBlend && !builtinFire(cfg.appearance) ? 1 : 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex?.texture || this.white);
        gl.bindSampler(0, this.sampler);
        gl.uniform1i(programU.hasTexture, tex ? 1 : 0);
        gl.uniform2f(programU.texel, 1 / (tex?.width || 1), 1 / (tex?.height || 1));
        gl.uniform2f(programU.normalTexel, 1, 1);
        gl.uniform2f(programU.atlas, appearance.columns, appearance.rows);
        gl.uniform1i(programU.primitive, PRIMITIVES[cfg.appearance.primitive]);
        gl.uniform1f(programU.glow, cfg.lighting.glow);
        gl.uniform1f(programU.normalStrength, cfg.appearance.normalStrength);
        gl.uniform1f(programU.flipY, cfg.appearance.flipY ? 1 : 0);
        gl.uniform1f(programU.expand, 1);
        gl.uniform1f(programU.gain, 1);
        gl.uniform1f(programU.emissive, 1);
        applyBlend(gl, cfg.appearance.blend);
        const scene = look2 && cfg.appearance.blend === "distort" ? (this.sceneCopy || (this.sceneCopy = new SceneCopy(gl))).capture() : null;
        if (look2) {
          setLookUniforms(gl, look2, { time: e.time, config: cfg, resolution: [this.canvas.width, this.canvas.height], scene });
        }
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, entry.count);
        scene?.restore();
        if (look2) {
          gl.useProgram(this.program);
        }
        if (cfg.lighting.glow > 0 && !look2) {
          gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
          gl.uniform1i(programU.primitive, 0);
          gl.uniform1f(programU.expand, 2.4);
          gl.uniform1f(programU.gain, Math.min(cfg.lighting.glow * 0.18, 0.5) * (builtinFire(cfg.appearance) ? 0.12 : 1));
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, entry.count);
        }
      }
      gl.bindVertexArray(null);
      const maximum = c.state.maximum;
      this.stats.count = total;
      const full = [...c.emitters.values()].find((e) => e.pool.count >= e.config.maximum);
      this.stats.capped = total >= maximum ? "global" : full ? "emitter" : "";
      this.stats.cappedEmitter = full ? full.config.id : "";
      this.stats.drawMs = performance.now() - t0;
    }
    /** 当前画面存成 PNG（资源库缩略图）。 */
    toDataURL() {
      return this.canvas.toDataURL("image/png");
    }
    dispose() {
      if (this.disposed) {
        return;
      }
      this.disposed = true;
      const gl = this.gl;
      for (const id of [...this.entries.keys()]) {
        this.dropEntry(id);
      }
      for (const t of this.textures.values()) {
        if (t.texture) {
          gl.deleteTexture(t.texture);
        }
      }
      gl.deleteProgram(this.program);
      for (const r of this.lookCache.values()) {
        if (r.program) {
          gl.deleteProgram(r.program);
        }
      }
      this.sceneCopy?.dispose();
      gl.deleteProgram(this.backdropProgram);
      gl.deleteVertexArray(this.backdropVao);
      if (this.backdropTexture) {
        gl.deleteTexture(this.backdropTexture);
      }
      gl.deleteBuffer(this.quad);
      gl.deleteTexture(this.white);
      gl.deleteSampler(this.sampler);
      this.controller.dispose();
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  };
  var thumbPreview = null;
  var thumbQueue = Promise.resolve();
  var thumbCache = /* @__PURE__ */ new Map();
  var THUMB_TIME = 0.8;
  var texturesSettled = (p) => p.asset.emitters.every((e) => {
    const source = builtinFire(e.appearance) ? fireAtlasURL() : e.appearance.source;
    const t = source && p.textures.get(source);
    return !source || t && (t.ready || t.error);
  });
  var EXPOSURE_FRAMES = 8;
  var EXPOSURE_STEP = 0.06;
  var exposeThumbnail = (p, oneShot) => {
    try {
      const sheet = document.createElement("canvas");
      sheet.width = p.canvas.width;
      sheet.height = p.canvas.height;
      const g2 = sheet.getContext("2d", { willReadFrequently: true });
      g2.drawImage(p.canvas, 0, 0);
      if (!oneShot) {
        g2.globalCompositeOperation = "lighten";
        for (let i = 0; i < EXPOSURE_FRAMES; i++) {
          p.advance(EXPOSURE_STEP);
          p.draw();
          g2.drawImage(p.canvas, 0, 0);
        }
        g2.globalCompositeOperation = "source-over";
      }
      const image = g2.getImageData(0, 0, sheet.width, sheet.height);
      const px = image.data;
      const bg = [Math.round(p.background[0] * 255), Math.round(p.background[1] * 255), Math.round(p.background[2] * 255)];
      let peak = 0;
      for (let i = 0; i < px.length; i += 16) {
        const over = Math.max(px[i] - bg[0], px[i + 1] - bg[1], px[i + 2] - bg[2]);
        if (over > peak) {
          peak = over;
        }
      }
      if (peak >= 4 && peak < 150) {
        const gain = Math.min(8, 170 / peak);
        for (let i = 0; i < px.length; i += 4) {
          for (let k = 0; k < 3; k++) {
            const over = px[i + k] - bg[k];
            if (over > 0) {
              px[i + k] = Math.min(255, bg[k] + over * gain);
            }
          }
        }
        g2.putImageData(image, 0, 0);
      }
      return sheet.toDataURL("image/png");
    } catch (error) {
      return p.toDataURL();
    }
  };
  function renderThumbnail(asset, { size = 96, hostRuntime = null } = {}) {
    const key = `${asset.id}:${asset.rev}:${asset.builtin ? 1 : 0}:${size}`;
    if (thumbCache.has(key)) {
      return thumbCache.get(key);
    }
    const job = thumbQueue.then(async () => {
      if (!thumbPreview) {
        thumbPreview = new ParticlePreview(document.createElement("canvas"), { hostRuntime });
      }
      const p = thumbPreview;
      p.background = [21 / 255, 24 / 255, 31 / 255, 1];
      p.hostRuntime = hostRuntime || p.hostRuntime;
      p.resize(size, size, 1);
      p.setAsset(asset, { restart: true });
      for (const e of p.asset.emitters) {
        p.textureOf(e.appearance);
      }
      for (let waited = 0; !texturesSettled(p) && waited < 2e3; waited += 50) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const configs = [...p.controller.emitters.values()].map((e) => e.config);
      const oneShot = configs.length && configs.every((c) => !(c.rate > 0) && !c.bursts?.length && !(c.spawnDistance > 0)) && configs.some((c) => c.burst > 0);
      const movingOnly = configs.length > 0 && configs.every((c) => !(c.rate > 0) && !(c.burst > 0) && !c.bursts?.length) && configs.some((c) => c.spawnDistance > 0 || c.trail.mode === "particles" || c.trail.mode === "ribbon");
      p.setMotion(movingOnly ? "circle" : "none");
      const time = asset.thumbTime ?? (movingOnly ? 1 : oneShot ? Math.max(0.06, Math.min(...configs.filter((c) => c.burst > 0).map((c) => c.life[1])) * 0.35) : THUMB_TIME);
      const shapeReach = (e) => {
        const sh = e.shape;
        if (sh.type === "point") {
          return 0;
        }
        if (sh.type === "path") {
          return Math.max(0, ...(sh.points || []).map(([x, y]) => Math.hypot(x, y)));
        }
        return Math.max(sh.width, sh.height) / 2;
      };
      const reach = Math.max(...p.asset.emitters.map((e) => Math.max(
        Math.abs(e.x) + shapeReach(e),
        Math.abs(e.y) + Math.abs(e.speed[1]) * Math.min(e.life[1], time) * 0.8,
        e.size[1]
      )), 30);
      const root = p.asset.emitters.find((e) => e.id === p.asset.rootId) || p.asset.emitters[0];
      const dir = root.direction * Math.PI / 180, half = (root.speed[0] + root.speed[1]) / 4 * Math.min(root.life[1], time);
      const crop = reach > 170;
      if (movingOnly) {
        p.view(Math.min(2, size / (2.2 * 80)), root.x, root.y);
      } else {
        p.view(
          Math.min(2, size / (2.2 * Math.min(reach, 170))),
          root.x + (crop ? Math.sin(dir) * half : 0),
          root.y + (crop ? Math.cos(dir) * half : 0)
        );
      }
      p.seek(time);
      const url = exposeThumbnail(p, oneShot);
      p.setMotion("none");
      return url;
    });
    thumbQueue = job.catch(() => null);
    thumbCache.set(key, job);
    if (thumbCache.size > 400) {
      thumbCache.delete(thumbCache.keys().next().value);
    }
    return job;
  }
  var iconCache = /* @__PURE__ */ new Map();
  function renderLayerIcon(layer, { size = 32, hostRuntime = null, effect = null } = {}) {
    const key = `${size}:${JSON.stringify([layer?.appearance, layer?.curves?.color, layer?.size, layer?.trail?.mode])}`;
    if (iconCache.has(key)) {
      return iconCache.get(key);
    }
    const asset = effectToAsset({
      v: 2,
      id: "icon",
      name: "icon",
      main: layer?.id || "main",
      params: effect?.params || [],
      vars: effect?.vars || [],
      layers: [{ ...layer, id: layer?.id || "main" }]
    }, "icon");
    const source = asset.emitters[0];
    const at2 = 1 / 3;
    const stops = source.curves.color;
    let colour = stops[0][1];
    for (const [t, c] of stops) {
      if (t <= at2) {
        colour = c;
      }
    }
    const big = (source.size[0] + source.size[1]) / 2 * Math.max(0.05, sampleCurve(source.curves.size, at2));
    const one = {
      ...source,
      id: "main",
      x: 0,
      y: 0,
      angle: 0,
      rate: 0,
      burst: 1,
      burstEven: false,
      bursts: [],
      spawnDistance: 0,
      eventOnly: false,
      duration: 0,
      loop: false,
      prewarm: 0,
      life: [30, 30],
      speed: [0, 0],
      spread: 0,
      size: [big, big],
      rotation: [0, 0],
      spin: [0, 0],
      shape: { ...source.shape, type: "point" },
      environment: { recycle: false },
      motion: { gravityX: 0, gravityY: 0, windX: 0, windY: 0, drag: 0, noise: 0 },
      forces: [],
      setters: [],
      events: [],
      modulate: [],
      collision: { enabled: false },
      physics: { enabled: false },
      transition: { enabled: false },
      trail: { mode: "none" },
      script: { enabled: false, moduleId: "" },
      curves: { size: [[0, 1], [1, 1]], alpha: [[0, 1], [1, 1]], speed: [[0, 1], [1, 1]], rotation: [[0, 0], [1, 0]], color: [[0, colour], [1, colour]] }
    };
    delete one.stack;
    const job = thumbQueue.then(async () => {
      if (!thumbPreview) {
        thumbPreview = new ParticlePreview(document.createElement("canvas"), { hostRuntime });
      }
      const p = thumbPreview;
      p.background = [21 / 255, 24 / 255, 31 / 255, 1];
      p.hostRuntime = hostRuntime || p.hostRuntime;
      p.resize(size, size, 1);
      p.setMotion("none");
      p.setAsset({ id: `icon-${iconCache.size}`, name: "icon", rootId: "main", emitters: [one], attributes: asset.attributes, params: asset.params }, { restart: true });
      for (const e of p.asset.emitters) {
        p.textureOf(e.appearance);
      }
      for (let waited = 0; !texturesSettled(p) && waited < 1500; waited += 50) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      p.view(size / (1.5 * Math.max(big, 1)), 0, 0);
      p.seek(0.05);
      return p.toDataURL();
    });
    thumbQueue = job.catch(() => null);
    iconCache.set(key, job);
    if (iconCache.size > 300) {
      iconCache.delete(iconCache.keys().next().value);
    }
    return job;
  }

  // particles/src/extension.js
  var ENGINE_COLOURS = { color1: "#d6336c", color2: "#bf2a5e", color3: "#a62350" };
  var GandiParticlesExtension = class {
    constructor(runtime) {
      this.runtime = runtime;
      getRegistry(runtime).getCapability("particles")?.dispose();
      this.controller = new ParticleController(runtime);
      const controller = this.controller;
      this.text = createBlockText(runtime, { en: EN });
      this.sceneEmitters = createSceneEmitters(runtime, controller);
      this.emitterRig = createEmitterRig(runtime, controller, this.sceneEmitters);
      this.fades = [];
      this.pending = [];
      this.waiting = [];
      controller.beforeStep.push(() => this.stepBefore(), this.emitterRig.refresh, this.sceneEmitters.step, () => this.stepAfter());
      controller.sceneEmitters = this.sceneEmitters;
      controller.emitterRig = this.emitterRig;
      controller.onNotify = (list) => this.dispatchNotify(list);
      const onStop = () => this.stopRuntime();
      runtime.on?.("PROJECT_STOP_ALL", onStop);
      runtime.on?.("PROJECT_START", onStop);
      const onSwitched = () => this.restartScene(controller.foregroundStage());
      runtime.on?.("SCENE_SWITCHED", onSwitched);
      controller.model = {
        version: EFFECT_VERSION,
        defaults: { emitter: EMITTER_DEFAULTS, sceneEmitter: SCENE_EMITTER_DEFAULTS, scene: SCENE_DEFAULTS },
        fresh: {
          emitter: (effect) => ({ ...EMITTER_DEFAULTS, effect: String(effect || EMITTER_DEFAULTS.effect) }),
          sceneEmitter: (effect) => ({ ...SCENE_EMITTER_DEFAULTS, effect: String(effect || SCENE_EMITTER_DEFAULTS.effect) })
        },
        tune: TUNE_KEYS,
        when: { emitter: ["always", "moving", "appear", "disappear", "manual"], sceneEmitter: ["always", "manual"] },
        order: { emitter: ["front", "back"], sceneEmitter: ["front", "back", "screen"] },
        limits: { particles: LIMITS.particles, effects: LIMITS.assets, layers: LIMITS.assetEmitters, placed: RUNTIME_EMITTERS }
      };
      const assetFrom = (effect) => typeof effect === "string" ? controller._asset(effect) : effect && Array.isArray(effect.layers) ? effectToAsset(effect) : effect;
      controller.createPreview = (canvas) => new ParticlePreview(canvas, { hostRuntime: runtime });
      controller.thumbnail = (effect, size) => renderThumbnail(assetFrom(effect), { size, hostRuntime: runtime });
      controller.layerIcon = (layer, size, effect) => renderLayerIcon(layer, { size, hostRuntime: runtime, effect });
      controller.play = (effect, options = {}) => {
        const id = typeof effect === "string" ? effect : effect?.id;
        controller.wake();
        return this.sceneEmitters.place({ ...options, effect: id, name: "", silent: true });
      };
      const migrate = () => {
        try {
          migrateStoredEmitters(runtime, controller);
        } catch (error) {
          console.warn("[particles] \u65E7\u53D1\u5C04\u5668\u8FC1\u79FB\u5931\u8D25", error);
        }
      };
      runtime.on?.("PROJECT_LOADED", migrate);
      migrate();
      const dispose = controller.dispose.bind(controller);
      controller.dispose = () => {
        runtime.off?.("PROJECT_LOADED", migrate);
        runtime.off?.("PROJECT_STOP_ALL", onStop);
        runtime.off?.("PROJECT_START", onStop);
        runtime.off?.("SCENE_SWITCHED", onSwitched);
        this.stopRuntime();
        this.emitterRig.dispose();
        this.sceneEmitters.dispose();
        dispose();
      };
    }
    getInfo() {
      const { blocks, menus } = particleBlocks(this);
      return {
        id: ID,
        name: this.text("\u7C92\u5B50"),
        ...ENGINE_COLOURS,
        menuIconURI: icon_namespaceObject,
        blockIconURI: icon_namespaceObject,
        blocks,
        menus
      };
    }
  };
  Object.assign(GandiParticlesExtension.prototype, particleMethods);

  // particles/src/editor-en.js
  var EDITOR_EN = {
    "\u7C92\u5B50": "Particles",
    "\u5173": "Off",
    "\u5728\u7C92\u5B50\u7F16\u8F91\u5668\u91CC\u6253\u5F00\u8FD9\u4E2A\u53D1\u5C04\u5668\u7528\u7684\u6548\u679C": "Open this emitter\u2019s effect in the particle editor",
    "\u65B0\u7C92\u5B50": "New Effect",
    "\u5C42 1": "Layer 1",
    " \u526F\u672C": " copy",
    /* 内置模板 */
    "\u706B\u7130": "Fire",
    "\u70DF\u96FE": "Smoke",
    "\u706B\u82B1": "Sparks",
    "\u7206\u70B8": "Explosion",
    "\u96E8": "Rain",
    "\u96EA": "Snow",
    "\u96FE": "Fog",
    "\u5C18\u57C3": "Dust",
    "\u6563\u5C04\u5F39\u5E55": "Bullet Spray",
    "\u73AF\u5F62\u5F39\u5E55": "Bullet Ring",
    "\u547D\u4E2D\u7206\u70B9": "Impact",
    "\u7C92\u5B50\u5C3E\u8FF9": "Particle Trail",
    "\u5E26\u72B6\u62D6\u5C3E": "Ribbon Trail",
    "\u6CD5\u672F\u5149\u7403": "Magic Orb",
    "\u96E8\u6C34\u6D9F\u6F2A\uFF08\u811A\u672C\uFF09": "Rain Ripples",
    /* 模板里层的名字 */
    "\u706B": "Flame",
    "\u70DF": "Smoke",
    "\u706B\u661F": "Sparks",
    "\u706B\u56E2": "Fireball",
    "\u96E8\u4E1D": "Raindrops",
    "\u96E8\u6EF4": "Raindrops",
    "\u6D9F\u6F2A": "Ripples",
    "\u96EA\u82B1": "Snowflakes",
    "\u96FE\u56E2": "Fog",
    "\u5C18\u7C92": "Dust",
    "\u5B50\u5F39": "Bullets",
    "\u5C3E\u8FF9": "Trail",
    "\u62D6\u5C3E": "Ribbon",
    "\u5149\u70B9": "Glints",
    "\u6309\u843D\u5730\u9AD8\u5EA6\u8F6C\u6362": "Convert by Landing Height",
    /* 示例：名字 */
    "\u70DF\u82B1": "Fireworks",
    "\u96E8\u548C\u6C34\u82B1": "Rain & Splashes",
    "\u4F20\u9001\u95E8": "Portal",
    "\u9B54\u6CD5\u5C18": "Magic Dust",
    "\u7231\u5FC3": "Heart",
    "\u87BA\u65CB": "Spiral",
    "\u8424\u706B\u866B": "Fireflies",
    "\u6587\u5B57\u7C92\u5B50": "Text Particles",
    "\u6CE1\u6CE1": "Bubbles",
    "\u70ED\u6D6A": "Heat Haze",
    "\u51B2\u51FB\u6CE2": "Shockwave",
    "\u661F\u661F": "Stars",
    "\u80FD\u91CF\u7403": "Energy Orbs",
    /* 示例：小签 */
    "\u4E8B\u4EF6\u94FE": "Event Chain",
    "\u4E8B\u4EF6": "Events",
    "\u6F29\u6DA1": "Vortex",
    "\u566A\u58F0\u573A": "Noise Field",
    "\u8DEF\u5F84": "Path",
    "\u5F0F\u5B50": "Expression",
    "\u4EE3\u7801": "Code",
    "\u6587\u5B57": "Text",
    "\u7740\u8272\u5668": "Shader",
    "\u7740\u8272\u5668 \xB7 \u626D\u66F2": "Shader \xB7 Distort",
    "\u626D\u66F2": "Distort",
    /* 示例：层、代码模块的名字 */
    "\u706B\u7BAD": "Rocket",
    "\u70B8\u5F00": "Burst",
    "\u95EA\u5149": "Flash",
    "\u6C34\u82B1": "Splash",
    "\u5149\u73AF": "Ring",
    "\u4E2D\u5FC3": "Center",
    "\u661F\u5C18": "Stardust",
    "\u5FC3": "Heart",
    "\u8FFD\u7740\u9F20\u6807": "Chase the Mouse",
    "\u8424\u706B": "Fireflies",
    "\u6CE1": "Bubbles",
    "\u70ED\u6C14": "Haze",
    "\u6CE2\u7EB9": "Ripple",
    "\u661F": "Stars",
    "\u5149\u7403": "Orbs",
    /* 示例：说明 */
    "\u706B\u7BAD\u5347\u7A7A\u3001\u5230\u9876\u70B8\u5F00\u3001\u706B\u82B1\u91CC\u518D\u95EA\u51E0\u4E0B\uFF1A\u4E09\u5C42\u7528\u300C\u6D88\u5931\u65F6\u300D\u4E32\u8D77\u6765": "A rocket climbs, bursts at the top, and the sparks twinkle: three layers chained with On Vanish",
    "\u96E8\u4E1D\u6309\u901F\u5EA6\u62C9\u957F\uFF0C\u843D\u5730\u90A3\u4E00\u523B\uFF08\u6D88\u5931\u65F6\uFF09\u6E85\u8D77\u51E0\u9897\u6C34\u82B1": "Raindrops stretch with speed and splash where they land (On Vanish)",
    "\u7C92\u5B50\u6CBF\u5706\u73AF\u5207\u7EBF\u51FA\u53D1\uFF0C\u6F29\u6DA1\u628A\u5B83\u4EEC\u5377\u8FDB\u4E2D\u5FC3\uFF1B\u6BCF\u9897\u5E26\u4E00\u6761\u5C3E\u5DF4": "Particles leave a ring along its tangent and a vortex pulls them in; each one has a tail",
    "\u661F\u661F\u987A\u7740\u770B\u4E0D\u89C1\u7684\u6C14\u6D41\uFF08\u566A\u58F0\u573A\uFF09\u98D8\uFF0C\u5927\u5C0F\u5FFD\u5927\u5FFD\u5C0F": "Stars drift on an invisible current (a noise field) and pulse in size",
    "\u6CBF\u4E00\u6761\u5FC3\u5F62\u8DEF\u5F84\u51FA\u751F\uFF0C\u671D\u5916\u98DE\uFF1A\u8DEF\u5F84\u5F62\u72B6 + \u6CD5\u7EBF\u671D\u5411": "Born along a heart-shaped path, flying outward: path shape + normal direction",
    "\u65B9\u5411\u5199\u6210\u5F0F\u5B50 time * 540\uFF1A\u53D1\u5C04\u53E3\u4E00\u76F4\u5728\u8F6C\uFF0C\u7529\u51FA\u4E00\u6761\u87BA\u65CB": "Direction is the expression time * 540: the nozzle keeps turning and throws a spiral",
    "\u4E00\u6BB5\u4EE3\u7801\uFF1A\u6BCF\u53EA\u8424\u706B\u866B\u6162\u6162\u98D8\u5411\u9F20\u6807\uFF0C\u8FD8\u4F1A\u81EA\u5DF1\u6643": "A bit of code: each firefly drifts toward the mouse and wobbles on its own",
    "\u4ECE\u4E00\u6BB5\u6587\u5B57\u7684\u8F6E\u5ED3\u4E0A\u53D1\u5C04\uFF1A\u6587\u5B57\u5F62\u72B6 + \u53EA\u4ECE\u8FB9\u7F18": "Emits from the outline of some text: text shape + edge only",
    "\u5916\u89C2\u7740\u8272\u5668\u753B\u7684\u6CE1\u6CE1\uFF1A\u5F69\u8272\u8584\u819C\u8FB9\u3001\u4E00\u4E2A\u9AD8\u5149\uFF0C\u6162\u6162\u5F80\u4E0A\u98D8": "Bubbles drawn by a look shader: a rainbow film, one highlight, floating up slowly",
    "\u706B\u82D7\u4E0A\u9762\u4E00\u5C42\u770B\u4E0D\u89C1\u7684\u7C92\u5B50\uFF0C\u628A\u540E\u9762\u7684\u753B\u9762\u626D\u4E00\u626D\uFF08\u6DF7\u5408\u65B9\u5F0F\uFF1A\u626D\u66F2\uFF09": "An invisible layer above the flame bends the picture behind it (blend mode: Distort)",
    "\u4E00\u5708\u5F80\u5916\u6269\u7684\u626D\u66F2\uFF1A\u6DF7\u5408\u65B9\u5F0F\u9009\u300C\u626D\u66F2\u300D\u3001\u4E0D\u5199\u4EE3\u7801\u5C31\u662F\u8FD9\u6837": "A ring of distortion spreading outward: just the Distort blend mode, no code",
    "\u5916\u89C2\u7740\u8272\u5668\u753B\u4E94\u89D2\u661F\uFF0C\u6BCF\u9897\u6309\u81EA\u5DF1\u7684\u968F\u673A\u6570\u95EA": "A look shader draws five-pointed stars; each twinkles by its own random number",
    "\u5916\u89C2\u7740\u8272\u5668\uFF1A\u6BCF\u4E2A\u7403\u91CC\u7684\u989C\u8272\u81EA\u5DF1\u6D41\u52A8\uFF08\u7B49\u79BB\u5B50\uFF09": "Look shader: colors flow inside each orb (plasma)",
    /* 调试页 */
    "\u672A\u542F\u52A8": "Not running",
    "{total} \u4E2A \xB7 \u4E0A\u9650 {cap} \xB7 {emitters} \u4E2A\u53D1\u5C04\u5668": "{total} particles \xB7 max {cap} \xB7 {emitters} emitters",
    "\u7C92\u5B50\u6570\u5FEB\u5230\u4E0A\u9650\u4E86": "Particle count is near the limit",
    "\u964D\u4F4E\u901F\u7387\u6216\u7F29\u77ED\u5BFF\u547D": "Lower the rate or shorten the lifetime"
  };

  // particles/src/editor.js
  var TINT = "#ff9a4d";
  var WHEN = { always: "\u4E00\u76F4", moving: "\u79FB\u52A8\u65F6", appear: "\u51FA\u73B0\u65F6", disappear: "\u6D88\u5931\u65F6", manual: "\u7B49\u79EF\u6728" };
  function installParticlesEditor(getController) {
    installEditorSide({
      id: ID,
      name: NAME,
      description: "\u53D1\u5C04\u5668\u3001\u62D6\u5C3E\u3001\u5F39\u5E55\uFF0C\u548C\u5149\u7167\u8054\u52A8",
      // 这一半界面上的字的译文：宿主收下，画的时候按界面语言查
      messages: { en: EDITOR_EN },
      setup(ctx) {
        ctx.registerRigPage({ label: "\u7C92\u5B50", order: 2, tint: TINT, host: "particles" });
        const effectName = (d) => {
          const c = getController();
          if (!c) {
            return String(d.effect ?? "");
          }
          return effectOf(c, d.effect)?.name ?? uiText("\u6548\u679C\u4E0D\u89C1\u4E86");
        };
        ctx.registerObjectSection({
          id: EMITTER_NS,
          title: "\u53D1\u5C04\u5668",
          tint: TINT,
          many: true,
          itemName: "\u53D1\u5C04\u5668",
          defaults: EMITTER_DEFAULTS,
          summary: (d) => d.on === false ? uiText("\u5173") : [effectName(d), WHEN[d.when] && uiText(WHEN[d.when])].filter(Boolean).join(" \xB7 "),
          // 每一行右边的「编辑效果」：打开这一个用的效果；是内置模板的话粒子编辑器会另存一份，这一个改用那份
          itemAction: {
            label: "\u7F16\u8F91\u6548\u679C",
            title: "\u5728\u7C92\u5B50\u7F16\u8F91\u5668\u91CC\u6253\u5F00\u8FD9\u4E2A\u53D1\u5C04\u5668\u7528\u7684\u6548\u679C",
            run: (item, { update }) => globalThis.__gandi3Particles?.open?.(item.effect, { onFork: (id) => update({ effect: id }) })
          },
          rows: []
        });
        ctx.registerDebugRow({
          id: "particles",
          label: "\u7C92\u5B50",
          tint: TINT,
          sample: () => {
            const c = getController();
            if (!c) {
              return { ms: 0, note: uiText("\u672A\u542F\u52A8") };
            }
            const perf = c.performanceStatus?.() || {};
            const total = c.total();
            const cap = c.state.maximum;
            return {
              ms: Number(perf.frameMs ?? perf.ms ?? perf.cpuMs ?? 0),
              note: uiText("{total} \u4E2A \xB7 \u4E0A\u9650 {cap} \xB7 {emitters} \u4E2A\u53D1\u5C04\u5668", { total, cap, emitters: c.emitters.size }),
              advice: total > cap * 0.9 ? { text: uiText("\u7C92\u5B50\u6570\u5FEB\u5230\u4E0A\u9650\u4E86"), fix: uiText("\u964D\u4F4E\u901F\u7387\u6216\u7F29\u77ED\u5BFF\u547D") } : null
            };
          }
        });
        ctx.registerBlockCategory({ id: ID, label: "\u7C92\u5B50", tint: TINT, group: "engine" });
      }
    });
  }

  // particles/src/index.js
  globalThis.tempExt = {
    Extension: GandiParticlesExtension,
    info: {
      name: `${ID}.name`,
      description: `${ID}.description`,
      extensionId: ID,
      iconURL: icon_namespaceObject,
      insetIconURL: icon_namespaceObject,
      featured: true,
      disabled: false,
      collaborator: "\u767D\u732B",
      // 署名表是官方扩展库认的那个形状：一条一个人，带主页
      collaboratorList: [
        { collaborator: "\u767D\u732B", collaboratorURL: "https://github.com/little-starts" },
        { collaborator: "kukemc", collaboratorURL: "https://github.com/kukemc" }
      ]
    },
    l10n: {
      "zh-cn": { [`${ID}.name`]: NAME, [`${ID}.description`]: "\u706B\u3001\u70DF\u3001\u96E8\u96EA\u3001\u7206\u70B8\u3001\u5F39\u5E55\uFF1A\u6548\u679C\u5728\u7C92\u5B50\u7F16\u8F91\u5668\u91CC\u505A\uFF0C\u6302\u5728\u89D2\u8272\u4E0A\u6216\u6446\u5728\u573A\u666F\u91CC" },
      en: { [`${ID}.name`]: "Gandi Particles", [`${ID}.description`]: "Fire, smoke, weather, explosions and bullets: design effects, then attach them to sprites or place them in the scene" }
    }
  };
  installParticlesEditor(() => {
    const vm = globalThis.__engine?.vm;
    return vm?.runtime ? getRegistry(vm.runtime).getCapability("particles") : null;
  });
})();
//# sourceMappingURL=gandi-particles.js.map
