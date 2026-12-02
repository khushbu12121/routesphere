"""Geometry helpers. Distances are great-circle (haversine) scaled by a road factor."""
import math

ROAD_FACTOR = 1.3  # straight line -> approximate urban road distance
EARTH_KM = 6371.0


def haversine_km(a_lat: float, a_lng: float, b_lat: float, b_lng: float) -> float:
    d_lat = math.radians(b_lat - a_lat)
    d_lng = math.radians(b_lng - a_lng)
    h = math.sin(d_lat / 2) ** 2 + math.cos(math.radians(a_lat)) * math.cos(math.radians(b_lat)) * math.sin(d_lng / 2) ** 2
    return 2 * EARTH_KM * math.asin(math.sqrt(h))


def road_km(a_lat: float, a_lng: float, b_lat: float, b_lng: float) -> float:
    return haversine_km(a_lat, a_lng, b_lat, b_lng) * ROAD_FACTOR


def bearing_deg(a_lat: float, a_lng: float, b_lat: float, b_lng: float) -> float:
    y = math.sin(math.radians(b_lng - a_lng)) * math.cos(math.radians(b_lat))
    x = math.cos(math.radians(a_lat)) * math.sin(math.radians(b_lat)) - math.sin(math.radians(a_lat)) * math.cos(math.radians(b_lat)) * math.cos(math.radians(b_lng - a_lng))
    return (math.degrees(math.atan2(y, x)) + 360) % 360
