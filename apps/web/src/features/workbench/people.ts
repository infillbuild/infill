import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import type { Author, Person } from "@infill/schemas";
import { configQuery } from "@/api/app";
import { sessionQuery } from "@/api/auth";

/**
 * The signed-in account's id. Null on a copy of Infill without sign-in, where nobody else works on a project, so
 * everything there is the person's own.
 */
export function useMyId(): string | null {
    const { data: config } = useSuspenseQuery(configQuery);
    const { data: session } = useQuery({ ...sessionQuery, enabled: config.signIn.required });
    return session?.user.id ?? null;
}

/** Someone else, by name: null when it's the person looking (or nobody can tell, as on old versions). */
export function otherPerson(by: Person | null, me: string | null): string | null {
    if (!by || !me || by.id === me) return null;
    return by.name.trim() || "Someone";
}

/** Who made a version or did something, as the person looking says it: "You", "Your agent", "Sam", "Sam's agent". */
export function madeBy(author: Author, by: Person | null, me: string | null): string {
    const other = otherPerson(by, me);
    if (author === "agent") return other ? `${other}'s agent` : me && by ? "Your agent" : "The agent";
    return other ?? "You";
}
