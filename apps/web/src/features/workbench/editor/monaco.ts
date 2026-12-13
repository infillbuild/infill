// Monaco, loaded lazily by the code editor: the core API, the standard editor features and only the Python grammar.
import * as monaco from "monaco-editor/editor/editor.api";
import "monaco-editor/features/register.all";
import "monaco-editor/languages/definitions/python/register";
// oxlint-disable-next-line import/default -- Vite's ?worker import, which the resolver doesn't know
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import { dark } from "@infill/ui/tokens";

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

monaco.editor.defineTheme("infill-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [],
    colors: { "editor.background": dark.card, "editorLineNumber.foreground": dark.mutedForeground, "editor.lineHighlightBackground": dark.muted },
});

export { monaco };
