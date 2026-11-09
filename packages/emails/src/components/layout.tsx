/** @jsxRuntime automatic @jsxImportSource react */
// What every email shares: the drawing sheet's grey page, the logo above a rule with square nodes at its ends (where the
// website's rules cross), the white card with the message, and the footer. Styled with the brand's Tailwind theme.
import type { ReactNode } from "react";
import { Body, Button, Column, Container, Head, Heading, Html, Img, Link, Preview, Row, Section, Tailwind, Text, pixelBasedPreset } from "react-email";
import { colors, theme } from "../theme.ts";
import { LOGO } from "./logo.ts";

export type EmailProps = {
    /** Where Infill is (the public URL): links and the logo point there. */
    baseUrl: string;
};

/** The mono caption the website puts above its sections and on its wordmark. */
export function Eyebrow({ children, className = "" }: { children: ReactNode; className?: string }) {
    return (
        <Text className={`m-0 font-mono text-[11px] leading-[16px] font-medium tracking-[0.08em] text-muted-foreground uppercase ${className}`}>
            {children}
        </Text>
    );
}

/** A hairline rule with the drawing sheet's square nodes at both ends. */
function Rule() {
    return (
        <Row>
            <Column className="w-[7px]">
                <div className="h-[7px] w-[7px] bg-node" />
            </Column>
            <Column>
                <div className="h-px bg-border" />
            </Column>
            <Column className="w-[7px]">
                <div className="h-[7px] w-[7px] bg-node" />
            </Column>
        </Row>
    );
}

export function Layout({
    baseUrl,
    preview,
    label,
    reason,
    children,
}: EmailProps & {
    /** The line inboxes show after the subject. */
    preview: string;
    /** The header's caption, at the right. */
    label: string;
    /** Why this person got the email, in the footer. */
    reason: string;
    children: ReactNode;
}) {
    return (
        <Html lang="en">
            <Tailwind config={pixelBasedPreset} theme={theme}>
                <Head>
                    {/* Light only: the brand's dark theme needs a dark logo too, and most clients that darken pages do it themselves. */}
                    <meta name="color-scheme" content="light" />
                    <meta name="supported-color-schemes" content="light" />
                </Head>
                <Preview>{preview}</Preview>
                <Body className="m-0 bg-background px-3 py-10 font-sans text-foreground" style={{ backgroundColor: colors.background }}>
                    <Container className="w-full max-w-[560px]">
                        {/* Only the HTML part: the text part starts with the message. */}
                        <Section className="px-1 pb-4" data-skip-in-text="true">
                            <Row>
                                <Column>
                                    <Link href={baseUrl}>
                                        <Img src={`${baseUrl}${LOGO.path}`} width={LOGO.width} height={LOGO.height} alt="Infill" className="block" />
                                    </Link>
                                </Column>
                                <Column align="right">
                                    <Eyebrow>{label}</Eyebrow>
                                </Column>
                            </Row>
                        </Section>
                        <Rule />
                        <Section className="mt-6 border border-solid border-border bg-card px-10 py-10">{children}</Section>
                        <Section className="mt-6">
                            <Rule />
                        </Section>
                        <Section className="px-1 pt-4">
                            <Text className="m-0 text-[13px] leading-[20px] text-muted-foreground">{reason}</Text>
                            <Text
                                data-skip-in-text="true"
                                className="mt-3 mb-0 font-mono text-[11px] leading-[16px] font-medium tracking-[0.08em] text-muted-foreground uppercase"
                            >
                                <Link href={baseUrl} className="text-muted-foreground no-underline">
                                    {new URL(baseUrl).host}
                                </Link>
                                {"  ·  "}
                                <Link href={`${baseUrl}/privacy`} className="text-muted-foreground no-underline">
                                    Privacy
                                </Link>
                                {"  ·  "}
                                <Link href={`${baseUrl}/terms`} className="text-muted-foreground no-underline">
                                    Terms
                                </Link>
                            </Text>
                        </Section>
                    </Container>
                </Body>
            </Tailwind>
        </Html>
    );
}

export function Title({ children }: { children: ReactNode }) {
    return <Heading className="m-0 mt-3 text-[28px] leading-[32px] font-bold tracking-[-0.03em] text-foreground">{children}</Heading>;
}

export function Paragraph({ children, className = "" }: { children: ReactNode; className?: string }) {
    return <Text className={`m-0 mt-4 text-[15px] leading-[24px] text-muted-foreground ${className}`}>{children}</Text>;
}

/** The website's primary button: ink, square, medium weight. */
export function Action({ href, children }: { href: string; children: ReactNode }) {
    return (
        <Section className="mt-8">
            <Button href={href} className="bg-primary px-5 py-3 text-[15px] leading-[20px] font-medium text-primary-foreground no-underline">
                {children}
            </Button>
        </Section>
    );
}

/** The action's link written out, for clients that drop the button or readers who'd rather paste it. */
export function Fallback({ href }: { href: string }) {
    return (
        <Section className="mt-8 border-0 border-t border-solid border-border pt-5">
            <Text className="m-0 text-[13px] leading-[20px] text-muted-foreground">If the button doesn't work, paste this link into your browser:</Text>
            <Text className="m-0 mt-1.5 font-mono text-[12px] leading-[18px] break-all">
                <Link href={href} className="text-brand-text underline">
                    {href}
                </Link>
            </Text>
        </Section>
    );
}
