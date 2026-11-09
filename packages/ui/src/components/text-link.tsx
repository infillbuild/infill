import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@infill/ui/lib/utils";

// A link inside running text, with the pointer cursor (unlike Button, which keeps the arrow). With `href` it's a link;
// without, it's a button that does something on the page, such as switching forms.
const textLinkVariants = cva("cursor-pointer underline-offset-4 disabled:pointer-events-none disabled:opacity-50", {
    variants: {
        variant: {
            /** Stands out from the text around it. */
            default: "font-medium text-foreground hover:underline",
            /** Quiet until hovered. */
            muted: "text-muted-foreground hover:text-foreground hover:underline",
            /** Takes the colour of the text around it, so it's always underlined. */
            inline: "underline hover:text-foreground",
        },
    },
    defaultVariants: {
        variant: "default",
    },
});

type TextLinkProps = VariantProps<typeof textLinkVariants> &
    ((React.ComponentProps<"a"> & { href: string }) | (React.ComponentProps<"button"> & { href?: undefined }));

function TextLink({ className, variant, ...props }: TextLinkProps) {
    const classes = cn(textLinkVariants({ variant, className }));
    if (props.href !== undefined) return <a data-slot="text-link" className={classes} {...props} />;
    return <button data-slot="text-link" type="button" className={classes} {...props} />;
}

export { TextLink, textLinkVariants };
