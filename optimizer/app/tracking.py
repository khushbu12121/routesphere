"""GPS processing: ETA, movement simulation, latest-position projection and fleet reporting."""
import math
import random
from collections import defaultdict
from datetime import timedelta

from .geo import bearing_deg, haversine_km, road_km
from .models import EtaRequest, GpsEvent, ProjectionRequest, SimulateRequest
from .routing import _now, simulate_route


def eta(req: EtaRequest) -> dict:
    t0 = _now(req.departure_time)
    walk, total_km, _, _ = simulate_route(req.position.lat, req.position.lng, t0, req.stops, req.avg_speed_kmh)
    arrivals = [{"stop_id": s.id, "arrival": a.isoformat(), "leg_distance_km": round(km, 2)} for s, (a, km, _) in zip(req.stops, walk)]
    return {"arrivals": arrivals, "final_eta": walk[-1][0], "total_distance_km": round(total_km, 2)}


def simulate(req: SimulateRequest) -> dict:
    """SIMULATED GPS: advance along the straight line to the destination at avg speed, with jitter."""
    rng = random.Random(req.seed)
    t = _now(req.start_time)
    lat, lng = req.start.lat, req.start.lng
    step_km = req.avg_speed_kmh * req.interval_sec / 3600 * rng.uniform(0.8, 1.15)
    points = []
    for _ in range(req.steps):
        remaining = road_km(lat, lng, req.destination.lat, req.destination.lng)
        if remaining < 0.05:
            break
        f = min(1.0, step_km / remaining)
        heading = bearing_deg(lat, lng, req.destination.lat, req.destination.lng)
        lat = lat + (req.destination.lat - lat) * f
        lng = lng + (req.destination.lng - lng) * f
        if f < 1:  # small lateral wobble so the trail looks like real roads, never past the destination
            lat += rng.uniform(-0.0006, 0.0006)
            lng += rng.uniform(-0.0006, 0.0006)
        t = t + timedelta(seconds=req.interval_sec)
        points.append({"lat": round(lat, 6), "lng": round(lng, 6), "recorded_at": t.isoformat(),
                       "speed_kmh": round(step_km * 3600 / req.interval_sec, 1), "heading": round(heading, 1)})
    return {"points": points, "simulated": True}


def project_latest(req: ProjectionRequest) -> dict:
    """
    Build a trustworthy latest position per vehicle from an unordered, possibly duplicated stream.
      - duplicates (same vehicle_id + event_id) are counted once
      - events are ordered by recorded_at (device time), not arrival order
      - a fix implying an impossible speed from the last trusted fix is flagged and skipped
    """
    seen: set[tuple[str, str]] = set()
    by_vehicle: dict[str, list[GpsEvent]] = defaultdict(list)
    duplicates = 0
    for e in req.events:
        key = (e.vehicle_id, e.event_id)
        if key in seen:
            duplicates += 1
            continue
        seen.add(key)
        by_vehicle[e.vehicle_id].append(e)

    result, anomalies = {}, []
    for vid, evs in by_vehicle.items():
        evs.sort(key=lambda e: e.recorded_at)
        trusted = evs[0]
        for e in evs[1:]:
            hours = (e.recorded_at - trusted.recorded_at).total_seconds() / 3600
            km = haversine_km(trusted.lat, trusted.lng, e.lat, e.lng)
            if hours <= 0:
                continue
            if km > 0.5 and km / hours > req.max_plausible_kmh:
                anomalies.append({"vehicle_id": vid, "event_id": e.event_id, "implied_kmh": round(km / hours)})
                continue
            trusted = e
        result[vid] = {"lat": trusted.lat, "lng": trusted.lng, "recorded_at": trusted.recorded_at.isoformat(), "event_id": trusted.event_id}
    return {"latest": result, "duplicates": duplicates, "anomalies": anomalies}


def fleet_report(req: ProjectionRequest) -> dict:
    """Aggregate per-vehicle movement: distance, moving time, average and max speed."""
    projected = project_latest(req)
    bad = {(a["vehicle_id"], a["event_id"]) for a in projected["anomalies"]}
    seen, by_vehicle = set(), defaultdict(list)
    for e in req.events:
        k = (e.vehicle_id, e.event_id)
        if k in seen or k in bad:
            continue
        seen.add(k)
        by_vehicle[e.vehicle_id].append(e)
    vehicles = []
    for vid, evs in by_vehicle.items():
        evs.sort(key=lambda e: e.recorded_at)
        dist = 0.0
        max_speed = 0.0
        for a, b in zip(evs, evs[1:]):
            km = haversine_km(a.lat, a.lng, b.lat, b.lng)
            hrs = (b.recorded_at - a.recorded_at).total_seconds() / 3600
            dist += km
            if hrs > 0:
                max_speed = max(max_speed, km / hrs)
        span_h = (evs[-1].recorded_at - evs[0].recorded_at).total_seconds() / 3600 if len(evs) > 1 else 0
        vehicles.append({"vehicle_id": vid, "events": len(evs), "distance_km": round(dist, 2),
                         "active_minutes": round(span_h * 60, 1), "avg_speed_kmh": round(dist / span_h, 1) if span_h > 0 else 0,
                         "max_speed_kmh": round(max_speed, 1), "last_seen": evs[-1].recorded_at.isoformat()})
    vehicles.sort(key=lambda v: -v["distance_km"])
    total = sum(v["distance_km"] for v in vehicles)
    return {"vehicles": vehicles, "total_distance_km": round(total, 2), "duplicates": projected["duplicates"], "anomalies": projected["anomalies"]}
