// Builds the E2B template the server's sandboxes start from (src/e2b.ts): the worker, already running with its imports
// done and saved like that, so a new sandbox has it ready. Run after anything in worker/ changes:
//   npm run sandbox:template
import "../src/env.ts";
import { Template, waitForFile } from "e2b";
import { config } from "../src/config.ts";

// Bambu Studio's system presets, as in worker/Dockerfile: a 3MF export is a Bambu Studio project.
const BAMBU_STUDIO = "v02.08.02.61";
const HOME = "/home/user";
const WORKER = `${HOME}/worker`;
const READY = "/tmp/infill-worker-ready";

const template = Template({ fileContextPath: config.workerDir, fileIgnorePatterns: [".venv", "**/__pycache__"] })
    .fromPythonImage("3.12")
    // OCP (OpenCascade) links against these even without a display.
    .aptInstall(["libgl1", "libx11-6", "libexpat1", "git"])
    .copy(["pyproject.toml", "uv.lock"], `${WORKER}/`)
    .copy("get_slicer.py", `${WORKER}/`)
    .copy("src", `${WORKER}/src`)
    .runCmd(`chown -R user:user ${WORKER}`, { user: "root" })
    .runCmd(
        `python3 -m pip install --no-cache-dir uv==0.7.15 && cd ${WORKER} && UV_PROJECT_ENVIRONMENT=${WORKER}/.venv UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never python3 -m uv sync --frozen --no-dev --python /usr/local/bin/python3`,
    )
    .runCmd(
        `git clone -q --depth 1 --branch ${BAMBU_STUDIO} --filter=blob:none --sparse https://github.com/bambulab/BambuStudio.git ${HOME}/bambu && git -C ${HOME}/bambu sparse-checkout set --no-cone /resources/profiles/BBL.json /resources/profiles/BBL/ && mkdir -p ${HOME}/presets && mv ${HOME}/bambu/resources/profiles/BBL.json ${HOME}/bambu/resources/profiles/BBL ${HOME}/presets/ && rm -rf ${HOME}/bambu && find ${HOME}/presets -name '*.png' -delete`,
    )
    .runCmd(`python3 ${WORKER}/get_slicer.py ${HOME}/slicer`)
    .setEnvs({
        PYTHONPATH: `${WORKER}/src`,
        PYTHONUNBUFFERED: "1",
        PYTHONDONTWRITEBYTECODE: "1",
        INFILL_SCRATCH: "/tmp/scratch",
        TMPDIR: "/tmp/scratch",
        XDG_CACHE_HOME: "/tmp/scratch",
        INFILL_BAMBU_PROFILES: `${HOME}/presets/BBL`,
        INFILL_SLICER: `${HOME}/slicer`,
        INFILL_READY_FILE: READY,
    })
    .setStartCmd(`mkdir -p /tmp/scratch && exec ${WORKER}/.venv/bin/python -m infill_worker`, waitForFile(READY));

const started = Date.now();
const info = await Template.build(template, config.e2bTemplate, {
    cpuCount: 2,
    memoryMB: config.workerMemoryMb,
    onBuildLogs: (entry) => {
        const line = String(entry);
        if (/\[error\]|\[start\]/.test(line)) console.log(line);
    },
});
console.log(`Built template ${info.name} in ${Math.round((Date.now() - started) / 1000)} s.`);
