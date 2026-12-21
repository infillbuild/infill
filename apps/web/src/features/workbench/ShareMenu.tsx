import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ProjectDetail } from "@infill/schemas";
import { Check, Link2, UserPlus, X } from "lucide-react";
import { errorMessage } from "@/api/client";
import { membersQuery, useShareProject, useUnshareProject } from "@/api/projects";
import { WithTooltip } from "@/components/WithTooltip";
import { Button } from "@infill/ui/components/button";
import { Input } from "@infill/ui/components/input";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@infill/ui/components/popover";
import { Spinner } from "@infill/ui/components/spinner";

/**
 * The owner's Share button: who the project is shared with, a field to add someone by address, and the link to copy.
 * Only people it's shared with open the link; they sign in with the address it's shared with.
 */
export function ShareMenu({ project, copyLink, copied }: { project: ProjectDetail; copyLink: () => void; copied: boolean }) {
    const [open, setOpen] = useState(false);
    const [email, setEmail] = useState("");
    const members = useQuery({ ...membersQuery(project.id), enabled: open });
    const share = useShareProject(project.id);
    const unshare = useUnshareProject(project.id);
    const people = members.data ?? [];

    const submit = (e: React.FormEvent) => {
        e.preventDefault();
        const address = email.trim();
        if (!address) return;
        share.mutate(address, { onSuccess: () => setEmail("") });
    };

    return (
        <Popover
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                if (!next) share.reset();
            }}
        >
            <PopoverTrigger render={<Button variant="outline" size="xs" />}>
                <UserPlus /> Share
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80">
                <div className="space-y-1">
                    <PopoverTitle>Share “{project.name}”</PopoverTitle>
                    <PopoverDescription>
                        People you add see the model, its versions and checks, and can download it to print. Only you change it. They sign in with the address
                        you add.
                    </PopoverDescription>
                </div>
                <form onSubmit={submit} className="flex gap-1.5">
                    <Input
                        type="email"
                        aria-label="Email address"
                        placeholder="name@example.com"
                        autoComplete="off"
                        value={email}
                        maxLength={254}
                        aria-invalid={share.isError || undefined}
                        onChange={(e) => {
                            setEmail(e.target.value);
                            if (share.isError) share.reset();
                        }}
                    />
                    <Button type="submit" size="sm" disabled={!email.trim() || share.isPending}>
                        {share.isPending && <Spinner />}
                        Invite
                    </Button>
                </form>
                {share.isError && (
                    <p role="alert" className="-mt-1 text-destructive">
                        {errorMessage(share.error)}
                    </p>
                )}
                {members.isPending ? (
                    <p className="text-muted-foreground">
                        <Spinner className="mr-1.5 inline size-3.5" />
                        Loading…
                    </p>
                ) : people.length > 0 ? (
                    <ul aria-label="Shared with" className="-mx-1 max-h-60 overflow-y-auto">
                        {people.map((m) => (
                            <li key={m.email} className="flex items-center gap-2 px-1 py-1">
                                <span className="min-w-0 flex-1 truncate" title={m.email}>
                                    {m.email}
                                </span>
                                <span className="shrink-0 text-muted-foreground">Can view</span>
                                <WithTooltip label={`Stop sharing with ${m.email}`}>
                                    <Button
                                        variant="ghost"
                                        size="icon-xs"
                                        aria-label={`Stop sharing with ${m.email}`}
                                        className="text-muted-foreground"
                                        disabled={unshare.isPending && unshare.variables === m.email}
                                        onClick={() => unshare.mutate(m.email)}
                                    >
                                        <X />
                                    </Button>
                                </WithTooltip>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="text-muted-foreground">Only you can see this project.</p>
                )}
                <div className="-mx-3 -mb-3 flex items-center gap-2 border-t px-3 py-2">
                    <span className="min-w-0 flex-1 text-muted-foreground">Only people it's shared with can open the link.</span>
                    <Button variant="outline" size="xs" onClick={copyLink}>
                        {copied ? <Check /> : <Link2 />}
                        Copy link
                    </Button>
                </div>
            </PopoverContent>
        </Popover>
    );
}
