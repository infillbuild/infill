import type { VersionSummary } from "@infill/schemas";
import { Bot, RotateCcw, User } from "lucide-react";
import { Placeholder } from "@/components/Placeholder";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { cn, relativeTime } from "@/lib/utils";

export function HistoryTab({
    versions,
    viewingSeq,
    onViewVersion,
    onRestore,
    locked,
    now,
}: {
    versions: VersionSummary[];
    viewingSeq: number | null;
    onViewVersion: (seq: number | null) => void;
    onRestore: (seq: number) => void;
    locked: boolean;
    now: number;
}) {
    if (versions.length === 0) return <Placeholder title="No versions yet" className="h-auto py-10" />;
    const latest = versions[0]!.seq;
    return (
        <ItemGroup className="gap-0.5 px-2 pb-3">
            {versions.map((v) => {
                const active = (viewingSeq ?? latest) === v.seq;
                return (
                    <div key={v.seq}>
                        <Item
                            size="xs"
                            render={<button type="button" />}
                            aria-current={active}
                            onClick={() => onViewVersion(v.seq === latest ? null : v.seq)}
                            className={cn("cursor-default items-start text-left", active ? "bg-muted" : "hover:bg-muted/60")}
                        >
                            <ItemMedia>
                                <span
                                    className={cn("flex size-5 items-center justify-center rounded-full border bg-card", active && "border-brand text-brand")}
                                >
                                    {v.author === "agent" ? <Bot className="size-3" /> : <User className="size-3" />}
                                </span>
                            </ItemMedia>
                            <ItemContent>
                                <ItemTitle className="w-full text-xs">
                                    <span className="font-semibold tabular-nums">v{v.seq}</span>
                                    {v.seq === latest && <Badge variant="brand">latest</Badge>}
                                    <span className="ml-auto font-normal text-muted-foreground">{relativeTime(v.createdAt, now)}</span>
                                </ItemTitle>
                                <ItemDescription className="line-clamp-none text-sm leading-snug text-foreground/85">{v.summary}</ItemDescription>
                            </ItemContent>
                        </Item>
                        {active && v.seq !== latest && (
                            // Next to the row, not inside it: a button can't contain another button.
                            <Button
                                size="xs"
                                variant="outline"
                                className="mt-1 mb-1.5 ml-11"
                                disabled={locked}
                                title={locked ? "The agent is mid-change" : "Restore these files as a new version"}
                                onClick={() => onRestore(v.seq)}
                            >
                                <RotateCcw /> Restore v{v.seq}
                            </Button>
                        )}
                    </div>
                );
            })}
        </ItemGroup>
    );
}
