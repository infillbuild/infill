import { createFileRoute } from "@tanstack/react-router";
import { Privacy } from "@/features/site/legal/Privacy";

export const Route = createFileRoute("/_site/privacy")({
    head: () => ({
        meta: [
            { title: "Privacy policy · Infill" },
            { name: "description", content: "What Infill collects when you use infill.build, why, and what you can do about it." },
        ],
    }),
    component: Privacy,
});
