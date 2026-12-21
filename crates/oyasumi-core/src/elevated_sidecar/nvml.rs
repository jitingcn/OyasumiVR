use std::time::Duration;

use log::error;
use tonic::transport::Channel;

use super::super::grpc::models::elevated_sidecar::{
    Empty, NvmlDevice, NvmlGpuLockedClocksRequest, NvmlPowerManagementLimitRequest,
    NvmlResetGpuLockedClocksRequest, NvmlSetGpuLockedClocksError, NvmlSetPowerManagementLimitError,
    NvmlStatus, oyasumi_elevated_sidecar_client::OyasumiElevatedSidecarClient,
};
use super::SIDECAR_GRPC_CLIENT;

const SIDECAR_RPC_TIMEOUT: Duration = Duration::from_secs(5);

async fn sidecar_client() -> Option<OyasumiElevatedSidecarClient<Channel>> {
    SIDECAR_GRPC_CLIENT.lock().await.clone()
}

pub async fn nvml_status() -> NvmlStatus {
    let Some(mut client) = sidecar_client().await else {
        return NvmlStatus::SidecarUnavailable;
    };
    let response = match tokio::time::timeout(
        SIDECAR_RPC_TIMEOUT,
        client.get_nvml_status(tonic::Request::new(Empty {})),
    )
    .await
    {
        Ok(Ok(response)) => response.into_inner(),
        Ok(Err(e)) => {
            error!("[Core] Could not get the current NVML status: {e}");
            return NvmlStatus::SidecarUnavailable;
        }
        Err(_) => {
            error!("[Core] Timed out getting the current NVML status");
            return NvmlStatus::SidecarUnavailable;
        }
    };
    NvmlStatus::try_from(response.status).unwrap_or(NvmlStatus::UnknownError)
}

pub async fn nvml_get_devices() -> Result<Vec<NvmlDevice>, NvmlStatus> {
    let Some(mut client) = sidecar_client().await else {
        return Err(NvmlStatus::SidecarUnavailable);
    };
    match tokio::time::timeout(
        SIDECAR_RPC_TIMEOUT,
        client.get_nvml_devices(tonic::Request::new(Empty {})),
    )
    .await
    {
        Ok(Ok(response)) => Ok(response.into_inner().devices),
        Ok(Err(e)) => {
            error!("[Core] Could not get NVML devices: {e}");
            Err(NvmlStatus::SidecarUnavailable)
        }
        Err(_) => {
            error!("[Core] Timed out getting NVML devices");
            Err(NvmlStatus::SidecarUnavailable)
        }
    }
}

pub async fn nvml_set_power_management_limit(
    uuid: String,
    power_limit: u32,
) -> Result<(), NvmlSetPowerManagementLimitError> {
    let Some(mut client) = sidecar_client().await else {
        error!("[Core] Could not set the NVML power management limit: the sidecar is not running");
        return Err(NvmlSetPowerManagementLimitError::UnknownError);
    };
    let response = match tokio::time::timeout(
        SIDECAR_RPC_TIMEOUT,
        client.set_nvml_power_management_limit(tonic::Request::new(
            NvmlPowerManagementLimitRequest { uuid, power_limit },
        )),
    )
    .await
    {
        Ok(Ok(response)) => response.into_inner(),
        Ok(Err(e)) => {
            error!("[Core] Could not set the NVML power management limit: {e}");
            return Err(NvmlSetPowerManagementLimitError::UnknownError);
        }
        Err(_) => {
            error!("[Core] Timed out setting the NVML power management limit");
            return Err(NvmlSetPowerManagementLimitError::UnknownError);
        }
    };
    if response.success {
        Ok(())
    } else {
        error!(
            "[Core] Could not set NVML power management limit: {:?}",
            response.error
        );
        match response.error {
            None => Err(NvmlSetPowerManagementLimitError::UnknownError),
            Some(e) => Err(NvmlSetPowerManagementLimitError::try_from(e)
                .unwrap_or(NvmlSetPowerManagementLimitError::UnknownError)),
        }
    }
}

pub async fn nvml_set_gpu_locked_clocks(
    uuid: String,
    min_clock_mhz: u32,
    max_clock_mhz: u32,
) -> Result<(), NvmlSetGpuLockedClocksError> {
    let Some(mut client) = sidecar_client().await else {
        error!("[Core] Could not lock GPU clocks: the sidecar is not running");
        return Err(NvmlSetGpuLockedClocksError::SidecarUnavailable);
    };
    let response = match tokio::time::timeout(
        SIDECAR_RPC_TIMEOUT,
        client.set_nvml_gpu_locked_clocks(tonic::Request::new(NvmlGpuLockedClocksRequest {
            uuid,
            min_clock_mhz,
            max_clock_mhz,
        })),
    )
    .await
    {
        Ok(Ok(response)) => response.into_inner(),
        Ok(Err(e)) => {
            error!("[Core] Could not lock GPU clocks: {e}");
            return Err(NvmlSetGpuLockedClocksError::SidecarUnavailable);
        }
        Err(_) => {
            error!("[Core] Timed out locking GPU clocks");
            return Err(NvmlSetGpuLockedClocksError::SidecarUnavailable);
        }
    };
    if response.success {
        Ok(())
    } else {
        error!("[Core] Could not lock GPU clocks: {:?}", response.error);
        match response.error {
            None => Err(NvmlSetGpuLockedClocksError::UnknownError),
            Some(e) => Err(NvmlSetGpuLockedClocksError::try_from(e)
                .unwrap_or(NvmlSetGpuLockedClocksError::UnknownError)),
        }
    }
}

pub async fn nvml_reset_gpu_locked_clocks(uuid: String) -> Result<(), NvmlSetGpuLockedClocksError> {
    let Some(mut client) = sidecar_client().await else {
        error!("[Core] Could not reset GPU locked clocks: the sidecar is not running");
        return Err(NvmlSetGpuLockedClocksError::SidecarUnavailable);
    };
    let response = match tokio::time::timeout(
        SIDECAR_RPC_TIMEOUT,
        client.reset_nvml_gpu_locked_clocks(tonic::Request::new(NvmlResetGpuLockedClocksRequest {
            uuid,
        })),
    )
    .await
    {
        Ok(Ok(response)) => response.into_inner(),
        Ok(Err(e)) => {
            error!("[Core] Could not reset GPU locked clocks: {e}");
            return Err(NvmlSetGpuLockedClocksError::SidecarUnavailable);
        }
        Err(_) => {
            error!("[Core] Timed out resetting GPU locked clocks");
            return Err(NvmlSetGpuLockedClocksError::SidecarUnavailable);
        }
    };
    if response.success {
        Ok(())
    } else {
        error!(
            "[Core] Could not reset GPU locked clocks: {:?}",
            response.error
        );
        match response.error {
            None => Err(NvmlSetGpuLockedClocksError::UnknownError),
            Some(e) => Err(NvmlSetGpuLockedClocksError::try_from(e)
                .unwrap_or(NvmlSetGpuLockedClocksError::UnknownError)),
        }
    }
}
