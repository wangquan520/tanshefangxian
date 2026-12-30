/**
 * ObjectPool —— 通用对象池（纯 TS，不依赖 'cc'，可在 Node 中单测）
 *
 * 对应 sign.md 10.3「怪物和子弹采用对象池，避免大量创建和销毁节点」。
 * 组件层（Enemy.ts / Bullet.ts）用它复用节点：acquire 时优先取空闲对象，没有才 create；
 * release 时回调 reset 后放回空闲列表（可设上限，超出上限交由 onDispose 销毁）。
 */

export interface ObjectPoolOptions<T> {
    /** 创建新对象（工厂） */
    create: () => T;
    /** 取出时的重置/激活回调（如：显示节点、重置血量/贴图） */
    reset?: (item: T) => void;
    /** 回收时的重置/隐藏回调（如：隐藏节点、停止动画） */
    onRelease?: (item: T) => void;
    /** 超出 maxIdle 被丢弃时的销毁回调（如：destroy 节点） */
    onDispose?: (item: T) => void;
    /** 空闲池上限，缺省 Infinity；设 0 表示不保留空闲对象（即每次都新建并 dispose） */
    maxIdle?: number;
}

export class ObjectPool<T> {
    private readonly idle: T[] = [];
    private readonly createFn: () => T;
    private readonly resetFn?: (item: T) => void;
    private readonly releaseFn?: (item: T) => void;
    private readonly disposeFn?: (item: T) => void;
    private readonly maxIdle: number;
    /** 统计：累计新建数量 */
    private createdCount = 0;
    /** 统计：当前借出（在用）数量 */
    private activeCount = 0;

    constructor(options: ObjectPoolOptions<T>) {
        this.createFn = options.create;
        this.resetFn = options.reset;
        this.releaseFn = options.onRelease;
        this.disposeFn = options.onDispose;
        const maxIdle = options.maxIdle;
        this.maxIdle = typeof maxIdle === 'number' && Number.isFinite(maxIdle) && maxIdle >= 0 ? Math.floor(maxIdle) : Infinity;
    }

    /** 取出一个对象：优先复用空闲对象，否则新建 */
    acquire(): T {
        let item: T;
        if (this.idle.length > 0) {
            item = this.idle.pop() as T;
        } else {
            item = this.createFn();
            this.createdCount++;
        }
        this.activeCount++;
        if (this.resetFn) {
            this.resetFn(item);
        }
        return item;
    }

    /** 归还对象：调用 onRelease，若空闲池未满则缓存，否则调用 onDispose */
    release(item: T): void {
        if (item === undefined || item === null) {
            return;
        }
        if (this.activeCount > 0) {
            this.activeCount--;
        }
        if (this.releaseFn) {
            this.releaseFn(item);
        }
        if (this.idle.length < this.maxIdle) {
            this.idle.push(item);
        } else if (this.disposeFn) {
            this.disposeFn(item);
        }
    }

    /** 归还多个对象（遍历拷贝，回调里修改池不影响本次归还） */
    releaseAll(items: readonly T[]): void {
        for (const item of items) {
            this.release(item);
        }
    }

    /** 当前空闲对象数量 */
    getIdleCount(): number {
        return this.idle.length;
    }

    /** 当前借出（在用）对象数量 */
    getActiveCount(): number {
        return this.activeCount;
    }

    /** 累计新建对象数量（用于验证“对象池复用”是否生效） */
    getCreatedCount(): number {
        return this.createdCount;
    }

    /** 遍历当前空闲（idle）对象（供资源就绪后刷新缓存，如 Enemy/Bullet.refreshProvider） */
    forEachIdle(cb: (item: T) => void): void {
        // 拷贝后遍历：防止回调内 release/acquire 修改 idle 数组导致跳过或重复
        for (const item of this.idle.slice()) {
            cb(item);
        }
    }

    /** 销毁全部空闲对象（不触碰在用对象） */
    clear(): void {
        const items = this.idle.splice(0, this.idle.length);
        if (this.disposeFn) {
            for (const item of items) {
                this.disposeFn(item);
            }
        }
    }
}
