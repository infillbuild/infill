// The account page (with sign-in required): the name, the email and the password, what the account may use, and how to
// delete the account. Changes
// go through Better Auth. A new email is approved from the old address first and then confirmed from the new one; both
// links land back here (`email`), the second one signed in with the new address.
import { useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { CircleCheck, CircleAlert } from "lucide-react";
import { LEGAL } from "@infill/site/legal";
import { configQuery } from "@/api/app";
import { changeEmail, changePassword, requestPasswordReset, sessionQuery, signInMethodsQuery, updateName } from "@/api/auth";
import { errorMessage } from "@/api/client";
import { limitsQuery, requestHigherLimits } from "@/api/limits";
import { Alert, AlertDescription, AlertTitle } from "@infill/ui/components/alert";
import { Button } from "@infill/ui/components/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@infill/ui/components/card";
import { Checkbox } from "@infill/ui/components/checkbox";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@infill/ui/components/field";
import { Input } from "@infill/ui/components/input";
import { Spinner } from "@infill/ui/components/spinner";
import { Textarea } from "@infill/ui/components/textarea";
import { TextLink } from "@infill/ui/components/text-link";
import { DashboardNav } from "@/features/projects/DashboardNav";

/** Where an email-change link brought the person back: approved from the old address, or confirmed from the new one. */
export type AccountSearch = { email?: "approved" | "changed"; error?: string };

const PROVIDERS: Record<string, string> = { google: "Google", github: "GitHub" };

export function AccountPage({ email: step, error: linkError }: AccountSearch) {
    const { data: config } = useSuspenseQuery(configQuery);
    const { data: session } = useSuspenseQuery(sessionQuery);
    const { data: methods } = useSuspenseQuery(signInMethodsQuery);
    if (!session) return null;
    const { user } = session;
    const providers = methods.filter((m) => m !== "credential").map((m) => PROVIDERS[m] ?? m);

    return (
        <div className="flex h-full">
            <DashboardNav />
            <main className="min-w-0 flex-1 overflow-y-auto">
                <div className="mx-auto flex max-w-2xl flex-col gap-6 px-8 py-8">
                    <h1 className="text-2xl font-bold tracking-[-0.02em]">Account</h1>
                    {step && <EmailChangeNotice step={step} failed={Boolean(linkError)} email={user.email} />}
                    <NameSection name={user.name} />
                    {config.signIn.email && <EmailSection email={user.email} />}
                    {config.signIn.email && <PasswordSection email={user.email} hasPassword={methods.includes("credential")} providers={providers} />}
                    <LimitsSection email={user.email} />
                    {/* Only on the hosted service, whose privacy policy says how: a self-hosted copy has its own admin. */}
                    {config.site && <DeleteSection email={user.email} />}
                </div>
            </main>
        </div>
    );
}

function EmailChangeNotice({ step, failed, email }: { step: "approved" | "changed"; failed: boolean; email: string }) {
    if (failed) {
        return (
            <Alert variant="destructive">
                <CircleAlert />
                <AlertTitle>That link has expired or was already used</AlertTitle>
                <AlertDescription>Your email is still {email}. Start the change again below to get new links.</AlertDescription>
            </Alert>
        );
    }
    return (
        <Alert variant="brand">
            <CircleCheck />
            {step === "approved" ? (
                <>
                    <AlertTitle>Change approved</AlertTitle>
                    <AlertDescription>We've sent a link to your new address. Open it to move your account over.</AlertDescription>
                </>
            ) : (
                <>
                    <AlertTitle>Your email is changed</AlertTitle>
                    <AlertDescription>You sign in with {email} now.</AlertDescription>
                </>
            )}
        </Alert>
    );
}

/** One setting: a card with its title and description, a form, and a footer with the status and the button. */
function Section({
    title,
    description,
    status,
    action,
    onSubmit,
    children,
}: {
    title: string;
    description: ReactNode;
    status?: ReactNode;
    action?: ReactNode;
    onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
    children?: ReactNode;
}) {
    return (
        <Card className="cell-node overflow-visible">
            <form onSubmit={onSubmit} className="contents">
                <CardHeader>
                    <CardTitle>{title}</CardTitle>
                    <CardDescription className="text-sm/relaxed">{description}</CardDescription>
                </CardHeader>
                {children && <CardContent>{children}</CardContent>}
                {action && (
                    <CardFooter className="justify-between gap-4">
                        <p className="text-sm text-muted-foreground" role="status">
                            {status}
                        </p>
                        {action}
                    </CardFooter>
                )}
            </form>
        </Card>
    );
}

type Status = { busy: boolean; message: ReactNode; failed: boolean };
const idle: Status = { busy: false, message: null, failed: false };

/** A form's state while it sends: busy, then what came of it. */
function useStatus() {
    const [status, setStatus] = useState<Status>(idle);
    const run = async (step: () => Promise<ReactNode>) => {
        setStatus({ busy: true, message: null, failed: false });
        try {
            setStatus({ busy: false, message: await step(), failed: false });
        } catch (err) {
            setStatus({ busy: false, message: errorMessage(err), failed: true });
        }
    };
    const message = status.message && <span className={status.failed ? "text-destructive" : undefined}>{status.message}</span>;
    return { busy: status.busy, message, run };
}

function SubmitButton({ busy, disabled, children }: { busy: boolean; disabled?: boolean; children: ReactNode }) {
    return (
        <Button type="submit" size="sm" disabled={busy || disabled}>
            {busy && <Spinner />}
            {children}
        </Button>
    );
}

function NameSection({ name }: { name: string }) {
    const queryClient = useQueryClient();
    const [value, setValue] = useState(name);
    const { busy, message, run } = useStatus();
    const next = value.trim();
    const submit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        void run(async () => {
            await updateName(next);
            await queryClient.invalidateQueries(sessionQuery);
            return "Saved.";
        });
    };
    return (
        <Section
            title="Name"
            description="How Infill greets you, in the sidebar and in emails."
            onSubmit={submit}
            status={message}
            action={
                <SubmitButton busy={busy} disabled={!next || next === name}>
                    Save
                </SubmitButton>
            }
        >
            <Input aria-label="Name" autoComplete="name" value={value} onChange={(e) => setValue(e.target.value)} maxLength={100} required />
        </Section>
    );
}

function EmailSection({ email }: { email: string }) {
    const [value, setValue] = useState("");
    const { busy, message, run } = useStatus();
    const next = value.trim().toLowerCase();
    const submit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        void run(async () => {
            await changeEmail(next);
            setValue("");
            return `Check ${email}: approve the change there, then confirm it from the new address.`;
        });
    };
    return (
        <Section
            title="Email"
            description={
                <>
                    You sign in with <span className="font-medium text-foreground">{email}</span>, and our emails go there. To change it, you approve the change
                    from this address, then confirm the new one.
                </>
            }
            onSubmit={submit}
            status={message}
            action={
                <SubmitButton busy={busy} disabled={!next || next === email}>
                    Change email
                </SubmitButton>
            }
        >
            <Input
                aria-label="New email"
                type="email"
                autoComplete="email"
                placeholder="New email"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                required
            />
        </Section>
    );
}

function PasswordSection({ email, hasPassword, providers }: { email: string; hasPassword: boolean; providers: string[] }) {
    const { busy, message, run } = useStatus();
    const reset = useStatus();
    const [signOutOthers, setSignOutOthers] = useState(true);
    const sendLink = () =>
        void reset.run(async () => {
            await requestPasswordReset(email);
            return `We've sent a link to ${email}. It works for one hour.`;
        });

    if (!hasPassword) {
        return (
            <Section
                title="Password"
                description={`You sign in with ${providers.join(" or ") || "a link"}. Set a password to also sign in with your email.`}
                onSubmit={(e) => {
                    e.preventDefault();
                    sendLink();
                }}
                status={reset.message}
                action={<SubmitButton busy={reset.busy}>Email me a link</SubmitButton>}
            />
        );
    }

    const submit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        const field = (name: string) => {
            const value = data.get(name);
            return typeof value === "string" ? value : "";
        };
        void run(async () => {
            await changePassword(field("current-password"), field("new-password"), signOutOthers);
            form.reset();
            return signOutOthers ? "Changed. Other devices are signed out." : "Changed.";
        });
    };
    return (
        <Section
            title="Password"
            description={providers.length ? `You sign in with your password or ${providers.join(" or ")}.` : "You sign in with your email and password."}
            onSubmit={submit}
            status={message ?? reset.message}
            action={<SubmitButton busy={busy}>Change password</SubmitButton>}
        >
            <FieldGroup className="gap-4">
                <Field>
                    <div className="flex items-center justify-between">
                        <FieldLabel htmlFor="current-password">Current password</FieldLabel>
                        <TextLink variant="muted" className="text-sm" onClick={sendLink} disabled={reset.busy}>
                            Forgot it?
                        </TextLink>
                    </div>
                    <Input id="current-password" name="current-password" type="password" autoComplete="current-password" required />
                </Field>
                <Field>
                    <FieldLabel htmlFor="new-password">New password</FieldLabel>
                    <Input id="new-password" name="new-password" type="password" autoComplete="new-password" minLength={8} required />
                    <FieldDescription>At least 8 characters.</FieldDescription>
                </Field>
                <Field orientation="horizontal">
                    <Checkbox id="sign-out-others" checked={signOutOthers} onCheckedChange={(checked) => setSignOutOthers(checked === true)} />
                    <FieldLabel htmlFor="sign-out-others" className="font-normal">
                        Sign out of other devices
                    </FieldLabel>
                </Field>
            </FieldGroup>
        </Section>
    );
}

const megabytes = (mb: number) => (mb >= 1024 ? `${Math.round((mb / 1024) * 10) / 10} GB` : `${mb} MB`);

/** What the account may use, where the server limits it, and a way to ask for more: the limits are there against abuse. */
function LimitsSection({ email }: { email: string }) {
    const { data } = useQuery(limitsQuery);
    const [note, setNote] = useState("");
    const { busy, message, run } = useStatus();
    if (!data?.limits) return null;
    const { limits, used, canRequest } = data;
    const rows: [string, string][] = [];
    if (limits.projects) rows.push(["Projects", `${used.projects} of ${limits.projects}`]);
    if (limits.storageMb) rows.push(["Saved versions", `${megabytes(used.storageMb)} of ${megabytes(limits.storageMb)}`]);
    if (limits.builds) rows.push(["Builds", `${limits.builds} in any ${limits.buildMinutes} minutes`]);
    if (limits.sandboxes) rows.push(["Building at once", `${limits.sandboxes} projects`]);
    const submit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        void run(async () => {
            await requestHigherLimits(note.trim());
            setNote("");
            return `Sent. We'll reply to ${email}.`;
        });
    };
    return (
        <Section
            title="Limits"
            description={
                canRequest
                    ? "Every account has limits, so that nobody's use crowds out everyone else's. If they get in your way, tell us what you're making and we'll raise them."
                    : "Every account has limits, so that nobody's use crowds out everyone else's."
            }
            onSubmit={submit}
            status={message}
            action={canRequest && <SubmitButton busy={busy}>Ask for higher limits</SubmitButton>}
        >
            <div className="flex flex-col gap-4">
                <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
                    {rows.map(([name, value]) => (
                        <div key={name} className="contents">
                            <dt className="text-muted-foreground">{name}</dt>
                            <dd className="font-mono text-xs/5 tabular-nums">{value}</dd>
                        </div>
                    ))}
                </dl>
                {canRequest && (
                    <Textarea
                        aria-label="What you need more of"
                        placeholder="What are you making, and what do you need more of?"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        maxLength={2000}
                    />
                )}
            </div>
        </Section>
    );
}

function DeleteSection({ email }: { email: string }) {
    const subject = "Delete my Infill account";
    const body = `Please delete my Infill account, ${email}, and everything in it.`;
    const mailto = `mailto:${LEGAL.privacyEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    return (
        <Section
            title="Delete account"
            description={
                <>
                    To delete your account and everything in it, email{" "}
                    <TextLink href={mailto} className="underline">
                        {LEGAL.privacyEmail}
                    </TextLink>{" "}
                    from {email}. We'll confirm it and delete it within 30 days. Export the designs you want to keep first: deleted projects can't be brought
                    back.
                </>
            }
            action={
                <Button variant="outline" size="sm" nativeButton={false} render={<a href={mailto} />}>
                    Email us
                </Button>
            }
        />
    );
}
