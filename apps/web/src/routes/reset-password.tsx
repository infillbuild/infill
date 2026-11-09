import { createFileRoute, redirect } from "@tanstack/react-router";
import { configQuery } from "@/api/app";
import { load } from "@/api/load";
import { AppProviders } from "@/components/AppProviders";
import { ResetPasswordPage } from "@/features/auth/ResetPasswordPage";
import { appStyles } from "@/lib/app-styles";

// The link in a password reset email lands here (through Better Auth, which checks it): with `token`, or with `error`
// when it has expired or was used.
export const Route = createFileRoute("/reset-password")({
    validateSearch: (search: Record<string, unknown>) => ({
        token: typeof search.token === "string" ? search.token : undefined,
        error: typeof search.error === "string" ? search.error : undefined,
    }),
    ssr: false,
    beforeLoad: async ({ context: { queryClient } }) => {
        const config = await load(() => queryClient.query(configQuery));
        if (!config.signIn.required || !config.signIn.email) throw redirect({ to: "/projects", replace: true });
    },
    head: appStyles,
    component: ResetPasswordRoute,
});

function ResetPasswordRoute() {
    const { token, error } = Route.useSearch();
    return (
        <AppProviders>
            <ResetPasswordPage token={error ? undefined : token} />
        </AppProviders>
    );
}
