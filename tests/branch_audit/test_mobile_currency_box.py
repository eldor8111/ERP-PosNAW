"""Do'kon mobil ilovasi (E-Code Do'kon) sotuvi: dollarda narxlangan tovar, dollarda naqd to'lov va saytdagi
"Quti bo'yicha hisoblash" (pack_config) qutisini sotish. So'rovlar ilova yuboradigan ko'rinishda.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_mobile_currency_box.py -q -p no:cacheprovider -p no:xdist
"""
import math
from decimal import Decimal

import pytest

from app.models.currency import Currency
from app.models.inventory import StockLevel
from app.models.product import Product
from app.models.sale import Sale
from app.models.user import UserRole
from tests.branch_audit.test_T0_29 import _wallet

RATE = 12650.0


def ceil2(v):
    return math.ceil(v * 100 - 1e-6) / 100


@pytest.fixture
def t(db, mk):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    cashier = mk.user(c, role=UserRole.cashier, branch=b, permissions={"sales": {"change_price": False}})
    _wallet(db, c, b, 0)
    db.add(Currency(name="O'zbek so'mi", code="UZS", rate=1, is_default=True, is_active=True, company_id=c.id))
    db.add(Currency(name="AQSH dollari", code="USD", rate=RATE, is_default=False, is_active=True, company_id=c.id))

    def prod(name, price, cur="UZS", attrs=None):
        p = Product(name=name, sku=name, barcode=f"B-{name}", company_id=c.id, cost_price=Decimal("1"),
                    sale_price=Decimal(str(price)), sale_currency=cur, attributes=attrs or [])
        db.add(p)
        db.flush()
        db.add(StockLevel(product_id=p.id, warehouse_id=wh.id, quantity=Decimal(100)))
        db.flush()
        return p

    usd = prod("usd-tovar", "10.5", "USD")
    box = prod("quti-tovar", "9000", attrs=[{
        "key": "pack_config", "sale_price": 100000, "cost_price": 0, "big_qty": "", "mid_qty": "12", "pack_ratio": 12,
        "units": [{"id": "quti", "name": "quti", "ratio": 12, "sale_price": 100000, "price": 100000}],
    }])
    return dict(c=c, wh=wh, admin=admin, cashier=cashier, usd=usd, box=box)


def _stock(db, t, p):
    return float(db.query(StockLevel).filter_by(product_id=p.id, warehouse_id=t["wh"].id).one().quantity)


def _sell(client, user, items, payments, paid):
    body = {"items": items, "payment_type": "cash", "paid_amount": paid, "paid_cash": paid, "paid_card": 0,
            "paid_click": 0, "paid_payme": 0, "payments": payments, "discount_amount": 0}
    return client.login(user).post("/api/sales/", json=body)


def test_usd_product_converted_by_rate(client, db, t):
    # CartLine.toJson: tovar valyutasi va kursi; to'lov so'mda (ceil2)
    due = ceil2(10.5 * 2 * RATE)
    r = _sell(client, t["cashier"],
              [{"product_id": t["usd"].id, "quantity": 2, "unit_price": 10.5, "discount": 0,
                "currency_code": "USD", "exchange_rate": RATE, "warehouse_id": t["wh"].id}],
              [{"type": "cash", "amount": due}], due)
    assert r.status_code == 200, r.text
    assert float(r.json()["total_amount"]) == pytest.approx(265650)
    assert _stock(db, t, t["usd"]) == 98


def test_usd_cash_payment_no_debt(client, db, t):
    # naqd dollarda: 21 $ * kurs = jami, mijozsiz (qarz qolsa 400 bo'lardi)
    due_usd = ceil2(10.5 * 2 * RATE / RATE)
    r = _sell(client, t["cashier"],
              [{"product_id": t["usd"].id, "quantity": 2, "unit_price": 10.5, "discount": 0,
                "currency_code": "USD", "exchange_rate": RATE, "warehouse_id": t["wh"].id}],
              [{"type": "cash", "amount": due_usd, "currency": "USD", "rate": RATE}], due_usd * RATE)
    assert r.status_code == 200, r.text
    sale = db.get(Sale, r.json()["id"])
    assert float(sale.total_amount) == pytest.approx(265650)


def test_fractional_usd_total_is_covered_by_ceil(client, db, t):
    t["usd"].sale_price = Decimal("10.33")
    db.flush()
    due = ceil2(10.33 * 3 * RATE)
    r = _sell(client, t["cashier"],
              [{"product_id": t["usd"].id, "quantity": 3, "unit_price": 10.33, "discount": 0,
                "currency_code": "USD", "exchange_rate": RATE}],
              [{"type": "cash", "amount": due}], due)
    assert r.status_code == 200, r.text


def test_pack_config_box_sold_by_cashier_without_price_right(client, db, t):
    # saytdagi quti: ilova asosiy birlikda yuboradi (12 dona, 100000/12), narx o'zgartirish huquqi yo'q kassir
    up = round(100000 / 12, 4)
    due = ceil2(up * 12)
    r = _sell(client, t["cashier"],
              [{"product_id": t["box"].id, "quantity": 12, "unit_price": up, "discount": 0, "price_manual": True,
                "warehouse_id": t["wh"].id}],
              [{"type": "cash", "amount": due}], due)
    assert r.status_code == 200, r.text
    assert float(r.json()["total_amount"]) == pytest.approx(100000, abs=0.01)
    assert _stock(db, t, t["box"]) == 88


def test_other_manual_price_still_forbidden(client, db, t):
    r = _sell(client, t["cashier"],
              [{"product_id": t["box"].id, "quantity": 1, "unit_price": 5000, "discount": 0, "price_manual": True}],
              [{"type": "cash", "amount": 5000}], 5000)
    assert r.status_code == 403, r.text
