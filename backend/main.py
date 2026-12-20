from __future__ import annotations

import asyncio
import json

from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response

from .models import (
    DesignFileSummary,
    DesignMetadataResponse,
    HealthResponse,
    OpenDesignRequest,
)
from .physics_sim import BallbotParams, BallbotSimulation
from .scprt_service import (
    WORKSPACE_DIR,
    find_solidcraft_cli,
    get_cached_glb_path,
    get_cached_metadata,
    get_cached_thumbnail_path,
    get_file_thumbnail_bytes,
    list_available_designs,
    open_design,
    save_uploaded_design,
)

app = FastAPI(
    title="RobotBall 3D Studio API",
    description="Backend Python para abrir, inspeccionar y convertir diseños SolidCraft (.scprt) del robot equilibrista con esfera.",
    version="0.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health", response_model=HealthResponse)
def health() -> HealthResponse:
    cli = find_solidcraft_cli()
    return HealthResponse(
        status="ok",
        solidcraft_cli_available=cli is not None,
        solidcraft_cli_path=str(cli) if cli else None,
        workspace_dir=str(WORKSPACE_DIR),
    )


@app.get("/api/designs", response_model=list[DesignFileSummary])
def list_designs() -> list[DesignFileSummary]:
    return list_available_designs()


@app.get("/api/designs/preview-thumbnail")
def preview_file_thumbnail(
    filename: str = Query(..., description="Nombre del archivo .scprt"),
    source: str = Query("workspace", description="Origen: workspace o uploaded"),
) -> Response:
    try:
        png_bytes = get_file_thumbnail_bytes(filename, source)
        return Response(content=png_bytes, media_type="image/png")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/designs/open", response_model=DesignMetadataResponse)
def open_design_endpoint(payload: OpenDesignRequest) -> DesignMetadataResponse:
    try:
        return open_design(
            filename=payload.filename,
            source=payload.source,
            quality=payload.quality,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/designs/upload", response_model=DesignMetadataResponse)
async def upload_design_endpoint(
    request: Request,
    filename: str = Query(..., description="Nombre del archivo .scprt subido"),
    quality: str = Query("standard", description="Calidad de malla: coarse, standard o fine"),
) -> DesignMetadataResponse:
    body = await request.body()
    if not body:
        raise HTTPException(status_code=400, detail="El archivo está vacío.")
    if len(body) > 100 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="El archivo excede el límite de 100 MB.")

    try:
        saved_path = save_uploaded_design(filename, body)
        return open_design(filename=saved_path.name, source="uploaded", quality=quality)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/designs/{design_id}/metadata", response_model=DesignMetadataResponse)
def get_design_metadata(design_id: str) -> DesignMetadataResponse:
    try:
        return get_cached_metadata(design_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/designs/{design_id}/model.glb")
def get_design_glb(design_id: str) -> FileResponse:
    try:
        glb_path = get_cached_glb_path(design_id)
        return FileResponse(
            path=glb_path,
            media_type="model/gltf-binary",
            filename=f"{design_id}.glb",
            headers={"Cache-Control": "public, max-age=86400"},
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/designs/{design_id}/thumbnail.png")
def get_design_thumbnail(design_id: str) -> FileResponse:
    try:
        thumb_path = get_cached_thumbnail_path(design_id)
        return FileResponse(path=thumb_path, media_type="image/png")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _build_sim_from_design(design_id: str | None) -> BallbotSimulation:
    params = BallbotParams()
    if design_id:
        try:
            meta = get_cached_metadata(design_id)
            s = meta.ballbot_summary
            if s.ball_mass_g > 10.0:
                params.ball_mass_kg = s.ball_mass_g / 1000.0
            if s.chassis_mass_g > 10.0:
                params.chassis_mass_kg = s.chassis_mass_g / 1000.0
            if s.ball_diameter_mm and s.ball_diameter_mm > 10.0:
                params.ball_radius_m = s.ball_diameter_mm / 2000.0
            if s.omni_diameter_mm and s.omni_diameter_mm > 5.0:
                params.wheel_radius_m = s.omni_diameter_mm / 2000.0
            if s.chassis_com_height_mm > 20.0:
                params.chassis_com_height_m = s.chassis_com_height_mm / 1000.0
            if len(s.wheels) == 3:
                params.wheel_axes = [list(w.axis_unit) for w in s.wheels]
        except Exception:
            pass
    return BallbotSimulation(params)


@app.websocket("/ws/sim")
async def simulation_ws(websocket: WebSocket, design_id: str | None = None) -> None:
    await websocket.accept()
    sim = _build_sim_from_design(design_id)

    async def recv_loop() -> None:
        while True:
            raw = await websocket.receive_text()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue
            action = msg.get("type")
            if action == "input":
                sim.set_input(
                    keys=msg.get("keys"),
                    speed_scale=msg.get("speed_scale"),
                )
            elif action == "coord_frame":
                sim.set_coord_frame(
                    yaw_deg=msg.get("yaw_deg"),
                    set_origin_here=bool(msg.get("set_origin_here", False)),
                    reset_origin=bool(msg.get("reset_origin", False)),
                )
            elif action == "impulse":
                sim.apply_impulse(
                    dir_x=float(msg.get("dir_x", 1.0)),
                    dir_y=float(msg.get("dir_y", 0.0)),
                    strength_deg_s=float(msg.get("strength_deg_s", 48.0)),
                )
            elif action == "reset":
                sim.reset()
            elif action == "pause":
                sim.paused = bool(msg.get("paused", not sim.paused))

    async def send_loop() -> None:
        dt = 1.0 / 60.0
        loop = asyncio.get_running_loop()
        next_tick = loop.time()
        while True:
            sim.step(dt, substeps=4)
            await websocket.send_text(json.dumps(sim.get_state_dict()))
            next_tick += dt
            delay = next_tick - loop.time()
            if delay > 0:
                await asyncio.sleep(delay)
            else:
                next_tick = loop.time()
                await asyncio.sleep(0)

    recv_task = asyncio.create_task(recv_loop())
    send_task = asyncio.create_task(send_loop())
    try:
        done, pending = await asyncio.wait(
            {recv_task, send_task},
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in pending:
            task.cancel()
        for task in done:
            exc = task.exception()
            if exc and not isinstance(exc, WebSocketDisconnect):
                raise exc
    except WebSocketDisconnect:
        pass
    finally:
        for task in (recv_task, send_task):
            if not task.done():
                task.cancel()

