use super::events::{ADD_NOTIFICATION_EVENT, AddNotificationEvent};
use super::models::oyasumi_core::{
    AddNotificationRequest, AddNotificationResponse, ElevatedSidecarStartArgs, Empty, EventParams,
    HttpServerPort, OverlaySidecarStartArgs, event_params::EventData,
    oyasumi_core_server::OyasumiCore,
};
use log::error;
use tonic::{Request, Response, Status};

#[derive(Debug, Default)]
pub struct OyasumiCoreServerImpl {}

#[tonic::async_trait]
impl OyasumiCore for OyasumiCoreServerImpl {
    async fn on_overlay_sidecar_start(
        &self,
        _request: Request<OverlaySidecarStartArgs>,
    ) -> Result<Response<Empty>, Status> {
        Err(Status::unimplemented(
            "overlay sidecar is replaced by in-process overlays",
        ))
    }

    async fn on_elevated_sidecar_start(
        &self,
        request: Request<ElevatedSidecarStartArgs>,
    ) -> Result<Response<Empty>, Status> {
        match super::super::elevated_sidecar::handle_elevated_sidecar_start(request.get_ref()).await
        {
            Ok(()) => Ok(Response::new(Empty {})),
            Err(e) => {
                // a rejection is how an unrequested sidecar gets told to exit
                if e.is::<super::super::elevated_sidecar::SidecarRejected>() {
                    return Err(Status::failed_precondition(e.to_string()));
                }
                error!("[Core] Failed to handle elevated sidecar start: {e}");
                Err(Status::internal("Failed to handle elevated sidecar start"))
            }
        }
    }

    async fn send_event(&self, request: Request<EventParams>) -> Result<Response<Empty>, Status> {
        let request = request.get_ref();

        if let Some(data) = &request.event_data {
            match data {
                EventData::StringData(d) => {
                    crate::events::emit_event(request.event_name.as_str(), d);
                }
                EventData::BoolData(d) => {
                    crate::events::emit_event(request.event_name.as_str(), d);
                }
                EventData::JsonData(d) => {
                    crate::events::emit_event(request.event_name.as_str(), d);
                }
                EventData::IntData(d) => {
                    let value = f64::from(*d);
                    crate::events::emit_event(request.event_name.as_str(), &value);
                }
                EventData::DoubleData(d) => {
                    crate::events::emit_event(request.event_name.as_str(), d);
                }
            }
        } else {
            crate::events::emit_event(request.event_name.as_str(), &());
        }

        Ok(Response::new(Empty {}))
    }

    async fn get_http_server_port(
        &self,
        _: Request<Empty>,
    ) -> Result<Response<HttpServerPort>, Status> {
        let port = super::super::http::PORT.lock().await;
        let port = port.unwrap_or(0);
        Ok(Response::new(HttpServerPort { port }))
    }

    async fn add_notification(
        &self,
        request: Request<AddNotificationRequest>,
    ) -> Result<Response<AddNotificationResponse>, Status> {
        let event = AddNotificationEvent(request.get_ref().clone());
        crate::events::emit_event(ADD_NOTIFICATION_EVENT, &event);
        Ok(Response::new(AddNotificationResponse {
            notification_id: None,
        }))
    }
}
