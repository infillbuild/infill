// Share images, drawn from React components the way Next.js's ImageResponse does it: Satori lays the components out into an
// SVG and resvg paints that to a PNG. Only the server imports this; both libraries stay out of what the browser loads.
import { Resvg } from "@resvg/resvg-js";
import mono500 from "@fontsource/geist-mono/files/geist-mono-latin-500-normal.woff?inline";
import sans400 from "@fontsource/geist-sans/files/geist-sans-latin-400-normal.woff?inline";
import sans700 from "@fontsource/geist-sans/files/geist-sans-latin-700-normal.woff?inline";
import satori from "satori";
import { OG_HEIGHT, OG_WIDTH, type PageKey } from "../seo";
import { ContentCard, LandingCard } from "./cards";

/** Satori can't read variable fonts or woff2, so these are Geist's static cuts, in the bundle as data URIs. */
const font = (dataUri: string) => Uint8Array.from(atob(dataUri.split(",")[1]!), (c) => c.charCodeAt(0)).buffer;

const FONTS = [
    { name: "Geist", data: font(sans400), weight: 400 as const, style: "normal" as const },
    { name: "Geist", data: font(sans700), weight: 700 as const, style: "normal" as const },
    { name: "Geist Mono", data: font(mono500), weight: 500 as const, style: "normal" as const },
];

/** Each page's image; add a page here and it has one. Models can take their own props the same way. */
const CARDS: Record<PageKey, () => React.ReactNode> = {
    landing: () => <LandingCard />,
    privacy: () => <ContentCard page="privacy" />,
    terms: () => <ContentCard page="terms" />,
    docs: () => <ContentCard page="docs" />,
};

const rendered = new Map<PageKey, Promise<Uint8Array<ArrayBuffer>>>();

/** A page's share image as a PNG. Drawing one takes a moment and they never change while the server runs, so each is drawn once. */
export function renderOgImage(page: PageKey): Promise<Uint8Array<ArrayBuffer>> {
    let image = rendered.get(page);
    if (!image) {
        image = satori(CARDS[page](), { width: OG_WIDTH, height: OG_HEIGHT, fonts: FONTS }).then((svg) =>
            Uint8Array.from(new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng()),
        );
        rendered.set(page, image);
    }
    return image;
}
