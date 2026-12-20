import { useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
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
  Navigation,
  Upload,
  Video,
} from "lucide-react";
import type {
  AppMode,
  BodyInfo,
  CameraPreset,
  DesignMetadata,
  SimState,
} from "../types/design";

interface Viewport3DProps {
  mode: AppMode;
  design: DesignMetadata | null;
  loadingDesign: boolean;
  hiddenBodies: Set<string>;
  selectedBody: string | null;
  focusRequest: { bodyName: string; seq: number } | null;
  simStateRef: MutableRefObject<SimState | null>;
  followRobot: boolean;
  onToggleFollowRobot: () => void;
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

interface ArticulatedRig {
  ballRadiusM: number;
  ballCenterGroup: THREE.Group;
  ballSpinGroup: THREE.Group;
  chassisTiltGroup: THREE.Group;
  plumbVerticalGroup: THREE.Group;
  wheelGroups: {
    group: THREE.Group;
    axisThree: THREE.Vector3;
  }[];
}

interface BodyResolverMaps {
  knownBodies: Set<string>;
  sanitizedToBody: Map<string, string>;
  sanitizedParentToBody: Map<string, string>;
}

function buildBodyResolverMaps(bodies: BodyInfo[]): BodyResolverMaps {
  const knownBodies = new Set<string>();
  const sanitizedToBody = new Map<string, string>();
  const sanitizedParentToBody = new Map<string, string>();

  for (const b of bodies) {
    knownBodies.add(b.name);
    sanitizedToBody.set(THREE.PropertyBinding.sanitizeNodeName(b.name), b.name);

    // Match component occurrence names like "Body4 (CSK M4x16 10.9:2)" -> parent "CSK_M4x16_1092"
    const match = b.name.match(/^(.+?)\s+\((.+)\)$/);
    if (match) {
      const parentOcc = match[2];
      sanitizedParentToBody.set(THREE.PropertyBinding.sanitizeNodeName(parentOcc), b.name);
    }
  }

  return { knownBodies, sanitizedToBody, sanitizedParentToBody };
}

function resolveBodyName(mesh: THREE.Object3D, maps: BodyResolverMaps): string {
  const ownName = mesh.name || "";
  const parentName = mesh.parent?.name || "";

  // 1. Check unique sanitized component occurrence parent (handles CSK M4x16 10.9:2..25, etc.)
  if (parentName) {
    const byParent = maps.sanitizedParentToBody.get(parentName);
    if (byParent) return byParent;

    // Also try unsanitized combined pattern
    if (parentName.includes(":")) {
      const combined = `${ownName} (${parentName})`;
      if (maps.knownBodies.has(combined)) return combined;
    }
  }

  // 2. Direct exact match
  if (maps.knownBodies.has(ownName)) {
    return ownName;
  }

  // 3. Direct sanitized match (handles Roller_1 (2) -> Roller_1_(2), etc.)
  const bySanitized = maps.sanitizedToBody.get(ownName);
  if (bySanitized) {
    return bySanitized;
  }

  // 4. Fallback for deduplicated Three.js names like Body4_1 / Base_1
  const stripped = ownName.replace(/_\d+$/, "");
  if (maps.knownBodies.has(stripped)) {
    return stripped;
  }
  const strippedSanitized = maps.sanitizedToBody.get(stripped);
  if (strippedSanitized) {
    return strippedSanitized;
  }

  if (parentName && maps.knownBodies.has(parentName)) {
    return parentName;
  }
  return ownName || parentName || "Cuerpo";
}

function cadMmToThree(pt: [number, number, number]): THREE.Vector3 {
  return new THREE.Vector3(pt[0] / 1000, pt[2] / 1000, -pt[1] / 1000);
}

function cadVecToThree(v: [number, number, number]): THREE.Vector3 {
  return new THREE.Vector3(v[0], v[2], -v[1]).normalize();
}

function makeAxisLabelSprite(text: string, color: string, bg: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 84;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Rounded badge
  const r = 16;
  ctx.fillStyle = bg;
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(8, 10, canvas.width - 16, canvas.height - 20, r);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.font = "700 34px Inter, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.15, 0.049, 1);
  sprite.renderOrder = 950;
  return sprite;
}

function createXYCoordFrameGroup(): THREE.Group {
  const group = new THREE.Group();
  const len = 0.42;

  // X+ arrow (Red, Forward / ArrowUp)
  const xPosArrow = new THREE.ArrowHelper(
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 0.003, 0),
    len,
    0xf87171,
    0.065,
    0.036
  );
  group.add(xPosArrow);

  // X- stem (Red muted, Backward / ArrowDown)
  const xNegGeom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0.003, 0),
    new THREE.Vector3(-len * 0.72, 0.003, 0),
  ]);
  const xNegLine = new THREE.Line(
    xNegGeom,
    new THREE.LineBasicMaterial({ color: 0xf87171, transparent: true, opacity: 0.42 })
  );
  group.add(xNegLine);

  // Y+ arrow (Green, CAD +Y = Three.js -Z, Left / ArrowLeft)
  const yPosArrow = new THREE.ArrowHelper(
    new THREE.Vector3(0, 0, -1),
    new THREE.Vector3(0, 0.003, 0),
    len,
    0x34d399,
    0.065,
    0.036
  );
  group.add(yPosArrow);

  // Y- stem (Green muted, CAD -Y = Three.js +Z, Right / ArrowRight)
  const yNegGeom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0.003, 0),
    new THREE.Vector3(0, 0.003, len * 0.72),
  ]);
  const yNegLine = new THREE.Line(
    yNegGeom,
    new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.42 })
  );
  group.add(yNegLine);

  // Origin ring
  const originRing = new THREE.Mesh(
    new THREE.RingGeometry(0.022, 0.03, 32),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.8,
    })
  );
  originRing.rotation.x = -Math.PI / 2;
  originRing.position.y = 0.003;
  group.add(originRing);

  // Labels
  const lblXPos = makeAxisLabelSprite("X+ (↑)", "#fca5a5", "rgba(15, 21, 32, 0.90)");
  lblXPos.position.set(len + 0.08, 0.035, 0);
  group.add(lblXPos);

  const lblXNeg = makeAxisLabelSprite("X- (↓)", "#f87171", "rgba(15, 21, 32, 0.78)");
  lblXNeg.position.set(-len * 0.72 - 0.08, 0.035, 0);
  group.add(lblXNeg);

  const lblYPos = makeAxisLabelSprite("Y+ (←)", "#6ee7b7", "rgba(15, 21, 32, 0.90)");
  lblYPos.position.set(0, 0.035, -(len + 0.08));
  group.add(lblYPos);

  const lblYNeg = makeAxisLabelSprite("Y- (→)", "#34d399", "rgba(15, 21, 32, 0.78)");
  lblYNeg.position.set(0, 0.035, len * 0.72 + 0.08);
  group.add(lblYNeg);

  return group;
}

export function Viewport3D({
  mode,
  design,
  loadingDesign,
  hiddenBodies,
  selectedBody,
  focusRequest,
  simStateRef,
  followRobot,
  onToggleFollowRobot,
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
  const coordFrameRef = useRef<THREE.Group | null>(null);
  const trailLineRef = useRef<THREE.Line | null>(null);
  const trailPointsRef = useRef<THREE.Vector3[]>([]);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const rigRef = useRef<ArticulatedRig | null>(null);
  const recordsRef = useRef<MeshRecord[]>([]);
  const bodyMapRef = useRef<Map<string, BodyInfo>>(new Map());
  const selectedRef = useRef<string | null>(null);
  const hoveredRef = useRef<string | null>(null);
  const modeRef = useRef<AppMode>(mode);
  const followRef = useRef<boolean>(followRobot);
  const lastRobotPosRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 0.075, 0));
  const onSelectRef = useRef(onSelectBody);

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
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    followRef.current = followRobot;
  }, [followRobot]);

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

  const getRobotCenterThree = (): THREE.Vector3 => {
    const rig = rigRef.current;
    if (rig && modeRef.current === "simulation") {
      return rig.ballCenterGroup.position.clone().add(new THREE.Vector3(0, 0.075, 0));
    }
    return new THREE.Vector3(0, 0.16, 0);
  };

  const applyCameraPreset = (preset: CameraPreset) => {
    const center = getRobotCenterThree();
    const coordYawRad =
      modeRef.current === "simulation" && simStateRef.current
        ? (simStateRef.current.coord_frame.yaw_deg * Math.PI) / 180
        : 0;

    if (preset === "drive") {
      // Behind robot along user -X looking toward user +X so ArrowUp = forward, ArrowLeft = Y+ (left), ArrowRight = Y- (right)
      const backX = -Math.cos(coordYawRad);
      const backZ = Math.sin(coordYawRad);
      const rightX = Math.sin(coordYawRad);
      const rightZ = Math.cos(coordYawRad);
      const camPos = center
        .clone()
        .add(new THREE.Vector3(backX * 0.56 + rightX * 0.14, 0.28, backZ * 0.56 + rightZ * 0.14));
      animateCameraTo(camPos, center);
      return;
    }

    const dist = 0.62;
    if (preset === "iso" || preset === "fit") {
      animateCameraTo(
        new THREE.Vector3(center.x + dist * 0.72, center.y + dist * 0.5, center.z + dist * 0.72),
        center
      );
    } else if (preset === "front") {
      animateCameraTo(new THREE.Vector3(center.x + dist, center.y, center.z), center);
    } else if (preset === "right") {
      animateCameraTo(new THREE.Vector3(center.x, center.y, center.z + dist), center);
    } else if (preset === "top") {
      animateCameraTo(new THREE.Vector3(center.x - 0.06, center.y + dist * 1.3, center.z), center);
    } else if (preset === "wheels") {
      const ballPos = rigRef.current
        ? rigRef.current.ballCenterGroup.position.clone()
        : new THREE.Vector3(0, 0.075, 0);
      const focusTarget = ballPos.clone().add(new THREE.Vector3(0, 0.04, 0));
      animateCameraTo(
        focusTarget.clone().add(new THREE.Vector3(-0.26, 0.12, 0.24)),
        focusTarget
      );
    }
  };

  // Switch camera automatically when entering simulation mode so X+ is forward!
  useEffect(() => {
    if (!design) return;
    if (mode === "simulation") {
      applyCameraPreset("drive");
    } else {
      applyCameraPreset("iso");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // Initialize Three.js scene once
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const width = host.clientWidth || 800;
    const height = host.clientHeight || 600;
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.005, 40);
    camera.position.set(-0.56, 0.36, 0.14);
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

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;

    const hemi = new THREE.HemisphereLight(0xe2f0ff, 0x1e293b, 0.58);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(1.2, 2.2, 1.4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 0.1;
    keyLight.shadow.camera.far = 10;
    const d = 1.8;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0004;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    fillLight.position.set(-1.3, 0.8, -1.0);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xfdba74, 0.35);
    rimLight.position.set(0.2, 0.5, -1.4);
    scene.add(rimLight);

    // Large shadow floor (8m x 8m)
    const shadowFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 12),
      new THREE.ShadowMaterial({ opacity: 0.32 })
    );
    shadowFloor.rotation.x = -Math.PI / 2;
    shadowFloor.position.y = -0.0005;
    shadowFloor.receiveShadow = true;
    scene.add(shadowFloor);

    // Ground grid: 6m x 6m, 60 divisions = 100mm (10cm) cells
    const grid = new THREE.GridHelper(6.0, 60, 0x334155, 0x1a2333);
    grid.position.y = 0;
    scene.add(grid);
    gridRef.current = grid;

    // Interactive XY coordinate frame on floor
    const coordFrame = createXYCoordFrameGroup();
    scene.add(coordFrame);
    coordFrameRef.current = coordFrame;

    // Trajectory trail line
    const trailGeom = new THREE.BufferGeometry();
    const trailMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.72,
    });
    const trailLine = new THREE.Line(trailGeom, trailMat);
    trailLine.frustumCulled = false;
    scene.add(trailLine);
    trailLineRef.current = trailLine;

    // Containers
    const modelRoot = new THREE.Group();
    scene.add(modelRoot);
    modelRootRef.current = modelRoot;

    const markersGroup = new THREE.Group();
    scene.add(markersGroup);
    markersGroupRef.current = markersGroup;

    // OrbitControls
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.08;
    controls.maxDistance = 6.0;
    controls.target.set(0, 0.15, 0);
    controls.update();
    controlsRef.current = controls;

    const onControlStart = () => {
      if (camAnimRef.current) {
        camAnimRef.current.active = false;
      }
    };
    controls.addEventListener("start", onControlStart);

    // Raycasting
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
      if (Math.hypot(ev.clientX - downX, ev.clientY - downY) > 5) return;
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

    // Reusable temp quaternions to keep 60fps GC-free
    const qRotZ = new THREE.Quaternion();
    const qRotX = new THREE.Quaternion();
    const qYaw = new THREE.Quaternion();
    const qTilt = new THREE.Quaternion();
    const axisZ = new THREE.Vector3(0, 0, 1);
    const axisX = new THREE.Vector3(1, 0, 0);
    const axisY = new THREE.Vector3(0, 1, 0);

    let rafId = 0;
    const renderLoop = () => {
      rafId = requestAnimationFrame(renderLoop);

      const rig = rigRef.current;
      const sim = simStateRef.current;

      if (rig) {
        if (modeRef.current === "simulation" && sim) {
          // 1. Update ball center position on floor (CAD X,Y -> Three X, -Z)
          const rx = sim.world_pos_m[0];
          const rz = -sim.world_pos_m[1];
          rig.ballCenterGroup.position.set(rx, rig.ballRadiusM, rz);

          // 2. Update ball 3D spin quaternion (CAD [w,x,y,z] -> Three [x, z, -y, w])
          const [qw, qx, qy, qz] = sim.ball_quat_cad;
          rig.ballSpinGroup.quaternion.set(qx, qz, -qy, qw);

          // 3. Update chassis tilt + yaw around ball center
          const [leanX, leanY] = sim.lean_rad;
          qRotZ.setFromAxisAngle(axisZ, -leanX);
          qRotX.setFromAxisAngle(axisX, -leanY);
          qYaw.setFromAxisAngle(axisY, sim.yaw_rad);
          qTilt.copy(qRotZ).multiply(qRotX);
          rig.chassisTiltGroup.quaternion.copy(qTilt).multiply(qYaw);

          // 4. Spin all 3 synchronized omni-wheels (hub + 8 rollers each) around exact CAD axes
          for (let i = 0; i < rig.wheelGroups.length; i++) {
            const wg = rig.wheelGroups[i];
            const ang = sim.wheel_angles_rad[i] ?? 0;
            wg.group.quaternion.setFromAxisAngle(wg.axisThree, ang);
          }

          // 5. Update user XY coordinate floor frame
          if (coordFrameRef.current) {
            coordFrameRef.current.position.set(
              sim.coord_frame.origin_m[0],
              0.002,
              -sim.coord_frame.origin_m[1]
            );
            coordFrameRef.current.rotation.y = (sim.coord_frame.yaw_deg * Math.PI) / 180;
          }

          // 6. Update trajectory trail
          if (trailLineRef.current) {
            const pts = trailPointsRef.current;
            if (sim.t < 0.05 && pts.length > 2) {
              pts.length = 0;
            }
            const curPt = new THREE.Vector3(rx, 0.004, rz);
            const lastPt = pts[pts.length - 1];
            if (!lastPt || lastPt.distanceToSquared(curPt) > 0.00015) {
              pts.push(curPt);
              if (pts.length > 320) pts.shift();
              trailLineRef.current.geometry.setFromPoints(pts);
            }
            trailLineRef.current.visible = true;
          }

          // 7. Follow camera smoothly without overriding user orbit
          const prevPos = lastRobotPosRef.current;
          const dx = rx - prevPos.x;
          const dz = rz - prevPos.z;
          if (followRef.current && (Math.abs(dx) > 1e-6 || Math.abs(dz) > 1e-6)) {
            if (!camAnimRef.current?.active) {
              camera.position.x += dx;
              camera.position.z += dz;
              controls.target.x += dx;
              controls.target.z += dz;
            }
          }
          prevPos.set(rx, rig.ballRadiusM, rz);
        } else {
          // CAD inspection mode: reset articulated pose to static origin
          rig.ballCenterGroup.position.set(0, rig.ballRadiusM, 0);
          rig.ballSpinGroup.quaternion.identity();
          rig.chassisTiltGroup.quaternion.identity();
          for (const wg of rig.wheelGroups) {
            wg.group.quaternion.identity();
          }
          if (coordFrameRef.current) {
            coordFrameRef.current.position.set(0, 0.002, 0);
            coordFrameRef.current.rotation.y = 0;
          }
          if (trailLineRef.current) {
            trailLineRef.current.visible = false;
          }
          lastRobotPosRef.current.set(0, rig.ballRadiusM, 0);
        }
      }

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
  }, [simStateRef]);

  // Load GLB model and assemble articulated Ball + 3 Omni-Wheel rig
  useEffect(() => {
    const modelRoot = modelRootRef.current;
    const markersGroup = markersGroupRef.current;
    if (!modelRoot || !markersGroup) return;

    while (modelRoot.children.length > 0) {
      modelRoot.remove(modelRoot.children[0]);
    }
    for (const rec of recordsRef.current) {
      rec.mesh.geometry?.dispose();
      (rec.mesh.material as THREE.Material)?.dispose();
      rec.baseMaterial.dispose();
    }
    recordsRef.current = [];
    rigRef.current = null;
    trailPointsRef.current = [];
    if (trailLineRef.current) {
      trailLineRef.current.geometry.setFromPoints([]);
    }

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
    const resolverMaps = buildBodyResolverMaps(design.bodies);
    const subsystemByBody = new Map(design.bodies.map((b) => [b.name, b.subsystem]));

    // Map each wheel hub + its 8 rollers to wheel index 0, 1, 2
    const summary = design.ballbot_summary;
    const wheelIndexByBody = new Map<string, number>();
    summary.wheels.forEach((w, idx) => {
      wheelIndexByBody.set(w.wheel_name, idx);
      for (const rName of w.roller_names) {
        wheelIndexByBody.set(rName, idx);
      }
    });

    loader.load(
      design.model_url,
      (gltf) => {
        if (cancelled) return;
        const rawScene = gltf.scene;
        rawScene.updateMatrixWorld(true);

        const ballRadiusM = (summary.ball_diameter_mm ?? 150) / 2000;
        const ballCenterThree = summary.ball_center_mm
          ? cadMmToThree(summary.ball_center_mm)
          : new THREE.Vector3(0, ballRadiusM, 0);

        // Build articulated scene hierarchy
        const ballCenterGroup = new THREE.Group();
        ballCenterGroup.position.copy(ballCenterThree);
        modelRoot.add(ballCenterGroup);

        const ballSpinGroup = new THREE.Group();
        ballCenterGroup.add(ballSpinGroup);

        const chassisTiltGroup = new THREE.Group();
        ballCenterGroup.add(chassisTiltGroup);

        // Vertical reference plumb line (stays strictly vertical with ballCenterGroup)
        const plumbVerticalGroup = new THREE.Group();
        ballCenterGroup.add(plumbVerticalGroup);

        // Build 3 articulated wheel spin groups at exact roller-ring centers
        const wheelGroups: { group: THREE.Group; axisThree: THREE.Vector3 }[] = [];
        for (const w of summary.wheels) {
          const wheelCenterThree = cadMmToThree(w.roller_ring_center_mm);
          const wheelOffset = wheelCenterThree.clone().sub(ballCenterThree);
          const wg = new THREE.Group();
          wg.position.copy(wheelOffset);
          chassisTiltGroup.add(wg);
          wheelGroups.push({
            group: wg,
            axisThree: cadVecToThree(w.axis_unit),
          });
        }

        // Update world matrices BEFORE calling .attach() so world transforms are preserved identically!
        modelRoot.updateMatrixWorld(true);

        const records: MeshRecord[] = [];
        const meshesToAttach: { mesh: THREE.Mesh; bodyName: string; subsystem: string }[] = [];
        let triCount = 0;

        rawScene.traverse((obj) => {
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

            const origMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
            const cloned =
              origMat instanceof THREE.MeshStandardMaterial
                ? origMat.clone()
                : new THREE.MeshStandardMaterial({
                    color: 0x94a3b8,
                    metalness: 0.4,
                    roughness: 0.45,
                  });
            cloned.side = THREE.DoubleSide;
            mesh.material = cloned;

            const bodyName = resolveBodyName(mesh, resolverMaps);
            const subsystem = subsystemByBody.get(bodyName) || "other";
            records.push({
              mesh,
              bodyName,
              subsystem,
              baseMaterial: cloned.clone(),
            });
            meshesToAttach.push({ mesh, bodyName, subsystem });
          }
        });

        // Attach every mesh to its exact articulated group!
        for (const item of meshesToAttach) {
          if (item.subsystem === "sphere") {
            ballSpinGroup.attach(item.mesh);
          } else if (wheelIndexByBody.has(item.bodyName)) {
            const wIdx = wheelIndexByBody.get(item.bodyName)!;
            wheelGroups[wIdx].group.attach(item.mesh);
          } else {
            chassisTiltGroup.attach(item.mesh);
          }
        }

        // Add subtle high-contrast meridian rings on the sphere so 3D rolling is crystal-clear!
        const ringMat = new THREE.MeshBasicMaterial({
          color: 0xe0f2fe,
          transparent: true,
          opacity: 0.52,
        });
        const rStripe = ballRadiusM + 0.0007;
        const eqRing = new THREE.Mesh(new THREE.TorusGeometry(rStripe, 0.0012, 10, 64), ringMat);
        eqRing.rotation.x = Math.PI / 2;
        ballSpinGroup.add(eqRing);

        const merRing1 = new THREE.Mesh(new THREE.TorusGeometry(rStripe, 0.0012, 10, 64), ringMat);
        ballSpinGroup.add(merRing1);

        const merRing2 = new THREE.Mesh(new THREE.TorusGeometry(rStripe, 0.0012, 10, 64), ringMat);
        merRing2.rotation.y = Math.PI / 2;
        ballSpinGroup.add(merRing2);

        // Add Balance / CoM & Wheel Contact Indicators inside chassisTiltGroup + plumbVerticalGroup
        const comHeightM = (summary.chassis_com_height_mm || 233.6) / 1000;

        // Vertical reference dashed stem (always straight UP)
        const plumbGeom = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0, comHeightM + 0.04, 0),
        ]);
        const plumbLine = new THREE.Line(
          plumbGeom,
          new THREE.LineBasicMaterial({
            color: 0x34d399,
            transparent: true,
            opacity: 0.45,
          })
        );
        plumbVerticalGroup.add(plumbLine);

        // Chassis tilt pendulum rod + glowing CoM marker (tilts with chassisTiltGroup!)
        const comMarkerGroup = new THREE.Group();
        const rodGeom = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0, comHeightM, 0),
        ]);
        const rodLine = new THREE.Line(
          rodGeom,
          new THREE.LineBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.85,
          })
        );
        comMarkerGroup.add(rodLine);

        const comSphere = new THREE.Mesh(
          new THREE.SphereGeometry(0.009, 20, 20),
          new THREE.MeshBasicMaterial({ color: 0x38bdf8, depthTest: false })
        );
        comSphere.position.set(0, comHeightM, 0);
        comSphere.renderOrder = 999;
        comMarkerGroup.add(comSphere);

        const comRing = new THREE.Mesh(
          new THREE.RingGeometry(0.013, 0.017, 28),
          new THREE.MeshBasicMaterial({
            color: 0x38bdf8,
            side: THREE.DoubleSide,
            depthTest: false,
          })
        );
        comRing.position.set(0, comHeightM, 0);
        comRing.rotation.x = Math.PI / 2;
        comRing.renderOrder = 999;
        comMarkerGroup.add(comRing);

        // Contact point spheres between ball & 3 omni wheels (tilt with chassis!)
        for (const w of summary.wheels) {
          const wPosLocal = cadMmToThree(w.roller_ring_center_mm).sub(ballCenterThree);
          const dir = wPosLocal.clone().normalize();
          const contactPt = dir.clone().multiplyScalar(ballRadiusM);

          const dot = new THREE.Mesh(
            new THREE.SphereGeometry(0.0052, 16, 16),
            new THREE.MeshBasicMaterial({ color: 0xfb923c, depthTest: false })
          );
          dot.position.copy(contactPt);
          dot.renderOrder = 998;
          comMarkerGroup.add(dot);

          const lineGeom = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(0, 0, 0),
            wPosLocal,
          ]);
          const line = new THREE.Line(
            lineGeom,
            new THREE.LineBasicMaterial({
              color: 0xfb923c,
              transparent: true,
              opacity: 0.65,
              depthTest: false,
            })
          );
          line.renderOrder = 997;
          comMarkerGroup.add(line);
        }

        chassisTiltGroup.add(comMarkerGroup);
        markersGroup.userData.comMarkerGroup = comMarkerGroup;
        markersGroup.userData.plumbVerticalGroup = plumbVerticalGroup;

        recordsRef.current = records;
        rigRef.current = {
          ballRadiusM,
          ballCenterGroup,
          ballSpinGroup,
          chassisTiltGroup,
          plumbVerticalGroup,
          wheelGroups,
        };
        onStatsChange?.({ triangles: triCount, meshes: records.length });
        setModelLoading(false);
        applyCameraPreset(modeRef.current === "simulation" ? "drive" : "iso");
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [design?.design_id]);

  // Sync grid, XY axes, and CoM/contact markers visibility
  useEffect(() => {
    if (gridRef.current) gridRef.current.visible = showGrid;
  }, [showGrid]);

  useEffect(() => {
    if (coordFrameRef.current) coordFrameRef.current.visible = showAxes;
  }, [showAxes]);

  useEffect(() => {
    const mg = markersGroupRef.current;
    if (mg?.userData.comMarkerGroup) {
      mg.userData.comMarkerGroup.visible = showMarkers;
    }
    if (mg?.userData.plumbVerticalGroup) {
      mg.userData.plumbVerticalGroup.visible = showMarkers;
    }
  }, [showMarkers, modelLoading]);

  // Sync per-body visibility, wireframe, X-ray, selection & hover highlight
  useEffect(() => {
    for (const rec of recordsRef.current) {
      rec.mesh.visible = !hiddenBodies.has(rec.bodyName);

      const mat = rec.mesh.material as THREE.MeshStandardMaterial;
      const base = rec.baseMaterial;
      const isSelected = selectedBody === rec.bodyName;
      const isHovered = hoveredBody === rec.bodyName;
      const isXrayTarget =
        xrayStructure &&
        (rec.subsystem === "structure" ||
          rec.subsystem === "fasteners" ||
          rec.subsystem === "sensors");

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

  // Focus on specific body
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
      {/* Floating Viewport Toolbar */}
      <div className="viewport-toolbar">
        {mode === "simulation" && (
          <button
            className="vp-btn active"
            onClick={() => applyCameraPreset("drive")}
            title="Vista de conducción alineada con X+ al frente (↑)"
          >
            <Navigation size={13} /> Vista XY
          </button>
        )}
        <button className="vp-btn" onClick={() => applyCameraPreset("iso")} title="Vista isométrica">
          <Box size={14} /> Iso
        </button>
        <button className="vp-btn" onClick={() => applyCameraPreset("top")} title="Vista superior XY">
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

        {mode === "simulation" && (
          <button
            className={`vp-btn ${followRobot ? "active" : ""}`}
            onClick={onToggleFollowRobot}
            title="Seguir al robot automáticamente con la cámara"
          >
            <Video size={14} /> Seguir
          </button>
        )}

        <button
          className={`vp-btn ${xrayStructure ? "warm-active" : ""}`}
          onClick={() => setXrayStructure((v) => !v)}
          title="Hacer translúcida la estructura"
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
          title="Mostrar centro de masa, plomada vertical y contacto rueda-esfera"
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
          title="Mostrar ejes XY de dirección (X+ ↑, X- ↓, Y+ ←, Y- →)"
        >
          XY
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

      {/* Loading Overlay */}
      {(loadingDesign || modelLoading) && (
        <div className="viewport-overlay-center">
          <div className="spinner" />
          <div style={{ fontWeight: 600 }}>
            {loadingDesign
              ? "Procesando archivo .scprt en el backend Python..."
              : "Articulando esfera y 3 ruedas omnidireccionales..."}
          </div>
          <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
            Calculando ejes de motor, puntos de contacto y controlador de equilibrio
          </div>
        </div>
      )}

      {modelError && !loadingDesign && !modelLoading && (
        <div className="viewport-overlay-center">
          <div className="error-banner">{modelError}</div>
        </div>
      )}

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
