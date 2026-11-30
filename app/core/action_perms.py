"""Xodim amal ruxsatlari (E-Code Do'kon mobil ilovasi, "Xodimlar" -> "Ruxsatlar").

Ruxsat `user.permissions` (korxona a'zoligi bo'yicha, `UserCompany.permissions`) ichida tekis `can_*` kalit bilan
saqlanadi. Kalit yo'q bo'lsa rol bo'yicha avvalgi xatti-harakat (ruxsat); faqat aniq `False` taqiqlaydi.
Egasi (admin), direktor va super_admin cheklanmaydi. Web sahifa kalitlari (`products`, `reports` ...) bilan
to'qnashmaydi: web faqat o'z kalitlari `False` bo'lganda menyuni yashiradi.
Narxni o'zgartirish uchun mavjud `sales.change_price` (sale_helpers._can_change_price) ishlatiladi.
"""
from fastapi import HTTPException

ACTION_LABELS = {
    "can_sell": "sotish",
    "can_debt_sale": "qarzga sotish",
    "can_discount": "chegirma berish",
    "can_return": "tovarni qaytarish",
    "can_take_debt_payment": "mijoz qarzini qabul qilish",
    "can_edit_products": "tovar qo'shish va tahrirlash",
    "can_receive": "kirim qilish",
    "can_adjust_stock": "qoldiqni tuzatish va hisobdan chiqarish",
    "can_transfer": "omborlar orasida ko'chirish",
}

_FREE_ROLES = ("admin", "director", "super_admin")


def action_allowed(user, key: str) -> bool:
    if user is None:
        return False
    role = getattr(getattr(user, "role", None), "value", getattr(user, "role", None))
    if role in _FREE_ROLES:
        return True
    perms = getattr(user, "permissions", None)
    if not isinstance(perms, dict):
        return True
    return perms.get(key) is not False


def require_action(user, key: str) -> None:
    """Ruxsat aniq o'chirilgan bo'lsa 403 (o'zbekcha sabab bilan)."""
    if not action_allowed(user, key):
        raise HTTPException(status_code=403, detail=f"Sizga {ACTION_LABELS.get(key, key)} ruxsat etilmagan")
