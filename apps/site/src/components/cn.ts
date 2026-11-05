import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** tailwind-merge, told about the site's own theme values so a `px-0` passed in replaces the gutter, and so on. */
const merge = extendTailwindMerge({
    extend: {
        theme: {
            spacing: ["gutter"],
            container: ["sheet"],
        },
    },
});

/** Joins class names, and lets a later Tailwind class override an earlier one (a component's defaults, then `className`). */
export function cn(...inputs: ClassValue[]) {
    return merge(clsx(inputs));
}
