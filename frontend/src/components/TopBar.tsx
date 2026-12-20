import {
  Activity,
  Box,
  FileCode2,
  FolderOpen,
  PanelLeft,
  PanelRight,
  RefreshCw,
} from "lucide-react";
import type { AppMode, DesignMetadata, MeshQuality } from "../types/design";

interface TopBarProps {
  mode: AppMode;
  design: DesignMetadata | null;
  quality: MeshQuality;
  loading: boolean;
  showLeftPanel: boolean;
  showRightPanel: boolean;
  onChangeMode: (mode: AppMode) => void;
  onOpenModal: () => void;
  onChangeQuality: (q: MeshQuality) => void;
  onReload: () => void;
  onToggleLeftPanel: () => void;
  onToggleRightPanel: () => void;
}

export function TopBar({
  mode,
  design,
  quality,
  loading,
  showLeftPanel,
  showRightPanel,
  onChangeMode,
  onOpenModal,
  onChangeQuality,
  onReload,
  onToggleLeftPanel,
  onToggleRightPanel,
}: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand">
          <div className="brand-mark">
            <Box size={17} />
          </div>
          <div>
            <div className="brand-title">RobotBall 3D Studio</div>
            <div className="brand-sub">Equilibrio 3 Motores · CAD .scprt</div>
          </div>
        </div>

        {design && (
          <div className="file-pill" title={`${design.filename} (${design.format_version})`}>
            <FileCode2 size={14} color="var(--accent)" />
            <span className="file-pill-name">{design.filename}</span>
            <span className="file-pill-meta mono">
              {design.format_version} · {design.units}
            </span>
          </div>
        )}
      </div>

      <div className="topbar-center">
        <div className="mode-switcher">
          <button
            className={`mode-btn ${mode === "simulation" ? "active" : ""}`}
            onClick={() => onChangeMode("simulation")}
          >
            <Activity size={14} />
            Simulación Equilibrio
          </button>
          <button
            className={`mode-btn ${mode === "cad" ? "active" : ""}`}
            onClick={() => onChangeMode("cad")}
          >
            <Box size={14} />
            Visor CAD
          </button>
        </div>
      </div>

      <div className="topbar-right">
        <button className="btn btn-primary" onClick={onOpenModal} disabled={loading}>
          <FolderOpen size={15} />
          Abrir .scprt
        </button>

        <select
          className="quality-select"
          value={quality}
          disabled={loading}
          onChange={(e) => onChangeQuality(e.target.value as MeshQuality)}
          title="Resolución de malla 3D"
        >
          <option value="coarse">Malla: Rápida</option>
          <option value="standard">Malla: Estándar</option>
          <option value="fine">Malla: Alta</option>
        </select>

        {design && (
          <button
            className="btn btn-icon"
            onClick={onReload}
            disabled={loading}
            title="Recargar diseño actual"
          >
            <RefreshCw size={14} />
          </button>
        )}

        <button
          className={`btn btn-icon ${showLeftPanel ? "active" : ""}`}
          onClick={onToggleLeftPanel}
          title="Mostrar/ocultar árbol de ensamblaje"
        >
          <PanelLeft size={15} />
        </button>
        <button
          className={`btn btn-icon ${showRightPanel ? "active" : ""}`}
          onClick={onToggleRightPanel}
          title="Mostrar/ocultar panel derecho"
        >
          <PanelRight size={15} />
        </button>
      </div>
    </header>
  );
}
