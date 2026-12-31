"""
Module H: Instant Bilingual Alerting Engine (English & Hindi)
Evaluates safety-critical agronomic & telemetry conditions to trigger instant
WhatsApp, SMS, and Push alerts when:
  1. Root-zone moisture approaches Permanent Wilting Point (PWP)
  2. Data Reliability Score (DRS) drops below 65%
  3. Decision engine triggers a safe abstention (INSUFFICIENT_DATA_VERIFY_MANUALLY)
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional


def evaluate_alert_triggers(
    decision: str,
    reliability_score: float,
    soil_moisture_vol: Optional[float],
    theta_pwp: float,
    theta_refill_threshold: float,
    dr_mm: float,
    taw_mm: float,
    stress_ratio: float,
    crop_name: str = "crop",
    zone_id: str = "zone-default",
    probe_health: Optional[Dict[str, Any]] = None,
    abstention_reason: Optional[str] = None,
    timestamp_iso: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """
    Deterministically checks all 3 alert triggers and returns structured
    bilingual (English + Hindi) notification payloads.
    """
    ts = timestamp_iso or datetime.now(timezone.utc).isoformat()
    alerts: List[Dict[str, Any]] = []

    drs_pct = round(reliability_score * 100.0, 1)
    pwp_pct = round(theta_pwp * 100.0, 1)
    sm_pct = round(soil_moisture_vol * 100.0, 1) if soil_moisture_vol is not None else None
    probe_status = (probe_health or {}).get("status", "HEALTHY")
    probe_label = (probe_health or {}).get("label", "Probe")

    # 1. Root-zone moisture approaching Permanent Wilting Point (PWP)
    # Only flag physical drought proximity when reading is above air-pocket floor
    air_pocket_floor = max(0.045, theta_pwp * 0.55)
    is_valid_soil_reading = (
        soil_moisture_vol is not None
        and soil_moisture_vol >= air_pocket_floor
        and probe_status not in {"AIR_POCKET", "DISCONNECTED"}
    )
    wilting_proximity_vol = theta_pwp + 0.03  # Within 3% volumetric water of PWP
    if is_valid_soil_reading and (
        soil_moisture_vol <= wilting_proximity_vol or (taw_mm > 0 and (dr_mm / taw_mm) >= 0.85)
    ):
        margin_pct = round(max(0.0, (soil_moisture_vol - theta_pwp) * 100.0), 1)
        en_title = f"Critical Moisture Alert: Approaching Wilting Point ({sm_pct}%)"
        hi_title = f"गंभीर नमी चेतावनी: मुरझाने की सीमा के करीब ({sm_pct}%)"
        en_msg = (
            f"[{crop_name.title()}] Root-zone moisture is {sm_pct}% (only +{margin_pct}% above "
            f"Permanent Wilting Point {pwp_pct}%). Depletion {dr_mm:.1f}/{taw_mm:.1f} mm. "
            f"Irrigate immediately to prevent crop water stress."
        )
        hi_msg = (
            f"[{crop_name.title()}] जड़ क्षेत्र की नमी {sm_pct}% रह गई है (मुरझाने की सीमा {pwp_pct}% से "
            f"केवल +{margin_pct}% ऊपर)। जल कमी {dr_mm:.1f}/{taw_mm:.1f} मिमी है। फसल को नुकसान से बचाने के लिए तुरंत सिंचाई करें।"
        )
        alerts.append({
            "trigger_type": "WILTING_POINT_PROXIMITY",
            "severity": "critical",
            "timestamp": ts,
            "zone_id": zone_id,
            "title": {"en": en_title, "hi": hi_title},
            "message": {"en": en_msg, "hi": hi_msg},
            "sms_body": f"AgroSenseAI: {en_msg} | {hi_msg}",
            "metrics": {
                "soil_moisture_pct": sm_pct,
                "theta_pwp_pct": pwp_pct,
                "drs_pct": drs_pct,
                "dr_mm": dr_mm,
                "taw_mm": taw_mm,
                "stress_ratio": stress_ratio,
                "decision": decision,
                "probe_health_status": probe_status,
            },
        })

    # 2. Data Reliability Score (DRS) drops below 65%
    if reliability_score < 0.65:
        en_title = f"Sensor Reliability Alert: DRS Dropped to {drs_pct:.0f}% (< 65%)"
        hi_title = f"सेंसर विश्वसनीयता चेतावनी: DRS गिरकर {drs_pct:.0f}% हुआ (< 65%)"
        en_msg = (
            f"Data Reliability Score fell to {drs_pct:.0f}% (Probe Health: {probe_label}). "
            f"Automated watering paused by Module B safety gatekeeper."
        )
        hi_msg = (
            f"डेटा विश्वसनीयता स्कोर (DRS) {drs_pct:.0f}% से नीचे गिर गया है (प्रोब स्थिति: {probe_label})। "
            f"सुरक्षा के लिए स्वचालित सिंचाई रोक दी गई है।"
        )
        alerts.append({
            "trigger_type": "LOW_DRS",
            "severity": "critical" if reliability_score < 0.50 else "warning",
            "timestamp": ts,
            "zone_id": zone_id,
            "title": {"en": en_title, "hi": hi_title},
            "message": {"en": en_msg, "hi": hi_msg},
            "sms_body": f"AgroSenseAI: {en_msg} | {hi_msg}",
            "metrics": {
                "soil_moisture_pct": sm_pct,
                "theta_pwp_pct": pwp_pct,
                "drs_pct": drs_pct,
                "decision": decision,
                "probe_health_status": probe_status,
            },
        })

    # 3. Safe Abstention Triggered (INSUFFICIENT_DATA_VERIFY_MANUALLY)
    if decision == "INSUFFICIENT_DATA_VERIFY_MANUALLY":
        reason_text = abstention_reason or "High epistemic uncertainty or degraded sensor telemetry."
        en_title = "Safe Abstention Active: Manual Field Check Required"
        hi_title = "सुरक्षित विराम सक्रिय: खेत की प्रत्यक्ष जांच आवश्यक"
        en_msg = (
            f"AgroSenseAI abstained from issuing an automatic irrigation command "
            f"(DRS {drs_pct:.0f}%, Probe: {probe_label}). Reason: {reason_text} Please verify soil moisture manually."
        )
        hi_msg = (
            f"AgroSenseAI ने सुरक्षा कारणों से स्वचालित सिंचाई निर्णय रोक दिया है "
            f"(DRS {drs_pct:.0f}%, प्रोब: {probe_label})। कृपया खेत में मिट्टी की नमी की प्रत्यक्ष जांच करें।"
        )
        alerts.append({
            "trigger_type": "SAFE_ABSTENTION",
            "severity": "warning" if reliability_score >= 0.65 else "critical",
            "timestamp": ts,
            "zone_id": zone_id,
            "title": {"en": en_title, "hi": hi_title},
            "message": {"en": en_msg, "hi": hi_msg},
            "sms_body": f"AgroSenseAI: {en_msg} | {hi_msg}",
            "metrics": {
                "soil_moisture_pct": sm_pct,
                "theta_pwp_pct": pwp_pct,
                "drs_pct": drs_pct,
                "decision": decision,
                "probe_health_status": probe_status,
            },
        })

    return alerts
