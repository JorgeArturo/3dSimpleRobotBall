import { useState } from "react";
import { Box, Cpu, Focus, Info, SlidersHorizontal } from "lucide-react";
import type { BodyInfo, DesignMetadata } from "../types/design";

interface InspectorPanelProps {
  design: DesignMetadata | null;
  selectedBodyInfo: BodyInfo | null;
  onSelectBody: (name: string) => void;
  onFocusBody: (name: string) => void;
}

type TabId = "summary" | "params" | "body";

export function InspectorPanel({
  design,
  selectedBodyInfo,
  onSelectBody,
  onFocusBody,
}: InspectorPanelProps) {
  const [activeTab, setActiveTab] = useState<TabId>("summary");
  const [showInternalParams, setShowInternalParams] = useState(false);

  const effectiveTab: TabId =
    activeTab === "body" && !selectedBodyInfo ? "summary" : activeTab;

  const userParams = design
    ? design.parameters.filter((p) => (showInternalParams ? true : !p.model))
    : [];

  return (
    <aside className="sidebar sidebar-right">
      <div className="panel-header">
        <span>Inspector CAD</span>
        {design && <span className="mono">{design.units}</span>}
      </div>

      <div className="tabs-row">
        <button
          className={`tab-btn ${effectiveTab === "summary" ? "active" : ""}`}
          onClick={() => setActiveTab("summary")}
        >
          <Info size={13} /> Resumen
        </button>
        <button
          className={`tab-btn ${effectiveTab === "params" ? "active" : ""}`}
          onClick={() => setActiveTab("params")}
        >
          <SlidersHorizontal size={13} /> Parámetros
        </button>
        <button
          className={`tab-btn ${effectiveTab === "body" ? "active" : ""}`}
          onClick={() => setActiveTab("body")}
          disabled={!selectedBodyInfo}
        >
          <Box size={13} /> Pieza
        </button>
      </div>

      <div className="panel-body">
        {!design ? (
          <div className="empty-state">
            <div>Sin diseño cargado.</div>
          </div>
        ) : effectiveTab === "summary" ? (
          <>
            <div className="section-card">
              <div className="section-title">
                <span>Propiedades Globales</span>
                <span className="mono">{design.design_name}</span>
              </div>
              <div className="kpi-grid">
                <div className="kpi-box">
                  <div className="kpi-label">Masa Total</div>
                  <div className="kpi-value mono">
                    {(design.totals.mass_g / 1000).toFixed(2)} kg
                  </div>
                </div>
                <div className="kpi-box">
                  <div className="kpi-label">Cuerpos Sólidos</div>
                  <div className="kpi-value mono">{design.totals.body_count}</div>
                </div>
                <div className="kpi-box">
                  <div className="kpi-label">Masa Esfera</div>
                  <div className="kpi-value mono">
                    {design.ballbot_summary.ball_mass_g.toFixed(0)} g
                  </div>
                </div>
                <div className="kpi-box">
                  <div className="kpi-label">Masa Chasis</div>
                  <div className="kpi-value mono">
                    {design.ballbot_summary.chassis_mass_g.toFixed(0)} g
                  </div>
                </div>
              </div>

              <div className="prop-list" style={{ marginTop: 10 }}>
                {design.ballbot_summary.overall_bbox_mm && (
                  <div className="prop-row">
                    <span className="prop-key">Dimensiones (X × Y × Z)</span>
                    <span className="prop-val mono">
                      {(
                        design.ballbot_summary.overall_bbox_mm.max[0] -
                        design.ballbot_summary.overall_bbox_mm.min[0]
                      ).toFixed(0)}{" "}
                      ×{" "}
                      {(
                        design.ballbot_summary.overall_bbox_mm.max[1] -
                        design.ballbot_summary.overall_bbox_mm.min[1]
                      ).toFixed(0)}{" "}
                      ×{" "}
                      {(
                        design.ballbot_summary.overall_bbox_mm.max[2] -
                        design.ballbot_summary.overall_bbox_mm.min[2]
                      ).toFixed(0)}{" "}
                      mm
                    </span>
                  </div>
                )}
                <div className="prop-row">
                  <span className="prop-key">Centro de masa global</span>
                  <span className="prop-val mono">
                    [{design.ballbot_summary.overall_center_of_mass_mm.join(", ")}] mm
                  </span>
                </div>
                <div className="prop-row">
                  <span className="prop-key">Diámetro esfera / omni</span>
                  <span className="prop-val mono">
                    {design.ballbot_summary.ball_diameter_mm ?? "—"} mm /{" "}
                    {design.ballbot_summary.omni_diameter_mm ?? "—"} mm
                  </span>
                </div>
                <div className="prop-row">
                  <span className="prop-key">Operaciones / Bocetos</span>
                  <span className="prop-val mono">
                    {design.timeline_count} / {design.sketch_count}
                  </span>
                </div>
              </div>
            </div>

            <div className="section-card">
              <div className="section-title">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Cpu size={13} color="var(--accent-warm)" />
                  Tracción: 3 Motores ↔ Esfera
                </span>
                <span className="mono">
                  {design.ballbot_summary.wheel_count} ruedas ·{" "}
                  {design.ballbot_summary.roller_count} rodillos
                </span>
              </div>

              {design.ballbot_summary.wheels.length === 0 ? (
                <div style={{ color: "var(--text-muted)", fontSize: 12 }}>
                  No se detectaron ruedas omnidireccionales nombradas en este diseño.
                </div>
              ) : (
                design.ballbot_summary.wheels.map((w) => (
                  <div className="wheel-card" key={w.wheel_name}>
                    <div className="wheel-card-top">
                      <button
                        style={{
                          background: "transparent",
                          border: "none",
                          fontWeight: 600,
                          color: "var(--text-primary)",
                          padding: 0,
                        }}
                        onClick={() => {
                          onSelectBody(w.wheel_name);
                          onFocusBody(w.wheel_name);
                          setActiveTab("body");
                        }}
                        title="Enfocar esta rueda en el visor 3D"
                      >
                        {w.wheel_name}
                        {w.motor_name ? ` · ${w.motor_name}` : ""}
                      </button>
                      <span className="wheel-badge mono">
                        Δ {w.estimated_gap_mm >= 0 ? "+" : ""}
                        {w.estimated_gap_mm.toFixed(2)} mm
                      </span>
                    </div>
                    <div className="prop-list">
                      <div className="prop-row">
                        <span className="prop-key">Azimut / Elevación</span>
                        <span className="prop-val mono">
                          {w.azimuth_deg.toFixed(1)}° / {w.elevation_deg.toFixed(1)}°
                        </span>
                      </div>
                      <div className="prop-row">
                        <span className="prop-key">Distancia al centro esfera</span>
                        <span className="prop-val mono">
                          {w.distance_to_ball_center_mm.toFixed(2)} mm
                        </span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {selectedBodyInfo && (
              <div className="section-card">
                <div className="section-title">
                  <span>Pieza seleccionada</span>
                  <button
                    className="mini-icon-btn"
                    onClick={() => setActiveTab("body")}
                    title="Ver detalle completo de la pieza"
                  >
                    <Focus size={13} />
                  </button>
                </div>
                <div className="prop-list">
                  <div className="prop-row">
                    <span className="prop-key">Nombre</span>
                    <span className="prop-val" style={{ fontWeight: 600 }}>
                      {selectedBodyInfo.name}
                    </span>
                  </div>
                  <div className="prop-row">
                    <span className="prop-key">Subsistema</span>
                    <span className="prop-val">{selectedBodyInfo.subsystem_label}</span>
                  </div>
                  <div className="prop-row">
                    <span className="prop-key">Masa</span>
                    <span className="prop-val mono">
                      {selectedBodyInfo.mass_g.toFixed(2)} g
                    </span>
                  </div>
                </div>
              </div>
            )}
          </>
        ) : effectiveTab === "params" ? (
          <div className="section-card">
            <div className="section-title">
              <span>Parámetros de Diseño ({userParams.length})</span>
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontSize: 11,
                  fontWeight: 500,
                  textTransform: "none",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={showInternalParams}
                  onChange={(e) => setShowInternalParams(e.target.checked)}
                />
                Cotas internas
              </label>
            </div>
            <table className="param-table">
              <thead>
                <tr>
                  <th>Parámetro</th>
                  <th>Expresión</th>
                  <th style={{ textAlign: "right" }}>Valor</th>
                </tr>
              </thead>
              <tbody>
                {userParams.map((p) => (
                  <tr key={p.name}>
                    <td className="mono" style={{ color: "var(--accent)" }}>
                      {p.name}
                    </td>
                    <td className="mono" style={{ color: "var(--text-secondary)" }}>
                      {p.expression}
                    </td>
                    <td className="mono" style={{ textAlign: "right" }}>
                      {p.value !== null ? `${p.value} ${p.unit ?? ""}` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : selectedBodyInfo ? (
          <>
            <div className="section-card">
              <div className="section-title">
                <span>{selectedBodyInfo.name}</span>
                <button
                  className="chip-btn"
                  style={{ flex: "none", height: 24 }}
                  onClick={() => onFocusBody(selectedBodyInfo.name)}
                >
                  <Focus size={12} /> Enfocar
                </button>
              </div>
              <div className="prop-list">
                <div className="prop-row">
                  <span className="prop-key">Subsistema</span>
                  <span className="prop-val">{selectedBodyInfo.subsystem_label}</span>
                </div>
                <div className="prop-row">
                  <span className="prop-key">Material / Densidad</span>
                  <span className="prop-val mono">
                    {selectedBodyInfo.material} ({selectedBodyInfo.density_g_cm3} g/cm³)
                  </span>
                </div>
                <div className="prop-row">
                  <span className="prop-key">Masa</span>
                  <span className="prop-val mono">{selectedBodyInfo.mass_g.toFixed(3)} g</span>
                </div>
                <div className="prop-row">
                  <span className="prop-key">Volumen</span>
                  <span className="prop-val mono">
                    {selectedBodyInfo.volume_mm3.toLocaleString("es-MX")} mm³
                  </span>
                </div>
                <div className="prop-row">
                  <span className="prop-key">Área superficial</span>
                  <span className="prop-val mono">
                    {selectedBodyInfo.area_mm2.toLocaleString("es-MX")} mm²
                  </span>
                </div>
                <div className="prop-row">
                  <span className="prop-key">Centro de masa</span>
                  <span className="prop-val mono">
                    [{selectedBodyInfo.center_of_mass.map((v) => v.toFixed(1)).join(", ")}] mm
                  </span>
                </div>
                <div className="prop-row">
                  <span className="prop-key">Tamaño BBox</span>
                  <span className="prop-val mono">
                    {(selectedBodyInfo.bbox.max[0] - selectedBodyInfo.bbox.min[0]).toFixed(1)} ×{" "}
                    {(selectedBodyInfo.bbox.max[1] - selectedBodyInfo.bbox.min[1]).toFixed(1)} ×{" "}
                    {(selectedBodyInfo.bbox.max[2] - selectedBodyInfo.bbox.min[2]).toFixed(1)} mm
                  </span>
                </div>
              </div>
            </div>

            <div className="section-card">
              <div className="section-title">
                <span>Topología B-Rep</span>
                <span className="mono">
                  {selectedBodyInfo.closed ? "Sólido cerrado" : "Abierto"}
                </span>
              </div>
              <div className="kpi-grid" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
                <div className="kpi-box">
                  <div className="kpi-label">Caras</div>
                  <div className="kpi-value mono">{selectedBodyInfo.faces}</div>
                </div>
                <div className="kpi-box">
                  <div className="kpi-label">Aristas</div>
                  <div className="kpi-value mono">{selectedBodyInfo.edges}</div>
                </div>
                <div className="kpi-box">
                  <div className="kpi-label">Vértices</div>
                  <div className="kpi-value mono">{selectedBodyInfo.vertices}</div>
                </div>
              </div>
              {Object.keys(selectedBodyInfo.face_types).length > 0 && (
                <div className="prop-list" style={{ marginTop: 10 }}>
                  {Object.entries(selectedBodyInfo.face_types).map(([kind, count]) => (
                    <div className="prop-row" key={kind}>
                      <span className="prop-key">Superficie ({kind})</span>
                      <span className="prop-val mono">{count}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </aside>
  );
}
