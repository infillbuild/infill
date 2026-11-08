/** @jsxRuntime automatic @jsxImportSource react */
import type { ReactNode } from "react";
import { Column, Link, Row, Section, Text } from "react-email";
import { Action, Eyebrow, Layout, Paragraph, Title, type EmailProps } from "../components/layout.tsx";

export type WelcomeProps = EmailProps & {
    name: string;
    email: string;
};

export const welcomeSubject = "Welcome to Infill";

/** One of the numbered steps, like the website's "How it works" cells: the number in mono blue, a hairline above. */
function Step({ n, title, children }: { n: string; title: string; children: ReactNode }) {
    return (
        <Section className="border-0 border-t border-solid border-border pt-4 pb-5">
            <Row>
                <Column className="w-[44px] align-top">
                    <Text className="m-0 font-mono text-[12px] leading-[22px] font-medium text-brand-text">{n}</Text>
                </Column>
                <Column className="align-top">
                    <Text className="m-0 text-[15px] leading-[22px] font-semibold text-foreground">{title}</Text>
                    {children}
                </Column>
            </Row>
        </Section>
    );
}

export default function Welcome({ baseUrl, name, email }: WelcomeProps) {
    const mcpUrl = `${baseUrl}/mcp`;
    return (
        <Layout
            baseUrl={baseUrl}
            preview="Your account is ready. Connect your agent and describe the first thing you want to print."
            label="Welcome"
            reason={`You got this email because you created an Infill account with ${email}.`}
        >
            <Eyebrow>Your account is ready</Eyebrow>
            <Title>Welcome to Infill, {name}</Title>
            <Paragraph className="mb-8">
                Infill lets you design your own 3D prints. Describe what you want to make, and let your agent turn it into something you can print.
            </Paragraph>

            <Step n="01" title="Connect your agent">
                <Text className="m-0 mt-1 text-[14px] leading-[22px] text-muted-foreground">In your terminal, for Claude Code:</Text>
                {/* The website's terminal band: dark in both themes. */}
                <Section className="mt-2.5 bg-term px-4 py-3">
                    <Text className="m-0 font-mono text-[12px] leading-[19px] break-all text-term-ink">
                        <span className="text-node">$ </span>claude mcp add --transport http infill {mcpUrl}
                    </Text>
                </Section>
                <Text className="m-0 mt-2.5 text-[13px] leading-[20px] text-muted-foreground">
                    Codex, Cursor, VS Code and{" "}
                    <Link href={`${baseUrl}/#agent`} className="text-brand-text underline">
                        other agents
                    </Link>{" "}
                    work too: add <span className="font-mono text-[12px] text-foreground">{mcpUrl}</span> as a remote MCP server.
                </Text>
            </Step>
            <Step n="02" title="Describe it">
                <Text className="m-0 mt-1 text-[14px] leading-[22px] text-muted-foreground">
                    Say what you need in plain words: what it's for, what it attaches to, the sizes you measured.
                </Text>
            </Step>
            <Step n="03" title="Watch it build, then print it">
                <Text className="m-0 mt-1 text-[14px] leading-[22px] text-muted-foreground">
                    Every version shows up live in your browser, checked for your printer and material. When it's right, send it to your slicer.
                </Text>
            </Step>

            <Section className="border-0 border-t border-solid border-border" />
            <Action href={`${baseUrl}/projects`}>Open Infill</Action>
        </Layout>
    );
}

Welcome.PreviewProps = {
    baseUrl: "http://localhost:7777",
    name: "Sam",
    email: "sam@example.com",
} satisfies WelcomeProps;
