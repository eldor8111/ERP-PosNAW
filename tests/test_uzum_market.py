"""Uzum Market Seller OpenAPI integratsiyasi uchun unit testlar (1- va 2-faza).

Ishlatish:
    python -m pytest tests/test_uzum_market.py -v
"""
import json
from decimal import Decimal

import httpx
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models.batch import Batch
from app.models.company import Company
from app.models.inventory import StockLevel, StockMovement
from app.models.product import Product
from app.models.product_variant import ProductVariant
from app.models.user import User
from app.models.uzum_market import (
    UzumMarketConnection,
    UzumMarketExpense,
    UzumMarketFbsInvoice,
    UzumMarketFinanceOrder,
    UzumMarketOrder,
    UzumMarketReturn,
    UzumMarketSkuMap,
    UzumMarketSyncLog,
)
from app.models.warehouse import Warehouse
from app.services import uzum_market_service as svc
from app.services.uzum_market_client import SandboxUzumMarketClient, UzumApiError, UzumMarketClient


@pytest.fixture
def mem_db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(
        bind=engine,
        tables=[
            Company.__table__,
            User.__table__,
            Warehouse.__table__,
            Product.__table__,
            ProductVariant.__table__,
            StockLevel.__table__,
            StockMovement.__table__,
            Batch.__table__,
            UzumMarketConnection.__table__,
            UzumMarketSkuMap.__table__,
            UzumMarketOrder.__table__,
            UzumMarketFbsInvoice.__table__,
            UzumMarketReturn.__table__,
            UzumMarketFinanceOrder.__table__,
            UzumMarketExpense.__table__,
            UzumMarketSyncLog.__table__,
        ],
    )
    Session = sessionmaker(bind=engine)
    db = Session()
    try:
        yield db
    finally:
        db.close()


def _seed(db):
    comp = Company(name="Test Savdo MCHJ", org_code="112233")
    db.add(comp)
    db.flush()

    wh = Warehouse(name="Asosiy ombor", company_id=comp.id, is_active=True)
    db.add(wh)
    db.flush()

    user = User(
        name="Test Admin",
        phone="998901112233",
        hashed_password="x",
        company_id=comp.id,
    )
    db.add(user)
    db.flush()

    prod = Product(
        company_id=comp.id,
        sku="SKU-100",
        barcode="4780012345678",
        name="Test Choynak",
        cost_price=Decimal("50000"),
        sale_price=Decimal("85000"),
        wholesale_price=Decimal("75000"),
    )
    db.add(prod)
    db.flush()

    stock = StockLevel(product_id=prod.id, warehouse_id=wh.id, quantity=Decimal("12"))
    db.add(stock)

    conn = UzumMarketConnection(
        company_id=comp.id,
        name="Uzum Test",
        api_token_encrypted=svc.encrypt_token("secret-uzum-token"),
        token_hint=svc.make_token_hint("secret-uzum-token"),
        default_warehouse_id=wh.id,
        is_sandbox=False,
    )
    db.add(conn)
    db.commit()
    return comp, wh, user, prod, conn


def test_token_encrypt_decrypt_roundtrip():
    token = "uzum-live-token-xyz123"
    enc = svc.encrypt_token(token)
    assert enc != token
    assert svc.decrypt_token(enc) == token
    assert svc.make_token_hint(token) == "uzu...z123"


def test_client_sends_authorization_without_bearer():
    captured = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["auth"] = request.headers.get("Authorization")
        captured["req_id"] = request.headers.get("X-Request-Id")
        return httpx.Response(200, json=[{"id": 101, "name": "My Shop"}])

    cli = UzumMarketClient("raw-api-key", transport=httpx.MockTransport(handler))
    res = cli.get_shops()
    assert captured["auth"] == "raw-api-key"
    assert not captured["auth"].startswith("Bearer ")
    assert captured["req_id"]
    assert res["data"][0]["id"] == 101


def test_client_raises_on_401():
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, text="Unauthorized")

    cli = UzumMarketClient("bad-key", transport=httpx.MockTransport(handler))
    with pytest.raises(UzumApiError) as exc:
        cli.get_shops()
    assert exc.value.status_code == 401


def test_catalog_automap_stock_reserve_and_price_push(mem_db):
    comp, wh, user, prod, conn = _seed(mem_db)
    pushed_payloads = {}

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/v1/shops"):
            return httpx.Response(200, json=[{"id": 777, "name": "Ecode Shop"}])
        if path.endswith("/v3/fbs/sku/stocks"):
            return httpx.Response(
                200,
                json={
                    "payload": {
                        "skuAmountList": [
                            {
                                "skuId": 9901,
                                "skuTitle": "Choynak",
                                "productTitle": "Test Choynak",
                                "barcode": "4780012345678",
                                "amount": 5,
                                "fbsLinked": True,
                                "dbsLinked": False,
                            }
                        ]
                    }
                },
            )
        if path.endswith("/v1/product/shop/777"):
            return httpx.Response(
                200,
                json={
                    "totalProductsAmount": 1,
                    "productList": [
                        {
                            "productId": 5501,
                            "title": "Test Choynak",
                            "skuList": [
                                {
                                    "skuId": 9901,
                                    "skuTitle": "Choynak",
                                    "barcode": 4780012345678,
                                    "article": "SKU-100",
                                    "price": 80000,
                                    "quantityFbs": 5,
                                }
                            ],
                        }
                    ],
                },
            )
        if path.endswith("/v2/fbs/orders"):
            return httpx.Response(
                200,
                json={
                    "payload": {
                        "totalAmount": 1,
                        "orders": [
                            {
                                "id": 30001,
                                "shopId": 777,
                                "status": "CREATED",
                                "scheme": "FBS",
                                "price": 170000,
                                "orderItems": [{"skuId": 9901, "amount": 2}],
                            }
                        ],
                    }
                },
            )
        if path.endswith("/v2/fbs/sku/stocks") and request.method == "POST":
            pushed_payloads["stocks"] = json.loads(request.content.decode("utf-8"))
            return httpx.Response(200, json={"payload": None, "errors": []})
        if path.endswith("/v1/product/777/sendPriceData"):
            pushed_payloads["prices"] = json.loads(request.content.decode("utf-8"))
            return httpx.Response(200, json={"status": "OK"})
        return httpx.Response(404)

    cli = UzumMarketClient("raw-api-key", transport=httpx.MockTransport(handler))

    sync_res = svc.sync_catalog_and_automap(mem_db, conn, client=cli)
    assert sync_res == {"fetched": 1, "auto_mapped": 1}

    sku_map = mem_db.query(UzumMarketSkuMap).first()
    assert sku_map is not None
    assert sku_map.product_id == prod.id

    ord_res = svc.pull_orders(mem_db, conn, client=cli)
    assert ord_res == {"fetched": 1, "created": 1, "updated": 0}

    # Ombor 12 - rezerv 2 = 10
    st_res = svc.push_stocks(mem_db, conn, client=cli)
    assert st_res["pushed"] == 1
    assert pushed_payloads["stocks"]["skuAmountList"][0]["amount"] == 10

    pr_res = svc.push_prices(mem_db, conn, client=cli)
    assert pr_res["pushed"] == 1
    assert pushed_payloads["prices"]["productId"] == 5501
    assert pushed_payloads["prices"]["skuList"][0]["sellPrice"] == 85000


def test_phase2_packaging_returns_and_pnl(mem_db):
    comp, wh, user, prod, conn = _seed(mem_db)
    conn.is_sandbox = True
    mem_db.commit()

    cli = svc.build_client(conn, mem_db)
    assert isinstance(cli, SandboxUzumMarketClient)

    # 1. Katalog + buyurtma
    svc.sync_catalog_and_automap(mem_db, conn, client=cli)
    svc.pull_orders(mem_db, conn, client=cli)
    ord_row = mem_db.query(UzumMarketOrder).first()
    assert ord_row is not None

    # 2. Stiker PDF va FBS nakladnoy PDF
    label_pdf = svc.get_order_label_pdf(mem_db, conn, ord_row, size="LARGE", client=cli)
    assert label_pdf.startswith(b"%PDF")

    inv = svc.create_fbs_invoice(
        mem_db,
        conn,
        [ord_row.uzum_order_id],
        drop_off_uuid="dop-tashkent-chilonzor-01",
        drop_off_address="Chilonzor DOP",
        client=cli,
    )
    assert inv.orders_count == 1
    inv_pdf = svc.print_fbs_invoice_pdf(mem_db, conn, inv, client=cli)
    assert inv_pdf.startswith(b"%PDF")

    # 3. Vozvrat tortish va omborga qayta kirim (12 -> 13, ikkinchi marta bloklanadi)
    ret_res = svc.sync_returns(mem_db, conn, client=cli)
    assert ret_res["fetched"] == 1
    ret_row = mem_db.query(UzumMarketReturn).first()
    assert ret_row is not None

    restock_res = svc.restock_return_to_warehouse(mem_db, conn, ret_row, user_id=user.id)
    assert restock_res["restocked_items"] == 1
    stock = mem_db.query(StockLevel).filter(StockLevel.product_id == prod.id).first()
    assert stock.quantity == Decimal("13")

    with pytest.raises(ValueError):
        svc.restock_return_to_warehouse(mem_db, conn, ret_row, user_id=user.id)

    # 4. Moliya va Sof Foyda (P&L)
    fin_res = svc.sync_finance(mem_db, conn, days_back=30, client=cli)
    assert fin_res["finance_orders"] >= 1
    assert fin_res["expenses"] == 2

    pnl = svc.compute_analytics_summary(mem_db, conn, days_back=30)
    # 5 dona * 85,000 = 425,000 tushum; 15% komissiya (63,750); logistika (40,000); xarajat (85,000); tannarx (250,000)
    assert pnl["gross_revenue"] > 0
    assert pnl["total_cogs"] > 0
    assert pnl["other_expenses"] == 85000.0
    assert len(pnl["top_skus"]) >= 1


def test_phase4_barcodes_discrepancy_dbs_and_identifiers(mem_db):
    comp, wh, user, prod, conn = _seed(mem_db)
    conn.is_sandbox = True
    mem_db.commit()

    cli = svc.build_client(conn, mem_db)
    assert isinstance(cli, SandboxUzumMarketClient)

    # 1. Katalog sinxronlash (1-tovarda defected=1, photostudio=1, paidStorageAmount=18500 bo'ladi)
    svc.sync_catalog_and_automap(mem_db, conn, client=cli)
    sku_map = mem_db.query(UzumMarketSkuMap).first()
    assert sku_map is not None
    assert sku_map.uzum_qty_defected == 1
    assert sku_map.uzum_qty_photostudio == 1
    assert float(sku_map.uzum_paid_storage_amount) == 18500.0

    # 2. SKU QR/Shtrixkod turlari va PDF stiker chop etish
    btypes = svc.get_barcode_types(mem_db, conn, client=cli)
    assert len(btypes) >= 1
    barcodes_pdf = svc.print_sku_barcodes_pdf(
        mem_db,
        conn,
        sku_map.shop_id,
        [{"sku_id": sku_map.uzum_sku_id, "amount": 3, "barcode_type_id": btypes[0]["id"]}],
        client=cli,
    )
    assert barcodes_pdf.startswith(b"%PDF")

    # 3. Vozvrat tortish (restock qilmasdan) -> Sverka hisoboti
    svc.sync_returns(mem_db, conn, client=cli)
    report = svc.compute_discrepancy_report(mem_db, conn, client=cli)
    assert report["summary"]["defected_qty"] == 1
    assert report["summary"]["photostudio_qty"] == 1
    assert report["summary"]["paid_storage_total"] == 18500.0
    assert report["summary"]["fbo_shortage_qty"] >= 2  # Sandbox FBO 2-item 12 vs 10 = 2 kamomad
    assert report["summary"]["unrestocked_returns"] == 1
    assert len(report["sku_anomalies"]) == 1
    assert len(report["fbo_shortages"]) >= 1

    # 4. Buyurtma tortish + IMEI/Markirovka biriktirish + DBS bosqichlari
    svc.pull_orders(mem_db, conn, client=cli)
    ord_row = mem_db.query(UzumMarketOrder).first()
    assert ord_row is not None
    ord_row.identifier_required = True
    ord_row.scheme = "DBS"
    mem_db.commit()

    bound = svc.bind_order_identifiers(
        mem_db,
        conn,
        ord_row,
        [{"order_item_id": 1, "values": ["356938035643809"]}],
        client=cli,
    )
    assert bound.identifiers_json == [{"orderItemId": 1, "values": ["356938035643809"]}]

    dbs_row = svc.dbs_order_action(mem_db, conn, ord_row, "delivering", client=cli)
    assert dbs_row.status == "DELIVERING"
    dbs_done = svc.dbs_order_action(mem_db, conn, ord_row, "completed", client=cli)
    assert dbs_done.status == "COMPLETED"

    # 5. FBS Nakladnoy sinxronlash, Qabul akti PDF va Bekor qilish
    inv = svc.create_fbs_invoice(mem_db, conn, [ord_row.uzum_order_id], client=cli)
    sync_res = svc.sync_fbs_invoices(mem_db, conn, client=cli)
    assert sync_res["fetched"] >= 1
    act_pdf = svc.print_fbs_closing_docs_pdf(mem_db, conn, inv, client=cli)
    assert act_pdf.startswith(b"%PDF")
    canceled_inv = svc.cancel_fbs_invoice(mem_db, conn, inv, client=cli)
    assert canceled_inv.status == "CANCELED"

    # 6. Order count va return reasons
    cnt = svc.get_orders_count(mem_db, conn, client=cli)
    assert cnt["count"] >= 0
    reasons = svc.get_return_reasons(mem_db, conn, client=cli)
    assert len(reasons) >= 1


def test_auto_confirm_invoice_orders_and_detail(mem_db):
    comp, wh, user, prod, conn = _seed(mem_db)
    conn.is_sandbox = True
    conn.auto_confirm_orders = True
    mem_db.commit()

    cli = svc.build_client(conn, mem_db)
    svc.sync_catalog_and_automap(mem_db, conn, client=cli)
    svc.pull_orders(mem_db, conn, client=cli)

    ord_row = mem_db.query(UzumMarketOrder).first()
    assert ord_row is not None
    # Sandbox order CREATED dan auto_confirm_orders=True bo'lgani uchun PACKING ga o'tgan bo'lishi kerak
    assert ord_row.status == "PACKING"

    refreshed = svc.refresh_order_detail(mem_db, conn, ord_row, client=cli)
    assert refreshed.id == ord_row.id

    inv = svc.create_fbs_invoice(mem_db, conn, [ord_row.uzum_order_id], client=cli)
    inv_orders = svc.get_fbs_invoice_orders(mem_db, conn, inv, client=cli)
    assert len(inv_orders) >= 1

    upd_ts = svc.update_fbs_invoice_timeslot(
        mem_db,
        conn,
        inv,
        "dop-tashkent-chilonzor-01",
        time_slot_uuid="ts-demo",
        time_from="2026-12-07T10:00:00",
        time_to="2026-12-07T14:00:00",
        client=cli,
    )
    assert upd_ts.time_from == "2026-12-07T10:00:00"

    upd_content = svc.update_fbs_invoice_content(mem_db, conn, inv, 1, ord_row.uzum_order_id, client=cli)
    assert upd_content["ok"] is True
    assert upd_content["orders_count"] == 0


def test_client_retries_on_429_and_analytics_daily_series(mem_db):
    attempts = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        attempts["count"] += 1
        if attempts["count"] == 1:
            return httpx.Response(429, headers={"Retry-After": "0.3"}, json={"error": "rate_limit"})
        return httpx.Response(200, json=[{"id": 1, "name": "Test"}])

    cli = UzumMarketClient(api_token="tok-retry", transport=httpx.MockTransport(handler), max_retries=2)
    res = cli.get_shops()
    cli.close()
    assert attempts["count"] == 2
    assert res["status_code"] == 200

    comp, wh, user, prod, conn = _seed(mem_db)
    conn.is_sandbox = True
    mem_db.commit()
    scli = svc.build_client(conn, mem_db)
    svc.sync_catalog_and_automap(mem_db, conn, client=scli)
    svc.sync_finance(mem_db, conn, days_back=30, client=scli)
    pnl = svc.compute_analytics_summary(mem_db, conn, days_back=30)
    assert len(pnl["daily_series"]) >= 1
    assert "revenue" in pnl["daily_series"][0]
    assert "net_profit" in pnl["daily_series"][0]


def test_margn_style_analytics_and_sku_detail(mem_db):
    comp, wh, user, prod, conn = _seed(mem_db)
    conn.is_sandbox = True
    mem_db.commit()

    cli = svc.build_client(conn, mem_db)
    svc.sync_catalog_and_automap(mem_db, conn, client=cli)
    svc.sync_finance(mem_db, conn, days_back=30, client=cli)

    pnl = svc.compute_analytics_summary(mem_db, conn, days_back=30)
    assert "margin_pct" in pnl and "roi_pct" in pnl
    assert len(pnl["expense_breakdown"]) == 4
    assert "matrix" in pnl["abc_xyz"]
    assert len(pnl["abc_xyz"]["abc_summary"]) == 3
    assert len(pnl["abc_xyz"]["xyz_summary"]) == 3
    top0 = pnl["top_skus"][0]
    assert top0["abc_class"] in ("A", "B", "C")
    assert top0["xyz_class"] in ("X", "Y", "Z")
    assert "days_left" in top0 and "stockout_date" in top0

    detail = svc.get_sku_analytics_detail(mem_db, conn, top0["uzum_sku_id"], days_back=30)
    assert detail["sku"]["uzum_sku_id"] == top0["uzum_sku_id"]
    assert len(detail["daily_series"]) >= 1
    assert "est_stock" in detail["daily_series"][0]


def test_defect_and_return_telegram_alerts_dedup(mem_db, monkeypatch):
    from datetime import datetime, timedelta, timezone

    comp, wh, user, prod, conn = _seed(mem_db)
    conn.is_sandbox = True
    conn.notify_tg_defects = True
    mem_db.commit()

    sent_msgs = []
    monkeypatch.setattr(svc, "_send_uzum_tg_alert", lambda db, c, text, kind="sale": sent_msgs.append((c.id, text, kind)))

    cli = SandboxUzumMarketClient(
        sample_products=[
            {
                "productId": 5001,
                "title": "Bolalar kurtkasi",
                "skuList": [
                    {
                        "skuId": 6001,
                        "skuTitle": "Bolalar kurtkasi Qora",
                        "barcode": "4780012345678",
                        "price": 180000,
                        "quantityFbs": 10,
                        "quantityActive": 12,
                        "quantityDefected": 2,
                        "quantityMissing": 1,
                    }
                ],
            }
        ]
    )

    svc.sync_catalog_and_automap(mem_db, conn, client=cli)
    assert len(sent_msgs) == 1
    assert "Brak: <b>2 dona</b> (+2)" in sent_msgs[0][1]
    assert "Yo'qolgan: <b>1 dona</b> (+1)" in sent_msgs[0][1]

    # Xuddi shu brak soni qayta kelganda takroriy TG spam ketmasligi kerak
    svc.sync_catalog_and_automap(mem_db, conn, client=cli)
    assert len(sent_msgs) == 1

    # Yangi vozvratlar birinchi marta TG ga chiqadi, ikkinchi safar takrorlanmaydi
    r_res1 = svc.sync_returns(mem_db, conn, client=SandboxUzumMarketClient())
    assert r_res1["created"] >= 1
    assert len(sent_msgs) == 2
    assert "qaytarish (vozvrat / brak)" in sent_msgs[1][1]

    r_res2 = svc.sync_returns(mem_db, conn, client=SandboxUzumMarketClient())
    assert r_res2["created"] == 0
    assert len(sent_msgs) == 2


def test_auto_hunt_earlier_fbs_timeslot(mem_db, monkeypatch):
    from datetime import datetime, timedelta, timezone

    comp, wh, user, prod, conn = _seed(mem_db)
    conn.is_sandbox = True
    conn.auto_hunt_timeslots = True
    mem_db.commit()

    sent_msgs = []
    monkeypatch.setattr(svc, "_send_uzum_tg_alert", lambda db, c, text, kind="sale": sent_msgs.append((c.id, text, kind)))

    later_day = (datetime.now(timezone.utc) + timedelta(days=3)).strftime("%Y-%m-%d")
    earlier_day = (datetime.now(timezone.utc) + timedelta(days=1)).strftime("%Y-%m-%d")

    inv = UzumMarketFbsInvoice(
        company_id=comp.id,
        connection_id=conn.id,
        uzum_invoice_id=48213,
        invoice_number="48213",
        status="CREATED",
        drop_off_uuid="dop-tashkent-chilonzor-01",
        drop_off_address="Toshkent, Chilonzor DOP",
        time_from=f"{later_day}T14:00:00+05:00",
        time_to=f"{later_day}T18:00:00+05:00",
        orders_count=1,
        order_ids_json=[90001],
        auto_earlier_slot=True,
        slot_watch_status="hunting",
    )
    mem_db.add(inv)
    mem_db.commit()

    class _SlotStubClient:
        def __init__(self, slots):
            self._slots = slots
            self.updated = []

        def get_time_slots(self, dop_uuid, order_ids):
            return {"request_id": "req-1", "status_code": 200, "data": {"payload": {"timeSlots": self._slots}}}

        def update_fbs_invoice_timeslot(self, order_ids, dop_uuid, *, time_slot_uuid=None):
            self.updated.append((order_ids, dop_uuid, time_slot_uuid))
            return {"request_id": "req-2", "status_code": 200, "data": {"payload": {"ok": True}}}

    stub1 = _SlotStubClient([
        {"uuid": "ts-late", "timeFrom": f"{later_day}T16:00:00+05:00", "timeTo": f"{later_day}T20:00:00+05:00"},
        {"uuid": "ts-early", "timeFrom": f"{earlier_day}T09:00:00+05:00", "timeTo": f"{earlier_day}T13:00:00+05:00"},
    ])
    res = svc.hunt_earlier_timeslots_for_connection(mem_db, conn, client=stub1)
    assert res["checked"] == 1
    assert res["moved"] == 1
    assert len(stub1.updated) == 1
    assert stub1.updated[0][2] == "ts-early"

    mem_db.refresh(inv)
    assert inv.slot_watch_status == "moved"
    assert inv.time_from.startswith(earlier_day)
    assert inv.slot_moved_from is not None and later_day in inv.slot_moved_from
    assert len(sent_msgs) == 1
    assert "48213" in sent_msgs[0][1]

    # Endi undan ertaroq slot bo'lmasa ko'chirmasligi kerak
    stub2 = _SlotStubClient([
        {"uuid": "ts-same-later", "timeFrom": f"{earlier_day}T11:00:00+05:00", "timeTo": f"{earlier_day}T15:00:00+05:00"},
    ])
    res2 = svc.hunt_earlier_timeslots_for_connection(mem_db, conn, client=stub2)
    assert res2["checked"] == 1
    assert res2["moved"] == 0
    assert len(stub2.updated) == 0
