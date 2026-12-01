"""Admin bot to'liq hisobot PDF: kim sotdi (kassirlar), kimga (mijozlar), nima (tovarlar), har bir chek qatorlari;
bot tugmasi va kechki avtomatik hisobot PDF faylni ham yuboradi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_admin_bot_report_pdf.py -q -p no:cacheprovider -p no:xdist
"""
import asyncio
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest

from app.admin_tg_bot import report_pdf
from app.models.customer import Customer
from app.models.inventory import StockLevel
from app.models.product import Product
from app.models.user import UserRole
from tests.branch_audit.test_T0_29 import _wallet


@pytest.fixture
def shop(client, db, mk):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    samir = mk.user(c, role=UserRole.cashier, branch=b, name="SAMIR")
    ali = mk.user(c, role=UserRole.cashier, branch=b, name="ALI")
    _wallet(db, c, b, 0)
    cust = Customer(name="JASUR ZARAFSHON", company_id=c.id, phone="998901234567", debt_balance=0, debt_balances={})
    db.add(cust)
    prods = []
    for n, (name, price) in enumerate((("Sement M400", "36000"), ("Цемент белый", "50000"))):
        p = Product(name=name, sku=f"S{n}", barcode=f"PDF-{n}", company_id=c.id, cost_price=Decimal("1"),
                    sale_price=Decimal(price), unit="dona")
        db.add(p)
        db.flush()
        db.add(StockLevel(product_id=p.id, warehouse_id=wh.id, quantity=Decimal(100)))
        prods.append(p)
    db.flush()

    def sell(user, items, paid, customer=None, payments=None):
        body = {"items": [{"product_id": p.id, "quantity": q, "unit_price": float(p.sale_price), "warehouse_id": wh.id}
                          for p, q in items],
                "payment_type": "cash", "paid_amount": paid, "paid_cash": paid,
                "payments": payments or [{"type": "cash", "amount": paid}]}
        if customer:
            body["customer_id"] = customer.id
        r = client.login(user).post("/api/sales/", json=body)
        assert r.status_code == 200, r.text
        return r.json()

    sell(samir, [(prods[0], 2)], 72000)
    sell(ali, [(prods[0], 1), (prods[1], 2)], 100000, customer=cust)          # 36 000 qarzga
    return dict(c=c, b=b, samir=samir, ali=ali, cust=cust, prods=prods)


def _wide():
    now = datetime.now(timezone.utc)
    return now - timedelta(days=2), now + timedelta(days=2)


def test_collect_and_pdf_contain_who_whom_what(db, shop):
    start, end = _wide()
    data = report_pdf.collect(db, shop["c"].id, start, end)
    s = data["summary"]
    assert s["count"] == 2 and s["gross"] == pytest.approx(208000) and s["debt"] == pytest.approx(36000)
    assert data["cashiers"]["SAMIR"]["amount"] == pytest.approx(72000)
    assert data["cashiers"]["ALI"]["count"] == 1
    assert data["customers"]["JASUR ZARAFSHON"]["debt"] == pytest.approx(36000)
    assert data["customers"]["Mijozsiz"]["count"] == 1
    assert data["products"]["Sement M400"]["qty"] == pytest.approx(3)
    assert data["products"]["Цемент белый"]["amount"] == pytest.approx(100000)
    row = [r for r in data["rows"] if r["cashier"] == "ALI"][0]
    assert row["customer"] == "JASUR ZARAFSHON" and len(row["lines"]) == 2
    assert row["lines"][1] == {"name": "Цемент белый", "qty": 2.0, "unit": "dona", "price": 50000.0, "sum": 100000.0,
                               "discount": 0.0, "cur": "UZS"}
    pdf = report_pdf.build_pdf(data, company="ELDOR TEST", title="Kunlik hisobot: 01.12.2026")
    assert pdf[:4] == b"%PDF" and len(pdf) > 2000


def test_bot_button_sends_text_and_pdf(db, shop, monkeypatch):
    from app.admin_tg_bot import bot_manager
    import app.database as app_database
    monkeypatch.setattr(bot_manager, "SessionLocal", app_database.SessionLocal)
    start, end = _wide()
    monkeypatch.setattr(report_pdf, "period_bounds", lambda kind, day=None: (start, end, "Kunlik hisobot: test", "test"))

    class Msg:
        def __init__(self):
            self.texts, self.docs = [], []

        async def answer(self, text, **kw):
            self.texts.append(text)

        async def answer_document(self, doc, caption=None, **kw):
            self.docs.append((doc.filename, caption, doc.data))

    m = Msg()
    asyncio.run(bot_manager._send_report(m, "daily", shop["c"].id, None))
    assert "Kassirlar:" in m.texts[0] and "SAMIR: 1 ta chek, 72 000 so'm" in m.texts[0] and "PDF" in m.texts[0]
    assert len(m.docs) == 1 and m.docs[0][0].startswith("kunlik-hisobot-") and m.docs[0][2][:4] == b"%PDF"


def test_scheduled_report_sends_pdf_after_text(db, shop, monkeypatch):
    import app.services.scheduler as sched
    from app.admin_tg_bot.models import CompanyBot
    shop["c"].tg_chat_id = None
    admin = [u for u in [shop["samir"]]][0]
    boss = __import__("app.models.user", fromlist=["User"]).User
    owner = db.query(boss).filter(boss.company_id == shop["c"].id, boss.role == UserRole.admin).first()
    owner.tg_chat_id = "777"
    bot = CompanyBot(company_id=shop["c"].id, bot_token="t:1", bot_type="admin", is_active=True)
    db.add(bot)
    db.flush()
    start, end = _wide()
    monkeypatch.setattr(report_pdf, "period_bounds", lambda kind, day=None: (start, end, "Kunlik hisobot: test", "test"))
    monkeypatch.setattr(sched, "_daily_report_text", lambda db, company, **kw: ("matn", None))
    sent = []

    async def chunks(token, chat, text, **kw):
        sent.append(("text", chat))
        return True

    async def doc(token, chat, fname, data, caption="", **kw):
        sent.append(("pdf", chat, fname, data[:4]))
        return True
    monkeypatch.setattr(sched, "send_tg_chunks", chunks)
    monkeypatch.setattr(sched, "send_tg_document", doc)
    ok, detail = asyncio.run(sched._send_company_tg_report(db, shop["c"], bot))
    assert ok, detail
    assert ("text", "777") in sent and any(x[0] == "pdf" and x[1] == "777" and x[3] == b"%PDF" for x in sent)
    assert [x[0] for x in sent if x[1] == "777"] == ["text", "pdf"]
