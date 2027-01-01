import React, {useEffect, useState} from 'react';
import {
    onProjectSettingsChanged, readProjectSettings, setProjectSetting,
    type ProjectSettings as Values
} from '@/vm/projectSettings';
import {t} from '@/i18n';
import InterpolationConfig from './InterpolationConfig';
import {engine} from '@/vm/engine';
import {isEnabled as inputEnabled, useInputConfig, writeConfig} from '@/input/model';

/**
 * 设置里的「作品」一节：跟着作品走的那些设置。
 *
 * 和「通用」一节的分界是**跟着谁走**：语言、主题、快捷键跟着人，换个作品还是那样；
 * 这一节跟着作品 —— 帧率、克隆体上限、编译模式这些换一个作品就该换一套，别人打开同一个
 * 作品也必须是作者定的那一套，否则同一份代码在两个人手里跑出两种结果。
 *
 * 这些开关以前只有「运行配置」那套积木能改，等于要先写一段脚本才能把帧率调到 60；
 * 现在在这里改，存进作品，脚本一行都不用写。
 */

/** 帧率的常用档。自定义走后面那个输入框。 */
const RATES = [30, 60, 120];
/** 不限 = 帧率 0：跟着屏幕刷新率跑，144 Hz 的屏就是 144 帧。 */
const RATE_UNLIMITED = 0;
/** 帧率能填的范围。250 是运行期自己的上限。 */
const RATE_MIN = 1;
const RATE_MAX = 250;
/** 克隆体上限能填的范围；不限就是 Infinity。 */
const CLONE_MAX = 100000;

const useProjectSettings = (): Values => {
    const [now, setNow] = useState<Values>(() => readProjectSettings());
    useEffect(() => onProjectSettingsChanged(setNow), []);
    return now;
};

const Row: React.FC<{label: string; hint?: string; children: React.ReactNode}> =
    ({label, hint, children}) => (
        <div className="settings-row">
            <div className="settings-label">
                {label}
                {hint ? <span className="settings-hint">{hint}</span> : null}
            </div>
            <div className="settings-control">{children}</div>
        </div>
    );

const Toggle: React.FC<{on: boolean; onChange: (on: boolean) => void}> = ({on, onChange}) => (
    <button
        type="button"
        className={`settings-toggle${on ? ' is-on' : ''}`}
        aria-pressed={on}
        onClick={() => onChange(!on)}
    ><span /></button>
);

/**
 * 「输入」一行：动作、按键组、键位都在输入面板里配，这里只给入口和现状。
 * 打开面板走积木栏「管理动作…」同一个事件（ui/PluginBar 听着），设置对话框随即关掉，面板摆在舞台旁边。
 */
const InputRow: React.FC<{onClose?: () => void}> = ({onClose}) => {
    const config = useInputConfig();
    if (!config) return null;
    const on = inputEnabled();
    return (
        <Row
            label={t('输入与按键')}
            hint={on ? t('{n} 个动作，{g} 个按键组', {n: config.actions.length, g: config.groups.length}) : t('未启用')}
        >
            <button
                type="button"
                className="settings-button"
                onClick={() => {
                    onClose?.();
                    engine.vm.runtime.emit('GANDI_INPUT_OPEN');
                }}
            >{on ? t('打开') : t('设置…')}</button>
        </Row>
    );
};

/** 玩家改过的键位存在哪：默认本机自动保存；打开后交给作品自己用积木存（云数据之类）。 */
const InputSaveRow: React.FC = () => {
    const config = useInputConfig();
    if (!config || !inputEnabled()) return null;
    return (
        <Row label={t('键位由作品自己保存')} hint={t('不再自动保存在本机，用积木「键位配置」自行存取')}>
            <Toggle on={config.selfSave} onChange={on => writeConfig(c => { c.selfSave = on; })} />
        </Row>
    );
};

const ProjectSettings: React.FC<{onClose?: () => void}> = ({onClose}) => {
    const now = useProjectSettings();
    const unlimited = !Number.isFinite(now.maxClones);
    const [byTarget, setByTarget] = useState(false);

    return (
        <>
            <div className="settings-group">{t('运行')}</div>

            <Row label={t('帧率')} hint={now.framerate === 30 ? t('从原版或 Gandi 2 导入的作品') : undefined}>
                <div className="settings-rate">
                    {RATES.map(rate => (
                        <button
                            type="button"
                            key={rate}
                            className={`settings-chip${now.framerate === rate ? ' is-on' : ''}`}
                            onClick={() => setProjectSetting('framerate', rate)}
                        >{rate}</button>
                    ))}
                    <button
                        type="button"
                        className={`settings-chip${now.framerate === RATE_UNLIMITED ? ' is-on' : ''}`}
                        title={t('跟随屏幕刷新率')}
                        onClick={() => setProjectSetting('framerate', RATE_UNLIMITED)}
                    >{t('不限')}</button>
                    <input
                        className="settings-input is-num"
                        type="number"
                        min={RATE_MIN}
                        max={RATE_MAX}
                        value={now.framerate === RATE_UNLIMITED ? '' : now.framerate}
                        onChange={e => setProjectSetting('framerate', Number(e.target.value) || now.framerate)}
                    />
                </div>
            </Row>

            <Row label={t('克隆体上限')} hint={t('每个场景分别计数')}>
                <div className="settings-rate">
                    <button
                        type="button"
                        className={`settings-chip${unlimited ? ' is-on' : ''}`}
                        onClick={() => setProjectSetting('maxClones', unlimited ? 300 : Infinity)}
                    >{t('不限')}</button>
                    <input
                        className="settings-input is-num"
                        type="number"
                        min={0}
                        max={CLONE_MAX}
                        disabled={unlimited}
                        value={unlimited ? '' : now.maxClones}
                        onChange={e => setProjectSetting('maxClones', Number(e.target.value) || 0)}
                    />
                </div>
            </Row>

            <Row label={t('原版增强')} hint={t('补充原版积木，开启后新增的积木不兼容原版 Scratch')}>
                <Toggle on={now.enhancedBlocks} onChange={v => setProjectSetting('enhancedBlocks', v)} />
            </Row>
            <Row label={t('编译模式')} hint={t('编译为 JavaScript 运行，速度更快')}>
                <Toggle on={now.compiled} onChange={v => setProjectSetting('compiled', v)} />
            </Row>
            <Row label={t('加速模式')} hint={t('不等屏幕刷新，连续执行')}>
                <Toggle on={now.turbo} onChange={v => setProjectSetting('turbo', v)} />
            </Row>
            <Row label={t('动画插值')} hint={t('帧之间补出中间位置')}>
                {/*
                  * 「按角色配置」只在开着的时候给 —— 关着时配了也不生效，摆在那里
                  * 反而让人以为配了没用。
                  */}
                {now.interpolation ? (
                    <button
                        type="button"
                        className={`settings-disclosure${byTarget ? ' is-open' : ''}`}
                        aria-expanded={byTarget}
                        onClick={() => setByTarget(v => !v)}
                    >{t('按角色配置')}<i /></button>
                ) : null}
                <Toggle on={now.interpolation} onChange={v => setProjectSetting('interpolation', v)} />
            </Row>
            {/*
              * 这块面板是上面那一行的细则，不是另一项设置 —— 所以它也挂 settings-row，
              * 跟着卡片的兄弟选择器走（分隔线、圆角、最后一行收底都自动对）。
              */}
            {now.interpolation && byTarget ? (
                <div className="settings-row settings-subrow">
                    <InterpolationConfig />
                </div>
            ) : null}

            <div className="settings-group">{t('渲染与限制')}</div>

            <Row label={t('优先使用的渲染器')} hint={t('播放时也会使用此设置。设备不支持时自动切换。')}>
                <div className="settings-rate">
                    {(['webgpu', 'webgl'] as const).map(api => (
                        <button
                            key={api}
                            type="button"
                            aria-pressed={now.rendererPreference === api}
                            className={`settings-chip${now.rendererPreference === api ? ' is-on' : ''}`}
                            onClick={() => setProjectSetting('rendererPreference', api)}
                        >{api === 'webgpu' ? 'WebGPU' : 'WebGL'}</button>
                    ))}
                </div>
            </Row>
            <Row label={t('高清画布')} hint={t('「高级画笔」等扩展的画布按屏幕分辨率绘制')}>
                <Toggle on={now.hq} onChange={v => setProjectSetting('hq', v)} />
            </Row>
            <Row label={t('角色围栏')} hint={t('限制角色不超出舞台')}>
                <Toggle on={now.fencing} onChange={v => setProjectSetting('fencing', v)} />
            </Row>

            <div className="settings-group">{t('输入')}</div>
            <InputRow onClose={onClose} />
            <InputSaveRow />
        </>
    );
};

export default ProjectSettings;
