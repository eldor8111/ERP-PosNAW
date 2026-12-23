from datetime import datetime, timezone

from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    Numeric,
    String,
    Text,
)
from sqlalchemy.orm import relationship

from app.database import Base


class UzumMarketConnection(Base):
    """Korxonaning Uzum Market Seller OpenAPI ulanishi va sinxronizatsiya sozlamalari."""

    __tablename__ = "uzum_market_connections"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(120), nullable=False, default="Uzum Market")

    api_token_encrypted = Column(Text, nullable=False)
    token_hint = Column(String(16), nullable=True)

    is_active = Column(Boolean, nullable=False, default=True, server_default="true")
    # Lokal sinov uchun mock/sandbox rejimi (real Uzum API ga so'rov yubormasdan tekshirish)
    is_sandbox = Column(Boolean, nullable=False, default=False, server_default="false")

    default_warehouse_id = Column(Integer, ForeignKey("warehouses.id", ondelete="SET NULL"), nullable=True)
    # Narx manbai: 'sale_price' | 'wholesale_price'
    price_source = Column(String(30), nullable=False, default="sale_price", server_default="sale_price")

    auto_sync_stocks = Column(Boolean, nullable=False, default=True, server_default="true")
    auto_pull_orders = Column(Boolean, nullable=False, default=True, server_default="true")
    auto_confirm_orders = Column(Boolean, nullable=False, default=False, server_default="false")
    auto_create_sale = Column(Boolean, nullable=False, default=False, server_default="false")
    notify_tg_orders = Column(Boolean, nullable=False, default=True, server_default="true")
    notify_tg_defects = Column(Boolean, nullable=False, default=True, server_default="true")
    auto_hunt_timeslots = Column(Boolean, nullable=False, default=True, server_default="true")

    shops_cache = Column(JSON, nullable=False, default=list)
    selected_shop_ids = Column(JSON, nullable=False, default=list)

    last_sync_at = Column(DateTime, nullable=True)
    last_error = Column(Text, nullable=True)

    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(
        DateTime,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )

    company = relationship("Company")
    default_warehouse = relationship("Warehouse")
    sku_maps = relationship("UzumMarketSkuMap", back_populates="connection", cascade="all, delete-orphan")
    orders = relationship("UzumMarketOrder", back_populates="connection", cascade="all, delete-orphan")
    fbs_invoices = relationship("UzumMarketFbsInvoice", back_populates="connection", cascade="all, delete-orphan")
    returns = relationship("UzumMarketReturn", back_populates="connection", cascade="all, delete-orphan")


class UzumMarketSkuMap(Base):
    """Uzum Market SKU (shopId + skuId) va EcodeWeb Product/Variant bog'lanishi + analitika metrikalari."""

    __tablename__ = "uzum_market_sku_maps"
    __table_args__ = (
        Index("uq_uzum_sku_conn_shop_sku", "connection_id", "shop_id", "uzum_sku_id", unique=True),
    )

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    connection_id = Column(
        Integer, ForeignKey("uzum_market_connections.id", ondelete="CASCADE"), nullable=False, index=True
    )

    shop_id = Column(BigInteger, nullable=False, index=True)
    uzum_product_id = Column(BigInteger, nullable=False, index=True)
    uzum_sku_id = Column(BigInteger, nullable=False, index=True)
    uzum_sku_title = Column(String(255), nullable=True)
    uzum_product_title = Column(String(255), nullable=True)
    uzum_barcode = Column(String(64), nullable=True, index=True)
    uzum_article = Column(String(100), nullable=True)
    uzum_preview_image = Column(Text, nullable=True)

    uzum_price = Column(Numeric(16, 2), nullable=True)
    uzum_stock_fbs = Column(Integer, nullable=False, default=0)
    fbs_linked = Column(Boolean, nullable=False, default=False)
    dbs_linked = Column(Boolean, nullable=False, default=False)

    # Analitika metrikalari (SkuForTable'dan olinadi)
    uzum_commission_pct = Column(Numeric(6, 2), nullable=True)
    uzum_sold_qty = Column(Integer, nullable=False, default=0, server_default="0")
    uzum_returned_qty = Column(Integer, nullable=False, default=0, server_default="0")
    uzum_return_pct = Column(Numeric(6, 2), nullable=True)
    uzum_avg_daily_sales = Column(Numeric(10, 3), nullable=True)
    uzum_turnover = Column(Numeric(10, 2), nullable=True)

    # Yo'qolgan, brak, fotostudiya, blok va pullik saqlash ko'rsatkichlari (SkuForTable)
    uzum_qty_active = Column(Integer, nullable=False, default=0, server_default="0")
    uzum_qty_created = Column(Integer, nullable=False, default=0, server_default="0")
    uzum_qty_missing = Column(Integer, nullable=False, default=0, server_default="0")
    uzum_qty_defected = Column(Integer, nullable=False, default=0, server_default="0")
    uzum_qty_pending = Column(Integer, nullable=False, default=0, server_default="0")
    uzum_qty_photostudio = Column(Integer, nullable=False, default=0, server_default="0")
    uzum_qty_archived = Column(Integer, nullable=False, default=0, server_default="0")
    uzum_blocked = Column(Boolean, nullable=False, default=False, server_default="false")
    uzum_blocking_reason = Column(Text, nullable=True)
    uzum_pstorage = Column(Boolean, nullable=False, default=False, server_default="false")
    uzum_paid_storage_amount = Column(Numeric(16, 2), nullable=False, default=0, server_default="0")
    # Oxirgi Telegramga xabar qilingan brak/yo'qolish soni (takroriy spamni oldini olish)
    last_notified_defected = Column(Integer, nullable=False, default=0, server_default="0")
    last_notified_missing = Column(Integer, nullable=False, default=0, server_default="0")

    product_id = Column(Integer, ForeignKey("products.id", ondelete="SET NULL"), nullable=True, index=True)
    variant_id = Column(Integer, ForeignKey("product_variants.id", ondelete="SET NULL"), nullable=True)

    sync_stock = Column(Boolean, nullable=False, default=True, server_default="true")
    sync_price = Column(Boolean, nullable=False, default=True, server_default="true")
    last_stock_pushed = Column(Integer, nullable=True)
    last_price_pushed = Column(Integer, nullable=True)
    last_synced_at = Column(DateTime, nullable=True)

    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(
        DateTime,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )

    connection = relationship("UzumMarketConnection", back_populates="sku_maps")
    product = relationship("Product")
    variant = relationship("ProductVariant")


class UzumMarketOrder(Base):
    """Uzum Market FBS/DBS buyurtmalari keshi va holat kuzatuvi."""

    __tablename__ = "uzum_market_orders"
    __table_args__ = (
        Index("uq_uzum_order_conn_order", "connection_id", "uzum_order_id", unique=True),
    )

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    connection_id = Column(
        Integer, ForeignKey("uzum_market_connections.id", ondelete="CASCADE"), nullable=False, index=True
    )

    uzum_order_id = Column(BigInteger, nullable=False, index=True)
    shop_id = Column(BigInteger, nullable=False, index=True)
    scheme = Column(String(16), nullable=False, default="FBS")
    status = Column(String(64), nullable=False, index=True)
    total_price = Column(Numeric(18, 2), nullable=False, default=0)

    date_created = Column(DateTime, nullable=True)
    accept_until = Column(DateTime, nullable=True)
    deliver_until = Column(DateTime, nullable=True)

    items_json = Column(JSON, nullable=False, default=list)
    raw_payload = Column(JSON, nullable=False, default=dict)
    ecode_order_id = Column(Integer, nullable=True)
    sale_id = Column(Integer, nullable=True)
    identifier_required = Column(Boolean, nullable=False, default=False, server_default="false")
    identifiers_json = Column(JSON, nullable=False, default=list)

    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(
        DateTime,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )

    connection = relationship("UzumMarketConnection", back_populates="orders")


class UzumMarketFbsInvoice(Base):
    """FBS jo'natish nakladnoylari (topshirish punkti, taym-slot va aktlar)."""

    __tablename__ = "uzum_market_fbs_invoices"
    __table_args__ = (
        Index("uq_uzum_fbs_inv_conn_inv", "connection_id", "uzum_invoice_id", unique=True),
    )

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    connection_id = Column(
        Integer, ForeignKey("uzum_market_connections.id", ondelete="CASCADE"), nullable=False, index=True
    )

    uzum_invoice_id = Column(BigInteger, nullable=False, index=True)
    invoice_number = Column(String(64), nullable=True)
    status = Column(String(64), nullable=False, default="CREATED", index=True)
    drop_off_uuid = Column(String(100), nullable=True)
    drop_off_address = Column(String(255), nullable=True)
    time_from = Column(String(64), nullable=True)
    time_to = Column(String(64), nullable=True)
    orders_count = Column(Integer, nullable=False, default=0)
    orders_accepted_count = Column(Integer, nullable=False, default=0, server_default="0")
    full_price = Column(Numeric(18, 2), nullable=False, default=0)
    accepted_price = Column(Numeric(18, 2), nullable=False, default=0, server_default="0")
    order_ids_json = Column(JSON, nullable=False, default=list)
    raw_payload = Column(JSON, nullable=False, default=dict)
    # Avto-Taym-Slot ovchisi maydonlari
    auto_earlier_slot = Column(Boolean, nullable=False, default=False, server_default="false")
    target_before = Column(String(64), nullable=True)
    slot_watch_status = Column(String(32), nullable=True)
    slot_moved_from = Column(String(64), nullable=True)
    slot_last_checked_at = Column(DateTime, nullable=True)

    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(
        DateTime,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )

    connection = relationship("UzumMarketConnection", back_populates="fbs_invoices")


class UzumMarketReturn(Base):
    """Uzum Market vozvrat (qaytarish) nakladnoylari va omborga qayta kirim holati."""

    __tablename__ = "uzum_market_returns"
    __table_args__ = (
        Index("uq_uzum_return_conn_ret", "connection_id", "uzum_return_id", unique=True),
    )

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    connection_id = Column(
        Integer, ForeignKey("uzum_market_connections.id", ondelete="CASCADE"), nullable=False, index=True
    )

    uzum_return_id = Column(BigInteger, nullable=False, index=True)
    shop_id = Column(BigInteger, nullable=False, index=True)
    external_number = Column(String(64), nullable=True)
    return_type = Column(String(50), nullable=True)
    status = Column(String(50), nullable=False, default="COMPLETED", index=True)
    total_amount = Column(Integer, nullable=False, default=0)
    date_created = Column(DateTime, nullable=True)
    completed_date = Column(DateTime, nullable=True)
    items_json = Column(JSON, nullable=False, default=list)

    # E-Code omboriga qayta kirim qilinganlik belgisi (ikki marta kirim bo'lmasligi uchun)
    restocked_at = Column(DateTime, nullable=True)
    restocked_warehouse_id = Column(Integer, ForeignKey("warehouses.id", ondelete="SET NULL"), nullable=True)

    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(
        DateTime,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )

    connection = relationship("UzumMarketConnection", back_populates="returns")


class UzumMarketFinanceOrder(Base):
    """Uzum Market moliyaviy sotuv qatorlari (/v1/finance/orders) — P&L va sof foyda hisobi uchun."""

    __tablename__ = "uzum_market_finance_orders"
    __table_args__ = (
        Index("uq_uzum_fin_order_conn_ext", "connection_id", "ext_key", unique=True),
    )

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    connection_id = Column(
        Integer, ForeignKey("uzum_market_connections.id", ondelete="CASCADE"), nullable=False, index=True
    )

    ext_key = Column(String(80), nullable=False)
    order_id = Column(BigInteger, nullable=True, index=True)
    shop_id = Column(BigInteger, nullable=True, index=True)
    uzum_sku_id = Column(BigInteger, nullable=True, index=True)
    sku_title = Column(String(255), nullable=True)
    status = Column(String(40), nullable=False, default="TO_WITHDRAW", index=True)
    amount = Column(Integer, nullable=False, default=1)
    sell_price = Column(Numeric(18, 2), nullable=False, default=0)
    commission = Column(Numeric(18, 2), nullable=False, default=0)
    logistics_fee = Column(Numeric(18, 2), nullable=False, default=0)
    seller_profit = Column(Numeric(18, 2), nullable=False, default=0)
    date_time = Column(DateTime, nullable=True, index=True)
    raw_payload = Column(JSON, nullable=False, default=dict)

    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class UzumMarketExpense(Base):
    """Uzum Market qo'shimcha xarajatlari (/v1/finance/expenses) — saqlash, jarima, reklama, logistika."""

    __tablename__ = "uzum_market_expenses"
    __table_args__ = (
        Index("uq_uzum_expense_conn_exp", "connection_id", "uzum_expense_id", unique=True),
    )

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    connection_id = Column(
        Integer, ForeignKey("uzum_market_connections.id", ondelete="CASCADE"), nullable=False, index=True
    )

    uzum_expense_id = Column(BigInteger, nullable=False, index=True)
    shop_id = Column(BigInteger, nullable=True, index=True)
    name = Column(String(255), nullable=True)
    source = Column(String(100), nullable=True)
    status = Column(String(40), nullable=False, default="CONFIRMED")
    payment_price = Column(Numeric(18, 2), nullable=False, default=0)
    amount = Column(Integer, nullable=False, default=1)
    expense_type = Column(String(20), nullable=False, default="OUTCOME")
    date_created = Column(DateTime, nullable=True, index=True)

    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class UzumMarketSyncLog(Base):
    """Uzum Market API so'rovlari va sinxronizatsiya jurnali."""

    __tablename__ = "uzum_market_sync_logs"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    connection_id = Column(
        Integer, ForeignKey("uzum_market_connections.id", ondelete="CASCADE"), nullable=False, index=True
    )

    action = Column(String(64), nullable=False, index=True)
    status = Column(String(20), nullable=False, default="ok")
    request_id = Column(String(64), nullable=True)
    http_status = Column(Integer, nullable=True)
    items_count = Column(Integer, nullable=False, default=0)
    message = Column(Text, nullable=True)

    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), index=True)
