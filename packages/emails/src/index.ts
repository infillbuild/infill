// The emails Infill sends, rendered to what a mail service takes: subject, HTML and the plain-text part.
// The templates are in ./emails (preview them with `npm run emails`); the server sends them (apps/server/src/email.ts).
// Each template names its JSX runtime in its first line: the server runs them through tsx from wherever it starts (the
// image from the repository root), with no tsconfig there to say it.
import { createElement, type FunctionComponent } from "react";
import { plainTextSelectors, render } from "react-email";
import ApproveEmailChange, { approveEmailChangeSubject, type ApproveEmailChangeProps } from "./emails/approve-email-change.tsx";
import ProjectInvite, { projectInviteSubject, type ProjectInviteProps } from "./emails/project-invite.tsx";
import ResetPassword, { resetPasswordSubject, type ResetPasswordProps } from "./emails/reset-password.tsx";
import VerifyEmail, { verifyEmailSubject, type VerifyEmailProps } from "./emails/verify-email.tsx";
import Welcome, { welcomeSubject, type WelcomeProps } from "./emails/welcome.tsx";

/** The text part as written, not shouted: headings in their own case, and a link written out only once. */
const TEXT_SELECTORS = [
    ...plainTextSelectors,
    { selector: "h1", options: { uppercase: false } },
    { selector: "a", options: { linkBrackets: false as const, hideLinkHrefIfSameAsText: true } },
];

export type RenderedEmail = { subject: string; html: string; text: string };

async function renderEmail<P extends object>(subject: string | ((props: P) => string), component: FunctionComponent<P>, props: P): Promise<RenderedEmail> {
    const element = createElement(component, props);
    const [html, text] = await Promise.all([render(element), render(element, { plainText: true, htmlToTextOptions: { selectors: TEXT_SELECTORS } })]);
    return { subject: typeof subject === "string" ? subject : subject(props), html, text };
}

export const emails = {
    verifyEmail: (props: VerifyEmailProps) => renderEmail(verifyEmailSubject, VerifyEmail, props),
    approveEmailChange: (props: ApproveEmailChangeProps) => renderEmail(approveEmailChangeSubject, ApproveEmailChange, props),
    resetPassword: (props: ResetPasswordProps) => renderEmail(resetPasswordSubject, ResetPassword, props),
    welcome: (props: WelcomeProps) => renderEmail(welcomeSubject, Welcome, props),
    projectInvite: (props: ProjectInviteProps) => renderEmail(projectInviteSubject, ProjectInvite, props),
};

export type EmailKind = keyof typeof emails;
export type { ApproveEmailChangeProps, ProjectInviteProps, ResetPasswordProps, VerifyEmailProps, WelcomeProps };
