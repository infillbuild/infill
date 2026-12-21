// The account emails: confirming an address, resetting or setting a password, approving a new address, and the welcome
// once someone is in; the invite when someone shares a project with an address; and one to us, when someone asks for
// higher limits. The templates are @infill/emails (packages/emails). They go out through Resend when RESEND_API_KEY is
// set. Without it, a copy of Infill on this machine writes each one into the data folder's outbox instead and logs its
// link, so sign-up and password reset work in development; a hosted one sends nothing (auth.ts won't start with email
// sign-in and no way to send).
import fs from "node:fs";
import path from "node:path";
import { emails, type RenderedEmail } from "@infill/emails";
import type { FastifyBaseLogger } from "fastify";
import { Resend } from "resend";
import { config } from "./config.ts";

/** How emails leave: Resend, the local outbox, or not at all. */
export const emailDelivery: "resend" | "outbox" | "off" = config.resendApiKey ? "resend" : config.hosted ? "off" : "outbox";

const resend = config.resendApiKey ? new Resend(config.resendApiKey) : null;
const outbox = path.join(config.dataDir, "outbox");

type Recipient = { name: string; email: string };

export class Mailer {
    constructor(private readonly log: FastifyBaseLogger) {}

    /** The link that confirms `to`'s address and signs them in: a new account's, or (`change`) an account's new address. */
    verifyEmail(to: Recipient, url: string, change = false) {
        return this.send("verify-email", to, url, emails.verifyEmail({ ...this.common(to), url, change }));
    }

    /** The link to the page where `to` chooses a new password, or a first one for an account that has none. */
    resetPassword(to: Recipient, url: string, hasPassword: boolean) {
        return this.send("reset-password", to, url, emails.resetPassword({ ...this.common(to), url, hasPassword }));
    }

    /** To the account's current address: the link that approves moving it to `newEmail`. */
    approveEmailChange(to: Recipient, newEmail: string, url: string) {
        return this.send("approve-email-change", to, url, emails.approveEmailChange({ ...this.common(to), newEmail, url }));
    }

    welcome(to: Recipient) {
        return this.send("welcome", to, null, emails.welcome(this.common(to)));
    }

    /** To an address a project was just shared with: who shared what, and the link to it. */
    projectInvite(email: string, invite: { from: string; project: string; url: string; canEdit: boolean }) {
        return this.send("project-invite", { name: "", email }, invite.url, emails.projectInvite({ baseUrl: config.publicUrl, email, ...invite }));
    }

    /**
     * To us (config.limitRequestsTo), not to the user: someone asks for higher limits. Plain, since only we read it, and
     * a reply goes to them. `facts` are lines about the account; the note is theirs, so it's escaped.
     */
    limitRequest(from: Recipient, note: string, facts: string[]) {
        const to = config.limitRequestsTo;
        if (!to) throw new Error("Nowhere to send a request for higher limits: INFILL_LIMIT_REQUESTS_TO isn't set.");
        const text = [`${from.name || "Someone"} <${from.email}> asks for higher limits.`, note || "(no note)", facts.join("\n")].join("\n\n");
        const escaped = text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] ?? c);
        const rendered = { subject: `Higher limits for ${from.email}`, html: `<pre style="font: inherit; white-space: pre-wrap">${escaped}</pre>`, text };
        return this.send("limit-request", { name: "Infill", email: to }, null, Promise.resolve(rendered), from.email);
    }

    private common(to: Recipient) {
        // The name people signed up with; an OAuth account may have none.
        return { baseUrl: config.publicUrl, name: to.name.trim().split(/\s+/)[0] || "there", email: to.email };
    }

    private async send(kind: string, to: Recipient, link: string | null, rendering: Promise<RenderedEmail>, replyTo = config.emailReplyTo): Promise<void> {
        const { subject, html, text } = await rendering;
        if (resend) {
            const { data, error } = await resend.emails.send({
                from: config.emailFrom,
                ...(replyTo && { replyTo }),
                to: to.email,
                subject,
                html,
                text,
                tags: [{ name: "kind", value: kind }],
            });
            if (error) throw new Error(`Resend didn't send the ${kind} email: ${error.message}`);
            this.log.info({ kind, id: data?.id }, "Sent an email");
            return;
        }
        if (emailDelivery === "off") {
            this.log.warn({ kind }, "Not sending an email: RESEND_API_KEY isn't set");
            return;
        }
        fs.mkdirSync(outbox, { recursive: true });
        const file = path.join(outbox, `${new Date().toISOString().replace(/[:.]/g, "-")}-${kind}`);
        fs.writeFileSync(`${file}.html`, html);
        fs.writeFileSync(`${file}.txt`, `To: ${to.email}\n${replyTo ? `Reply-To: ${replyTo}\n` : ""}Subject: ${subject}\n\n${text}`);
        this.log.info({ kind, to: to.email, file: `${file}.html`, ...(link && { link }) }, "Wrote an email to the outbox (no RESEND_API_KEY)");
    }

    /** Sends without holding up the request (and without its timing telling whether an account exists); failures are logged. */
    later(sending: Promise<void>) {
        sending.catch((err: unknown) => this.log.error({ err }, "Couldn't send an email"));
    }
}
