// Names people type, for themselves and for projects. Others the project is shared with see them, and so do their agents,
// which read them in the middle of lines that say who did what. So a name is one line, and someone else's is in quotes:
// nobody's name can add a line of its own, or pass for "the user".

const PERSON_MAX = 100;
const PROJECT_MAX = 120;

/** On one line: no line breaks or other control characters, nor ones that change the direction of the text around them. */
export function oneLine(text: string): string {
    return text
        .replace(/[\u202A-\u202E\u2066-\u2069]/g, "")
        .replace(/[\p{Cc}\s]+/gu, " ")
        .trim();
}

const upTo = (text: string, max: number) => Array.from(oneLine(text)).slice(0, max).join("").trim();

/** An account's name, as it is stored. */
export const personName = (name: string) => upTo(name, PERSON_MAX);

/** A project's name, as it is stored. */
export const projectName = (name: string) => upTo(name, PROJECT_MAX);

/** Someone other than the user an agent acts for, as that agent reads it: “Dana”. */
export function otherPerson(name: string): string {
    const shown = personName(name).replace(/["“”]/g, "'");
    return shown ? `“${shown}”` : "someone the project is shared with";
}
