import type { AppMode, DesignMetadata, HealthResponse } from "../types/design";

interface StatusBarProps {
  mode: AppMode;
  health: HealthResponse | null;
  wsConnected: boolean;
  design: DesignMetadata | null;
  meshStats: { triangles: number; meshes: number };
}

export function StatusBar({
  mode,
  health,
  wsConnected,
  design,
  meshStats,
}: StatusBarProps) {
  const online = health?.status === "ok";
  return (
    <footer className="statusbar">
      <div className="statusbar-group">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span className={`status-dot ${online ? "" : "offline"}`} />
          {online ? "Backend Python activo" : "Backend desconectado"}
        </span>
        {mode === "simulation" && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            · <span className={`status-dot ${wsConnected ? "" : "offline"}`} />
            {wsConnected ? "Física 60 Hz sincronizada" : "Sin conexión física"}
          </span>
        )}
        {design && (
          <span className="mono">
            · {meshStats.meshes} mallas · {meshStats.triangles.toLocaleString("es-MX")} triángulos
          </span>
        )}
      </div>

      <div className="statusbar-group">
        {mode === "simulation" ? (
          <span>
            Flechas: ↑ X+ · ↓ X- · ← Y+ · → Y- · Soltar teclas: equilibrio vertical automático
          </span>
        ) : (
          <span>
            Arrastrar: rotar · Clic derecho: desplazar · Rueda: zoom · Clic: seleccionar pieza
          </span>
        )}
      </div>
    </footer>
  );
}
