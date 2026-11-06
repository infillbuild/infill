import css from "@/index.css?url";

/**
 * The head of the app's own routes: the app's stylesheet (Tailwind and the shadcn theme), which the root route doesn't load
 * so the public website (apps/site) gets only its own styles, and a word to search engines that these pages are private.
 * Not blocked in robots.txt as well, or they could never read it.
 */
export const appStyles = () => ({ meta: [{ name: "robots", content: "noindex" }], links: [{ rel: "stylesheet", href: css }] });
