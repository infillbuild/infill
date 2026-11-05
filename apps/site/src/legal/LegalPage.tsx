import type { ReactNode } from "react";
import { Prose, Section, SectionHead } from "../components";
import { LEGAL } from "./facts";

/** A legal document on the site: the sheet's usual section head, then readable prose. */
export function LegalPage({ title, intro, children }: { title: string; intro: ReactNode; children: ReactNode }) {
    return (
        <Section aria-labelledby="legal-title">
            <SectionHead level={1} label={`Legal · Last updated ${LEGAL.updated}`} title={title} id="legal-title">
                {intro}
            </SectionHead>
            <Prose>{children}</Prose>
        </Section>
    );
}

export function Mail({ to }: { to: string }) {
    return <a href={`mailto:${to}`}>{to}</a>;
}
