"""
SQLAlchemy ORM Models — mapeiam diretamente para as tabelas PostgreSQL.
Independente do Supabase. Funciona em qualquer PostgreSQL.
"""
import uuid
from datetime import datetime
from sqlalchemy import (
    String, Float, Integer, Boolean, DateTime, ForeignKey, Text,
    UniqueConstraint, JSON,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.dialects.postgresql import UUID
from app.core.infrastructure.database.session import Base


class UserModel(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid.uuid4()))
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    hashed_password: Mapped[str] = mapped_column(String(255), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    avatar_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    level: Mapped[int] = mapped_column(Integer, default=1)
    xp: Mapped[int] = mapped_column(Integer, default=0)
    contributions: Mapped[int] = mapped_column(Integer, default=0)
    saved_amount: Mapped[float] = mapped_column(Float, default=0.0)
    streak_days: Mapped[int] = mapped_column(Integer, default=0)
    badge: Mapped[str] = mapped_column(String(100), default="Iniciante")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    refresh_tokens: Mapped[list["RefreshTokenModel"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    prices: Mapped[list["PriceModel"]] = relationship(back_populates="user")


class AuthSessionModel(Base):
    """A separately revocable device session shared by rotating JWTs."""
    __tablename__ = "auth_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class RefreshTokenModel(Base):
    __tablename__ = "refresh_tokens"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    token: Mapped[str] = mapped_column(Text, unique=True, nullable=False, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    user: Mapped["UserModel"] = relationship(back_populates="refresh_tokens")


class SupermarketModel(Base):
    __tablename__ = "supermarkets"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid.uuid4()))
    name: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    address: Mapped[str | None] = mapped_column(Text, nullable=True)
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    city_key: Mapped[str | None] = mapped_column(String(130), nullable=True, index=True)
    city_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    state_code: Mapped[str | None] = mapped_column(String(2), nullable=True)
    municipality_code: Mapped[str | None] = mapped_column(String(7), nullable=True, index=True)

    prices: Mapped[list["PriceModel"]] = relationship(back_populates="supermarket_ref")


class MunicipalityCacheModel(Base):
    """Official IBGE reference, persisted per UF across backend restarts."""
    __tablename__ = "municipality_cache"

    uf: Mapped[str] = mapped_column(String(2), primary_key=True)
    rows: Mapped[list[dict]] = mapped_column(JSON, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class OsmSupermarketSource(Base):
    """Public map-derived data is isolated from community contribution records."""
    __tablename__ = "osm_supermarket_sources"

    source_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    supermarket_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("supermarkets.id", ondelete="CASCADE"), unique=True, nullable=False)
    municipality_code: Mapped[str] = mapped_column(String(7), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    address: Mapped[str | None] = mapped_column(Text, nullable=True)
    latitude: Mapped[float] = mapped_column(Float, nullable=False)
    longitude: Mapped[float] = mapped_column(Float, nullable=False)


class ProductModel(Base):
    __tablename__ = "products"

    barcode: Mapped[str] = mapped_column(String(100), primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    brand: Mapped[str | None] = mapped_column(String(255), nullable=True)
    image_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    categories: Mapped[str] = mapped_column(Text, default="||")
    source: Mapped[str] = mapped_column(String(80), default="community")
    source_license: Mapped[str | None] = mapped_column(String(120), nullable=True)
    lookup_count: Mapped[int] = mapped_column(Integer, default=0, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, index=True)


class ProductCatalogSyncState(Base):
    __tablename__ = "product_catalog_sync_state"

    category: Mapped[str] = mapped_column(String(255), primary_key=True)
    next_page: Mapped[int] = mapped_column(Integer, default=1)
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class ProductCatalogImportBudget(Base):
    """Durable calendar-month quota and scheduler checkpoint for background imports."""
    __tablename__ = "product_catalog_import_budget"

    month: Mapped[str] = mapped_column(String(7), primary_key=True)
    reserved_rows: Mapped[int] = mapped_column(Integer, default=0)
    created_rows: Mapped[int] = mapped_column(Integer, default=0)
    enriched_rows: Mapped[int] = mapped_column(Integer, default=0)
    next_job_index: Mapped[int] = mapped_column(Integer, default=0)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class PriceModel(Base):
    __tablename__ = "prices"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid.uuid4()))
    product_name: Mapped[str] = mapped_column(String(255), nullable=False)
    barcode: Mapped[str | None] = mapped_column(String(100), ForeignKey("products.barcode", name="prices_barcode_fkey", deferrable=True, initially="DEFERRED"), nullable=True, index=True)
    price: Mapped[float] = mapped_column(Float, nullable=False)
    supermarket: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    supermarket_id: Mapped[str | None] = mapped_column(UUID(as_uuid=False), ForeignKey("supermarkets.id"), nullable=True)
    brand: Mapped[str | None] = mapped_column(String(255), nullable=True)
    image_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    user_id: Mapped[str | None] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id"), nullable=True)
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    user: Mapped["UserModel | None"] = relationship(back_populates="prices")
    supermarket_ref: Mapped["SupermarketModel | None"] = relationship(back_populates="prices")


class PriceContributionModel(Base):
    """Private audit trail for accepted contributions and idempotent mobile retries."""
    __tablename__ = "price_contributions"
    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    client_key: Mapped[str | None] = mapped_column(String(120), nullable=True)
    price_id: Mapped[str] = mapped_column(UUID(as_uuid=False), nullable=False, index=True)
    barcode: Mapped[str] = mapped_column(String(100), nullable=False)
    supermarket_id: Mapped[str | None] = mapped_column(UUID(as_uuid=False), nullable=True)
    city_key: Mapped[str | None] = mapped_column(String(130), nullable=True)
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    amount: Mapped[float] = mapped_column(Float, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)

    __table_args__ = (UniqueConstraint("user_id", "client_key", name="uq_price_contribution_client"),)


class SavedBasketModel(Base):
    __tablename__ = "saved_baskets"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    supermarket: Mapped[str] = mapped_column(String(255), nullable=False)
    city_key: Mapped[str | None] = mapped_column(String(130), nullable=True)
    total_amount: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    items: Mapped[list["SavedBasketItemModel"]] = relationship(back_populates="basket", cascade="all, delete-orphan")


class SavedBasketItemModel(Base):
    __tablename__ = "saved_basket_items"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid.uuid4()))
    basket_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("saved_baskets.id", ondelete="CASCADE"), nullable=False, index=True)
    barcode: Mapped[str] = mapped_column(String(100), nullable=False)
    product_name: Mapped[str] = mapped_column(String(255), nullable=False)
    price: Mapped[float] = mapped_column(Float, nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    image_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    brand: Mapped[str | None] = mapped_column(String(255), nullable=True)

    basket: Mapped["SavedBasketModel"] = relationship(back_populates="items")


class AuthAccountState(Base):
    """Additive table: existing accounts remain usable without altering users."""
    __tablename__ = "auth_account_state"

    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    pending_verification: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    password_changed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    policy_version: Mapped[str | None] = mapped_column(String(32), nullable=True)
    policy_accepted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class AuthEmailChallenge(Base):
    __tablename__ = "auth_email_challenges"

    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    purpose: Mapped[str] = mapped_column(String(16), primary_key=True)
    digest: Mapped[str] = mapped_column(String(64), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    sent_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class GoogleAuthFlow(Base):
    __tablename__ = "google_auth_flows"

    state: Mapped[str] = mapped_column(String(100), primary_key=True)
    app_challenge: Mapped[str] = mapped_column(String(64), nullable=False)
    google_verifier: Mapped[str] = mapped_column(String(100), nullable=False)
    nonce: Mapped[str] = mapped_column(String(100), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, index=True)
    accepted_policy: Mapped[bool] = mapped_column(Boolean, nullable=False)
    exchange_digest: Mapped[str | None] = mapped_column(String(64), nullable=True)
    subject: Mapped[str | None] = mapped_column(String(255), nullable=True)
    email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    name: Mapped[str | None] = mapped_column(String(255), nullable=True)


class GoogleIdentity(Base):
    __tablename__ = "google_identities"

    subject: Mapped[str] = mapped_column(String(255), primary_key=True)
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"),
                                        unique=True, nullable=False)


# Additive gamification tables; existing lifetime XP and accounts are preserved.
class GameEvent(Base):
    __tablename__ = "game_events"
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    xp: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, index=True)
    helped_user_id: Mapped[str | None] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)


class GamePreferences(Base):
    __tablename__ = "game_preferences"
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    alias: Mapped[str] = mapped_column(String(40), nullable=False, unique=True)
    ranking: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    count_views: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    room: Mapped[str | None] = mapped_column(String(24), nullable=True, index=True)


class GameWatch(Base):
    __tablename__ = "game_watches"
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    barcode: Mapped[str] = mapped_column(String(100), primary_key=True)
    baseline: Mapped[float] = mapped_column(Float, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)


class GameView(Base):
    __tablename__ = "game_views"
    viewer_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    author_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    barcode: Mapped[str] = mapped_column(String(100), primary_key=True)
    day: Mapped[str] = mapped_column(String(10), primary_key=True, index=True)


class PushSubscription(Base):
    """One Expo token belongs to exactly one active authenticated device session."""
    __tablename__ = "push_subscriptions"
    token: Mapped[str] = mapped_column(String(255), primary_key=True)
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    session_id: Mapped[str] = mapped_column(String(36), ForeignKey("auth_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    price_alerts: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    mission_alerts: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    registered_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    last_checked_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, index=True)
    last_price_day: Mapped[str | None] = mapped_column(String(10), nullable=True)
    last_mission_day: Mapped[str | None] = mapped_column(String(10), nullable=True)
    last_mission_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_test_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class PushWatchState(Base):
    __tablename__ = "push_watch_states"
    token: Mapped[str] = mapped_column(String(255), ForeignKey("push_subscriptions.token", ondelete="CASCADE"), primary_key=True)
    barcode: Mapped[str] = mapped_column(String(100), primary_key=True)
    notified_price: Mapped[float] = mapped_column(Float, nullable=False)


class PushTicket(Base):
    __tablename__ = "push_tickets"
    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    token: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    session_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, index=True)


class UserPresenceModel(Base):
    """One recent foreground heartbeat per authenticated account; no device or location data."""
    __tablename__ = "user_presence"

    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, index=True)


class AdminWebSession(Base):
    """Independent, opaque administrator browser sessions. Only the token digest is stored."""
    __tablename__ = "admin_web_sessions"

    digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, index=True)



class ShoppingQuoteModel(Base):
    """Immutable reference snapshot used to measure actual paid totals."""
    __tablename__ = "shopping_quotes"
    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    city_key: Mapped[str] = mapped_column(String(130))
    payload: Mapped[str] = mapped_column(Text)
    reference_cents: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class ShoppingPurchaseModel(Base):
    __tablename__ = "shopping_purchases"
    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    quote_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("shopping_quotes.id", ondelete="CASCADE"), unique=True)
    paid_cents: Mapped[int] = mapped_column(Integer)
    reference_cents: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class FeedbackModel(Base):
    """Private feedback sent by a signed-in participant."""
    __tablename__ = "user_feedback"
    __table_args__ = (UniqueConstraint("user_id", "request_id", name="uq_feedback_user_request"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    request_id: Mapped[str] = mapped_column(String(36), nullable=False)
    category: Mapped[str] = mapped_column(String(20), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
