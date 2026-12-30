/**
 * AssetProvider —— 资源加载统一入口（Cocos 组件层，依赖 'cc'）
 *
 * 资源策略（见 README「资源加载约定」）：
 *  1. Cocos Creator 的 `resources.load/loadDir` 只能读取 `assets/resources/` 下的资源。
 *     约定把 `assets/` 下的 PNG 复制/移动到 `assets/resources/textures/` 对应子目录：
 *       resources/textures/towers/<name>/spriteFrame
 *       resources/textures/mirrors/<name>/spriteFrame
 *       resources/textures/enemies/<name>/spriteFrame
 *       resources/textures/bullets/<name>/spriteFrame
 *       resources/textures/effects/<name>/spriteFrame
 *       resources/textures/animations/<anim>/<anim>_NN/spriteFrame
 *  2. 也支持编辑器里通过 `@property(SpriteFrame)` 注入：调用 registerSpriteFrame / registerAnimFrames。
 *  3. 启动时先对每个分类/动画目录调用一次 `resources.loadDir(dir, SpriteFrame)` 探测目录：
 *     - 目录不存在或为空 → 该目录标记失败，不再逐文件尝试，避免控制台刷错误；
 *     - 目录存在 → 先按 `sf.name` 建索引（若运行时 name 就是文件名则零额外请求）；
 *       若已知文件名（BattleViewHelpers.KNOWN_TEXTURES / animFrameNames）在索引中缺失，
 *       再逐文件 `resources.load(\`${dir}/${name}/spriteFrame\`, SpriteFrame)` 查漏补缺
 *       （兼容 Cocos 3.x 中 SpriteFrame 子资源 name 可能统一为 "spriteFrame" 的情况）。
 *  4. 任何资源加载失败都不抛异常：组件层根据 `getSpriteFrame()` 返回 null 自动回退到 Graphics 程序化绘制占位。
 *
 * 清理：本文件不 import 'cc'，因此不参与 Node 单元测试；纯逻辑命名/尺寸函数在 BattleViewHelpers.ts。
 */

import { resources, SpriteFrame } from 'cc';
import { ANIM_SPECS, KNOWN_TEXTURES, animFrameNames } from './BattleViewHelpers';

/** 资源分类目录名（位于 resources/<textureRoot>/ 下） */
export type TextureCategory = 'towers' | 'mirrors' | 'enemies' | 'bullets' | 'effects';

const TEXTURE_CATEGORIES: readonly TextureCategory[] = ['towers', 'mirrors', 'enemies', 'bullets', 'effects'];

/** 动画序列帧目录名（位于 resources/<textureRoot>/animations/<anim>/ 下） */
const ANIM_KEYS = Object.keys(ANIM_SPECS);

export class AssetProvider {
    /** resources 下的根目录名，缺省 'textures' */
    private readonly textureRoot: string;

    /** name（不带扩展名）→ SpriteFrame */
    private readonly frames = new Map<string, SpriteFrame>();

    /** 动画 key → 按帧序排列的 SpriteFrame[]（缺帧的动画不收录） */
    private readonly anims = new Map<string, SpriteFrame[]>();

    /** 是否已完成 preload */
    private preloaded = false;
    /** 是否有任意一张资源加载成功 */
    private anyLoaded = false;
    /** preload 回调列表 */
    private readyCallbacks: Array<(available: boolean) => void> = [];
    /** 尚未完成的任务数（目录探测 + 逐文件补加载） */
    private pendingTasks = 0;
    /** 开始 preload 的总任务计数（调试/日志用） */
    private totalTasks = 0;

    constructor(textureRoot: string = 'textures') {
        this.textureRoot = textureRoot;
    }

    // ------------------------------------------------------------------
    // 编辑器注入入口（@property(SpriteFrame)）
    // ------------------------------------------------------------------

    /** 手动注册单张贴图（例如在 GameManager 组件面板拖入 SpriteFrame，名字＝文件名不带扩展名） */
    registerSpriteFrame(name: string, frame: SpriteFrame | null | undefined): void {
        if (!frame || !name) {
            return;
        }
        this.frames.set(name, frame);
        this.anyLoaded = true;
    }

    /** 手动注册一组动画帧（按播放顺序） */
    registerAnimFrames(animKey: string, frames: readonly (SpriteFrame | null | undefined)[]): void {
        const list = frames.filter((f): f is SpriteFrame => !!f);
        if (list.length === 0) {
            return;
        }
        this.anims.set(animKey, list);
        const names = animFrameNames(animKey);
        for (let i = 0; i < list.length; i++) {
            this.frames.set(names[i] ?? `${animKey}_${i}`, list[i]);
        }
        this.anyLoaded = true;
    }

    // ------------------------------------------------------------------
    // 预加载
    // ------------------------------------------------------------------

    /** 是否已完成预加载（无论成功或失败） */
    isPreloaded(): boolean {
        return this.preloaded;
    }

    /** 是否有任意贴图可用（false 时组件层全部走 Graphics 回退） */
    hasResources(): boolean {
        return this.anyLoaded;
    }

    /**
     * 开始预加载全部分类与动画目录。完成后回调 (available)。
     * 重复调用安全：已 preload 完成则立即回调。
     * 注意：仅当某目录缺失/未导入时，引擎的 resources.loadDir 会在控制台打印一次错误日志（预期噪声）。
     */
    preload(onReady?: (available: boolean) => void): void {
        if (onReady) {
            if (this.preloaded) {
                onReady(this.anyLoaded);
                return;
            }
            this.readyCallbacks.push(onReady);
        }
        if (this.preloaded || this.pendingTasks > 0) {
            return;
        }

        // 任务计数：每个分类目录 1 次 loadDir 探测；动画目录 1 次 loadDir 探测；
        // 在探测回调中若需要逐文件补加载，会继续 addTask。因此这里先把 pendingTasks 设为目录数。
        const dirTasks = TEXTURE_CATEGORIES.length + ANIM_KEYS.length;
        this.pendingTasks = dirTasks;
        this.totalTasks = dirTasks;

        for (const cat of TEXTURE_CATEGORIES) {
            this.loadCategoryDir(cat);
        }
        for (const animKey of ANIM_KEYS) {
            this.loadAnimDir(animKey);
        }
    }

    private addTask(): void {
        this.pendingTasks++;
        this.totalTasks++;
    }

    private finishTask(): void {
        this.pendingTasks--;
        if (this.pendingTasks > 0) {
            return;
        }
        this.pendingTasks = 0;
        this.preloaded = true;
        const cbs = this.readyCallbacks;
        this.readyCallbacks = [];
        for (const cb of cbs) {
            try {
                cb(this.anyLoaded);
            } catch (err) {
                console.error('[AssetProvider] onReady 回调异常:', err);
            }
        }
    }

    /** 逐文件加载一个 SpriteFrame（`${dir}/${name}/spriteFrame`）；失败静默（仅 warn 一次） */
    private loadOneByName(dir: string, name: string, onDone: (sf: SpriteFrame | null) => void): void {
        this.addTask();
        let finished = false;
        const finish = (sf: SpriteFrame | null, err?: Error | null): void => {
            if (finished) {
                return;
            }
            finished = true;
            if (err) {
                console.warn(`[AssetProvider] 加载失败: ${dir}/${name}`);
                onDone(null);
            } else {
                onDone(sf);
            }
            this.finishTask();
        };
        try {
            resources.load(`${dir}/${name}/spriteFrame`, SpriteFrame, (err: Error | null, sf: SpriteFrame) => finish(sf ?? null, err));
        } catch (e) {
            console.warn(`[AssetProvider] load 异常: ${dir}/${name}`, e);
            finish(null, e as Error);
        }
    }

    /** loadDir 一个分类目录：按 sf.name 索引，并对 KNOWN_TEXTURES 中缺失的名字逐文件补加载 */
    private loadCategoryDir(cat: TextureCategory): void {
        const dir = `${this.textureRoot}/${cat}`;
        const known = KNOWN_TEXTURES[cat];
        let finished = false;
        const finish = (assets: readonly SpriteFrame[] | null | undefined, err?: Error | null): void => {
            if (finished) {
                return;
            }
            finished = true;
            const fromDir = new Map<string, SpriteFrame>();
            if (!err && assets) {
                for (const sf of assets) {
                    if (sf && sf.name) {
                        fromDir.set(sf.name, sf);
                    }
                }
            }
            // 先放入 name 直接匹配的
            for (const n of known) {
                const sf = fromDir.get(n);
                if (sf) {
                    this.registerSpriteFrame(n, sf);
                }
            }
            const missing = known.filter((n) => !this.frames.has(n) && !fromDir.has(n));
            if (!err && assets && assets.length > 0) {
                // 目录存在但 name 不是文件名（例如统一为 'spriteFrame'）：对每个已知名字走 load 兜底
                if (missing.length === 0) {
                    this.finishTask();
                    return;
                }
                // 若目录里 assets 数量少于已知数量且 name 都相同 → 逐文件加载全部 known；否则只加载 missing
                const allSameName = assets.length > 0 && assets.every((a) => a && a.name === assets[0].name);
                const toLoad = allSameName ? known : missing;
                let remaining = toLoad.length;
                for (const n of toLoad) {
                    this.loadOneByName(dir, n, (sf) => {
                        if (sf) {
                            this.registerSpriteFrame(n, sf);
                        }
                        remaining--;
                        if (remaining <= 0) {
                            this.finishTask();
                        }
                    });
                }
                return;
            }
            // 目录不存在 / 空：直接失败，不逐文件尝试
            this.finishTask();
        };
        try {
            resources.loadDir(dir, SpriteFrame, (err: Error | null, assets: SpriteFrame[]) => finish(assets, err));
        } catch (e) {
            console.warn(`[AssetProvider] loadDir 异常: ${dir}`, e);
            finish(null, e as Error);
        }
    }

    /** loadDir 单个动画目录：按帧序组装 anims；name 不可靠时逐帧 load 补加载 */
    private loadAnimDir(animKey: string): void {
        const dir = `${this.textureRoot}/animations/${animKey}`;
        const names = animFrameNames(animKey);
        let finished = false;
        const finish = (assets: readonly SpriteFrame[] | null | undefined, err?: Error | null): void => {
            if (finished) {
                return;
            }
            finished = true;
            const byName = new Map<string, SpriteFrame>();
            if (!err && assets) {
                for (const sf of assets) {
                    if (sf && sf.name) {
                        byName.set(sf.name, sf);
                    }
                }
            }
            // 按 animFrameName(i) 顺序取 slots；name 不可靠时走逐帧 load
            let matched = 0;
            for (const n of names) {
                if (byName.has(n)) {
                    matched++;
                }
            }
            if (matched === names.length && names.length > 0) {
                const slots: Array<SpriteFrame | null> = names.map((n) => byName.get(n) ?? null);
                this.commitAnim(animKey, slots);
                this.finishTask();
                return;
            }
            if (err || !assets || assets.length === 0) {
                // 目录不存在或为空：直接失败（不收录不完整动画）
                this.finishTask();
                return;
            }
            // 目录存在但 name 不可靠（或部分缺失）：逐帧 load 全部 names，slots[idx] 严格对应第 idx 帧
            let remaining = names.length;
            const slots: Array<SpriteFrame | null> = new Array(names.length).fill(null);
            names.forEach((n, idx) => {
                this.loadOneByName(dir, n, (sf) => {
                    slots[idx] = sf;
                    remaining--;
                    if (remaining <= 0) {
                        this.commitAnim(animKey, slots);
                        this.finishTask();
                    }
                });
            });
        };
        try {
            resources.loadDir(dir, SpriteFrame, (err: Error | null, assets: SpriteFrame[]) => finish(assets, err));
        } catch (e) {
            console.warn(`[AssetProvider] loadDir 异常: ${dir}`, e);
            finish(null, e as Error);
        }
    }

    /**
     * 提交一个动画：slots 长度必须等于帧数且全部非空才收录（m8：避免中间缺帧导致后续帧错位）。
     * frames[i] 与 animFrameName(i) 严格一一对应；若任一帧缺失，则放弃该动画（组件回退静态贴图/占位）。
     */
    private commitAnim(animKey: string, slots: ReadonlyArray<SpriteFrame | null>): void {
        const names = animFrameNames(animKey);
        if (slots.length !== names.length || names.length === 0) {
            return;
        }
        for (const s of slots) {
            if (!s) {
                return;
            }
        }
        const frames = slots as SpriteFrame[];
        this.anims.set(animKey, frames);
        for (let i = 0; i < names.length; i++) {
            this.frames.set(names[i], frames[i]);
        }
        this.anyLoaded = true;
    }

    // ------------------------------------------------------------------
    // 查询
    // ------------------------------------------------------------------

    /** 按名字取单张 SpriteFrame；不存在返回 null（调用方应回退到 Graphics 占位） */
    getSpriteFrame(name: string): SpriteFrame | null {
        return this.frames.get(name) ?? null;
    }

    /** 取某动画的帧数组副本；不存在或未完整加载返回 [] */
    getAnimFrames(animKey: string): SpriteFrame[] {
        const list = this.anims.get(animKey);
        return list ? list.slice() : [];
    }

    /** 已索引的帧数量（调试/日志用） */
    getFrameCount(): number {
        return this.frames.size;
    }
}

/** 全局默认资源提供者（GameManager 使用；也可在编辑器里用 registerSpriteFrame 注入） */
export const assetProvider = new AssetProvider();
