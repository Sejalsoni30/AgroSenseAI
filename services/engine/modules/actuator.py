"""
Module I: Confidence-Gated Pump & Valve Automation Layer
Triggers smart irrigation valves or water pumps ONLY when confidence bands are HIGH
and all telemetry/spatial checks pass. Automatically holds valves CLOSED and emits
a manual-check prompt upon sensor disagreement spikes, connectivity drops, or
non-HIGH confidence (fail-safe offline-first hardware control).
"""

from datetime import datetime, timezone
from typing import Any, Dict, Optional

FLOW_RATES_LPM = {
    "drip": 45.0,
    "sprinkler": 120.0,
    "furrow": 220.0,
    "flood": 300.0,
}


def evaluate_valve_and_pump_gate(
    decision: str,
    confidence_band: str,
    reliability_score: float,
    probe_health: Optional[Dict[str, Any]] = None,
    is_connected: bool = True,
    auto_paused_for_rain: bool = False,
    sensor_disagreement_status: Optional[str] = None,
    disagreement_spread_awc_pct: Optional[float] = None,
    net_irrigation_req_mm: float = 0.0,
    area_ha: float = 2.5,
    irrigation_type: str = "drip",
    automation_enabled: bool = True,
    manual_hold_lock: bool = False,
    zone_id: str = "zone-default",
    probe_id: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Evaluates the deterministic safety gate for hardware pump/valve actuation.
    Default state is CLOSED / OFF unless every safety and confidence condition holds.
    """
    probe_status = (probe_health or {}).get("status", "HEALTHY")
    mqtt_command_topic = f"agrosense/zones/{zone_id}/actuator/command"
    ts = datetime.now(timezone.utc).isoformat()

    flow_lpm = FLOW_RATES_LPM.get((irrigation_type or "drip").lower(), 45.0)
    target_liters = round(max(0.0, net_irrigation_req_mm) * max(0.1, area_ha) * 10000.0, 0)
    est_duration_min = round(target_liters / flow_lpm, 1) if flow_lpm > 0 and target_liters > 0 else 0.0

    def build_result(
        valve_state: str,
        pump_state: str,
        gate_status: str,
        manual_check_required: bool,
        reason_en: str,
        reason_hi: str,
        blocked_by: Optional[str] = None,
    ) -> Dict[str, Any]:
        return {
            "valve_state": valve_state,  # "OPEN" | "CLOSED"
            "pump_state": pump_state,    # "RUNNING" | "OFF"
            "gate_status": gate_status,
            "manual_check_required": manual_check_required,
            "blocked_by": blocked_by,
            "confidence_band": confidence_band,
            "reliability_score": reliability_score,
            "sensor_disagreement_status": sensor_disagreement_status or "likely_real_variability",
            "disagreement_spread_awc_pct": disagreement_spread_awc_pct,
            "is_connected": is_connected,
            "automation_enabled": automation_enabled,
            "manual_hold_lock": manual_hold_lock,
            "mqtt_command_topic": mqtt_command_topic,
            "actuator_id": f"VALVE-{probe_id or zone_id[-6:].upper()}",
            "target_volume_liters": target_liters if valve_state == "OPEN" else 0.0,
            "estimated_duration_min": est_duration_min if valve_state == "OPEN" else 0.0,
            "flow_rate_lpm": flow_lpm,
            "reason": {
                "en": reason_en,
                "hi": reason_hi,
            },
            "evaluated_at": ts,
        }

    # Gate 0: Operator manual fail-safe hold / automation disabled
    if manual_hold_lock or not automation_enabled:
        return build_result(
            valve_state="CLOSED",
            pump_state="OFF",
            gate_status="MANUAL_HOLD_LOCK",
            manual_check_required=manual_hold_lock,
            blocked_by="operator_lock",
            reason_en="Hardware automation is paused by operator fail-safe lock. Valve held CLOSED.",
            reason_hi="ऑपरेटर सुरक्षा लॉक के कारण स्वचालित सिंचाई रुकी हुई है। वाल्व बंद रखा गया है।",
        )

    # Gate 1: Connectivity drop or disconnected in-field probe
    if not is_connected or probe_status == "DISCONNECTED":
        return build_result(
            valve_state="CLOSED",
            pump_state="OFF",
            gate_status="FAILSAFE_HELD_CLOSED",
            manual_check_required=True,
            blocked_by="connectivity_drop",
            reason_en=(
                "Connectivity dropped / probe offline. Valve held CLOSED automatically; "
                "inspect field node link and verify soil moisture manually."
            ),
            reason_hi=(
                "सेंसर कनेक्टिविटी टूट गई है। वाल्व स्वतः बंद रखा गया है—कृपया खेत में जाकर "
                "प्रॉब और नमी की प्रत्यक्ष जांच करें।"
            ),
        )

    # Gate 2: Sensor disagreement spike or physical probe fault (air pocket / biofouling / spike)
    if sensor_disagreement_status == "possible_sensor_fault" or probe_status in {
        "AIR_POCKET",
        "BIOFOULING_DRIFT",
        "SENSOR_SPIKE",
    }:
        detail = (
            f"Inter-zone sensor disagreement spike detected"
            if sensor_disagreement_status == "possible_sensor_fault"
            else f"Module B flagged probe fault ({probe_status})"
        )
        return build_result(
            valve_state="CLOSED",
            pump_state="OFF",
            gate_status="FAILSAFE_HELD_CLOSED",
            manual_check_required=True,
            blocked_by="sensor_disagreement_or_fault",
            reason_en=(
                f"{detail}. Valve held CLOSED to prevent flooding or under-watering. "
                f"Perform manual root-zone verification."
            ),
            reason_hi=(
                f"सेंसर डेटा में असंगति/खराबी ({probe_status}) पाई गई है। गलत सिंचाई रोकने के लिए "
                f"वाल्व बंद रखा गया है—कृपया प्रत्यक्ष जांच करें।"
            ),
        )

    # Gate 3: Hyperlocal Rainfall Radar Auto-Pause
    if auto_paused_for_rain:
        return build_result(
            valve_state="CLOSED",
            pump_state="OFF",
            gate_status="PAUSED_RAIN_RADAR",
            manual_check_required=False,
            blocked_by="rain_radar_autopause",
            reason_en="Valve held CLOSED by Hyperlocal Rainfall Radar Auto-Pause (incoming rain expected).",
            reason_hi="आने वाली बारिश के रडार अलर्ट के कारण वाल्व स्वतः बंद रखा गया है।",
        )

    # Gate 4: Decision Engine Abstention
    if decision == "INSUFFICIENT_DATA_VERIFY_MANUALLY":
        return build_result(
            valve_state="CLOSED",
            pump_state="OFF",
            gate_status="FAILSAFE_HELD_CLOSED",
            manual_check_required=True,
            blocked_by="engine_abstention",
            reason_en=(
                "Decision engine abstained due to low reliability or threshold uncertainty. "
                "Valve held CLOSED; manual field verification required."
            ),
            reason_hi=(
                "कम विश्वसनीयता के कारण इंजन ने निर्णय रोक दिया है। वाल्व बंद है—कृपया खेत की प्रत्यक्ष जांच करें।"
            ),
        )

    # Gate 5: Optimal moisture / No irrigation needed
    if decision == "NO_IRRIGATION_NEEDED":
        return build_result(
            valve_state="CLOSED",
            pump_state="OFF",
            gate_status="STANDBY_MOISTURE_OPTIMAL",
            manual_check_required=False,
            blocked_by=None,
            reason_en="Soil moisture is within safe crop range. Valve remains CLOSED in standby.",
            reason_hi="मृदा नमी सुरक्षित स्तर पर है। वाल्व स्टैंडबाय (बंद) स्थिति में है।",
        )

    # Gate 6: Confidence-Gated Actuation — ONLY open valve & start pump when Confidence Band is HIGH
    if decision == "IRRIGATE" and confidence_band == "HIGH" and reliability_score >= 0.80:
        return build_result(
            valve_state="OPEN",
            pump_state="RUNNING",
            gate_status="AUTO_ACTIVE_HIGH_CONFIDENCE",
            manual_check_required=False,
            blocked_by=None,
            reason_en=(
                f"HIGH confidence verified (DRS {reliability_score*100:.0f}%). Solenoid valve OPENED and pump RUNNING "
                f"for {net_irrigation_req_mm:.1f} mm (~{est_duration_min:.0f} min)."
            ),
            reason_hi=(
                f"उच्च विश्वास (HIGH Confidence, DRS {reliability_score*100:.0f}%) सत्यापित। "
                f"{net_irrigation_req_mm:.1f} मिमी सिंचाई (~{est_duration_min:.0f} मिनट) के लिए वाल्व और पंप चालू हैं।"
            ),
        )

    # Gate 7: IRRIGATE recommended, but Confidence Band is NOT HIGH (e.g., MODERATE)
    return build_result(
        valve_state="CLOSED",
        pump_state="OFF",
        gate_status="CONFIDENCE_GATE_BLOCKED",
        manual_check_required=True,
        blocked_by="non_high_confidence_band",
        reason_en=(
            f"Watering advised, but Confidence Band is {confidence_band} (automation requires HIGH confidence). "
            f"Valve held CLOSED — please verify manually before opening pump."
        ),
        reason_hi=(
            f"सिंचाई का सुझाव है लेकिन विश्वास स्तर ({confidence_band}) HIGH नहीं है। "
            f"वाल्व बंद रखा गया है—कृपया जांच के बाद ही पंप चलाएं।"
        ),
    )
