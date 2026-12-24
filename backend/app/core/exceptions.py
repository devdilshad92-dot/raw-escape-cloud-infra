import logging
from typing import Any

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger(__name__)


class AppError(Exception):
    """Base domain/application error with explicit HTTP status and safe public message."""

    def __init__(
        self,
        message: str,
        status_code: int = status.HTTP_400_BAD_REQUEST,
        code: str = "app_error",
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code
        self.headers = headers


class NotFoundError(AppError):
    """Raised when a requested public or operational resource does not exist."""

    def __init__(self, message: str = "Resource not found.") -> None:
        super().__init__(message=message, status_code=status.HTTP_404_NOT_FOUND, code="not_found")


class ConflictError(AppError):
    """Raised on seat capacity exhaustion, invalid state transitions, or key conflicts."""

    def __init__(
        self,
        message: str = "Request conflicts with current resource state.",
        *,
        code: str = "conflict",
    ) -> None:
        super().__init__(message=message, status_code=status.HTTP_409_CONFLICT, code=code)


class UnauthorizedError(AppError):
    """Raised when authentication credentials or tokens are missing, expired, or invalid."""

    def __init__(self, message: str = "Authentication required.") -> None:
        super().__init__(
            message=message,
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="unauthorized",
            headers={"WWW-Authenticate": "Bearer"},
        )


class ForbiddenError(AppError):
    """Raised when an authenticated user lacks required RBAC permissions."""

    def __init__(self, message: str = "Insufficient permissions for this action.") -> None:
        super().__init__(
            message=message,
            status_code=status.HTTP_403_FORBIDDEN,
            code="forbidden",
        )


class RateLimitExceededError(AppError):
    """Raised when an abuse-sensitive endpoint exceeds its configured rate limit."""

    def __init__(
        self,
        retry_after: int,
        message: str = "Too many attempts. Try again later.",
    ) -> None:
        super().__init__(
            message=message,
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            code="rate_limit_exceeded",
            headers={"Retry-After": str(retry_after)},
        )


_HTTP_ERROR_CODES: dict[int, tuple[str, str]] = {
    status.HTTP_401_UNAUTHORIZED: ("unauthorized", "Authentication required."),
    status.HTTP_403_FORBIDDEN: ("forbidden", "Insufficient permissions for this action."),
    status.HTTP_404_NOT_FOUND: ("not_found", "Resource not found."),
    status.HTTP_405_METHOD_NOT_ALLOWED: (
        "method_not_allowed",
        "This HTTP method is not allowed for the requested resource.",
    ),
}


def _safe_validation_details(exc: RequestValidationError) -> list[dict[str, Any]]:
    """Return JSON-safe validation errors without echoing submitted values.

    Pydantic error dicts may contain raw exception objects in `ctx` (not JSON-serializable)
    and the submitted `input` (which can include passwords or personal data).
    """
    return [
        {"type": error.get("type"), "loc": list(error.get("loc", ())), "msg": error.get("msg")}
        for error in exc.errors()
    ]


def register_exception_handlers(app: FastAPI) -> None:
    """Register centralized exception handlers avoiding internal stack/config leakage."""

    @app.exception_handler(AppError)
    async def handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"code": exc.code, "message": exc.message}},
            headers=exc.headers,
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        # Covers framework-raised errors such as unknown routes (404) and wrong methods (405).
        # Framework `detail` strings are replaced by fixed messages to avoid leaking internals.
        code, message = _HTTP_ERROR_CODES.get(
            exc.status_code, ("http_error", "The request could not be processed.")
        )
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"code": code, "message": message}},
            headers=getattr(exc, "headers", None),
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            content={
                "error": {
                    "code": "validation_error",
                    "message": "Request validation failed.",
                    "details": _safe_validation_details(exc),
                }
            },
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, _exc: Exception) -> JSONResponse:
        logger.exception("Unhandled error while processing %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "error": {
                    "code": "internal_error",
                    "message": "An unexpected internal error occurred.",
                }
            },
        )
