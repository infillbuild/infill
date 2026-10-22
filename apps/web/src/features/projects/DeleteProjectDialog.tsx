import { useNavigate } from "@tanstack/react-router";
import type { ProjectSummary } from "@infill/schemas";
import { useDeleteProject } from "@/api/projects";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useLive } from "@/stores/live";

export function DeleteProjectDialog({ project, onClose }: { project: ProjectSummary | null; onClose: () => void }) {
    const deleteProject = useDeleteProject();
    const navigate = useNavigate();
    const close = () => {
        deleteProject.reset();
        onClose();
    };
    const confirm = () => {
        if (!project) return;
        deleteProject.mutate(project.id, {
            onSuccess: () => {
                close();
                // Gone from the screen too: on to the next project, or the empty state.
                if (useLive.getState().viewing === project.id) void navigate({ to: "/projects", replace: true });
            },
        });
    };
    return (
        <ConfirmDialog
            open={project !== null}
            title={`Delete “${project?.name ?? ""}”?`}
            confirmLabel="Delete project"
            destructive
            busy={deleteProject.isPending}
            error={deleteProject.error?.message ?? null}
            onConfirm={confirm}
            onCancel={close}
        >
            <p>
                This permanently deletes the project
                {project?.latestVersion ? ` and all ${project.latestVersion} version${project.latestVersion === 1 ? "" : "s"}` : ""}, its code and its links. It
                can't be undone.
            </p>
            <p className="mt-2">Files you already exported (3MF, STEP, STL) stay in the exports folder.</p>
        </ConfirmDialog>
    );
}
