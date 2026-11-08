import type { ErrorComponentProps } from "@tanstack/react-router";
import { AlertCircle, RotateCcw } from "lucide-react";
import { Button } from "@infill/ui/components/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@infill/ui/components/empty";

/** A route failed to load or render: say what happened and offer to try again. */
export function ErrorState({ error, reset }: ErrorComponentProps) {
    return (
        <Empty className="h-full bg-viewport">
            <EmptyHeader>
                <EmptyMedia variant="icon" className="text-destructive">
                    <AlertCircle />
                </EmptyMedia>
                <EmptyTitle>Something went wrong</EmptyTitle>
                <EmptyDescription className="font-mono text-xs break-words">{error instanceof Error ? error.message : String(error)}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
                <Button size="sm" variant="outline" onClick={reset}>
                    <RotateCcw /> Try again
                </Button>
            </EmptyContent>
        </Empty>
    );
}
