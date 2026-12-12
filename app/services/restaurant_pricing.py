"""R1.6: restoran narxi va vaqtga bog'liq menyu.

Taomning hozirgi narxi:
1. asos — filial narxi (`branch_product_prices.sale_price`, T4.3), bo'lmasa korxona narxi (`Product.sale_price`);
2. hozir amaldagi davr qoidalari ('price' — maxsus narx, 'pct' — foiz chegirma; taom yoki uning kategoriyasi
   uchun). Bir nechtasi to'g'ri kelsa eng arzoni olinadi.

Mavjudlik: taom (yoki kategoriyasi) 'only' qoidasi bilan biror davrga bog'langan bo'lsa, faqat shu davrlardan
biri amalda bo'lgan paytda sotiladi.

Vaqt — Toshkent vaqti. Davr yarim tundan o'tsa (22:00-02:00), tundan keyingi qismi boshlangan kunga tegishli.
Narx chekka qo'shilgan paytda qatorga yoziladi (keyin davr tugasa ham o'zgarmaydi).
"""
from datetime import datetime, time, timedelta
from decimal import Decimal, ROUND_HALF_UP
from typing import Optional

from fastapi import HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models.restaurant import RestaurantMenuPeriod, RestaurantMenuPeriodRule

CENT = Decimal("0.01")
MODES = ("only", "price", "pct")


def local_now() -> datetime:
    from app.services.document_numbers import _TZ
    return datetime.now(_TZ).replace(tzinfo=None)


def _money(v) -> Decimal:
    return Decimal(str(v or 0)).quantize(CENT, rounding=ROUND_HALF_UP)


def period_active(p: RestaurantMenuPeriod, now: datetime) -> bool:
    if not p.is_active:
        return False
    t = now.time()
    days = set(p.weekdays or [])
    start, end = p.start_time, p.end_time
    if start == end:                                     # butun kun
        return not days or now.isoweekday() in days
    if start < end:
        return start <= t < end and (not days or now.isoweekday() in days)
    # yarim tundan o'tadi
    if t >= start:
        return not days or now.isoweekday() in days
    if t < end:
        prev = (now - timedelta(days=1)).isoweekday()
        return not days or prev in days
    return False


def window_text(p: RestaurantMenuPeriod) -> str:
    return f"{p.name} {p.start_time.strftime('%H:%M')}-{p.end_time.strftime('%H:%M')}"


class PriceBook:
    """Bir filial va bir vaqt uchun narx va mavjudlik (bitta so'rovda bir marta quriladi)."""

    def __init__(self, db: Session, company_id: int, branch_id: Optional[int], now: Optional[datetime] = None):
        self.db = db
        self.company_id = company_id
        self.branch_id = branch_id
        self.now = now or local_now()
        q = db.query(RestaurantMenuPeriod).filter(RestaurantMenuPeriod.company_id == company_id,
                                                  RestaurantMenuPeriod.is_active == True)  # noqa: E712
        if branch_id is not None:
            q = q.filter(or_(RestaurantMenuPeriod.branch_id.is_(None), RestaurantMenuPeriod.branch_id == branch_id))
        else:
            q = q.filter(RestaurantMenuPeriod.branch_id.is_(None))
        self.periods = q.order_by(RestaurantMenuPeriod.sort_order, RestaurantMenuPeriod.id).all()
        self.active = [p for p in self.periods if period_active(p, self.now)]
        self.only = {}          # ("p"|"c", id) -> [period, ...]
        self.price_rules = {}   # ("p"|"c", id) -> [(rule, period)] faqat amaldagi davrlar
        for p in self.periods:
            on = p in self.active
            for r in p.rules:
                key = ("p", r.product_id) if r.product_id else ("c", r.category_id)
                if r.mode == "only":
                    self.only.setdefault(key, []).append(p)
                elif on:
                    self.price_rules.setdefault(key, []).append((r, p))
        self._branch = None

    def _branch_prices(self) -> dict:
        if self._branch is None:
            self._branch = {}
            if self.branch_id:
                from app.models.branch_price import BranchProductPrice
                for r in self.db.query(BranchProductPrice).filter(
                        BranchProductPrice.company_id == self.company_id,
                        BranchProductPrice.branch_id == self.branch_id,
                        BranchProductPrice.variant_id.is_(None),
                        BranchProductPrice.sale_price.isnot(None)):
                    self._branch[r.product_id] = Decimal(str(r.sale_price))
        return self._branch

    def base_price(self, product) -> Decimal:
        bp = self._branch_prices().get(product.id)
        return _money(bp if bp is not None else product.sale_price)

    def price_info(self, product) -> tuple:
        """(narx, davr nomi yoki None)."""
        base = self.base_price(product)
        best, label = base, None
        rules = (self.price_rules.get(("p", product.id), []) +
                 (self.price_rules.get(("c", product.category_id), []) if product.category_id else []))
        for r, p in rules:
            if r.mode == "price" and r.price is not None:
                v = _money(r.price)
            elif r.mode == "pct" and r.pct is not None:
                v = _money(base * (Decimal("100") - Decimal(str(r.pct))) / Decimal("100"))
            else:
                continue
            if v < best:
                best, label = v, p.name
        return best, label

    def price(self, product) -> Decimal:
        return self.price_info(product)[0]

    def availability(self, product) -> tuple:
        """(sotiladimi, sabab). Faqat 'only' qoidasi bor taomlar uchun cheklov."""
        periods = self.only.get(("p", product.id)) or (self.only.get(("c", product.category_id)) if product.category_id else None)
        if not periods:
            return True, None
        if any(p in self.active for p in periods):
            return True, None
        return False, ", ".join(window_text(p) for p in periods)

    def overrides(self, products) -> dict:
        """Stop-list/menyu uchun: {"prices": {pid: narx}} (asosiy narxdan farq qilsa), {"time_off": {pid: sabab}},
        {"labels": {pid: davr}}."""
        prices, off, labels = {}, {}, {}
        for p in products:
            v, label = self.price_info(p)
            if v != _money(p.sale_price):
                prices[str(p.id)] = float(v)
            if label:
                labels[str(p.id)] = label
            ok, why = self.availability(p)
            if not ok:
                off[str(p.id)] = why
        return {"prices": prices, "time_off": off, "labels": labels,
                "active_periods": [p.name for p in self.active]}


def ensure_available(book: PriceBook, product, label: str = "") -> None:
    ok, why = book.availability(product)
    if not ok:
        raise HTTPException(status_code=409, detail={"code": "TIME_OFF",
                                                     "message": f"{label}'{product.name}' hozir sotilmaydi ({why})"})


# ── davrlarni boshqarish ─────────────────────────────────────────

def _time(v, label: str) -> time:
    if isinstance(v, time):
        return v
    try:
        hh, mm = str(v).strip()[:5].split(":")
        return time(int(hh), int(mm))
    except Exception:
        raise HTTPException(status_code=400, detail=f"{label}: HH:MM ko'rinishida kiriting")


def period_out(p: RestaurantMenuPeriod, now: Optional[datetime] = None) -> dict:
    now = now or local_now()
    return {"id": p.id, "name": p.name, "branch_id": p.branch_id, "weekdays": p.weekdays or [],
            "start_time": p.start_time.strftime("%H:%M"), "end_time": p.end_time.strftime("%H:%M"),
            "is_active": bool(p.is_active), "sort_order": p.sort_order, "active_now": period_active(p, now),
            "rules": [{"id": r.id, "product_id": r.product_id, "category_id": r.category_id, "mode": r.mode,
                       "price": float(r.price) if r.price is not None else None,
                       "pct": float(r.pct) if r.pct is not None else None} for r in p.rules]}


def save_period(db: Session, company_id: int, p: Optional[RestaurantMenuPeriod], data: dict) -> RestaurantMenuPeriod:
    from app.models.branch import Branch
    from app.models.category import Category
    from app.models.product import Product
    name = (data.get("name") if data.get("name") is not None else (p.name if p else "")).strip()
    if not name:
        raise HTTPException(status_code=400, detail="Davr nomini kiriting")
    start = _time(data.get("start_time", p.start_time if p else None), "Boshlanish vaqti")
    end = _time(data.get("end_time", p.end_time if p else None), "Tugash vaqti")
    days = data.get("weekdays", p.weekdays if p else [])
    days = sorted({int(d) for d in (days or [])})
    if any(d < 1 or d > 7 for d in days):
        raise HTTPException(status_code=400, detail="Hafta kunlari 1 dan 7 gacha")
    branch_id = data.get("branch_id", p.branch_id if p else None)
    if branch_id is not None and not db.query(Branch.id).filter(Branch.id == branch_id,
                                                                Branch.company_id == company_id).first():
        raise HTTPException(status_code=400, detail="Filial topilmadi")
    rules_in = data.get("rules")
    clean = None
    if rules_in is not None:
        if len(rules_in) > 500:
            raise HTTPException(status_code=400, detail="Qoidalar juda ko'p")
        pids = {r.get("product_id") for r in rules_in if r.get("product_id")}
        cids = {r.get("category_id") for r in rules_in if r.get("category_id")}
        okp = {i for (i,) in db.query(Product.id).filter(Product.company_id == company_id, Product.id.in_(pids or {0}))}
        okc = {i for (i,) in db.query(Category.id).filter(Category.company_id == company_id, Category.id.in_(cids or {0}))}
        clean, seen = [], set()
        for i, r in enumerate(rules_in, start=1):
            mode = r.get("mode")
            if mode not in MODES:
                raise HTTPException(status_code=400, detail=f"{i}-qoida: turi only, price yoki pct")
            pid, cid = r.get("product_id"), r.get("category_id")
            if bool(pid) == bool(cid):
                raise HTTPException(status_code=400, detail=f"{i}-qoida: taom yoki kategoriyadan bittasini tanlang")
            if (pid and pid not in okp) or (cid and cid not in okc):
                raise HTTPException(status_code=400, detail=f"{i}-qoida: taom yoki kategoriya topilmadi")
            if mode == "price" and not pid:
                raise HTTPException(status_code=400, detail=f"{i}-qoida: maxsus narx faqat taomga beriladi")
            price = pct = None
            if mode == "price":
                try:
                    price = _money(r.get("price"))
                except Exception:
                    price = None
                if price is None or price < 0:
                    raise HTTPException(status_code=400, detail=f"{i}-qoida: narx noto'g'ri")
            if mode == "pct":
                try:
                    pct = Decimal(str(r.get("pct")))
                except Exception:
                    pct = None
                if pct is None or not Decimal("0") < pct <= Decimal("100"):
                    raise HTTPException(status_code=400, detail=f"{i}-qoida: foiz 0 dan 100 gacha")
            key = (pid, cid, mode)
            if key in seen:
                raise HTTPException(status_code=400, detail=f"{i}-qoida takrorlangan")
            seen.add(key)
            clean.append(RestaurantMenuPeriodRule(product_id=pid or None, category_id=cid or None, mode=mode,
                                                  price=price, pct=pct))
    if p is None:
        p = RestaurantMenuPeriod(company_id=company_id)
        db.add(p)
    p.name, p.start_time, p.end_time, p.weekdays, p.branch_id = name[:100], start, end, days, branch_id
    if "is_active" in data and data["is_active"] is not None:
        p.is_active = bool(data["is_active"])
    if data.get("sort_order") is not None:
        p.sort_order = int(data["sort_order"])
    if clean is not None:
        p.rules = clean
    db.flush()
    return p
