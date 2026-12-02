from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)
T0 = datetime(2026, 12, 1, 9, 0, tzinfo=timezone.utc)
HUB = {"lat": 28.5355, "lng": 77.2710}


def stop(i, lat, lng, kg=10, **kw):
    return {"id": str(i), "lat": lat, "lng": lng, "demand_kg": kg, **kw}


def test_health():
    assert client.get("/health").json()["status"] == "ok"


def test_optimize_orders_collinear_stops_by_distance():
    # Stops placed on a line moving away from the hub, shuffled. Optimal order is by distance.
    stops = [stop(3, 28.5355, 77.33), stop(1, 28.5355, 77.29), stop(2, 28.5355, 77.31)]
    r = client.post("/optimize", json={"start": HUB, "start_time": T0.isoformat(), "vehicle": {"capacity_kg": 100}, "stops": stops})
    assert r.status_code == 200
    body = r.json()
    assert [s["stop_id"] for s in body["sequence"]] == ["1", "2", "3"]
    assert body["unassigned"] == []
    assert body["total_load_kg"] == 30
    # load decreases after each drop
    assert [s["load_after_kg"] for s in body["sequence"]] == [20, 10, 0]


def test_capacity_constraint_leaves_overflow_unassigned():
    stops = [stop(1, 28.54, 77.28, kg=60), stop(2, 28.55, 77.29, kg=50), stop(3, 28.56, 77.30, kg=30)]
    r = client.post("/optimize", json={"start": HUB, "vehicle": {"capacity_kg": 100}, "stops": stops}).json()
    assert r["total_load_kg"] <= 100
    assert len(r["unassigned"]) == 1
    assert "capacity" in r["unassigned"][0]["reason"]
    assert any("capacity" in w for w in r["warnings"])


def test_time_windows_prioritise_tight_deadline_over_nearest():
    near = stop("near", 28.5355, 77.28, window_end=(T0 + timedelta(hours=6)).isoformat())
    # Far stop whose window closes in 25 minutes: must be served first even though it's further.
    far = stop("urgent", 28.5355, 77.36, window_end=(T0 + timedelta(minutes=25)).isoformat())
    r = client.post("/optimize", json={"start": HUB, "start_time": T0.isoformat(), "vehicle": {"capacity_kg": 100}, "stops": [near, far]}).json()
    assert r["sequence"][0]["stop_id"] == "urgent"
    assert r["sequence"][0]["late_by_min"] == 0


def test_waits_for_window_start():
    s = stop(1, 28.5355, 77.29, window_start=(T0 + timedelta(hours=2)).isoformat())
    r = client.post("/optimize", json={"start": HUB, "start_time": T0.isoformat(), "vehicle": {"capacity_kg": 100}, "stops": [s]}).json()
    assert datetime.fromisoformat(r["sequence"][0]["arrival"]) == T0 + timedelta(hours=2)


def test_unreachable_window_reports_lateness():
    s = stop(1, 28.9, 77.9, window_end=(T0 + timedelta(minutes=5)).isoformat())
    r = client.post("/optimize", json={"start": HUB, "start_time": T0.isoformat(), "vehicle": {"capacity_kg": 100}, "stops": [s]}).json()
    assert r["sequence"][0]["late_by_min"] > 0
    assert any("miss its window" in w for w in r["warnings"])


def test_two_opt_never_worse_than_construction():
    import random
    rng = random.Random(7)
    stops = [stop(i, 28.45 + rng.random() * 0.25, 77.0 + rng.random() * 0.4) for i in range(25)]
    base = {"start": HUB, "start_time": T0.isoformat(), "vehicle": {"capacity_kg": 1000}, "stops": stops}
    plain = client.post("/optimize", json={**base, "improve": False}).json()
    better = client.post("/optimize", json=base).json()
    assert better["total_distance_km"] <= plain["total_distance_km"]
    assert "2opt" in better["algorithm"]


def test_invalid_coordinates_rejected():
    r = client.post("/optimize", json={"start": {"lat": 91, "lng": 77}, "vehicle": {"capacity_kg": 100}, "stops": [stop(1, 28.5, 77.2)]})
    assert r.status_code == 422
    assert any("start.lat" in d["path"] for d in r.json()["detail"])


def test_duplicate_stop_ids_and_bad_windows_rejected():
    r = client.post("/optimize", json={"start": HUB, "vehicle": {"capacity_kg": 100}, "stops": [stop(1, 28.5, 77.2), stop(1, 28.6, 77.3)]})
    assert r.status_code == 422
    bad = stop(1, 28.5, 77.2, window_start=(T0 + timedelta(hours=2)).isoformat(), window_end=T0.isoformat())
    assert client.post("/optimize", json={"start": HUB, "vehicle": {"capacity_kg": 100}, "stops": [bad]}).status_code == 422


def test_empty_stops_and_zero_capacity_rejected():
    assert client.post("/optimize", json={"start": HUB, "vehicle": {"capacity_kg": 100}, "stops": []}).status_code == 422
    assert client.post("/optimize", json={"start": HUB, "vehicle": {"capacity_kg": 0}, "stops": [stop(1, 28.5, 77.2)]}).status_code == 422
