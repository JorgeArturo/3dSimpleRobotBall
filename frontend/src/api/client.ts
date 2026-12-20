import type {
  DesignFileSummary,
  DesignMetadata,
  HealthResponse,
  MeshQuality,
} from "../types/design";

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Error HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.detail) {
        message = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
      }
    } catch {
      // ignore json parse error
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch("/api/health");
  return parseJsonOrThrow<HealthResponse>(res);
}

export async function fetchDesigns(): Promise<DesignFileSummary[]> {
  const res = await fetch("/api/designs");
  return parseJsonOrThrow<DesignFileSummary[]>(res);
}

export async function openDesignFile(
  filename: string,
  source: "workspace" | "uploaded" = "workspace",
  quality: MeshQuality = "standard"
): Promise<DesignMetadata> {
  const res = await fetch("/api/designs/open", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename, source, quality }),
  });
  return parseJsonOrThrow<DesignMetadata>(res);
}

export async function uploadDesignFile(
  file: File,
  quality: MeshQuality = "standard"
): Promise<DesignMetadata> {
  const qs = new URLSearchParams({
    filename: file.name,
    quality,
  });
  const res = await fetch(`/api/designs/upload?${qs.toString()}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: file,
  });
  return parseJsonOrThrow<DesignMetadata>(res);
}

export function getPreviewThumbnailUrl(filename: string, source: "workspace" | "uploaded"): string {
  const qs = new URLSearchParams({ filename, source });
  return `/api/designs/preview-thumbnail?${qs.toString()}`;
}
