from fastapi import APIRouter

from app.api.routes.admin_auth import admin_auth_router
from app.api.routes.bookings import bookings_router
from app.api.routes.public import public_router
from app.api.routes.system import status_router

api_router = APIRouter(prefix="/api")
api_router.include_router(admin_auth_router)
api_router.include_router(bookings_router)
api_router.include_router(public_router)
api_router.include_router(status_router)
