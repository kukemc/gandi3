// 前后遮挡（深度排序）：斜俯视里画面越靠下的东西离镜头越近，要盖在上面的东西前面。人走到树下方就挡住
// 树干，走到树上方就被树冠挡住。
//
// 每帧脚本和物理都走完以后，把参与的角色按画面底边（加上各自的偏移）从上到下排，重新分配它们在绘制表
// 里**原来就占着的那些位置**：不参与的角色（界面、背景、天空）一格都不动，所以作品里别的图层安排照旧
// 有效。只改画面上的前后，不改积木读到的「图层」编号。
//
// 谁参与：
// - 斜俯视世界里的物理物体，身体的「前后遮挡」开着（默认开）；
// - 用积木「把我的前后遮挡设为 开」加进来的任何角色，不管有没有物理、世界是什么视角。
//   积木设的优先：物理物体也能用它关掉或者改偏移。克隆体继承本体的设置。

export class DepthSorter {
    constructor(controller) {
        this.controller = controller;
        this.runtime = controller.runtime;
        // target → {on, offset}：积木设的
        this.explicit = new WeakMap();
        this.box = null;
        this.participants = [];
        this.slots = [];
    }
    set(target, on, offset) {
        this.explicit.set(target, {on: !!on, offset: Number(offset) || 0});
    }
    /** 撤掉单独给它设的：回到「看身体和世界视角」。 */
    clear(target) {
        this.explicit.delete(target);
    }
    /** 这个角色现在参不参与（积木读数用）。 */
    isOn(target) {
        return this.settingOf(target) !== null;
    }
    /** 克隆体继承本体用积木设的前后遮挡。 */
    inherit(target, source) {
        const own = source && this.explicit.get(source);
        if (own) this.explicit.set(target, {...own});
    }
    /** 这个角色参不参与、偏移多少；不参与返回 null。 */
    settingOf(target) {
        const own = this.explicit.get(target);
        if (own) return own.on ? own.offset : null;
        const entry = this.controller.targets.get(target.id);
        if (!entry?.record) return null;
        const c = entry.record.config,
            world = this.controller.worlds.get(c.world);
        if (world?.config.view !== 'oblique' || !c.depthSort) return null;
        return c.depthOffset;
    }
    sort() {
        const renderer = this.runtime.renderer;
        if (!renderer?._drawList) return;
        const list = renderer._drawList,
            items = this.participants,
            // 每帧每个参与者一个小对象是这一步最大的开销：对象留在池里复用，items 只是这一帧用到的那几个
            pool = this.pool || (this.pool = []);
        items.length = 0;
        for (const target of this.runtime.targets) {
            if (target.isStage || target.drawableID === undefined || target.drawableID === null) continue;
            const offset = this.settingOf(target);
            if (offset === null) continue;
            const drawable = renderer._allDrawables[target.drawableID];
            if (!drawable) continue;
            const index = renderer.getDrawableOrder(target.drawableID);
            if (index < 0) continue;
            this.box = drawable.getAABB(this.box);
            const item = pool[items.length] || (pool[items.length] = {id: 0, key: 0, index: 0});
            item.id = target.drawableID;
            item.key = this.box.bottom + offset;
            item.index = index;
            items.push(item);
        }
        if (items.length < 2) return;
        // 原来占着的位置，从后到前
        const slots = this.slots;
        slots.length = 0;
        for (const item of items) slots.push(item.index);
        slots.sort((a, b) => a - b);
        // 底边越高（越靠画面上方）越靠后；一样高按原来的前后，不然并排站着的两个人会来回闪
        items.sort((a, b) => b.key - a.key || a.index - b.index);
        let changed = false;
        for (let k = 0; k < items.length; k++)
            if (list[slots[k]] !== items[k].id) {
                list[slots[k]] = items[k].id;
                changed = true;
            }
        if (changed) renderer.dirty = true;
    }
}
