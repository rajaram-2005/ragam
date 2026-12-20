"""Entry point:  python -m api   (runs uvicorn on :8000)."""

import os

import uvicorn

from api.main import app

if __name__ == "__main__":
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8000"))
    uvicorn.run(app, host=host, port=port)
