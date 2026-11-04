import type { ReactNode } from "react";
import { LEGAL } from "@/features/site/legal/facts";

/** A legal document on the site: the sheet's usual section head, then readable prose. */
export function LegalPage({ title, intro, children }: { title: string; intro: ReactNode; children: ReactNode }) {
    return (
        <section className="sec legal" aria-labelledby="legal-title">
            <header className="sec-head">
                <p className="eyebrow">Legal · Last updated {LEGAL.updated}</p>
                <h1 id="legal-title">{title}</h1>
                <p>{intro}</p>
            </header>
            <div className="legal-body">{children}</div>
        </section>
    );
}

export function Mail({ to }: { to: string }) {
    return <a href={`mailto:${to}`}>{to}</a>;
}
