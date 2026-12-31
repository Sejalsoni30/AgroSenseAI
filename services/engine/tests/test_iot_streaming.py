"""
Unit & Integration Tests for Live IoT Sensor Streaming & Module B Probe Health
"""

from fastapi.testclient import TestClient

from services.engine.main import app
from services.engine.modules.reliability import evaluate_data_reliability


client = TestClient(app)


def test_probe_health_healthy():
    res = evaluate_data_reliability(
        soil_moisture=0.24,
        temperature=29.5,
        humidity=48.0,
        rainfall=0.0,
        recent_moisture_history=[0.23, 0.235, 0.24, 0.242, 0.238],
        soil_sat=0.47,
        soil_pwp=0.12,
        heartbeat_age_seconds=1,
        is_connected=True,
        ec_ds_m=1.2,
    )
    assert res["probe_health"]["status"] == "HEALTHY"
    assert res["probe_health"]["severity"] == "healthy"
    assert res["is_reliable"] is True


def test_probe_health_air_pocket():
    res = evaluate_data_reliability(
        soil_moisture=0.032,  # Dielectric air gap < PWP*0.55
        temperature=31.0,
        humidity=44.0,
        rainfall=0.0,
        recent_moisture_history=[0.23, 0.24, 0.235, 0.24],
        soil_sat=0.47,
        soil_pwp=0.12,
        heartbeat_age_seconds=0,
        is_connected=True,
    )
    assert res["probe_health"]["status"] == "AIR_POCKET"
    assert res["probe_health"]["severity"] == "critical"
    assert res["is_reliable"] is False


def test_probe_health_biofouling_drift():
    # High EC salinity drift + flatlined capacitance under high ET0
    res = evaluate_data_reliability(
        soil_moisture=0.35,
        temperature=34.5,
        humidity=35.0,
        rainfall=0.0,
        recent_moisture_history=[0.35, 0.35, 0.35, 0.35, 0.35, 0.35],
        soil_sat=0.47,
        soil_pwp=0.12,
        et0_mm=5.4,
        ec_ds_m=4.6,
        heartbeat_age_seconds=0,
        is_connected=True,
    )
    assert res["probe_health"]["status"] == "BIOFOULING_DRIFT"
    assert res["is_reliable"] is False


def test_probe_health_disconnected():
    res = evaluate_data_reliability(
        soil_moisture=None,
        temperature=None,
        humidity=None,
        rainfall=0.0,
        soil_sat=0.47,
        soil_pwp=0.12,
        heartbeat_age_seconds=48,
        is_connected=False,
    )
    assert res["probe_health"]["status"] == "DISCONNECTED"
    assert res["probe_health"]["severity"] == "offline"
    assert res["is_reliable"] is False


def test_iot_ingest_and_probes_endpoint():
    resp = client.post(
        "/iot/ingest",
        json={
            "zone_id": "test-zone-iot-1",
            "probe_id": "FDR-TEST-01",
            "crop_name": "wheat",
            "growth_stage": "mid",
            "soil_type": "loam",
            "soil_moisture": 24.5,  # % input normalized cleanly
            "temperature": 30.2,
            "humidity": 46.0,
            "rainfall": 0.0,
            "ec_ds_m": 1.1,
            "is_connected": True,
            "heartbeat_age_seconds": 0,
            "source": "measured",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["type"] == "telemetry_frame"
    assert data["probe_id"] == "FDR-TEST-01"
    assert data["probe_health"]["status"] == "HEALTHY"
    assert data["telemetry"]["soil_moisture_pct"] == 24.5
    assert "water_balance" in data["evaluation"]

    probes_resp = client.get("/iot/probes")
    assert probes_resp.status_code == 200
    zone_ids = [p["zone_id"] for p in probes_resp.json()["probes"]]
    assert "test-zone-iot-1" in zone_ids


def test_iot_websocket_stream_and_fault_injection():
    with client.websocket_connect("/ws/telemetry/ws-zone-test") as ws:
        initial = ws.receive_json()
        assert initial["type"] == "telemetry_frame"
        assert initial["zone_id"] == "ws-zone-test"
        assert initial["probe_health"]["status"] == "HEALTHY"

        # Inject air pocket fault over WebSocket
        ws.send_json({"action": "inject_fault", "mode": "air_pocket"})
        fault_frame = ws.receive_json()
        assert fault_frame["fault_mode"] == "air_pocket"
        assert fault_frame["probe_health"]["status"] == "AIR_POCKET"
        assert fault_frame["evaluation"]["decision"] == "INSUFFICIENT_DATA_VERIFY_MANUALLY"

        # Inject disconnected fault
        ws.send_json({"action": "inject_fault", "mode": "disconnected"})
        disc_frame = ws.receive_json()
        assert disc_frame["probe_health"]["status"] == "DISCONNECTED"
        assert disc_frame["evaluation"]["decision"] == "INSUFFICIENT_DATA_VERIFY_MANUALLY"
