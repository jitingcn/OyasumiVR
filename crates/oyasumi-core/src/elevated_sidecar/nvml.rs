use log::error;

use super::SIDECAR_GRPC_CLIENT;
use super::super::grpc::models::elevated_sidecar::{
    Empty, NvmlDevice, NvmlPowerManagementLimitRequest, NvmlSetPowerManagementLimitError,
    NvmlStatus,
};

pub async fn nvml_status() -> NvmlStatus {
    let mut client_guard = SIDECAR_GRPC_CLIENT.lock().await;
    let Some(client) = client_guard.as_mut() else {
        return NvmlStatus::SidecarUnavailable;
    };
    let response = match client.get_nvml_status(tonic::Request::new(Empty {})).await {
        Ok(response) => response.into_inner(),
        Err(e) => {
            error!("[Core] Could not get the current NVML status: {e}");
            return NvmlStatus::SidecarUnavailable;
        }
    };
    NvmlStatus::try_from(response.status).unwrap_or(NvmlStatus::UnknownError)
}

pub async fn nvml_get_devices() -> Vec<NvmlDevice> {
    let mut client_guard = SIDECAR_GRPC_CLIENT.lock().await;
    let Some(client) = client_guard.as_mut() else {
        return Vec::new();
    };
    match client.get_nvml_devices(tonic::Request::new(Empty {})).await {
        Ok(response) => response.into_inner().devices,
        Err(_) => Vec::new(),
    }
}

pub async fn nvml_set_power_management_limit(
    uuid: String,
    power_limit: u32,
) -> Result<(), NvmlSetPowerManagementLimitError> {
    let mut client_guard = SIDECAR_GRPC_CLIENT.lock().await;
    let Some(client) = client_guard.as_mut() else {
        error!("[Core] Could not set the NVML power management limit: the sidecar is not running");
        return Err(NvmlSetPowerManagementLimitError::UnknownError);
    };
    let response = match client
        .set_nvml_power_management_limit(tonic::Request::new(NvmlPowerManagementLimitRequest {
            uuid,
            power_limit,
        }))
        .await
    {
        Ok(response) => response.into_inner(),
        Err(e) => {
            error!("[Core] Could not set the NVML power management limit: {e}");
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
