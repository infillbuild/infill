// Where people sign in or create an account (with sign-in required), and where an MCP client's sign-in sends them.
// A new account waits for its address to be confirmed: the emailed link signs the person in and comes back here
// (`verified`), and this page sends them on. A forgotten password is reset through an emailed link too (/reset-password).
import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import type { SignInProvider } from "@infill/schemas";
import { configQuery } from "@/api/app";
import { AuthError, authorizeUrl, EMAIL_NOT_VERIFIED, oauthClient, oauthQuery, requestPasswordReset, signIn, signInWith, signUp } from "@/api/auth";
import { errorMessage } from "@/api/client";
import { Button } from "@infill/ui/components/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldSeparator } from "@infill/ui/components/field";
import { Input } from "@infill/ui/components/input";
import { Spinner } from "@infill/ui/components/spinner";
import { AuthCard, clientLabel } from "@/features/auth/AuthCard";
import { ProviderLogo } from "@/features/auth/ProviderLogo";

const PROVIDERS: Record<SignInProvider, string> = { github: "GitHub", google: "Google" };

type Mode = "sign-in" | "create" | "forgot";
/** An email is on its way: to confirm the address, or to reset the password. */
type Sent = { email: string; why: "created" | "unconfirmed" | "reset" };

export type SignInSearch = {
    redirect?: string;
    /** Back from the link in a confirmation email: signed in, unless `error` says the link didn't work. */
    verified?: boolean;
    error?: string;
    /** Open on the form that emails a reset link (from /reset-password, when its link has expired). */
    forgot?: boolean;
};

export function SignInPage({ redirect, verified, error: linkError, forgot }: SignInSearch) {
    const { data: config } = useSuspenseQuery(configQuery);
    const email = config.signIn.email;
    const [mode, setMode] = useState<Mode>(forgot && email ? "forgot" : "sign-in");
    const [sent, setSent] = useState<Sent | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(
        verified && linkError
            ? "That link has expired or was already used. Sign in, and we'll email you a new one if your address still needs confirming."
            : null,
    );
    // Signing an MCP client in: say which one.
    const oauth = oauthQuery();
    const clientId = oauth ? new URLSearchParams(window.location.search).get("client_id") : null;
    const { data: client } = useQuery({ queryKey: ["oauth-client", clientId], queryFn: () => oauthClient(clientId!), enabled: Boolean(clientId) });
    // Only a path on this site: a full URL here would send people elsewhere after signing in.
    const target = redirect?.startsWith("/") && !redirect.startsWith("//") ? redirect : "/projects";
    // The confirmation email's link signs the person in and comes back here, which goes on to where they were headed: the
    // MCP client's authorization request, when that's what brought them.
    const verifiedURL = `/sign-in?${new URLSearchParams({ verified: "true", redirect: oauth ? authorizeUrl(oauth) : target })}`;
    const arriving = Boolean(verified && !linkError);

    useEffect(() => {
        if (arriving) window.location.replace(target);
    }, [arriving, target]);

    const go = async (step: () => Promise<string | null>) => {
        setBusy(true);
        setError(null);
        try {
            window.location.assign((await step()) ?? target);
        } catch (err) {
            setError(errorMessage(err));
            setBusy(false);
        }
    };
    const submit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const field = (name: string) => {
            const value = form.get(name);
            return typeof value === "string" ? value : "";
        };
        const address = field("email").trim();
        const password = field("password");
        // Steps that end with an email to open rather than somewhere to go.
        const thenSent = async (why: Sent["why"], step: () => Promise<unknown>) => {
            setBusy(true);
            setError(null);
            try {
                await step();
                setSent({ email: address, why });
            } catch (err) {
                setError(errorMessage(err));
            }
            setBusy(false);
        };
        if (mode === "create") return void thenSent("created", () => signUp(field("name"), address, password, verifiedURL));
        if (mode === "forgot") return void thenSent("reset", () => requestPasswordReset(address));
        void (async () => {
            setBusy(true);
            setError(null);
            try {
                window.location.assign((await signIn(address, password, verifiedURL)) ?? target);
            } catch (err) {
                // Right password, unconfirmed address: Better Auth has just sent a new link.
                if (err instanceof AuthError && err.code === EMAIL_NOT_VERIFIED) setSent({ email: address, why: "unconfirmed" });
                else setError(errorMessage(err));
                setBusy(false);
            }
        })();
    };
    const switchTo = (next: Mode) => {
        setMode(next);
        setSent(null);
        setError(null);
    };

    if (arriving) {
        return (
            <AuthCard title="Signing you in">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Spinner /> Your email is confirmed.
                </div>
            </AuthCard>
        );
    }

    if (sent) {
        return (
            <AuthCard
                title="Check your email"
                description={
                    sent.why === "reset" ? (
                        <>
                            If <span className="font-medium text-foreground">{sent.email}</span> has an Infill account, we've sent it a link to choose a new
                            password. It works for one hour.
                        </>
                    ) : (
                        <>
                            {sent.why === "created" ? "We've sent a link to " : "Your address isn't confirmed yet. We've sent a new link to "}
                            <span className="font-medium text-foreground">{sent.email}</span>. Open it to{" "}
                            {sent.why === "created" ? "finish creating your account" : "sign in"}
                            {clientId ? ` and continue to ${clientLabel(clientId, client?.client_name)}` : ""}.
                        </>
                    )
                }
            >
                <FieldGroup className="gap-5">
                    <p className="text-sm text-muted-foreground">Nothing there after a minute? Look in your spam folder, or try again.</p>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => switchTo(sent.why === "created" ? "create" : sent.why === "reset" ? "forgot" : "sign-in")}
                    >
                        Try again
                    </Button>
                    <BackToSignIn onClick={() => switchTo("sign-in")} />
                </FieldGroup>
            </AuthCard>
        );
    }

    if (mode === "forgot") {
        return (
            <AuthCard title="Reset your password" description="We'll email you a link to choose a new one.">
                <form onSubmit={submit}>
                    <FieldGroup className="gap-5">
                        <Field>
                            <FieldLabel htmlFor="email">Email</FieldLabel>
                            <Input id="email" name="email" type="email" autoComplete="email" required autoFocus />
                        </Field>
                        {error && <FieldError>{error}</FieldError>}
                        <Button type="submit" disabled={busy}>
                            {busy && <Spinner />}
                            Email me a link
                        </Button>
                        <BackToSignIn onClick={() => switchTo("sign-in")} />
                    </FieldGroup>
                </form>
            </AuthCard>
        );
    }

    const creating = mode === "create";
    return (
        <AuthCard
            title={creating ? "Create your Infill account" : "Sign in to Infill"}
            description={clientId ? `to continue to ${clientLabel(clientId, client?.client_name)}` : undefined}
            footer={
                // Only on the hosted service: a self-hosted copy isn't covered by infill.build's terms.
                config.site && (
                    <>
                        By continuing, you agree to the{" "}
                        <a href="/terms" className="underline underline-offset-4 hover:text-foreground">
                            terms of service
                        </a>{" "}
                        and{" "}
                        <a href="/privacy" className="underline underline-offset-4 hover:text-foreground">
                            privacy policy
                        </a>
                        .
                    </>
                )
            }
        >
            <form onSubmit={submit}>
                <FieldGroup className="gap-5">
                    {email && creating && (
                        <Field>
                            <FieldLabel htmlFor="name">Name</FieldLabel>
                            <Input id="name" name="name" autoComplete="name" required />
                        </Field>
                    )}
                    {email && (
                        <>
                            <Field>
                                <FieldLabel htmlFor="email">Email</FieldLabel>
                                <Input id="email" name="email" type="email" autoComplete="email" required />
                            </Field>
                            <Field>
                                <div className="flex items-center justify-between">
                                    <FieldLabel htmlFor="password">Password</FieldLabel>
                                    {!creating && (
                                        <button
                                            type="button"
                                            className="cursor-pointer text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                                            onClick={() => switchTo("forgot")}
                                        >
                                            Forgot password?
                                        </button>
                                    )}
                                </div>
                                <Input
                                    id="password"
                                    name="password"
                                    type="password"
                                    autoComplete={creating ? "new-password" : "current-password"}
                                    minLength={creating ? 8 : undefined}
                                    required
                                />
                                {creating && <FieldDescription>At least 8 characters.</FieldDescription>}
                            </Field>
                        </>
                    )}
                    {error && <FieldError>{error}</FieldError>}
                    {email && (
                        <Button type="submit" disabled={busy}>
                            {busy && <Spinner />}
                            {creating ? "Create account" : "Sign in"}
                        </Button>
                    )}
                    {config.signIn.providers.length > 0 && (
                        <>
                            {email && <FieldSeparator>or</FieldSeparator>}
                            {config.signIn.providers.map((p) => (
                                // Outlined even as the only way in: Google's colored mark belongs on a light surface.
                                <Button
                                    key={p}
                                    type="button"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => void go(() => signInWith(p, new URL(target, window.location.origin).href))}
                                >
                                    {!email && busy ? <Spinner data-icon="inline-start" /> : <ProviderLogo provider={p} />}
                                    Continue with {PROVIDERS[p]}
                                </Button>
                            ))}
                        </>
                    )}
                    {email && (
                        <p className="text-center text-sm text-muted-foreground">
                            {creating ? "Have an account?" : "New to Infill?"}{" "}
                            <button
                                type="button"
                                className="cursor-pointer font-medium text-foreground underline-offset-4 hover:underline"
                                onClick={() => switchTo(creating ? "sign-in" : "create")}
                            >
                                {creating ? "Sign in" : "Create an account"}
                            </button>
                        </p>
                    )}
                </FieldGroup>
            </form>
        </AuthCard>
    );
}

function BackToSignIn({ onClick }: { onClick: () => void }) {
    return (
        <p className="text-center text-sm text-muted-foreground">
            <button type="button" className="cursor-pointer font-medium text-foreground underline-offset-4 hover:underline" onClick={onClick}>
                Back to sign in
            </button>
        </p>
    );
}
