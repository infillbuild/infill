import { createContext, useContext } from "react";

/** The sheet is light; the agent band is the one dark stretch. */
export type Tone = "light" | "dark";

/**
 * The tone of the section a component sits in. A `<Section tone="dark">` sets it, so the eyebrows, captions and
 * buttons inside take the dark colors without being told one by one.
 */
export const ToneContext = createContext<Tone>("light");

/** The tone to draw in: the one passed, else the surrounding section's. */
export function useTone(tone?: Tone): Tone {
    const inherited = useContext(ToneContext);
    return tone ?? inherited;
}
