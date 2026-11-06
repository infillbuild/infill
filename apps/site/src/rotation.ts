import { SITE_MODELS, type SiteModel } from "./models";
import type { MeshAsset } from "./scene/mesh-asset";
import type { PrintScene } from "./scene/print-scene";
import type { LoadModel } from "./useSiteScene";

/** How long the page has to itself before the next model starts loading. */
const AHEAD_AFTER_MS = 2000;

/**
 * Takes a scene through the site's models in turn, from `start`. The next model loads in the background while the
 * current one plays (unless `still`: nothing will play it); `next()` switches only once it's there, so a slow connection
 * just shows the current one longer. Going back loads the model when it's asked for.
 */
export function modelRotation(scene: PrintScene, load: LoadModel, start: number, still: boolean) {
    const ready = new Map<string, MeshAsset>();
    const waiting = new Set<string>();
    const wrap = (i: number) => ((i % SITE_MODELS.length) + SITE_MODELS.length) % SITE_MODELS.length;
    const at = (i: number) => SITE_MODELS[wrap(i)]!;
    const prefetch = (i: number) => {
        const { url } = at(i);
        if (!ready.has(url))
            load(url).then(
                (asset) => ready.set(url, asset),
                (err) => console.error("site model:", err),
            );
    };
    let index = wrap(start);
    prefetch(index);
    if (!still) setTimeout(() => prefetch(index + 1), AHEAD_AFTER_MS);
    return {
        get model(): SiteModel {
            return at(index);
        },
        /** Show the next model if it has loaded; true when it switched. */
        next(): boolean {
            const asset = ready.get(at(index + 1).url);
            if (!asset) return false;
            index = wrap(index + 1);
            scene.setAsset(asset);
            prefetch(index + 1);
            return true;
        },
        /**
         * Show model `i` (a button press; any integer, it wraps around). True when it switched now; otherwise it starts loading, and `onLoaded` runs
         * once it's there, to try again.
         */
        jump(i: number, onLoaded: () => void): boolean {
            const { url } = at(i);
            const asset = ready.get(url);
            if (!asset) {
                if (!waiting.has(url)) {
                    waiting.add(url);
                    load(url).then(
                        (loaded) => {
                            ready.set(url, loaded);
                            waiting.delete(url);
                            onLoaded();
                        },
                        (err) => console.error("site model:", err),
                    );
                }
                return false;
            }
            index = wrap(i);
            scene.setAsset(asset);
            prefetch(index + 1);
            return true;
        },
        /** Where the model is in the list, from 0. */
        get index() {
            return index;
        },
    };
}

/** A model's modeling steps in order, each with the part to draw for it; the last is the finished model. */
export function modelSteps(scene: PrintScene): { final: number; steps: { index: number; label: string }[] } {
    const final = scene.names.findIndex((name) => name.startsWith("final:"));
    const steps = scene.names.flatMap((name, index) => (name.startsWith("step:") ? [{ index, label: name.slice(5) }] : []));
    steps.push({ index: final, label: scene.names[final]!.slice(6) });
    return { final, steps };
}
