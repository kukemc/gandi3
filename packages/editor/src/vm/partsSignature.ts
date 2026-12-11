/**
 * 逐项比较的「变没变」签名。
 *
 * targetsUpdate 作品一跑起来每帧来一次，订阅它的几处都要判断「名单 / 名字 / 文件夹有没有变」。
 * 以前是把几百个名字 `join` 成一长串再和上一次比：每帧建一条几十 KB 的新字符串、再整条哈希比较，
 * 在角色多的作品里是编辑器每帧最大的一笔。这里改成往一个复用的数组里逐项放、逐项 `===` 比：
 * 名字本来就是 VM 里同一个字符串对象，比较只是比指针，也不再分配。
 *
 * 比原来更严格一点：拼接时 `['ab', 'c']` 和 `['a', 'bc']` 会被当成一样，逐项比不会。
 */
export class PartsSignature {
    private prev: unknown[] = [];
    private next: unknown[] = [];
    private n = 0;
    /** 下一次 commit 一定算「变了」：第一次、或者上一次没拼出来。 */
    private stale = true;

    /** 开始拼这一次的签名。 */
    begin(): void {
        this.n = 0;
    }

    add(value: unknown): void {
        this.next[this.n++] = value;
    }

    /** 拼不出来（中途抛了）：当它变了，下一次也照变了算。 */
    invalidate(): void {
        this.stale = true;
    }

    /**
     * 和上一次比。
     *
     * @returns 变了（或第一次）就记下这一次并返回 true；一样返回 false
     */
    commit(): boolean {
        const {prev, next, n} = this;
        next.length = n;
        let same = !this.stale && prev.length === n;
        for (let i = 0; same && i < n; i++) {
            same = prev[i] === next[i];
        }
        if (same) {
            return false;
        }
        this.stale = false;
        this.prev = next;
        this.next = prev;
        return true;
    }
}
