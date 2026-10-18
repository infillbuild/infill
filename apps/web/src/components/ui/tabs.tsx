import { cn } from "@/lib/utils";

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: string; count?: number }[] }) {
  return (
    <div className="flex gap-1 rounded-lg bg-muted p-0.5" role="tablist">
      {items.map((item) => (
        <button
          key={item.value}
          role="tab"
          aria-selected={value === item.value}
          onClick={() => onChange(item.value)}
          className={cn(
            "flex-1 cursor-default rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors",
            value === item.value ? "bg-card text-foreground shadow-sm" : "hover:text-foreground",
          )}
        >
          {item.label}
          {item.count !== undefined && <span className="ml-1 text-muted-foreground/70 tabular-nums">{item.count}</span>}
        </button>
      ))}
    </div>
  );
}
