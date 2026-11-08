// Choosing a new password, from the link in a password reset email. Every session of the account is signed out with the
// old password, so this one signs in afresh.
import { useState, type FormEvent } from "react";
import { resetPassword } from "@/api/auth";
import { errorMessage } from "@/api/client";
import { Button } from "@infill/ui/components/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@infill/ui/components/field";
import { Input } from "@infill/ui/components/input";
import { Spinner } from "@infill/ui/components/spinner";
import { AuthCard } from "@/features/auth/AuthCard";

export function ResetPasswordPage({ token }: { token?: string }) {
    const [done, setDone] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    if (!token) {
        return (
            <AuthCard title="This link has expired" description="Reset links work once, for one hour. Ask for a new one and use the latest email.">
                <Button nativeButton={false} render={<a href="/sign-in?forgot=true" />} className="w-full">
                    Email me a new link
                </Button>
            </AuthCard>
        );
    }

    if (done) {
        return (
            <AuthCard title="Your password is changed" description="Sign in with your new password. Other devices were signed out.">
                <Button nativeButton={false} render={<a href="/sign-in" />} className="w-full">
                    Sign in
                </Button>
            </AuthCard>
        );
    }

    const submit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const password = new FormData(e.currentTarget).get("password");
        setBusy(true);
        setError(null);
        try {
            await resetPassword(token, typeof password === "string" ? password : "");
            setDone(true);
        } catch (err) {
            setError(errorMessage(err));
        }
        setBusy(false);
    };

    return (
        <AuthCard title="Choose a new password">
            <form onSubmit={(e) => void submit(e)}>
                <FieldGroup className="gap-5">
                    <Field>
                        <FieldLabel htmlFor="password">New password</FieldLabel>
                        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required autoFocus />
                        <FieldDescription>At least 8 characters.</FieldDescription>
                    </Field>
                    {error && <FieldError>{error}</FieldError>}
                    <Button type="submit" disabled={busy}>
                        {busy && <Spinner />}
                        Change password
                    </Button>
                </FieldGroup>
            </form>
        </AuthCard>
    );
}
