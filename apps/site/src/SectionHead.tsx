import type { ReactNode } from "react";
import { eyebrow } from "./ui";

/** A section's eyebrow, heading and intro. `dark` for the dark band. */
export function SectionHead({ label, title, id, dark, children }: { label: string; title: ReactNode; id: string; dark?: boolean; children?: ReactNode }) {
    return (
        <header className="grid max-w-[62ch] gap-3">
            <p className={`${eyebrow} ${dark ? "text-dark-muted" : ""}`}>{label}</p>
            <h2 id={id} className="text-[clamp(28px,3.6vw,44px)] leading-[1.05] font-bold tracking-[-0.03em]">
                {title}
            </h2>
            {children && <p className={`text-[17px] ${dark ? "text-dark-muted" : "text-muted"}`}>{children}</p>}
        </header>
    );
}
