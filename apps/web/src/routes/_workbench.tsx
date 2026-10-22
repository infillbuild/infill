import { createFileRoute } from "@tanstack/react-router";
import App from "@/App";

// The workbench needs the browser (three.js, Monaco, the WebSocket): it is never rendered on the server.
export const Route = createFileRoute("/_workbench")({
  ssr: false,
  component: App,
});
