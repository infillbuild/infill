import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { AppProviders } from "@/components/AppProviders";
import { ConnectionNotice } from "@/components/ConnectionNotice";
import { Spinner } from "@infill/ui/components/spinner";
import { configQuery } from "@/api/app";
import { ApiError } from "@/api/client";
import { useServerEvents } from "@/api/events";
import { load } from "@/api/load";
import { profileQuery } from "@/api/profile";
import { projectListQuery } from "@/api/projects";
import { appStyles } from "@/lib/app-styles";

// The app needs the browser (three.js, Monaco, the WebSocket): it is never rendered on the server.
// The two levels below it (the projects page and the editor) each bring their own chrome; this layout keeps the live connection.
// With sign-in required and nobody signed in, the API answers 401: the layout sends people to sign in, and back here after.
export const Route = createFileRoute("/_workbench")({
    ssr: false,
    loader: async ({ context: { queryClient }, location }) => {
        try {
            await Promise.all([
                load(() => queryClient.query(projectListQuery)),
                load(() => queryClient.query(configQuery)),
                load(() => queryClient.query(profileQuery)),
            ]);
        } catch (err) {
            if (err instanceof ApiError && err.status === 401) throw redirect({ to: "/sign-in", search: { redirect: location.href } });
            throw err;
        }
    },
    pendingComponent: Connecting,
    head: appStyles,
    component: WorkbenchLayout,
});

function WorkbenchLayout() {
    useServerEvents();
    return (
        <AppProviders>
            <div className="flex h-full flex-col">
                <Outlet />
                <ConnectionNotice />
            </div>
        </AppProviders>
    );
}

function Connecting() {
    return (
        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            <Spinner className="mr-2 size-4" /> Connecting to Infill…
        </div>
    );
}
