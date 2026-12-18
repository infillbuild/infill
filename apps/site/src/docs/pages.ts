// The docs at /docs: which pages there are, in which order and group, and each page's Markdown. The pages are the .md
// files in ./content, with a title, a description and the date they were last revised at the top. Nothing here renders
// HTML (./render.ts does), so the sitemap, llms.txt and the Markdown copies can use it without the renderer.
import { agents, MCP_URL } from "../agents";
import { SITE_URL } from "../site-url";

const files = import.meta.glob<string>("./content/*.md", { query: "?raw", import: "default", eager: true });

/** The sidebar: groups in order, pages in order. A page that isn't listed here isn't published. */
const GROUPS: { title: string; slugs: string[] }[] = [
    {
        title: "Get started",
        slugs: ["introduction", "why-infill-works-this-way", "quickstart", "connect-your-agent", "core-concepts", "supported-printers-and-agents"],
    },
    { title: "Design", slugs: ["describing-parts", "giving-feedback", "parameters", "multi-part-designs", "reference-parts", "code-workspace"] },
    { title: "Check and review", slugs: ["print-checks", "design-checks", "comparing-versions", "measure-and-section"] },
    { title: "Print", slugs: ["export-and-slicing"] },
    { title: "Agents", slugs: ["mcp-tools"] },
    { title: "Account", slugs: ["pricing-and-limits", "your-designs-and-data"] },
    { title: "Help", slugs: ["faq", "troubleshooting"] },
];

/** The page at /docs itself. */
export const DOCS_HOME = "introduction";

export type Doc = {
    slug: string;
    /** Where it lives on the site: /docs for the first page, /docs/<slug> for the rest. */
    path: string;
    /** Its Markdown copy, for agents. */
    markdownPath: string;
    title: string;
    description: string;
    /** When it was last revised, "2026-12-17". */
    updated: string;
    group: string;
    /** Its headings are questions and what follows each is the answer (the FAQ). */
    faq: boolean;
    /** The Markdown under the title, with the placeholders filled in. */
    body: string;
};

/** What the Markdown can ask for: the MCP address, and the setup for each agent from the list the landing page uses. */
function fill(markdown: string): string {
    const setups = agents()
        .filter((a) => a.name !== "Other")
        .map((a) => `### ${a.name}\n\n${a.where}:\n\n\`\`\`${a.lang}\n${a.code}\n\`\`\``)
        .join("\n\n");
    return markdown.replaceAll("{{agents}}", setups).replaceAll("{{mcp_url}}", MCP_URL);
}

function read(slug: string, group: string): Doc {
    const raw = files[`./content/${slug}.md`];
    if (raw === undefined) throw new Error(`The docs list names "${slug}", but there is no content/${slug}.md.`);
    const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
    if (!match) throw new Error(`content/${slug}.md has to start with a block of "key: value" lines between "---" lines.`);
    const [, head = "", body = ""] = match;
    const meta = new Map<string, string>();
    for (const line of head.split("\n")) {
        const colon = line.indexOf(":");
        if (colon > 0) meta.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
    }
    const need = (key: string) => {
        const value = meta.get(key);
        if (!value) throw new Error(`content/${slug}.md needs "${key}:" at the top.`);
        return value;
    };
    return {
        slug,
        path: slug === DOCS_HOME ? "/docs" : `/docs/${slug}`,
        markdownPath: `/docs/${slug}.md`,
        title: need("title"),
        description: need("description"),
        updated: need("updated"),
        group,
        faq: meta.get("faq") === "true",
        body: fill(body.trim()),
    };
}

export const DOC_GROUPS: { title: string; pages: Doc[] }[] = GROUPS.map((group) => ({
    title: group.title,
    pages: group.slugs.map((slug) => read(slug, group.title)),
}));

/** Every page, in reading order. */
export const DOCS: Doc[] = DOC_GROUPS.flatMap((group) => group.pages);

export const findDoc = (slug: string): Doc | undefined => DOCS.find((doc) => doc.slug === slug);

/** The pages before and after one, for the links at its end. */
export function neighbors(doc: Doc): { previous?: Doc; next?: Doc } {
    const at = DOCS.indexOf(doc);
    return { previous: DOCS[at - 1], next: DOCS[at + 1] };
}

/** The questions and answers of an FAQ page, as plain text: each second-level heading and what follows it. */
export function questions(doc: Doc): { question: string; answer: string }[] {
    return doc.body
        .split(/^## /m)
        .slice(1)
        .map((section) => {
            const [question = "", ...rest] = section.split("\n");
            const answer = rest
                .join(" ")
                .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
                .replace(/[*_`]/g, "")
                .replace(/\s+/g, " ")
                .trim();
            return { question: question.trim(), answer };
        });
}

/**
 * A page as Markdown that stands on its own: its title and summary on top, and links that work from anywhere. This is
 * what /docs/<slug>.md serves and what llms-full.txt is made of.
 */
export function docMarkdown(doc: Doc): string {
    const body = doc.body.replace(/\]\(\/(?!\/)/g, `](${SITE_URL}/`);
    return `# ${doc.title}\n\n> ${doc.description}\n\nSource: ${SITE_URL}${doc.path} · Last updated: ${doc.updated}\n\n${body}\n`;
}
