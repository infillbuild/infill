// Counting for the limits on what one user may use (config.limits). Where each limit applies is with what it limits:
// projects, builds and storage in workspace.ts, running sandboxes in e2b.ts.

/**
 * How often something happened for a key within the last `windowMs`, kept in memory: this server is the only one, and a
 * restart forgetting the last minutes only makes the limit more generous for that long.
 */
export class RollingCount {
    private readonly times = new Map<string, number[]>();

    constructor(private readonly windowMs: number) {}

    /**
     * Counts one more for the key, unless that would make more than `max` within the window: then it counts nothing and
     * returns how long until there's room again, in ms. Returns 0 when it counted.
     */
    take(key: string, max: number, now = Date.now()): number {
        const recent = (this.times.get(key) ?? []).filter((at) => now - at < this.windowMs);
        const oldest = recent[0];
        if (recent.length >= max && oldest !== undefined) {
            this.times.set(key, recent);
            return oldest + this.windowMs - now;
        }
        recent.push(now);
        this.times.set(key, recent);
        // Keys nobody has used for a window are let go of, so the map holds only who is active.
        if (this.times.size > 1000) for (const [k, at] of this.times) if (now - (at.at(-1) ?? 0) >= this.windowMs) this.times.delete(k);
        return 0;
    }
}
