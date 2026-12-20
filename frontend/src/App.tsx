import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchDesigns,
  fetchHealth,
  openDesignFile,
  uploadDesignFile,
} from "./api/client";
import { AssemblyTree } from "./components/AssemblyTree";
import { FileOpenModal } from "./components/FileOpenModal";
import { InspectorPanel } from "./components/InspectorPanel";
import { StatusBar } from "./components/StatusBar";
import { TopBar } from "./components/TopBar";
import { Viewport3D } from "./components/Viewport3D";
import type {
  DesignFileSummary,
  DesignMetadata,
  HealthResponse,
  MeshQuality,
} from "./types/design";

export default function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [availableFiles, setAvailableFiles] = useState<DesignFileSummary[]>([]);
  const [design, setDesign] = useState<DesignMetadata | null>(null);
  const [quality, setQuality] = useState<MeshQuality>("standard");
  const [loadingDesign, setLoadingDesign] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const [showLeftPanel, setShowLeftPanel] = useState(true);
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [hiddenBodies, setHiddenBodies] = useState<Set<string>>(new Set());
  const [selectedBody, setSelectedBody] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ bodyName: string; seq: number } | null>(
    null
  );
  const [meshStats, setMeshStats] = useState({ triangles: 0, meshes: 0 });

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
        setHiddenBodies(new Set());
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
    [quality]
  );

  const handleUploadFile = useCallback(
    async (file: File) => {
      setLoadingDesign(true);
      setError(null);
      try {
        const meta = await uploadDesignFile(file, quality);
        setDesign(meta);
        setHiddenBodies(new Set());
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
    [quality, refreshFileList]
  );

  // Initial load: check backend health, list workspace .scprt files, and auto-open RobotBall.scprt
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

  const handleChangeQuality = (nextQuality: MeshQuality) => {
    setQuality(nextQuality);
    if (design) {
      void handleOpenDesign(design.filename, design.source, nextQuality);
    }
  };

  const handleToggleBodyVisibility = (name: string) => {
    setHiddenBodies((prev) => {
      const next = new Set(prev);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }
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
        design={design}
        quality={quality}
        loading={loadingDesign}
        showLeftPanel={showLeftPanel}
        showRightPanel={showRightPanel}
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
          design={design}
          loadingDesign={loadingDesign}
          hiddenBodies={hiddenBodies}
          selectedBody={selectedBody}
          focusRequest={focusRequest}
          onSelectBody={setSelectedBody}
          onDropFile={handleUploadFile}
          onStatsChange={setMeshStats}
        />

        {showRightPanel && (
          <InspectorPanel
            design={design}
            selectedBodyInfo={selectedBodyInfo}
            onSelectBody={setSelectedBody}
            onFocusBody={handleFocusBody}
          />
        )}
      </main>

      <StatusBar health={health} design={design} meshStats={meshStats} />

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
