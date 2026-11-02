# The geometry worker as a container, for INFILL_SANDBOX=docker (apps/server/src/sandbox.ts). The server runs it with no
# network, a read-only file system and a tmpfs at /scratch:
#   docker build --load -t infill-worker:dev worker     (npm run worker:image)
FROM python:3.12-slim
# OCP (OpenCascade) links against these even without a display.
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libx11-6 libexpat1 && rm -rf /var/lib/apt/lists/*
# uv from PyPI, the version the lockfile was written with.
RUN pip install --no-cache-dir uv==0.7.15

WORKDIR /worker
ENV UV_PYTHON_DOWNLOADS=never UV_PROJECT_ENVIRONMENT=/worker/.venv UV_LINK_MODE=copy
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --python /usr/local/bin/python3.12 && pip uninstall -y uv && rm -rf /root/.cache
COPY src ./src

ENV PATH=/worker/.venv/bin:$PATH PYTHONPATH=/worker/src PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HOME=/scratch
USER 65534:65534
ENTRYPOINT ["python", "-m", "infill_worker"]
