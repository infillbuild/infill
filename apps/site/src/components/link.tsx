import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "./cn";

/** A plain link. `external` opens it in a new tab, without giving that page a handle on this one. */
export function Anchor({ external, ...props }: ComponentProps<"a"> & { external?: boolean }) {
    return <a {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})} {...props} />;
}

/** A quiet link in running text around the sheet (the footer): muted, ink on hover. */
export function TextLink({ className, ...props }: ComponentProps<typeof Anchor>) {
    return <Anchor className={cn("no-underline hover:text-ink", className)} {...props} />;
}

const buttonVariants = cva(
    // A row, so an icon next to the label sits on the text's center line. Square, like the rest of the sheet.
    "group/button inline-flex items-center justify-center gap-2 border font-sans font-medium whitespace-nowrap no-underline [&_svg]:shrink-0",
    {
        variants: {
            variant: {
                /** Solid ink: the call to action. */
                solid: "border-ink bg-ink text-ground hover:bg-ink-hover",
                /** Outlined, with no fill until hover. */
                ghost: "border-ink bg-transparent text-ink hover:bg-cell",
                /** A header link: no border, a fill only on hover. */
                nav: "border-transparent text-muted hover:bg-ink/7 hover:text-ink",
            },
            // The line height comes after the font size: tailwind-merge takes a font size to reset it.
            size: {
                md: "px-5 py-[13px] text-[15px] leading-none",
                sm: "px-3.5 py-[9px] text-sm leading-none",
            },
        },
        compoundVariants: [{ variant: "nav", size: "sm", className: "px-3 max-[560px]:px-2" }],
        defaultVariants: { variant: "solid", size: "md" },
    },
);

/** A link that looks like a button. Every button on the site goes somewhere, so they are all links. */
export function ButtonLink({ variant, size, className, ...props }: ComponentProps<typeof Anchor> & VariantProps<typeof buttonVariants>) {
    return <Anchor className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
