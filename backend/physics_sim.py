"""Coupled 3D Ballbot Physics & 3-Omni-Wheel Synchronized LQR Controller.

Coordinate convention (CAD / Robotics REP-103, Z-up):
  +X : Forward  (ArrowUp   in user XY frame)
  -X : Backward (ArrowDown in user XY frame)
  +Y : Left     (ArrowLeft in user XY frame)
  -Y : Right    (ArrowRight in user XY frame)
  +Z : Up (vertical)

For rolling without slip on Z = 0:
  v_x = +R_b * omega_b_y  =>  omega_b_y = +v_x / R_b
  v_y = -R_b * omega_b_x  =>  omega_b_x = -v_y / R_b

For each omni-wheel i in {1, 2, 3} with contact elevation alpha (~45 deg) and azimuth beta_i (0, 120, 240 deg):
  u_i = (cos(alpha)*cos(beta_i), cos(alpha)*sin(beta_i), sin(alpha))   # ball -> contact unit vector
  a_i = (-sin(alpha)*cos(beta_i), -sin(alpha)*sin(beta_i), cos(alpha)) # motor shaft unit vector
  t_i = u_i x a_i = (sin(beta_i), -cos(beta_i), 0)                     # active drive tangent

Rolling without slip along t_i gives the exact 3x3 wheel Jacobian J:
  omega_w_i = -(R_b / R_w) * dot(omega_ball_rel_chassis, a_i)
And by virtual work, motor torques tau_w = [tau_1, tau_2, tau_3] apply torque on the ball:
  tau_ball = J^T * tau_w = -(R_b / R_w) * sum_i (tau_i * a_i)
with equal-and-opposite reaction torque -tau_ball on the robot chassis.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any


def _matmul(a: list[list[float]], b: list[list[float]]) -> list[list[float]]:
    n = len(a)
    m = len(b[0])
    p = len(b)
    return [
        [sum(a[i][k] * b[k][j] for k in range(p)) for j in range(m)]
        for i in range(n)
    ]


def _matvec(a: list[list[float]], v: list[float]) -> list[float]:
    return [sum(row[k] * v[k] for k in range(len(v))) for row in a]


def _matT(a: list[list[float]]) -> list[list[float]]:
    return [list(col) for col in zip(*a)]


def _inv3x3(m: list[list[float]]) -> list[list[float]]:
    a, b, c = m[0]
    d, e, f = m[1]
    g, h, i = m[2]
    det = (
        a * (e * i - f * h)
        - b * (d * i - f * g)
        + c * (d * h - e * g)
    )
    if abs(det) < 1e-12:
        raise ValueError("Singular 3x3 Jacobian matrix for omni-wheels.")
    inv_det = 1.0 / det
    return [
        [(e * i - f * h) * inv_det, (c * h - b * i) * inv_det, (b * f - c * e) * inv_det],
        [(f * g - d * i) * inv_det, (a * i - c * g) * inv_det, (c * d - a * f) * inv_det],
        [(d * h - e * g) * inv_det, (b * g - a * h) * inv_det, (a * e - b * d) * inv_det],
    ]


def _quat_mul(
    q1: tuple[float, float, float, float],
    q2: tuple[float, float, float, float],
) -> tuple[float, float, float, float]:
    w1, x1, y1, z1 = q1
    w2, x2, y2, z2 = q2
    return (
        w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2,
        w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2,
        w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2,
        w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2,
    )


def _quat_norm(q: tuple[float, float, float, float]) -> tuple[float, float, float, float]:
    w, x, y, z = q
    n = math.sqrt(w * w + x * x + y * y + z * z)
    if n < 1e-12:
        return (1.0, 0.0, 0.0, 0.0)
    return (w / n, x / n, y / n, z / n)


def _quat_integrate(
    q: tuple[float, float, float, float],
    wx: float,
    wy: float,
    wz: float,
    dt: float,
) -> tuple[float, float, float, float]:
    """Integrate world-frame angular velocity (wx, wy, wz) onto quaternion q."""
    mag = math.sqrt(wx * wx + wy * wy + wz * wz)
    angle = mag * dt
    if angle < 1e-10:
        return q
    half = 0.5 * angle
    s = math.sin(half) / mag
    dq = (math.cos(half), wx * s, wy * s, wz * s)
    return _quat_norm(_quat_mul(dq, q))


def _rotate_z(vx: float, vy: float, yaw_rad: float) -> tuple[float, float]:
    c, s = math.cos(yaw_rad), math.sin(yaw_rad)
    return (c * vx - s * vy, s * vx + c * vy)


@dataclass
class BallbotParams:
    g: float = 9.81
    ball_mass_kg: float = 2.280
    ball_radius_m: float = 0.075
    chassis_mass_kg: float = 3.647
    chassis_com_height_m: float = 0.2336
    wheel_radius_m: float = 0.028
    max_motor_torque_nm: float = 2.6
    max_linear_speed_mps: float = 0.65
    # Exact 3 omni-wheel motor shaft unit vectors in CAD frame (default 45 deg, 0/120/240 deg)
    wheel_axes: list[list[float]] = field(
        default_factory=lambda: [
            [-0.70710678, 0.0, 0.70710678],
            [0.35355339, -0.61237244, 0.70710678],
            [0.35355339, 0.61237244, 0.70710678],
        ]
    )


class BallbotSimulation:
    """Real-time coupled ballbot physics simulator with synchronized 3-omni-wheel drive."""

    def __init__(self, params: BallbotParams | None = None) -> None:
        self.params = params or BallbotParams()
        p = self.params

        # Moments of inertia
        self.Ib = 0.4 * p.ball_mass_kg * p.ball_radius_m * p.ball_radius_m
        self.Ic = p.chassis_mass_kg * (0.085 * 0.085 + (p.chassis_com_height_m ** 2) / 3.0)
        self.Iz = p.chassis_mass_kg * (0.095 * 0.095)

        # Build exact 3x3 Jacobian J: omega_w = J @ omega_ball_rel_chassis
        ratio = -p.ball_radius_m / p.wheel_radius_m
        self.J = [
            [ratio * ax[0], ratio * ax[1], ratio * ax[2]]
            for ax in p.wheel_axes
        ]
        self.JT = _matT(self.J)
        self.JT_inv = _inv3x3(self.JT)

        # Compute optimal DARE LQR gains for this exact CAD mass & CoM
        self.K = self._compute_lqr_gains()

        # Simulation state
        self.sim_time: float = 0.0
        self.paused: bool = False

        # World XY position (m) and velocity (m/s)
        self.x: float = 0.0
        self.y: float = 0.0
        self.vx: float = 0.0
        self.vy: float = 0.0

        # Position hold targets when user releases keys
        self.x_hold: float = 0.0
        self.y_hold: float = 0.0
        self._was_driving_x: bool = False
        self._was_driving_y: bool = False

        # Chassis tilt angles (rad):
        #   pitch (theta_y) > 0 leans forward toward +X
        #   roll  (theta_x) > 0 leans toward -Y  (right-hand rule around +X: +Z rotates toward -Y)
        # Wait: let's keep explicit planar lean angles:
        #   lean_x (rad): lean toward +X (rotation about +Y!)
        #   lean_y (rad): lean toward +Y (rotation about -X, so roll_x = -lean_y!)
        self.lean_x: float = 0.0
        self.lean_xd: float = 0.0
        self.lean_y: float = 0.0
        self.lean_yd: float = 0.0

        # Yaw angle (rad) about +Z
        self.yaw: float = 0.0
        self.yaw_rate: float = 0.0
        self.yaw_target: float = 0.0

        # Ball 3D orientation quaternion in CAD frame (w, x, y, z)
        self.ball_quat: tuple[float, float, float, float] = (1.0, 0.0, 0.0, 0.0)
        self.ball_wz: float = 0.0

        # 3 synchronized omni-wheel angles (rad), velocities (rad/s), and motor torques (N*m)
        self.wheel_angles: list[float] = [0.0, 0.0, 0.0]
        self.wheel_omegas: list[float] = [0.0, 0.0, 0.0]
        self.wheel_torques: list[float] = [0.0, 0.0, 0.0]

        # User keyboard command state
        self.keys: dict[str, bool] = {
            "up": False,
            "down": False,
            "left": False,
            "right": False,
            "yaw_left": False,
            "yaw_right": False,
        }
        self.speed_scale: float = 1.0

        # User-defined XY coordinate reference frame (offset & rotation in world XY)
        self.coord_yaw_deg: float = 0.0
        self.coord_origin_x: float = 0.0
        self.coord_origin_y: float = 0.0

        # Smoothed commanded velocities in world frame
        self._cmd_vx_smooth: float = 0.0
        self._cmd_vy_smooth: float = 0.0

    def _compute_lqr_gains(self) -> list[float]:
        p = self.params
        m11 = self.Ib + (p.ball_mass_kg + p.chassis_mass_kg) * p.ball_radius_m ** 2
        m12 = p.chassis_mass_kg * p.ball_radius_m * p.chassis_com_height_m
        m22 = self.Ic + p.chassis_mass_kg * p.chassis_com_height_m ** 2
        det = m11 * m22 - m12 * m12
        inv11, inv12, inv22 = m22 / det, -m12 / det, m11 / det

        b_phi = inv11 - inv12
        b_th = inv12 - inv22
        a_th = inv22 * (p.chassis_mass_kg * p.g * p.chassis_com_height_m)
        a_phi = inv12 * (p.chassis_mass_kg * p.g * p.chassis_com_height_m)

        dt = 0.005
        A = [
            [0.0, 1.0, 0.0, 0.0],
            [0.0, 0.0, p.ball_radius_m * a_phi, 0.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, a_th, 0.0],
        ]
        B = [0.0, p.ball_radius_m * b_phi, 0.0, b_th]

        I4 = [[1.0 if i == j else 0.0 for j in range(4)] for i in range(4)]
        A2 = _matmul(A, A)
        A3 = _matmul(A2, A)
        Ad = [
            [
                I4[i][j] + A[i][j] * dt + 0.5 * A2[i][j] * dt * dt + (A3[i][j] * dt ** 3) / 6.0
                for j in range(4)
            ]
            for i in range(4)
        ]
        AB = _matvec(A, B)
        A2B = _matvec(A2, B)
        Bd = [
            B[i] * dt + 0.5 * AB[i] * dt * dt + (A2B[i] * dt ** 3) / 6.0
            for i in range(4)
        ]

        Q = [
            [16.0, 0.0, 0.0, 0.0],
            [0.0, 30.0, 0.0, 0.0],
            [0.0, 0.0, 200.0, 0.0],
            [0.0, 0.0, 0.0, 28.0],
        ]
        R = 1.15
        P = [row[:] for row in Q]
        AdT = _matT(Ad)
        for _ in range(900):
            P_Ad = _matmul(P, Ad)
            P_Bd = _matvec(P, Bd)
            S = R + sum(Bd[i] * P_Bd[i] for i in range(4))
            BT_P_Ad = [sum(P_Bd[k] * Ad[k][j] for k in range(4)) for j in range(4)]
            AT_P_Ad = _matmul(AdT, P_Ad)
            P = [
                [Q[i][j] + AT_P_Ad[i][j] - (BT_P_Ad[i] * BT_P_Ad[j]) / S for j in range(4)]
                for i in range(4)
            ]

        P_Bd = _matvec(P, Bd)
        S = R + sum(Bd[i] * P_Bd[i] for i in range(4))
        return [sum(P_Bd[k] * Ad[k][j] for k in range(4)) / S for j in range(4)]

    def reset(self) -> None:
        self.sim_time = 0.0
        self.x = self.coord_origin_x
        self.y = self.coord_origin_y
        self.vx = 0.0
        self.vy = 0.0
        self.x_hold = self.x
        self.y_hold = self.y
        self._was_driving_x = False
        self._was_driving_y = False
        self.lean_x = 0.0
        self.lean_xd = 0.0
        self.lean_y = 0.0
        self.lean_yd = 0.0
        self.yaw = math.radians(self.coord_yaw_deg)
        self.yaw_rate = 0.0
        self.yaw_target = self.yaw
        self.ball_quat = (1.0, 0.0, 0.0, 0.0)
        self.ball_wz = 0.0
        self.wheel_angles = [0.0, 0.0, 0.0]
        self.wheel_omegas = [0.0, 0.0, 0.0]
        self.wheel_torques = [0.0, 0.0, 0.0]
        self._cmd_vx_smooth = 0.0
        self._cmd_vy_smooth = 0.0

    def set_input(
        self,
        keys: dict[str, bool] | None = None,
        speed_scale: float | None = None,
    ) -> None:
        if keys is not None:
            for k in self.keys:
                if k in keys:
                    self.keys[k] = bool(keys[k])
        if speed_scale is not None:
            self.speed_scale = max(0.25, min(1.8, float(speed_scale)))

    def set_coord_frame(
        self,
        yaw_deg: float | None = None,
        set_origin_here: bool = False,
        reset_origin: bool = False,
    ) -> None:
        if yaw_deg is not None:
            self.coord_yaw_deg = ((float(yaw_deg) + 180.0) % 360.0) - 180.0
        if set_origin_here:
            self.coord_origin_x = self.x
            self.coord_origin_y = self.y
        if reset_origin:
            self.coord_origin_x = 0.0
            self.coord_origin_y = 0.0

    def apply_impulse(self, dir_x: float = 1.0, dir_y: float = 0.0, strength_deg_s: float = 48.0) -> None:
        """Apply an external angular push in user XY coordinates to demonstrate active vertical balancing."""
        mag = math.hypot(dir_x, dir_y)
        if mag < 1e-6:
            return
        ux, uy = dir_x / mag, dir_y / mag
        wx, wy = _rotate_z(ux, uy, math.radians(self.coord_yaw_deg))
        delta_rate = math.radians(strength_deg_s)
        self.lean_xd += wx * delta_rate
        self.lean_yd += wy * delta_rate

    def _planar_accel(
        self,
        vx: float,
        lean: float,
        leand: float,
        tau_drive: float,
    ) -> tuple[float, float]:
        """Exact nonlinear Euler-Lagrange accelerations (a_linear, a_lean) for one vertical plane."""
        p = self.params
        Rb = p.ball_radius_m
        mc = p.chassis_mass_kg
        l = p.chassis_com_height_m
        c = math.cos(lean)
        s = math.sin(lean)

        m11 = self.Ib + (p.ball_mass_kg + mc) * Rb * Rb
        m12 = mc * Rb * l * c
        m22 = self.Ic + mc * l * l
        det = m11 * m22 - m12 * m12

        # Viscous rolling & pivot damping
        f1 = mc * Rb * l * leand * leand * s - 0.018 * (vx / Rb) + tau_drive
        f2 = mc * p.g * l * s - 0.025 * leand - tau_drive

        phidd = (m22 * f1 - m12 * f2) / det
        leandd = (-m12 * f1 + m11 * f2) / det
        return (Rb * phidd, leandd)

    def step(self, dt_total: float, substeps: int = 4) -> None:
        if self.paused:
            return
        dt = dt_total / max(1, substeps)
        p = self.params
        Rb = p.ball_radius_m
        coord_yaw_rad = math.radians(self.coord_yaw_deg)

        for _ in range(substeps):
            # 1. Convert arrow keys into user XY desired direction:
            #    Arriba (up)    -> X+
            #    Abajo  (down)  -> X-
            #    Izquierda (left)  -> Y+
            #    Derecha   (right) -> Y-
            cmd_x_user = (1.0 if self.keys["up"] else 0.0) - (1.0 if self.keys["down"] else 0.0)
            cmd_y_user = (1.0 if self.keys["left"] else 0.0) - (1.0 if self.keys["right"] else 0.0)
            mag = math.hypot(cmd_x_user, cmd_y_user)
            if mag > 1.0:
                cmd_x_user /= mag
                cmd_y_user /= mag

            max_v = p.max_linear_speed_mps * self.speed_scale
            target_vx_world, target_vy_world = _rotate_z(
                cmd_x_user * max_v,
                cmd_y_user * max_v,
                coord_yaw_rad,
            )

            # Smooth velocity command ramp for natural acceleration
            alpha_cmd = min(1.0, dt * 8.0)
            self._cmd_vx_smooth += alpha_cmd * (target_vx_world - self._cmd_vx_smooth)
            self._cmd_vy_smooth += alpha_cmd * (target_vy_world - self._cmd_vy_smooth)

            driving = mag > 1e-3
            if driving:
                self._was_driving_x = True
                self._was_driving_y = True
                self.x_hold = self.x
                self.y_hold = self.y
            else:
                if self._was_driving_x:
                    self.x_hold = self.x + self.vx * 0.42
                    self._was_driving_x = False
                if self._was_driving_y:
                    self.y_hold = self.y + self.vy * 0.42
                    self._was_driving_y = False

            # Optional yaw rotation (Q / E)
            yaw_cmd = (1.0 if self.keys["yaw_left"] else 0.0) - (1.0 if self.keys["yaw_right"] else 0.0)
            if abs(yaw_cmd) > 1e-3:
                self.yaw_target += yaw_cmd * 1.4 * dt

            # 2. Compute desired ball torques in world frame via DARE LQR
            ex = 0.0 if driving else max(-0.35, min(0.35, self.x - self.x_hold))
            ey = 0.0 if driving else max(-0.35, min(0.35, self.y - self.y_hold))
            evx = max(-0.9, min(0.9, self.vx - self._cmd_vx_smooth))
            evy = max(-0.9, min(0.9, self.vy - self._cmd_vy_smooth))

            # tau_drive_x pushes ball toward +X (which is torque about +Y: tau_b_y = +tau_drive_x)
            # tau_drive_y pushes ball toward +Y (which is torque about -X: tau_b_x = -tau_drive_y)
            tau_drive_x_des = -(
                self.K[0] * ex
                + self.K[1] * evx
                + self.K[2] * self.lean_x
                + self.K[3] * self.lean_xd
            )
            tau_drive_y_des = -(
                self.K[0] * ey
                + self.K[1] * evy
                + self.K[2] * self.lean_y
                + self.K[3] * self.lean_yd
            )

            # Yaw PD torque (reaction on chassis turns chassis toward yaw_target)
            yaw_err = ((self.yaw - self.yaw_target + math.pi) % (2.0 * math.pi)) - math.pi
            tau_b_z_des = 1.6 * yaw_err + 0.45 * self.yaw_rate

            # World ball torque vector -> chassis body frame (rotated by -yaw)
            tau_b_world_x = -tau_drive_y_des
            tau_b_world_y = +tau_drive_x_des
            tau_b_body_x, tau_b_body_y = _rotate_z(tau_b_world_x, tau_b_world_y, -self.yaw)
            tau_b_body = [tau_b_body_x, tau_b_body_y, tau_b_z_des]

            # 3. Allocate exact 3-motor torques via inverse transposed Jacobian: tau_w = (J^T)^-1 * tau_b
            tau_w_raw = _matvec(self.JT_inv, tau_b_body)
            max_tw = p.max_motor_torque_nm
            tau_w = [max(-max_tw, min(max_tw, tw)) for tw in tau_w_raw]
            self.wheel_torques = tau_w

            # Recompute actual realized ball torque after motor saturation: tau_b = J^T * tau_w
            tau_b_actual_body = _matvec(self.JT, tau_w)
            tau_b_actual_wx, tau_b_actual_wy = _rotate_z(
                tau_b_actual_body[0], tau_b_actual_body[1], self.yaw
            )
            tau_drive_x = +tau_b_actual_wy
            tau_drive_y = -tau_b_actual_wx
            tau_b_z = tau_b_actual_body[2]

            # 4. Integrate nonlinear coupled dynamics (RK4 per axis)
            def rk4_axis(pos: float, vel: float, lean: float, leand: float, tau: float) -> tuple[float, float, float, float]:
                a1, l1 = self._planar_accel(vel, lean, leand, tau)
                a2, l2 = self._planar_accel(vel + 0.5 * dt * a1, lean + 0.5 * dt * leand, leand + 0.5 * dt * l1, tau)
                a3, l3 = self._planar_accel(
                    vel + 0.5 * dt * a2,
                    lean + 0.5 * dt * (leand + 0.5 * dt * l1),
                    leand + 0.5 * dt * l2,
                    tau,
                )
                a4, l4 = self._planar_accel(
                    vel + dt * a3,
                    lean + dt * (leand + 0.5 * dt * l2),
                    leand + dt * l3,
                    tau,
                )
                n_pos = pos + (dt / 6.0) * (vel + 2.0 * (vel + 0.5 * dt * a1) + 2.0 * (vel + 0.5 * dt * a2) + (vel + dt * a3))
                n_vel = vel + (dt / 6.0) * (a1 + 2.0 * a2 + 2.0 * a3 + a4)
                n_lean = lean + (dt / 6.0) * (
                    leand
                    + 2.0 * (leand + 0.5 * dt * l1)
                    + 2.0 * (leand + 0.5 * dt * l2)
                    + (leand + dt * l3)
                )
                n_leand = leand + (dt / 6.0) * (l1 + 2.0 * l2 + 2.0 * l3 + l4)
                return (n_pos, n_vel, n_lean, n_leand)

            self.x, self.vx, self.lean_x, self.lean_xd = rk4_axis(
                self.x, self.vx, self.lean_x, self.lean_xd, tau_drive_x
            )
            self.y, self.vy, self.lean_y, self.lean_yd = rk4_axis(
                self.y, self.vy, self.lean_y, self.lean_yd, tau_drive_y
            )

            # Soft physical safety clamp (cradle ring stops extreme tilt at 28 deg)
            max_tilt = math.radians(28.0)
            if abs(self.lean_x) > max_tilt:
                self.lean_x = math.copysign(max_tilt, self.lean_x)
                self.lean_xd *= -0.2
            if abs(self.lean_y) > max_tilt:
                self.lean_y = math.copysign(max_tilt, self.lean_y)
                self.lean_yd *= -0.2

            # Yaw dynamics (reaction -tau_b_z acts on chassis, +tau_b_z on ball Z spin with floor friction)
            yaw_dd = (-tau_b_z - 0.06 * self.yaw_rate) / self.Iz
            self.yaw_rate += yaw_dd * dt
            self.yaw += self.yaw_rate * dt

            ball_wzd = (tau_b_z - 0.25 * self.ball_wz) / self.Ib
            self.ball_wz += ball_wzd * dt

            # 5. Exact rolling-without-slip ball angular velocity in world CAD frame
            #    v_x = +Rb * omega_b_y  => omega_b_y = +vx / Rb
            #    v_y = -Rb * omega_b_x  => omega_b_x = -vy / Rb
            wb_world_x = -self.vy / Rb
            wb_world_y = +self.vx / Rb
            wb_world_z = self.ball_wz
            self.ball_quat = _quat_integrate(
                self.ball_quat, wb_world_x, wb_world_y, wb_world_z, dt
            )

            # 6. Synchronized 3 omni-wheel velocities via exact rolling-contact Jacobian J:
            #    omega_rel_world = omega_ball - omega_chassis
            #    chassis angular velocity: wx_c = -lean_yd, wy_c = +lean_xd, wz_c = yaw_rate
            wrel_wx = wb_world_x - (-self.lean_yd)
            wrel_wy = wb_world_y - (+self.lean_xd)
            wrel_wz = wb_world_z - self.yaw_rate
            wrel_bx, wrel_by = _rotate_z(wrel_wx, wrel_wy, -self.yaw)
            wrel_body = [wrel_bx, wrel_by, wrel_wz]

            self.wheel_omegas = _matvec(self.J, wrel_body)
            for i in range(3):
                self.wheel_angles[i] += self.wheel_omegas[i] * dt

            self.sim_time += dt

    def get_state_dict(self) -> dict[str, Any]:
        p = self.params
        coord_yaw_rad = math.radians(self.coord_yaw_deg)

        # User XY relative position and velocity
        dx_w = self.x - self.coord_origin_x
        dy_w = self.y - self.coord_origin_y
        user_x, user_y = _rotate_z(dx_w, dy_w, -coord_yaw_rad)
        user_vx, user_vy = _rotate_z(self.vx, self.vy, -coord_yaw_rad)

        # Chassis tilt angles in degrees (world frame)
        pitch_deg = math.degrees(self.lean_x)    # lean toward +X (rotation about +Y)
        roll_deg = math.degrees(-self.lean_y)    # rotation about +X (negative lean_y)
        tilt_total_deg = math.degrees(math.hypot(self.lean_x, self.lean_y))

        # Chassis CoM in world CAD mm
        l_mm = p.chassis_com_height_m * 1000.0
        rb_mm = p.ball_radius_m * 1000.0
        com_x_mm = self.x * 1000.0 + l_mm * math.sin(self.lean_x)
        com_y_mm = self.y * 1000.0 + l_mm * math.sin(self.lean_y)
        com_z_mm = rb_mm + l_mm * math.cos(math.hypot(self.lean_x, self.lean_y))

        wheel_rpm = [round(w * 60.0 / (2.0 * math.pi), 1) for w in self.wheel_omegas]
        is_balanced = tilt_total_deg < 1.8 and math.hypot(self.vx, self.vy) < 0.06

        return {
            "t": round(self.sim_time, 3),
            "paused": self.paused,
            "world_pos_m": [round(self.x, 5), round(self.y, 5)],
            "world_vel_mps": [round(self.vx, 4), round(self.vy, 4)],
            "user_pos_mm": [round(user_x * 1000.0, 1), round(user_y * 1000.0, 1)],
            "user_vel_mps": [round(user_vx, 3), round(user_vy, 3)],
            "lean_rad": [round(self.lean_x, 5), round(self.lean_y, 5)],
            "pitch_deg": round(pitch_deg, 2),
            "roll_deg": round(roll_deg, 2),
            "tilt_deg": round(tilt_total_deg, 2),
            "yaw_rad": round(self.yaw, 5),
            "yaw_deg": round(math.degrees(self.yaw), 1),
            "ball_quat_cad": [round(c, 6) for c in self.ball_quat],
            "wheel_angles_rad": [round(a, 5) for a in self.wheel_angles],
            "wheel_rpm": wheel_rpm,
            "wheel_torques_nm": [round(t, 3) for t in self.wheel_torques],
            "com_world_mm": [round(com_x_mm, 1), round(com_y_mm, 1), round(com_z_mm, 1)],
            "is_balanced": is_balanced,
            "keys": dict(self.keys),
            "speed_scale": round(self.speed_scale, 2),
            "coord_frame": {
                "yaw_deg": round(self.coord_yaw_deg, 1),
                "origin_m": [round(self.coord_origin_x, 4), round(self.coord_origin_y, 4)],
            },
        }
