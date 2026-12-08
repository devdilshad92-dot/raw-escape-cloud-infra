from fastapi import APIRouter

from app.api.routes.system import status_router

api_router = APIRouter(prefix="/api")
api_router.include_router(status_router)

