from typing import List, Literal, Optional
from pydantic import BaseModel, Field


class UzumConnectionCreateIn(BaseModel):
    name: str = Field("Uzum Market", min_length=1, max_length=120)
    api_token: str = Field(..., min_length=4, max_length=512)
    is_sandbox: bool = False
    default_warehouse_id: Optional[int] = None
    price_source: Literal["sale_price", "wholesale_price"] = "sale_price"
    auto_sync_stocks: bool = True
    auto_pull_orders: bool = True
    auto_confirm_orders: bool = False
    auto_create_sale: bool = False
    notify_tg_orders: bool = True
    notify_tg_defects: bool = True
    auto_hunt_timeslots: bool = True
    selected_shop_ids: List[int] = Field(default_factory=list)


class UzumConnectionUpdateIn(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    api_token: Optional[str] = Field(None, min_length=4, max_length=512)
    is_active: Optional[bool] = None
    is_sandbox: Optional[bool] = None
    default_warehouse_id: Optional[int] = None
    price_source: Optional[Literal["sale_price", "wholesale_price"]] = None
    auto_sync_stocks: Optional[bool] = None
    auto_pull_orders: Optional[bool] = None
    auto_confirm_orders: Optional[bool] = None
    auto_create_sale: Optional[bool] = None
    notify_tg_orders: Optional[bool] = None
    notify_tg_defects: Optional[bool] = None
    auto_hunt_timeslots: Optional[bool] = None
    selected_shop_ids: Optional[List[int]] = None


class UzumSkuMapUpdateIn(BaseModel):
    product_id: Optional[int] = None
    variant_id: Optional[int] = None
    sync_stock: Optional[bool] = None
    sync_price: Optional[bool] = None


class UzumPushStocksIn(BaseModel):
    sku_map_ids: Optional[List[int]] = None


class UzumPushPricesIn(BaseModel):
    sku_map_ids: Optional[List[int]] = None


class UzumPullOrdersIn(BaseModel):
    status: Optional[str] = None
    scheme: Optional[Literal["FBS", "DBS"]] = None
    days_back: int = Field(7, ge=1, le=90)


class UzumCreateInvoiceIn(BaseModel):
    uzum_order_ids: List[int] = Field(..., min_length=1, max_length=200)
    drop_off_uuid: Optional[str] = None
    drop_off_address: Optional[str] = None
    time_slot_uuid: Optional[str] = None
    time_from: Optional[str] = None
    time_to: Optional[str] = None


class UzumRestockReturnIn(BaseModel):
    warehouse_id: Optional[int] = None


class UzumPullFinanceIn(BaseModel):
    days_back: int = Field(30, ge=1, le=365)


class UzumSkuBarcodeItemIn(BaseModel):
    sku_id: int
    amount: int = Field(1, ge=1, le=100)
    barcode_type_id: int


class UzumPrintSkuBarcodesIn(BaseModel):
    shop_id: int
    items: List[UzumSkuBarcodeItemIn] = Field(..., min_length=1, max_length=100)


class UzumOrderIdentifierItemIn(BaseModel):
    order_item_id: int
    values: List[str] = Field(..., min_length=1)


class UzumBindIdentifiersIn(BaseModel):
    items: List[UzumOrderIdentifierItemIn] = Field(..., min_length=1)


class UzumUpdateInvoiceContentIn(BaseModel):
    seller_id: int
    customer_order_id: int


class UzumUpdateInvoiceTimeSlotIn(BaseModel):
    uzum_order_ids: List[int] = Field(..., min_length=1)
    drop_off_uuid: str
    time_slot_uuid: Optional[str] = None
    time_from: Optional[str] = None
    time_to: Optional[str] = None
    drop_off_address: Optional[str] = None


class UzumAutoSlotIn(BaseModel):
    enabled: bool
    target_before: Optional[str] = Field(None, max_length=64)
