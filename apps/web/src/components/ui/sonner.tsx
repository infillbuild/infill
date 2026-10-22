import type { CSSProperties } from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

// shadcn's sonner wrapper: toasts in the app's card colors, following the OS theme.
function Toaster(props: ToasterProps) {
    return (
        <Sonner
            theme="system"
            className="toaster group"
            style={
                {
                    "--normal-bg": "var(--popover)",
                    "--normal-text": "var(--popover-foreground)",
                    "--normal-border": "var(--border)",
                } as CSSProperties
            }
            toastOptions={{ classNames: { toast: "text-xs", actionButton: "!bg-primary !text-primary-foreground" } }}
            {...props}
        />
    );
}

export { Toaster };
