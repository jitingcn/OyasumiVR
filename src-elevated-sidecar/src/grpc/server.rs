use crate::Models::PingResponse;
use crate::{afterburner, nvml, rtss};
use log::info;
use std::time::Duration;

use super::oyasumi_elevated_sidecar::{
    oyasumi_elevated_sidecar_server::OyasumiElevatedSidecar, Empty, NvmlDevicesResponse,
    NvmlGpuLockedClocksRequest, NvmlGpuLockedClocksResponse, NvmlPowerManagementLimitRequest,
    NvmlPowerManagementLimitResponse, NvmlResetGpuLockedClocksRequest, NvmlStatusResponse,
    RemovePrivilegedLauncherResponse, RtssGetFrameLimitRequest, RtssGetFrameLimitResponse,
    RtssSetFrameLimitRequest, RtssSetFrameLimitResponse, RtssStatusRequest, RtssStatusResponse,
    SetErrorReportingEnabledRequest, SetMsiAfterburnerProfileRequest,
    SetMsiAfterburnerProfileResponse,
};
use tonic::{Request, Response, Status};

async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> T + Send + 'static,
) -> Result<T, Status> {
    tokio::task::spawn_blocking(task)
        .await
        .map_err(|e| Status::internal(format!("sidecar task failed: {e}")))
}

#[derive(Debug, Default)]
pub struct OyasumiElevatedSidecarServerImpl {}

#[tonic::async_trait]
impl OyasumiElevatedSidecar for OyasumiElevatedSidecarServerImpl {
    async fn ping(&self, _: Request<Empty>) -> Result<Response<PingResponse>, Status> {
        Ok(Response::new(PingResponse {
            pid: std::process::id(),
        }))
    }

    async fn request_stop(&self, _: Request<Empty>) -> Result<Response<Empty>, Status> {
        info!("Received request to stop");
        tokio::spawn(async {
            info!("Stopping...");
            tokio::time::sleep(Duration::from_millis(500)).await;
            std::process::exit(0);
        });
        Ok(Response::new(Empty {}))
    }

    async fn remove_privileged_launcher(
        &self,
        _: Request<Empty>,
    ) -> Result<Response<RemovePrivilegedLauncherResponse>, Status> {
        let disposition = blocking(crate::cleanup::remove_privileged_launcher)
            .await?
            .map_err(Status::internal)?;
        match disposition {
            crate::cleanup::CleanupDisposition::RemoveInstallation { .. } => {
                info!("Scheduled privileged launcher removal")
            }
            crate::cleanup::CleanupDisposition::RetainInstallation => {
                info!("Removed the scheduled task and retained the shared launcher")
            }
        }
        Ok(Response::new(RemovePrivilegedLauncherResponse {
            installation_retained: disposition
                == crate::cleanup::CleanupDisposition::RetainInstallation,
            cleanup_process_id: match disposition {
                crate::cleanup::CleanupDisposition::RemoveInstallation { process_id } => process_id,
                crate::cleanup::CleanupDisposition::RetainInstallation => 0,
            },
        }))
    }

    async fn set_error_reporting_enabled(
        &self,
        request: Request<SetErrorReportingEnabledRequest>,
    ) -> Result<Response<Empty>, Status> {
        crate::set_error_reporting_enabled(request.into_inner().enabled);
        Ok(Response::new(Empty {}))
    }

    async fn get_nvml_status(
        &self,
        _: Request<Empty>,
    ) -> Result<Response<NvmlStatusResponse>, Status> {
        let status = blocking(nvml::nvml_status).await?;
        Ok(Response::new(NvmlStatusResponse {
            status: status.into(),
        }))
    }

    async fn get_nvml_devices(
        &self,
        _: Request<Empty>,
    ) -> Result<Response<NvmlDevicesResponse>, Status> {
        let devices = blocking(nvml::nvml_get_devices).await?;
        Ok(Response::new(NvmlDevicesResponse { devices }))
    }

    async fn set_nvml_power_management_limit(
        &self,
        request: Request<NvmlPowerManagementLimitRequest>,
    ) -> Result<Response<NvmlPowerManagementLimitResponse>, Status> {
        let request = request.into_inner();
        let result = blocking(move || {
            nvml::nvml_set_power_management_limit(request.uuid, request.power_limit)
        })
        .await?;
        let success = result.is_ok();
        let error = result.err();
        Ok(Response::new(NvmlPowerManagementLimitResponse {
            success,
            error: error.map(|e| e.into()),
        }))
    }

    async fn set_msi_afterburner_profile(
        &self,
        request: Request<SetMsiAfterburnerProfileRequest>,
    ) -> Result<Response<SetMsiAfterburnerProfileResponse>, Status> {
        let request = request.into_inner();
        let result = blocking(move || {
            afterburner::set_afterburner_profile(request.executable_path, request.profile)
        })
        .await?;
        let success = result.is_ok();
        let error = result.err();
        Ok(Response::new(SetMsiAfterburnerProfileResponse {
            success,
            error: error.map(|e| e.into()),
        }))
    }

    async fn set_nvml_gpu_locked_clocks(
        &self,
        request: Request<NvmlGpuLockedClocksRequest>,
    ) -> Result<Response<NvmlGpuLockedClocksResponse>, Status> {
        let request = request.into_inner();
        let result = blocking(move || {
            nvml::nvml_set_gpu_locked_clocks(
                request.uuid,
                request.min_clock_mhz,
                request.max_clock_mhz,
            )
        })
        .await?;
        let success = result.is_ok();
        let error = result.err();
        Ok(Response::new(NvmlGpuLockedClocksResponse {
            success,
            error: error.map(|e| e.into()),
        }))
    }

    async fn reset_nvml_gpu_locked_clocks(
        &self,
        request: Request<NvmlResetGpuLockedClocksRequest>,
    ) -> Result<Response<NvmlGpuLockedClocksResponse>, Status> {
        let request = request.into_inner();
        let result = blocking(move || nvml::nvml_reset_gpu_locked_clocks(request.uuid)).await?;
        let success = result.is_ok();
        let error = result.err();
        Ok(Response::new(NvmlGpuLockedClocksResponse {
            success,
            error: error.map(|e| e.into()),
        }))
    }

    async fn get_rtss_status(
        &self,
        request: Request<RtssStatusRequest>,
    ) -> Result<Response<RtssStatusResponse>, Status> {
        let request = request.into_inner();
        let probe = blocking(move || rtss::get_rtss_status(&request.install_path)).await?;
        Ok(Response::new(RtssStatusResponse {
            status: probe.status.into(),
            resolved_path: probe.resolved_path,
            running: probe.running,
        }))
    }

    async fn start_rtss(
        &self,
        request: Request<RtssStatusRequest>,
    ) -> Result<Response<RtssStatusResponse>, Status> {
        let request = request.into_inner();
        let probe = blocking(move || rtss::start_rtss(&request.install_path)).await?;
        Ok(Response::new(RtssStatusResponse {
            status: probe.status.into(),
            resolved_path: probe.resolved_path,
            running: probe.running,
        }))
    }

    async fn get_rtss_frame_limit(
        &self,
        request: Request<RtssGetFrameLimitRequest>,
    ) -> Result<Response<RtssGetFrameLimitResponse>, Status> {
        let request = request.into_inner();
        let result =
            blocking(move || rtss::get_rtss_frame_limit(&request.install_path, &request.profile))
                .await?;
        match result {
            Ok(framerate_limit) => Ok(Response::new(RtssGetFrameLimitResponse {
                success: true,
                framerate_limit,
                error: None,
            })),
            Err(err) => Ok(Response::new(RtssGetFrameLimitResponse {
                success: false,
                framerate_limit: 0,
                error: Some(err.into()),
            })),
        }
    }

    async fn set_rtss_frame_limit(
        &self,
        request: Request<RtssSetFrameLimitRequest>,
    ) -> Result<Response<RtssSetFrameLimitResponse>, Status> {
        let request = request.into_inner();
        let result = blocking(move || {
            rtss::set_rtss_frame_limit(
                &request.install_path,
                &request.profile,
                request.framerate_limit,
            )
        })
        .await?;
        match result {
            Ok(()) => Ok(Response::new(RtssSetFrameLimitResponse {
                success: true,
                error: None,
            })),
            Err(err) => Ok(Response::new(RtssSetFrameLimitResponse {
                success: false,
                error: Some(err.into()),
            })),
        }
    }
}
