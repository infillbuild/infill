import type { monaco } from "./monaco";
import type { ProjectDetail } from "@infill/schemas";

const signatures = {
    infill: [
        "Part(name, shape, print_down='-Z')",
        "Reference(name, shape)",
        "Assembly(name, items, joints=[])",
        "Joint(a, b, kind)",
        "param(name, default, min=None, max=None)",
        "clearance(kind)",
        "profile()",
        "check",
    ],
    check: [
        "width(max=120)",
        "height(max=45)",
        "depth(max=80)",
        "min_wall(1.6)",
        "no_supports()",
        "fits_printer()",
        "copies('Leg', exactly=4)",
        "plate_count(max=1)",
        "joints()",
        "at_least(actual, minimum)",
        "at_most(actual, maximum)",
        "equal(actual, expected)",
        "close(actual, expected, tolerance=0.1)",
    ],
};
export function completions(m: typeof monaco, project: ProjectDetail) {
    const hover = m.languages.registerHoverProvider("python", {
        provideHover(model, pos) {
            const word = model.getWordAtPosition(pos)?.word;
            const param = project.versions[0]?.params.find((p) => p.name === word);
            if (!param) return;
            const unit = param.unit ?? "";
            return {
                contents: [
                    {
                        value: [
                            param.name + " = " + param.value + unit,
                            param.min !== null && param.max !== null ? "Range " + param.min + " – " + param.max + unit : "",
                            param.doc,
                        ]
                            .filter(Boolean)
                            .join("\n\n"),
                    },
                ],
            };
        },
    });
    const completion = m.languages.registerCompletionItemProvider("python", {
        triggerCharacters: [".", "'", '"'],
        provideCompletionItems(model, pos) {
            const prefix = model.getLineContent(pos.lineNumber).slice(0, pos.column - 1);
            const word = model.getWordUntilPosition(pos);
            const range = new m.Range(pos.lineNumber, word.startColumn, pos.lineNumber, pos.column);
            const shape = /(?:check\.\w+\(|(?:parts|instances)\[)\s*["'][^"']*$/.test(prefix);
            const api = /\b(infill|check)\.\w*$/.exec(prefix)?.[1];
            const latest = project.versions[0];
            // Reference parts can be measured (parts[...], instances[...]); the built-in checks are about printed parts.
            const names = prefix.includes("instances[")
                ? latest?.instances
                : prefix.includes("parts[")
                  ? latest && [...latest.parts, ...latest.referenceParts]
                  : latest?.parts;
            const options = shape ? (names?.map((p) => p.name) ?? []) : api ? signatures[api as keyof typeof signatures] : [];
            return {
                suggestions: options.map((label) => ({
                    label,
                    kind: shape ? m.languages.CompletionItemKind.Value : m.languages.CompletionItemKind.Function,
                    range,
                    insertText: label,
                    detail: shape ? "Current design" : "Infill · " + api,
                })),
            };
        },
    });
    return {
        dispose() {
            hover.dispose();
            completion.dispose();
        },
    };
}
