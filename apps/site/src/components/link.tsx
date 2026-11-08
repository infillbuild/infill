import { Button } from "@infill/ui/components/button";
import type { ComponentProps } from "react";
import { cn } from "./cn";

/** A plain link. `external` opens it in a new tab, without giving that page a handle on this one. */
export function Anchor({ external, ...props }: ComponentProps<"a"> & { external?: boolean }) {
    return <a {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})} {...props} />;
}

/** A quiet link in running text around the sheet (the footer): muted, ink on hover. */
export function TextLink({ className, ...props }: ComponentProps<typeof Anchor>) {
    return <Anchor className={cn("no-underline hover:text-foreground", className)} {...props} />;
}

/**
 * A link that looks like a button: the Button shared with the app (packages/ui), drawing an <a>. Every button on the site
 * goes somewhere. It points, like everything you can click on the site; the app's buttons keep the arrow.
 */
export function ButtonLink({
    href,
    external,
    className,
    ...props
}: Omit<ComponentProps<typeof Button>, "render" | "nativeButton" | "className"> & { href: string; external?: boolean; className?: string }) {
    return <Button nativeButton={false} render={<Anchor href={href} external={external} />} className={cn("cursor-pointer", className)} {...props} />;
}
