from __future__ import annotations

from typing import Any, Optional
from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    status: str
    solidcraft_cli_available: bool
    solidcraft_cli_path: Optional[str] = None
    workspace_dir: str


class DesignFileSummary(BaseModel):
    filename: str
    source: str  # "workspace" | "uploaded"
    size_bytes: int
    modified_at: str
    has_thumbnail: bool
    format_version: Optional[str] = None
    units: Optional[str] = None
    design_name: Optional[str] = None


class BoundingBox3D(BaseModel):
    min: list[float]
    max: list[float]


class BodyInfo(BaseModel):
    name: str
    subsystem: str
    subsystem_label: str
    mass_g: float
    volume_mm3: float
    area_mm2: float
    center_of_mass: list[float]
    bbox: BoundingBox3D
    material: str
    density_g_cm3: float
    closed: bool
    faces: int
    edges: int
    vertices: int
    face_types: dict[str, int] = Field(default_factory=dict)
    color_rgb: Optional[list[int]] = None


class ParameterInfo(BaseModel):
    name: str
    expression: str
    value: Optional[float] = None
    unit: Optional[str] = None
    model: bool = False
    comment: str = ""


class SubsystemSummary(BaseModel):
    id: str
    label: str
    color_hex: str
    body_count: int
    total_mass_g: float
    body_names: list[str]


class WheelContactInfo(BaseModel):
    wheel_name: str
    motor_name: Optional[str] = None
    wheel_center_mm: list[float]
    roller_ring_center_mm: list[float] = Field(default_factory=lambda: [0.0, 0.0, 0.0])
    axis_unit: list[float] = Field(default_factory=lambda: [0.0, 0.0, 1.0])
    tangent_unit: list[float] = Field(default_factory=lambda: [0.0, -1.0, 0.0])
    roller_names: list[str] = Field(default_factory=list)
    azimuth_deg: float
    elevation_deg: float
    distance_to_ball_center_mm: float
    estimated_gap_mm: float


class BallbotGeometrySummary(BaseModel):
    ball_diameter_mm: Optional[float] = None
    ball_center_mm: Optional[list[float]] = None
    omni_diameter_mm: Optional[float] = None
    motor_count: int = 0
    wheel_count: int = 0
    roller_count: int = 0
    total_robot_mass_g: float = 0.0
    chassis_mass_g: float = 0.0
    ball_mass_g: float = 0.0
    chassis_com_height_mm: float = 233.6
    overall_center_of_mass_mm: list[float] = Field(default_factory=lambda: [0.0, 0.0, 0.0])
    overall_bbox_mm: Optional[BoundingBox3D] = None
    wheels: list[WheelContactInfo] = Field(default_factory=list)


class DesignTotals(BaseModel):
    body_count: int
    mass_g: float
    volume_mm3: float
    area_mm2: float
    faces: int
    edges: int
    vertices: int


class OpenDesignRequest(BaseModel):
    filename: str
    source: str = "workspace"
    quality: str = "standard"  # "coarse" | "standard" | "fine"


class DesignMetadataResponse(BaseModel):
    design_id: str
    filename: str
    design_name: str
    source: str
    quality: str
    units: str
    format_version: str
    file_size_bytes: int
    model_url: str
    thumbnail_url: Optional[str] = None
    totals: DesignTotals
    subsystems: list[SubsystemSummary]
    bodies: list[BodyInfo]
    parameters: list[ParameterInfo]
    ballbot_summary: BallbotGeometrySummary
    timeline_count: int
    sketch_count: int
    extra: dict[str, Any] = Field(default_factory=dict)
