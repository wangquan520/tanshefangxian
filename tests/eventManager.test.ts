/**
 * EventManager 事件总线测试
 *
 * 覆盖：on/emit 参数传递、off 取消、once 只触发一次、多监听器顺序、
 *       监听器抛错隔离、emit 期间增删监听器不崩、clear/clearTarget、GameEvents 类型。
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventBus, EventManager, eventBus, GameState, type GameEvents } from '../assets/scripts/core/EventManager';

beforeEach(() => {
    eventBus.clear();
});

describe('EventBus 基础功能', () => {
    it('on + emit 传递参数，多监听器按注册顺序全部执行', () => {
        const calls: string[] = [];
        eventBus.on('goldChanged', (gold: number, delta: number) => calls.push(`a:${gold}:${delta}`));
        eventBus.on('goldChanged', (gold: number, delta: number) => calls.push(`b:${gold}:${delta}`));
        eventBus.emit('goldChanged', 100, 30);
        assert.deepEqual(calls, ['a:100:30', 'b:100:30']);
    });

    it('未注册的事件 emit 不报错', () => {
        assert.doesNotThrow(() => eventBus.emit('battleWin', 1, 40));
    });

    it('不同事件互不干扰', () => {
        let goldCalls = 0;
        let lifeCalls = 0;
        eventBus.on('goldChanged', () => goldCalls++);
        eventBus.on('lifeChanged', () => lifeCalls++);
        eventBus.emit('goldChanged', 10, 10);
        assert.equal(goldCalls, 1);
        assert.equal(lifeCalls, 0);
    });

    it('off 按函数取消监听；on 返回的取消函数可用', () => {
        let count = 0;
        const fn = (): void => {
            count++;
        };
        eventBus.on('lifeChanged', fn);
        eventBus.on('lifeChanged', fn);
        eventBus.emit('lifeChanged', 4, -1);
        assert.equal(count, 2);

        eventBus.off('lifeChanged', fn);
        eventBus.emit('lifeChanged', 3, -1);
        assert.equal(count, 2);

        const cancel = eventBus.on('lifeChanged', fn);
        cancel();
        eventBus.emit('lifeChanged', 2, -1);
        assert.equal(count, 2);
    });

    it('off 不传函数时清空该事件全部监听', () => {
        let a = 0;
        let b = 0;
        eventBus.on('goldChanged', () => a++);
        eventBus.on('goldChanged', () => b++);
        eventBus.on('lifeChanged', () => a++);
        eventBus.off('goldChanged');
        eventBus.emit('goldChanged', 5, 5);
        eventBus.emit('lifeChanged', 5, -1);
        assert.equal(a, 1);
        assert.equal(b, 0);
    });

    it('off 对未注册的事件安全', () => {
        assert.doesNotThrow(() => eventBus.off('battleLose', () => undefined));
        assert.doesNotThrow(() => eventBus.off('pauseChanged'));
    });

    it('once 只触发一次，且不影响同一事件上的普通监听', () => {
        const log: string[] = [];
        eventBus.on('waveStart', (w: number) => log.push(`on:${w}`));
        eventBus.once('waveStart', (w: number) => log.push(`once:${w}`));
        eventBus.emit('waveStart', 1, 10);
        eventBus.emit('waveStart', 2, 10);
        assert.deepEqual(log, ['on:1', 'once:1', 'on:2']);
        assert.equal(eventBus.listenerCount('waveStart'), 1);
    });

    it('once 可通过 off 提前取消', () => {
        let count = 0;
        const fn = (): void => {
            count++;
        };
        eventBus.once('enemyKilled', fn);
        eventBus.off('enemyKilled', fn);
        eventBus.emit('enemyKilled', 'normal', 0, 0, 3);
        assert.equal(count, 0);
    });

    it('clear 清空全部事件', () => {
        let count = 0;
        eventBus.on('goldChanged', () => count++);
        eventBus.on('lifeChanged', () => count++);
        eventBus.clear();
        eventBus.emit('goldChanged', 1, 1);
        eventBus.emit('lifeChanged', 1, -1);
        assert.equal(count, 0);
    });

    it('clearTarget 移除指定目标的所有监听，保留其他目标', () => {
        const log: string[] = [];
        const targetA = { name: 'A' };
        const targetB = { name: 'B' };
        eventBus.on('goldChanged', () => log.push('A-gold'), targetA);
        eventBus.on('lifeChanged', () => log.push('A-life'), targetA);
        eventBus.on('goldChanged', () => log.push('B-gold'), targetB);
        eventBus.clearTarget(targetA);
        eventBus.emit('goldChanged', 1, 1);
        eventBus.emit('lifeChanged', 1, -1);
        assert.deepEqual(log, ['B-gold']);
    });

    it('带 target 注册时，off(event, fn, target) 只移除该 target 的记录', () => {
        const log: string[] = [];
        const targetA = { name: 'A' };
        const targetB = { name: 'B' };
        const fn = (): void => {
            log.push('shared');
        };
        eventBus.on('goldChanged', fn, targetA);
        eventBus.on('goldChanged', fn, targetB);
        eventBus.off('goldChanged', fn, targetB);
        eventBus.emit('goldChanged', 0, 0);
        assert.equal(log.length, 1);
        assert.equal(eventBus.listenerCount('goldChanged'), 1);
        eventBus.off('goldChanged', fn, targetA);
        eventBus.emit('goldChanged', 0, 0);
        assert.equal(log.length, 1);
    });

    it('off(event, fn) 不传 target 时只移除「未指定 target」的记录，带 target 的注册保留', () => {
        const log: string[] = [];
        const targetA = { name: 'A' };
        const targetB = { name: 'B' };
        const fn = (): void => {
            log.push('shared');
        };
        eventBus.on('goldChanged', fn, targetA);
        eventBus.on('goldChanged', fn, targetB);
        eventBus.on('goldChanged', fn); // 无 target
        eventBus.off('goldChanged', fn);
        eventBus.emit('goldChanged', 0, 0);
        assert.equal(log.length, 2, '仅无 target 的那条被移除');
        assert.equal(eventBus.listenerCount('goldChanged'), 2);
        // 再按 target 精确取消 A
        eventBus.off('goldChanged', fn, targetA);
        log.length = 0;
        eventBus.emit('goldChanged', 0, 0);
        assert.equal(log.length, 1, '只剩 B');
        assert.equal(eventBus.listenerCount('goldChanged'), 1);
        eventBus.off('goldChanged', fn, targetB);
        assert.equal(eventBus.listenerCount('goldChanged'), 0);
    });

    it('clearEvent 只清空指定事件', () => {
        let gold = 0;
        let life = 0;
        eventBus.on('goldChanged', () => gold++);
        eventBus.on('lifeChanged', () => life++);
        eventBus.clearEvent('goldChanged');
        eventBus.emit('goldChanged', 1, 1);
        eventBus.emit('lifeChanged', 1, -1);
        assert.equal(gold, 0);
        assert.equal(life, 1);
    });
});

describe('EventBus 同一函数多次注册（记录身份隔离回归）', () => {
    it('on(fn) + once(fn)：第一次 emit 触发 2 次，第二次只剩 on 的 1 次', () => {
        let count = 0;
        const fn = (): void => {
            count++;
        };
        eventBus.on('goldChanged', fn);
        eventBus.once('goldChanged', fn);
        eventBus.emit('goldChanged', 0, 0);
        assert.equal(count, 2, 'on 与 once 两条记录都应触发');
        assert.equal(eventBus.listenerCount('goldChanged'), 1, '只移除 once 记录，保留 on 记录');

        eventBus.emit('goldChanged', 0, 0);
        assert.equal(count, 3, '第二次 emit 只触发 on 的 1 次');
        assert.equal(eventBus.listenerCount('goldChanged'), 1);
    });

    it('once(fn) + on(fn)（反向注册顺序）：第一次 emit 也触发 2 次，第二次只剩 1 次', () => {
        let count = 0;
        const fn = (): void => {
            count++;
        };
        eventBus.once('goldChanged', fn);
        eventBus.on('goldChanged', fn);
        eventBus.emit('goldChanged', 0, 0);
        assert.equal(count, 2, 'once 在前、on 在后，两条记录都应触发');
        assert.equal(eventBus.listenerCount('goldChanged'), 1);

        eventBus.emit('goldChanged', 0, 0);
        assert.equal(count, 3);
        assert.equal(eventBus.listenerCount('goldChanged'), 1);
    });

    it('once(fn) 注册两次：第一次 emit 触发 2 次，第二次 0 次', () => {
        let count = 0;
        const fn = (): void => {
            count++;
        };
        eventBus.once('goldChanged', fn);
        eventBus.once('goldChanged', fn);
        eventBus.emit('goldChanged', 0, 0);
        assert.equal(count, 2, '两次 once 都应触发');
        assert.equal(eventBus.listenerCount('goldChanged'), 0, '两条 once 记录都已被移除');
        eventBus.emit('goldChanged', 0, 0);
        assert.equal(count, 2);
    });

    it('on(fn, A) + once(fn, A)：第一次 emit 触发 2 次，之后 on 的记录保留（count=1）', () => {
        let count = 0;
        const targetA = { name: 'A' };
        const fn = (): void => {
            count++;
        };
        eventBus.on('goldChanged', fn, targetA);
        eventBus.once('goldChanged', fn, targetA);
        eventBus.emit('goldChanged', 0, 0);
        assert.equal(count, 2, '同 target 的 on 与 once 都应触发');
        assert.equal(eventBus.listenerCount('goldChanged'), 1, '只移除 once 记录，on 记录保留');
        eventBus.emit('goldChanged', 0, 0);
        assert.equal(count, 3);
        assert.equal(eventBus.listenerCount('goldChanged'), 1);
    });

    it('once(fn) 触发后不影响同一 fn 在其他事件上的监听', () => {
        const log: string[] = [];
        const fn = (...args: number[]): void => {
            log.push(`${args[0]}`);
        };
        eventBus.once('goldChanged', fn);
        eventBus.on('lifeChanged', fn);
        eventBus.emit('goldChanged', 10, 10);
        eventBus.emit('goldChanged', 20, 10);
        eventBus.emit('lifeChanged', 30, -1);
        assert.deepEqual(log, ['10', '30'], 'goldChanged 上的 once 只触发一次，lifeChanged 上的独立监听保留');
        assert.equal(eventBus.listenerCount('goldChanged'), 0);
        assert.equal(eventBus.listenerCount('lifeChanged'), 1);
    });

    it('on/once 返回的取消函数按记录身份精确取消，只影响本次注册', () => {
        let count = 0;
        const fn = (): void => {
            count++;
        };
        const c1 = eventBus.on('goldChanged', fn);
        const c2 = eventBus.on('goldChanged', fn);
        const c3 = eventBus.once('goldChanged', fn);
        assert.equal(eventBus.listenerCount('goldChanged'), 3);
        c2();
        assert.equal(eventBus.listenerCount('goldChanged'), 2, '只取消第二条');
        c3();
        assert.equal(eventBus.listenerCount('goldChanged'), 1);
        eventBus.emit('goldChanged', 0, 0);
        assert.equal(count, 1);
        c1();
        assert.equal(eventBus.listenerCount('goldChanged'), 0);
    });

    it('重入 emit（once 内再 emit 同一事件）时 once 只触发一次，同 fn 的 on 仍每次触发', () => {
        const log: string[] = [];
        let reentered = false;
        const fn = (w: number): void => {
            log.push(`fn:${w}`);
            if (w === 1 && !reentered) {
                reentered = true;
                eventBus.emit('waveStart', 2, 10);
            }
        };
        eventBus.on('waveStart', fn);
        eventBus.once('waveStart', fn);
        eventBus.emit('waveStart', 1, 10);
        // 外层 on-fn(1) 触发并重入；内层依次执行 on-fn(2) 与 once-fn(2)，once 记录被移除；
        // 回到外层时 snapshot 里的 once-fn(1) 已不在当前列表 → 跳过，不重复触发
        assert.deepEqual(log, ['fn:1', 'fn:2', 'fn:2']);
        assert.equal(eventBus.listenerCount('waveStart'), 1, '重入结束后只剩 on 记录');
        log.length = 0;
        eventBus.emit('waveStart', 3, 10);
        assert.deepEqual(log, ['fn:3'], 'once 不会再次触发');
    });
});

describe('EventBus 异常隔离与遍历安全', () => {
    it('监听器抛错不影响后续监听器，也不向 emit 调用方抛出', () => {
        const log: string[] = [];
        const originalError = console.error;
        const errors: unknown[][] = [];
        console.error = (...args: unknown[]): void => {
            errors.push(args);
        };
        try {
            eventBus.on('bulletHit', () => {
                log.push('first');
                throw new Error('boom');
            });
            eventBus.on('bulletHit', () => log.push('second'));
            assert.doesNotThrow(() => eventBus.emit('bulletHit', 1, 2, 10, false));
        } finally {
            console.error = originalError;
        }
        assert.deepEqual(log, ['first', 'second']);
        assert.equal(errors.length, 1, '应通过 console.error 输出一次错误');
    });

    it('once 监听器抛错也已被移除，不会在下次 emit 重复触发', () => {
        const originalError = console.error;
        console.error = (): void => undefined;
        let count = 0;
        try {
            eventBus.once('waveEnd', () => {
                count++;
                throw new Error('once boom');
            });
            eventBus.on('waveEnd', () => undefined);
            eventBus.emit('waveEnd', 1);
            eventBus.emit('waveEnd', 2);
        } finally {
            console.error = originalError;
        }
        assert.equal(count, 1);
    });

    it('emit 期间 off 后续监听器不会再被调用', () => {
        const log: string[] = [];
        const fnB = (): void => {
            log.push('B');
        };
        eventBus.on('waveEnd', () => {
            log.push('A');
            eventBus.off('waveEnd', fnB);
        });
        eventBus.on('waveEnd', fnB);
        eventBus.emit('waveEnd', 1);
        assert.deepEqual(log, ['A']);
        // 后续 emit 也不会调用 B
        eventBus.emit('waveEnd', 2);
        assert.deepEqual(log, ['A', 'A']);
    });

    it('emit 期间新增的监听器不会在本次 emit 被调用，但下次会生效', () => {
        const log: string[] = [];
        let added = false;
        eventBus.on('waveEnd', () => {
            log.push('A');
            if (!added) {
                added = true;
                eventBus.on('waveEnd', () => log.push('late'));
            }
        });
        eventBus.emit('waveEnd', 1);
        assert.deepEqual(log, ['A']);
        eventBus.emit('waveEnd', 2);
        assert.deepEqual(log, ['A', 'A', 'late']);
    });

    it('emit 期间 clear() 不会导致崩溃，后续监听器被跳过', () => {
        const log: string[] = [];
        eventBus.on('waveEnd', () => {
            log.push('A');
            eventBus.clear();
        });
        eventBus.on('waveEnd', () => log.push('B'));
        assert.doesNotThrow(() => eventBus.emit('waveEnd', 1));
        assert.deepEqual(log, ['A']);
    });

    it('emit 期间递归 emit 同一事件可正常嵌套执行', () => {
        const log: string[] = [];
        eventBus.on('waveStart', (w: number) => {
            log.push(`enter:${w}`);
            if (w === 1) {
                eventBus.emit('waveStart', 2, 10);
            }
            log.push(`leave:${w}`);
        });
        eventBus.emit('waveStart', 1, 10);
        assert.deepEqual(log, ['enter:1', 'enter:2', 'leave:2', 'leave:1']);
    });
});

describe('GameEvents 类型映射与单例', () => {
    it('EventManager 与 eventBus 是同一对象，默认导出亦相同', () => {
        assert.equal(EventManager, eventBus);
    });

    it('GameState 枚举可用于 gameStateChanged 事件', () => {
        const states: string[] = [];
        eventBus.on('gameStateChanged', (from: GameState, to: GameState) => {
            states.push(`${from}->${to}`);
        });
        eventBus.emit('gameStateChanged', GameState.MainMenu, GameState.Battle);
        assert.deepEqual(states, ['main_menu->battle']);
    });

    it('可实例化独立的 EventBus 且与全局单例隔离', () => {
        const bus = new EventBus<GameEvents>();
        let globalCount = 0;
        let localCount = 0;
        eventBus.on('pauseChanged', () => globalCount++);
        bus.on('pauseChanged', (paused: boolean) => {
            if (paused) localCount++;
        });
        bus.emit('pauseChanged', true);
        assert.equal(globalCount, 0);
        assert.equal(localCount, 1);
    });

    it('所有约定事件名都能注册并触发', () => {
        const fired = new Set<string>();
        const names: Array<keyof GameEvents> = [
            'waveStart', 'waveEnd', 'enemyKilled', 'enemyReachedEnd', 'bulletFired',
            'bulletReflected', 'bulletHit', 'skillChosen', 'goldChanged', 'lifeChanged',
            'battleWin', 'battleLose', 'pauseChanged', 'gameStateChanged',
        ];
        for (const name of names) {
            eventBus.on(name, () => fired.add(name));
        }
        eventBus.emit('waveStart', 1, 10);
        eventBus.emit('waveEnd', 1);
        eventBus.emit('enemyKilled', 'normal', 0, 0, 3);
        eventBus.emit('enemyReachedEnd', 'normal', 1);
        eventBus.emit('bulletFired', 1, 0, 0, 0);
        eventBus.emit('bulletReflected', 1, 0, 2);
        eventBus.emit('bulletHit', 1, 2, 10, true);
        eventBus.emit('skillChosen', 'strong_bullet', 1);
        eventBus.emit('goldChanged', 3, 3);
        eventBus.emit('lifeChanged', 4, -1);
        eventBus.emit('battleWin', 1, 40);
        eventBus.emit('battleLose', 1, 5);
        eventBus.emit('pauseChanged', true);
        eventBus.emit('gameStateChanged', GameState.Battle, GameState.Paused);
        assert.equal(fired.size, names.length);
    });
});
