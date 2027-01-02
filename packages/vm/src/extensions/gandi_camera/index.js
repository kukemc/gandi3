const BlockType = require('../../extension-support/block-type');
const ArgumentType = require('../../extension-support/argument-type');
const Cast = require('../../util/cast');
const Timer = require('../../util/timer');
const {expandedSlots, expandedValues} = require('../../extension-support/expandable-blocks');
const {nameToken} = require('../../engine/gandi-targets');
const {CameraManager, MAIN} = require('../../engine/camera/manager');

const svg = body => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">${body}</svg>`)}`;
const menuIconURI = svg('<rect x="3" y="11" width="25" height="20" rx="5" fill="#2FA8A0"/><path d="M30 18.500l6-3.500a1 1 0 0 1 1.500.900v10.200a1 1 0 0 1-1.500.900l-6-3.500z" fill="#2FA8A0"/>' +
    '<circle cx="15.500" cy="21" r="5.500" fill="#FFF"/><circle cx="15.500" cy="21" r="2.500" fill="#FFB155"/>');
const blockIconURI = svg('<rect x="3" y="11" width="25" height="20" rx="5" fill="#FFF"/><path d="M30 18.500l6-3.500a1 1 0 0 1 1.500.900v10.200a1 1 0 0 1-1.500.900l-6-3.500z" fill="#FFF"/>' +
    '<circle cx="15.500" cy="21" r="5.500" fill="#23857E"/><circle cx="15.500" cy="21" r="2.500" fill="#FFB155"/>');

const number = defaultValue => ({type: ArgumentType.NUMBER, defaultValue});
const text = defaultValue => ({type: ArgumentType.STRING, defaultValue});
const menu = (name, defaultValue) => ({...text(defaultValue), menu: name});

/** 相机的参数：键、中文、英文、积木里的数 → 内部的数。缩放、死区这些积木里写百分数。 */
const part = value => value / 100;
const RIG_PROPS = [
    ['zoom', '缩放', 'zoom', value => Math.max(1, value) / 100, value => value * 100],
    ['rotation', '旋转', 'rotation'],
    ['damp', '阻尼', 'damping', value => Math.max(0, value)],
    ['deadX', '横向死区', 'dead zone width', part, value => value * 100],
    ['deadY', '竖向死区', 'dead zone height', part, value => value * 100],
    ['look', '前视', 'look ahead', value => Math.max(0, value)],
    ['offsetX', '横向偏移', 'offset x'],
    ['offsetY', '竖向偏移', 'offset y'],
    ['x', 'x', 'x'],
    ['y', 'y', 'y'],
    ['priority', '优先级', 'priority'],
    ['minZoom', '自动缩放的下限', 'auto zoom min', part, value => value * 100],
    ['maxZoom', '自动缩放的上限', 'auto zoom max', part, value => value * 100],
    ['margin', '自动缩放的留边', 'auto zoom margin'],
    ['tilt', '俯仰', 'tilt', value => Math.max(0, Math.min(80, value))],
    ['fov', '视野', 'field of view', value => Math.max(5, Math.min(90, value))],
    ['blur', '远近虚化', 'depth blur', value => Math.max(0, Math.min(100, value)) / 100, value => value * 100],
    ['mist', '远处的雾', 'distance fog', value => Math.max(0, Math.min(100, value)) / 100, value => value * 100],
    ['fade', '遮挡时变透', 'fade when blocking', value => Math.max(0, Math.min(100, value)) / 100, value => value * 100]
];
const VIEW_PROPS = [
    ['x', 'x', 'x'], ['y', 'y', 'y'], ['w', '宽', 'width', value => Math.max(1, value)], ['h', '高', 'height', value => Math.max(1, value)],
    ['opacity', '不透明度', 'opacity', value => Math.max(0, Math.min(100, value)) / 100, value => value * 100],
    ['border', '描边粗细', 'border width', value => Math.max(0, value)], ['borderColor', '描边颜色', 'border color', String, String, true],
    ['radius', '圆角', 'corner radius', value => Math.max(0, value)], ['order', '层次', 'layer']
];
const DEPTH_PROPS = [
    ['moveX', '横向跟随', 'follow x', part], ['moveY', '竖向跟随', 'follow y', part], ['lens', '缩放跟随', 'follow zoom', part],
    ['speedX', '横向自动滚动', 'scroll x per second'], ['speedY', '竖向自动滚动', 'scroll y per second'],
    ['loopX', '横向循环', 'loop x', Boolean], ['loopY', '竖向循环', 'loop y', Boolean]
];
const same = value => value;

class GandiCamera {
    constructor (runtime) {
        this.runtime = runtime;
        this.camera = runtime.camera || (runtime.camera = new CameraManager(runtime));
        this.language = runtime.getFormatMessage({'zh-cn': {'gandiCamera.language': 'zh'}, en: {'gandiCamera.language': 'en'}});
    }

    tr (cn, en) {
        return this.language({id: 'gandiCamera.language', default: 'zh'}) === 'en' ? en : cn;
    }

    getInfo () {
        const tr = this.tr.bind(this);
        const block = (opcode, cn, en, args = {}, options = {}) => ({
            opcode, text: tr(cn, en), blockType: BlockType.COMMAND, arguments: args, compile: 'sync', ...options
        });
        const reporter = {blockType: BlockType.REPORTER, disableMonitor: true};
        const params = (name, value, most) => ({
            slot: [{name: 'KEY', ...menu(name, value)}, {text: '='}, {name: 'VALUE', ...text('0')}], min: 0, start: 0, max: most, between: tr('，', ', ')
        });
        const VIEW = menu('views', MAIN);
        const CAMERA = text(tr('相机2', 'Camera2'));
        const SCREEN = text(tr('小地图', 'Minimap'));
        const SECONDS = number(0.8);
        return {
            id: 'gandiCamera', name: tr('相机', 'Camera'), color1: '#2a9d95', color2: '#23857e', color3: '#1b6b66',
            menuIconURI, blockIconURI,
            blocks: [
                block('follow', '镜头跟随 [TARGET] [EXPAND]', 'camera follow [TARGET] [EXPAND]', {TARGET: menu('actors', '_myself_')}, {
                    expandable: params('rigProps', 'damp', RIG_PROPS.length), layout: {summary: tr('镜头跟随', 'Camera follow'), rows: [{before: 'KEY', repeat: true}]},
                    tooltip: tr('加号里可以设阻尼、死区、前视等。阻尼是追上目标要的秒数，死区和缩放是百分数。', 'Use + for damping, dead zone, look ahead and more. Damping is in seconds; dead zone and zoom are percentages.')
                }),
                block('moveTo', '镜头用 [SECONDS] 秒移到 x [X] y [Y]', 'camera move to x [X] y [Y] over [SECONDS] secs', {SECONDS: number(1), X: number(0), Y: number(0)}, {
                    compile: undefined, tooltip: tr('同时停止跟随。', 'Also stops following.')
                }),
                block('setPosition', '将摄像机位置设为 x [X] y [Y]', 'set camera position to x [X] y [Y]',
                    {X: number(0), Y: number(0)}, {
                        tooltip: tr('立即移动，不经过渡，并停止当前跟随。', 'Move immediately, without a transition, and stop the current follow.')
                    }),
                block('cameraProperty', '将摄像机的 [PROP] [ACTION] [VALUE]', 'camera [PROP] [ACTION] [VALUE]',
                    {PROP: menu('rigProps', 'rotation'), ACTION: menu('cameraPropertyActions', 'set'), VALUE: number(0)}, {
                        tooltip: tr('用一个积木设置或增加当前相机的任意属性。百分比属性按积木中显示的百分比计算。', 'Set or add any property of the current camera. Percentage properties use the value shown on the block.')
                    }),
                block('rotateCW', '将摄像机顺时针旋转 [VAL] 度', 'turn camera clockwise [VAL] degrees',
                    {VAL: {type: ArgumentType.ANGLE, defaultValue: 15}}, {
                        tooltip: tr('转动主画面的相机。顺时针增加方向，画面里的景物向反方向转。', 'Turn the main camera. Clockwise increases its direction. The scenery turns the other way.')
                    }),
                block('setDirection', '将摄像机方向设为 [VAL]', 'set camera direction to [VAL]',
                    {VAL: {type: ArgumentType.ANGLE, defaultValue: 90}}, {
                        tooltip: tr('90 度摆正画面。设置方向会停止当前旋转渐变，保留跟随。', '90 degrees is upright. Stops the rotation tween and keeps following the target.')
                    }),
                block('getDirection', '摄像机方向', 'camera direction', {}, {
                    ...reporter, tooltip: tr('主画面所选相机的方向。初始为 90 度，连续旋转会累计。', 'Direction of the selected main camera. Starts at 90 degrees and counts full turns.')
                }),
                block('change', '镜头用 [SECONDS] 秒把 [PROP] 变为 [VALUE]', 'over [SECONDS] secs change camera [PROP] to [VALUE]',
                    {SECONDS: number(0.5), PROP: menu('eased', 'zoom'), VALUE: number(150)}, {compile: undefined}),
                block('limit', '把镜头限制在 [AREA]', 'keep camera inside [AREA]', {AREA: menu('areas', '_map_')}),
                block('punch', '给镜头加 [AMOUNT] % 冲击', 'add [AMOUNT] % camera impact', {AMOUNT: number(40)}, {
                    tooltip: tr('连着加会叠起来，最多 100%，随后自己平息。', 'Adds up to 100% and then settles on its own.')
                }),
                block('stick', '我 [LAYER] [EXPAND]', 'I [LAYER] [EXPAND]', {LAYER: menu('layers', 'screen')}, {
                    expandable: params('depthProps', 'moveX', DEPTH_PROPS.length),
                    layout: {summary: tr('跟随镜头的方式', 'How I follow the camera'), rows: [{before: 'KEY', repeat: true}]},
                    tooltip: tr('自定义比例用来做视差背景：跟随 30% 就是远山。碰撞仍按坐标判断。舞台背景默认固定在画面里。', 'Custom ratios make parallax backgrounds. Collisions still use coordinates. The backdrop stays fixed by default.')
                }),

                `---${tr('立体', '3D')}|fold-closed`,
                block('lean', '镜头用 [SECONDS] 秒倾斜到 [TILT] 度', 'camera tilt to [TILT] degrees over [SECONDS] secs', {SECONDS: number(1), TILT: number(57)}, {
                    compile: undefined, tooltip: tr('0 是普通的平面画面，最多 80。倾斜后地面近大远小，角色立起来。坐标和碰撞都不变。', '0 is the normal flat view, 80 the maximum. The ground recedes and sprites stand up. Coordinates and collisions stay the same.')
                }),
                block('pose', '我 [POSE]', 'I [POSE]', {POSE: menu('poses', 'lie')}, {
                    tooltip: tr('镜头倾斜时才看得出来。立体造型在造型列表里新建。', 'Only visible while the camera is tilted. Create 3D costumes from the costume list.')
                }),
                block('lift', '我离地 [HEIGHT]', 'lift me [HEIGHT] off the ground', {HEIGHT: number(40)}, {
                    tooltip: tr('跳跃、抛物线、飞鸟用它。坐标和碰撞不变，倾斜时影子留在地面上。飞过高低不平的地方要保持同一高度，先用「我 [悬空]」。',
                        'For jumps, arcs and birds. Coordinates and collisions stay the same, and the shadow stays on the ground. Use "I [float]" first to keep one height over uneven ground.')
                }),
                block('detail', '立体画面用 [DETAIL] 画质', 'use [DETAIL] quality for the 3D view', {DETAIL: menu('details', 'auto')}),

                `---${tr('多个相机', 'Multiple cameras')}|fold-closed`,
                block('cutTo', '[VIEW] 切到相机 [CAMERA] 过渡 [SECONDS] 秒', '[VIEW] switch to camera [CAMERA] over [SECONDS] secs', {VIEW, CAMERA, SECONDS}, {compile: undefined}),
                block('giveBack', '[VIEW] 归还相机 [CAMERA] 过渡 [SECONDS] 秒', '[VIEW] release camera [CAMERA] over [SECONDS] secs', {VIEW, CAMERA, SECONDS}, {
                    compile: undefined, tooltip: tr('回到切过来之前的那个相机。', 'Goes back to the camera used before.')
                }),
                block('setCamera', '把相机 [CAMERA] 的 [PROP] 设为 [VALUE]', 'set camera [CAMERA] [PROP] to [VALUE]', {CAMERA, PROP: menu('rigProps', 'zoom'), VALUE: number(100)}),
                block('target', '相机 [CAMERA] [MODE] 目标 [TARGET] 权重 [WEIGHT]', 'camera [CAMERA] [MODE] target [TARGET] weight [WEIGHT]',
                    {CAMERA, MODE: menu('targetModes', 'add'), TARGET: menu('actors', '_myself_'), WEIGHT: number(1)}, {
                        tooltip: tr('多个目标取加权中心。设了自动缩放的上限后，会缩放到都看得见。', 'Follows the weighted centre. Set an auto zoom max to keep every target in view.')
                    }),
                {
                    opcode: 'whenCut', blockType: BlockType.HAT, isEdgeActivated: false,
                    text: tr('当 [VIEW] 切到相机 [CAMERA_NAME]', 'when [VIEW] switches to camera [CAMERA_NAME]'),
                    arguments: {VIEW: {type: ArgumentType.STRING, menu: 'viewsHat', defaultValue: MAIN}, CAMERA_NAME: {type: ArgumentType.CCW_HAT_PARAMETER}}
                },

                `---${tr('画面', 'Views')}|fold-closed`,
                block('split', '分屏 [KIND] 相机 [A] [B] [EXPAND]', 'split screen [KIND] cameras [A] [B] [EXPAND]',
                    {KIND: menu('splits', 'left'), A: text(tr('玩家1', 'Player1')), B: text(tr('玩家2', 'Player2'))},
                    {expandable: {slot: [{name: 'C', ...text(tr('玩家3', 'Player3'))}], min: 0, start: 0, max: 2}}),
                block('addView', '新建画面 [SCREEN] 显示相机 [CAMERA] 放在 x [X] y [Y] 宽 [W] 高 [H]', 'new view [SCREEN] showing camera [CAMERA] at x [X] y [Y] width [W] height [H]',
                    {SCREEN, CAMERA, X: number(160), Y: number(110), W: number(120), H: number(120)}, {layout: {summary: tr('新建画面', 'New view'), summaryInput: 'SCREEN', rows: [{before: 'X'}]},
                        tooltip: tr('填写画面名称，其他画面积木用这个名称引用它。同名时更新已有画面；留空时作用于主画面。',
                            'Name the view to refer to it in other view blocks. An existing name updates that view; an empty name affects the main view.')}),
                block('shape', '把画面 [SCREEN] 的形状设为 [SHAPE] [EXPAND]', 'set view [SCREEN] shape to [SHAPE] [EXPAND]', {SCREEN, SHAPE: menu('shapes', 'circle')}, {
                    expandable: {slot: [{name: 'ARG', ...text('6')}], min: 0, start: 0, max: 1},
                    tooltip: tr('加号里：正多边形和星形填边数，自定义多边形填一串 x,y（0 到 100，左上角起），造型填造型名。',
                        'Use +: side count for polygons and stars, a list of x,y pairs (0-100 from the top left) for a custom shape, or a costume name.')
                }),
                block('setView', '把画面 [SCREEN] 的 [PROP] 设为 [VALUE]', 'set view [SCREEN] [PROP] to [VALUE]', {SCREEN, PROP: menu('viewProps', 'opacity'), VALUE: text('80')}),
                block('see', '画面 [SCREEN] [MODE] [TARGET]', 'view [SCREEN] [MODE] [TARGET]', {SCREEN, MODE: menu('seeModes', 'only'), TARGET: menu('actors', '_myself_')}, {
                    tooltip: tr('同一个画面可以用好几次，名单会累加。', 'Use it several times to add more sprites to the list.')
                }),
                block('removeView', '移除画面 [SCREEN]', 'remove view [SCREEN]', {SCREEN}),

                `---${tr('读数', 'Readings')}|fold-closed`,
                block('reading', '镜头的 [PROP]', 'camera [PROP]', {PROP: menu('readings', 'x')}, reporter),
                block('mouse', '鼠标在世界里的 [AXIS]', 'mouse [AXIS] in the world', {AXIS: menu('axes', 'x')}, {
                    ...reporter, tooltip: tr('自动认出鼠标停在哪个画面上。「鼠标的 x 坐标」仍是屏幕坐标。', 'Knows which view the mouse is over. "mouse x" stays in screen coordinates.')
                }),
                block('convert', 'x [X] y [Y] 换成 [SPACE] 坐标的 [AXIS]', 'x [X] y [Y] as [SPACE] [AXIS]', {X: number(0), Y: number(0), SPACE: menu('spaces', 'world'), AXIS: menu('axes', 'x')}, reporter),
                block('ground', 'x [X] y [Y] 的地面高度', 'ground height at x [X] y [Y]', {X: number(0), Y: number(0)}, reporter),
                block('inView', '[TARGET] 在画面里？', '[TARGET] in view?', {TARGET: menu('actors', '_myself_')}, {blockType: BlockType.BOOLEAN, disableMonitor: true})
            ],
            menus: this._menus(tr)
        };
    }

    _menus (tr) {
        const fixed = items => ({acceptReporters: false, items: items.map(([value, cn, en]) => ({value, text: tr(cn, en)}))});
        const typed = items => ({acceptReporters: true, isTypeable: true, items});
        return {
            actors: typed('actorMenu'), areas: typed('areaMenu'), views: typed('viewMenu'),
            viewsHat: {acceptReporters: false, items: 'viewMenu'},
            // 可展开的参数段里，菜单要能放进积木
            rigProps: {...fixed(RIG_PROPS), acceptReporters: true}, viewProps: fixed(VIEW_PROPS),
            cameraPropertyActions: fixed([['set', '设为', 'to'], ['add', '增加', 'by']]),
            depthProps: {...fixed(DEPTH_PROPS), acceptReporters: true},
            eased: fixed([['zoom', '缩放', 'zoom'], ['rotation', '旋转', 'rotation'], ['offsetX', '横向偏移', 'offset x'], ['offsetY', '竖向偏移', 'offset y'],
                ['tilt', '俯仰', 'tilt'], ['fov', '视野', 'field of view'], ['blur', '远近虚化', 'depth blur'], ['mist', '远处的雾', 'distance fog'], ['fade', '遮挡时变透', 'fade when blocking']]),
            poses: fixed([['stand', '立着', 'stand up'], ['lie', '贴在地面上', 'lie on the ground'], ['solid', '用立体造型', 'use my solid shape'], ['fly', '悬空，不跟地面起伏', 'float, ignoring the ground']]),
            details: fixed([['auto', '自动', 'automatic'], ['0', '流畅', 'smooth'], ['1', '均衡', 'balanced'], ['2', '精细', 'fine']]),
            layers: fixed([['world', '跟着世界', 'follow the world'], ['screen', '固定在屏幕', 'stay on screen'], ['custom', '自定义比例', 'use custom ratios']]),
            targetModes: fixed([['add', '加入', 'add'], ['remove', '移除', 'remove']]),
            splits: fixed([['left', '左右', 'side by side'], ['top', '上下', 'top and bottom'], ['merge', '会合并', 'merging'], ['off', '关闭', 'off']]),
            shapes: fixed([['rect', '矩形', 'rectangle'], ['round', '圆角矩形', 'rounded rectangle'], ['circle', '圆形', 'circle'],
                ['regular', '正多边形', 'regular polygon'], ['star', '星形', 'star'], ['points', '自定义多边形', 'custom polygon'], ['costume', '我的造型', 'my costume']]),
            seeModes: fixed([['only', '只显示', 'shows only'], ['not', '不显示', 'hides'], ['all', '全部显示', 'shows all']]),
            readings: fixed([['x', 'x', 'x'], ['y', 'y', 'y'], ['zoom', '缩放', 'zoom'], ['rotation', '旋转', 'rotation'], ['left', '左边', 'left edge'],
                ['right', '右边', 'right edge'], ['bottom', '下边', 'bottom edge'], ['top', '上边', 'top edge'], ['camera', '相机名字', 'camera name'], ['tilt', '俯仰', 'tilt']]),
            axes: fixed([['x', 'x', 'x'], ['y', 'y', 'y']]),
            spaces: fixed([['world', '世界', 'world'], ['screen', '屏幕', 'screen']])
        };
    }

    // ---- 菜单

    _sprites () {
        return this.runtime.targets.filter(target => target.isOriginal && !target.isStage).map(target => {
            const name = target.getName();
            const value = nameToken(name);
            return {text: name, value};
        });
    }

    actorMenu () {
        return [{text: this.tr('我', 'myself'), value: '_myself_'}, {text: this.tr('没有', 'nothing'), value: '_none_'}, ...this._sprites()];
    }

    areaMenu () {
        return [{text: this.tr('当前地图', 'current map'), value: '_map_'}, {text: this.tr('不限制', 'no limit'), value: '_none_'}, ...this._sprites()];
    }

    viewMenu () {
        const names = [...this.camera.screens.keys()].filter(name => name !== MAIN && !name.startsWith('分屏'));
        return [{text: this.tr('主画面', 'main view'), value: MAIN}, ...names];
    }

    // ---- 跟随

    _find (value, util) {
        if (value === '_none_' || value === '') return null;
        if (value === '_myself_') return util.target;
        return this.runtime.resolveGandiTarget(value, util.target);
    }

    _setRig (rig, key, value) {
        const prop = RIG_PROPS.find(([name]) => name === key);
        if (!prop) return;
        rig.moves.delete(key);
        rig[key] = (prop[3] || same)(Cast.toNumber(value));
    }

    follow (args, util) {
        const rig = this.camera.current();
        for (const [key, value] of this._pairs(args)) this._setRig(rig, key, value);
        this.camera.follow(rig, this._find(args.TARGET, util));
    }

    /** 可展开的「KEY = VALUE」。 */
    _pairs (args) {
        return expandedSlots(args, ['KEY', 'VALUE']).map(({KEY, VALUE}) => [String(KEY), VALUE]);
    }

    _wait (util, seconds, start) {
        if (util.stackFrame.timer) {
            if (util.stackFrame.timer.timeElapsed() < util.stackFrame.duration) util.yield();
            return;
        }
        start();
        if (!(seconds > 0)) return;
        util.stackFrame.timer = new Timer(util.nowObj);
        util.stackFrame.timer.start();
        util.stackFrame.duration = seconds * 1000;
        util.yield();
    }

    moveTo (args, util) {
        const seconds = Cast.toNumber(args.SECONDS);
        this._wait(util, seconds, () => {
            const rig = this.camera.current();
            // 从画面此刻在的地方走，目标偏移算进去
            rig.targets = [];
            rig.x = rig.view.x - rig.offsetX;
            rig.y = rig.view.y - rig.offsetY;
            rig.ease('x', Cast.toNumber(args.X), seconds);
            rig.ease('y', Cast.toNumber(args.Y), seconds);
        });
    }

    setPosition (args) {
        const rig = this.camera.current();
        rig.targets = [];
        rig.ease('x', Cast.toNumber(args.X), 0);
        rig.ease('y', Cast.toNumber(args.Y), 0);
    }

    cameraProperty (args) {
        const rig = this.camera.current();
        const prop = RIG_PROPS.find(([name]) => name === args.PROP);
        if (!prop) return;
        const value = Cast.toNumber(args.VALUE);
        if (args.ACTION !== 'add') {
            this._setRig(rig, args.PROP, value);
            return;
        }
        const internalDelta = (prop[3] || same)(value);
        const target = rig[args.PROP] + internalDelta;
        this._setRig(rig, args.PROP, (prop[4] || same)(target));
    }

    // G 相机的方向以 90 度为正，顺时针递增。旧 rotation 是画面旋转量，符号相反。
    // 用相机本身的值，避免同一帧多次转动时读到上一帧的画面。
    rotateCW (args) {
        const rig = this.camera.current();
        const delta = Cast.toNumber(args.VAL);
        this._setRig(rig, 'rotation', rig.rotation - delta);
    }

    setDirection (args) {
        this._setRig(this.camera.current(), 'rotation', 90 - Cast.toNumber(args.VAL));
    }

    getDirection () {
        const rig = this.camera.active && this.camera.screens.get(MAIN)?.pick();
        return rig ? 90 - rig.rotation : 90;
    }

    change (args, util) {
        const seconds = Cast.toNumber(args.SECONDS);
        this._wait(util, seconds, () => {
            const prop = RIG_PROPS.find(([name]) => name === args.PROP);
            if (prop) this.camera.current().ease(args.PROP, (prop[3] || same)(Cast.toNumber(args.VALUE)), seconds);
        });
    }

    lean (args, util) {
        this.change({SECONDS: args.SECONDS, PROP: 'tilt', VALUE: args.TILT}, util);
    }

    pose (args, util) {
        this.camera.figures.pose(util.target, args.POSE);
        this.camera._wake();
    }

    lift (args, util) {
        this.camera.figures.lift(util.target, Cast.toNumber(args.HEIGHT));
        this.camera._wake();
    }

    ground (args) {
        const {renderer} = this.runtime;
        return renderer && renderer.groundAt ? renderer.groundAt(Cast.toNumber(args.X), Cast.toNumber(args.Y)) : 0;
    }

    detail (args) {
        const {renderer} = this.runtime;
        if (renderer && 'detail' in renderer) renderer.detail = args.DETAIL === 'auto' ? null : Number(args.DETAIL);
    }

    limit (args, util) {
        const rig = this.camera.current();
        const {tilemaps, renderer} = this.runtime;
        rig.limit = null;
        if (args.AREA === '_none_' || !renderer) return;
        const target = args.AREA === '_map_' ? tilemaps && tilemaps.targetFor(util.target) : this._find(args.AREA, util);
        if (!target || target.drawableID === null) return;
        const layers = target.tilemapState ? target.tilemapState.entries.map(entry => entry.drawableID) : [target.drawableID];
        const boxes = layers.map(id => renderer.getBounds(id)).filter(box => box && box.right > box.left);
        if (boxes.length === 0) return;
        rig.limit = [
            Math.min(...boxes.map(box => box.left)), Math.min(...boxes.map(box => box.bottom)),
            Math.max(...boxes.map(box => box.right)), Math.max(...boxes.map(box => box.top))
        ];
    }

    punch (args) {
        this.camera.punch(Cast.toNumber(args.AMOUNT) / 100);
    }

    stick (args, util) {
        if (args.LAYER === 'world') {
            // 背景默认是固定的，要它跟着世界就明说
            if (util.target.isStage) {
                this.camera.setDepth(util.target, {moveX: 1, moveY: 1, lens: 1});
                return;
            }
            this.camera.setDepth(util.target, null);
            return;
        }
        const still = args.LAYER === 'screen';
        // 背景固定时仍在每个画面的最后面，不能盖到上面去
        const spec = still ? {moveX: 0, moveY: 0, lens: 0, screen: !util.target.isStage} : {moveX: 0.3, moveY: 0.3, lens: 1};
        for (const [key, value] of this._pairs(args)) {
            const prop = DEPTH_PROPS.find(([name]) => name === key);
            if (prop) spec[key] = (prop[3] || same)(key.startsWith('loop') ? Cast.toBoolean(value) : Cast.toNumber(value));
        }
        this.camera.setDepth(util.target, spec);
    }

    // ---- 多个相机

    _view (value) {
        const name = String(value).trim();
        return name === '' ? MAIN : name;
    }

    cutTo (args, util) {
        const seconds = Cast.toNumber(args.SECONDS);
        this._wait(util, seconds, () => this.camera.use(this._view(args.VIEW), this.camera.rig(args.CAMERA), seconds));
    }

    giveBack (args, util) {
        const seconds = Cast.toNumber(args.SECONDS);
        this._wait(util, seconds, () => this.camera.giveBack(this._view(args.VIEW), this.camera.rig(args.CAMERA), seconds));
    }

    setCamera (args) {
        this._setRig(this.camera.rig(args.CAMERA), args.PROP, args.VALUE);
    }

    target (args, util) {
        const target = this._find(args.TARGET, util);
        const rig = this.camera.rig(args.CAMERA);
        if (!target) return;
        if (args.MODE === 'remove') this.camera.removeTarget(rig, target);
        else this.camera.addTarget(rig, target, Math.max(0, Cast.toNumber(args.WEIGHT)));
    }

    whenCut (args, util) {
        const event = util.thread.hatParam && util.thread.hatParam.gandiCamera;
        if (!event || this._view(args.VIEW) !== event.view) return false;
        util.thread.hatParam = {...util.thread.hatParam, CAMERA_NAME: event.camera};
        return true;
    }

    // ---- 画面

    split (args) {
        const names = [args.A, args.B, ...expandedValues(args, 'C')];
        this.camera.split(args.KIND, args.KIND === 'off' ? [] : names.map(name => this.camera.rig(name)));
    }

    addView (args) {
        const name = this._view(args.SCREEN);
        const known = this.camera.active && this.camera.screens.get(name);
        const screen = this.camera.screen(name);
        Object.assign(screen, {
            x: Cast.toNumber(args.X), y: Cast.toNumber(args.Y), w: Math.max(1, Cast.toNumber(args.W)), h: Math.max(1, Cast.toNumber(args.H))
        });
        const rig = this.camera.rig(args.CAMERA);
        if (!known || !screen.requests.some(request => request.rig === rig)) this.camera.use(name, rig, 0);
    }

    shape (args, util) {
        const screen = this.camera.screen(this._view(args.SCREEN));
        const [extra = null] = expandedValues(args, 'ARG');
        const sides = Math.max(3, Math.min(64, Math.round(Cast.toNumber(extra)) || (args.SHAPE === 'star' ? 5 : 6)));
        const around = (count, reach) => Array.from({length: count}, (_, i) => {
            const angle = -Math.PI / 2 + i * Math.PI * 2 / count;
            return [0.5 + reach(i) * Math.cos(angle), 0.5 + reach(i) * Math.sin(angle)];
        });
        Object.assign(screen, {shape: 'rect', points: null, radius: 0, maskOf: null});
        switch (args.SHAPE) {
        case 'round':
            screen.radius = Math.max(0, extra === null ? 16 : Cast.toNumber(extra));
            break;
        case 'circle':
            screen.shape = 'circle';
            break;
        case 'regular':
            Object.assign(screen, {shape: 'polygon', points: around(sides, () => 0.5)});
            break;
        case 'star':
            Object.assign(screen, {shape: 'polygon', points: around(sides * 2, i => (i % 2 ? 0.22 : 0.5))});
            break;
        case 'points': {
            const numbers = String(extra || '').split(/[\s,，;；]+/).filter(Boolean).map(Number);
            const points = [];
            for (let i = 0; i + 1 < numbers.length; i += 2) points.push([numbers[i] / 100, numbers[i + 1] / 100]);
            if (points.length >= 3 && points.flat().every(Number.isFinite)) Object.assign(screen, {shape: 'polygon', points});
            break;
        }
        case 'costume':
            Object.assign(screen, {shape: 'costume', maskOf: {target: util.target, name: extra === null ? util.target.getCurrentCostume().name : String(extra)}});
        }
    }

    setView (args) {
        const prop = VIEW_PROPS.find(([name]) => name === args.PROP);
        if (!prop) return;
        const [key, , , convert = same, , raw] = prop;
        this.camera.screen(this._view(args.SCREEN))[key] = convert(raw ? Cast.toString(args.VALUE) : Cast.toNumber(args.VALUE));
    }

    see (args, util) {
        const screen = this.camera.screen(this._view(args.SCREEN));
        const self = util.target;
        const wanted = String(args.TARGET);
        if (args.MODE === 'all') {
            screen.sees = null;
            return;
        }
        // 同一种模式接着往名单里加，换了模式重新记
        const same = screen.sees && screen.sees.mode === args.MODE;
        const list = same ? screen.sees.list : new Map();
        const mine = wanted === '_myself_';
        list.set(mine ? self : wanted, target => (mine ? target === self : this.runtime.matchesGandiTarget(target, wanted, self)));
        screen.sees = {mode: args.MODE, list, test: target => [...list.values()].some(test => test(target))};
    }

    removeView (args) {
        this.camera.removeScreen(this._view(args.SCREEN));
    }

    // ---- 读数

    reading (args) {
        const {camera} = this;
        const main = camera.active && camera.screens.get(MAIN);
        const edge = {left: 0, bottom: 1, right: 2, top: 3}[args.PROP];
        if (edge !== undefined) return camera.bounds()[edge];
        if (args.PROP === 'camera') return main && main.live ? main.live.name : MAIN;
        const view = main ? main.still : {x: 0, y: 0, zoom: 1, rotation: 0};
        return args.PROP === 'zoom' ? view.zoom * 100 : view[args.PROP] || 0;
    }

    mouse (args) {
        const {mouse} = this.runtime.ioDevices;
        const spot = this.camera.toWorld(mouse.getScratchX(), mouse.getScratchY());
        return args.AXIS === 'y' ? spot.y : spot.x;
    }

    convert (args) {
        const x = Cast.toNumber(args.X);
        const y = Cast.toNumber(args.Y);
        const spot = this.camera.toWorld(x, y);
        const [cx, cy] = args.SPACE === 'screen' ? this.camera.toScreen(x, y) : [spot.x, spot.y];
        return args.AXIS === 'y' ? cy : cx;
    }

    inView (args, util) {
        const target = this._find(args.TARGET, util);
        const {renderer} = this.runtime;
        if (!target || !target.visible || !renderer || target.drawableID === null) return false;
        if (this.camera.active && this.camera.screens.get(MAIN).still.tilt > 0) {
            const [x, y] = this.camera.toScreen(target.x, target.y);
            const [width, height] = renderer.getNativeSize();
            return Math.abs(x) <= width / 2 && Math.abs(y) <= height / 2;
        }
        const [left, bottom, right, top] = this.camera.bounds();
        const box = renderer.getBounds(target.drawableID);
        return box.right > left && box.left < right && box.top > bottom && box.bottom < top;
    }
}

module.exports = GandiCamera;
