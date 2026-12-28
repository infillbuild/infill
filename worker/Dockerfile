# The geometry worker as a container, for INFILL_SANDBOX=docker (apps/server/src/sandbox.ts). The server runs it with no
# network, a read-only file system and a tmpfs at /scratch:
#   docker build --load -t infill-worker:dev worker     (npm run worker:image)

# Bambu Studio's system presets (printers, processes, filaments) from a pinned release, so a 3MF export is a Bambu
# Studio project without Bambu Studio installed (bambu.py reads them from INFILL_BAMBU_PROFILES).
FROM python:3.12-slim AS presets
ARG BAMBU_STUDIO=v02.08.02.61
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
RUN git clone -q --depth 1 --branch "$BAMBU_STUDIO" --filter=blob:none --sparse https://github.com/bambulab/BambuStudio.git /bambu \
    && git -C /bambu sparse-checkout set --no-cone /resources/profiles/BBL.json /resources/profiles/BBL/ \
    && mkdir /presets && mv /bambu/resources/profiles/BBL.json /bambu/resources/profiles/BBL /presets/ \
    && find /presets -name '*.png' -delete

# The slicer that print estimates come from (x86-64 only; elsewhere the folder is empty and there are no estimates).
FROM python:3.12-slim AS slicer
COPY get_slicer.py /
RUN python3 /get_slicer.py /slicer

FROM python:3.12-slim
# OCP (OpenCascade) links against these even without a display.
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libx11-6 libexpat1 && rm -rf /var/lib/apt/lists/*

WORKDIR /worker
ENV UV_PYTHON_DOWNLOADS=never UV_PROJECT_ENVIRONMENT=/worker/.venv UV_LINK_MODE=copy
COPY pyproject.toml uv.lock ./
# uv from PyPI (the version the lockfile was written with), only for this step.
RUN pip install --no-cache-dir uv==0.7.15 \
    && uv sync --frozen --no-dev --python /usr/local/bin/python3.12 \
    && pip uninstall -y uv && rm -rf /root/.cache
COPY src ./src
COPY --from=presets /presets /presets
COPY --from=slicer /slicer /slicer

ENV PATH=/worker/.venv/bin:$PATH PYTHONPATH=/worker/src PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HOME=/scratch \
    INFILL_BAMBU_PROFILES=/presets/BBL INFILL_SLICER=/slicer
USER 65534:65534
ENTRYPOINT ["python", "-m", "infill_worker"]
