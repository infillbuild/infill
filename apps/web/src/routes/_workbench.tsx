import { createFileRoute, Outlet } from "@tanstack/react-router";
import { ConnectionNotice } from "@/components/ConnectionNotice";
import { Spinner } from "@/components/ui/spinner";
import { configQuery } from "@/api/app";
import { useServerEvents } from "@/api/events";
import { load } from "@/api/load";
import { profileQuery } from "@/api/profile";
import { projectListQuery } from "@/api/projects";

// The app needs the browser (three.js, Monaco, the WebSocket): it is never rendered on the server.
// The two levels below it (the projects page and the editor) each bring their own chrome; this layout keeps the live connection.
// Sign-in, once there is one, guards this layout.
export const Route = createFileRoute("/_workbench")({
    ssr: false,
    loader: ({ context: { queryClient } }) =>
        Promise.all([load(() => queryClient.query(projectListQuery)), load(() => queryClient.query(configQuery)), load(() => queryClient.query(profileQuery))]),
    pendingComponent: Connecting,
    component: WorkbenchLayout,
});

function WorkbenchLayout() {
    useServerEvents();
    return (
        <div className="flex h-full flex-col">
            <Outlet />
            <ConnectionNotice />
        </div>
    );
}

function Connecting() {
    return (
        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            <Spinner className="mr-2 size-4" /> Connecting to Infill…
        </div>
    );
}
