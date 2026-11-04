/** Previous and next buttons, to step through the site's models by hand. */
export function ModelNav({ onStep }: { onStep: (delta: number) => void }) {
    return (
        <span className="model-nav">
            <button type="button" aria-label="Previous model" onClick={() => onStep(-1)}>
                ←
            </button>
            <button type="button" aria-label="Next model" onClick={() => onStep(1)}>
                →
            </button>
        </span>
    );
}
