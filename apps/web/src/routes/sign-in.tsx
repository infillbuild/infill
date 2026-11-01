import { createFileRoute, redirect } from "@tanstack/react-router";
import { configQuery } from "@/api/app";
import { load } from "@/api/load";
import { SignInPage } from "@/features/auth/SignInPage";

// Client-only, like the workbench: the page reads an MCP client's sign-in request from its own URL.
export const Route = createFileRoute("/sign-in")({
    validateSearch: (search: Record<string, unknown>) => ({ redirect: typeof search.redirect === "string" ? search.redirect : undefined }),
    ssr: false,
    beforeLoad: async ({ context: { queryClient } }) => {
        const config = await load(() => queryClient.query(configQuery));
        if (!config.signIn.required) throw redirect({ to: "/projects", replace: true });
    },
    component: SignInRoute,
});

function SignInRoute() {
    return <SignInPage redirect={Route.useSearch().redirect} />;
}
