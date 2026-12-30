/**
 * ccMock —— 测试专用 Cocos Creator 3.x 运行时 mock（仅 tests/ 使用，不进入构建产物）
 *
 * 用途：在 Node 中驱动依赖 `'cc'` 的组件层（GameManager / UI / 战斗视图 / AudioManager）。
 * 通过 tests/helpers/ccHook.ts 把 `require('cc')` 重定向到本模块，不影响 `types/cc.d.ts`
 * 的类型检查，也不修改 assets/ 或 tsconfig。
 *
 * 覆盖范围（与业务实际用到的 API 对齐）：
 *  - 装饰器：_decorator.ccclass / property（no-op）；
 *  - 数学与颜色：Vec2 / Vec3 / Size / Rect / Color（不可变常量）；
 *  - 场景图：Node（父子关系、active、activeInHierarchy、position/scale/angle、组件管理、
 *    事件 on/off/once/emit + 触摸事件按 propagationStopped 冒泡、destroy 立即生效）；
 *  - 组件：Component 基类（node / isValid / getComponent / addComponent）、UITransform、Graphics、
 *    Label、Sprite、SpriteFrame、UIOpacity、Button、Layers、AudioClip、AudioSource
 *    （无 muted 属性；volume setter 按真实引擎 clamp 到 [0,1]；playOneShot 记录
 *    volumeScale 与最终音量 volume × volumeScale）；
 *  - 资源：resources.load / loadDir 异步回调「找不到」错误（让 AssetProvider 走无资源回退路径），
 *    resources.get 返回 null；
 *  - director / sys / tween 占位。
 *
 * 注意：mock 的 destroy 是立即生效的（真实 Cocos 延迟到帧末），方便断言「销毁后迟到回调不抛错」。
 * 类型策略：对外导出的类尽量给出真实成员类型（与 types/cc.d.ts 的用法兼容，便于 tsc 通过），
 * 内部实现与回调参数用 any（如 events、resources 回调、tween）。
 */

// ----------------------------------------------------------------------
// 装饰器
// ----------------------------------------------------------------------

/** 类装饰器工厂：返回恒等装饰器（no-op） */
export function ccclass(_name?: string): (target: any) => any {
    return (target: any) => target;
}

/**
 * property 装饰器（两种用法）：
 *  - `@property`（直接装饰）：参数为 (target, key, descriptor) → 返回 undefined；
 *  - `@property(options)`（工厂调用）：返回一个 no-op 装饰器。
 */
export function property(...args: any[]): any {
    if (args.length >= 2 && typeof args[1] === 'string') {
        return undefined;
    }
    return (..._decoratorArgs: any[]): undefined => undefined;
}

export const _decorator = { ccclass, property };

// ----------------------------------------------------------------------
// 数学与颜色
// ----------------------------------------------------------------------

export class Vec2 {
    x: number;
    y: number;
    constructor(x = 0, y = 0) {
        this.x = x;
        this.y = y;
    }
    set(x = 0, y = 0): Vec2 {
        this.x = x;
        this.y = y;
        return this;
    }
    clone(): Vec2 {
        return new Vec2(this.x, this.y);
    }
    add(other: Vec2): Vec2 {
        this.x += other.x;
        this.y += other.y;
        return this;
    }
    subtract(other: Vec2): Vec2 {
        this.x -= other.x;
        this.y -= other.y;
        return this;
    }
    static readonly ZERO: Readonly<Vec2> = Object.freeze(new Vec2(0, 0));
}

export class Vec3 {
    x: number;
    y: number;
    z: number;
    constructor(x = 0, y = 0, z = 0) {
        this.x = x;
        this.y = y;
        this.z = z;
    }
    set(x = 0, y: number | null = null, z: number | null = null): Vec3 {
        // 兼容 set(x, y, z) 与 set(vec3)
        if (typeof x === 'object' && x !== null) {
            const v = x as any;
            this.x = v.x ?? 0;
            this.y = v.y ?? 0;
            this.z = v.z ?? 0;
            return this;
        }
        this.x = x;
        this.y = y === null ? 0 : y;
        this.z = z === null ? 0 : z;
        return this;
    }
    clone(): Vec3 {
        return new Vec3(this.x, this.y, this.z);
    }
    add(other: Vec3): Vec3 {
        this.x += other.x;
        this.y += other.y;
        this.z += other.z;
        return this;
    }
    subtract(other: Vec3): Vec3 {
        this.x -= other.x;
        this.y -= other.y;
        this.z -= other.z;
        return this;
    }
    normalize(): Vec3 {
        const len = Math.hypot(this.x, this.y, this.z) || 1;
        this.x /= len;
        this.y /= len;
        this.z /= len;
        return this;
    }
    static readonly ZERO: Readonly<Vec3> = Object.freeze(new Vec3(0, 0, 0));
    static readonly ONE: Readonly<Vec3> = Object.freeze(new Vec3(1, 1, 1));
    static readonly UP: Readonly<Vec3> = Object.freeze(new Vec3(0, 1, 0));
}

export class Size {
    width: number;
    height: number;
    constructor(width = 0, height = 0) {
        this.width = width;
        this.height = height;
    }
    clone(): Size {
        return new Size(this.width, this.height);
    }
    equals(other?: Size): boolean {
        return !!other && other.width === this.width && other.height === this.height;
    }
}

export class Rect {
    x: number;
    y: number;
    width: number;
    height: number;
    constructor(x = 0, y = 0, width = 0, height = 0) {
        this.x = x;
        this.y = y;
        this.width = width;
        this.height = height;
    }
    contains(point: Vec2): boolean {
        return point.x >= this.x && point.x <= this.x + this.width && point.y >= this.y && point.y <= this.y + this.height;
    }
}

export class Color {
    r: number;
    g: number;
    b: number;
    a: number;
    constructor(rOrOther?: any, g = 0, b = 0, a = 255) {
        if (rOrOther && typeof rOrOther === 'object') {
            this.r = rOrOther.r ?? 0;
            this.g = rOrOther.g ?? 0;
            this.b = rOrOther.b ?? 0;
            this.a = rOrOther.a ?? 255;
        } else {
            this.r = typeof rOrOther === 'number' ? rOrOther : 0;
            this.g = g;
            this.b = b;
            this.a = a;
        }
    }
    clone(): Color {
        return new Color(this.r, this.g, this.b, this.a);
    }
    static readonly WHITE: Readonly<Color> = Object.freeze(new Color(255, 255, 255, 255));
    static readonly BLACK: Readonly<Color> = Object.freeze(new Color(0, 0, 0, 255));
    static readonly RED: Readonly<Color> = Object.freeze(new Color(255, 0, 0, 255));
    static readonly GREEN: Readonly<Color> = Object.freeze(new Color(0, 255, 0, 255));
    static readonly BLUE: Readonly<Color> = Object.freeze(new Color(0, 0, 255, 255));
    static readonly YELLOW: Readonly<Color> = Object.freeze(new Color(255, 255, 0, 255));
    static readonly TRANSPARENT: Readonly<Color> = Object.freeze(new Color(0, 0, 0, 0));
}

// ----------------------------------------------------------------------
// 组件基类与节点
// ----------------------------------------------------------------------

/** 事件监听记录 */
interface ListenerRecord {
    fn: (...args: any[]) => void;
    target: any;
    once: boolean;
}

/** 组件基类 */
export class Component {
    node: any = null;
    enabled = true;
    private _alive = true;

    get isValid(): boolean {
        return this._alive && !!this.node && this.node.isValid;
    }

    /** 组件内部销毁（由 Node.destroy 调用） */
    _invalidate(): void {
        this._alive = false;
    }

    getComponent(type: any): any {
        return this.node ? this.node.getComponent(type) : null;
    }

    addComponent(type: any): any {
        return this.node ? this.node.addComponent(type) : null;
    }

    getComponentInChildren(type: any): any {
        return this.node ? this.node.getComponentInChildren(type) : null;
    }

    getComponentsInChildren(type: any): any[] {
        return this.node ? this.node.getComponentsInChildren(type) : [];
    }

    schedule(_cb: (...args: any[]) => void, _interval?: number, _repeat?: number, _delay?: number): void {
        // mock 不驱动定时器
    }
    scheduleOnce(_cb: (...args: any[]) => void, _delay?: number): void {
        // mock 不驱动定时器
    }
    unschedule(_cb: (...args: any[]) => void): void {
        // no-op
    }
    unscheduleAllCallbacks(): void {
        // no-op
    }
    destroy(): boolean {
        return this.node ? this.node._removeComponent(this) : false;
    }
}

/** 触摸事件 mock（只实现业务用到的字段/方法） */
export class EventTouch {
    propagationStopped = false;
    private _ui: { x: number; y: number };
    private _start: { x: number; y: number };
    private _prev: { x: number; y: number };
    private _id: number;
    constructor(uiX = 0, uiY = 0, id = 0) {
        this._ui = { x: uiX, y: uiY };
        this._start = { x: uiX, y: uiY };
        this._prev = { x: uiX, y: uiY };
        this._id = id;
    }
    getUILocation(): Vec2 {
        return new Vec2(this._ui.x, this._ui.y);
    }
    getUILocationX(): number {
        return this._ui.x;
    }
    getUILocationY(): number {
        return this._ui.y;
    }
    getLocation(): Vec2 {
        return this.getUILocation();
    }
    getLocationX(): number {
        return this._ui.x;
    }
    getLocationY(): number {
        return this._ui.y;
    }
    getStartLocation(): Vec2 {
        return new Vec2(this._start.x, this._start.y);
    }
    getPreviousLocation(): Vec2 {
        return new Vec2(this._prev.x, this._prev.y);
    }
    getDelta(): Vec2 {
        return new Vec2(this._ui.x - this._prev.x, this._ui.y - this._prev.y);
    }
    getID(): number {
        return this._id;
    }
    getTouches(): EventTouch[] {
        return [this];
    }
    /** 测试辅助：模拟触摸点移动到新位置（保留起点、更新上一点与当前点） */
    moveTo(uiX: number, uiY: number): void {
        this._prev = { x: this._ui.x, y: this._ui.y };
        this._ui = { x: uiX, y: uiY };
    }
}

/** 鼠标事件 mock（与 Cocos 3.x EventMouse 对齐的最小实现） */
export class EventMouse {
    propagationStopped = false;
    private _ui: { x: number; y: number };
    private _prev: { x: number; y: number };
    private _scrollY: number;
    private _button: number;
    constructor(uiX = 0, uiY = 0, scrollY = 0, button = 0) {
        this._ui = { x: uiX, y: uiY };
        this._prev = { x: uiX, y: uiY };
        this._scrollY = scrollY;
        this._button = button;
    }
    getUILocation(): Vec2 {
        return new Vec2(this._ui.x, this._ui.y);
    }
    getUILocationX(): number {
        return this._ui.x;
    }
    getUILocationY(): number {
        return this._ui.y;
    }
    getLocation(): Vec2 {
        return this.getUILocation();
    }
    getLocationX(): number {
        return this._ui.x;
    }
    getLocationY(): number {
        return this._ui.y;
    }
    getScrollY(): number {
        return this._scrollY;
    }
    getScrollX(): number {
        return 0;
    }
    getButton(): number {
        return this._button;
    }
    /** 测试辅助：模拟鼠标移动到新位置 */
    moveTo(uiX: number, uiY: number): void {
        this._prev = { x: this._ui.x, y: this._ui.y };
        this._ui = { x: uiX, y: uiY };
    }
}

/** 节点事件类型常量（与 Cocos 3.x 真实字符串一致，含桌面端鼠标事件） */
const NODE_EVENT_TYPE = {
    TOUCH_START: 'touch-start',
    TOUCH_MOVE: 'touch-move',
    TOUCH_END: 'touch-end',
    TOUCH_CANCEL: 'touch-cancel',
    MOUSE_DOWN: 'mouse-down',
    MOUSE_MOVE: 'mouse-move',
    MOUSE_UP: 'mouse-up',
    MOUSE_WHEEL: 'mouse-wheel',
    MOUSE_LEAVE: 'mouse-leave',
    MOUSE_ENTER: 'mouse-enter',
};

export class Node {
    static EventType = NODE_EVENT_TYPE;

    name: string;
    parent: Node | null = null;
    children: Node[] = [];
    position: Vec3 = new Vec3(0, 0, 0);
    worldPosition: Vec3 = new Vec3(0, 0, 0);
    angle = 0;
    active = true;
    layer = 0;
    private _scale: Vec3 = new Vec3(1, 1, 1);
    private _components: Component[] = [];
    private _listeners = new Map<string, ListenerRecord[]>();
    private _destroyed = false;

    constructor(name = '') {
        this.name = name;
    }

    get isValid(): boolean {
        return !this._destroyed;
    }

    get activeInHierarchy(): boolean {
        let cur: Node | null = this;
        while (cur) {
            if (!cur.active) {
                return false;
            }
            cur = cur.parent;
        }
        return true;
    }

    addChild(child: Node): void {
        if (!child || child === this) {
            return;
        }
        child.setParent(this);
    }

    setParent(parent: Node | null): void {
        if (this.parent === parent) {
            return;
        }
        if (this.parent) {
            const idx = this.parent.children.indexOf(this);
            if (idx >= 0) {
                this.parent.children.splice(idx, 1);
            }
        }
        this.parent = parent;
        if (parent && !parent.children.includes(this)) {
            parent.children.push(this);
        }
    }

    removeFromParent(): void {
        this.setParent(null);
    }

    setSiblingIndex(index: number): void {
        const p = this.parent;
        if (!p) {
            return;
        }
        const cur = p.children.indexOf(this);
        if (cur < 0) {
            return;
        }
        p.children.splice(cur, 1);
        const target = Math.max(0, Math.min(p.children.length, Math.floor(index)));
        p.children.splice(target, 0, this);
    }

    getChildByName(name: string): Node | null {
        for (const c of this.children) {
            if (c.name === name) {
                return c;
            }
        }
        return null;
    }

    getPosition(out?: Vec3): Vec3 {
        if (out) {
            return out.set(this.position.x, this.position.y, this.position.z);
        }
        return this.position.clone();
    }

    setPosition(a: any, y?: number, z?: number): void {
        if (a && typeof a === 'object') {
            this.position = new Vec3(a.x ?? 0, a.y ?? 0, a.z ?? 0);
        } else {
            this.position = new Vec3(Number(a) || 0, Number(y) || 0, Number(z) || 0);
        }
    }

    setWorldPosition(a: any, y?: number, z?: number): void {
        // mock 中父节点无偏移：世界坐标 = 本地坐标（测试不用嵌套世界坐标）
        this.setPosition(a, y, z);
        this.worldPosition = this.position.clone();
    }

    getScale(): Vec3 {
        return this._scale.clone();
    }

    setScale(a: any, y?: number, z?: number): void {
        if (a && typeof a === 'object') {
            this._scale = new Vec3(a.x ?? 1, a.y ?? 1, a.z ?? 1);
        } else {
            const sx = Number(a);
            this._scale = new Vec3(
                Number.isFinite(sx) ? sx : 1,
                y === undefined ? (Number.isFinite(sx) ? sx : 1) : y,
                z === undefined ? 1 : z,
            );
        }
    }

    addComponent(type: any): any {
        const comp: Component = new type();
        comp.node = this;
        this._components.push(comp);
        return comp;
    }

    /** 内部：移除组件并失效 */
    _removeComponent(comp: Component): boolean {
        const idx = this._components.indexOf(comp);
        if (idx < 0) {
            return false;
        }
        this._components.splice(idx, 1);
        if (typeof (comp as any)._invalidate === 'function') {
            (comp as any)._invalidate();
        }
        return true;
    }

    getComponent(type: any): any {
        if (typeof type === 'string') {
            for (const c of this._components) {
                if (c.constructor && c.constructor.name === type) {
                    return c;
                }
            }
            return null;
        }
        for (const c of this._components) {
            if (c instanceof type) {
                return c;
            }
        }
        return null;
    }

    getComponents(type: any): Component[] {
        return this._components.filter((c) => (typeof type === 'string' ? c.constructor.name === type : c instanceof type));
    }

    getComponentInChildren(type: any): any {
        const self = this.getComponent(type);
        if (self) {
            return self;
        }
        for (const c of this.children) {
            const found = c.getComponentInChildren(type);
            if (found) {
                return found;
            }
        }
        return null;
    }

    getComponentsInChildren(type: any): Component[] {
        const out: Component[] = this.getComponents(type);
        for (const c of this.children) {
            out.push(...c.getComponentsInChildren(type));
        }
        return out;
    }

    on(type: string, callback: (...args: any[]) => void, target?: any, _useCapture?: boolean): void {
        const list = this._listeners.get(type);
        const record: ListenerRecord = { fn: callback, target, once: false };
        if (list) {
            list.push(record);
        } else {
            this._listeners.set(type, [record]);
        }
    }

    once(type: string, callback: (...args: any[]) => void, target?: any, _useCapture?: boolean): void {
        const list = this._listeners.get(type);
        const record: ListenerRecord = { fn: callback, target, once: true };
        if (list) {
            list.push(record);
        } else {
            this._listeners.set(type, [record]);
        }
    }

    off(type: string, callback?: (...args: any[]) => void, target?: any, _useCapture?: boolean): void {
        const list = this._listeners.get(type);
        if (!list) {
            return;
        }
        if (!callback) {
            this._listeners.delete(type);
            return;
        }
        const remain = list.filter((r) => !(r.fn === callback && (target === undefined || r.target === target)));
        if (remain.length === 0) {
            this._listeners.delete(type);
        } else {
            this._listeners.set(type, remain);
        }
    }

    /**
     * 触发事件。触摸事件（带 propagationStopped 字段）会按 Cocos 规则向父节点冒泡，
     * 直到 propagationStopped 被置 true 或到达根节点；非触摸事件只派发给自身监听器。
     */
    emit(type: string, ...args: any[]): void {
        const list = this._listeners.get(type);
        if (list && list.length > 0) {
            const snapshot = list.slice();
            for (const record of snapshot) {
                // 触发前移除 once，避免回调内重复触发
                if (record.once) {
                    const cur = this._listeners.get(type);
                    if (cur) {
                        const idx = cur.indexOf(record);
                        if (idx >= 0) {
                            cur.splice(idx, 1);
                        }
                    }
                }
                record.fn.apply(record.target, args);
            }
        }
        const ev = args[0];
        const isTouchWithPropagation = !!ev && typeof ev === 'object' && 'propagationStopped' in ev;
        if (isTouchWithPropagation && !ev.propagationStopped && this.parent) {
            this.parent.emit(type, ...args);
        }
    }

    destroy(): boolean {
        if (this._destroyed) {
            return false;
        }
        // 先销毁子节点；再销毁组件；最后摘除父节点关系（Cocos 真实引擎延迟到帧末，mock 立即生效）
        for (const child of this.children.slice()) {
            child.destroy();
        }
        this.children = [];
        for (const comp of this._components.slice()) {
            if (typeof (comp as any)._invalidate === 'function') {
                (comp as any)._invalidate();
            }
        }
        this._components = [];
        this._destroyed = true;
        this.removeFromParent();
        return true;
    }

    destroyAllChildren(): void {
        for (const child of this.children.slice()) {
            child.destroy();
        }
    }

    /** 测试辅助：当前监听器总数（跨全部事件） */
    _listenerCount(type?: string): number {
        if (type !== undefined) {
            return this._listeners.get(type)?.length ?? 0;
        }
        let total = 0;
        for (const list of this._listeners.values()) {
            total += list.length;
        }
        return total;
    }
}

// ----------------------------------------------------------------------
// UI 与渲染组件
// ----------------------------------------------------------------------

export class UITransform extends Component {
    width = 0;
    height = 0;
    contentSize = new Size(0, 0);
    anchorX = 0.5;
    anchorY = 0.5;

    setAnchorPoint(x: number, y: number): void {
        this.anchorX = x;
        this.anchorY = y;
    }

    setContentSize(a: any, b?: number): void {
        if (a && typeof a === 'object') {
            this.width = Number(a.width) || 0;
            this.height = Number(a.height) || 0;
        } else {
            this.width = Number(a) || 0;
            this.height = Number(b) || 0;
        }
        this.contentSize = new Size(this.width, this.height);
    }

    convertToWorldSpaceAR(nodePoint: Vec3, out?: Vec3): Vec3 {
        const ox = this.node?.position?.x ?? 0;
        const oy = this.node?.position?.y ?? 0;
        const px = (nodePoint?.x ?? 0) + ox;
        const py = (nodePoint?.y ?? 0) + oy;
        if (out) {
            return out.set(px, py, nodePoint?.z ?? 0);
        }
        return new Vec3(px, py, nodePoint?.z ?? 0);
    }

    convertToNodeSpaceAR(worldPoint: Vec3, out?: Vec3): Vec3 {
        const ox = this.node?.position?.x ?? 0;
        const oy = this.node?.position?.y ?? 0;
        const px = (worldPoint?.x ?? 0) - ox;
        const py = (worldPoint?.y ?? 0) - oy;
        if (out) {
            return out.set(px, py, worldPoint?.z ?? 0);
        }
        return new Vec3(px, py, worldPoint?.z ?? 0);
    }

    getBoundingBox(): Rect {
        return new Rect(this.width * -this.anchorX, this.height * -this.anchorY, this.width, this.height);
    }

    hitTest(screenPoint: Vec2): boolean {
        const box = this.getBoundingBox();
        return box.contains(screenPoint);
    }
}

export class Graphics extends Component {
    fillColor: Color = new Color(255, 255, 255, 255);
    strokeColor: Color = new Color(255, 255, 255, 255);
    lineWidth = 1;
    lineCap = 0;
    lineJoin = 0;
    /** 绘图操作计数（调试/测试用） */
    drawCalls = 0;

    clear(): void {
        this.drawCalls++;
    }
    fill(): void {
        this.drawCalls++;
    }
    stroke(): void {
        this.drawCalls++;
    }
    rect(_x: number, _y: number, _w: number, _h: number): void {
        this.drawCalls++;
    }
    roundRect(_x: number, _y: number, _w: number, _h: number, _r: number): void {
        this.drawCalls++;
    }
    circle(_cx: number, _cy: number, _r: number): void {
        this.drawCalls++;
    }
    ellipse(_cx: number, _cy: number, _rx: number, _ry: number): void {
        this.drawCalls++;
    }
    moveTo(_x: number, _y: number): void {
        this.drawCalls++;
    }
    lineTo(_x: number, _y: number): void {
        this.drawCalls++;
    }
    arc(_cx: number, _cy: number, _r: number, _a0: number, _a1: number, _ccw?: boolean): void {
        this.drawCalls++;
    }
    close(): void {
        this.drawCalls++;
    }
    bezierCurveTo(): void {
        this.drawCalls++;
    }
    quadraticCurveTo(): void {
        this.drawCalls++;
    }
    fillRect(): void {
        this.drawCalls++;
    }
    strokeRect(): void {
        this.drawCalls++;
    }
}

export class Label extends Component {
    string = '';
    fontSize = 20;
    lineHeight = 24;
    color: Color = new Color(255, 255, 255, 255);
    isBold = false;
    isItalic = false;
    isUnderline = false;
    horizontalAlign = 1;
    verticalAlign = 1;
    overflow = 0;
    enableWrapText = true;
    useSystemFont = true;
    fontFamily = 'Arial';

    static HorizontalAlign = Object.freeze({ LEFT: 0, CENTER: 1, RIGHT: 2 });
    static VerticalAlign = Object.freeze({ TOP: 0, CENTER: 1, BOTTOM: 2 });
    static Overflow = Object.freeze({ NONE: 0, CLAMP: 1, SHRINK: 2, RESIZE_HEIGHT: 3 });
    static CacheMode = Object.freeze({ NONE: 0, BITMAP: 1, CHAR: 2 });
}

export class SpriteFrame {
    readonly name: string;
    constructor(name = '') {
        this.name = name;
    }
}

export class Sprite extends Component {
    spriteFrame: SpriteFrame | null = null;
    sizeMode = 0;
    trim = false;
    type = 0;
    fillType = 0;
    color: Color = new Color(255, 255, 255, 255);

    static SizeMode = Object.freeze({ CUSTOM: 0, TRIMMED: 1, RAW: 2 });
    static Type = Object.freeze({ SIMPLE: 0, SLICED: 1, TILED: 2, FILLED: 3 });
    static FillType = Object.freeze({ HORIZONTAL: 0, VERTICAL: 1, RADIAL: 2 });
}

export class Button extends Component {
    interactable = true;
    target: Node | null = null;
    transition = 0;
    static EventType = Object.freeze({ CLICK: 'click' });
    static Transition = Object.freeze({ NONE: 0, COLOR: 1, SPRITE: 2, SCALE: 3 });
}

export class UIOpacity extends Component {
    opacity = 255;
}

export class Layers {
    static Enum: Record<string, number> = Object.freeze({
        DEFAULT: 1 << 30,
        UI_2D: 1 << 25,
        UI_3D: 1 << 23,
    });
    static BitMask: Record<string, number> = Object.freeze({
        DEFAULT: 1 << 30,
        UI_2D: 1 << 25,
        UI_3D: 1 << 23,
    });
}

// ----------------------------------------------------------------------
// 音频
// ----------------------------------------------------------------------

export class AudioClip {
    readonly name: string;
    readonly duration: number;
    constructor(name = '', duration = 1) {
        this.name = name;
        this.duration = duration;
    }
}

/**
 * AudioSource mock：语义对齐 Cocos Creator 3.x 真实 API——
 *  - 没有 muted/mute 属性（真实引擎无此成员；静音由业务层 AudioState 控制不调用播放）；
 *  - volume 的 setter clamp 到 [0, 1]；
 *  - playOneShot(clip, volumeScale = 1) 的最终音量为 `volume × volumeScale`。
 */
export class AudioSource extends Component {
    clip: AudioClip | null = null;
    loop = false;
    playOnAwake = false;
    playing = false;
    currentTime = 0;
    duration = 0;
    /** 记录每次 playOneShot 调用：volumeScale 为传入倍率，effectiveVolume = source.volume × volumeScale（clamp 0~1） */
    oneShotCalls: Array<{ clip: AudioClip | null; volumeScale: number; effectiveVolume: number }> = [];
    playCalls = 0;
    stopCalls = 0;
    private _volume = 1;

    get volume(): number {
        return this._volume;
    }
    set volume(value: number) {
        const v = typeof value === 'number' && Number.isFinite(value) ? value : 1;
        this._volume = Math.max(0, Math.min(1, v));
    }

    play(): void {
        this.playing = true;
        this.playCalls++;
    }
    pause(): void {
        this.playing = false;
    }
    stop(): void {
        this.playing = false;
        this.stopCalls++;
    }
    playOneShot(clip: AudioClip | null, volumeScale?: number): void {
        const scale = typeof volumeScale === 'number' && Number.isFinite(volumeScale) ? volumeScale : 1;
        const effectiveVolume = Math.max(0, Math.min(1, this._volume * scale));
        this.oneShotCalls.push({ clip, volumeScale: scale, effectiveVolume });
        this.playing = true;
    }
}

// ----------------------------------------------------------------------
// 全局对象与资源加载（mock：所有资源均「不存在」，让 AssetProvider 走无资源回退）
// ----------------------------------------------------------------------

function deferCallback(cb: any, err: Error | null, value: any): void {
    if (typeof cb !== 'function') {
        return;
    }
    setTimeout(() => {
        cb(err, value);
    }, 0);
}

export interface ResourcesBundle {
    load(path: string, typeOrCb?: any, cb?: any): void;
    loadDir(dir: string, type?: any, cb?: any): void;
    get(path: string, type?: any): any;
    release(path: string, type?: any): void;
}

/** resources mock：load / loadDir 一律异步回调「找不到资源」错误；get 返回 null */
export const resources: ResourcesBundle = {
    load(path: string, typeOrCb?: any, cb?: any): void {
        const callback = typeof cb === 'function' ? cb : typeof typeOrCb === 'function' ? typeOrCb : null;
        deferCallback(callback, new Error(`[ccMock] resource not found: ${path}`), null);
    },
    loadDir(dir: string, _type?: any, cb?: any): void {
        deferCallback(cb, new Error(`[ccMock] resource directory not found: ${dir}`), null);
    },
    get(_path: string, _type?: any): any {
        return null;
    },
    release(_path: string, _type?: any): void {
        // no-op
    },
};

/**
 * director mock：仅提供 loadScene（G1 场景导航测试需要）。
 *  - loadScene 记录到 loadedScenes；可通过 mockSetSceneLoadHandler 替换失败/异步行为；
 *  - 默认回调成功（err = null），不影响原有 GameManager/测试。
 */
const sceneLoadState: {
    loadedScenes: string[];
    handler: ((sceneName: string, cb?: (err?: Error | null) => void) => void) | null;
} = {
    loadedScenes: [],
    handler: null,
};

export const director: any = {
    loadScene(sceneName: string, cb?: (err?: Error | null) => void): void {
        sceneLoadState.loadedScenes.push(sceneName);
        if (sceneLoadState.handler) {
            sceneLoadState.handler(sceneName, cb);
            return;
        }
        if (typeof cb === 'function') {
            cb(null);
        }
    },
};

/** 测试辅助：读取/清空 loadScene 调用记录，替换/恢复加载行为 */
export function getSceneLoadCalls(): string[] {
    return sceneLoadState.loadedScenes.slice();
}

export function clearSceneLoadCalls(): void {
    sceneLoadState.loadedScenes.length = 0;
}

export function mockSetSceneLoadHandler(
    handler: ((sceneName: string, cb?: (err?: Error | null) => void) => void) | null,
): void {
    sceneLoadState.handler = handler;
}
export const sys: any = {
    localStorage: null,
    platform: 'node-mock',
    os: 'node',
    isNative: false,
    isBrowser: false,
    isMiniGame: false,
};

/**
 * 引擎性能统计面板 mock（对应 Cocos Creator 3.8 的 cc.profiler）：
 *  - 初始隐藏（isShowingStats() === false），与正式游戏画面默认不显示 FPS 面板一致；
 *  - showStats / hideStats 切换显示状态并记录调用次数（供测试验证调试开关）；
 *  - 真实引擎中设置面板由引擎渲染，此处仅维护状态供业务逻辑查询。
 */
class ProfilerMock {
    private showing = false;
    showCalls = 0;
    hideCalls = 0;
    isShowingStats(): boolean {
        return this.showing;
    }
    showStats(): void {
        this.showing = true;
        this.showCalls++;
    }
    hideStats(): void {
        this.showing = false;
        this.hideCalls++;
    }
    /** 测试辅助：重置统计与显示状态 */
    _reset(): void {
        this.showing = false;
        this.showCalls = 0;
        this.hideCalls = 0;
    }
}

export const profiler = new ProfilerMock();

export function tween(target: any): any {
    const chain: any = {
        to: () => chain,
        by: () => chain,
        delay: () => chain,
        call: () => chain,
        start: () => chain,
        stop: () => chain,
    };
    return { ...chain, target };
}
