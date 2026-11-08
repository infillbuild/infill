import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@infill/ui/components/card";

/** The frame of the sign-in and consent pages: the logo, a title, and the form under it. */
export function AuthCard({
    title,
    description,
    footer,
    children,
}: {
    title: string;
    description?: ReactNode;
    /** A line under the card, e.g. the terms. */
    footer?: ReactNode;
    children: ReactNode;
}) {
    return (
        <div className="flex min-h-full items-center justify-center bg-viewport p-4">
            <div className="flex w-full max-w-sm flex-col gap-6">
                <div className="flex items-center justify-center gap-2">
                    <img src="/logo.svg" alt="" className="size-6" />
                    <span className="text-base font-semibold tracking-tight">Infill</span>
                </div>
                <Card className="cell-node overflow-visible ring-border">
                    <CardHeader>
                        <CardTitle className="text-[19px] tracking-[-0.015em]">{title}</CardTitle>
                        {description && <CardDescription>{description}</CardDescription>}
                    </CardHeader>
                    <CardContent>{children}</CardContent>
                </Card>
                {footer && <p className="text-center text-xs text-muted-foreground">{footer}</p>}
            </div>
        </div>
    );
}

/** An MCP client's name for people: the one its metadata document gives, else the host of its client ID. */
export function clientLabel(clientId: string, name?: string): string {
    if (name) return name;
    try {
        return new URL(clientId).host;
    } catch {
        return clientId;
    }
}
