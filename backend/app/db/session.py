"""Database engine and request-scoped session setup."""

from collections.abc import Generator
import logging

from sqlalchemy import create_engine
from sqlalchemy.engine import Engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import settings


SQLITE_URL = "sqlite:///./intellistock.db"
logger = logging.getLogger(__name__)


def _normalize_database_url(database_url: str) -> str:
    if database_url.startswith("postgres://"):
        return "postgresql://" + database_url[len("postgres://"):]
    return database_url


def _create_engine(database_url: str) -> Engine:
    database_url = _normalize_database_url(database_url)
    if database_url.startswith("postgresql://"):
        database_url = database_url.replace(
            "postgresql://", "postgresql+psycopg2://", 1
        )
    if database_url.startswith("sqlite"):
        connect_args = {"check_same_thread": False}
    elif database_url.startswith(("postgresql://", "postgresql+")):
        connect_args = {"connect_timeout": 2}
    else:
        connect_args = {}
    return create_engine(
        database_url,
        connect_args=connect_args,
        pool_pre_ping=True,
    )


def _get_engine() -> Engine:
    database_url = _normalize_database_url(settings.database_url)
    if not database_url.startswith(("postgresql://", "postgresql+")):
        return _create_engine(database_url)

    candidate = _create_engine(database_url)
    try:
        with candidate.connect():
            return candidate
    except SQLAlchemyError:
        candidate.dispose()
        if not settings.allow_sqlite_fallback:
            raise RuntimeError(
                "PostgreSQL is unavailable and SQLite fallback is disabled. "
                "Check DATABASE_URL/PostgreSQL or explicitly enable ALLOW_SQLITE_FALLBACK."
            ) from None
        logger.warning(
            "PostgreSQL connection failed; using local SQLite fallback. "
            "Writes will be stored in intellistock.db, not PostgreSQL."
        )
        return _create_engine(SQLITE_URL)


engine = _get_engine()
active_database = "postgresql" if engine.dialect.name == "postgresql" else "sqlite"
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
