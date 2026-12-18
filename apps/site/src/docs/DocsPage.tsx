import { Eyebrow, Section, cn } from "../components";
import { DOC_GROUPS, neighbors, type Doc } from "./pages";
import { renderDoc } from "./render";

const DATE = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/** The pages by group. The current one is marked for screen readers and by its rule. */
function PageList({ current }: { current: Doc }) {
    return (
        <div className="grid gap-6">
            {DOC_GROUPS.map((group) => (
                <div key={group.title} className="grid gap-2">
                    <Eyebrow>{group.title}</Eyebrow>
                    <ul className="grid">
                        {group.pages.map((page) => (
                            <li key={page.slug}>
                                <a
                                    href={page.path}
                                    aria-current={page === current ? "page" : undefined}
                                    className="-ml-px block border-l border-border py-1 pl-3 text-sm text-muted-foreground no-underline hover:text-foreground aria-[current=page]:border-brand aria-[current=page]:font-medium aria-[current=page]:text-foreground"
                                >
                                    {page.title}
                                </a>
                            </li>
                        ))}
                    </ul>
                </div>
            ))}
        </div>
    );
}

function Neighbor({ doc, label, className }: { doc: Doc; label: string; className?: string }) {
    return (
        <a href={doc.path} className={cn("grid gap-1 border border-border px-4 py-3 text-foreground no-underline hover:border-muted-foreground", className)}>
            <Eyebrow as="span">{label}</Eyebrow>
            <span className="text-[15px] font-medium">{doc.title}</span>
        </a>
    );
}

/**
 * One page of the docs: the page list on the left (a menu that folds away on a phone), the page itself, and its headings
 * on the right. All of it is in the HTML the server sends, so a reader that runs no scripts gets the whole page.
 */
export function DocsPage({ doc }: { doc: Doc }) {
    const { html, headings } = renderDoc(doc);
    const { previous, next } = neighbors(doc);
    return (
        <Section
            aria-labelledby="doc-title"
            className="gap-8 pt-[clamp(28px,3.5vw,44px)] lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-12 xl:grid-cols-[200px_minmax(0,1fr)_180px]"
        >
            {/* Stuck, it runs from the header's rule to the bottom of the window, with the section's own padding inside it, so
                a long list scrolls out of sight under the header and at the window's edge, not in the middle of the sheet. */}
            <nav
                aria-label="Docs"
                className="lg:sticky lg:top-[65px] lg:-mt-[clamp(28px,3.5vw,44px)] lg:-mb-[clamp(48px,7vw,88px)] lg:max-h-[calc(100vh-65px)] lg:[scrollbar-width:thin] lg:self-start lg:overflow-y-auto lg:pt-[clamp(28px,3.5vw,44px)] lg:pr-2 lg:pb-[clamp(48px,7vw,88px)]"
            >
                <details className="group border border-border lg:hidden">
                    <summary className="cursor-pointer px-3.5 py-2.5 text-sm font-medium">Docs · {doc.title}</summary>
                    <div className="border-t border-border px-3.5 py-4">
                        <PageList current={doc} />
                    </div>
                </details>
                <div className="hidden lg:block">
                    <PageList current={doc} />
                </div>
            </nav>

            <article className="grid min-w-0 content-start gap-7">
                <header className="grid max-w-[68ch] gap-3">
                    <Eyebrow>
                        <a href="/docs" className="text-inherit no-underline hover:text-foreground">
                            Docs
                        </a>{" "}
                        · {doc.group}
                    </Eyebrow>
                    <h1 id="doc-title" className="text-[clamp(30px,4vw,44px)] leading-[1.08] font-bold tracking-[-0.03em]">
                        {doc.title}
                    </h1>
                </header>
                <div className="docs-prose" dangerouslySetInnerHTML={{ __html: html }} />
                <footer className="grid max-w-[68ch] gap-5 border-t border-border pt-5">
                    <p className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted-foreground">
                        <span>
                            Last updated <time dateTime={doc.updated}>{DATE.format(new Date(doc.updated))}</time>
                        </span>
                        <a href={doc.markdownPath} className="text-inherit underline underline-offset-3 hover:text-foreground">
                            View as Markdown
                        </a>
                    </p>
                    {(previous || next) && (
                        <nav aria-label="More pages" className="grid gap-3 sm:grid-cols-2">
                            {previous ? <Neighbor doc={previous} label="Previous" /> : <span />}
                            {next && <Neighbor doc={next} label="Next" className="sm:text-right" />}
                        </nav>
                    )}
                </footer>
            </article>

            {headings.length > 1 && (
                <nav
                    aria-label="On this page"
                    className="hidden content-start gap-2 xl:sticky xl:top-[calc(65px+clamp(28px,3.5vw,44px))] xl:grid xl:self-start"
                >
                    <Eyebrow>On this page</Eyebrow>
                    <ul className="grid gap-1.5">
                        {headings.map((heading) => (
                            <li key={heading.id}>
                                <a href={`#${heading.id}`} className="text-[13px] leading-snug text-muted-foreground no-underline hover:text-foreground">
                                    {heading.text}
                                </a>
                            </li>
                        ))}
                    </ul>
                </nav>
            )}
        </Section>
    );
}
