import {parseColour, toCss, type RGBA} from './colour';

/*
 * Computes color-mix() for Chromium < 111. The build plugin wraps each original
 * colour in var(--g3-mix-*, original), leaving modern browsers unchanged.
 */

const MIX = '--g3-mix-';
const DEF = '--g3-mixdef-';

const split = (s: string): string[] => {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') depth++;
        else if (s[i] === ')') depth--;
        else if (s[i] === ',' && depth === 0) {
            out.push(s.slice(start, i).trim());
            start = i + 1;
        }
    }
    out.push(s.slice(start).trim());
    return out;
};

const firstComma = (s: string): number => {
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') depth++;
        else if (s[i] === ')') depth--;
        else if (s[i] === ',' && depth === 0) return i;
    }
    return -1;
};

export type MixDefinitions = Map<string, string>;

/** Evaluate the sRGB interpolation used by CSS color-mix(), including premultiplied alpha. */
export const resolveMixColour = (
    input: string,
    get: (name: string) => string,
    definitions: MixDefinitions,
    named?: (name: string) => RGBA | null,
    depth = 0
): RGBA | null => {
    if (depth > 32) return null;
    const s = input.trim();
    if (!s) return null;
    const direct = parseColour(s);
    if (direct) return direct;
    const recurse = (v: string): RGBA | null => resolveMixColour(v, get, definitions, named, depth + 1);

    if (s.startsWith('var(') && s.endsWith(')')) {
        const inner = s.slice(4, -1);
        const comma = firstComma(inner);
        const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
        const definition = definitions.get(name);
        if (definition) return recurse(definition);
        const value = get(name).trim();
        if (value) return recurse(value);
        return comma < 0 ? null : recurse(inner.slice(comma + 1));
    }

    if (/^color-mix\(/i.test(s) && s.endsWith(')')) {
        const parts = split(s.slice(s.indexOf('(') + 1, -1));
        if (parts.length !== 3 || !/^in\s+srgb$/i.test(parts[0])) return null;
        const component = (part: string): {colour: RGBA | null; percent: number | null} => {
            const suffix = /\s+([\d.]+)%$/.exec(part);
            if (suffix) return {colour: recurse(part.slice(0, suffix.index)), percent: Number(suffix[1])};
            const prefix = /^([\d.]+)%\s+/.exec(part);
            if (prefix) return {colour: recurse(part.slice(prefix[0].length)), percent: Number(prefix[1])};
            return {colour: recurse(part), percent: null};
        };
        const a = component(parts[1]);
        const b = component(parts[2]);
        if (!a.colour || !b.colour) return null;
        const p1 = a.percent ?? (b.percent === null ? 50 : 100 - b.percent);
        const p2 = b.percent ?? 100 - p1;
        const sum = p1 + p2;
        if (sum <= 0) return {r: 0, g: 0, b: 0, a: 0};
        const w1 = p1 / sum * a.colour.a;
        const w2 = p2 / sum * b.colour.a;
        const alpha = w1 + w2;
        if (alpha === 0) return {r: 0, g: 0, b: 0, a: 0};
        return {
            r: (a.colour.r * w1 + b.colour.r * w2) / alpha,
            g: (a.colour.g * w1 + b.colour.g * w2) / alpha,
            b: (a.colour.b * w1 + b.colour.b * w2) / alpha,
            a: alpha * Math.min(1, sum / 100)
        };
    }
    return named ? named(s) : null;
};

const variables = (s: string): string[] => Array.from(s.matchAll(/var\(\s*(--[\w-]+)/g), m => m[1]);

interface SheetInfo {
    definitions: MixDefinitions;
    contexts: {selector: string; props: string[]}[];
    aliases: Map<string, Set<string>>;
}

let installed = false;
let refresh: ((themeRoot: HTMLElement) => void) | null = null;

const scanSheets = (doc: Document): SheetInfo => {
    const info: SheetInfo = {definitions: new Map(), contexts: [], aliases: new Map()};
    const visitRules = (rules: CSSRuleList): void => {
        for (const rule of Array.from(rules)) {
            const styleRule = rule as CSSStyleRule;
            const style = styleRule.style;
            if (style && styleRule.selectorText) {
                const props: string[] = [];
                for (let i = 0; i < style.length; i++) {
                    const prop = style[i];
                    if (!prop.startsWith('--')) continue;
                    const value = style.getPropertyValue(prop);
                    if (prop.startsWith(DEF)) {
                        try {
                            const expr: unknown = JSON.parse(value.trim());
                            if (typeof expr === 'string') info.definitions.set(MIX + prop.slice(DEF.length), expr);
                        } catch {
                            // Ignore unrelated custom properties with malformed metadata.
                        }
                    } else {
                        props.push(prop);
                        const deps = variables(value);
                        if (deps.length) {
                            let set = info.aliases.get(prop);
                            if (!set) info.aliases.set(prop, set = new Set());
                            for (const dep of deps) set.add(dep);
                        }
                    }
                }
                if (props.length && styleRule.selectorText !== '#g3-color-mix-definitions') {
                    info.contexts.push({selector: styleRule.selectorText, props});
                }
            }
            const imported = (rule as CSSImportRule).styleSheet;
            if (imported) visitSheet(imported);
            const children = (rule as CSSGroupingRule).cssRules;
            if (children) visitRules(children);
        }
    };
    const visitSheet = (sheet: CSSStyleSheet): void => {
        if (sheet.disabled) return;
        let rules: CSSRuleList;
        try {
            rules = sheet.cssRules;
        } catch {
            // A cross-origin stylesheet cannot be inspected.
            return;
        }
        visitRules(rules);
    };
    for (const sheet of Array.from(doc.styleSheets)) visitSheet(sheet);
    return info;
};

const normalizeSelector = (selector: string): string => split(selector).map(s => {
    const stripped = s
        .replace(/::?-webkit-[\w-]+(?:\([^)]*\))?/g, '')
        .replace(/::?(?:before|after|backdrop|marker|placeholder|selection|first-line|first-letter)(?![\w-])/g, '')
        .trim();
    return stripped || '*';
}).join(',');

const install = (): void => {
    installed = true;
    const doc = document;
    let info: SheetInfo | null = null;
    let dirty = true;
    let currentThemeRoot = doc.documentElement;
    let timer = 0;
    let statefulContexts = false;
    // Reverse map from a source variable to every mixed colour that depends on it.
    let dependents = new Map<string, Set<string>>();
    const written = new Map<HTMLElement | SVGElement, Map<string, string>>();
    const inline = new Map<HTMLElement | SVGElement, Map<string, {original: string; value: string}>>();
    let canvas: CanvasRenderingContext2D | null | undefined;
    const namedCache = new Map<string, RGBA | null>();
    const named = (name: string): RGBA | null => {
        if (namedCache.has(name)) return namedCache.get(name) ?? null;
        let result: RGBA | null = null;
        if (CSS.supports('color', name) && !name.includes('var(')) {
            if (canvas === undefined) canvas = doc.createElement('canvas').getContext('2d');
            if (canvas) {
                canvas.fillStyle = '#000';
                canvas.fillStyle = name;
                result = parseColour(String(canvas.fillStyle));
            }
        }
        namedCache.set(name, result);
        return result;
    };

    const same = (a: string, b: string): boolean => {
        if (a.trim() === b.trim()) return true;
        const x = parseColour(a);
        const y = parseColour(b);
        return !!x && !!y && toCss(x) === toCss(y);
    };

    const run = (): void => {
        if (!doc.documentElement) return;
        if (dirty || !info) {
            info = scanSheets(doc);
            dirty = false;
            dependents = new Map();
            for (const [name, expr] of info.definitions) {
                const deps = new Set<string>();
                const add = (v: string): void => {
                    if (deps.has(v)) return;
                    deps.add(v);
                    const definition = info?.definitions.get(v);
                    if (definition) variables(definition).forEach(add);
                    info?.aliases.get(v)?.forEach(add);
                };
                variables(expr).forEach(add);
                for (const dep of deps) {
                    let set = dependents.get(dep);
                    if (!set) dependents.set(dep, set = new Set());
                    set.add(name);
                }
            }
            statefulContexts = info.contexts.some(context =>
                /:(?:hover|focus|active)/.test(context.selector) &&
                context.props.some(prop => dependents.has(prop)));
        }
        const definitions = info.definitions;
        const root = doc.documentElement;
        const contexts = new Map<Element, Set<string>>();
        const addContext = (el: Element, props: Iterable<string>): void => {
            let set = contexts.get(el);
            if (!set) contexts.set(el, set = new Set());
            for (const prop of props) {
                dependents.get(prop)?.forEach(name => set?.add(name));
            }
        };
        const addAll = (el: Element): void => {
            let set = contexts.get(el);
            if (!set) contexts.set(el, set = new Set());
            for (const name of definitions.keys()) set.add(name);
        };
        addAll(root);
        if (currentThemeRoot !== root && currentThemeRoot.isConnected) addAll(currentThemeRoot);

        for (const context of info.contexts) {
            const relevant = context.props.filter(p => dependents.has(p));
            if (!relevant.length) continue;
            for (const selector of split(normalizeSelector(context.selector))) {
                try {
                    for (const el of Array.from(doc.querySelectorAll(selector))) {
                        addContext(el, relevant);
                    }
                } catch {
                    // Ignore selectors this browser cannot query.
                }
            }
        }

        // Custom properties can also be supplied directly by React components.
        for (const el of Array.from(doc.querySelectorAll<HTMLElement | SVGElement>('[style*="--"]'))) {
            if (el === root || el === currentThemeRoot) continue;
            const props: string[] = [];
            for (let i = 0; i < el.style.length; i++) {
                const prop = el.style[i];
                if (prop.startsWith('--') && !prop.startsWith(MIX)) props.push(prop);
            }
            if (props.length) addContext(el, props);
        }
        for (const el of Array.from(written.keys())) {
            if (!contexts.has(el)) contexts.set(el, new Set());
        }

        const ordered: Element[] = [root];
        const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        while (walker.nextNode()) {
            const el = walker.currentNode as Element;
            if (contexts.has(el)) ordered.push(el);
        }
        const connected = new Set(ordered);
        for (const el of Array.from(written.keys())) {
            if (!connected.has(el)) written.delete(el);
        }
        for (const el of Array.from(inline.keys())) {
            if (!el.isConnected) inline.delete(el);
        }

        for (const element of ordered) {
            if (!(element instanceof HTMLElement || element instanceof SVGElement)) continue;
            const el = element;
            const computed = getComputedStyle(el);
            const cache = new Map<string, string>();
            const get = (name: string): string => {
                if (name === 'currentcolor') return computed.color;
                let value = cache.get(name);
                if (value === undefined) {
                    value = computed.getPropertyValue(name).trim();
                    cache.set(name, value);
                }
                return value;
            };

            // Theme engine writes Blockly's old aliases inline, outside the stylesheet pipeline.
            if (el === root || el === currentThemeRoot) {
                let saved = inline.get(el);
                if (!saved) inline.set(el, saved = new Map());
                for (let i = 0; i < el.style.length; i++) {
                    const prop = el.style[i];
                    if (!prop.startsWith('--') || prop.startsWith(MIX)) continue;
                    const value = el.style.getPropertyValue(prop).trim();
                    if (value.startsWith('color-mix(')) saved.set(prop, {original: value, value});
                }
                for (const [prop, entry] of saved) {
                    const current = el.style.getPropertyValue(prop).trim();
                    if (!current || (current !== entry.value && current !== entry.original)) {
                        saved.delete(prop);
                        continue;
                    }
                    const colour = resolveMixColour(entry.original, get, definitions, named);
                    if (colour) {
                        const value = toCss(colour);
                        if (current !== value) el.style.setProperty(prop, value);
                        entry.value = value;
                        cache.delete(prop);
                    }
                }
            }

            const own = written.get(el) ?? new Map<string, string>();
            const names = new Set([...(contexts.get(el) ?? []), ...own.keys()]);
            const parent = el.parentElement;
            let parentStyle: CSSStyleDeclaration | null = null;
            for (const name of names) {
                const expr = definitions.get(name);
                const colour = expr && contexts.get(el)?.has(name)
                    ? resolveMixColour(expr, get, definitions, named)
                    : null;
                let value = colour ? toCss(colour) : '';
                if (value && el !== root && parent) {
                    parentStyle ??= getComputedStyle(parent);
                    if (same(parentStyle.getPropertyValue(name), value)) value = '';
                }
                if (value) {
                    if (el.style.getPropertyValue(name).trim() !== value) el.style.setProperty(name, value);
                    own.set(name, value);
                } else if (own.has(name)) {
                    el.style.removeProperty(name);
                    own.delete(name);
                }
            }
            if (own.size) written.set(el, own);
            else written.delete(el);
        }
        observer.takeRecords();
    };

    const schedule = (): void => {
        if (timer) return;
        timer = window.requestAnimationFrame(() => {
            timer = 0;
            run();
        });
    };

    const isStyleNode = (node: Node): boolean =>
        node instanceof Element && (node.tagName === 'STYLE' || node.tagName === 'LINK');

    const observer = new MutationObserver(records => {
        let sheetsChanged = false;
        let changed = false;
        for (const record of records) {
            if (record.type === 'childList') {
                const target = record.target;
                if (isStyleNode(target)) sheetsChanged = true;
                for (const node of Array.from(record.addedNodes).concat(Array.from(record.removedNodes))) {
                    if (isStyleNode(node)) sheetsChanged = true;
                    if (node.nodeType === Node.ELEMENT_NODE) changed = true;
                    if (node instanceof Element && node.querySelector('style,link')) sheetsChanged = true;
                }
            } else if (record.type === 'characterData') {
                if (record.target.parentNode && isStyleNode(record.target.parentNode)) sheetsChanged = true;
            } else if (record.type === 'attributes') {
                if (record.attributeName === 'style') {
                    const target = record.target as HTMLElement;
                    const next = target.getAttribute('style') ?? '';
                    const prev = record.oldValue ?? '';
                    if (prev.includes('--') || next.includes('--')) changed = true;
                } else {
                    changed = true;
                }
            }
        }
        if (sheetsChanged) {
            dirty = true;
            changed = true;
        }
        if (changed) schedule();
    });

    refresh = (themeRoot: HTMLElement): void => {
        currentThemeRoot = themeRoot;
        // Theme initialization may happen before the stylesheet observer sees new CSS.
        dirty = true;
        run();
    };

    observer.observe(doc.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeOldValue: true
    });
    doc.addEventListener('load', event => {
        if (event.target instanceof HTMLLinkElement) {
            dirty = true;
            schedule();
        }
    }, true);
    for (const event of ['pointerover', 'pointerout', 'focusin', 'focusout']) {
        doc.addEventListener(event, () => {
            if (statefulContexts) schedule();
        }, true);
    }
};

export const updateColorMixCompat = (themeRoot: HTMLElement): void => {
    if (typeof window === 'undefined' || typeof CSS === 'undefined' || typeof CSS.supports !== 'function') return;
    if (CSS.supports('color', 'color-mix(in srgb, #000, #fff)')) return;
    if (!installed) install();
    refresh?.(themeRoot);
};
