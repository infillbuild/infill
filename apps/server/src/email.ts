// The account emails: confirming an address, resetting a password, and the welcome once someone is in. The templates are
// @infill/emails (packages/emails). They go out through Resend when RESEND_API_KEY is set. Without it, a copy of Infill on
// this machine writes each one into the data folder's outbox instead and logs its link, so sign-up and password reset
// work in development; a hosted one sends nothing (auth.ts won't start with email sign-in and no way to send).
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

    /** The link that confirms `to`'s address and signs them in. */
    verifyEmail(to: Recipient, url: string) {
        return this.send("verify-email", to, url, emails.verifyEmail({ ...this.common(to), url }));
    }

    /** The link to the page where `to` chooses a new password. */
    resetPassword(to: Recipient, url: string) {
        return this.send("reset-password", to, url, emails.resetPassword({ ...this.common(to), url }));
    }

    welcome(to: Recipient) {
        return this.send("welcome", to, null, emails.welcome(this.common(to)));
    }

    private common(to: Recipient) {
        // The name people signed up with; an OAuth account may have none.
        return { baseUrl: config.publicUrl, name: to.name.trim().split(/\s+/)[0] || "there", email: to.email };
    }

    private async send(kind: string, to: Recipient, link: string | null, rendering: Promise<RenderedEmail>): Promise<void> {
        const { subject, html, text } = await rendering;
        if (resend) {
            const { data, error } = await resend.emails.send({
                from: config.emailFrom,
                ...(config.emailReplyTo && { replyTo: config.emailReplyTo }),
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
        fs.writeFileSync(`${file}.txt`, `To: ${to.email}\nSubject: ${subject}\n\n${text}`);
        this.log.info({ kind, to: to.email, file: `${file}.html`, ...(link && { link }) }, "Wrote an email to the outbox (no RESEND_API_KEY)");
    }

    /** Sends without holding up the request (and without its timing telling whether an account exists); failures are logged. */
    later(sending: Promise<void>) {
        sending.catch((err: unknown) => this.log.error({ err }, "Couldn't send an email"));
    }
}
