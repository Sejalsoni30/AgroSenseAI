"""
Live IoT Sensor Telemetry Hub (WebSockets + MQTT Bridge)
Streams real-time soil moisture, temperature, humidity, and probe telemetry
directly into the FastAPI FAO-56 + Module B Gatekeeper pipeline.
"""

from __future__ import annotations

import asyncio
import json
import math
import os
import random
import time
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Set

from fastapi import WebSocket

from .fao56 import SOIL_PROPERTIES


class TelemetryHub:
    """Manages per-zone in-field probes, rolling history windows, and WebSocket subscribers."""

    def __init__(self) -> None:
        self.probes: Dict[str, Dict[str, Any]] = {}
        self.subscribers: Dict[str, Set[WebSocket]] = {}
        self._lock = asyncio.Lock()

    def get_or_create_probe(
        self,
        zone_id: str,
        crop_name: str = "wheat",
        growth_stage: str = "development",
        soil_type: str = "loam",
        latitude_deg: float = 28.6139,
        root_depth_m: float = 1.0,
        probe_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        if zone_id not in self.probes:
            soil = SOIL_PROPERTIES.get(soil_type.lower(), SOIL_PROPERTIES["loam"])
            # Start nominal moisture between PWP and FC
            base_moisture = round((soil["fc"] * 0.72 + soil["pwp"] * 0.28), 4)
            short_id = zone_id[-6:].upper() if len(zone_id) >= 6 else zone_id.upper()
            self.probes[zone_id] = {
                "zone_id": zone_id,
                "probe_id": probe_id or f"FDR-PROBE-{short_id}",
                "mqtt_topic": f"agrosense/zones/{zone_id}/telemetry",
                "crop_name": crop_name,
                "growth_stage": growth_stage,
                "soil_type": soil_type,
                "latitude_deg": latitude_deg,
                "root_depth_m": root_depth_m,
                "fault_mode": "normal",  # normal | air_pocket | biofouling | disconnected
                "base_moisture": base_moisture,
                "recent_moisture_history": [
                    round(base_moisture + math.sin(i * 0.5) * 0.004, 4) for i in range(6)
                ],
                "telemetry_history": [],
                "last_packet": None,
                "last_seen_epoch": time.time(),
                "last_external_ingest_epoch": 0.0,
                "disconnected_since_epoch": None,
                "packet_count": 0,
                "rssi_dbm": -67,
                "battery_pct": 94,
                "stream_source": "simulated",
                "radar_override": None,
                "area_ha": 2.5,
                "irrigation_type": "drip",
                "automation_enabled": True,
                "manual_hold_lock": False,
                "sensor_disagreement_status": "likely_real_variability",
                "disagreement_spread_awc_pct": 8.5,
            }
        else:
            probe = self.probes[zone_id]
            if crop_name:
                probe["crop_name"] = crop_name
            if growth_stage:
                probe["growth_stage"] = growth_stage
            if soil_type:
                probe["soil_type"] = soil_type
            if latitude_deg:
                probe["latitude_deg"] = latitude_deg
            if root_depth_m:
                probe["root_depth_m"] = root_depth_m
            if probe_id:
                probe["probe_id"] = probe_id
        return self.probes[zone_id]

    def set_radar_override(
        self,
        zone_id: str,
        incoming_rain_next_6h_mm: Optional[float] = None,
        incoming_rain_prob_pct: Optional[float] = None,
        rain_eta_minutes: Optional[int] = None,
        clear: bool = False,
    ) -> Dict[str, Any]:
        probe = self.get_or_create_probe(zone_id)
        if clear or incoming_rain_next_6h_mm is None:
            probe["radar_override"] = None
        else:
            probe["radar_override"] = {
                "incoming_rain_next_6h_mm": float(incoming_rain_next_6h_mm),
                "incoming_rain_prob_pct": float(incoming_rain_prob_pct if incoming_rain_prob_pct is not None else 85.0),
                "rain_eta_minutes": int(rain_eta_minutes if rain_eta_minutes is not None else 45),
            }
        return probe

    def set_actuator_settings(
        self,
        zone_id: str,
        automation_enabled: Optional[bool] = None,
        manual_hold_lock: Optional[bool] = None,
        area_ha: Optional[float] = None,
        irrigation_type: Optional[str] = None,
        sensor_disagreement_status: Optional[str] = None,
    ) -> Dict[str, Any]:
        probe = self.get_or_create_probe(zone_id)
        if automation_enabled is not None:
            probe["automation_enabled"] = bool(automation_enabled)
        if manual_hold_lock is not None:
            probe["manual_hold_lock"] = bool(manual_hold_lock)
        if area_ha is not None:
            probe["area_ha"] = float(area_ha)
        if irrigation_type is not None:
            probe["irrigation_type"] = str(irrigation_type)
        if sensor_disagreement_status is not None:
            probe["sensor_disagreement_status"] = str(sensor_disagreement_status)
        return probe

    def set_fault_mode(self, zone_id: str, mode: str) -> Dict[str, Any]:
        probe = self.get_or_create_probe(zone_id)
        allowed = {
            "normal",
            "air_pocket",
            "biofouling",
            "disconnected",
            "wilting_stress",
            "disagreement_spike",
        }
        clean_mode = mode if mode in allowed else "normal"
        probe["fault_mode"] = clean_mode

        soil = SOIL_PROPERTIES.get(probe["soil_type"].lower(), SOIL_PROPERTIES["loam"])
        if clean_mode == "normal":
            probe["disconnected_since_epoch"] = None
            probe["last_seen_epoch"] = time.time()
            probe["sensor_disagreement_status"] = "likely_real_variability"
            probe["disagreement_spread_awc_pct"] = 8.5
            # Reset rolling history to plausible normal baseline so recovery is immediate
            base = round((soil["fc"] * 0.72 + soil["pwp"] * 0.28), 4)
            probe["base_moisture"] = base
            probe["recent_moisture_history"] = [
                round(base + (i - 3) * 0.0025, 4) for i in range(6)
            ]
        elif clean_mode == "disagreement_spike":
            probe["disconnected_since_epoch"] = None
            probe["last_seen_epoch"] = time.time()
            probe["sensor_disagreement_status"] = "possible_sensor_fault"
            probe["disagreement_spread_awc_pct"] = 48.2
        elif clean_mode == "wilting_stress":
            probe["disconnected_since_epoch"] = None
            probe["last_seen_epoch"] = time.time()
            probe["sensor_disagreement_status"] = "likely_real_variability"
            probe["disagreement_spread_awc_pct"] = 9.0
            stress_val = round(soil["pwp"] + 0.015, 4)
            probe["recent_moisture_history"] = [
                round(stress_val + (5 - i) * 0.004, 4) for i in range(6)
            ]
        elif clean_mode == "biofouling":
            probe["disconnected_since_epoch"] = None
            # Pre-seed flatline window to model biofilm/salinity calibration freeze
            frozen_val = round(min(soil["sat"] * 0.96, soil["fc"] * 1.15), 4)
            probe["recent_moisture_history"] = [frozen_val for _ in range(7)]
        elif clean_mode == "disconnected":
            probe["disconnected_since_epoch"] = time.time() - 42

        return probe

    async def connect(self, zone_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        async with self._lock:
            if zone_id not in self.subscribers:
                self.subscribers[zone_id] = set()
            self.subscribers[zone_id].add(websocket)

    async def disconnect(self, zone_id: str, websocket: WebSocket) -> None:
        async with self._lock:
            if zone_id in self.subscribers:
                self.subscribers[zone_id].discard(websocket)
                if not self.subscribers[zone_id]:
                    del self.subscribers[zone_id]

    async def broadcast(self, zone_id: str, frame: Dict[str, Any]) -> None:
        async with self._lock:
            targets = list(self.subscribers.get(zone_id, set()))
        if not targets:
            return
        payload_text = json.dumps(frame)
        dead: List[WebSocket] = []
        for ws in targets:
            try:
                await ws.send_text(payload_text)
            except Exception:
                dead.append(ws)
        if dead:
            async with self._lock:
                for ws in dead:
                    if zone_id in self.subscribers:
                        self.subscribers[zone_id].discard(ws)

    def ingest_packet(
        self,
        packet: Dict[str, Any],
        evaluate_fn: Callable[[Dict[str, Any]], Dict[str, Any]],
        is_external: bool = True,
    ) -> Dict[str, Any]:
        """
        Normalizes an incoming MQTT / HTTP / Probe packet and passes it directly
        through Module D -> Module B Gatekeeper -> FAO-56 -> Module A -> Module E.
        """
        zone_id = str(packet.get("zone_id") or "zone-default")
        probe = self.get_or_create_probe(
            zone_id=zone_id,
            crop_name=packet.get("crop_name") or "wheat",
            growth_stage=packet.get("growth_stage") or "development",
            soil_type=packet.get("soil_type") or "loam",
            latitude_deg=float(packet.get("latitude_deg") or 28.6139),
            root_depth_m=float(packet.get("root_depth_m") or 1.0),
            probe_id=packet.get("probe_id"),
        )

        # Normalize soil moisture (accepts 0-1 volumetric or 0-100 percentage)
        raw_sm = packet.get("soil_moisture")
        soil_moisture: Optional[float] = None
        if raw_sm is not None:
            sm_float = float(raw_sm)
            soil_moisture = round(sm_float / 100.0, 4) if sm_float > 1.0 else round(sm_float, 4)

        temp_raw = packet.get("temperature")
        temperature: Optional[float] = round(float(temp_raw), 2) if temp_raw is not None else None

        rh_raw = packet.get("humidity")
        humidity: Optional[float] = round(float(rh_raw), 1) if rh_raw is not None else None

        rain_raw = packet.get("rainfall")
        rainfall: Optional[float] = round(float(rain_raw), 2) if rain_raw is not None else 0.0

        ec_raw = packet.get("ec_ds_m")
        ec_ds_m: Optional[float] = round(float(ec_raw), 2) if ec_raw is not None else 1.2

        is_connected = bool(packet.get("is_connected", True))
        now_epoch = time.time()
        if is_external:
            probe["last_external_ingest_epoch"] = now_epoch
            if is_connected:
                probe["last_seen_epoch"] = now_epoch

        heartbeat_age_s = packet.get("heartbeat_age_seconds")
        if heartbeat_age_s is None:
            heartbeat_age_s = int(max(0, now_epoch - probe["last_seen_epoch"]))

        source_tag = str(packet.get("source") or ("measured" if is_external else "simulated"))
        probe["stream_source"] = source_tag
        if packet.get("mqtt_topic"):
            probe["mqtt_topic"] = packet["mqtt_topic"]
        if packet.get("rssi_dbm") is not None:
            probe["rssi_dbm"] = int(packet["rssi_dbm"])
        if packet.get("battery_pct") is not None:
            probe["battery_pct"] = int(packet["battery_pct"])

        timestamp_iso = packet.get("timestamp") or datetime.now(timezone.utc).isoformat()
        recent_history = list(probe["recent_moisture_history"])
        radar_ov = probe.get("radar_override") or {}

        incoming_rain_6h = packet.get("incoming_rain_next_6h_mm")
        if incoming_rain_6h is None:
            incoming_rain_6h = radar_ov.get("incoming_rain_next_6h_mm")
        incoming_prob = packet.get("incoming_rain_prob_pct")
        if incoming_prob is None:
            incoming_prob = radar_ov.get("incoming_rain_prob_pct")
        rain_eta = packet.get("rain_eta_minutes")
        if rain_eta is None:
            rain_eta = radar_ov.get("rain_eta_minutes")

        eval_payload = {
            "zone_id": zone_id,
            "probe_id": probe["probe_id"],
            "crop_name": probe["crop_name"],
            "growth_stage": probe["growth_stage"],
            "soil_type": probe["soil_type"],
            "soil_moisture": soil_moisture,
            "soil_moisture_source": source_tag if soil_moisture is not None else "missing",
            "temperature": temperature,
            "temperature_source": source_tag if temperature is not None else "missing",
            "humidity": humidity,
            "humidity_source": source_tag if humidity is not None else "missing",
            "rainfall": rainfall,
            "rainfall_source": source_tag if rainfall is not None else "missing",
            "weather_age_seconds": int(packet.get("weather_age_seconds", 0)),
            "timestamp": timestamp_iso,
            "recent_moisture_history": recent_history,
            "weather_forecast": packet.get("weather_forecast"),
            "latitude_deg": probe["latitude_deg"],
            "root_depth_m": probe["root_depth_m"],
            "heartbeat_age_seconds": int(heartbeat_age_s),
            "is_connected": is_connected,
            "ec_ds_m": ec_ds_m,
            "incoming_rain_next_6h_mm": incoming_rain_6h,
            "incoming_rain_prob_pct": incoming_prob,
            "rain_eta_minutes": rain_eta,
            "sensor_disagreement_status": packet.get("sensor_disagreement_status")
            or probe.get("sensor_disagreement_status"),
            "disagreement_spread_awc_pct": packet.get("disagreement_spread_awc_pct")
            or probe.get("disagreement_spread_awc_pct"),
            "zone_area_ha": float(packet.get("area_ha") or probe.get("area_ha", 2.5)),
            "irrigation_type": packet.get("irrigation_type") or probe.get("irrigation_type", "drip"),
            "automation_enabled": packet.get("automation_enabled", probe.get("automation_enabled", True)),
            "manual_hold_lock": packet.get("manual_hold_lock", probe.get("manual_hold_lock", False)),
        }

        evaluation = evaluate_fn(eval_payload)

        # Update rolling history after evaluation so current reading is tested against past baseline
        if is_connected and soil_moisture is not None and probe["fault_mode"] != "air_pocket":
            probe["recent_moisture_history"].append(soil_moisture)
            if len(probe["recent_moisture_history"]) > 20:
                probe["recent_moisture_history"] = probe["recent_moisture_history"][-20:]

        probe["packet_count"] += 1
        frame = {
            "type": "telemetry_frame",
            "zone_id": zone_id,
            "probe_id": probe["probe_id"],
            "mqtt_topic": probe["mqtt_topic"],
            "transport": "MQTT_BRIDGE" if is_external else "WEBSOCKET_STREAM",
            "source": source_tag,
            "fault_mode": probe["fault_mode"],
            "packet_seq": probe["packet_count"],
            "timestamp": timestamp_iso,
            "telemetry": {
                "soil_moisture_pct": round(soil_moisture * 100.0, 2) if soil_moisture is not None else None,
                "soil_moisture_vol": soil_moisture,
                "temperature_c": temperature,
                "humidity_pct": humidity,
                "rainfall_mm": rainfall,
                "ec_ds_m": ec_ds_m,
                "rssi_dbm": probe["rssi_dbm"] if is_connected else None,
                "battery_pct": probe["battery_pct"],
                "heartbeat_age_seconds": int(heartbeat_age_s),
                "is_connected": is_connected,
            },
            "probe_health": evaluation["reliability"]["probe_health"],
            "hardware_control": evaluation.get("hardware_control"),
            "alerts": evaluation.get("alerts", []),
            "evaluation": evaluation,
        }

        probe["last_packet"] = frame
        probe["telemetry_history"].append(
            {
                "timestamp": timestamp_iso,
                "label": datetime.now(timezone.utc).strftime("%H:%M:%S"),
                "soil_moisture_pct": frame["telemetry"]["soil_moisture_pct"],
                "temperature_c": temperature,
                "humidity_pct": humidity,
                "drs_pct": round(evaluation["reliability"]["reliability_score"] * 100, 1),
                "probe_status": evaluation["reliability"]["probe_health"]["status"],
            }
        )
        if len(probe["telemetry_history"]) > 30:
            probe["telemetry_history"] = probe["telemetry_history"][-30:]

        return frame

    def step_probe_stream(
        self,
        zone_id: str,
        evaluate_fn: Callable[[Dict[str, Any]], Dict[str, Any]],
    ) -> Optional[Dict[str, Any]]:
        """
        Generates the next real-time in-field probe frame for WebSocket streaming
        unless an external MQTT/HTTP producer pushed telemetry within the last 4s.
        """
        probe = self.get_or_create_probe(zone_id)
        if (time.time() - probe["last_external_ingest_epoch"]) < 4.0 and probe["last_packet"] is not None:
            return None

        soil = SOIL_PROPERTIES.get(probe["soil_type"].lower(), SOIL_PROPERTIES["loam"])
        mode = probe["fault_mode"]
        tick = probe["packet_count"] + 1

        if mode == "disconnected":
            since = probe.get("disconnected_since_epoch") or (time.time() - 40)
            age_s = int(max(35, time.time() - since))
            packet = {
                "zone_id": zone_id,
                "probe_id": probe["probe_id"],
                "soil_moisture": None,
                "temperature": None,
                "humidity": None,
                "rainfall": 0.0,
                "ec_ds_m": None,
                "is_connected": False,
                "heartbeat_age_seconds": age_s,
                "source": "simulated",
            }
        elif mode == "air_pocket":
            # Soil shrinkage creates dielectric permittivity near air (~3.1 - 4.2%)
            air_val = round(random.uniform(0.028, 0.041), 4)
            packet = {
                "zone_id": zone_id,
                "probe_id": probe["probe_id"],
                "soil_moisture": air_val,
                "temperature": round(31.4 + math.sin(tick * 0.3) * 0.4, 1),
                "humidity": round(43.0 + math.cos(tick * 0.25) * 1.5, 1),
                "rainfall": 0.0,
                "ec_ds_m": 0.9,
                "is_connected": True,
                "heartbeat_age_seconds": 0,
                "rssi_dbm": -73,
                "source": "simulated",
            }
        elif mode == "biofouling":
            # Biofilm + salt accumulation causes frozen elevated permittivity & high EC
            frozen_val = round(min(soil["sat"] * 0.96, soil["fc"] * 1.15), 4)
            packet = {
                "zone_id": zone_id,
                "probe_id": probe["probe_id"],
                "soil_moisture": frozen_val,
                "temperature": round(34.6 + math.sin(tick * 0.2) * 0.3, 1),
                "humidity": round(34.0 + math.cos(tick * 0.2) * 1.2, 1),
                "rainfall": 0.0,
                "ec_ds_m": round(4.4 + random.uniform(0.0, 0.35), 2),
                "is_connected": True,
                "heartbeat_age_seconds": 0,
                "rssi_dbm": -69,
                "source": "simulated",
            }
        elif mode == "wilting_stress":
            # Root-zone moisture depleted near Permanent Wilting Point (PWP)
            stress_sm = round(soil["pwp"] + 0.012 + random.uniform(-0.003, 0.003), 4)
            probe["last_seen_epoch"] = time.time()
            packet = {
                "zone_id": zone_id,
                "probe_id": probe["probe_id"],
                "soil_moisture": stress_sm,
                "temperature": round(35.8 + math.sin(tick * 0.2) * 0.4, 1),
                "humidity": round(28.0 + math.cos(tick * 0.2) * 1.5, 1),
                "rainfall": 0.0,
                "ec_ds_m": 1.4,
                "is_connected": True,
                "heartbeat_age_seconds": 0,
                "rssi_dbm": -66,
                "source": "simulated",
            }
        elif mode == "disagreement_spike":
            # Neighboring zone probes diverge severely (>48% AWC spread) while root zone appears dry
            dry_sm = round(soil["pwp"] + 0.018, 4)
            probe["last_seen_epoch"] = time.time()
            packet = {
                "zone_id": zone_id,
                "probe_id": probe["probe_id"],
                "soil_moisture": dry_sm,
                "temperature": round(32.5 + math.sin(tick * 0.25) * 0.4, 1),
                "humidity": round(38.0 + math.cos(tick * 0.25) * 1.5, 1),
                "rainfall": 0.0,
                "ec_ds_m": 1.3,
                "is_connected": True,
                "heartbeat_age_seconds": 0,
                "rssi_dbm": -68,
                "sensor_disagreement_status": "possible_sensor_fault",
                "disagreement_spread_awc_pct": 48.2,
                "source": "simulated",
            }
        else:
            # Nominal smooth in-field dielectric drift + natural diurnal ambient flux
            drift = math.sin(tick * 0.35) * 0.008 + random.uniform(-0.0025, 0.0025)
            sm = round(max(soil["pwp"] + 0.02, min(soil["fc"] * 0.95, probe["base_moisture"] + drift)), 4)
            probe["last_seen_epoch"] = time.time()
            packet = {
                "zone_id": zone_id,
                "probe_id": probe["probe_id"],
                "soil_moisture": sm,
                "temperature": round(30.8 + math.sin(tick * 0.22) * 0.9 + random.uniform(-0.15, 0.15), 1),
                "humidity": round(46.0 + math.cos(tick * 0.18) * 3.0 + random.uniform(-0.5, 0.5), 1),
                "rainfall": 0.0,
                "ec_ds_m": round(1.15 + random.uniform(-0.08, 0.08), 2),
                "is_connected": True,
                "heartbeat_age_seconds": 0,
                "rssi_dbm": random.randint(-70, -63),
                "source": "simulated",
            }

        return self.ingest_packet(packet, evaluate_fn=evaluate_fn, is_external=False)

    def list_probes(self) -> List[Dict[str, Any]]:
        result = []
        for zid, p in self.probes.items():
            last = p.get("last_packet") or {}
            result.append({
                "zone_id": zid,
                "probe_id": p["probe_id"],
                "mqtt_topic": p["mqtt_topic"],
                "soil_type": p["soil_type"],
                "crop_name": p["crop_name"],
                "fault_mode": p["fault_mode"],
                "stream_source": p["stream_source"],
                "packet_count": p["packet_count"],
                "rssi_dbm": p["rssi_dbm"],
                "battery_pct": p["battery_pct"],
                "probe_health": last.get("probe_health"),
                "latest_telemetry": last.get("telemetry"),
                "last_timestamp": last.get("timestamp"),
            })
        return result


telemetry_hub = TelemetryHub()


def start_optional_mqtt_subscriber(evaluate_fn: Callable[[Dict[str, Any]], Dict[str, Any]]) -> None:
    """
    Connects to an external MQTT broker if MQTT_BROKER_HOST is configured and
    paho-mqtt is installed. Messages published to agrosense/+/+/telemetry or
    agrosense/zones/+/telemetry are routed directly into telemetry_hub.
    """
    broker_host = os.environ.get("MQTT_BROKER_HOST")
    if not broker_host:
        return

    try:
        import paho.mqtt.client as mqtt  # type: ignore
    except ImportError:
        print("[MQTT Bridge] MQTT_BROKER_HOST set but paho-mqtt is not installed; using HTTP/WS ingestion bridge.")
        return

    broker_port = int(os.environ.get("MQTT_BROKER_PORT", "1883"))
    topic = os.environ.get("MQTT_TOPIC", "agrosense/#")

    def on_connect(client: Any, userdata: Any, flags: Any, rc: int) -> None:
        print(f"[MQTT Bridge] Connected to {broker_host}:{broker_port}, subscribing to {topic}")
        client.subscribe(topic)

    def on_message(client: Any, userdata: Any, msg: Any) -> None:
        try:
            payload = json.loads(msg.payload.decode("utf-8"))
            payload.setdefault("mqtt_topic", msg.topic)
            payload.setdefault("source", "measured")
            telemetry_hub.ingest_packet(payload, evaluate_fn=evaluate_fn, is_external=True)
        except Exception as exc:
            print(f"[MQTT Bridge] Failed to parse message on {msg.topic}: {exc}")

    client = mqtt.Client()
    client.on_connect = on_connect
    client.on_message = on_message
    client.connect_async(broker_host, broker_port, 60)
    client.loop_start()
