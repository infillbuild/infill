import { useNavigate } from "@tanstack/react-router";
import type { ProjectListItem } from "@infill/schemas";
import { useLeaveProject } from "@/api/projects";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useLive } from "@/stores/live";

/** Someone a project is shared with takes it off their list. Only its owner can share it with them again. */
export function LeaveProjectDialog({ project, onClose }: { project: Pick<ProjectListItem, "id" | "name" | "sharedBy"> | null; onClose: () => void }) {
    const leave = useLeaveProject();
    const navigate = useNavigate();
    const close = () => {
        leave.reset();
        onClose();
    };
    const confirm = () => {
        if (!project) return;
        leave.mutate(project.id, {
            onSuccess: () => {
                close();
                if (useLive.getState().viewing === project.id) void navigate({ to: "/projects", replace: true });
            },
        });
    };
    return (
        <ConfirmDialog
            open={project !== null}
            title={`Leave “${project?.name ?? ""}”?`}
            confirmLabel="Leave project"
            busy={leave.isPending}
            error={leave.error?.message ?? null}
            onConfirm={confirm}
            onCancel={close}
        >
            <p>The project leaves your list and you can't open it any more. {project?.sharedBy || "Its owner"} keeps it, and can share it with you again.</p>
        </ConfirmDialog>
    );
}
