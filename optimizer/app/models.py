"""Pydantic contracts. All untrusted input is validated here before any computation."""
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field, field_validator, model_validator


class Point(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class Stop(Point):
    id: str = Field(min_length=1, max_length=64)
    demand_kg: float = Field(default=0, ge=0)
    service_min: float = Field(default=5, ge=0, le=240)
    window_start: Optional[datetime] = None
    window_end: Optional[datetime] = None

    @model_validator(mode="after")
    def window_order(self):
        if self.window_start and self.window_end and self.window_start > self.window_end:
            raise ValueError(f"stop {self.id}: window_start must be before window_end")
        return self


class Vehicle(BaseModel):
    capacity_kg: float = Field(gt=0)
    avg_speed_kmh: float = Field(default=28, gt=0, le=120)


class OptimizeRequest(BaseModel):
    start: Point
    start_time: Optional[datetime] = None
    vehicle: Vehicle
    stops: list[Stop] = Field(min_length=1, max_length=200)
    improve: bool = True  # apply 2-opt improvement pass

    @field_validator("stops")
    @classmethod
    def unique_ids(cls, stops: list[Stop]):
        ids = [s.id for s in stops]
        if len(ids) != len(set(ids)):
            raise ValueError("stop ids must be unique")
        return stops


class RouteStep(BaseModel):
    stop_id: str
    order: int
    arrival: datetime
    leg_distance_km: float
    late_by_min: float
    load_after_kg: float


class Unassigned(BaseModel):
    stop_id: str
    reason: str


class OptimizeResponse(BaseModel):
    algorithm: str
    sequence: list[RouteStep]
    unassigned: list[Unassigned]
    total_distance_km: float
    total_duration_min: float
    total_load_kg: float
    warnings: list[str]


class EtaRequest(BaseModel):
    position: Point
    stops: list[Stop] = Field(min_length=1, max_length=200)
    avg_speed_kmh: float = Field(default=28, gt=0, le=120)
    departure_time: Optional[datetime] = None


class EtaResponse(BaseModel):
    arrivals: list[dict]
    final_eta: datetime
    total_distance_km: float


class SimulateRequest(BaseModel):
    start: Point
    destination: Point
    steps: int = Field(default=4, ge=1, le=50)
    interval_sec: int = Field(default=60, ge=5, le=3600)
    avg_speed_kmh: float = Field(default=28, gt=0, le=120)
    start_time: Optional[datetime] = None
    seed: Optional[int] = None


class GpsEvent(Point):
    event_id: str = Field(min_length=1, max_length=80)
    vehicle_id: str = Field(min_length=1, max_length=64)
    recorded_at: datetime
    speed_kmh: Optional[float] = Field(default=None, ge=0, le=250)


class ProjectionRequest(BaseModel):
    events: list[GpsEvent] = Field(max_length=10000)
    max_plausible_kmh: float = Field(default=160, gt=0)
