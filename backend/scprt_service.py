from __future__ import annotations

import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from .models import (
    BallbotGeometrySummary,
    BodyInfo,
    BoundingBox3D,
    DesignFileSummary,
    DesignMetadataResponse,
    DesignTotals,
    ParameterInfo,
    SubsystemSummary,
    WheelContactInfo,
)

WORKSPACE_DIR = Path(__file__).resolve().parent.parent
CACHE_DIR = Path(__file__).resolve().parent / ".cache"
UPLOADS_DIR = CACHE_DIR / "uploads"

QUALITY_CHORD_MM: dict[str, float] = {
    "coarse": 0.75,
    "standard": 0.30,
    "fine": 0.12,
}

SUBSYSTEM_META: dict[str, tuple[str, str]] = {
    "sphere": ("Esfera", "#38bdf8"),
    "wheels": ("Ruedas Omnidireccionales", "#fb923c"),
    "motors": ("Motores y Soportes", "#a78bfa"),
    "structure": ("Estructura y Plataformas", "#94a3b8"),
    "sensors": ("Sensores (LiDAR)", "#34d399"),
    "fasteners": ("Tornillería", "#64748b"),
    "other": ("Otros Componentes", "#cbd5e1"),
}

SUBSYSTEM_ORDER = [
    "sphere",
    "wheels",
    "motors",
    "structure",
    "sensors",
    "fasteners",
    "other",
]


def find_solidcraft_cli() -> Optional[Path]:
    env_path = os.environ.get("SOLIDCRAFT_CLI")
    candidates: list[Path] = []
    if env_path:
        candidates.append(Path(env_path))
    candidates.append(Path("/Applications/SolidCraft.app/Contents/MacOS/solidcraft-cli"))
    which_path = shutil.which("solidcraft-cli")
    if which_path:
        candidates.append(Path(which_path))

    for candidate in candidates:
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return candidate
    return None


def _ensure_dirs() -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _sanitize_filename(filename: str) -> str:
    base = Path(filename).name
    cleaned = re.sub(r"[^A-Za-z0-9._\- ]+", "_", base).strip()
    if not cleaned:
        cleaned = "design.scprt"
    if not cleaned.lower().endswith(".scprt"):
        cleaned += ".scprt"
    return cleaned


def _inspect_scprt_zip(path: Path) -> dict[str, Any]:
    """Read lightweight metadata directly from the .scprt zip container."""
    with zipfile.ZipFile(path, "r") as z:
        names = set(z.namelist())
        if "document.json" not in names:
            raise ValueError(f"El archivo '{path.name}' no contiene document.json válido de SolidCraft.")
        doc = json.loads(z.read("document.json").decode("utf-8"))
        has_thumb = "cache/thumbnail.png" in names
        appearances = doc.get("appearances", {}).get("bodies", {})
        return {
            "design_name": doc.get("name") or path.stem,
            "units": doc.get("units") or "mm",
            "format_version": doc.get("format") or "solidcraft",
            "has_thumbnail": has_thumb,
            "appearances": appearances,
            "params": doc.get("params", []),
        }


def list_available_designs() -> list[DesignFileSummary]:
    _ensure_dirs()
    results: list[DesignFileSummary] = []

    def _scan(directory: Path, source: str) -> None:
        if not directory.exists():
            return
        for entry in sorted(directory.iterdir(), key=lambda p: p.name.lower()):
            if not entry.is_file():
                continue
            if entry.suffix.lower() != ".scprt":
                continue
            stat = entry.stat()
            mod_iso = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat()
            meta: dict[str, Any] = {}
            try:
                meta = _inspect_scprt_zip(entry)
            except Exception:
                meta = {"has_thumbnail": False}
            results.append(
                DesignFileSummary(
                    filename=entry.name,
                    source=source,
                    size_bytes=stat.st_size,
                    modified_at=mod_iso,
                    has_thumbnail=bool(meta.get("has_thumbnail", False)),
                    format_version=meta.get("format_version"),
                    units=meta.get("units"),
                    design_name=meta.get("design_name"),
                )
            )

    _scan(WORKSPACE_DIR, "workspace")
    _scan(UPLOADS_DIR, "uploaded")
    return results


def resolve_design_path(filename: str, source: str = "workspace") -> tuple[Path, str]:
    _ensure_dirs()
    target_dir = WORKSPACE_DIR if source == "workspace" else UPLOADS_DIR
    safe_name = Path(filename).name
    lower_target = safe_name.lower()

    if target_dir.exists():
        for entry in target_dir.iterdir():
            if entry.is_file() and entry.suffix.lower() == ".scprt" and entry.name.lower() == lower_target:
                return entry, source

    raise FileNotFoundError(f"No se encontró el archivo '{safe_name}' en {source}.")


def save_uploaded_design(filename: str, content: bytes) -> Path:
    _ensure_dirs()
    safe_name = _sanitize_filename(filename)
    dest = UPLOADS_DIR / safe_name
    dest.write_bytes(content)

    # Verify it is a valid SolidCraft .scprt archive
    try:
        _inspect_scprt_zip(dest)
    except Exception as exc:
        dest.unlink(missing_ok=True)
        raise ValueError(f"Archivo .scprt inválido: {exc}") from exc
    return dest


def classify_body_subsystem(body_name: str) -> str:
    n = body_name.lower()
    if n == "ball" or (n.startswith("ball") and "cradle" not in n):
        return "sphere"
    if "omni" in n or "roller" in n or "wheel" in n or "rueda" in n:
        return "wheels"
    if "servo" in n or "motor" in n or "stepper" in n:
        return "motors"
    if any(k in n for k in ("cradle", "upperbase", "deck", "pillar", "chassis", "frame", "plate")):
        return "structure"
    if any(k in n for k in ("lidar", "sensor", "imu")) or n in ("base", "top"):
        return "sensors"
    if any(k in n for k in ("csk ", "shcs ", "hex nut", "screw", "bolt", "nut", "body4", "body5", "body6", "body7", "body8")):
        return "fasteners"
    return "other"


def _run_solidcraft_export_and_eval(
    scprt_path: Path,
    design_dir: Path,
    quality: str,
) -> tuple[Path, Path]:
    cli = find_solidcraft_cli()
    if cli is None:
        raise RuntimeError(
            "No se encontró solidcraft-cli. Instala SolidCraft.app o configura la variable SOLIDCRAFT_CLI."
        )

    design_dir.mkdir(parents=True, exist_ok=True)
    glb_path = design_dir / "model.glb"
    eval_path = design_dir / "eval.json"
    chord = QUALITY_CHORD_MM.get(quality, QUALITY_CHORD_MM["standard"])

    if not glb_path.is_file():
        cmd_glb = [
            str(cli),
            "run",
            "--in",
            str(scprt_path),
            "--out",
            str(glb_path),
            "--chord",
            str(chord),
            "--quiet",
        ]
        res = subprocess.run(cmd_glb, capture_output=True, text=True, timeout=120)
        if res.returncode != 0 or not glb_path.is_file():
            err = (res.stderr or res.stdout or "Error desconocido").strip()
            raise RuntimeError(f"Error al convertir .scprt a GLB: {err}")

    if not eval_path.is_file():
        cmd_eval = [
            str(cli),
            "eval",
            "--in",
            str(scprt_path),
            "--json-out",
            str(eval_path),
            "--quiet",
        ]
        res = subprocess.run(cmd_eval, capture_output=True, text=True, timeout=120)
        if res.returncode != 0 or not eval_path.is_file():
            err = (res.stderr or res.stdout or "Error desconocido").strip()
            raise RuntimeError(f"Error al evaluar propiedades CAD del .scprt: {err}")

    return glb_path, eval_path


def _extract_thumbnail(scprt_path: Path, design_dir: Path) -> Optional[Path]:
    thumb_path = design_dir / "thumbnail.png"
    if thumb_path.is_file():
        return thumb_path
    with zipfile.ZipFile(scprt_path, "r") as z:
        if "cache/thumbnail.png" in z.namelist():
            design_dir.mkdir(parents=True, exist_ok=True)
            thumb_path.write_bytes(z.read("cache/thumbnail.png"))
            return thumb_path
    return None


def _clean_zero(val: float, digits: int = 2) -> float:
    r = round(val, digits)
    return 0.0 if r == 0.0 else r


def _build_ballbot_summary(
    bodies: list[BodyInfo],
    params: list[ParameterInfo],
) -> BallbotGeometrySummary:
    param_map = {p.name: p.value for p in params if p.value is not None}

    ball_body = next((b for b in bodies if b.subsystem == "sphere"), None)
    ball_center: Optional[list[float]] = None
    ball_d: Optional[float] = param_map.get("ball_d")

    if ball_body:
        ball_center = [_clean_zero(c, 3) for c in ball_body.center_of_mass]
        if ball_d is None:
            ball_d = _clean_zero(ball_body.bbox.max[2] - ball_body.bbox.min[2], 3)

    omni_d = param_map.get("omni_d")

    # Find omni hubs and servos
    omni_hubs = [b for b in bodies if "omnihub" in b.name.lower()]
    servos = [b for b in bodies if b.name.lower().startswith("servo_") or b.name.lower().startswith("motor_")]
    rollers = [b for b in bodies if "roller" in b.name.lower()]

    sorted_hubs = sorted(omni_hubs, key=lambda b: b.name)
    # Assign each roller to its nearest omni hub
    rollers_by_hub: list[list[BodyInfo]] = [[] for _ in sorted_hubs]
    for r in rollers:
        if not sorted_hubs:
            break
        dists = [math.dist(r.center_of_mass, h.center_of_mass) for h in sorted_hubs]
        best_idx = dists.index(min(dists))
        rollers_by_hub[best_idx].append(r)

    wheels: list[WheelContactInfo] = []
    for idx, hub in enumerate(sorted_hubs):
        my_rollers = rollers_by_hub[idx]
        if my_rollers:
            rcx = sum(r.center_of_mass[0] for r in my_rollers) / len(my_rollers)
            rcy = sum(r.center_of_mass[1] for r in my_rollers) / len(my_rollers)
            rcz = sum(r.center_of_mass[2] for r in my_rollers) / len(my_rollers)
        else:
            rcx, rcy, rcz = hub.center_of_mass

        cx, cy, cz = hub.center_of_mass
        bx, by, bz = ball_center if ball_center else (0.0, 0.0, 0.0)
        dx, dy, dz = rcx - bx, rcy - by, rcz - bz
        horiz = math.hypot(dx, dy)
        dist = math.sqrt(dx * dx + dy * dy + dz * dz)
        az_rad = math.atan2(dy, dx)
        az_deg = math.degrees(az_rad)
        if az_deg < 0:
            az_deg += 360.0
        if abs(az_deg - 360.0) < 0.05:
            az_deg = 0.0
        el_rad = math.atan2(dz, horiz) if horiz > 1e-6 else math.pi / 2.0
        el_deg = math.degrees(el_rad)

        # Exact CAD motor shaft axis a_i (perpendicular to radial ball->wheel vector in vertical meridian plane)
        ax = -math.sin(el_rad) * math.cos(az_rad)
        ay = -math.sin(el_rad) * math.sin(az_rad)
        az = math.cos(el_rad)
        # Active drive tangent t_i = u_i x a_i = (sin(beta), -cos(beta), 0)
        tx = math.sin(az_rad)
        ty = -math.cos(az_rad)
        tz = 0.0

        est_gap = 0.0
        if ball_d is not None and omni_d is not None:
            est_gap = dist - (ball_d / 2.0 + omni_d / 2.0)

        motor_match = next(
            (s.name for s in servos if s.name.endswith(f"_{idx + 1}")),
            servos[idx].name if idx < len(servos) else None,
        )

        wheels.append(
            WheelContactInfo(
                wheel_name=hub.name,
                motor_name=motor_match,
                wheel_center_mm=[_clean_zero(cx, 2), _clean_zero(cy, 2), _clean_zero(cz, 2)],
                roller_ring_center_mm=[_clean_zero(rcx, 2), _clean_zero(rcy, 2), _clean_zero(rcz, 2)],
                axis_unit=[_clean_zero(ax, 5), _clean_zero(ay, 5), _clean_zero(az, 5)],
                tangent_unit=[_clean_zero(tx, 5), _clean_zero(ty, 5), _clean_zero(tz, 5)],
                roller_names=[r.name for r in my_rollers],
                azimuth_deg=_clean_zero(az_deg, 1),
                elevation_deg=_clean_zero(el_deg, 1),
                distance_to_ball_center_mm=_clean_zero(dist, 2),
                estimated_gap_mm=_clean_zero(est_gap, 2),
            )
        )

    total_mass = sum(b.mass_g for b in bodies)
    ball_mass = ball_body.mass_g if ball_body else 0.0
    chassis_bodies = [b for b in bodies if b is not ball_body]
    chassis_mass = sum(b.mass_g for b in chassis_bodies)
    bz_mm = ball_center[2] if ball_center else 75.0
    if chassis_mass > 1e-9:
        chassis_com_z = sum(b.mass_g * b.center_of_mass[2] for b in chassis_bodies) / chassis_mass
        chassis_com_height_mm = _clean_zero(max(40.0, chassis_com_z - bz_mm), 2)
    else:
        chassis_com_height_mm = 233.6

    if total_mass > 1e-9:
        com = [
            _clean_zero(sum(b.mass_g * b.center_of_mass[i] for b in bodies) / total_mass, 2)
            for i in range(3)
        ]
    else:
        com = [0.0, 0.0, 0.0]

    overall_bbox: Optional[BoundingBox3D] = None
    if bodies:
        overall_bbox = BoundingBox3D(
            min=[_clean_zero(min(b.bbox.min[i] for b in bodies), 2) for i in range(3)],
            max=[_clean_zero(max(b.bbox.max[i] for b in bodies), 2) for i in range(3)],
        )

    return BallbotGeometrySummary(
        ball_diameter_mm=round(ball_d, 2) if ball_d is not None else None,
        ball_center_mm=ball_center,
        omni_diameter_mm=round(omni_d, 2) if omni_d is not None else None,
        motor_count=len(servos),
        wheel_count=len(omni_hubs),
        roller_count=len(rollers),
        total_robot_mass_g=round(total_mass, 2),
        chassis_mass_g=round(chassis_mass, 2),
        ball_mass_g=round(ball_mass, 2),
        chassis_com_height_mm=chassis_com_height_mm,
        overall_center_of_mass_mm=com,
        overall_bbox_mm=overall_bbox,
        wheels=wheels,
    )


def open_design(
    filename: str,
    source: str = "workspace",
    quality: str = "standard",
) -> DesignMetadataResponse:
    if quality not in QUALITY_CHORD_MM:
        quality = "standard"

    scprt_path, resolved_source = resolve_design_path(filename, source)
    file_hash = _sha256_file(scprt_path)[:16]
    design_id = f"{file_hash}_{quality}"
    design_dir = CACHE_DIR / design_id

    zip_meta = _inspect_scprt_zip(scprt_path)
    _glb_path, eval_path = _run_solidcraft_export_and_eval(scprt_path, design_dir, quality)
    thumb_path = _extract_thumbnail(scprt_path, design_dir)

    eval_data = json.loads(eval_path.read_text(encoding="utf-8"))
    appearances = zip_meta.get("appearances", {})

    bodies: list[BodyInfo] = []
    for raw in eval_data.get("bodies", []):
        name = raw["name"]
        sub_id = classify_body_subsystem(name)
        sub_label, _ = SUBSYSTEM_META[sub_id]
        app = appearances.get(name)
        color_rgb = app.get("color") if isinstance(app, dict) else None
        bodies.append(
            BodyInfo(
                name=name,
                subsystem=sub_id,
                subsystem_label=sub_label,
                mass_g=round(float(raw.get("mass_g", 0.0)), 3),
                volume_mm3=round(float(raw.get("volume_mm3", 0.0)), 2),
                area_mm2=round(float(raw.get("area_mm2", 0.0)), 2),
                center_of_mass=[round(float(x), 3) for x in raw.get("center_of_mass", [0.0, 0.0, 0.0])],
                bbox=BoundingBox3D(
                    min=[round(float(x), 3) for x in raw["bbox"]["min"]],
                    max=[round(float(x), 3) for x in raw["bbox"]["max"]],
                ),
                material=str(raw.get("material", "Default")),
                density_g_cm3=round(float(raw.get("density_g_cm3", 0.0)), 3),
                closed=bool(raw.get("closed", True)),
                faces=int(raw.get("faces", 0)),
                edges=int(raw.get("edges", 0)),
                vertices=int(raw.get("vertices", 0)),
                face_types={str(k): int(v) for k, v in raw.get("face_types", {}).items()},
                color_rgb=color_rgb,
            )
        )

    # Group into subsystems
    subsystems: list[SubsystemSummary] = []
    for sub_id in SUBSYSTEM_ORDER:
        group = [b for b in bodies if b.subsystem == sub_id]
        if not group:
            continue
        label, color_hex = SUBSYSTEM_META[sub_id]
        subsystems.append(
            SubsystemSummary(
                id=sub_id,
                label=label,
                color_hex=color_hex,
                body_count=len(group),
                total_mass_g=round(sum(b.mass_g for b in group), 2),
                body_names=[b.name for b in group],
            )
        )

    params: list[ParameterInfo] = []
    for p in eval_data.get("params", []):
        params.append(
            ParameterInfo(
                name=str(p.get("name", "")),
                expression=str(p.get("expression", "")),
                value=float(p["value"]) if p.get("value") is not None else None,
                unit=p.get("unit"),
                model=bool(p.get("model", False)),
                comment=str(p.get("comment", "")),
            )
        )

    raw_total = eval_data.get("total", {})
    totals = DesignTotals(
        body_count=int(eval_data.get("body_count", len(bodies))),
        mass_g=round(float(raw_total.get("mass_g", sum(b.mass_g for b in bodies))), 2),
        volume_mm3=round(float(raw_total.get("volume_mm3", sum(b.volume_mm3 for b in bodies))), 2),
        area_mm2=round(float(raw_total.get("area_mm2", sum(b.area_mm2 for b in bodies))), 2),
        faces=int(raw_total.get("faces", sum(b.faces for b in bodies))),
        edges=int(raw_total.get("edges", sum(b.edges for b in bodies))),
        vertices=int(raw_total.get("vertices", sum(b.vertices for b in bodies))),
    )

    ballbot_summary = _build_ballbot_summary(bodies, params)

    metadata = DesignMetadataResponse(
        design_id=design_id,
        filename=scprt_path.name,
        design_name=str(zip_meta.get("design_name", scprt_path.stem)),
        source=resolved_source,
        quality=quality,
        units=str(zip_meta.get("units", "mm")),
        format_version=str(zip_meta.get("format_version", "solidcraft")),
        file_size_bytes=scprt_path.stat().st_size,
        model_url=f"/api/designs/{design_id}/model.glb",
        thumbnail_url=f"/api/designs/{design_id}/thumbnail.png" if thumb_path else None,
        totals=totals,
        subsystems=subsystems,
        bodies=bodies,
        parameters=params,
        ballbot_summary=ballbot_summary,
        timeline_count=len(eval_data.get("timeline", [])),
        sketch_count=len(eval_data.get("sketches", [])),
    )

    # Persist metadata json in cache so GET /metadata works by design_id directly
    (design_dir / "metadata.json").write_text(metadata.model_dump_json(indent=2), encoding="utf-8")
    return metadata


def _validate_design_id(design_id: str) -> Path:
    if not re.fullmatch(r"[a-f0-9]{16}_(coarse|standard|fine)", design_id):
        raise ValueError("Identificador de diseño inválido.")
    design_dir = CACHE_DIR / design_id
    if not design_dir.is_dir():
        raise FileNotFoundError("Diseño no encontrado en caché.")
    return design_dir


def get_cached_metadata(design_id: str) -> DesignMetadataResponse:
    design_dir = _validate_design_id(design_id)
    meta_file = design_dir / "metadata.json"
    if not meta_file.is_file():
        raise FileNotFoundError("Metadatos no encontrados.")
    return DesignMetadataResponse.model_validate_json(meta_file.read_text(encoding="utf-8"))


def get_cached_glb_path(design_id: str) -> Path:
    design_dir = _validate_design_id(design_id)
    glb_path = design_dir / "model.glb"
    if not glb_path.is_file():
        raise FileNotFoundError("Modelo GLB no encontrado.")
    return glb_path


def get_cached_thumbnail_path(design_id: str) -> Path:
    design_dir = _validate_design_id(design_id)
    thumb_path = design_dir / "thumbnail.png"
    if not thumb_path.is_file():
        raise FileNotFoundError("Miniatura no encontrada.")
    return thumb_path


def get_file_thumbnail_bytes(filename: str, source: str = "workspace") -> bytes:
    scprt_path, _ = resolve_design_path(filename, source)
    with zipfile.ZipFile(scprt_path, "r") as z:
        if "cache/thumbnail.png" not in z.namelist():
            raise FileNotFoundError("El archivo no incluye miniatura embebida.")
        return z.read("cache/thumbnail.png")
