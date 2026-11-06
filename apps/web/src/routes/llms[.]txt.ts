import { createFileRoute } from "@tanstack/react-router";
import { llmsTxt } from "@infill/site";
import { siteFile } from "@/lib/site-file";

const file = () => siteFile(llmsTxt(), "text/plain; charset=utf-8");

export const Route = createFileRoute("/llms.txt")({
    server: { handlers: { GET: file, HEAD: file } },
});
