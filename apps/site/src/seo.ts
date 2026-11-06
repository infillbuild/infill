// What the site tells search engines, link previews and AI agents about itself. Plain data and strings, with nothing that
// needs a browser or a renderer, so it can go in any bundle.

export const SITE_URL = "https://infill.build";

/** Each page's address and how it's described: its title and description in search results, and its title and image in link previews. */
export const PAGES = {
    landing: {
        path: "/",
        title: "Design Your Own 3D Prints, No CAD Skills Needed | Infill",
        shareTitle: "Design Your Own 3D Prints, No CAD Skills Needed",
        imageAlt: "If you can describe it, you can print it. A phone stand part way through printing, with the Infill logo.",
        description: "Describe what you want to make, and your agent designs it as real CAD, checks that it prints and fits, and sends it to your slicer.",
    },
    privacy: {
        path: "/privacy",
        title: "Privacy Policy | Infill",
        shareTitle: "Privacy Policy",
        imageAlt: "Privacy Policy, with the Infill logo.",
        description:
            "What data Infill collects, from your account to your projects and agent activity, how it's used, who it's shared with, and how to delete it.",
    },
    terms: {
        path: "/terms",
        title: "Terms of Service | Infill",
        shareTitle: "Terms of Service",
        imageAlt: "Terms of Service, with the Infill logo.",
        description:
            "The agreement for using Infill: who owns your designs, how they can be used, what you can't make, and what the print checks don't guarantee.",
    },
};

export type PageKey = keyof typeof PAGES;

export const isPageKey = (key: string): key is PageKey => Object.hasOwn(PAGES, key);

/** The size link previews expect; every share image is drawn at it. */
export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

/** A page's head: what it's called, where it lives, and how it looks when someone shares it. */
export function pageHead(key: PageKey) {
    const page = PAGES[key];
    const url = `${SITE_URL}${page.path}`;
    const image = `${SITE_URL}/og/${key}.png`;
    return {
        meta: [
            { title: page.title },
            { name: "description", content: page.description },
            { property: "og:type", content: "website" },
            { property: "og:site_name", content: "Infill" },
            { property: "og:title", content: page.shareTitle },
            { property: "og:description", content: page.description },
            { property: "og:url", content: url },
            { property: "og:image", content: image },
            { property: "og:image:type", content: "image/png" },
            { property: "og:image:width", content: String(OG_WIDTH) },
            { property: "og:image:height", content: String(OG_HEIGHT) },
            { property: "og:image:alt", content: page.imageAlt },
            { name: "twitter:card", content: "summary_large_image" },
            { name: "twitter:image", content: image },
        ],
        links: [{ rel: "canonical", href: url }],
    };
}

/**
 * Who and what this is, for search engines: "Infill" alone is a common word in 3D printing, so this ties the name to this
 * site. No price, since pricing isn't decided, and no link to the repository while it's private.
 */
export function structuredData() {
    const organization = `${SITE_URL}/#organization`;
    const data = {
        "@context": "https://schema.org",
        "@graph": [
            { "@type": "Organization", "@id": organization, name: "Infill", url: SITE_URL, logo: `${SITE_URL}/logo.svg` },
            {
                "@type": "WebSite",
                "@id": `${SITE_URL}/#website`,
                name: "Infill",
                alternateName: "infill.build",
                url: SITE_URL,
                inLanguage: "en",
                publisher: { "@id": organization },
            },
            {
                "@type": "SoftwareApplication",
                name: "Infill",
                url: SITE_URL,
                applicationCategory: "DesignApplication",
                operatingSystem: "Web browser",
                description: PAGES.landing.description,
                image: `${SITE_URL}/og/landing.png`,
                publisher: { "@id": organization },
            },
        ],
    };
    // Written into a <script>, so "<" can't be allowed to end it.
    return { type: "application/ld+json", children: JSON.stringify(data).replace(/</g, "\\u003c") };
}

export const robotsTxt = () => `User-agent: *
Allow: /
Disallow: /api/
Disallow: /mcp

Sitemap: ${SITE_URL}/sitemap.xml
`;

export const sitemapXml = () => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${Object.values(PAGES)
    .map((page) => `    <url><loc>${SITE_URL}${page.path}</loc></url>`)
    .join("\n")}
</urlset>
`;

/** A summary for AI agents and assistants (llmstxt.org): what Infill is and does today, including what it isn't good at. */
export const llmsTxt = () => `# Infill

> Infill lets you design your own 3D prints. Describe what you want to make, and your agent turns it into something you can print: real CAD, checked for printing, ready for your slicer.

Infill is a hosted CAD workbench for 3D printing at ${SITE_URL}. You connect an agent you already use, such as Claude Code, Codex, Cursor, OpenCode or Pi, or any other MCP client. It writes the design as a script, builds it and checks it, and you watch every build in the browser. No CAD skills are needed.

## What it checks

- Walls, overhangs and whether the part fits the plate, for your printer and material
- Every joint between parts: press, snug, sliding, loose, screw, hinge and more

## What fits

- Good fit: parts, mounts, adapters, enclosures, mechanisms, and models with geometric forms
- Not a good fit yet: organic shapes such as figurines. Infill models in exact CAD geometry, not sculpted meshes.

## Today

- Printer profiles cover Bambu Lab printers, and one-click sending to a slicer works with Bambu Studio.
- A built-in agent isn't available yet, so you need your own.

## Connect an agent

- [MCP server](${SITE_URL}/mcp): sign in with your Infill account when your client asks

## Pages

- [Home](${SITE_URL}/): what Infill is and how it works
- [Privacy Policy](${SITE_URL}/privacy)
- [Terms of Service](${SITE_URL}/terms)
`;
