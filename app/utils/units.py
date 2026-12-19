"""O'lchov birliklari: qaysi tovarni kasr miqdorda (0,5 kg, 1,25 m) sotish mumkin.

Birlik tovar kartasida erkin matn (kg, кг, килограмм, metr, м ...), shuning uchun nomga qarab aniqlanadi.
"""
from decimal import Decimal, ROUND_HALF_UP

# Kasr miqdorda sotiladigan birliklar (kichik harfda, nuqtasiz)
FRACTIONAL_UNITS = frozenset({
    "kg", "кг", "kilo", "kilogramm", "kilogram", "килограмм", "килограм",
    "g", "gr", "gramm", "gram", "г", "гр", "грамм",
    "l", "litr", "liter", "litre", "л", "литр",
    "ml", "мл",
    "m", "metr", "meter", "м", "метр", "pm", "п.м", "пм", "пог.м",
    "sm", "cm", "см",
    "m2", "м2", "kv.m", "kvm", "кв.м", "квм", "m²", "м²",
    "m3", "м3", "kub", "куб", "m³", "м³",
    "tonna", "t", "т", "тонна",
})

QTY_STEP = Decimal("0.001")


def is_fractional_unit(unit) -> bool:
    u = (unit or "").strip().lower().rstrip(".")
    return u in FRACTIONAL_UNITS


def clean_qty(qty, unit) -> Decimal | None:
    """Buyurtma miqdori: kasr birlikda 3 xonagacha yaxlitlanadi, donali tovarda butun son bo'lishi shart.

    Noto'g'ri bo'lsa None qaytadi (chaqiruvchi tushunarli xato beradi)."""
    try:
        q = Decimal(str(qty)).quantize(QTY_STEP, rounding=ROUND_HALF_UP)
    except Exception:
        return None
    if q <= 0:
        return None
    if not is_fractional_unit(unit) and q != q.to_integral_value():
        return None
    return q


def qty_json(q):
    """Javobda miqdor: butun bo'lsa int (eski ilovalar int kutadi), aks holda float."""
    if q is None:
        return 0
    d = Decimal(str(q))
    return int(d) if d == d.to_integral_value() else float(d)
