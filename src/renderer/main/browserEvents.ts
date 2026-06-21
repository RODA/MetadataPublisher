/** Minimal in-memory event target used when renderer code runs without Electron IPC. */

type Listener = (...args: unknown[]) => void;

export class EventEmitter {
    private listeners = new Map<string, Set<Listener>>();

    emit(channel: string, ...args: unknown[]) {
        const current = this.listeners.get(channel);
        if (!current) return false;
        for (const listener of Array.from(current)) {
            listener(...args);
        }
        return current.size > 0;
    }

    on(channel: string, listener: Listener) {
        const current = this.listeners.get(channel) ?? new Set<Listener>();
        current.add(listener);
        this.listeners.set(channel, current);
        return this;
    }

    off(channel: string, listener: Listener) {
        this.listeners.get(channel)?.delete(listener);
        return this;
    }

    once(channel: string, listener: Listener) {
        const wrapped = (...args: unknown[]) => {
            this.off(channel, wrapped);
            listener(...args);
        };
        return this.on(channel, wrapped);
    }

    listenerCount(channel: string) {
        return this.listeners.get(channel)?.size ?? 0;
    }
}
