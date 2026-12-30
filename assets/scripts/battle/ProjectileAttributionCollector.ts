import type { ProjectileTraceEvent, ProjectileTraceSink } from './ProjectileAttribution';

export interface RecordedProjectileTraceEvent {
    eventId: number;
    runId: string;
    seed: number;
    event: ProjectileTraceEvent;
}

/** 实验专用事件收集器；不参与战斗决策，也不修改模拟状态。 */
export class ProjectileAttributionCollector implements ProjectileTraceSink {
    readonly records: RecordedProjectileTraceEvent[] = [];
    private nextEventId = 1;

    constructor(
        readonly runId: string,
        readonly seed: number,
    ) {}

    onProjectileEvent(event: ProjectileTraceEvent): void {
        this.records.push({
            eventId: this.nextEventId++,
            runId: this.runId,
            seed: this.seed,
            event,
        });
    }
}
