import type { DesignMetadata, HealthResponse } from "../types/design";

interface StatusBarProps {
  health: HealthResponse | null;
  design: DesignMetadata | null;
  meshStats: { triangles: number; meshes: number };
}

export function StatusBar({ health, design, meshStats }: StatusBarProps) {
  const online = health?.status === "ok";
  return (
    <footer className="statusbar">
      <div className="statusbar-group">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span className={`status-dot ${online ? "" : "offline"}`} />
          {online ? "Backend Python activo" : "Backend desconectado"}
        </span>
        {health?.solidcraft_cli_available && <span>· Motor SolidCraft CLI listo</span>}
        {design && (
          <span className="mono">
            · {meshStats.meshes} mallas · {meshStats.triangles.toLocaleString("es-MX")} triángulos
          </span>
        )}
      </div>

      <div className="statusbar-group">
        <span>Arrastrar: rotar · Clic derecho: desplazar · Rueda: zoom · Clic: seleccionar pieza</span>
      </div>
    </footer>
  );
}
