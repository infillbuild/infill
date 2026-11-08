import { Button } from "@infill/ui/components/button";

/** Previous and next buttons, to step through the site's models by hand. */
export function ModelNav({ onStep }: { onStep: (delta: number) => void }) {
    return (
        <span className="inline-flex gap-1">
            <Button
                variant="outline"
                size="icon-xs"
                className="cursor-pointer font-mono text-xs text-muted-foreground"
                aria-label="Previous model"
                onClick={() => onStep(-1)}
            >
                ←
            </Button>
            <Button
                variant="outline"
                size="icon-xs"
                className="cursor-pointer font-mono text-xs text-muted-foreground"
                aria-label="Next model"
                onClick={() => onStep(1)}
            >
                →
            </Button>
        </span>
    );
}
