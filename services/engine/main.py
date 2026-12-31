"""
AgroSenseAI Decision Engine Service (FastAPI)
Deterministic FAO-56 Hydrology + Pre-Decision Reliability + Conformal Uncertainty
"""

from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import Dict, Any, List, Optional
import asyncio
import json
import time

from .modules.fao56 import calculate_water_balance, SOIL_PROPERTIES
from .modules.reliability import evaluate_data_reliability
from .modules.disagreement import analyze_sensor_disagreement
from .modules.recovery import recover_missing_data
from .modules.uncertainty import monte_carlo_water_balance, compute_decision_and_abstention
from .modules.explainability import generate_counterfactuals_and_explanation
from .modules.whatif import simulate_scenario
from .modules.iot_hub import telemetry_hub, start_optional_mqtt_subscriber
from .modules.alerting import evaluate_alert_triggers
from .modules.actuator import evaluate_valve_and_pump_gate

@asynccontextmanager
async def lifespan(_app: FastAPI):
    start_optional_mqtt_subscriber(run_full_pipeline)
    yield


app = FastAPI(
    title="AgroSenseAI Decision Engine",
    version="1.0.0",
    description="Confidence-Aware & Explainable Irrigation Intelligence Platform Core Engine",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class EvaluationRequest(BaseModel):
    zone_id: Optional[str] = "zone-default"
    crop_name: str = Field(default="wheat", description="Crop identifier")
    growth_stage: str = Field(default="development", description="initial, development, mid, late")
    soil_type: str = Field(default="loam", description="sandy, sandy_loam, loam, clay_loam, silty_clay, clay")
    soil_moisture: Optional[float] = Field(default=None, description="Volumetric water content m3/m3 (e.g. 0.22)")
    soil_moisture_source: Optional[str] = "measured"
    temperature: Optional[float] = Field(default=None, description="Ambient air temperature degC")
    temperature_source: Optional[str] = "measured"
    humidity: Optional[float] = Field(default=None, description="Relative humidity %")
    humidity_source: Optional[str] = "measured"
    rainfall: Optional[float] = Field(default=None, description="Recent/forecast rainfall mm")
    rainfall_source: Optional[str] = "measured"
    solar_radiation_mj: Optional[float] = None
    wind_speed_2m: Optional[float] = None
    weather_age_seconds: int = 0
    timestamp: Optional[str] = None
    recent_moisture_history: Optional[List[float]] = None
    weather_forecast: Optional[Dict[str, Any]] = None
    latitude_deg: float = 25.0
    longitude_deg: float = 77.2090
    root_depth_m: Optional[float] = None
    heartbeat_age_seconds: Optional[int] = None
    is_connected: bool = True
    ec_ds_m: Optional[float] = None
    probe_id: Optional[str] = None
    incoming_rain_next_6h_mm: Optional[float] = None
    incoming_rain_prob_pct: Optional[float] = None
    rain_eta_minutes: Optional[int] = None
    sensor_disagreement_status: Optional[str] = None
    disagreement_spread_awc_pct: Optional[float] = None
    zone_area_ha: float = 2.5
    irrigation_type: str = "drip"
    automation_enabled: bool = True
    manual_hold_lock: bool = False


class DisagreementRequest(BaseModel):
    zones: List[Dict[str, Any]]


class WhatIfRequest(BaseModel):
    baseline: EvaluationRequest
    modifications: Dict[str, Any]


class IoTIngestRequest(BaseModel):
    zone_id: str = "zone-default"
    probe_id: Optional[str] = None
    mqtt_topic: Optional[str] = None
    crop_name: Optional[str] = "wheat"
    growth_stage: Optional[str] = "development"
    soil_type: Optional[str] = "loam"
    soil_moisture: Optional[float] = None
    temperature: Optional[float] = None
    humidity: Optional[float] = None
    rainfall: Optional[float] = 0.0
    ec_ds_m: Optional[float] = 1.2
    rssi_dbm: Optional[int] = -67
    battery_pct: Optional[int] = 94
    is_connected: bool = True
    heartbeat_age_seconds: Optional[int] = 0
    source: Optional[str] = "measured"
    timestamp: Optional[str] = None
    latitude_deg: Optional[float] = 28.6139
    root_depth_m: Optional[float] = 1.0
    weather_age_seconds: int = 0
    weather_forecast: Optional[Dict[str, Any]] = None


class IoTFaultModeRequest(BaseModel):
    zone_id: str = "zone-default"
    mode: str = Field(default="normal", description="normal | air_pocket | biofouling | disconnected | wilting_stress")
    crop_name: Optional[str] = None
    growth_stage: Optional[str] = None
    soil_type: Optional[str] = None


class IoTRadarOverrideRequest(BaseModel):
    zone_id: str = "zone-default"
    incoming_rain_next_6h_mm: Optional[float] = None
    incoming_rain_prob_pct: Optional[float] = None
    rain_eta_minutes: Optional[int] = None
    clear: bool = False


class IoTActuatorControlRequest(BaseModel):
    zone_id: str = "zone-default"
    automation_enabled: Optional[bool] = None
    manual_hold_lock: Optional[bool] = None
    area_ha: Optional[float] = None
    irrigation_type: Optional[str] = None
    sensor_disagreement_status: Optional[str] = None


def run_full_pipeline(req_dict: Dict[str, Any]) -> Dict[str, Any]:
    start_time = time.time()

    crop_name = req_dict.get("crop_name", "wheat")
    growth_stage = req_dict.get("growth_stage", "development")
    soil_type = req_dict.get("soil_type", "loam")
    soil = SOIL_PROPERTIES.get(soil_type.lower(), SOIL_PROPERTIES["loam"])

    # Step 1: Defensible Missing-Data Recovery & Provenance Tracking (Module D)
    recovery_result = recover_missing_data(
        raw_inputs=req_dict,
        weather_forecast=req_dict.get("weather_forecast"),
        latitude_deg=req_dict.get("latitude_deg", 25.0)
    )
    processed = recovery_result["processed_inputs"]
    provenance = recovery_result["provenance"]
    et0_mm = recovery_result["et0_mm"]

    # Step 2: Pre-Decision Data Reliability Layer (Module B)
    reliability = evaluate_data_reliability(
        soil_moisture=processed.get("soil_moisture"),
        temperature=processed.get("temperature"),
        humidity=processed.get("humidity"),
        rainfall=processed.get("rainfall"),
        weather_age_seconds=req_dict.get("weather_age_seconds", 0),
        timestamp_iso=req_dict.get("timestamp"),
        recent_moisture_history=req_dict.get("recent_moisture_history"),
        soil_type=soil_type,
        soil_sat=soil["sat"],
        soil_pwp=soil["pwp"],
        et0_mm=et0_mm,
        heartbeat_age_seconds=req_dict.get("heartbeat_age_seconds"),
        is_connected=req_dict.get("is_connected", True),
        ec_ds_m=req_dict.get("ec_ds_m"),
    )

    # Extract Hyperlocal Rainfall Radar metrics (explicit args or weather_forecast.radar_summary)
    weather_fc = req_dict.get("weather_forecast") or {}
    radar_summary = weather_fc.get("radar_summary") or {}
    incoming_rain_6h = req_dict.get("incoming_rain_next_6h_mm")
    if incoming_rain_6h is None:
        incoming_rain_6h = radar_summary.get("incoming_rain_next_6h_mm", 0.0)
    incoming_rain_6h = float(incoming_rain_6h or 0.0)

    incoming_prob = req_dict.get("incoming_rain_prob_pct")
    if incoming_prob is None:
        incoming_prob = radar_summary.get("max_precip_probability_6h_pct", 80.0 if incoming_rain_6h > 0 else 0.0)
    incoming_prob = float(incoming_prob or 0.0)

    rain_eta = req_dict.get("rain_eta_minutes")
    if rain_eta is None:
        rain_eta = radar_summary.get("eta_minutes")

    effective_rain_mm = float(processed.get("rainfall", 0.0))
    if incoming_rain_6h > effective_rain_mm and incoming_prob >= 50.0:
        effective_rain_mm = incoming_rain_6h

    # Step 3: FAO-56 Agronomic Water Balance (Module G)
    soil_moist = processed.get("soil_moisture")
    # If moisture is completely missing, use nominal fallback for calculation bounds
    calc_moisture = soil_moist if soil_moist is not None else soil["fc"] * 0.75
    water_balance = calculate_water_balance(
        crop_name=crop_name,
        growth_stage=growth_stage,
        soil_type=soil_type,
        soil_moisture_vol=calc_moisture,
        et0_mm=et0_mm,
        forecast_rain_mm=effective_rain_mm,
        root_depth_custom_m=req_dict.get("root_depth_m")
    )

    # Step 4: Dual Uncertainty Quantification (Module A)
    mc_uncertainty = monte_carlo_water_balance(
        soil_moisture_vol=calc_moisture,
        raw_mm=water_balance["raw_mm"],
        taw_mm=water_balance["taw_mm"],
        theta_fc=water_balance["theta_fc"],
        root_depth_m=water_balance["root_depth_m"],
        et0_mm=et0_mm,
        kc=water_balance["kc"],
        forecast_rain_mm=effective_rain_mm
    )

    # Step 5: Calibrated Abstention & Hyperlocal Radar Auto-Pause (Module A)
    decision_info = compute_decision_and_abstention(
        reliability_score=reliability["reliability_score"],
        dr_mm=water_balance["dr_mm"],
        raw_mm=water_balance["raw_mm"],
        taw_mm=water_balance["taw_mm"],
        p_eff_mm=water_balance["p_eff_mm"],
        mc_results=mc_uncertainty,
        requires_manual_verification=recovery_result["requires_manual_verification"],
        incoming_rain_6h_mm=incoming_rain_6h,
        incoming_rain_prob_pct=incoming_prob,
        rain_eta_minutes=rain_eta,
    )

    # Step 6: Farmer-Centric Explainability & Dynamic Wachter Counterfactuals (Module E)
    explanation = generate_counterfactuals_and_explanation(
        decision=decision_info["decision"],
        dr_mm=water_balance["dr_mm"],
        raw_mm=water_balance["raw_mm"],
        taw_mm=water_balance["taw_mm"],
        soil_moisture_vol=calc_moisture,
        theta_refill_threshold=water_balance["theta_refill_threshold"],
        forecast_rain_mm=effective_rain_mm,
        p_eff_mm=water_balance["p_eff_mm"],
        etc_mm=water_balance["etc_mm"],
        reliability_score=reliability["reliability_score"],
        provenance=provenance,
        abstention_reason=decision_info.get("abstention_reason"),
        auto_paused_for_rain=bool(decision_info.get("auto_paused_for_rain", False)),
        radar_pause_info=decision_info.get("radar_pause_info"),
    )

    # Step 7: Instant Bilingual Alert Trigger Evaluation (Module H)
    alerts = evaluate_alert_triggers(
        decision=decision_info["decision"],
        reliability_score=reliability["reliability_score"],
        soil_moisture_vol=soil_moist,
        theta_pwp=water_balance["theta_pwp"],
        theta_refill_threshold=water_balance["theta_refill_threshold"],
        dr_mm=water_balance["dr_mm"],
        taw_mm=water_balance["taw_mm"],
        stress_ratio=water_balance["stress_ratio"],
        crop_name=crop_name,
        zone_id=req_dict.get("zone_id") or "zone-default",
        probe_health=reliability.get("probe_health"),
        abstention_reason=decision_info.get("abstention_reason"),
        timestamp_iso=req_dict.get("timestamp"),
    )

    # Step 8: Confidence-Gated Pump & Valve Hardware Control (Module I)
    hardware_control = evaluate_valve_and_pump_gate(
        decision=decision_info["decision"],
        confidence_band=decision_info["confidence_band"],
        reliability_score=reliability["reliability_score"],
        probe_health=reliability.get("probe_health"),
        is_connected=bool(req_dict.get("is_connected", True)),
        auto_paused_for_rain=bool(decision_info.get("auto_paused_for_rain", False)),
        sensor_disagreement_status=req_dict.get("sensor_disagreement_status"),
        disagreement_spread_awc_pct=req_dict.get("disagreement_spread_awc_pct"),
        net_irrigation_req_mm=water_balance["net_irrigation_req_mm"],
        area_ha=float(req_dict.get("zone_area_ha") or 2.5),
        irrigation_type=str(req_dict.get("irrigation_type") or "drip"),
        automation_enabled=bool(req_dict.get("automation_enabled", True)),
        manual_hold_lock=bool(req_dict.get("manual_hold_lock", False)),
        zone_id=req_dict.get("zone_id") or "zone-default",
        probe_id=req_dict.get("probe_id"),
    )

    elapsed_ms = round((time.time() - start_time) * 1000.0, 2)

    return {
        "engine_version": "1.0.0-fao56",
        "timestamp": req_dict.get("timestamp"),
        "decision": decision_info["decision"],
        "confidence_band": decision_info["confidence_band"],
        "abstention_reason": decision_info.get("abstention_reason"),
        "auto_paused_for_rain": bool(decision_info.get("auto_paused_for_rain", False)),
        "radar_pause_info": decision_info.get("radar_pause_info"),
        "hardware_control": hardware_control,
        "reliability": reliability,
        "water_balance": water_balance,
        "uncertainty": mc_uncertainty,
        "provenance": provenance,
        "recovery": recovery_result["recovery_log"],
        "explanation": explanation,
        "alerts": alerts,
        "latency_ms": elapsed_ms
    }


@app.get("/")
def root():
    return {
        "status": "online",
        "service": "AgroSenseAI Decision Engine",
        "version": "1.0.0-fao56"
    }


@app.get("/health")
def health():
    return {
        "status": "online",
        "service": "AgroSenseAI Decision Engine",
        "version": "1.0.0-fao56",
        "standards": ["FAO-56 Penman-Monteith", "Hargreaves-Samani", "Conformal Prediction"]
    }


@app.post("/evaluate")
def evaluate(req: EvaluationRequest):
    return run_full_pipeline(req.model_dump())


@app.post("/reliability")
def evaluate_reliability_endpoint(req: EvaluationRequest):
    req_dict = req.model_dump()
    soil = SOIL_PROPERTIES.get(req_dict.get("soil_type", "loam").lower(), SOIL_PROPERTIES["loam"])
    return evaluate_data_reliability(
        soil_moisture=req_dict.get("soil_moisture"),
        temperature=req_dict.get("temperature"),
        humidity=req_dict.get("humidity"),
        rainfall=req_dict.get("rainfall"),
        weather_age_seconds=req_dict.get("weather_age_seconds", 0),
        timestamp_iso=req_dict.get("timestamp"),
        recent_moisture_history=req_dict.get("recent_moisture_history"),
        soil_type=req_dict.get("soil_type", "loam"),
        soil_sat=soil["sat"],
        soil_pwp=soil["pwp"],
        heartbeat_age_seconds=req_dict.get("heartbeat_age_seconds"),
        is_connected=req_dict.get("is_connected", True),
        ec_ds_m=req_dict.get("ec_ds_m"),
    )


@app.post("/disagreement")
def disagreement_endpoint(req: DisagreementRequest):
    return analyze_sensor_disagreement(req.zones)


@app.post("/whatif")
def whatif_endpoint(req: WhatIfRequest):
    baseline_payload = req.baseline.model_dump()
    return simulate_scenario(
        baseline_payload=baseline_payload,
        modifications=req.modifications,
        evaluate_fn=run_full_pipeline
    )


@app.get("/iot/probes")
def list_iot_probes():
    return {"probes": telemetry_hub.list_probes()}


@app.post("/iot/ingest")
async def ingest_iot_telemetry(req: IoTIngestRequest):
    """
    MQTT / IoT Gateway ingestion endpoint.
    Accepts real-time probe packets, runs Module B Probe Health + FAO-56 evaluation,
    and broadcasts immediately to connected WebSocket clients.
    """
    frame = telemetry_hub.ingest_packet(
        req.model_dump(),
        evaluate_fn=run_full_pipeline,
        is_external=True,
    )
    await telemetry_hub.broadcast(req.zone_id, frame)
    return frame


@app.post("/iot/fault")
async def set_iot_probe_fault(req: IoTFaultModeRequest):
    """Switches a zone probe stream fault mode and pushes an immediate frame."""
    telemetry_hub.get_or_create_probe(
        zone_id=req.zone_id,
        crop_name=req.crop_name or "wheat",
        growth_stage=req.growth_stage or "development",
        soil_type=req.soil_type or "loam",
    )
    telemetry_hub.set_fault_mode(req.zone_id, req.mode)
    frame = telemetry_hub.step_probe_stream(req.zone_id, evaluate_fn=run_full_pipeline)
    if frame:
        await telemetry_hub.broadcast(req.zone_id, frame)
    return {"status": "updated", "zone_id": req.zone_id, "mode": req.mode, "frame": frame}


@app.post("/iot/radar")
async def set_iot_radar_override(req: IoTRadarOverrideRequest):
    """Applies or clears hyperlocal rainfall radar telemetry on a zone's live stream."""
    telemetry_hub.get_or_create_probe(zone_id=req.zone_id)
    telemetry_hub.set_radar_override(
        zone_id=req.zone_id,
        incoming_rain_next_6h_mm=req.incoming_rain_next_6h_mm,
        incoming_rain_prob_pct=req.incoming_rain_prob_pct,
        rain_eta_minutes=req.rain_eta_minutes,
        clear=req.clear,
    )
    frame = telemetry_hub.step_probe_stream(req.zone_id, evaluate_fn=run_full_pipeline)
    if frame:
        await telemetry_hub.broadcast(req.zone_id, frame)
    return {"status": "updated", "zone_id": req.zone_id, "frame": frame}


@app.post("/iot/actuator")
async def set_iot_actuator_control(req: IoTActuatorControlRequest):
    """Updates confidence-gated automation settings or manual hold lock on a zone."""
    telemetry_hub.set_actuator_settings(
        zone_id=req.zone_id,
        automation_enabled=req.automation_enabled,
        manual_hold_lock=req.manual_hold_lock,
        area_ha=req.area_ha,
        irrigation_type=req.irrigation_type,
        sensor_disagreement_status=req.sensor_disagreement_status,
    )
    frame = telemetry_hub.step_probe_stream(req.zone_id, evaluate_fn=run_full_pipeline)
    if frame:
        await telemetry_hub.broadcast(req.zone_id, frame)
    return {"status": "updated", "zone_id": req.zone_id, "frame": frame}


@app.websocket("/ws/telemetry/{zone_id}")
async def telemetry_websocket(websocket: WebSocket, zone_id: str):
    """
    Live bidirectional WebSocket telemetry stream for a zone's in-field probe.
    Streams real-time soil moisture, temperature, humidity, Module B Probe Health,
    and FAO-56 decision evaluations directly from FastAPI.
    """
    await telemetry_hub.connect(zone_id, websocket)
    telemetry_hub.get_or_create_probe(zone_id=zone_id)
    stream_enabled = True
    interval_seconds = 2.0

    async def receiver():
        nonlocal stream_enabled, interval_seconds
        try:
            while True:
                raw_msg = await websocket.receive_text()
                data = json.loads(raw_msg)
                action = data.get("action")
                if action == "configure":
                    telemetry_hub.get_or_create_probe(
                        zone_id=zone_id,
                        crop_name=data.get("crop_name") or "wheat",
                        growth_stage=data.get("growth_stage") or "development",
                        soil_type=data.get("soil_type") or "loam",
                        latitude_deg=float(data.get("latitude_deg") or 28.6139),
                        root_depth_m=float(data.get("root_depth_m") or 1.0),
                        probe_id=data.get("probe_id"),
                    )
                    if any(k in data for k in ("area_ha", "irrigation_type", "automation_enabled", "manual_hold_lock")):
                        telemetry_hub.set_actuator_settings(
                            zone_id=zone_id,
                            area_ha=data.get("area_ha"),
                            irrigation_type=data.get("irrigation_type"),
                            automation_enabled=data.get("automation_enabled"),
                            manual_hold_lock=data.get("manual_hold_lock"),
                        )
                    if "interval_ms" in data:
                        interval_seconds = max(0.8, min(10.0, float(data["interval_ms"]) / 1000.0))
                elif action == "actuator_settings":
                    telemetry_hub.set_actuator_settings(
                        zone_id=zone_id,
                        automation_enabled=data.get("automation_enabled"),
                        manual_hold_lock=data.get("manual_hold_lock"),
                        area_ha=data.get("area_ha"),
                        irrigation_type=data.get("irrigation_type"),
                        sensor_disagreement_status=data.get("sensor_disagreement_status"),
                    )
                    frame = telemetry_hub.step_probe_stream(zone_id, evaluate_fn=run_full_pipeline)
                    if frame:
                        await telemetry_hub.broadcast(zone_id, frame)
                elif action == "inject_fault":
                    mode = data.get("mode", "normal")
                    telemetry_hub.set_fault_mode(zone_id, mode)
                    frame = telemetry_hub.step_probe_stream(zone_id, evaluate_fn=run_full_pipeline)
                    if frame:
                        await telemetry_hub.broadcast(zone_id, frame)
                elif action == "ingest":
                    payload = dict(data.get("payload") or {})
                    payload["zone_id"] = zone_id
                    frame = telemetry_hub.ingest_packet(payload, evaluate_fn=run_full_pipeline, is_external=True)
                    await telemetry_hub.broadcast(zone_id, frame)
                elif action == "radar_override":
                    telemetry_hub.set_radar_override(
                        zone_id=zone_id,
                        incoming_rain_next_6h_mm=data.get("incoming_rain_next_6h_mm"),
                        incoming_rain_prob_pct=data.get("incoming_rain_prob_pct"),
                        rain_eta_minutes=data.get("rain_eta_minutes"),
                        clear=bool(data.get("clear", False)),
                    )
                    frame = telemetry_hub.step_probe_stream(zone_id, evaluate_fn=run_full_pipeline)
                    if frame:
                        await telemetry_hub.broadcast(zone_id, frame)
                elif action == "toggle_stream":
                    stream_enabled = bool(data.get("enabled", True))
        except WebSocketDisconnect:
            pass
        except Exception:
            pass

    recv_task = asyncio.create_task(receiver())
    try:
        # Send immediate initial frame upon connection
        initial_frame = telemetry_hub.step_probe_stream(zone_id, evaluate_fn=run_full_pipeline)
        if initial_frame:
            await websocket.send_text(json.dumps(initial_frame))

        while True:
            await asyncio.sleep(interval_seconds)
            if recv_task.done():
                break
            if stream_enabled:
                frame = telemetry_hub.step_probe_stream(zone_id, evaluate_fn=run_full_pipeline)
                if frame:
                    await websocket.send_text(json.dumps(frame))
    except WebSocketDisconnect:
        pass
    finally:
        recv_task.cancel()
        await telemetry_hub.disconnect(zone_id, websocket)

