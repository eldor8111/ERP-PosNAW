from datetime import datetime
from decimal import Decimal
from typing import List, Optional
from pydantic import BaseModel, Field
from app.models.inventory_count import CountStatus


class CountItemUpdate(BaseModel):
    product_id: int
    variant_id: Optional[int] = None
    counted_qty: Decimal = Field(ge=0, le=Decimal("999999999"))
    variance_reason: Optional[str] = None


class CountCreate(BaseModel):
    warehouse_id: int
    note: Optional[str] = None
    category_ids: Optional[List[int]] = None  # None = to'liq, list = qisman
    # False = qatorlarsiz yaratiladi (tezkor revizya: qatorlar keyin update_count_items bilan qo'shiladi)
    prepopulate: bool = True


class QuickCountCreate(BaseModel):
    """Tezkor qoldiq tuzatish: yaratish + boshlash + qatorlar + yakunlash BITTA so'rovda (atomar)."""
    warehouse_id: int
    note: Optional[str] = None
    items: List[CountItemUpdate] = Field(min_length=1)


class CountItemOut(BaseModel):
    id: int
    product_id: int
    variant_id: Optional[int] = None
    variant_name: Optional[str] = None
    product_name: str
    product_sku: str
    product_unit: str
    product_category_id: Optional[int] = None
    system_qty: Decimal
    counted_qty: Optional[Decimal]
    variance: Optional[Decimal]
    variance_reason: Optional[str] = None

    model_config = {"from_attributes": True}


class InventoryCountOut(BaseModel):
    id: int
    number: str
    warehouse_id: int
    warehouse_name: str
    status: CountStatus
    note: Optional[str]
    created_by: int
    creator_name: str
    started_at: Optional[datetime]
    finished_at: Optional[datetime]
    created_at: datetime
    items: List[CountItemOut] = []

    model_config = {"from_attributes": True}


class InventoryCountListOut(BaseModel):
    id: int
    number: str
    warehouse_name: str
    status: CountStatus
    created_at: datetime
    item_count: int = 0

    model_config = {"from_attributes": True}
