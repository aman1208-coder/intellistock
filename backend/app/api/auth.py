import logging
import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.security import create_access_token, get_current_user, get_password_hash, require_role, verify_password
from app.db.session import get_db
from app.models import User, UserRole
from app.schemas.user import (
    ChangePasswordRequest,
    LoginRequest,
    TokenResponse,
    UserCreate,
    UserCreateResponse,
)


router = APIRouter(prefix="/api/auth", tags=["Authentication"])
logger = logging.getLogger(__name__)


@router.post(
    "/register",
    response_model=UserCreateResponse,
    response_model_exclude_none=True,
    status_code=status.HTTP_201_CREATED,
)
def register(
    payload: UserCreate,
    db: Session = Depends(get_db),
    creator: User = Depends(require_role(["ADMIN"])),
) -> UserCreateResponse:
    existing_user = (
        db.query(User)
        .filter(or_(User.email == payload.email, User.username == payload.username))
        .first()
    )
    if existing_user is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email or username is already registered")

    if payload.password is None:
        temporary_password = secrets.token_urlsafe(24)
        password = temporary_password
    else:
        temporary_password = None
        password = payload.password
    user = User(
        email=payload.email,
        username=payload.username,
        hashed_password=get_password_hash(password),
        role=UserRole.STAFF,
        is_active=True,
        must_change_password=True,
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email or username is already registered",
        ) from None
    db.refresh(user)
    logger.info(
        "Account audit actor_user_id=%s action=created target_user_id=%s at=%s",
        creator.id,
        user.id,
        datetime.now(timezone.utc).isoformat(),
    )
    response = UserCreateResponse.model_validate(user)
    if temporary_password is not None:
        response = response.model_copy(update={"temporary_password": temporary_password})
    return response


@router.post("/change-password")
def change_password(
    payload: ChangePasswordRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, str]:
    if not verify_password(payload.current_password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )
    if payload.new_password == payload.current_password:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="New password must be different from the current password.",
        )

    user.hashed_password = get_password_hash(payload.new_password)
    user.must_change_password = False
    db.commit()
    return {"message": "Password changed successfully."}


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    user = (
        db.query(User)
        .filter(or_(User.username == payload.username, User.email == payload.username.lower()))
        .first()
    )
    if user is None or not user.is_active or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username/email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return TokenResponse(
        access_token=create_access_token(user.id),
        role=user.role,
        must_change_password=user.must_change_password,
    )
