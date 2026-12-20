import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  Box,
  Compass,
  Crosshair,
  Eye,
  Grid3x3,
  Layers,
  Maximize2,
  Upload,
} from "lucide-react";
import type { BodyInfo, CameraPreset, DesignMetadata } from "../types/design";

interface Viewport3DProps {
  design: DesignMetadata | null;
  loadingDesign: boolean;
  hiddenBodies: Set<string>;
  selectedBody: string | null;
  focusRequest: { bodyName: string; seq: number } | null;
  onSelectBody: (bodyName: string | null) => void;
  onDropFile: (file: File) => void;
  onStatsChange?: (stats: { triangles: number; meshes: number }) => void;
}

interface MeshRecord {
  mesh: THREE.Mesh;
  bodyName: string;
  subsystem: string;
  baseMaterial: THREE.MeshStandardMaterial;
}

/**
 * Resolves a Three.js mesh node from SolidCraft GLB back to its eval.json body name.
 */
function resolveBodyName(
  mesh: THREE.Object3D,
  knownBodies: Set<string>
): string {
  const ownName = mesh.name || "";
  const parentName = mesh.parent?.name || "";

  // Case 1: Component occurrence like "CSK M4x16 10.9:2" -> "Body4 (CSK M4x16 10.9:2)"
  if (parentName && parentName.includes(":")) {
    const combined = `${ownName} (${parentName})`;
    if (knownBodies.has(combined)) {
      return combined;
    }
  }
  if (knownBodies.has(ownName)) {
    return ownName;
  }
  if (parentName && knownBodies.has(parentName)) {
    return parentName;
  }
  return ownName || parentName || "Cuerpo";
}

function cadMmToThree(pt: [number, number, number]): THREE.Vector3 {
  // SolidCraft GLB root rotates -90 deg around X and scales by 0.001 (mm -> m)
  return new THREE.Vector3(pt[0] / 1000, pt[2] / 1000, -pt[1] / 1000);
}

export function Viewport3D({
  design,
  loadingDesign,
  hiddenBodies,
  selectedBody,
  focusRequest,
  onSelectBody,
  onDropFile,
  onStatsChange,
}: Viewport3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [showAxes, setShowAxes] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [xrayStructure, setXrayStructure] = useState(false);
  const [showMarkers, setShowMarkers] = useState(true);
  const [modelLoading, setModelLoading] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [hoveredBody, setHoveredBody] = useState<string | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);

  // Mutable Three.js refs
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const modelRootRef = useRef<THREE.Group | null>(null);
  const markersGroupRef = useRef<THREE.Group | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const axesRef = useRef<THREE.AxesHelper | null>(null);
  const recordsRef = useRef<MeshRecord[]>([]);
  const bodyMapRef = useRef<Map<string, BodyInfo>>(new Map());
  const selectedRef = useRef<string | null>(null);
  const hoveredRef = useRef<string | null>(null);
  const onSelectRef = useRef(onSelectBody);

  // Smooth camera animation state
  const camAnimRef = useRef<{
    active: boolean;
    startTime: number;
    duration: number;
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
  } | null>(null);

  useEffect(() => {
    onSelectRef.current = onSelectBody;
  }, [onSelectBody]);

  useEffect(() => {
    selectedRef.current = selectedBody;
  }, [selectedBody]);

  useEffect(() => {
    const map = new Map<string, BodyInfo>();
    if (design) {
      for (const b of design.bodies) {
        map.set(b.name, b);
      }
    }
    bodyMapRef.current = map;
  }, [design]);

  const animateCameraTo = (pos: THREE.Vector3, target: THREE.Vector3) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    camAnimRef.current = {
      active: true,
      startTime: performance.now(),
      duration: 420,
      fromPos: camera.position.clone(),
      toPos: pos.clone(),
      fromTarget: controls.target.clone(),
      toTarget: target.clone(),
    };
  };

  const applyCameraPreset = (preset: CameraPreset) => {
    const root = modelRootRef.current;
    let center = new THREE.Vector3(0, 0.2, 0);
    let radius = 0.24;

    if (root && root.children.length > 0) {
      const box = new THREE.Box3().setFromObject(root);
      if (!box.isEmpty()) {
        box.getCenter(center);
        const sphere = new THREE.Sphere();
        box.getBoundingSphere(sphere);
        radius = Math.max(sphere.radius, 0.1);
      }
    }

    const dist = radius * 2.55;
    if (preset === "iso" || preset === "fit") {
      animateCameraTo(
        new THREE.Vector3(center.x + dist * 0.72, center.y + dist * 0.52, center.z + dist * 0.72),
        center
      );
    } else if (preset === "front") {
      animateCameraTo(new THREE.Vector3(center.x, center.y, center.z + dist), center);
    } else if (preset === "right") {
      animateCameraTo(new THREE.Vector3(center.x + dist, center.y, center.z), center);
    } else if (preset === "top") {
      animateCameraTo(new THREE.Vector3(center.x, center.y + dist * 1.15, center.z + 0.001), center);
    } else if (preset === "wheels") {
      // Focus directly on the sphere & 3 omni-wheels contact zone
      const ballCenter = design?.ballbot_summary.ball_center_mm
        ? cadMmToThree(design.ballbot_summary.ball_center_mm)
        : new THREE.Vector3(0, 0.075, 0);
      const focusTarget = ballCenter.clone().add(new THREE.Vector3(0, 0.045, 0));
      animateCameraTo(
        focusTarget.clone().add(new THREE.Vector3(0.24, 0.09, 0.22)),
        focusTarget
      );
    }
  };

  // Initialize Three.js scene once
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const width = host.clientWidth || 800;
    const height = host.clientHeight || 600;
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.005, 30);
    camera.position.set(0.42, 0.36, 0.44);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(renderer.domElement);

    // Studio IBL environment for realistic metallic/PBR CAD reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;

    // Lighting rig
    const hemi = new THREE.HemisphereLight(0xe2f0ff, 0x1e293b, 0.55);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(0.9, 1.6, 1.1);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 0.1;
    keyLight.shadow.camera.far = 5;
    const d = 0.45;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0004;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    fillLight.position.set(-1.1, 0.6, -0.8);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xfdba74, 0.35);
    rimLight.position.set(0.2, 0.35, -1.2);
    scene.add(rimLight);

    // Ground shadow catcher
    const shadowFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(3, 3),
      new THREE.ShadowMaterial({ opacity: 0.32 })
    );
    shadowFloor.rotation.x = -Math.PI / 2;
    shadowFloor.position.y = -0.0005;
    shadowFloor.receiveShadow = true;
    scene.add(shadowFloor);

    // Ground CAD grid (in meters: 1.2m x 1.2m, 24 divisions = 50mm per cell)
    const grid = new THREE.GridHelper(1.2, 24, 0x334155, 0x1e293b);
    grid.position.y = 0;
    scene.add(grid);
    gridRef.current = grid;

    // Origin XYZ axes
    const axes = new THREE.AxesHelper(0.14);
    axes.position.set(0, 0.001, 0);
    scene.add(axes);
    axesRef.current = axes;

    // Containers
    const modelRoot = new THREE.Group();
    scene.add(modelRoot);
    modelRootRef.current = modelRoot;

    const markersGroup = new THREE.Group();
    scene.add(markersGroup);
    markersGroupRef.current = markersGroup;

    // Orbit Controls
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.08;
    controls.maxDistance = 4.0;
    controls.target.set(0, 0.2, 0);
    controls.update();
    controlsRef.current = controls;

    // Cancel camera preset animation if user interacts
    const onControlStart = () => {
      if (camAnimRef.current) {
        camAnimRef.current.active = false;
      }
    };
    controls.addEventListener("start", onControlStart);

    // Raycasting for hover & click selection
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const pickMesh = (ev: PointerEvent): MeshRecord | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const visibleMeshes = recordsRef.current
        .filter((r) => r.mesh.visible)
        .map((r) => r.mesh);
      const hits = raycaster.intersectObjects(visibleMeshes, false);
      if (hits.length === 0) return null;
      const hitMesh = hits[0].object as THREE.Mesh;
      return recordsRef.current.find((r) => r.mesh === hitMesh) || null;
    };

    const onPointerDown = (ev: PointerEvent) => {
      downX = ev.clientX;
      downY = ev.clientY;
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      const moveDist = Math.hypot(ev.clientX - downX, ev.clientY - downY);
      if (moveDist > 5) return; // was an orbit drag
      const hit = pickMesh(ev);
      onSelectRef.current(hit ? hit.bodyName : null);
    };

    const onPointerMove = (ev: PointerEvent) => {
      const hit = pickMesh(ev);
      const nextName = hit ? hit.bodyName : null;
      if (nextName !== hoveredRef.current) {
        hoveredRef.current = nextName;
        setHoveredBody(nextName);
        renderer.domElement.style.cursor = nextName ? "pointer" : "grab";
      }
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointermove", onPointerMove);

    // ResizeObserver
    const ro = new ResizeObserver(() => {
      if (!host) return;
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(host);

    // Render loop
    let rafId = 0;
    const renderLoop = () => {
      rafId = requestAnimationFrame(renderLoop);

      const anim = camAnimRef.current;
      if (anim && anim.active) {
        const t = Math.min(1, (performance.now() - anim.startTime) / anim.duration);
        const eased = 1 - Math.pow(1 - t, 3);
        camera.position.lerpVectors(anim.fromPos, anim.toPos, eased);
        controls.target.lerpVectors(anim.fromTarget, anim.toTarget, eased);
        if (t >= 1) {
          anim.active = false;
        }
      }

      controls.update();
      renderer.render(scene, camera);
    };
    renderLoop();

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.removeEventListener("start", onControlStart);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      controls.dispose();
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Load GLB model when design changes
  useEffect(() => {
    const modelRoot = modelRootRef.current;
    const markersGroup = markersGroupRef.current;
    if (!modelRoot || !markersGroup) return;

    // Clear previous meshes
    while (modelRoot.children.length > 0) {
      const child = modelRoot.children[0];
      modelRoot.remove(child);
    }
    for (const rec of recordsRef.current) {
      rec.mesh.geometry?.dispose();
      (rec.mesh.material as THREE.Material)?.dispose();
      rec.baseMaterial.dispose();
    }
    recordsRef.current = [];

    while (markersGroup.children.length > 0) {
      markersGroup.remove(markersGroup.children[0]);
    }

    if (!design) {
      onStatsChange?.({ triangles: 0, meshes: 0 });
      return;
    }

    let cancelled = false;
    setModelLoading(true);
    setModelError(null);

    const loader = new GLTFLoader();
    const knownBodies = new Set(design.bodies.map((b) => b.name));
    const subsystemByBody = new Map(design.bodies.map((b) => [b.name, b.subsystem]));

    loader.load(
      design.model_url,
      (gltf) => {
        if (cancelled) return;
        const root = gltf.scene;
        const records: MeshRecord[] = [];
        let triCount = 0;

        root.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            mesh.castShadow = true;
            mesh.receiveShadow = true;

            const geom = mesh.geometry;
            if (geom.index) {
              triCount += Math.floor(geom.index.count / 3);
            } else if (geom.attributes.position) {
              triCount += Math.floor(geom.attributes.position.count / 3);
            }

            // Clone material per mesh so selection/X-ray/wireframe never leak across instances
            const origMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
            const cloned =
              origMat instanceof THREE.MeshStandardMaterial
                ? origMat.clone()
                : new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.4, roughness: 0.45 });
            cloned.side = THREE.DoubleSide;
            mesh.material = cloned;

            const bodyName = resolveBodyName(mesh, knownBodies);
            const subsystem = subsystemByBody.get(bodyName) || "other";

            records.push({
              mesh,
              bodyName,
              subsystem,
              baseMaterial: cloned.clone(),
            });
          }
        });

        modelRoot.add(root);
        recordsRef.current = records;
        onStatsChange?.({ triangles: triCount, meshes: records.length });

        // Build Center-of-Mass & Wheel Contact markers
        const summary = design.ballbot_summary;
        if (summary.overall_center_of_mass_mm) {
          const comPos = cadMmToThree(summary.overall_center_of_mass_mm);
          const comSphere = new THREE.Mesh(
            new THREE.SphereGeometry(0.0085, 20, 20),
            new THREE.MeshBasicMaterial({ color: 0x38bdf8, depthTest: false })
          );
          comSphere.position.copy(comPos);
          comSphere.renderOrder = 999;
          markersGroup.add(comSphere);

          const comRing = new THREE.Mesh(
            new THREE.RingGeometry(0.012, 0.016, 28),
            new THREE.MeshBasicMaterial({
              color: 0x38bdf8,
              side: THREE.DoubleSide,
              depthTest: false,
            })
          );
          comRing.position.copy(comPos);
          comRing.rotation.x = Math.PI / 2;
          comRing.renderOrder = 999;
          markersGroup.add(comRing);
        }

        // Add contact indicators between sphere and each omni wheel
        if (summary.ball_center_mm && summary.ball_diameter_mm && summary.wheels.length > 0) {
          const ballCenter = cadMmToThree(summary.ball_center_mm);
          const ballRadiusM = summary.ball_diameter_mm / 2000;
          for (const w of summary.wheels) {
            const wPos = cadMmToThree(w.wheel_center_mm);
            const dir = wPos.clone().sub(ballCenter).normalize();
            const contactPt = ballCenter.clone().add(dir.clone().multiplyScalar(ballRadiusM));

            const dot = new THREE.Mesh(
              new THREE.SphereGeometry(0.005, 16, 16),
              new THREE.MeshBasicMaterial({ color: 0xfb923c, depthTest: false })
            );
            dot.position.copy(contactPt);
            dot.renderOrder = 998;
            markersGroup.add(dot);

            // Dashed line from ball center to wheel center
            const lineGeom = new THREE.BufferGeometry().setFromPoints([ballCenter, wPos]);
            const lineMat = new THREE.LineBasicMaterial({
              color: 0xfb923c,
              transparent: true,
              opacity: 0.75,
              depthTest: false,
            });
            const line = new THREE.Line(lineGeom, lineMat);
            line.renderOrder = 997;
            markersGroup.add(line);
          }
        }

        setModelLoading(false);
        applyCameraPreset("iso");
      },
      undefined,
      (err) => {
        if (cancelled) return;
        console.error("Error cargando GLB:", err);
        setModelError("No se pudo cargar la geometría 3D del diseño.");
        setModelLoading(false);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [design?.design_id]);

  // Sync grid, axes, and markers visibility
  useEffect(() => {
    if (gridRef.current) gridRef.current.visible = showGrid;
  }, [showGrid]);

  useEffect(() => {
    if (axesRef.current) axesRef.current.visible = showAxes;
  }, [showAxes]);

  useEffect(() => {
    if (markersGroupRef.current) markersGroupRef.current.visible = showMarkers;
  }, [showMarkers]);

  // Sync per-body visibility, wireframe, X-ray structure, selection & hover highlight
  useEffect(() => {
    for (const rec of recordsRef.current) {
      rec.mesh.visible = !hiddenBodies.has(rec.bodyName);

      const mat = rec.mesh.material as THREE.MeshStandardMaterial;
      const base = rec.baseMaterial;
      const isSelected = selectedBody === rec.bodyName;
      const isHovered = hoveredBody === rec.bodyName;
      const isXrayTarget =
        xrayStructure && (rec.subsystem === "structure" || rec.subsystem === "fasteners" || rec.subsystem === "sensors");

      mat.wireframe = wireframe;
      if (isXrayTarget && !isSelected) {
        mat.transparent = true;
        mat.opacity = 0.16;
        mat.depthWrite = false;
      } else {
        mat.transparent = base.transparent;
        mat.opacity = base.opacity;
        mat.depthWrite = true;
      }

      if (isSelected) {
        mat.emissive.setHex(0x0ea5e9);
        mat.emissiveIntensity = 0.45;
      } else if (isHovered) {
        mat.emissive.setHex(0x38bdf8);
        mat.emissiveIntensity = 0.2;
      } else {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
      mat.needsUpdate = true;
    }
  }, [hiddenBodies, wireframe, xrayStructure, selectedBody, hoveredBody, modelLoading]);

  // Handle focus on a specific body
  useEffect(() => {
    if (!focusRequest) return;
    const matches = recordsRef.current.filter((r) => r.bodyName === focusRequest.bodyName);
    if (matches.length === 0) return;

    const box = new THREE.Box3();
    for (const r of matches) {
      box.expandByObject(r.mesh);
    }
    if (box.isEmpty()) return;
    const center = new THREE.Vector3();
    const sphere = new THREE.Sphere();
    box.getCenter(center);
    box.getBoundingSphere(sphere);
    const dist = Math.max(sphere.radius * 3.4, 0.12);
    animateCameraTo(
      center.clone().add(new THREE.Vector3(dist * 0.72, dist * 0.55, dist * 0.72)),
      center
    );
  }, [focusRequest]);

  const hoveredInfo = hoveredBody ? bodyMapRef.current.get(hoveredBody) : null;

  return (
    <div
      className="viewport-container"
      onDragOver={(e) => {
        e.preventDefault();
        if (!draggingFile) setDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file && file.name.toLowerCase().endsWith(".scprt")) {
          onDropFile(file);
        }
      }}
    >
      {/* Floating CAD Toolbar */}
      <div className="viewport-toolbar">
        <button className="vp-btn" onClick={() => applyCameraPreset("iso")} title="Vista isométrica">
          <Box size={14} /> Iso
        </button>
        <button className="vp-btn" onClick={() => applyCameraPreset("front")} title="Vista frontal">
          Frontal
        </button>
        <button className="vp-btn" onClick={() => applyCameraPreset("right")} title="Vista lateral">
          Lateral
        </button>
        <button className="vp-btn" onClick={() => applyCameraPreset("top")} title="Vista superior">
          Superior
        </button>
        <button
          className="vp-btn"
          onClick={() => applyCameraPreset("wheels")}
          title="Acercamiento a la esfera y las 3 ruedas omnidireccionales"
        >
          <Compass size={14} /> Ruedas ↔ Esfera
        </button>
        <button className="vp-btn" onClick={() => applyCameraPreset("fit")} title="Enfocar todo">
          <Maximize2 size={13} />
        </button>

        <div className="vp-divider" />

        <button
          className={`vp-btn ${xrayStructure ? "warm-active" : ""}`}
          onClick={() => setXrayStructure((v) => !v)}
          title="Hacer translúcida la estructura para inspeccionar motores y ruedas"
        >
          <Eye size={14} /> Rayos X
        </button>
        <button
          className={`vp-btn ${wireframe ? "active" : ""}`}
          onClick={() => setWireframe((v) => !v)}
          title="Alternar malla alámbrica"
        >
          <Layers size={14} /> Malla
        </button>
        <button
          className={`vp-btn ${showMarkers ? "active" : ""}`}
          onClick={() => setShowMarkers((v) => !v)}
          title="Mostrar centro de masa y puntos de contacto rueda-esfera"
        >
          <Crosshair size={14} /> CoM / Contacto
        </button>
        <button
          className={`vp-btn ${showGrid ? "active" : ""}`}
          onClick={() => setShowGrid((v) => !v)}
          title="Mostrar cuadrícula del suelo"
        >
          <Grid3x3 size={14} />
        </button>
        <button
          className={`vp-btn ${showAxes ? "active" : ""}`}
          onClick={() => setShowAxes((v) => !v)}
          title="Mostrar ejes de coordenadas XYZ"
        >
          XYZ
        </button>
      </div>

      {/* Three.js Canvas Host */}
      <div ref={hostRef} className="viewport-canvas-host" />

      {/* Hovered Part Pill */}
      {hoveredBody && (
        <div className="viewport-hover-tag">
          <strong>{hoveredBody}</strong>
          {hoveredInfo && (
            <span className="mono" style={{ color: "var(--text-secondary)", fontSize: 11 }}>
              {hoveredInfo.subsystem_label} · {hoveredInfo.mass_g.toFixed(1)} g
            </span>
          )}
        </div>
      )}

      {/* Loading State */}
      {(loadingDesign || modelLoading) && (
        <div className="viewport-overlay-center">
          <div className="spinner" />
          <div style={{ fontWeight: 600 }}>
            {loadingDesign
              ? "Procesando archivo .scprt en el backend Python..."
              : "Cargando geometría 3D..."}
          </div>
          <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
            Evaluando sólidos, materiales PBR y puntos de contacto
          </div>
        </div>
      )}

      {/* Model Error */}
      {modelError && !loadingDesign && !modelLoading && (
        <div className="viewport-overlay-center">
          <div className="error-banner">{modelError}</div>
        </div>
      )}

      {/* Drag & Drop Overlay */}
      {draggingFile && (
        <div className="viewport-drop-overlay">
          <Upload size={34} color="var(--accent)" />
          <div style={{ fontSize: 15, fontWeight: 700 }}>
            Suelta tu archivo .scprt aquí para abrirlo
          </div>
        </div>
      )}
    </div>
  );
}
