import { createFileRoute } from "@tanstack/react-router";
import { AppProviders } from "@/components/AppProviders";
import { ConsentPage } from "@/features/auth/ConsentPage";
import { appStyles } from "@/lib/app-styles";

// Better Auth sends people here, signed in, when an MCP client asks to use Infill as them.
export const Route = createFileRoute("/consent")({
    ssr: false,
    head: appStyles,
    component: () => (
        <AppProviders>
            <ConsentPage />
        </AppProviders>
    ),
});
