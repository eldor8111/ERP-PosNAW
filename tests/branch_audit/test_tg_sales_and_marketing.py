"""Telegram AI savdo agenti, 2 xil reklama kampaniyasi (Telegram + SMS) va ulgurji rejim testlari.

Ishga tushirish:
    python -m pytest tests/branch_audit/test_tg_sales_and_marketing.py -q -p no:cacheprovider
"""
import asyncio
from decimal import Decimal
from unittest.mock import AsyncMock

import pytest

from app.models.customer import Customer
from app.models.inventory import StockLevel
from app.models.order import Order, OrderStatus
from app.models.product import Product, ProductStatus
from app.models.tg_marketing import TgCampaign, TgCampaignDelivery, TgOrderDraft
from app.models.user import UserRole
from app.models.warehouse import WarehouseType
from app.services import tg_campaign_service as camp_svc
from app.services import tg_sales_agent as sales_svc

D = Decimal


def _setup_tenant(db, mk, monkeypatch):
    ca, ba, wh, admin = mk.tenant(UserRole.admin)
    wh.type = WarehouseType.shop
    ca.tg_bot_token = "999111:test-token"
    ca.tg_bot_username = "test_savdo_bot"
    ca.tg_sales_bot_enabled = True
    ca.wholesale_mode_enabled = True
    ca.shop_allow_out_of_stock_orders = False

    cb, _, _, _ = mk.tenant(UserRole.admin)

    p1 = Product(
        name="Coca-Cola 1.5L",
        sku="SKU-COLA-15",
        barcode="460000100001",
        company_id=ca.id,
        cost_price=D("8000"),
        sale_price=D("12000"),
        wholesale_price=D("10000"),
        unit="dona",
        status=ProductStatus.active,
    )
    p2 = Product(
        name="Fanta 1L",
        sku="SKU-FANTA-1",
        barcode="460000100002",
        company_id=ca.id,
        cost_price=D("7000"),
        sale_price=D("11000"),
        wholesale_price=D("9000"),
        unit="dona",
        status=ProductStatus.active,
    )
    p_other = Product(
        name="Maxfiy Tovar",
        sku="SKU-SECRET-1",
        barcode="460000100003",
        company_id=cb.id,
        cost_price=D("5000"),
        sale_price=D("9000"),
        wholesale_price=D("8000"),
        unit="dona",
        status=ProductStatus.active,
    )
    db.add_all([p1, p2, p_other])
    db.flush()

    db.add_all([
        StockLevel(warehouse_id=wh.id, product_id=p1.id, quantity=D("50")),
        StockLevel(warehouse_id=wh.id, product_id=p2.id, quantity=D("20")),
    ])

    c_linked = Customer(
        name="Anvar Do'koni",
        phone="998901112233",
        company_id=ca.id,
        branch_id=ba.id,
        tg_chat_id="10001",
        price_type="wholesale",
    )
    c_optout = Customer(
        name="Bekzod Do'koni",
        phone="998902223344",
        company_id=ca.id,
        branch_id=ba.id,
        tg_chat_id="10002",
        tg_promo_opt_out=True,
    )
    c_unlinked = Customer(
        name="Dilshod Market",
        phone="998903334455",
        company_id=ca.id,
        branch_id=ba.id,
        tg_chat_id=None,
    )
    db.add_all([c_linked, c_optout, c_unlinked])
    db.flush()

    # LLM ni testda deterministik fallback ga yo'naltiramiz
    monkeypatch.setattr(sales_svc, "_parse_intent", lambda _db, _cid, txt: sales_svc._parse_local_intent(txt))
    return ca, ba, wh, admin, p1, p2, p_other, c_linked, c_optout, c_unlinked


def test_sales_agent_draft_and_confirm_creates_order(db, mk, monkeypatch):
    ca, ba, wh, _admin, p1, p2, p_other, c_linked, _, _ = _setup_tenant(db, mk, monkeypatch)

    reply, kb = sales_svc.handle_customer_message(
        db, ca, c_linked, "10001", "10 ta Coca-Cola, 5 ta Fanta"
    )
    assert "Coca-Cola 1.5L" in reply
    assert "Fanta 1L" in reply
    # Ulgurji narx: 10*10000 + 5*9000 = 145 000 so'm
    assert "145 000 so'm" in reply
    assert kb and "tg_order:confirm:" in kb["inline_keyboard"][0][0]["callback_data"]

    draft = db.query(TgOrderDraft).filter(TgOrderDraft.company_id == ca.id).first()
    assert draft is not None and draft.status == "draft"

    confirm_reply, created, _ = sales_svc.confirm_draft(db, ca, c_linked, draft.id)
    assert "qabul qilindi" in confirm_reply
    assert len(created) == 2
    assert all(o.status == OrderStatus.pending and o.company_id == ca.id for o in created)
    assert created[0].order_group_id == created[1].order_group_id

    # Ikkinchi marta tasdiqlash dublikat buyurtma yaratmasligi shart
    again_reply, created_again, _ = sales_svc.confirm_draft(db, ca, c_linked, draft.id)
    assert created_again == []
    assert "allaqachon" in again_reply


def test_sales_agent_respects_stock_and_tenant_isolation(db, mk, monkeypatch):
    ca, _, _, _admin, p1, _, p_other, c_linked, _, _ = _setup_tenant(db, mk, monkeypatch)

    # Begona kompaniya mahsuloti topilmasligi va qoralama yaratilmasligi kerak
    reply_other, kb_other = sales_svc.handle_customer_message(db, ca, c_linked, "10001", "5 ta Maxfiy Tovar")
    assert "Topilmadi" in reply_other
    assert kb_other is None
    assert db.query(TgOrderDraft).filter(TgOrderDraft.company_id == ca.id).count() == 0

    # Omborda 50 ta bor, 999 ta so'ralsa rad etilishi kerak (shop_allow_out_of_stock_orders=False)
    reply_oos, kb_oos = sales_svc.handle_customer_message(db, ca, c_linked, "10001", "999 ta Coca-Cola")
    assert "faqat 50 ta bor" in reply_oos
    assert kb_oos is None


def _fake_tg_client_cls(sent_calls):
    class FakeResp:
        is_success = True
        status_code = 200
        content = b'{"ok":true}'

        def json(self):
            return {"ok": True}

    class FakeClient:
        def __init__(self, *a, **kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, json=None, data=None, files=None):
            sent_calls.append((url, json, data, files))
            return FakeResp()

    return FakeClient


def test_campaign_audience_two_copy_modes_and_send(db, mk, monkeypatch):
    ca, _, _, _admin, p1, p2, _, c_linked, c_optout, c_unlinked = _setup_tenant(db, mk, monkeypatch)

    stats = camp_svc.get_audience_stats(db, ca.id)
    assert stats["tg_linked_count"] == 1
    assert stats["tg_opted_out_count"] == 1
    assert stats["sms_unlinked_count"] == 1

    t1, m1, sms1 = camp_svc.generate_campaign_copy(db, ca, "new_product", [p1])
    t2, m2, sms2 = camp_svc.generate_campaign_copy(db, ca, "high_demand", [p2])
    assert "rastalarida" in m1
    assert "talab yuqori" in m2.lower()
    assert "t.me/test_savdo_bot" in sms1 and "t.me/test_savdo_bot" in sms2

    sent_tg = []
    sent_sms = []

    async def fake_send_sms(phone, message):
        sent_sms.append((phone, message))
        return {"success": True}

    monkeypatch.setattr(camp_svc.httpx, "AsyncClient", _fake_tg_client_cls(sent_tg))
    monkeypatch.setattr(camp_svc.eskiz_service, "send_sms", fake_send_sms)

    camp = TgCampaign(
        company_id=ca.id,
        campaign_type="new_product",
        title=t1,
        message_text=m1,
        product_ids=[p1.id],
        send_sms_unlinked=True,
        sms_text=sms1,
        status="draft",
    )
    db.add(camp)
    db.flush()

    asyncio.run(camp_svc.execute_campaign_send(db, ca, camp))

    assert camp.status == "sent"
    assert camp.total_tg_targets == 1
    assert camp.sent_tg_count == 1
    assert camp.total_sms_targets == 1
    assert camp.sent_sms_count == 1
    # Opt-out qilgan c_optout ga Telegram xabar ketmagan bo'lishi kerak
    assert len(sent_tg) == 1
    assert sent_tg[0][1]["chat_id"] == c_linked.tg_chat_id
    # Faqat ulanmagan c_unlinked ga SMS taklifi ketgan bo'lishi kerak
    assert len(sent_sms) == 1
    assert sent_sms[0][0] == c_unlinked.phone
    assert f"start=c_{camp.id}" in sent_sms[0][1]

    deliveries = db.query(TgCampaignDelivery).filter(TgCampaignDelivery.campaign_id == camp.id).all()
    assert len(deliveries) == 2


def test_tg_marketing_api_and_company_features(db, mk, client, monkeypatch):
    ca, _, _, admin, p1, p2, _, _, _, _ = _setup_tenant(db, mk, monkeypatch)
    c = client.login(admin)

    feat = c.get("/api/companies/me/features")
    assert feat.status_code == 200
    assert feat.json()["tg_sales_bot"] is True
    assert feat.json()["wholesale_mode"] is True

    aud = c.get("/api/tg-marketing/audience")
    assert aud.status_code == 200
    assert aud.json()["tg_linked_count"] == 1
    assert aud.json()["sms_unlinked_count"] == 1

    gen = c.post("/api/tg-marketing/generate-copy", json={
        "campaign_type": "high_demand",
        "product_ids": [p1.id, p2.id],
    })
    assert gen.status_code == 200
    assert "talab yuqori" in gen.json()["message_text"].lower()


def _shop_token(bot_token: str, chat_id: str) -> str:
    import hashlib
    import hmac
    return hmac.new(bot_token.encode(), chat_id.encode(), hashlib.sha256).hexdigest()[:24]


def test_tg_orders_toggle_blocks_shop_checkout_and_omits_campaign_buy_btn(db, mk, client, monkeypatch):
    ca, _, _, _admin, p1, _p2, _, c_linked, _, _ = _setup_tenant(db, mk, monkeypatch)
    ca.tg_orders_enabled = False
    db.commit()

    info = client.get(f"/api/shop/{ca.id}/info")
    assert info.status_code == 200
    assert info.json()["orders_enabled"] is False

    tok = _shop_token(ca.tg_bot_token, c_linked.tg_chat_id)
    order_res = client.post(
        f"/api/shop/{ca.id}/order?u={c_linked.tg_chat_id}&t={tok}",
        json={"items": [{"product_id": p1.id, "quantity": 2}], "delivery_type": "pickup"},
    )
    assert order_res.status_code == 403

    sent_tg = []
    monkeypatch.setattr(camp_svc.httpx, "AsyncClient", _fake_tg_client_cls(sent_tg))

    camp = TgCampaign(
        company_id=ca.id,
        campaign_type="new_product",
        title="Yangi kola",
        message_text="<b>Coca-Cola</b> yangi keldi",
        product_ids=[p1.id],
        send_sms_unlinked=False,
        status="draft",
    )
    db.add(camp)
    db.flush()

    asyncio.run(camp_svc.execute_campaign_send(db, ca, camp))
    assert len(sent_tg) == 1
    kb = sent_tg[0][1]["reply_markup"]["inline_keyboard"]
    flat_cb = [btn["callback_data"] for row in kb for btn in row if btn.get("callback_data")]
    assert not any(cb.startswith("tg_order:") for cb in flat_cb)
    assert "tg_promo:opt_out" in flat_cb


def test_campaign_send_photo_local_static_file(db, mk, monkeypatch, tmp_path):
    ca, _, _, _admin, p1, _p2, _, _c_linked, _, _ = _setup_tenant(db, mk, monkeypatch)

    # static/uploads/products ichida haqiqiy rasm yo'lini simulyatsiya qilamiz
    img_name = "test_promo_999.jpg"
    static_dir = tmp_path / "static" / "uploads" / "products"
    static_dir.mkdir(parents=True)
    img_file = static_dir / img_name
    img_file.write_bytes(b"\xff\xd8\xff\xe0TESTJPG")
    monkeypatch.chdir(tmp_path)

    sent_calls = []
    monkeypatch.setattr(camp_svc.httpx, "AsyncClient", _fake_tg_client_cls(sent_calls))

    camp = TgCampaign(
        company_id=ca.id,
        campaign_type="new_product",
        title="Foto reklama",
        message_text="<b>Coca-Cola</b> aksiya narxda",
        image_url=f"/static/uploads/products/{img_name}",
        product_ids=[p1.id],
        send_sms_unlinked=False,
        status="draft",
    )
    db.add(camp)
    db.flush()

    asyncio.run(camp_svc.execute_campaign_send(db, ca, camp))
    assert len(sent_calls) == 1
    url, json_body, form_data, files = sent_calls[0]
    assert url.endswith("/sendPhoto")
    assert json_body is None
    assert form_data["caption"] == "<b>Coca-Cola</b> aksiya narxda"
    assert "photo" in files and files["photo"][1] == b"\xff\xd8\xff\xe0TESTJPG"


def test_auto_ads_tick_respects_schedule_and_daily_cap(db, mk, monkeypatch):
    from datetime import datetime, timezone
    ca, ba, wh, admin, p1, _p2, _, _c_linked, _, _ = _setup_tenant(db, mk, monkeypatch)
    ca.tg_auto_ads_settings = {
        "new_product_enabled": True,
        "new_product_hour": 10,
        "high_demand_enabled": True,
        "high_demand_days": [0, 1, 2, 3, 4, 5, 6],
        "high_demand_hour": 10,
        "high_demand_min_stock": 5,
        "inactive_enabled": False,
        "daily_cap": 1,
    }
    db.commit()

    # p1 uchun SaleItem yaratamiz — high_demand tanlashi uchun
    from app.models.sale import PaymentType, Sale, SaleItem
    s = Sale(
        company_id=ca.id,
        branch_id=ba.id,
        cashier_id=admin.id,
        number="AUTO-S-1",
        payment_type=PaymentType.cash,
        total_amount=D("150000"),
        paid_amount=D("150000"),
        status="completed",
    )
    db.add(s)
    db.flush()
    db.add(SaleItem(
        sale_id=s.id,
        product_id=p1.id,
        warehouse_id=wh.id,
        quantity=D("15"),
        unit_price=D("10000"),
        cost_price=D("8000"),
        subtotal=D("150000"),
    ))
    db.commit()

    sent_calls = []
    monkeypatch.setattr(camp_svc.httpx, "AsyncClient", _fake_tg_client_cls(sent_calls))

    # Aniq daqiqa (10:00) dan oldin yuborilmasligi kerak
    now_early = datetime(2026, 12, 15, 9, 59, tzinfo=timezone.utc)
    assert asyncio.run(camp_svc.run_auto_ads_tick(db, now_early)) == 0

    # Belgilangan daqiqa (10:00 -> 10:05) ichida yuboriladi
    now_uz = datetime(2026, 12, 15, 10, 5, tzinfo=timezone.utc)
    count = asyncio.run(camp_svc.run_auto_ads_tick(db, now_uz))
    assert count >= 1
    assert len(sent_calls) == 1  # daily_cap=1 bo'lsa bitta mijozga faqat 1 marta boradi

    # Shu kun ichida qayta ishga tushganda dublikat ketmasligi kerak
    count_again = asyncio.run(camp_svc.run_auto_ads_tick(db, now_uz))
    assert count_again == 0


def test_shop_catalog_showcase_signals_hit_new_and_promo(db, mk, client, monkeypatch):
    from datetime import datetime, timedelta, timezone
    from app.models.promotion import Promotion
    from app.models.sale import PaymentType, Sale, SaleItem

    ca, ba, wh, admin, p1, p2, _, c_linked, _, _ = _setup_tenant(db, mk, monkeypatch)

    # p1 ga 30 kun ichida sotuv -> is_hit=True
    s = Sale(
        company_id=ca.id,
        branch_id=ba.id,
        cashier_id=admin.id,
        number="SHOW-S-1",
        payment_type=PaymentType.cash,
        total_amount=D("120000"),
        paid_amount=D("120000"),
        status="completed",
    )
    db.add(s)
    db.flush()
    db.add(SaleItem(
        sale_id=s.id,
        product_id=p1.id,
        warehouse_id=wh.id,
        quantity=D("12"),
        unit_price=D("10000"),
        cost_price=D("8000"),
        subtotal=D("120000"),
    ))

    # Global 10% aksiya
    now = datetime.now(timezone.utc)
    promo = Promotion(
        company_id=ca.id,
        name="Dekabr chegirmasi",
        discount_type="percent",
        discount_value=D("10"),
        start_date=now - timedelta(days=1),
        end_date=now + timedelta(days=5),
        is_active=True,
        applies_to="all",
    )
    db.add(promo)
    db.commit()

    tok = _shop_token(ca.tg_bot_token, c_linked.tg_chat_id)
    res = client.get(f"/api/shop/{ca.id}/products?u={c_linked.tg_chat_id}&t={tok}")
    assert res.status_code == 200
    items = {row["id"]: row for row in res.json()}
    assert p1.id in items and p2.id in items

    row1 = items[p1.id]
    assert row1["is_hit"] is True
    assert row1["sold_qty_30d"] == 12.0
    assert row1["is_new"] is True
    assert row1["is_promo"] is True
    assert row1["promo_discount_label"] == "-10%"
    # p1 ulgurji narxi 10000 -> -10% = 9000
    assert row1["original_price"] == 10000.0
    assert row1["price"] == 9000.0


def test_browse_only_keyboard_keeps_catalog_btn_and_dynamic_url(db, mk, monkeypatch):
    from app.routers import telegram as tg_router
    ca, _, _, _admin, _p1, _p2, _, c_linked, _, _ = _setup_tenant(db, mk, monkeypatch)
    ca.tg_orders_enabled = False
    db.commit()

    monkeypatch.setattr(tg_router, "_shop_base_url", lambda: "https://demo.example.uz/shop")
    kb = tg_router._build_main_keyboard(ca, c_linked.tg_chat_id)
    first_btn = kb["keyboard"][0][0]
    assert first_btn["text"] == "📖 Katalog"
    assert first_btn["web_app"]["url"].startswith(f"https://demo.example.uz/shop?c={ca.id}&u={c_linked.tg_chat_id}&t=")


def test_campaign_roi_orders_and_admin_bot_qa(db, mk, client, monkeypatch):
    from app.admin_tg_bot.ai_qa import answer_owner_question
    from app.admin_tg_bot.models import CompanyBot
    from app.admin_tg_bot.notifications import prepare_send_with_db

    ca, ba, wh, admin, p1, _p2, _, c_linked, _, _ = _setup_tenant(db, mk, monkeypatch)
    admin.tg_chat_id = "777001"
    c_linked.debt_balance = D("250000")
    db.add(CompanyBot(company_id=ca.id, bot_type="admin", bot_token="admin:tok", bot_username="admin_test_bot", is_active=True))

    camp = TgCampaign(
        company_id=ca.id,
        campaign_type="new_product",
        title="ROI Tekshiruv",
        message_text="<b>Coca-Cola</b> yangi keldi",
        product_ids=[p1.id],
        clicks_count=3,
        sent_tg_count=1,
        total_tg_targets=1,
        status="sent",
    )
    db.add(camp)
    db.flush()

    # Reklama tugmasidan 10 ta Coca-Cola buyurtmasi -> draft -> Order (campaign_id=camp.id)
    txt, kb = sales_svc.add_product_to_draft_by_id(db, ca, c_linked, c_linked.tg_chat_id, p1.id, 10, campaign_id=camp.id)
    assert "Coca-Cola 1.5L" in txt
    assert kb is not None
    draft = db.query(TgOrderDraft).filter(TgOrderDraft.company_id == ca.id).first()
    assert draft.campaign_id == camp.id

    _msg, created, admin_notify = sales_svc.confirm_draft(db, ca, c_linked, draft.id)
    assert len(created) == 1
    assert created[0].campaign_id == camp.id
    assert admin_notify is not None and admin_notify[1] == ["777001"]
    assert prepare_send_with_db(db, ca.id, "order", ba.id) == ("admin:tok", ["777001"])

    c = client.login(admin)
    camps_res = c.get("/api/tg-marketing/campaigns")
    assert camps_res.status_code == 200
    row = next(r for r in camps_res.json() if r["id"] == camp.id)
    assert row["clicks_count"] == 3
    assert row["orders_count"] == 1
    assert row["orders_revenue"] == 100000.0

    # Admin Bot AI Yordamchi savol-javob (real DB ma'lumotlari bilan)
    debt_ans = answer_owner_question(db, ca.id, "Kimning qarzi ko'p?")
    assert "250 000" in debt_ans
    assert "Anvar Do'koni" in debt_ans

    camp_ans = answer_owner_question(db, ca.id, "Reklama natijalari qanday?")
    assert "100 000" in camp_ans
    assert "ROI Tekshiruv" not in camp_ans or "1 ta" in camp_ans


def test_price_list_pdf_pending_count_and_churn_alerts(db, mk, client, monkeypatch):
    from datetime import datetime, timedelta, timezone
    from app.admin_tg_bot.ai_qa import find_churning_regular_customers
    from app.models.product_units import ProductUnit
    from app.models.sale import PaymentType, Sale
    from app.services.shop_catalog import build_price_list_pdf

    ca, ba, _wh, admin, p1, _p2, _, c_linked, _, _ = _setup_tenant(db, mk, monkeypatch)
    db.add(ProductUnit(product_id=p1.id, company_id=ca.id, name="quti", ratio=D("24"), sort_order=1))
    db.commit()

    # 1. PDF prays-list + ProductUnit
    pdf_bytes = build_price_list_pdf(db, ca, c_linked)
    assert pdf_bytes.startswith(b"%PDF-") and len(pdf_bytes) > 500

    tok = _shop_token(ca.tg_bot_token, c_linked.tg_chat_id)
    prods = client.get(f"/api/shop/{ca.id}/products?u={c_linked.tg_chat_id}&t={tok}")
    assert prods.status_code == 200
    p1_row = next(r for r in prods.json() if r["id"] == p1.id)
    assert p1_row["units"][0]["name"] == "quti"
    assert p1_row["units"][0]["ratio"] == 24

    # 2. Kutilayotgan buyurtmalar soni (/api/orders/pending-count)
    db.add_all([
        Order(
            order_group_id="grp-1", company_id=ca.id, customer_id=c_linked.id,
            branch_id=ba.id, product_id=p1.id, quantity=2, unit_price=D("10000"), total_amount=D("20000"),
            status=OrderStatus.pending,
        ),
        Order(
            order_group_id="grp-1", company_id=ca.id, customer_id=c_linked.id,
            branch_id=ba.id, product_id=p1.id, quantity=1, unit_price=D("10000"), total_amount=D("10000"),
            status=OrderStatus.pending,
        ),
    ])
    db.commit()

    c = client.login(admin)
    cnt_res = c.get("/api/orders/pending-count")
    assert cnt_res.status_code == 200
    assert cnt_res.json()["count"] == 1

    # 3. 10+ kun zakaz bermagan doimiy mijoz aniqlanishi
    old_ts = datetime.now(timezone.utc) - timedelta(days=15)
    for i in range(2):
        db.add(Sale(
            company_id=ca.id, branch_id=ba.id, cashier_id=admin.id, customer_id=c_linked.id,
            number=f"CHURN-{i}", payment_type=PaymentType.cash, total_amount=D("50000"), paid_amount=D("50000"),
            status="completed", created_at=old_ts - timedelta(days=i),
        ))
    db.commit()
    churn = find_churning_regular_customers(db, ca.id, inactive_days=10)
    assert len(churn) == 1
    assert churn[0]["id"] == c_linked.id and churn[0]["orders_count"] == 2


def test_campaign_segments_personalization_schedule_and_test(db, mk, client, monkeypatch):
    import asyncio
    from datetime import datetime, timedelta, timezone
    from app.models.customer import Customer
    from app.models.sale import PaymentType, Sale
    from app.models.tg_marketing import TgCampaign
    from app.services import tg_campaign_service as svc

    ca, ba, _wh, admin, p1, _p2, _, c_linked, _, _ = _setup_tenant(db, mk, monkeypatch)
    c_vip = Customer(
        company_id=ca.id, branch_id=ba.id, name="Dilshod VIP",
        phone="998901239900", tg_chat_id="880011", debt_balance=D("0"), is_active=True,
    )
    c_debt = Customer(
        company_id=ca.id, branch_id=ba.id, name="Karim Qarzdor",
        phone="998901239901", tg_chat_id="880022", debt_balance=D("350000"), is_active=True,
    )
    db.add_all([c_vip, c_debt])
    db.flush()

    now = datetime.now(timezone.utc)
    for i in range(2):
        db.add(Sale(
            company_id=ca.id, branch_id=ba.id, cashier_id=admin.id, customer_id=c_vip.id,
            number=f"VIP-{i}", payment_type=PaymentType.cash, total_amount=D("40000"), paid_amount=D("40000"),
            status="completed", created_at=now - timedelta(days=i + 1),
        ))
    db.add(Sale(
        company_id=ca.id, branch_id=ba.id, cashier_id=admin.id, customer_id=c_linked.id,
        number="OLD-1", payment_type=PaymentType.cash, total_amount=D("20000"), paid_amount=D("20000"),
        status="completed", created_at=now - timedelta(days=20),
    ))
    db.commit()

    c = client.login(admin)
    # Segmentlar API tekshiruvi
    r_vip = c.get("/api/tg-marketing/audience-preview", params={"segment": "vip"})
    assert r_vip.status_code == 200
    assert r_vip.json()["customer_ids"] == [c_vip.id]

    r_churn = c.get("/api/tg-marketing/audience-preview", params={"segment": "churning"})
    assert r_churn.status_code == 200
    assert r_churn.json()["customer_ids"] == [c_linked.id]

    r_debt = c.get("/api/tg-marketing/audience-preview", params={"segment": "with_debt"})
    assert r_debt.status_code == 200
    assert c_debt.id in r_debt.json()["customer_ids"]
    assert c_vip.id not in r_debt.json()["customer_ids"]

    # Promo format + {ism} shaxsiylashtirish + Mini App tugmasi
    cp_res = c.post("/api/tg-marketing/generate-copy", json={"campaign_type": "promo", "product_ids": [p1.id]})
    assert cp_res.status_code == 200
    assert "{ism}" in cp_res.json()["message_text"]

    sent_payloads = []

    async def _fake_send(client_http, bot_token, chat_id, camp, reply_markup, photo_bytes=None, text_override=None):
        sent_payloads.append((chat_id, text_override, reply_markup))
        return True, None

    monkeypatch.setattr(svc, "_send_campaign_tg_message", _fake_send)

    # Test yuborish endpointi (mijozga)
    t_res = c.post("/api/tg-marketing/campaigns/test", json={
        "title": "Test Promo",
        "message_text": "Salom, {ism}!",
        "product_ids": [p1.id],
        "cta_mode": "order_and_shop",
        "target_customer_id": c_vip.id,
    })
    assert t_res.status_code == 200
    assert len(sent_payloads) == 1
    assert sent_payloads[0][0] == "880011"
    assert "Dilshod VIP" in sent_payloads[0][1]
    kb_texts = [btn["text"] for row in sent_payloads[0][2]["inline_keyboard"] for btn in row]
    assert "🛒 Buyurtma berish" in kb_texts
    assert "🛍 Katalogda ochish" in kb_texts

    # Rejalashtirilgan kampaniya va scheduler tick
    past_iso = (now - timedelta(minutes=2)).isoformat()
    sch_res = c.post("/api/tg-marketing/campaigns", json={
        "campaign_type": "promo",
        "title": "Rejali VIP Aksiya",
        "message_text": "Hurmatli {ism}, {kompaniya} aksiyasi!",
        "product_ids": [p1.id],
        "segment": "vip",
        "cta_mode": "shop_only",
        "scheduled_at": past_iso,
        "send_now": False,
    })
    assert sch_res.status_code == 200
    camp_id = sch_res.json()["id"]
    assert sch_res.json()["status"] == "scheduled"

    sent_payloads.clear()
    launched = asyncio.run(svc.run_scheduled_campaigns_tick(db, datetime.now(timezone.utc).replace(tzinfo=None)))
    assert launched == 1
    assert len(sent_payloads) == 1
    assert sent_payloads[0][0] == "880011"
    assert "Dilshod VIP" in sent_payloads[0][1]

    # Dublikat + Detail endpoint tekshiruvi
    det = c.get(f"/api/tg-marketing/campaigns/{camp_id}")
    assert det.status_code == 200
    assert det.json()["status"] == "sent"
    dup = c.post(f"/api/tg-marketing/campaigns/{camp_id}/duplicate")
    assert dup.status_code == 200
    assert dup.json()["status"] == "draft"
    can = c.post(f"/api/tg-marketing/campaigns/{dup.json()['id']}/cancel")
    assert can.status_code == 200
    assert can.json()["status"] == "cancelled"





