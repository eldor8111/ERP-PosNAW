"""Yangi mijozga karta raqami avtomatik beriladi (sayt, Excel import, to'g'ridan-to'g'ri ORM — kassa, bot va h.k.).

- karta raqami bo'sh bo'lsa: 13 xonali "29..." raqam, korxona ichida takrorlanmaydi;
- karta raqami berilgan bo'lsa o'zgarmaydi; arxiv yozuviga berilmaydi.
"""
import re

from app.models.customer import Customer
from app.services import customer_card

CARD = re.compile(r"^29\d{11}$")


def test_api_create_without_card_gets_card(client, db, mk):
    c, b, w, u = mk.tenant()
    cl = client.login(u)
    r = cl.post('/api/customers', json={'name': 'Kartasiz'})
    assert r.status_code == 201 and CARD.match(r.json()['card_number'] or ''), r.json()
    r2 = cl.post('/api/customers', json={'name': 'Kartali', 'card_number': '777001'})
    assert r2.status_code == 201 and r2.json()['card_number'] == '777001'


def test_excel_import_rows_get_cards(client, db, mk):
    c, b, w, u = mk.tenant()
    r = client.login(u).post('/api/customers/bulk-import', json=[
        {'Ism': 'Import 1', 'Telefon': '+998901110001'},
        {'Ism': 'Import 2', 'Telefon': '+998901110002', 'Karta raqami': '5550001'},
    ])
    assert r.status_code == 200, r.text
    got = {x.name: x.card_number for x in db.query(Customer).filter(Customer.company_id == c.id)}
    assert CARD.match(got['Import 1'] or '') and got['Import 2'] == '5550001'


def test_orm_insert_unique_and_archived_skipped(db, mk, monkeypatch):
    c, b, w, u = mk.tenant()
    first = Customer(name='A', company_id=c.id)
    db.add(first)
    db.flush()
    assert CARD.match(first.card_number)
    # birinchi tasodifiy raqam band bo'lsa keyingisi olinadi
    seq = iter([first.card_number, '2900000000001'])
    monkeypatch.setattr(customer_card, 'new_card_number', lambda: next(seq))
    second = Customer(name='B', company_id=c.id)
    db.add(second)
    db.flush()
    assert second.card_number == '2900000000001'
    archived = Customer(name='Arxiv', company_id=c.id, is_active=False)
    db.add(archived)
    db.flush()
    assert archived.card_number is None
