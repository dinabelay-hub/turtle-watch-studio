"""FastAPI application serving the fitted Turtle-Watch Studio ML pipelines and
Stage 4 authoritative scientific feature extraction & raw-sample degradation endpoints.
"""

from __future__ import annotations

import asyncio
import hmac
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from service import (
    ExplanationNotSupportedError,
    InvalidInputError,
    ModelArtifactUnavailableError,
    ModelRegistry,
    UnknownModelError,
)
from stage4_pipeline import (
    BALLADEER_PROTOCOL_SPEC,
    DEGRADATION_MODEL_KEYS,
    extract_assessment_pipeline,
    get_authorized_reference_demos,
    get_synthetic_recordings_catalog,
    run_raw_sample_degradation_experiment,
)


class PredictionRequest(BaseModel):
    model_name: str = Field(..., description="Model key from model_metadata.json (e.g. rf_combined)")
    records: List[Dict[str, Any]] = Field(
        ...,
        min_length=1,
        max_length=256,
        description="List of feature dictionaries containing 'age' and model features (age2 auto-computed if omitted)",
    )
    include_transformed: bool = Field(
        default=False,
        description="Include preprocessed (imputed + age-adjusted + scaled) feature vectors in the response",
    )


class ExplainRequest(BaseModel):
    model_name: str = Field(..., description="Tree or linear model key from model_metadata.json")
    records: List[Dict[str, Any]] = Field(..., min_length=1, max_length=64)
    top_k: int = Field(default=15, ge=1, le=100)


class PredictAndExplainRequest(BaseModel):
    model_name: str = Field(..., description="Model key from model_metadata.json")
    records: List[Dict[str, Any]] = Field(..., min_length=1, max_length=64)
    top_k: int = Field(default=15, ge=1, le=100)
    include_transformed: bool = Field(default=False)


class ExtractFeaturesRequest(BaseModel):
    age: float = Field(..., ge=4.0, le=25.0)
    gaze_samples: List[Dict[str, Any]] = Field(default_factory=list, max_length=40000)
    robots_blocks: List[Dict[str, Any]] = Field(default_factory=list, max_length=8)
    robots_max_bots: Optional[List[float]] = Field(default=None, max_length=64)
    slackline_events: List[Dict[str, Any]] = Field(default_factory=list, max_length=2000)
    timestamp_unit: Literal["seconds", "milliseconds"] = Field(default="seconds")
    sampling_hz: float = Field(default=60.0, gt=0.0, le=240.0)
    acquisition_source: Literal[
        "balladeer_60hz",
        "synthetic_balladeer_60hz",
        "live_webcam",
        "cursor_demo",
        "authorized_reference",
    ] = Field(default="live_webcam")
    task_protocol: str = Field(default="balladeer-battery")
    nominal_duration_s: float = Field(default=279.0, gt=0.0, le=1200.0)
    abbreviated_demo: bool = Field(default=False)
    target_model: str = Field(default="rf_combined")
    companion_model: Optional[str] = Field(default="xgb_behaviour")
    run_inference: bool = Field(default=True)
    top_k: int = Field(default=10, ge=1, le=50)


class DegradeEvaluateRequest(BaseModel):
    age: float = Field(default=10.0, ge=6.0, le=18.0)
    loss_kind: Literal["random", "segment"] = Field(default="random")
    loss_pct: float = Field(default=40.0, ge=0.0, le=90.0)
    seed: int = Field(default=0, ge=0, le=999999)
    seg_s: float = Field(default=2.0, gt=0.1, le=30.0)
    recording_id: Optional[str] = Field(default="synth_balladeer_variable_10y")
    raw_samples: Optional[List[Dict[str, Any]]] = Field(default=None, max_length=40000)
    timestamp_unit: Literal["seconds", "milliseconds"] = Field(default="seconds")
    models: List[str] = Field(default_factory=lambda: list(DEGRADATION_MODEL_KEYS), min_length=1, max_length=4)
    top_k: int = Field(default=10, ge=1, le=49)


def _is_production_env() -> bool:
    return (
        os.environ.get("ML_ENV", "").strip().lower() == "production"
        or os.environ.get("NODE_ENV", "").strip().lower() == "production"
        or os.environ.get("RENDER", "").strip().lower() == "true"
    )


def _verify_api_key(
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
) -> None:
    """Enforces server-to-server API key auth. Mandatory in production."""
    expected = os.environ.get("ML_SERVICE_API_KEY", "").strip()
    if not expected:
        if _is_production_env():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="ML_SERVICE_API_KEY is not configured in production.",
            )
        return

    provided = (x_api_key or "").strip()
    if not provided and authorization and authorization.startswith("Bearer "):
        provided = authorization[7:].strip()

    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing ML service API key.",
        )


def create_app(registry: Optional[ModelRegistry] = None) -> FastAPI:
    publicly_hosted = os.environ.get("ML_PUBLIC_SERVICE", "").lower() == "true"
    if _is_production_env() or publicly_hosted:
        api_key = os.environ.get("ML_SERVICE_API_KEY", "").strip()
        if len(api_key) < 16:
            raise RuntimeError(
                "FATAL: ML_SERVICE_API_KEY (>= 16 characters) is required when running in production."
            )

    state: Dict[str, Optional[ModelRegistry]] = {"registry": registry}
    reference_dir = Path(os.environ.get("ML_REFERENCE_DATA_DIR") or Path(__file__).resolve().parent / "reference_data")

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if state["registry"] is None:
            if _is_production_env() or os.environ.get("ML_ARTIFACTS_BUNDLE_URL", "").strip():
                from fetch_artifacts import bootstrap_artifacts

                bootstrap_artifacts()
            state["registry"] = ModelRegistry()
            if _is_production_env() and not state["registry"].health_summary()["ready_for_inference"]:
                raise RuntimeError("All eight verified models must be inference-ready in production.")
        yield

    app = FastAPI(
        title="Turtle-Watch Studio ML Inference Service",
        version="1.2.0",
        description=(
            "Serves the eight fitted BALLADEER ADHD attention-screening pipelines, authoritative "
            "feature_extraction.py processing, exact SQI, compatibility validation, SHA-256 artifact "
            "integrity verification, and genuine raw-sample degradation experiments with TreeExplainer SHAP."
        ),
        lifespan=lifespan,
        docs_url=None if publicly_hosted else "/docs",
        redoc_url=None if publicly_hosted else "/redoc",
        openapi_url=None if publicly_hosted else "/openapi.json",
    )

    if publicly_hosted:
        inference_slot = asyncio.Lock()

        @app.middleware("http")
        async def protect_public_service(request: Request, call_next):
            if request.url.path == "/ready" and request.method in ("GET", "HEAD"):
                return await call_next(request)
            expected = os.environ.get("ML_SERVICE_API_KEY", "").strip()
            supplied = request.headers.get("X-API-Key", "")
            if not expected or not hmac.compare_digest(expected.encode(), supplied.encode()):
                return JSONResponse({"detail": "Invalid or missing ML service API key."}, status_code=401)
            if request.url.path == "/health":
                return await call_next(request)
            if inference_slot.locked():
                return JSONResponse({"detail": "ML service is busy. Try again shortly."},
                                    status_code=503, headers={"Retry-After": "5"})
            async with inference_slot:
                return await call_next(request)

    allowed_origins_raw = os.environ.get(
        "ML_ALLOWED_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000",
    )
    allowed_origins = [o.strip() for o in allowed_origins_raw.split(",") if o.strip()]

    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST"],
        allow_headers=["Authorization", "Content-Type", "X-API-Key"],
    )

    def get_registry() -> ModelRegistry:
        if state["registry"] is None:
            state["registry"] = ModelRegistry()
        return state["registry"]

    @app.get("/health")
    def health() -> Dict[str, Any]:
        return get_registry().health_summary()

    @app.get("/ready")
    def ready():
        ready_for_inference = bool(get_registry().health_summary()["ready_for_inference"])
        return JSONResponse({"ready": ready_for_inference}, status_code=200 if ready_for_inference else 503)

    @app.get("/protocol-spec", dependencies=[Depends(_verify_api_key)])
    def protocol_spec() -> Dict[str, Any]:
        return BALLADEER_PROTOCOL_SPEC

    @app.get("/demo-recordings", dependencies=[Depends(_verify_api_key)])
    def demo_recordings() -> Dict[str, Any]:
        synth = [meta for meta, _ in get_synthetic_recordings_catalog().values()]
        ref_demos = get_authorized_reference_demos(reference_dir)
        return {
            "privacy_notice": (
                "All demonstration recordings are either deterministic synthetic 60 Hz trajectories "
                "or cohort-median reference vectors. Zero private participant records are exposed."
            ),
            "synthetic_gaze_recordings": synth,
            "authorized_reference_profiles": ref_demos,
        }

    @app.get("/models", dependencies=[Depends(_verify_api_key)])
    def list_models() -> Dict[str, Any]:
        reg = get_registry()
        models = reg.list_models_info()
        return {
            "count": len(models),
            "primary_models": [m["name"] for m in models if m["role"] == "primary"],
            "research_models": [m["name"] for m in models if m["role"] == "research"],
            "models": models,
        }

    @app.get("/models/{model_name}", dependencies=[Depends(_verify_api_key)])
    def get_model(model_name: str) -> Dict[str, Any]:
        try:
            return get_registry().get_model_detail(model_name)
        except UnknownModelError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    @app.post("/predict", dependencies=[Depends(_verify_api_key)])
    def predict(payload: PredictionRequest) -> Dict[str, Any]:
        try:
            return get_registry().predict(
                model_name=payload.model_name,
                records=payload.records,
                include_transformed=payload.include_transformed,
            )
        except UnknownModelError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
        except ModelArtifactUnavailableError as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
        except InvalidInputError as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    @app.post("/explain", dependencies=[Depends(_verify_api_key)])
    def explain(payload: ExplainRequest) -> Dict[str, Any]:
        try:
            return get_registry().explain(
                model_name=payload.model_name,
                records=payload.records,
                top_k=payload.top_k,
            )
        except UnknownModelError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
        except ModelArtifactUnavailableError as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
        except (InvalidInputError, ExplanationNotSupportedError) as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    @app.post("/predict-and-explain", dependencies=[Depends(_verify_api_key)])
    def predict_and_explain(payload: PredictAndExplainRequest) -> Dict[str, Any]:
        try:
            return get_registry().predict_and_explain(
                model_name=payload.model_name,
                records=payload.records,
                top_k=payload.top_k,
                include_transformed=payload.include_transformed,
            )
        except UnknownModelError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
        except ModelArtifactUnavailableError as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
        except InvalidInputError as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    @app.post("/extract-features", dependencies=[Depends(_verify_api_key)])
    def extract_features(payload: ExtractFeaturesRequest) -> Dict[str, Any]:
        try:
            return extract_assessment_pipeline(
                registry=get_registry(),
                age=payload.age,
                gaze_samples=payload.gaze_samples,
                robots_blocks=payload.robots_blocks,
                robots_max_bots=payload.robots_max_bots,
                slackline_events=payload.slackline_events,
                timestamp_unit=payload.timestamp_unit,
                sampling_hz=payload.sampling_hz,
                acquisition_source=payload.acquisition_source,
                task_protocol=payload.task_protocol,
                nominal_duration_s=payload.nominal_duration_s,
                abbreviated_demo=payload.abbreviated_demo,
                target_model=payload.target_model,
                companion_model=payload.companion_model,
                run_inference=payload.run_inference,
                top_k=payload.top_k,
            )
        except UnknownModelError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
        except ModelArtifactUnavailableError as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
        except InvalidInputError as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    @app.post("/degrade-and-evaluate", dependencies=[Depends(_verify_api_key)])
    def degrade_and_evaluate(payload: DegradeEvaluateRequest) -> Dict[str, Any]:
        try:
            return run_raw_sample_degradation_experiment(
                registry=get_registry(),
                age=payload.age,
                loss_kind=payload.loss_kind,
                loss_pct=payload.loss_pct,
                seed=payload.seed,
                seg_s=payload.seg_s,
                recording_id=payload.recording_id,
                raw_samples=payload.raw_samples,
                timestamp_unit=payload.timestamp_unit,
                models=payload.models,
                top_k=payload.top_k,
            )
        except UnknownModelError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
        except ModelArtifactUnavailableError as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
        except InvalidInputError as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    return app


app = create_app()
