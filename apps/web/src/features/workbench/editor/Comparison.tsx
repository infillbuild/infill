import { useEffect, useRef } from "react";
import type { monaco } from "./monaco";

export function Comparison({ m, original, modified }: { m: typeof monaco; original: string; modified: monaco.editor.ITextModel }) {
    const host = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const before = m.editor.createModel(original, modified.getLanguageId());
        const diff = m.editor.createDiffEditor(host.current!, {
            theme: "infill-dark",
            automaticLayout: true,
            readOnly: true,
            renderSideBySide: false,
            minimap: { enabled: false },
            fontSize: 12,
            scrollBeyondLastLine: false,
        });
        diff.setModel({ original: before, modified });
        return () => {
            diff.dispose();
            before.dispose();
        };
    }, [m, original, modified]);
    return <div className="absolute inset-0" ref={host} data-testid="file-comparison" />;
}
