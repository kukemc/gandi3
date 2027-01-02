/**
 * 「数据」→「角色」实例详情里的结构化数据。收起时不建树；展开时只读看得见的那一部分，
 * 行数、每层项数、深度和文本长度都有上限。
 */
import {describeByProviders} from './providers';
import {isSafeObjectLike} from './values';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
type Key = string | number;

export const SPRITE_JSON_MAX_CHARS = 2_000_000;
export const SPRITE_JSON_PAGE = 50;
export const SPRITE_JSON_ROWS = 500;
export const SPRITE_JSON_MAX_ROWS = 1500;
export const SPRITE_JSON_MAX_DEPTH = 20;
const ENUM_LIMIT = 2000;

const validity = new Map<string, boolean>();
let validityChars = 0;
const isWs = (c: number): boolean => c === 32 || c === 9 || c === 10 || c === 13;

const looksLikeJson = (value: unknown): value is string => {
    if (typeof value !== 'string' || value.length < 2 || value.length > SPRITE_JSON_MAX_CHARS) {
        return false;
    }
    let i = 0;
    while (i < value.length && isWs(value.charCodeAt(i))) {
        i++;
    }
    const head = value[i];
    if (head !== '{' && head !== '[') {
        return false;
    }
    let end = value.length - 1;
    while (end > i && isWs(value.charCodeAt(end))) {
        end--;
    }
    return (head === '{' && value[end] === '}') || (head === '[' && value[end] === ']');
};

export const parseSpriteJson = (value: unknown): object | null => {
    if (!looksLikeJson(value)) {
        return null;
    }
    try {
        const parsed: unknown = JSON.parse(value);
        return parsed !== null && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
};

/** 只缓存检测结果，条目数和缓存的字符总数都有上限。 */
export const isSpriteJsonString = (value: unknown): boolean => {
    if (!looksLikeJson(value)) {
        return false;
    }
    const hit = validity.get(value);
    if (hit !== undefined) {
        return hit;
    }
    const valid = parseSpriteJson(value) !== null;
    if (value.length <= 200_000) {
        while (validity.size > 0 && (validity.size >= 200 || validityChars + value.length > 1_000_000)) {
            const first = validity.keys().next().value as string;
            validity.delete(first);
            validityChars -= first.length;
        }
        validity.set(value, valid);
        validityChars += value.length;
    }
    return valid;
};

export const clipSpriteJson = (s: string, limit = 500): string =>
    (s.length > limit ? s.slice(0, limit) + '…' : s);

const safeText = (v: unknown): string => {
    try {
        if (typeof v === 'bigint') {
            return String(v) + 'n';
        }
        if (typeof v === 'function') {
            return '[Function]';
        }
        return String(v);
    } catch {
        return '[Unknown]';
    }
};

interface Container {
    array: boolean;
    count: number;
    more: boolean;
    at: (i: number) => [Key, unknown];
}

const fromEntries = (entries: [Key, unknown][], array = false, more = entries.length > ENUM_LIMIT): Container => ({
    array,
    count: Math.min(entries.length, ENUM_LIMIT),
    more,
    at: i => entries[i]
});

const containerOf = (v: unknown): Container | null => {
    try {
        if (v === null || typeof v !== 'object') {
            return null;
        }
        const custom = describeByProviders(v);
        if (custom) {
            const children = custom.children ?? [];
            return children.length > 0 ? fromEntries(children) : null;
        }
        const inner: Any = isSafeObjectLike(v) ? (v as Any).value : v;
        if (Array.isArray(inner)) {
            return {
                array: true,
                count: inner.length,
                more: false,
                at: i => [i, i in inner ? inner[i] : null]
            };
        }
        if (inner instanceof Map || inner instanceof Set) {
            const entries: [Key, unknown][] = [];
            for (const item of inner) {
                if (entries.length >= ENUM_LIMIT) {
                    break;
                }
                if (inner instanceof Map) {
                    const [k, x] = item as [unknown, unknown];
                    entries.push([safeText(k), x]);
                } else {
                    entries.push([entries.length, item]);
                }
            }
            return fromEntries(entries, inner instanceof Set, inner.size > entries.length);
        }
        if (inner instanceof String || inner instanceof Number || inner instanceof Boolean) {
            return null;
        }
        const keys: string[] = [];
        let more = false;
        for (const k in inner) {
            if (!Object.prototype.hasOwnProperty.call(inner, k)) {
                continue;
            }
            if (keys.length >= ENUM_LIMIT) {
                more = true;
                break;
            }
            keys.push(k);
        }
        return {
            array: false,
            count: keys.length,
            more,
            at: i => [keys[i], inner[keys[i]]]
        };
    } catch {
        return null;
    }
};

export const canExpandSpriteValue = (value: unknown): boolean => {
    try {
        if (typeof value === 'string') {
            if (!isSpriteJsonString(value)) {
                return false;
            }
            // 空对象、空数组和原来一样只显示原文。
            let start = 0;
            let end = value.length - 1;
            while (isWs(value.charCodeAt(start))) {
                start++;
            }
            while (isWs(value.charCodeAt(end))) {
                end--;
            }
            start++;
            while (start < end && isWs(value.charCodeAt(start))) {
                start++;
            }
            return start < end;
        }
        if (value === null || typeof value !== 'object') {
            return false;
        }
        const custom = describeByProviders(value);
        if (custom) {
            return (custom.children?.length ?? 0) > 0;
        }
        const inner: Any = isSafeObjectLike(value) ? (value as Any).value : value;
        if (Array.isArray(inner)) {
            return inner.length > 0;
        }
        if (inner instanceof Map || inner instanceof Set) {
            return inner.size > 0;
        }
        if (inner instanceof String || inner instanceof Number || inner instanceof Boolean) {
            return false;
        }
        for (const k in inner) {
            if (Object.prototype.hasOwnProperty.call(inner, k)) {
                return true;
            }
        }
        return false;
    } catch {
        return false;
    }
};

export interface SpriteJsonRoot {
    value: unknown;
    /** Scratch 私有列表：树里的序号从 1 开始，列表项里存的 JSON 字符串也能展开。 */
    list?: boolean;
}

interface Ancestor {
    value: object;
    parent: Ancestor | null;
}

const hasAncestor = (a: Ancestor | null, v: unknown): boolean => {
    if (v === null || typeof v !== 'object') {
        return false;
    }
    for (let p = a; p; p = p.parent) {
        if (p.value === v) {
            return true;
        }
    }
    return false;
};

const nextAncestors = (v: unknown, parent: Ancestor | null): Ancestor | null =>
    (v !== null && typeof v === 'object' ? {value: v, parent} : parent);

export type SpriteJsonType = 'array' | 'object' | 'string' | 'number' | 'boolean' | 'null' | 'other' | 'cycle';

export interface SpriteJsonRow {
    id: string;
    depth: number;
    kind: 'value' | 'more';
    label: string;
    index?: boolean;
    type: SpriteJsonType;
    text: string;
    count?: number;
    more?: boolean;
    expandable?: boolean;
    open?: boolean;
    limited?: boolean;
    parent?: string;
    remaining?: number;
}

export interface SpriteJsonOptions {
    toggles?: ReadonlyMap<string, boolean>;
    pages?: ReadonlyMap<string, number>;
    maxRows?: number;
}

const readChild = (c: Container, i: number): [Key, unknown] => {
    try {
        return c.at(i);
    } catch {
        return [i, '[Unknown]'];
    }
};

const decodeChild = (value: unknown, list: boolean): unknown =>
    (list && typeof value === 'string' && isSpriteJsonString(value) ? parseSpriteJson(value) : value);

const typeOf = (v: unknown): SpriteJsonType => {
    if (v === null) {
        return 'null';
    }
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        return typeof v as SpriteJsonType;
    }
    return 'other';
};

/** 当前看得见的行。收起的分支不往下读。 */
export const spriteJsonRows = (root: SpriteJsonRoot, options: SpriteJsonOptions = {}): {rows: SpriteJsonRow[]; truncated: boolean} => {
    const rows: SpriteJsonRow[] = [];
    const maxRows = Math.min(options.maxRows ?? SPRITE_JSON_ROWS, SPRITE_JSON_MAX_ROWS);
    let truncated = false;
    const value = root.value;
    const top = containerOf(value);
    if (!top) {
        return {rows, truncated};
    }

    const walk = (c: Container, id: string, depth: number, ancestors: Ancestor | null, list: boolean): void => {
        const limit = Math.min(options.pages?.get(id) ?? SPRITE_JSON_PAGE, ENUM_LIMIT);
        const end = Math.min(c.count, limit);
        for (let i = 0; i < end; i++) {
            if (rows.length >= maxRows) {
                truncated = true;
                return;
            }
            const [key, original] = readChild(c, i);
            const child = decodeChild(original, list);
            const nid = id + JSON.stringify([typeof key === 'number' ? 'i' : 'k', String(key)]);
            const cycle = hasAncestor(ancestors, child);
            const cc = cycle ? null : containerOf(child);
            const row: SpriteJsonRow = {
                id: nid,
                depth,
                kind: 'value',
                label: clipSpriteJson(list && typeof key === 'number' ? String(key + 1) : String(key), 200),
                index: c.array || list,
                type: cycle ? 'cycle' : cc ? (cc.array ? 'array' : 'object') : typeOf(child),
                text: ''
            };
            rows.push(row);
            if (cycle) {
                continue;
            }
            if (!cc) {
                row.text = typeof child === 'string'
                    ? JSON.stringify(child.slice(0, 500)) + (child.length > 500 ? '…' : '')
                    : clipSpriteJson(safeText(child));
                continue;
            }
            row.count = cc.count;
            row.more = cc.more;
            if (cc.count === 0 && !cc.more) {
                row.text = cc.array ? '[]' : '{}';
                continue;
            }
            if (depth + 1 >= SPRITE_JSON_MAX_DEPTH) {
                row.limited = true;
                continue;
            }
            row.expandable = true;
            // 小的第一层默认展开，数组里的几项对象不用逐个点开。
            const initial = depth === 0 && cc.count <= 8 && c.count <= 8;
            row.open = options.toggles?.get(nid) ?? initial;
            if (row.open) {
                walk(cc, nid, depth + 1, nextAncestors(child, ancestors), false);
                if (truncated) {
                    return;
                }
            }
        }
        if (end < c.count || c.more) {
            rows.push({
                id: id + '/more',
                depth,
                kind: 'more',
                label: '',
                type: 'other',
                text: '',
                parent: id,
                remaining: c.count - end,
                limited: end >= c.count || end >= ENUM_LIMIT,
                more: c.more
            });
        }
    };
    walk(top, '$', 0, nextAncestors(value, null), !!root.list);
    return {rows, truncated};
};

/** 多行 JSON，输出量有上限；超深、循环引用和超长字符串会截短并标记。 */
export const formatSpriteJson = (root: SpriteJsonRoot, maxChars = 20_000): {text: string; truncated: boolean} => {
    const parts: string[] = [];
    let length = 0;
    let lines = 0;
    let truncated = false;
    let stopped = false;

    const add = (s: string): void => {
        if (stopped) {
            return;
        }
        if (length + s.length > maxChars) {
            parts.push(s.slice(0, Math.max(0, maxChars - length)));
            length = maxChars;
            truncated = true;
            stopped = true;
            return;
        }
        parts.push(s);
        length += s.length;
    };
    const newline = (depth: number): void => {
        lines++;
        if (lines >= 1000) {
            truncated = true;
            stopped = true;
            return;
        }
        add(String.fromCharCode(10) + '  '.repeat(depth));
    };

    const write = (v: unknown, depth: number, ancestors: Ancestor | null, list = false): void => {
        if (stopped) {
            return;
        }
        if (hasAncestor(ancestors, v)) {
            truncated = true;
            add(JSON.stringify('[Circular]'));
            return;
        }
        const c = containerOf(v);
        if (!c) {
            if (typeof v === 'string') {
                if (v.length > 2000) {
                    truncated = true;
                    add(JSON.stringify(v.slice(0, 2000) + '…'));
                } else {
                    add(JSON.stringify(v));
                }
            } else if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) {
                add(String(v));
            } else {
                truncated = true;
                add(JSON.stringify(clipSpriteJson(safeText(v))));
            }
            return;
        }
        const open = c.array ? '[' : '{';
        const close = c.array ? ']' : '}';
        if (c.count === 0 && !c.more) {
            add(open + close);
            return;
        }
        if (depth >= SPRITE_JSON_MAX_DEPTH) {
            truncated = true;
            add(open + '…' + close);
            return;
        }
        add(open);
        const next = nextAncestors(v, ancestors);
        for (let i = 0; i < c.count && !stopped; i++) {
            if (i > 0) {
                add(',');
            }
            newline(depth + 1);
            if (stopped) {
                break;
            }
            const [key, original] = readChild(c, i);
            if (!c.array) {
                const k = String(key);
                if (k.length > 200) {
                    truncated = true;
                }
                add(JSON.stringify(clipSpriteJson(k, 200)) + ': ');
            }
            write(decodeChild(original, list), depth + 1, next, false);
        }
        if (c.more && !stopped) {
            truncated = true;
            add(',');
            newline(depth + 1);
            add('…');
        }
        newline(depth);
        add(close);
    };
    write(root.value, 0, null, !!root.list);
    return {text: parts.join(''), truncated};
};
