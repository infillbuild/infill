// Browser smoke test: drives the web app in headless Chrome like a user would (projects page, Model/Print,
// history, parameters, code editing, links). Sets up its own project through MCP and deletes it at the end.
//   npx tsx apps/server/scripts/ui-smoke.ts [http://localhost:7777] [--headed]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { chromium, type Page } from "playwright-core";

const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith("http")) ?? "http://localhost:7777";
const headed = args.includes("--headed");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const bracket = fs.readFileSync(path.join(root, "apps/server/scripts/fixtures/bracket.py"), "utf8");

let failures = 0;
function check(label: string, ok: boolean, detail: unknown = ""): void {
    if (!ok) failures++;
    console.log(`── ${label} ${ok ? "✓" : `✗ ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 400)}`}`);
}

async function step(label: string, fn: () => Promise<unknown>): Promise<void> {
    try {
        await fn();
        check(label, true);
    } catch (err) {
        // Steps share one project and browser state. Preserve Playwright's locator log
        // and stop before later steps run against an unexpected view.
        console.error("── " + label + " ✗");
        throw err;
    }
}

async function rest(method: string, route: string, body?: unknown): Promise<any> {
    const res = await fetch(`${base}${route}`, {
        method,
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    return res.status === 204 ? undefined : res.json();
}

// -- setup: a project with two versions, as an agent would make it ------------------------------

const client = new Client({ name: "infill-ui-smoke", version: "0.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
const callText = async (name: string, a: Record<string, unknown>) => {
    const res = await client.callTool({ name, arguments: a });
    return (res.content as { type: string; text?: string }[]).flatMap((c) => (c.type === "text" ? [c.text!] : [])).join("\n");
};
const created = await callText("create_project", { name: "UI smoke bracket" });
const projectId = created.match(/\(id: ([^)]+)\)/)?.[1] ?? "";
check("project created", Boolean(projectId), created.slice(0, 200));
await callText("create", { revision: 0, project: projectId, file_text: bracket });
await callText("build", { project: projectId, summary: "Initial model", render: false });
await callText("str_replace", { revision: 1, project: projectId, old_str: 'height = param("height", 15.0', new_str: 'height = param("height", 18.0' });
await callText("build", { project: projectId, summary: "Taller bracket", render: false });

const browser = await chromium.launch({ channel: "chrome", headless: !headed });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors: string[] = [];
page.on("pageerror", (err) => pageErrors.push(err.message));
page.on("console", (msg) => msg.type() === "error" && pageErrors.push(msg.text()));

const header = (page: Page) => page.locator("header");
// The version on screen is shown on the inspector's History tab.
const historyTab = (page: Page) => page.getByRole("tab", { name: /History/ });
const latestSeq = async () => (await rest("GET", `/api/projects/${projectId}`)).latestVersion as number;

try {
    await step("projects page lists the project", async () => {
        await page.goto(`${base}/projects`);
        await page
            .getByRole("link", { name: /UI smoke bracket/ })
            .first()
            .waitFor({ timeout: 15_000 });
    });

    await step("editor loads the project", async () => {
        await page
            .getByRole("link", { name: /UI smoke bracket/ })
            .first()
            .click();
        await header(page).getByText("UI smoke bracket").waitFor({ timeout: 15_000 });
        await historyTab(page).getByText("v2", { exact: true }).waitFor();
    });

    await step("review both versions from History, keep the camera and reopen the comparison URL", async () => {
        const camera = () =>
            page.evaluate(() =>
                (window as any).__infill.scene.camera.position
                    .toArray()
                    .map((v: number) => v.toFixed(6))
                    .join(","),
            );
        await historyTab(page).click();
        const compare = page.getByRole("button", { name: "Compare with v1" });
        await compare.waitFor();
        const canvas = await page.locator("canvas").first().elementHandle();
        const original = await camera();
        await compare.click();
        const model = page.getByRole("region", { name: "Comparison viewport" });
        await model.locator("canvas").waitFor();
        await page.getByText("15 → 18 mm").first().waitFor();
        const pos = await camera();
        const modes = page.getByLabel("Comparison mode");
        const overlay = modes.locator("[data-pressed]").filter({ hasText: "Overlay" });
        await overlay.waitFor();
        const button = (name: string) => page.getByRole("button", { name, exact: true });
        await page.getByRole("tab", { name: "Inspect", selected: true }).waitFor();
        await page.getByRole("button", { name: /Bracket Changed/ }).click();
        await button("Show all changes").click();
        await button("Section").click();
        await page.getByLabel("Section offset").first().waitFor();
        await button("Section").click();
        await button("Measure").click();
        await page.getByText("Measure · v2").waitFor();
        await modes.getByText("Before", { exact: true }).click();
        await page.getByText("Measure · v1").waitFor();
        await modes.getByText("Overlay", { exact: true }).click();
        await model.focus();
        await page.keyboard.down("Space");
        await page.locator("[data-pressed]").filter({ hasText: "Before" }).waitFor();
        await page.keyboard.up("Space");
        await overlay.waitFor();
        for (const label of ["Before", "After"]) {
            await modes.getByText(label, { exact: true }).click();
            await modes.locator("[data-pressed]").filter({ hasText: label }).waitFor();
        }
        if (pos !== (await camera())) throw new Error("Camera changed");
        await button("Close comparison").click();
        await compare.waitFor();
        if (!(await canvas?.evaluate((el) => el.isConnected)) || original !== (await camera()))
            throw new Error("Comparison replaced the canvas or lost the original view");
        await compare.click();
        await overlay.waitFor();
        await page.reload();
        await model.waitFor();
        await overlay.waitFor();
        await callText("str_replace", { revision: 2, project: projectId, old_str: 'height = param("height", 18.0', new_str: 'height = param("height", 19.0' });
        await callText("build", { project: projectId, summary: "Even taller", render: false });
        const after = page.getByLabel("After version");
        await after.locator('option[value="3"]').waitFor({ state: "attached" });
        if ((await after.inputValue()) !== "2") throw new Error("The agent's build moved the comparison");
        const stepLink = page.locator('a[href*="format=step"]').first();
        if (!(await stepLink.getAttribute("href"))?.includes("version=2")) throw new Error("Export lost the pinned version");
        await page.getByRole("tab", { name: /Checks/ }).click();
        await page.getByText("v2 compared with v1").waitFor();
        if (await button("Add").count()) throw new Error("Comparison allowed editing saved checks");
        await historyTab(page).click();
        await page.getByRole("button", { name: /Initial model.*Before/ }).waitFor();
        await page.getByRole("button", { name: /Taller bracket.*After/ }).waitFor();
        await page.getByRole("tab", { name: "Inspect", exact: true }).click();
        await after.selectOption("3");
        await page.getByText("15 → 19 mm").first().waitFor();
        await page.keyboard.press("Escape");
        await historyTab(page).click();
        await page.getByRole("tab", { name: "Inspect", exact: true }).click();
    });
    await step("create checks visually and see Python source and results in MCP", async () => {
        await page.getByRole("tab", { name: /Checks/ }).click();
        await page.getByRole("button", { name: "Add", exact: true }).click();
        await page.getByLabel("Target mm").fill("1");
        await page.getByLabel("Name (optional)").fill("Fits shelf");
        await page.getByRole("button", { name: "Add check" }).click();
        await page.getByText("0 of 1 passed").waitFor({ timeout: 5000 });
        const report = await callText("list_checks", { project: projectId });
        if (
            !report.includes("FAIL") ||
            !report.includes("Fits shelf") ||
            !(await callText("view", { project: projectId, path: "checks.py" })).includes("check.width")
        )
            throw new Error(report);
        await page.getByRole("button", { name: "Edit Fits shelf" }).click();
        await page.getByRole("button", { name: "Keep this value" }).click();
        await page.getByText("Passes on this version").waitFor({ timeout: 5000 });
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await page.getByText("1 of 1 passed").waitFor({ timeout: 5000 });
        await page.getByRole("button", { name: "Remove Fits shelf" }).click();
        await page.getByRole("button", { name: "Remove check" }).click();
        await page.getByText("Tell your agent", { exact: false }).first().waitFor({ timeout: 5000 });
        const revision = (await rest("GET", `/api/projects/${projectId}`)).revision;
        await callText("create", {
            project: projectId,
            revision,
            path: "checks.py",
            file_text: "from infill import check\ncheck.width(max=120, description='Fits shelf', key='shelf-width')",
        });
        await page.getByText("Unbuilt edits.", { exact: false }).first().waitFor({ timeout: 5000 });
        await callText("build", { project: projectId, render: false, summary: "Shelf limit" });
        await page.getByRole("button", { name: "Edit Fits shelf" }).waitFor({ timeout: 5000 });
        await page.getByText("1 of 1 passed").waitFor({ timeout: 5000 });
        await page.getByRole("tab", { name: "Inspect", exact: true }).click();
    });

    await step("rename: click the name, type, Enter", async () => {
        await header(page).getByRole("button", { name: "UI smoke bracket" }).click();
        const input = page.getByRole("textbox", { name: "Project name" });
        await input.fill("UI smoke bracket renamed");
        // The name shows at once; the server has it once the PATCH is answered.
        const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().endsWith(`/api/projects/${projectId}`));
        await input.press("Enter");
        await header(page).getByText("UI smoke bracket renamed").waitFor();
        await saved;
        const detail = await rest("GET", `/api/projects/${projectId}`);
        if (detail.name !== "UI smoke bracket renamed") throw new Error(`server has "${detail.name}"`);
    });

    await step("viewport renders a canvas", async () => {
        const box = await page.locator("canvas").first().boundingBox();
        if (!box || box.width < 100 || box.height < 100) throw new Error(`canvas ${JSON.stringify(box)}`);
    });

    await step("model tree lists parts, the inspector the parameters", async () => {
        await page.getByText("Bracket", { exact: true }).first().waitFor();
        await page.locator("#param-height").waitFor();
    });

    await step("print mode shows the plates, then back to the model", async () => {
        await page.getByRole("button", { name: "Print", exact: true }).click();
        await page.getByText("Plate 1", { exact: true }).first().waitFor();
        await page.getByRole("button", { name: "Model", exact: true }).click();
        await page.locator("#param-height").waitFor();
    });

    await step("history: view v1, then back to latest", async () => {
        await page.getByRole("tab", { name: /History/ }).click();
        await page.getByText("v1", { exact: true }).click();
        await page.getByText("Viewing v1").waitFor();
        await page.getByRole("button", { name: "Back to latest" }).click();
        await page.getByText("Viewing v1").waitFor({ state: "detached" });
        await page.getByRole("tab", { name: "Inspect", exact: true }).click();
    });

    await step("parameter typed in: builds a new version", async () => {
        const before = await latestSeq();
        const input = page.locator("#param-height");
        await input.click();
        await input.fill("20");
        await input.press("Enter");
        await historyTab(page)
            .getByText(`v${before + 1}`, { exact: true })
            .waitFor({ timeout: 60_000 });
    });

    await step("slider keys: preview, then a version", async () => {
        const before = await latestSeq();
        await page.getByRole("slider", { name: "height" }).focus();
        await page.keyboard.press("ArrowRight");
        await page.getByText(/Preview · height/).waitFor();
        await historyTab(page)
            .getByText(`v${before + 1}`, { exact: true })
            .waitFor({ timeout: 60_000 });
    });

    await step("print settings: pick a quality beside the export, and reset what the agent set", async () => {
        const before = await latestSeq();
        const change = page.getByRole("button", { name: "Change", exact: true });
        const dialog = page.getByRole("alertdialog", { name: "Print settings" });
        const save = dialog.getByRole("button", { name: "Save and rebuild" });
        await change.click();
        if (await save.isEnabled()) throw new Error("There is nothing to save yet");
        await dialog.getByRole("button", { name: "Fine", exact: true }).click();
        await dialog.getByText("0.12 mm", { exact: false }).waitFor();
        await save.click();
        await historyTab(page)
            .getByText(`v${before + 1}`, { exact: true })
            .waitFor({ timeout: 60_000 });
        await dialog.waitFor({ state: "detached" });
        await callText("set_print_settings", { project: projectId, quality: "fine", walls: 4 });
        await page.getByText(/^0\.12 mm .*, 4 walls$/).waitFor({ timeout: 60_000 });
        await change.click();
        // Folded, and it still names what is set.
        await dialog.getByRole("button", { name: "Advanced 4 walls", expanded: false }).click();
        await dialog.getByRole("button", { name: "Reset to preset" }).click();
        await dialog.getByRole("button", { name: "Advanced", exact: true, expanded: true }).click();
        await dialog.getByRole("button", { name: "Advanced Walls, infill and brim" }).waitFor();
        await save.click();
        await historyTab(page)
            .getByText(`v${before + 3}`, { exact: true })
            .waitFor({ timeout: 60_000 });
        const { profile } = await rest("GET", `/api/projects/${projectId}`);
        if (JSON.stringify(profile.print) !== '{"quality":"fine"}') throw new Error(JSON.stringify(profile.print));
    });

    await step("print settings: set walls, infill and brim in the dialog", async () => {
        const before = await latestSeq();
        const dialog = page.getByRole("alertdialog", { name: "Print settings" });
        const save = dialog.getByRole("button", { name: "Save and rebuild" });
        const choose = async (field: string, option: string) => {
            await dialog.getByRole("combobox", { name: field }).click();
            await page.getByRole("option", { name: option, exact: true }).click();
        };
        await page.getByRole("button", { name: "Change", exact: true }).click();
        await dialog.getByRole("button", { name: /^Advanced/ }).click();
        const walls = dialog.getByRole("spinbutton", { name: "Wall loops" });
        const infill = dialog.getByRole("spinbutton", { name: "Infill density" });
        // The preset's own values follow the quality.
        const pattern = dialog.getByRole("combobox", { name: "Infill pattern" });
        await dialog.getByRole("button", { name: "Strong", exact: true }).click();
        const shown = [await walls.getAttribute("placeholder"), await infill.getAttribute("placeholder"), await pattern.textContent()].join();
        if (!shown.startsWith("Preset (6),Preset (25%),Preset (Grid)")) throw new Error(shown);
        await dialog.getByRole("button", { name: "Fine", exact: true }).click();
        if (!(await pattern.textContent())?.includes("Preset (Gyroid)")) throw new Error(String(await pattern.textContent()));
        await walls.fill("40");
        await dialog.getByText("A whole number from 1 to 20").waitFor();
        if (await save.isEnabled()) throw new Error("40 walls can't be saved");
        await walls.fill("5");
        await dialog.getByText("A whole number from 1 to 20").waitFor({ state: "detached" });
        await choose("Wall generator", "Arachne");
        await choose("Infill pattern", "Cubic");
        // Solid infill has no pattern to pick, and the one picked comes back with less.
        await infill.fill("100");
        if (!(await pattern.isDisabled()) || !(await pattern.textContent())?.includes("Solid")) throw new Error("A pattern for solid infill");
        await infill.fill("30");
        if (!(await pattern.textContent())?.includes("Cubic")) throw new Error("The pattern picked was lost");
        await choose("Brim", "Never");
        await save.click();
        await dialog.waitFor({ state: "detached" });
        await page.getByText(/^0\.12 mm .*, 5 walls, Arachne walls, 30% infill, Cubic infill, No brim$/).waitFor({ timeout: 60_000 });
        const { profile } = await rest("GET", `/api/projects/${projectId}`);
        const want = { quality: "fine", walls: 5, wallType: "arachne", infill: 30, infillPattern: "cubic", brim: false };
        if (Object.entries(want).some(([key, value]) => profile.print[key] !== value)) throw new Error(JSON.stringify(profile.print));
        // Emptying one field leaves the others.
        await page.getByRole("button", { name: "Change", exact: true }).click();
        await dialog.getByRole("button", { name: /^Advanced/ }).click();
        await walls.fill("");
        await choose("Wall generator", "Preset (Classic)");
        await save.click();
        await dialog.waitFor({ state: "detached" });
        await page.getByText(/^0\.12 mm High Quality, 30% infill, Cubic infill, No brim$/).waitFor({ timeout: 60_000 });
        await callText("set_print_settings", { project: projectId, quality: "fine" });
        await historyTab(page)
            .getByText(`v${before + 3}`, { exact: true })
            .waitFor({ timeout: 60_000 });
    });

    await step("print settings: an agent's build leaves the open dialog and what was picked in it", async () => {
        const before = await latestSeq();
        const dialog = page.getByRole("alertdialog", { name: "Print settings" });
        await page.getByRole("button", { name: "Change", exact: true }).click();
        await dialog.getByRole("combobox", { name: "Material" }).click();
        await page.getByRole("option", { name: /^PETG/ }).click();
        await callText("set_print_settings", { project: projectId, quality: "strong", walls: 8 });
        // The new version is on screen, its mesh too. The page behind the dialog is hidden from roles, so this goes by text.
        await page
            .getByText(`v${before + 1} · `, { exact: false })
            .first()
            .waitFor({ state: "attached", timeout: 30_000 });
        if (!(await dialog.isVisible())) throw new Error("The agent's build closed the dialog");
        // The user's own pick stays, and what they didn't touch follows the agent's.
        await dialog.getByRole("button", { name: "Advanced 8 walls" }).waitFor();
        await dialog.getByRole("button", { name: "Strong", exact: true, pressed: true }).waitFor();
        if (!(await dialog.getByRole("combobox", { name: "Material" }).textContent())?.includes("PETG")) throw new Error("The material picked was lost");
        await dialog.getByRole("button", { name: "Save and rebuild" }).click();
        await dialog.waitFor({ state: "detached" });
        const { profile } = await rest("GET", `/api/projects/${projectId}`);
        const got = [profile.material.id, profile.print.quality, profile.print.walls].join();
        if (got !== "petg,strong,8") throw new Error(got);
        // Focus goes on from the first field once the reset button is gone.
        await page.getByText(/^0\.20 mm .*8 walls$/).waitFor({ timeout: 60_000 });
        await page.getByRole("button", { name: "Change", exact: true }).click();
        await dialog.getByRole("button", { name: /^Advanced/ }).click();
        await dialog.getByRole("button", { name: "Reset to preset" }).click();
        const focused = await page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.name);
        if (focused !== "walls") throw new Error(`Focus is on ${focused}`);
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await callText("set_print_settings", { project: projectId, quality: "standard" });
        await rest("PUT", `/api/projects/${projectId}/profile`, { printerId: profile.printer.id, materialId: "pla" });
        await historyTab(page)
            .getByText(`v${before + 4}`, { exact: true })
            .waitFor({ timeout: 60_000 });
    });

    await step("code workspace: separate drafts and builds, compare and manage files", async () => {
        const before = await latestSeq();
        if (await page.getByRole("region", { name: "Code workspace" }).count()) throw new Error("Code opened without request");
        const code = page.getByRole("button", { name: "Code", exact: true });
        await code.click();
        const editor = page.locator('[data-testid="code-editor"] .monaco-editor');
        await editor.waitFor({ timeout: 20_000 });
        await page.getByRole("button", { name: "Maximize workspace" }).click();
        await page.getByRole("button", { name: "Restore workspace" }).click();
        const divider = page.getByRole("separator", { name: "Resize code workspace" });
        const height = Number(await divider.getAttribute("aria-valuenow"));
        await divider.press("ArrowUp");
        if (Number(await divider.getAttribute("aria-valuenow")) <= height) throw new Error("Resize failed");
        const workspace = page.getByRole("region", { name: "Code workspace" });
        const split = (await workspace.boundingBox())!.height / 900;
        await page.setViewportSize({ width: 1440, height: 1080 });
        await page.reload();
        await editor.waitFor({ timeout: 15_000 });
        if (Math.abs((await workspace.boundingBox())!.height - split * 1080) > 1) throw new Error("Split not restored");
        await page.setViewportSize({ width: 1440, height: 900 });
        await code.click();
        await editor.waitFor({ state: "hidden" });
        await page.reload();
        await code.waitFor();
        if (await workspace.count()) throw new Error("Closed workspace reopened");
        await code.click();
        await editor.waitFor();
        await page.getByRole("tab", { name: /Checks/ }).click();
        await page.getByRole("button", { name: "Add", exact: true }).click();
        const intercepted = await page
            .getByLabel("Name (optional)")
            .evaluate((input) =>
                ["s", "p", "Enter", "f"].filter(
                    (key) => !input.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, shiftKey: key === "f", bubbles: true, cancelable: true })),
                ),
            );
        if (intercepted.length) throw new Error("Editor intercepted shortcuts in the check form: " + intercepted.join());
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await page.getByRole("button", { name: /checks\.py ·/ }).click();
        await page.getByRole("tab", { name: "checks.py" }).waitFor({ timeout: 5000 });
        await page.getByRole("tab", { name: "model.py" }).click();
        await editor.click();
        await page.keyboard.press(process.platform === "darwin" ? "Meta+End" : "Control+End");
        await page.keyboard.type("\n# edited by ui smoke\n");
        await page.getByRole("button", { name: "New file" }).click();
        await page.getByLabel("File path").fill("components/sizes.py");
        await page.getByRole("button", { name: "Create file" }).click();
        await page.getByRole("tab", { name: /components\/sizes/ }).waitFor();
        await editor.click();
        await page.keyboard.type("width = 10");
        await historyTab(page).click();
        await page.getByRole("button", { name: /Compare with v/ }).click();
        await page.getByText(/Working files · Latest/).waitFor({ timeout: 5000 });
        await page.getByRole("button", { name: "Close comparison" }).click();
        await page.getByRole("tab", { name: /components\/sizes/ }).waitFor();
        await page.getByText("v1", { exact: true }).click();
        await page.getByText("Viewing v1").waitFor();
        await page.getByRole("button", { name: "Back to latest" }).click();
        await page.getByRole("button", { name: "Save", exact: true }).click({ timeout: 5000 });
        await page.getByText("Saved", { exact: true }).waitFor({ timeout: 5000 });
        if ((await latestSeq()) !== before) throw new Error("Save ran a build");
        await page.getByRole("button", { name: "Compare with last build" }).click();
        await page.getByTestId("file-comparison").waitFor({ timeout: 5000 });
        await page.getByRole("button", { name: "Compare with last build" }).click();
        await page.getByRole("button", { name: "Build", exact: true }).click();
        await page.getByText(`Saved as v${before + 1}`).waitFor({ timeout: 60_000 });
        const detail = await rest("GET", `/api/projects/${projectId}`);
        if (!detail.files["components/sizes.py"]?.includes("width = 10")) throw new Error("New module was not saved");
        if (!detail.files["model.py"].includes("# edited by ui smoke")) throw new Error("History lost the draft");
        await page.getByRole("button", { name: "Rename or move file" }).click();
        await page.getByLabel("File path").fill("components/limits.py");
        await page.getByRole("button", { name: "Move file", exact: true }).click();
        await page.getByRole("tab", { name: "components/limits.py" }).waitFor({ timeout: 5000 });
        page.once("dialog", (dialog) => void dialog.accept());
        await page.getByRole("button", { name: "Delete file" }).click();
        await page.getByRole("tab", { name: "components/limits.py" }).waitFor({ state: "detached", timeout: 5000 });
        await page.getByRole("button", { name: "Close the code" }).click();
    });

    await step("a link opens with its selection", async () => {
        const seq = await latestSeq();
        const link = await rest("POST", `/api/projects/${projectId}/links`, {
            version: seq,
            entities: [{ part: "Bracket", kind: "face", id: 0 }],
            camera: null,
        });
        await page.goto(`${base}/l/${link.id}`);
        await page.locator('[data-testid="selection-panel"]').waitFor({ timeout: 15_000 });
        await page.getByText(link.label).first().waitFor();
    });

    await step("STL and 3MF target the displayed plate and version", async () => {
        const detail = await rest("GET", `/api/projects/${projectId}`);
        const content = `from build123d import *
import infill
def model():
    return infill.Assembly("pair",[infill.Part("A", Box(150,150,10)),infill.Part("B", Pos(200,0,0)*Box(140,140,20))])
`;
        const draft = await rest("PATCH", `/api/projects/${projectId}/files`, {
            revision: detail.revision,
            files: [{ path: "model.py", base: detail.files["model.py"], content }],
        });
        const built = await rest("POST", `/api/projects/${projectId}/build`, { revision: draft.revision });
        await page.goto(`${base}/p/${projectId}`);
        await page.getByRole("button", { name: "Print", exact: true }).click();
        await page.getByLabel("Plate", { exact: true }).click({ timeout: 6000 });
        await page.getByRole("option", { name: /Plate 2/ }).click();
        for (const format of ["STL", "3MF"]) {
            const href = await page.locator("a[href]").filter({ hasText: format }).getAttribute("href", { timeout: 5000 });
            const params = new URL(href!, base).searchParams;
            if (params.get("version") !== String(built.version) || params.get("plate") !== "2") throw new Error("Wrong export target " + href);
            if (format === "STL") {
                const response = await fetch(new URL(href!, base));
                if (!response.ok) throw new Error(await response.text());
                const data = Buffer.from(await response.arrayBuffer());
                // Binary STL has a header then 50 bytes per triangle. Only plate two is 20 mm tall.
                let top = -Infinity;
                for (let off = 84; off < data.length; off += 50) for (const z of [20, 32, 44]) top = Math.max(top, data.readFloatLE(off + z));
                if (Math.abs(top - 20) > 0.01) throw new Error("Wrong STL height: " + top);
            }
        }
    });
    await step("failed browser build exposes details without opening Code and informs the agent", async () => {
        const detail = await rest("GET", `/api/projects/${projectId}`);
        await callText("list_checks", { project: projectId });
        const draft = await rest("PATCH", `/api/projects/${projectId}/files`, {
            revision: detail.revision,
            files: [{ path: "model.py", base: detail.files["model.py"], content: "invalid syntax!" }],
        });
        const failed = await rest("POST", `/api/projects/${projectId}/build`, { revision: draft.revision });
        if (failed.ok || !failed.error) throw new Error("Expected a failed build");
        await page.getByText("Error details", { exact: true }).click({ timeout: 5000 });
        const details = await page.locator("details[open]").filter({ hasText: failed.error.type }).textContent({ timeout: 5000 });
        if (!details?.includes(failed.error.message)) throw new Error("Missing error details");
        const note = await callText("list_checks", { project: projectId });
        if (!note.includes("build FAILED") || !note.includes(failed.error.type)) throw new Error(note);
    });
    check("no page errors", pageErrors.length === 0, pageErrors);
} finally {
    await browser.close();
    await rest("DELETE", `/api/projects/${projectId}`);
    await client.close();
}

console.log(failures ? `\n${failures} failure(s)` : "\nall ok");
process.exit(failures ? 1 : 0);
