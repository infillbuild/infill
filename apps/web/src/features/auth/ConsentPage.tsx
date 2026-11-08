// Where an MCP client (Claude Code, say) asks to use Infill as the person signed in, during its OAuth sign-in.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { consent, oauthClient, sessionQuery } from "@/api/auth";
import { errorMessage } from "@/api/client";
import { Button } from "@infill/ui/components/button";
import { FieldError } from "@infill/ui/components/field";
import { Spinner } from "@infill/ui/components/spinner";
import { AuthCard, clientLabel } from "@/features/auth/AuthCard";

/** The scopes an MCP client asks for, in words. */
const SCOPES: Record<string, string> = {
    openid: "Know that it's you",
    profile: "See your name",
    email: "See your email address",
    offline_access: "Stay connected until you revoke it",
};

export function ConsentPage() {
    const params = new URLSearchParams(window.location.search);
    const clientId = params.get("client_id") ?? "";
    const scopes = (params.get("scope") ?? "").split(" ").filter((s) => s in SCOPES);
    const { data: client } = useQuery({ queryKey: ["oauth-client", clientId], queryFn: () => oauthClient(clientId), enabled: Boolean(clientId) });
    const { data: session } = useQuery(sessionQuery);
    const [busy, setBusy] = useState<"allow" | "deny" | null>(null);
    const [error, setError] = useState<string | null>(null);
    const name = clientLabel(clientId, client?.client_name);

    const answer = async (accept: boolean) => {
        setBusy(accept ? "allow" : "deny");
        setError(null);
        try {
            const next = await consent(accept);
            if (next) window.location.assign(next);
        } catch (err) {
            setError(errorMessage(err));
            setBusy(null);
        }
    };

    return (
        <AuthCard title={`Allow ${name} to use Infill?`} description={session ? `Signed in as ${session.user.email}` : undefined}>
            <div className="flex flex-col gap-5">
                <p className="text-sm">
                    {name} will be able to work on your projects as you: read and change their files, build them, render them and export them.
                </p>
                {scopes.length > 0 && (
                    <ul className="flex flex-col gap-2 text-sm text-muted-foreground">
                        {scopes.map((s) => (
                            <li key={s} className="flex items-center gap-2">
                                <Check className="size-4 text-foreground" /> {SCOPES[s]}
                            </li>
                        ))}
                    </ul>
                )}
                {error && <FieldError>{error}</FieldError>}
                <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" disabled={busy !== null} onClick={() => void answer(false)}>
                        {busy === "deny" && <Spinner />}
                        Deny
                    </Button>
                    <Button disabled={busy !== null} onClick={() => void answer(true)}>
                        {busy === "allow" && <Spinner />}
                        Allow
                    </Button>
                </div>
            </div>
        </AuthCard>
    );
}
