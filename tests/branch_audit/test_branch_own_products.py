"""Filial sozlamasi `own_products_only`: filial tanlanganda mahsulotlar ro'yxatida faqat shu filial
omborlariga kirim qilingan tovarlar ko'rinadi; sozlama o'chiq bo'lsa umumiy katalog (avvalgidek)."""
import itertools
from decimal import Decimal as D

from app.models.inventory import StockLevel
from app.models.product import Product

_n = itertools.count(1)


def _product(db, c, name):
    n = next(_n)
    p = Product(name=name, sku=f"BOP-{n}", barcode=f"BOP{n:08d}", company_id=c.id,
                cost_price=D(10), sale_price=D(20))
    db.add(p)
    db.flush()
    return p


def _names(r):
    assert r.status_code == 200, r.text
    return sorted(i["name"] for i in r.json()["items"])


def test_own_products_only_branch_setting(client, db, mk):
    c, b1, w1, admin = mk.tenant()
    b2 = mk.branch(c, name="Qoshimcha")
    w2 = mk.warehouse(c, b2)
    a = _product(db, c, "Aaa")
    _product(db, c, "Bbb")
    db.add(StockLevel(product_id=a.id, warehouse_id=w1.id, quantity=D(5)))
    db.flush()
    cl = client.login(admin)

    # sozlama o'chiq: yangi filial ham umumiy katalogni ko'radi (qoldiq 0)
    assert _names(cl.get("/api/products/paginated", params={"branch_id": b2.id})) == ["Aaa", "Bbb"]

    r = cl.patch(f"/api/branches/{b2.id}", json={"own_products_only": True})
    assert r.status_code == 200, r.text
    assert r.json()["own_products_only"] is True
    # yoqilgan: filialga hali tovar kirim qilinmagan — ro'yxat bo'sh
    assert _names(cl.get("/api/products/paginated", params={"branch_id": b2.id})) == []
    # header orqali tanlangan filial ham xuddi shunday
    assert _names(cl.get("/api/products/paginated", headers={"X-Branch-Id": str(b2.id)})) == []
    # 0 qoldiqli yozuv ham "shu filial tovari" hisoblanadi
    db.add(StockLevel(product_id=a.id, warehouse_id=w2.id, quantity=D(0)))
    db.flush()
    assert _names(cl.get("/api/products/paginated", params={"branch_id": b2.id})) == ["Aaa"]
    # boshqa filial va "barcha filiallar" ta'sirlanmaydi
    assert _names(cl.get("/api/products/paginated", params={"branch_id": b1.id})) == ["Aaa", "Bbb"]
    assert _names(cl.get("/api/products/paginated")) == ["Aaa", "Bbb"]
    # null yuborish holatni o'zgartirmaydi, false bilan o'chadi
    assert cl.patch(f"/api/branches/{b2.id}", json={"own_products_only": None}).json()["own_products_only"] is True
    assert cl.patch(f"/api/branches/{b2.id}", json={"own_products_only": False}).json()["own_products_only"] is False
    assert _names(cl.get("/api/products/paginated", params={"branch_id": b2.id})) == ["Aaa", "Bbb"]


def _pos_names(r):
    assert r.status_code == 200, r.text
    body = r.json()
    rows = body["items"] if isinstance(body, dict) else body
    return sorted(i["name"] for i in rows)


def test_own_products_only_in_kassa_list_and_barcode(client, db, mk):
    """Sotuv oynasi (sayt), kompyuter kassasi va telefon pos-list hamda shtrix-kod qidiruvidan foydalanadi."""
    c, b1, w1, admin = mk.tenant()
    b2 = mk.branch(c, name="Qoshimcha", own_products_only=True)
    w2 = mk.warehouse(c, b2)
    a = _product(db, c, "Aaa")
    b = _product(db, c, "Bbb")
    db.add(StockLevel(product_id=a.id, warehouse_id=w1.id, quantity=D(5)))
    db.add(StockLevel(product_id=b.id, warehouse_id=w2.id, quantity=D(2)))
    db.flush()
    cl = client.login(admin)

    # ombor bo'yicha (kompyuter kassasi, telefon) va header bo'yicha (sayt Sotuv oynasi)
    assert _pos_names(cl.get("/api/products/pos-list", params={"warehouse_id": w2.id})) == ["Bbb"]
    assert _pos_names(cl.get("/api/products/pos-list", headers={"X-Branch-Id": str(b2.id)})) == ["Bbb"]
    assert _pos_names(cl.get("/api/products/pos-list", params={"warehouse_id": w2.id, "search": "Aaa"})) == []
    # sozlama o'chiq filial — butun katalog
    assert _pos_names(cl.get("/api/products/pos-list", params={"warehouse_id": w1.id})) == ["Aaa", "Bbb"]
    # shtrix-kod: boshqa filial tovari shu filial kassasida topilmaydi
    assert cl.get(f"/api/products/barcode/{a.barcode}", params={"warehouse_id": w2.id}).status_code == 404
    assert cl.get(f"/api/products/barcode/{b.barcode}", params={"warehouse_id": w2.id}).status_code == 200
    assert cl.get(f"/api/products/barcode/{a.barcode}", params={"warehouse_id": w1.id}).status_code == 200


def test_catalog_flag_bypasses_own_products_for_receive(client, db, mk):
    """Kirim/revizya oynalari catalog=1 bilan butun katalogni ko'radi: yangi filialga birinchi kirim ham bo'ladi."""
    c, b1, w1, admin = mk.tenant()
    b2 = mk.branch(c, name="Yangi", own_products_only=True)
    w2 = mk.warehouse(c, b2)
    a = _product(db, c, "Aaa")
    cl = client.login(admin)
    assert _pos_names(cl.get("/api/products/pos-list", params={"warehouse_id": w2.id})) == []
    assert _pos_names(cl.get("/api/products/pos-list", params={"warehouse_id": w2.id, "catalog": 1})) == ["Aaa"]
    assert cl.get(f"/api/products/barcode/{a.barcode}", params={"warehouse_id": w2.id, "catalog": 1}).status_code == 200


def test_products_list_own_flag_for_desktop_kassa(client, db, mk):
    """Kompyuter kassasining "Tovarlar" bo'limi GET /products?own=1 ishlatadi; sayt sahifalari own siz — butun katalog."""
    c, b1, w1, admin = mk.tenant()
    b2 = mk.branch(c, name="Qoshimcha", own_products_only=True)
    w2 = mk.warehouse(c, b2)
    a = _product(db, c, "Aaa")
    b = _product(db, c, "Bbb")
    db.add(StockLevel(product_id=a.id, warehouse_id=w1.id, quantity=D(5)))
    db.add(StockLevel(product_id=b.id, warehouse_id=w2.id, quantity=D(2)))
    db.flush()
    cl = client.login(admin)

    def names(**kw):
        r = cl.get("/api/products", **kw)
        assert r.status_code == 200, r.text
        return sorted(i["name"] for i in r.json())

    h2 = {"X-Branch-Id": str(b2.id)}
    assert names(params={"own": 1}, headers=h2) == ["Bbb"]
    assert names(params={"own": 1, "search": "Aaa"}, headers=h2) == []
    assert names(params={"own": 1, "warehouse_id": w2.id}) == ["Bbb"]
    # own siz (sayt: kirim, revizya, ishlab chiqarish) — butun katalog
    assert names(headers=h2) == ["Aaa", "Bbb"]
    # sozlama o'chiq filial — own bilan ham butun katalog
    assert names(params={"own": 1}, headers={"X-Branch-Id": str(b1.id)}) == ["Aaa", "Bbb"]
