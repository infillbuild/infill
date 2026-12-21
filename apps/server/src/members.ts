// How an address a project is shared with matches the address of an account, however the person signs in (a password,
// Google, GitHub): the account's verified address is what counts. Case never matters. At Gmail, dots and a "+tag" in the
// name don't change whose inbox it is (and googlemail.com is the same domain), so they don't change the match either:
// someone invited as janedoe@gmail.com can sign in with Google as Jane.Doe@gmail.com. Other domains decide that for
// themselves, so their addresses match as written.

const GMAIL = new Set(["gmail.com", "googlemail.com"]);

/** An address as it is shown and stored: without surrounding space, in lower case. */
export function normalEmail(email: string): string {
    return email.trim().toLowerCase();
}

/** What two addresses have in common when they reach the same inbox. */
export function emailKey(email: string): string {
    const address = normalEmail(email);
    const at = address.lastIndexOf("@");
    if (at < 1 || !GMAIL.has(address.slice(at + 1))) return address;
    const name = address.slice(0, at).split("+")[0]!.replaceAll(".", "");
    return `${name}@gmail.com`;
}
