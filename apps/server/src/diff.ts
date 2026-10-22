// Line diffs for describing human edits to the agent (since_last).

export type Hunk = {
    /** 1-based first line in the old text (where the change starts if nothing was removed). */
    oldStart: number;
    oldLines: string[];
    /** 1-based first line in the new text. */
    newStart: number;
    newLines: string[];
};

/** Changed regions between two texts, from a longest-common-subsequence line diff. */
export function diffLines(a: string, b: string): Hunk[] {
    const x = a.split("\n");
    const y = b.split("\n");
    let pre = 0;
    while (pre < x.length && pre < y.length && x[pre] === y[pre]) pre++;
    let suf = 0;
    while (suf < x.length - pre && suf < y.length - pre && x[x.length - 1 - suf] === y[y.length - 1 - suf]) suf++;
    const xm = x.slice(pre, x.length - suf);
    const ym = y.slice(pre, y.length - suf);
    if (xm.length === 0 && ym.length === 0) return [];
    // Large rewrites: one hunk is as useful as a precise diff and much cheaper.
    if (xm.length * ym.length > 4_000_000) return [{ oldStart: pre + 1, oldLines: xm, newStart: pre + 1, newLines: ym }];

    const n = xm.length;
    const m = ym.length;
    const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) lcs[i]![j] = xm[i] === ym[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
    const hunks: Hunk[] = [];
    let i = 0;
    let j = 0;
    let open: Hunk | null = null;
    const flush = () => {
        if (open) hunks.push(open);
        open = null;
    };
    while (i < n || j < m) {
        if (i < n && j < m && xm[i] === ym[j]) {
            flush();
            i++;
            j++;
        } else {
            open ??= { oldStart: pre + i + 1, oldLines: [], newStart: pre + j + 1, newLines: [] };
            if (j < m && (i >= n || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) open.newLines.push(ym[j++]!);
            else open.oldLines.push(xm[i++]!);
        }
    }
    flush();
    return hunks;
}

/** "lines 12–18, 30" in the new text. */
export function changedRanges(hunks: Hunk[]): string {
    const parts = hunks.map((h) => {
        if (h.newLines.length === 0) return `${h.newStart}`; // pure deletion: where it was
        const end = h.newStart + h.newLines.length - 1;
        return end === h.newStart ? `${h.newStart}` : `${h.newStart}–${end}`;
    });
    const single = hunks.length === 1 && hunks[0]!.newLines.length <= 1;
    return `${single ? "line" : "lines"} ${parts.join(", ")}`;
}

/** A compact unified diff (new-file line numbers), or null when it would be long. */
export function compactDiff(hunks: Hunk[], maxLines = 24): string | null {
    const out: string[] = [];
    for (const h of hunks) {
        out.push(`@@ line ${h.newStart} @@`);
        for (const l of h.oldLines) out.push(`- ${l}`);
        for (const l of h.newLines) out.push(`+ ${l}`);
    }
    return out.length <= maxLines ? out.join("\n") : null;
}
