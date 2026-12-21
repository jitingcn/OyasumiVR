use std::time::Duration;

use log::error;
use tonic::transport::Channel;

use super::super::grpc::models::elevated_sidecar::{
    RtssGetFrameLimitRequest, RtssSetFrameLimitRequest, RtssStatus, RtssStatusRequest,
    oyasumi_elevated_sidecar_client::OyasumiElevatedSidecarClient,
};
use super::SIDECAR_GRPC_CLIENT;

const SIDECAR_RPC_TIMEOUT: Duration = Duration::from_secs(5);
const SIDECAR_START_RTSS_TIMEOUT: Duration = Duration::from_secs(10);

async fn sidecar_client() -> Option<OyasumiElevatedSidecarClient<Channel>> {
    SIDECAR_GRPC_CLIENT.lock().await.clone()
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RtssStatusInfo {
    pub status: RtssStatus,
    pub resolved_path: String,
    pub running: bool,
}

pub async fn rtss_get_status(install_path: String) -> RtssStatusInfo {
    let Some(mut client) = sidecar_client().await else {
        return RtssStatusInfo {
            status: RtssStatus::SidecarUnavailable,
            resolved_path: String::new(),
            running: false,
        };
    };
    let response = match tokio::time::timeout(
        SIDECAR_RPC_TIMEOUT,
        client.get_rtss_status(tonic::Request::new(RtssStatusRequest { install_path })),
    )
    .await
    {
        Ok(Ok(response)) => response.into_inner(),
        Ok(Err(e)) => {
            error!("[Core] Could not query RTSS status: {e}");
            return RtssStatusInfo {
                status: RtssStatus::SidecarUnavailable,
                resolved_path: String::new(),
                running: false,
            };
        }
        Err(_) => {
            error!("[Core] Timed out querying RTSS status");
            return RtssStatusInfo {
                status: RtssStatus::SidecarUnavailable,
                resolved_path: String::new(),
                running: false,
            };
        }
    };
    RtssStatusInfo {
        status: RtssStatus::try_from(response.status).unwrap_or(RtssStatus::UnknownError),
        resolved_path: response.resolved_path,
        running: response.running,
    }
}

pub async fn rtss_start(install_path: String) -> RtssStatusInfo {
    let Some(mut client) = sidecar_client().await else {
        return RtssStatusInfo {
            status: RtssStatus::SidecarUnavailable,
            resolved_path: String::new(),
            running: false,
        };
    };
    let response = match tokio::time::timeout(
        SIDECAR_START_RTSS_TIMEOUT,
        client.start_rtss(tonic::Request::new(RtssStatusRequest { install_path })),
    )
    .await
    {
        Ok(Ok(response)) => response.into_inner(),
        Ok(Err(e)) => {
            error!("[Core] Could not start RTSS: {e}");
            return RtssStatusInfo {
                status: RtssStatus::SidecarUnavailable,
                resolved_path: String::new(),
                running: false,
            };
        }
        Err(_) => {
            error!("[Core] Timed out starting RTSS");
            return RtssStatusInfo {
                status: RtssStatus::SidecarUnavailable,
                resolved_path: String::new(),
                running: false,
            };
        }
    };
    RtssStatusInfo {
        status: RtssStatus::try_from(response.status).unwrap_or(RtssStatus::UnknownError),
        resolved_path: response.resolved_path,
        running: response.running,
    }
}

pub async fn rtss_get_frame_limit(
    install_path: String,
    profile: String,
) -> Result<u32, RtssStatus> {
    let Some(mut client) = sidecar_client().await else {
        return Err(RtssStatus::SidecarUnavailable);
    };
    let response = match tokio::time::timeout(
        SIDECAR_RPC_TIMEOUT,
        client.get_rtss_frame_limit(tonic::Request::new(RtssGetFrameLimitRequest {
            install_path,
            profile,
        })),
    )
    .await
    {
        Ok(Ok(response)) => response.into_inner(),
        Ok(Err(e)) => {
            error!("[Core] Could not read RTSS frame limit: {e}");
            return Err(RtssStatus::SidecarUnavailable);
        }
        Err(_) => {
            error!("[Core] Timed out reading RTSS frame limit");
            return Err(RtssStatus::SidecarUnavailable);
        }
    };
    if response.success {
        Ok(response.framerate_limit)
    } else {
        Err(response
            .error
            .and_then(|code| RtssStatus::try_from(code).ok())
            .unwrap_or(RtssStatus::UnknownError))
    }
}

pub async fn rtss_set_frame_limit(
    install_path: String,
    profile: String,
    framerate_limit: u32,
) -> Result<(), RtssStatus> {
    let Some(mut client) = sidecar_client().await else {
        error!("[Core] Could not set RTSS frame limit: the sidecar is not running");
        return Err(RtssStatus::SidecarUnavailable);
    };
    let response = match tokio::time::timeout(
        SIDECAR_RPC_TIMEOUT,
        client.set_rtss_frame_limit(tonic::Request::new(RtssSetFrameLimitRequest {
            install_path,
            profile,
            framerate_limit,
        })),
    )
    .await
    {
        Ok(Ok(response)) => response.into_inner(),
        Ok(Err(e)) => {
            error!("[Core] Could not set RTSS frame limit: {e}");
            return Err(RtssStatus::SidecarUnavailable);
        }
        Err(_) => {
            error!("[Core] Timed out setting RTSS frame limit");
            return Err(RtssStatus::SidecarUnavailable);
        }
    };
    if response.success {
        Ok(())
    } else {
        let err = response
            .error
            .and_then(|code| RtssStatus::try_from(code).ok())
            .unwrap_or(RtssStatus::UnknownError);
        error!("[Core] Could not set RTSS frame limit: {err:?}");
        Err(err)
    }
}
