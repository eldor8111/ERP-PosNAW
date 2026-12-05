"""Mijoz boti: "💰 Qarzlarim" tugmasi va qarzga sotuvdan keyin aniq qarz xabari.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_customer_bot_debt.py -q -p no:cacheprovider
"""
import asyncio
import itertools
from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi import BackgroundTasks

import app.routers.telegram as tg
from app.models.customer import Customer
from app.models.inventory import StockLevel
from app.models.product import Product
from app.models.sale import PaymentType, Sale, SaleItem, SaleStatus
from app.models.user import UserRole

D = Decimal
_seq = itertools.count(1)
TOKEN = "777001:debt-bot"


@pytest.fixture
def w(db, mk):
    ca, ba, wh, cashier = mk.tenant(UserRole.cashier)
    ca.tg_bot_token = TOKEN
    cust = Customer(name="Ali <Qarzdor>", company_id=ca.id, phone="998931112233", tg_chat_id="4242",
                    debt_balance=D("7000"), debt_balances={"UZS": 7000.0})
    db.add(cust)
    db.flush()
    return SimpleNamespace(ca=ca, wh=wh, cashier=cashier, cust=cust)


def _sale(db, w, total, paid, due=None, status=SaleStatus.completed):
    s = Sale(number=f"SQD{next(_seq):05d}", cashier_id=w.cashier.id, company_id=w.ca.id, warehouse_id=w.wh.id,
             customer_id=w.cust.id, total_amount=D(total), paid_amount=D(paid), paid_cash=D(paid),
             payment_type=PaymentType.debt if D(paid) < D(total) else PaymentType.cash, status=status,
             exchange_rate=D("1"), debt_due_date=due)
    db.add(s)
    db.flush()
    return s


def _run(handler, db, w, customer):
    bg = BackgroundTasks()
    asyncio.run(handler(db, TOKEN, "4242", w.ca, customer, bg))
    args = bg.tasks[0].args
    return args[2], args[3]


def _buttons(kb):
    return [b["text"] for row in kb["keyboard"] for b in row]


def test_main_keyboard_has_qarzlarim_button(w):
    kb = tg._build_main_keyboard(w.ca, "4242")
    assert "💰 Qarzlarim" in _buttons(kb)
    assert "web_app" in kb["keyboard"][0][0]                  # Do'kon (Mini App) birinchi qatorda qoladi


def test_qarzlarim_lists_only_unpaid_sales(db, w):
    s1 = _sale(db, w, 5000, 0, due=date.today() + timedelta(days=2))
    s2 = _sale(db, w, 3000, 1000)                              # qisman to'langan: 2 000 qoldi
    s3 = _sale(db, w, 4000, 4000)                              # to'liq to'langan — ro'yxatda yo'q
    s4 = _sale(db, w, 9000, 0, status=SaleStatus.cancelled)    # bekor qilingan — yo'q
    msg, kb = _run(tg._handle_qarzlarim, db, w, w.cust)
    assert "Umumiy qarz: <b>7 000 so'm</b>" in msg
    assert f"№{s1.number}: <b>5 000 so'm</b>" in msg and "2 kun qoldi" in msg
    assert f"№{s2.number}: <b>2 000 so'm</b>" in msg
    assert s3.number not in msg and s4.number not in msg
    assert "Ali &lt;Qarzdor&gt;" in msg                        # HTML xavfsiz
    assert "💰 Qarzlarim" in _buttons(kb)


def test_qarzlarim_without_debt(db, w):
    w.cust.debt_balance = D("0")
    w.cust.debt_balances = {}
    db.flush()
    msg, _ = _run(tg._handle_qarzlarim, db, w, w.cust)
    assert "Sizda qarz yo'q" in msg


def test_qarzlarim_button_text_routes_to_handler(client, db, w, monkeypatch):
    sent = []

    async def _capture(token, chat_id, text, reply_markup=None, protect_content=False):
        sent.append(text)

    monkeypatch.setattr(tg, "send_telegram_message", _capture)
    _sale(db, w, 5000, 0)
    r = client.post(f"/api/telegram/webhook/{TOKEN}", json={"message": {"chat": {"id": 4242}, "text": "💰 Qarzlarim"}})
    assert r.status_code == 200, r.text
    assert sent and "qarzlarim" in sent[0] and "To'lanmagan xaridlar" in sent[0]


def test_debt_sale_notice_text(db, w, monkeypatch):
    from app.services import sale_create
    sent = []
    monkeypatch.setattr(sale_create, "send_tg_sync",
                        lambda token, chat, text, **kw: sent.append((chat, text, kw)) or True)
    s = _sale(db, w, 10000, 4000, due=date.today() + timedelta(days=5))
    assert sale_create._send_sale_debt_notice(db, s, TOKEN, "4242", 13000) is True
    chat, text, kw = sent[0]
    assert chat == "4242" and "Qarzga yozildi" in text and "6 000 so'm" in text and "5 kun qoldi" in text
    assert "Umumiy qarzingiz: <b>13 000 so'm</b>" in text
    assert "💰 Qarzlarim" in _buttons(kw["reply_markup"])
    paid = _sale(db, w, 10000, 10000)
    assert sale_create._send_sale_debt_notice(db, paid, TOKEN, "4242", 0) is False and len(sent) == 1


def test_pos_debt_sale_sends_receipt_and_debt_notice(client, db, w, monkeypatch):
    from app.services import sale_create
    w.ca.receipt_format = "text"
    w.cust.debt_limit = D("1000000")
    n = next(_seq)
    p = Product(name=f"QD tovar {n}", sku=f"QD-{n}", barcode=f"QDB-{n}", company_id=w.ca.id,
                cost_price=D("500"), sale_price=D("1000"))
    db.add(p)
    db.flush()
    db.add(StockLevel(product_id=p.id, warehouse_id=w.wh.id, quantity=D("10")))
    db.flush()
    sent = []
    monkeypatch.setattr(sale_create, "send_tg_sync", lambda token, chat, text, *a, **k: sent.append(text) or True)
    body = {"items": [{"product_id": p.id, "quantity": 3, "unit_price": 1000}], "payment_type": "debt",
            "paid_amount": 0, "payments": [], "warehouse_id": w.wh.id, "customer_id": w.cust.id,
            "debt_due_date": (date.today() + timedelta(days=7)).isoformat()}
    r = client.login(w.cashier).post("/api/sales/", json=body, headers={"Idempotency-Key": "qd-1"})
    assert r.status_code == 200, r.text
    assert len(sent) == 2, sent
    assert "Sotuv cheki" in sent[0]
    assert "Qarzga yozildi" in sent[1] and "3 000 so'm" in sent[1] and "7 kun qoldi" in sent[1]


def test_qarzlarim_shows_opening_debt_not_linked_to_sales(db, w):
    """Mijoz qo'shilganda kiritilgan boshlang'ich qarz ham ko'rinadi: jami = sotuvlar qoldig'i + savdosiz qarz."""
    w.cust.debt_balance = D("12000")                           # 5 000 sotuvdan + 7 000 boshlang'ich
    w.cust.debt_balances = {"UZS": 12000.0}
    db.flush()
    s1 = _sale(db, w, 5000, 0)
    msg, _ = _run(tg._handle_qarzlarim, db, w, w.cust)
    assert "Umumiy qarz: <b>12 000 so'm</b>" in msg
    assert "Boshlang'ich / qo'lda kiritilgan qarz: <b>7 000 so'm</b>" in msg
    assert f"№{s1.number}: <b>5 000 so'm</b>" in msg


def test_qarzlarim_only_opening_debt(db, w):
    msg, _ = _run(tg._handle_qarzlarim, db, w, w.cust)        # sotuv yo'q, 7 000 faqat boshlang'ich qarz
    assert "Boshlang'ich / qo'lda kiritilgan qarz: <b>7 000 so'm</b>" in msg
    assert "To'lanmagan" not in msg


def test_qarzlarim_no_opening_line_when_sales_cover_debt(db, w):
    _sale(db, w, 7000, 0)
    msg, _ = _run(tg._handle_qarzlarim, db, w, w.cust)
    assert "Boshlang'ich" not in msg


def test_mini_app_debts_endpoint(client, db, w):
    """Mini App "Qarzlarim": bot bilan bir xil ma'lumot (/api/shop/{id}/debts)."""
    w.cust.debt_balance = D("12000")
    w.cust.debt_balances = {"UZS": 12000.0}
    db.flush()
    s1 = _sale(db, w, 5000, 0, due=date.today() + timedelta(days=3))
    _sale(db, w, 4000, 4000)
    params = {"u": "4242", "t": tg._generate_shop_token("4242", TOKEN)}
    r = client.get(f"/api/shop/{w.ca.id}/debts", params=params)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["has_debt"] is True and d["total"] == 12000 and d["unlinked"] == 7000
    assert [x["number"] for x in d["sales"]] == [s1.number]
    assert d["sales"][0]["amount"] == 5000 and d["sales"][0]["currency"] == "UZS"
    assert d["sales"][0]["days_left"] in (2, 3)          # UTC/mahalliy sana farqi
    assert client.get(f"/api/shop/{w.ca.id}/debts", params={"u": "4242", "t": "bad"}).status_code in (401, 403)
