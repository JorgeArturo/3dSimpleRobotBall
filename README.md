# RobotBall 3D Studio

Aplicación web con backend en **Python (FastAPI)** y frontend en **React + TypeScript + Three.js** para abrir, inspeccionar y preparar la simulación del robot equilibrista con esfera y 3 motores con ruedas omnidireccionales (`RobotBall.scprt`).

## Requisitos

- Conda env `3denv` (Python 3.12+ con `fastapi`, `uvicorn`, `pydantic` y Node.js / npm)
- `SolidCraft.app` instalado en `/Applications/SolidCraft.app` (o configurar la variable de entorno `SOLIDCRAFT_CLI`)

## Ejecución en desarrollo

### 1. Backend (Python / FastAPI)
```bash
/opt/miniconda3/envs/3denv/bin/uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. Frontend (React / Vite)
```bash
export PATH="/opt/miniconda3/envs/3denv/bin:$PATH"
cd frontend
npm run dev
```

Abre [http://127.0.0.1:5173](http://127.0.0.1:5173) en tu navegador.
