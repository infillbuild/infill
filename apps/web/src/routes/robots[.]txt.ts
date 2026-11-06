import { createFileRoute } from "@tanstack/react-router";
import { robotsTxt } from "@infill/site";
import { siteFile } from "@/lib/site-file";

const file = () => siteFile(robotsTxt(), "text/plain; charset=utf-8");

export const Route = createFileRoute("/robots.txt")({
    server: { handlers: { GET: file, HEAD: file } },
});
