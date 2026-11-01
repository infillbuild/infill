import fs from "node:fs";
import type { FastifyBaseLogger } from "fastify";
import { chromium, type Browser, type Page } from "playwright-core";
import type { CameraSpec, Layout } from "@infill/schemas";
import type { DisplayOptions, RenderView } from "@infill/scene";
import { config } from "./config.ts";

export type RenderRequest = {
    projectId: string;
    seq: number;
    views?: RenderView[];
    display?: DisplayOptions;
    tile?: [number, number];
    /** Camera for the "user" view (the view a link was made from). */
    camera?: CameraSpec;
    /** Assembled (default) or one plate. */
    layout?: Layout;
    /** 1 fits the model (or the whole plate); 2 is twice as close, around the middle. */
    zoom?: number;
};

export class RenderUnavailable extends Error {}

const MESH_PATH = /\/api\/projects\/([^/]+)\/versions\/(\d+)\/mesh$/;

/**
 * Renders model images for the agent with the same scene code as the browser viewport,
 * by driving a warm headless Chrome page (the web app's /render route, apps/web/src/routes/render.tsx).
 */
export class AgentRenderer {
    private browser: Browser | null = null;
    private page: Promise<Page> | null = null;
    private queue: Promise<unknown> = Promise.resolve();
    private gpuInfo: string | null = null;

    /** `meshFor` is the stored mesh of a version (JSON), or null; the render page's mesh requests are answered from it. */
    constructor(
        private readonly meshFor: (projectId: string, seq: number) => Promise<string | null>,
        private readonly log: FastifyBaseLogger,
    ) {}

    async render(req: RenderRequest): Promise<Buffer> {
        const run = this.queue.then(() => this.renderNow(req));
        this.queue = run.catch(() => undefined);
        return run;
    }

    info(): string | null {
        return this.gpuInfo;
    }

    async close(): Promise<void> {
        const b = this.browser;
        this.browser = null;
        this.page = null;
        await b?.close().catch(() => undefined);
    }

    private async renderNow(req: RenderRequest): Promise<Buffer> {
        const page = await this.ensurePage();
        const meshUrl = `/api/projects/${encodeURIComponent(req.projectId)}/versions/${req.seq}/mesh`;
        try {
            const dataUrl = await withTimeout(
                page.evaluate((r) => (window as unknown as { infill: { render: (r: unknown) => Promise<string> } }).infill.render(r), {
                    meshUrl,
                    views: req.views,
                    display: req.display,
                    tile: req.tile,
                    camera: req.camera,
                    layout: req.layout,
                    zoom: req.zoom,
                }),
                30_000,
                "render timed out",
            );
            return Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
        } catch (err) {
            // A wedged page or crashed GPU process: start fresh next time.
            await this.close();
            throw err;
        }
    }

    private ensurePage(): Promise<Page> {
        if (this.page) return this.page;
        this.page = (async () => {
            if (!config.dev && !fs.existsSync(config.webServerEntry)) {
                throw new RenderUnavailable("Renders need the built web app. Run `npm run build` and restart the server.");
            }
            this.browser = await launch();
            this.browser.on("disconnected", () => {
                this.browser = null;
                this.page = null;
            });
            const page = await this.browser.newPage({ viewport: { width: 1024, height: 768 } });
            page.on("pageerror", (err) => this.log.warn(`[renderer] page error: ${err.message}`));
            // The page asks for meshes by their API URL; they come straight from the store instead, so these requests never
            // reach the server's access-checked route (the renderer isn't anyone signed in).
            await page.route(MESH_PATH, async (route) => {
                const [, projectId = "", seq = ""] = new URL(route.request().url()).pathname.match(MESH_PATH) ?? [];
                const mesh = await this.meshFor(decodeURIComponent(projectId), Number(seq));
                await (mesh
                    ? route.fulfill({ contentType: "application/json", body: mesh })
                    : route.fulfill({ status: 404, contentType: "application/json", body: '{"error":"No mesh for that version"}' }));
            });
            await page.goto(`http://localhost:${config.port}/render`);
            await page.waitForFunction(() => Boolean((window as unknown as { infill?: { ready: boolean } }).infill?.ready), null, {
                timeout: 15_000,
            });
            const info = await page.evaluate(() => (window as unknown as { infill: { info: { renderer: string } } }).infill.info.renderer);
            this.gpuInfo = info;
            this.log.info(`[renderer] ready (${info})`);
            return page;
        })();
        this.page.catch(() => {
            this.page = null;
        });
        return this.page;
    }
}

async function launch(): Promise<Browser> {
    const args = ["--hide-scrollbars", "--mute-audio"];
    const attempts: { label: string; opts: Parameters<typeof chromium.launch>[0] }[] = [];
    if (config.chromePath) attempts.push({ label: config.chromePath, opts: { executablePath: config.chromePath, args } });
    attempts.push({ label: "Google Chrome", opts: { channel: "chrome", args } });
    attempts.push({ label: "Playwright Chromium", opts: { args } });
    // No GPU (servers, CI): software WebGL, which recent Chrome only allows when asked explicitly.
    attempts.push({
        label: "Chromium with SwiftShader",
        opts: { args: [...args, "--use-gl=angle", "--use-angle=swiftshader-webgl", "--enable-unsafe-swiftshader"] },
    });
    const errors: string[] = [];
    for (const a of attempts) {
        try {
            return await chromium.launch({ headless: true, ...a.opts });
        } catch (err) {
            errors.push(`${a.label}: ${(err instanceof Error ? err.message : String(err)).split("\n")[0]}`);
        }
    }
    throw new RenderUnavailable(`Could not start a headless browser for renders. Install Google Chrome or set INFILL_CHROME.\n${errors.join("\n")}`);
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
    return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(message)), ms);
        p.then(
            (v) => {
                clearTimeout(t);
                resolve(v);
            },
            (e) => {
                clearTimeout(t);
                reject(e);
            },
        );
    });
}
