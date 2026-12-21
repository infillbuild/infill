import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { configQuery } from "@/api/app";
import { sessionQuery, signOut } from "@/api/auth";
import { Placeholder } from "@/components/Placeholder";
import { Button } from "@infill/ui/components/button";

/**
 * A project or link this account can't open: it's gone, or it isn't shared with them. The server answers both the same
 * way, so this says both. A project is shared with an address, so it names the one they're signed in with, and offers
 * signing in with another (as someone with a work and a personal Google account would need).
 */
export function NotFound({ what }: { what: "project" | "link" }) {
    const { data: config } = useSuspenseQuery(configQuery);
    const { data: session } = useQuery({ ...sessionQuery, enabled: config.signIn.required });
    const email = session?.user.email;
    const title = what === "project" ? "Project not found" : "Link not found";
    if (!email) return <Placeholder title={title} description={`This ${what} doesn't exist (any more).`} className="bg-viewport" />;

    const switchAccount = async () => {
        await signOut();
        window.location.assign(`/sign-in?${new URLSearchParams({ redirect: window.location.pathname + window.location.search })}`);
    };
    return (
        <Placeholder
            title={title}
            description={
                <>
                    This {what} doesn't exist, or {what === "project" ? "it" : "its project"} isn't shared with you. You're signed in as{" "}
                    <span className="text-foreground">{email}</span>. If someone shared it with another address of yours, sign in with that one, or ask them to
                    share it with this one.
                </>
            }
            className="bg-viewport"
        >
            <div className="flex flex-wrap justify-center gap-2">
                <Button size="sm" variant="outline" onClick={() => void switchAccount()}>
                    Sign in with another account
                </Button>
                <Button size="sm" variant="ghost" nativeButton={false} render={<Link to="/projects" />}>
                    Your projects
                </Button>
            </div>
        </Placeholder>
    );
}
