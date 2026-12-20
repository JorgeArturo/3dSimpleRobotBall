import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  Focus,
  Layers,
  Search,
} from "lucide-react";
import type { BodyInfo, DesignMetadata } from "../types/design";

interface AssemblyTreeProps {
  design: DesignMetadata | null;
  hiddenBodies: Set<string>;
  selectedBody: string | null;
  onSelectBody: (name: string | null) => void;
  onFocusBody: (name: string) => void;
  onToggleBodyVisibility: (name: string) => void;
  onSetBodiesVisibility: (names: string[], visible: boolean) => void;
  onIsolateSubsystems: (subsystemIds: string[]) => void;
  onShowAll: () => void;
}

export function AssemblyTree({
  design,
  hiddenBodies,
  selectedBody,
  onSelectBody,
  onFocusBody,
  onToggleBodyVisibility,
  onSetBodiesVisibility,
  onIsolateSubsystems,
  onShowAll,
}: AssemblyTreeProps) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    sphere: true,
    wheels: true,
    motors: true,
    structure: true,
    sensors: true,
    fasteners: false,
    other: true,
  });

  const bodyLookup = useMemo(() => {
    const map = new Map<string, BodyInfo>();
    if (design) {
      for (const b of design.bodies) {
        map.set(b.name, b);
      }
    }
    return map;
  }, [design]);

  const normalizedQuery = query.trim().toLowerCase();

  return (
    <aside className="sidebar sidebar-left">
      <div className="panel-header">
        <span>Ensamblaje</span>
        {design && <span className="mono">{design.totals.body_count} piezas</span>}
      </div>

      <div className="tree-controls">
        <div className="search-box">
          <Search size={13} />
          <input
            type="text"
            placeholder="Buscar cuerpo o pieza..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={!design}
          />
        </div>

        <div className="quick-filters">
          <button
            className="chip-btn"
            onClick={onShowAll}
            disabled={!design}
            title="Mostrar todos los cuerpos del diseño"
          >
            <Layers size={12} /> Todo
          </button>
          <button
            className="chip-btn"
            onClick={() => onIsolateSubsystems(["sphere", "wheels", "motors"])}
            disabled={!design}
            title="Aislar únicamente esfera, ruedas omnidireccionales y motores"
          >
            <Crosshair size={12} /> Tracción
          </button>
        </div>
      </div>

      <div className="panel-body">
        {!design ? (
          <div className="empty-state">
            <div>Abre un archivo .scprt para inspeccionar sus subsistemas y piezas.</div>
          </div>
        ) : (
          design.subsystems.map((sub) => {
            const matchingNames = normalizedQuery
              ? sub.body_names.filter(
                  (name) =>
                    name.toLowerCase().includes(normalizedQuery) ||
                    sub.label.toLowerCase().includes(normalizedQuery)
                )
              : sub.body_names;

            if (matchingNames.length === 0) return null;

            const isExpanded = normalizedQuery ? true : Boolean(expanded[sub.id]);
            const visibleCount = sub.body_names.filter((n) => !hiddenBodies.has(n)).length;
            const anyVisible = visibleCount > 0;

            return (
              <div className="subsystem-group" key={sub.id}>
                <div className="subsystem-header">
                  <button
                    className="subsystem-toggle"
                    onClick={() =>
                      setExpanded((prev) => ({ ...prev, [sub.id]: !prev[sub.id] }))
                    }
                  >
                    {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    <span
                      className="subsystem-dot"
                      style={{ backgroundColor: sub.color_hex }}
                    />
                    <span className="subsystem-name">{sub.label}</span>
                    <span className="subsystem-count mono">{matchingNames.length}</span>
                  </button>

                  <button
                    className="mini-icon-btn"
                    title={`Aislar ${sub.label}`}
                    onClick={() => onIsolateSubsystems([sub.id])}
                  >
                    <Focus size={13} />
                  </button>

                  <button
                    className={`mini-icon-btn ${!anyVisible ? "dimmed" : ""}`}
                    title={anyVisible ? `Ocultar ${sub.label}` : `Mostrar ${sub.label}`}
                    onClick={() => onSetBodiesVisibility(sub.body_names, !anyVisible)}
                  >
                    {anyVisible ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                </div>

                {isExpanded && (
                  <div className="body-list">
                    {matchingNames.map((name) => {
                      const info = bodyLookup.get(name);
                      const isHidden = hiddenBodies.has(name);
                      const isSelected = selectedBody === name;
                      const swatch = info?.color_rgb
                        ? `rgb(${info.color_rgb[0]}, ${info.color_rgb[1]}, ${info.color_rgb[2]})`
                        : sub.color_hex;

                      return (
                        <div
                          key={name}
                          className={`body-row ${isSelected ? "selected" : ""} ${
                            isHidden ? "hidden-body" : ""
                          }`}
                          onClick={() => onSelectBody(name)}
                          onDoubleClick={() => onFocusBody(name)}
                          title="Clic para seleccionar · Doble clic para enfocar"
                        >
                          <span
                            className="body-swatch"
                            style={{ backgroundColor: swatch }}
                          />
                          <span className="body-name">{name}</span>
                          {info && (
                            <span className="body-mass mono">
                              {info.mass_g >= 10
                                ? `${info.mass_g.toFixed(0)}g`
                                : `${info.mass_g.toFixed(1)}g`}
                            </span>
                          )}
                          <button
                            className={`mini-icon-btn ${isHidden ? "dimmed" : ""}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleBodyVisibility(name);
                            }}
                            title={isHidden ? "Mostrar pieza" : "Ocultar pieza"}
                          >
                            {isHidden ? <EyeOff size={12} /> : <Eye size={12} />}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
