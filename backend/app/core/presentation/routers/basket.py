"""
Saved baskets router — listas de compras salvas por usuário.
"""
from decimal import Decimal, ROUND_HALF_UP
from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException, status, Query
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.core.application.regions import REGION_PATTERN
from sqlalchemy.orm import selectinload
from app.core.infrastructure.database.session import get_db
from app.core.infrastructure.database.models import SavedBasketModel, SavedBasketItemModel, UserModel, ProductModel
from app.core.infrastructure.auth.dependencies import get_current_user
from app.core.infrastructure.image_urls import safe_image_url

router = APIRouter(prefix="/api/v1/saved-baskets", tags=["saved-baskets"])


class BasketItemIn(BaseModel):
    barcode: str = Field(min_length=1, max_length=100)
    product_name: str = Field(min_length=1, max_length=255)
    price: float = Field(gt=0, allow_inf_nan=False)
    quantity: int = Field(default=1, gt=0)
    image_url: Optional[str] = None
    brand: Optional[str] = Field(default=None, max_length=255)

    @field_validator("barcode", "product_name")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("must not be blank")
        return value


class _BasketItemsRequest(BaseModel):
    total_amount: float = Field(ge=0, allow_inf_nan=False)
    items: List[BasketItemIn]

    @model_validator(mode="after")
    def total_matches_items(self):
        expected = sum(
            (Decimal(str(item.price)) * item.quantity for item in self.items),
            Decimal("0"),
        ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        submitted = Decimal(str(self.total_amount)).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )
        if submitted != expected:
            raise ValueError(
                f"total_amount must equal the sum of item prices and quantities ({expected})"
            )
        return self


class CreateBasketRequest(_BasketItemsRequest):
    city_key: str | None = Field(default=None, max_length=130, pattern=REGION_PATTERN)
    name: str = Field(min_length=1, max_length=255)
    supermarket: str = Field(min_length=1, max_length=255)

    @field_validator("name", "supermarket")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("must not be blank")
        return value


class BasketItemOut(BaseModel):
    id: str
    barcode: str
    product_name: str
    price: float
    quantity: int
    image_url: Optional[str]
    brand: Optional[str]


class BasketOut(BaseModel):
    city_key: str | None = None
    id: str
    name: str
    supermarket: str
    total_amount: float
    created_at: str
    updated_at: str
    items_count: int


@router.get("/", response_model=list[BasketOut])
async def get_my_baskets(
    city: str | None = Query(None, max_length=130, pattern=REGION_PATTERN),
    db: AsyncSession = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    result = await db.execute(
        select(SavedBasketModel)
        .where(SavedBasketModel.user_id == current_user.id)
        .options(selectinload(SavedBasketModel.items))
    )
    return [_basket_to_out(b) for b in result.scalars().all() if city is None or b.city_key == city]


@router.post("/", response_model=BasketOut, status_code=status.HTTP_201_CREATED)
async def create_basket(
    body: CreateBasketRequest,
    db: AsyncSession = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    basket = SavedBasketModel(
        user_id=current_user.id,
        name=body.name,
        supermarket=body.supermarket,
        city_key=body.city_key,
        total_amount=body.total_amount,
    )
    db.add(basket)
    await db.flush()

    for item_data in body.items:
        fields = item_data.model_dump()
        fields["image_url"] = safe_image_url(fields.get("image_url"))
        item = SavedBasketItemModel(basket_id=basket.id, **fields)
        db.add(item)

    await db.commit()
    # Recarrega com os itens para o count correto
    result = await db.execute(
        select(SavedBasketModel)
        .where(SavedBasketModel.id == basket.id)
        .options(selectinload(SavedBasketModel.items))
    )
    basket = result.scalar_one()
    return _basket_to_out(basket)


@router.get("/{basket_id}/items", response_model=list[BasketItemOut])
async def get_basket_items(
    basket_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    basket = await _get_own_basket(db, basket_id, current_user.id)
    barcodes = {item.barcode for item in basket.items}
    images = dict((await db.execute(select(ProductModel.barcode, ProductModel.image_url)
        .where(ProductModel.barcode.in_(barcodes)))).all()) if barcodes else {}
    return [_item_to_out(i, images.get(i.barcode)) for i in basket.items]


@router.delete("/{basket_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_basket(
    basket_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    basket = await _get_own_basket(db, basket_id, current_user.id)
    await db.delete(basket)
    await db.commit()


class UpdateBasketRequest(_BasketItemsRequest):
    pass

@router.put("/{basket_id}", response_model=BasketOut)
async def update_basket(
    basket_id: str,
    body: UpdateBasketRequest,
    db: AsyncSession = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    basket = await _get_own_basket(db, basket_id, current_user.id)
    basket.total_amount = body.total_amount
    
    # Delete old items
    for item in basket.items:
        await db.delete(item)
    await db.flush()
    
    # Add new items
    for item_data in body.items:
        fields = item_data.model_dump()
        fields["image_url"] = safe_image_url(fields.get("image_url"))
        new_item = SavedBasketItemModel(basket_id=basket.id, **fields)
        db.add(new_item)
        
    await db.commit()
    # Reload
    return await get_basket_by_id(basket_id, db, current_user)


class RenameBasketRequest(BaseModel):
    name: str = Field(min_length=1, max_length=255)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("must not be blank")
        return value

@router.patch("/{basket_id}", response_model=BasketOut)
async def rename_basket(
    basket_id: str,
    body: RenameBasketRequest,
    db: AsyncSession = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    basket = await _get_own_basket(db, basket_id, current_user.id)
    basket.name = body.name
    await db.commit()
    return await get_basket_by_id(basket_id, db, current_user)

async def get_basket_by_id(basket_id: str, db: AsyncSession, current_user: UserModel) -> BasketOut:
    result = await db.execute(
        select(SavedBasketModel)
        .where(
            SavedBasketModel.id == basket_id,
            SavedBasketModel.user_id == current_user.id,
        )
        .options(selectinload(SavedBasketModel.items))
    )
    basket = result.scalar_one_or_none()
    if not basket:
        raise HTTPException(status_code=404, detail="Lista não encontrada")
    return _basket_to_out(basket)


async def _get_own_basket(db: AsyncSession, basket_id: str, user_id: str) -> SavedBasketModel:
    result = await db.execute(
        select(SavedBasketModel)
        .where(
            SavedBasketModel.id == basket_id,
            SavedBasketModel.user_id == user_id,
        )
        .options(selectinload(SavedBasketModel.items))
    )
    basket = result.scalar_one_or_none()
    if not basket:
        raise HTTPException(status_code=404, detail="Lista não encontrada")
    return basket


def _basket_to_out(b: SavedBasketModel) -> BasketOut:
    return BasketOut(
        id=str(b.id),
        name=b.name,
        supermarket=b.supermarket,
        city_key=b.city_key,
        total_amount=b.total_amount,
        created_at=b.created_at.isoformat(),
        updated_at=b.updated_at.isoformat(),
        items_count=len(b.items) if b.items else 0,
    )


def _item_to_out(i: SavedBasketItemModel, catalog_image: str | None = None) -> BasketItemOut:
    return BasketItemOut(
        id=str(i.id),
        barcode=i.barcode,
        product_name=i.product_name,
        price=i.price,
        quantity=i.quantity,
        image_url=safe_image_url(catalog_image) or safe_image_url(i.image_url),
        brand=i.brand,
    )
