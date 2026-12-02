"""Small correctness/performance benchmark: heuristic vs random order. Run: python benchmark.py"""
import random
import time
from datetime import datetime, timezone

from app.models import OptimizeRequest
from app.routing import optimize, simulate_route

rng = random.Random(42)
T0 = datetime(2026, 12, 1, 9, tzinfo=timezone.utc)
for n in (10, 25, 50, 100):
    stops = [{"id": str(i), "lat": 28.45 + rng.random() * 0.3, "lng": 77.0 + rng.random() * 0.45, "demand_kg": 5} for i in range(n)]
    req = OptimizeRequest(start={"lat": 28.5355, "lng": 77.271}, start_time=T0, vehicle={"capacity_kg": 10000}, stops=stops)
    t = time.perf_counter()
    res = optimize(req)
    ms = (time.perf_counter() - t) * 1000
    shuffled = req.stops[:]
    rng.shuffle(shuffled)
    _, random_km, _, _ = simulate_route(28.5355, 77.271, T0, shuffled, 28)
    print(f"n={n:>3}  heuristic={res.total_distance_km:>7.1f} km  random={random_km:>7.1f} km  "
          f"saving={100 * (1 - res.total_distance_km / random_km):5.1f}%  time={ms:7.1f} ms")
