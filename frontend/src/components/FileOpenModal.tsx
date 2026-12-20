import { useRef, useState } from "react";
import { AlertCircle, FileBox, FolderOpen, Upload, X } from "lucide-react";
import { getPreviewThumbnailUrl } from "../api/client";
import type { DesignFileSummary } from "../types/design";

interface FileOpenModalProps {
  isOpen: boolean;
  canClose: boolean;
  files: DesignFileSummary[];
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onSelectDesign: (file: DesignFileSummary) => void;
  onUploadFile: (file: File) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function FileOpenModal({
  isOpen,
  canClose,
  files,
  loading,
  error,
  onClose,
  onSelectDesign,
  onUploadFile,
}: FileOpenModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  if (!isOpen) return null;

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (canClose && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <h2>Abrir diseño SolidCraft (.scprt)</h2>
            <p>
              Selecciona el modelo del robot equilibrista en el proyecto o sube un archivo{" "}
              <span className="mono">.scprt</span> desde tu equipo.
            </p>
          </div>
          {canClose && (
            <button className="btn btn-icon" onClick={onClose} title="Cerrar">
              <X size={16} />
            </button>
          )}
        </div>

        <div className="modal-content">
          {error && (
            <div className="error-banner">
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          <div>
            <div className="section-title">
              <span>Archivos detectados en el proyecto ({files.length})</span>
            </div>

            {files.length === 0 ? (
              <div className="empty-state">
                <FileBox size={28} />
                <div>No se encontraron archivos .scprt en el directorio de trabajo.</div>
              </div>
            ) : (
              <div className="design-card-list">
                {files.map((item) => (
                  <div className="design-card" key={`${item.source}:${item.filename}`}>
                    {item.has_thumbnail ? (
                      <img
                        className="design-thumb"
                        src={getPreviewThumbnailUrl(item.filename, item.source)}
                        alt={item.filename}
                      />
                    ) : (
                      <div
                        className="design-thumb"
                        style={{
                          background: "var(--bg-app)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <FileBox size={24} color="var(--text-muted)" />
                      </div>
                    )}

                    <div className="design-card-info">
                      <div className="design-card-name">
                        <span>{item.filename}</span>
                        <span className="tag-pill">
                          {item.source === "workspace" ? "Proyecto" : "Subido"}
                        </span>
                      </div>
                      <div className="design-card-meta mono">
                        {formatBytes(item.size_bytes)}
                        {item.format_version ? ` · ${item.format_version}` : ""}
                        {item.units ? ` · ${item.units}` : ""}
                      </div>
                    </div>

                    <button
                      className="btn btn-primary"
                      disabled={loading}
                      onClick={() => onSelectDesign(item)}
                    >
                      <FolderOpen size={14} />
                      {loading ? "Abriendo..." : "Abrir"}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="section-title">
              <span>Cargar otro archivo .scprt</span>
            </div>

            <div
              className={`dropzone ${dragging ? "dragging" : ""}`}
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) onUploadFile(dropped);
              }}
            >
              <Upload size={24} color="var(--accent)" />
              <div style={{ fontWeight: 600 }}>
                Arrastra un archivo <span className="mono">.scprt</span> aquí o haz clic para explorar
              </div>
              <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                El backend Python validará el contenedor SolidCraft, extraerá parámetros y generará la malla 3D
              </div>
              <input
                ref={inputRef}
                type="file"
                accept=".scprt"
                style={{ display: "none" }}
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  if (chosen) {
                    onUploadFile(chosen);
                    e.target.value = "";
                  }
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
