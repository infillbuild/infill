import { cva } from "class-variance-authority";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "./cn";
import { Eyebrow } from "./eyebrow";

// Opens on a rule with nodes at the rails, except the first, whose rule is the header's.
const RULE = "rail-nodes scroll-mt-16 border-t border-border first:border-t-0 first:before:content-none first:after:content-none";
const BODY = "grid gap-9 px-gutter py-[clamp(48px,7vw,88px)]";

/**
 * A section of the sheet. `tone="dark"` makes it the dark band: everything inside takes the dark colors by itself (the
 * `dark` class), while the band's top rule and its nodes stay the sheet's. `className` goes on the band's body.
 */
export function Section({ tone = "light", className, children, ...props }: ComponentProps<"section"> & { tone?: "light" | "dark" }) {
    if (tone === "dark")
        return (
            <section className={RULE} {...props}>
                <div className={cn("dark bg-background text-foreground", BODY, className)}>{children}</div>
            </section>
        );
    return (
        <section className={cn(RULE, BODY, className)} {...props}>
            {children}
        </section>
    );
}

const titleVariants = cva("leading-[1.05] font-bold tracking-[-0.03em]", {
    variants: {
        level: {
            1: "text-[clamp(32px,4.4vw,52px)]",
            2: "text-[clamp(28px,3.6vw,44px)]",
        },
    },
    defaultVariants: { level: 2 },
});

/**
 * A section's eyebrow, heading and intro. `id` goes on the heading, for the section's `aria-labelledby`. `level={1}`
 * for the page's own title (the legal pages).
 */
export function SectionHead({
    label,
    title,
    id,
    level = 2,
    children,
}: {
    label: ReactNode;
    title: ReactNode;
    id: string;
    level?: 1 | 2;
    children?: ReactNode;
}) {
    const Heading = level === 1 ? "h1" : "h2";
    return (
        <header className="grid max-w-[62ch] gap-3">
            <Eyebrow>{label}</Eyebrow>
            <Heading id={id} className={titleVariants({ level })}>
                {title}
            </Heading>
            {children && <SectionIntro>{children}</SectionIntro>}
        </header>
    );
}

function SectionIntro({ children }: { children: ReactNode }) {
    return <p className="text-[17px] text-muted-foreground">{children}</p>;
}
