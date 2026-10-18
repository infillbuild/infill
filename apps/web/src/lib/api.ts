import type { Material, MeshPayload, Printer, PrinterProfile, ProjectDetail, ProjectSummary } from "@partsmith/schemas";

export type ProfileState = { profile: PrinterProfile; printers: Printer[]; materials: Material[] };

export type AppState = {
  focusedProjectId: string | null;
  projects: ProjectSummary[];
  mcpUrl: string;
  slicerApp: string;
};

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `${res.status} ${res.statusText}`);
  }
  return (await res.json()) as T;
}

export const api = {
  state: () => fetch("/api/state").then((r) => json<AppState>(r)),
  project: (id: string) => fetch(`/api/projects/${id}`).then((r) => json<ProjectDetail>(r)),
  focus: (id: string) => fetch(`/api/projects/${id}/focus`, { method: "POST" }).then((r) => json<{ ok: true }>(r)),
  openInSlicer: (id: string, version?: number) =>
    fetch(`/api/projects/${id}/open-in-slicer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version }),
    }).then((r) => json<{ ok: true; path: string; version: number }>(r)),
  profile: () => fetch("/api/profile").then((r) => json<ProfileState>(r)),
  setProfile: (printerId: string, materialId: string) =>
    fetch("/api/profile", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ printerId, materialId }),
    }).then((r) => json<{ profile: PrinterProfile }>(r)),
  downloadUrl: (id: string, format: "3mf" | "stl" | "step", version?: number) =>
    `/api/projects/${id}/download?format=${format}${version ? `&version=${version}` : ""}`,
};

const meshCache = new Map<string, Promise<MeshPayload>>();

/** Meshes are immutable per version, so they are cached for the session. */
export function loadMesh(projectId: string, seq: number): Promise<MeshPayload> {
  const key = `${projectId}@${seq}`;
  let p = meshCache.get(key);
  if (!p) {
    p = fetch(`/api/projects/${projectId}/versions/${seq}/mesh`).then((r) => json<MeshPayload>(r));
    p.catch(() => meshCache.delete(key));
    meshCache.set(key, p);
  }
  return p;
}
