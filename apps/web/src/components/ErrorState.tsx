import type { ErrorComponentProps } from "@tanstack/react-router";
import { AlertCircle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

/** A route failed to load or render: say what happened and offer to try again. */
export function ErrorState({ error, reset }: ErrorComponentProps) {
    return (
        <div className="flex h-full items-center justify-center bg-viewport p-8">
            <div className="w-full max-w-md rounded-xl border bg-card p-5 text-sm shadow-sm">
                <p className="flex items-center gap-1.5 font-medium text-destructive">
                    <AlertCircle className="size-4" /> Something went wrong
                </p>
                <p className="mt-1.5 font-mono text-xs break-words text-muted-foreground">{error instanceof Error ? error.message : String(error)}</p>
                <Button size="sm" variant="outline" className="mt-3" onClick={reset}>
                    <RotateCcw /> Try again
                </Button>
            </div>
        </div>
    );
}
