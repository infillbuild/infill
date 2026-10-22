import { useEffect, useEffectEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import type { ServerEvent } from "@infill/schemas";
import { toast } from "sonner";
import { appStateQuery, type AppState } from "@/api/app";
import { profileQuery } from "@/api/profile";
import { projectKeys } from "@/api/projects";
import { live, useLive } from "@/stores/live";

/**
 * Live server events over a WebSocket, reconnecting with backoff. Events say what changed; the matching queries are
 * refetched (or, for small known changes, updated in place). Data in the cache is otherwise never refetched.
 */
export function useServerEvents(): void {
    const queryClient = useQueryClient();
    const router = useRouter();

    const setAgentProject = (agentProjectId: string | null) =>
        queryClient.setQueryData(appStateQuery.queryKey, (s: AppState | undefined) => (s ? { ...s, agentProjectId } : s));

    const onEvent = useEffectEvent((e: ServerEvent) => {
        const viewing = useLive.getState().viewing;
        switch (e.type) {
            case "hello":
                setAgentProject(e.agentProjectId);
                break;
            case "project.focused": {
                setAgentProject(e.projectId);
                if (e.projectId === viewing) break;
                // Shown, not followed: the user decides what's on their screen.
                const projectId = e.projectId;
                const show = (name: string) =>
                    toast(`The agent is working on ${name}`, {
                        id: "agent-project",
                        duration: 10_000,
                        action: { label: "Open", onClick: () => void router.navigate({ to: "/p/$projectId", params: { projectId } }) },
                    });
                const known = queryClient.getQueryData(appStateQuery.queryKey)?.projects.find((p) => p.id === projectId);
                if (known) show(known.name);
                // A project the agent just created isn't in the list yet.
                else
                    void queryClient.query({ ...appStateQuery, staleTime: 0 }).then(
                        (app) => show(app.projects.find((p) => p.id === projectId)?.name ?? "another project"),
                        () => show("another project"),
                    );
                break;
            }
            case "projects.changed":
                void queryClient.invalidateQueries(appStateQuery);
                break;
            case "project.deleted":
                void queryClient.invalidateQueries(appStateQuery);
                if (e.projectId === viewing) void router.navigate({ to: "/projects", replace: true });
                break;
            case "files.changed":
            case "project.changed":
                void queryClient.invalidateQueries({ queryKey: projectKeys.detail(e.projectId) });
                break;
            case "build.started":
                live.setBuild(e.projectId, { state: "building" });
                break;
            case "build.finished":
                live.setBuild(e.projectId, e.ok ? { state: "idle" } : { state: "failed", error: e.error });
                void queryClient.invalidateQueries({ queryKey: projectKeys.detail(e.projectId) });
                void queryClient.invalidateQueries(appStateQuery);
                break;
            case "profile.changed":
                queryClient.setQueryData(profileQuery.queryKey, (s) => (s ? { ...s, profile: e.profile } : s));
                break;
            case "activity": {
                // Activity without a project (listing projects, reading docs) belongs to whatever is on screen.
                const projectId = e.projectId ?? viewing;
                if (projectId) live.addActivity(projectId, { tool: e.tool, detail: e.detail, at: e.at });
                break;
            }
        }
    });

    // Events sent while the socket was down are lost: after a reconnect, refetch everything that is cached.
    const onReconnect = useEffectEvent(() => void queryClient.invalidateQueries());

    useEffect(() => {
        let socket: WebSocket | null = null;
        let retry = 0;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let closed = false;
        let opened = false;

        const connect = () => {
            const proto = location.protocol === "https:" ? "wss" : "ws";
            socket = new WebSocket(`${proto}://${location.host}/ws`);
            socket.addEventListener("open", () => {
                retry = 0;
                useLive.setState({ connected: true });
                if (opened) onReconnect();
                opened = true;
            });
            socket.addEventListener("message", (msg) => {
                let event: ServerEvent;
                try {
                    event = JSON.parse(msg.data as string) as ServerEvent;
                } catch {
                    return; // malformed
                }
                onEvent(event);
            });
            socket.addEventListener("close", () => {
                useLive.setState({ connected: false });
                if (closed) return;
                timer = setTimeout(connect, Math.min(5000, 300 * 2 ** retry++));
            });
        };
        connect();
        return () => {
            closed = true;
            clearTimeout(timer);
            socket?.close();
        };
    }, []);
}
