import { createFileRoute } from "@tanstack/react-router";
import { ConsentPage } from "@/features/auth/ConsentPage";

// Better Auth sends people here, signed in, when an MCP client asks to use Infill as them.
export const Route = createFileRoute("/consent")({
    ssr: false,
    component: ConsentPage,
});
