import { useQuery } from "@tanstack/react-query";
import { LogOut } from "lucide-react";
import { sessionQuery, signOut } from "@/api/auth";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** Who is signed in, and signing out. Only shown with sign-in required (locally nobody signs in). */
export function AccountMenu() {
    const { data: session } = useQuery(sessionQuery);
    if (!session) return null;
    const { name, email } = session.user;
    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                className="flex h-9 w-full items-center gap-2 rounded-md px-1.5 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                aria-label="Account"
            >
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground">
                    {(name || email).charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0 truncate">{name || email}</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
                <DropdownMenuGroup>
                    <DropdownMenuLabel className="truncate font-normal">{email}</DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => void signOut().then(() => window.location.assign("/sign-in"))}>
                    <LogOut /> Sign out
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
