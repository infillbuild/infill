import type {
  BuildError,
  CameraSpec,
  EntityDescriptor,
  EntityRef,
  LinkRecord,
  Material,
  MeshPayload,
  PartSummary,
  Printer,
  PrinterProfile,
  ProjectDetail,
  ProjectSummary,
} from "@partsmith/schemas";

export type ProfileState = { profile: PrinterProfile; printers: Printer[]; materials: Material[] };

export type AppState = {
  focusedProjectId: string | null;
  projects: ProjectSummary[];
  mcpUrl: string;
  slicerApp: string;
};

export type ParamValue = number | string | boolean;

/** Result of a human change that builds (slider release, code save, revert). */
export type BuildReply = { ok: boolean; version: number | null; unchanged?: boolean; error: BuildError | null };

export type PreviewReply = { ok: boolean; mesh: MeshPayload | null; parts: PartSummary[]; error: BuildError | null; durationMs: number };

/** An API error with the HTTP status and body (409 conflicts carry the current file text). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: { error?: string; conflict?: { path: string; current: string }; locked?: boolean },
  ) {
    super(message);
  }
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as ApiError["body"];
    throw new ApiError(body.error ?? `${res.status} ${res.statusText}`, res.status, body);
  }
  return (await res.json()) as T;
}

function send<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  return fetch(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  }).then((r) => json<T>(r));
}

export const api = {
  state: () => fetch("/api/state").then((r) => json<AppState>(r)),
  project: (id: string) => fetch(`/api/projects/${id}`).then((r) => json<ProjectDetail>(r)),
  deleteProject: (id: string) => fetch(`/api/projects/${id}`, { method: "DELETE" }).then((r) => json<{ ok: true; deleted: string }>(r)),
  focus: (id: string) => fetch(`/api/projects/${id}/focus`, { method: "POST" }).then((r) => json<{ ok: true }>(r)),
  openInSlicer: (id: string, version?: number, plate?: number) =>
    fetch(`/api/projects/${id}/open-in-slicer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version, plate }),
    }).then((r) => json<{ ok: true; path: string; version: number; plate: number | null; plates: number }>(r)),
  profile: () => fetch("/api/profile").then((r) => json<ProfileState>(r)),
  setProfile: (printerId: string, materialId: string, projectId?: string) =>
    fetch("/api/profile", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ printerId, materialId, projectId }),
    }).then((r) => json<{ profile: PrinterProfile }>(r)),
  downloadUrl: (id: string, format: "3mf" | "stl" | "step", version?: number, plate?: number) =>
    `/api/projects/${id}/download?format=${format}${version ? `&version=${version}` : ""}${plate ? `&plate=${plate}` : ""}`,

  // Human changes
  preview: (id: string, overrides: Record<string, ParamValue>, signal?: AbortSignal) =>
    send<PreviewReply>("POST", `/api/projects/${id}/preview`, { overrides }, signal),
  setParam: (id: string, name: string, value: ParamValue) => send<BuildReply>("POST", `/api/projects/${id}/params`, { name, value }),
  saveFiles: (id: string, files: { path: string; content: string; base: string | null }[], force = false) =>
    send<BuildReply>("PUT", `/api/projects/${id}/files`, { files, force }),
  takeOver: (id: string) => send<{ ok: true }>("POST", `/api/projects/${id}/takeover`, {}),
  revert: (id: string, version: number) => send<BuildReply>("POST", `/api/projects/${id}/revert`, { version }),

  // Picking and links
  describe: (id: string, version: number, entities: EntityRef[], signal?: AbortSignal) =>
    send<{ entities: EntityDescriptor[] }>("POST", `/api/projects/${id}/describe`, { version, entities }, signal),
  createLink: (id: string, version: number, entities: EntityRef[], camera: CameraSpec | null) =>
    send<{ link: LinkRecord; text: string }>("POST", `/api/projects/${id}/links`, { version, entities, camera }),
  link: (linkId: string) => fetch(`/api/links/${linkId}`).then((r) => json<LinkRecord>(r)),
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
