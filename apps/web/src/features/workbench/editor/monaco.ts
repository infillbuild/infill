// Monaco, loaded lazily by the code editor: the core API, the standard editor features and only the Python grammar.
import * as monaco from "monaco-editor/editor/editor.api";
import "monaco-editor/features/register.all";
import "monaco-editor/languages/definitions/python/register";
// oxlint-disable-next-line import/default -- Vite's ?worker import, which the resolver doesn't know
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import { dark, light } from "@infill/ui/tokens";

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

// Backgrounds match the app's card color so the editor sits flush in the inspector. Monaco takes hex only.
monaco.editor.defineTheme("infill-light", {
    base: "vs",
    inherit: true,
    rules: [],
    colors: { "editor.background": light.card, "editorLineNumber.foreground": light.node, "editor.lineHighlightBackground": light.background },
});
monaco.editor.defineTheme("infill-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [],
    // Line numbers a step brighter than the dark node, which would vanish here.
    colors: { "editor.background": dark.card, "editorLineNumber.foreground": "#5c646e", "editor.lineHighlightBackground": dark.muted },
});

export { monaco };
