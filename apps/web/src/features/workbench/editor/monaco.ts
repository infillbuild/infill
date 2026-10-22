// Monaco, loaded lazily by the code editor: the core API, the standard editor features and only the Python grammar.
import * as monaco from "monaco-editor/editor/editor.api";
import "monaco-editor/features/register.all";
import "monaco-editor/languages/definitions/python/register";
// oxlint-disable-next-line import/default -- Vite's ?worker import, which the resolver doesn't know
import EditorWorker from "monaco-editor/editor/editor.worker?worker";

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

// Backgrounds match the app's card color (index.css) so the editor sits flush in the inspector.
monaco.editor.defineTheme("infill-light", {
    base: "vs",
    inherit: true,
    rules: [],
    colors: { "editor.background": "#ffffff", "editorLineNumber.foreground": "#a6a9b2", "editor.lineHighlightBackground": "#f4f5f7" },
});
monaco.editor.defineTheme("infill-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [],
    colors: { "editor.background": "#1c1d22", "editorLineNumber.foreground": "#5c606b", "editor.lineHighlightBackground": "#24262c" },
});

export { monaco };
