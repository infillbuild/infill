import css from "@/index.css?url";

/**
 * The app's stylesheet (Tailwind and the shadcn theme), for the head of the app's own routes. The root route doesn't
 * load it, so the public website (apps/site) gets only its own styles.
 */
export const appStyles = () => ({ links: [{ rel: "stylesheet", href: css }] });
