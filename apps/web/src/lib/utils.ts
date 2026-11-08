export { cn } from "@infill/ui/lib/utils";

export function mm(n: number): string {
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export function relativeTime(iso: string, now = Date.now()): string {
    const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
    if (s < 10) return "just now";
    if (s < 60) return `${s}s ago`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m}m ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h}h ago`;
    return new Date(iso).toLocaleDateString();
}
