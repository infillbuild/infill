/** @jsxRuntime automatic @jsxImportSource react */
import { Action, Eyebrow, Fallback, Layout, Paragraph, Title, type EmailProps } from "../components/layout.tsx";

export type VerifyEmailProps = EmailProps & {
    name: string;
    /** The address to confirm. */
    email: string;
    /** Better Auth's verification link: it marks the address verified and signs the person in. */
    url: string;
    /** A new address for an account that has one already (after approving the change from the old one), not a new account. */
    change?: boolean;
};

export const verifyEmailSubject = ({ change }: VerifyEmailProps) => (change ? "Confirm your new email for Infill" : "Confirm your email for Infill");

export default function VerifyEmail({ baseUrl, name, email, url, change = false }: VerifyEmailProps) {
    return (
        <Layout
            baseUrl={baseUrl}
            preview={
                change ? "Confirm your new email to switch your Infill account over to it." : "Confirm your email to finish setting up your Infill account."
            }
            label="Confirm email"
            reason={
                change
                    ? `You got this email because someone asked to move an Infill account to ${email}. If it wasn't you, ignore it: nothing changes until the link is opened.`
                    : `You got this email because someone created an Infill account with ${email}. If it wasn't you, ignore it: no account is set up until the link is opened.`
            }
        >
            <Eyebrow>Account</Eyebrow>
            <Title>{change ? "Confirm your new email" : "Confirm your email"}</Title>
            {change ? (
                <Paragraph>
                    Hi {name}, confirm that <span className="font-medium text-foreground">{email}</span> is the new address for your Infill account. You'll sign
                    in with it from then on.
                </Paragraph>
            ) : (
                <Paragraph>
                    Hi {name}, confirm that <span className="font-medium text-foreground">{email}</span> is your address to finish setting up your Infill
                    account.
                </Paragraph>
            )}
            <Action href={url}>{change ? "Confirm new email" : "Confirm email"}</Action>
            <Paragraph className="text-[13px] leading-[20px]">The link works for 24 hours. It signs you in, so keep it to yourself.</Paragraph>
            <Fallback href={url} />
        </Layout>
    );
}

VerifyEmail.PreviewProps = {
    baseUrl: "http://localhost:7777",
    name: "Sam",
    email: "sam@example.com",
    url: "http://localhost:7777/api/auth/verify-email?token=eyJhbGciOiJIUzI1NiJ9.preview&callbackURL=%2Fsign-in%3Fverified%3Dtrue",
} satisfies VerifyEmailProps;
