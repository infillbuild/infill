import { createFileRoute } from "@tanstack/react-router";
import { docMarkdown, findDoc } from "@infill/site";
import { notOnThisServer, siteFile } from "@/lib/site-file";

// A docs page as Markdown, for agents: the same text as the page, without the site around it. Search engines are pointed
// at the page itself (the header below), so the copy doesn't compete with it.
const file = ({ params }: { params: { slug: string } }) => {
    const doc = findDoc(params.slug);
    if (!doc) return notOnThisServer();
    const response = siteFile(docMarkdown(doc), "text/markdown; charset=utf-8");
    if (response.ok) response.headers.set("link", `<https://infill.build${doc.path}>; rel="canonical"`);
    return response;
};

export const Route = createFileRoute("/docs/{$slug}.md")({
    server: { handlers: { GET: file, HEAD: file } },
});
