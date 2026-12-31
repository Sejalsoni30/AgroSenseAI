"""
Module B: Pre-Decision Data Reliability Layer
Evaluates input reliability before any decision is made.
Calculates individual penalties, the overall Data Reliability Score (DRS),
and Probe Health diagnostics (biofouling, air pockets, disconnected sensors).
"""

from typing import Dict, Any, List, Optional
from datetime import datetime, timezone
import numpy as np

PENALTY_WEIGHTS = {
    "missing_soil_moisture": 0.40,
    "missing_temperature": 0.20,
    "missing_humidity": 0.15,
    "missing_rainfall": 0.15,
    "physically_impossible_moisture": 0.35,
    "physically_impossible_temp": 0.25,
    "sensor_spike_detected": 0.25,
    "stale_weather_data": 0.15,
    "inconsistent_timestamp": 0.10,
    "suspected_calibration_drift": 0.20,
    "high_sensor_disagreement": 0.15,
    "suspected_air_pocket": 0.35,
    "suspected_biofouling_drift": 0.25,
    "probe_disconnected": 0.40,
    "stale_probe_heartbeat": 0.25,
}


def check_physical_bounds(
    soil_moisture: Optional[float],
    soil_sat: float,
    soil_pwp: float,
    temperature: Optional[float],
    humidity: Optional[float]
) -> List[Dict[str, Any]]:
    """Checks if sensor readings violate biological/physical limits."""
    violations = []

    if soil_moisture is not None:
        # Moisture cannot physically exceed soil saturation + 15% (ponding) or be negative
        if soil_moisture < 0.0 or soil_moisture > (soil_sat * 1.15):
            violations.append({
                "field": "soil_moisture",
                "value": soil_moisture,
                "reason": f"Value {soil_moisture*100:.1f}% exceeds physical limit for this soil (sat: {soil_sat*100:.1f}%)",
                "penalty_code": "physically_impossible_moisture",
                "penalty": PENALTY_WEIGHTS["physically_impossible_moisture"]
            })

    if temperature is not None:
        if temperature < -20.0 or temperature > 60.0:
            violations.append({
                "field": "temperature",
                "value": temperature,
                "reason": f"Temperature {temperature}°C outside plausible agricultural envelope (-20°C to 60°C)",
                "penalty_code": "physically_impossible_temp",
                "penalty": PENALTY_WEIGHTS["physically_impossible_temp"]
            })

    if humidity is not None:
        if humidity < 0.0 or humidity > 100.0:
            violations.append({
                "field": "humidity",
                "value": humidity,
                "reason": f"Relative humidity {humidity}% outside [0, 100%]",
                "penalty_code": "physically_impossible_temp",
                "penalty": 0.10
            })

    return violations


def detect_spikes_mad(
    current_value: float,
    recent_history: List[float],
    threshold_factor: float = 3.5
) -> Optional[Dict[str, Any]]:
    """
    Robust spike detection using Median Absolute Deviation (MAD).
    MAD = median(|x_i - median(x)|).
    A reading is an outlier if |x - median| > threshold_factor * 1.4826 * MAD.
    """
    if not recent_history or len(recent_history) < 4:
        return None

    series = np.array(recent_history, dtype=float)
    med = np.median(series)
    mad = np.median(np.abs(series - med))

    # If MAD is near zero (e.g. constant readings), use small epsilon
    normalizer = max(0.005, 1.4826 * mad)
    diff = abs(current_value - med)
    modified_z = diff / normalizer

    if modified_z > threshold_factor:
        return {
            "type": "spike_anomaly",
            "current_value": current_value,
            "median": float(med),
            "mad": float(mad),
            "modified_z_score": round(float(modified_z), 2),
            "penalty_code": "sensor_spike_detected",
            "penalty": PENALTY_WEIGHTS["sensor_spike_detected"]
        }
    return None


def diagnose_probe_health(
    soil_moisture: Optional[float],
    temperature: Optional[float],
    humidity: Optional[float],
    soil_sat: float,
    soil_pwp: float,
    penalties: List[Dict[str, Any]],
    reliability_score: float,
    is_connected: bool = True,
    heartbeat_age_seconds: Optional[int] = None,
    ec_ds_m: Optional[float] = None,
    recent_moisture_history: Optional[List[float]] = None,
    et0_mm: float = 3.5,
    rainfall: Optional[float] = None,
) -> Dict[str, Any]:
    """
    Synthesizes Module B physical checks into an actionable Probe Health status
    for live IoT streams: detects Disconnected Sensors, Air Pockets, Biofouling/Salinity
    Drift, and Transient Spikes.
    """
    detected_anomalies: List[str] = []
    penalty_codes = {p["code"] for p in penalties}

    # 1. Disconnected / dropped telemetry check
    if (
        not is_connected
        or soil_moisture is None
        or (heartbeat_age_seconds is not None and heartbeat_age_seconds > 30)
        or "probe_disconnected" in penalty_codes
        or "stale_probe_heartbeat" in penalty_codes
    ):
        if not is_connected or "probe_disconnected" in penalty_codes:
            detected_anomalies.append("Probe gateway link offline / packet stream interrupted")
        if soil_moisture is None:
            detected_anomalies.append("Null volumetric water content payload from probe")
        if heartbeat_age_seconds is not None and heartbeat_age_seconds > 30:
            detected_anomalies.append(f"Stale heartbeat ({heartbeat_age_seconds}s > 30s live limit)")

        return {
            "status": "DISCONNECTED",
            "label": "Sensor Disconnected",
            "severity": "offline",
            "summary": "In-field probe telemetry stopped or heartbeat expired. Gatekeeper froze automated irrigation.",
            "recommended_action": "Inspect LoRa/MQTT gateway battery, cable harness, and signal RSSI.",
            "detected_anomalies": detected_anomalies,
            "drs_score": reliability_score,
            "heartbeat_age_seconds": heartbeat_age_seconds or 0,
        }

    # 2. Air pocket / soil shrinkage check (dielectric permittivity drops toward ~1)
    air_pocket_floor = max(0.045, soil_pwp * 0.55)
    is_sudden_drop = False
    if recent_moisture_history and len(recent_moisture_history) >= 3:
        recent_med = float(np.median(np.array(recent_moisture_history[-6:], dtype=float)))
        if (recent_med - soil_moisture) > 0.08:
            is_sudden_drop = True

    if (
        "suspected_air_pocket" in penalty_codes
        or soil_moisture < air_pocket_floor
        or (is_sudden_drop and soil_moisture < soil_pwp)
    ):
        detected_anomalies.append(
            f"Dielectric drop to {soil_moisture*100:.1f}% (< {air_pocket_floor*100:.1f}% air-gap floor)"
        )
        if is_sudden_drop:
            detected_anomalies.append("Abrupt negative step-change consistent with soil cracking / air gap")
        return {
            "status": "AIR_POCKET",
            "label": "Air Pocket Detected",
            "severity": "critical",
            "summary": "Moisture dropped near air dielectric baseline; soil shrinkage or loose probe sleeve suspected.",
            "recommended_action": "Re-seat capacitance probe tightly into moist root-zone soil and backfill air gaps.",
            "detected_anomalies": detected_anomalies,
            "drs_score": reliability_score,
            "heartbeat_age_seconds": heartbeat_age_seconds or 0,
        }

    # 3. Biofouling / salinity drift check (biofilm or high EC inflates permittivity or flatlines probe)
    has_flatline = "suspected_calibration_drift" in penalty_codes or "suspected_biofouling_drift" in penalty_codes
    high_ec_drift = ec_ds_m is not None and ec_ds_m > 3.5
    over_sat_drift = soil_moisture > (soil_sat * 1.02) and (rainfall is None or rainfall < 2.0)

    if has_flatline or high_ec_drift or over_sat_drift:
        if has_flatline:
            detected_anomalies.append(
                f"Frozen capacitance output (<0.2% change) under {et0_mm:.1f} mm/d evaporative demand"
            )
        if high_ec_drift:
            detected_anomalies.append(
                f"Elevated pore-water salinity/EC ({ec_ds_m:.1f} dS/m > 3.5 dS/m) biasing FDR permittivity"
            )
        if over_sat_drift:
            detected_anomalies.append(
                f"Apparent moisture {soil_moisture*100:.1f}% exceeds soil saturation ({soil_sat*100:.1f}%) without rainfall"
            )
        return {
            "status": "BIOFOULING_DRIFT",
            "label": "Biofouling / Salinity Drift",
            "severity": "warning",
            "summary": "Probe dielectric response shows biofilm coating, salt buildup, or calibration lock.",
            "recommended_action": "Clean sensor electrodes, flush root-zone salts, and run two-point recalibration.",
            "detected_anomalies": detected_anomalies,
            "drs_score": reliability_score,
            "heartbeat_age_seconds": heartbeat_age_seconds or 0,
        }

    # 4. Transient Spike check (MAD)
    if "sensor_spike_detected" in penalty_codes:
        detected_anomalies.append("High-frequency MAD outlier spike filtered by Module B")
        return {
            "status": "SENSOR_SPIKE",
            "label": "Transient Spike",
            "severity": "warning",
            "summary": "Single-packet electrical or irrigation-splash spike detected against rolling MAD window.",
            "recommended_action": "Hold action for 2-3 telemetry intervals to confirm reading stability.",
            "detected_anomalies": detected_anomalies,
            "drs_score": reliability_score,
            "heartbeat_age_seconds": heartbeat_age_seconds or 0,
        }

    # 5. Other degradation (e.g., stale weather or missing ambient field)
    if reliability_score < 0.80:
        for p in penalties:
            detected_anomalies.append(p["description"])
        return {
            "status": "DEGRADED",
            "label": "Degraded Telemetry",
            "severity": "warning",
            "summary": "Auxiliary meteorological or sensor fields are partially degraded.",
            "recommended_action": "Verify weather sync and secondary sensor channels.",
            "detected_anomalies": detected_anomalies,
            "drs_score": reliability_score,
            "heartbeat_age_seconds": heartbeat_age_seconds or 0,
        }

    return {
        "status": "HEALTHY",
        "label": "Probe Healthy",
        "severity": "healthy",
        "summary": "Real-time probe telemetry passed all physical, MAD, and drift checks.",
        "recommended_action": "Normal automated FAO-56 monitoring active.",
        "detected_anomalies": [],
        "drs_score": reliability_score,
        "heartbeat_age_seconds": heartbeat_age_seconds or 0,
    }


def evaluate_data_reliability(
    soil_moisture: Optional[float],
    temperature: Optional[float],
    humidity: Optional[float],
    rainfall: Optional[float],
    weather_age_seconds: int = 0,
    timestamp_iso: Optional[str] = None,
    recent_moisture_history: Optional[List[float]] = None,
    soil_type: str = "loam",
    soil_sat: float = 0.47,
    soil_pwp: float = 0.12,
    et0_mm: float = 3.5,
    heartbeat_age_seconds: Optional[int] = None,
    is_connected: bool = True,
    ec_ds_m: Optional[float] = None,
) -> Dict[str, Any]:
    """
    Computes the comprehensive Data Reliability Score (DRS), returns
    transparent penalty breakdowns, and runs Probe Health diagnostics.
    """
    penalties = []
    input_status = {}

    # 0. Live IoT Gateway Heartbeat & Link Checks
    if not is_connected:
        penalties.append({
            "code": "probe_disconnected",
            "description": "In-field probe telemetry stream is disconnected or offline",
            "penalty": PENALTY_WEIGHTS["probe_disconnected"]
        })
    elif heartbeat_age_seconds is not None and heartbeat_age_seconds > 30:
        penalties.append({
            "code": "stale_probe_heartbeat",
            "description": f"Live probe heartbeat stale ({heartbeat_age_seconds}s since last packet)",
            "penalty": PENALTY_WEIGHTS["stale_probe_heartbeat"]
        })

    # 1. Missingness checks
    if soil_moisture is None:
        penalties.append({
            "code": "missing_soil_moisture",
            "description": "Root-zone soil moisture reading is missing",
            "penalty": PENALTY_WEIGHTS["missing_soil_moisture"]
        })
        input_status["soil_moisture"] = "missing"
    else:
        input_status["soil_moisture"] = "present"

    if temperature is None:
        penalties.append({
            "code": "missing_temperature",
            "description": "Temperature is missing",
            "penalty": PENALTY_WEIGHTS["missing_temperature"]
        })
        input_status["temperature"] = "missing"
    else:
        input_status["temperature"] = "present"

    if humidity is None:
        penalties.append({
            "code": "missing_humidity",
            "description": "Relative humidity is missing",
            "penalty": PENALTY_WEIGHTS["missing_humidity"]
        })
        input_status["humidity"] = "missing"
    else:
        input_status["humidity"] = "present"

    if rainfall is None:
        penalties.append({
            "code": "missing_rainfall",
            "description": "Rainfall data is missing",
            "penalty": PENALTY_WEIGHTS["missing_rainfall"]
        })
        input_status["rainfall"] = "missing"
    else:
        input_status["rainfall"] = "present"

    # 2. Physical boundary plausibility & Air Pocket floor check
    bound_violations = check_physical_bounds(
        soil_moisture, soil_sat, soil_pwp, temperature, humidity
    )
    for v in bound_violations:
        penalties.append({
            "code": v["penalty_code"],
            "description": v["reason"],
            "penalty": v["penalty"]
        })

    air_pocket_floor = max(0.045, soil_pwp * 0.55)
    if soil_moisture is not None and 0.0 <= soil_moisture < air_pocket_floor:
        penalties.append({
            "code": "suspected_air_pocket",
            "description": (
                f"Moisture {soil_moisture*100:.1f}% dropped below air-pocket dielectric threshold "
                f"({air_pocket_floor*100:.1f}% for {soil_type})"
            ),
            "penalty": PENALTY_WEIGHTS["suspected_air_pocket"]
        })

    # 3. Robust Spike detection on moisture
    if soil_moisture is not None and recent_moisture_history and len(recent_moisture_history) >= 4:
        spike_info = detect_spikes_mad(soil_moisture, recent_moisture_history)
        if spike_info:
            penalties.append({
                "code": spike_info["penalty_code"],
                "description": f"Moisture spike detected (Modified Z-score {spike_info['modified_z_score']} > 3.5)",
                "penalty": spike_info["penalty"],
                "details": spike_info
            })

    # 4. Stale weather telemetry (> 3 hours = 10800s)
    if weather_age_seconds > 10800:
        age_hours = round(weather_age_seconds / 3600.0, 1)
        penalties.append({
            "code": "stale_weather_data",
            "description": f"Weather forecast data is {age_hours} hours old (> 3.0h threshold)",
            "penalty": PENALTY_WEIGHTS["stale_weather_data"]
        })

    # 5. Timestamp validation
    if timestamp_iso:
        try:
            ts = datetime.fromisoformat(timestamp_iso.replace("Z", "+00:00"))
            now = datetime.now(timezone.utc)
            delta_seconds = (ts - now).total_seconds()
            if delta_seconds > 600:  # More than 10 mins in the future
                penalties.append({
                    "code": "inconsistent_timestamp",
                    "description": "Timestamp is set in the future",
                    "penalty": PENALTY_WEIGHTS["inconsistent_timestamp"]
                })
        except Exception:
            pass

    # 6. Suspected calibration drift / Biofouling & Salinity check
    if recent_moisture_history and len(recent_moisture_history) >= 6 and soil_moisture is not None:
        last_readings = recent_moisture_history[-5:] + [soil_moisture]
        spread = max(last_readings) - min(last_readings)
        if spread < 0.002 and et0_mm > 4.0 and (rainfall is None or rainfall == 0):
            penalties.append({
                "code": "suspected_calibration_drift",
                "description": "Moisture is completely frozen (< 0.2% change) under high evaporative demand (> 4mm/day)",
                "penalty": PENALTY_WEIGHTS["suspected_calibration_drift"]
            })

    if ec_ds_m is not None and ec_ds_m > 3.5:
        penalties.append({
            "code": "suspected_biofouling_drift",
            "description": f"High pore-water EC ({ec_ds_m:.1f} dS/m > 3.5 dS/m) causing FDR dielectric biofouling drift",
            "penalty": PENALTY_WEIGHTS["suspected_biofouling_drift"]
        })

    # Compute aggregate DRS (clamped between 0.0 and 1.0)
    total_penalty = sum(p["penalty"] for p in penalties)
    reliability_score = max(0.0, min(1.0, 1.0 - total_penalty))
    reliability_score = round(reliability_score, 3)

    # Classify reliability status
    if reliability_score >= 0.80:
        status_category = "HIGH_CONFIDENCE"
    elif reliability_score >= 0.65:
        status_category = "MODERATE_CONFIDENCE"
    else:
        status_category = "DEGRADED_UNRELIABLE"

    probe_health = diagnose_probe_health(
        soil_moisture=soil_moisture,
        temperature=temperature,
        humidity=humidity,
        soil_sat=soil_sat,
        soil_pwp=soil_pwp,
        penalties=penalties,
        reliability_score=reliability_score,
        is_connected=is_connected,
        heartbeat_age_seconds=heartbeat_age_seconds,
        ec_ds_m=ec_ds_m,
        recent_moisture_history=recent_moisture_history,
        et0_mm=et0_mm,
        rainfall=rainfall,
    )

    return {
        "reliability_score": reliability_score,
        "status_category": status_category,
        "is_reliable": reliability_score >= 0.65,
        "total_penalty": round(total_penalty, 3),
        "penalties": penalties,
        "input_status": input_status,
        "probe_health": probe_health,
        "formula": "DRS = max(0.0, 1.0 - sum(individual_penalties))"
    }
