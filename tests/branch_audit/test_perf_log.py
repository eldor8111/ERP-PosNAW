"""Sekin so'rovlar jurnali (app/core/perf_log.py): sekin API va SQL yoziladi, yo'ldagi id'lar {id} bo'ladi,
so'rov parametrlarining qiymatlari va SQL parametrlari jurnalga tushmaydi, 10 daqiqalik statistika chiqadi.

    python -m pytest tests/branch_audit/test_perf_log.py -q -p no:cacheprovider
"""
import logging

import pytest
from sqlalchemy import create_engine, text

from app.core import perf_log


class _Cap(logging.Handler):
    def __init__(self):
        super().__init__()
        self.lines = []

    def emit(self, record):
        self.lines.append(record.getMessage())


@pytest.fixture
def cap(monkeypatch):
    h = _Cap()
    perf_log._log.addHandler(h)
    perf_log._log.setLevel(logging.INFO)
    yield h
    perf_log._log.removeHandler(h)


def test_slow_request_logged_without_values(client, mk, cap, monkeypatch):
    monkeypatch.setattr(perf_log, "SLOW_REQ_MS", 0)
    c = mk.company()
    u = mk.user(c)
    client.login(u).get("/api/products/123456?search=maxfiy-qiymat&page=2")
    req = [x for x in cap.lines if x.startswith("REQ")]
    assert req, cap.lines
    line = next(x for x in req if "/api/products/" in x)
    assert "GET /api/products/{id}" in line and "?page,search" in line
    assert "maxfiy" not in line and "123456" not in line


def test_slow_sql_logged_without_parameters(cap, monkeypatch):
    monkeypatch.setattr(perf_log, "SLOW_SQL_MS", 0)
    eng = create_engine("sqlite://")
    perf_log.install_sql_timing(eng)
    with eng.connect() as conn:
        conn.execute(text("select :v as x"), {"v": "maxfiy-qiymat"})
    sql = [x for x in cap.lines if x.startswith("SQL")]
    assert sql and "select ? as x" in sql[-1] and "maxfiy" not in sql[-1]


def test_periodic_stat(cap, monkeypatch):
    monkeypatch.setattr(perf_log, "_stats", {})                   # boshqa testlar so'rovlari aralashmasin
    monkeypatch.setattr(perf_log, "_stats_since", 0)
    perf_log._record("GET /api/restaurant/offline/bootstrap", 40)
    stat = [x for x in cap.lines if x.startswith("STAT")]
    assert any("/api/restaurant/offline/bootstrap" in x for x in stat)


def test_products_list_without_trailing_slash_no_redirect(client, mk):
    c = mk.company()
    u = mk.user(c)
    res = client.login(u).get("/api/products?limit=5", follow_redirects=False)
    assert res.status_code == 200, res.status_code


def test_products_create_without_trailing_slash(client, mk):
    """Frontend "/products" ga POST yuboradi: GET "" yo'li qo'shilgach 307 o'rniga 405 qaytgan edi."""
    c = mk.company()
    u = mk.user(c)
    res = client.login(u).post("/api/products", json={"name": "Slashsiz mahsulot", "barcode": "37436388", "sale_price": 10000,
                                                      "cost_price": 8800}, follow_redirects=False)
    assert res.status_code == 201, (res.status_code, res.text)


def test_slashless_alias_routes_cover_all_methods():
    """"/x" va "/x/" ikkalasi bo'lsa, "/x/" dagi har metod "/x" da ham bo'lsin, aks holda Starlette 405 qaytaradi."""
    from fastapi.routing import APIRoute
    from app.main import app
    methods = {}
    for r in app.routes:
        if isinstance(r, APIRoute):
            methods.setdefault(r.path, set()).update(r.methods)
    bad = [(p, sorted(m - methods[p])) for p in methods if not p.endswith("/") and p + "/" in methods
           for m in [methods[p + "/"]] if m - methods[p]]
    assert not bad, bad


def test_paginated_stats_per_currency_and_only_own_company(client, db, mk):
    """Qiymatlar bitta so'rovda valyuta bo'yicha yig'iladi; qoldiq subquery faqat o'z korxonasi mahsulotlari."""
    from decimal import Decimal
    from app.models.inventory import StockLevel
    from app.models.product import Product
    c, b, w, u = mk.tenant()
    oc, ob, ow, _ = mk.tenant()

    def prod(company, **kw):
        nm = kw.pop("name")
        p = Product(name=nm, sku=f"PL-{company.id}-{nm}", barcode=f"PLB-{company.id}-{nm}", company_id=company.id, **kw)
        db.add(p)
        db.flush()
        return p

    a = prod(c, name="A", sale_price=Decimal("10"), wholesale_price=Decimal("8"), cost_price=Decimal("5"),
             sale_currency="USD", wholesale_currency="UZS", cost_currency="UZS")
    bb = prod(c, name="B", sale_price=Decimal("1000"), wholesale_price=Decimal("900"), cost_price=Decimal("700"),
              sale_currency="UZS", wholesale_currency="UZS", cost_currency="USD")
    zero = prod(c, name="C", sale_price=Decimal("5"), sale_currency="UZS")          # qoldiqsiz: qiymatga kirmaydi
    other = prod(oc, name="Boshqa", sale_price=Decimal("99"), sale_currency="UZS")
    for p, wh, q in ((a, w, 3), (bb, w, 2), (zero, w, 0), (other, ow, 50)):
        db.add(StockLevel(product_id=p.id, warehouse_id=wh.id, quantity=Decimal(q)))
    db.flush()
    body = client.login(u).get("/api/products/paginated").json()
    assert body["total"] == 3
    assert body["sale_values"] == {"USD": 30.0, "UZS": 2000.0}
    assert body["wholesale_values"] == {"USD": 24.0, "UZS": 1800.0}       # ulgurji UZS -> chakana valyutasi
    assert body["cost_values"] == {"UZS": 15.0, "USD": 1400.0}
    assert body["sale_value"] == 2030.0


def test_auto_migration_skips_done_ddl():
    """Bajarilgan ADD COLUMN / DROP NOT NULL / CREATE INDEX|TABLE qayta yuborilmaydi (ular jadvalni qulflaydi)."""
    from app.main import _auto_migration_done
    cat = {"cols": {("products", "extra_barcodes"): True, ("transactions", "branch_id"): True,
                    ("sales", "debt_amounts"): False},
           "rels": {"ix_products_product_code", "payme_transactions"}}
    done = lambda s: _auto_migration_done(s, cat)
    assert done("ALTER TABLE products ADD COLUMN IF NOT EXISTS extra_barcodes TEXT;")
    assert not done("ALTER TABLE products ADD COLUMN IF NOT EXISTS yangi_ustun TEXT;")
    assert done("ALTER TABLE transactions ALTER COLUMN branch_id DROP NOT NULL;")
    assert not done("ALTER TABLE sales ALTER COLUMN debt_amounts DROP NOT NULL;")
    assert done("CREATE INDEX IF NOT EXISTS ix_products_product_code ON products (product_code);")
    assert not done("CREATE UNIQUE INDEX IF NOT EXISTS ix_yangi ON products (x);")
    assert done("""CREATE TABLE IF NOT EXISTS payme_transactions (id SERIAL)""")
    assert not done("UPDATE customers SET receipt_format = NULL WHERE receipt_format = 'text';")


@pytest.mark.parametrize("method,path", [
    ("GET", "/api/customers/"), ("GET", "/api/customers"), ("GET", "/api/warehouses/"), ("GET", "/api/currencies"),
    ("GET", "/api/sales"), ("GET", "/api/products"), ("GET", "/api/products/"),
])
def test_no_slash_redirect(client, mk, method, path):
    """Oxiridagi "/" farqi 307 qayta yo'naltirishsiz ishlaydi (nginx jurnalida kuniga ~5000 ta ikki marta so'rov)."""
    c = mk.company()
    u = mk.user(c)
    res = client.login(u).request(method, path, follow_redirects=False)
    assert res.status_code not in (307, 405), (path, res.status_code)


def test_sale_post_without_slash_reaches_handler(client, mk):
    c = mk.company()
    u = mk.user(c)
    res = client.login(u).post("/api/sales", json={}, follow_redirects=False)
    assert res.status_code == 422, res.status_code          # handler validatsiyasi, 307 emas


def test_unknown_path_still_404(client, mk):
    c = mk.company()
    u = mk.user(c)
    assert client.login(u).get("/api/bunday-yol-yoq/", follow_redirects=False).status_code == 404
