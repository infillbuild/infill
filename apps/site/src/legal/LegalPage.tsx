import type { ReactNode } from "react";
import { eyebrow, section } from "../ui";
import { LEGAL } from "./facts";

/** A legal document on the site: the sheet's usual section head, then readable prose. */
export function LegalPage({ title, intro, children }: { title: string; intro: ReactNode; children: ReactNode }) {
    return (
        <section className={section} aria-labelledby="legal-title">
            <header className="grid max-w-[62ch] gap-3">
                <p className={eyebrow}>Legal · Last updated {LEGAL.updated}</p>
                <h1 id="legal-title" className="text-[clamp(32px,4.4vw,52px)] leading-[1.05] font-bold tracking-[-0.03em]">
                    {title}
                </h1>
                <p className="text-[17px] text-muted">{intro}</p>
            </header>
            <div className="legal-prose">{children}</div>
        </section>
    );
}

export function Mail({ to }: { to: string }) {
    return <a href={`mailto:${to}`}>{to}</a>;
}
