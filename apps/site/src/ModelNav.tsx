/** Previous and next buttons, to step through the site's models by hand. `dark` for the dark band. */
export function ModelNav({ onStep, dark }: { onStep: (delta: number) => void; dark?: boolean }) {
    const tone = dark
        ? "border-dark-rule text-dark-muted hover:border-dark-accent hover:text-dark-accent"
        : "border-rule text-muted hover:border-accent hover:text-accent";
    const button = `grid size-6 cursor-pointer place-items-center border bg-transparent p-0 font-mono text-xs leading-none font-medium ${tone}`;
    return (
        <span className="inline-flex gap-1">
            <button type="button" className={button} aria-label="Previous model" onClick={() => onStep(-1)}>
                ←
            </button>
            <button type="button" className={button} aria-label="Next model" onClick={() => onStep(1)}>
                →
            </button>
        </span>
    );
}
