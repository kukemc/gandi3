/**
 * 评论、聊天共用的小件：头像颜色、时间、带 @ 的正文、@ 补全的输入框、跳到某处。
 */
import React, {useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {t} from '@/i18n';
import {currentProfile} from '../client/api';
import {getCollabState, onCollabState} from '../session';
import {revealAnchor} from './anchor';
import type {Anchor} from './model';
import type {MessageQuote} from './chat';
import {blockMissing} from './blockTarget';
import {decodeMentions, encodeMentions, shiftMentions} from './mentions';
import {rememberCollabUsers, useCollabUser} from '../identity';
import AvatarFace from '../ui/AvatarFace';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const COLOURS = ['#e5484d', '#3e63dd', '#30a46c', '#f76b15', '#8e4ec6', '#12a594', '#d6409f', '#ffb224', '#0090ff', '#978365'];
/** 和协作指针同一个算法：同一个人在哪都是同一个颜色 */
export const colourOf = (uid: string): string => {
    let h = 0;
    for (let i = 0; i < uid.length; i++) {
        h = (h * 31 + uid.charCodeAt(i)) >>> 0;
    }
    return COLOURS[h % COLOURS.length];
};

export const canComment = (perms: string[]): boolean => perms.includes('comment');
export const usePerms = (): string[] => useSyncExternalStore(onCollabState, () => getCollabState().perms);

export const me = (): {uid: string; name: string} | null => {
    const p = currentProfile();
    return p ? {uid: p.uid, name: p.name} : null;
};

export const Avatar: React.FC<{uid: string; name: string; small?: boolean}> = ({uid, name, small}) => {
    const user = useCollabUser(uid, name);
    return (
        <span className={`gc-avatar${small ? ' is-small' : ''}`} style={{background: colourOf(uid)}}>
            <AvatarFace avatar={user.avatar} name={user.name || name} />
        </span>
    );
};

/** 成员名单（@ 补全用） */
let membersCache: {room: string; list: {uid: string; name: string}[]} | null = null;
export const useMembers = (): {uid: string; name: string}[] => {
    const room = useSyncExternalStore(onCollabState, () => getCollabState().room);
    const [list, setList] = useState<{uid: string; name: string}[]>(() => (membersCache?.room === room ? membersCache.list : []));
    useEffect(() => {
        if (!room) {
            setList([]);
            return;
        }
        let dead = false;
        let loading = false;
        const refresh = (): void => {
            if (loading) return;
            loading = true;
            void import('../client/api').then(m => m.api.room(room)).then(info => {
                rememberCollabUsers(info.members);
                const l = info.members.map(x => ({uid: x.uid, name: x.name}));
                if (!dead) {
                    membersCache = {room, list: l};
                    setList(l);
                }
            }).catch(() => undefined).finally(() => { loading = false; });
        };
        // 快速输入框常驻，后来加入的成员不能永远缺席补全名单。
        const onFocus = (e: FocusEvent): void => {
            if ((e.target as Element)?.matches?.('.gc-input, .gc-quick-input')) refresh();
        };
        refresh();
        document.addEventListener('focusin', onFocus);
        return () => {
            dead = true;
            document.removeEventListener('focusin', onFocus);
        };
    }, [room]);
    return list;
};

/** 显示用：把 `@[名字](uid)` 换回 `@名字` */
export const plainText = (text: string): string => text.replace(/@\[([^\]]*)\]\([^)\s]+\)/g, '@$1');

/** 带 @ 的正文（纯文本拼出来，不用 innerHTML） */
export const MessageText: React.FC<{text: string; className?: string}> = ({text, className}) => {
    const parts: React.ReactNode[] = [];
    let last = 0;
    const uid = currentProfile()?.uid;
    for (const m of text.matchAll(/@\[([^\]]*)\]\(([^)\s]+)\)/g)) {
        if (m.index! > last) {
            parts.push(text.slice(last, m.index));
        }
        parts.push(<span key={m.index} className={`gc-mention${m[2] === uid ? ' is-me' : ''}`}>@{m[1]}</span>);
        last = m.index! + m[0].length;
    }
    if (last < text.length) {
        parts.push(text.slice(last));
    }
    return <span className={className ?? 'gc-text'}>{parts}</span>;
};

export const QuotePreview: React.FC<{quote: MessageQuote; onRemove?: () => void}> = ({quote, onRemove}) => (
    <div className={`gc-quote${onRemove ? ' is-compose' : ''}`}>
        <div className="gc-quote-content">
            <span className="gc-quote-author">{t('回复 {name}', {name: quote.name})}</span>
            <span className="gc-quote-text">{plainText(quote.text)}</span>
        </div>
        {onRemove ? <button type="button" className="gc-icon" title={t('取消引用')} aria-label={t('取消引用')} onClick={onRemove}>×</button> : null}
    </div>
);

export const timeOf = (at: number): string => {
    const d = Date.now() - at;
    if (d < 60_000) {
        return t('刚刚');
    }
    if (d < 3_600_000) {
        return t('{n} 分钟前', {n: Math.floor(d / 60_000)});
    }
    if (d < 86_400_000) {
        return t('{n} 小时前', {n: Math.floor(d / 3_600_000)});
    }
    return new Date(at).toLocaleDateString();
};

/* ---- @ 补全 ------------------------------------------------------------------ */

/**
 * 光标前面是不是正在打一个 @名字：@ 前面不要求空格（中文里 "请@小明看看" 很常见），只要 @ 后面到光标之间
 * 没有空白、不太长。邮箱那种 "a@b.com" 也会弹出列表，没有匹配的成员时列表是空的、不显示，不妨碍。
 */
export const mentionAt = (value: string, caret: number): {query: string; at: number} | null => {
    const before = value.slice(0, caret);
    const m = before.match(/@([^\s@]{0,20})$/);
    return m ? {query: m[1], at: caret - m[1].length - 1} : null;
};

/**
 * 输入框里显示 "@名字 "，存进消息的是 "@[名字](uid)"：名字可能重、可能改，uid 不会。发送时按"选过的名字 → uid"
 * 换回去。
 */
export const useMentionPicker = (members: {uid: string; name: string}[], initial = '') => {
    const [pick, setPick] = useState<{query: string; at: number; index: number} | null>(null);
    const picked = useRef(decodeMentions(initial));
    const uid = currentProfile()?.uid;
    const choices = useMemo(() => pick
        ? members.filter(m => m.uid !== uid && `${m.name} ${m.uid}`.toLowerCase().includes(pick.query.toLowerCase())).slice(0, 6)
        : [], [pick, members, uid]);
    return {
        pick, choices,
        prepend: (value: string, who: {uid: string; name: string}): string => {
            const prefix = `@${who.name} `;
            picked.current = {
                text: prefix + value,
                spans: [
                    {from: 0, to: prefix.length - 1, name: who.name, uid: who.uid},
                    ...picked.current.spans.map(s => ({...s, from: s.from + prefix.length, to: s.to + prefix.length}))
                ]
            };
            setPick(null);
            return prefix + value;
        },
        /** 把一段带 @[名字](uid) 的文字接在后面，提及身份一起带上 */
        append: (value: string, wire: string): string => {
            const add = decodeMentions(wire);
            const gap = value && add.text ? ' ' : '';
            const base = shiftMentions(picked.current.text, value, picked.current.spans);
            const offset = value.length + gap.length;
            const next = value + gap + add.text;
            picked.current = {text: next, spans: [...base, ...add.spans.map(x => ({...x, from: x.from + offset, to: x.to + offset}))]};
            setPick(null);
            return next;
        },
        update: (value: string, caret: number): void => {
            picked.current = {text: value, spans: shiftMentions(picked.current.text, value, picked.current.spans)};
            const m = mentionAt(value, caret);
            setPick(m ? {...m, index: 0} : null);
        },
        close: (): void => setPick(null),
        move: (d: number): void => {
            if (pick && choices.length) {
                setPick({...pick, index: (pick.index + d + choices.length) % choices.length});
            }
        },
        /** 选中一个：返回新的文字和光标位置 */
        choose: (value: string, caret: number, who: {uid: string; name: string}): {value: string; caret: number} => {
            const at = pick?.at ?? caret;
            const next = `${value.slice(0, at)}@${who.name} ${value.slice(caret)}`;
            const spans = shiftMentions(value, next, picked.current.spans);
            spans.push({from: at, to: at + who.name.length + 1, name: who.name, uid: who.uid});
            picked.current = {text: next, spans};
            setPick(null);
            return {value: next, caret: at + who.name.length + 2};
        },
        /** 发送前：把选过的 @名字 换成 @[名字](uid) */
        encode: (value: string): string => {
            const spans = shiftMentions(picked.current.text, value, picked.current.spans);
            return encodeMentions(value, spans);
        },
        reset: (): void => {
            picked.current = {text: '', spans: []};
            setPick(null);
        }
    };
};

export const MentionList: React.FC<{
    choices: {uid: string; name: string}[];
    index: number;
    onChoose: (who: {uid: string; name: string}) => void;
    placement?: 'above' | 'below';
    active?: boolean;
}> = ({choices, index, onChoose, placement = 'above', active}) => (choices.length || active ? (
    <div className={`gc-mention-list is-${placement}`} role="listbox">
        <div className="gc-mention-head">{t('提到成员')} · {t('输入名字搜索成员')}</div>
        {!choices.length ? <div className="gc-mention-empty">{t('没有匹配的成员')}</div> : null}
        {choices.map((c, i) => (
            <button
                type="button"
                key={c.uid}
                role="option"
                aria-selected={i === index}
                className={`gc-mention-item${i === index ? ' is-on' : ''}`}
                onMouseDown={e => {
                    e.preventDefault();
                    onChoose(c);
                }}
            >
                <Avatar uid={c.uid} name={c.name} small />
                {c.name}
            </button>
        ))}
    </div>
) : null);

/* ---- 输入框：一行起、随内容长高，@ 补全、Enter 发送 --------------------------------- */

export const Composer: React.FC<{
    placeholder: string;
    initial?: string;
    autoFocus?: boolean;
    onSubmit: (text: string, quote?: MessageQuote | null) => void;
    onCancel?: () => void;
    submitLabel: string;
    compact?: boolean;
    replyTo?: {uid: string; name: string; request: number; quote?: MessageQuote} | null;
    /** 外面要求聚焦（rev 变了就聚焦）；带 text 时接在已有文字后面 */
    focusRequest?: {rev: number; text?: string};
}> = ({placeholder, initial = '', autoFocus, onSubmit, onCancel, submitLabel, compact, replyTo, focusRequest}) => {
    const members = useMembers();
    const [text, setText] = useState(() => plainText(initial));
    const box = useRef<HTMLTextAreaElement>(null);
    const m = useMentionPicker(members, initial);
    const appliedReply = useRef<number | null>(null);
    const [quote, setQuote] = useState<MessageQuote | null>(null);
    useEffect(() => {
        if (!replyTo || appliedReply.current === replyTo.request) return;
        appliedReply.current = replyTo.request;
        setQuote(replyTo.quote ?? null);
        setText(m.prepend(text, replyTo));
        const frame = requestAnimationFrame(() => {
            const el = box.current;
            el?.focus();
            el?.setSelectionRange(el.value.length, el.value.length);
        });
        return () => cancelAnimationFrame(frame);
    }, [replyTo]);
    // 挂上来就聚焦、光标放末尾（编辑时接着原文写）。同一拍做完，不等下一帧：那一帧里打的字会落到别的输入框。
    useLayoutEffect(() => {
        const el = box.current;
        if (autoFocus && el) {
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
        }
    }, [autoFocus]);
    /*
     * 要放的光标位置：选中 @ 成员、接过草稿之后，在这次渲染落到 DOM 的同一拍里放好。
     * 不能等下一帧 —— 手快的人（和探针）在那一帧里已经打了字，光标再被挪回去，字就插到了中间。
     */
    const caret = useRef<number | null>(null);
    // 挂上来时带着的请求也要处理（聊天展开的同时请求聚焦），所以从 null 起
    const appliedFocus = useRef<number | null>(null);
    const focusRev = focusRequest?.rev;
    useEffect(() => {
        if (!focusRequest || focusRequest.rev === appliedFocus.current) return;
        appliedFocus.current = focusRequest.rev;
        const next = focusRequest.text ? m.append(text, focusRequest.text) : text;
        if (next !== text) {
            // 文字变了：等这次渲染落地再放光标（见 caret）
            caret.current = next.length;
            setText(next);
        }
        box.current?.focus();
        box.current?.setSelectionRange(next.length, next.length);
    }, [focusRev]);
    // 一行起，随内容长高（CSS 的 max-height 封顶）；顺带放好要放的光标
    useLayoutEffect(() => {
        const el = box.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${el.scrollHeight}px`;
        if (caret.current !== null && caret.current <= el.value.length) {
            el.focus();
            el.setSelectionRange(caret.current, caret.current);
            caret.current = null;
        }
    }, [text]);
    const send = (): void => {
        const body = text.trim();
        if (!body) {
            return;
        }
        onSubmit(m.encode(text).trim(), quote);
        setQuote(null);
        setText('');
        m.reset();
    };
    const choose = (who: {uid: string; name: string}): void => {
        const el = box.current!;
        const r = m.choose(text, el.selectionStart, who);
        caret.current = r.caret;
        setText(r.value);
    };
    return (
        <div className={`gc-composer${compact ? ' is-compact' : ''}`}>
            {quote ? <QuotePreview quote={quote} onRemove={() => setQuote(null)} /> : null}
            <div className="gc-composer-box">
                <textarea
                    ref={box}
                    className="gc-input"
                    rows={1}
                    value={text}
                    placeholder={placeholder}
                    onChange={e => {
                        setText(e.target.value);
                        m.update(e.target.value, e.target.selectionStart);
                    }}
                    onKeyDown={e => {
                        e.stopPropagation();
                        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
                            return;
                        }
                        if (m.pick && m.choices.length) {
                            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                                e.preventDefault();
                                m.move(e.key === 'ArrowDown' ? 1 : -1);
                                return;
                            }
                            if (e.key === 'Enter' || e.key === 'Tab') {
                                e.preventDefault();
                                choose(m.choices[m.pick.index]);
                                return;
                            }
                        }
                        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            send();
                        } else if (e.key === 'Escape') {
                            e.preventDefault();
                            if (m.pick) {
                                m.close();
                            } else {
                                onCancel?.();
                            }
                        }
                    }}
                />
                <button type="button" className="gc-send" disabled={!text.trim()} onClick={send} title={submitLabel} aria-label={submitLabel}>
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M5 12h14M13 6l6 6-6 6" />
                    </svg>
                </button>
            </div>
            <MentionList choices={m.choices} index={m.pick?.index ?? 0} onChoose={choose} active={!!m.pick} />
        </div>
    );
};

/* ---- 跳到某处 ------------------------------------------------------------------ */

/** 跳到一个位置：切到它的角色 / 画面，把那一点挪到视口中间。返回是否找到了画面。 */
export const goToAnchor = async (a: Anchor): Promise<boolean> => {
    if (blockMissing(a)) return false;
    if (a.location) {
        const {goTo} = await import('../follow');
        await goTo(a.location, {openPanels: true});
        if (!a.key) {
            return true;
        }
    }
    const colon = a.key.indexOf(':');
    const kind = a.key.slice(0, colon);
    const rest = a.key.slice(colon + 1);
    if (a.target && !a.location) {
        const {goTo} = await import('../follow');
        const page = kind === 'blocks' && rest.startsWith(`${a.target}/`)
            ? rest.slice(a.target.length + 1) : undefined;
        await goTo({target: a.target, page, focus: a.key} as Any, {openPanels: true});
    }
    if (a.block) {
        const {dockForTest} = await import('../follow');
        const {jumpToBlock} = await import('@/search/jump');
        const target = a.target ?? a.location?.target;
        const dock = dockForTest();
        if (target && dock && await jumpToBlock(target, a.block, a.location?.page ?? undefined, dock)) {
            return true;
        }
    }
    for (let i = 0; i < 30; i++) {
        if (revealAnchor(a)) {
            return true;
        }
        await new Promise(r => setTimeout(r, 100));
    }
    return false;
};
