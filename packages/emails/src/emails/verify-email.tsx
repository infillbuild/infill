/** @jsxRuntime automatic @jsxImportSource react */
import { Action, Eyebrow, Fallback, Layout, Paragraph, Title, type EmailProps } from "../components/layout.tsx";

export type VerifyEmailProps = EmailProps & {
    name: string;
    email: string;
    /** Better Auth's verification link: it marks the address verified and signs the person in. */
    url: string;
};

export const verifyEmailSubject = "Confirm your email for Infill";

export default function VerifyEmail({ baseUrl, name, email, url }: VerifyEmailProps) {
    return (
        <Layout
            baseUrl={baseUrl}
            preview="Confirm your email to finish setting up your Infill account."
            label="Confirm email"
            reason={`You got this email because someone created an Infill account with ${email}. If it wasn't you, ignore it: no account is set up until the link is opened.`}
        >
            <Eyebrow>Account</Eyebrow>
            <Title>Confirm your email</Title>
            <Paragraph>
                Hi {name}, confirm that <span className="font-medium text-foreground">{email}</span> is your address to finish setting up your Infill account.
            </Paragraph>
            <Action href={url}>Confirm email</Action>
            <Paragraph className="text-[13px] leading-[20px]">The link works for 24 hours. It signs you in, so keep it to yourself.</Paragraph>
            <Fallback href={url} />
        </Layout>
    );
}

VerifyEmail.PreviewProps = {
    baseUrl: "http://localhost:7777",
    name: "Sam",
    email: "sam@example.com",
    url: "http://localhost:7777/api/auth/verify-email?token=eyJhbGciOiJIUzI1NiJ9.preview&callbackURL=%2Fsign-in%3Fverified%3D1",
} satisfies VerifyEmailProps;
