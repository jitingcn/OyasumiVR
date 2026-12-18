//! Rigid transform math, easing, and OpenVR overlay pose helpers matching
//! OyasumiVR's upstream C# `MathUtils`, `EasingFunctions`, and overlay geometry.
//!
//! [`Mat4`] uses the same row-major row-vector convention as `System.Numerics.Matrix4x4`
//! (`m[3][0..3]` stores translation; `a * b` applies `a` in local space then `b` in parent space).
//! [`Mat4::from_hmd_matrix34`] and [`Mat4::to_hmd_matrix34`] perform the exact transpose between
//! OpenVR's column-vector `HmdMatrix34_t` (`[[f32; 4]; 3]`) and row-vector `Mat4`.

use std::ops::{Add, Mul, Sub};

/// Row-major 3x4 OpenVR transform matrix (`HmdMatrix34_t`).
pub type HmdMatrix34 = [[f32; 4]; 3];

/// 3D vector in meters or unit direction.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Vec3 {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

impl Vec3 {
    pub const ZERO: Self = Self {
        x: 0.0,
        y: 0.0,
        z: 0.0,
    };

    #[inline]
    pub const fn new(x: f32, y: f32, z: f32) -> Self {
        Self { x, y, z }
    }

    #[inline]
    pub const fn from_array([x, y, z]: [f32; 3]) -> Self {
        Self { x, y, z }
    }

    #[inline]
    pub const fn to_array(self) -> [f32; 3] {
        [self.x, self.y, self.z]
    }

    #[inline]
    pub fn scale(self, s: f32) -> Self {
        Self::new(self.x * s, self.y * s, self.z * s)
    }

    #[inline]
    pub fn dot(self, rhs: Self) -> f32 {
        self.x * rhs.x + self.y * rhs.y + self.z * rhs.z
    }

    #[inline]
    pub fn length(self) -> f32 {
        self.dot(self).sqrt()
    }

    #[inline]
    pub fn distance(self, other: Self) -> f32 {
        (self - other).length()
    }

    #[inline]
    pub fn normalize(self) -> Self {
        let len = self.length();
        if len > 0.0 && len.is_finite() {
            self.scale(1.0 / len)
        } else {
            Self::ZERO
        }
    }

    #[inline]
    pub fn lerp(self, other: Self, t: f32) -> Self {
        Self::new(
            lerp(self.x, other.x, t),
            lerp(self.y, other.y, t),
            lerp(self.z, other.z, t),
        )
    }
}

impl Add for Vec3 {
    type Output = Self;

    #[inline]
    fn add(self, rhs: Self) -> Self::Output {
        Self::new(self.x + rhs.x, self.y + rhs.y, self.z + rhs.z)
    }
}

impl Sub for Vec3 {
    type Output = Self;

    #[inline]
    fn sub(self, rhs: Self) -> Self::Output {
        Self::new(self.x - rhs.x, self.y - rhs.y, self.z - rhs.z)
    }
}

/// Unit quaternion `(x, y, z, w)` matching `System.Numerics.Quaternion`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Quat {
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub w: f32,
}

impl Default for Quat {
    fn default() -> Self {
        Self::IDENTITY
    }
}

impl Quat {
    pub const IDENTITY: Self = Self {
        x: 0.0,
        y: 0.0,
        z: 0.0,
        w: 1.0,
    };

    #[inline]
    pub const fn new(x: f32, y: f32, z: f32, w: f32) -> Self {
        Self { x, y, z, w }
    }

    #[inline]
    pub fn normalize(self) -> Self {
        let len_sq = self.x * self.x + self.y * self.y + self.z * self.z + self.w * self.w;
        let len = len_sq.sqrt();
        if len > 0.0 && len.is_finite() {
            let inv = 1.0 / len;
            Self::new(self.x * inv, self.y * inv, self.z * inv, self.w * inv)
        } else {
            Self::IDENTITY
        }
    }

    /// Extract the rotation quaternion from the upper-left 3x3 block of a row-vector [`Mat4`]
    /// (matches `System.Numerics.Quaternion.CreateFromRotationMatrix`).
    pub fn from_rotation_matrix(m: &Mat4) -> Self {
        let a = &m.0;
        let trace = a[0][0] + a[1][1] + a[2][2];
        if trace > 0.0 {
            let s = (trace + 1.0).sqrt();
            let inv = 0.5 / s;
            Self::new(
                (a[1][2] - a[2][1]) * inv,
                (a[2][0] - a[0][2]) * inv,
                (a[0][1] - a[1][0]) * inv,
                s * 0.5,
            )
            .normalize()
        } else if a[0][0] >= a[1][1] && a[0][0] >= a[2][2] {
            let s = (1.0 + a[0][0] - a[1][1] - a[2][2]).sqrt();
            let inv = 0.5 / s;
            Self::new(
                0.5 * s,
                (a[0][1] + a[1][0]) * inv,
                (a[0][2] + a[2][0]) * inv,
                (a[1][2] - a[2][1]) * inv,
            )
            .normalize()
        } else if a[1][1] > a[2][2] {
            let s = (1.0 + a[1][1] - a[0][0] - a[2][2]).sqrt();
            let inv = 0.5 / s;
            Self::new(
                (a[1][0] + a[0][1]) * inv,
                0.5 * s,
                (a[2][1] + a[1][2]) * inv,
                (a[2][0] - a[0][2]) * inv,
            )
            .normalize()
        } else {
            let s = (1.0 + a[2][2] - a[0][0] - a[1][1]).sqrt();
            let inv = 0.5 / s;
            Self::new(
                (a[2][0] + a[0][2]) * inv,
                (a[2][1] + a[1][2]) * inv,
                0.5 * s,
                (a[0][1] - a[1][0]) * inv,
            )
            .normalize()
        }
    }

    /// Shortest-path spherical linear interpolation matching `System.Numerics.Quaternion.Slerp`.
    pub fn slerp(from: Self, to: Self, t: f32) -> Self {
        let a = from.normalize();
        let mut b = to.normalize();
        let mut dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
        if dot < 0.0 {
            dot = -dot;
            b = Self::new(-b.x, -b.y, -b.z, -b.w);
        }
        let (s0, s1) = if dot > 0.999_999 {
            (1.0 - t, t)
        } else {
            let omega = dot.clamp(-1.0, 1.0).acos();
            let inv_sin = 1.0 / omega.sin();
            (
                ((1.0 - t) * omega).sin() * inv_sin,
                (t * omega).sin() * inv_sin,
            )
        };
        Self::new(
            s0 * a.x + s1 * b.x,
            s0 * a.y + s1 * b.y,
            s0 * a.z + s1 * b.z,
            s0 * a.w + s1 * b.w,
        )
        .normalize()
    }
}

/// Row-vector 4x4 transform matrix (`System.Numerics.Matrix4x4` layout).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Mat4(pub [[f32; 4]; 4]);

impl Default for Mat4 {
    fn default() -> Self {
        Self::IDENTITY
    }
}

impl Mat4 {
    pub const IDENTITY: Self = Self([
        [1.0, 0.0, 0.0, 0.0],
        [0.0, 1.0, 0.0, 0.0],
        [0.0, 0.0, 1.0, 0.0],
        [0.0, 0.0, 0.0, 1.0],
    ]);

    /// Convert OpenVR `HmdMatrix34_t` into row-vector `Mat4` (matches `MathUtils.ToMatrix4X4`).
    pub const fn from_hmd_matrix34(m: &HmdMatrix34) -> Self {
        Self([
            [m[0][0], m[1][0], m[2][0], 0.0],
            [m[0][1], m[1][1], m[2][1], 0.0],
            [m[0][2], m[1][2], m[2][2], 0.0],
            [m[0][3], m[1][3], m[2][3], 1.0],
        ])
    }

    /// Convert row-vector `Mat4` into OpenVR `HmdMatrix34_t` (matches `MathUtils.ToHmdMatrix34_t`).
    pub const fn to_hmd_matrix34(&self) -> HmdMatrix34 {
        let a = &self.0;
        [
            [a[0][0], a[1][0], a[2][0], a[3][0]],
            [a[0][1], a[1][1], a[2][1], a[3][1]],
            [a[0][2], a[1][2], a[2][2], a[3][2]],
        ]
    }

    #[inline]
    pub const fn from_translation(x: f32, y: f32, z: f32) -> Self {
        Self([
            [1.0, 0.0, 0.0, 0.0],
            [0.0, 1.0, 0.0, 0.0],
            [0.0, 0.0, 1.0, 0.0],
            [x, y, z, 1.0],
        ])
    }

    #[inline]
    pub const fn from_translation_vec(v: Vec3) -> Self {
        Self::from_translation(v.x, v.y, v.z)
    }

    /// Right-handed rotation around X in row-vector form (`System.Numerics.Matrix4x4.CreateRotationX`).
    #[inline]
    pub fn from_rotation_x(radians: f32) -> Self {
        let (s, c) = radians.sin_cos();
        Self([
            [1.0, 0.0, 0.0, 0.0],
            [0.0, c, s, 0.0],
            [0.0, -s, c, 0.0],
            [0.0, 0.0, 0.0, 1.0],
        ])
    }

    /// Right-handed rotation around Y in row-vector form (`System.Numerics.Matrix4x4.CreateRotationY`).
    #[inline]
    pub fn from_rotation_y(radians: f32) -> Self {
        let (s, c) = radians.sin_cos();
        Self([
            [c, 0.0, -s, 0.0],
            [0.0, 1.0, 0.0, 0.0],
            [s, 0.0, c, 0.0],
            [0.0, 0.0, 0.0, 1.0],
        ])
    }

    /// Right-handed rotation around Z in row-vector form (`System.Numerics.Matrix4x4.CreateRotationZ`).
    #[inline]
    pub fn from_rotation_z(radians: f32) -> Self {
        let (s, c) = radians.sin_cos();
        Self([
            [c, s, 0.0, 0.0],
            [-s, c, 0.0, 0.0],
            [0.0, 0.0, 1.0, 0.0],
            [0.0, 0.0, 0.0, 1.0],
        ])
    }

    /// Build a row-vector rotation matrix from a quaternion (`System.Numerics.Matrix4x4.CreateFromQuaternion`).
    pub fn from_quaternion(q: Quat) -> Self {
        let q = q.normalize();
        let xx = q.x * q.x;
        let yy = q.y * q.y;
        let zz = q.z * q.z;
        let xy = q.x * q.y;
        let wz = q.w * q.z;
        let xz = q.x * q.z;
        let wy = q.w * q.y;
        let yz = q.y * q.z;
        let wx = q.w * q.x;
        Self([
            [1.0 - 2.0 * (yy + zz), 2.0 * (xy + wz), 2.0 * (xz - wy), 0.0],
            [2.0 * (xy - wz), 1.0 - 2.0 * (xx + zz), 2.0 * (yz + wx), 0.0],
            [2.0 * (xz + wy), 2.0 * (yz - wx), 1.0 - 2.0 * (xx + yy), 0.0],
            [0.0, 0.0, 0.0, 1.0],
        ])
    }

    #[inline]
    pub const fn translation(&self) -> Vec3 {
        Vec3::new(self.0[3][0], self.0[3][1], self.0[3][2])
    }

    #[inline]
    pub const fn with_translation(mut self, translation: Vec3) -> Self {
        self.0[3][0] = translation.x;
        self.0[3][1] = translation.y;
        self.0[3][2] = translation.z;
        self
    }

    pub fn mul_mat(&self, rhs: &Self) -> Self {
        let mut out = [[0.0f32; 4]; 4];
        for r in 0..4 {
            for c in 0..4 {
                out[r][c] = self.0[r][0] * rhs.0[0][c]
                    + self.0[r][1] * rhs.0[1][c]
                    + self.0[r][2] * rhs.0[2][c]
                    + self.0[r][3] * rhs.0[3][c];
            }
        }
        Self(out)
    }

    /// Forward `-Z` unit direction of this transform (`MathUtils.GetDirectionNormal`).
    pub fn direction_normal(&self) -> Vec3 {
        let rotation = Self::from_quaternion(Quat::from_rotation_matrix(self));
        let offset = Self::from_translation(0.0, 0.0, -1.0);
        (offset * rotation).translation().normalize()
    }
}

impl Mul for Mat4 {
    type Output = Self;

    #[inline]
    fn mul(self, rhs: Self) -> Self::Output {
        self.mul_mat(&rhs)
    }
}

/// Quadratic ease-in (`EasingFunctions.InQuad`).
#[inline]
pub fn in_quad(t: f32) -> f32 {
    t * t
}

/// Linear interpolation (`MathUtils.Lerp`).
#[inline]
pub fn lerp(v1: f32, v2: f32, t: f32) -> f32 {
    v1 + (v2 - v1) * t
}

/// Clamped linear interpolation (`MathUtils.LerpClamped`).
#[inline]
pub fn lerp_clamped(v1: f32, v2: f32, t: f32) -> f32 {
    lerp(v1, v2, t.clamp(0.0, 1.0))
}

/// Clamped inverse linear interpolation (`MathUtils.InvLerpClamped`).
#[inline]
pub fn inv_lerp_clamped(v1: f32, v2: f32, v: f32) -> f32 {
    if (v2 - v1).abs() <= f32::EPSILON {
        return if v >= v2 { 1.0 } else { 0.0 };
    }
    let (lo, hi) = if v1 <= v2 { (v1, v2) } else { (v2, v1) };
    let clamped = v.clamp(lo, hi);
    ((clamped - v1) / (v2 - v1)).clamp(0.0, 1.0)
}

/// Interpolate two rigid transforms without shear: slerps rotation, lerps translation,
/// drops scale (matches `MathUtils.LerpRigid`).
pub fn lerp_rigid(current: Mat4, target: Mat4, t: f32) -> Mat4 {
    let rotation = Quat::slerp(
        Quat::from_rotation_matrix(&current),
        Quat::from_rotation_matrix(&target),
        t,
    );
    let translation = current.translation().lerp(target.translation(), t);
    Mat4::from_quaternion(rotation).with_translation(translation)
}

/// Target standing transform for the floating dashboard overlay
/// (matches `DashboardOverlay.cs::GetTargetTransform`).
///
/// When `hand_opt` is present, places the dashboard at `(0, 0.15, -0.2)` in head-rotation space
/// anchored at the hand's translation. Without a tracked hand, places it `0.55m` directly in front
/// of the head.
pub fn dashboard_target_transform(
    head: &HmdMatrix34,
    hand_opt: Option<&HmdMatrix34>,
) -> HmdMatrix34 {
    let head_mat = Mat4::from_hmd_matrix34(head);
    let result = match hand_opt {
        Some(hand) => {
            let hand_mat = Mat4::from_hmd_matrix34(hand);
            let pos_offset = Mat4::from_translation(0.0, 0.15, -0.2);
            let head_rotation = Mat4::from_quaternion(Quat::from_rotation_matrix(&head_mat));
            let hand_position = Mat4::from_translation_vec(hand_mat.translation());
            pos_offset * head_rotation * hand_position
        }
        None => {
            let offset = Mat4::from_translation(0.0, 0.0, -0.55);
            offset * head_mat
        }
    };
    result.to_hmd_matrix34()
}

/// Target standing transform for the notification overlay
/// (matches `NotificationOverlay.cs::UpdatePosition`).
pub fn notification_target_transform(head: &HmdMatrix34) -> HmdMatrix34 {
    let head_mat = Mat4::from_hmd_matrix34(head);
    let offset =
        Mat4::from_rotation_x((-15.0f32).to_radians()) * Mat4::from_translation(0.0, -0.125, -0.55);
    (offset * head_mat).to_hmd_matrix34()
}

/// Target standing transform for the startup splash overlay
/// (matches `SplashOverlay.cs::UpdatePosition`).
pub fn splash_target_transform(head: &HmdMatrix34) -> HmdMatrix34 {
    let head_mat = Mat4::from_hmd_matrix34(head);
    (Mat4::from_translation(0.0, 0.0, -0.55) * head_mat).to_hmd_matrix34()
}

/// Tooltip standing transform offset slightly above and in front of a dashboard pointer hit
/// (matches `TooltipOverlay.cs::SetTransform`).
pub fn tooltip_transform(hit_transform: &HmdMatrix34) -> HmdMatrix34 {
    let hit = Mat4::from_hmd_matrix34(hit_transform);
    (Mat4::from_translation(0.0, 0.025, 0.004) * hit).to_hmd_matrix34()
}

/// Distance-scaled tooltip width in meters (`TooltipOverlay.cs::UpdatePosition`).
pub fn tooltip_width_meters(head: &HmdMatrix34, target: &HmdMatrix34) -> f32 {
    let head_pos = Mat4::from_hmd_matrix34(head).translation();
    let target_pos = Mat4::from_hmd_matrix34(target).translation();
    0.35 * head_pos.distance(target_pos)
}

/// Pointer dot transform offset 2mm in front of a dashboard intersection hit
/// (matches `OverlayPointer.cs`).
pub fn pointer_dot_transform(hit_transform: &HmdMatrix34) -> HmdMatrix34 {
    let hit = Mat4::from_hmd_matrix34(hit_transform);
    (Mat4::from_translation(0.0, 0.0, 0.002) * hit).to_hmd_matrix34()
}

/// Head-relative transform for the microphone mute indicator
/// (matches `MicMuteIndicatorOverlay.cs::VRC_MIC_ICON_TRANSLATION * CreateTranslation(-0.08, 0, 0)`).
pub fn mic_mute_transform() -> HmdMatrix34 {
    let vrc_mic_icon = Mat4::from_translation(-0.48, -0.405, -1.15);
    let offset = Mat4::from_translation(-0.08, 0.0, 0.0);
    (vrc_mic_icon * offset).to_hmd_matrix34()
}

#[cfg(test)]
mod tests {
    use std::f32::consts::{FRAC_PI_2, PI};

    use super::*;

    fn approx(a: f32, b: f32) -> bool {
        (a - b).abs() < 1e-4
    }

    fn assert_mat34_approx(a: &HmdMatrix34, b: &HmdMatrix34) {
        for r in 0..3 {
            for c in 0..4 {
                assert!(
                    approx(a[r][c], b[r][c]),
                    "mismatch at [{r}][{c}]: {} vs {}",
                    a[r][c],
                    b[r][c]
                );
            }
        }
    }

    fn assert_orthonormal(m: &Mat4) {
        let rows = [
            Vec3::new(m.0[0][0], m.0[0][1], m.0[0][2]),
            Vec3::new(m.0[1][0], m.0[1][1], m.0[1][2]),
            Vec3::new(m.0[2][0], m.0[2][1], m.0[2][2]),
        ];
        for (i, row) in rows.iter().enumerate() {
            assert!(approx(row.length(), 1.0), "row {i} length {}", row.length());
            for (j, other) in rows.iter().enumerate() {
                if i != j {
                    assert!(
                        approx(row.dot(*other), 0.0),
                        "rows {i},{j} dot {}",
                        row.dot(*other)
                    );
                }
            }
        }
    }

    #[test]
    fn hmd_matrix34_round_trip_matches_csharp_transpose() {
        let hmd: HmdMatrix34 = [
            [1.0, 2.0, 3.0, 4.0],
            [5.0, 6.0, 7.0, 8.0],
            [9.0, 10.0, 11.0, 12.0],
        ];
        let mat = Mat4::from_hmd_matrix34(&hmd);
        assert_eq!(mat.0[0], [1.0, 5.0, 9.0, 0.0]);
        assert_eq!(mat.0[1], [2.0, 6.0, 10.0, 0.0]);
        assert_eq!(mat.0[2], [3.0, 7.0, 11.0, 0.0]);
        assert_eq!(mat.0[3], [4.0, 8.0, 12.0, 1.0]);
        assert_eq!(mat.to_hmd_matrix34(), hmd);
    }

    #[test]
    fn quaternion_round_trip_handles_all_principal_rotations_and_180_degrees() {
        let cases = [
            Mat4::IDENTITY,
            Mat4::from_rotation_x(0.7),
            Mat4::from_rotation_y(-1.1),
            Mat4::from_rotation_z(2.2),
            Mat4::from_rotation_x(PI),
            Mat4::from_rotation_y(PI),
            Mat4::from_rotation_z(PI),
            Mat4::from_rotation_x(0.4) * Mat4::from_rotation_y(-0.8) * Mat4::from_rotation_z(1.2),
        ];
        for rot in cases {
            let q = Quat::from_rotation_matrix(&rot);
            let rebuilt = Mat4::from_quaternion(q);
            assert_mat34_approx(&rot.to_hmd_matrix34(), &rebuilt.to_hmd_matrix34());
        }
    }

    #[test]
    fn lerp_rigid_slerps_rotation_without_shear_and_lerps_translation() {
        let from = Mat4::from_translation(1.0, 2.0, 3.0);
        let to = Mat4::from_rotation_y(FRAC_PI_2).with_translation(Vec3::new(3.0, 6.0, -1.0));
        let mid = lerp_rigid(from, to, 0.5);

        assert_orthonormal(&mid);
        let t = mid.translation();
        assert!(approx(t.x, 2.0) && approx(t.y, 4.0) && approx(t.z, 1.0));

        let expected_rot = Mat4::from_rotation_y(FRAC_PI_2 * 0.5);
        for r in 0..3 {
            for c in 0..3 {
                assert!(approx(mid.0[r][c], expected_rot.0[r][c]));
            }
        }
    }

    #[test]
    fn easing_and_inv_lerp_clamped_match_bounds_and_curves() {
        assert!(approx(in_quad(0.0), 0.0));
        assert!(approx(in_quad(0.5), 0.25));
        assert!(approx(in_quad(1.0), 1.0));

        assert!(approx(inv_lerp_clamped(3500.0, 6000.0, 1000.0), 0.0));
        assert!(approx(inv_lerp_clamped(3500.0, 6000.0, 3500.0), 0.0));
        assert!(approx(inv_lerp_clamped(3500.0, 6000.0, 4750.0), 0.5));
        assert!(approx(inv_lerp_clamped(3500.0, 6000.0, 6000.0), 1.0));
        assert!(approx(inv_lerp_clamped(3500.0, 6000.0, 9000.0), 1.0));
        assert!(approx(inv_lerp_clamped(5.0, 5.0, 5.0), 1.0));
    }

    #[test]
    fn dashboard_target_transform_without_hand_places_in_front_of_head() {
        // Head rotated 90 deg CCW around +Y (looking toward -X, so head -Z is world -X).
        let head = Mat4::from_rotation_y(FRAC_PI_2)
            .with_translation(Vec3::new(1.0, 1.7, 2.0))
            .to_hmd_matrix34();
        let target = dashboard_target_transform(&head, None);
        let pos = Mat4::from_hmd_matrix34(&target).translation();
        // Row3 of Ry(+90 deg) is [sin(90), 0, cos(90)] = [1, 0, 0] (+Z axis is world +X).
        // So local (0, 0, -0.55) translates by -0.55 * (+X) = (-0.55, 0, 0).
        assert!(approx(pos.x, 0.45));
        assert!(approx(pos.y, 1.7));
        assert!(approx(pos.z, 2.0));
    }

    #[test]
    fn dashboard_target_transform_with_hand_uses_hand_position_and_head_orientation() {
        let head = Mat4::from_rotation_y(FRAC_PI_2)
            .with_translation(Vec3::new(0.0, 1.7, 0.0))
            .to_hmd_matrix34();
        let hand = Mat4::from_rotation_x(1.2)
            .with_translation(Vec3::new(0.5, 1.0, -0.3))
            .to_hmd_matrix34();
        let target = dashboard_target_transform(&head, Some(&hand));
        let target_mat = Mat4::from_hmd_matrix34(&target);
        // Offset (0, 0.15, -0.2) rotated by head Ry(+90 deg) -> (-0.2, 0.15, 0), added to hand pos.
        let pos = target_mat.translation();
        assert!(approx(pos.x, 0.3));
        assert!(approx(pos.y, 1.15));
        assert!(approx(pos.z, -0.3));
        // Orientation must match head orientation, ignoring hand pitch.
        let head_rot = Mat4::from_rotation_y(FRAC_PI_2);
        for r in 0..3 {
            for c in 0..3 {
                assert!(approx(target_mat.0[r][c], head_rot.0[r][c]));
            }
        }
    }

    #[test]
    fn notification_target_transform_tilts_upward_toward_viewer_below_eye_level() {
        let head = Mat4::from_translation(0.0, 1.6, 0.0).to_hmd_matrix34();
        let target = notification_target_transform(&head);
        let mat = Mat4::from_hmd_matrix34(&target);
        assert_orthonormal(&mat);
        let pos = mat.translation();
        assert!(approx(pos.x, 0.0));
        assert!(approx(pos.y, 1.475));
        assert!(approx(pos.z, -0.55));
        // Front face normal (+Z column in HmdMatrix34 = row 2 in Mat4) tilts upward (+Y > 0).
        let angle = 15.0f32.to_radians();
        assert!(approx(mat.0[2][1], angle.sin()));
        assert!(approx(mat.0[2][2], angle.cos()));
    }

    #[test]
    fn tooltip_and_mic_mute_transforms_match_csharp_offsets() {
        let hit = Mat4::from_translation(0.2, 1.2, -0.6).to_hmd_matrix34();
        let tip = tooltip_transform(&hit);
        let tip_pos = Mat4::from_hmd_matrix34(&tip).translation();
        assert!(approx(tip_pos.x, 0.2));
        assert!(approx(tip_pos.y, 1.225));
        assert!(approx(tip_pos.z, -0.596));

        let head = Mat4::from_translation(0.2, 1.225, 0.404).to_hmd_matrix34();
        assert!(approx(tooltip_width_meters(&head, &tip), 0.35));

        let mic = mic_mute_transform();
        let mic_mat = Mat4::from_hmd_matrix34(&mic);
        let mic_pos = mic_mat.translation();
        assert!(approx(mic_pos.x, -0.56));
        assert!(approx(mic_pos.y, -0.405));
        assert!(approx(mic_pos.z, -1.15));
        assert_mat34_approx(
            &mic,
            &Mat4::from_translation(-0.56, -0.405, -1.15).to_hmd_matrix34(),
        );
    }
}
