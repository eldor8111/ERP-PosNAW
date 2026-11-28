"""Restoran korxonasida "Mahsulotlar" sahifasi: mahsulot turi (taom, yarim tayyor, ingredient, tovar) va sex
umumiy mahsulot API'sida; taomning qoldig'i yo'q va shtrix-kodi avtomatik; ro'yxatda tur filtri, taom tex karta
tannarxi va food cost; tahrirda tur o'zgarishi (tex kartasi bor mahsulot cheklovi); do'kon korxonasi o'zgarmaydi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_R_products_page.py -q -p no:cacheprovider
"""
from decimal import Decimal as D

import pytest

from app.models.inventory import StockLevel
from app.models.product import Product
from app.services.restaurant_menu import save_card
from tests.branch_audit.test_R3 import R


@pytest.fixture
def r(db, mk):
    return R(db, mk)


def _create(cl, **kw):
    body = {"name": "Mastava", "barcode": "", "unit": "porsiya", "sale_price": 30000, "cost_price": 0,
            "product_type": "stock"}
    body.update(kw)
    return cl.post("/api/products/", json=body)


def test_create_kinds(r, client, db):
    cl = client.login(r.admin)
    res = _create(cl, item_kind="dish", station_id=r.hot.id, initial_stock=5)
    assert res.status_code == 201, res.text
    p = db.get(Product, res.json()["id"])
    assert p.item_kind == "dish" and p.station_id == r.hot.id and p.product_type == "service"
    assert p.barcode and p.barcode.startswith("29")                                   # avtomatik
    assert db.query(StockLevel).filter(StockLevel.product_id == p.id).count() == 0    # taomga qoldiq yo'q
    assert res.json()["item_kind"] == "dish" and res.json()["station_id"] == r.hot.id

    ing = _create(cl, name="Sabzi", unit="kg", sale_price=0, cost_price=8000, item_kind="ingredient",
                  station_id=r.hot.id).json()
    pi = db.get(Product, ing["id"])
    assert pi.item_kind == "ingredient" and pi.station_id is None and pi.product_type == "stock"
    assert _create(cl, name="X", item_kind="pizza").status_code == 400


def test_list_filter_cost_and_food_cost(r, client, db):
    cl = client.login(r.admin)
    save_card(db, r.c.id, r.osh, {"output_qty": 1, "items": [{"component_product_id": r.rice.id, "gross_qty": 0.15}]}, None)
    db.flush()
    out = cl.get("/api/products/paginated", params={"item_kind": "dish"}).json()
    names = {i["name"]: i for i in out["items"]}
    assert "Osh" in names and "Cola" not in names and "Guruch" not in names
    osh = names["Osh"]
    assert osh["item_kind"] == "dish" and osh["has_card"] is True
    assert osh["unit_cost"] == 3000 and osh["food_cost_pct"] == 6.0                   # 0.15 kg * 20000 / 50000
    ing = cl.get("/api/products/paginated", params={"item_kind": "ingredient,semi"}).json()["items"]
    assert {i["item_kind"] for i in ing} <= {"ingredient", "semi"} and any(i["name"] == "Guruch" for i in ing)


def test_update_kind_rules(r, client, db):
    cl = client.login(r.admin)
    save_card(db, r.c.id, r.osh, {"output_qty": 1, "items": [{"component_product_id": r.rice.id, "gross_qty": 0.1}]}, None)
    db.flush()
    # tex kartasi bor taomni ingredientga aylantirib bo'lmaydi
    res = cl.put(f"/api/products/{r.osh.id}", json={"item_kind": "ingredient"})
    assert res.status_code == 400
    res = cl.put(f"/api/products/{r.cola.id}", json={"item_kind": "goods", "station_id": r.cold.id})
    assert res.status_code == 200, res.text
    db.refresh(r.cola)
    assert r.cola.station_id == r.cold.id
    res = cl.put(f"/api/products/{r.cola.id}", json={"item_kind": "ingredient"})
    db.refresh(r.cola)
    assert res.status_code == 200 and r.cola.item_kind == "ingredient" and r.cola.station_id is None


def test_retail_company_ignores_kind(client, mk, db):
    c = mk.company()
    b = mk.branch(c)
    u = mk.user(c, branch=b)
    cl = client.login(u)
    res = cl.post("/api/products/", json={"name": "Non", "barcode": "4780000000017", "unit": "dona",
                                          "sale_price": 3000, "item_kind": "dish", "product_type": "stock"})
    assert res.status_code == 201, res.text
    p = db.get(Product, res.json()["id"])
    assert p.item_kind == "goods" and p.product_type == "stock"
    assert cl.get("/api/products/paginated").json()["items"][0].get("unit_cost") is None
