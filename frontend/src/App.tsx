import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchDesigns,
  fetchHealth,
  openDesignFile,
  uploadDesignFile,
} from "./api/client";
import { AssemblyTree } from "./components/AssemblyTree";
import { FileOpenModal } from "./components/FileOpenModal";
import { InspectorPanel } from "./components/InspectorPanel";
import { SimulationPanel } from "./components/SimulationPanel";
import type { VisibilityPreset } from "./components/SimulationPanel";
import { StatusBar } from "./components/StatusBar";
import { TopBar } from "./components/TopBar";
import { Viewport3D } from "./components/Viewport3D";
import type {
  AppMode,
  DesignFileSummary,
  DesignMetadata,
  HealthResponse,
  MeshQuality,
  SimKeysState,
  SimState,
} from "./types/design";

const INITIAL_KEYS: SimKeysState = {
  up: false,
  down: false,
  left: false,
  right: false,
  yaw_left: false,
  yaw_right: false,
};

function computeHiddenBodiesForPreset(
  design: DesignMetadata,
  preset: VisibilityPreset
): Set<string> {
  if (preset === "full_robot") return new Set();
  const keepSubsystems =
    preset === "wheels_only"
      ? new Set(["sphere", "wheels"])
      : new Set(["sphere", "wheels", "motors"]);

  const hidden = new Set<string>();
  for (const b of design.bodies) {
    if (!keepSubsystems.has(b.subsystem)) {
      hidden.add(b.name);
    } else if (preset === "drive_only" && b.name.toLowerCase().includes("mount")) {
      // Hide servo mounts too when user hides structural elements so the 3 motors & wheels stay clean
      hidden.add(b.name);
    }
  }
  return hidden;
}

export default function App() {
  const [mode, setMode] = useState<AppMode>("simulation");
  const [visibilityPreset, setVisibilityPreset] = useState<VisibilityPreset>("full_robot");
  const [followRobot, setFollowRobot] = useState(true);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [availableFiles, setAvailableFiles] = useState<DesignFileSummary[]>([]);
  const [design, setDesign] = useState<DesignMetadata | null>(null);
  const [quality, setQuality] = useState<MeshQuality>("standard");
  const [loadingDesign, setLoadingDesign] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const [showLeftPanel, setShowLeftPanel] = useState(false);
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [hiddenBodies, setHiddenBodies] = useState<Set<string>>(new Set());
  const [selectedBody, setSelectedBody] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ bodyName: string; seq: number } | null>(
    null
  );
  const [meshStats, setMeshStats] = useState({ triangles: 0, meshes: 0 });

  // Live 60Hz simulation state (ref for Three.js + throttled state for HUD)
  const simStateRef = useRef<SimState | null>(null);
  const [simState, setSimState] = useState<SimState | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const keysRef = useRef<SimKeysState>({ ...INITIAL_KEYS });

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const refreshFileList = useCallback(async () => {
    try {
      const files = await fetchDesigns();
      setAvailableFiles(files);
      return files;
    } catch (err) {
      console.error(err);
      return [];
    }
  }, []);

  const applyVisibilityPreset = useCallback(
    (targetDesign: DesignMetadata | null, targetMode: AppMode, preset: VisibilityPreset) => {
      if (!targetDesign) {
        setHiddenBodies(new Set());
        return;
      }
      if (targetMode === "simulation") {
        setHiddenBodies(computeHiddenBodiesForPreset(targetDesign, preset));
      } else {
        setHiddenBodies(new Set());
      }
    },
    []
  );

  const handleOpenDesign = useCallback(
    async (
      filename: string,
      source: "workspace" | "uploaded" = "workspace",
      targetQuality: MeshQuality = quality
    ) => {
      setLoadingDesign(true);
      setError(null);
      try {
        const meta = await openDesignFile(filename, source, targetQuality);
        setDesign(meta);
        applyVisibilityPreset(meta, mode, visibilityPreset);
        setSelectedBody(null);
        setModalOpen(false);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "No se pudo abrir el diseño.";
        setError(msg);
        setModalOpen(true);
      } finally {
        setLoadingDesign(false);
      }
    },
    [quality, mode, visibilityPreset, applyVisibilityPreset]
  );

  const handleUploadFile = useCallback(
    async (file: File) => {
      setLoadingDesign(true);
      setError(null);
      try {
        const meta = await uploadDesignFile(file, quality);
        setDesign(meta);
        applyVisibilityPreset(meta, mode, visibilityPreset);
        setSelectedBody(null);
        setModalOpen(false);
        await refreshFileList();
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Error al subir el archivo .scprt.";
        setError(msg);
        setModalOpen(true);
      } finally {
        setLoadingDesign(false);
      }
    },
    [quality, mode, visibilityPreset, applyVisibilityPreset, refreshFileList]
  );

  // Initial startup: check health and auto-open RobotBall.scprt
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [h, files] = await Promise.all([fetchHealth(), fetchDesigns()]);
        if (!active) return;
        setHealth(h);
        setAvailableFiles(files);

        const defaultDesign =
          files.find((f) => f.filename.toLowerCase() === "robotball.scprt") || files[0];
        if (defaultDesign) {
          await handleOpenDesign(defaultDesign.filename, defaultDesign.source, "standard");
        } else {
          setModalOpen(true);
        }
      } catch (err) {
        if (!active) return;
        const msg =
          err instanceof Error
            ? err.message
            : "No se pudo conectar con el backend Python en el puerto 8000.";
        setError(msg);
        setModalOpen(true);
      }
    })();

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Connect WebSocket physics engine when in Simulation Mode and design is loaded
  useEffect(() => {
    if (mode !== "simulation" || !design) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsConnected(false);
      return;
    }

    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const qs = new URLSearchParams({ design_id: design.design_id });
    const url = `${proto}://${window.location.host}/ws/sim?${qs.toString()}`;
    const ws = new WebSocket(url);
    wsRef.current = ws;

    let lastHudUpdate = 0;

    ws.onopen = () => {
      setWsConnected(true);
      ws.send(JSON.stringify({ type: "input", keys: keysRef.current }));
    };

    ws.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as SimState;
        simStateRef.current = parsed;
        const now = performance.now();
        if (now - lastHudUpdate >= 50) {
          lastHudUpdate = now;
          setSimState(parsed);
        }
      } catch {
        // ignore malformed packets
      }
    };

    ws.onclose = () => {
      setWsConnected(false);
    };

    ws.onerror = () => {
      setWsConnected(false);
    };

    return () => {
      ws.close();
      wsRef.current = null;
      setWsConnected(false);
    };
  }, [mode, design?.design_id]);

  // Global keyboard arrow controls:
  //   ArrowUp    -> X+
  //   ArrowDown  -> X-
  //   ArrowLeft  -> Y+
  //   ArrowRight -> Y-
  useEffect(() => {
    if (mode !== "simulation") return;

    const mapCodeToKey = (code: string): keyof SimKeysState | null => {
      if (code === "ArrowUp") return "up";
      if (code === "ArrowDown") return "down";
      if (code === "ArrowLeft") return "left";
      if (code === "ArrowRight") return "right";
      if (code === "KeyQ") return "yaw_left";
      if (code === "KeyE") return "yaw_right";
      return null;
    };

    const isEditableTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      const mapped = mapCodeToKey(e.code);
      if (!mapped) return;
      e.preventDefault();
      if (!keysRef.current[mapped]) {
        keysRef.current = { ...keysRef.current, [mapped]: true };
        sendWs({ type: "input", keys: keysRef.current });
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const mapped = mapCodeToKey(e.code);
      if (!mapped) return;
      if (keysRef.current[mapped]) {
        keysRef.current = { ...keysRef.current, [mapped]: false };
        sendWs({ type: "input", keys: keysRef.current });
      }
    };

    const onBlur = () => {
      keysRef.current = { ...INITIAL_KEYS };
      sendWs({ type: "input", keys: keysRef.current });
    };

    window.addEventListener("keydown", onKeyDown, { passive: false });
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [mode, sendWs]);

  const handleChangeMode = (nextMode: AppMode) => {
    setMode(nextMode);
    if (nextMode === "simulation") {
      setShowLeftPanel(false);
      setShowRightPanel(true);
      applyVisibilityPreset(design, "simulation", visibilityPreset);
    } else {
      setShowLeftPanel(true);
      setShowRightPanel(true);
      applyVisibilityPreset(design, "cad", "full_robot");
    }
  };

  const handleChangeVisibilityPreset = (preset: VisibilityPreset) => {
    setVisibilityPreset(preset);
    if (design) {
      setHiddenBodies(computeHiddenBodiesForPreset(design, preset));
    }
  };

  const handleSetVirtualKey = (key: keyof SimKeysState, pressed: boolean) => {
    if (keysRef.current[key] === pressed) return;
    keysRef.current = { ...keysRef.current, [key]: pressed };
    sendWs({ type: "input", keys: keysRef.current });
  };

  const handleChangeQuality = (nextQuality: MeshQuality) => {
    setQuality(nextQuality);
    if (design) {
      void handleOpenDesign(design.filename, design.source, nextQuality);
    }
  };

  const handleToggleBodyVisibility = (name: string) => {
    setHiddenBodies((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const handleSetBodiesVisibility = (names: string[], visible: boolean) => {
    setHiddenBodies((prev) => {
      const next = new Set(prev);
      for (const n of names) {
        if (visible) next.delete(n);
        else next.add(n);
      }
      return next;
    });
  };

  const handleIsolateSubsystems = (subsystemIds: string[]) => {
    if (!design) return;
    const keep = new Set(subsystemIds);
    const nextHidden = new Set<string>();
    for (const b of design.bodies) {
      if (!keep.has(b.subsystem)) {
        nextHidden.add(b.name);
      }
    }
    setHiddenBodies(nextHidden);
  };

  const handleFocusBody = (bodyName: string) => {
    setFocusRequest((prev) => ({ bodyName, seq: (prev?.seq ?? 0) + 1 }));
  };

  const selectedBodyInfo = useMemo(() => {
    if (!design || !selectedBody) return null;
    return design.bodies.find((b) => b.name === selectedBody) ?? null;
  }, [design, selectedBody]);

  return (
    <div className="app-shell">
      <TopBar
        mode={mode}
        design={design}
        quality={quality}
        loading={loadingDesign}
        showLeftPanel={showLeftPanel}
        showRightPanel={showRightPanel}
        onChangeMode={handleChangeMode}
        onOpenModal={() => {
          void refreshFileList();
          setModalOpen(true);
        }}
        onChangeQuality={handleChangeQuality}
        onReload={() => {
          if (design) {
            void handleOpenDesign(design.filename, design.source, quality);
          }
        }}
        onToggleLeftPanel={() => setShowLeftPanel((v) => !v)}
        onToggleRightPanel={() => setShowRightPanel((v) => !v)}
      />

      <main className="workspace-main">
        {showLeftPanel && (
          <AssemblyTree
            design={design}
            hiddenBodies={hiddenBodies}
            selectedBody={selectedBody}
            onSelectBody={setSelectedBody}
            onFocusBody={handleFocusBody}
            onToggleBodyVisibility={handleToggleBodyVisibility}
            onSetBodiesVisibility={handleSetBodiesVisibility}
            onIsolateSubsystems={handleIsolateSubsystems}
            onShowAll={() => setHiddenBodies(new Set())}
          />
        )}

        <Viewport3D
          mode={mode}
          design={design}
          loadingDesign={loadingDesign}
          hiddenBodies={hiddenBodies}
          selectedBody={selectedBody}
          focusRequest={focusRequest}
          simStateRef={simStateRef}
          followRobot={followRobot}
          onToggleFollowRobot={() => setFollowRobot((v) => !v)}
          onSelectBody={setSelectedBody}
          onDropFile={handleUploadFile}
          onStatsChange={setMeshStats}
        />

        {showRightPanel &&
          (mode === "simulation" ? (
            <SimulationPanel
              design={design}
              simState={simState}
              wsConnected={wsConnected}
              visibilityPreset={visibilityPreset}
              onChangeVisibilityPreset={handleChangeVisibilityPreset}
              onSetVirtualKey={handleSetVirtualKey}
              onSpeedScaleChange={(speed_scale) => sendWs({ type: "input", speed_scale })}
              onCoordYawChange={(yaw_deg) => sendWs({ type: "coord_frame", yaw_deg })}
              onSetOriginHere={() => sendWs({ type: "coord_frame", set_origin_here: true })}
              onResetOrigin={() => sendWs({ type: "coord_frame", reset_origin: true, yaw_deg: 0 })}
              onImpulse={(dir_x, dir_y) => sendWs({ type: "impulse", dir_x, dir_y })}
              onResetSim={() => sendWs({ type: "reset" })}
              onTogglePause={() =>
                sendWs({ type: "pause", paused: !(simStateRef.current?.paused ?? false) })
              }
            />
          ) : (
            <InspectorPanel
              design={design}
              selectedBodyInfo={selectedBodyInfo}
              onSelectBody={setSelectedBody}
              onFocusBody={handleFocusBody}
            />
          ))}
      </main>

      <StatusBar
        mode={mode}
        health={health}
        wsConnected={wsConnected}
        design={design}
        meshStats={meshStats}
      />

      <FileOpenModal
        isOpen={modalOpen}
        canClose={Boolean(design)}
        files={availableFiles}
        loading={loadingDesign}
        error={error}
        onClose={() => setModalOpen(false)}
        onSelectDesign={(file) => void handleOpenDesign(file.filename, file.source, quality)}
        onUploadFile={(file) => void handleUploadFile(file)}
      />
    </div>
  );
}
