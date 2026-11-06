import deskOrganizer from "./assets/models/desk-organizer.bin.gz?url";
import headphoneHook from "./assets/models/headphone-hook.bin.gz?url";
import phoneStand from "./assets/models/phone-stand.bin.gz?url";
import planter from "./assets/models/planter.bin.gz?url";

/**
 * The models the site's scenes take turns showing, built by scripts/site_models.py into assets/models (one file each).
 * Each file holds the finished model, named for its last modeling step ("final:<label>"), and the part after each step
 * before it ("step:<label>"). The hero draws the steps and prints the model; the agent band builds the first
 * `firstSteps` steps as version 1, then adds the rest when asked.
 */
export type SiteModel = {
    url: string;
    /** For the figure caption. */
    name: string;
    project: string;
    /** The first request, and the follow-up that asks for the remaining steps. */
    prompt: string;
    followUp: string;
    firstSteps: number;
    /** How it prints, e.g. "upright"; and a check on version 2. */
    orientation: string;
    check: string;
};

export const SITE_MODELS: SiteModel[] = [
    {
        url: phoneStand,
        name: "PHONE STAND",
        project: "Phone stand",
        prompt: "a phone stand for my desk that leans back about 64°",
        followUp: "add a slot for the charging cable and a window in the back, and round the edges",
        firstSteps: 4,
        orientation: "upright",
        check: "walls 5 mm · fits the plate",
    },
    {
        url: planter,
        name: "PLANTER",
        project: "Faceted planter",
        prompt: "a faceted planter for a small succulent, about 8 cm tall",
        followUp: "add drainage holes, and channels underneath so it doesn't sit in water",
        firstSteps: 3,
        orientation: "upright",
        check: "walls 2.4 mm · facets lean 30° at most, no supports",
    },
    {
        url: deskOrganizer,
        name: "DESK ORGANIZER",
        project: "Desk organizer",
        prompt: "a desk organizer about 14 cm wide, with a top that slopes down to the front",
        followUp: "add a section for pens, slots for my cards, and a notch to grab them",
        firstSteps: 3,
        orientation: "upright",
        check: "walls 2 mm · card slots 20 mm",
    },
    {
        url: headphoneHook,
        name: "HEADPHONE HOOK",
        project: "Headphone hook",
        prompt: "a headphone hook that clamps under my desk, which is 26 mm thick",
        followUp: "add a lip so they don't slide off, a screw to clamp it tight, and round the edges",
        firstSteps: 4,
        orientation: "on its side",
        check: "clamp gap 26 mm · fits the plate",
    },
];
