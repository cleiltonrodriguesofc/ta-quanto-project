"""Authenticated user profile and lightweight community contribution summary."""
from datetime import datetime, timedelta
import asyncio
import base64
import binascii
import io
from PIL import Image, ImageOps
from app.core.application.gamification import lock_user
from app.core.application.price_activity import price_attributions
from app.core.application.product_search import folded
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import desc, func, select, case, literal, String
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.infrastructure.database.session import get_db
from app.core.infrastructure.database.models import FeedbackModel, PriceModel, ProductModel, UserModel
from app.core.infrastructure.image_urls import safe_image_url
from app.core.infrastructure.auth.dependencies import get_current_user
from app.core.infrastructure.auth.rate_limit import limit_auth
from app.core.application.use_cases.users.delete_account import delete_account

router = APIRouter(prefix="/api/v1/users", tags=["users"])
AVATAR_PRESETS = {f"avatar{i}" for i in range(1, 7)}


class ContributionOut(BaseModel):
    id: str
    product_name: str
    barcode: Optional[str]
    price: float
    supermarket: str
    created_at: datetime
    image_url: Optional[str] = None
    supermarket_id: Optional[str] = None
    actor_first_name: Optional[str] = None
    action: Optional[Literal["registered", "updated", "confirmed", "reported"]] = None


class UserProfileOut(BaseModel):
    id: str
    name: str
    email: str
    avatar_url: Optional[str]
    joined_date: datetime
    level: int
    xp: int
    contributions: int
    products_contributed: int = 0
    supermarkets_contributed: int = 0
    saved_amount: float
    streak_days: int
    badge: str
    badges: list[str] = Field(default_factory=list)
    recent_contributions: list[ContributionOut] = Field(default_factory=list)


class UpdateProfileRequest(BaseModel):
    name: Optional[str] = Field(default=None, max_length=80)
    avatar_url: Optional[str] = Field(default=None, max_length=2048)
    expected_user_id: Optional[str] = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = value.strip()
        if not value:
            raise ValueError("Name cannot be blank")
        return value

    @field_validator("avatar_url")
    @classmethod
    def validate_avatar(cls, value: Optional[str]) -> Optional[str]:
        if value is not None and value not in AVATAR_PRESETS and not value.startswith(("https://", "http://")):
            raise ValueError("Use a preset or an HTTP(S) avatar URL")
        return value


class DeleteAccountRequest(BaseModel):
    expected_user_id: str
    confirmation: str = Field(pattern="^EXCLUIR$")


@router.post("/me/delete", status_code=204)
async def remove_my_account(
    body: DeleteAccountRequest, request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    if body.expected_user_id != str(current_user.id):
        raise HTTPException(409, "A conta mudou. Entre novamente.")
    limit_auth(request, "delete-account", str(current_user.id), 5)
    await delete_account(db, current_user)
    return Response(status_code=204)


@router.get("/me", response_model=UserProfileOut)
async def get_my_profile(
    db: AsyncSession = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    return await _to_out(current_user, db)


@router.put("/me", response_model=UserProfileOut)
async def update_my_profile(
    body: UpdateProfileRequest,
    db: AsyncSession = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    if body.expected_user_id is not None and body.expected_user_id != str(current_user.id):
        raise HTTPException(status_code=409, detail="Account changed")
    if body.name is not None:
        current_user.name = body.name
    if body.avatar_url is not None:
        current_user.avatar_url = body.avatar_url
    await db.commit()
    await db.refresh(current_user)
    return await _to_out(current_user, db)


class FeedbackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category: Literal["suggestion", "compliment"]
    message: str = Field(min_length=1, max_length=1000)
    request_id: UUID
    expected_user_id: UUID

    @field_validator("message")
    @classmethod
    def nonblank_message(cls, value: str) -> str:
        value = value.strip()
        if not value or "\x00" in value:
            raise ValueError("Informe uma mensagem válida")
        return value


class FeedbackReceipt(BaseModel):
    id: str


@router.post("/me/feedback", status_code=201, response_model=FeedbackReceipt)
async def send_feedback(body: FeedbackRequest, db: AsyncSession = Depends(get_db),
                        current_user: UserModel = Depends(get_current_user)):
    owner = str(current_user.id)
    if str(body.expected_user_id) != owner:
        raise HTTPException(409, "A conta mudou. Entre novamente.")
    # Serializes daily quota and retries across PostgreSQL workers and account deletion.
    locked = await db.scalar(select(UserModel).where(UserModel.id == owner, UserModel.is_active.is_(True)).with_for_update())
    if locked is None:
        raise HTTPException(401, "Conta indisponível.")
    previous = await db.scalar(select(FeedbackModel).where(
        FeedbackModel.user_id == owner, FeedbackModel.request_id == str(body.request_id)))
    if previous:
        if previous.category != body.category or previous.message != body.message:
            raise HTTPException(409, "Esta solicitação já foi usada.")
        return FeedbackReceipt(id=previous.id)
    now = datetime.utcnow()
    sent = await db.scalar(select(func.count()).select_from(FeedbackModel).where(
        FeedbackModel.user_id == owner, FeedbackModel.created_at >= now - timedelta(hours=24)))
    if sent >= 5:
        raise HTTPException(429, "Limite de cinco mensagens em 24 horas. Tente mais tarde.")
    row = FeedbackModel(user_id=owner, request_id=str(body.request_id), category=body.category,
                        message=body.message, created_at=now)
    db.add(row)
    await db.flush()
    receipt = FeedbackReceipt(id=row.id)
    await db.commit()
    return receipt


class AvatarBody(BaseModel):
    image: str = Field(min_length=4, max_length=1_400_000)
    expected_user_id: str

_avatar_workers = asyncio.Semaphore(2)

def normalize_avatar(encoded: str) -> str:
    try:
        raw = base64.b64decode(encoded, validate=True)
        if len(raw) > 1_000_000:
            raise ValueError()
        with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as image:
            if image.width * image.height > 12_000_000:
                raise ValueError()
            image = ImageOps.exif_transpose(image).convert("RGB")
            image.thumbnail((320, 320), Image.Resampling.LANCZOS)
            for quality in (85, 70, 55):
                out = io.BytesIO()
                image.save(out, format="JPEG", quality=quality, optimize=True)
                if out.tell() <= 70_000:
                    return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode("ascii")
    except (ValueError, OSError, binascii.Error, Image.DecompressionBombError):
        pass
    raise HTTPException(422, "Foto de perfil inválida ou muito grande")

@router.post("/me/avatar", response_model=UserProfileOut)
async def upload_avatar(body: AvatarBody, db: AsyncSession = Depends(get_db), user: UserModel = Depends(get_current_user)):
    if body.expected_user_id != str(user.id):
        raise HTTPException(409, "Account changed")
    user_id = user.id
    await db.rollback()
    async with _avatar_workers:
        photo = await asyncio.to_thread(normalize_avatar, body.image)
    user = await lock_user(db, user_id)
    user.avatar_url = photo
    await db.commit()
    return await _to_out(user, db)


async def _to_out(u: UserModel, db: AsyncSession) -> UserProfileOut:
    # Count distinct product/store/day contributions rather than duplicate reports.
    dialect = db.get_bind().dialect.name
    barcode = func.nullif(func.trim(PriceModel.barcode), "")
    product_key = case((barcode.is_not(None), literal("gtin:") + barcode),
        else_=literal("name:") + folded(PriceModel.product_name, dialect))
    store_name = folded(PriceModel.supermarket, dialect)
    store_ids = select(store_name.label("name"),
        func.min(func.cast(PriceModel.supermarket_id, String)).label("id")
    ).where(PriceModel.user_id == u.id, PriceModel.supermarket_id.is_not(None)).group_by(store_name).having(
        func.count(func.distinct(PriceModel.supermarket_id)) == 1).subquery()
    canonical_id = func.coalesce(func.cast(PriceModel.supermarket_id, String), store_ids.c.id)
    store_key = case((canonical_id.is_not(None), literal("id:") + canonical_id),
        else_=literal("name:") + store_name)
    day = (func.date(PriceModel.created_at, "-3 hours") if db.get_bind().dialect.name == "sqlite"
           else func.date(PriceModel.created_at - timedelta(hours=3)))
    unique = (
        select(product_key.label("barcode"), store_key.label("store"), day.label("day"))
        .select_from(PriceModel).outerjoin(store_ids, store_ids.c.name == store_name)
        .where(PriceModel.user_id == u.id)
        .group_by(product_key, store_key, day)
        .subquery()
    )
    totals = (await db.execute(select(
        func.count(), func.count(func.distinct(unique.c.barcode)), func.count(func.distinct(unique.c.store))
    ).select_from(unique))).one()
    contributions, products, supermarkets = map(int, totals)
    # Distinct calendar days only, no full history download. Business day follows Brasília (UTC-03).
    days = (await db.execute(select(day).where(PriceModel.user_id == u.id).distinct().order_by(day.desc()))).scalars().all()
    streak = 0
    cursor = (datetime.utcnow() - timedelta(hours=3)).date()
    day_strings = {str(value) for value in days}
    if cursor.isoformat() not in day_strings:
        cursor -= timedelta(days=1)
    while cursor.isoformat() in day_strings:
        streak += 1
        cursor -= timedelta(days=1)
    # Reuse the canonical national product photo without a request per contribution.
    ranked = select(PriceModel.id.label("id"), func.row_number().over(
        partition_by=(product_key, store_key),
        order_by=(PriceModel.created_at.desc(), PriceModel.id.desc())
    ).label("position")).select_from(PriceModel).outerjoin(
        store_ids, store_ids.c.name == store_name).where(PriceModel.user_id == u.id).subquery()
    recent = (await db.execute(select(PriceModel, ProductModel.image_url)
        .join(ranked, ranked.c.id == PriceModel.id)
        .outerjoin(ProductModel, ProductModel.barcode == PriceModel.barcode)
        .where(ranked.c.position == 1)
        .order_by(desc(PriceModel.created_at), desc(PriceModel.id)).limit(10))).all()
    attributions = await price_attributions(db, [row for row, _ in recent])
    badges = []
    if contributions >= 1:
        badges.append("first_share")
    if contributions >= 10:
        badges.append("contributor")
    if supermarkets >= 3:
        badges.append("explorer")
    if streak >= 7:
        badges.append("consistent")
    return UserProfileOut(
        id=str(u.id), name=u.name, email=u.email, avatar_url=u.avatar_url, joined_date=u.created_at,
        level=u.xp // 50 + 1, xp=u.xp, contributions=contributions,
        products_contributed=products, supermarkets_contributed=supermarkets,
        saved_amount=u.saved_amount, streak_days=streak, badge=u.badge, badges=badges,
        recent_contributions=[ContributionOut(
            id=str(row.id), product_name=row.product_name, barcode=row.barcode,
            price=row.price, supermarket=row.supermarket, created_at=row.created_at,
            image_url=safe_image_url(catalog_image) or safe_image_url(row.image_url),
            supermarket_id=str(row.supermarket_id) if row.supermarket_id else None,
            **attributions.get(str(row.id), {}),
        ) for row, catalog_image in recent],
    )
