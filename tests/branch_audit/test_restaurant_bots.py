"""Restoran korxonasida Telegram botlari: mijoz boti (Menyu tugmasi, restoran matnlari, matnli chek),
admin boti (to'langan chek va onlayn buyurtma xabari). Do'kon korxonasida avvalgidek.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_restaurant_bots.py -q -p no:cacheprovider -p no:xdist
"""
import asyncio

import pytest

import app.database as app_database
from app.admin_tg_bot import notifications
from app.models.customer import Customer
from app.models.restaurant_order import RestaurantOrder
from app.routers import telegram as tg
from app.services import sale_create
from tests.branch_audit.test_R5 import RP, _pay, O


@pytest.fixture
def rp(db, mk):
    return RP(db, mk)


@pytest.fixture
def same_session(monkeypatch):
    monkeypatch.setattr(notifications, "SessionLocal", app_database.SessionLocal)


def test_customer_bot_keyboard_restaurant_vs_shop(rp, mk):
    rp.c.tg_bot_token = "123:abc"
    kb = tg._build_main_keyboard(rp.c, "555")
    labels = [b["text"] for row in kb["keyboard"] for b in row]
    assert labels == ["🍽 Menyu", "🎫 Mening kartam", "💰 Qarzlarim"]
    assert kb["keyboard"][0][0]["web_app"]["url"].endswith(tg._generate_shop_token("555", "123:abc"))
    assert tg.COMMAND_MAP["🍽 menyu"] is tg._handle_dokon
    # do'kon: qarzlarim + karta, sozlamalar alohida qatorda
    shop = mk.company()
    shop.tg_bot_token = "456:def"
    labels = [b["text"] for row in tg._build_main_keyboard(shop, "555")["keyboard"] for b in row]
    assert labels == ["🏪 Dokon", "💰 Qarzlarim", "🎫 Mening kartam", "⚙️ Sozlamalar"]


def test_customer_bot_texts_restaurant(rp, db, monkeypatch):
    sent = []

    class BG:
        def add_task(self, fn, *args, **kw):
            sent.append(args)

    asyncio.run(tg._handle_settings(db, "t", "1", rp.c, None, BG()))
    asyncio.run(tg._handle_yordam(db, "t", "1", rp.c, None, BG()))
    texts = [a[2] for a in sent]
    assert "matn ko'rinishida" in texts[0] and "Rasm" not in texts[0]
    assert "Menyu" in texts[1] and "Dokon" not in texts[1]


def test_paid_check_notifies_admin_bot_with_table_and_waiter(rp, client, db, same_session, monkeypatch):
    called = []

    async def rec(sale_id):
        called.append(sale_id)
    monkeypatch.setattr(notifications, "notify_new_sale", rec)
    cl = client.login(rp.cashier)
    oid = rp.ready_check(cl, {"product_id": rp.osh.id, "quantity": 2})
    res = _pay(cl, oid, [{"type": "cash", "amount": 110000}], tips=5000)
    assert res.status_code == 200, res.text
    sale_id = res.json()["sale"]["id"]
    assert called == [sale_id]                                   # to'lovdan keyin admin bot xabari navbatga qo'yildi
    company_id, _, text = notifications._build_sale_notification(sale_id)
    assert company_id == rp.c.id
    assert "Chek to'landi" in text and "Zalda" in text and f"Stol: {rp.tables[0].name}, mehmonlar: 2" in text
    assert "Xizmat haqi: 10 000 UZS" in text and "Choy puli: 5 000 UZS" in text and "Summa: 110 000 UZS" in text
    assert "Yangi Sotuv" not in text


def test_online_order_notification(rp, client, db, same_session):
    cl = client.login(rp.cashier)
    oid = rp.open(cl)["id"]
    rp.add(cl, oid, {"product_id": rp.osh.id, "quantity": 1}, {"product_id": rp.cola.id, "quantity": 2})
    o = db.get(RestaurantOrder, oid)
    o.order_type, o.table_id, o.source, o.delivery_status = "delivery", None, "telegram", "new"
    o.contact_phone, o.delivery_address = "+998901112233", "Chilonzor 5"
    db.flush()
    company_id, _, text = notifications._build_online_order_notification(oid)
    assert company_id == rp.c.id
    assert "Yangi onlayn buyurtma" in text and "Yetkazish" in text and "+998901112233" in text
    assert "Chilonzor 5" in text and "Osh x 1" in text and "Cola x 2" in text and "Qabul qilish kerak" in text


def test_customer_gets_text_receipt_in_restaurant(rp, client, db, monkeypatch):
    sent = []

    class SyncThread:
        def __init__(self, target, args=(), daemon=None):
            self.target, self.args = target, args

        def start(self):
            self.target(*self.args)
    monkeypatch.setattr(sale_create.threading, "Thread", SyncThread)
    monkeypatch.setattr(sale_create, "send_tg_sync", lambda token, chat, text, **kw: sent.append((chat, text, kw)) or True)
    rp.c.tg_bot_token = "123:abc"
    rp.c.receipt_format = "image"                                 # restoranda baribir matn
    cust = Customer(name="Mehmon", company_id=rp.c.id, tg_chat_id="777")
    db.add(cust)
    db.flush()
    cl = client.login(rp.cashier)
    oid = rp.ready_check(cl, {"product_id": rp.osh.id, "quantity": 2})
    db.get(RestaurantOrder, oid).customer_id = cust.id
    db.flush()
    res = _pay(cl, oid, [{"type": "cash", "amount": 110000}])
    assert res.status_code == 200, res.text
    assert len(sent) == 1
    chat, text, kw = sent[0]
    assert chat == "777" and "reply_markup" not in kw
    assert "Osh\n2 x som 50 000" in text and "Kassir:" in text and "Yoqimli ishtaha" in text
    assert "dona" not in text and "Sotuvchi" not in text and "balans" not in text
