/** Serializes backend work while allowing urgent tasks to overtake queued work. */

export type TaskPriority = 'control' | 'foreground' | 'normal' | 'background';

type QueuedTask<T> = {
    priority: TaskPriority;
    sequence: number;
    barrier: boolean;
    run: () => Promise<T>;
    resolve: (value: T) => void;
    reject: (error: unknown) => void;
};

const priorityRank: Record<TaskPriority, number> = {
    control: 0,
    foreground: 1,
    normal: 2,
    background: 3,
};

export const createPriorityTaskQueue = () => {
    const pending: Array<QueuedTask<unknown>> = [];
    let running = false;
    let nextSequence = 0;

    const drain = async (): Promise<void> => {
        if (running) return;
        running = true;
        try {
            while (pending.length) {
                // A barrier fences off later tasks; priorities are considered only
                // within the work that is allowed to run before that fence.
                const firstBarrier = pending.findIndex((task) => task.barrier);
                const eligibleCount = firstBarrier < 0
                    ? pending.length
                    : Math.max(1, firstBarrier);
                let selectedIndex = 0;
                for (let index = 1; index < eligibleCount; index += 1) {
                    const candidate = pending[index];
                    const selected = pending[selectedIndex];
                    if (
                        priorityRank[candidate.priority] < priorityRank[selected.priority] ||
                        (
                            priorityRank[candidate.priority] === priorityRank[selected.priority] &&
                            candidate.sequence < selected.sequence
                        )
                    ) {
                        selectedIndex = index;
                    }
                }
                const task = pending.splice(selectedIndex, 1)[0];
                try {
                    task.resolve(await task.run());
                } catch (error) {
                    task.reject(error);
                }
            }
        } finally {
            running = false;
            if (pending.length) void drain();
        }
    };

    const enqueue = <T>(
        run: () => Promise<T>,
        priority: TaskPriority = 'normal',
        barrier = false
    ): Promise<T> => {
        return new Promise<T>((resolve, reject) => {
            pending.push({
                priority,
                sequence: nextSequence++,
                barrier,
                run,
                resolve: resolve as (value: unknown) => void,
                reject,
            });
            void drain();
        });
    };

    return {
        enqueue,
        pendingCount: () => pending.length,
        isRunning: () => running,
    };
};
