"""Restoran rejimi (R0.3): oshxona sexlari, zallar va stollar.

Faqat `companies.business_type = 'restaurant'` korxonada yoziladi; oddiy do'konda jadvallar bo'sh qoladi.
Hamma jadvalda `company_id` bor (korxona izolyatsiyasi va company_purge uchun).
"""
from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, Column, DateTime, ForeignKey, Integer, Numeric, String, Time, UniqueConstraint
from sqlalchemy.orm import relationship

from app.database import Base


def _now():
    return datetime.now(timezone.utc)


class KitchenStation(Base):
    """Oshxona sexi (Issiq sex, Sovuq sex, Bar): buyurtma qatorlari sex bo'yicha printer/KDS ga yo'naltiriladi.

    Korxona darajasida: taom yoki kategoriya bitta sexga biriktiriladi va hamma filialda shu sexga ketadi.
    Filial bo'yicha printer manzili R4.1 da alohida jadvalda saqlanadi."""
    __tablename__ = "kitchen_stations"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    kds_enabled = Column(Boolean, nullable=False, default=False, server_default="false")
    sort_order = Column(Integer, nullable=False, default=0, server_default="0")
    is_active = Column(Boolean, nullable=False, default=True, server_default="true")
    created_at = Column(DateTime, default=_now)


class RestaurantStationPrinter(Base):
    """Filialdagi printer manzili: key = 'receipt' (kassa cheki), sex id yoki 'none' (sexsiz taomlar).
    target: 'tcp://IP[:port]' (tarmoq printeri) yoki Windows printer nomi. Saytda belgilanadi,
    kassa bootstrap orqali oladi; kassada qo'lda tanlangan printer ustun turadi."""
    __tablename__ = "restaurant_station_printers"
    __table_args__ = (UniqueConstraint("branch_id", "key", name="uq_station_printer_branch_key"),)

    id = Column(Integer, primary_key=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    branch_id = Column(Integer, ForeignKey("branches.id", ondelete="CASCADE"), nullable=False, index=True)
    key = Column(String(20), nullable=False)
    target = Column(String(200), nullable=False)
    updated_at = Column(DateTime, default=_now, onupdate=_now)


class Hall(Base):
    """Zal (Asosiy zal, VIP, Terrasa). service_pct NULL = korxona sozlamasidagi xizmat haqi."""
    __tablename__ = "halls"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    branch_id = Column(Integer, ForeignKey("branches.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    service_pct = Column(Numeric(5, 2), nullable=True)
    sort_order = Column(Integer, nullable=False, default=0, server_default="0")
    is_active = Column(Boolean, nullable=False, default=True, server_default="true")
    created_at = Column(DateTime, default=_now)

    tables = relationship("RestaurantTable", back_populates="hall", cascade="all, delete-orphan")


class RestaurantTable(Base):
    """Zaldagi stol. x/y/w/h — zal sxemasidagi joyi (shartli birlik), shape: 'rect' | 'round'."""
    __tablename__ = "restaurant_tables"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    hall_id = Column(Integer, ForeignKey("halls.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(50), nullable=False)
    seats = Column(Integer, nullable=False, default=4, server_default="4")
    x = Column(Integer, nullable=False, default=0, server_default="0")
    y = Column(Integer, nullable=False, default=0, server_default="0")
    w = Column(Integer, nullable=False, default=2, server_default="2")
    h = Column(Integer, nullable=False, default=2, server_default="2")
    shape = Column(String(10), nullable=False, default="rect", server_default="rect")
    is_active = Column(Boolean, nullable=False, default=True, server_default="true")
    created_at = Column(DateTime, default=_now)
    # R8.3: stol QR kodi tokeni (ochiq havola /m/{token}); qayta yaratilsa eski QR ishlamaydi
    qr_token = Column(String(40), nullable=True, unique=True, index=True)

    hall = relationship("Hall", back_populates="tables")


class ModifierGroup(Base):
    """Taom qo'shimchalari guruhi (R1.3): "Pishirish darajasi" (1 ta majburiy), "Qo'shimchalar" (0..3).
    min_select > 0 bo'lsa guruh majburiy; max_select — eng ko'p tanlov."""
    __tablename__ = "modifier_groups"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    min_select = Column(Integer, nullable=False, default=0, server_default="0")
    max_select = Column(Integer, nullable=False, default=1, server_default="1")
    sort_order = Column(Integer, nullable=False, default=0, server_default="0")
    is_active = Column(Boolean, nullable=False, default=True, server_default="true")
    created_at = Column(DateTime, default=_now)

    modifiers = relationship("Modifier", back_populates="group", cascade="all, delete-orphan",
                             order_by="Modifier.sort_order, Modifier.id")


class Modifier(Base):
    """Guruhdagi variant: qo'shimcha narx va ixtiyoriy bog'langan mahsulot (ombordan quantity x taom soni yechiladi).
    Buyurtma qatorida nom va narx surati saqlanadi: o'zgartirish eski cheklarga ta'sir qilmaydi."""
    __tablename__ = "modifiers"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    group_id = Column(Integer, ForeignKey("modifier_groups.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    price = Column(Numeric(16, 2), nullable=False, default=0, server_default="0")
    product_id = Column(Integer, ForeignKey("products.id", ondelete="SET NULL"), nullable=True)
    quantity = Column(Numeric(12, 3), nullable=False, default=0, server_default="0")
    sort_order = Column(Integer, nullable=False, default=0, server_default="0")
    is_active = Column(Boolean, nullable=False, default=True, server_default="true")

    group = relationship("ModifierGroup", back_populates="modifiers")


class ProductModifierGroup(Base):
    """Qaysi taomga qaysi qo'shimchalar guruhi biriktirilgan."""
    __tablename__ = "product_modifier_groups"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False, index=True)
    group_id = Column(Integer, ForeignKey("modifier_groups.id", ondelete="CASCADE"), nullable=False, index=True)
    sort_order = Column(Integer, nullable=False, default=0, server_default="0")

    __table_args__ = (UniqueConstraint("product_id", "group_id", name="uq_product_modifier_group"),)


class MenuStop(Base):
    """Stop-list (R1.5): filial bo'yicha taomni vaqtincha sotuvdan olish va "qoldi N porsiya" hisoblagichi.

    Taom sotilmaydi, agar: `stopped` va (`until` yo'q yoki hali kelmagan), yoki `remaining` 0 ga tushgan.
    `remaining` NULL = hisoblagich yo'q. Chekka qo'shilganda kamayadi, pishmagan qator bekor qilinsa qaytadi.
    Qator ham to'xtatilmagan, ham hisoblagichsiz bo'lsa o'chiriladi."""
    __tablename__ = "menu_stops"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    branch_id = Column(Integer, ForeignKey("branches.id", ondelete="CASCADE"), nullable=False, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False, index=True)
    stopped = Column(Boolean, nullable=False, default=False, server_default="false")
    reason = Column(String(200), nullable=True)
    until = Column(DateTime, nullable=True)
    remaining = Column(Numeric(12, 3), nullable=True)
    updated_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    updated_at = Column(DateTime, default=_now)

    __table_args__ = (UniqueConstraint("branch_id", "product_id", name="uq_menu_stop_branch_product"),)


class RestaurantTerminal(Base):
    """Ofitsiant plansheti (R6.1): menejer bir marta ulaydi, keyin xodimlar shu qurilmada PIN bilan almashib kiradi.
    Token faqat xeshi bilan saqlanadi; PIN bilan berilgan sessiya tokeni `term` claim orqali shu qurilmaga bog'langan,
    qurilma bekor qilinsa (revoked_at) sessiyalar darhol yaroqsiz bo'ladi."""
    __tablename__ = "restaurant_terminals"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    branch_id = Column(Integer, ForeignKey("branches.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    token_hash = Column(String(64), nullable=False, unique=True, index=True)
    # Fast-food: 'waiter' — ofitsiant plansheti, 'kiosk' — o'zi buyurtma berish, 'board' — buyurtma raqami ekrani
    kind = Column(String(10), nullable=False, default="waiter", server_default="waiter")
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, default=_now)
    last_used_at = Column(DateTime, nullable=True)
    revoked_at = Column(DateTime, nullable=True)


class RestaurantCostChange(Base):
    """Tannarx o'zgarishi (R7.5): kirimda (yoki qo'lda) ingredient tannarxi o'zgarganda tex kartalar qayta hisoblanadi.
    `ingredients` — [{product_id, name, unit, old, new}] (UZS, 1 birlik); `dishes` — ta'sirlangan taom va yarim tayyorlar
    [{product_id, name, kind, price, old_cost, new_cost, old_pct, new_pct, over}]; `over_count` — chegaradan oshgan taomlar."""
    __tablename__ = "restaurant_cost_changes"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    source = Column(String(20), nullable=False)            # purchase | receive | manual
    reference_id = Column(Integer, nullable=True)          # xarid buyurtmasi id (purchase)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    threshold = Column(Numeric(5, 1), nullable=True)
    ingredients = Column(JSON, nullable=True)
    dishes = Column(JSON, nullable=True)
    over_count = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime, default=_now, index=True)


class Reservation(Base):
    """Stol bron qilish (R8.1). Vaqtlar UTC (tzsiz). Bir stolga faol bronlar (`booked`, hali yopilmagan `arrived`)
    vaqti kesishmaydi. Depozit bron paytida kassaga kirim qilinadi (`reference_type='reservation_deposit'`),
    chek yopilganda `deposit` to'lov qatori bo'lib hisobga olinadi (pul ikkinchi marta kirim qilinmaydi).
    deposit_status: held (kassada, ishlatilmagan) | applied (chekka) | refunded (qaytarildi) | retained (kelmadi)."""
    __tablename__ = "reservations"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    branch_id = Column(Integer, ForeignKey("branches.id", ondelete="CASCADE"), nullable=False, index=True)
    table_ids = Column(JSON, nullable=False)
    starts_at = Column(DateTime, nullable=False, index=True)
    ends_at = Column(DateTime, nullable=False, index=True)
    duration_min = Column(Integer, nullable=False)
    guests = Column(Integer, nullable=False, default=2)
    customer_id = Column(Integer, ForeignKey("customers.id", ondelete="SET NULL"), nullable=True, index=True)
    name = Column(String(120), nullable=False)
    phone = Column(String(30), nullable=True)
    note = Column(String(500), nullable=True)
    status = Column(String(20), nullable=False, default="booked", server_default="booked")
    deposit_amount = Column(Numeric(14, 2), nullable=False, default=0, server_default="0")
    deposit_type = Column(String(20), nullable=True)
    deposit_wallet_id = Column(Integer, ForeignKey("wallets.id", ondelete="SET NULL"), nullable=True)
    deposit_status = Column(String(20), nullable=True)
    deposit_applied = Column(Numeric(14, 2), nullable=False, default=0, server_default="0")
    order_id = Column(Integer, ForeignKey("restaurant_orders.id", ondelete="SET NULL"), nullable=True, index=True)
    cancel_reason = Column(String(200), nullable=True)
    reminded_at = Column(DateTime, nullable=True)
    remind_channel = Column(String(20), nullable=True)
    arrived_at = Column(DateTime, nullable=True)
    closed_at = Column(DateTime, nullable=True)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, default=_now)
    updated_at = Column(DateTime, default=_now)


class RestaurantDeliveryZone(Base):
    """R8.2: yetkazish zonasi. kind 'radius' — filial nuqtasidan (center) radius_km ichida; 'polygon' — polygon
    [[lat, lng], ...] ichida. Bir nechta zonaga tushsa sort_order (keyin narx) bo'yicha birinchisi olinadi.
    free_from — buyurtma shu summadan oshsa yetkazish bepul; min_order — eng kam buyurtma summasi."""
    __tablename__ = "restaurant_delivery_zones"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    branch_id = Column(Integer, ForeignKey("branches.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    kind = Column(String(10), nullable=False, default="radius", server_default="radius")
    center_lat = Column(Numeric(10, 7), nullable=True)
    center_lng = Column(Numeric(10, 7), nullable=True)
    radius_km = Column(Numeric(8, 2), nullable=True)
    polygon = Column(JSON, nullable=True)
    fee = Column(Numeric(16, 2), nullable=False, default=0, server_default="0")
    min_order = Column(Numeric(16, 2), nullable=False, default=0, server_default="0")
    free_from = Column(Numeric(16, 2), nullable=True)
    eta_min = Column(Integer, nullable=True)
    sort_order = Column(Integer, nullable=False, default=0, server_default="0")
    is_active = Column(Boolean, nullable=False, default=True, server_default="true")
    created_at = Column(DateTime, default=_now)


class RestaurantTableCall(Base):
    """R8.3: QR orqali stoldan chaqiruv. kind: 'waiter' (ofitsiant), 'bill' (hisob), 'order' (mehmon buyurtma berdi).
    resolved_at NULL — hali bajarilmagan (zalda ko'rinadi)."""
    __tablename__ = "restaurant_table_calls"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    branch_id = Column(Integer, ForeignKey("branches.id", ondelete="CASCADE"), nullable=False, index=True)
    table_id = Column(Integer, ForeignKey("restaurant_tables.id", ondelete="CASCADE"), nullable=False, index=True)
    order_id = Column(Integer, ForeignKey("restaurant_orders.id", ondelete="SET NULL"), nullable=True)
    kind = Column(String(10), nullable=False)
    created_at = Column(DateTime, default=_now, index=True)
    resolved_at = Column(DateTime, nullable=True)
    resolved_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)


class RestaurantMenuPeriod(Base):
    """R1.6: vaqtga bog'liq menyu davri (Nonushta 08:00-11:00, Biznes-lanch, Happy hour).
    weekdays — [1..7] (1 = dushanba), bo'sh bo'lsa har kuni; end_time < start_time — yarim tundan o'tadi.
    branch_id NULL — barcha filiallar. Qoidalar `RestaurantMenuPeriodRule` da."""
    __tablename__ = "restaurant_menu_periods"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    branch_id = Column(Integer, ForeignKey("branches.id", ondelete="CASCADE"), nullable=True, index=True)
    name = Column(String(100), nullable=False)
    weekdays = Column(JSON, nullable=True)
    start_time = Column(Time, nullable=False)
    end_time = Column(Time, nullable=False)
    is_active = Column(Boolean, nullable=False, default=True, server_default="true")
    sort_order = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime, default=_now)

    rules = relationship("RestaurantMenuPeriodRule", back_populates="period", cascade="all, delete-orphan",
                         order_by="RestaurantMenuPeriodRule.id")


class RestaurantMenuPeriodRule(Base):
    """R1.6: davr qoidasi — taom (product_id) yoki kategoriya (category_id) uchun.
    mode: 'only' — faqat shu davrda sotiladi; 'price' — davrda shu narx; 'pct' — davrda foiz chegirma."""
    __tablename__ = "restaurant_menu_period_rules"

    id = Column(Integer, primary_key=True, index=True)
    period_id = Column(Integer, ForeignKey("restaurant_menu_periods.id", ondelete="CASCADE"), nullable=False, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=True)
    category_id = Column(Integer, ForeignKey("categories.id", ondelete="CASCADE"), nullable=True)
    mode = Column(String(10), nullable=False)
    price = Column(Numeric(16, 2), nullable=True)
    pct = Column(Numeric(5, 2), nullable=True)

    period = relationship("RestaurantMenuPeriod", back_populates="rules")


class RestaurantStaffCode(Base):
    """Kassa (E-Code POS Restoran) va planshetga tez kirish kodi: 1-6 raqam (1, 07, 1234). Korxona ichida noyob;
    qurilma bitta korxona/filialga bog'langani uchun boshqa restorandagi xuddi shu kod bilan to'qnashmaydi.
    Kodning o'zi saqlanmaydi: HMAC-SHA256(SECRET_KEY, "company_id:code")."""
    __tablename__ = "restaurant_staff_codes"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    code_hash = Column(String(64), nullable=False)
    code_len = Column(Integer, nullable=False)
    updated_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    updated_at = Column(DateTime, default=_now)

    __table_args__ = (
        UniqueConstraint("company_id", "code_hash", name="uq_rest_staff_code"),
        UniqueConstraint("company_id", "user_id", name="uq_rest_staff_code_user"),
    )
