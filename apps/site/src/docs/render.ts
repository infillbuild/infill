// A docs page's Markdown as HTML. The Markdown is ours (./content), so the HTML is put into the page as it is.
import { Marked, type Tokens } from "marked";
import type { Doc } from "./pages";

export type Heading = { id: string; text: string };

/** A heading's anchor: its words, lowercase, joined by hyphens. */
const anchor = (text: string) =>
    text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");

const rendered = new Map<string, { html: string; headings: Heading[] }>();

/** The page's HTML and its second-level headings, for "On this page". Rendered once: the pages don't change while this runs. */
export function renderDoc(doc: Doc): { html: string; headings: Heading[] } {
    const known = rendered.get(doc.slug);
    if (known) return known;

    const headings: Heading[] = [];
    const used = new Set<string>();
    const marked = new Marked({
        gfm: true,
        renderer: {
            heading({ tokens, depth, text }: Tokens.Heading) {
                // The same heading twice on a page still gets two different anchors.
                let id = anchor(text) || "section";
                for (let n = 2; used.has(id); n++) id = `${anchor(text)}-${n}`;
                used.add(id);
                if (depth === 2) headings.push({ id, text: text.replace(/[*_`]/g, "") });
                return `<h${depth} id="${id}"><a href="#${id}">${this.parser.parseInline(tokens)}</a></h${depth}>\n`;
            },
            link({ href, title, tokens }: Tokens.Link) {
                const external = /^https?:\/\//.test(href) && !href.startsWith("https://infill.build");
                const attrs = `${title ? ` title="${title}"` : ""}${external ? ' target="_blank" rel="noopener noreferrer"' : ""}`;
                return `<a href="${href}"${attrs}>${this.parser.parseInline(tokens)}</a>`;
            },
        },
    });
    const html = marked
        .parse(doc.body, { async: false })
        // A wide table scrolls by itself instead of widening the page.
        .replaceAll("<table>", '<div class="table-scroll"><table>')
        .replaceAll("</table>", "</table></div>")
        // "> **Tip:** …" and "> **Note:** …" are callouts; any other quote is something to say to the agent.
        .replace(/<blockquote>\s*<p><strong>(Tip|Note):<\/strong>/g, '<blockquote class="callout"><p><strong>$1:</strong>');
    const result = { html, headings };
    rendered.set(doc.slug, result);
    return result;
}
