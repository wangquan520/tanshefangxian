/**
 * Cocos Creator 3.x 最小类型声明（仅用于脱离编辑器的 tsc 类型检查与 Node 单元测试）
 *
 * 使用 `declare module 'cc'` 声明环境模块，不使用 tsconfig paths 映射，
 * 避免 Cocos Creator 编辑器自身解析 'cc' 模块时受到干扰。
 *
 * 说明：
 *  - 只覆盖工程中常用的 Cocos Creator 3.x API，方法名与签名对齐真实 API；
 *  - 生命周期回调（onLoad / start / update / onDestroy 等）由业务组件类自行声明，
 *    这里不声明，避免子类用 protected 重写时出现可见性冲突；
 *  - 无法精确描述或后续可能扩展的返回值（如 tween、director）声明为 any，方便链式调用。
 */

declare module 'cc' {
    // ------------------------------------------------------------------
    // 装饰器
    // ------------------------------------------------------------------

    /** 属性装饰器函数：既支持 @property 直接使用，也支持 @property({ ... }) 带参数使用 */
    export interface PropertyDecoratorFunction {
        (options?: any): PropertyDecorator;
        (target: object, propertyKey: string | symbol): void;
    }

    /** Cocos 装饰器集合 */
    export const _decorator: {
        /** 注册组件类，name 为可选类名 */
        ccclass(name?: string): ClassDecorator;
        /** 声明可在属性检查器中编辑的属性 */
        property: PropertyDecoratorFunction;
    };

    // ------------------------------------------------------------------
    // 数学相关基础类型
    // ------------------------------------------------------------------

    /** 三维向量 */
    export class Vec3 {
        x: number;
        y: number;
        z: number;
        constructor(x?: number, y?: number, z?: number);
        set(x?: number, y?: number, z?: number): Vec3;
        clone(): Vec3;
        add(other: Vec3): Vec3;
        subtract(other: Vec3): Vec3;
        normalize(): Vec3;
        static readonly ZERO: Readonly<Vec3>;
        static readonly ONE: Readonly<Vec3>;
        static readonly UP: Readonly<Vec3>;
    }

    /** 二维向量 */
    export class Vec2 {
        x: number;
        y: number;
        constructor(x?: number, y?: number);
        set(x?: number, y?: number): Vec2;
        clone(): Vec2;
        add(other: Vec2): Vec2;
        subtract(other: Vec2): Vec2;
        static readonly ZERO: Readonly<Vec2>;
    }

    /** 尺寸 */
    export class Size {
        width: number;
        height: number;
        constructor(width?: number, height?: number);
        clone(): Size;
        equals(other?: Size): boolean;
    }

    /** 矩形区域 */
    export class Rect {
        x: number;
        y: number;
        width: number;
        height: number;
        constructor(x?: number, y?: number, width?: number, height?: number);
        contains(point: Vec2): boolean;
    }

    /** 颜色（RGBA，分量取值 0~255） */
    export class Color {
        r: number;
        g: number;
        b: number;
        a: number;
        constructor(r?: number, g?: number, b?: number, a?: number);
        constructor(other: Color);
        clone(): Color;
        static readonly WHITE: Readonly<Color>;
        static readonly BLACK: Readonly<Color>;
        static readonly RED: Readonly<Color>;
        static readonly GREEN: Readonly<Color>;
        static readonly BLUE: Readonly<Color>;
        static readonly YELLOW: Readonly<Color>;
        static readonly TRANSPARENT: Readonly<Color>;
    }

    // ------------------------------------------------------------------
    // 节点与组件
    // ------------------------------------------------------------------

    /** 节点触摸事件类型常量（含桌面端鼠标事件常量） */
    export interface NodeEventType {
        TOUCH_START: string;
        TOUCH_MOVE: string;
        TOUCH_END: string;
        TOUCH_CANCEL: string;
        MOUSE_DOWN: string;
        MOUSE_MOVE: string;
        MOUSE_UP: string;
        MOUSE_WHEEL: string;
        MOUSE_LEAVE: string;
        MOUSE_ENTER: string;
        [key: string]: string;
    }

    /** 场景节点 */
    export class Node {
        constructor(name?: string);
        name: string;
        parent: Node | null;
        position: Vec3;
        worldPosition: Vec3;
        angle: number;
        active: boolean;
        layer: number;
        readonly isValid: boolean;
        readonly activeInHierarchy: boolean;
        children: Node[];
        addChild(child: Node): void;
        setSiblingIndex(index: number): void;
        getPosition(out?: Vec3): Vec3;
        getScale(): Vec3;
        setPosition(x: number, y: number, z?: number): void;
        setPosition(position: Vec3): void;
        setScale(x: number, y?: number, z?: number): void;
        setScale(scale: Vec3): void;
        setWorldPosition(x: number, y: number, z?: number): void;
        setWorldPosition(position: Vec3): void;
        addComponent<T>(type: new (...args: any[]) => T): T;
        getComponent<T>(type: new (...args: any[]) => T): T | null;
        getComponent(className: string): Component | null;
        on(type: string, callback: (...args: any[]) => void, target?: any, useCapture?: boolean): void;
        once(type: string, callback: (...args: any[]) => void, target?: any, useCapture?: boolean): void;
        off(type: string, callback?: (...args: any[]) => void, target?: any, useCapture?: boolean): void;
        emit(type: string, ...args: any[]): void;
        destroy(): boolean;
        destroyAllChildren(): void;
        removeFromParent(): void;
        setParent(parent: Node | null): void;
        getChildByName(name: string): Node | null;
        static EventType: NodeEventType;
    }

    /** 组件基类 */
    export class Component {
        node: Node;
        enabled: boolean;
        readonly isValid: boolean;
        getComponent<T>(type: new (...args: any[]) => T): T | null;
        getComponent(className: string): Component | null;
        addComponent<T>(type: new (...args: any[]) => T): T;
        getComponentInChildren<T>(type: new (...args: any[]) => T): T | null;
        getComponentsInChildren<T>(type: new (...args: any[]) => T): T[];
        schedule(callback: (...args: any[]) => void, interval?: number, repeat?: number, delay?: number): void;
        scheduleOnce(callback: (...args: any[]) => void, delay?: number): void;
        unschedule(callback: (...args: any[]) => void): void;
        unscheduleAllCallbacks(): void;
        destroy(): boolean;
    }

    /** UI 变换组件（尺寸与锚点） */
    export class UITransform extends Component {
        width: number;
        height: number;
        contentSize: Size;
        anchorX: number;
        anchorY: number;
        setAnchorPoint(x: number, y: number): void;
        setContentSize(width: number, height: number): void;
        setContentSize(size: Size): void;
        convertToWorldSpaceAR(nodePoint: Vec3, out?: Vec3): Vec3;
        convertToNodeSpaceAR(worldPoint: Vec3, out?: Vec3): Vec3;
        getBoundingBox(): Rect;
        hitTest(screenPoint: Vec2): boolean;
    }

    /** 矢量绘图组件 */
    export class Graphics extends Component {
        fillColor: Color;
        strokeColor: Color;
        lineWidth: number;
        lineCap: number;
        lineJoin: number;
        clear(): void;
        fill(): void;
        stroke(): void;
        rect(x: number, y: number, w: number, h: number): void;
        roundRect(x: number, y: number, w: number, h: number, r: number): void;
        circle(cx: number, cy: number, r: number): void;
        ellipse(cx: number, cy: number, rx: number, ry: number): void;
        moveTo(x: number, y: number): void;
        lineTo(x: number, y: number): void;
        arc(cx: number, cy: number, r: number, startAngle: number, endAngle: number, anticlockwise?: boolean): void;
        close(): void;
        bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void;
        quadraticCurveTo(cx: number, cy: number, x: number, y: number): void;
        fillRect(x: number, y: number, w: number, h: number): void;
        strokeRect(x: number, y: number, w: number, h: number): void;
    }

    /** 文本组件 */
    export class Label extends Component {
        string: string;
        fontSize: number;
        lineHeight: number;
        color: Color;
        isBold: boolean;
        isItalic: boolean;
        isUnderline: boolean;
        horizontalAlign: number;
        verticalAlign: number;
        overflow: number;
        enableWrapText: boolean;
        useSystemFont: boolean;
        fontFamily: string;
        static HorizontalAlign: { LEFT: number; CENTER: number; RIGHT: number };
        static VerticalAlign: { TOP: number; CENTER: number; BOTTOM: number };
        static Overflow: { NONE: number; CLAMP: number; SHRINK: number; RESIZE_HEIGHT: number };
        static CacheMode: { NONE: number; BITMAP: number; CHAR: number };
    }

    /** 精灵帧资源 */
    export class SpriteFrame {
        readonly name: string;
        readonly rect: Rect;
        readonly originalSize: Size;
    }

    /** 图片（精灵）组件 */
    export class Sprite extends Component {
        spriteFrame: SpriteFrame | null;
        sizeMode: number;
        trim: boolean;
        type: number;
        fillType: number;
        color: Color;
        static SizeMode: { CUSTOM: number; TRIMMED: number; RAW: number };
        static Type: { SIMPLE: number; SLICED: number; TILED: number; FILLED: number };
        static FillType: { HORIZONTAL: number; VERTICAL: number; RADIAL: number };
    }

    /** 按钮组件 */
    export class Button extends Component {
        interactable: boolean;
        target: Node | null;
        transition: number;
        static EventType: { CLICK: string; [key: string]: string };
        static Transition: { NONE: number; COLOR: number; SPRITE: number; SCALE: number };
    }

    /** 透明度组件 */
    export class UIOpacity extends Component {
        opacity: number;
    }

    /**
     * 音频资源（Cocos Creator 3.x 真实 API：cc.AudioClip，继承自 Asset）。
     * 通过 `resources.load('audio/<name>', AudioClip, cb)` 加载。
     */
    export class AudioClip {
        readonly name: string;
        readonly duration: number;
    }

    /**
     * 音频播放组件（Cocos Creator 3.x 真实 API：cc.AudioSource）。
     * 关键成员：clip / volume(0~1，setter 会 clamp 到 [0,1]) / loop / playOnAwake / playing /
     * play() / pause() / stop() / playOneShot(clip, volumeScale = 1)。
     * 注意：真实引擎没有 muted/mute 属性；playOneShot 的最终音量为 `source.volume × volumeScale`。
     */
    export class AudioSource extends Component {
        /** 要播放的音频资源，null 时 play 无效 */
        clip: AudioClip | null;
        /** 音量（0~1；setter 会 clamp） */
        volume: number;
        /** 是否循环 */
        loop: boolean;
        /** 是否在组件加载后自动播放 */
        playOnAwake: boolean;
        /** 是否正在播放（只读） */
        readonly playing: boolean;
        /** 当前播放时间（秒） */
        readonly currentTime: number;
        /** 总时长（秒） */
        readonly duration: number;
        /** 播放（若正在播放会重新开始） */
        play(): void;
        /** 暂停 */
        pause(): void;
        /** 停止 */
        stop(): void;
        /** 播放一次性音频（短音效；多次调用可叠加播放；最终音量 = source.volume × volumeScale） */
        playOneShot(clip: AudioClip | null, volumeScale?: number): void;
    }

    /** 渲染层 */
    export class Layers {
        static Enum: { DEFAULT: number; UI_2D: number; UI_3D: number; [key: string]: number };
        static BitMask: { DEFAULT: number; UI_2D: number; UI_3D: number; [key: string]: number };
    }

    // ------------------------------------------------------------------
    // 事件
    // ------------------------------------------------------------------

    /** 触摸事件（含触摸点位置、ID 等） */
    export interface EventTouch {
        getLocation(): Vec2;
        getLocationX(): number;
        getLocationY(): number;
        getUILocation(): Vec2;
        getUILocationX(): number;
        getUILocationY(): number;
        getStartLocation(): Vec2;
        getPreviousLocation(): Vec2;
        getDelta(): Vec2;
        getID(): number;
        getTouches(): EventTouch[];
        propagationStopped: boolean;
        [key: string]: any;
    }

    /** 鼠标事件（Node.EventType.MOUSE_WHEEL 等；含 UI 坐标与滚轮增量） */
    export interface EventMouse {
        getLocation(): Vec2;
        getLocationX(): number;
        getLocationY(): number;
        getUILocation(): Vec2;
        getUILocationX(): number;
        getUILocationY(): number;
        getScrollY(): number;
        getScrollX(): number;
        getButton(): number;
        propagationStopped: boolean;
        [key: string]: any;
    }

    /** 引擎性能统计面板对象（cc.profiler）：正式游戏画面默认隐藏（hideStats），开发调试开关可开启（showStats） */
    export interface Profiler {
        /** 是否正在显示 FPS/性能统计面板 */
        isShowingStats(): boolean;
        /** 显示左下角 FPS/性能统计面板 */
        showStats(): void;
        /** 隐藏 FPS/性能统计面板 */
        hideStats(): void;
        [key: string]: any;
    }

    /** 引擎性能统计对象（Cocos Creator 3.8 的 cc.profiler） */
    export const profiler: Profiler;

    // ------------------------------------------------------------------
    // 全局对象与资源加载
    // ------------------------------------------------------------------

    /** resources 资源包 */
    export interface ResourcesBundle {
        /** 只传路径加载资源（不指定类型时由 T 或默认 any 决定资源类型） */
        load<T = any>(path: string, onComplete?: (err: Error | null, asset: T) => void): void;
        /** 指定资源类型加载资源，T 由 type 构造器推断 */
        load<T>(path: string, type: { new (...args: any[]): T } | null, onComplete?: (err: Error | null, asset: T) => void): void;
        /** 加载指定目录下某类型的全部资源，T 由 type 构造器推断 */
        loadDir<T>(dir: string, type: { new (...args: any[]): T } | null, onComplete?: (err: Error | null, assets: T[]) => void): void;
        get<T = any>(path: string, type?: { new (...args: any[]): T } | null): T | null;
        release(path: string, type?: { new (...args: any[]): any } | null): void;
    }

    /** 内置 resources 资源包 */
    export const resources: ResourcesBundle;

    /** 导演对象（场景加载、暂停、全局事件等） */
    export const director: any;

    /** 本地存储接口（浏览器 / 微信小游戏均可用） */
    export interface LocalStorageLike {
        getItem(key: string): string | null;
        setItem(key: string, value: string): void;
        removeItem(key: string): void;
        clear(): void;
    }

    /** 系统信息 */
    export interface Sys {
        localStorage: LocalStorageLike;
        platform: string;
        os: string;
        isNative: boolean;
        isBrowser: boolean;
        isMiniGame: boolean;
        [key: string]: any;
    }

    /** 系统信息对象 */
    export const sys: Sys;

    /** 缓动动画，返回 Tween 实例（声明为 any 以支持任意链式调用） */
    export function tween(target: any): any;
}
