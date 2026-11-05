import { IconButton } from "./components";

/** Previous and next buttons, to step through the site's models by hand. */
export function ModelNav({ onStep }: { onStep: (delta: number) => void }) {
    return (
        <span className="inline-flex gap-1">
            <IconButton aria-label="Previous model" onClick={() => onStep(-1)}>
                ←
            </IconButton>
            <IconButton aria-label="Next model" onClick={() => onStep(1)}>
                →
            </IconButton>
        </span>
    );
}
