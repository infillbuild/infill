/** @jsxRuntime automatic @jsxImportSource react */
import { Action, Eyebrow, Fallback, Layout, Paragraph, Title, type EmailProps } from "../components/layout.tsx";

export type ResetPasswordProps = EmailProps & {
    name: string;
    email: string;
    /** Better Auth's reset link: it checks the token and opens the web app's /reset-password page with it. */
    url: string;
};

export const resetPasswordSubject = "Reset your Infill password";

export default function ResetPassword({ baseUrl, name, email, url }: ResetPasswordProps) {
    return (
        <Layout
            baseUrl={baseUrl}
            preview="Choose a new password for your Infill account. The link works for one hour."
            label="Password reset"
            reason={`You got this email because a password reset was requested for ${email} on Infill.`}
        >
            <Eyebrow>Account</Eyebrow>
            <Title>Reset your password</Title>
            <Paragraph>
                Hi {name}, someone asked to reset the password for your Infill account, <span className="font-medium text-foreground">{email}</span>. Choose a
                new one with the button below.
            </Paragraph>
            <Action href={url}>Choose a new password</Action>
            <Paragraph className="text-[13px] leading-[20px]">
                The link works once, for one hour. If you didn't ask for this, ignore this email: your password stays as it is.
            </Paragraph>
            <Fallback href={url} />
        </Layout>
    );
}

ResetPassword.PreviewProps = {
    baseUrl: "http://localhost:7777",
    name: "Sam",
    email: "sam@example.com",
    url: "http://localhost:7777/api/auth/reset-password/preview-token?callbackURL=%2Freset-password",
} satisfies ResetPasswordProps;
