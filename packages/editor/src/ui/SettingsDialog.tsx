import React, {useState} from 'react';
import {useSettingsSearch} from './settingsSearch';
import {openTour} from '@/tour/open';
import {announcements, openAnnouncements} from '@/announcements/store';
import {selectTheme, useThemes} from '@/themes/store';
import {requestThemeStudio} from '@/themes/openPanel';
import {editCurrentTheme} from '@/themes/editCurrent';
import {resolveFileIcons, type FileIconPreset} from '@/themes/model';
import {getPaletteLayout, setPaletteLayout} from '@/blocks/paletteLayout';
import {clampTruncateWidth} from '@/blocks/blockTruncate';
import {
    BLOCK_TRUNCATE_WIDTH_MAX, BLOCK_TRUNCATE_WIDTH_MIN,
    FILE_FONT_MAX, FILE_FONT_MIN, getSettings, MINIMAP_SIZE_MAX, MINIMAP_SIZE_MIN,
    normalizeFileFontSize, normalizeFileTabSize, normalizeSpritesIndentScale, setSetting, stageSizeFor, STAGE_MAX, STAGE_MIN,
    useSettings, type Settings
} from '@/settings';
import {UI_SCALE_CHOICES} from './uiScale';
import PluginSettings, {PluginOptions, PluginPage, usePluginPages} from '@/plugins/PluginSettings';
import KeymapSettings from './KeymapSettings';
import DebugSettings from '@/debug/DebugSettings';
import ProjectSettings from './ProjectSettings';
import PreinstallExtensions from './PreinstallExtensions';
import AboutPane from './AboutPane';
import {DesktopUpdateSettings} from './DesktopUpdateDialog';
import AIPane from '@/agent/AIPane';
import {available, nameOf, t, t as i18nT, tm} from '@/i18n';
import {Row, Select, Toggle} from './SettingsControls';
import './settings.css';
import {useDismissBlocklyChaff} from './blocklyChaff';
import {exportSettingsFile, importSettingsFile} from './settingsFile';
import {noticeSoundEnabled, setNoticeSoundEnabled, unlockNoticeSound} from '@/collab/comments/noticeSound';
import {clientBridge} from '@/client/mode';
import {engine} from '@/vm/engine';
import {toast} from './toast';

/**
 * The settings, laid out as 2.0 lays them out.
 *
 * One page, not a filing cabinet: 2.0 puts everything the editor itself can be
 * told under 通用, in three stretches -- the work, the editor, and the things
 * worth a warning -- separated by rules rather than by tabs.  The menu column
 * is there for what plugins add later; until then it has the one page and the
 * one line about the editor.
 *
 * Everything takes effect at once and there is no OK button: these are
 * preferences rather than a form, and seeing the editor change as it is chosen
 * is the point.
 */

type Section = 'general' | 'client' | 'project' | 'keymap' | 'debug' | 'plugins' | 'cli' | 'about' | PluginPage['id'];

/**
 * 导航图标。
 *
 * 画出来而不是拿字符凑。`❖` 和 `ⓘ` 在不同系统上落在不同的字体里，大小、粗
 * 细、基线都不一样，摆在一起像两个走错门的符号。
 */
const icon = (path: React.ReactNode): React.ReactNode => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        {path}
    </svg>
);

const SECTIONS: {id: Exclude<Section, PluginPage['id']>; label: string; icon: React.ReactNode}[] = [
    {
        id: 'general',
        label: tm('通用'),
        icon: icon(<>
            <circle cx="8" cy="8" r="2.1" stroke="currentColor" strokeWidth="1.3" />
            <path
                d="M8 1.6v1.7M8 12.7v1.7M14.4 8h-1.7M3.3 8H1.6M12.5 3.5l-1.2 1.2M4.7 11.3l-1.2 1.2M12.5 12.5l-1.2-1.2M4.7 4.7L3.5 3.5"
                stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"
            />
        </>)
    },
    {
        id: 'project',
        label: tm('作品'),
        icon: icon(<>
            <rect x="2.2" y="3.4" width="11.6" height="9.2" rx="1.6" stroke="currentColor" strokeWidth="1.3" />
            <path d="M5.6 6.6h4.8M5.6 9.4h3.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </>)
    },
    {
        id: 'keymap',
        label: tm('快捷键'),
        // 一块键帽
        icon: icon(<>
            <rect
                x="1.7" y="3.4" width="12.6" height="9.2" rx="1.6"
                stroke="currentColor" strokeWidth="1.3"
            />
            <path
                d="M4.6 6.4h.01M8 6.4h.01M11.4 6.4h.01M4.6 9.6h6.8"
                stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"
            />
        </>)
    },
    {
        id: 'debug',
        label: tm('调试'),
        // 一个读数窗：F3 调试信息
        icon: icon(<>
            <rect x="1.7" y="2.9" width="12.6" height="10.2" rx="1.6" stroke="currentColor" strokeWidth="1.3" />
            <path d="M4.4 10.2l2.2-2.6 1.9 1.6 3-3.6" stroke="currentColor" strokeWidth="1.3"
                strokeLinecap="round" strokeLinejoin="round" />
        </>)
    },
    {
        id: 'plugins',
        label: tm('插件'),
        icon: icon(<>
            <path
                d="M6.2 2.2v2.1M9.8 2.2v2.1M4 4.3h8v4.2a4 4 0 0 1-4 4 4 4 0 0 1-4-4V4.3ZM8 12.5v1.3"
                stroke="currentColor" strokeWidth="1.3"
                strokeLinecap="round" strokeLinejoin="round"
            />
        </>)
    },
    {
        id: 'cli',
        label: 'CLI',
        // 终端的提示符
        icon: icon(<>
            <rect x="1.7" y="2.9" width="12.6" height="10.2" rx="1.6" stroke="currentColor" strokeWidth="1.3" />
            <path d="M4.6 6.4l2 1.6-2 1.6M8.4 10h3" stroke="currentColor" strokeWidth="1.3"
                strokeLinecap="round" strokeLinejoin="round" />
        </>)
    },
    {
        id: 'client',
        label: tm('客户端设置'),
        icon: icon(<>
            <rect x="1.8" y="2.4" width="12.4" height="8.8" rx="1.5" stroke="currentColor" strokeWidth="1.3" />
            <path d="M5.5 13.6h5M8 11.2v2.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </>)
    },
    {
        id: 'about',
        label: tm('关于'),
        icon: icon(<>
            <circle cx="8" cy="8" r="6.3" stroke="currentColor" strokeWidth="1.3" />
            <path
                d="M8 7.2v4"
                stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"
            />
            <circle cx="8" cy="4.9" r="0.85" fill="currentColor" />
        </>)
    }
];




/**
 * 两种舞台形状，各画各的比例。
 *
 * 比例是个形状，画出来比写出来快 —— 一个宽扁的方框和一个接近正方的方框，不
 * 用读数字就知道差别。上一版把数字放进两个一样大的方块里，既没说出形状，两
 * 张卡还各占半屏；形状小小的一枚就够了，数字留在下面当注解。
 */
const RatioCards: React.FC<{
    value: '4:3' | '16:9';
    onChange: (value: '4:3' | '16:9') => void;
}> = ({value, onChange}) => (
    <div className="settings-cards">
        {(['16:9', '4:3'] as const).map(ratio => (
            <button
                type="button"
                key={ratio}
                aria-pressed={value === ratio}
                className={`settings-card is-${ratio.replace(':', '-')}${
                    value === ratio ? ' is-on' : ''}`}
                onClick={() => onChange(ratio)}
            >
                <span className="settings-card-shape" />
                <span className="settings-card-name">{ratio}</span>
            </button>
        ))}
    </div>
);

/** 尺寸怎么定：四种模式，各一句话说清它跟着什么变。 */
const SIZING: Array<{
    value: Settings['stageSizing']; label: string; hint: string;
}> = [
    {value: 'fixed', label: tm('固定'), hint: tm('使用下方的尺寸，不随面板大小变化')},
    {
        value: 'viewport',
        label: tm('跟随面板'),
        hint: tm('舞台随面板形状变化，可见范围随之改变')
    },
    {
        value: 'growWidth',
        label: tm('横向扩展'),
        hint: tm('高度固定，宽度随面板扩展；宽屏时左右可见范围更大')
    },
    {
        value: 'growHeight',
        label: tm('纵向扩展'),
        hint: tm('宽度固定，高度随面板扩展；竖屏时上下可见范围更大')
    }
];

/**
 * 舞台尺寸：模式 + 两个数。
 *
 * 上面那两张比例卡是快捷方式（点一下把尺寸设成 480×360 或 640×360），这里是完整
 * 的：想要 1024×768 或者别的什么，直接填。
 */
const StageSize: React.FC<{settings: Settings}> = ({settings}) => {
    const dynamic = settings.stageSizing !== 'fixed';
    return (
        <>
            <Row
                label={i18nT('尺寸模式')}
                /* 名字和说明在顶层的 SIZING 表里（tm 标记过），在这里翻。 */
                hint={(() => {
                    const hint = SIZING.find(s => s.value === settings.stageSizing)?.hint;
                    return hint ? i18nT(hint) : undefined;
                })()}
            >
                <Select
                    value={settings.stageSizing}
                    options={SIZING.map(s => ({value: s.value, label: i18nT(s.label)}))}
                    onChange={value => setSetting('stageSizing', value)}
                />
            </Row>
            <Row
                label={dynamic ? i18nT('基准尺寸') : i18nT('尺寸')}
                hint={dynamic
                    ? i18nT('动态模式以此为基准：锁定的一边使用该数值')
                    : undefined}
            >
                <div className="stage-size">
                    <input
                        className="settings-input is-num"
                        type="number"
                        min={STAGE_MIN}
                        max={STAGE_MAX}
                        key={settings.stageWidth}
                        defaultValue={settings.stageWidth}
                        // 边打字边改会把「10」这种打到一半的数当真：离开时夹进范围再存，框里显示的就是真正用的数。
                        onBlur={event => {
                            const value = event.currentTarget.valueAsNumber;
                            if (Number.isFinite(value)) {
                                setSetting('stageWidth', Math.round(Math.max(STAGE_MIN, Math.min(STAGE_MAX, value))));
                            }
                            event.currentTarget.value = String(getSettings().stageWidth);
                        }}
                        onKeyDown={event => {
                            if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                    />
                    <span className="stage-size-x">×</span>
                    <input
                        className="settings-input is-num"
                        type="number"
                        min={STAGE_MIN}
                        max={STAGE_MAX}
                        key={settings.stageHeight}
                        defaultValue={settings.stageHeight}
                        onBlur={event => {
                            const value = event.currentTarget.valueAsNumber;
                            if (Number.isFinite(value)) {
                                setSetting('stageHeight', Math.round(Math.max(STAGE_MIN, Math.min(STAGE_MAX, value))));
                            }
                            event.currentTarget.value = String(getSettings().stageHeight);
                        }}
                        onKeyDown={event => {
                            if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                    />
                </div>
            </Row>
        </>
    );
};

const SettingsDialog: React.FC<{onClose: () => void; initialSection?: Section}> = ({onClose, initialSection}) => {
    const themesNow = useThemes();
    const settings = useSettings();
    const currentThemeDoc = useThemes().current;
    const [section, setSection] = useState<Section>(initialSection ?? 'general');
    const pluginPages = usePluginPages();
    const isDesktopClient = Boolean(clientBridge());
    const resetMicrophone = clientBridge()?.resetMicrophonePermission;
    const [requestingMic, setRequestingMic] = useState(false);
    const requestMicrophone = async (): Promise<void> => {
        if (!resetMicrophone || requestingMic) return;
        setRequestingMic(true);
        try {
            await resetMicrophone();
            const stream = await navigator.mediaDevices.getUserMedia({audio: true});
            for (const track of stream.getTracks()) track.stop();
            // scratch-audio keeps the connection guard set after a denied request.
            const loudness = engine.vm.runtime.audioEngine?.loudness;
            if (loudness && !loudness.mic) loudness.connectingToMic = false;
            toast.success(t('麦克风已可用'));
        } catch {
            toast.error(t('无法使用麦克风，请检查设备和 Windows 麦克风隐私设置。'));
        } finally {
            setRequestingMic(false);
        }
    };
    const visibleSections = isDesktopClient
        ? SECTIONS
        : SECTIONS.filter(item => item.id !== 'client');
    // 正看着的那个插件被关掉了：回到「插件」
    const current: Section = section.startsWith('plugin:') && !pluginPages.some(page => page.id === section) ?
        'plugins' : (section === 'client' && !isDesktopClient ? 'general' : section);
    // 全局搜索：有字时右边把所有分节叠起来按行筛（ui/settingsSearch.ts），左栏写每节剩几行
    const [query, setQuery] = useState('');
    const [paneEl, setPaneEl] = useState<HTMLDivElement | null>(null);
    const counts = useSettingsSearch(paneEl, query);
    const searching = query.trim() !== '';
    const showing = (id: Section): boolean => searching || current === id;
    const sectionTitle = (id: Section): React.ReactNode => {
        if (!searching) return null;
        const item = SECTIONS.find(x => x.id === id) ?? pluginPages.find(x => x.id === id);
        return <div className="settings-search-section">{item ? t(item.label) : id}</div>;
    };
    const nothingFound = searching && Object.values(counts).every(n => !n);
    const [messageSound, setMessageSound] = useState(noticeSoundEnabled);
    // 积木里正开着的输入框、候选积木下拉、右键菜单画得比这个对话框还高，开之前先收掉。
    useDismissBlocklyChaff();

    const navItem = (id: Section, label: string, icon?: React.ReactNode): React.ReactNode => (
        <button
            type="button"
            key={id}
            className={`settings-nav-item${icon ? '' : ' is-sub'}${
                !searching && current === id ? ' is-on' : ''}${
                searching && !counts[id] ? ' is-empty' : ''}`}
            onClick={() => {
                setSection(id);
                // 搜索时点分节：滚到结果里那一节
                if (searching) {
                    paneEl?.querySelector(`[data-settings-section="${id}"]`)?.scrollIntoView({block: 'start'});
                }
            }}
        >
            {icon ? <span className="settings-nav-icon">{icon}</span> : null}
            {/* 分节名在顶层的 SECTIONS 表里（tm 标记过），插件名是插件自己的，都在调用处翻。 */}
            <span className="settings-nav-label">{label}</span>
            {searching && counts[id] ? <span className="settings-nav-count">{counts[id]}</span> : null}
        </button>
    );

    return (
        <div className="settings-backdrop" onMouseDown={onClose}>
            <div className="settings" onMouseDown={e => e.stopPropagation()}>
                <div className="settings-head">
                    {i18nT('设置')}
                    <button type="button" className="settings-close" onClick={onClose}>×</button>
                </div>
                <div className="settings-body">
                    <div className="settings-nav">
                        <label className="settings-search">
                            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
                                <circle cx="7" cy="7" r="4.6" stroke="currentColor" strokeWidth="1.4" />
                                <path d="M10.4 10.4l3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                            </svg>
                            <input
                                value={query}
                                placeholder={t('搜索设置')}
                                aria-label={t('搜索设置')}
                                autoFocus
                                onChange={e => setQuery(e.target.value)}
                                onKeyDown={e => {
                                    if (e.key === 'Escape' && query) {
                                        e.stopPropagation();
                                        setQuery('');
                                    }
                                }}
                            />
                        </label>
                        {visibleSections.map(item => (
                            <React.Fragment key={item.id}>
                                {navItem(item.id, t(item.label), item.icon)}
                                {/* 照 Gandi 2：注册了设置的插件各占一页，缩进挂在「插件」下面 */}
                                {item.id === 'plugins' ? pluginPages.map(page => navItem(page.id, t(page.label))) : null}
                            </React.Fragment>
                        ))}
                    </div>

                    <div className="settings-pane" ref={setPaneEl}>
                        {nothingFound ? <p className="settings-search-empty">{t('没有找到相关的设置')}</p> : null}
                        {showing('general') ? (
                            <div data-settings-section="general">
                            {sectionTitle('general')}
                            <>
                                <div className="settings-group">{i18nT('编辑器')}</div>
                                <Row label={t('语言')}>
                                    <Select
                                        value={settings.locale}
                                        /* 列的是各语言的自称：此刻看不懂当前这门语言的人，
                                           只认得自己那门的写法。加一门语言不用改这里。 */
                                        options={available().map(code => ({value: code, label: nameOf(code)}))}
                                        onChange={value => setSetting('locale', value)}
                                    />
                                </Row>
                                <Row label={i18nT('新手引导')} hint={i18nT('再次查看编辑器各主要区域的介绍')}>
                                    <button
                                        type="button"
                                        className="settings-button"
                                        onClick={() => {
                                            onClose();
                                            openTour();
                                        }}
                                    >{i18nT('重新查看')}</button>
                                </Row>
                                <Row
                                    label={i18nT('公告')}
                                    hint={announcements().length ? i18nT('再次查看 Gandi 发布的公告') : i18nT('暂无公告')}
                                >
                                    <button
                                        type="button"
                                        className="settings-button"
                                        disabled={!announcements().length}
                                        onClick={() => {
                                            onClose();
                                            openAnnouncements();
                                        }}
                                    >{i18nT('查看')}</button>
                                </Row>
                                <Row
                                    label={i18nT('导出、导入设置')}
                                    hint={i18nT('设置、主题、快捷键、插件和布局存成一个文件，换设备或分享给别人时导入')}
                                >
                                    <button type="button" className="settings-button" onClick={exportSettingsFile}>
                                        {i18nT('导出')}
                                    </button>
                                    <button type="button" className="settings-button" onClick={importSettingsFile}>
                                        {i18nT('导入')}
                                    </button>
                                </Row>
                                <Row
                                    label={i18nT('界面大小')}
                                    hint={i18nT('文字、图标和间距的大小。选择自动时将随编辑器窗口大小调整')}
                                >
                                    <Select
                                        value={String(settings.interfaceSize)}
                                        options={[
                                            {value: 'auto', label: i18nT('自动')},
                                            ...UI_SCALE_CHOICES.map(n => ({value: String(n), label: `${n}%`}))
                                        ]}
                                        onChange={value => setSetting('interfaceSize', value === 'auto' ? 'auto' : Number(value))}
                                    />
                                </Row>
                                <Row label={i18nT('主题')} hint={i18nT('配色、圆角、字体和背景图请在主题工作室中修改')}>
                                    <Select
                                        value={themesNow.currentId}
                                        options={themesNow.themes.map(t => ({
                                            value: t.id,
                                            // 内置主题的名字是 tm 标记的；用户起的名字查不到键，原样返回。
                                            label: i18nT(t.name),
                                            hint: t.builtin ? undefined : (t.base === 'dark' ? i18nT('深色 · 自定义') : i18nT('浅色 · 自定义'))
                                        }))}
                                        onChange={value => selectTheme(value)}
                                    />
                                    <button
                                        type="button"
                                        className="settings-button"
                                        onClick={() => {
                                            onClose();
                                            requestThemeStudio();
                                        }}
                                    >{i18nT('主题工作室…')}</button>
                                </Row>
                                <Row
                                    label={i18nT('文件图标样式')}
                                    hint={i18nT('保存在当前主题中；如需逐个更换图标，请前往主题工作室的「图标」页')}
                                >
                                    <Select
                                        value={resolveFileIcons(currentThemeDoc).preset}
                                        options={[
                                            {value: 'line', label: i18nT('线描')},
                                            {value: 'solid', label: i18nT('实心')},
                                            {value: 'material', label: 'Material'}
                                        ]}
                                        onChange={(value: FileIconPreset) => editCurrentTheme('file-icon-preset', doc => {
                                            doc.fileIcons = {...resolveFileIcons(doc), preset: value};
                                        })}
                                    />
                                </Row>
                                <Row
                                    label={i18nT('文件图标颜色')}
                                    hint={i18nT('仅影响此电脑上的显示，不修改作品')}
                                >
                                    <Select
                                        value={settings.fileIcons}
                                        options={[
                                            {value: 'color', label: i18nT('彩色')},
                                            {value: 'mono', label: i18nT('单色')}
                                        ]}
                                        onChange={value => setSetting('fileIcons', value)}
                                    />
                                </Row>
                                <Row
                                    label={i18nT('单击代码文件')}
                                    hint={i18nT('在新标签中打开时，积木工作区保持不变')}
                                >
                                    <Select
                                        value={settings.fileClickOpens}
                                        options={[
                                            {value: 'preview', label: i18nT('在工作区里预览')},
                                            {value: 'tab', label: i18nT('在新标签里打开')}
                                        ]}
                                        onChange={value => setSetting('fileClickOpens', value)}
                                    />
                                </Row>
                                <Row label={i18nT('角色栏密度')} hint={i18nT('控制角色列表每一行的高度与间距')}>
                                    <Select
                                        value={settings.spritesDensity}
                                        options={[
                                            {value: 'compact', label: i18nT('紧凑')},
                                            {value: 'cozy', label: i18nT('舒适')},
                                            {value: 'roomy', label: i18nT('宽松')}
                                        ]}
                                        onChange={value => setSetting('spritesDensity', value)}
                                    />
                                </Row>
                                <Row label={i18nT('角色栏缩进')} hint={i18nT('非等宽缩进可在深层文件夹中节省横向空间')}>
                                    <Select
                                        value={settings.spritesIndent}
                                        options={[
                                            {value: 'even', label: i18nT('等宽缩进')},
                                            {value: 'narrow', label: i18nT('非等宽缩进')}
                                        ]}
                                        onChange={value => setSetting('spritesIndent', value)}
                                    />
                                </Row>
                                <Row label={i18nT('角色栏缩进倍数')} hint={i18nT('0.1 到 2 倍')}>
                                    <input
                                        type="number"
                                        aria-label={i18nT('角色栏缩进倍数')}
                                        className="settings-input is-num"
                                        min={0.1}
                                        max={2}
                                        step={0.1}
                                        key={settings.spritesIndentScale}
                                        defaultValue={settings.spritesIndentScale}
                                        onBlur={event => {
                                            const value = event.currentTarget.valueAsNumber;
                                            if (Number.isFinite(value)) {
                                                setSetting('spritesIndentScale', normalizeSpritesIndentScale(value));
                                            }
                                            event.currentTarget.value = String(getSettings().spritesIndentScale);
                                        }}
                                        onKeyDown={event => {
                                            if (event.key === 'Enter') event.currentTarget.blur();
                                        }}
                                    />
                                </Row>
                                <Row label={i18nT('角色栏导航线')} hint={i18nT('控制文件夹与子项左侧的层级参考线样式')}>
                                    <Select
                                        value={settings.spritesGuides}
                                        options={[
                                            {value: 'line', label: i18nT('竖线')},
                                            {value: 'branch', label: i18nT('分支线')},
                                            {value: 'none', label: i18nT('不显示线')}
                                        ]}
                                        onChange={value => setSetting('spritesGuides', value)}
                                    />
                                </Row>
                                <Row label={i18nT('角色栏容器行吸顶')} hint={i18nT('滚动列表时，当前展开的文件夹或角色标题固定在顶部')}>
                                    <Toggle
                                        on={settings.spritesStickyRows}
                                        onChange={on => setSetting('spritesStickyRows', on)}
                                    />
                                </Row>
                                <Row label={i18nT('角色栏文件夹展开方式')} hint={i18nT('设置点击文件夹或容器行时是单击还是双击展开/收起')}>
                                    <Select
                                        value={settings.spritesFolderClick}
                                        options={[
                                            {value: 'single', label: i18nT('单击展开')},
                                            {value: 'double', label: i18nT('双击展开')}
                                        ]}
                                        onChange={value => setSetting('spritesFolderClick', value)}
                                    />
                                </Row>
                                <Row label={i18nT('角色栏显示素材后缀')}>
                                    <Toggle
                                        on={settings.spritesAssetExt}
                                        onChange={on => setSetting('spritesAssetExt', on)}
                                    />
                                </Row>
                                <Row
                                    label={i18nT('代码小地图')}
                                    hint={i18nT('工作区角上的缩略总览，可点击定位')}
                                >
                                    <Toggle
                                        on={settings.minimap}
                                        onChange={on => setSetting('minimap', on)}
                                    />
                                </Row>
                                {settings.minimap ? (
                                    <Row label={i18nT('小地图位置')}>
                                        <Select
                                            value={settings.minimapCorner}
                                            options={[
                                                {value: 'bottom-right', label: i18nT('右下角')},
                                                {value: 'bottom-left', label: i18nT('左下角')},
                                                {value: 'top-right', label: i18nT('右上角')},
                                                {value: 'top-left', label: i18nT('左上角')}
                                            ]}
                                            onChange={value => setSetting('minimapCorner', value)}
                                        />
                                    </Row>
                                ) : null}
                                {settings.minimap ? (
                                    <Row label={i18nT('小地图大小')} hint={i18nT('像素，也可拖动地图内侧的角调整')}>
                                        <input
                                            className="settings-input is-num"
                                            type="number"
                                            min={MINIMAP_SIZE_MIN}
                                            max={MINIMAP_SIZE_MAX}
                                            step={8}
                                            key={settings.minimapSize}
                                            defaultValue={settings.minimapSize}
                                            // 打字时不改；离开时夹进范围再存，框里显示的就是真正用的那个数。
                                            onBlur={event => {
                                                const value = event.currentTarget.valueAsNumber;
                                                if (Number.isFinite(value)) {
                                                    setSetting('minimapSize', Math.round(
                                                        Math.max(MINIMAP_SIZE_MIN, Math.min(MINIMAP_SIZE_MAX, value))
                                                    ));
                                                }
                                                event.currentTarget.value = String(getSettings().minimapSize);
                                            }}
                                            onKeyDown={event => {
                                                if (event.key === 'Enter') event.currentTarget.blur();
                                            }}
                                        />
                                    </Row>
                                ) : null}
                                <Row
                                    label={i18nT('积木栏')}
                                    hint={settings.toolboxMode === 'embedded'
                                        ? i18nT('每个工作区各有一个，半透明覆盖于一侧，拖动边缘可调整宽度；切换到造型编辑器时自动避让')
                                        : i18nT('全局唯一，作为独立面板，可停靠或浮动')}
                                >
                                    <Select
                                        value={settings.toolboxMode}
                                        options={[
                                            {value: 'detached', label: i18nT('独立面板'), hint: i18nT('全局唯一，独占一栏')},
                                            {value: 'embedded', label: i18nT('内置在工作区'), hint: i18nT('每个工作区各有一个，节省空间')}
                                        ]}
                                        onChange={value => setSetting('toolboxMode', value)}
                                    />
                                </Row>
                                {settings.toolboxMode === 'embedded' ? (
                                    <Row label={i18nT('内置积木栏位置')}>
                                        <Select
                                            value={settings.toolboxSide}
                                            options={[
                                                {value: 'left', label: i18nT('靠左')},
                                                {value: 'right', label: i18nT('靠右')}
                                            ]}
                                            onChange={value => {
                                                setSetting('toolboxSide', value);
                                                // 积木栏自己那份「摆法」跟着走，两处别打架；网格保持网格。
                                                if (getPaletteLayout() !== 'grid') {
                                                    setPaletteLayout(value);
                                                }
                                            }}
                                        />
                                    </Row>
                                ) : (
                                    <Row
                                        label={i18nT('积木栏自动收起')}
                                        hint={i18nT('编辑造型、声音等内容时只留标题，把空间让给编辑器；屏幕上有工作区时照常显示')}
                                    >
                                        <Toggle
                                            on={settings.toolboxGiveWay}
                                            onChange={on => setSetting('toolboxGiveWay', on)}
                                        />
                                    </Row>
                                )}

                                {/* 分类条 / 标题折叠这几项在积木栏自己的设置里（blocks/ToolboxSettings）。 */}
                                <Row
                                    label={i18nT('靠近自动展开')}
                                    hint={i18nT('鼠标靠近时展开折叠的积木栏和侧栏')}
                                >
                                    <Toggle
                                        on={settings.hoverExpand}
                                        onChange={on => setSetting('hoverExpand', on)}
                                    />
                                </Row>
                                <Row
                                    label={i18nT('停靠舞台随页签收起')}
                                    hint={i18nT('舞台停靠在侧边时，编辑造型缩小、编辑声音收起，回到代码恢复')}
                                >
                                    <Toggle
                                        on={settings.dockedStageAutoFit}
                                        onChange={on => setSetting('dockedStageAutoFit', on)}
                                    />
                                </Row>
                                {settings.dockedStageAutoFit ? (
                                    <Row
                                        label={i18nT('同时收起角色侧栏')}
                                        hint={i18nT('经典等侧栏布局下，编辑造型或声音时将舞台与角色整列收起，让画布占满横向空间')}
                                    >
                                        <Toggle
                                            on={settings.dockedStageCollapseSide}
                                            onChange={on => setSetting('dockedStageCollapseSide', on)}
                                        />
                                    </Row>
                                ) : null}
                                <Row
                                    label={i18nT('锁定布局时显示浮窗标题栏')}
                                    hint={i18nT('关闭时锁定态浮窗顶部仅显示居中横杠，点击后弹出菜单；开启后保留标题栏与右上角关闭按钮')}
                                >
                                    <Toggle
                                        on={settings.lockedFloatTitlebar}
                                        onChange={on => setSetting('lockedFloatTitlebar', on)}
                                    />
                                </Row>
                                <Row
                                    label={i18nT('精简动效')}
                                    hint={i18nT('关闭扩展库卡片的入场与悬停动画')}
                                >
                                    <Toggle
                                        on={settings.reducedEffects}
                                        onChange={on => setSetting('reducedEffects', on)}
                                    />
                                </Row>

                                <div className="settings-group">{i18nT('代码编辑器')}</div>
                                <Row label={i18nT('字号')}>
                                    <input
                                        type="number"
                                        aria-label={i18nT('字号')}
                                        className="settings-input is-num"
                                        min={FILE_FONT_MIN}
                                        max={FILE_FONT_MAX}
                                        step={1}
                                        key={settings.fileFontSize}
                                        defaultValue={settings.fileFontSize}
                                        onBlur={event => {
                                            const value = event.currentTarget.valueAsNumber;
                                            if (Number.isFinite(value)) {
                                                setSetting('fileFontSize', normalizeFileFontSize(value));
                                            }
                                            event.currentTarget.value = String(getSettings().fileFontSize);
                                        }}
                                        onKeyDown={event => {
                                            if (event.key === 'Enter') event.currentTarget.blur();
                                        }}
                                    />
                                </Row>
                                <Row label={i18nT('自动换行')}>
                                    <Toggle
                                        on={settings.fileWordWrap}
                                        onChange={on => setSetting('fileWordWrap', on)}
                                    />
                                </Row>
                                <Row label={i18nT('Tab 宽度')} hint={i18nT('文件自带缩进时沿用文件的设置')}>
                                    <Select
                                        value={String(settings.fileTabSize)}
                                        options={['2', '3', '4', '8'].map(n => ({value: n, label: n}))}
                                        onChange={value => setSetting('fileTabSize', normalizeFileTabSize(Number(value)))}
                                    />
                                </Row>
                                <Row label={i18nT('小地图')}>
                                    <Toggle
                                        on={settings.fileMinimap}
                                        onChange={on => setSetting('fileMinimap', on)}
                                    />
                                </Row>
                                <Row label={i18nT('连字')} hint={i18nT('=> 、!== 这类符号连着写；需要字体支持')}>
                                    <Toggle
                                        on={settings.fileLigatures}
                                        onChange={on => setSetting('fileLigatures', on)}
                                    />
                                </Row>

                                <div className="settings-group">{i18nT('造型编辑器')}</div>
                                <Row label={i18nT('方向键移动步长')} hint={i18nT('矢量对象的移动像素数；Shift 为十倍，位图仍按整像素移动')}>
                                    <input
                                        type="number"
                                        aria-label={i18nT('方向键移动步长')}
                                        className="settings-input is-num"
                                        min={0.01}
                                        max={1000}
                                        step="any"
                                        key={settings.paintNudgeStep}
                                        defaultValue={settings.paintNudgeStep}
                                        onBlur={event => {
                                            const value = event.currentTarget.valueAsNumber;
                                            if (Number.isFinite(value) && value >= 0.01 && value <= 1000) {
                                                setSetting('paintNudgeStep', value);
                                            } else {
                                                event.currentTarget.value = String(settings.paintNudgeStep);
                                            }
                                        }}
                                        onKeyDown={event => {
                                            if (event.key === 'Enter') event.currentTarget.blur();
                                        }}
                                    />
                                </Row>

                                <Row label={i18nT('描边随对象缩放')} hint={i18nT('对路径和组内路径使用相同规则；关闭时保留描边宽度')}>
                                    <Toggle
                                        on={settings.paintScaleStrokes}
                                        onChange={on => setSetting('paintScaleStrokes', on)}
                                    />
                                </Row>

                                <div className="settings-group">{i18nT('高级')}</div>
                                <Row label={i18nT('新作品默认开启原版增强')}>
                                    <Toggle
                                        on={settings.enhancedBlocksByDefault}
                                        onChange={on => setSetting('enhancedBlocksByDefault', on)}
                                    />
                                </Row>
                                <Row
                                    label={i18nT('新作品预装扩展')}
                                    hint={i18nT('新建作品时自动安装，不影响打开已有作品')}
                                >
                                    <PreinstallExtensions />
                                </Row>
                                <Row label={i18nT('鼠标位置')} hint={i18nT('在舞台工具栏显示鼠标指针在舞台上的实时坐标')}>
                                    <Toggle
                                        on={settings.mousePosition}
                                        onChange={on => setSetting('mousePosition', on)}
                                    />
                                </Row>
                                <Row
                                    label={i18nT('编辑器里拖动任意角色')}
                                    hint={i18nT('关闭后与播放时一致，仅可拖动已设为可拖动的角色')}
                                >
                                    <Toggle
                                        on={settings.stageDragInEditor}
                                        onChange={on => setSetting('stageDragInEditor', on)}
                                    />
                                </Row>
                                <Row
                                    label={i18nT('双击舞台上的角色时切换到它')}
                                    hint={i18nT('关闭后双击舞台不会切换正在编辑的角色')}
                                >
                                    <Toggle
                                        on={settings.stageDoubleClickSelects}
                                        onChange={on => setSetting('stageDoubleClickSelects', on)}
                                    />
                                </Row>
                                <Row label={i18nT('消息提示音')}>
                                    <Toggle on={messageSound} onChange={on => {
                                        setMessageSound(on);
                                        setNoticeSoundEnabled(on);
                                        if (on) unlockNoticeSound();
                                    }} />
                                </Row>
                                <Row
                                    label={i18nT('积木接上的声音')}
                                    hint={i18nT('积木拼接时播放提示音')}
                                >
                                    <Toggle
                                        on={settings.blockConnectSound}
                                        onChange={on => setSetting('blockConnectSound', on)}
                                    />
                                </Row>
                                <Row
                                    label={i18nT('积木删除的声音')}
                                    hint={i18nT('积木删除时播放提示音')}
                                >
                                    <Toggle
                                        on={settings.blockDeleteSound}
                                        onChange={on => setSetting('blockDeleteSound', on)}
                                    />
                                </Row>
                                <Row
                                    label={i18nT('积木运行效果')}
                                    hint={i18nT('脚本运行时高亮对应的积木；关闭后不再更新和绘制运行高亮，可减少卡顿')}
                                >
                                    <Toggle
                                        on={settings.blockExecutionGlow}
                                        onChange={on => setSetting('blockExecutionGlow', on)}
                                    />
                                </Row>
                                <Row
                                    label={i18nT('截断过长的文本参数')}
                                    hint={i18nT('只截断显示，参数值不变，指针悬停可查看全文')}
                                >
                                    <Toggle
                                        on={settings.blockTruncateLongText}
                                        onChange={on => setSetting('blockTruncateLongText', on)}
                                    />
                                </Row>
                                {settings.blockTruncateLongText ? (
                                    <Row label={i18nT('截断宽度')} hint={i18nT('像素，超过此宽度的文本参数显示省略号')}>
                                        <input
                                            className="settings-input is-num"
                                            type="number"
                                            min={BLOCK_TRUNCATE_WIDTH_MIN}
                                            max={BLOCK_TRUNCATE_WIDTH_MAX}
                                            step={20}
                                            key={settings.blockTruncateWidth}
                                            defaultValue={settings.blockTruncateWidth}
                                            onBlur={event => {
                                                const value = event.currentTarget.valueAsNumber;
                                                if (Number.isFinite(value)) {
                                                    setSetting('blockTruncateWidth', clampTruncateWidth(value));
                                                }
                                                event.currentTarget.value = String(getSettings().blockTruncateWidth);
                                            }}
                                            onKeyDown={event => {
                                                if (event.key === 'Enter') event.currentTarget.blur();
                                            }}
                                        />
                                    </Row>
                                ) : null}
                                <Row label={i18nT('复制积木时同时复制文本')}>
                                    <Toggle
                                        on={settings.copyBlocksAsText}
                                        onChange={on => setSetting('copyBlocksAsText', on)}
                                    />
                                </Row>
                                <Row label={i18nT('整理积木')} hint={i18nT('「原版」按列对齐顶层脚本；「升级版」按功能分区并提供更多整理选项')}>
                                    <Select
                                        value={settings.arrangeMode}
                                        options={[
                                            {value: 'classic', label: i18nT('原版')},
                                            {value: 'smart', label: i18nT('升级版')}
                                        ]}
                                        onChange={value => setSetting('arrangeMode', value)}
                                    />
                                </Row>
                                <Row
                                    label={i18nT('异步加载素材')}
                                    hint={i18nT('造型后台加载，声音仍立即加载')}
                                >
                                    <Toggle
                                        on={settings.asyncAssets}
                                        onChange={on => setSetting('asyncAssets', on)}
                                    />
                                </Row>

                                <div className="settings-group">{i18nT('实验性功能')}</div>
                                <Row
                                    label={i18nT('代码模式')}
                                    hint={i18nT('在积木和代码之间切换同一页脚本')}
                                >
                                    <Toggle
                                        on={settings.experimentalCodeMode}
                                        onChange={on => setSetting('experimentalCodeMode', on)}
                                    />
                                </Row>
                            </>
                            </div>
                        ) : null}

                        {showing('project') ? (
                            <div data-settings-section="project">
                            {sectionTitle('project')}
                            <>
                                <div className="settings-group">{i18nT('舞台比例')}</div>
                                <div data-settings-extra className="settings-cards-wrap">
                                <RatioCards
                                    value={settings.stageRatio}
                                    onChange={value => {
                                        const size = stageSizeFor(value);
                                        setSetting('stageRatio', value);
                                        setSetting('stageWidth', size.width);
                                        setSetting('stageHeight', size.height);
                                    }}
                                />
                                </div>
                                <StageSize settings={settings} />
                                <ProjectSettings onClose={onClose} />
                            </>
                            </div>
                        ) : null}
                        {showing('cli') ? <div data-settings-section="cli">{sectionTitle('cli')}<AIPane /></div> : null}
                        {isDesktopClient && showing('client') ? (
                            <div data-settings-section="client">
                                {sectionTitle('client')}
                                {clientBridge()?.windowControls ? (
                                    <Row
                                        label={t('主窗口标题栏')}
                                        hint={t('独立标题栏在工具栏上方显示作品名、保存状态和置顶按钮。')}
                                    >
                                        <Select
                                            value={settings.desktopSeparateTitleBar ? 'separate' : 'integrated'}
                                            options={[
                                                {value: 'integrated', label: t('内置标题栏')},
                                                {value: 'separate', label: t('独立标题栏')}
                                            ]}
                                            onChange={value => setSetting('desktopSeparateTitleBar', value === 'separate')}
                                        />
                                    </Row>
                                ) : null}
                                {clientBridge()?.desktopUpdate ? <DesktopUpdateSettings /> : null}
                                {resetMicrophone ? (
                                    <Row label={t('麦克风权限')} hint={t('曾拒绝访问麦克风时，可在这里重新申请响度积木所需的权限。')}>
                                        <button type="button" className="settings-button" disabled={requestingMic}
                                            onClick={requestMicrophone}>
                                            {t('重新请求麦克风权限')}
                                        </button>
                                    </Row>
                                ) : null}
                                {clientBridge()?.tearOffWindow ? (
                                    <>
                                        <div className="settings-group">{t('多窗口')}</div>
                                        <Row
                                            label={t('Windows 原生多窗口')}
                                            hint={t('允许将悬浮窗拖出主窗口作为独立系统窗口显示；关闭后会立即收回已打开的独立子窗口')}
                                        >
                                            <Toggle
                                                on={settings.desktopNativeMultiWindow}
                                                onChange={on => setSetting('desktopNativeMultiWindow', on)}
                                            />
                                        </Row>
                                        {settings.desktopNativeMultiWindow ? (
                                            <>
                                                <Row
                                                    label={t('是否自动合并')}
                                                    hint={t('将独立子窗口拖回主窗口区域时自动合并；关闭后在不置顶状态下也不会自动合并，需拖动子窗口标签页合并到主窗口')}
                                                >
                                                    <Toggle
                                                        on={settings.desktopAutoMerge}
                                                        onChange={on => setSetting('desktopAutoMerge', on)}
                                                    />
                                                </Row>
                                                {settings.desktopAutoMerge ? (
                                                    <Row
                                                        label={t('置顶窗口不合并')}
                                                        hint={t('开启后，已设为始终置顶的独立子窗口拖过主窗口时不自动合并；关闭后置顶窗口也可自动合并')}
                                                    >
                                                        <Toggle
                                                            on={settings.desktopNoMergeWhenPinned}
                                                            onChange={on => setSetting('desktopNoMergeWhenPinned', on)}
                                                        />
                                                    </Row>
                                                ) : null}
                                            </>
                                        ) : null}
                                    </>
                                ) : null}
                                <div className="settings-group">{t('CLI 连接')}</div>
                                <Row
                                    label={t('CLI 连接自动检测')}
                                    hint={t('自动检测本机 CLI 连接与 gandi up 请求；关闭后需在设置的「CLI」分页中手动连接')}
                                >
                                    <Toggle
                                        on={settings.desktopCliAutoDetect}
                                        onChange={on => setSetting('desktopCliAutoDetect', on)}
                                    />
                                </Row>
                            </div>
                        ) : null}
                        {showing('keymap') ? <div data-settings-section="keymap">{sectionTitle('keymap')}<KeymapSettings /></div> : null}
                        {showing('debug') ? <div data-settings-section="debug">{sectionTitle('debug')}<DebugSettings onClose={onClose} /></div> : null}
                        {showing('plugins') ? <div data-settings-section="plugins">{sectionTitle('plugins')}<PluginSettings /></div> : null}
                        {pluginPages.map(page => showing(page.id) ? (
                            <div data-settings-section={page.id} key={page.id}>
                                {sectionTitle(page.id)}<PluginOptions pluginId={page.pluginId} />
                            </div>
                        ) : null)}

                        {showing('about') ? <div data-settings-section="about">{sectionTitle('about')}<AboutPane /></div> : null}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default SettingsDialog;
