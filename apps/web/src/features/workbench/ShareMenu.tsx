import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { MemberRole, ProjectDetail } from "@infill/schemas";
import { Check, Link2, UserPlus, X } from "lucide-react";
import { errorMessage } from "@/api/client";
import { membersQuery, useSetMemberRole, useShareProject, useUnshareProject } from "@/api/projects";
import { WithTooltip } from "@/components/WithTooltip";
import { Button } from "@infill/ui/components/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@infill/ui/components/input-group";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@infill/ui/components/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infill/ui/components/select";
import { Spinner } from "@infill/ui/components/spinner";

const ROLES: Record<MemberRole, string> = { viewer: "Can view", editor: "Can edit" };

/** What someone may do with the project, as a small select. */
function RoleSelect({ value, onChange, label, disabled }: { value: MemberRole; onChange: (role: MemberRole) => void; label: string; disabled?: boolean }) {
    return (
        <Select value={value} onValueChange={(v) => onChange(v as MemberRole)} items={ROLES} disabled={disabled}>
            <SelectTrigger size="xs" aria-label={label} className="shrink-0 border-transparent text-muted-foreground hover:text-foreground">
                <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" alignItemWithTrigger={false}>
                {Object.entries(ROLES).map(([role, text]) => (
                    <SelectItem key={role} value={role}>
                        {text}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}

/**
 * The owner's Share button: who the project is shared with and what each may do, a field to add someone by address,
 * and the link to copy. Only people it's shared with open the link; they sign in with the address it's shared with.
 */
export function ShareMenu({ project, copyLink, copied }: { project: ProjectDetail; copyLink: () => void; copied: boolean }) {
    const [open, setOpen] = useState(false);
    const [email, setEmail] = useState("");
    const [role, setRole] = useState<MemberRole>("viewer");
    const members = useQuery({ ...membersQuery(project.id), enabled: open });
    const share = useShareProject(project.id);
    const setMemberRole = useSetMemberRole(project.id);
    const unshare = useUnshareProject(project.id);
    const people = members.data ?? [];

    const submit = (e: React.FormEvent) => {
        e.preventDefault();
        const address = email.trim();
        if (!address) return;
        share.mutate({ email: address, role }, { onSuccess: () => setEmail("") });
    };
    // Inviting someone again leaves what they may do as it is, so say so when the field asked for something else.
    const kept = share.isSuccess && share.data.role !== share.variables.role ? share.data : null;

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
            <PopoverContent align="end" className="w-96">
                <div className="space-y-1">
                    <PopoverTitle>Share “{project.name}”</PopoverTitle>
                    <PopoverDescription>
                        People you add sign in with the address you add. They see the model, its versions and checks, and can download it to print. Those who
                        can edit change it as you do, in the editor or with their own agent. Only you share or delete it.
                    </PopoverDescription>
                </div>
                <form onSubmit={submit} className="flex gap-1.5">
                    <InputGroup className="flex-1">
                        <InputGroupInput
                            type="email"
                            aria-label="Email address"
                            placeholder="name@example.com"
                            autoComplete="off"
                            value={email}
                            maxLength={254}
                            aria-invalid={share.isError || undefined}
                            onChange={(e) => {
                                setEmail(e.target.value);
                                if (share.isError || share.isSuccess) share.reset();
                            }}
                        />
                        <InputGroupAddon align="inline-end">
                            <RoleSelect value={role} onChange={setRole} label="What they may do" />
                        </InputGroupAddon>
                    </InputGroup>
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
                {kept && (
                    <p role="status" className="-mt-1 text-muted-foreground">
                        Already shared with {kept.email}. Change what they can do in the list.
                    </p>
                )}
                {setMemberRole.isError && (
                    <p role="alert" className="-mt-1 text-destructive">
                        {errorMessage(setMemberRole.error)}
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
                            <li key={m.email} className="flex items-center gap-1 py-0.5 pl-1">
                                <span className="min-w-0 flex-1 truncate" title={m.email}>
                                    {m.email}
                                </span>
                                <RoleSelect
                                    value={setMemberRole.isPending && setMemberRole.variables.email === m.email ? setMemberRole.variables.role : m.role}
                                    onChange={(next) => {
                                        share.reset();
                                        setMemberRole.mutate({ email: m.email, role: next });
                                    }}
                                    label={`What ${m.email} may do`}
                                />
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
