import { cva } from "class-variance-authority";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "./cn";
import { Eyebrow } from "./eyebrow";
import { ToneContext, useTone, type Tone } from "./tone";

const sectionVariants = cva(
    // Opens on a rule with nodes at the rails, except the first, whose rule is the header's.
    "rail-nodes grid scroll-mt-16 gap-9 border-t border-rule px-gutter py-[clamp(48px,7vw,88px)] first:border-t-0 first:before:content-none first:after:content-none",
    {
        variants: {
            tone: {
                light: "",
                dark: "bg-dark text-dark-ink",
            },
        },
        defaultVariants: { tone: "light" },
    },
);

/** A section of the sheet. `tone="dark"` makes it the dark band, and everything inside it follows. */
export function Section({ tone = "light", className, ...props }: ComponentProps<"section"> & { tone?: Tone }) {
    return (
        <ToneContext value={tone}>
            <section className={cn(sectionVariants({ tone }), className)} {...props} />
        </ToneContext>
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
    const dark = useTone() === "dark";
    return <p className={cn("text-[17px]", dark ? "text-dark-muted" : "text-muted")}>{children}</p>;
}
