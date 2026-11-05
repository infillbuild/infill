// The site's recurring pieces as Tailwind class lists, so pages and components stay consistent.

/** Side padding that clears a phone's safe areas. */
export const outer = "pl-[max(16px,env(safe-area-inset-left,0px))] pr-[max(16px,env(safe-area-inset-right,0px))]";
/** The drawing sheet: a centered column between two hairline rails. */
export const sheet = "mx-auto max-w-sheet border-x border-rule";
/** A section of the sheet: opens on a rule with nodes at the rails, except the first, whose rule is the header's. */
export const section =
    "rail-nodes grid gap-9 border-t border-rule px-gutter py-[clamp(48px,7vw,88px)] first:border-t-0 first:before:content-none first:after:content-none";

export const eyebrow = "font-mono text-[11px] leading-[1.4] font-medium tracking-[0.08em] text-muted uppercase";

/** Buttons lay out as a row, so an icon after the label sits on the text's center line. */
const buttonBase = "inline-flex items-center justify-center gap-2 border font-sans leading-none font-medium whitespace-nowrap no-underline";
/** The solid black button. */
export const button = `${buttonBase} border-ink bg-ink px-5 py-[13px] text-[15px] text-ground hover:bg-ink-hover`;
export const buttonSmall = `${buttonBase} border-ink bg-ink px-3.5 py-[9px] text-sm text-ground hover:bg-ink-hover`;
/** An outlined button with no fill until hover. */
export const buttonGhost = `${buttonBase} border-ink bg-transparent px-5 py-[13px] text-[15px] text-ink hover:bg-cell`;
/** A header link as a ghost button the size of the small button: no border, a fill only on hover. */
export const navLink =
    "border border-transparent px-3 py-[9px] text-sm leading-none font-medium whitespace-nowrap text-muted no-underline hover:bg-ink/7 hover:text-ink max-[560px]:px-2";

/** The mono caption rail under a figure. */
export const figCaption = "flex flex-wrap items-center justify-between gap-3 border-t pt-2.5 font-mono text-[11px] font-medium tracking-[0.06em] tabular-nums";
