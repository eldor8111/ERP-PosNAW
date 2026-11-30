"""Restoran menyusi rasmlari: taomga rasm "Menyu va tex kartalar"dan, menyu bo'limiga (kategoriya) rasm;
kassa ilovasi bootstrap'i ikkalasini ham oladi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_restaurant_menu_images.py -q -p no:cacheprovider -p no:xdist
"""
import json

import pytest

from app.models.category import Category
from tests.branch_audit.test_R5 import RP

M = "/api/restaurant/menu"
IMG = "/static/uploads/products/osh.jpg"


@pytest.fixture
def rp(db, mk):
    return RP(db, mk)


def test_dish_image_set_keeps_other_images_and_clears(rp, client, db):
    cl = client.login(rp.admin)
    rp.osh.images = json.dumps(["/static/uploads/products/old.jpg", "/static/uploads/products/extra.jpg"])
    rp.osh.image_url = "/static/uploads/products/old.jpg"
    db.flush()
    r = cl.put(f"{M}/items/{rp.osh.id}", json={"image_url": IMG})
    assert r.status_code == 200, r.text
    assert r.json()["image_url"] == IMG
    db.refresh(rp.osh)
    assert rp.osh.image_url == IMG and json.loads(rp.osh.images) == [IMG, "/static/uploads/products/extra.jpg"]
    # boshqa maydonni o'zgartirish rasmga tegmaydi
    assert cl.put(f"{M}/items/{rp.osh.id}", json={"sale_price": 60000}).json()["image_url"] == IMG
    # bo'sh satr: asosiy rasm olib tashlanadi, qo'shimcha rasm asosiyga o'tadi
    r = cl.put(f"{M}/items/{rp.osh.id}", json={"image_url": ""})
    assert r.json()["image_url"] == "/static/uploads/products/extra.jpg"
    # noto'g'ri manzil
    assert cl.put(f"{M}/items/{rp.osh.id}", json={"image_url": "javascript:alert(1)"}).status_code == 400
    assert cl.put(f"{M}/items/{rp.osh.id}", json={"image_url": "http://x/y.png"}).status_code == 400


def test_new_dish_with_image(rp, client):
    r = client.login(rp.admin).post(f"{M}/items", json={"name": "Manti", "kind": "dish", "sale_price": 30000,
                                                         "image_url": "https://cdn.example.com/manti.jpg"})
    assert r.status_code == 201, r.text
    assert r.json()["image_url"] == "https://cdn.example.com/manti.jpg"


def test_category_image_and_bootstrap(rp, client, db):
    cl = client.login(rp.admin)
    cat = db.query(Category).filter(Category.company_id == rp.c.id, Category.is_deleted == False).first()  # noqa: E712
    rp.osh.category_id = cat.id
    db.flush()
    r = cl.put(f"{M}/categories/{cat.id}", json={"station_id": rp.hot.id})
    assert r.status_code == 200 and r.json()["station_id"] == rp.hot.id
    r = cl.put(f"{M}/categories/{cat.id}", json={"image_url": IMG})
    assert r.status_code == 200, r.text
    assert r.json() == {"id": cat.id, "name": cat.name, "parent_id": cat.parent_id, "station_id": rp.hot.id, "image_url": IMG}
    assert any(c["image_url"] == IMG for c in cl.get(f"{M}/categories").json())
    boot = client.login(rp.cashier).get("/api/restaurant/offline/bootstrap", params={"branch_id": rp.b.id}).json()
    bc = {c["id"]: c for c in boot["categories"]}
    assert bc[cat.id]["image"] == IMG
    # olib tashlash
    r = client.login(rp.admin).put(f"{M}/categories/{cat.id}", json={"image_url": ""})
    assert r.status_code == 200, r.text
    assert r.json()["image_url"] is None
    # kassir o'zgartira olmaydi
    assert client.login(rp.cashier).put(f"{M}/categories/{cat.id}", json={"image_url": IMG}).status_code == 403
