import {BitmapSession} from '../ui/session';
import {BitmapDoc} from '../model/doc';
import {merge, sameDoc, snapshot} from '../model/merge';
import type {Box} from '../model/surface';
import {Costume, RESOLUTION, encode, encodeNow, openCostume, sheetArea, shoot} from './costume';
import {canEdit, inCollab} from '@/collab/session';
import {t} from '@/i18n/core';
import {presetShare} from '@/library/session';
import {onCollabActive} from '@/collab/surfaces';
import {askChoice} from '@/ui/askChoice';
import {toast} from '@/ui/toast';
import {engine, targetById} from '@/vm/engine';

/**
 * 把会话里的画面写回造型：停手后自动存，边画边让舞台跟着变，别处改了这张造型时处理冲突。
 */

const SETTLE_MS = 500;
const PREVIEW_MS = 120;

/**
 * 多人同画：几次保存的样子，按资源 id 记着，合并时拿来当共同的起点。
 *
 * 每份保存里写着自己合进过哪几次（doc.seen）。收到别人的保存时，两边都见过的最近一次就是起点；
 * 已经合进来过的那份是旧消息，不理。
 */
const KEEP_POINTS = 24;
/** 太大的画记得少一点：块是共用的，可每一步画过的地方都要多留一份。 */
const SEEN = 24;

export interface Where {
    targetId: string;
    costumeId: string;
}

export class Keeper {
    readonly where: Where;
    readonly session: BitmapSession;
    /** 造型现在是哪份资源；和它对不上就是别处改过。 */
    assetId: string | null;
    private saved: number;
    private share: 'all' | 'fork' | null;
    private asking = false;
    private writing = false;
    private timer = 0;
    private turn = 0;
    private shownAt = 0;
    private showTimer = 0;
    private cost = 0;
    private gone = false;
    /** 瓦片集的图占哪一块，连同那时画布多大。 */
    private sheet: {area: Box; width: number; height: number} | null = null;
    private readonly onOutside: () => void;
    private readonly points = new Map<string, BitmapDoc>();
    /** 我手上这份里合进过哪几次保存，新的在前。 */
    private seen: string[] = [];
    /** 排着队等合进来的保存。 */
    private queue: Promise<void> = Promise.resolve();
    private readonly stop: () => void;

    /** onOutside：造型在别处被换掉或删掉了，界面该重新打开。 */
    constructor (where: Where, session: BitmapSession, assetId: string | null, onOutside: () => void) {
        this.where = where;
        this.session = session;
        this.assetId = assetId;
        this.saved = session.art;
        this.share = presetShare.take(where.costumeId);
        this.onOutside = onOutside;
        this.pin();
        const unwatch = session.onState(() => this.changed());
        const {runtime} = engine.vm;
        const outside = (targetId: string, change: unknown): void => this.outside(targetId, change);
        runtime.on('TARGET_COSTUME_CHANGED', outside);
        // 别人的保存进来时 VM 整个换掉造型记录，只发 targetsUpdate。
        const swapped = (): void => {
            const now = this.costume?.assetId;
            if (inCollab() && now && now !== this.assetId && !this.writing) {
                this.receive();
            }
        };
        engine.vm.on('targetsUpdate', swapped);
        const joined = onCollabActive(() => this.join());
        this.join();
        this.stop = () => {
            unwatch();
            joined();
            engine.vm.off('targetsUpdate', swapped);
            runtime.off('TARGET_COSTUME_CHANGED', outside);
        };
    }

    private pin (): void {
        const {doc} = this.session.state;
        const area = this.costume && sheetArea(targetById(this.where.targetId), this.costume, doc);
        this.sheet = area && {area, width: doc.width, height: doc.height};
        // 往左、往上扩大会让每块瓦片换号。
        this.session.fixed = Boolean(area);
    }

    /** 作者自己改过画布大小：整张都算图；没改过就按原来那一块。 */
    private get area (): Box | null {
        const {sheet} = this;
        const {width, height, origin = {x: 0, y: 0}} = this.session.state.doc;
        return sheet && (sheet.width === width && sheet.height === height ? sheet.area : {x: -origin.x, y: -origin.y, width, height});
    }

    private join (): void {
        this.session.share(inCollab());
        this.points.clear();
        this.seen = inCollab() && this.assetId ? [this.assetId, ...this.session.state.doc.seen ?? []].slice(0, SEEN) : [];
        if (inCollab() && this.assetId && !this.dirty) {
            this.note(this.assetId, this.session.state.doc);
        }
    }

    private note (assetId: string, doc: BitmapDoc): void {
        this.points.delete(assetId);
        this.points.set(assetId, snapshot(doc));
        while (this.points.size > KEEP_POINTS) {
            this.points.delete(this.points.keys().next().value as string);
        }
    }

    /** 造型现在的样子不是我存的：读出来，合进手上这份。 */
    private receive (): void {
        const {costume} = this;
        const assetId = costume?.assetId;
        if (!costume || !assetId) {
            return;
        }
        this.assetId = assetId;
        if (this.seen.includes(assetId)) {
            // 合过了；要是它比我手上的旧，再存一次把大家带回来。
            if (this.seen[0] !== assetId) {
                this.saved = -1;
                this.schedule();
            }
            return;
        }
        const record = {...costume};
        this.queue = this.queue.then(async () => {
            const theirs = await openCostume(record);
            await this.quiet();
            if (this.gone) {
                return;
            }
            const {session} = this;
            const mine = session.state.doc;
            const known = theirs.seen ?? [];
            const base = [...this.seen, ...known].map(id => (known.includes(id) && this.points.get(id)) || null).find(Boolean) ??
                (this.dirty ? null : mine);
            this.note(assetId, theirs);
            // 找不到共同的起点：当成两份各画各的，图层都留下，谁也不丢。
            const next = merge(base ?? {...theirs, layers: []}, mine, theirs);
            this.seen = [...new Set([assetId, ...this.seen, ...known])].slice(0, SEEN);
            session.adopt(next);
            if (sameDoc(next, theirs)) {
                this.saved = session.art;
            } else {
                // 对方那份里缺我画的：哪怕我刚存过，也可能还没发出去就被盖住了，再存一次。
                this.saved = -1;
                this.schedule();
            }
        }).catch(() => {
            // 读不出来就当是一张新图，重新打开。
            if (!this.gone && !this.dirty) {
                this.onOutside();
            }
        });
    }

    /** 等手上这一笔、这次变换落定。 */
    private async quiet (): Promise<void> {
        while (!this.gone && !this.session.settledDown) {
            // eslint-disable-next-line no-await-in-loop
            await new Promise(done => {
                window.setTimeout(done, 60);
            });
        }
    }

    /** 存盘用的那份：多人同画时写上合进过哪几次保存。 */
    private stamped (doc: BitmapDoc): BitmapDoc {
        return inCollab() ? {...doc, seen: this.seen} : doc;
    }

    get dirty (): boolean {
        return this.session.art !== this.saved;
    }

    private get costume (): Costume | null {
        const target = targetById(this.where.targetId);
        return target?.getCostumes()[target.getCostumeIndexById(this.where.costumeId)] ?? null;
    }

    private changed (): void {
        if (this.dirty && !this.timer) {
            this.ask();
            this.schedule();
        }
    }

    private schedule (): void {
        window.clearTimeout(this.timer);
        this.timer = window.setTimeout(() => {
            this.timer = 0;
            // 正画着、正变换：画面是半成品，等落定再存。
            if (this.session.gesture || this.session.state.modal || this.asking) {
                this.schedule();
            } else {
                void this.save();
            }
        }, SETTLE_MS);
    }

    /** 这张图别处也在用时问一次：全部更新，还是只改这个角色。 */
    private ask (): void {
        const libraryId = this.costume?.libraryId;
        const uses = Number(engine.vm.library?.usesOf?.(libraryId) ?? 0);
        if (this.share || this.asking || uses <= 1) {
            return;
        }
        if (inCollab()) {
            this.share = 'all';
            return;
        }
        this.asking = true;
        void askChoice(t('这张图别处还在用'), t('还有 {n} 处使用同一张图。', {n: uses - 1}), [
            {key: 'fork', label: t('仅修改此角色'), detail: t('存为独立副本，其他地方不变。'), primary: true},
            {key: 'all', label: t('全部更新'), detail: t('所有用到它的地方一起变。')}
        ], 'fork').then(key => {
            this.asking = false;
            this.share = key === 'all' ? 'all' : 'fork';
        });
    }

    private write (bytes: Uint8Array, shot: ReturnType<typeof shoot>, art: number, doc: BitmapDoc): void {
        this.writing = true;
        try {
            engine.vm.updateBitmapBytesById(
                this.where.targetId, this.where.costumeId, bytes, shot.canvas, shot.centre.x, shot.centre.y, RESOLUTION,
                {propagate: this.share === 'all'}
            );
            this.assetId = this.costume?.assetId ?? null;
            this.saved = art;
            this.pin();
            if (inCollab() && this.assetId) {
                this.seen = [this.assetId, ...this.seen].slice(0, SEEN);
                this.note(this.assetId, doc);
            }
            engine.vm.runtime.emitProjectChanged();
        } finally {
            this.writing = false;
        }
    }

    private async save (): Promise<void> {
        if (!this.dirty || !canEdit('edit.costumes')) {
            return;
        }
        const turn = ++this.turn;
        const {session} = this;
        const {art} = session;
        try {
            session.settle();
            const doc = this.stamped(snapshot(session.state.doc));
            const shot = shoot(doc, session.canvas, this.area);
            const from = this.assetId;
            const bytes = await encode(doc, shot);
            // 等编码时已经当场存过一次、会话关了、或者别人的改动进来了：这份旧的不要。
            if (turn === this.turn && this.costume && (!inCollab() || (this.assetId === from && this.costume.assetId === from))) {
                this.write(bytes, shot, art, doc);
            }
        } catch (error) {
            toast.error(t('保存失败：{message}', {message: (error as Error).message}));
        }
        if (this.dirty && turn === this.turn) {
            this.schedule();
        }
    }

    /** 当场存完。quiet：手上有做到一半的就先不存，等它落定。 */
    flush (quiet = false): void {
        const {session} = this;
        if (quiet && (session.gesture || session.state.modal)) {
            return;
        }
        window.clearTimeout(this.timer);
        this.timer = 0;
        session.finish();
        if (!this.dirty || !this.costume || !canEdit('edit.costumes')) {
            return;
        }
        this.turn++;
        if (this.asking) {
            // 还没答就要离开：分成独立副本，对别的角色没有影响。
            this.share = 'fork';
        }
        try {
            session.settle();
            const doc = this.stamped(session.state.doc);
            const shot = shoot(doc, session.canvas, this.area);
            this.write(encodeNow(doc, shot), shot, session.art, doc);
        } catch (error) {
            toast.error(t('保存失败：{message}', {message: (error as Error).message}));
        }
    }

    /** 画面刚重叠过：让舞台上的角色跟着变，不进资源、不发事件。 */
    preview (): void {
        if (this.showTimer || this.asking) {
            return;
        }
        const wait = Math.max(0, Math.max(PREVIEW_MS, this.cost * 8) - (performance.now() - this.shownAt));
        this.showTimer = window.setTimeout(() => {
            this.showTimer = 0;
            const {renderer} = engine.vm.runtime;
            const skin = this.costume?.skinId;
            if (!renderer || typeof skin !== 'number') {
                return;
            }
            const from = performance.now();
            const {canvas, centre} = shoot(this.session.state.doc, this.session.canvas, this.area);
            renderer.updateBitmapSkin(skin, canvas, RESOLUTION, [centre.x / RESOLUTION, centre.y / RESOLUTION]);
            this.shownAt = performance.now();
            this.cost = this.shownAt - from;
        }, wait);
    }

    private outside (targetId: string, change: unknown): void {
        if (this.writing || targetId !== this.where.targetId || !Array.isArray(change) || change[1] !== this.where.costumeId) {
            return;
        }
        const [op, , data] = change;
        if (op === 'delete') {
            this.saved = this.session.art;
            this.onOutside();
            return;
        }
        const assetId = data?.assetId;
        if (op !== 'update' || typeof assetId !== 'string' ||
            (assetId === this.assetId && !data?.rotationCenterOnly)) {
            return;
        }
        if (inCollab()) {
            this.receive();
        } else if (!this.dirty) {
            this.onOutside();
        } else {
            // 两边都改了：把这一处分出去，我们画的存在副本里。
            this.share = 'fork';
            engine.vm.forkCostumeUse?.(this.where.targetId, this.where.costumeId);
            this.assetId = assetId;
            toast.info(t('这张图在别处被修改，已改为独立副本'));
        }
    }

    dispose (): void {
        this.flush();
        this.gone = true;
        this.session.focus(null);
        this.turn++;
        window.clearTimeout(this.showTimer);
        this.showTimer = 0;
        this.stop();
    }
}
