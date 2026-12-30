/**
 * EventManager —— 纯 TS 事件总线（不依赖 'cc'，可在 Node 中单测）
 *
 * 用途：战斗逻辑、UI、平台层之间的解耦通信（sign.md 10.3「战斗逻辑与 UI 分离」）。
 * 特性：
 *  - 泛型事件映射 GameEvents，on/emit 具备参数类型检查；
 *  - 监听器抛异常时会被 try/catch 捕获并 console.error，不影响其余监听器；
 *  - emit 遍历的是监听器数组的拷贝，回调中 on/off/once 不会导致遍历错乱；
 *  - once 监听器在触发前即移除，保证只触发一次（即使回调内抛错）。
 */

/** 游戏事件载荷映射（key 为事件名，value 为参数元组） */
export interface GameEvents {
    /** 新一波开始：(波次序号 1-based, 总波数) */
    waveStart: [waveIndex: number, totalWaves: number];
    /** 一波结束（所有怪物被清空或阵亡）：(波次序号 1-based) */
    waveEnd: [waveIndex: number];
    /** 敌人被击杀：(敌人类型, 位置 x, 位置 y, 实际金币, 连击奖励金币) */
    enemyKilled: [enemyType: string, x: number, y: number, gold: number, comboBonusGold?: number];
    /** 敌人抵达终点：(敌人类型, 扣除的防线生命) */
    enemyReachedEnd: [enemyType: string, damage: number];
    /** 炮塔发射子弹：(子弹标识, 位置 x, 位置 y, 方向角弧度) */
    bulletFired: [bulletId: number, x: number, y: number, angleRad: number];
    /** 子弹被反射镜反弹：(子弹标识, 镜面索引, 反弹后剩余次数) */
    bulletReflected: [bulletId: number, mirrorIndex: number, remainingBounces: number];
    /** 子弹命中敌人：(子弹标识, 敌人标识, 伤害值, 是否暴击) */
    bulletHit: [bulletId: number, enemyId: number, damage: number, isCrit: boolean];
    /** 连击数变化：(当前连击数, 是否达到里程碑倍率) */
    comboChanged: [combo: number, milestone: boolean];
    /** 玩家选择技能：(技能 id, 选择后等级) */
    skillChosen: [skillId: string, level: number];
    /** 金币变化：(当前金币, 变化量) */
    goldChanged: [gold: number, delta: number];
    /** 防线生命变化：(当前生命, 变化量) */
    lifeChanged: [life: number, delta: number];
    /** 关卡胜利：(关卡编号, 奖励金币) */
    battleWin: [level: number, rewardGold: number];
    /** 关卡失败：(关卡编号, 已到达波次) */
    battleLose: [level: number, waveIndex: number];
    /** 暂停状态变化：(是否暂停) */
    pauseChanged: [paused: boolean];
    /** 游戏状态变化：(旧状态, 新状态) */
    gameStateChanged: [from: GameState, to: GameState];
}

/** 游戏主状态枚举（字符串枚举，便于日志与调试） */
export enum GameState {
    Boot = 'boot',
    MainMenu = 'main_menu',
    LevelSelect = 'level_select',
    Battle = 'battle',
    SkillSelect = 'skill_select',
    Paused = 'paused',
    Result = 'result',
}

/** 事件名联合类型 */
export type GameEventName = keyof GameEvents;

/** 事件监听函数类型 */
export type Listener<K extends GameEventName> = (...args: GameEvents[K]) => void;

/** 内部监听记录（每次 on/once 生成一条独立记录，用自增 id 与对象引用区分多次注册的同一函数） */
interface ListenerRecord {
    /** 全局唯一自增 id（调试与精确识别用） */
    id: number;
    fn: (...args: any[]) => void;
    target: unknown;
    once: boolean;
}

/** 泛型事件总线：E 为「事件名 -> 参数元组」映射（interface 亦可满足） */
export class EventBus<E extends { [K in keyof E]: any[] }> {
    /** 事件名 -> 监听记录列表 */
    private readonly listeners = new Map<keyof E, ListenerRecord[]>();
    /** 监听记录自增 id 计数器 */
    private nextRecordId = 1;

    /** 创建一条监听记录并追加到事件列表，返回该记录（供精确移除） */
    private addRecord<K extends keyof E>(
        event: K,
        fn: (...args: E[K]) => void,
        target: unknown,
        once: boolean,
    ): ListenerRecord {
        const record: ListenerRecord = { id: this.nextRecordId++, fn: fn as (...args: any[]) => void, target, once };
        const list = this.listeners.get(event);
        if (list) {
            list.push(record);
        } else {
            this.listeners.set(event, [record]);
        }
        return record;
    }

    /** 按记录引用（身份）精确移除一条监听；若该事件已无监听则删除事件条目 */
    private removeRecord<K extends keyof E>(event: K, record: ListenerRecord): void {
        const list = this.listeners.get(event);
        if (!list) {
            return;
        }
        const remain = list.filter((r) => r !== record);
        if (remain.length === 0) {
            this.listeners.delete(event);
        } else {
            this.listeners.set(event, remain);
        }
    }

    /**
     * 注册监听器。
     * 每次调用都会创建一条独立记录（同一函数注册多次就是多条记录）。
     * @returns 取消「本次注册」的函数（按记录身份精确移除，不影响同一函数的其他注册）
     */
    on<K extends keyof E>(event: K, fn: (...args: E[K]) => void, target?: unknown): () => void {
        const record = this.addRecord(event, fn, target, false);
        return () => this.removeRecord(event, record);
    }

    /**
     * 注册只触发一次的监听器。
     * 触发前按记录身份精确移除（只移除这一条 once 记录，不影响同一函数的普通 on 或其他 once 注册）。
     * @returns 取消「本次注册」的函数（按记录身份精确移除）
     */
    once<K extends keyof E>(event: K, fn: (...args: E[K]) => void, target?: unknown): () => void {
        const record = this.addRecord(event, fn, target, true);
        return () => this.removeRecord(event, record);
    }

    /**
     * 取消监听。语义：
     *  - `off(event)`：不传 fn，移除该事件的全部监听；
     *  - `off(event, fn)`：target 为 undefined，只移除「注册时未指定 target」且 fn 相同的记录
     *    （即 `on(event, fn)` / `once(event, fn)` 不带 target 的注册；带 target 的注册不受影响）；
     *  - `off(event, fn, target)`：只移除 fn 相同且 target 严格相等的记录；
     *  - 同一 fn 注册了多次时会移除所有匹配的记录；若只想取消其中某一次注册，请使用 on/once 的返回值。
     */
    off<K extends keyof E>(event: K, fn?: (...args: E[K]) => void, target?: unknown): void {
        const list = this.listeners.get(event);
        if (!list) {
            return;
        }
        if (!fn) {
            this.listeners.delete(event);
            return;
        }
        const fnAny = fn as (...args: any[]) => void;
        const remain = list.filter((r) => {
            if (r.fn !== fnAny) {
                return true;
            }
            // target 未指定时只匹配「未指定 target」的记录；指定时严格匹配 target
            return r.target !== target;
        });
        if (remain.length === 0) {
            this.listeners.delete(event);
        } else {
            this.listeners.set(event, remain);
        }
    }

    /**
     * 触发事件：先拷贝监听列表再遍历，回调中增删监听不会影响本次派发。
     *  - 遍历时按记录身份（列表是否仍包含该 record 引用）判断是否有效；
     *  - once 记录在调用回调前按身份精确移除，因此重入/嵌套 emit 也只触发一次，且抛错后同样已移除；
     *  - 单个监听器抛错被隔离（console.error），其余监听器仍会继续执行。
     */
    emit<K extends keyof E>(event: K, ...args: E[K]): void {
        const list = this.listeners.get(event);
        if (!list || list.length === 0) {
            return;
        }
        // 拷贝数组，保证遍历期间增删安全
        const snapshot = list.slice();
        for (const record of snapshot) {
            // 遍历期间被 off/clear/clearTarget 移除（或 once 已触发过）的记录直接跳过
            const current = this.listeners.get(event);
            if (!current || !current.includes(record)) {
                continue;
            }
            if (record.once) {
                // 按记录身份精确移除，不能按 fn+target，否则会误删同函数的普通 on / 其他 once 注册
                this.removeRecord(event, record);
            }
            try {
                record.fn(...args);
            } catch (err) {
                console.error(`[EventManager] 事件 "${String(event)}" 的监听器执行出错:`, err);
            }
        }
    }

    /** 移除指定事件的全部监听器 */
    clearEvent<K extends keyof E>(event: K): void {
        this.listeners.delete(event);
    }

    /** 移除所有事件的全部监听器 */
    clear(): void {
        this.listeners.clear();
    }

    /** 移除某个 target 在所有事件上的监听（用于组件销毁时清理） */
    clearTarget(target: unknown): void {
        for (const [event, list] of this.listeners) {
            const remain = list.filter((r) => r.target !== target);
            if (remain.length === 0) {
                this.listeners.delete(event);
            } else {
                this.listeners.set(event, remain);
            }
        }
    }

    /** 返回某事件当前的监听器数量（调试/测试用） */
    listenerCount<K extends keyof E>(event: K): number {
        return this.listeners.get(event)?.length ?? 0;
    }
}

/** 游戏全局事件总线单例（类型限定为 GameEvents） */
export const eventBus: EventBus<GameEvents> = new EventBus<GameEvents>();

/** 事件管理器单例别名（与 eventBus 为同一个对象） */
export const EventManager = eventBus;

export default EventManager;
