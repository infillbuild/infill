import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

// Modeled on shadcn's NativeSelect: the browser's own <select> (keyboard, OS picker, forms), restyled with
// appearance-none and a lucide chevron, so it matches the other controls.
const selectVariants = cva(
  "w-full min-w-0 cursor-default appearance-none rounded-md border bg-card text-foreground shadow-xs transition-colors outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      size: {
        default: "h-8 pr-8 pl-2.5 text-sm",
        sm: "h-7 pr-7 pl-2 text-xs",
        xs: "h-6 pr-6 pl-1.5 text-xs",
      },
    },
    defaultVariants: { size: "default" },
  },
);

const chevronSize = { default: "right-2.5 size-4", sm: "right-2 size-3.5", xs: "right-1.5 size-3" } as const;

export type NativeSelectProps = Omit<React.ComponentProps<"select">, "size"> & VariantProps<typeof selectVariants>;

export function NativeSelect({ className, size, ...props }: NativeSelectProps) {
  return (
    <div className={cn("relative min-w-0", className)}>
      <select className={selectVariants({ size })} {...props} />
      <ChevronDown
        aria-hidden
        className={cn("pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground", chevronSize[size ?? "default"])}
      />
    </div>
  );
}
