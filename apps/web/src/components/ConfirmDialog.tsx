import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

/** A confirmation on shadcn's AlertDialog that stays open while the action runs and shows its error. */
export function ConfirmDialog({
    open,
    title,
    children,
    confirmLabel,
    destructive = false,
    busy = false,
    confirmDisabled = false,
    error,
    form,
    onConfirm,
    onCancel,
}: {
    open: boolean;
    title: string;
    children: ReactNode;
    confirmLabel: string;
    destructive?: boolean;
    busy?: boolean;
    /** Grey out the confirm button, e.g. until something was changed. */
    confirmDisabled?: boolean;
    error?: string | null;
    /** The id of a form in the dialog: the confirm button submits it instead of calling onConfirm. */
    form?: string;
    onConfirm?: () => void;
    onCancel: () => void;
}) {
    return (
        <AlertDialog open={open} onOpenChange={(next) => !next && !busy && onCancel()}>
            <AlertDialogContent aria-describedby={undefined}>
                <AlertDialogHeader>
                    <AlertDialogTitle>{title}</AlertDialogTitle>
                </AlertDialogHeader>
                <div className="text-sm text-muted-foreground">{children}</div>
                {error && <p className="text-sm text-destructive">{error}</p>}
                <AlertDialogFooter>
                    <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
                    {/* A plain button, not AlertDialogAction: that one closes the dialog before the action finishes. */}
                    <Button
                        variant={destructive ? "destructive" : "default"}
                        type={form ? "submit" : "button"}
                        form={form}
                        onClick={form ? undefined : onConfirm}
                        disabled={busy || confirmDisabled}
                    >
                        {busy && <Loader2 className="animate-spin" />}
                        {confirmLabel}
                    </Button>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
