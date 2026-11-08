import type { ReactNode } from "react";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@infill/ui/components/empty";
import { cn } from "@/lib/utils";

/** Nothing to show here (yet): shadcn's Empty with a title, an optional line of text and an optional action. */
export function Placeholder({ title, description, children, className }: { title: string; description?: ReactNode; children?: ReactNode; className?: string }) {
    return (
        <Empty className={cn("h-full", className)}>
            <EmptyHeader>
                <EmptyTitle className="text-base">{title}</EmptyTitle>
                {description && <EmptyDescription>{description}</EmptyDescription>}
            </EmptyHeader>
            {children && <EmptyContent>{children}</EmptyContent>}
        </Empty>
    );
}
