"""RouteSphere optimizer & tracking service (stateless compute; Express owns all persistence)."""
import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from . import routing, tracking
from .models import EtaRequest, OptimizeRequest, OptimizeResponse, ProjectionRequest, SimulateRequest

logging.basicConfig(level=logging.INFO, format='{"ts":"%(asctime)s","level":"%(levelname)s","msg":%(message)s}')
log = logging.getLogger("optimizer")

app = FastAPI(title="RouteSphere Optimizer", version="1.0.0",
              description="Route sequencing, ETA, simulated GPS and GPS projection. Stateless.")


@app.middleware("http")
async def request_context(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    start = time.perf_counter()
    response = await call_next(request)
    response.headers["x-request-id"] = rid
    log.info('"request","path":"%s","status":%s,"ms":%.1f,"requestId":"%s"', request.url.path, response.status_code, (time.perf_counter() - start) * 1000, rid)
    return response


@app.exception_handler(RequestValidationError)
async def validation_handler(_req: Request, exc: RequestValidationError):
    details = [{"path": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": details})


@app.exception_handler(Exception)
async def unhandled(_req: Request, exc: Exception):
    log.error('"unhandled","error":"%s"', type(exc).__name__)
    return JSONResponse(status_code=500, content={"detail": "internal error"})


@app.get("/health")
def health():
    return {"status": "ok", "service": "routesphere-optimizer"}


@app.post("/optimize", response_model=OptimizeResponse)
def optimize(req: OptimizeRequest):
    return routing.optimize(req)


@app.post("/eta")
def eta(req: EtaRequest):
    return tracking.eta(req)


@app.post("/simulate")
def simulate(req: SimulateRequest):
    return tracking.simulate(req)


@app.post("/tracking/project")
def project(req: ProjectionRequest):
    return tracking.project_latest(req)


@app.post("/tracking/fleet-report")
def fleet_report(req: ProjectionRequest):
    return tracking.fleet_report(req)
