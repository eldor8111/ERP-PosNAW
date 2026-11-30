"""Mobil ilova kunlik hisobot bildirishnomasi: GET /api/ai/daily-report `data` (Telegram matni bilan bir xil ko'rsatkichlar).

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_mobile_daily_report.py -q -p no:cacheprovider -p no:xdist
"""
from decimal import Decimal

from app.models.inventory import StockLevel
from app.models.product import Product
from app.models.user import UserRole
from tests.branch_audit.test_T0_29 import _wallet


def test_daily_report_data_for_mobile(client, db, mk, monkeypatch):
    # SQLite test bazasi vaqtni mintaqasiz (UTC) saqlaydi: Toshkentda yangi kun boshlangan (19:00-24:00 UTC) paytda
    # "bugun" boshqa kunga tushmasin — kun test bazasi saqlagan sana bilan olinadi (PostgreSQL'da bu muammo yo'q)
    from datetime import datetime, timezone
    import app.services.ai_service as ai_service
    monkeypatch.setattr(ai_service, "local_today", lambda: datetime.now(timezone.utc).date())
    c, b, wh, admin = mk.tenant(UserRole.admin)
    acc = mk.user(c, role=UserRole.accountant)          # filialsiz: butun korxona (qarz bilan)
    cashier = mk.user(c, role=UserRole.cashier, branch=b)
    _wallet(db, c, b, 0)
    p = Product(name="Choy", sku="choy-1", barcode="B-choy-1", company_id=c.id, cost_price=Decimal("1000"), sale_price=Decimal("5000"),
                min_stock=10)
    db.add(p)
    db.flush()
    db.add(StockLevel(product_id=p.id, warehouse_id=wh.id, quantity=Decimal(12)))
    db.flush()
    r = client.login(cashier).post("/api/sales/", json={
        "items": [{"product_id": p.id, "quantity": 3, "unit_price": 5000, "warehouse_id": wh.id}],
        "payment_type": "cash", "paid_amount": 15000, "paid_cash": 15000, "payments": [{"type": "cash", "amount": 15000}]})
    assert r.status_code == 200, r.text

    r = client.login(acc).get("/api/ai/daily-report")             # buxgalter ham ko'radi (ilovada hisobot roli)
    assert r.status_code == 200, r.text
    body = r.json()
    d = body["data"]
    assert d["sales_count"] == 1
    assert float(d["gross"]) == 15000 and float(d["cash"]) == 15000
    assert d["top_products"][0]["name"] == "Choy" and d["top_products"][0]["qty"] == 3
    assert d["low_stock"] == 1                                     # 9 dona qoldi, minimum 10
    assert d["debt_included"] is True and d["tip"]
    assert body["company"] == c.name
    assert "KUNLIK HISOBOT" in body["report"] and "1 ta" in body["report"]   # Telegram matni o'zgarmadi

    assert client.login(cashier).get("/api/ai/daily-report").status_code == 403
