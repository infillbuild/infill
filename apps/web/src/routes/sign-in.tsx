import { createFileRoute, redirect } from "@tanstack/react-router";
import { configQuery } from "@/api/app";
import { load } from "@/api/load";
import { AppProviders } from "@/components/AppProviders";
import { SignInPage, type SignInSearch } from "@/features/auth/SignInPage";
import { appStyles } from "@/lib/app-styles";

/** A yes in the URL: `true` as the router writes it, or 1 in a link. The router validates its own output again, so both. */
const flag = (value: unknown) => value === true || value === 1 || value === "1" || undefined;

// Client-only, like the workbench: the page reads an MCP client's sign-in request from its own URL.
export const Route = createFileRoute("/sign-in")({
    validateSearch: (search: Record<string, unknown>): SignInSearch => ({
        redirect: typeof search.redirect === "string" ? search.redirect : undefined,
        verified: flag(search.verified),
        error: typeof search.error === "string" ? search.error : undefined,
        forgot: flag(search.forgot),
    }),
    ssr: false,
    beforeLoad: async ({ context: { queryClient } }) => {
        const config = await load(() => queryClient.query(configQuery));
        if (!config.signIn.required) throw redirect({ to: "/projects", replace: true });
    },
    head: appStyles,
    component: SignInRoute,
});

function SignInRoute() {
    return (
        <AppProviders>
            <SignInPage {...Route.useSearch()} />
        </AppProviders>
    );
}
