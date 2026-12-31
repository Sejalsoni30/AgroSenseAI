"""
Unit & Integration Tests for Module H Instant Bilingual Alerting (English & Hindi)
"""

from fastapi.testclient import TestClient

from services.engine.main import app, run_full_pipeline


client = TestClient(app)


def test_alert_wilting_point_proximity_bilingual():
    # Loam soil has theta_pwp = 0.12 (12%). 0.132 (13.2%) is within +3% of PWP.
    result = run_full_pipeline({
        "zone_id": "alert-zone-pwp",
        "crop_name": "wheat",
        "growth_stage": "mid",
        "soil_type": "loam",
        "soil_moisture": 0.132,
        "temperature": 35.0,
        "humidity": 30.0,
        "rainfall": 0.0,
    })
    triggers = {a["trigger_type"]: a for a in result["alerts"]}
    assert "WILTING_POINT_PROXIMITY" in triggers
    alert = triggers["WILTING_POINT_PROXIMITY"]
    assert alert["severity"] == "critical"
    assert "Wilting Point" in alert["title"]["en"]
    assert "मुरझाने" in alert["title"]["hi"]
    assert "सिंचाई" in alert["message"]["hi"]
    assert "AgroSenseAI:" in alert["sms_body"]


def test_alert_low_drs_and_safe_abstention_bilingual():
    # Missing moisture drops DRS <= 60% (< 65%) and triggers SAFE_ABSTENTION
    result = run_full_pipeline({
        "zone_id": "alert-zone-drs",
        "crop_name": "tomato",
        "growth_stage": "development",
        "soil_type": "loam",
        "soil_moisture": None,
        "temperature": 30.0,
        "humidity": 48.0,
        "rainfall": 0.0,
    })
    triggers = {a["trigger_type"]: a for a in result["alerts"]}
    assert "LOW_DRS" in triggers
    assert "SAFE_ABSTENTION" in triggers
    assert "< 65%" in triggers["LOW_DRS"]["title"]["en"]
    assert "DRS" in triggers["LOW_DRS"]["message"]["hi"]
    assert "प्रत्यक्ष जांच" in triggers["SAFE_ABSTENTION"]["message"]["hi"]


def test_no_alerts_when_healthy_and_moist():
    result = run_full_pipeline({
        "zone_id": "alert-zone-ok",
        "crop_name": "wheat",
        "growth_stage": "development",
        "soil_type": "loam",
        "soil_moisture": 0.25,
        "temperature": 26.0,
        "humidity": 55.0,
        "rainfall": 2.0,
    })
    assert result["alerts"] == []


def test_websocket_wilting_stress_emits_alert():
    with client.websocket_connect("/ws/telemetry/ws-alert-zone") as ws:
        initial = ws.receive_json()
        assert initial["alerts"] == []

        ws.send_json({"action": "inject_fault", "mode": "wilting_stress"})
        stress_frame = ws.receive_json()
        assert stress_frame["fault_mode"] == "wilting_stress"
        triggers = [a["trigger_type"] for a in stress_frame["alerts"]]
        assert "WILTING_POINT_PROXIMITY" in triggers
