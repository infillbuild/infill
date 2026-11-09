/** @jsxRuntime automatic @jsxImportSource react */
import { Action, Eyebrow, Fallback, Layout, Paragraph, Title, type EmailProps } from "../components/layout.tsx";

export type ResetPasswordProps = EmailProps & {
    name: string;
    email: string;
    /** Better Auth's reset link: it checks the token and opens the web app's /reset-password page with it. */
    url: string;
    /** False for an account that signs in only with Google or GitHub: the link gives it a password of its own. */
    hasPassword?: boolean;
};

export const resetPasswordSubject = ({ hasPassword = true }: ResetPasswordProps) => (hasPassword ? "Reset your Infill password" : "Set a password for Infill");

export default function ResetPassword({ baseUrl, name, email, url, hasPassword = true }: ResetPasswordProps) {
    return (
        <Layout
            baseUrl={baseUrl}
            preview={`${hasPassword ? "Choose a new password" : "Set a password"} for your Infill account. The link works for one hour.`}
            label={hasPassword ? "Password reset" : "Password"}
            reason={`You got this email because a password ${hasPassword ? "reset" : "link"} was requested for ${email} on Infill.`}
        >
            <Eyebrow>Account</Eyebrow>
            <Title>{hasPassword ? "Reset your password" : "Set a password"}</Title>
            {hasPassword ? (
                <Paragraph>
                    Hi {name}, someone asked to reset the password for your Infill account, <span className="font-medium text-foreground">{email}</span>. Choose
                    a new one with the button below.
                </Paragraph>
            ) : (
                <Paragraph>
                    Hi {name}, your Infill account, <span className="font-medium text-foreground">{email}</span>, signs in with Google or GitHub. Set a password
                    to sign in with your email too.
                </Paragraph>
            )}
            <Action href={url}>{hasPassword ? "Choose a new password" : "Set a password"}</Action>
            <Paragraph className="text-[13px] leading-[20px]">
                The link works once, for one hour. If you didn't ask for this, ignore this email:{" "}
                {hasPassword ? "your password stays as it is" : "nothing changes"}.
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
