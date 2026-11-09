import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { LogOut, UserRound } from "lucide-react";
import { sessionQuery, signOut } from "@/api/auth";
import { Avatar, AvatarFallback, AvatarImage } from "@infill/ui/components/avatar";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@infill/ui/components/dropdown-menu";

/** Who is signed in, their account settings, and signing out. Only shown with sign-in required (locally nobody signs in). */
export function AccountMenu() {
    const { data: session } = useQuery(sessionQuery);
    const navigate = useNavigate();
    if (!session) return null;
    const { name, email, image } = session.user;
    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                className="flex h-9 w-full items-center gap-2 rounded-md px-1.5 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                aria-label="Account"
            >
                <Avatar size="sm">
                    {/* The picture from Google or GitHub. Google's refuse requests that name the page they're on. */}
                    {image && <AvatarImage src={image} alt="" referrerPolicy="no-referrer" />}
                    <AvatarFallback className="bg-primary font-medium text-primary-foreground">{(name || email).charAt(0).toUpperCase()}</AvatarFallback>
                </Avatar>
                <span className="min-w-0 truncate">{name || email}</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
                <DropdownMenuGroup>
                    <DropdownMenuLabel className="truncate font-normal">{email}</DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => void navigate({ to: "/account" })}>
                    <UserRound /> Account settings
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void signOut().then(() => window.location.assign("/sign-in"))}>
                    <LogOut /> Sign out
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
