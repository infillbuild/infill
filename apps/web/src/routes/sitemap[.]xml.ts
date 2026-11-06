import { createFileRoute } from "@tanstack/react-router";
import { sitemapXml } from "@infill/site";
import { siteFile } from "@/lib/site-file";

const file = () => siteFile(sitemapXml(), "application/xml; charset=utf-8");

export const Route = createFileRoute("/sitemap.xml")({
    server: { handlers: { GET: file, HEAD: file } },
});
