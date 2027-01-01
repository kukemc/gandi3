import React, {Fragment, useState} from 'react';
import {engine} from '@/vm/engine';
import {t, tm} from '@/i18n';
import {docsLink} from '@/i18n/docs';
import contributors from './contributors.json';

declare const __BUILD_DATE__: string;

/**
 * 设置里的「关于」页。
 *
 * 顶上是一块深色横幅：logo 是按深色底和辉光设计的，放在自己的底上，深浅主题、
 * 自定义主题下都是同一个样子，所以横幅里的颜色全部定死、不读主题变量。
 * 下面的链接和运行环境照常跟主题走。
 */

const LINKS = [
    {name: tm('使用文档'), href: 'https://gandi.kuke.ink/docs/'},
    {name: tm('更新日志'), href: 'https://gandi.kuke.ink/docs/changelog.html'},
    {name: tm('反馈中心'), href: 'https://gandi.kuke.ink/feedback/'},
    {name: tm('官网'), href: 'https://gandi.kuke.ink/'},
    {name: 'GitHub', href: 'https://github.com/kukemc/gandi3'},
    {name: 'Gandi CLI', href: 'https://cli.kuke.ink/'}
];

// 主页和扩展库里两人的署名用的是同一份（extensions/catalogue.ts）
const MAKERS = [
    {name: 'kukemc', href: 'https://github.com/kukemc'},
    {name: 'witcat', href: 'https://github.com/little-starts'}
];

/** 交流群：点链接直接加群；群号给手动搜的人。 */
const QQ_GROUP = {number: '760188536', href: 'https://qm.qq.com/q/sEYHlufIJy'};

/**
 * GitHub 上的贡献者（只有真人），按提交数排。数据是 scripts/update-contributors.mjs 从 GitHub 拉下来存的，
 * 不在打开设置时现拉：离线、桌面版、被墙时也看得到名单。头像读 GitHub 的图，读不到就显示首字母。
 */
const CONTRIBUTORS: Array<{login: string; contributions: number}> = contributors.people;

const Avatar: React.FC<{login: string}> = ({login}) => {
    const [failed, setFailed] = useState(false);
    return failed ? (
        <span className="about-avatar is-letter" aria-hidden="true">{login.slice(0, 1).toUpperCase()}</span>
    ) : (
        <img className="about-avatar" src={`https://github.com/${login}.png?size=96`} alt="" loading="lazy"
            referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    );
};

/** Gandi 3.0 引擎里我们自己做的那几套系统。 */
const SYSTEMS = [tm('物理引擎'), tm('粒子引擎'), tm('光照引擎'), tm('瓦片地图'), tm('场景')];

/** 图形接口 + 显卡名。读不到显卡名（扩展被禁、上下文丢了）就只剩版本。 */
const renderInfo = (): string => {
    const graphics = engine.vm.runtime.renderer?.graphics as {api: string; gpu: string} | null | undefined;
    if (!graphics) {
        return '';
    }
    const card = /ANGLE \([^,]+, ([^,(]+)/.exec(graphics.gpu)?.[1].trim() ?? graphics.gpu;
    return card ? `${graphics.api} · ${card}` : graphics.api;
};

interface UAData {
    brands?: {brand: string; version: string}[];
    platform?: string;
}

const browserInfo = (): string => {
    const data = (navigator as Navigator & {userAgentData?: UAData}).userAgentData;
    const brand = data?.brands?.find(b => !/not/i.test(b.brand) && b.brand !== 'Chromium') ??
        data?.brands?.find(b => b.brand === 'Chromium');
    if (brand) {
        const name = brand.brand.replace('Google ', '').replace('Microsoft ', '');
        return [`${name} ${brand.version}`, data?.platform].filter(Boolean).join(' · ');
    }
    // Firefox、Safari 没有 userAgentData
    const found = /(Firefox|Version)\/(\d+)/.exec(navigator.userAgent);
    if (!found) {
        return navigator.userAgent;
    }
    return `${found[1] === 'Version' ? 'Safari' : found[1]} ${found[2]}`;
};

const Row: React.FC<{label: string; hint?: string; value: React.ReactNode}> = ({label, hint, value}) => (
    <div className="settings-row">
        <div className="settings-label">
            {label}
            {hint ? <span className="settings-hint">{hint}</span> : null}
        </div>
        <div className="settings-control">
            <span className="settings-text">{value}</span>
        </div>
    </div>
);

const AboutPane: React.FC = () => {
    const [copied, setCopied] = useState(false);
    const stage = `${engine.stageWidth} × ${engine.stageHeight}`;
    const extensions = engine.vm.extensionManager?._loadedExtensions?.size ?? 0;
    const render = renderInfo();
    const browser = browserInfo();

    const copy = (): void => {
        const lines = [
            `Gandi 3.0${__BUILD_DATE__ ? ` (${__BUILD_DATE__})` : ''}`,
            `${t('舞台')}: ${stage}`,
            `${t('已加载的扩展')}: ${extensions}`,
            render ? `${t('渲染')}: ${render}` : '',
            `${t('浏览器')}: ${browser}`
        ].filter(Boolean);
        void navigator.clipboard.writeText(lines.join('\n')).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
        }).catch(() => {
            // 浏览器不给写剪贴板（页面没焦点、权限被拒）时按钮保持原样
        });
    };

    return (
        <>
            <div className="about-banner">
                <svg className="about-mark" viewBox="0 0 128 128" fill="none" aria-hidden="true">
                    <defs>
                        <filter
                            id="gandi-about-glow"
                            filterUnits="userSpaceOnUse"
                            x="-32"
                            y="-32"
                            width="192"
                            height="192"
                            colorInterpolationFilters="sRGB"
                        >
                            <feGaussianBlur in="SourceGraphic" stdDeviation="6.5" result="w" />
                            <feComponentTransfer in="w" result="w2">
                                <feFuncA type="linear" slope="0.8" />
                            </feComponentTransfer>
                            <feGaussianBlur in="SourceGraphic" stdDeviation="1.8" result="t" />
                            <feComponentTransfer in="t" result="t2">
                                <feFuncA type="linear" slope="0.85" />
                            </feComponentTransfer>
                            <feMerge>
                                <feMergeNode in="w2" />
                                <feMergeNode in="t2" />
                                <feMergeNode in="SourceGraphic" />
                            </feMerge>
                        </filter>
                    </defs>
                    <g filter="url(#gandi-about-glow)">
                        <path d="M35.9 95.21A42 42 0 1 1 92.1 95.21" stroke="#FFE600" strokeWidth="10" strokeLinecap="round" />
                        <circle cx="64" cy="64" r="15.5" stroke="#12E8E0" strokeWidth="10" />
                    </g>
                </svg>
                <svg className="about-word" viewBox="0 29 326 70" fill="none" role="img" aria-label="Gandi 3.0">
                    <path d="M4.20 70.56C4.20 85.97 11.24 93.67 25.30 93.67C39.26 93.67 46.23 86.25 46.23 71.40L46.23 61.48L25.22 61.48L25.22 70.56L35.47 70.56L35.47 73.33C35.47 76.86 34.70 79.49 33.16 81.23C31.62 82.97 29.17 83.84 25.81 83.84C22.22 83.84 19.57 82.79 17.86 80.69C16.15 78.58 15.30 75.15 15.30 70.39L15.30 57.86C15.30 52.88 16.10 49.29 17.69 47.10C19.29 44.92 21.86 43.83 25.39 43.83C28.52 43.83 30.95 44.69 32.66 46.43C34.37 48.17 35.22 50.35 35.22 52.99L35.22 53.58L46.23 53.58L46.23 52.99C46.23 47.10 44.35 42.50 40.60 39.16C36.85 35.83 31.80 34.16 25.47 34.16C11.29 34.16 4.20 41.86 4.20 57.28ZM82.29 52.69C79.32 50.09 75.06 48.79 69.52 48.79C64.58 48.79 60.66 49.98 57.75 52.36C54.83 54.74 53.38 57.98 53.38 62.07L53.38 62.40L63.04 62.40L63.04 62.15C63.04 60.53 63.62 59.22 64.77 58.24C65.92 57.26 67.47 56.77 69.43 56.77C74.08 56.77 76.41 59.10 76.41 63.75L76.41 67.19L67.16 67.19C62.46 67.19 58.78 68.33 56.15 70.60C53.52 72.87 52.20 75.96 52.20 79.89C52.20 84.15 53.43 87.48 55.90 89.89C58.36 92.30 61.84 93.50 66.32 93.50C68.68 93.50 70.62 93.17 72.16 92.50C73.70 91.82 75.20 90.73 76.66 89.22L76.66 93L86.75 93L86.75 64.25C86.75 59.15 85.26 55.30 82.29 52.69ZM74.60 83.21C73.40 84.47 71.42 85.10 68.68 85.10C64.42 85.10 62.29 83.28 62.29 79.63C62.29 76.10 64.47 74.34 68.84 74.34L76.41 74.34L76.41 77.45C76.41 80.03 75.81 81.95 74.60 83.21ZM95.83 49.29L95.83 93L106.25 93L106.25 65.77C106.25 63.30 106.91 61.39 108.22 60.05C109.54 58.70 111.21 58.03 113.23 58.03C115.30 58.03 116.95 58.70 118.19 60.05C119.42 61.39 120.03 63.30 120.03 65.77L120.03 93L130.46 93L130.46 64.50C130.46 59.63 129.23 55.79 126.76 52.99C124.29 50.19 120.82 48.79 116.34 48.79C114.37 48.79 112.48 49.16 110.66 49.92C108.84 50.68 107.29 51.78 106.00 53.24L106.00 49.29ZM142.86 89.01C145.57 92.01 149.03 93.50 153.24 93.50C157.66 93.50 161.08 91.99 163.49 88.97L163.49 93L173.66 93L173.66 35.00L163.32 35.00L163.32 53.74C160.91 50.44 157.52 48.79 153.15 48.79C148.89 48.79 145.43 50.27 142.77 53.24C140.11 56.21 138.78 60.72 138.78 66.77L138.78 75.43C138.78 81.48 140.14 86.01 142.86 89.01ZM161.39 81.90C160.10 83.47 158.28 84.26 155.93 84.26C151.44 84.26 149.20 81.20 149.20 75.10L149.20 67.19C149.20 61.09 151.53 58.03 156.18 58.03C158.42 58.03 160.17 58.82 161.43 60.39C162.69 61.95 163.32 64.22 163.32 67.19L163.32 75.10C163.32 78.07 162.68 80.34 161.39 81.90ZM183.16 49.29L183.16 93L193.50 93L193.50 49.29ZM182.99 35.00L182.99 43.32L193.59 43.32L193.59 35.00Z" fill="#fff" />
                    <path d="M225.99 90.02C228.99 92.62 233.20 93.92 238.64 93.92C241.95 93.92 244.92 93.24 247.55 91.87C250.18 90.49 252.23 88.54 253.69 86.02C255.14 83.50 255.87 80.53 255.87 77.11L255.87 75.52C255.87 72.27 255.21 69.49 253.90 67.19C252.58 64.90 250.66 63.22 248.14 62.15C250.32 60.97 252.01 59.39 253.18 57.40C254.36 55.41 254.95 53.16 254.95 50.63L254.95 49.37C254.95 44.72 253.49 41.01 250.58 38.24C247.66 35.46 243.66 34.08 238.56 34.08C233.34 34.08 229.27 35.43 226.33 38.15C223.38 40.87 221.91 44.67 221.91 49.54L221.91 50.97L232.00 50.97L232.00 49.54C232.00 47.64 232.53 46.14 233.60 45.04C234.66 43.95 236.17 43.41 238.14 43.41C240.04 43.41 241.54 44.01 242.63 45.21C243.73 46.42 244.27 48.09 244.27 50.21L244.27 51.48C244.27 53.66 243.68 55.37 242.51 56.60C241.33 57.84 239.68 58.45 237.55 58.45L234.69 58.45L234.69 67.78L237.63 67.78C240.10 67.78 241.97 68.46 243.26 69.80C244.55 71.14 245.20 73.08 245.20 75.60L245.20 77.11C245.20 79.41 244.59 81.23 243.39 82.58C242.19 83.92 240.55 84.59 238.47 84.59C236.29 84.59 234.62 84.08 233.47 83.04C232.32 82.00 231.75 80.48 231.75 78.46L231.75 77.20L221.49 77.20L221.49 78.96C221.49 83.73 222.99 87.41 225.99 90.02ZM263.27 81.06L263.27 93L274.95 93L274.95 81.06ZM286.60 88.92C289.43 92.26 293.78 93.92 299.67 93.92C305.55 93.92 309.91 92.24 312.74 88.88C315.57 85.52 316.98 80.53 316.98 73.92L316.98 53.41C316.98 47.02 315.57 42.20 312.74 38.95C309.91 35.70 305.55 34.08 299.67 34.08C294.01 34.08 289.71 35.71 286.76 38.99C283.82 42.27 282.35 47.08 282.35 53.41L282.35 73.92C282.35 80.59 283.77 85.59 286.60 88.92ZM304.67 81.78C303.80 83.49 302.13 84.34 299.67 84.34C297.26 84.34 295.62 83.49 294.75 81.78C293.88 80.07 293.45 77.14 293.45 72.99L293.45 55.01C293.45 50.86 293.87 47.94 294.71 46.26C295.55 44.58 297.20 43.74 299.67 43.74C302.13 43.74 303.80 44.58 304.67 46.26C305.54 47.94 305.97 50.86 305.97 55.01L305.97 72.99C305.97 77.14 305.54 80.07 304.67 81.78Z" fill="#12E8E0" />
                </svg>
                <div className="about-what">{t('一个像游戏引擎一样的 Scratch 编辑器')}</div>
                {__BUILD_DATE__ ? (
                    <div className="about-build">{t('构建于 {date}', {date: __BUILD_DATE__})}</div>
                ) : null}
            </div>

            <div className="about-links">
                {LINKS.map(link => (
                    <a key={link.href} className="about-link" href={docsLink(link.href)} target="_blank" rel="noopener noreferrer">
                        {t(link.name)}
                        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
                            <path d="M3.5 8.5l5-5M4.5 3.5h4v4" />
                        </svg>
                    </a>
                ))}
            </div>

            <div className="settings-group">{t('创作者')}</div>
            <div className="about-makers">
                <div className="about-names">
                    {MAKERS.map((maker, i) => (
                        <Fragment key={maker.name}>
                            {i > 0 && <span className="about-amp">&amp;</span>}
                            <a className="about-maker" href={maker.href} target="_blank" rel="noopener noreferrer"
                                title={t('{name} 的 GitHub 主页', {name: maker.name})}>
                                {maker.name}
                            </a>
                        </Fragment>
                    ))}
                </div>
                <p className="about-statement">
                    {t('Gandi 3.0 最初由 kukemc 和 witcat 独立开发，开源后由社区共同完善。感谢每一位贡献者！编辑器与运行时几乎重写了整个 Scratch，性能大幅提升，并自主研发了完整的 Gandi 3.0 引擎系统，使 Scratch 成为真正的游戏引擎。')}
                </p>
                <div className="about-systems">
                    {SYSTEMS.map(name => <span key={name} className="about-system">{t(name)}</span>)}
                </div>
            </div>

            <div className="settings-group">{t('贡献者')}</div>
            <div className="about-contributors">
                {CONTRIBUTORS.map(person => (
                    <a key={person.login} className="about-contributor" href={`https://github.com/${person.login}`}
                        target="_blank" rel="noopener noreferrer"
                        title={t('{name} · {n} 次提交', {name: person.login, n: person.contributions})}>
                        <Avatar login={person.login} />
                        <span className="about-contributor-name">{person.login}</span>
                    </a>
                ))}
                <a className="about-contributor is-all" href="https://github.com/kukemc/gandi3/graphs/contributors"
                    target="_blank" rel="noopener noreferrer">{t('在 GitHub 上查看')}</a>
            </div>

            <div className="settings-group">{t('联系我们')}</div>
            <div className="settings-row">
                <div className="settings-label">
                    {t('QQ 交流群')}
                </div>
                <div className="settings-control">
                    <span className="settings-text about-qq">{QQ_GROUP.number}</span>
                    <a className="settings-button about-join" href={QQ_GROUP.href} target="_blank" rel="noopener noreferrer">
                        {t('加入群聊')}
                    </a>
                </div>
            </div>
            <div className="settings-row">
                <div className="settings-label">
                    {t('反馈问题')}
                    <span className="settings-hint">{t('遇到问题或有建议，在反馈中心提交，我们会逐条回复')}</span>
                </div>
                <div className="settings-control">
                    <a className="settings-button about-join" href="https://gandi.kuke.ink/feedback/" target="_blank" rel="noopener noreferrer">
                        {t('反馈中心')}
                    </a>
                </div>
            </div>

            <div className="about-group-head">
                <div className="settings-group">{t('运行环境')}</div>
                <button type="button" className="about-copy" onClick={copy}>
                    {copied ? t('已复制') : t('复制', {_: '剪贴板'})}
                </button>
            </div>
            <Row label={t('舞台')} hint={t('当前的绘制尺寸')} value={stage} />
            <Row label={t('已加载的扩展')} value={extensions} />
            {render ? <Row label={t('渲染')} value={render} /> : null}
            <Row label={t('浏览器')} value={browser} />

            <div className="about-credit">
                {t('渲染引擎自研，运行时与积木基于 scratch-vm、scratch-blocks 与 Blockly。字标字体 D-DIN，图标 Lucide。')}
            </div>
        </>
    );
};

export default AboutPane;
