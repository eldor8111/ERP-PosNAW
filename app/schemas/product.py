import json
from datetime import datetime, date
from decimal import Decimal
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_serializer

from app.models.product import ProductStatus
from app.schemas.product_variant import ProductVariantOut, ProductVariantCreate


class ProductConversionIn(BaseModel):
    """Virtual mahsulot yaratishda yoki yangilashda konversiya ma'lumoti"""
    source_product_id: int
    ratio: Decimal = Decimal("1.0")


class ProductConversionOut(BaseModel):
    """Virtual mahsulot konversiya ma'lumoti (response uchun)"""
    id: int
    sell_product_id: int
    source_product_id: int
    source_product_name: Optional[str] = None
    ratio: Decimal

    model_config = {"from_attributes": True}


class ProductConversionReverseOut(BaseModel):
    """Virtual mahsulotning tarkibiy qismi (teskari bog'lanish)"""
    id: int
    sell_product_id: int
    sell_product_name: Optional[str] = None
    ratio: Decimal

    model_config = {"from_attributes": True}


class WarehouseStockOut(BaseModel):
    warehouse_id: int
    warehouse_name: str
    quantity: Decimal
    # O'lchamli tovar: qator qaysi o'lchamniki (tovar oynasida "Asosiy ombor · 7 kg")
    variant_id: Optional[int] = None
    variant_name: Optional[str] = None

    model_config = {"from_attributes": True}


class PharmaSubstanceOut(BaseModel):
    """Ta'sir etuvchi modda (D2.1)."""
    id: int
    name_uz: str
    name_ru: Optional[str] = None
    name_lat: Optional[str] = None

    model_config = {"from_attributes": True}


class PharmaBase(BaseModel):
    """Dori ma'lumotlari maydonlari (D2.1). Faqat dorixona moduli yoqilgan korxonada saqlanadi."""
    dosage_form: Optional[Literal["tablet", "capsule", "syrup", "injection", "ointment",
                                  "drops", "powder", "solution", "suppository", "other"]] = None
    strength: Optional[str] = Field(None, max_length=100)
    pack_qty: Optional[int] = Field(None, ge=1)
    manufacturer: Optional[str] = Field(None, max_length=200)
    country: Optional[str] = Field(None, max_length=100)
    reg_number: Optional[str] = Field(None, max_length=100)
    reg_valid_until: Optional[date] = None
    atc_code: Optional[str] = Field(None, max_length=20)
    storage: Optional[Literal["room", "cold_2_8", "frozen"]] = None
    is_rx: Optional[bool] = False
    control_class: Optional[Literal["none", "potent", "psychotropic", "narcotic", "precursor"]] = "none"
    max_retail_price: Optional[Decimal] = Field(None, ge=0)

    @field_validator("dosage_form", "storage", "control_class", mode="before")
    @classmethod
    def blank_to_none(cls, v):
        # forma bo'sh qatorni yuborishi mumkin — "tanlanmagan" deb qabul qilamiz
        return None if isinstance(v, str) and not v.strip() else v


class PharmaIn(PharmaBase):
    """Yozishda: faqat yuborilgan maydonlar yangilanadi; substance_ids berilsa moddalar to'liq almashtiriladi."""
    substance_ids: Optional[List[int]] = None


class PharmaOut(PharmaBase):
    substances: List[PharmaSubstanceOut] = []

    model_config = {"from_attributes": True}


class ProductUnitIn(BaseModel):
    """P.1: qadoq birligi (blister, quti, ...). `ratio` — asosiy birlikda (dona) nechta.
    Qiymatlar products.py da tekshiriladi (xato 400, o'zbekcha), shuning uchun bu yerda yumshoq."""
    name: str
    ratio: Decimal
    sale_price: Optional[Decimal] = None
    barcode: Optional[str] = None


class ProductUnitOut(BaseModel):
    """P.1: mahsulot kartochkasida qadoq birligi (faqat dorixona rejimida to'ldiriladi)."""
    id: int
    name: str
    ratio: int
    sale_price: Optional[float] = None
    barcode: Optional[str] = None


class ProductCreate(BaseModel):
    name: str
    product_code: Optional[str] = None
    extra_product_codes: Optional[List[str]] = None
    sku: Optional[str] = None
    plu_code: Optional[int] = Field(None, ge=1, le=99999)  # T3.12: tarozi PLU kodi
    barcode: str
    extra_barcodes: Optional[List[str]] = None
    name_ru: Optional[str] = None
    category_id: Optional[int] = None
    unit: str = "dona"
    cost_price: Decimal = Decimal("0")
    wholesale_price: Optional[Decimal] = None
    sale_price: Decimal
    min_stock: int = 0
    max_stock: Optional[int] = None
    bin_location: Optional[str] = None
    image_url: Optional[str] = None
    images: Optional[List[str]] = None   # list of uploaded image URLs
    weight: Optional[Decimal] = None
    dimensions: Optional[str] = None
    brand: Optional[str] = None
    status: ProductStatus = ProductStatus.active
    mxik_code: Optional[str] = None
    parent_code: Optional[int] = None
    unit_id: Optional[int] = None
    requires_marking: bool = False
    cost_currency: str = "UZS"
    wholesale_currency: str = "UZS"
    sale_currency: str = "UZS"
    expiry_date: Optional[date] = None
    
    # Universal ERP Fields
    product_type: str = "simple"  # simple, variant, service, bundle
    # Restoran: taom (dish), yarim tayyor (semi), ingredient, tovar (goods), qo'shimcha (modifier); sex (station)
    item_kind: Optional[str] = None
    station_id: Optional[int] = None
    attributes: Optional[list] = None
    tags: Optional[list] = None
    variants: Optional[List[ProductVariantCreate]] = None
    
    # Virtual Products
    conversion: Optional[ProductConversionIn] = None  # faqat product_type='sell' uchun
    initial_stock: Optional[Decimal] = None
    initial_warehouse_id: Optional[int] = None

    # D2.1: dori ma'lumotlari — faqat dorixona rejimida saqlanadi, oddiy korxonada e'tiborsiz qoldiriladi
    pharma: Optional[PharmaIn] = None

    # P.1: qadoq tuzilmasi va boshlang'ich qoldiq seriyasi — faqat dorixona rejimida (oddiy korxonada e'tiborsiz)
    units: Optional[List[ProductUnitIn]] = None
    initial_lot_number: Optional[str] = Field(None, max_length=100)
    initial_expiry_date: Optional[date] = None
    initial_manufacture_date: Optional[date] = None

    @field_validator("cost_price", "sale_price")
    @classmethod
    def must_be_positive(cls, v):
        if v < 0:
            raise ValueError("Narx manfiy bo'lishi mumkin emas")
        return v


class ProductUpdate(BaseModel):
    name: Optional[str] = None
    name_ru: Optional[str] = None
    product_code: Optional[str] = None
    extra_product_codes: Optional[List[str]] = None
    sku: Optional[str] = None
    plu_code: Optional[int] = Field(None, ge=1, le=99999)  # T3.12: tarozi PLU kodi
    barcode: Optional[str] = None
    extra_barcodes: Optional[List[str]] = None
    brand: Optional[str] = None
    category_id: Optional[int] = None
    unit: Optional[str] = None
    cost_price: Optional[Decimal] = None
    wholesale_price: Optional[Decimal] = None
    sale_price: Optional[Decimal] = None
    min_stock: Optional[int] = None
    max_stock: Optional[int] = None
    bin_location: Optional[str] = None
    image_url: Optional[str] = None
    images: Optional[List[str]] = None
    weight: Optional[Decimal] = None
    dimensions: Optional[str] = None
    status: Optional[ProductStatus] = None
    mxik_code: Optional[str] = None
    parent_code: Optional[int] = None
    unit_id: Optional[int] = None
    requires_marking: Optional[bool] = None
    cost_currency: Optional[str] = None
    wholesale_currency: Optional[str] = None
    sale_currency: Optional[str] = None
    expiry_date: Optional[date] = None
    
    # Universal ERP Fields
    product_type: Optional[str] = None
    item_kind: Optional[str] = None      # restoran
    station_id: Optional[int] = None     # restoran
    attributes: Optional[list] = None
    tags: Optional[list] = None
    variants: Optional[List[ProductVariantCreate]] = None
    
    # Virtual Products
    conversion: Optional[ProductConversionIn] = None
    initial_stock: Optional[Decimal] = None  # deprecated: PUT da e'tiborsiz
    initial_warehouse_id: Optional[int] = None  # deprecated: PUT da e'tiborsiz

    # D2.1: dori ma'lumotlari — faqat dorixona rejimida saqlanadi, oddiy korxonada e'tiborsiz qoldiriladi
    pharma: Optional[PharmaIn] = None

    # P.1: qadoq birliklari (berilsa to'liq almashtiriladi; [] = o'chirish) — faqat dorixona rejimida
    units: Optional[List[ProductUnitIn]] = None
    # PUT da boshlang'ich qoldiq e'tiborsiz, shuning uchun seriya maydonlari ham qabul qilinadi-yu, ishlatilmaydi
    initial_lot_number: Optional[str] = None
    initial_expiry_date: Optional[date] = None
    initial_manufacture_date: Optional[date] = None


class ProductStatusUpdate(BaseModel):
    status: ProductStatus


class ProductOut(BaseModel):
    id: int
    product_code: Optional[str] = None
    extra_product_codes: Optional[List[str]] = None
    sku: str
    plu_code: Optional[int] = None
    barcode: str
    extra_barcodes: Optional[List[str]] = None
    name: str
    name_ru: Optional[str]
    category_id: Optional[int]
    unit: str
    cost_price: Decimal
    wholesale_price: Optional[Decimal] = None
    sale_price: Decimal
    min_stock: int
    max_stock: Optional[int]
    bin_location: Optional[str] = None
    image_url: Optional[str] = None
    images: Optional[List[str]] = None
    weight: Optional[Decimal] = None
    dimensions: Optional[str] = None
    brand: Optional[str] = None
    status: ProductStatus
    product_type: str = "stock"
    item_kind: Optional[str] = "goods"   # restoran turi
    station_id: Optional[int] = None
    attributes: Optional[list] = None
    tags: Optional[list] = None
    variants: List[ProductVariantOut] = []
    warehouse_stocks: List[WarehouseStockOut] = []   # o'lchamli tovar: ombor + o'lcham qatorlari
    category_name: Optional[str] = None
    conversion: Optional[ProductConversionOut] = None
    sell_conversions: List[ProductConversionReverseOut] = []
    created_at: datetime
    stock_quantity: Optional[Decimal] = None
    mxik_code: Optional[str] = None
    parent_code: Optional[int] = None
    unit_id: Optional[int] = None
    mxik_sync_status: Optional[str] = "unknown"
    requires_marking: bool = False
    cost_currency: str = "UZS"
    wholesale_currency: str = "UZS"
    sale_currency: str = "UZS"
    expiry_date: Optional[date] = None
    category_is_perishable: Optional[bool] = False
    pharma: Optional[PharmaOut] = None  # D2.1: faqat dorixona rejimida to'ldiriladi, aks holda null
    units: List[ProductUnitOut] = []  # P.1: qadoq birliklari (ratio o'sish tartibida), faqat dorixona rejimida

    model_config = {"from_attributes": True}

    @field_validator("images", mode="before")
    @classmethod
    def parse_images(cls, v):
        if isinstance(v, str):
            try:
                return json.loads(v)
            except Exception:
                return []
        return v

    @field_validator("extra_barcodes", mode="before")
    @classmethod
    def parse_extra_barcodes(cls, v):
        if isinstance(v, str):
            try:
                return json.loads(v)
            except Exception:
                return []
        return v

    @field_validator("extra_product_codes", mode="before")
    @classmethod
    def parse_extra_product_codes(cls, v):
        if isinstance(v, str):
            try:
                return json.loads(v)
            except Exception:
                return []
        return v


class ProductListOut(BaseModel):
    id: int
    product_code: Optional[str] = None
    extra_product_codes: Optional[List[str]] = None
    sku: str
    plu_code: Optional[int] = None
    barcode: str
    extra_barcodes: Optional[List[str]] = None
    name: str
    unit: str
    cost_price: Decimal
    wholesale_price: Optional[Decimal] = None
    sale_price: Decimal
    bin_location: Optional[str] = None
    image_url: Optional[str] = None
    images: Optional[List[str]] = None
    brand: Optional[str] = None
    status: ProductStatus
    product_type: str = "stock"
    item_kind: Optional[str] = "goods"   # restoran turi
    station_id: Optional[int] = None
    attributes: Optional[list] = None
    tags: Optional[list] = None
    variants: List[ProductVariantOut] = []
    conversion: Optional[ProductConversionOut] = None
    sell_conversions: List[ProductConversionReverseOut] = []
    stock_quantity: Optional[Decimal] = None
    warehouse_stocks: List[WarehouseStockOut] = []
    mxik_code: Optional[str] = None
    parent_code: Optional[int] = None
    unit_id: Optional[int] = None
    mxik_sync_status: Optional[str] = "unknown"
    requires_marking: bool = False
    cost_currency: str = "UZS"
    wholesale_currency: str = "UZS"
    sale_currency: str = "UZS"
    category_id: Optional[int] = None
    category_name: Optional[str] = None
    category_is_perishable: Optional[bool] = False
    expiry_date: Optional[date] = None
    pharma: Optional[PharmaOut] = None  # D2.1: faqat dorixona rejimida to'ldiriladi, aks holda null
    # P.1: qadoq birliklari (ratio o'sish tartibida) — faqat dorixona rejimida; oddiy korxonada maydon umuman chiqmaydi
    units: Optional[List[ProductUnitOut]] = None
    # P.10: POS desktop (E-Code POS) uchun — eng yaqin yaroqli muddat va muddati o'tgan qoldiq; faqat dorixona rejimida
    nearest_expiry: Optional[str] = None
    expiry_warn: Optional[bool] = None
    expired_qty: Optional[float] = None

    model_config = {"from_attributes": True}

    @model_serializer(mode="wrap")
    def _drop_empty_units(self, handler):
        data = handler(self)
        if isinstance(data, dict):
            # oddiy korxona javobi avvalgidek: dorixona kalitlari (units, muddat) umuman chiqmaydi
            for key in ("units", "nearest_expiry", "expiry_warn", "expired_qty"):
                if data.get(key) is None:
                    data.pop(key, None)
        return data

    @field_validator("images", mode="before")
    @classmethod
    def parse_images(cls, v):
        if isinstance(v, str):
            try:
                return json.loads(v)
            except Exception:
                return []
        return v

    @field_validator("extra_barcodes", mode="before")
    @classmethod
    def parse_extra_barcodes(cls, v):
        if isinstance(v, str):
            try:
                return json.loads(v)
            except Exception:
                return []
        return v

    @field_validator("extra_product_codes", mode="before")
    @classmethod
    def parse_extra_product_codes(cls, v):
        if isinstance(v, str):
            try:
                return json.loads(v)
            except Exception:
                return []
        return v
