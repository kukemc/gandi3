import type {Plugin} from 'postcss';
import postcss from 'postcss';
import path from 'node:path';

/**
 * Chromium before 111 (including Edge 109 on Windows 7) has no color-mix().
 * A declaration containing var() is kept by that browser and then discarded
 * when computed, so putting a fallback declaration before it does not help.
 *
 * Keep the original expression as the fallback of a variable: modern browsers
 * never define that variable and render exactly the same CSS colour. Older
 * browsers get the computed colour from src/themes/colorMixCompat.ts.
 */
export const colorMixCompat = (srcDir: string): Plugin => {
    const root = path.resolve(srcDir).replace(/\\/g, '/').toLowerCase() + '/';
    return {
        postcssPlugin: 'gandi-color-mix-compat',
        OnceExit(css) {
            const file = (css.source?.input.file ?? '').replace(/\\/g, '/').toLowerCase();
            if (!file.startsWith(root)) return;
            const definitions = new Map<string, string>();
            const hash = (s: string): string => {
                let a = 2166136261;
                let b = 5381;
                for (let i = 0; i < s.length; i++) {
                    a = Math.imul(a ^ s.charCodeAt(i), 16777619);
                    b = Math.imul(b, 33) ^ s.charCodeAt(i);
                }
                return (a >>> 0).toString(36) + (b >>> 0).toString(36);
            };
            css.walkDecls(decl => {
                const value = decl.value;
                if (!value.includes('color-mix(')) return;
                let out = '';
                let i = 0;
                while (i < value.length) {
                    const c = value[i];
                    if (c === '"' || c === "'") {
                        let j = i + 1;
                        while (j < value.length) {
                            if (value[j] === '\\') { j += 2; continue; }
                            if (value[j] === c) { j++; break; }
                            j++;
                        }
                        out += value.slice(i, j);
                        i = j;
                        continue;
                    }
                    const start = /^(?:url|color-mix)\(/i.exec(value.slice(i));
                    if (start && (i === 0 || !/[\w-]/.test(value[i - 1]))) {
                        let depth = 0;
                        let end = -1;
                        for (let j = i + start[0].length - 1; j < value.length; j++) {
                            if (value[j] === '(') depth++;
                            else if (value[j] === ')' && --depth === 0) { end = j; break; }
                        }
                        if (end < 0) break;
                        const expr = value.slice(i, end + 1);
                        if (start[0].toLowerCase() === 'color-mix(' && /^color-mix\(\s*in\s+srgb\s*,/i.test(expr)) {
                            const normalized = expr.replace(/\s+/g, ' ').trim();
                            const id = hash(normalized);
                            definitions.set(id, normalized);
                            const name = '--g3-mix-' + id;
                            if (out.endsWith('var(' + name + ', ')) out += expr;
                            else out += 'var(' + name + ', ' + expr + ')';
                        } else {
                            out += expr;
                        }
                        i = end + 1;
                        continue;
                    }
                    out += c;
                    i++;
                }
                if (i < value.length) out += value.slice(i);
                if (out !== value) decl.value = out;
            });
            // An already transformed stylesheet retains its existing metadata.
            let existing = false;
            css.walkRules(rule => {
                if (rule.selector === '#g3-color-mix-definitions') existing = true;
            });
            if (definitions.size && !existing) {
                const rule = postcss.rule({selector: '#g3-color-mix-definitions'});
                for (const [id, expr] of definitions) {
                    rule.append(postcss.decl({prop: '--g3-mixdef-' + id, value: JSON.stringify(expr)}));
                }
                css.append(postcss.atRule({
                    name: 'supports',
                    params: 'not (color: color-mix(in srgb, #000, #fff))',
                    nodes: [rule]
                }));
            }
        }
    };
};
colorMixCompat.postcss = true;
