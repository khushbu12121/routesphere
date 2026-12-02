"""
Route sequencing heuristic: capacity filter -> time-window-aware nearest neighbour -> 2-opt.

1. Capacity: all stops are deliveries loaded at the start, so the vehicle must carry the sum of
   demands. If that exceeds capacity, stops are admitted in order of earliest deadline until the
   vehicle is full; the rest are returned as `unassigned` (never silently dropped).
2. Construction: from the current position repeatedly pick the nearest stop that can still be
   reached before its window closes. If no stop is reachable in time, pick the one with the
   earliest deadline (minimises cascading lateness) and record how late it will be.
   Arriving before window_start means the vehicle waits.
3. Improvement: 2-opt segment reversals accepted only if they shorten total distance AND do not
   increase total lateness.

Complexity: O(n^2) construction + O(n^2) per 2-opt pass (bounded passes). Fine for <= 200 stops.
Limitations: heuristic (not optimal), straight-line x road factor instead of real road network,
constant average speed (no traffic), single vehicle, deliveries only (no pickup-delivery pairs).
"""
from datetime import datetime, timedelta, timezone

from .geo import road_km
from .models import OptimizeRequest, OptimizeResponse, RouteStep, Stop, Unassigned

BIG = float("inf")


def _now(dt: datetime | None) -> datetime:
    if dt is None:
        return datetime.now(timezone.utc)
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def simulate_route(start_lat, start_lng, start_time, order: list[Stop], speed_kmh: float):
    """Walk a fixed order; returns per-stop (arrival, leg_km, late_min) plus totals."""
    t = start_time
    lat, lng = start_lat, start_lng
    out = []
    total_km = 0.0
    total_late = 0.0
    for s in order:
        km = road_km(lat, lng, s.lat, s.lng)
        t = t + timedelta(minutes=km / speed_kmh * 60)
        ws, we = _aware(s.window_start), _aware(s.window_end)
        if ws and t < ws:
            t = ws  # wait for window to open
        late = max(0.0, (t - we).total_seconds() / 60) if we else 0.0
        out.append((t, km, late))
        total_km += km
        total_late += late
        t = t + timedelta(minutes=s.service_min)
        lat, lng = s.lat, s.lng
    return out, total_km, total_late, t


def apply_capacity(stops: list[Stop], capacity: float):
    admitted, rejected, load = [], [], 0.0
    far_future = datetime.max.replace(tzinfo=timezone.utc)
    for s in sorted(stops, key=lambda s: (_aware(s.window_end) or far_future, -s.demand_kg)):
        if load + s.demand_kg <= capacity + 1e-9:
            admitted.append(s)
            load += s.demand_kg
        else:
            rejected.append(Unassigned(stop_id=s.id, reason=f"exceeds vehicle capacity ({s.demand_kg:g} kg; {capacity - load:g} kg left)"))
    return admitted, rejected


def nearest_neighbour(start_lat, start_lng, start_time, stops: list[Stop], speed: float) -> list[Stop]:
    remaining = list(stops)
    order: list[Stop] = []
    lat, lng, t = start_lat, start_lng, start_time
    far = datetime.max.replace(tzinfo=timezone.utc)

    def travel(a_lat, a_lng, s: Stop):
        return timedelta(minutes=road_km(a_lat, a_lng, s.lat, s.lng) / speed * 60)

    while remaining:
        feasible = [s for s in remaining if not _aware(s.window_end) or t + travel(lat, lng, s) <= _aware(s.window_end)]
        if feasible:
            best = min(feasible, key=lambda s: road_km(lat, lng, s.lat, s.lng))
            # Look-ahead: if serving `best` first would make a currently-feasible deadline stop late,
            # serve the tightest such stop first instead.
            done = max(t + travel(lat, lng, best), _aware(best.window_start) or t) + timedelta(minutes=best.service_min)
            endangered = [r for r in feasible if r is not best and _aware(r.window_end) and done + travel(best.lat, best.lng, r) > _aware(r.window_end)]
            if endangered:
                best = min(endangered, key=lambda r: _aware(r.window_end) - (t + travel(lat, lng, r)))
        else:
            # Nothing reachable in time: serve the earliest deadline first (minimises cascading lateness).
            best = min(remaining, key=lambda s: _aware(s.window_end) or far)
        t = t + travel(lat, lng, best)
        ws = _aware(best.window_start)
        if ws and t < ws:
            t = ws
        t += timedelta(minutes=best.service_min)
        lat, lng = best.lat, best.lng
        order.append(best)
        remaining.remove(best)
    return order


def two_opt(start_lat, start_lng, start_time, order: list[Stop], speed: float, max_passes: int = 10) -> list[Stop]:
    """2-opt on an open path. Distance deltas use a precomputed matrix (O(1) per candidate); the full
    time-window simulation only runs for candidates that actually shorten the route."""
    pts = [(start_lat, start_lng)] + [(s.lat, s.lng) for s in order]
    idx = {id(s): k + 1 for k, s in enumerate(order)}
    D = [[road_km(a[0], a[1], b[0], b[1]) for b in pts] for a in pts]
    _, best_km, best_late, _ = simulate_route(start_lat, start_lng, start_time, order, speed)
    n = len(order)
    for _ in range(max_passes):
        improved = False
        for i in range(n - 1):
            prev = idx[id(order[i - 1])] if i > 0 else 0
            for j in range(i + 1, n):
                a, b = idx[id(order[i])], idx[id(order[j])]
                nxt = idx[id(order[j + 1])] if j + 1 < n else None
                delta = D[prev][b] - D[prev][a] + ((D[a][nxt] - D[b][nxt]) if nxt is not None else 0)
                if delta >= -1e-9:
                    continue
                cand = order[:i] + order[i : j + 1][::-1] + order[j + 1 :]
                _, km, late, _ = simulate_route(start_lat, start_lng, start_time, cand, speed)
                if km < best_km - 1e-6 and late <= best_late + 1e-6:
                    order, best_km, best_late, improved = cand, km, late, True
                    prev = idx[id(order[i - 1])] if i > 0 else 0
        if not improved:
            break
    return order


def optimize(req: OptimizeRequest) -> OptimizeResponse:
    start_time = _now(req.start_time)
    speed = req.vehicle.avg_speed_kmh
    admitted, unassigned = apply_capacity(req.stops, req.vehicle.capacity_kg)
    warnings: list[str] = []
    order = nearest_neighbour(req.start.lat, req.start.lng, start_time, admitted, speed) if admitted else []
    algorithm = "nearest-neighbour+time-windows"
    if req.improve and len(order) > 2:
        order = two_opt(req.start.lat, req.start.lng, start_time, order, speed)
        algorithm += "+2opt"

    walk, total_km, total_late, end = simulate_route(req.start.lat, req.start.lng, start_time, order, speed)
    load = sum(s.demand_kg for s in order)
    steps = []
    for idx, (s, (arrival, km, late)) in enumerate(zip(order, walk), start=1):
        load -= s.demand_kg
        if late > 0:
            warnings.append(f"Stop {s.id} will miss its window by {late:.0f} min")
        steps.append(RouteStep(stop_id=s.id, order=idx, arrival=arrival, leg_distance_km=round(km, 2), late_by_min=round(late, 1), load_after_kg=round(load, 2)))
    if unassigned:
        warnings.append(f"{len(unassigned)} stop(s) could not fit in vehicle capacity")
    return OptimizeResponse(
        algorithm=algorithm,
        sequence=steps,
        unassigned=unassigned,
        total_distance_km=round(total_km, 2),
        total_duration_min=round((end - start_time).total_seconds() / 60, 1) if order else 0,
        total_load_kg=round(sum(s.demand_kg for s in order), 2),
        warnings=warnings,
    )
