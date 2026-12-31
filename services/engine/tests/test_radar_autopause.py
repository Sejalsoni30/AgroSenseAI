"""
Tests for Live Hyperlocal Rainfall Radar Auto-Pause & Dynamic Wachter Counterfactuals
"""

from fastapi.testclient import TestClient

from services.engine.main import app, run_full_pipeline


client = TestClient(app)


def test_dry_soil_without_radar_rain_recommends_irrigate():
    res = run_full_pipeline({
        "zone_id": "radar-test-dry",
        "crop_name": "wheat",
        "growth_stage": "mid",
        "soil_type": "loam",
        "soil_moisture": 0.135,  # Clear deficit below refill (~18.7%), no straddle ambiguity
        "temperature": 31.0,
        "humidity": 42.0,
        "rainfall": 0.0,
        "incoming_rain_next_6h_mm": 0.0,
        "incoming_rain_prob_pct": 10.0,
    })
    assert res["decision"] == "IRRIGATE"
    assert res["auto_paused_for_rain"] is False
    # Counterfactual should explain what triggers Auto-Pause
    triggers = " ".join(c["trigger"] for c in res["explanation"]["counterfactuals"])
    assert "auto-pauses irrigation" in triggers.lower()


def test_incoming_radar_rain_auto_pauses_irrigation_and_updates_counterfactuals():
    # Same dry soil (0.16), but hyperlocal radar detects 9.5mm incoming rain in 40 min
    res = run_full_pipeline({
        "zone_id": "radar-test-pause",
        "crop_name": "wheat",
        "growth_stage": "mid",
        "soil_type": "loam",
        "soil_moisture": 0.135,
        "temperature": 29.0,
        "humidity": 68.0,
        "rainfall": 0.0,
        "incoming_rain_next_6h_mm": 9.5,
        "incoming_rain_prob_pct": 85.0,
        "rain_eta_minutes": 40,
    })
    assert res["decision"] == "NO_IRRIGATION_NEEDED"
    assert res["auto_paused_for_rain"] is True
    assert res["radar_pause_info"]["paused"] is True
    assert res["radar_pause_info"]["leaching_risk_prevented"] is True
    assert "AUTO-PAUSED" in res["explanation"]["summary"]["en"]
    assert "Auto-Paused" in res["explanation"]["summary"]["hi"]

    # Wachter counterfactuals dynamically mutated to explain when watering resumes
    cf_triggers = " ".join(c["trigger"] for c in res["explanation"]["counterfactuals"])
    assert "dissipates below 2.5 mm" in cf_triggers
    assert res["explanation"]["counterfactuals"][0]["flips_decision_to"] == "IRRIGATE"


def test_websocket_radar_override_updates_autopause_live():
    with client.websocket_connect("/ws/telemetry/ws-radar-zone") as ws:
        initial = ws.receive_json()
        assert initial["evaluation"]["auto_paused_for_rain"] is False

        # Dry zone to wilting/irrigation needed first, then apply incoming storm radar cell
        ws.send_json({"action": "inject_fault", "mode": "wilting_stress"})
        stress_frame = ws.receive_json()
        assert stress_frame["evaluation"]["decision"] == "IRRIGATE"

        ws.send_json({
            "action": "radar_override",
            "incoming_rain_next_6h_mm": 11.2,
            "incoming_rain_prob_pct": 88,
            "rain_eta_minutes": 35,
        })
        paused_frame = ws.receive_json()
        assert paused_frame["evaluation"]["auto_paused_for_rain"] is True
        assert paused_frame["evaluation"]["decision"] == "NO_IRRIGATION_NEEDED"
        assert "AUTO-PAUSED" in paused_frame["evaluation"]["explanation"]["summary"]["en"]
