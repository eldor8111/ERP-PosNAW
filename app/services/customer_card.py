"""Mijoz karta raqami: karta raqamisiz qo'shilgan har bir yangi mijozga avtomatik beriladi.

Mijoz qayerdan qo'shilmasin (sayt, kassa, telefon ilovasi, Excel import, Telegram bot, AI yordamchi)
bazaga yozilishidan oldin karta raqami bo'sh bo'lsa shu yerda yaratiladi: "29" + 11 tasodifiy raqam
(13 xona, saytdagi "yangi mijoz" formasidagi bilan bir xil). Shtrix-kod (CODE128) va kassadagi
skaner aynan shu raqam bilan ishlaydi. Korxona ichida takrorlanmasligi bazadan tekshiriladi.
"""
import secrets

from sqlalchemy import event, select

from app.models.customer import Customer


def new_card_number() -> str:
    return "29" + "".join(str(secrets.randbelow(10)) for _ in range(11))


def free_card_number(connection, company_id: int) -> str:
    """Korxonada band bo'lmagan yangi karta raqami."""
    t = Customer.__table__
    for _ in range(20):
        card = new_card_number()
        taken = connection.execute(
            select(t.c.id).where(t.c.company_id == company_id, t.c.card_number == card).limit(1)
        ).first()
        if taken is None:
            return card
    raise RuntimeError("Bo'sh karta raqami topilmadi")


@event.listens_for(Customer, "before_insert")
def _assign_card_number(mapper, connection, target):
    if str(target.card_number or "").strip() or not target.company_id:
        return
    if target.is_active is False:   # arxiv yozuvi — karta raqami bo'sh qoladi
        return
    target.card_number = free_card_number(connection, target.company_id)
