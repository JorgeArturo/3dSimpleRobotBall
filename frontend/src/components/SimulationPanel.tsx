import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Compass,
  EyeOff,
  Pause,
  Play,
  RotateCcw,
  Wind,
} from "lucide-react";
import type { DesignMetadata, SimKeysState, SimState } from "../types/design";

export type VisibilityPreset = "wheels_only" | "drive_only" | "full_robot";

interface SimulationPanelProps {
  design: DesignMetadata | null;
  simState: SimState | null;
  wsConnected: boolean;
  visibilityPreset: VisibilityPreset;
  onChangeVisibilityPreset: (preset: VisibilityPreset) => void;
  onSetVirtualKey: (key: keyof SimKeysState, pressed: boolean) => void;
  onSpeedScaleChange: (scale: number) => void;
  onCoordYawChange: (yawDeg: number) => void;
  onSetOriginHere: () => void;
  onResetOrigin: () => void;
  onImpulse: (dirX: number, dirY: number) => void;
  onResetSim: () => void;
  onTogglePause: () => void;
}

const MOTOR_LABELS = [
  { idx: 0, title: "Motor 1 · OmniHub_1", az: "0°" },
  { idx: 1, title: "Motor 2 · OmniHub_2", az: "120°" },
  { idx: 2, title: "Motor 3 · OmniHub_3", az: "240°" },
];

export function SimulationPanel({
  design,
  simState,
  wsConnected,
  visibilityPreset,
  onChangeVisibilityPreset,
  onSetVirtualKey,
  onSpeedScaleChange,
  onCoordYawChange,
  onSetOriginHere,
  onResetOrigin,
  onImpulse,
  onResetSim,
  onTogglePause,
}: SimulationPanelProps) {
  const keys = simState?.keys ?? {
    up: false,
    down: false,
    left: false,
    right: false,
    yaw_left: false,
    yaw_right: false,
  };

  const tiltDeg = simState?.tilt_deg ?? 0;
  const isBalanced = simState?.is_balanced ?? true;
  const anyDriving = keys.up || keys.down || keys.left || keys.right;

  const statusText = !wsConnected
    ? "Conectando física..."
    : simState?.paused
      ? "Simulación en pausa"
      : anyDriving
        ? "Conduciendo en XY"
        : isBalanced
          ? "Equilibrado vertical"
          : "Estabilizando vertical...";

  const statusClass = !wsConnected
    ? "badge-muted"
    : simState?.paused
      ? "badge-warn"
      : anyDriving
        ? "badge-info"
        : isBalanced
          ? "badge-ok"
          : "badge-warn";

  const bindKeyBtn = (key: keyof SimKeysState) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      onSetVirtualKey(key, true);
    },
    onPointerUp: () => onSetVirtualKey(key, false),
    onPointerLeave: () => {
      if (keys[key]) onSetVirtualKey(key, false);
    },
    onPointerCancel: () => onSetVirtualKey(key, false),
  });

  return (
    <aside className="sidebar sidebar-right">
      <div className="panel-header">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Activity size={13} color="var(--accent)" />
          Control Equilibrio
        </span>
        <span className={`sim-status-badge ${statusClass}`}>{statusText}</span>
      </div>

      <div className="panel-body">
        {/* Visibility Mode: hide extra robot elements */}
        <div className="section-card">
          <div className="section-title">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <EyeOff size={13} color="var(--accent)" />
              Elementos Visibles
            </span>
          </div>
          <div className="segmented-3">
            <button
              className={`seg-btn ${visibilityPreset === "wheels_only" ? "active" : ""}`}
              onClick={() => onChangeVisibilityPreset("wheels_only")}
              title="Mostrar solo esfera y las 3 ruedas omnidireccionales"
            >
              Esfera + Ruedas
            </button>
            <button
              className={`seg-btn ${visibilityPreset === "drive_only" ? "active" : ""}`}
              onClick={() => onChangeVisibilityPreset("drive_only")}
              title="Ocultar plataformas, tornillería y LiDAR; mostrar esfera, 3 ruedas y 3 motores"
            >
              + Motores
            </button>
            <button
              className={`seg-btn ${visibilityPreset === "full_robot" ? "active" : ""}`}
              onClick={() => onChangeVisibilityPreset("full_robot")}
              title="Mostrar toda la estructura completa del robot"
            >
              Completo
            </button>
          </div>
        </div>

        {/* Arrow Keys Control Pad */}
        <div className="section-card">
          <div className="section-title">
            <span>Dirección con Flechas (XY)</span>
            <span className="mono" style={{ color: "var(--text-muted)" }}>
              Teclado o clic
            </span>
          </div>

          <div className="arrow-pad">
            <div />
            <button
              className={`arrow-key ${keys.up ? "pressed" : ""}`}
              {...bindKeyBtn("up")}
              title="Flecha Arriba: avanzar en X+"
            >
              <ArrowUp size={16} />
              <span className="arrow-axis mono">X+</span>
            </button>
            <div />

            <button
              className={`arrow-key ${keys.left ? "pressed" : ""}`}
              {...bindKeyBtn("left")}
              title="Flecha Izquierda: mover en Y+"
            >
              <ArrowLeft size={16} />
              <span className="arrow-axis mono">Y+</span>
            </button>

            <button
              className="arrow-key center-stop"
              onClick={onResetSim}
              title="Reiniciar al origen y vertical"
            >
              <RotateCcw size={14} />
              <span className="arrow-axis">0,0</span>
            </button>

            <button
              className={`arrow-key ${keys.right ? "pressed" : ""}`}
              {...bindKeyBtn("right")}
              title="Flecha Derecha: mover en Y-"
            >
              <ArrowRight size={16} />
              <span className="arrow-axis mono">Y-</span>
            </button>

            <div />
            <button
              className={`arrow-key ${keys.down ? "pressed" : ""}`}
              {...bindKeyBtn("down")}
              title="Flecha Abajo: retroceder en X-"
            >
              <ArrowDown size={16} />
              <span className="arrow-axis mono">X-</span>
            </button>
            <div />
          </div>

          <div className="sim-slider-row">
            <span>Velocidad objetivo</span>
            <span className="mono">{Math.round((simState?.speed_scale ?? 1) * 100)}%</span>
          </div>
          <input
            type="range"
            className="sim-range"
            min={0.35}
            max={1.5}
            step={0.05}
            value={simState?.speed_scale ?? 1}
            onChange={(e) => onSpeedScaleChange(Number(e.target.value))}
          />

          <div className="sim-actions-row">
            <button
              className="chip-btn"
              onClick={() => onImpulse(1, 0)}
              title="Aplicar un empujón externo en X+ para ver la recuperación vertical"
            >
              <Wind size={12} /> Empujar X+
            </button>
            <button
              className="chip-btn"
              onClick={() => onImpulse(0, 1)}
              title="Aplicar un empujón externo en Y+ para ver la recuperación vertical"
            >
              <Wind size={12} /> Empujar Y+
            </button>
            <button
              className="chip-btn"
              onClick={onTogglePause}
              style={{ flex: "0 0 34px" }}
              title={simState?.paused ? "Reanudar física" : "Pausar física"}
            >
              {simState?.paused ? <Play size={12} /> : <Pause size={12} />}
            </button>
          </div>
        </div>

        {/* User XY Coordinate Frame Setup */}
        <div className="section-card">
          <div className="section-title">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Compass size={13} color="var(--success)" />
              Establecer Coordenadas XY
            </span>
            <span className="mono">{(simState?.coord_frame.yaw_deg ?? 0).toFixed(0)}°</span>
          </div>

          <input
            type="range"
            className="sim-range"
            min={-180}
            max={180}
            step={5}
            value={simState?.coord_frame.yaw_deg ?? 0}
            onChange={(e) => onCoordYawChange(Number(e.target.value))}
          />

          <div className="quick-filters" style={{ marginTop: 6 }}>
            {[0, 90, -90, 180].map((deg) => (
              <button
                key={deg}
                className="chip-btn mono"
                onClick={() => onCoordYawChange(deg)}
              >
                {deg}°
              </button>
            ))}
          </div>

          <div className="quick-filters" style={{ marginTop: 6 }}>
            <button className="chip-btn" onClick={onSetOriginHere}>
              Fijar origen (0,0) aquí
            </button>
            <button className="chip-btn" onClick={onResetOrigin} style={{ flex: "0 0 auto" }}>
              Restablecer
            </button>
          </div>

          <div className="prop-list" style={{ marginTop: 9 }}>
            <div className="prop-row">
              <span className="prop-key">Posición XY usuario</span>
              <span className="prop-val mono">
                X: {(simState?.user_pos_mm[0] ?? 0).toFixed(0)} · Y:{" "}
                {(simState?.user_pos_mm[1] ?? 0).toFixed(0)} mm
              </span>
            </div>
            <div className="prop-row">
              <span className="prop-key">Velocidad XY</span>
              <span className="prop-val mono">
                ({(simState?.user_vel_mps[0] ?? 0).toFixed(2)},{" "}
                {(simState?.user_vel_mps[1] ?? 0).toFixed(2)}) m/s
              </span>
            </div>
          </div>
        </div>

        {/* Vertical Balance & CoM Telemetry */}
        <div className="section-card">
          <div className="section-title">
            <span>Equilibrio y Centro de Masa</span>
            <span className="mono">{tiltDeg.toFixed(2)}°</span>
          </div>
          <div className="kpi-grid">
            <div className="kpi-box">
              <div className="kpi-label">Inclinación X (Pitch)</div>
              <div className="kpi-value mono">{(simState?.pitch_deg ?? 0).toFixed(2)}°</div>
            </div>
            <div className="kpi-box">
              <div className="kpi-label">Inclinación Y (Roll)</div>
              <div className="kpi-value mono">{(simState?.roll_deg ?? 0).toFixed(2)}°</div>
            </div>
          </div>
          <div className="prop-list" style={{ marginTop: 8 }}>
            <div className="prop-row">
              <span className="prop-key">Centro de masa (CoM)</span>
              <span className="prop-val mono">
                [{(simState?.com_world_mm[0] ?? 0).toFixed(0)},{" "}
                {(simState?.com_world_mm[1] ?? 0).toFixed(0)},{" "}
                {(simState?.com_world_mm[2] ?? 308.6).toFixed(0)}] mm
              </span>
            </div>
            {design && (
              <div className="prop-row">
                <span className="prop-key">Masa esfera / chasis</span>
                <span className="prop-val mono">
                  {(design.ballbot_summary.ball_mass_g / 1000).toFixed(2)} /{" "}
                  {(design.ballbot_summary.chassis_mass_g / 1000).toFixed(2)} kg
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Synchronized 3 Omni-Wheel Motors Telemetry */}
        <div className="section-card">
          <div className="section-title">
            <span>3 Ruedas Sincronizadas</span>
            <span className="mono">RPM / N·m</span>
          </div>

          {MOTOR_LABELS.map((m) => {
            const rpm = simState?.wheel_rpm[m.idx] ?? 0;
            const torque = simState?.wheel_torques_nm[m.idx] ?? 0;
            const pct = Math.min(100, (Math.abs(rpm) / 220) * 100);
            const positive = rpm >= 0;

            return (
              <div className="motor-meter-card" key={m.idx}>
                <div className="motor-meter-top">
                  <span style={{ fontWeight: 600, fontSize: 12 }}>
                    {m.title}{" "}
                    <span className="mono" style={{ color: "var(--text-muted)", fontWeight: 400 }}>
                      ({m.az})
                    </span>
                  </span>
                  <span className="mono" style={{ fontSize: 11.5 }}>
                    {rpm >= 0 ? "+" : ""}
                    {rpm.toFixed(1)} RPM · {torque >= 0 ? "+" : ""}
                    {torque.toFixed(2)} N·m
                  </span>
                </div>
                <div className="bidir-bar">
                  <div className="bidir-center" />
                  <div
                    className={`bidir-fill ${positive ? "pos" : "neg"}`}
                    style={{
                      width: `${pct / 2}%`,
                      left: positive ? "50%" : `${50 - pct / 2}%`,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
