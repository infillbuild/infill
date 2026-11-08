// Where people sign in or create an account (with sign-in required), and where an MCP client's sign-in sends them.
import { useState, type FormEvent } from "react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import type { SignInProvider } from "@infill/schemas";
import { configQuery } from "@/api/app";
import { oauthClient, oauthQuery, signIn, signInWith, signUp } from "@/api/auth";
import { errorMessage } from "@/api/client";
import { Button } from "@infill/ui/components/button";
import { Field, FieldError, FieldGroup, FieldLabel, FieldSeparator } from "@infill/ui/components/field";
import { Input } from "@infill/ui/components/input";
import { Spinner } from "@infill/ui/components/spinner";
import { AuthCard, clientLabel } from "@/features/auth/AuthCard";
import { ProviderLogo } from "@/features/auth/ProviderLogo";

const PROVIDERS: Record<SignInProvider, string> = { github: "GitHub", google: "Google" };

export function SignInPage({ redirect }: { redirect?: string }) {
    const { data: config } = useSuspenseQuery(configQuery);
    const email = config.signIn.email;
    const [creating, setCreating] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // Signing an MCP client in: say which one.
    const clientId = oauthQuery() ? new URLSearchParams(window.location.search).get("client_id") : null;
    const { data: client } = useQuery({ queryKey: ["oauth-client", clientId], queryFn: () => oauthClient(clientId!), enabled: Boolean(clientId) });
    // Only a path on this site: a full URL here would send people elsewhere after signing in.
    const target = redirect?.startsWith("/") && !redirect.startsWith("//") ? redirect : "/projects";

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
        void go(() => (creating ? signUp(field("name"), field("email"), field("password")) : signIn(field("email"), field("password"))));
    };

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
                                <FieldLabel htmlFor="password">Password</FieldLabel>
                                <Input
                                    id="password"
                                    name="password"
                                    type="password"
                                    autoComplete={creating ? "new-password" : "current-password"}
                                    minLength={creating ? 8 : undefined}
                                    required
                                />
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
                                className="font-medium text-foreground underline-offset-4 hover:underline"
                                onClick={() => {
                                    setCreating(!creating);
                                    setError(null);
                                }}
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
