globalThis.__GANDI_ENGINE_BUILD__ = '2026-12-27T04:12:50.503Z';
(() => {
  // core/src/l10n.js
  function uiText(text2, params) {
    const translate = globalThis.__gandi3Engine?.t;
    if (typeof translate === "function") {
      try {
        return translate(text2, params);
      } catch {
      }
    }
    if (!params) {
      return text2;
    }
    return String(text2).replace(/\{(\w+)\}/g, (whole, name) => params[name] === void 0 ? whole : String(params[name]));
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
    const slotsOf = (text2) => {
      const names = [];
      for (const match of String(text2).matchAll(/\[([^\]]+)\]/g)) {
        names.push(match[1]);
      }
      return names.join(",");
    };
    const warned = /* @__PURE__ */ new Set();
    const checked = (text2, translated) => {
      if (!text2.includes("[") || slotsOf(text2) === slotsOf(translated)) {
        return translated;
      }
      if (!warned.has(text2)) {
        warned.add(text2);
        console.warn(`[l10n] \u8BD1\u6587\u91CC\u53C2\u6570\u7684\u5148\u540E\u548C\u539F\u6587\u4E0D\u4E00\u6837\uFF0C\u5148\u7528\u539F\u6587\uFF1A\u300C${text2}\u300D\u2192\u300C${translated}\u300D`);
      }
      return text2;
    };
    return (text2) => {
      const locale = localeNow();
      const exact = tables[locale];
      if (exact && typeof exact[text2] === "string") {
        return checked(text2, exact[text2]);
      }
      if (locale.startsWith("zh")) {
        return text2;
      }
      const language = tables[locale.split("-")[0]];
      if (language && typeof language[text2] === "string") {
        return checked(text2, language[text2]);
      }
      const english = tables.en;
      return english && typeof english[text2] === "string" ? checked(text2, english[text2]) : text2;
    };
  }

  // lighting/src/assets/icon.svg.js
  var icon_namespaceObject = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MCIgaGVpZ2h0PSI0MCIgdmlld0JveD0iMCAwIDQwIDQwIj48cGF0aCBkPSJNMTIuNTAwIDE5aDE1TDM2IDM1SDR6IiBmaWxsPSIjRkZDOTREIiBvcGFjaXR5PSIuNSIvPjxwYXRoIGQ9Ik0yMCA0djQiIHN0cm9rZT0iI0ZGQjUyRSIgc3Ryb2tlLXdpZHRoPSI0IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48cGF0aCBkPSJNOCAxOUM4IDEyIDEzIDcuNTAwIDIwIDcuNTAwUzMyIDEyIDMyIDE5WiIgZmlsbD0iI0ZGQjUyRSIgc3Ryb2tlPSIjRkZCNTJFIiBzdHJva2Utd2lkdGg9IjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNMTUuNTAwIDIwYTQuNTAwIDQuNTAwIDAgMCAwIDkgMHoiIGZpbGw9IiNGRkYzQzQiLz48L3N2Zz4=";

  // lighting/src/assets/cover.svg.js
  var cover_namespaceObject = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI2MDAiIGhlaWdodD0iMzcyIiB2aWV3Qm94PSIwIDAgNjAwIDM3MiI+CiAgPHRpdGxlPmxpZ2h0aW5nLWNvdmVyPC90aXRsZT4KICA8ZGVmcz4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iYmciIHgxPSIwIiB5MT0iMCIgeDI9IjEiIHkyPSIxIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwIiBzdG9wLWNvbG9yPSIjNUY2Q0VCIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzFFMjI2MyIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iYmVhbSIgeDE9IjAiIHkxPSIwIiB4Mj0iMCIgeTI9IjEiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiNGRkUzOEEiIHN0b3Atb3BhY2l0eT0iLjg1Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iI0ZGRTM4QSIgc3RvcC1vcGFjaXR5PSIuMTYiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9InNoYWRlIiB4MT0iMCIgeTE9IjAiIHgyPSIxIiB5Mj0iMCI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCIgc3RvcC1jb2xvcj0iI0ZGRkZGRiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiNCQ0M1RkEiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8cmFkaWFsR3JhZGllbnQgaWQ9ImJhbGwiIGN4PSIuMzIiIGN5PSIuMjUiIHI9Ii44NSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCIgc3RvcC1jb2xvcj0iI0ZGQzJCQiIvPgogICAgICA8c3RvcCBvZmZzZXQ9Ii40NSIgc3RvcC1jb2xvcj0iI0ZGN0E3NiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiNBNjMyNjMiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgPC9kZWZzPgogIDxyZWN0IHdpZHRoPSI2MDAiIGhlaWdodD0iMzcyIiBmaWxsPSJ1cmwoI2JnKSIvPgogIDxjaXJjbGUgY3g9IjUwMCIgY3k9IjYwIiByPSIxNzAiIGZpbGw9IiNGRkZGRkYiIG9wYWNpdHk9Ii4wNyIvPgogIDxjaXJjbGUgY3g9IjkwIiBjeT0iMzQwIiByPSIxNDAiIGZpbGw9IiMwMDAwMDAiIG9wYWNpdHk9Ii4xIi8+CiAgPGVsbGlwc2UgY3g9IjMwMCIgY3k9IjI4OCIgcng9IjE3OCIgcnk9IjMyIiBmaWxsPSIjRkZFMzhBIiBvcGFjaXR5PSIuMyIvPgogIDxwYXRoIGQ9Ik0yNDYgMTE2SDM1NEw0NzggMjg4QTE3OCAzMiAwIDAgMSAxMjIgMjg4WiIgZmlsbD0idXJsKCNiZWFtKSIvPgogIDxwYXRoIGQ9Ik0yMDYgMjY4TDI1MCAyOTBMMTc2IDMwNkwxMjggMjg4WiIgZmlsbD0iIzFFMjI2MyIgb3BhY2l0eT0iLjQyIi8+CiAgPGVsbGlwc2UgY3g9IjQwNiIgY3k9IjI5MSIgcng9IjQ2IiByeT0iMTAiIGZpbGw9IiMxRTIyNjMiIG9wYWNpdHk9Ii40MiIvPgogIDxwYXRoIGQ9Ik0yNTAgMTkwTDI5NCAyMTFMMjUwIDIzMkwyMDYgMjExWiIgZmlsbD0iI0ZGRjRDRiIvPgogIDxwYXRoIGQ9Ik0yMDYgMjExTDI1MCAyMzJWMjkwTDIwNiAyNjhaIiBmaWxsPSIjQzk2ODNGIi8+CiAgPHBhdGggZD0iTTI5NCAyMTFMMjUwIDIzMlYyOTBMMjk0IDI2OFoiIGZpbGw9IiNGRkIyNEEiLz4KICA8Y2lyY2xlIGN4PSIzNjAiIGN5PSIyNjAiIHI9IjMyIiBmaWxsPSJ1cmwoI2JhbGwpIi8+CiAgPHBhdGggZD0iTTMwMCAwVjUyIiBzdHJva2U9IiNGRkZGRkYiIHN0cm9rZS13aWR0aD0iNiIvPgogIDxjaXJjbGUgY3g9IjMwMCIgY3k9IjExOCIgcj0iMjAiIGZpbGw9IiNGRkY2RDYiLz4KICA8cmVjdCB4PSIyODQiIHk9IjQ0IiB3aWR0aD0iMzIiIGhlaWdodD0iMjIiIHJ4PSI4IiBmaWxsPSIjOEU5OUYyIi8+CiAgPHBhdGggZD0iTTIzMiAxMThDMjMyIDgyIDI2MiA1OCAzMDAgNThTMzY4IDgyIDM2OCAxMThaIiBmaWxsPSJ1cmwoI3NoYWRlKSIgc3Ryb2tlPSJ1cmwoI3NoYWRlKSIgc3Ryb2tlLXdpZHRoPSI2IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+Cjwvc3ZnPgo=";

  // lighting/src/constants.js
  var EXTENSION_ID = "gandiLighting";
  var EXTENSION_NAME = "Gandi \u5149\u7167";
  var ICON_DATA_URI = icon_namespaceObject;
  var COVER_DATA_URI = cover_namespaceObject;

  // core/src/block-palette.js
  var variantFor = (t) => (opcode, label, text2, slots) => ({
    opcode,
    label: t(label),
    text: t(text2),
    ...slots && { slots }
  });
  var eventOutputs = (names, tooltip) => ({
    tooltip,
    expandable: {
      slot: [{ name: "PARAM", type: "ccw_hat_parameter", defaultValue: names }],
      min: 0,
      start: 0,
      max: names.length,
      between: " "
    }
  });

  // core/src/shader-check.js
  var SHADER_LIMIT = 8192;
  var FOR_OK = /^for\s*\(\s*int\s+([A-Za-z_]\w*)\s*=\s*-?\d+\s*;\s*\1\s*(<|<=)\s*(\d+)\s*;\s*(?:\1\s*\+\+|\+\+\s*\1|\1\s*\+=\s*[1-9]\d*)\s*\)/;
  var lintUserShader = (code, entry, entryText) => {
    const text2 = String(code ?? "");
    if (text2.length > SHADER_LIMIT) return { line: 1, message: `\u7740\u8272\u5668\u6700\u957F ${SHADER_LIMIT / 1024}KB` };
    const lines = text2.split("\n");
    const bare = text2.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, "");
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
  var shaderProblemText = (problems) => (problems || []).map((p) => `\u7B2C ${p.line} \u884C\uFF1A${p.message}`).join("\uFF1B");
  var isShaderCode = (text2) => /[\n;{]/.test(text2);
  var fileOf = (runtime, name) => {
    const gandi = runtime?.gandi;
    return gandi?.findAssetByPath?.(name) || gandi?.findAssetByPath?.(name + ".glsl") || null;
  };
  var textOf = (file) => {
    const asset = file.asset;
    return typeof asset === "string" ? asset : String(asset?.decodeText?.() ?? "");
  };
  var shaderSource = (runtime, value) => {
    const text2 = String(value ?? "").trim();
    if (!text2) return { code: "", file: null };
    if (isShaderCode(text2)) return { code: text2, file: null };
    const file = fileOf(runtime, text2);
    if (!file) throw Error("\u627E\u4E0D\u5230\u7740\u8272\u5668\u6587\u4EF6\uFF1A" + text2);
    return { code: textOf(file), file: text2 };
  };
  var shaderFileChanged = (runtime, name, holder) => {
    const file = fileOf(runtime, name);
    if (!file || holder.shaderAssetId === file.assetId) return null;
    const first = holder.shaderAssetId === void 0;
    holder.shaderAssetId = file.assetId;
    return first ? null : textOf(file);
  };
  var shaderFileMenu = (runtime) => {
    const gandi = runtime?.gandi, files = (gandi?.assets || []).filter((file) => String(file.dataFormat).toLowerCase() === "glsl");
    const items = files.map((file) => {
      const path = gandi.pathOf ? gandi.pathOf(file) : `${file.name}.${file.dataFormat}`;
      return { text: path, value: path };
    });
    return items.length ? items : [{ text: "", value: "" }];
  };
  var QUARANTINE_KEY = "gandi.particles.shaderQuarantine";
  var hashCode = (text2) => {
    let h = 2166136261;
    for (let i = 0; i < text2.length; i++) {
      h ^= text2.charCodeAt(i);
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
    const at = name.lastIndexOf(SEP);
    return at > 0 ? name.slice(0, at) : "";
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
    const at = costume.lastIndexOf(SEP);
    const folder = at > 0 ? costume.slice(0, at) : "";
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
  var costumeDataCache = /* @__PURE__ */ new WeakMap();
  var objectDataForCostume = (target, costume, ns, defaults = EMPTY_OBJ) => {
    const s = storeOf(target);
    if (!s || !costume) {
      return defaults === EMPTY_OBJ ? EMPTY_OBJ : Object.freeze({ ...defaults });
    }
    const full = fullNameOfCostume(costume);
    const v = storeVersionOf(target);
    let map = costumeDataCache.get(s);
    if (!map) {
      map = /* @__PURE__ */ new Map();
      costumeDataCache.set(s, map);
    }
    const key = `${ns}\0${full}`;
    const hit = map.get(key);
    if (hit && hit.v === v && hit.defaults === defaults) {
      return hit.value;
    }
    const id = objectIdOf(s.marks ?? NO_MARKS, full);
    const at = full.lastIndexOf(SEP);
    const folder = at > 0 ? full.slice(0, at) : "";
    const out = { ...defaults, ...s.objects?.[id]?.data?.[ns] ?? EMPTY_OBJ };
    let cur = id;
    const rest = id === "" ? folder : folder.slice(id.length + SEP.length);
    for (const part of rest ? rest.split(SEP) : []) {
      cur = cur ? `${cur}${SEP}${part}` : part;
      const one = s.objects?.[cur]?.data?.[ns];
      if (one) {
        Object.assign(out, one);
      }
    }
    const own = s.costumes?.[full]?.data?.[ns];
    if (own) {
      Object.assign(out, own);
    }
    const value = Object.freeze(out);
    map.set(key, { v, defaults, value });
    return value;
  };
  var sceneViewOf = (runtime, stage) => {
    const scene = (stage ?? runtime?.getTargetForStage?.())?.extensionStorage?.[STORE_KEY]?.scene;
    const raw = scene?.world?.view ?? scene?.lighting?.view ?? scene?.physicsWorld?.view;
    if (raw === "top" || raw === "topdown") {
      return "topdown";
    }
    return raw === "oblique" ? "oblique" : "side";
  };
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
    const at = String(costumeName || "").lastIndexOf("//");
    const folder = at > 0 ? String(costumeName).slice(0, at) : "";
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
    const text2 = String(value ?? "").trim();
    let m = /^#?([0-9a-f]{6})$/i.exec(text2);
    if (m && (text2.startsWith("#") || /[a-f]/i.test(m[1]))) {
      return `#${m[1].toLowerCase()}`;
    }
    m = /^#([0-9a-f]{3})$/i.exec(text2);
    if (m) {
      return `#${m[1].split("").map((c) => c + c).join("").toLowerCase()}`;
    }
    if (/^\d+$/.test(text2)) {
      return `#${(Number(text2) & 16777215).toString(16).padStart(6, "0")}`;
    }
    return null;
  };
  var hexToRgb = (hex) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) {
      return [1, 1, 1];
    }
    const n = parseInt(m[1], 16);
    return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
  };
  var rgbToHex = (rgb) => `#${rgb.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("")}`;

  // core/src/targets.js
  var explicitTarget = (runtime, value) => (runtime.gandiTargetKind?.(value) ?? "auto") !== "auto";
  var literalResource = (value) => typeof value === "string" && value.startsWith("resource:");
  var resourceValue = (runtime, name) => explicitTarget(runtime, name) || literalResource(name) ? "resource:" + name : name;
  var resourceName = (value) => literalResource(value) ? value.slice("resource:".length) : value;
  var singleTarget = (runtime, value, self) => {
    if (value == null || value === "") return null;
    if (runtime.resolveGandiTarget) return runtime.resolveGandiTarget(value, self);
    return runtime.getSpriteTargetByName?.(String(value)) ?? null;
  };
  var selectedTargets = (runtime, value, self) => {
    if (value == null || value === "") return [];
    if (runtime.resolveGandiTargets) return runtime.resolveGandiTargets(value, self);
    const target = singleTarget(runtime, value, self);
    return target ? [target] : [];
  };
  function markActorBlocks(blocks, byOwner) {
    for (const block of blocks) {
      if (!block.opcode || block.blockType === "hat" || block.arguments?.TARGET) continue;
      if (block.filter?.includes("sprite") || byOwner(block)) block.targetable = true;
    }
  }
  var reservedNames = /* @__PURE__ */ new Set(["_all_", "_any_", "_myself_", "_original_", "_mouse_", "_world_", "\u4E16\u754C", "\u4EFB\u610F\u7269\u4F53", "\u4EFB\u610F\u6DB2\u4F53"]);
  function appendSprites(runtime, list, label, include) {
    const values = new Set(list.map((item) => item.value));
    const targets = runtime.scenes?.editingPanelTargets?.() ?? runtime.targets ?? [];
    for (const target of targets) {
      if (target.isStage || target.isOriginal === false) continue;
      const name = target.getName?.() ?? target.sprite?.name;
      if (!name) continue;
      const escape = runtime.gandiTargetKind && (label || reservedNames.has(name) || explicitTarget(runtime, name));
      const value = escape ? "name:" + name : name;
      if (values.has(value) || include && !include(target)) continue;
      list.push({ text: label ? label + " \xB7 " + name : name, value });
      values.add(value);
    }
    return list;
  }

  // lighting/src/styles.js
  var STYLE_KEYS = Object.freeze([
    "ambientColor",
    "ambientIntensity",
    "skyColor",
    "skyIntensity",
    "sun",
    "sunColor",
    "sunIntensity",
    "sunDirection",
    "sunElevation",
    "exposure",
    "bloom",
    "mist",
    "vignette",
    "saturation",
    "contrast",
    "warmth",
    "film"
  ]);
  var STYLE_COLOR_KEYS = Object.freeze(["ambientColor", "skyColor", "sunColor"]);
  var STYLE_SWITCH_KEYS = Object.freeze(["sun", "film"]);
  var SCENE_STYLES = [
    {
      id: "plain",
      label: "\u539F\u6837",
      patch: {
        ambientColor: "#ffffff",
        ambientIntensity: 100,
        skyColor: "#000000",
        skyIntensity: 0,
        sun: false,
        exposure: 100,
        bloom: 40,
        mist: 0,
        vignette: 0,
        saturation: 100,
        contrast: 100,
        warmth: 0,
        film: false
      }
    },
    {
      id: "day",
      label: "\u6674\u5929",
      patch: {
        ambientColor: "#f4f1ea",
        ambientIntensity: 78,
        skyColor: "#bcd9ff",
        skyIntensity: 30,
        sun: true,
        sunColor: "#fff0d2",
        sunIntensity: 45,
        sunDirection: -40,
        sunElevation: 38,
        exposure: 100,
        bloom: 35,
        mist: 0,
        vignette: 12,
        saturation: 106,
        contrast: 104,
        warmth: 6,
        film: false
      }
    },
    {
      id: "dusk",
      label: "\u9EC4\u660F",
      patch: {
        ambientColor: "#7a6290",
        ambientIntensity: 58,
        skyColor: "#ffb27a",
        skyIntensity: 45,
        sun: true,
        sunColor: "#ff8c4d",
        sunIntensity: 70,
        sunDirection: 72,
        sunElevation: 14,
        exposure: 104,
        bloom: 80,
        mist: 20,
        vignette: 32,
        saturation: 112,
        contrast: 108,
        warmth: 28,
        film: false
      }
    },
    {
      id: "night",
      label: "\u6708\u591C",
      patch: {
        ambientColor: "#34416f",
        ambientIntensity: 34,
        skyColor: "#7fa0e8",
        skyIntensity: 40,
        sun: true,
        sunColor: "#a9c1ff",
        sunIntensity: 22,
        sunDirection: -35,
        sunElevation: 42,
        exposure: 108,
        bloom: 100,
        mist: 30,
        vignette: 40,
        saturation: 94,
        contrast: 108,
        warmth: -12,
        film: false
      }
    },
    {
      id: "cave",
      label: "\u6D1E\u7A74",
      patch: {
        ambientColor: "#1c2030",
        ambientIntensity: 16,
        skyColor: "#40587f",
        skyIntensity: 18,
        sun: false,
        exposure: 112,
        bloom: 110,
        mist: 40,
        vignette: 52,
        saturation: 100,
        contrast: 112,
        warmth: 8,
        film: false
      }
    },
    {
      id: "neon",
      label: "\u9713\u8679",
      patch: {
        ambientColor: "#241a40",
        ambientIntensity: 24,
        skyColor: "#ff4fd8",
        skyIntensity: 28,
        sun: false,
        exposure: 110,
        bloom: 140,
        mist: 45,
        vignette: 40,
        saturation: 124,
        contrast: 112,
        warmth: -6,
        film: false
      }
    },
    {
      id: "dungeon",
      label: "\u5730\u7262",
      patch: {
        ambientColor: "#2a1c12",
        ambientIntensity: 18,
        skyColor: "#6b4424",
        skyIntensity: 14,
        sun: false,
        exposure: 110,
        bloom: 95,
        mist: 35,
        vignette: 55,
        saturation: 96,
        contrast: 114,
        warmth: 32,
        film: false
      }
    },
    {
      id: "cinema",
      label: "\u7535\u5F71",
      patch: {
        ambientColor: "#b9c2da",
        ambientIntensity: 46,
        skyColor: "#8fb0ff",
        skyIntensity: 25,
        sun: true,
        sunColor: "#ffe2b8",
        sunIntensity: 40,
        sunDirection: 55,
        sunElevation: 26,
        exposure: 100,
        bloom: 60,
        mist: 15,
        vignette: 40,
        saturation: 104,
        contrast: 106,
        warmth: 10,
        film: true
      }
    }
  ];
  var findStyle = (key, custom) => {
    const text2 = String(key ?? "").trim();
    if (!text2) {
      return null;
    }
    const list = Array.isArray(custom) ? custom.filter((s) => s && typeof s === "object") : [];
    const asStyle = (own) => ({
      id: String(own.id ?? own.name),
      label: String(own.name ?? own.id),
      patch: own.values && typeof own.values === "object" ? own.values : {}
    });
    const byId = SCENE_STYLES.find((s) => s.id === text2);
    if (byId) {
      return byId;
    }
    const ownById = list.find((s) => String(s.id) === text2);
    if (ownById) {
      return asStyle(ownById);
    }
    const byName = SCENE_STYLES.find((s) => s.label === text2);
    if (byName) {
      return byName;
    }
    const ownByName = list.find((s) => s.name === text2);
    return ownByName ? asStyle(ownByName) : null;
  };
  var styleNameTaken = (name, custom, exceptId) => {
    const text2 = String(name ?? "").trim();
    if (!text2) {
      return true;
    }
    if (SCENE_STYLES.some((s) => s.id === text2 || s.label === text2)) {
      return true;
    }
    const list = Array.isArray(custom) ? custom.filter((s) => s && typeof s === "object") : [];
    return list.some((s) => String(s.id) !== String(exceptId ?? "") && (s.name === text2 || String(s.id) === text2));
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
    const merged = (target, base, itemId) => {
      const o = overrides.get(target);
      if (!o || o.objectId !== objectIdOfTarget(target)) {
        return base;
      }
      return { ...base, ...o.all, ...o.byItem[itemId] || {} };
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
    const dataFor = (target, itemId = "") => itemsFor(target).find((it) => it.id === itemId) ?? { ...spec.defaults, id: itemId };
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
      for (const itemId of had.pose.keys()) {
        guarded(spec.remove, target, { objectId: had.objectId, itemId });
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
          for (const itemId of [...now.pose.keys()]) {
            if (!items.some((it) => it.id === itemId)) {
              spec.remove(target, { objectId, itemId });
              now.pose.delete(itemId);
            }
          }
        }
        const dir = target.direction;
        for (const it of items) {
          const base = anchorOf(target, it.anchor || "") ?? ORIGIN2;
          const at = localOnStage(target, { x: base.x + Number(it.dx || 0), y: base.y + Number(it.dy || 0) });
          const pose = now.pose.get(it.id);
          const fresh = !pose;
          if (fresh || changed) {
            applies++;
          }
          try {
            spec.apply(target, it, at, { objectId, itemId: it.id, fresh, changed: fresh || changed, hidden, step: stepNo });
          } catch (error) {
            report(error);
            continue;
          }
          if (fresh) {
            now.pose.set(it.id, { x: at.x, y: at.y, dir });
          } else if (Math.abs(pose.x - at.x) >= 0.5 || Math.abs(pose.y - at.y) >= 0.5 || pose.dir !== dir) {
            pose.x = at.x;
            pose.y = at.y;
            pose.dir = dir;
            if (spec.move) {
              spec.move(target, it.id, at, { objectId, data: it, hidden });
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
      override(target, patch, itemId) {
        const objectId = objectIdOfTarget(target);
        let o = overrides.get(target);
        if (!o || o.objectId !== objectId) {
          o = { objectId, all: {}, byItem: {} };
          overrides.set(target, o);
        }
        overridden.add(target);
        if (itemId === void 0 || itemId === null) {
          for (const [key, value] of Object.entries(patch)) {
            if (value === void 0) {
              delete o.all[key];
            } else {
              o.all[key] = value;
            }
          }
        } else {
          o.byItem[itemId] = { ...o.byItem[itemId] || {}, ...patch };
        }
        bumpOv(target);
      },
      clearOverride(target, itemId) {
        if (itemId === void 0 || itemId === null) {
          dropOverride(target);
        } else {
          const o = overrides.get(target);
          if (o) {
            delete o.byItem[itemId];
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

  // lighting/src/rig.js
  var DATA_VERSION = 2;
  var LIGHT_NS = "light";
  var LIGHT_DEFAULTS = {
    on: true,
    name: "",
    anchor: "",
    dx: 0,
    // 相对挂点的偏移（本地坐标，y 向下）
    dy: 0,
    type: "point",
    // point | spot（以后只加值）
    lightGroup: "",
    // 空组照亮所有对象，有组名时只照亮接收该组的对象
    color: "#ffc27a",
    intensity: 140,
    // %，滑条 0–600
    radius: 200,
    // 范围
    falloff: 1,
    // 衰减：0 铺满 … 4 很集中
    halo: 60,
    // %：空气里的光晕；聚光是光柱
    height: 80,
    // 横版是离后墙多远，俯视是离地多高；越低，边缘的明暗越强
    shadows: true,
    // 影子：被挡光的东西挡住
    shadowSoftness: 100,
    // 影子柔和 %：发光体本身有多大，越大影子的边越柔（100 = 10 个舞台单位）
    direction: 0,
    // 聚光的朝向：相对角色面朝的方向偏多少度
    angle: 50,
    softness: 12,
    flicker: "none",
    // none | fire | breathe | pulse
    flickerSpeed: 100,
    // %
    flickerAmount: 100,
    // %：0 就是不闪
    whenHidden: "off"
    // 角色隐藏时：off 熄灭 | keep 照常亮（看不见的打光角色）
  };
  var SCENE_LIGHT_DEFAULTS = (() => {
    const { anchor, dx, dy, whenHidden, ...rest } = LIGHT_DEFAULTS;
    return { ...rest, x: 0, y: 0, direction: 180 };
  })();
  var MATERIAL_NS = "lighting";
  var MATERIAL_DEFAULTS = {
    lightGroups: [],
    // [组名, 接收百分比] 列表
    receive: 100,
    // 受光 %：0 就是不受光，保持原样
    receiveLights: 100,
    // 受灯光 %：远景调低，只吃环境光和日月光，不被前景的火把照亮
    emission: 0,
    // 自发光 %：黑暗里也亮，超过 100 会泛光
    relief: 100,
    // 立体感 %：边缘被侧光照亮 / 背光变暗的程度；有法线贴图时就是贴图的强度
    surface: "auto",
    // auto 旧行为 | flat 平面 | normal 只用法线贴图 | bevel 只用自动浮雕
    bevel: -1,
    // -1 继承场景，0 禁用自动浮雕
    specular: -1,
    // -1 继承场景，0 哑光
    normalMap: "",
    // 法线贴图（data URL，以后可以是资源引用）。一般写在某一张造型那一层
    normalFlipY: false,
    // 绿通道朝下的法线贴图（DirectX 习惯）
    shadow: "pixel",
    // 受阴影：pixel 逐像素 | whole 整个角色取一个值 | none 不受阴影
    cast: "auto",
    // 挡光：auto 自动 | wall 墙体 | object 物体 | none 不挡（见 occluders.js 的 castOf）
    shape: "auto",
    // 挡光的形状：auto 造型轮廓 | hull 碰撞体 | costume 造型轮廓
    lift: 0,
    // 离地（俯视）或离后墙（横版）多远：0 贴着；越远，影子越大越偏越柔
    height: 0,
    // 自己多高（俯视）或多厚（横版、斜俯视里立着的）：0 按默认
    stand: "auto"
    // 斜俯视里立着还是躺着：auto 挡光的算立着 | upright | flat
  };
  var SCENE_NS = "lighting";
  var SCENE_DEFAULTS = {
    on: true,
    style: "plain",
    ambientColor: "#ffffff",
    ambientIntensity: 100,
    skyColor: "#000000",
    skyIntensity: 0,
    sun: false,
    sunColor: "#fff0d2",
    sunIntensity: 50,
    sunDirection: -40,
    // 光从哪个方向来（Scratch 角度：0 上，90 右）
    sunElevation: 35,
    // 离地平线的高度，度
    sunShadows: true,
    // 日月光有没有影子
    sunShadowSoftness: 100,
    // 日月光的影子柔和 %（100 = 2°），和灯的同一把尺子
    exposure: 100,
    bloom: 40,
    mist: 0,
    // 雾气：灯照到的空气也微微发亮
    vignette: 0,
    saturation: 100,
    contrast: 100,
    warmth: 0,
    film: false,
    relief: 100,
    bevel: 5,
    // 自动浮雕的采样距离（舞台单位），0 关闭，保留手绘法线
    specular: 35,
    // 边缘高光强度 %
    quality: "balanced",
    // performance | balanced | quality
    lights: Object.freeze([]),
    // 场景里摆的灯：{v, id, name, x, y, 其余同 SCENE_LIGHT_DEFAULTS}
    styles: Object.freeze([])
    // 自己存的风格：{v, id, name, values}
  };
  var PARTICLE_LIGHTS = { performance: 8, balanced: 32, quality: 64 };
  var flickerGain = (mode, t, speed = 100, amount = 100) => {
    const k = Number.isFinite(Number(amount)) ? Math.max(0, Number(amount)) / 100 : 1;
    if (k === 0 || !mode || mode === "none") {
      return 1;
    }
    const s = t * (Number.isFinite(Number(speed)) ? Math.max(0, Number(speed)) / 100 : 1);
    let gain;
    switch (mode) {
      case "fire":
        gain = 0.84 + 0.08 * Math.sin(s * 17.3) + 0.05 * Math.sin(s * 43.7) + 0.03 * Math.sin(s * 7.1);
        break;
      case "breathe":
        gain = 0.72 + 0.28 * (0.5 + 0.5 * Math.sin(s * 2.2));
        break;
      case "pulse":
        gain = 0.55 + 0.45 * Math.pow(0.5 + 0.5 * Math.sin(s * 3.6), 3);
        break;
      default:
        return 1;
    }
    return Math.max(0, 1 - (1 - gain) * k);
  };
  var spotDirection = (target, d) => {
    const offset = Number(d.direction || 0);
    const style = target.rotationStyle;
    if (style === "don't rotate") {
      return 90 + offset;
    }
    if (style === "left-right") {
      return target.direction < 0 ? -(90 + offset) : 90 + offset;
    }
    return target.direction + offset;
  };
  function createLightRig(runtime, lighting) {
    const idOf = (target, itemId) => `rig:${target.id}:${itemId}`;
    const place = (target, d, at) => {
      lighting.setLight(idOf(target, d.id), { target, data: d, x: at.x, y: at.y });
    };
    return createRigSync(runtime, {
      ns: LIGHT_NS,
      defaults: LIGHT_DEFAULTS,
      many: true,
      manual: true,
      active: () => true,
      hiddenPolicy: (d) => d.whenHidden === "keep" ? "keep" : "remove",
      apply(target, d, at, { changed }) {
        if (changed) {
          place(target, d, at);
        }
      },
      move(target, itemId, at, { data }) {
        place(target, data, at);
      },
      remove(target, { itemId }) {
        lighting.removeLight(idOf(target, itemId));
      }
    });
  }
  var rigLightKey = (target, itemId) => `rig:${target.id}:${itemId}`;
  var canvasOf = (target) => target.isOriginal === false ? void 0 : target.getCustomState?.("CCW.CanvasV2")?.drawableID;
  var groupWeights = (data) => {
    const weights = /* @__PURE__ */ new Map();
    if (Array.isArray(data)) {
      for (const pair of data) {
        if (!Array.isArray(pair) || typeof pair[0] !== "string") continue;
        const name = pair[0].trim();
        const value = Number(pair[1]);
        if (name && Number.isFinite(value) && value > 0) weights.set(name, Math.min(value, 100));
      }
    }
    return weights;
  };
  function createMaterialRig(runtime, lighting) {
    const applied = /* @__PURE__ */ new WeakMap();
    return createRigSync(runtime, {
      ns: MATERIAL_NS,
      defaults: MATERIAL_DEFAULTS,
      manual: true,
      active: () => true,
      // 隐藏的角色不画，材质留着不碍事；拆了再建反而要重交一遍法线贴图
      hiddenPolicy: "keep",
      apply(target, d, at, { changed }) {
        const key = `${d.receive}|${d.relief}|${d.emission}|${d.receiveLights}|${d.cast}|${d.shape}|${d.lift}|${d.height}|${d.surface}|${d.bevel}|${d.specular}|${d.stand}|${d.shadow}|${d.normalFlipY}|${target.drawableID}|${target.currentCostume}|${storeVersionOf(target)}|${String(d.normalMap || "").length}`;
        const canvas = canvasOf(target);
        const last = applied.get(target);
        const layers = target.tilemapState?.entries;
        if (!changed && last && last.key === key && last.canvas === canvas && last.layers === layers && last.surfaces === d.layerSurfaces) {
          return;
        }
        applied.set(target, { key, canvas, layers, surfaces: d.layerSurfaces });
        lighting.setMaterial(target, d);
      },
      remove(target) {
        applied.delete(target);
        lighting.setMaterial(target, null);
      }
    });
  }

  // lighting/src/normalmap.js
  var MAX_SIDE = 1024;
  var fitSize = (w, h, max = MAX_SIDE) => {
    const k = Math.min(1, max / Math.max(w, h, 1));
    return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
  };
  var blur = (src, w, h, r) => {
    if (r < 1) {
      return src;
    }
    const tmp = new Float32Array(src.length);
    const pass = (from, to, horizontal) => {
      const span = r * 2 + 1;
      for (let line = 0; line < (horizontal ? h : w); line++) {
        let sum = 0;
        const at = (i) => horizontal ? from[line * w + Math.min(w - 1, Math.max(0, i))] : from[Math.min(h - 1, Math.max(0, i)) * w + line];
        for (let i = -r; i <= r; i++) {
          sum += at(i);
        }
        const n = horizontal ? w : h;
        for (let i = 0; i < n; i++) {
          to[horizontal ? line * w + i : i * w + line] = sum / span;
          sum += at(i + r + 1) - at(i - r);
        }
      }
    };
    pass(src, tmp, true);
    pass(tmp, src, false);
    return src;
  };
  var heightToNormals = (height, w, h, strength = 2) => {
    const out = new Uint8ClampedArray(w * h * 4);
    const at = (x, y) => height[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
        const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
        let nx = -gx * strength;
        let ny = gy * strength;
        let nz = 1;
        const len = Math.sqrt(nx * nx + ny * ny + 1);
        nx /= len;
        ny /= len;
        nz /= len;
        const o = (y * w + x) * 4;
        out[o] = Math.round((nx * 0.5 + 0.5) * 255);
        out[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        out[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        out[o + 3] = 255;
      }
    }
    return out;
  };
  var normalsFromImage = (image, opts = {}) => {
    const { width: w, height: h, data } = image;
    const bevel = Math.max(1, Math.round(opts.bevel ?? Math.max(w, h) / 40));
    const detail = opts.detail ?? 0.35;
    const alpha = new Float32Array(w * h);
    const lum = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const a = data[i * 4 + 3] / 255;
      alpha[i] = a;
      lum[i] = a > 0 ? (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255 : 0;
    }
    const dome = blur(blur(blur(alpha.slice(), w, h, Math.ceil(bevel / 2)), w, h, Math.ceil(bevel / 2)), w, h, Math.ceil(bevel / 2));
    const soft = blur(lum.slice(), w, h, 1);
    const height = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      height[i] = Math.min(1, dome[i] * 1.6) * alpha[i] + soft[i] * detail * alpha[i];
    }
    return heightToNormals(height, w, h, opts.strength ?? Math.max(1.5, bevel / 3));
  };
  var encodeMap = (rgba, w, h) => {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const c2d = canvas.getContext("2d");
    c2d.putImageData(new ImageData(rgba, w, h), 0, 0);
    const webp = canvas.toDataURL("image/webp", 0.92);
    return webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/png");
  };
  var imagePixels = (img, max = MAX_SIDE, scale = 1) => {
    const size = fitSize((img.naturalWidth || img.width) * scale, (img.naturalHeight || img.height) * scale, max);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const c2d = canvas.getContext("2d", { willReadFrequently: true });
    c2d.drawImage(img, 0, 0, size.width, size.height);
    return c2d.getImageData(0, 0, size.width, size.height);
  };
  var loadImage = (url) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("\u56FE\u7247\u8BFB\u4E0D\u51FA\u6765"));
    img.src = url;
  });
  var decoded = /* @__PURE__ */ new Map();
  var decodeMap = (url) => {
    let job = decoded.get(url);
    if (!job) {
      job = fetch(url).then((r) => r.blob()).then((blob) => createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" }));
      decoded.set(url, job);
      job.catch(() => decoded.delete(url));
      if (decoded.size > 256) {
        decoded.delete(decoded.keys().next().value);
      }
    }
    return job;
  };

  // lighting/src/assets/thumbs.js
  var THUMBS = {
    presets: {
      torch: "data:image/webp;base64,UklGRuYFAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDgg+AMAABAeAJ0BKpAAkAA+eTiYSaSjMqqk0VqqUA8JZQb458LKGKOKa4MPoCD9hQdrR2KfWDxBYCDav91qzBoo0P5MW9sBlu3nrj1j6srZuzzG5af6gfQ/xO45toWhtVMLE4GiKS+OoYbMed+EMz4sawlmCEvZwAC9l7guHBbsKqR0qI/Mn4G2epQBvE0+0SnDN2k8hegxB1Jv9hDPpf9YoqDFfYfEQQwCDaeRN1dVkjM09nWkU6Q6+qDr9Nz2GJUMkrtaax7vbsQ7sfgs2x5rTfSR0EQqP1AIcxwo9dE1HMC42aKzRmcKxxIiMhmsFLwhJgt8E8U3EAWfd7gwAAD+4xlkT2Nh6Cf/Wrzl0Ktb/xQ4UYsyPVfAJag53jnQyypghTo3fV+C+f2oo4OqodSmwpwaHjWt/H+UwxBO2wJsHdttRCVXBAFMGouBc99cwnbO8gGF3YHo+gkow9/DpKK4MQ39ScFJn6VUGndfrSCrnMhdtsWeIs4zBzyeEUcriNK6136MVvnTebeiN66z1wK4K3mI6kXH0V0IXrQsQNepSeV8kxvy1HwbFv4k/4vpCd6oAnQBWW1qlFCKbnWYeYLPSRqD8q97N/ATwz8mOUQLUI6+PaGsLAdSlXi6YTP3O+sVG+rF44kb6cwlM1UwoBLaebp7e8mPBbuFVwav4oILp1oBSlDgZ9S+4ZTWZxIniBZpDP0uJEOQkDPeTBvky3ZUslg0xtOiMV+ns7AwXAsD+inrzuJS4BbU+j9RVhcYoxnxH6xATVW/jNJw8J+wHj9Z4UGQZc/Bv/sQrocA/p/lE94OAJuM7unRKQkgJWTIKz09qUAaiEudwdeMuNOSUgjR66iu9q96KGXqtuguw3bXVu9GynfSiHyIrGbqF+mzA9XQVqBi3Kk3O83rLPkzdYcrCg8wdrUNQaztTRcEZOLAKAZSMLp5pklAGzmSGs1wz4XmKj5S3fOQVgWlMT1JxxftzB2RXpAuV89/R59OeoY7AUoZnqQBI+kwyN+rcIlzLWmBuS0GC/JGvz4BaMbaxgNuXC+GzQktVjTt+6wtaQ6mt+xdt26oXP8qMbQpbyg8Gz84FHf8Jx1kmX3vydL1fxOg4iaDFlmNyeZmrapOSt6VYhwZGOTr39MgY9SKTd7VRMtN4QVSZeWergDAod3SwK65Yb3fcxH45yndEP15v0h6zhJ/DgP55n/2BVoHUeElsX13uULh9vTNbwFBpdJoWbILTK0wEXMVXm4WSQjprn2629W+CCfnkiHw2bNZ6TufrdhS+Bff8HmxK8Pe49t35VsdMSibIDPND+hponqShV2gnkeypzvZzV9OEYFgGvCKAXzHmsgpRkdvlBqp/QAA",
      candle: "data:image/webp;base64,UklGRuYDAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDgg+AEAAFAXAJ0BKpAAkAA+eTyZSKSwKyEm20lCAA8JaW7f8AYEt/hIhqLHQiAqW5CJED8t0loXHczLHUUh8fj07K8GeRqfeiREv23BJOHghfDnDkwOv3alxVOB9FaO/Drqvx5i5F+vzIiUQgUA63R5GUZeXdnri4i43N7V+jV2y8jrd7gzFexI8kBQUv4RQJ7FQaQBY0V8hJln5fM6Wzl8bB724fmfG5VfuU0ITx1hszM/cPccB6B7nvO/3PBMNqjwd7tQbTqM0AD+9/A2AHDehApMhU+oj1V7/ceda5/DYWEY9F4k7XarJ7IYwXodMkjUGdNbg2m6Wd8IPGzDa6eWaIVJG6cnHporie0JYF6S3E1OCfNShI687Z+flCrRWm8rKWbAsk9bK1Pbdbjgjktii9gprVp2mKVuLUrIggjWva7hOV5BMawdoy/wfUM+OamyIOT/RvdCHpsBiSX4j+H9Q9oXU1QRKSWAG4hnMU8IfYI06xqzGedQ+z0KoVYmM2za0LSgaF3nNJ7dngk6TwBRPcU+2VGQHM7gKVGbMCQ+NgsCU2hXjYPaeLxp9kTUGz2bL7Pnrax9I5VDUJ4jtZXVVAuVReyYTmHIJwjf9yAUmPEiv7muOC3iCCwF4QU99uIL1yh/S4OdQNd+0/tvngqoSE1Bw6UOJgAAAAAAAA==",
      bonfire: "data:image/webp;base64,UklGRoYFAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggmAMAALAZAJ0BKpAAkAA+eTqXSKSmLyIn+An54A8JZQENRu/SYlS7AOpxPPrBdzIBwx58ksZjOLD7OcvosdKM7rejyo+q08o/Alag64WpTYm4O08udP3vTdkEsYA9zd5meELTMxyW42UFx8UfKZdEG6LGFFchBgLoB4Fyn/s/6mIiKvKtwBbSY7L4U4SFiLFfABwWcLcKRT0lxXyazKUgejhve2bb2sGNZtqr0Y88DOgLeSPwDl8RNG0Am8ff0HRRB0GEQt+PW5RkUwOaR05t3KIqitaqxIdPCQAA/vAXZqLw//IMLZWzc1/+WfvKlVuGpmLdQBfFAGUIgv3lbQz4iRWg49iwgIrpkAu6rpXUwsj1+hqrg+7vpbfkqVt9DbrpPKbZmnDLpnAlQLZpffNsslvTYrpRZ5WcPjMqpiKT8T8ZDdjzJuJ3bj0IbJPwinJYWwXPB6pA8QufXIqgHmYerHidfCpdigIUJuw0aBvPlbuiSok9+l3OyXXVMZ1OhFdZMHNFj6B3DacKnMldNJEecji0cWXPLzoy9M1Mcxo1zVUDI5+LAVDP70IkB0Zqi3xglnneH6VvYleRea+gGhiijWAVlrq1tYRZM46FyB8SdCkJl8Ai3APRQ/Ach7GldYqujWIRd44aLLaDxEdAiTxRVBcu93AxnnZsSOlNQuCSjrk5JJo6g19+16NJD79lDIUd59CCiTIupm/PiZJRm4vMuyzXMdE9hBh+apMA0jct6dlxQxV/In8+LlIFWEblg4eZ3QcuFOvL/yr7Kg7DRuTDQpaX5um3MkG81PYR7k5P563YRvZsbHTGq/0DmaOsiQTCBWp08xR3XFTzKXJM9isFfvLOEyyxXhyUCe8apnZ48saTYSukBFF/O6dPMeaFfeurvmOxM40RCW05oj/nWkF3tfTMhKpbP5vyq7A0mXo7OZs8hwS9AyYMBuzEpx7U5IHp0ydUms3/ZOpAIdqodzAhInfZWv1th0jZDCmHajDa2NdqnwtWIX5YpS7EqNu3Lst4mHvW5aBY4cfJPsPaBqs/YYGzQtAcJrlbaBJGlepve4B/bGnmzdjfT3ZQksMgD4p1DyzI9cXx3e2IqqLUQG256CiZ80HzCB5opSr2SFmZxqLb6AViolG6MFcLEbpvrdQBrCp/HErbpymcoEHjbttvp7BKAcqGHsW+z1Q1ZQOVhEiHoHRBu+7Gl8Kjv1wBYf44ysXNIkBrAco70gAA",
      lantern: "data:image/webp;base64,UklGRp4FAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggsAMAALAfAJ0BKpAAkAA+eTaXSSSiqiil8RuhQA8JZwb4iCQgc7qmNDLbAnV5z/tY3R3tPKbMDeOXwAOh3j+zs9bBbNltIltodyXpTT0CNBVcmGdVCW6DiUju7PvzkgGPFBmf4LKgYDr8YpISUNOyDWDuSlNxZFOXRSyYysxsFA7FZO2G827ZQQ6Elupun9/gXNC22qnUHi7OX/FaLBQaBLfXhDKM7glb0uK6R2dqq/lk7PG8ESu9aP1/SCsxhTe0raVb9M5kG84vnpg6sHcbootdR7be9xynEhSuzuYHDTTSbIhgQgeavWc7FMcmo+HZunWRCxWsome23kjvLx89XhXsEh3sMFwvGgAA7XQC3o7ofO2x7Bv69bF6eFPg0VtdJ4zfFBOId3fhKiAVDpgSmSA6ztT/cY8iN6qnHQQpcx5I2OTSWjL5EYrKmYiN1fteeJHhCk0+r5Yj6zetL+2IswKuMUsmHxdLD8x9zehbfaLG2eqw4/ge9UyM2SDQrLNEVIkIBwdhXA9ANGUsJxxRPcp4LExNEsy7Mlip60hLoAAIV1t15iRcwNphfMtrUg60eMdKZQKeSDAiS/DIvL9SSEFb06ADtJt8ToXwcemFOxIFlILSQxA2poQw4xIyun5rkk3Mc26nuuYNRZWbJA5MMVD5xx/ezU8OM6VXUx7osvhLzMcx4l22eAMFGTtynzyNLs/MM1pUbBfjmPNWNRIrncsTrTA4dQE8Dc5XN0GjQGKW3t6oTzsASrVdNq0QrQ3KPq3R0KrsNsYfLjAm/MD0QX9XpO/1VOhew/TaDEIf+m/d7o4k/LPGIBnOymI4rCI+7QmLVVgqdvGncsMmDO0yKifk1lKUMFYTXSqlvnRuiQkKBTV1RG0V9IJ0j+gf+CZZ6AaU4+5FdhjaBn4YqyGp/3yAEQ6rNvZCOFQ4/wI3VFDNW6AUX5x9YLJLjkRiZ6NBSxPX70lWFcnPjejVk/UoG2Y5xXgdFiAv0wo1Wu5Lvwc80otCizKtxlsMT+PgY4mnfbmy/o+nLZgFRjoHR6t+McN9BvgJAlc9Zrx9BkaZGHYtndXLerN/AzcoiXHraqA1CqRZGDML9KHfDeu3a+BfryPmoj6gdEZfoMVqGgtLZvyXpq9ZIFStEtncN8d7MhakVoEReU3KblXdHh8zqeoVF5pPNA8qaPMACPGhR/moS7v/U0yj3JUgq95UFhoWrLjYcV6tuWxBtVYBHanJ0uhdhCL8Einxvk4OSBUDP6QwqsyOAAAA",
      window: "data:image/webp;base64,UklGRs4EAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDgg4AIAAJAeAJ0BKpAAkAA+eTaVRyS4MKUtdEsTAA8JaQLsBpiAXgLfge70omKZNUBK50ADJa+xeoq0NjGBCmf7A16oo/2VY3FYErWlQkZiCQ2od8PgG5dPw9DTO1QTwkc2Ez5Xk/vPKjh1AhcXBHdWFcfp7DrbiWXc2L215aP92PskD9UJYv8h0Butvu5NtuY2o41vOEqMRnkuAYCImFQyTvQdLzj96vUrRcXuEv7zfPCJqzg5Qk4epX/d2WS9u0mh0IjOYcJ+EzlM978USFGx19gFZZk5RB7ylVCs0M3Eph2qSvmRbycosY2sHCCkdhEv8SKwsUgMlPVBdFAIIqGyVUAA/vKqV3Ho07k/Swz4yDx5wEVfv2MD8MmFnZtV3lAuB8K0OFKJtZEC9piedR0CqG7YHDc8vqCHM2yfWsdN5Retenn67tr6kz/GEk+UAqC8G/33VbuYRvvC8fUcofvBeqFvAD8MVjSz9ckDGICSPd+cfZcMYx6nbXPzYjE3RyitDPqfrDnUGIuht1yRHg/PtXEdwrMd7ytF/nHjW48AAc3OZaeW8bVS+xh6W656Sv6AMmTKbCCFQSH8OApgYAD8UADMMQ34Ej/e7pgquqZTwRXM3sucOpxHEDHrCwah0AOG2PZBB5JORo50B5iu0GDklMnfNK3DjGy7eMInW1Pn+ZZ6x68EKGc8FulgOnuEP6qWGIJ/SoUZq+0ts6b8lQlAxSHv0ThLh09DS59+XahcdnTlSTJ1ZCOafcubP0oHalfnJZqOT6OsO+uu3v5pagdY6tQcPUTVMa1IB1MFIBX2dgcBor3szMHIkpouvYZn/iQlOzAIBFy+lNps4/mF9StqH6pNcekl0E4G5N0yTxdL3ap3GkhgeJyky/gSuY8xNUUxQLp0+MPieAkmVVbcbqckFuwJhCjdWmUDUbmxkZJthj/h9OZO1P1F3KELhEBoGSe3ujWA++AY3gWvQRjElU0lUrQAAAA=",
      neon: "data:image/webp;base64,UklGRnAFAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggggMAAFAcAJ0BKpAAkAA+eTiWSKSpLKQoUYtRkA8JYwDNBHdUsV+eCn5AgNsMtYUKN/j2Z/od+HZMMJzPK6rPluWN9fzgo+SKg7hdBBN3W2aOECV/9X3uj+DiJIHviLKrh3E6Lpf9VuO/yaKiISRuVEbltmAtCvbwhin1ee5cdWDYS9EGdZAZEBiCCMY071FzOzCuxrexRH93O2K5Rr7mo7xvj7Hl/LYrp4gMfEZp/TageaDYGkLm8qS1VCXEYqdlaRAjrnF+DxOGjZU06xJfYP+2i+PId56yTe6eq2meExaKkfRZt+lfWq1IXHX4n4AA/vanAoqJ4ECCZe//R/xB0l2nQvnaY+U5AdjFZf3WtZis3Zetz93kqcZAz/ye5aswAdExcxX+7Rbz8WBtuTMPt+9PC8DRLXIPCf3OadpRPv+54LX9mp9o/StfpWtbdcCtA73Xj5y1GnYMso0s/1Y+B1nWlXdzOrgQzeKXuWdnnOWDE61MYXcP/a0F8AUfuHnevu3KaVOIuJX4dDVVpOaP3otjn9PML5mAlFwGJufsMJLlmksLjCcT/uoNHDMbuHew62GWm3r3DKv/tUcoICjRzae+a/0PFAAEUKQy52wWpe9QhhOAsqVNooqVC7qqNG6l72AwoGNwUDn/w07ef7ym2zg5qdKf70tYOeQd+C7xb16/MrUaGSCZrvfYjmgtq4NR0Lon5ZzjuAu7aTbMVTrSrciz5Cx6hnaCMSnKX7st/Boo93S8u4gKeEYdtXHedjYGsHrizXRw5OgGUcObzCfuXJz2Lt0jsdYzv9lGa7L7X7KFRd7XzT4FTdRRRke2TieVqJ5lhv8WZakyw75j+8B6KK4j4YVW4hMnLu00+8OqkmsJAdo1PqutYUp9WQD2K1xcfaIdKHQl0ddvTbAMTc1v7yk3rZs7wS9YOUhBEa3r3YXCyfdH+TQgBZnSiMLMBVATg8M4HsjUsGHa9C57L2paCZtAdfSOLsaADAMWubQ9xjm1v5GPZMqRr1XiPGgrfDSnMWy7phgwImaFKaMn33SbQ1UilBJ81Iqx5rDh1QGqdFGK+moQY1LJ158VWkg0CvsG3/4zREyLQaQFNF3p0ZX2CRBJChRVs534KdQ0dsqMtQLpyKbgbCqHVG4sb2kiPvu3lYIxwe5Y6iA4PI/D8SAc5QFTHWtSlMPOE4fr2ojnDuEAAAAAAAA=",
      magic: "data:image/webp;base64,UklGRoQFAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDgglgMAAFAcAJ0BKpAAkAA+eTiYSSSjMCqlkSsaAA8JZQcHb8LNPKOYbaN3sAIkJD+wFEaZgYEHQK+enFs0/rCWLYnYDpBeAcCZ7XeDzbq8g91r9YWo8OFwUT6skljXCKidxtNGxSC5EHdYWbk/MN2Sa5wi2+uCHtkMxnzM/lakiuocmIpkZ/r9t40wV2G5+a6AeHjbphxk/JL8clslRbu6uT94c9zLnwAmlffu0vs+ZHX4y/v1GcW26Gq501x5qnGl/6VEYWnDT0zuq0fQmRk8baekXZ3tEEiGmhuRwut/MiaDc1D9mN7wP4SprFOmkYAA/svlB9miJxi5j/1h2qYeuU/bmkuaK08qA9Ffv1SrMV3R51NVB292D+/RDNeAeTLXRHVqRXWXh+9yS7FWrc7ydG6iUfyYjQF0E3MKPQBNTeRTILuIqFumEuxLON38CmAlMULdT3fY579ToCg9ZxNC4P2v5ylS/Ar0/26N5puk0vLoDVBTPmkAbuPmaBk9KzcnoxWfqZaeNKQhckgnAJtEmTDUCoAbQjDjJe6wiEW5qokpvFPj3bg+pnrwB8sbNLku5IfA8CrDf+T+iGacWRJBBSCOrhs923epztH/XsFiBNankenVrLYWmUaJ1qSsfyy2MzB48cyyOxZivGkTuIn8qDHiKh8JrEQTcP+rHLaH9WZATrq3k0OzTUUXqkdiA8AyCITT8PkADvfiW+SXj3rsLqz06pz+wITDLlxFAzSIOx/zFXTg4pGyQWlYoH9+UFKHOIdTGj9e//hdCBixOG8j73MFv2mFckqV+tgtBRVrLUI714lJ25K8QnyYFpYsd6nf2oCd5S50o1nJKQZsUN99l/o8trxVMyclh8Ml7v7wZkiMtZHEDEEtKagNDpj3mgxIRzIM5RG0xwG4JAtHndcgWnBvkc7tHo+0wb542cuuBPOA9EVLYdLuClc/NViK5f+/CfBGnROY2J9vHsZLp98MXQYNXR32iEB3bCon5jNXdlVpqgw+mt4mM0y1lL1rpJori1ya7lyvTwGorOVYxiOQYIuo/RyZCHLt2bOf/fhw3gSnoCKgL+6qrFHnxc53JazAohRcyWHDW6KA/wKJg3WzpCztk4XpyKXt3aBAFLi9I2W6PxtxUIG+TQNl1+AiSXxi7FweG5/8oB1JRckKeDItXCqaoZp1hoPqD65mm1gs1uRpNtkkdzWCHIZwTmYAjt7gssBqnkRREgAAAA==",
      firefly: "data:image/webp;base64,UklGRmQDAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggdgEAAPASAJ0BKpAAkAA+eTyZSaSjraEj+AkBsA8JZwZ71ZOKfghQ0akDQSanSIx8qphYsU1KqJUu1BsRz0x8v1RAPq1U6DTvGxA+M7xwdzxQSNltlTRjN9XzuN94pFKR3LtyFtIVVihOX6xYWDVsmkv/174iCPEQxA5mrWTTbA9LCjcZTx5kUzzposRtk7eh7CmswQScR4utPqfWzP5UFjEDe4AA/viz4/h+YQuTTwMQJ+wLawRSmeeBqDeapkMtxKKqUyqKv5uEiqBK/3uXg71XVnpHsdTNxF3FzowfBYzTka1QEiTTolVmLjVDqrdkTRbRLN5TV0x1XbJMkewsAbDznulSnnO+QS8h0hhEkNuYw5mQRI+TgKC2uEi7EmazG9Wd7PpsQdwCFkcP1rJaY6P0uQx84wsE85msu4TMf7E7tHnDtWLXjp38s6Eo4ZErcHoONb3gqCA6HbjowooACYspNcQ7RoGF1ZUKlkjUp/82ppLiYAAAAAAA",
      flashlight: "data:image/webp;base64,UklGRmwEAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggfgIAAFAXAJ0BKpAAkAA+eTyWSCSjp6EqU7kA8A8JaQDVQCFUpEvT4kQb8oH9rac+XDjlnqQJ5bMKeRsjn8+R1e+CzPmNK5j9IJAV73VsowsMFkU9VcVS4bWweQNWOWxgxxeSqzs8JTp6YCYrdLRdgyMYa2ylrgac2IWm1G8JzFEUCOc5h9oudyBpOAMB6hZxmmvsxiqGjJVTeAiZBt8FV/gTPwSv12C7aJ9VL9AXKx6iSGXTl/ERu7jw6EFyCqMTipEvT4WkAAD++MygEayw3StCQIt+O/HS6bUZrCD5g4qcTOIUjYr+278pTVCYxuSQQbOq1A1i7zK0xil/THE7USsU5MhTrRTU7xNCj1QlfUAqKWwSpSCTky1fJ7xdpjnuYJP7k6/wujjzfkt1csjEHElmCmtKbuI960PEltOAMKM3LI4HLsyhZLx6DPs0eAtHg/CpU9qmDrHAr7i2f7M15rc216p8YTK4ETk5vhlct2oIzrVvd2+9rGMTggqVhmId46Dj/nj9df3IJtMLTQ58py978vCBQj065f+4wqAwtxum3XkvwaT+HQCQTGaGE+fpA8ZlHu8nxX/oX2HQK8SumCTWsTOdr61jXjBF1uVf4tTqUGY4xF71kS3uBAGZ/9EpPxZjdKxgcw2lItpgmVBKseb7ze0ok9c4tZll9lGtM8P3hGWWJifJmAMiIuoZdjA3zQAk/w7J6VzxdzvRM0vruN3wWwKNuQmh49Pcarf+7HvZ8JW7laDxYn1XLg50SYNxfFg8KtqJQTjj8ykSZ9yXynF9tJbaWMqdQN41khgLnujcU5XcY4LtNtQpDA4nW4PtcWAckLdHvuB9loAJOM6h0AAA",
      stagelight: "data:image/webp;base64,UklGRvYEAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggCAMAADAYAJ0BKpAAkAA+eTqWSCSjoiEssgl4kA8JaQDUyCaCPQzJt5WAGBvnAir01NBdgtB7ApDaz5c2Rwk02pqK3jSsxt4ExeEEd4otQb+0YjoaDcIy544do/HAPBItQwUPNN0OpEmWSTNLEKlykuhlzMa3O191yt5f9qDlUnPVcYXKP1qnj1+BJWxGFUNgbWtlLRAEUtdgbHnSVEL8DUEjYi8fMjuZjaQ98Z7QO4fTaQ7SriUiAqL1VJnm7P8q6VGTUKm2hxTqdPiX16AA/vkz8edOFgepfvpL/DP6xiQoV184QZUg7ZDqamENasDh2+qBZRBeOcHtLFf22AySLS2KgRYwLTE5nkt9RDwYAa2tzCxQXxThGnvsrL9IqUKwRcc3r2ccuD8jeZM4sSMuX/m7EyRfO5zz1K+/RXP9b0qeeK9kAm4bHfojXBHjRJu5ZbqgQYSRa+5TSNeGUMMuL12ylRKEalrY64nHyDbZ/+6dJVvxVq3X7ZPnV3cu+ue5SStGgXOWESTn1U73+9J7Bo6U+BUeHO19H2h7H6uxgQY1phyGZwK5LH1MOQbVz28SOPoCC5VNMitca1lxXB5RNunIM93hzYk8XabzOs1R0j8EWcGHP92E3V6/P8YCAy1RDS4gm6w5CCLLdxzf6tanAoBhqDNUi2PukN19VMnLAi5ZgxzMhlsWS4T8+SFJvaif/Ndln0cYYIDFMpQeXLk+/95VdR6ZbKvFr6GrMwQvshtC+LLZaL+TdM3vTuD4SCrFGqIn/oxAcGi415L3mG1iSK0ogV5snB92DMkK1eFiEhK01HuYaoVc6K34FuByTz/xX/D5UPnpmOouy3a+befrpHVCjafH5JXc44/wdMvVqsd6T2nv697ImEgwYAnrfPpYYO/OfwKtyYN5O6Locjj5GTgDDxfTf4lxfEEzltXmGZZ4I9UVN2WPI+EpVrEL/JNYvbQxNXp1V/S4rJpbgcy5VyOgM/j9SdoKuGwhVKTs3eCrgJ5HUn953NPYLKXFCf1mAIqfgdh8lQDzIAAA"
    },
    styles: {
      plain: "data:image/webp;base64,UklGRoYEAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggmAIAADAXAJ0BKpAAkAA+eTiXSSSpIqEmVQoZIA8JZx3/ZgBCmbK84B54FkvAiewczmJM7cs9NAXqBqxUUdYjmw9b/Ak7unXmJENFIVZZpwCZw0wIElXHGM+To5lsgY94C4x+BTw3t/qXoCUlNqD/eYbO2OVuqPZ++bcE8tvh7H/40T/kU5U2H+1v/pfgKJ5NOnUMVbRVBYBuxIm7IJjnG3y8d7fkYL9+JJ2Td3W7zdp4xObL7UoGaUYkq1MJDyq6FqVJcH4AAP7qwFcCb2YxreKDasiW3nUD4kaR/ka1b5Y+C1oF89vaPp2yeDefQyAZV3yUhxb+DMVtyP1daXuzIThbsifmey1kSXZb09WkGAHRqjyNZ9cMU7sw78+3TlbTbcLjlZvokAaavqaHFLvY89ZNDQ2jKEJBTy8ibUwbZ1pv8pQqKFzrSCCDr0YcCVDmLDz65LCOC7/gEMBM8Aye4vyiY5NdVa/qfEW7Xj/Orf7w/tZeK5BHUcVp4DUAEqatYAnoCHnvrIwpPbtfJ0CbshHeYsS8XWZz50g7EvlrRYAJh/3cb355QokgQLaccYxPHEb0JdPPRqE3DGFgBW2eCsS2Dn8n8YGHsibbuHq37uN/5p9yZ/RYYQKI+gzfyjm2JCAshaIVV4Uaj+QJ3Nfxpq7T/wgz46c7NUAk81y76RmNp1gq0gHaPEfCmGSPlNGJEskndE0JtiwR76HYEQsHD4mCE3di5rBbyzRA5/vgeUOoMHK2/v2hj8k5/DY2wq/gt6z6p8HgHJn7BWwgoDYasl4kf6s4ZDFNtxWvH4fi0/Ig1sqVVcJiODcSOcz2N+BUPdoyPtoA99q1R51mvprc3vap5pQFHS38x/XCHVJyR4BDjOrq9Ob5AhU4AAA=",
      day: "data:image/webp;base64,UklGRtoEAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDgg7AIAAFAWAJ0BKpAAkAA+eTyaSSSjoqqke5l5UA8JZwhysY9/UugA58CybAMcxgGFz/iOpjMGAFbfZJvMvbC6/+RAhJtf3jiBUuh1faak56AFGXaMNVk7qnmMmBAZvGcsYGAD4vYEoAex0vKpORq8B2doJBMT0cbWYR0+XTiL+0TlR1jcnvs9ZG5wlCDbsIPBKsWaiXVO1zX9i5sz6o38LSxq06CZNMPDmmQ86r7qOFLxfQBLO0C9/Uj711fsHAAA/kyjA6KbZudXQ/JQ0afcKf9PzqDbpLSDW32MCA+/Q+7h+5vCjswf55wi4WM9iqUC7ZDeeyqqLPTv0s85q9svhRXk6aB8/Z5VyzDhGcjmOwFcnjFwAI796yDgdIarR3O5fY7aEhIiAXVlAatlIBPwLdQA8JmrdCUTDLCL7ht9nNF0BhOkMSkeGfvxnJqS4+fsfkR9+wO+5eaxSJfEeEjnIADLoJczhGEp5x/E31869Z9uzYrr3uGunL+WmeDYNX3j4KhGyOgLhlGDMT8OY/Bwn9Zom3Tz//3CmVYetnLVmxSeDZ0fuK496/4st+peR79Ib7E37p90g1ibRZ1SfhMyGqyrsa1YKEBIHLmAIyZj6L9Fr2kAQV61hnmkAKIIOh5UebtrxyeM2/zjX7T/yjIjsRKNvUkp3nF3w9G59AMBZDU+0CKsW/PsnGIATAn2ogzput/21pmNNgBywNolAPRu53jhWKd0IAJeGCvWqIWHa5dowHF1SiDEYBCtcMzaxCs7btsHJu/hn2yvKfLnZj6SgYVftxARlwdTO3aQe0Tud9mo2LtHMdGwj9MyNAkcnhh/ABqQ7nowGYZX7ZpBHlQhczyhtkF7463x2yA/sh9APhz7/YAyrwZEPT70kPWDgzG1MSMANlhSZeJtF3m3zjHqwuKpGbm4CiXu59z/Ruk4SnH5T8PDJjcBW+uX2hT0sSnDt4gyzvbjbwIqsDsnLecK0fbewR3gIWTauUgRMSeAAAA=",
      dusk: "data:image/webp;base64,UklGRsIFAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDgg1AMAAFAbAJ0BKpAAkAA+eTqYSSSjIqIllbqAkA8JZQcHDuQlVG/tvwGhc8wHnKabX6AHTAANvXseACQc750GvdgdSdOjzX33eL7xkJxLfxtoIcvBo0Q3y3i1U1Dv3G8pWcuNIevP+eELBGEvTdGpXddSu56U7P0N0TjxbxIJHxtJqwRYEcwEQpgvRVS796szjqtExwV1W3qvxv6K5yxbvKZMnSrIegapmWO2BOzbCFU5JDMTQ4G2qojPaKARKODrwxOiEZBuTS9Rd2Hh+PTBXI9ICox+FO3NSH0D/Ff94ALA0GpFstNAAP7s1SVgdTLVf1xkbNwn/4c+TvtjGsYpHDJxmgIr/7bC9fV1Wr6tc69fpe98/aXOPhg/VeNadsBcEIpzoxv2s+QKK9eiugRHmo/2lHK6Hq1nSGHRdDf0a8Bbo/dKDdgocv75KpzKS+JNmYTsOO8tRCGfFABoY4IPX33Va34xJR2/0xcaA75drxXPdYT4KZRdOoh8EKcigEF2t+aB9kfOv5ANl5bYlWJoX7ZBIaAzcFukJ20anOkW7sE9lwOCdx9/JKadUvkeHlNixqLHP9KPjWlqRmbLuhDja5bqp4i3rYD1kl3Kl0koHhPwm6g//jsHNxLlKMlpeGKfj2UEB8hMQGxfJsMHK7xUbAWhTUNNYD5143aUo9O2XewTy4W6A1eFm3UIRUBqTMhpF/ukkYfldwjoSUno5Eq3gCeXnmyesNkO63nfW9nACBHekc3yCkYryxy3mcZxnOJyL47N+nLqTvnNVy1tHuCtNhBXX/r/wv0tS62E9S5yA0+ASaHxMVbe3qJxtkSKyRc1n4nn5p5DnzbOBbnynEnHJBxIuFM9NI9Ho10Rt260KgdqU+hEWWOzSA8AroS/HYCujRWMoNJqCDVqYjs4Gblr2o1hLB4tOdCE4e33RwF7o94rRTinKDq9+Mmeprsz345D6jWUCIU/1yFX1DyrAc01vPvZw6sj/jAHtorDcYFZu/P7qyx6gw6eRZZdUuzmLI6PuYOXdt1oC5MEc5Xw/1JiQHv2lSro/KyuRm5gd4EHDPajqlfVb5d/upRu/OLQS5heeAnOwRw1kJfOlT31O5sroSAHlVFwn2GgFUSOzIr87Ly2IFRMQkLvsxAFfMWx2J0sClZXeAu7ykL5EakbeDlCGTHCb4H+VEvP1/++IeUaN1kFiM/o6t0pmp6bpjrIc4aKAHQHmV5PdExOw9UhvtHHAPlP07crR4o0vgDUqG520i+S4DQCyCb/ufyG8cZTVl1CqEhz4vf6gB4t2NpFTQABQRKwL0vkAAAA",
      night: "data:image/webp;base64,UklGRvgEAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggCgMAAHAbAJ0BKpAAkAA+eTaWSKSirKIrcjpRkA8JZwDOMRtaBtvEKmizTslFKzIwO81jdRURgreBkD4p0uf3FgCZZ5lya4fyyt88k3BG9SRSDFqJRL8g5CA3RXvGMfSPJI9nWl7kpzQVVXVzhZ99tuRiUClr5NSLIaXmYC2h3Bu1xPlcsbxsQ2rTQin1s30x93fSaWbmgXtDWBkIFhxeGGS8KwpfSV0K0JUSnnz77SHL8VMKUa5z+XkzMF43EK5mISpe5KTjpl4rkKDrw7p7jFikxm8K3RhLu5gxmR4J4LKDI4+jK3jRAAD++IVoeVlsSpNc287yLEh1o6s30zvVV2/jTbY4zb+PdUM0nRQz3T5NHVLnLGjRC5Pzr67HPph+L43H2d9TtHFnZqaozioZaZug2vfdxo9b3eVhD3n6szdlUhDt2DpjhIPp4QakIE4xTLw2WSsWWjKeAKcQaRwiqFKfyuuQrbE3ab4gGRVunQHasLnllssfZJEaf95kR3i21a8qufuib6Mh7gGuVdS/jSsAbxV4Dqtu22Le6pwaEaBOlnEs3uV7XORbOBg3HWv2hdNIhAtpsbAty80bTlIKYgaZTAQ+lXvveqoo54f/2GIy0uR7V7rStC1Tv2+to3g9eXCmHWdp0exKPoC/dt2S3gpF5jerJVS5Fn5HkpdUGedRR+Dvt1t6OLxq+LaFD7oFDkATeupjh/AP/eDaPlu3gMM0HnsI5GhCvyrQHHoFPpXnHzKwGT375QvjnYkxTi7K1P7H41nhcsuPNNJsNfycolvem2SfS7NkY1Bung7tpOqKhZZkNofIjA86a4ARuhA8io2ci0pML83oqZIVaoiUHvlXpo+DqlZe0u6l6WAQ5fzXJ7aYL4YPuk0LpHap+rsdM0ED+MsGKrFjbC9tiKh6bCmO5AFwD/nKAd5TbDpG5sDqeFJZX4sA4hUM1hEIdf4WLcYeTJZamrY5TDr15cHYchMXN6AILaAC7siOjJlyhJpA2g51I/K6N6ACb1MN2UIKO/SckwnZ3pGhbVNAAAA=",
      cave: "data:image/webp;base64,UklGRkgEAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggWgIAADAWAJ0BKpAAkAA+eTiYSKSsNaIpEhoysA8JZwDT0OmFtUpwsympfqivxvQStC7eOFhxjg6/cb9+2nqXtFt9jSoTpYpZuKKJlpMQ/Bf3XhBbcd39ra8fL94+S7muEpK5Ln3CaD8514GQAeo/9dPKxxemb32bm/Bv4hdM6WkhzJOEB3T8F2zvAHc7lZT7ReEJcScpdJXeNIc630d1upv7j708lZt57ZpZC0I2NKZQF0k1zbYjkn661nmgAAD+/Fzzc8KdFtkGTS3Mfsv39WKxTRy9RPufsb+NUb5vutWSjVi5rjQZuDBNzxh0KjayN9PiJJQ7aYO5DIgbuK2fed9XkqTD1wi0J1tlF6ZLJdN7rhzh093Wmjb7AAZycMCYpZMjCSU+Rv++vpH4rO9hRzDWl7FWBd9ZCzyzLHF8Bg7YBA67YMYUTZX2iLDHyeV67q2h7n89/6k/UTKCYPB/moDs50YRPqX6y+JxCMxxNHea58/GJEiCM6SS/wUVbWGfEUjRjO+jXPqIObiy4F2OjR8jDj7jca97dOEcO49ato6VgtyyS2RSnruabDos2bxRH2Gg/zj8zMp/HgasRrs13KVyhlYhN9KL1765YB+1mamc/wrW170kkSDwRfML6lmRdBfR6o1fSZHo6FqakJXWHKvXkIYmitKBbm6XrFcTJD567ktXqVWslkFRHbuATKj2Dq5lhvWfRA4V0dwK0tP4yayHqFIqyTVjXISNK/VDjI11hzdVliZ1iMfzW9KhPD0ms4yY21mzUV29230GFchsIlcB9LNP58AAAAAAAAAA",
      neon: "data:image/webp;base64,UklGRnIEAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDgghAIAABAXAJ0BKpAAkAA+eTiYSKSsNaIpkgoasA8JZwDUwMAWV7y+CsvkRCaMcoTS3NnIPR90S8/N6CSb6LpguVZ2HijXicEo05TsIAi67VpcDMPYkKRFuZtbP9CeeFGmDZhSfx4MGNHsxrMZus2H81Is0rjbqKEeGfzYsxTlGDtIoXJMaI5NybB4PN8xs0kLQFKN7IX+za7E9Bi2K5jggj062iQ3UbvxV8PifELH/zNXlEsitfXXEapK/8RpKpmslP/EZogA/vxc/jTNqDieWf44cXQXuB+/oKOXvvFfjstCuCvau47tAUzhtf1wc0sMAaj9YOzWgqKdUR1JJg0B41/trHROfv+hlXrl+NrGTQ9+S0mLabGnsVPfdf7xCxgYvWfZiAZ7mV3VeUd8Ld7xCeLDlDyD3oNHA3vQ789/YIV2Stkjx2lD/8m/vCmnd19AWzdmfqznhJv+GxdsWXKaLJQfj1/cEKH/z8QNPeMC8sec8CpeJY02egK5nkv0MkmIDmSZmGNUWXQom2ySVIac4eBWQrXQn5Y2N+l3/P/Ml4QudpeECm4fzCqtbBU+XBQnI9xZH0zQkXv4Rxxl9j/TPFOnUkHbcznHJUR0uSfLuILOsOO+s9sjmBkj6i76IYBO7o8y2o4LNwBeUlFjZbKOWEaErgj51v8wZvGGSRrPX7j4ByziuSi1mSYt8h8//g7WlOhkjpKXP0wPE7ReO39b37yOY6h68C+tUANCYnMtJScVnAt+mvIOu2/z53zDDc86AupFoUIDP95AlqYFWxaxPqBBJBOz2PFX7JhnG+RTU4IXyx64WFi0FzJzcYwAUY4Ywer63FoesB8PxyuxG8m1albZAAAAAAAA",
      dungeon: "data:image/webp;base64,UklGRj4EAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggUAIAADAXAJ0BKpAAkAA+eTiYSKSpNaEpEhoysA8JZwDU/NpWsE9dUKyBVn38PZpvdbxdvoL1ed42Y3BoQ2y4J/enw1XsxEZq+Kvi2XYZR+ej3gzz9LqIRXvL6vIVyKONemmnv2dcg9HfDxwN5G9ZgH9dpvUrE3ctkqxgSZAh1pf2uQ7JYtY8hJIpozeJexO3CHJq955VpvvzLw7O7cwrfHJu5la9qYyP/ZJXZu7ZzeVkuiVL8xexlxQDJXr8LozLYf7crz8AAP78XOmMIc668ya13APbV3/mSe0Lg1ld8WvfCb7ewx14fFnYwt6Y23u3T4R6+P+G/n9fOdupm3En3fsMPLoJJ0QJRpy+yLn5/2nO/lS1cTm65dUCQOzh34gM0yP+9GWPqtVsQRhJmaLUDznzgfpYQTnPa78dpR4hs7UFq8vgUZLHFyaLRpr5p8T0Zl+IyVSlhlsoVVDnCRluPlu19Hyg+IaTenqHGiTtnfBYYNAKaeBI0nkfrcLadXDD83VfolP9RVPZE+UTEQjffafJsJbtv199pBrTrOzwJD8s6BijwaIGb1vBTOYaxme7JjUvsKNygY/3ucukbQ8mdKhfgis0lQAus1ipeOqRa31aXptXYZrhYO89xR/KeDSENWVV79PyWXlvJRMoXPLg5313dlsmWGdpKi6DO3yEpqobT6qwPmJVG2ZOe8ZG3PU7OwX65iW5VYU+XwVvMPIFT1DEnYqCZhtKdgJTOz9A3/6q/KRnoqIyaID55nXFCiRWSeky5Z/S95wglDBgLAAAAAAAAAA=",
      cinema: "data:image/webp;base64,UklGRmIFAABXRUJQVlA4WAoAAAAgAAAAjwAAjwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggdAMAAPAYAJ0BKpAAkAA+eTyaSSSjtC6j+ZmSgA8JZwb4cwJEMEBTMeQhmKbRUOpb6G4upI6r9eW/ASuj+5rkAN+AHOV3jLMZzIZ/fo14Q/nUlQNldQV2gkDzBNfqGgkNRIREHWW029KsLL+ZGkhA0prNZw27iDDO2FvH2XQVJvBYI6PZkCgGwwy/XdHeMv8qlpxZQBRwCdUHsNcIH2Whu5zgmv0PKw29uUO+FaAkneWjUAScHnK3cuqB1z8gNUErJiIQ5QJxD9gZ79lzB0SkRqSUHYAA5Xyk8I9p8R1qOKoDeg+JqbJ3pfldmB72bdRXIl56sAeIWfwXpB0eDt48MdiNkhZlzSO9keCMVn9R3/zJYFTHBWlle2KahwxFe1VDMfDvX3JVBGB8XVO4AM+2a+P83lgArsvgBybO3quXLrdTwbEQvUIYIvL4lOmKq/xeJfIuD58NGHQ0Jj4PXZUI/YBmRp/58aIYYKjqMMhWeP/pR/1XSZ5/uNqDzmP3xDI0BqihawlYRmncdYaEkwK7vUuWR00Wl61vvQqDKKC8JZg8DdLt7b5RqzdtcodXppRV7b0zzvf8uir/4DThhGaDcTqfBdupyjMVrh3azBEcjQdrSuEgFuBrMO/bh5MBUfVXTqQejmiZgA8tvCkh0nbIHz1+zYvPyVI14MdLEbfxhfqnF1N5u4u7/MN515yABuZTtzIUeBb4qjKezEk46ceN/P3HzMYd1MAx8Wq/GVzv8Qiraqb87CO6I+UoBiX5M9dJQxD0gqCCl8rV+hpCtzqyZW6szx0ct9PL5/OPgH7QH7LDVDZY2QxByZFlTPs5GS/tUQPwtwZJqLlDILLebXiGAF3P9FdHpKjDToECswfVFzhyM3XrzIP+oTxRRn6SaGZJrMnpX8L5Gkv3Fg8S3gl0h+70PjrVzS9ColZrCDi+wh6F+hnHMZhj534HElgUH59XrSyhkWSUGfEWeQGrU3sfCqDwK8LqTG904wb3FaEA74JhPfSe55ThKKy4kKInxF/+wCzL75x56LlyZskYbJ4UV+DCLPginMLQ2a4wrJwxGpIcUJja06KJ7MxjIQumau+qmGQt4/xm24vTytkC4/LJHJ+jE9cGoSOk4hVNygBhjm1reAFVdw4HgGXKhvJOmYZhmjG+BCMFBSHi7dCXdCoQVL4Dm1BbVAAA"
    }
  };

  // lighting/src/model.js
  var LIGHT_PRESETS = [
    { id: "torch", label: "\u706B\u628A", patch: { type: "point", color: "#ff9a3c", intensity: 180, radius: 230, falloff: 1.4, halo: 90, shadowSoftness: 120, flicker: "fire" } },
    { id: "candle", label: "\u70DB\u5149", patch: { type: "point", color: "#ffc07a", intensity: 110, radius: 120, falloff: 2, halo: 100, shadowSoftness: 50, flicker: "fire" } },
    { id: "bonfire", label: "\u7BDD\u706B", patch: { type: "point", color: "#ff7a2a", intensity: 260, radius: 380, falloff: 1.1, halo: 110, shadowSoftness: 260, flicker: "fire" } },
    { id: "lantern", label: "\u706F\u7B3C", patch: { type: "point", color: "#ffd9a0", intensity: 150, radius: 260, falloff: 1, halo: 70, shadowSoftness: 100, flicker: "none" } },
    { id: "window", label: "\u7A97\u5149", patch: { type: "point", color: "#ffe6b8", intensity: 120, radius: 180, falloff: 0.8, halo: 30, shadowSoftness: 300, flicker: "none" } },
    { id: "neon", label: "\u9713\u8679", patch: { type: "point", color: "#ff3fd6", intensity: 220, radius: 200, falloff: 2, halo: 130, shadowSoftness: 160, flicker: "breathe" } },
    { id: "magic", label: "\u9B54\u6CD5", patch: { type: "point", color: "#6fb8ff", intensity: 200, radius: 240, falloff: 1.6, halo: 140, shadowSoftness: 140, flicker: "pulse" } },
    { id: "firefly", label: "\u8424\u706B", patch: { type: "point", color: "#b6ff5c", intensity: 90, radius: 90, falloff: 2.2, halo: 160, shadowSoftness: 30, flicker: "breathe" } },
    { id: "flashlight", label: "\u624B\u7535", patch: { type: "spot", color: "#fff4d6", intensity: 240, radius: 460, falloff: 0.7, halo: 80, angle: 34, softness: 10, shadowSoftness: 40, flicker: "none" } },
    { id: "stagelight", label: "\u821E\u53F0\u706F", patch: { type: "spot", color: "#fff1dc", intensity: 200, radius: 520, falloff: 0.4, halo: 60, angle: 28, softness: 6, shadowSoftness: 80, flicker: "none" } }
  ].map((p) => ({ ...p, thumb: THUMBS.presets[p.id] || "" }));
  var findPreset = (key) => {
    const text2 = String(key ?? "").trim();
    return LIGHT_PRESETS.find((p) => p.id === text2) || LIGHT_PRESETS.find((p) => p.label === text2) || null;
  };
  var LIMITS = Object.freeze({ lights: 512, shadowed: 64, placed: 256, flashes: 32 });
  var pickImage = () => new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/webp,image/jpeg";
    input.oncancel = () => reject(new Error("cancelled"));
    input.onchange = () => {
      const file = input.files && input.files[0];
      if (!file) {
        reject(new Error("cancelled"));
        return;
      }
      const url = URL.createObjectURL(file);
      loadImage(url).then((img) => {
        URL.revokeObjectURL(url);
        resolve(img);
      }, (err) => {
        URL.revokeObjectURL(url);
        reject(err);
      });
    };
    input.click();
  });
  var presetPatch = (id) => findPreset(id)?.patch ?? {};
  var wordsFor = (view) => {
    const side = view === "side";
    const oblique = view === "oblique";
    return {
      lightHeight: {
        label: "\u9AD8\u5EA6",
        hint: side ? "\u706F\u79BB\u540E\u5899\u591A\u8FDC\u3002\u8D8A\u8FD1\uFF0C\u8FB9\u7F18\u7684\u660E\u6697\u8D8A\u5F3A\uFF0C\u5F71\u5B50\u8D8A\u957F" : oblique ? "\u706F\u79BB\u5730\u591A\u9AD8\uFF0C\u4E5F\u5C31\u662F\u753B\u9762\u4E0A\u706F\u7F69\u5230\u706F\u6746\u5E95\u7684\u8DDD\u79BB" : "\u706F\u79BB\u5730\u591A\u9AD8\u3002\u8D8A\u4F4E\uFF0C\u5F71\u5B50\u8D8A\u957F"
      },
      lift: {
        label: "\u79BB\u5730",
        hint: side ? "\u79BB\u540E\u5899\u591A\u8FDC\u3002\u8D8A\u8FDC\uFF0C\u5F71\u5B50\u8D8A\u5927\u8D8A\u504F\u8D8A\u67D4" : "\u5E95\u4E0B\u79BB\u5730\u591A\u9AD8\u3002\u6811\u51A0\u3001\u5C4B\u6A90\u8FD9\u79CD\u60AC\u7740\u7684\u624D\u8981\u586B"
      },
      height: {
        label: "\u9AD8\u5EA6",
        hint: side ? "\u524D\u540E\u6709\u591A\u539A" : oblique ? "\u7ACB\u7740\u7684\u4E1C\u897F\u524D\u540E\u6709\u591A\u539A\uFF1B\u8EBA\u7740\u7684\u662F\u5B83\u6709\u591A\u9AD8\u30020 \u662F\u81EA\u52A8" : "\u5B83\u6709\u591A\u9AD8\u30020 \u662F\u81EA\u52A8"
      }
    };
  };
  var LIGHTING_MODEL = {
    version: DATA_VERSION,
    ns: { light: LIGHT_NS, material: MATERIAL_NS, scene: SCENE_NS, world: "world" },
    defaults: { light: LIGHT_DEFAULTS, sceneLight: SCENE_LIGHT_DEFAULTS, material: MATERIAL_DEFAULTS, scene: SCENE_DEFAULTS },
    presets: LIGHT_PRESETS,
    styles: SCENE_STYLES.map((s) => ({ ...s, thumb: THUMBS.styles[s.id] || "" })),
    /** 一个风格管哪些键（自己存的风格的 `values` 就是这一组）。 */
    styleKeys: STYLE_KEYS,
    limits: LIMITS,
    particleLights: PARTICLE_LIGHTS,
    /** 存为风格前问一句：`styleNameTaken(名字, 场景数据.styles, 改名时它自己的 id)`。 */
    styleNameTaken,
    words: wordsFor,
    /**
     * 新建时直接写这些的返回值：带着版本号，以后读档才知道它是哪一版的数据。
     * 没写的键就是默认值，所以材质和场景只给一个版本号；灯给完整的一盏（预设的值要写实）。
     */
    fresh: {
      /** 挂在角色上的一盏灯（不含 id、名字、挂点：那是宿主放的时候定的）。 */
      light: (presetId) => ({ v: DATA_VERSION, ...LIGHT_DEFAULTS, ...presetPatch(presetId) }),
      /** 摆在场景里的一盏灯（不含 id、名字、位置）。 */
      sceneLight: (presetId) => ({ v: DATA_VERSION, ...SCENE_LIGHT_DEFAULTS, ...presetPatch(presetId) }),
      /** 受光 / 挡光的任何一层：第一次往这一层写东西时把它一起写进去。 */
      material: () => ({ v: DATA_VERSION }),
      /** 场景那一节：第一次写时一起写进去。 */
      scene: () => ({ v: DATA_VERSION }),
      /**
       * 把现在的画面存成一个风格。
       * @param {string} name 名字（同一个场景里别重名，积木按名字找）
       * @param {object} scene 现在的场景设置（合并过默认值的）
       * @returns {object} 写进 `scene.lighting.styles` 的那一条
       */
      style: (name, scene) => {
        const values = {};
        for (const key of STYLE_KEYS) {
          values[key] = scene?.[key] ?? SCENE_DEFAULTS[key];
        }
        return { v: DATA_VERSION, id: `S${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: String(name), values };
      }
    },
    normalMap: {
      /**
       * 按造型的轮廓和明暗生成一张法线贴图（data URL）。矢量造型放大一点再算，边才圆得细。
       * @param {object} costume VM 的造型（要有 asset）
       * @returns {Promise<string>} 图
       */
      async fromCostume(costume) {
        if (!costume || !costume.asset) {
          throw new Error("no costume");
        }
        const img = await loadImage(costume.asset.encodeDataURI());
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        const scale = costume.dataFormat === "svg" ? Math.min(4, Math.max(1, 384 / Math.max(w, h, 1))) : 1;
        const px = imagePixels(img, 1024, scale);
        return encodeMap(normalsFromImage(px), px.width, px.height);
      },
      /**
       * 让作者选一张现成的法线贴图（PNG / WebP / JPEG），读成 data URL。取消了就 reject('cancelled')。
       * @returns {Promise<string>} 图
       */
      async pick() {
        const img = await pickImage();
        const px = imagePixels(img);
        return encodeMap(px.data, px.width, px.height);
      }
    }
  };

  // lighting/src/occluders.js
  var HULL_NS = "hull";
  var HULL_DEFAULTS = Object.freeze({
    on: true,
    source: "box",
    dx: 0,
    dy: 0,
    width: 60,
    height: 60,
    radius: 30,
    polygon: [],
    angle: 0,
    sensor: false
  });
  var num = (v, fallback = 0) => Number.isFinite(Number(v)) ? Number(v) : fallback;
  var localShape = (h) => {
    const dx = num(h.dx);
    const dy = num(h.dy);
    const rad = num(h.angle) * Math.PI / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const place = (x, y) => [dx + x * c - y * s, dy + x * s + y * c];
    switch (h.source) {
      case "circle": {
        const rx = Math.abs(num(h.radius, 30));
        const ry = h.ry === void 0 || h.ry === null ? rx : Math.abs(num(h.ry));
        const out = [];
        for (let i = 0; i < 20; i++) {
          const t = i / 20 * Math.PI * 2;
          out.push(place(rx * Math.cos(t), ry * Math.sin(t)));
        }
        return out;
      }
      case "capsule": {
        const w = Math.abs(num(h.width, 60));
        const hh = Math.abs(num(h.height, 60));
        const wide = w >= hh;
        const r = (wide ? hh : w) / 2;
        const reach = (wide ? w : hh) / 2 - r;
        const out = [];
        for (let i = 0; i <= 8; i++) {
          const t = -Math.PI / 2 + i / 8 * Math.PI;
          out.push(wide ? place(reach + r * Math.cos(t), r * Math.sin(t)) : place(r * Math.sin(t), reach + r * Math.cos(t)));
        }
        for (let i = 0; i <= 8; i++) {
          const t = Math.PI / 2 + i / 8 * Math.PI;
          out.push(wide ? place(-reach + r * Math.cos(t), r * Math.sin(t)) : place(r * Math.sin(t), -reach + r * Math.cos(t)));
        }
        return out;
      }
      case "polygon": {
        const pts = Array.isArray(h.polygon) ? h.polygon : [];
        return pts.length >= 3 ? pts.map(([x, y]) => [dx + num(x), dy + num(y)]) : null;
      }
      case "costume":
        return null;
      default: {
        const w = Math.abs(num(h.width, 60)) / 2;
        const hh = Math.abs(num(h.height, 60)) / 2;
        return [place(-w, -hh), place(w, -hh), place(w, hh), place(-w, hh)];
      }
    }
  };
  var costumeHull = (target, renderer) => {
    if (!renderer || !Number.isInteger(target.drawableID)) {
      return null;
    }
    try {
      renderer.getBounds(target.drawableID);
      const drawable = renderer._allDrawables[target.drawableID];
      const pts = drawable && drawable._getTransformedHullPoints && drawable._getTransformedHullPoints();
      if (!pts || pts.length < 3) {
        return null;
      }
      const flat = [];
      for (const [x, y] of pts) {
        flat.push(x, y);
      }
      return flat;
    } catch {
      return null;
    }
  };
  var DEFAULT_OBJECT_DEPTH = 24;
  var DEFAULT_OBJECT_HEIGHT = 24;
  var PHYSICS_DEFAULTS = Object.freeze({ on: false, type: "dynamic" });
  var hullsOf = (target) => objectItemsOf(target, HULL_NS, HULL_DEFAULTS).filter((h) => h.on !== false && !h.sensor);
  var castOf = (target, material, view = "side") => {
    let cast = material?.cast || "auto";
    let shape = material?.shape || "auto";
    if (cast === "costume") {
      cast = "object";
      shape = "costume";
    }
    const hasHulls = hullsOf(target).length > 0;
    const none = { kind: "none", z0: 0, z1: 0, depth: 0, shape: "hull", upright: false };
    if (cast === "auto") {
      if (!hasHulls) {
        return none;
      }
      const body = objectDataOf(target, "physics", PHYSICS_DEFAULTS);
      cast = view !== "oblique" && body.on && body.type === "static" ? "wall" : "object";
    }
    if (cast === "none") {
      return none;
    }
    const stand = material?.stand || "auto";
    const upright = view === "oblique" && cast === "object" && stand !== "flat";
    if (shape === "auto") {
      shape = "costume";
    }
    const depth = Math.max(0, num(material?.lift));
    const height = Math.max(0, num(material?.height));
    if (cast === "wall") {
      return { kind: "wall", z0: 0, z1: view === "side" || height <= 0 ? Infinity : height, depth: 0, shape, upright: false };
    }
    if (view === "side") {
      const z0 = depth > 0 ? depth : DEFAULT_OBJECT_DEPTH;
      return { kind: "object", z0, z1: z0 + height, depth: z0, shape, upright: false };
    }
    return {
      kind: "object",
      z0: depth,
      z1: depth + (height > 0 ? height : DEFAULT_OBJECT_HEIGHT),
      depth,
      shape,
      upright,
      thickness: upright ? height : 0
    };
  };
  var standsUp = (material, cast, view) => {
    if (view !== "oblique") {
      return false;
    }
    const stand = material?.stand || "auto";
    return stand === "upright" || stand === "auto" && cast.upright;
  };
  var occludersOf = (target, shape, renderer) => {
    if (shape === "costume") {
      const hull = costumeHull(target, renderer);
      return hull ? [hull] : [];
    }
    const out = [];
    for (const h of hullsOf(target)) {
      if (h.on === false || h.sensor) {
        continue;
      }
      if (h.source === "costume") {
        const hull = costumeHull(target, renderer);
        if (hull) {
          out.push(hull);
        }
        continue;
      }
      const local = localShape(h);
      if (!local) {
        continue;
      }
      const flat = [];
      for (const [x, y] of local) {
        const p = localOnStage(target, { x, y });
        flat.push(p.x, p.y);
      }
      out.push(flat);
    }
    return out;
  };

  // lighting/src/migrate.js
  var num2 = (v) => Number.isFinite(Number(v)) ? Number(v) : null;
  var round = (v, digits = 2) => {
    const k = 10 ** digits;
    return Math.round(v * k) / k;
  };
  var isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
  var isOld = (d) => isObject(d) && !(Number(d.v) >= DATA_VERSION);
  var rename = (d, from, to) => {
    if (!(from in d)) {
      return false;
    }
    if (!(to in d)) {
      d[to] = d[from];
    }
    delete d[from];
    return true;
  };
  var migrateLight = (item, inScene2) => {
    if (!isObject(item)) {
      return item;
    }
    const old = isOld(item);
    const d = { ...item };
    let changed = false;
    changed = rename(d, "colour", "color") || changed;
    if (d.flicker === "torch") {
      d.flicker = "fire";
      changed = true;
    }
    if (d.whenHidden === "on") {
      d.whenHidden = "keep";
      changed = true;
    }
    if ("sourceRadius" in d) {
      if (!("shadowSoftness" in d) && num2(d.sourceRadius) !== null) {
        d.shadowSoftness = round(num2(d.sourceRadius) * 10);
      }
      delete d.sourceRadius;
      changed = true;
    }
    if (old) {
      if (num2(d.intensity) !== null) {
        d.intensity = round(num2(d.intensity) * 100);
      }
      if (num2(d.halo) !== null) {
        d.halo = round(num2(d.halo) * 100);
      }
      if (inScene2) {
        let a = ((90 + (num2(d.direction) ?? 0)) % 360 + 360) % 360;
        if (a > 180) {
          a -= 360;
        }
        d.direction = a;
      }
      d.v = DATA_VERSION;
      changed = true;
    }
    return changed ? d : item;
  };
  var migrateMaterial = (mat) => {
    if (!isObject(mat)) {
      return { mat, maps: null, strength: null };
    }
    const d = { ...mat };
    let changed = false;
    changed = rename(d, "local", "receiveLights") || changed;
    changed = rename(d, "depth", "lift") || changed;
    let maps = null;
    let strength = null;
    if (isObject(d.normals)) {
      maps = d.normals;
    }
    if ("normals" in d) {
      delete d.normals;
      changed = true;
    }
    if ("normal" in d) {
      strength = num2(d.normal);
      delete d.normal;
      changed = true;
    }
    if (d.cast === "costume") {
      d.cast = "object";
      if (!d.shape || d.shape === "auto") {
        d.shape = "costume";
      }
      changed = true;
    }
    if (isOld(mat)) {
      d.v = DATA_VERSION;
      changed = true;
    }
    return { mat: changed ? d : mat, maps, strength };
  };
  var viewOf = (raw) => raw === "top" || raw === "topdown" ? "topdown" : raw === "oblique" ? "oblique" : "side";
  var migrateScene = (scene) => {
    if (!isObject(scene)) {
      return scene;
    }
    let next = scene;
    if (isObject(scene.world) && scene.world.view === "top") {
      next = { ...next, world: { ...scene.world, view: "topdown" } };
    }
    const src = scene.lighting;
    if (!isObject(src)) {
      return next;
    }
    const old = isOld(src);
    const d = { ...src };
    let changed = false;
    changed = rename(d, "enabled", "on") || changed;
    changed = rename(d, "ambient", "ambientColor") || changed;
    changed = rename(d, "sky", "skyColor") || changed;
    changed = rename(d, "sunColour", "sunColor") || changed;
    changed = rename(d, "sunAngle", "sunDirection") || changed;
    changed = rename(d, "haze", "mist") || changed;
    if ("sunSoftness" in d) {
      if (!("sunShadowSoftness" in d) && num2(d.sunSoftness) !== null) {
        d.sunShadowSoftness = round(num2(d.sunSoftness) * 50);
      }
      delete d.sunSoftness;
      changed = true;
    }
    if ("view" in d) {
      if (!isObject(next.world) || typeof next.world.view === "undefined") {
        next = { ...next, world: { v: 1, ...isObject(next.world) ? next.world : {}, view: viewOf(d.view) } };
      }
      delete d.view;
      changed = true;
    }
    if (Array.isArray(d.lights)) {
      const lights = d.lights.map((l) => migrateLight(l, true));
      if (lights.some((l, i) => l !== d.lights[i])) {
        d.lights = lights;
        changed = true;
      }
    }
    if (old) {
      d.v = DATA_VERSION;
      changed = true;
    }
    return changed ? { ...next, lighting: d } : next;
  };
  var migrateRow = (row, onMaps) => {
    if (!isObject(row)) {
      return row;
    }
    let next = row;
    const lights = row.items && row.items.light;
    if (Array.isArray(lights)) {
      const list = lights.map((l) => migrateLight(l, false));
      if (list.some((l, i) => l !== lights[i])) {
        next = { ...next, items: { ...next.items, light: list } };
      }
    }
    const data = next.data;
    if (isObject(data) && "material" in data) {
      const moved = { ...data };
      if (!(MATERIAL_NS in moved)) {
        moved[MATERIAL_NS] = moved.material;
      }
      delete moved.material;
      next = { ...next, data: moved };
    }
    const mat = next.data && next.data[MATERIAL_NS];
    if (isObject(mat)) {
      const out = migrateMaterial(mat);
      if (out.mat !== mat) {
        next = { ...next, data: { ...next.data, [MATERIAL_NS]: out.mat } };
      }
      if (out.maps) {
        onMaps(out.maps, out.strength, out.mat);
      }
    }
    return next;
  };
  var migrated = /* @__PURE__ */ new WeakSet();
  function migrateStore(target) {
    const store = target && target.extensionStorage && target.extensionStorage[STORE_KEY];
    if (!isObject(store) || migrated.has(store)) {
      return false;
    }
    migrated.add(store);
    let changed = false;
    if (target.isStage) {
      if (isObject(store.scene)) {
        const next = migrateScene(store.scene);
        if (next !== store.scene) {
          store.scene = next;
          changed = true;
        }
      }
      return changed;
    }
    const costumes = target.sprite && target.sprite.costumes || [];
    const pending = [];
    if (isObject(store.objects)) {
      for (const key of Object.keys(store.objects)) {
        const next = migrateRow(store.objects[key], (maps, strength, mat) => pending.push({ objectId: key, maps, strength, mat }));
        if (next !== store.objects[key]) {
          store.objects = { ...store.objects, [key]: next };
          changed = true;
        }
      }
    }
    if (isObject(store.costumes)) {
      for (const key of Object.keys(store.costumes)) {
        const next = migrateRow(store.costumes[key], () => void 0);
        if (next !== store.costumes[key]) {
          store.costumes = { ...store.costumes, [key]: next };
          changed = true;
        }
      }
    }
    for (const { objectId, maps, strength, mat } of pending) {
      const relief = strength !== null && strength !== 100 ? round((num2(mat.relief) ?? 100) * strength / 100) : null;
      for (const name of Object.keys(maps)) {
        const url = maps[name];
        if (typeof url !== "string" || !url) {
          continue;
        }
        const hits = costumes.filter((c) => fullNameOfCostume(c) === name);
        const list = hits.length ? hits : costumes.filter((c) => {
          if (c.name !== name) {
            return false;
          }
          const full = fullNameOfCostume(c);
          const at = full.lastIndexOf("//");
          const folder = at > 0 ? full.slice(0, at) : "";
          return objectId === "" || folder === objectId || folder.startsWith(`${objectId}//`);
        });
        for (const c of list) {
          const full = fullNameOfCostume(c);
          const row = isObject(store.costumes) && store.costumes[full] || { anchors: [], data: {}, items: {} };
          const own = row.data && row.data[MATERIAL_NS] || {};
          store.costumes = {
            ...isObject(store.costumes) ? store.costumes : {},
            [full]: {
              ...row,
              data: { ...row.data, [MATERIAL_NS]: { ...own, normalMap: url, ...relief === null ? {} : { relief }, v: DATA_VERSION } }
            }
          };
          changed = true;
        }
      }
    }
    return changed;
  }

  // lighting/src/sample.js
  var NEAR_LIGHT = 0.95;
  var UPRIGHT_DEPTH = 0.35;
  var UPRIGHT_MIN_DEPTH = 4;
  var UPRIGHT_FRONT = 6;
  var UPRIGHT_STRIP = 4;
  var OVERHEAD_FADE = 12;
  var OVERHEAD_FROM = 0.6;
  var OVERHEAD_TO = 0.85;
  var SUN_LONGEST = 4e3;
  var smoothstep = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / Math.max(b - a, 1e-6)));
    return t * t * (3 - 2 * t);
  };
  var luminance = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  var fromLight = (z, h) => h / (h - Math.min(z, h * NEAR_LIGHT));
  var inside = (pts, x, y) => {
    let hit = false;
    const n = pts.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = pts[i * 2];
      const yi = pts[i * 2 + 1];
      const xj = pts[j * 2];
      const yj = pts[j * 2 + 1];
      if (yi > y !== yj > y && x < (xj - xi) * (y - yi) / (yj - yi) + xi) {
        hit = !hit;
      }
    }
    return hit;
  };
  var crosses = (ax, ay, bx, by, cx, cy, dx, dy) => {
    const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
    if (d1 > 0 === d2 > 0 && d1 !== 0 && d2 !== 0) {
      return false;
    }
    const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
    const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
    if (d3 > 0 === d4 > 0 && d3 !== 0 && d4 !== 0) {
      return false;
    }
    return !(d1 === 0 && d2 === 0);
  };
  var segmentHits = (pts, ax, ay, bx, by) => {
    const n = pts.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      if (crosses(ax, ay, bx, by, pts[j * 2], pts[j * 2 + 1], pts[i * 2], pts[i * 2 + 1])) {
        return true;
      }
    }
    return false;
  };
  var hullOf = (points) => {
    const n = points.length / 2;
    if (n < 3) {
      return points;
    }
    const order = [];
    for (let i = 0; i < n; i++) {
      order.push(i);
    }
    order.sort((a, b) => points[a * 2] - points[b * 2] || points[a * 2 + 1] - points[b * 2 + 1]);
    const cross = (o, a, b) => (points[a * 2] - points[o * 2]) * (points[b * 2 + 1] - points[o * 2 + 1]) - (points[a * 2 + 1] - points[o * 2 + 1]) * (points[b * 2] - points[o * 2]);
    const lower = [];
    for (const i of order) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], i) <= 0) {
        lower.pop();
      }
      lower.push(i);
    }
    const upper = [];
    for (let k = order.length - 1; k >= 0; k--) {
      const i = order[k];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], i) <= 0) {
        upper.pop();
      }
      upper.push(i);
    }
    lower.pop();
    upper.pop();
    const out = [];
    for (const i of lower.concat(upper)) {
      out.push(points[i * 2], points[i * 2 + 1]);
    }
    return out;
  };
  var prepareOccluders = (list, view) => {
    const side = view === "side";
    const out = [];
    for (const o of list || []) {
      const pts = o && o.points;
      if (!pts || pts.length < 6) {
        continue;
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < pts.length; i += 2) {
        minX = Math.min(minX, pts[i]);
        maxX = Math.max(maxX, pts[i]);
        minY = Math.min(minY, pts[i + 1]);
        maxY = Math.max(maxY, pts[i + 1]);
      }
      const wall = o.kind !== "object";
      const z0 = Math.max(0, Number(o.z0 ?? o.depth) || 0);
      const top = Number(o.z1);
      let z1 = Number.isFinite(top) ? Math.max(z0, top) : Infinity;
      if (wall && side) {
        z1 = Infinity;
      } else if (!wall && !Number.isFinite(z1)) {
        z1 = z0;
      }
      const upright = !wall && !side && Boolean(o.upright);
      let base = minY;
      if (upright && Number.isFinite(Number(o.base))) {
        base = Math.min(minY, Number(o.base));
      }
      const thick = Number(o.thickness);
      out.push({
        owner: o.owner,
        pts,
        wall,
        z0,
        z1,
        upright,
        base,
        back: upright ? thick > 0 ? thick : Math.max(Math.min(maxX - minX, maxY - minY) * UPRIGHT_DEPTH, UPRIGHT_MIN_DEPTH) : 0,
        minX,
        minY,
        maxX,
        maxY
      });
    }
    return out;
  };
  var pointShadow = (o, fx, fy, h) => {
    const pts = o.pts;
    const out = [];
    if (o.upright) {
      for (let i = 0; i < pts.length; i += 2) {
        const k = fromLight(pts[i + 1] - o.base, h);
        for (let b = 0; b < 2; b++) {
          const gy = o.base + b * o.back;
          out.push(fx + (pts[i] - fx) * k, fy + (gy - fy) * k);
        }
      }
      return hullOf(out);
    }
    const k0 = fromLight(o.z0, h);
    const k1 = fromLight(o.z1, h);
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i] - fx;
      const y = pts[i + 1] - fy;
      out.push(fx + x * k0, fy + y * k0, fx + x * k1, fy + y * k1);
    }
    return hullOf(out);
  };
  var overhead = (o, fx, fy, h) => {
    const reach = smoothstep(OVERHEAD_FROM, OVERHEAD_TO, (o.maxY - o.base) / Math.max(h, 1e-3));
    if (reach <= 0) {
      return 1;
    }
    const dx = Math.max(o.minX - 3 - fx, 0, fx - (o.maxX + 3));
    const dy = Math.max(o.base - UPRIGHT_FRONT - fy, 0, fy - (o.base + UPRIGHT_STRIP));
    const near = 1 - smoothstep(0, OVERHEAD_FADE, Math.hypot(dx, dy));
    return 1 - near * reach;
  };
  var pointShadowed = (occluders, view, light, at) => {
    const side = view === "side";
    const { x: fx, y: fy, h } = light;
    for (const o of occluders) {
      if (o.owner !== null && typeof o.owner !== "undefined" && (o.owner === light.owner || o.owner === at.owner)) {
        continue;
      }
      if (o.maxX < fx - light.radius || o.minX > fx + light.radius || o.maxY < fy - light.radius || o.minY > fy + light.radius) {
        continue;
      }
      if (o.wall && (side || o.z1 >= h * NEAR_LIGHT)) {
        if (inside(o.pts, fx, fy)) {
          continue;
        }
        if (inside(o.pts, at.x, at.y) || segmentHits(o.pts, fx, fy, at.x, at.y)) {
          return true;
        }
        continue;
      }
      if (o.z0 >= h * NEAR_LIGHT) {
        continue;
      }
      const grounded = o.upright || o.z0 < 0.5;
      if (!grounded && !at.back) {
        continue;
      }
      if (o.upright && overhead(o, fx, fy, h) < 0.5) {
        continue;
      }
      if (!inside(pointShadow(o, fx, fy, h), at.x, at.y)) {
        continue;
      }
      if (grounded && !o.upright && inside(o.pts, at.x, at.y)) {
        continue;
      }
      return true;
    }
    return false;
  };
  var sunShadowed = (occluders, view, sun, at) => {
    const side = view === "side";
    const rad = (Number(sun.direction) || 0) * Math.PI / 180;
    const tx = Math.sin(rad);
    const ty = Math.cos(rad);
    const lift = Math.max(Math.tan(Math.max(Number(sun.elevation) || 0, 5) * Math.PI / 180), 0.05);
    for (const o of occluders) {
      if (o.owner !== null && typeof o.owner !== "undefined" && o.owner === at.owner) {
        continue;
      }
      if (o.wall && side) {
        if (inside(o.pts, at.x, at.y) || segmentHits(o.pts, at.x, at.y, at.x + tx * SUN_LONGEST, at.y + ty * SUN_LONGEST)) {
          return true;
        }
        continue;
      }
      const grounded = o.upright || o.z0 < 0.5;
      if (!grounded && !at.back) {
        continue;
      }
      const pts = o.pts;
      const cloud = [];
      if (o.upright) {
        for (let i = 0; i < pts.length; i += 2) {
          const along = Math.min((pts[i + 1] - o.base) / lift, SUN_LONGEST);
          for (let b = 0; b < 2; b++) {
            cloud.push(pts[i] - tx * along, o.base + b * o.back - ty * along);
          }
        }
      } else {
        const s0 = Math.min(o.z0 / lift, SUN_LONGEST);
        const s1 = Math.min(o.z1 / lift, SUN_LONGEST);
        if (s1 <= 0) {
          continue;
        }
        for (let i = 0; i < pts.length; i += 2) {
          cloud.push(pts[i] - tx * s0, pts[i + 1] - ty * s0, pts[i] - tx * s1, pts[i + 1] - ty * s1);
        }
      }
      if (!inside(hullOf(cloud), at.x, at.y)) {
        continue;
      }
      if (grounded && !o.upright && inside(o.pts, at.x, at.y)) {
        continue;
      }
      return true;
    }
    return false;
  };
  var brightnessAt = ({ at, view, ambient, sky, lights, occluders }) => {
    let total = luminance(ambient) + (view === "side" ? 0 : luminance(sky));
    for (const l of lights) {
      const lum = luminance(l.color) * l.intensity;
      if (lum <= 0) {
        continue;
      }
      if (l.type === "sun") {
        if (l.shadows === false || !occluders.length || !sunShadowed(occluders, view, l, at)) {
          total += lum;
        }
        continue;
      }
      const fx = l.x;
      const fy = view === "oblique" ? l.y - l.height : l.y;
      const dx = at.x - fx;
      const dy = at.y - fy;
      const d = Math.hypot(dx, dy) / Math.max(l.radius, 1e-3);
      if (d >= 1) {
        continue;
      }
      let window2 = 1 - d * d;
      window2 *= window2;
      let a = window2 / (1 + l.falloff * 4 * d * d);
      if (l.type === "spot" && d > 0) {
        const rad = l.direction * Math.PI / 180;
        const cos = (dx * Math.sin(rad) + dy * Math.cos(rad)) / Math.hypot(dx, dy);
        const outer = Math.cos(Math.min(179, l.angle) / 2 * Math.PI / 180);
        const inner = Math.cos(Math.max(0, l.angle / 2 - l.softness) * Math.PI / 180);
        const k = Math.min(1, Math.max(0, (cos - outer) / Math.max(inner - outer, 1e-4)));
        a *= k * k * (3 - 2 * k);
      }
      if (a <= 0) {
        continue;
      }
      if (l.shadows !== false && occluders.length && pointShadowed(occluders, view, { x: fx, y: fy, h: Math.max(1, l.height), owner: l.owner, radius: l.radius }, at)) {
        continue;
      }
      total += lum * a;
    }
    return Math.round(total * 1e3) / 10;
  };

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
    const cache = /* @__PURE__ */ new WeakMap();
    const blank = Object.freeze({ ...defaults });
    return (stage) => {
      if (!stage) {
        return blank;
      }
      const store = stage.extensionStorage?.[STORE_KEY] ?? null;
      const raw = store?.scene?.[ns] ?? null;
      const v = stageVersion(stage);
      const hit = cache.get(stage);
      if (hit && hit.store === store && hit.raw === raw && hit.v === v) {
        return hit.data;
      }
      const data = raw ? Object.freeze({ ...defaults, ...raw }) : blank;
      cache.set(stage, { store, raw, v, data });
      return data;
    };
  }

  // core/src/scene-clock.js
  var KEY = Symbol.for("gandi.engine.sceneClock");
  var MAX_STEP = 0.1;
  var createClock = (runtime) => {
    const times = /* @__PURE__ */ new WeakMap();
    const bare = { t: 0, dt: 0, at: 0 };
    let last = null;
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
    const advance = (e, d) => {
      e.realDt = d;
      e.real = (e.real || 0) + d;
      const held = Math.min(d, e.hold || 0);
      e.hold = Math.max(0, (e.hold || 0) - held);
      e.dt = Math.min(MAX_STEP, d - held) * (e.rate === void 0 ? 1 : e.rate);
      e.t += e.dt;
      e.at = step;
    };
    const deltaOf = (e) => e.at === step ? e.dt : 0;
    const foreground = () => runtime.getForegroundStage?.() ?? runtime.getTargetForStage?.() ?? null;
    const stageOf = (target) => (target && runtime.getStageForTarget?.(target)) ?? runtime.getTargetForStage?.() ?? null;
    const tick = () => {
      const now = performance.now();
      const dt = last === null ? 0 : Math.max(0, (now - last) / 1e3);
      last = now;
      step++;
      advance(bare, dt);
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
          advance(entry(stage), scene.paused ? 0 : dt);
        }
      }
      if (!any) {
        const stage = foreground();
        if (stage) {
          advance(entry(stage), dt);
        }
      }
    };
    const shake = () => {
      const renderer = runtime.renderer;
      if (!renderer || !renderer.updateWorldShake) return;
      const e = entry(foreground());
      const t = (e.real || 0) - e.start;
      if (t >= 0 && t < e.duration) {
        const a = e.amplitude * Math.pow(1 - t / e.duration, 2);
        renderer.updateWorldShake(a * Math.cos(t * 79), a * Math.sin(t * 103));
      } else if (renderer._worldShake) {
        renderer.updateWorldShake(0, 0);
      }
    };
    const controls = /* @__PURE__ */ new Set();
    const control = (stage) => {
      const e = entry(stage || foreground());
      controls.add(e);
      return e;
    };
    const reset = () => {
      for (const e of controls) {
        e.hold = 0;
        e.rate = 1;
        e.duration = 0;
      }
      controls.clear();
      shake();
    };
    const pause = () => {
      last = null;
    };
    runtime.on("BEFORE_EXECUTE", tick);
    runtime.on("AFTER_EXECUTE", shake);
    runtime.on("PROJECT_STOP_ALL", reset);
    runtime.on("PROJECT_RUN_PAUSE", pause);
    const clock = {
      realNow: (stage) => entry(stage || foreground()).real || 0,
      realDelta: (stage) => {
        const e = entry(stage || foreground());
        return e.at === step ? e.realDt || 0 : 0;
      },
      rate: (stage) => {
        const e = entry(stage || foreground());
        return e.rate === void 0 ? 1 : e.rate;
      },
      remaining: (stage) => entry(stage || foreground()).hold || 0,
      setRate: (stage, rate) => {
        control(stage).rate = Math.max(0, Math.min(4, Number.isFinite(rate) ? rate : 1));
      },
      freeze: (stage, seconds) => {
        const e = control(stage);
        e.hold = seconds > 0 ? Math.max(e.hold || 0, Math.min(60, seconds)) : 0;
      },
      shake: (stage, amplitude, seconds) => {
        const e = control(stage);
        e.start = e.real || 0;
        e.amplitude = Math.min(1e3, Math.max(0, Number(amplitude) || 0));
        e.duration = Math.min(60, Math.max(0, Number(seconds) || 0));
      },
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
        runtime.off("AFTER_EXECUTE", shake);
        runtime.off("PROJECT_STOP_ALL", reset);
        runtime.off("PROJECT_RUN_PAUSE", pause);
        reset();
        if (runtime[KEY] === clock) {
          delete runtime[KEY];
        }
      }
    };
    return clock;
  };
  function sceneClockOf(runtime) {
    let clock = runtime[KEY];
    if (!clock) {
      clock = createClock(runtime);
      Object.defineProperty(runtime, KEY, { value: clock, configurable: true, enumerable: false, writable: true });
    }
    return clock;
  }

  // lighting/src/runtime.js
  var num3 = (v, fallback = 0) => Number.isFinite(Number(v)) ? Number(v) : fallback;
  var QUALITY = { performance: 0.25, balanced: 0.5, quality: 1 };
  var LIGHT_RANGES = {
    intensity: [0, 2e3],
    radius: [1, 5e3],
    falloff: [0, 16],
    halo: [0, 800],
    height: [1, 5e3],
    angle: [1, 179],
    softness: [0, 90],
    shadowSoftness: [0, 1e4],
    flickerSpeed: [0, 1e3],
    flickerAmount: [0, 400]
  };
  var SCENE_RANGES = {
    exposure: [0, 1600],
    ambientIntensity: [0, 800],
    sunIntensity: [0, 800],
    skyIntensity: [0, 800],
    sunElevation: [1, 90],
    bloom: [0, 800],
    mist: [0, 800],
    vignette: [0, 100],
    saturation: [0, 400],
    contrast: [0, 400],
    warmth: [-100, 100],
    relief: [0, 400],
    bevel: [0, 64],
    specular: [0, 400],
    sunShadowSoftness: [10, 1500]
  };
  var MATERIAL_RANGES = {
    emission: [0, 800],
    receive: [0, 100],
    receiveLights: [0, 100],
    relief: [0, 400],
    lift: [0, 5e3],
    height: [0, 5e3],
    bevel: [-1, 64],
    specular: [-1, 400]
  };
  var ANGLE_KEYS = /* @__PURE__ */ new Set(["direction", "sunDirection"]);
  var FILM_TIMER = "\0film";
  var STYLE_TIMER = "\0style";
  var clampProp = (ranges, key, value) => {
    const v = Number(value);
    if (ANGLE_KEYS.has(key)) {
      const a = (v % 360 + 360) % 360;
      return a > 180 ? a - 360 : a;
    }
    const range = ranges[key];
    return range ? Math.min(range[1], Math.max(range[0], v)) : v;
  };
  var scaled = (hex, k) => hexToRgb(hex).map((v) => v * k);
  var lerpValue = (tween, k) => {
    if (tween.kind === "color") {
      const a = hexToRgb(tween.from);
      const b = hexToRgb(tween.to);
      return rgbToHex([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
    }
    if (tween.kind === "angle") {
      const delta = ((tween.to - tween.from) % 360 + 540) % 360 - 180;
      return clampProp({}, "direction", tween.from + delta * k);
    }
    return tween.from + (tween.to - tween.from) * k;
  };
  var settle = (tween) => {
    if (tween && tween.resolve) {
      const resolve = tween.resolve;
      tween.resolve = null;
      resolve();
    }
  };
  var dropTween = (map, key) => {
    const tween = map.get(key);
    if (tween) {
      map.delete(key);
      settle(tween);
    }
  };
  var putTween = (map, key, tween, wait) => {
    dropTween(map, key);
    map.set(key, tween);
    return wait ? new Promise((resolve) => {
      tween.resolve = resolve;
    }) : null;
  };
  var clearTweens = (map) => {
    for (const tween of map.values()) {
      settle(tween);
    }
    map.clear();
  };
  var flashEnvelope = (t, tau) => t < 0 ? 0 : Math.exp(-t / tau);
  var LIGHT_FLASH_TAU = 0.09;
  var POINT_FLASH_TAU = 0.12;
  var SCENE_FLASH_TAU = 0.1;
  var FLASH_FLOOR = 0.02;
  var newSceneState = () => ({
    /** 积木对画面的改动：盖在舞台那份上。 */
    override: {},
    /** 画面的渐变：键 → {kind, from, to, t0, dur, done?, resolve?} */
    tweens: /* @__PURE__ */ new Map(),
    /** 积木放的灯：名字 → {preset, base, changes, x, y, data（算好的，变了就清）} */
    placed: /* @__PURE__ */ new Map(),
    /** 积木对场景里摆的灯的改动：名字 → patch */
    patches: /* @__PURE__ */ new Map(),
    /** 被积木删掉的、编辑器里摆的灯的名字：这次运行里当它不存在 */
    removed: /* @__PURE__ */ new Set(),
    /** 场景里的灯的渐变：`名字\0键` → {name, key, kind, from, to, t0, dur, resolve?} */
    lampTweens: /* @__PURE__ */ new Map(),
    /** 场景里的灯的「闪一下」：名字 → 起始时刻 */
    lampFlash: /* @__PURE__ */ new Map(),
    /** 「在 x y 闪一下」留下的临时光 */
    flashes: [],
    /** 「画面闪一下」：{color: [r, g, b], t0} */
    sceneFlash: null
  });
  var settleState = (st) => {
    clearTweens(st.tweens);
    clearTweens(st.lampTweens);
  };
  var inScene = (target, stage) => {
    const sid = stage ? stage.sceneId : null;
    if (sid === null || typeof sid === "undefined") {
      return true;
    }
    const tid = target.sceneId ?? target.sprite?.clones?.[0]?.sceneId;
    if (tid === null || typeof tid === "undefined" || tid === sid) {
      return true;
    }
    if (tid !== "*") {
      return false;
    }
    const set = target.sceneSet ?? target.sprite?.clones?.[0]?.sceneSet;
    return !set || set === "*" || typeof set.has !== "function" || set.has(sid);
  };
  var groundOf = (target, polygons, renderer) => {
    let low = Infinity;
    for (const points of polygons) {
      for (let i = 1; i < points.length; i += 2) {
        low = Math.min(low, points[i]);
      }
    }
    try {
      const bounds = renderer && Number.isInteger(target.drawableID) ? renderer.getBounds(target.drawableID) : null;
      if (bounds && Number.isFinite(bounds.bottom)) {
        low = Math.min(low, bounds.bottom);
      }
    } catch {
    }
    return Number.isFinite(low) ? low : null;
  };
  var LightingRuntime = class {
    constructor(runtime) {
      this.runtime = runtime;
      this.clock = sceneClockOf(runtime);
      this.rigLights = /* @__PURE__ */ new Map();
      this.scenes = /* @__PURE__ */ new Map();
      this.rigTweens = /* @__PURE__ */ new Map();
      this.rigFlash = /* @__PURE__ */ new Map();
      this.matTweens = /* @__PURE__ */ new Map();
      this.lastLights = [];
      this._lightsDirty = true;
      this._signature = [];
      this._sceneSignature = [];
      this._stageParamsFor = -1;
      this.materials = /* @__PURE__ */ new Map();
      this._occluderCache = /* @__PURE__ */ new Map();
      this._occluderList = [];
      this._occluderRev = 0;
      this._prepared = { rev: -1, view: "", extra: 0, list: [] };
      this._backs = /* @__PURE__ */ new WeakMap();
      this._skinNormals = /* @__PURE__ */ new Map();
      this._mergedLamps = /* @__PURE__ */ new WeakMap();
      this._brightness = /* @__PURE__ */ new WeakMap();
      this._stepNo = 0;
      this._view = "side";
      this._preview = { light: null, scene: null };
      this._readScene = createSceneReader(SCENE_NS, SCENE_DEFAULTS);
      this.lightRig = null;
      this.materialRig = null;
      this.note = "";
      this._stop = () => this.resetOverrides();
      this._loaded = () => this.onProjectLoaded();
      this._switched = () => {
        const stage = this.foregroundStage();
        this.clearScene(stage);
        this.clearTargets((target) => inScene(target, stage));
      };
      runtime.on("PROJECT_STOP_ALL", this._stop);
      runtime.on("PROJECT_LOADED", this._loaded);
      runtime.on("SCENE_SWITCHED", this._switched);
      this._migrate(true);
    }
    /** rig-sync 建好之后交进来：渐变要往它们的覆盖里写。 */
    attach({ lightRig, materialRig }) {
      this.lightRig = lightRig;
      this.materialRig = materialRig;
    }
    get pipeline() {
      return this.runtime.renderer?.lighting ?? null;
    }
    get supported() {
      return Boolean(this.pipeline?.supported);
    }
    /* ---------------------------------------------------------------- 场景 */
    /** 画出来的那个场景的舞台。 */
    foregroundStage() {
      const rt = this.runtime;
      return rt.getForegroundStage?.() ?? rt.getTargetForStage?.() ?? null;
    }
    /** 这个角色所在场景的舞台（积木里用：线程在跑哪个场景就是哪个）。 */
    stageFor(target) {
      const rt = this.runtime;
      return (target && rt.getStageForTarget?.(target)) ?? rt.getTargetForStage?.() ?? null;
    }
    stateOf(stage) {
      let st = this.scenes.get(stage);
      if (!st) {
        st = newSceneState();
        this.scenes.set(stage, st);
      }
      return st;
    }
    /** 这个场景的引擎时间（秒）。 */
    now(stage) {
      return this.clock.now(stage);
    }
    /** 舞台那一节存的（合并过默认值）。 */
    sceneData(stage) {
      return this._readScene(stage);
    }
    /** 这个场景现在生效的设置：存档那份，盖上积木的改动。 */
    scene(stage = this.foregroundStage()) {
      const st = this.scenes.get(stage);
      const data = this._readScene(stage);
      return st && Object.keys(st.override).length ? { ...data, ...st.override } : data;
    }
    /** 视角：`side` | `topdown` | `oblique`。 */
    viewOf(stage = this.foregroundStage()) {
      return sceneViewOf(this.runtime, stage);
    }
    /** 积木改画面：盖在舞台那份上，停止时清掉。这几项正在进行的渐变作废（等它的积木放行）。 */
    setScene(stage, patch) {
      const st = this.stateOf(stage);
      for (const key of Object.keys(patch)) {
        dropTween(st.tweens, key);
      }
      if ("film" in patch) {
        dropTween(st.tweens, FILM_TIMER);
      }
      if ("sun" in patch && st.tweens.get("sunIntensity")?.done) {
        dropTween(st.tweens, "sunIntensity");
      }
      Object.assign(st.override, patch);
    }
    /**
     * 在几秒内把画面的一项变过去。
     * @param {object} stage 舞台
     * @param {string} key 哪一项
     * @param {*} to 变成多少（颜色是 `#rrggbb`）
     * @param {number} seconds 几秒
     * @param {{done?: function, wait?: boolean}} [opts] done：变完之后做什么；wait：回一个等它变完的 Promise
     * @returns {?Promise} 要等的话是 Promise；马上就到位了是 null
     */
    fadeScene(stage, key, to, seconds, { done, wait } = {}) {
      const st = this.stateOf(stage);
      const from = this.scene(stage)[key];
      if (!(seconds > 0)) {
        dropTween(st.tweens, key);
        st.override[key] = to;
        done?.(st);
        return null;
      }
      const kind = STYLE_COLOR_KEYS.includes(key) ? "color" : ANGLE_KEYS.has(key) ? "angle" : "number";
      return putTween(st.tweens, key, {
        kind,
        from: kind === "color" ? String(from) : num3(from),
        to: kind === "color" ? String(to) : num3(to),
        t0: this.now(stage),
        dur: seconds,
        done
      }, wait);
    }
    /**
     * 换成一种风格：马上换，或者在几秒内整套渐变过去。
     * @param {object} stage 舞台
     * @param {{id: string, patch: object}} style 风格
     * @param {number} [seconds] 几秒；0 就是马上
     * @returns {?Promise} 渐变的话是「整套变完」的 Promise；马上换是 null
     */
    applyStyle(stage, style, seconds = 0) {
      const st = this.stateOf(stage);
      const patch = style.patch || {};
      dropTween(st.tweens, STYLE_TIMER);
      dropTween(st.tweens, FILM_TIMER);
      if (!(seconds > 0)) {
        const values = {};
        for (const key of STYLE_KEYS) {
          if (key in patch) {
            values[key] = patch[key];
          }
        }
        this.setScene(stage, { ...values, style: style.id });
        return null;
      }
      const now = this.scene(stage);
      st.override.style = style.id;
      const sunOn = Boolean(now.sun);
      const wantSun = "sun" in patch ? Boolean(patch.sun) : sunOn;
      for (const key of STYLE_KEYS) {
        if (!(key in patch) || key === "sun" || key === "film") {
          continue;
        }
        if (key.startsWith("sun") && !sunOn && wantSun) {
          if (key === "sunIntensity") {
            st.override.sunIntensity = 0;
            this.fadeScene(stage, key, patch[key], seconds);
          } else {
            dropTween(st.tweens, key);
            st.override[key] = patch[key];
          }
          continue;
        }
        if (key.startsWith("sun") && !wantSun) {
          continue;
        }
        this.fadeScene(stage, key, patch[key], seconds);
      }
      if (wantSun && !sunOn) {
        st.override.sun = true;
        if (!("sunIntensity" in patch)) {
          const target = num3(now.sunIntensity, 50);
          st.override.sunIntensity = 0;
          this.fadeScene(stage, "sunIntensity", target, seconds);
        }
      } else if (!wantSun && sunOn) {
        const keep = num3(now.sunIntensity, 50);
        this.fadeScene(stage, "sunIntensity", 0, seconds, { done: (state) => {
          state.override.sun = false;
          state.override.sunIntensity = keep;
        } });
      }
      const t0 = this.now(stage);
      if ("film" in patch && Boolean(patch.film) !== Boolean(now.film)) {
        putTween(st.tweens, FILM_TIMER, { kind: "number", from: 0, to: 1, t0, dur: seconds, hidden: true, done: (state) => {
          state.override.film = Boolean(patch.film);
        } }, false);
      }
      return putTween(st.tweens, STYLE_TIMER, { kind: "number", from: 0, to: 1, t0, dur: seconds, hidden: true }, true);
    }
    /** 画面闪一下：环境光上加一层这个颜色，很快落回去。 */
    flashScene(stage, color2) {
      const st = this.stateOf(stage);
      st.sceneFlash = { color: hexToRgb(color2), t0: this.now(stage) };
    }
    /** 在一点闪一下：一团临时的光，亮完自己消失。 */
    flashAt(stage, x, y, color2, radius) {
      const st = this.stateOf(stage);
      st.flashes.push({ x, y, color: hexToRgb(color2), radius: Math.max(1, radius), t0: this.now(stage) });
      if (st.flashes.length > LIMITS.flashes) {
        st.flashes.splice(0, st.flashes.length - LIMITS.flashes);
      }
    }
    /* ---------------------------------------------------------------- 场景里的灯 */
    /** 舞台那一节里摆的灯（存档里的原件）。 */
    _editorLamps(stage) {
      const list = this._readScene(stage).lights;
      return Array.isArray(list) ? list : [];
    }
    _hasEditorLamp(stage, st, name) {
      return !st.removed.has(name) && this._editorLamps(stage).some((d) => d && typeof d === "object" && String(d.name ?? "") === name);
    }
    /**
     * 这个场景里的灯：编辑器摆的（盖上积木的改动；被积木删掉的不算）在前，积木放的在后。
     * @param {object} stage 舞台
     * @returns {Array<{name: string, placed: boolean, data: object}>} 灯
     */
    sceneLamps(stage) {
      const st = this.scenes.get(stage);
      const out = [];
      for (const raw of this._editorLamps(stage)) {
        if (!raw || typeof raw !== "object") {
          continue;
        }
        const name = String(raw.name ?? "");
        if (st && st.removed.has(name)) {
          continue;
        }
        let merged = this._mergedLamps.get(raw);
        if (!merged) {
          merged = Object.freeze({ ...SCENE_LIGHT_DEFAULTS, ...raw });
          this._mergedLamps.set(raw, merged);
        }
        const patch = st ? st.patches.get(name) : null;
        out.push({ name, placed: false, data: patch ? { ...merged, ...patch } : merged });
      }
      if (st) {
        for (const [name, lamp] of st.placed) {
          if (!lamp.data) {
            lamp.data = { ...lamp.base, ...lamp.changes, name, on: lamp.changes.on !== false, x: lamp.x, y: lamp.y };
          }
          out.push({ name, placed: true, data: lamp.data });
        }
      }
      return out;
    }
    /** 这个场景里叫这个名字的灯（重名的全算）。 */
    lampsNamed(stage, name) {
      return this.sceneLamps(stage).filter((l) => l.name === name);
    }
    /**
     * 放一盏有名字的灯。
     *
     * 名字就是那一盏：积木已经放过同名的，就是改它——同一个预设只挪位置（改过的值、渐变、开没开都
     * 不动），换了预设才换成新的那一套（积木改过的值照样留着）。放在重复执行里、重跑一遍初始化，
     * 都不会越放越多。编辑器里摆的同名的灯不归这一块管，不会被它换掉。
     * 名额满了，最早放的那一盏退场。
     */
    placeLamp(stage, name, x, y, preset) {
      const st = this.stateOf(stage);
      const had = st.placed.get(name);
      if (had) {
        had.x = x;
        had.y = y;
        if (had.preset !== preset.id) {
          had.preset = preset.id;
          had.base = { ...SCENE_LIGHT_DEFAULTS, ...preset.patch };
        }
        had.data = null;
        this._lightsDirty = true;
        return;
      }
      if (st.placed.size >= LIMITS.placed) {
        const first = st.placed.keys().next().value;
        st.placed.delete(first);
        if (!this._hasEditorLamp(stage, st, first)) {
          this._forgetLamp(st, first);
        }
        this.note = `\u79EF\u6728\u653E\u7684\u706F\u8D85\u8FC7 ${LIMITS.placed} \u76CF\uFF0C\u6700\u65E9\u653E\u7684\u300C${first}\u300D\u9000\u573A\u4E86`;
      }
      st.placed.set(name, { preset: preset.id, base: { ...SCENE_LIGHT_DEFAULTS, ...preset.patch }, changes: {}, x, y, data: null });
      this._lightsDirty = true;
    }
    /** 这个名字上挂着的渐变和闪光都不要了（等它的积木放行）。 */
    _forgetLamp(st, name) {
      for (const key of [...st.lampTweens.keys()]) {
        if (key.startsWith(`${name}\0`)) {
          dropTween(st.lampTweens, key);
        }
      }
      st.lampFlash.delete(name);
    }
    /** 改场景里叫这个名字的灯。`keepTween` 是渐变自己在写，不作废渐变。 */
    patchLamp(stage, name, patch, keepTween = false) {
      const st = this.stateOf(stage);
      if (!keepTween) {
        for (const key of Object.keys(patch)) {
          dropTween(st.lampTweens, `${name}\0${key}`);
        }
      }
      const placed = st.placed.get(name);
      if (placed) {
        const { x, y, ...rest } = patch;
        if (typeof x === "number") {
          placed.x = x;
        }
        if (typeof y === "number") {
          placed.y = y;
        }
        if (Object.keys(rest).length) {
          placed.changes = { ...placed.changes, ...rest };
        }
        placed.data = null;
      }
      if (this._hasEditorLamp(stage, st, name)) {
        st.patches.set(name, { ...st.patches.get(name) || {}, ...patch });
      }
      this._lightsDirty = true;
    }
    /** @returns {?Promise} 要等的话是 Promise */
    fadeLamp(stage, name, key, to, seconds) {
      const lamp = this.lampsNamed(stage, name)[0];
      if (!lamp) {
        return null;
      }
      if (!(seconds > 0)) {
        this.patchLamp(stage, name, { [key]: to });
        return null;
      }
      const st = this.stateOf(stage);
      return putTween(st.lampTweens, `${name}\0${key}`, {
        name,
        key,
        kind: ANGLE_KEYS.has(key) ? "angle" : "number",
        from: num3(lamp.data[key]),
        to: num3(to),
        t0: this.now(stage),
        dur: seconds
      }, true);
    }
    flashLamp(stage, name) {
      this.stateOf(stage).lampFlash.set(name, this.now(stage));
    }
    /** 删掉：积木放的真删；编辑器摆的这次运行里当它不存在，停止后回来。 */
    removeLamp(stage, name) {
      const st = this.stateOf(stage);
      this._forgetLamp(st, name);
      st.placed.delete(name);
      st.patches.delete(name);
      if (this._editorLamps(stage).some((d) => d && typeof d === "object" && String(d.name ?? "") === name)) {
        st.removed.add(name);
      }
      this._lightsDirty = true;
    }
    /** 删掉全部积木放的灯（编辑器摆的不动）。 */
    removePlaced(stage) {
      const st = this.scenes.get(stage);
      if (!st) {
        return;
      }
      for (const name of [...st.placed.keys()]) {
        st.placed.delete(name);
        if (!this._hasEditorLamp(stage, st, name)) {
          this._forgetLamp(st, name);
        }
      }
      this._lightsDirty = true;
    }
    /** 清掉积木对这盏灯的全部改动；积木放的灯回到放下时预设的值（位置不动）。删掉的不会因此回来。 */
    resetLamp(stage, name) {
      const st = this.scenes.get(stage);
      if (!st) {
        return;
      }
      this._forgetLamp(st, name);
      st.patches.delete(name);
      const placed = st.placed.get(name);
      if (placed) {
        placed.changes = {};
        placed.data = null;
      }
      this._lightsDirty = true;
    }
    /* ---------------------------------------------------------------- 角色身上的灯和材质 */
    setLight(id, record) {
      this.rigLights.set(id, record);
      this._lightsDirty = true;
    }
    removeLight(id) {
      if (this.rigLights.delete(id)) {
        this._lightsDirty = true;
      }
      this.rigFlash.delete(id);
    }
    /** 这盏灯这一刻在舞台上的位置（挂点算出来的）。 */
    rigLightPosition(target, itemId) {
      const record = this.rigLights.get(rigLightKey(target, itemId));
      return record ? { x: record.x, y: record.y } : null;
    }
    /** @returns {?Promise} 要等的话是 Promise */
    fadeRigLight(target, item, key, to, seconds) {
      const id = `${target.id}\0${item.id}\0${key}`;
      if (!(seconds > 0)) {
        dropTween(this.rigTweens, id);
        this.lightRig.override(target, { [key]: to }, item.id);
        return null;
      }
      const stage = this.stageFor(target);
      return putTween(this.rigTweens, id, {
        target,
        stage,
        itemId: item.id,
        key,
        kind: ANGLE_KEYS.has(key) ? "angle" : "number",
        from: num3(item[key]),
        to: num3(to),
        t0: this.now(stage),
        dur: seconds
      }, true);
    }
    /** 这盏灯的这一项被直接设了：正在进行的渐变作废。 */
    cancelRigTween(target, itemId, key) {
      dropTween(this.rigTweens, `${target.id}\0${itemId}\0${key}`);
    }
    flashRigLight(target, itemId) {
      const stage = this.stageFor(target);
      this.rigFlash.set(rigLightKey(target, itemId), { target, stage, t0: this.now(stage) });
      this._lightsDirty = true;
    }
    /** 清掉这只角色这盏灯上的渐变和闪光（覆盖由调用方在 rig-sync 那边清）。 */
    clearRigLight(target, itemId) {
      const prefix = `${target.id}\0${itemId}\0`;
      for (const key of [...this.rigTweens.keys()]) {
        if (key.startsWith(prefix)) {
          dropTween(this.rigTweens, key);
        }
      }
      this.rigFlash.delete(rigLightKey(target, itemId));
      this._lightsDirty = true;
    }
    /** @returns {?Promise} 要等的话是 Promise */
    fadeMaterial(target, key, from, to, seconds) {
      const id = `${target.id}\0${key}`;
      if (!(seconds > 0)) {
        dropTween(this.matTweens, id);
        this.materialRig.override(target, { [key]: to });
        return null;
      }
      const stage = this.stageFor(target);
      return putTween(this.matTweens, id, { target, stage, key, kind: "number", from: num3(from), to: num3(to), t0: this.now(stage), dur: seconds }, true);
    }
    cancelMaterialTween(target, key) {
      dropTween(this.matTweens, `${target.id}\0${key}`);
    }
    setMaterial(target, d) {
      if (d) {
        this.materials.set(target, d);
      } else {
        this.materials.delete(target);
      }
      this._applyDrawable(target, d, d ? castOf(target, d, this._view) : null);
      if (d) {
        this._applyNormals(target, d);
      }
    }
    /**
     * 这个角色的法线贴图交给渲染器。
     *
     * 贴图存在各张造型自己那一层（或它的文件夹那一层：一组造型共用一张），所以每一张造型各问
     * 一遍逐层覆盖的结果。皮肤是整个角色共用的（克隆体也是那几张），交一次就够；角色或克隆体
     * 被删时不收回——别的克隆体还穿着同一张皮。
     */
    _applyNormals(target, d) {
      const costumes = target?.sprite?.costumes;
      if (!Array.isArray(costumes)) {
        return;
      }
      const current = costumes[target.currentCostume];
      for (const costume of costumes) {
        const data = costume === current ? d : objectDataForCostume(target, costume, MATERIAL_NS, MATERIAL_DEFAULTS);
        this._setSkinNormal(costume.skinId, typeof data.normalMap === "string" ? data.normalMap : "");
      }
    }
    _setSkinNormal(skinId, url) {
      if (!Number.isInteger(skinId) || (this._skinNormals.get(skinId) || "") === url) {
        return;
      }
      const p = this.pipeline;
      if (!url) {
        this._skinNormals.delete(skinId);
        p?.setNormalMap(skinId, null);
        return;
      }
      this._skinNormals.set(skinId, url);
      decodeMap(url).then((image) => {
        if (this._skinNormals.get(skinId) === url) {
          this.pipeline?.setNormalMap(skinId, image);
        }
      }).catch(() => {
        if (this._skinNormals.get(skinId) === url) {
          this._skinNormals.delete(skinId);
        }
      });
    }
    /**
     * 把材质交给渲染器。「贴着表面」= 贴着后墙或地面、自己不按物体挡光：只有这些接收悬空物体的
     * 影子（一根柱子的影子落在它身后的墙上，不落在旁边另一个物体身上）。立着的（斜俯视）按
     * 脚下那块地取光。
     */
    _applyDrawable(target, d, cast) {
      const upright = Boolean(d && cast && standsUp(d, cast, this._view));
      const back = !cast || !upright && cast.kind !== "object" && num3(d.lift) <= 0;
      this._backs.set(target, { back, upright });
      const p = this.pipeline;
      if (!p || !Number.isInteger(target?.drawableID)) {
        return;
      }
      const groups = d && groupWeights(d.lightGroups);
      const surface = (data) => ({
        receive: num3(data.receive, 100) / 100,
        relief: num3(data.relief, 100) / 100,
        emission: num3(data.emission, 0) / 100,
        local: num3(data.receiveLights, 100) / 100,
        surface: data.surface,
        bevel: num3(data.bevel, -1),
        specular: num3(data.specular, -1) < 0 ? -1 : num3(data.specular, 0) / 100
      });
      const params = d ? {
        groups: groups.size ? [...groups].sort(([a], [b]) => a < b ? -1 : 1) : null,
        ...surface(d),
        shadow: d.shadow,
        back,
        upright,
        // 法线贴图的强度并进了立体感：着色器里两个数相乘，这一个恒为 1
        normal: 1,
        flipY: Boolean(d.normalFlipY)
      } : null;
      const entries = target.tilemapState?.entries;
      if (entries?.length) {
        for (const entry of entries) {
          const override = d && Array.isArray(d.layerSurfaces) && d.layerSurfaces.find((pair) => pair[0] === entry.layer.id);
          p.setDrawable(entry.drawableID, override ? { ...params, ...surface({ ...d, ...override[1] }) } : params);
        }
      } else {
        p.setDrawable(target.drawableID, params);
      }
      const canvas = canvasOf(target);
      if (Number.isInteger(canvas)) {
        p.setDrawable(canvas, params && {
          ...params,
          upright: false,
          back: true,
          shadow: params.shadow === "none" ? "none" : "pixel"
        });
      }
    }
    /* ---------------------------------------------------------------- 停止、读档 */
    /** 清掉一个场景里积木的全部改动（等渐变的积木全部放行）。 */
    clearScene(stage) {
      const st = this.scenes.get(stage);
      if (st) {
        settleState(st);
        this.scenes.set(stage, newSceneState());
      }
      this._lightsDirty = true;
    }
    /**
     * 清掉一批角色身上积木的改动：灯和受光的临时覆盖、渐变、闪光（等渐变的积木放行）。
     * @param {(target) => boolean} pick 清不清这一只
     */
    clearTargets(pick) {
      for (const tweens of [this.rigTweens, this.matTweens]) {
        for (const [id, tween] of tweens) {
          if (pick(tween.target)) {
            tweens.delete(id);
            settle(tween);
          }
        }
      }
      for (const [id, flash] of this.rigFlash) {
        if (pick(flash.target)) {
          this.rigFlash.delete(id);
        }
      }
      this.lightRig?.clearOverridesWhere?.(pick);
      this.materialRig?.clearOverridesWhere?.(pick);
      this._lightsDirty = true;
    }
    _clearAll() {
      for (const st of this.scenes.values()) {
        settleState(st);
      }
      this.scenes.clear();
      clearTweens(this.rigTweens);
      clearTweens(this.matTweens);
      this.rigFlash.clear();
      this._lightsDirty = true;
    }
    /** 停止：所有场景里积木的改动、渐变、闪光全部清掉。 */
    resetOverrides() {
      this._clearAll();
    }
    onProjectLoaded() {
      this._clearAll();
      this._preview = { light: null, scene: null };
      this._migrate(true);
    }
    /**
     * 旧版的数据升到当前版本：每份存档第一次被看到时做一次（migrateStore 自己记着看过哪些）。
     * @param {boolean} [everywhere] 连不在场上的场景一起扫（装载时）；每步只看场上的，够便宜
     */
    _migrate(everywhere = false) {
      const rt = this.runtime;
      let all = null;
      if (everywhere) {
        try {
          all = rt.scenes?.allOriginalTargets?.() ?? null;
        } catch {
          all = null;
        }
      }
      let changed = false;
      for (const target of all || rt.targets || []) {
        if (target && target.isOriginal !== false && migrateStore(target)) {
          changed = true;
        }
      }
      if (changed) {
        globalThis.__gandi3Engine?.debug?.notify?.();
      }
    }
    /* ---------------------------------------------------------------- 编辑器预览 */
    /**
     * 编辑器悬停预览：临时多画一盏灯（舞台坐标，字段同场景里的灯）。传 null 收回。
     * 不进存档、不进撤销，和积木的临时改动分开存：停止不清它。
     * @param {?object} data 灯
     */
    previewLight(data) {
      this._preview.light = data && typeof data === "object" ? { ...SCENE_LIGHT_DEFAULTS, ...data } : null;
      this._lightsDirty = true;
    }
    /**
     * 编辑器悬停预览：临时盖一层画面设置（只影响画出来的样子，积木读到的不变）。传 null 收回。
     * @param {?object} patch 场景设置
     */
    previewScene(patch) {
      this._preview.scene = patch && typeof patch === "object" ? { ...patch } : null;
    }
    /* ---------------------------------------------------------------- 每步 */
    /** 跑渐变。在 rig 同步之前调。 */
    beginStep() {
      this._stepNo++;
      this._migrate();
      const rt = this.runtime;
      const live = rt.targets || [];
      const fg = this.foregroundStage();
      for (const [stage, st] of this.scenes) {
        if (stage !== fg && !live.includes(stage)) {
          settleState(st);
          this.scenes.delete(stage);
          continue;
        }
        this._runSceneTweens(stage, st);
      }
      this._runTargetTweens(this.rigTweens, (tween, value) => {
        this.lightRig.override(tween.target, { [tween.key]: value }, tween.itemId);
      }, live);
      this._runTargetTweens(this.matTweens, (tween, value) => {
        this.materialRig.override(tween.target, { [tween.key]: value });
      }, live);
      for (const [id, flash] of this.rigFlash) {
        if (!live.includes(flash.target)) {
          this.rigFlash.delete(id);
        }
      }
    }
    _runSceneTweens(stage, st) {
      const t = this.now(stage);
      for (const [key, tween] of st.tweens) {
        const k = Math.min(1, (t - tween.t0) / tween.dur);
        if (!tween.hidden) {
          st.override[key] = lerpValue(tween, k);
        }
        if (k >= 1) {
          st.tweens.delete(key);
          tween.done?.(st);
          settle(tween);
        }
      }
      for (const [id, tween] of st.lampTweens) {
        const k = Math.min(1, (t - tween.t0) / tween.dur);
        this.patchLamp(stage, tween.name, { [tween.key]: lerpValue(tween, k) }, true);
        if (k >= 1) {
          st.lampTweens.delete(id);
          settle(tween);
        }
      }
    }
    _runTargetTweens(tweens, write, live) {
      for (const [id, tween] of tweens) {
        if (!live.includes(tween.target)) {
          tweens.delete(id);
          settle(tween);
          continue;
        }
        const k = Math.min(1, (this.now(tween.stage) - tween.t0) / tween.dur);
        write(tween, lerpValue(tween, k));
        if (k >= 1) {
          tweens.delete(id);
          settle(tween);
        }
      }
    }
    _sceneForPipeline(s, st, view, t) {
      const ambient = scaled(s.ambientColor, num3(s.ambientIntensity, 100) / 100);
      if (st && st.sceneFlash) {
        const k = 1.5 * flashEnvelope(t - st.sceneFlash.t0, SCENE_FLASH_TAU);
        if (k < FLASH_FLOOR) {
          st.sceneFlash = null;
        } else {
          for (let i = 0; i < 3; i++) {
            ambient[i] += st.sceneFlash.color[i] * k;
          }
        }
      }
      return {
        ambient,
        sky: scaled(s.skyColor, num3(s.skyIntensity, 0) / 100),
        exposure: num3(s.exposure, 100) / 100,
        bloom: num3(s.bloom, 40) / 100,
        haze: num3(s.mist, 0) / 100,
        vignette: num3(s.vignette, 0) / 100,
        saturation: num3(s.saturation, 100) / 100,
        contrast: num3(s.contrast, 100) / 100,
        warmth: num3(s.warmth, 0) / 100,
        tonemap: s.film ? "film" : "keep",
        relief: num3(s.relief, 100) / 100,
        bevel: num3(s.bevel, 5),
        specular: num3(s.specular, 35) / 100,
        resolution: QUALITY[s.quality] ?? 0.5,
        // 存档里俯视叫 topdown（和物理的走法同一个词），渲染器管线里叫 top
        view: view === "topdown" ? "top" : view
      };
    }
    /**
     * 这个场景这一刻全部的灯，交给渲染器的样子（强度、光晕已经换成倍数，乘过闪烁和闪光；
     * 影子柔和已经换成发光体的半径）。
     * @param {object} stage 舞台
     * @param {object} [s] 这个场景生效的设置
     * @returns {Array<object>} 灯
     */
    /** 一段灯的着色器能不能用。能用返回代码（空串是不用），不能用返回 null，原因在 shaderProblem。 */
    checkLightShader(code) {
      this.shaderProblem = "";
      if (!code) return "";
      const lint = lintUserShader(code, /\bvec3\s+light\s*\(\s*Light\s+\w+\s*\)/, "vec3 light(Light l)");
      if (lint) {
        this.shaderProblem = shaderProblemText([lint]);
        return null;
      }
      if (shaderQuarantined(code)) {
        this.shaderProblem = "\u4E0A\u6B21\u7528\u8FD9\u6BB5\u7740\u8272\u5668\u65F6\u663E\u5361\u51FA\u4E86\u95EE\u9898\uFF0C\u5DF2\u505C\u7528";
        return null;
      }
      return code;
    }
    /**
     * 这盏灯现在用哪段着色器。写的是代码文件时跟着文件走：编辑器里改完存盘就变；
     * 改错了留着上一段能用的，原因读得到。
     */
    lightShaderOf(d) {
      if (!d.shaderFile) return d.shader || "";
      const holders = this._shaderFiles || (this._shaderFiles = /* @__PURE__ */ new Map());
      let holder = holders.get(d.shaderFile);
      if (!holder || holder.base !== d.shader) {
        holder = { base: d.shader, code: d.shader || "" };
        holders.set(d.shaderFile, holder);
      }
      const next = shaderFileChanged(this.runtime, d.shaderFile, holder);
      if (next !== null) {
        const code = this.checkLightShader(next);
        holder.problem = this.shaderProblem;
        if (code !== null) holder.code = code;
      }
      return holder.code;
    }
    shaderFileProblem(d) {
      return d.shaderFile && this._shaderFiles?.get(d.shaderFile)?.problem || "";
    }
    collectLights(stage, s = this.scene(stage)) {
      const st = this.stateOf(stage);
      const t = this.now(stage);
      const out = [];
      if (s.sun) {
        out.push({
          type: "sun",
          color: hexToRgb(s.sunColor),
          intensity: num3(s.sunIntensity, 50) / 100,
          direction: num3(s.sunDirection, -40),
          elevation: num3(s.sunElevation, 35),
          shadows: s.sunShadows !== false,
          // 影子柔和是百分比，100 = 2°
          softness: num3(s.sunShadowSoftness, 100) / 50
        });
      }
      const add = (d, x, y, size, direction, seed2, target, gain) => {
        out.push({
          type: d.type === "spot" ? "spot" : "point",
          group: String(d.lightGroup || "").trim(),
          x,
          y,
          color: hexToRgb(d.color),
          intensity: num3(d.intensity, 140) / 100 * flickerGain(d.flicker, t + seed2, d.flickerSpeed, d.flickerAmount) * gain,
          radius: num3(d.radius, 200) * size,
          falloff: num3(d.falloff, 1),
          height: num3(d.height, 80) * size,
          halo: num3(d.halo, 0) / 100,
          direction,
          angle: num3(d.angle, 50),
          softness: num3(d.softness, 12),
          shadows: d.shadows !== false,
          // 影子柔和是百分比，100 = 发光体半径 10 个舞台单位
          sourceRadius: num3(d.shadowSoftness, 100) / 10 * size,
          shader: this.lightShaderOf(d),
          shaderParams: d.shaderParams || null,
          owner: target && target.id,
          // 挂在谁身上：镜头斜着看时灯跟着它站起来
          drawable: target ? target.drawableID : null
        });
      };
      const gainOf = (on, t0) => {
        let boost = 0;
        if (typeof t0 === "number") {
          boost = 2 * flashEnvelope(t - t0, LIGHT_FLASH_TAU);
          if (boost < FLASH_FLOOR) {
            boost = -1;
          }
        }
        return { gain: (on ? 1 : 0) + Math.max(0, boost), over: boost < 0 };
      };
      for (const [id, { target, data, x, y }] of this.rigLights) {
        if (!inScene(target, stage)) {
          continue;
        }
        const flash = this.rigFlash.get(id);
        const { gain, over } = gainOf(data.on !== false, flash ? flash.t0 : null);
        if (over) {
          this.rigFlash.delete(id);
        }
        if (gain <= 0) {
          continue;
        }
        const size = Math.abs(num3(target.size, 100)) / 100;
        add(
          data,
          x,
          y,
          size,
          data.type === "spot" ? spotDirection(target, data) : 90,
          target.id.charCodeAt(target.id.length - 1) % 7,
          target,
          gain
        );
      }
      let seed = 0;
      for (const { name, data } of this.sceneLamps(stage)) {
        const { gain, over } = gainOf(data.on !== false, st.lampFlash.has(name) ? st.lampFlash.get(name) : null);
        if (over) {
          st.lampFlash.delete(name);
        }
        seed++;
        if (gain <= 0) {
          continue;
        }
        add(data, num3(data.x), num3(data.y), 1, num3(data.direction, 180), seed, null, gain);
      }
      for (let i = st.flashes.length - 1; i >= 0; i--) {
        const f = st.flashes[i];
        const k = 3 * flashEnvelope(t - f.t0, POINT_FLASH_TAU);
        if (k < FLASH_FLOOR) {
          st.flashes.splice(i, 1);
          continue;
        }
        out.push({
          type: "point",
          x: f.x,
          y: f.y,
          color: f.color,
          intensity: k,
          radius: f.radius,
          falloff: 1,
          height: 60,
          halo: 0.8,
          direction: 90,
          angle: 50,
          softness: 12,
          shadows: true,
          sourceRadius: 20,
          owner: null
        });
      }
      return out;
    }
    /** 和上一步一模一样就不交：静止的画面不该每帧重画。 */
    _sameAsLast(lights) {
      const sig = this._signature;
      let i = 0;
      let same = true;
      const put = (v) => {
        if (sig[i] !== v) {
          same = false;
          sig[i] = v;
        }
        i++;
      };
      put(lights.length);
      for (const l of lights) {
        put(l.group);
        put(l.shader);
        put(l.shaderParams ? l.shaderParams.join() : "");
        put(l.x);
        put(l.y);
        put(l.intensity);
        put(l.radius);
        put(l.falloff);
        put(l.height);
        put(l.halo);
        put(l.direction);
        put(l.angle);
        put(l.softness);
        put(l.elevation);
        put(l.color[0]);
        put(l.color[1]);
        put(l.color[2]);
        put(l.type);
        put(l.shadows);
        put(l.sourceRadius);
        put(l.owner);
      }
      if (sig.length !== i) {
        same = false;
        sig.length = i;
      }
      return same;
    }
    /** 场景设置和上一次交的一样吗（逐项比，顺手记下这一次的）。 */
    _sameScene(scene, on) {
      const sig = this._sceneSignature;
      const now = [
        on,
        ...scene.ambient,
        ...scene.sky,
        scene.exposure,
        scene.bloom,
        scene.haze,
        scene.vignette,
        scene.saturation,
        scene.contrast,
        scene.warmth,
        scene.tonemap,
        scene.relief,
        scene.bevel,
        scene.specular,
        scene.resolution,
        scene.view
      ];
      let same = sig.length === now.length;
      for (let i = 0; i < now.length; i++) {
        if (sig[i] !== now[i]) {
          same = false;
          sig[i] = now[i];
        }
      }
      sig.length = now.length;
      return same;
    }
    /** 把前台场景这一刻的样子交给渲染器。在 rig 同步之后调。 */
    flush() {
      const stage = this.foregroundStage();
      if (!stage) {
        return;
      }
      const st = this.stateOf(stage);
      const p = this.pipeline;
      let s = this.scene(stage);
      if (this._preview.scene) {
        s = { ...s, ...this._preview.scene };
      }
      const view = this.viewOf(stage);
      if (view !== this._view) {
        this._view = view;
        this._occluderCache.clear();
        this._occludersSent = false;
        for (const [target, d] of this.materials) {
          this._applyDrawable(target, d, castOf(target, d, view));
        }
      }
      const on = s.on !== false;
      if (p) {
        const forPipeline = this._sceneForPipeline(s, st, view, this.now(stage));
        if (!this._sameScene(forPipeline, on)) {
          p.setScene(forPipeline);
          p.setEnabled(on);
          this._lightsDirty = true;
        }
        if (Number.isInteger(stage.drawableID) && this._stageParamsFor !== stage.drawableID) {
          this._stageParamsFor = stage.drawableID;
          p.setDrawable(stage.drawableID, { receive: 1, relief: 0, emission: 0 });
        }
      }
      if (!on) {
        this.lastLights = [];
        return;
      }
      this._flushOccluders(p, stage);
      const lights = this.collectLights(stage, s);
      if (this._preview.light && this._preview.light.on !== false) {
        const d = this._preview.light;
        lights.push({
          group: String(d.lightGroup || "").trim(),
          type: d.type === "spot" ? "spot" : "point",
          x: num3(d.x),
          y: num3(d.y),
          color: hexToRgb(d.color),
          intensity: num3(d.intensity, 140) / 100,
          radius: num3(d.radius, 200),
          falloff: num3(d.falloff, 1),
          height: num3(d.height, 80),
          halo: num3(d.halo, 0) / 100,
          direction: num3(d.direction, 180),
          angle: num3(d.angle, 50),
          softness: num3(d.softness, 12),
          shadows: d.shadows !== false,
          sourceRadius: num3(d.shadowSoftness, 100) / 10,
          owner: null
        });
      }
      if (p && lights.some((l) => l.shader)) {
        p.setShaderTime?.(this.now(stage));
        this.runtime.requestRedraw?.();
        if (this.runtime.renderer) this.runtime.renderer.dirty = true;
      }
      if (!this._lightsDirty && this._sameAsLast(lights)) {
        return;
      }
      this._lightsDirty = false;
      this._sameAsLast(lights);
      this.lastLights = lights;
      if (p && p.enabled) {
        p.setLights(lights);
      }
    }
    /** 挡光的形状：只重算动过的角色，全都没变就不交给渲染器。只算前台场景的角色。 */
    _flushOccluders(p, stage) {
      const renderer = this.runtime.renderer;
      const live = this.runtime.targets || [];
      let changed = false;
      const seen = /* @__PURE__ */ new Set();
      for (const [target, d] of this.materials) {
        if (!live.includes(target)) {
          this.materials.delete(target);
          continue;
        }
        if (!inScene(target, stage)) {
          continue;
        }
        const cast = castOf(target, d, this._view);
        const upright = standsUp(d, cast, this._view);
        const back = !upright && cast.kind !== "object" && num3(d.lift) <= 0;
        const was = this._backs.get(target);
        if (!was || was.back !== back || was.upright !== upright) {
          this._applyDrawable(target, d, cast);
        }
        if (cast.kind === "none" || target.visible === false) {
          continue;
        }
        seen.add(target);
        const key = `${cast.kind}|${cast.shape}|${cast.z0}|${cast.z1}|${cast.upright}|${cast.thickness}|${target.x}|${target.y}|${target.direction}|${target.size}|${target.rotationStyle}|${target.currentCostume}|${storeVersionOf(target)}`;
        const had = this._occluderCache.get(target);
        const drawable = renderer && renderer._allDrawables ? renderer._allDrawables[target.drawableID] : null;
        const shapeGen = () => drawable && typeof drawable._collisionGen === "number" ? drawable._collisionGen : 0;
        if (had && had.key === key && had.gen === shapeGen()) {
          continue;
        }
        const polygons = occludersOf(target, cast.shape, renderer);
        const gen = shapeGen();
        if (!had && polygons.length === 0) {
          this._occluderCache.set(target, { key: cast.shape === "costume" ? "" : key, gen, polygons, cast });
          continue;
        }
        this._occluderCache.set(target, {
          key: polygons.length || cast.shape !== "costume" ? key : "",
          gen,
          polygons,
          cast,
          base: cast.upright ? groundOf(target, polygons, renderer) : null
        });
        changed = true;
      }
      for (const [target, had] of this._occluderCache) {
        if (!seen.has(target)) {
          this._occluderCache.delete(target);
          if (had.polygons.length) {
            changed = true;
          }
        }
      }
      if (!changed && this._occludersSent) {
        return;
      }
      this._occludersSent = true;
      const list = this._occluderList;
      list.length = 0;
      for (const [target, { polygons, cast, base }] of this._occluderCache) {
        for (const points of polygons) {
          list.push({
            owner: target.id,
            points,
            kind: cast.kind,
            z0: cast.z0,
            z1: cast.z1,
            upright: cast.upright,
            base,
            thickness: cast.thickness
          });
        }
      }
      this._occluderRev++;
      p?.setOccluders(list);
    }
    /* ---------------------------------------------------------------- 读数 */
    /** 取样用的挡光体：自己这份，加上别的来源（瓦片地图）交给渲染器的。 */
    _samplingOccluders() {
      const p = this.pipeline;
      const extra = p && p._extraOccluders instanceof Map ? p._extraOccluders : null;
      let extraSize = 0;
      if (extra) {
        for (const list of extra.values()) {
          extraSize += list.length;
        }
      }
      const prepared = this._prepared;
      if (prepared.rev === this._occluderRev && prepared.view === this._view && prepared.extra === extraSize) {
        return prepared.list;
      }
      let all = this._occluderList;
      if (extraSize) {
        all = all.slice();
        for (const list of extra.values()) {
          for (const o of list) {
            all.push(o);
          }
        }
      }
      this._prepared = { rev: this._occluderRev, view: this._view, extra: extraSize, list: prepareOccluders(all, this._view) };
      return this._prepared.list;
    }
    /**
     * 这只角色所在的地方有多亮（0 全黑，100 相当于白色环境光，可以超过）。算墙体和物体的影子。
     * 浏览器画不了光照时照算：玩法不该跟着画面一起没。
     * 同一帧里同一只角色只算一次：帽子「当我这里的亮度 …」和读数共用。
     * @param {object} target 角色或克隆体
     * @returns {number} 亮度
     */
    brightnessOf(target) {
      const hit = this._brightness.get(target);
      if (hit && hit.step === this._stepNo && hit.x === target.x && hit.y === target.y) {
        return hit.value;
      }
      const value = this._measure(target);
      this._brightness.set(target, { step: this._stepNo, x: target.x, y: target.y, value });
      return value;
    }
    _measure(target) {
      const stage = this.stageFor(target);
      const s = this.scene(stage);
      if (s.on === false) {
        return 100;
      }
      const fg = stage === this.foregroundStage();
      const view = this.viewOf(stage);
      let lights = fg ? this.lastLights : this.collectLights(stage, s);
      const p = this.pipeline;
      if (fg && p && p._extraLights instanceof Map && p._extraLights.size) {
        lights = lights.slice();
        for (const list of p._extraLights.values()) {
          for (const l of list) {
            lights.push({ ...l, color: l.color || [1, 1, 1], intensity: num3(l.intensity, 1), falloff: num3(l.falloff, 1), height: num3(l.height, 80) });
          }
        }
      }
      const flags = this._backs.get(target) || { back: true, upright: false };
      let x = num3(target.x);
      let y = num3(target.y);
      if (flags.upright) {
        try {
          const bounds = this.runtime.renderer.getBounds(target.drawableID);
          if (bounds && Number.isFinite(bounds.bottom)) {
            y = bounds.bottom + 2;
            x = (bounds.left + bounds.right) / 2;
          }
        } catch {
        }
      }
      const st = this.scenes.get(stage);
      const forPipeline = this._sceneForPipeline(s, st ? { sceneFlash: st.sceneFlash } : null, view, this.now(stage));
      return brightnessAt({
        at: { x, y, owner: target.id, back: flags.back },
        view,
        ambient: forPipeline.ambient,
        sky: forPipeline.sky,
        lights,
        occluders: fg ? this._samplingOccluders() : []
      });
    }
    /** 粒子最多能当几盏灯：跟着前台场景的画质走。 */
    particleLights() {
      return PARTICLE_LIGHTS[this.scene().quality] ?? PARTICLE_LIGHTS.balanced;
    }
    /**
     * 影子的名额用得怎么样（页面上那句「有几盏灯没有影子」用）。
     *
     * 渲染器一帧最多给 `limit` 盏灯算影子，按交过去的次序轮；名额用完之后的灯它不再看，所以
     * 「到底有几盏该有影子而没轮到」它自己也不知道。这里给得出的是上限：名额没用完就是 0；用完了
     * 就是「开着影子的灯」减去名额（其中身边没有东西挡光的、在屏幕外的本来也不需要影子）。
     * @returns {{limit: number, shadowed: number, wanted: number, skippedAtMost: number}}
     *   limit 名额；shadowed 上一帧真算了影子的；wanted 开着影子的灯；skippedAtMost 最多有几盏没轮到
     */
    shadowStats() {
      const limit = LIMITS.shadowed;
      const shadowed = num3(this.pipeline?.stats?.shadowed);
      let wanted = 0;
      for (const l of this.lastLights) {
        if (l.type !== "sun" && l.shadows !== false) {
          wanted++;
        }
      }
      return { limit, shadowed, wanted, skippedAtMost: shadowed >= limit ? Math.max(0, wanted - limit) : 0 };
    }
    dispose() {
      this.runtime.off("PROJECT_STOP_ALL", this._stop);
      this.runtime.off("PROJECT_LOADED", this._loaded);
      this.runtime.off("SCENE_SWITCHED", this._switched);
      this._clearAll();
      this.rigLights.clear();
      this.materials.clear();
      this._occluderCache.clear();
      this._occluderList = [];
      this.lastLights = [];
      const p = this.pipeline;
      if (p) {
        p.setLights([]);
        p.setEnabled(false);
        for (const skinId of this._skinNormals.keys()) {
          p.setNormalMap(skinId, null);
        }
      }
      this._skinNormals.clear();
    }
  };

  // lighting/src/l10n-en.js
  var EN = {
    "\u8BBE\u7F6E\u53D7\u5149\u8868\u9762": "Set lighting surface",
    "\u5E38\u7528": "Common",
    "\u706F\u4E0E\u6750\u8D28": "Lights and materials",
    "\u7ACB\u5373\u5207\u6362": "switch now",
    "\u753B\u9762 [VARIANT] \u4E3A [STYLE]": "look [VARIANT] to [STYLE]",
    "\u6E10\u53D8": "fade",
    "\u753B\u9762 [VARIANT] [SECONDS] \u79D2\u5230 [STYLE]": "look [VARIANT] over [SECONDS] s to [STYLE]",
    "\u8BBE\u4E3A": "set to",
    "[NAME] \u7684 [PROP] [VARIANT] [VALUE]": "[NAME] [PROP] [VARIANT] [VALUE]",
    "\u589E\u52A0": "change by",
    "\u6E10\u53D8\u5230": "fade to",
    "\u5728 [SECONDS] \u79D2\u5185\u5C06 [NAME] \u7684 [PROP] [VARIANT] [VALUE]": "in [SECONDS] s [NAME] [PROP] [VARIANT] [VALUE]",
    "\u8BBE\u7F6E\u989C\u8272": "set color",
    "[NAME] [VARIANT] [COLOR]": "[NAME] [VARIANT] [COLOR]",
    "[VARIANT] [PROP] \u4E3A [COLOR]": "[VARIANT] [PROP] to [COLOR]",
    "\u6E10\u53D8\u989C\u8272": "fade color",
    "[VARIANT] [SECONDS] \u79D2\u5185 [PROP] \u53D8\u4E3A [COLOR]": "[VARIANT] over [SECONDS] s [PROP] to [COLOR]",
    "\u753B\u9762\u7684 [PROP] [VARIANT] [VALUE]": "picture [PROP] [VARIANT] [VALUE]",
    "\u5728 [SECONDS] \u79D2\u5185\u5C06\u753B\u9762\u7684 [PROP] [VARIANT] [VALUE]": "in [SECONDS] s picture [PROP] [VARIANT] [VALUE]",
    "\u6211\u7684 [PROP] [VARIANT] [VALUE]": "my [PROP] [VARIANT] [VALUE]",
    "\u5728 [SECONDS] \u79D2\u5185\u5C06\u6211\u7684 [PROP] [VARIANT] [VALUE]": "in [SECONDS] s my [PROP] [VARIANT] [VALUE]",
    "\u62D6\u51FA\u89E6\u53D1\u4E8B\u4EF6\u65F6\u7684\u5B9E\u9645\u4EAE\u5EA6\u3002": "Drag out the brightness at the moment this event triggered.",
    "\u5F53\u6211\u8FD9\u91CC\u7684\u4EAE\u5EA6 [OP] [VALUE] [EXPAND]": "when brightness here [OP] [VALUE] [EXPAND]",
    "\u89D2\u8272": "Sprite",
    "\u6253\u5F00\u88C5\u914D\u7F16\u8F91\u5668": "Open the rig editor",
    /* 分节 */
    "\u706F": "Lights",
    "\u653E\u706F": "Placing lights",
    "\u753B\u9762": "Picture",
    "\u6211": "Me",
    /* 最上面 */
    "\u628A\u753B\u9762\u53D8\u6210 [STYLE]": "set the look to [STYLE]",
    "\u5728 [SECONDS] \u79D2\u5185\u628A\u753B\u9762\u53D8\u6210 [STYLE]": "in [SECONDS] secs fade the look to [STYLE]",
    "\u8BA9 [NAME] [ONOFF]": "turn [NAME] [ONOFF]",
    "\u628A [NAME] \u7684 [PROP] \u8BBE\u4E3A [VALUE]": "set [NAME] [PROP] to [VALUE]",
    "\u8BA9 [NAME] \u95EA\u4E00\u4E0B": "flash [NAME]",
    "\u5728 x [X] y [Y] \u95EA\u4E00\u4E0B [COLOR] \u8303\u56F4 [RADIUS]": "at x [X] y [Y] flash [COLOR] range [RADIUS]",
    "\u753B\u9762\u95EA\u4E00\u4E0B [COLOR]": "flash the picture [COLOR]",
    "\u6211\u8FD9\u91CC\u7684\u4EAE\u5EA6": "brightness here",
    /* 灯 */
    "\u628A [NAME] \u7684 [PROP] \u589E\u52A0 [VALUE]": "change [NAME] [PROP] by [VALUE]",
    "\u5728 [SECONDS] \u79D2\u5185\u628A [NAME] \u7684 [PROP] \u53D8\u4E3A [VALUE]": "in [SECONDS] secs fade [NAME] [PROP] to [VALUE]",
    "\u628A [NAME] \u7684\u989C\u8272\u8BBE\u4E3A [COLOR]": "set [NAME] color to [COLOR]",
    "\u628A [NAME] \u7684\u95EA\u70C1\u8BBE\u4E3A [FLICKER]": "set [NAME] flicker to [FLICKER]",
    "\u628A [NAME] \u7684\u7740\u8272\u5668\u8BBE\u4E3A [CODE]": "set [NAME] shader to [CODE]",
    "\u628A [NAME] \u7684\u7740\u8272\u5668\u53C2\u6570 [INDEX] \u8BBE\u4E3A [VALUE]": "set [NAME] shader param [INDEX] to [VALUE]",
    "\u7740\u8272\u5668\u9519\u8BEF": "shader error",
    "[NAME] \u7684 [PROP]": "[NAME] [PROP]",
    "[NAME] \u4EAE\u7740\uFF1F": "[NAME] is on?",
    "\u628A [NAME] \u6062\u590D\u539F\u6837": "reset [NAME]",
    /* 放灯 */
    "\u5728 x [X] y [Y] \u653E\u4E00\u76CF [PRESET] \u53EB [NAME]": "at x [X] y [Y] place a [PRESET] named [NAME]",
    "\u628A\u706F [NAME] \u79FB\u5230 x [X] y [Y]": "move light [NAME] to x [X] y [Y]",
    "\u5220\u9664\u706F [NAME]": "remove light [NAME]",
    "\u706F\u7EC41": "group1",
    "\u628A [NAME] \u7684\u706F\u7EC4\u8BBE\u4E3A [GROUP]": "set [NAME] light group to [GROUP]",
    "\u628A\u6211\u5BF9\u706F\u7EC4 [GROUP] \u7684\u63A5\u6536\u8BBE\u4E3A [VALUE] %": "set my reception of light group [GROUP] to [VALUE] %",
    "\u706F1": "light1",
    /* 画面 */
    "\u8BA9 [PROP] [ONOFF]": "turn [PROP] [ONOFF]",
    "\u628A [PROP] \u7684\u989C\u8272\u8BBE\u4E3A [COLOR]": "set [PROP] color to [COLOR]",
    "\u5728 [SECONDS] \u79D2\u5185\u628A [PROP] \u7684\u989C\u8272\u53D8\u4E3A [COLOR]": "in [SECONDS] secs fade [PROP] color to [COLOR]",
    "\u628A\u753B\u9762\u7684 [PROP] \u8BBE\u4E3A [VALUE]": "set picture [PROP] to [VALUE]",
    "\u628A\u753B\u9762\u7684 [PROP] \u589E\u52A0 [VALUE]": "change picture [PROP] by [VALUE]",
    "\u5728 [SECONDS] \u79D2\u5185\u628A\u753B\u9762\u7684 [PROP] \u53D8\u4E3A [VALUE]": "in [SECONDS] secs fade picture [PROP] to [VALUE]",
    "\u753B\u9762\u7684 [PROP]": "picture [PROP]",
    /* 我 */
    "\u628A\u6211\u7684 [PROP] \u8BBE\u4E3A [VALUE]": "set my [PROP] to [VALUE]",
    "\u628A\u6211\u7684 [PROP] \u589E\u52A0 [VALUE]": "change my [PROP] by [VALUE]",
    "\u5728 [SECONDS] \u79D2\u5185\u628A\u6211\u7684 [PROP] \u53D8\u4E3A [VALUE]": "in [SECONDS] secs fade my [PROP] to [VALUE]",
    "\u6211\u7684 [PROP]": "my [PROP]",
    "\u628A\u6211\u7684\u6321\u5149\u8BBE\u4E3A [CAST]": "set how I block light to [CAST]",
    "\u628A [TARGET] \u7684\u8868\u9762\u8BBE\u4E3A [MODE] [EXPAND]": "set [TARGET] surface to [MODE] [EXPAND]",
    "\u81EA\u5DF1": "myself",
    "\u5E73\u9762\u53D7\u5149": "flat",
    "\u53EA\u7528\u6CD5\u7EBF\u8D34\u56FE": "normal map only",
    "\u81EA\u52A8\u6D6E\u96D5": "automatic bevel",
    "\u5F53\u6211\u8FD9\u91CC\u7684\u4EAE\u5EA6 [OP] [VALUE]": "when brightness here [OP] [VALUE]",
    /* 下拉 */
    "\u6211\u7684\u706F": "my lights",
    "\u5168\u90E8\u653E\u7684": "all placed",
    "\u6253\u5F00": "on",
    "\u5173\u6389": "off",
    "\u5F3A\u5EA6": "intensity",
    "\u8303\u56F4": "range",
    "\u8870\u51CF": "falloff",
    "\u5149\u6655": "halo",
    "\u9AD8\u5EA6": "height",
    "\u65B9\u5411": "direction",
    "\u5F20\u89D2": "angle",
    "\u67D4\u8FB9": "soft edge",
    "\u5F71\u5B50\u67D4\u548C": "shadow softness",
    "\u989C\u8272": "color",
    "\u4E0D\u95EA": "steady",
    "\u706B\u5149": "fire",
    "\u547C\u5438": "breathe",
    "\u8109\u51B2": "pulse",
    "\u5149\u7167": "lighting",
    "\u65E5\u6708\u5149": "sun",
    "\u65E5\u6708\u5149\u7684\u5F71\u5B50": "sun shadows",
    "\u7535\u5F71\u611F": "film look",
    "\u73AF\u5883\u5149": "ambient light",
    "\u5929\u5149": "sky light",
    "\u66DD\u5149": "exposure",
    "\u73AF\u5883\u5149\u5F3A\u5EA6": "ambient intensity",
    "\u65E5\u6708\u5149\u5F3A\u5EA6": "sun intensity",
    "\u65E5\u6708\u5149\u65B9\u5411": "sun direction",
    "\u65E5\u6708\u5149\u9AD8\u5EA6": "sun elevation",
    "\u6CDB\u5149": "bloom",
    "\u96FE\u6C14": "mist",
    "\u6697\u89D2": "vignette",
    "\u9971\u548C\u5EA6": "saturation",
    "\u5BF9\u6BD4\u5EA6": "contrast",
    "\u8272\u6E29": "warmth",
    "\u7ACB\u4F53\u611F": "relief",
    "\u81EA\u52A8\u6D6E\u96D5\u5BBD\u5EA6": "automatic bevel width",
    "\u8FB9\u7F18\u9AD8\u5149": "edge highlights",
    "\u5929\u5149\u5F3A\u5EA6": "sky intensity",
    "\u65E5\u6708\u5149\u5F71\u5B50\u67D4\u548C": "sun shadow softness",
    "\u81EA\u53D1\u5149": "emission",
    "\u53D7\u5149": "light received",
    "\u53D7\u706F\u5149": "lamp light received",
    "\u79BB\u5730": "lift",
    "\u81EA\u52A8": "auto",
    "\u5899\u4F53": "wall",
    "\u7269\u4F53": "object",
    "\u4E0D\u6321": "none",
    "\u9AD8\u4E8E": "above",
    "\u4F4E\u4E8E": "below",
    /* 灯的预设 */
    "\u706B\u628A": "torch",
    "\u70DB\u5149": "candle",
    "\u7BDD\u706B": "bonfire",
    "\u706F\u7B3C": "lantern",
    "\u7A97\u5149": "window",
    "\u9713\u8679": "neon",
    "\u9B54\u6CD5": "magic",
    "\u8424\u706B": "firefly",
    "\u624B\u7535": "flashlight",
    "\u821E\u53F0\u706F": "stage light",
    /* 画面风格 */
    "\u539F\u6837": "as is",
    "\u6674\u5929": "sunny",
    "\u9EC4\u660F": "dusk",
    "\u6708\u591C": "moonlit",
    "\u5F00\u59CB\u65F6\u7684\u6837\u5B50": "starting look",
    "\u6D1E\u7A74": "cave",
    "\u5730\u7262": "dungeon",
    "\u7535\u5F71": "cinema"
  };

  // lighting/src/blocks.js
  var ORIGINAL_STYLE = "_original_";
  var MINE = "_mine_";
  var ALL = "_all_";
  var SWITCHES = [["on", "\u6253\u5F00"], ["off", "\u5173\u6389"]];
  var LIGHT_PROPS = [
    ["intensity", "\u5F3A\u5EA6"],
    ["radius", "\u8303\u56F4"],
    ["falloff", "\u8870\u51CF"],
    ["halo", "\u5149\u6655"],
    ["height", "\u9AD8\u5EA6"],
    ["direction", "\u65B9\u5411"],
    ["angle", "\u5F20\u89D2"],
    ["softness", "\u67D4\u8FB9"],
    ["shadowSoftness", "\u5F71\u5B50\u67D4\u548C"]
  ];
  var LIGHT_VALUES = [...LIGHT_PROPS, ["color", "\u989C\u8272"], ["x", "x"], ["y", "y"], ["shaderError", "\u7740\u8272\u5668\u9519\u8BEF"]];
  var FLICKERS = [["none", "\u4E0D\u95EA"], ["fire", "\u706B\u5149"], ["breathe", "\u547C\u5438"], ["pulse", "\u8109\u51B2"]];
  var SCREEN_SWITCHES = [["lighting", "\u5149\u7167"], ["sun", "\u65E5\u6708\u5149"], ["sunShadows", "\u65E5\u6708\u5149\u7684\u5F71\u5B50"], ["film", "\u7535\u5F71\u611F"]];
  var SCREEN_SWITCH_KEYS = { lighting: "on", sun: "sun", sunShadows: "sunShadows", film: "film" };
  var SCREEN_COLORS = [["ambient", "\u73AF\u5883\u5149"], ["sky", "\u5929\u5149"], ["sun", "\u65E5\u6708\u5149"]];
  var SCREEN_COLOR_KEYS = { ambient: "ambientColor", sky: "skyColor", sun: "sunColor" };
  var SCREEN_PROPS = [
    ["exposure", "\u66DD\u5149"],
    ["ambientIntensity", "\u73AF\u5883\u5149\u5F3A\u5EA6"],
    ["sunIntensity", "\u65E5\u6708\u5149\u5F3A\u5EA6"],
    ["sunDirection", "\u65E5\u6708\u5149\u65B9\u5411"],
    ["sunElevation", "\u65E5\u6708\u5149\u9AD8\u5EA6"],
    ["bloom", "\u6CDB\u5149"],
    ["mist", "\u96FE\u6C14"],
    ["vignette", "\u6697\u89D2"],
    ["saturation", "\u9971\u548C\u5EA6"],
    ["contrast", "\u5BF9\u6BD4\u5EA6"],
    ["warmth", "\u8272\u6E29"],
    ["relief", "\u7ACB\u4F53\u611F"],
    ["skyIntensity", "\u5929\u5149\u5F3A\u5EA6"],
    ["sunShadowSoftness", "\u65E5\u6708\u5149\u5F71\u5B50\u67D4\u548C"],
    ["bevel", "\u81EA\u52A8\u6D6E\u96D5\u5BBD\u5EA6"],
    ["specular", "\u8FB9\u7F18\u9AD8\u5149"]
  ];
  var MY_PROPS = [
    ["emission", "\u81EA\u53D1\u5149"],
    ["receive", "\u53D7\u5149"],
    ["receiveLights", "\u53D7\u706F\u5149"],
    ["relief", "\u7ACB\u4F53\u611F"],
    ["lift", "\u79BB\u5730"],
    ["height", "\u9AD8\u5EA6"],
    ["bevel", "\u81EA\u52A8\u6D6E\u96D5\u5BBD\u5EA6"],
    ["specular", "\u8FB9\u7F18\u9AD8\u5149"]
  ];
  var SURFACES = [["auto", "\u81EA\u52A8"], ["flat", "\u5E73\u9762\u53D7\u5149"], ["normal", "\u53EA\u7528\u6CD5\u7EBF\u8D34\u56FE"], ["bevel", "\u81EA\u52A8\u6D6E\u96D5"]];
  var SURFACE_PROPS = MY_PROPS.filter(([key]) => key !== "lift" && key !== "height");
  var CASTS = [["auto", "\u81EA\u52A8"], ["wall", "\u5899\u4F53"], ["object", "\u7269\u4F53"], ["none", "\u4E0D\u6321"]];
  var COMPARE = [["above", "\u9AD8\u4E8E"], ["below", "\u4F4E\u4E8E"]];
  var keyFinder = (list) => {
    const map = /* @__PURE__ */ new Map();
    for (const [key, label] of list) {
      map.set(key, key);
      map.set(key.toLowerCase(), key);
      map.set(label, key);
      if (typeof EN[label] === "string") {
        map.set(EN[label], key);
        map.set(EN[label].toLowerCase(), key);
      }
    }
    return (value) => {
      const text2 = String(value ?? "").trim();
      return map.get(text2) ?? map.get(text2.toLowerCase()) ?? null;
    };
  };
  var lightPropOf = keyFinder(LIGHT_PROPS);
  var lightValueOf = keyFinder(LIGHT_VALUES);
  var flickerOf = keyFinder(FLICKERS);
  var screenSwitchOf = keyFinder(SCREEN_SWITCHES);
  var screenColorOf = keyFinder(SCREEN_COLORS);
  var screenPropOf = keyFinder(SCREEN_PROPS);
  var myPropOf = keyFinder(MY_PROPS);
  var surfaceOf = keyFinder(SURFACES);
  var surfacePropOf = keyFinder(SURFACE_PROPS);
  var castOfKey = keyFinder(CASTS);
  var compareOf = keyFinder(COMPARE);
  var isMine = keyFinder([[MINE, "\u6211\u7684\u706F"]]);
  var isAll = keyFinder([[ALL, "\u5168\u90E8\u653E\u7684"]]);
  var switchOf = (value) => {
    if (value === true || value === 1) {
      return true;
    }
    if (value === false || value === 0) {
      return false;
    }
    const text2 = String(value ?? "").trim().toLowerCase();
    if (["on", "true", "1", "\u6253\u5F00", "\u5F00", "turn on"].includes(text2)) {
      return true;
    }
    if (["off", "false", "0", "\u5173\u6389", "\u5173", "turn off"].includes(text2)) {
      return false;
    }
    return null;
  };
  var numberOf = (value) => {
    if (value === "" || value === null || typeof value === "undefined" || typeof value === "boolean") {
      return null;
    }
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  };
  var round2 = (v) => Math.round(v * 100) / 100;
  var waitAll = (waits) => {
    const list = waits.filter(Boolean);
    if (list.length === 0) {
      return;
    }
    return list.length === 1 ? list[0] : Promise.all(list).then(() => void 0);
  };
  var num4 = (v) => ({ type: "number", defaultValue: v });
  var text = (v) => ({ type: "string", defaultValue: v });
  var menu = (name, value) => ({ type: "string", menu: name, ...typeof value === "undefined" ? {} : { defaultValue: value } });
  var color = (v) => ({ type: "color", defaultValue: v });
  function lightingBlocks(ext) {
    const t = createBlockText(ext.runtime, { en: EN });
    const cmd = (opcode, label, args = {}, extra = {}) => ({ opcode, blockType: "command", text: t(label), arguments: args, compile: { sync: true }, ...extra });
    const wait = (opcode, label, args = {}, extra = {}) => ({ opcode, blockType: "command", text: t(label), arguments: args, ...extra });
    const rep = (opcode, label, args = {}, extra = {}) => ({ opcode, blockType: "reporter", text: t(label), arguments: args, disableMonitor: true, compile: { sync: true }, ...extra });
    const boo = (opcode, label, args = {}, extra = {}) => ({ opcode, blockType: "Boolean", text: t(label), arguments: args, disableMonitor: true, compile: { sync: true, returns: "boolean" }, ...extra });
    const items = (list) => list.map(([value, label]) => ({ text: t(label), value }));
    const fold = (title, closed) => `---${t(title)}|${closed ? "fold-closed" : "fold"}`;
    const me = { filter: ["sprite"] };
    const mine = () => menu("lights", MINE);
    const variant = variantFor(t);
    const info = {
      blockVariants: [
        [
          variant("setStyle", "\u7ACB\u5373\u5207\u6362", "\u753B\u9762 [VARIANT] \u4E3A [STYLE]"),
          variant("fadeStyle", "\u6E10\u53D8", "\u753B\u9762 [VARIANT] [SECONDS] \u79D2\u5230 [STYLE]")
        ],
        [
          variant("setLight", "\u8BBE\u4E3A", "[NAME] \u7684 [PROP] [VARIANT] [VALUE]"),
          variant("changeLight", "\u589E\u52A0", "[NAME] \u7684 [PROP] [VARIANT] [VALUE]"),
          variant("fadeLight", "\u6E10\u53D8\u5230", "\u5728 [SECONDS] \u79D2\u5185\u5C06 [NAME] \u7684 [PROP] [VARIANT] [VALUE]"),
          variant("setLightColor", "\u8BBE\u7F6E\u989C\u8272", "[NAME] [VARIANT] [COLOR]")
        ],
        [
          variant("setScreenColor", "\u8BBE\u7F6E\u989C\u8272", "[VARIANT] [PROP] \u4E3A [COLOR]"),
          variant("fadeScreenColor", "\u6E10\u53D8\u989C\u8272", "[VARIANT] [SECONDS] \u79D2\u5185 [PROP] \u53D8\u4E3A [COLOR]")
        ],
        [
          variant("setScreen", "\u8BBE\u4E3A", "\u753B\u9762\u7684 [PROP] [VARIANT] [VALUE]"),
          variant("changeScreen", "\u589E\u52A0", "\u753B\u9762\u7684 [PROP] [VARIANT] [VALUE]"),
          variant("fadeScreen", "\u6E10\u53D8\u5230", "\u5728 [SECONDS] \u79D2\u5185\u5C06\u753B\u9762\u7684 [PROP] [VARIANT] [VALUE]")
        ],
        [
          variant("setMine", "\u8BBE\u4E3A", "\u6211\u7684 [PROP] [VARIANT] [VALUE]"),
          variant("changeMine", "\u589E\u52A0", "\u6211\u7684 [PROP] [VARIANT] [VALUE]"),
          variant("fadeMine", "\u6E10\u53D8\u5230", "\u5728 [SECONDS] \u79D2\u5185\u5C06\u6211\u7684 [PROP] [VARIANT] [VALUE]")
        ]
      ],
      blocks: [
        ...hasEditor() ? [{ blockType: "button", text: t("\u6253\u5F00\u88C5\u914D\u7F16\u8F91\u5668"), func: "openRig" }] : [],
        fold("\u5E38\u7528", false),
        cmd("setStyle", "\u628A\u753B\u9762\u53D8\u6210 [STYLE]", { STYLE: menu("styles", "night") }),
        wait("fadeStyle", "\u5728 [SECONDS] \u79D2\u5185\u628A\u753B\u9762\u53D8\u6210 [STYLE]", { SECONDS: num4(2), STYLE: menu("styles", "night") }),
        cmd("switchLight", "\u8BA9 [NAME] [ONOFF]", { NAME: mine(), ONOFF: menu("switches", "on") }),
        cmd("setLight", "\u628A [NAME] \u7684 [PROP] \u8BBE\u4E3A [VALUE]", { NAME: mine(), PROP: menu("lightProps", "intensity"), VALUE: num4(200) }),
        cmd("changeLight", "\u628A [NAME] \u7684 [PROP] \u589E\u52A0 [VALUE]", { NAME: mine(), PROP: menu("lightProps", "intensity"), VALUE: num4(50) }),
        wait("fadeLight", "\u5728 [SECONDS] \u79D2\u5185\u628A [NAME] \u7684 [PROP] \u53D8\u4E3A [VALUE]", {
          SECONDS: num4(1),
          NAME: mine(),
          PROP: menu("lightProps", "intensity"),
          VALUE: num4(0)
        }),
        cmd("setLightColor", "\u628A [NAME] \u7684\u989C\u8272\u8BBE\u4E3A [COLOR]", { NAME: mine(), COLOR: color("#ff5a4d") }),
        cmd("flashLight", "\u8BA9 [NAME] \u95EA\u4E00\u4E0B", { NAME: mine() }),
        cmd("flashAt", "\u5728 x [X] y [Y] \u95EA\u4E00\u4E0B [COLOR] \u8303\u56F4 [RADIUS]", { X: num4(0), Y: num4(0), COLOR: color("#ffd28a"), RADIUS: num4(200) }),
        // 问的是「我」：舞台监视器上没有「我」，不给那个勾（和物理的「我的 …」一样）
        rep("brightness", "\u6211\u8FD9\u91CC\u7684\u4EAE\u5EA6", {}, { ...me, compile: { sync: true, returns: "number" } }),
        rep("lightValue", "[NAME] \u7684 [PROP]", { NAME: mine(), PROP: menu("lightValues", "intensity") }),
        boo("isLightOn", "[NAME] \u4EAE\u7740\uFF1F", { NAME: mine() }),
        fold("\u753B\u9762", true),
        cmd("flashScreen", "\u753B\u9762\u95EA\u4E00\u4E0B [COLOR]", { COLOR: color("#dfe8ff") }),
        cmd("switchScreen", "\u8BA9 [PROP] [ONOFF]", { PROP: menu("screenSwitches", "lighting"), ONOFF: menu("switches", "off") }),
        cmd("setScreenColor", "\u628A [PROP] \u7684\u989C\u8272\u8BBE\u4E3A [COLOR]", { PROP: menu("screenColors", "ambient"), COLOR: color("#34416f") }),
        wait("fadeScreenColor", "\u5728 [SECONDS] \u79D2\u5185\u628A [PROP] \u7684\u989C\u8272\u53D8\u4E3A [COLOR]", {
          SECONDS: num4(2),
          PROP: menu("screenColors", "ambient"),
          COLOR: color("#ffffff")
        }),
        cmd("setScreen", "\u628A\u753B\u9762\u7684 [PROP] \u8BBE\u4E3A [VALUE]", { PROP: menu("screenProps", "exposure"), VALUE: num4(100) }),
        cmd("changeScreen", "\u628A\u753B\u9762\u7684 [PROP] \u589E\u52A0 [VALUE]", { PROP: menu("screenProps", "exposure"), VALUE: num4(10) }),
        wait("fadeScreen", "\u5728 [SECONDS] \u79D2\u5185\u628A\u753B\u9762\u7684 [PROP] \u53D8\u4E3A [VALUE]", {
          SECONDS: num4(1),
          PROP: menu("screenProps", "exposure"),
          VALUE: num4(100)
        }),
        rep("screenValue", "\u753B\u9762\u7684 [PROP]", { PROP: menu("screenProps", "exposure") }, { compile: { sync: true, returns: "number" } }),
        fold("\u706F\u4E0E\u6750\u8D28", true),
        cmd("setLightGroup", "\u628A [NAME] \u7684\u706F\u7EC4\u8BBE\u4E3A [GROUP]", { NAME: mine(), GROUP: text(t("\u706F\u7EC41")) }),
        cmd("setLightShader", "\u628A [NAME] \u7684\u7740\u8272\u5668\u8BBE\u4E3A [CODE]", { NAME: mine(), CODE: menu("shaderFiles", "") }),
        cmd("setLightParam", "\u628A [NAME] \u7684\u7740\u8272\u5668\u53C2\u6570 [INDEX] \u8BBE\u4E3A [VALUE]", { NAME: mine(), INDEX: num4(0), VALUE: num4(0) }),
        cmd("setLightFlicker", "\u628A [NAME] \u7684\u95EA\u70C1\u8BBE\u4E3A [FLICKER]", { NAME: mine(), FLICKER: menu("flickers", "fire") }),
        cmd("resetLight", "\u628A [NAME] \u6062\u590D\u539F\u6837", { NAME: mine() }),
        fold("\u653E\u706F", true),
        cmd("placeLight", "\u5728 x [X] y [Y] \u653E\u4E00\u76CF [PRESET] \u53EB [NAME]", {
          X: num4(0),
          Y: num4(0),
          PRESET: menu("presets", "torch"),
          NAME: text(t("\u706F1"))
        }),
        cmd("moveLight", "\u628A\u706F [NAME] \u79FB\u5230 x [X] y [Y]", { NAME: menu("sceneLights"), X: num4(0), Y: num4(0) }),
        cmd("removeLight", "\u5220\u9664\u706F [NAME]", { NAME: menu("removable") }),
        fold("\u53D7\u5149", true),
        cmd("setGroupReceive", "\u628A\u6211\u5BF9\u706F\u7EC4 [GROUP] \u7684\u63A5\u6536\u8BBE\u4E3A [VALUE] %", { GROUP: text(t("\u706F\u7EC41")), VALUE: num4(100) }, me),
        cmd("setMine", "\u628A\u6211\u7684 [PROP] \u8BBE\u4E3A [VALUE]", { PROP: menu("myProps", "emission"), VALUE: num4(150) }, me),
        cmd("changeMine", "\u628A\u6211\u7684 [PROP] \u589E\u52A0 [VALUE]", { PROP: menu("myProps", "emission"), VALUE: num4(10) }, me),
        wait("fadeMine", "\u5728 [SECONDS] \u79D2\u5185\u628A\u6211\u7684 [PROP] \u53D8\u4E3A [VALUE]", {
          SECONDS: num4(1),
          PROP: menu("myProps", "emission"),
          VALUE: num4(0)
        }, me),
        rep("myValue", "\u6211\u7684 [PROP]", { PROP: menu("myProps", "emission") }, { ...me, compile: { sync: true, returns: "number" } }),
        cmd("setCast", "\u628A\u6211\u7684\u6321\u5149\u8BBE\u4E3A [CAST]", { CAST: menu("casts", "none") }, me),
        cmd("setSurface", "\u628A [TARGET] \u7684\u8868\u9762\u8BBE\u4E3A [MODE] [EXPAND]", {
          TARGET: menu("surfaces", "_myself_"),
          MODE: menu("surfaceModes", "flat")
        }, { layout: { summary: t("\u8BBE\u7F6E\u53D7\u5149\u8868\u9762"), rows: [{ before: "KEY", repeat: true }] }, expandable: {
          slot: [{ name: "KEY", ...menu("surfaceProps", "specular") }, { text: "=" }, { name: "VALUE", ...num4(0) }],
          min: 0,
          start: 0,
          max: 6,
          between: ", "
        } }),
        {
          opcode: "whenBrightness",
          blockType: "hat",
          text: t("\u5F53\u6211\u8FD9\u91CC\u7684\u4EAE\u5EA6 [OP] [VALUE] [EXPAND]"),
          arguments: { OP: menu("compare", "above"), VALUE: num4(50) },
          // 条件从不成立变成成立的那一刻触发一次，每只角色、每个克隆体各算各的
          isEdgeActivated: true,
          shouldRestartExistingThreads: false,
          ...me,
          ...eventOutputs(["LIGHT"], t("\u62D6\u51FA\u89E6\u53D1\u4E8B\u4EF6\u65F6\u7684\u5B9E\u9645\u4EAE\u5EA6\u3002"))
        }
      ],
      menus: {
        // 名字类的能塞积木（名字可能是拼出来的）；这几个菜单名跟着存进作品，不能改
        styles: { acceptReporters: true, items: "styleMenu" },
        lights: { acceptReporters: true, isTypeable: true, items: "lightMenu" },
        shaderFiles: { acceptReporters: true, isTypeable: true, items: "shaderFileMenu" },
        sceneLights: { acceptReporters: true, items: "sceneLightMenu" },
        removable: { acceptReporters: true, items: "removableMenu" },
        presets: { acceptReporters: true, items: LIGHT_PRESETS.map((p) => ({ text: t(p.label), value: p.id })) },
        // 纯枚举定死
        switches: { items: items(SWITCHES) },
        lightProps: { items: items(LIGHT_PROPS) },
        lightValues: { items: items(LIGHT_VALUES) },
        flickers: { items: items(FLICKERS) },
        screenSwitches: { items: items(SCREEN_SWITCHES) },
        screenColors: { items: items(SCREEN_COLORS) },
        screenProps: { items: items(SCREEN_PROPS) },
        myProps: { items: items(MY_PROPS) },
        surfaces: { acceptReporters: true, isTypeable: true, items: "surfaceMenu" },
        surfaceModes: { items: items(SURFACES) },
        surfaceProps: { acceptReporters: true, items: items(SURFACE_PROPS) },
        casts: { items: items(CASTS) },
        compare: { items: items(COMPARE) }
      }
    };
    markActorBlocks(info.blocks, (block) => block.arguments.NAME?.menu === "lights");
    redrawAfterCommands(ext, info.blocks);
    return info;
  }
  var lightingMethods = {
    openRig() {
      if (globalThis.__gandi3OpenRigPage) {
        globalThis.__gandi3OpenRigPage(EXTENSION_ID);
      } else {
        globalThis.__gandi3OpenBeside?.("rig", "blocks");
      }
    },
    /* ---------------------------------------------------------------- 找灯 */
    /**
     * 按名字找灯：先我身上的，再到我所在的场景里找，最后按角色查找身上所有灯。
     * 显式对象选择不与灯名混用，也不在找不到对象时改动其他灯。
     * @param {object} util 积木的 util（要它的 target）
     * @param {*} name NAME 参数
     * @returns {{stage: object, rig: Array<{target: object, item: object}>, scene: Array<object>}}
     */
    _find(util, name) {
      const target = util.target;
      const stage = this.lighting.stageFor(target);
      const key = String(resourceName(name) ?? "").trim();
      const rig = [];
      if (!key) return { stage, rig, scene: [] };
      if (!explicitTarget(this.runtime, name)) {
        const all = !literalResource(name) && isMine(key);
        if (target && !target.isStage) {
          for (const item of this.lightRig.items(target)) {
            if (all || item.name === key || item.id === key) rig.push({ target, item });
          }
        }
        if (all) return { stage, rig, scene: target?.isStage ? this.lighting.sceneLamps(stage) : [] };
        if (rig.length || util.gandiOwner) return { stage, rig, scene: [] };
        const scene = this.lighting.lampsNamed(stage, key);
        if (scene.length || literalResource(name)) return { stage, rig, scene };
      }
      if (util.gandiOwner) return { stage, rig, scene: [] };
      for (const owner of selectedTargets(this.runtime, name, target)) {
        for (const item of this.lightRig.items(owner)) rig.push({ target: owner, item });
      }
      return { stage, rig, scene: [] };
    },
    /** 给对上的每一盏灯写一个值：`valueOf(现在的数据)` 回要写的补丁，回 null 就跳过这一盏。 */
    _write(found, valueOf) {
      for (const { target, item: it } of found.rig) {
        const patch = valueOf(it);
        if (!patch) {
          continue;
        }
        for (const key of Object.keys(patch)) {
          this.lighting.cancelRigTween(target, it.id, key);
        }
        this.lightRig.override(target, patch, it.id);
      }
      const done = /* @__PURE__ */ new Set();
      for (const lamp of found.scene) {
        if (done.has(lamp.name)) {
          continue;
        }
        done.add(lamp.name);
        const patch = valueOf(lamp.data);
        if (patch) {
          this.lighting.patchLamp(found.stage, lamp.name, patch);
        }
      }
    },
    /* ---------------------------------------------------------------- 灯 */
    switchLight(args, util) {
      const on = switchOf(args.ONOFF);
      if (on === null) {
        return;
      }
      this._write(this._find(util, args.NAME), () => ({ on }));
    },
    setLight(args, util) {
      const key = lightPropOf(args.PROP);
      const value = numberOf(args.VALUE);
      if (!key || value === null) {
        return;
      }
      this._write(this._find(util, args.NAME), () => ({ [key]: clampProp(LIGHT_RANGES, key, value) }));
    },
    changeLight(args, util) {
      const key = lightPropOf(args.PROP);
      const by = numberOf(args.VALUE);
      if (!key || by === null) {
        return;
      }
      this._write(this._find(util, args.NAME), (d) => ({ [key]: clampProp(LIGHT_RANGES, key, (numberOf(d[key]) ?? 0) + by) }));
    },
    fadeLight(args, util) {
      const key = lightPropOf(args.PROP);
      const to = numberOf(args.VALUE);
      const seconds = numberOf(args.SECONDS) ?? 0;
      if (!key || to === null) {
        return;
      }
      const value = clampProp(LIGHT_RANGES, key, to);
      const found = this._find(util, args.NAME);
      const waits = [];
      for (const { target, item } of found.rig) {
        waits.push(this.lighting.fadeRigLight(target, item, key, value, seconds));
      }
      for (const name of new Set(found.scene.map((l) => l.name))) {
        waits.push(this.lighting.fadeLamp(found.stage, name, key, value, seconds));
      }
      return waitAll(waits);
    },
    setLightGroup(args, util) {
      if (args.GROUP == null || args.NAME == null) return;
      this._write(this._find(util, args.NAME), () => ({ lightGroup: String(args.GROUP).trim() }));
    },
    setLightColor(args, util) {
      const hex = parseColor(args.COLOR);
      if (!hex) {
        return;
      }
      this._write(this._find(util, args.NAME), () => ({ color: hex }));
    },
    /** 灯的着色器：写一个 vec3 light(Light l)。编不过的灯照旧亮，原因用「灯的 [着色器错误]」读。 */
    setLightShader(args, util) {
      const found = this._find(util, args.NAME);
      let source;
      try {
        source = shaderSource(this.runtime, args.CODE);
      } catch (error) {
        this._write(found, () => ({ shaderLint: error.message }));
        return;
      }
      const code = this.lighting.checkLightShader(source.code);
      const shaderLint = this.lighting.shaderProblem;
      this._write(found, () => code === null ? { shaderLint } : { shader: code, shaderFile: source.file, shaderLint: "" });
    },
    setLightParam(args, util) {
      const index = Math.max(0, Math.min(3, Math.floor(Number(args.INDEX) || 0))), value = Number(args.VALUE);
      if (!Number.isFinite(index) || !Number.isFinite(value)) return;
      this._write(this._find(util, args.NAME), (lamp) => {
        const params = [...lamp.shaderParams || [0, 0, 0, 0]];
        params[index] = value;
        return { shaderParams: params };
      });
    },
    setLightFlicker(args, util) {
      const flicker = flickerOf(args.FLICKER);
      if (!flicker) {
        return;
      }
      this._write(this._find(util, args.NAME), () => ({ flicker }));
    },
    flashLight(args, util) {
      const found = this._find(util, args.NAME);
      for (const { target, item } of found.rig) {
        this.lighting.flashRigLight(target, item.id);
      }
      for (const name of new Set(found.scene.map((l) => l.name))) {
        this.lighting.flashLamp(found.stage, name);
      }
    },
    lightValue(args, util) {
      const key = lightValueOf(args.PROP);
      if (!key) {
        return "";
      }
      const found = this._find(util, args.NAME);
      if (key === "shaderError") {
        const lamp = found.rig[0]?.item || found.scene[0]?.data;
        if (!lamp) return "";
        const code = this.lighting.lightShaderOf(lamp);
        const problem = lamp.shaderLint || this.lighting.shaderFileProblem(lamp);
        if (problem || !code) return problem || "";
        const log = this.lighting.pipeline?.shaderError?.(code);
        return log ? shaderProblemText(parseShaderLog(log)) || String(log).slice(0, 300) : "";
      }
      let value;
      if (found.rig.length) {
        const { target, item: it } = found.rig[0];
        if (key === "x" || key === "y") {
          const at = this.lighting.rigLightPosition(target, it.id);
          value = at ? at[key] : "";
        } else {
          value = it[key];
        }
      } else if (found.scene.length) {
        value = found.scene[0].data[key];
      } else {
        return "";
      }
      return typeof value === "number" ? round2(value) : value ?? "";
    },
    isLightOn(args, util) {
      const found = this._find(util, args.NAME);
      return found.rig.some(({ item, target }) => item.on !== false && (target.visible !== false || item.whenHidden === "keep")) || found.scene.some((lamp) => lamp.data.on !== false);
    },
    resetLight(args, util) {
      const found = this._find(util, args.NAME);
      for (const { target, item } of found.rig) {
        this.lighting.clearRigLight(target, item.id);
        this.lightRig.clearOverride(target, item.id);
      }
      for (const name of new Set(found.scene.map((l) => l.name))) {
        this.lighting.resetLamp(found.stage, name);
      }
    },
    /* ---------------------------------------------------------------- 放灯 */
    placeLight(args, util) {
      const preset = findPreset(args.PRESET);
      const x = numberOf(args.X);
      const y = numberOf(args.Y);
      if (!preset || x === null || y === null) {
        return;
      }
      const name = String(args.NAME ?? "").trim() || this.t("\u706F1");
      this.lighting.placeLamp(this.lighting.stageFor(util.target), name, x, y, preset);
    },
    moveLight(args, util) {
      const x = numberOf(args.X);
      const y = numberOf(args.Y);
      const name = String(args.NAME ?? "").trim();
      if (x === null || y === null || !name) {
        return;
      }
      const stage = this.lighting.stageFor(util.target);
      if (this.lighting.lampsNamed(stage, name).length) {
        this.lighting.patchLamp(stage, name, { x, y });
      }
    },
    removeLight(args, util) {
      const stage = this.lighting.stageFor(util.target);
      const name = String(args.NAME ?? "").trim();
      if (isAll(name)) {
        this.lighting.removePlaced(stage);
      } else if (name) {
        this.lighting.removeLamp(stage, name);
      }
    },
    /* ---------------------------------------------------------------- 画面 */
    _styleFor(stage, value) {
      const text2 = String(value ?? "").trim();
      if (text2 === ORIGINAL_STYLE || text2 === "\u5F00\u59CB\u65F6\u7684\u6837\u5B50" || text2 === this.t("\u5F00\u59CB\u65F6\u7684\u6837\u5B50")) {
        const saved = this.lighting.sceneData(stage);
        const patch = {};
        for (const key of STYLE_KEYS) {
          patch[key] = saved[key];
        }
        return { id: saved.style, patch };
      }
      return findStyle(value, this.lighting.sceneData(stage).styles) || // 英文界面下拉里显示的名字手打进来
      SCENE_STYLES.find((s) => this.t(s.label) === String(value ?? "").trim()) || null;
    },
    setStyle(args, util) {
      const stage = this.lighting.stageFor(util.target);
      const style = this._styleFor(stage, args.STYLE);
      if (style) {
        this.lighting.applyStyle(stage, style, 0);
      }
    },
    fadeStyle(args, util) {
      const stage = this.lighting.stageFor(util.target);
      const style = this._styleFor(stage, args.STYLE);
      if (!style) {
        return;
      }
      return this.lighting.applyStyle(stage, style, numberOf(args.SECONDS) ?? 0) || void 0;
    },
    switchScreen(args, util) {
      const what = screenSwitchOf(args.PROP);
      const on = switchOf(args.ONOFF);
      if (!what || on === null) {
        return;
      }
      this.lighting.setScene(this.lighting.stageFor(util.target), { [SCREEN_SWITCH_KEYS[what]]: on });
    },
    setScreenColor(args, util) {
      const what = screenColorOf(args.PROP);
      const hex = parseColor(args.COLOR);
      if (!what || !hex) {
        return;
      }
      this.lighting.setScene(this.lighting.stageFor(util.target), { [SCREEN_COLOR_KEYS[what]]: hex });
    },
    fadeScreenColor(args, util) {
      const what = screenColorOf(args.PROP);
      const hex = parseColor(args.COLOR);
      if (!what || !hex) {
        return;
      }
      return this.lighting.fadeScene(
        this.lighting.stageFor(util.target),
        SCREEN_COLOR_KEYS[what],
        hex,
        numberOf(args.SECONDS) ?? 0,
        { wait: true }
      ) || void 0;
    },
    setScreen(args, util) {
      const key = screenPropOf(args.PROP);
      const value = numberOf(args.VALUE);
      if (!key || value === null) {
        return;
      }
      this.lighting.setScene(this.lighting.stageFor(util.target), { [key]: clampProp(SCENE_RANGES, key, value) });
    },
    changeScreen(args, util) {
      const key = screenPropOf(args.PROP);
      const by = numberOf(args.VALUE);
      if (!key || by === null) {
        return;
      }
      const stage = this.lighting.stageFor(util.target);
      const now = numberOf(this.lighting.scene(stage)[key]) ?? 0;
      this.lighting.setScene(stage, { [key]: clampProp(SCENE_RANGES, key, now + by) });
    },
    fadeScreen(args, util) {
      const key = screenPropOf(args.PROP);
      const to = numberOf(args.VALUE);
      if (!key || to === null) {
        return;
      }
      return this.lighting.fadeScene(
        this.lighting.stageFor(util.target),
        key,
        clampProp(SCENE_RANGES, key, to),
        numberOf(args.SECONDS) ?? 0,
        { wait: true }
      ) || void 0;
    },
    screenValue(args, util) {
      const key = screenPropOf(args.PROP);
      if (!key) {
        return "";
      }
      const value = this.lighting.scene(this.lighting.stageFor(util.target))[key];
      return typeof value === "number" ? round2(value) : numberOf(value) ?? "";
    },
    flashScreen(args, util) {
      const hex = parseColor(args.COLOR);
      if (hex) {
        this.lighting.flashScene(this.lighting.stageFor(util.target), hex);
      }
    },
    flashAt(args, util) {
      const x = numberOf(args.X);
      const y = numberOf(args.Y);
      const radius = numberOf(args.RADIUS);
      const hex = parseColor(args.COLOR);
      if (x === null || y === null || radius === null || !hex) {
        return;
      }
      this.lighting.flashAt(this.lighting.stageFor(util.target), x, y, hex, clampProp(LIGHT_RANGES, "radius", radius));
    },
    /* ---------------------------------------------------------------- 我 */
    setGroupReceive(args, util) {
      const name = String(args.GROUP ?? "").trim();
      const value = numberOf(args.VALUE);
      if (!name || value === null || util.target.isStage) return;
      const groups = groupWeights(this.materialRig.dataFor(util.target).lightGroups);
      if (value > 0) groups.set(name, Math.min(100, value));
      else groups.delete(name);
      this.materialRig.override(util.target, { lightGroups: [...groups] });
    },
    surfaceMenu() {
      const list = [{ text: this.t("\u81EA\u5DF1"), value: "_myself_" }];
      const target = this.runtime.getEditingTarget?.();
      const map = target && this.runtime.tilemaps?.mapOf?.(target);
      for (const layer of map?.layers || []) list.push({ text: layer.name, value: resourceValue(this.runtime, layer.id) });
      return appendSprites(this.runtime, list, this.t("\u89D2\u8272"));
    },
    setSurface(args, util) {
      const target = util.target;
      const surface = surfaceOf(args.MODE);
      if (!surface || args.TARGET == null || args.TARGET === "") return;
      const patch = { surface };
      for (let i = 1; i <= 6; i++) {
        const key = surfacePropOf(args["KEY" + i]);
        const value = numberOf(args["VALUE" + i]);
        if (key && value !== null) patch[key] = clampProp(MATERIAL_RANGES, key, value);
      }
      const apply = (owner) => {
        for (const key of Object.keys(patch)) this.lighting.cancelMaterialTween(owner, key);
        this.materialRig.override(owner, patch);
      };
      if (args.TARGET === "_myself_" || args.TARGET === "\u81EA\u5DF1") {
        if (!target.isStage) apply(target);
        return;
      }
      const layer = !target.isStage && !explicitTarget(this.runtime, args.TARGET) && this.runtime.tilemaps?.mapOf?.(target)?.getLayer(String(resourceName(args.TARGET)));
      if (!layer) {
        if (literalResource(args.TARGET)) return;
        for (const owner of selectedTargets(this.runtime, args.TARGET, target)) apply(owner);
        return;
      }
      const existing = this.materialRig.dataFor(target).layerSurfaces;
      const surfaces = new Map(Array.isArray(existing) ? existing : []);
      if (surface === "auto" && Object.keys(patch).length === 1) surfaces.delete(layer.id);
      else surfaces.set(layer.id, { ...surfaces.get(layer.id), ...patch });
      this.materialRig.override(target, { layerSurfaces: [...surfaces] });
    },
    setMine(args, util) {
      const key = myPropOf(args.PROP);
      const value = numberOf(args.VALUE);
      if (!key || value === null || util.target.isStage) {
        return;
      }
      this.lighting.cancelMaterialTween(util.target, key);
      this.materialRig.override(util.target, { [key]: clampProp(MATERIAL_RANGES, key, value) });
    },
    changeMine(args, util) {
      const key = myPropOf(args.PROP);
      const by = numberOf(args.VALUE);
      if (!key || by === null || util.target.isStage) {
        return;
      }
      const now = numberOf(this.materialRig.dataFor(util.target)[key]) ?? 0;
      this.lighting.cancelMaterialTween(util.target, key);
      this.materialRig.override(util.target, { [key]: clampProp(MATERIAL_RANGES, key, now + by) });
    },
    fadeMine(args, util) {
      const key = myPropOf(args.PROP);
      const to = numberOf(args.VALUE);
      if (!key || to === null || util.target.isStage) {
        return;
      }
      const now = numberOf(this.materialRig.dataFor(util.target)[key]) ?? 0;
      return this.lighting.fadeMaterial(util.target, key, now, clampProp(MATERIAL_RANGES, key, to), numberOf(args.SECONDS) ?? 0) || void 0;
    },
    myValue(args, util) {
      const key = myPropOf(args.PROP);
      if (!key || util.target.isStage) {
        return "";
      }
      return round2(numberOf(this.materialRig.dataFor(util.target)[key]) ?? 0);
    },
    setCast(args, util) {
      const cast = castOfKey(args.CAST);
      if (cast && !util.target.isStage) {
        this.materialRig.override(util.target, { cast });
      }
    },
    brightness(args, util) {
      return this.lighting.brightnessOf(util.target);
    },
    whenBrightness(args, util) {
      const op = compareOf(args.OP);
      const value = numberOf(args.VALUE);
      if (!op || value === null) {
        return false;
      }
      const now = this.lighting.brightnessOf(util.target);
      const matches = op === "below" ? now < value : now > value;
      if (matches && util.thread) util.thread.hatParam = { LIGHT: now };
      return matches;
    },
    /* ---------------------------------------------------------------- 下拉 */
    styleMenu() {
      const stage = this.runtime.getEditingStage?.() ?? this.runtime.getTargetForStage?.();
      const own = this.lighting.sceneData(stage).styles;
      const list = SCENE_STYLES.map((s) => ({ text: this.t(s.label), value: s.id }));
      for (const s of Array.isArray(own) ? own : []) {
        if (s && typeof s === "object" && (s.id || s.name)) {
          list.push({ text: String(s.name ?? s.id), value: String(s.id ?? s.name) });
        }
      }
      list.push({ text: this.t("\u5F00\u59CB\u65F6\u7684\u6837\u5B50"), value: ORIGINAL_STYLE });
      return list;
    },
    /** 场景里灯的名字：编辑器摆的、积木此刻放着的、作品里「放一盏 … 叫 …」写过的。 */
    _sceneLightNames() {
      const rt = this.runtime;
      const stage = rt.getEditingStage?.() ?? rt.getTargetForStage?.();
      const names = /* @__PURE__ */ new Set();
      for (const lamp of this.lighting.sceneLamps(stage)) {
        if (lamp.name) {
          names.add(lamp.name);
        }
      }
      const opcode = `${EXTENSION_ID}_placeLight`;
      let targets = null;
      try {
        targets = rt.scenes?.editingPanelTargets?.() ?? null;
      } catch {
        targets = null;
      }
      for (const target of targets || rt.targets || []) {
        const blocks = target && target.isOriginal !== false && target.blocks && target.blocks._blocks;
        if (!blocks) {
          continue;
        }
        for (const id in blocks) {
          const block = blocks[id];
          if (block.opcode !== opcode) {
            continue;
          }
          const input = block.inputs && block.inputs.NAME;
          const shadow = input && blocks[input.shadow];
          const value = shadow && shadow.fields && shadow.fields.TEXT && shadow.fields.TEXT.value;
          if (typeof value === "string" && value.trim()) {
            names.add(value.trim());
          }
        }
      }
      return [...names];
    },
    shaderFileMenu() {
      return shaderFileMenu(this.runtime);
    },
    lightMenu() {
      const target = this.runtime.getEditingTarget?.();
      const list = [{ text: this.t("\u6211\u7684\u706F"), value: MINE }];
      const seen = /* @__PURE__ */ new Set();
      if (target && !target.isStage) {
        for (const it of this.lightRig.items(target)) {
          const name = String(it.name || it.id);
          if (!seen.has(name)) {
            seen.add(name);
            list.push({ text: name, value: resourceValue(this.runtime, name) });
          }
        }
      }
      for (const name of this._sceneLightNames()) {
        if (!seen.has(name)) {
          seen.add(name);
          list.push({ text: name, value: resourceValue(this.runtime, name) });
        }
      }
      return appendSprites(this.runtime, list, this.t("\u89D2\u8272"), (owner) => this.lightRig.items(owner).length > 0);
    },
    sceneLightMenu() {
      const names = this._sceneLightNames();
      return names.length ? names.map((name) => ({ text: name, value: name })) : [{ text: this.t("\u706F1"), value: this.t("\u706F1") }];
    },
    removableMenu() {
      const names = this._sceneLightNames();
      return [
        ...(names.length ? names : [this.t("\u706F1")]).map((name) => ({ text: name, value: name })),
        { text: this.t("\u5168\u90E8\u653E\u7684"), value: ALL }
      ];
    }
  };

  // lighting/src/extension.js
  var ENGINE_COLOURS = { color1: "#4f5bd5", color2: "#4450bd", color3: "#3944a3" };
  var RUNTIME_KEY = Symbol.for("gandi.lighting.runtime");
  var GandiLightingExtension = class {
    constructor(runtime) {
      this.runtime = runtime;
      this.lastError = "";
      this.t = createBlockText(runtime, { en: EN });
      runtime[RUNTIME_KEY]?.dispose();
      this.lighting = new LightingRuntime(runtime);
      this.lightRig = createLightRig(runtime, this.lighting);
      this.materialRig = createMaterialRig(runtime, this.lighting);
      this.lighting.attach({ lightRig: this.lightRig, materialRig: this.materialRig });
      const step = () => {
        try {
          this.lighting.beginStep();
          this.lightRig.refresh();
          this.materialRig.refresh();
          this.lighting.flush();
        } catch (error) {
          const message = String(error?.message || error);
          if (message !== this.lastError) {
            this.lastError = message;
            console.error("[lighting] \u8FD9\u4E00\u6B65\u51FA\u9519", error);
          }
        }
      };
      runtime.on("AFTER_EXECUTE", step);
      const dispose = () => {
        runtime.off("AFTER_EXECUTE", step);
        runtime.off("RUNTIME_DISPOSED", dispose);
        this.lightRig.dispose();
        this.materialRig.dispose();
        this.lighting.dispose();
        if (runtime[RUNTIME_KEY] === handle) {
          delete runtime[RUNTIME_KEY];
        }
      };
      const handle = { dispose, lighting: this.lighting, extension: this, model: LIGHTING_MODEL };
      runtime[RUNTIME_KEY] = handle;
      globalThis.__gandiLighting = handle;
      runtime.on("RUNTIME_DISPOSED", dispose);
    }
    getInfo() {
      const { blocks, menus, blockVariants } = lightingBlocks(this);
      return {
        id: EXTENSION_ID,
        // 积木栏里的分类名：两个字，引擎组里三个分类并排。扩展库卡片上的全名在 index.js 的 l10n 里。
        // （下拉里的「光照」译成小写的 lighting，分类名要大写开头，所以这里单独写）
        name: this.t("\u5149\u7167") === "\u5149\u7167" ? "\u5149\u7167" : "Lighting",
        ...ENGINE_COLOURS,
        menuIconURI: ICON_DATA_URI,
        blockIconURI: ICON_DATA_URI,
        blocks,
        menus,
        blockVariants
      };
    }
  };
  Object.assign(GandiLightingExtension.prototype, lightingMethods);
  GandiLightingExtension.prototype.agentState = function(target) {
    const lights = [];
    for (const record of this.lighting.rigLights.values()) {
      if (record.target !== target) continue;
      const d = record.data ?? {};
      lights.push({
        name: d.name,
        type: d.type,
        on: d.on !== false,
        x: Math.round(record.x),
        y: Math.round(record.y),
        ...d.intensity !== void 0 ? { intensity: d.intensity } : {},
        ...d.radius !== void 0 ? { radius: d.radius } : {},
        ...d.type === "spot" && d.direction !== void 0 ? { direction: d.direction } : {}
      });
    }
    return lights.length ? { lights } : null;
  };
  var extension = GandiLightingExtension;

  // lighting/src/editor-en.js
  var EDITOR_EN = {
    "\u5149\u7167": "Lighting",
    "\u53D7\u5149\u4E0E\u6321\u5149": "Light & Shadow",
    "\u5728\u5149\u4E0E\u7C92\u5B50\u9875\u91CC\u8C03": "Edit in Light & FX",
    "\u98CE\u683C": "Look",
    "\u5173": "Off",
    /* 画面风格（内置的；自己存的是用户起的名字，不翻） */
    "\u539F\u6837": "Unchanged",
    "\u6674\u5929": "Sunny",
    "\u9EC4\u660F": "Dusk",
    "\u6708\u591C": "Moonlit",
    "\u6D1E\u7A74": "Cave",
    "\u9713\u8679": "Neon",
    "\u5730\u7262": "Dungeon",
    "\u7535\u5F71": "Cinematic",
    "\u81EA\u5B9A\u4E49": "Custom",
    /* 摘要里的词 */
    "\u4E0D\u53D7\u5149": "Unlit",
    "\u8FDC\u666F": "Distant",
    "\u53D7\u5149": "Lit",
    "\u81EA\u52A8\u6321\u5149": "Auto Shadow",
    "\u5899\u4F53": "Wall",
    "\u7269\u4F53": "Object",
    "\u4E0D\u6321\u5149": "No Shadow",
    /* 调试页 */
    "\u672A\u542F\u52A8": "Not running",
    "\u8FD9\u4E2A\u6D4F\u89C8\u5668\u4E0D\u652F\u6301": "Not supported in this browser",
    "{drawn} / {lights} \u76CF\u706F\u5728\u753B": "{drawn} / {lights} lights drawn"
  };

  // lighting/src/editor.js
  var TINT = "#ffd34d";
  var styleName = (d) => {
    const style = findStyle(d.style, d.styles);
    if (!style) {
      return uiText("\u81EA\u5B9A\u4E49");
    }
    return SCENE_STYLES.includes(style) ? uiText(style.label) : style.label;
  };
  var CAST = { auto: "\u81EA\u52A8\u6321\u5149", wall: "\u5899\u4F53", object: "\u7269\u4F53", none: "\u4E0D\u6321\u5149" };
  var materialSummary = (d) => {
    const receive = Number(d.receive) === 0 ? "\u4E0D\u53D7\u5149" : Number(d.receiveLights) < 100 ? "\u8FDC\u666F" : "\u53D7\u5149";
    return [receive, CAST[d.cast] ?? CAST.auto].map((word) => uiText(word)).join(" \xB7 ");
  };
  var openPage = () => globalThis.__gandi3OpenRigPage?.(EXTENSION_ID);
  function installLightingEditor(getHandle) {
    installEditorSide({
      id: EXTENSION_ID,
      name: EXTENSION_NAME,
      description: "\u70B9\u5149\u3001\u805A\u5149\u3001\u65E5\u6708\u5149\uFF0C\u8F6F\u9634\u5F71\u4E0E\u6CD5\u7EBF\u8D34\u56FE\uFF0C\u6A2A\u7248\u548C\u4FEF\u89C6\u90FD\u80FD\u7528",
      // 这一半界面上的字的译文：宿主收下，画的时候按界面语言查
      messages: { en: EDITOR_EN },
      setup(ctx) {
        ctx.registerRigPage({ label: "\u5149\u7167", order: 1, tint: TINT, host: "lighting" });
        ctx.registerObjectSection({
          id: LIGHT_NS,
          title: "\u706F",
          tint: TINT,
          many: true,
          itemName: "\u706F",
          defaults: LIGHT_DEFAULTS,
          summary: (d) => uiText(d.on === false ? "\u5173" : d.type === "spot" ? "\u805A\u5149" : "\u70B9\u5149"),
          rows: []
        });
        ctx.registerObjectSection({
          id: MATERIAL_NS,
          title: "\u53D7\u5149\u4E0E\u6321\u5149",
          tint: TINT,
          defaults: MATERIAL_DEFAULTS,
          summary: materialSummary,
          rows: [
            { kind: "button", label: "\u5728\u5149\u4E0E\u7C92\u5B50\u9875\u91CC\u8C03", onClick: openPage }
          ]
        });
        ctx.registerSceneSection({
          id: SCENE_NS,
          title: "\u5149\u7167",
          tint: TINT,
          defaults: SCENE_DEFAULTS,
          summary: (d) => d.on === false ? uiText("\u5173") : styleName(d),
          rows: [
            { kind: "switch", key: "on", label: "\u5149\u7167" },
            {
              kind: "group",
              label: "\u98CE\u683C",
              children: [{
                kind: "mount",
                // 一颗写着风格名的按钮：数据变了自己换字，点它打开场景的光与粒子页
                render: (host, api) => {
                  const button = document.createElement("button");
                  button.type = "button";
                  button.className = "eng-btn";
                  const paint = (d) => {
                    button.textContent = `${styleName({ ...SCENE_DEFAULTS, ...d })} \u203A`;
                  };
                  paint(api.data());
                  button.addEventListener("click", openPage);
                  host.append(button);
                  const off = api.onData(paint);
                  return () => {
                    off?.();
                    button.remove();
                  };
                }
              }]
            }
          ]
        });
        ctx.registerDebugRow({
          id: "lighting",
          label: "\u5149\u7167",
          tint: TINT,
          sample: () => {
            const pipeline = getHandle()?.lighting?.pipeline;
            if (!pipeline) {
              return { ms: 0, note: uiText("\u672A\u542F\u52A8") };
            }
            if (!pipeline.supported) {
              return { ms: 0, note: uiText("\u8FD9\u4E2A\u6D4F\u89C8\u5668\u4E0D\u652F\u6301") };
            }
            const s = pipeline.stats;
            const ms = s.frames ? s.ms : 0;
            return { ms, note: pipeline.enabled ? uiText("{drawn} / {lights} \u76CF\u706F\u5728\u753B", { drawn: s.drawn, lights: s.lights }) : uiText("\u5173") };
          }
        });
        ctx.registerBlockCategory({ id: EXTENSION_ID, label: "\u5149\u7167", tint: TINT, group: "engine" });
      }
    });
  }

  // lighting/src/index.js
  globalThis.tempExt = {
    Extension: extension,
    info: {
      name: `${EXTENSION_ID}.name`,
      description: `${EXTENSION_ID}.description`,
      extensionId: EXTENSION_ID,
      iconURL: COVER_DATA_URI,
      insetIconURL: ICON_DATA_URI,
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
      "zh-cn": { [`${EXTENSION_ID}.name`]: EXTENSION_NAME, [`${EXTENSION_ID}.description`]: "\u70B9\u5149\u3001\u805A\u5149\u3001\u65E5\u6708\u5149\uFF0C\u8F6F\u9634\u5F71\u4E0E\u6CD5\u7EBF\u8D34\u56FE\uFF0C\u6A2A\u7248\u548C\u4FEF\u89C6\u90FD\u80FD\u7528 \u2014\u2014 \u706F\u88C5\u914D\u5728\u7269\u4F53\u4E0A" },
      en: { [`${EXTENSION_ID}.name`]: "Gandi Lighting", [`${EXTENSION_ID}.description`]: "Point, spot and sun lights with soft shadows, bloom and grading, rigged on objects" }
    }
  };
  installLightingEditor(() => globalThis.__gandiLighting ?? null);
})();
//# sourceMappingURL=gandi-lighting.js.map
