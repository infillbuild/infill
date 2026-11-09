/** @jsxRuntime automatic @jsxImportSource react */
import { Action, Eyebrow, Fallback, Layout, Paragraph, Title, type EmailProps } from "../components/layout.tsx";

export type ApproveEmailChangeProps = EmailProps & {
    name: string;
    /** The account's address now, where this goes. */
    email: string;
    newEmail: string;
    /** Better Auth's approval link: opening it sends the confirmation link to the new address. */
    url: string;
};

export const approveEmailChangeSubject = "Approve your new email for Infill";

/** The first of two steps: the old address approves the move, so a signed-in browser alone can't take the account. */
export default function ApproveEmailChange({ baseUrl, name, email, newEmail, url }: ApproveEmailChangeProps) {
    return (
        <Layout
            baseUrl={baseUrl}
            preview={`Approve moving your Infill account to ${newEmail}.`}
            label="Email change"
            reason={`You got this email because someone asked to change the email of the Infill account ${email}.`}
        >
            <Eyebrow>Account</Eyebrow>
            <Title>Approve your new email</Title>
            <Paragraph>
                Hi {name}, someone asked to change the email of your Infill account from <span className="font-medium text-foreground">{email}</span> to{" "}
                <span className="font-medium text-foreground">{newEmail}</span>. If it was you, approve it, and we'll send a link to confirm the new address.
            </Paragraph>
            <Action href={url}>Approve the change</Action>
            <Paragraph className="text-[13px] leading-[20px]">
                The link works for 24 hours. If you didn't ask for this, ignore this email and your address stays as it is. Someone may know your password, so
                change it in your account settings.
            </Paragraph>
            <Fallback href={url} />
        </Layout>
    );
}

ApproveEmailChange.PreviewProps = {
    baseUrl: "http://localhost:7777",
    name: "Sam",
    email: "sam@example.com",
    newEmail: "sam@newmail.example",
    url: "http://localhost:7777/api/auth/verify-email?token=eyJhbGciOiJIUzI1NiJ9.preview&callbackURL=%2Faccount%3Femail%3Dapproved",
} satisfies ApproveEmailChangeProps;
