import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Joins class names, and lets a later Tailwind class override an earlier one (a component's defaults, then `className`). */
export function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}
