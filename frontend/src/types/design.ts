export type AppMode = "simulation" | "cad";

export type MeshQuality = "coarse" | "standard" | "fine";

export type CameraPreset =
  | "iso"
  | "drive"
  | "front"
  | "right"
  | "top"
  | "wheels"
  | "fit";

export interface HealthResponse {
  status: string;
  solidcraft_cli_available: boolean;
  solidcraft_cli_path: string | null;
  workspace_dir: string;
}

export interface DesignFileSummary {
  filename: string;
  source: "workspace" | "uploaded";
  size_bytes: number;
  modified_at: string;
  has_thumbnail: boolean;
  format_version: string | null;
  units: string | null;
  design_name: string | null;
}

export interface BoundingBox3D {
  min: [number, number, number];
  max: [number, number, number];
}

export interface BodyInfo {
  name: string;
  subsystem: string;
  subsystem_label: string;
  mass_g: number;
  volume_mm3: number;
  area_mm2: number;
  center_of_mass: [number, number, number];
  bbox: BoundingBox3D;
  material: string;
  density_g_cm3: number;
  closed: boolean;
  faces: number;
  edges: number;
  vertices: number;
  face_types: Record<string, number>;
  color_rgb: [number, number, number] | null;
}

export interface ParameterInfo {
  name: string;
  expression: string;
  value: number | null;
  unit: string | null;
  model: boolean;
  comment: string;
}

export interface SubsystemSummary {
  id: string;
  label: string;
  color_hex: string;
  body_count: number;
  total_mass_g: number;
  body_names: string[];
}

export interface WheelContactInfo {
  wheel_name: string;
  motor_name: string | null;
  wheel_center_mm: [number, number, number];
  roller_ring_center_mm: [number, number, number];
  axis_unit: [number, number, number];
  tangent_unit: [number, number, number];
  roller_names: string[];
  azimuth_deg: number;
  elevation_deg: number;
  distance_to_ball_center_mm: number;
  estimated_gap_mm: number;
}

export interface BallbotGeometrySummary {
  ball_diameter_mm: number | null;
  ball_center_mm: [number, number, number] | null;
  omni_diameter_mm: number | null;
  motor_count: number;
  wheel_count: number;
  roller_count: number;
  total_robot_mass_g: number;
  chassis_mass_g: number;
  ball_mass_g: number;
  chassis_com_height_mm: number;
  overall_center_of_mass_mm: [number, number, number];
  overall_bbox_mm: BoundingBox3D | null;
  wheels: WheelContactInfo[];
}

export interface SimKeysState {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  yaw_left: boolean;
  yaw_right: boolean;
}

export interface SimState {
  t: number;
  paused: boolean;
  world_pos_m: [number, number];
  world_vel_mps: [number, number];
  user_pos_mm: [number, number];
  user_vel_mps: [number, number];
  lean_rad: [number, number];
  pitch_deg: number;
  roll_deg: number;
  tilt_deg: number;
  yaw_rad: number;
  yaw_deg: number;
  ball_quat_cad: [number, number, number, number];
  wheel_angles_rad: [number, number, number];
  wheel_rpm: [number, number, number];
  wheel_torques_nm: [number, number, number];
  com_world_mm: [number, number, number];
  is_balanced: boolean;
  keys: SimKeysState;
  speed_scale: number;
  coord_frame: {
    yaw_deg: number;
    origin_m: [number, number];
  };
}

export interface DesignTotals {
  body_count: number;
  mass_g: number;
  volume_mm3: number;
  area_mm2: number;
  faces: number;
  edges: number;
  vertices: number;
}

export interface DesignMetadata {
  design_id: string;
  filename: string;
  design_name: string;
  source: "workspace" | "uploaded";
  quality: MeshQuality;
  units: string;
  format_version: string;
  file_size_bytes: number;
  model_url: string;
  thumbnail_url: string | null;
  totals: DesignTotals;
  subsystems: SubsystemSummary[];
  bodies: BodyInfo[];
  parameters: ParameterInfo[];
  ballbot_summary: BallbotGeometrySummary;
  timeline_count: number;
  sketch_count: number;
}
