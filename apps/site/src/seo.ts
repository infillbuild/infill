// What the site tells search engines, link previews and AI agents about itself. Plain data and strings, with nothing that
// needs a browser or a renderer, so it can go in any bundle.

import { DOC_GROUPS, DOCS, DOCS_HOME, docMarkdown, questions, type Doc } from "./docs/pages";
import { REPO_URL, SITE_URL, X_URL } from "./site-url";

export { SITE_URL };

/** Each page's address and how it's described: its title and description in search results, and its title and image in link previews. */
export const PAGES = {
    landing: {
        path: "/",
        title: "Design Your Own 3D Prints, No CAD Skills Needed | Infill",
        shareTitle: "Design Your Own 3D Prints, No CAD Skills Needed",
        imageAlt: "If you can describe it, you can print it. A phone stand part way through printing, with the Infill logo.",
        description: "Describe what you want to make, and your agent designs it as real CAD, checks that it prints and fits, and sends it to your slicer.",
    },
    docs: {
        path: "/docs",
        title: "Infill Docs: Design 3D Prints with Your AI Agent",
        shareTitle: "Docs",
        imageAlt: "Docs, with the Infill logo.",
        description: "How to use Infill: connect your agent, describe a part, check that it prints and fits, and send it to your slicer.",
    },
    privacy: {
        path: "/privacy",
        title: "Privacy Policy | Infill",
        shareTitle: "Privacy Policy",
        imageAlt: "Privacy Policy, with the Infill logo.",
        description: "How Infill collects, uses and protects your data, and the choices you have.",
    },
    terms: {
        path: "/terms",
        title: "Terms of Service | Infill",
        shareTitle: "Terms of Service",
        imageAlt: "Terms of Service, with the Infill logo.",
        description: "The terms that govern your use of Infill, including your account, your designs and acceptable use.",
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
            {
                "@type": "Organization",
                "@id": organization,
                name: "Infill",
                url: SITE_URL,
                logo: `${SITE_URL}/logo.svg`,
                sameAs: [REPO_URL, X_URL],
            },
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
                license: "https://www.gnu.org/licenses/agpl-3.0.html",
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

/** Every page once: the site's own, then the docs with the day each was last revised (/docs itself is the first of them). */
export const sitemapXml = () => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[
    ...Object.values(PAGES)
        .filter((page) => page.path !== PAGES.docs.path)
        .map((page) => `    <url><loc>${SITE_URL}${page.path}</loc></url>`),
    ...DOCS.map((doc) => `    <url><loc>${SITE_URL}${doc.path}</loc><lastmod>${doc.updated}</lastmod></url>`),
].join("\n")}
</urlset>
`;

/**
 * A docs page's head: its own title and description, where it lives, its Markdown copy for agents, and what it is for
 * search engines (an article in the docs, where it sits in them, and for the FAQ its questions and answers).
 */
export function docHead(doc: Doc) {
    const url = `${SITE_URL}${doc.path}`;
    const image = `${SITE_URL}/og/docs.png`;
    const title = doc.slug === DOCS_HOME ? PAGES.docs.title : `${doc.title} | Infill Docs`;
    const organization = { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: "Infill", url: SITE_URL };
    const graph: object[] = [
        {
            "@type": "TechArticle",
            "@id": `${url}#article`,
            headline: doc.title,
            description: doc.description,
            url,
            mainEntityOfPage: url,
            inLanguage: "en",
            dateModified: doc.updated,
            image,
            author: organization,
            publisher: organization,
            isPartOf: { "@id": `${SITE_URL}/#website` },
        },
        {
            "@type": "BreadcrumbList",
            itemListElement: [
                { "@type": "ListItem", position: 1, name: "Infill", item: SITE_URL },
                { "@type": "ListItem", position: 2, name: "Docs", item: `${SITE_URL}/docs` },
                ...(doc.slug === DOCS_HOME ? [] : [{ "@type": "ListItem", position: 3, name: doc.title, item: url }]),
            ],
        },
    ];
    if (doc.faq)
        graph.push({
            "@type": "FAQPage",
            "@id": `${url}#faq`,
            mainEntity: questions(doc).map(({ question, answer }) => ({
                "@type": "Question",
                name: question,
                acceptedAnswer: { "@type": "Answer", text: answer },
            })),
        });
    return {
        meta: [
            { title },
            { name: "description", content: doc.description },
            { property: "og:type", content: "article" },
            { property: "og:site_name", content: "Infill" },
            { property: "og:title", content: doc.title },
            { property: "og:description", content: doc.description },
            { property: "og:url", content: url },
            { property: "og:image", content: image },
            { property: "og:image:type", content: "image/png" },
            { property: "og:image:width", content: String(OG_WIDTH) },
            { property: "og:image:height", content: String(OG_HEIGHT) },
            { property: "og:image:alt", content: PAGES.docs.imageAlt },
            { property: "article:modified_time", content: doc.updated },
            { name: "twitter:card", content: "summary_large_image" },
            { name: "twitter:image", content: image },
        ],
        links: [
            { rel: "canonical", href: url },
            { rel: "alternate", type: "text/markdown", href: `${SITE_URL}${doc.markdownPath}`, title: `${doc.title} as Markdown` },
            { rel: "alternate", type: "text/plain", href: `${SITE_URL}/llms.txt`, title: "llms.txt" },
        ],
        scripts: [{ type: "application/ld+json", children: JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c") }],
    };
}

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
- You bring your own agent: any MCP client, such as Claude, ChatGPT, Codex or Cursor.

## Price and limits

- Free during early access, with no payment details. It will be a paid product later; pricing isn't decided.
- Per account: 25 projects, 1 GB of saved versions, 30 builds started in any 10 minutes, 2 projects building at once. Higher limits on request from the account page.

## Connect an agent

- [MCP server](${SITE_URL}/mcp): a remote MCP server (streamable HTTP, OAuth). Sign in with your Infill account when your client asks.
- [Connect your agent](${SITE_URL}/docs/connect-your-agent.md): the command or config entry for each agent

${DOC_GROUPS.map(
    (group) => `## Docs: ${group.title}

${group.pages.map((doc) => `- [${doc.title}](${SITE_URL}${doc.markdownPath}): ${doc.description}`).join("\n")}`,
).join("\n\n")}

## Pages

- [Home](${SITE_URL}/): what Infill is and how it works
- [Privacy Policy](${SITE_URL}/privacy)
- [Terms of Service](${SITE_URL}/terms)

## Optional

- [All docs in one file](${SITE_URL}/llms-full.txt)
`;

/** Every docs page in one file, in reading order, for an agent that wants all of it in one request. */
export const llmsFullTxt = () => `# Infill Docs

> ${PAGES.docs.description}

${DOCS.map((doc) => docMarkdown(doc).replace(/^(#+) /gm, "#$1 ")).join("\n---\n\n")}`;
