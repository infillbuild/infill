import { createFileRoute } from "@tanstack/react-router";
import { llmsFullTxt } from "@infill/site";
import { siteFile } from "@/lib/site-file";

const file = () => siteFile(llmsFullTxt(), "text/plain; charset=utf-8");

export const Route = createFileRoute("/llms-full.txt")({
    server: { handlers: { GET: file, HEAD: file } },
});
