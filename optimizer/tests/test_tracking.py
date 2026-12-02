from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)
T0 = datetime(2026, 12, 1, 9, 0, tzinfo=timezone.utc)


def ev(eid, minute, lat, lng, vid="V1"):
    return {"event_id": eid, "vehicle_id": vid, "lat": lat, "lng": lng, "recorded_at": (T0 + timedelta(minutes=minute)).isoformat()}


def test_eta_adds_travel_and_service_time():
    r = client.post("/eta", json={"position": {"lat": 28.5355, "lng": 77.2710}, "stops": [{"id": "d", "lat": 28.5355, "lng": 77.3710, "service_min": 5}],
                                  "avg_speed_kmh": 30, "departure_time": T0.isoformat()}).json()
    eta = datetime.fromisoformat(r["final_eta"])
    # ~9.8 km straight * 1.3 road factor ≈ 12.7 km at 30 km/h ≈ 25 min
    assert 20 <= (eta - T0).total_seconds() / 60 <= 30
    assert r["total_distance_km"] > 12


def test_simulation_moves_toward_destination_and_is_deterministic():
    body = {"start": {"lat": 28.5355, "lng": 77.2710}, "destination": {"lat": 28.6315, "lng": 77.2167}, "steps": 5, "start_time": T0.isoformat(), "seed": 1}
    a = client.post("/simulate", json=body).json()
    b = client.post("/simulate", json=body).json()
    assert a == b and a["simulated"] is True
    lats = [p["lat"] for p in a["points"]]
    assert lats == sorted(lats)  # moving north toward Connaught Place
    times = [p["recorded_at"] for p in a["points"]]
    assert times == sorted(times)


def test_simulation_stops_at_destination():
    body = {"start": {"lat": 28.5355, "lng": 77.2710}, "destination": {"lat": 28.5360, "lng": 77.2715}, "steps": 10, "start_time": T0.isoformat(), "seed": 3}
    pts = client.post("/simulate", json=body).json()["points"]
    assert len(pts) < 10
    assert abs(pts[-1]["lat"] - 28.5360) < 1e-4


def test_projection_handles_duplicates_and_out_of_order():
    events = [ev("e1", 0, 28.50, 77.20), ev("e3", 10, 28.52, 77.22), ev("e2", 5, 28.51, 77.21), ev("e3", 10, 28.52, 77.22)]
    r = client.post("/tracking/project", json={"events": events}).json()
    assert r["duplicates"] == 1
    # Latest is by device time (e3), even though e2 arrived after it.
    assert r["latest"]["V1"]["event_id"] == "e3"


def test_projection_skips_impossible_jump():
    events = [ev("e1", 0, 28.50, 77.20), ev("glitch", 1, 19.07, 72.87), ev("e2", 2, 28.501, 77.201)]
    r = client.post("/tracking/project", json={"events": events}).json()
    assert r["latest"]["V1"]["event_id"] == "e2"
    assert r["anomalies"][0]["event_id"] == "glitch"


def test_invalid_gps_coordinates_rejected():
    r = client.post("/tracking/project", json={"events": [ev("x", 0, 123.0, 77.2)]})
    assert r.status_code == 422


def test_fleet_report_aggregates_per_vehicle():
    events = [ev("a1", 0, 28.50, 77.20), ev("a2", 30, 28.55, 77.20), ev("b1", 0, 28.60, 77.30, "V2"), ev("a2", 30, 28.55, 77.20)]
    r = client.post("/tracking/fleet-report", json={"events": events}).json()
    v1 = next(v for v in r["vehicles"] if v["vehicle_id"] == "V1")
    assert 5.4 < v1["distance_km"] < 5.7 and v1["events"] == 2
    assert r["duplicates"] == 1
