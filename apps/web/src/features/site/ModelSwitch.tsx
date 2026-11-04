import type { RefObject } from "react";
import { SITE_MODELS } from "@/features/site/models";

/** Buttons to show one of the site's models. The scene marks the current one (aria-pressed) as it plays. */
export function ModelSwitch({
    current,
    buttons,
    onPick,
}: {
    current: number;
    buttons: RefObject<(HTMLButtonElement | null)[]>;
    onPick: (index: number) => void;
}) {
    return (
        <div className="model-switch" role="group" aria-label="Model">
            {SITE_MODELS.map((model, i) => (
                <button
                    key={model.url}
                    type="button"
                    ref={(el) => {
                        buttons.current[i] = el;
                    }}
                    aria-pressed={i === current}
                    onClick={() => onPick(i)}
                >
                    {model.project}
                </button>
            ))}
        </div>
    );
}

/** Mark the button of the model on show. */
export function markModel(buttons: (HTMLButtonElement | null)[], index: number) {
    buttons.forEach((button, i) => {
        const pressed = String(i === index);
        if (button && button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
    });
}
