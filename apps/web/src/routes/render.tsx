import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { appStyles } from "@/lib/app-styles";

// Headless render page: the server loads it in Chrome and calls window.infill.render() (apps/server/src/renderer.ts).
export const Route = createFileRoute("/render")({
    ssr: false,
    head: appStyles,
    component: RenderPage,
});

function RenderPage() {
    useEffect(() => {
        void import("@/render-page");
    }, []);
    return null;
}
