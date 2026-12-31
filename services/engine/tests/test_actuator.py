"""
Tests for Module I Confidence-Gated Pump & Valve Hardware Automation
"""

from fastapi.testclient import TestClient

from services.engine.main import app, run_full_pipeline


client = TestClient(app)


def test_valve_opens_only_when_irrigate_and_high_confidence():
    # Clean dry loam soil (13.5% volumetric, DRS=100%, HIGH confidence)
    res = run_full_pipeline({
        "zone_id": "act-zone-1",
        "crop_name": "wheat",
        "growth_stage": "mid",
        "soil_type": "loam",
        "soil_moisture": 0.135,
        "temperature": 31.0,
        "humidity": 42.0,
        "rainfall": 0.0,
        "zone_area_ha": 3.0,
        "irrigation_type": "drip",
    })
    assert res["decision"] == "IRRIGATE"
    assert res["confidence_band"] == "HIGH"
    hc = res["hardware_control"]
    assert hc["valve_state"] == "OPEN"
    assert hc["pump_state"] == "RUNNING"
    assert hc["gate_status"] == "AUTO_ACTIVE_HIGH_CONFIDENCE"
    assert hc["manual_check_required"] is False
    assert hc["target_volume_liters"] > 0


def test_valve_blocked_when_confidence_is_only_moderate():
    # Stale weather (-15%) + future timestamp (-10%) => DRS=0.75 (MODERATE confidence, >= 0.65)
    res = run_full_pipeline({
        "zone_id": "act-zone-2",
        "crop_name": "wheat",
        "growth_stage": "mid",
        "soil_type": "loam",
        "soil_moisture": 0.135,
        "temperature": 31.0,
        "humidity": 42.0,
        "rainfall": 0.0,
        "weather_age_seconds": 14400,
        "timestamp": "2099-01-01T00:00:00Z",
    })
    assert res["decision"] == "IRRIGATE"
    assert res["confidence_band"] == "MODERATE"
    hc = res["hardware_control"]
    assert hc["valve_state"] == "CLOSED"
    assert hc["pump_state"] == "OFF"
    assert hc["gate_status"] == "CONFIDENCE_GATE_BLOCKED"
    assert hc["manual_check_required"] is True


def test_valve_held_closed_on_sensor_disagreement_spike():
    res = run_full_pipeline({
        "zone_id": "act-zone-3",
        "crop_name": "wheat",
        "growth_stage": "mid",
        "soil_type": "loam",
        "soil_moisture": 0.135,
        "temperature": 31.0,
        "humidity": 42.0,
        "rainfall": 0.0,
        "sensor_disagreement_status": "possible_sensor_fault",
        "disagreement_spread_awc_pct": 48.2,
    })
    hc = res["hardware_control"]
    assert hc["valve_state"] == "CLOSED"
    assert hc["pump_state"] == "OFF"
    assert hc["gate_status"] == "FAILSAFE_HELD_CLOSED"
    assert hc["manual_check_required"] is True
    assert hc["blocked_by"] == "sensor_disagreement_or_fault"


def test_valve_held_closed_on_connectivity_drop():
    res = run_full_pipeline({
        "zone_id": "act-zone-4",
        "crop_name": "wheat",
        "growth_stage": "mid",
        "soil_type": "loam",
        "soil_moisture": 0.135,
        "temperature": 31.0,
        "humidity": 42.0,
        "rainfall": 0.0,
        "is_connected": False,
        "heartbeat_age_seconds": 65,
    })
    hc = res["hardware_control"]
    assert hc["valve_state"] == "CLOSED"
    assert hc["pump_state"] == "OFF"
    assert hc["gate_status"] == "FAILSAFE_HELD_CLOSED"
    assert hc["manual_check_required"] is True
    assert hc["blocked_by"] == "connectivity_drop"


def test_websocket_confidence_gated_valve_lifecycle():
    with client.websocket_connect("/ws/telemetry/ws-valve-zone") as ws:
        initial = ws.receive_json()
        assert initial["hardware_control"]["valve_state"] == "CLOSED"
        assert initial["hardware_control"]["gate_status"] == "STANDBY_MOISTURE_OPTIMAL"

        # 1. Dry root zone with HIGH confidence opens valve & starts pump
        ws.send_json({"action": "inject_fault", "mode": "wilting_stress"})
        irr_frame = ws.receive_json()
        assert irr_frame["evaluation"]["decision"] == "IRRIGATE"
        assert irr_frame["hardware_control"]["valve_state"] == "OPEN"
        assert irr_frame["hardware_control"]["pump_state"] == "RUNNING"

        # 2. Sensor disagreement spike immediately closes valve + prompts manual check
        ws.send_json({"action": "inject_fault", "mode": "disagreement_spike"})
        dis_frame = ws.receive_json()
        assert dis_frame["hardware_control"]["valve_state"] == "CLOSED"
        assert dis_frame["hardware_control"]["pump_state"] == "OFF"
        assert dis_frame["hardware_control"]["gate_status"] == "FAILSAFE_HELD_CLOSED"
        assert dis_frame["hardware_control"]["manual_check_required"] is True

        # 3. Connectivity drop holds valve closed + prompts manual check
        ws.send_json({"action": "inject_fault", "mode": "disconnected"})
        off_frame = ws.receive_json()
        assert off_frame["hardware_control"]["valve_state"] == "CLOSED"
        assert off_frame["hardware_control"]["manual_check_required"] is True
