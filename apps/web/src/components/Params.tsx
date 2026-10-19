import { useEffect, useRef, useState } from "react";
import type { Param } from "@partsmith/schemas";
import { Loader2 } from "lucide-react";
import { NativeSelect } from "@/components/ui/native-select";
import type { ParamValue } from "@/lib/api";
import { cn } from "@/lib/utils";

type Props = {
  params: Param[];
  /** Why the controls are read-only, if they are. */
  disabled: string | null;
  /** Live preview while dragging; null ends it. */
  onPreview: (name: string, value: ParamValue | null) => void;
  /** Release: rewrite the default in the code and build a version. */
  onCommit: (name: string, value: ParamValue) => Promise<void>;
};

/** Sliders and fields for the model's param() declarations. */
export function Params({ params, disabled, onPreview, onCommit }: Props) {
  return (
    <div className="space-y-3">
      {params.map((p) => (
        <ParamRow key={p.name} param={p} disabled={Boolean(disabled)} onPreview={onPreview} onCommit={onCommit} />
      ))}
      {disabled && <p className="text-xs text-muted-foreground">{disabled}</p>}
    </div>
  );
}

function ParamRow({ param, disabled, onPreview, onCommit }: { param: Param; disabled: boolean } & Pick<Props, "onPreview" | "onCommit">) {
  /** The value being dragged or typed, until the new version arrives with it. */
  const [draft, setDraft] = useState<ParamValue | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const keyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const value = draft ?? param.value;
  const numeric = typeof param.value === "number";
  const slider = numeric && param.min !== null && param.max !== null && param.max > param.min;
  const step = numeric ? stepFor(param) : 1;

  // A new version carries the committed value: drop the local draft.
  useEffect(() => {
    setDraft(null);
    setText(null);
  }, [param.value]);

  async function commit(v: ParamValue) {
    clearTimeout(keyTimer.current);
    if (v === param.value) {
      setDraft(null);
      onPreview(param.name, null);
      return;
    }
    setDraft(v);
    setBusy(true);
    try {
      await onCommit(param.name, v);
    } catch {
      setDraft(null);
    } finally {
      setBusy(false);
    }
  }

  const clamp = (n: number) => Math.min(param.max ?? Infinity, Math.max(param.min ?? -Infinity, n));
  const commitText = () => {
    if (text === null) return;
    setText(null);
    if (numeric) {
      const n = Number(text.replace(",", "."));
      if (Number.isFinite(n)) void commit(roundTo(clamp(n), 1e-6));
    } else void commit(text);
  };

  const label = (
    <label htmlFor={`param-${param.name}`} className="truncate font-mono text-xs text-muted-foreground" title={param.doc ?? undefined}>
      {param.name}
    </label>
  );
  const status = busy && <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" />;

  if (typeof param.value === "boolean") {
    return (
      <div className="flex items-center justify-between gap-3" title={param.doc ?? undefined}>
        {label}
        <span className="flex items-center gap-1.5">
          {status}
          <input id={`param-${param.name}`} type="checkbox" disabled={disabled} checked={Boolean(value)} onChange={(e) => void commit(e.target.checked)} />
        </span>
      </div>
    );
  }

  if (param.choices?.length) {
    return (
      <div className="flex items-center justify-between gap-3" title={param.doc ?? undefined}>
        {label}
        <span className="flex items-center gap-1.5">
          {status}
          <NativeSelect
            size="xs"
            id={`param-${param.name}`}
            disabled={disabled}
            value={String(value)}
            onChange={(e) => {
              const choice = param.choices!.find((c) => String(c) === e.target.value);
              if (choice !== undefined) void commit(choice);
            }}
          >
            {param.choices.map((c) => (
              <option key={String(c)} value={String(c)}>
                {String(c)}
              </option>
            ))}
          </NativeSelect>
        </span>
      </div>
    );
  }

  return (
    <div title={param.doc ?? undefined}>
      <div className="flex items-center justify-between gap-3">
        {label}
        <span className="flex items-center gap-1">
          {status}
          <input
            id={`param-${param.name}`}
            aria-label={`${param.name} value`}
            disabled={disabled}
            inputMode={numeric ? "decimal" : "text"}
            value={text ?? (numeric ? formatNumber(value as number, step) : String(value))}
            onChange={(e) => setText(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={commitText}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") setText(null);
            }}
            className={cn("h-6 rounded border border-transparent bg-transparent px-1 text-right text-sm tabular-nums hover:border-border focus:border-ring focus:outline-none", numeric ? "w-16" : "w-28")}
          />
          {param.unit && <span className="text-xs text-muted-foreground">{param.unit}</span>}
        </span>
      </div>
      {slider && (
        <input
          type="range"
          aria-label={param.name}
          disabled={disabled}
          min={param.min!}
          max={param.max!}
          step={step}
          value={value as number}
          onChange={(e) => {
            const v = roundTo(Number(e.target.value), step);
            setDraft(v);
            onPreview(param.name, v);
          }}
          onPointerUp={(e) => void commit(roundTo(Number((e.target as HTMLInputElement).value), step))}
          onKeyUp={(e) => {
            // Arrow keys: commit once the user pauses, not on every press.
            const v = roundTo(Number((e.target as HTMLInputElement).value), step);
            clearTimeout(keyTimer.current);
            keyTimer.current = setTimeout(() => void commit(v), 600);
          }}
          className="mt-1 h-4 w-full accent-[var(--accent)] disabled:opacity-50"
        />
      )}
    </div>
  );
}

/** A step that suits both the range and the precision the defaults are written with. */
function stepFor(p: Param): number {
  if (p.min === null || p.max === null || p.max <= p.min) return 0.1;
  const coarse = 10 ** (Math.floor(Math.log10(p.max - p.min)) - 2);
  const decimals = Math.max(...[p.default, p.min, p.max].map((n) => (typeof n === "number" ? (String(n).split(".")[1]?.length ?? 0) : 0)));
  return Math.max(coarse, 10 ** -decimals);
}

function roundTo(n: number, step: number): number {
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  return Number(n.toFixed(Math.min(decimals, 6)));
}

function formatNumber(n: number, step: number): string {
  const decimals = Math.min(4, Math.max(0, -Math.floor(Math.log10(step))));
  // Trim zeros after the decimal point only: 2.40 → 2.4, 20 stays 20.
  return decimals === 0 ? String(n) : n.toFixed(decimals).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}
