import { createFileRoute } from "@tanstack/react-router";
import { isPageKey } from "@infill/site";
import { notOnThisServer, showsSite, siteFile } from "@/lib/site-file";

// A page's share image (apps/site/src/og). A known page or nothing, so a request can only ever draw a handful of images.
const image = async ({ params }: { params: { page: string } }) => {
    if (!showsSite() || !isPageKey(params.page)) return notOnThisServer();
    const { renderOgImage } = await import("@infill/site/og");
    // Not forever, as the address doesn't change when the design does.
    return siteFile(await renderOgImage(params.page), "image/png", "public, max-age=86400");
};

export const Route = createFileRoute("/og/{$page}.png")({
    server: { handlers: { GET: image, HEAD: image } },
});
