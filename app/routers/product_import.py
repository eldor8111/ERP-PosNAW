"""
Mahsulotlarni Excel/JSON dan ommaviy yuklash endpointi.
bulk_import_products products.py dan ajratilgan.
"""
import json
import random
import re
from datetime import date, datetime
from decimal import Decimal
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.dependencies import require_roles
from app.database import get_db
from app.models.inventory import MovementType, StockLevel, StockMovement
from app.models.product import Product
from app.models.product_variant import ProductVariant
from app.models.user import User, UserRole
from app.routers.products import _assign_plu
from app.services.inventory_service import get_or_create_stock, receive_stock

router = APIRouter(prefix="/products", tags=["Products"])

WRITE_ROLES = (UserRole.admin, UserRole.director, UserRole.warehouse, UserRole.manager)

FIELD_MAP = {
    "Nomi":          ("name",             str),
    "Barkod":        ("barcode",          str),
    "SKU":           ("sku",              str),
    "Kod":           ("product_code",     str),
    "O'lchov":       ("unit",             str),
    "Tan narxi":     ("cost_price",       Decimal),
    "Chakana narxi": ("sale_price",       Decimal),
    "Ulgurji narxi": ("wholesale_price",  Decimal),
    "Min. qoldiq":   ("min_stock",        Decimal),
    "Qoldiq":        ("_stock",           Decimal),
    "Holat":         ("status",           str),
    "Brand":         ("brand",            str),
    "Kategoriya":    ("category_id",      int),
    # T4.5: qator bo'yicha ombor (nom) - so'rov parametridagi omborga nisbatan ustun
    "Ombor":         ("_warehouse",       str),
    # Valyuta maydonlari — frontend __cur_ prefiksi bilan yuboradi
    "__cur_Tan narxi":     ("cost_currency",      str),
    "__cur_Chakana narxi": ("sale_currency",      str),
    "__cur_Ulgurji narxi": ("wholesale_currency", str),
}

STATUS_MAP = {
    "faol": "active",    "active": "active",
    "nofaol": "inactive","inactive": "inactive",
    "arxiv": "archived", "archived": "archived",
    "активный": "active", "неактивный": "inactive", "архив": "archived",   # P.14: ruscha eksport
}

# ── D2.2: dorixona rejimidagi qo'shimcha ustunlar (faqat modul yoqilgan korxonada o'qiladi) ──
PHARMA_COLUMNS = (
    "Modda", "Doza", "Shakl", "Qadoqdagi soni", "Ishlab chiqaruvchi", "Mamlakat",
    "Ro'yxat raqami", "Retseptli", "Nazorat toifasi", "ATX kodi",
)
# P.4: dorixona importi — MXIK, eng katta qadoq bo'yicha tan narxi va qoldiq (faqat modul yoqilgan korxonada o'qiladi)
PHARMA_EXTRA_COLUMNS = ("MXIK", "Katta qadoq tan narxi", "Qoldiq (katta qadoq)")
DEFAULT_BIG_NAME = "quti"
DEFAULT_MID_NAME = "blister"

_DOSAGE_FORM_ALIASES = {
    "tablet": "tablet", "tabletka": "tablet", "tabletki": "tablet", "таблетка": "tablet", "таблетки": "tablet",
    "capsule": "capsule", "kapsula": "capsule", "капсула": "capsule", "капсулы": "capsule",
    "syrup": "syrup", "sirop": "syrup", "сироп": "syrup",
    "injection": "injection", "inyeksiya": "injection", "ukol": "injection", "ампула": "injection", "инъекция": "injection",
    "ointment": "ointment", "malham": "ointment", "мазь": "ointment",
    "drops": "drops", "tomchi": "drops", "капли": "drops",
    "powder": "powder", "kukun": "powder", "порошок": "powder",
    "solution": "solution", "eritma": "solution", "раствор": "solution",
    "suppository": "suppository", "sham": "suppository", "свечи": "suppository", "свеча": "suppository",
    "other": "other", "boshqa": "other", "другое": "other",
}
_CONTROL_ALIASES = {
    "none": "none", "yo'q": "none", "yoq": "none", "yo`q": "none", "yo‘q": "none", "-": "none", "нет": "none",
    "potent": "potent", "kuchli": "potent", "kuchli ta'sir etuvchi": "potent", "сильнодействующие": "potent",
    "psychotropic": "psychotropic", "psixotrop": "psychotropic", "психотропные": "psychotropic",
    "narcotic": "narcotic", "giyohvand": "narcotic", "narkotik": "narcotic", "наркотические": "narcotic",
    "precursor": "precursor", "prekursor": "precursor", "прекурсор": "precursor", "прекурсоры": "precursor",
}
_YES = {"ha", "yes", "true", "1", "+", "rx", "retseptli", "да", "y"}
_NO = {"yo'q", "yoq", "yo`q", "yo‘q", "no", "false", "0", "-", "n", "нет", "retseptsiz"}


# ── P.1: qadoq tuzilmasi va boshlang'ich qoldiq seriyasi (faqat dorixona rejimida o'qiladi) ──
PACK_COLUMNS = (
    "Katta qadoq nomi", "Katta qadoq narxi", "Katta qadoqdagi o'rta qadoq soni",
    "O'rta qadoq nomi", "O'rta qadoqdagi dona soni",
)
LOT_COLUMNS = ("Seriya", "Yaroqlilik muddati", "Ishlab chiqarilgan sana")   # P.5: ishlab chiqarilgan sana ixtiyoriy


def _cell(row: dict, key: str) -> str:
    return str(row.get(key) if row.get(key) is not None else "").replace("\xa0", " ").strip()


def _parse_pharma_row(row: dict):
    """Qatordagi dori ustunlarini tekshiradi: (fields | None, modda_nomlari, xato_matni | None).
    Bo'sh katak = "o'zgartirmaslik"; hech bir dori ustuni to'ldirilmagan bo'lsa fields = None."""
    fields: dict = {}
    names: list = []

    form = _cell(row, "Shakl")
    if form:
        key = _DOSAGE_FORM_ALIASES.get(form.casefold())
        if key is None:
            return None, [], f"Dori shakli noto'g'ri: {form}"
        fields["dosage_form"] = key

    strength = _cell(row, "Doza")
    if strength:
        if len(strength) > 100:
            return None, [], "Doza 100 belgidan oshmasligi kerak"
        fields["strength"] = strength

    pack = _cell(row, "Qadoqdagi soni")
    if pack:
        try:
            pack_dec = Decimal(pack.replace(" ", "").replace(",", "."))
            if pack_dec != pack_dec.to_integral_value() or pack_dec < 1:
                raise ValueError
            fields["pack_qty"] = int(pack_dec)
        except Exception:
            return None, [], f"Qadoqdagi soni noto'g'ri (butun son >= 1 kerak): {pack}"

    for col, field, max_len in (
        ("Ishlab chiqaruvchi", "manufacturer", 200), ("Mamlakat", "country", 100), ("Ro'yxat raqami", "reg_number", 100),
    ):
        val = _cell(row, col)
        if val:
            if len(val) > max_len:
                return None, [], f"'{col}' {max_len} belgidan oshmasligi kerak"
            fields[field] = val

    rx = _cell(row, "Retseptli")
    if rx:
        low = rx.casefold()
        if low in _YES:
            fields["is_rx"] = True
        elif low in _NO:
            fields["is_rx"] = False
        else:
            return None, [], f"Retseptli qiymati noto'g'ri (ha/yo'q kerak): {rx}"

    ctrl = _cell(row, "Nazorat toifasi")
    if ctrl:
        key = _CONTROL_ALIASES.get(ctrl.casefold())
        if key is None:
            return None, [], f"Nazorat toifasi noto'g'ri: {ctrl}"
        fields["control_class"] = key

    atc = _cell(row, "ATX kodi").replace(" ", "").upper()
    if atc:
        if len(atc) > 20:
            return None, [], "ATX kodi 20 belgidan oshmasligi kerak"
        fields["atc_code"] = atc

    seen: set = set()
    for part in _cell(row, "Modda").replace(";", ",").split(","):
        nm = " ".join(part.split())
        if nm and nm.casefold() not in seen:
            if len(nm) > 200:
                return None, [], "Modda nomi 200 belgidan oshmasligi kerak"
            seen.add(nm.casefold())
            names.append(nm)

    if not fields and not names:
        return None, [], None
    return fields, names, None


def _num_cell(row: dict, col: str):
    """Katak -> Decimal (probel/vergul tozalanadi); bo'sh katak -> None; noto'g'ri -> ValueError."""
    raw = _cell(row, col)
    if not raw:
        return None
    try:
        val = Decimal(raw.replace(" ", "").replace(",", "."))
    except Exception:
        raise ValueError(f"'{col}' qiymati noto'g'ri: {raw}")
    if not val.is_finite():
        raise ValueError(f"'{col}' qiymati noto'g'ri: {raw}")
    return val


def _int_cell(row: dict, col: str):
    """Katak -> butun son >= 1 (yoki bo'sh bo'lsa None)."""
    val = _num_cell(row, col)
    if val is None:
        return None
    if val != val.to_integral_value() or val < 1:
        raise ValueError(f"'{col}' butun son (>= 1) bo'lishi kerak: {_cell(row, col)}")
    return int(val)


def _divide_price(total: Decimal, parts: int, step) -> Decimal:
    """P.1: narxni `parts` ga bo'ladi; bo'linmasa `price_round` qadamiga YUQORIGA yaxlitlaydi
    (qadam 0 bo'lsa 2 xonagacha). 100 000 / 5 = 20 000 (aniq); 100 000 / 3 = 33 333,33 -> 33 400."""
    from decimal import ROUND_CEILING
    q = Decimal(total) / Decimal(parts)
    if q == q.to_integral_value() and (Decimal(total) % Decimal(parts)) == 0:
        return q.to_integral_value()
    step = Decimal(int(step or 0))
    if step > 0:
        return (q / step).to_integral_value(rounding=ROUND_CEILING) * step
    return q.quantize(Decimal("0.01"), rounding=ROUND_CEILING)


def _parse_date_cell(raw):
    """Excel sanasi: YYYY-MM-DD, DD.MM.YYYY, DD/MM/YYYY, DD-MM-YYYY, MM.YYYY / MM/YYYY (oyning oxirgi kuni),
    Excel seriya raqami. Noto'g'ri bo'lsa ValueError."""
    from calendar import monthrange
    from datetime import date, datetime, timedelta
    import re
    if isinstance(raw, datetime):
        return raw.date()
    if isinstance(raw, date):
        return raw
    text = str(raw).replace("\xa0", " ").strip()
    if not text:
        return None
    text = text.split("T")[0] if re.match(r"^\d{4}-\d{2}-\d{2}T", text) else text
    text = text.split(" ")[0] if re.match(r"^\d{1,4}[./-]\d{1,2}[./-]\d{2,4} ", text) else text   # vaqt qismi
    try:
        m = re.match(r"^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$", text)          # 2027-12-31, 2027.12.31, 2027/12/31
        if m:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        # 31.12.2027, 31/12/27; P.6: ikki xonali yil (20YY) va AQSh tartibi (12/31/2027 — ikkinchi son > 12 bo'lsa)
        m = re.match(r"^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$", text)
        if m:
            a, b, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
            y = 2000 + y if y < 100 else y
            day, mo = (b, a) if b > 12 >= a else (a, b)
            return date(y, mo, day)
        m = re.match(r"^(\d{1,2})[./-](\d{4})$", text)                         # 12.2027 -> oyning oxirgi kuni
        if m:
            y, mo = int(m.group(2)), int(m.group(1))
            return date(y, mo, monthrange(y, mo)[1])
        m = re.match(r"^(\d{4})[./-](\d{1,2})$", text)                         # 2027-12 -> oyning oxirgi kuni
        if m:
            y, mo = int(m.group(1)), int(m.group(2))
            return date(y, mo, monthrange(y, mo)[1])
        if re.match(r"^\d{5}(\.\d+)?$", text):
            return date(1899, 12, 30) + timedelta(days=int(float(text)))
    except ValueError:
        pass
    raise ValueError(f"Yaroqlilik muddati noto'g'ri sana: {text}")


def _parse_pack_row(row: dict, price_round):
    """P.1: qatordagi qadoq va seriya ustunlarini tekshiradi.
    Qaytaradi: {"units": [..] | None, "unit_price": Decimal | None, "lot": str | None, "expiry": date | None,
    "big_price": Decimal | None, "top_ratio": int | None}, xato_matni.
    units — products._clean_units natijasi (None = qadoq ustunlari to'ldirilmagan, tegilmaydi); top_ratio — eng katta nisbat.
    Hisob: o'rta nisbat = dona soni; katta nisbat = o'rta soni x dona soni; o'rta narx = katta narx / o'rtalar soni;
    dona narxi = o'rta narx / donalar soni (o'rta qadoq bo'lmasa: katta narx / katta qadoqdagi dona soni).
    P.4: son berilib qadoq nomi bo'sh bo'lsa — "quti" / "blister"; faqat "Katta qadoq narxi" berilsa (qadoq sonlari va
    nomlarisiz) — qadoqsiz dori: narx 1 dona uchun (mavjud mahsulotda — uning qadog'i bo'yicha, `_reprice_existing`)."""
    from fastapi import HTTPException
    from app.routers.products import _clean_units
    from app.schemas.product import ProductUnitIn
    res = {"units": None, "unit_price": None, "lot": None, "expiry": None, "big_price": None, "top_ratio": None,
           "mfg": None}
    try:
        lot = _cell(row, "Seriya")
        if len(lot) > 100:
            return res, "Seriya 100 belgidan oshmasligi kerak"
        res["lot"] = lot or None
        res["expiry"] = _parse_date_cell(row.get("Yaroqlilik muddati")) if _cell(row, "Yaroqlilik muddati") else None
        if _cell(row, "Ishlab chiqarilgan sana"):   # P.5: ixtiyoriy
            try:
                res["mfg"] = _parse_date_cell(row.get("Ishlab chiqarilgan sana"))
            except ValueError:
                return res, f"Ishlab chiqarilgan sana noto'g'ri: {_cell(row, 'Ishlab chiqarilgan sana')}"
            if res["expiry"] is not None and res["mfg"] >= res["expiry"]:
                return res, "Ishlab chiqarilgan sana yaroqlilik muddatidan oldin bo'lishi kerak"

        big_name = " ".join(_cell(row, "Katta qadoq nomi").split())
        mid_name = " ".join(_cell(row, "O'rta qadoq nomi").split())
        big_price = _num_cell(row, "Katta qadoq narxi")
        mid_cnt = _int_cell(row, "Katta qadoqdagi o'rta qadoq soni")
        pcs = _int_cell(row, "O'rta qadoqdagi dona soni")
        if big_price is not None and big_price < 0:
            return res, "Katta qadoq narxi manfiy bo'lishi mumkin emas"
        res["big_price"] = big_price
        if not (big_name or mid_name or mid_cnt or pcs):
            if big_price is not None:
                res["unit_price"] = big_price   # qadoqsiz: narx 1 dona uchun
            return res, None
        if not mid_name and mid_cnt and pcs:
            mid_name = DEFAULT_MID_NAME
        if not big_name and ((mid_name and mid_cnt) or (not mid_name and (mid_cnt or pcs))):
            big_name = DEFAULT_BIG_NAME

        units: list = []
        unit_price = None
        if mid_name:
            if pcs is None:
                return res, "O'rta qadoqdagi dona soni kiritilmagan"
            mid_unit = {"name": mid_name, "ratio": pcs, "sale_price": None}
            units.append(mid_unit)
            if big_name:
                if mid_cnt is None:
                    return res, "Katta qadoqdagi o'rta qadoq soni kiritilmagan"
                units.append({"name": big_name, "ratio": mid_cnt * pcs, "sale_price": big_price})
                if big_price is not None:
                    mid_price = _divide_price(big_price, mid_cnt, price_round)
                    mid_unit["sale_price"] = mid_price
                    unit_price = _divide_price(mid_price, pcs, price_round)
            elif big_price is not None:
                return res, "Katta qadoqdagi o'rta qadoq soni kiritilmagan"
        else:
            if not big_name:
                return res, "Katta qadoq nomi kiritilmagan"
            if mid_cnt and pcs:
                return res, "O'rta qadoq nomi kiritilmagan"
            count = mid_cnt or pcs
            if not count:
                return res, "Qadoqdagi dona soni kiritilmagan"
            units.append({"name": big_name, "ratio": count, "sale_price": big_price})
            if big_price is not None:
                unit_price = _divide_price(big_price, count, price_round)
        res["units"] = _clean_units([ProductUnitIn(**u) for u in units])
        res["unit_price"] = unit_price
        res["top_ratio"] = res["units"][-1]["ratio"] if res["units"] else None
    except ValueError as e:
        return res, str(e)
    except HTTPException as e:
        return res, str(e.detail)
    return res, None


def _fill_missing_batch_dates(db: Session, product_id: int, pack: dict) -> int:
    """P.8: mavjud dorining qoldig'i bor, muddati yo'q (avval sanasiz kiritilgan) partiyalariga Excel'dagi yaroqlilik
    muddati, ishlab chiqarilgan sana va seriya yoziladi. Muddati bor partiyalarga tegilmaydi — faqat muddati aynan
    Excel'dagidek bo'lsa, bo'sh ishlab chiqarilgan sanasi to'ldiriladi. Yangilangan partiyalar soni."""
    from app.models.batch import Batch
    n = 0
    for b in db.query(Batch).filter(Batch.product_id == product_id, Batch.quantity > 0).all():
        exp_d = b.expiry_date.date() if b.expiry_date is not None else None
        if exp_d is None and pack["expiry"] is not None:
            b.expiry_date = datetime.combine(pack["expiry"], datetime.min.time())
            if pack["lot"]:
                b.lot_number = pack["lot"][:100]
            if pack["mfg"] is not None and b.manufacture_date is None:
                b.manufacture_date = datetime.combine(pack["mfg"], datetime.min.time())
            n += 1
        elif exp_d is not None and exp_d == pack["expiry"] and pack["mfg"] is not None and b.manufacture_date is None:
            b.manufacture_date = datetime.combine(pack["mfg"], datetime.min.time())
            n += 1
    return n


def _parse_pharmacy_extra(row: dict):
    """P.4: MXIK (faqat raqam, <= 20), eng katta qadoq tan narxi va qoldig'i. (natija, xato_matni).
    P.14: MXIK majburiy emas — noto'g'ri qiymat qatorni to'xtatmaydi (`mxik_bad`: saqlanmaydi, ogohlantirish)."""
    res = {"mxik": None, "box_cost": None, "box_stock": None, "mxik_bad": None}
    raw = _cell(row, "MXIK")
    mxik = raw.replace(" ", "")
    if mxik:
        if not mxik.isdigit() or len(mxik) > 20:
            res["mxik_bad"] = raw
        else:
            res["mxik"] = mxik
    try:
        res["box_cost"] = _num_cell(row, "Katta qadoq tan narxi")
        res["box_stock"] = _num_cell(row, "Qoldiq (katta qadoq)")
    except ValueError as e:
        return res, str(e)
    if res["box_cost"] is not None and res["box_cost"] < 0:
        return res, "Katta qadoq tan narxi manfiy bo'lishi mumkin emas"
    # P.14: manfiy qoldiq (eksportdagi minus qoldiq) xato emas: mavjud doriga — taqqoslanadi, yangisiga — yozilmaydi
    return res, None


def _per_unit(total: Decimal, ratio) -> Decimal:
    """P.4: eng katta qadoq tan narxi -> 1 dona tan narxi (4 xonagacha)."""
    return (Decimal(total) / Decimal(int(ratio or 1))).quantize(Decimal("0.0001"))


def _box_to_units(box: Decimal, ratio) -> Decimal:
    """Quti soni -> dona. Eksport quti sonini 3 xonagacha yaxlitlaydi (23 dona / 30 = 0.767): yaxlitlash xatosi
    ichidagi qiymat butun donaga qaytariladi (0.767 * 30 = 23.01 -> 23), aks holda qayta importda 0.01 dona kirim bo'lardi."""
    r = Decimal(int(ratio or 1))
    units = Decimal(box) * r
    whole = units.to_integral_value()
    return whole if abs(units - whole) <= Decimal("0.0005") * r else units


def _existing_units(db: Session, company_id, product_id: int) -> list:
    """P.4: mahsulotning mavjud qadoq birliklari (ratio o'sish tartibida) `_clean_units` ko'rinishida."""
    from app.models.product_units import ProductUnit
    return [{"name": u.name, "ratio": int(u.ratio), "sale_price": u.sale_price, "barcode": u.barcode}
            for u in db.query(ProductUnit).filter(
                ProductUnit.company_id == company_id, ProductUnit.product_id == product_id,
            ).order_by(ProductUnit.ratio).all()]


def _reprice_existing(ex_units: list, big_price: Decimal, step):
    """P.4: mavjud tuzilma (quti yoki quti + blister) saqlanib, yangi katta qadoq narxidan blister va dona narxi
    qayta hisoblanadi: (units, unit_price). Murakkab tuzilmada (None, None) — narxlar tegilmaydi."""
    big = ex_units[-1]
    if len(ex_units) == 1:
        return [{**big, "sale_price": big_price}], _divide_price(big_price, big["ratio"], step)
    mid = ex_units[0]
    if len(ex_units) == 2 and big["ratio"] % mid["ratio"] == 0:
        mid_price = _divide_price(big_price, big["ratio"] // mid["ratio"], step)
        return ([{**mid, "sale_price": mid_price}, {**big, "sale_price": big_price}],
                _divide_price(mid_price, mid["ratio"], step))
    return None, None


def _catalog_mxik_map(db: Session, rows: List[dict]) -> dict:
    """P.4: MXIK ustuni bo'sh qatorlar uchun shtrix-kod -> MXIK (mahalliy tovarlar katalogi, bitta so'rov to'plami).
    Katalog ishlamasa import to'xtamaydi (savepoint)."""
    from app.models.tovarlar_catalog import TovarlarCatalog
    codes = sorted({_split_barcodes(r.get("Barkod"))[0] for r in rows
                    if _split_barcodes(r.get("Barkod")) and not _cell(r, "MXIK")})
    out: dict = {}
    if not codes:
        return out
    sp = db.begin_nested()
    try:
        for i in range(0, len(codes), 1000):
            for bc, code in db.query(TovarlarCatalog.barcode, TovarlarCatalog.mxik_code).filter(
                TovarlarCatalog.barcode.in_(codes[i:i + 1000])
            ).all():
                if code and len(str(code)) <= 20:
                    out[bc] = str(code)
        sp.commit()
    except Exception:
        sp.rollback()
    return out


def _stamp_initial_batch(db: Session, product_id: int, warehouse_id, lot, manufacture=None) -> None:
    """P.1: receive_stock yaratgan boshlang'ich Batch'ga seriya raqamini (P.5: va ishlab chiqarilgan sanani) yozadi
    (receive_stock ularni qabul qilmaydi). Seriya bo'sh bo'lsa avtomatik nomi qoladi."""
    from app.models.batch import Batch
    batch = db.query(Batch).filter(
        Batch.product_id == product_id, Batch.warehouse_id == warehouse_id,
    ).order_by(Batch.id.desc()).first()
    if batch is not None:
        if lot:
            batch.lot_number = lot[:100]
        if manufacture is not None:
            batch.manufacture_date = (datetime.combine(manufacture, datetime.min.time())
                                      if not isinstance(manufacture, datetime) else manufacture)


# ── P.12: bir nechta shtrix-kod va partiya (seriya, yaroqlilik muddati, ishlab chiqarilgan sana) ──────────────
# Eksport: mahsulotning barcha shtrix-kodlari bitta katakda vergul bilan; dorixonada 2+ partiyali dori — har partiya
# alohida qator (qoldig'i, seriyasi, sanalari va ombori bilan). Import shu ko'rinishni qayta o'qiydi.
LOT_ROW_KEYS = ("Seriya", "Yaroqlilik muddati", "Ishlab chiqarilgan sana", "Qoldiq (katta qadoq)", "Qoldiq", "Ombor")


def _split_barcodes(raw) -> list:
    """Katakdagi shtrix-kodlar: "A, B; C" -> ["A", "B", "C"] (takrorsiz, tartib saqlanadi, har biri 50 belgigacha)."""
    out: list = []
    for part in re.split(r"[,;\r\n]+", "" if raw is None else str(raw)):
        code = part.replace("\xa0", " ").strip()[:50]
        if code and code not in out:
            out.append(code)
    return out


def _extra_barcodes(product) -> list:
    """Product.extra_barcodes (JSON matn) -> ro'yxat; bo'sh yoki buzilgan qiymat -> []."""
    raw = getattr(product, "extra_barcodes", None)
    if not raw:
        return []
    try:
        val = json.loads(raw) if isinstance(raw, str) else raw
    except Exception:
        return []
    return [str(x).strip() for x in val if str(x).strip()] if isinstance(val, list) else []


def _merge_barcodes(product, codes: list, owner_of, warnings: list, row_num, label) -> None:
    """Yangilashda fayldagi shtrix-kodlar: asosiy kod ular orasida bo'lsa o'zgarmaydi, aks holda birinchi kod asosiy
    bo'ladi (avvalgidek); qolganlari qo'shimcha kodlarga QO'SHILADI (borlari o'chirilmaydi). Boshqa mahsulotniki
    bo'lgan kod qo'shilmaydi — ogohlantirish."""
    free = [c for c in codes if owner_of(c) in (None, product)]
    taken = [c for c in codes if c not in free]
    if taken:
        warnings.append({"row": row_num, "name": label,
                         "warning": f"Shtrix-kod boshqa mahsulotda bor, qo'shilmadi: {', '.join(taken)}"})
    if not free:
        return
    extras = _extra_barcodes(product)
    main = (product.barcode or "").strip()
    if main not in free:
        main = free[0]
        product.barcode = main
    for c in free:
        if c != main and c not in extras:
            extras.append(c)
    extras = [c for c in extras if c != main]
    product.extra_barcodes = json.dumps(extras) if extras else None


def _group_key(row: dict):
    """Bitta mahsulot qatorlari kaliti: nomi; nomsiz bo'lsa birinchi shtrix-kodi (frontend `pharmaRowKey` bilan bir xil)."""
    name = str(row.get("Nomi") or "").strip()
    if name:
        return ("n", name)
    codes = _split_barcodes(row.get("Barkod"))
    return ("b", codes[0]) if codes else None


def _group_lot_rows(rows: List[dict]) -> List[dict]:
    """Dorixona: bir xil dori bir necha qatorda — har qator alohida partiya. Guruh bitta qatorga birlashadi: mahsulot
    ustunlari — birinchi to'ldirilgan qiymat, shtrix-kodlar — barchasi, partiya ustunlari (seriya, muddat, ishlab
    chiqarilgan sana, qoldiq, ombor) — `__lots`. Bitta qatorli dori avvalgidek (o'zgarishsiz) qoladi."""
    groups: dict = {}
    order: list = []
    for row in rows:
        key = _group_key(row)
        if key is not None and key in groups:
            groups[key].append(row)
            continue
        grp = [row]
        order.append(grp)
        if key is not None:
            groups[key] = grp
    out: list = []
    for grp in order:
        if len(grp) == 1:
            out.append(grp[0])
            continue
        merged = {k: v for k, v in grp[0].items() if k not in LOT_ROW_KEYS or k == "Ombor"}
        for r in grp[1:]:
            for k, v in r.items():
                if k in LOT_ROW_KEYS or k == "__row_index":
                    continue
                if not _cell(merged, k) and str(v if v is not None else "").strip():
                    merged[k] = v
        codes: list = []
        for r in grp:
            codes += [c for c in _split_barcodes(r.get("Barkod")) if c not in codes]
        if codes:
            merged["Barkod"] = ", ".join(codes)
        merged["__lots"] = [{**{k: r.get(k) for k in LOT_ROW_KEYS}, "__row_index": r.get("__row_index")} for r in grp]
        out.append(merged)
    return out


def _expiry_warn(expiry, today, warnings: list, row_num, label, where: str = "") -> None:
    """P.14: dorixona importida muddatsiz / muddati o'tgan qoldiq rad etilmaydi. Muddatsiz tovar (muddati yo'q
    tovarlar ham bor) — oddiy holat, ogohlantirishsiz; muddati o'tgani — ogohlantirish."""
    pre = f"{where}: " if where else ""
    if expiry is not None and expiry <= today:
        warnings.append({"row": row_num, "name": label,
                         "warning": f"{pre}Muddati o'tgan partiya ({expiry.isoformat()}) — qoldiq yozildi"})


def _parse_lot_rows(lots: list):
    """`__lots` -> ([{lot, expiry, mfg, box, units, wh_raw, row}], xato_matni). Xato matnida Excel qator raqami."""
    out: list = []
    for raw in lots:
        where = f"{raw.get('__row_index')}-qator"
        lot = _cell(raw, "Seriya")
        if len(lot) > 100:
            return None, f"{where}: Seriya 100 belgidan oshmasligi kerak"
        try:
            expiry = _parse_date_cell(raw.get("Yaroqlilik muddati")) if _cell(raw, "Yaroqlilik muddati") else None
            box = _num_cell(raw, "Qoldiq (katta qadoq)")
            units = _num_cell(raw, "Qoldiq")
        except ValueError as e:
            return None, f"{where}: {e}"
        mfg = None
        if _cell(raw, "Ishlab chiqarilgan sana"):
            try:
                mfg = _parse_date_cell(raw.get("Ishlab chiqarilgan sana"))
            except ValueError:
                return None, f"{where}: Ishlab chiqarilgan sana noto'g'ri: {_cell(raw, 'Ishlab chiqarilgan sana')}"
            if expiry is not None and mfg >= expiry:
                return None, f"{where}: Ishlab chiqarilgan sana yaroqlilik muddatidan oldin bo'lishi kerak"
        if (box is not None and box < 0) or (units is not None and units < 0):
            return None, f"{where}: Qoldiq manfiy bo'lishi mumkin emas"
        out.append({"lot": lot or None, "expiry": expiry, "mfg": mfg, "box": box, "units": units,
                    "wh_raw": _cell(raw, "Ombor"), "row": raw.get("__row_index")})
    return out, None


def _lot_qty(lot: dict, top):
    """Partiya qoldig'i asosiy birlikda: "Qoldiq" (dona) berilsa — u, aks holda quti soni * qutidagi dona soni."""
    if lot["units"] is not None:
        return lot["units"]
    if lot["box"] is not None:
        return _box_to_units(lot["box"], top)
    return None


def _apply_lots_existing(db: Session, product: Product, lots: list, top, user: User, company_id,
                         warnings: list, label) -> None:
    """P.12: mavjud dorining partiyalari fayldagi qatorlar bo'yicha (har qator — bitta partiya, qator savepoint'i ichida):
    - kalit: ombor + yaroqlilik muddati + seriya (seriya bo'sh bo'lsa — shu muddatli qolgan partiyalar);
    - fayldagi qoldiq ko'p bo'lsa farq: avval shu ombordagi muddatsiz (avval sanasiz kiritilgan) qoldiqqa sana yoziladi
      (P.8 kabi, qoldiq o'zgarmaydi), qolgani mavjud faol partiyaga yoki yangi partiya bo'lib kirim qilinadi;
    - kam bo'lsa kamaytirilmaydi (inventarizatsiya) — ogohlantirish; faylda yo'q partiyalarga tegilmaydi."""
    from app.models.batch import Batch
    from app.services.batch_allocator import tashkent_today
    today = tashkent_today()
    want: dict = {}
    for lt in lots:
        qty = _lot_qty(lt, top)
        if qty is None or qty <= 0:
            continue
        where = f"{lt['row']}-qator"
        if lt["wh_err"] or lt["wh_id"] is None:
            warnings.append({"row": lt["row"], "name": label,
                             "warning": f"{where}: qoldiq qo'shilmadi — {lt['wh_err'] or 'ombor aniqlanmadi'}"})
            continue
        w = want.setdefault((lt["wh_id"], lt["expiry"], lt["lot"]), {"qty": Decimal("0"), "mfg": None, "row": lt["row"]})
        w["qty"] += qty
        w["mfg"] = w["mfg"] or lt["mfg"]
    if not want:
        return
    batches = db.query(Batch).filter(
        Batch.product_id == product.id, Batch.variant_id.is_(None), Batch.quantity > 0,
        Batch.warehouse_id.in_(list({k[0] for k in want})),
    ).order_by(Batch.id).all()

    def _day(b):
        return b.expiry_date.date() if b.expiry_date is not None else None

    claimed: set = set()
    # avval seriyali kalitlar (aniq moslik), keyin seriyasizlar — shu muddatli qolgan partiyalar
    # P.14: muddatsiz (exp None) kalit — muddatsiz partiyalar bilan moslanadi
    for (wh_id, exp, lot), w in sorted(want.items(), key=lambda kv: (kv[0][2] is None, kv[0][1] is None,
                                                                     kv[0][1] or date.min)):
        match = [b for b in batches if b.id not in claimed and b.warehouse_id == wh_id and _day(b) == exp
                 and (lot is None or (b.lot_number or "").strip() == lot)]
        claimed.update(b.id for b in match)
        need = w["qty"] - sum((Decimal(str(b.quantity or 0)) for b in match), Decimal("0"))
        exp_dt = datetime.combine(exp, datetime.min.time()) if exp is not None else None
        mfg_dt = datetime.combine(w["mfg"], datetime.min.time()) if w["mfg"] else None
        if need < 0:
            warnings.append({"row": w["row"], "name": label,
                             "warning": f"{w['row']}-qator: qoldiq kamaytirilmadi — dorixonada qoldiqni kamaytirish "
                                        f"partiyalar bo'yicha Inventarizatsiya orqali qilinadi"})
        for b in [x for x in batches if x.id not in claimed and x.warehouse_id == wh_id and x.expiry_date is None]:
            if need <= 0 or exp is None:
                break
            have = Decimal(str(b.quantity or 0))
            if have <= need:
                b.expiry_date = exp_dt
                if lot:
                    b.lot_number = lot[:100]
                if mfg_dt is not None and b.manufacture_date is None:
                    b.manufacture_date = mfg_dt
                claimed.add(b.id)
                need -= have
            else:   # muddatsiz partiya bo'linadi: kerakli qismi shu muddat bilan alohida partiya
                b.quantity = have - need
                db.add(Batch(
                    product_id=product.id, variant_id=None, warehouse_id=wh_id,
                    lot_number=(lot or b.lot_number or "manual")[:100], manufacture_date=mfg_dt, expiry_date=exp_dt,
                    initial_quantity=need, quantity=need, purchase_price=b.purchase_price,
                    company_id=b.company_id or company_id, status=b.status,
                ))
                need = Decimal("0")
        if need > 0:
            _expiry_warn(exp, today, warnings, w["row"], label, f"{w['row']}-qator")
            target = next((b for b in reversed(match) if b.status in (None, "active")), None)
            if target is None:
                receive_stock(
                    db, product.id, need, user.id, reason="Excel import", reference_type="product_import",
                    reference_id=None, warehouse_id=wh_id, purchase_price=product.cost_price,
                    company_id=company_id, expiry_date=exp_dt,
                )
                db.flush()
                _stamp_initial_batch(db, product.id, wh_id, lot, w["mfg"])
            else:
                stock = get_or_create_stock(db, product.id, wh_id, None)
                before = Decimal(str(stock.quantity or 0))
                stock.quantity = before + need
                db.add(StockMovement(
                    product_id=product.id, variant_id=None, warehouse_id=wh_id, type=MovementType.IN,
                    qty_before=before, qty_after=before + need, quantity=need,
                    reference_type="product_import", reference_id=None, user_id=user.id, reason="Excel import",
                ))
                target.quantity = Decimal(str(target.quantity or 0)) + need
                target.initial_quantity = Decimal(str(target.initial_quantity or 0)) + need
        if mfg_dt is not None:
            for b in match:
                if b.manufacture_date is None:
                    b.manufacture_date = mfg_dt


class _SubstanceResolver:
    """Modda nomi -> id. Umumiy (company_id NULL) va o'z korxonasi moddalari (uz/ru/lotin nomi bo'yicha,
    harf registrisiz); topilmasa korxona yozuvi sifatida yaratiladi. Yangi yozuvlar keshga FAQAT qator
    savepoint'i muvaffaqiyatli tugagach qo'shiladi (`commit_new`) - qator bekor bo'lsa kesh toza qoladi."""

    def __init__(self, db: Session, company_id):
        from sqlalchemy import or_
        from app.models.product_pharma import PharmaSubstance
        self.db = db
        self.company_id = company_id
        self.by_name: dict = {}
        rows = db.query(PharmaSubstance).filter(
            or_(PharmaSubstance.company_id.is_(None), PharmaSubstance.company_id == company_id)
        ).order_by(PharmaSubstance.company_id.isnot(None), PharmaSubstance.id).all()   # umumiy yozuv birinchi
        for s in rows:
            for nm in (s.name_uz, s.name_ru, s.name_lat):
                if nm:
                    self.by_name.setdefault(nm.strip().casefold(), s.id)
        self._new: dict = {}

    def resolve(self, names: list) -> list:
        """Qator savepoint'i ichida chaqiriladi: id'lar ro'yxati (tartib saqlanadi, takrorsiz)."""
        from app.models.product_pharma import PharmaSubstance
        self._new = {}
        ids: list = []
        for nm in names:
            key = nm.casefold()
            sid = self.by_name.get(key) or self._new.get(key)
            if sid is None:
                sub = PharmaSubstance(company_id=self.company_id, name_uz=nm)
                self.db.add(sub)
                self.db.flush()
                sid = sub.id
                self._new[key] = sid
            if sid not in ids:
                ids.append(sid)
        return ids

    def commit_new(self) -> None:
        self.by_name.update(self._new)
        self._new = {}

    def discard_new(self) -> None:
        self._new = {}


def _apply_pharma(db: Session, resolver: "_SubstanceResolver", company_id, product_id: int, fields: dict, names: list) -> None:
    """Qator savepoint'i ichida: dori blokini saqlaydi (faqat berilgan maydonlar), modda berilsa to'liq almashtiradi."""
    from app.routers.products import _save_pharma
    from app.schemas.product import PharmaIn
    data = dict(fields)
    if names:
        data["substance_ids"] = resolver.resolve(names)
    _save_pharma(db, company_id, product_id, PharmaIn(**data))


def _resolve_target_warehouse(db: Session, current_user: User, warehouse_id: Optional[int]):
    """So'rov parametridagi (yoki joriy filialning default) omborni aniqlaydi (T1.5).

    `warehouse_id` berilgan, lekin korxonada topilmasa - 400 (hech qachon jimgina boshqa omborga
    yozilmaydi), filial ruxsati yo'q bo'lsa - 403. Berilmagan va aniqlanmasa - `None`."""
    from app.models.warehouse import Warehouse
    from app.services.warehouse_resolver import resolve_warehouse
    try:
        _wid = resolve_warehouse(
            db, current_user.company_id, requested_id=warehouse_id, purpose="receive", user=current_user,
        )
        return db.query(Warehouse).filter(Warehouse.id == _wid).first()
    except HTTPException as e:
        if warehouse_id:
            # Tanlangan ombor topilmasa 400 (MODEL-24), filial ruxsati yo'q bo'lsa 403
            if e.status_code == 404:
                raise HTTPException(status_code=400, detail="Tanlangan ombor topilmadi")
            raise
        # Ombor aniqlanmadi - faqat qoldiqli satrlar xato bo'ladi (har satr uchun)
        return None


def _resolve_row_wh(resolver, raw, fallback_id, fallback_name, lenient, missing: set, warnings: list, row_num, label):
    """"Ombor" nomi -> (id, xato). P.14 (dorixona): korxonada bunday nomli ombor yo'q bo'lsa (boshqa korxona yoki
    bazadan olingan fayl) — qoldiq tanlangan omborga yoziladi, ogohlantirish bir marta. Ruxsat yo'q yoki nom bir nechta
    omborda bo'lsa — avvalgidek xato."""
    wid, err = resolver.resolve(raw)
    if err and lenient and fallback_id is not None and wid is None and resolver.missing(raw):
        key = str(raw).strip().casefold()
        if key not in missing:
            missing.add(key)
            warnings.append({"row": row_num, "name": label,
                             "warning": f"Ombor topilmadi: {str(raw).strip()} — qoldiq tanlangan omborga "
                                        f"({fallback_name or fallback_id}) yozildi"})
        return fallback_id, None
    return wid, err


class _RowWarehouseResolver:
    """"Ombor" ustuni (nom) -> ombor id. Faqat korxonaning faol omborlari; filialli (non-admin) xodim
    uchun faqat o'z filiallari omborlari. Natija keshlanadi: (ombor_id, xato_matni)."""

    def __init__(self, db: Session, current_user: User, default_wh=None):
        from app.core.branch_context import effective_branch_ids
        from app.models.warehouse import Warehouse
        from app.services.tenant_guards import BRANCH_FREE_ROLES
        self.default_wh = default_wh
        self.by_name: dict = {}
        for w in db.query(Warehouse).filter(
            Warehouse.company_id == current_user.company_id, Warehouse.is_active.isnot(False),
        ).order_by(Warehouse.id).all():
            self.by_name.setdefault((w.name or "").strip().casefold(), []).append(w)
        self.allowed = frozenset() if current_user.role in BRANCH_FREE_ROLES \
            else effective_branch_ids(db, current_user)
        self.cache: dict = {}
        self.names = {w.id: w.name for ws in self.by_name.values() for w in ws}

    def missing(self, raw) -> bool:
        """Korxonada bunday nomli faol ombor umuman yo'q."""
        return str(raw or "").replace("\xa0", " ").strip().casefold() not in self.by_name

    def name_of(self, wh_id):
        return self.names.get(wh_id)

    def resolve(self, raw):
        name = str(raw or "").replace("\xa0", " ").strip()
        key = name.casefold()
        if key in self.cache:
            return self.cache[key]
        cands = self.by_name.get(key, [])
        if not cands:
            res = (None, f"Ombor topilmadi: {name}")
        else:
            if self.allowed:
                cands = [w for w in cands if w.branch_id in self.allowed]
            if not cands:
                res = (None, f"Bu omborga import qilish uchun ruxsat yo'q: {name}")
            elif len(cands) > 1:
                dw = self.default_wh
                pick = next((w for w in cands if dw is not None and w.id == dw.id), None)
                res = (pick.id, None) if pick else (None, f"Ombor nomi bir nechta: {name} - omborni aniqlashtiring")
            else:
                res = (cands[0].id, None)
        self.cache[key] = res
        return res


@router.post("/bulk-check")
def bulk_check_products(
    rows: List[dict],
    search_by_sku: bool = Query(False),
    warehouse_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*WRITE_ROLES)),
):
    """Import oldidan tekshiruv: `{found_count, new_count, stock_will_change}`.

    `stock_will_change` - mavjud mahsulotlardan nechtasining tanlangan (yoki qatordagi "Ombor") ombor
    qoldig'i Excel'dagi "Qoldiq" ga o'zgarishi."""
    target_wh = _resolve_target_warehouse(db, current_user, warehouse_id)   # 400/403 noto'g'ri ombor
    all_products = db.query(
        Product.id, Product.name, Product.barcode, Product.sku, Product.product_type, Product.extra_barcodes,
    ).filter(
        Product.is_deleted == False,
        Product.company_id == current_user.company_id,
    ).all()

    name_map = {p.name: p for p in all_products if p.name}
    barcode_map = {p.barcode: p for p in all_products if p.barcode}
    extra_map = {c: p for p in all_products for c in _extra_barcodes(p)}   # P.12: qo'shimcha shtrix-kodlar
    sku_map = {p.sku: p for p in all_products if p.sku}

    from app.services.pharmacy import pharmacy_context
    if pharmacy_context(db, current_user.company_id)[0]:
        rows = _group_lot_rows(rows)   # P.12: bitta dorining partiya qatorlari — bitta mahsulot

    found_count = 0
    new_count = 0
    found_rows: list = []   # (product, ombor_id, yangi_qoldiq)
    wh_resolver = None

    for row in rows:
        name = str(row.get("Nomi") or "").strip()
        codes = _split_barcodes(row.get("Barkod"))
        barcode = codes[0] if codes else ""
        sku_val = str(row.get("SKU") or "").strip() or None
        if sku_val and sku_val.lstrip("0") == "":
            sku_val = None

        if not name and not barcode:
            continue

        product = None
        if name and name in name_map:
            product = name_map[name]
        elif barcode and (barcode in barcode_map or barcode in extra_map):   # P.12: qo'shimcha kod ham
            product = barcode_map.get(barcode) or extra_map[barcode]
        elif search_by_sku and sku_val and sku_val in sku_map:
            product = sku_map[sku_val]

        if product is not None:
            found_count += 1
            if row.get("__lots"):
                continue   # partiyalar bo'yicha — umumiy qoldiq bilan solishtirilmaydi
            raw_stock = row.get("Qoldiq")
            if raw_stock is None or str(raw_stock).strip() == "":
                continue
            try:
                new_qty = Decimal(str(raw_stock).replace(" ", "").replace("\xa0", "").replace(",", ".").strip())
            except Exception:
                continue
            row_wh_id = target_wh.id if target_wh else None
            wh_raw = str(row.get("Ombor") or "").strip()
            if wh_raw:
                if wh_resolver is None:
                    wh_resolver = _RowWarehouseResolver(db, current_user, target_wh)
                row_wh_id = wh_resolver.resolve(wh_raw)[0]
            if row_wh_id is not None and product.product_type not in ("sell", "service"):
                found_rows.append((product, row_wh_id, new_qty))
        else:
            new_count += 1

    stock_will_change = 0
    if found_rows:
        pids = list({p.id for p, _, _ in found_rows})
        has_variants = {r[0] for r in db.query(ProductVariant.product_id).filter(
            ProductVariant.product_id.in_(pids)).all()}
        cur = {(r.product_id, r.warehouse_id): r.quantity for r in db.query(StockLevel).filter(
            StockLevel.product_id.in_(pids), StockLevel.variant_id.is_(None)).all()}
        for p, wh_id, new_qty in found_rows:
            if p.id in has_variants:
                continue
            if Decimal(str(cur.get((p.id, wh_id)) or 0)) != new_qty:
                stock_will_change += 1

    return {"found_count": found_count, "new_count": new_count, "stock_will_change": stock_will_change}

@router.post("/bulk-import")
def bulk_import_products(
    rows: List[dict],
    allow_update: bool = Query(False),
    search_by_sku: bool = Query(False),
    warehouse_id: int = Query(None),
    item_kind: Optional[str] = Query(None, description="Restoran: yangi mahsulotlar turi (ingredient, goods, dish, semi)"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*WRITE_ROLES)),
):
    """Excel fayldan ko'plab mahsulotlarni yuklash yoki yangilash.

    Har bir satr alohida savepoint bilan saqlanadi — bitta xato
    butun importni to'xtatmaydi.
    """
    from app.services.pharmacy import pharmacy_context
    from app.services.tariff_guard import check_product_limit
    # D2.2: dorixona rejimi faqat bir marta tekshiriladi; o'chiq korxonada dori ustunlari e'tiborsiz (avvalgidek)
    pharmacy_on, _ph_settings = pharmacy_context(db, current_user.company_id)
    if pharmacy_on:
        rows = _group_lot_rows(rows)   # P.12: bitta dorining partiya qatorlari — bitta mahsulot

    from app.routers.products import _restaurant_kind
    from app.services.restaurant_menu import NO_STOCK_KINDS
    rest_kind = _restaurant_kind(db, current_user.company_id, item_kind)   # restoran bo'lmasa None
    created = 0
    updated = 0
    errors: list = []
    
    # ── Omborni aniqlash (T1.5): tanlangan ombor (korxona/faollik/filial bo'yicha), aks holda
    # joriy filialning default ombori - korxonaning eng kichik id li ombori emas.
    # T4.5: qatordagi "Ombor" ustuni (nom) shu omborga nisbatan ustun ──
    warnings: list = []
    chosen_wh = _resolve_target_warehouse(db, current_user, warehouse_id)
    first_wh_id = chosen_wh.id if chosen_wh else None
    first_wh_name = chosen_wh.name if chosen_wh else None
    wh_resolver = _RowWarehouseResolver(db, current_user, chosen_wh)

    substance_resolver = _SubstanceResolver(db, current_user.company_id) if pharmacy_on else None
    catalog_mxik = _catalog_mxik_map(db, rows) if pharmacy_on else {}   # P.4

    # ── Bazadagi BARCHA (o'chirilmagan) mahsulotlarni yuklash ──────────
    all_products = db.query(Product).filter(
        Product.is_deleted == False,
        Product.company_id == current_user.company_id,
    ).all()

    # Kategoriyalarni nomi bo'yicha map qilish
    from app.models.category import Category
    all_cats = db.query(Category).filter(
        Category.company_id == current_user.company_id,
        Category.is_deleted == False
    ).all()
    cat_name_map = {c.name.strip().lower(): c.id for c in all_cats}

    # Identifikatsiya xaritalarini yaratish (nomlardagi probellarni tozalab olamiz)
    name_map    = {p.name.strip():    p for p in all_products if p.name}
    barcode_map = {p.barcode.strip(): p for p in all_products if p.barcode}
    sku_map     = {p.sku.strip():     p for p in all_products if p.sku}
    extra_map   = {c: p for p in all_products for c in _extra_barcodes(p)}   # P.12: qo'shimcha shtrix-kodlar

    def owner_of(code):
        return barcode_map.get(code) or extra_map.get(code)

    # Barcode uchun to'liq set (is_deleted=True bo'lganlar ham partial index ta'sir qilmaydi,
    # lekin xavfsizlik uchun faqat aktiv barcodes yetarli — partial index shunga qaratilgan)
    db_skus     = set(sku_map.keys())
    db_barcodes = set(barcode_map.keys())

    # shtrix-kodlar limiti: faqat korxonada hali yo'q kodlar hisoblanadi (P.14: eksport faylini qayta import qilish —
    # mavjud tovarlar yangi kod emas); P.12: bitta katakda bir nechta kod; kodsiz yangi tovarga kod yaratiladi
    new_codes: set = set()
    new_without_code = 0
    for r in rows:
        rc = _split_barcodes(r.get("Barkod"))
        if rc:
            new_codes.update(c for c in rc if not owner_of(c))
        elif str(r.get("Nomi") or "").strip() not in name_map:
            new_without_code += 1
    if new_codes or new_without_code:
        check_product_limit(db, current_user.company_id, count_to_add=len(new_codes) + new_without_code)
    # Xuddi shu sessiyada qo'shilgan yangilar uchun to'plamlar
    session_skus:     set = set()
    session_barcodes: set = set()

    for idx, row in enumerate(rows):
        row_num = row.get("__row_index", idx + 2)
        name             = str(row.get("Nomi") or "").strip()
        codes            = _split_barcodes(row.get("Barkod"))   # P.12: "A, B" — asosiy va qo'shimcha kodlar
        barcode          = codes[0] if codes else ""
        product_code_val = str(row.get("Kod") or "").strip() or None
        sku_val          = str(row.get("SKU") or "").strip() or None
        if sku_val and sku_val.lstrip("0") == "":
            sku_val = None

        if not name and not barcode:
            errors.append({"row": row_num, "error": "Mahsulot nomi yoki barkod majburiy"})
            continue

        # T4.5: qator bo'yicha ombor ("Ombor" ustuni) - topilmasa faqat shu qator xato
        row_wh_id = first_wh_id
        wh_raw = str(row.get("Ombor") or "").replace("\xa0", " ").strip()
        wh_missing: set = set()
        if wh_raw:
            row_wh_id, wh_err = _resolve_row_wh(wh_resolver, wh_raw, first_wh_id, first_wh_name, pharmacy_on,
                                                wh_missing, warnings, row_num, name or barcode)
            if wh_err:
                errors.append({"row": row_num, "name": name or barcode, "error": wh_err})
                continue

        # D2.2: dori ustunlari (faqat dorixona rejimida) - xato bo'lsa faqat shu qator xato
        pharma_fields, pharma_names = None, []
        if pharmacy_on:
            pharma_fields, pharma_names, pharma_err = _parse_pharma_row(row)
            if pharma_err:
                errors.append({"row": row_num, "name": name or barcode, "error": pharma_err})
                continue

        # P.1: qadoq tuzilmasi va seriya/muddat (faqat dorixona rejimida) - xato bo'lsa faqat shu qator xato
        pack = {"units": None, "unit_price": None, "lot": None, "expiry": None, "big_price": None, "top_ratio": None,
                "mfg": None}
        extra = {"mxik": None, "box_cost": None, "box_stock": None}
        if pharmacy_on:
            pack, pack_err = _parse_pack_row(row, _ph_settings.get("price_round"))
            if not pack_err:
                extra, pack_err = _parse_pharmacy_extra(row)   # P.4
            if pack_err:
                errors.append({"row": row_num, "name": name or barcode, "error": pack_err})
                continue
            if extra.get("mxik_bad"):
                warnings.append({"row": row_num, "name": name or barcode,
                                 "warning": f"MXIK kodi noto'g'ri, saqlanmadi (faqat raqam; Excel'da ustunni 'Matn' "
                                            f"formatiga o'tkazing): {extra['mxik_bad']}"})

        # P.12: bir necha qatorli dori — har qator alohida partiya (ombori qator bo'yicha, bo'sh bo'lsa umumiy)
        lots = None
        if pharmacy_on and row.get("__lots"):
            lots, lot_err = _parse_lot_rows(row["__lots"])
            if lot_err:
                errors.append({"row": row_num, "name": name or barcode, "error": lot_err})
                continue
            for lt in lots:
                lt["wh_id"], lt["wh_err"] = _resolve_row_wh(
                    wh_resolver, lt["wh_raw"], row_wh_id, wh_resolver.name_of(row_wh_id), True, wh_missing,
                    warnings, row_num, name or barcode) if lt["wh_raw"] else (row_wh_id, None)

        # ── Mavjud mahsulotni topish ───────────────────────────────────
        existing = None
        if name and name in name_map:
            existing = name_map[name]
        if not existing and barcode:
            existing = owner_of(barcode)   # P.12: birinchi kod — asosiy yoki qo'shimcha shtrix-kod bo'yicha
        if not existing and search_by_sku and sku_val and sku_val in sku_map:
            existing = sku_map[sku_val]

        # ── UPDATE ─────────────────────────────────────────────────────
        if existing:
            if not allow_update:
                errors.append({
                    "row": row_num, "name": name or barcode,
                    "error": f"'{name or barcode}' allaqachon mavjud — o'tkazib yuborildi",
                    "skipped": True,   # frontend uchun flag
                })
                continue

            stock_val = None
            for row_key, (field, cast) in FIELD_MAP.items():
                if field in ("_warehouse", "barcode"):
                    continue   # ombor yuqorida aniqlangan (row_wh_id); shtrix-kodlar — pastda (_merge_barcodes)
                raw = row.get(row_key)
                if raw is None or str(raw).strip() == "":
                    continue
                try:
                    # Qiymatni tozalash
                    if cast == Decimal:
                        # Narxlar/sonlar uchun probellarni olib tashlaymiz
                        clean_raw = str(raw).replace(" ", "").replace("\xa0", "").replace(",", ".").strip()
                        
                        if field == "_stock":
                            stock_val = Decimal(clean_raw)
                        else:
                            setattr(existing, field, Decimal(clean_raw))
                    elif field == "category_id":
                        # Kategoriya nomi bo'yicha ID ni topish yoki yangi ochish
                        clean_raw = str(raw).replace("\xa0", " ").strip()
                        if clean_raw:
                            cat_id = cat_name_map.get(clean_raw.lower())
                            if not cat_id:
                                # Mavjud bo'lmasa — yangi kategoriya ochamiz
                                new_cat = Category(name=clean_raw, company_id=current_user.company_id)
                                db.add(new_cat)
                                db.flush()
                                cat_id = new_cat.id
                                cat_name_map[clean_raw.lower()] = cat_id
                            
                            setattr(existing, field, cat_id)
                    elif field == "status":
                        clean_raw = str(raw).replace("\xa0", " ").strip()
                        mapped = STATUS_MAP.get(clean_raw.lower())
                        if mapped:
                            setattr(existing, field, mapped)
                    else:
                        clean_raw = str(raw).replace("\xa0", " ").strip()
                        if clean_raw:
                            setattr(existing, field, clean_raw)
                except Exception:
                    errors.append({"row": row_num, "name": name, "error": f"'{row_key}' qiymati noto'g'ri: {raw}"})
                    continue
            if codes:
                _merge_barcodes(existing, codes, owner_of, warnings, row_num, name or barcode)

            if pharmacy_on:
                # P.4: qadoq ustunlari bo'sh, faqat narx berilgan — mavjud tuzilma bo'yicha qayta hisob
                ex_units = []
                if pack["units"] is None:
                    ex_units = _existing_units(db, current_user.company_id, existing.id)
                    if ex_units and pack["big_price"] is not None:
                        pack["units"], pack["unit_price"] = _reprice_existing(
                            ex_units, pack["big_price"], _ph_settings.get("price_round"))
                top = (pack["units"][-1]["ratio"] if pack["units"] else None) \
                    or (ex_units[-1]["ratio"] if ex_units else 1)
                if extra["box_cost"] is not None and not _cell(row, "Tan narxi"):
                    existing.cost_price = _per_unit(extra["box_cost"], top)
                if extra["box_stock"] is not None and not _cell(row, "Qoldiq"):
                    stock_val = _box_to_units(extra["box_stock"], top)
                if extra["mxik"]:
                    existing.mxik_code = extra["mxik"]

            # P.1: katta qadoq narxidan hisoblangan dona narxi (qo'lda "Chakana narxi" berilmagan bo'lsa)
            if pack["unit_price"] is not None and not _cell(row, "Chakana narxi"):
                existing.sale_price = pack["unit_price"]

            # Ob'ektni sessiyada ochiqchasiga belgilash va o'zgarishlarni qo'llash
            db.add(existing)
            sp = db.begin_nested()
            try:
                if pharmacy_on and pack["expiry"] is not None:
                    _fill_missing_batch_dates(db, existing.id, pack)   # P.8: avval sanasiz kiritilgan partiyalar
                if stock_val is not None:
                    # Qoldiq faqat tanlangan ombor qatoriga (product, variant=NULL, warehouse)
                    # ADJUST harakati bilan yoziladi; variantli / sell / service — o'zgarmaydi
                    has_variants = db.query(ProductVariant.id).filter(
                        ProductVariant.product_id == existing.id
                    ).first() is not None
                    if existing.product_type in ("sell", "service") or has_variants:
                        warnings.append({
                            "row": row_num, "name": name or barcode,
                            "warning": "Qoldiq o'zgartirilmadi: variantli yoki tarkibiy/xizmat mahsulot — "
                                       "qoldiqni Inventarizatsiya orqali tuzating",
                        })
                    elif row_wh_id is None:
                        warnings.append({
                            "row": row_num, "name": name or barcode,
                            "warning": "Qoldiq o'zgartirilmadi: korxonada ombor topilmadi",
                        })
                    elif pharmacy_on:
                        # P.6: dorixonada qoldiq partiyasiz (muddatsiz) o'zgarmaydi — oshsa farq yangi partiya
                        # sifatida kirim qilinadi (muddat, seriya, ishlab chiqarilgan sana bilan); kamaytirish — inventarizatsiya
                        from app.services.batch_allocator import tashkent_today
                        stock = get_or_create_stock(db, existing.id, row_wh_id, None)
                        delta = stock_val - Decimal(str(stock.quantity or 0))
                        if delta > 0:
                            # P.14: muddatsiz yoki muddati o'tgan qoldiq ham kirim qilinadi — ogohlantirish bilan
                            _expiry_warn(pack["expiry"], tashkent_today(), warnings, row_num, name or barcode)
                            receive_stock(
                                db, existing.id, delta, current_user.id,
                                reason="Excel import", reference_type="product_import", reference_id=None,
                                warehouse_id=row_wh_id, purchase_price=existing.cost_price,
                                company_id=current_user.company_id,
                                expiry_date=(datetime.combine(pack["expiry"], datetime.min.time())
                                             if pack["expiry"] else None),
                            )
                            if pack["lot"] or pack["mfg"]:
                                db.flush()
                                _stamp_initial_batch(db, existing.id, row_wh_id, pack["lot"], pack["mfg"])
                        elif delta < 0:
                            warnings.append({
                                "row": row_num, "name": name or barcode,
                                "warning": "Qoldiq kamaytirilmadi: dorixonada qoldiqni kamaytirish partiyalar bo'yicha "
                                           "Inventarizatsiya orqali qilinadi",
                            })
                    else:
                        stock = get_or_create_stock(db, existing.id, row_wh_id, None)
                        qty_before = stock.quantity if stock.quantity is not None else Decimal("0")
                        delta = stock_val - qty_before
                        if delta != 0:
                            stock.quantity = stock_val
                            db.add(StockMovement(
                                product_id=existing.id,
                                variant_id=None,
                                warehouse_id=row_wh_id,
                                type=MovementType.ADJUST,
                                qty_before=qty_before,
                                qty_after=stock_val,
                                quantity=abs(delta),
                                reference_type="product_import",
                                reference_id=None,
                                user_id=current_user.id,
                                reason="Excel import",
                            ))
                if lots is not None:   # P.12: partiyalar bo'yicha (umumiy qoldiq ustunlari guruhda bo'lmaydi)
                    if existing.product_type in ("sell", "service") or db.query(ProductVariant.id).filter(
                            ProductVariant.product_id == existing.id).first() is not None:
                        warnings.append({
                            "row": row_num, "name": name or barcode,
                            "warning": "Qoldiq o'zgartirilmadi: variantli yoki tarkibiy/xizmat mahsulot — "
                                       "qoldiqni Inventarizatsiya orqali tuzating",
                        })
                    else:
                        _apply_lots_existing(db, existing, lots, top, current_user, current_user.company_id,
                                             warnings, name or barcode)
                if pharmacy_on and (pharma_fields or pharma_names):
                    _apply_pharma(db, substance_resolver, current_user.company_id, existing.id,
                                  pharma_fields or {}, pharma_names)
                if pharmacy_on and pack["units"]:   # P.1
                    from app.routers.products import _fill_pack_qty, _sync_units
                    _sync_units(db, current_user.company_id, existing.id, pack["units"])
                    _fill_pack_qty(db, current_user.company_id, existing.id, pack["units"])
                db.flush()
                sp.commit()
                if substance_resolver:
                    substance_resolver.commit_new()
                if existing.barcode:
                    barcode_map[existing.barcode.strip()] = existing
                for c in _extra_barcodes(existing):
                    extra_map[c] = existing
                updated += 1
            except Exception as exc:
                sp.rollback()
                if substance_resolver:
                    substance_resolver.discard_new()
                # Session ni tozalash
                db.expire(existing)
                errors.append({
                    "row": row_num, "name": name or barcode,
                    "error": f"Yangilashda xato: {str(exc)[:200]}",
                })
            continue

        # ── CREATE ─────────────────────────────────────────────────────
        if not name:
            errors.append({"row": row_num, "error": "Yangi mahsulot uchun Nomi majburiy"})
            continue

        try:
            cost_price      = Decimal(str(row.get("Tan narxi") or 0))
            sale_price      = Decimal(str(row.get("Chakana narxi") or 0))
            wp_raw          = row.get("Ulgurji narxi")
            wholesale_price = Decimal(str(wp_raw)) if wp_raw else None
            initial_stock   = Decimal(str(row.get("Qoldiq") or 0))
            min_stock_val   = Decimal(str(row.get("Min. qoldiq") or 0))
            
            # Kategoriya tanitish
            cat_import_raw = str(row.get("Kategoriya") or "").strip()
            row_category_id = None
            if cat_import_raw:
                row_category_id = cat_name_map.get(cat_import_raw.lower())
                if not row_category_id:
                    # Mavjud bo'lmasa — yangi kategoriya ochamiz
                    new_cat = Category(name=cat_import_raw, company_id=current_user.company_id)
                    db.add(new_cat)
                    db.flush()
                    row_category_id = new_cat.id
                    cat_name_map[cat_import_raw.lower()] = row_category_id
            
            # Valyuta kodlari (narxlar convert qilinmasligi kerak)
            cost_cur        = str(row.get("__cur_Tan narxi") or "UZS").strip().upper() or "UZS"
            sale_cur        = str(row.get("__cur_Chakana narxi") or "UZS").strip().upper() or "UZS"
            wholesale_cur   = str(row.get("__cur_Ulgurji narxi") or "UZS").strip().upper() or "UZS"
        except Exception:
            errors.append({"row": row_num, "name": name, "error": "Narx/qoldiq qiymatlari noto'g'ri"})
            continue

        if pharmacy_on:
            # P.4: tan narxi va qoldiq eng katta qadoq (quti) bo'yicha berilgan bo'lsa — donaga o'tkaziladi
            top = pack["top_ratio"] or 1
            if extra["box_cost"] is not None and not _cell(row, "Tan narxi"):
                cost_price = _per_unit(extra["box_cost"], top)
            if extra["box_stock"] is not None and not _cell(row, "Qoldiq"):
                initial_stock = _box_to_units(extra["box_stock"], top)
        new_lots = None
        if lots is not None:
            # P.12: har qator — alohida partiya (o'z ombori, muddati, seriyasi bilan); qoldiq — yig'indisi
            from app.services.batch_allocator import tashkent_today
            new_lots, lot_err = [], None
            for lt in lots:
                qty = _lot_qty(lt, top)
                if qty is None or qty <= 0:
                    continue
                where = f"{lt['row']}-qator"
                if lt["wh_err"]:
                    lot_err = f"{where}: {lt['wh_err']}"
                elif lt["wh_id"] is None:
                    lot_err = f"{where}: Ombor aniqlanmadi — omborni tanlang, qoldiqli mahsulotni yuklab bo'lmaydi"
                if lot_err:
                    break
                _expiry_warn(lt["expiry"], tashkent_today(), warnings, row_num, name, where)   # P.14
                new_lots.append((lt, qty))
            if lot_err:
                errors.append({"row": row_num, "name": name, "error": lot_err})
                continue
            initial_stock = sum((q for _, q in new_lots), Decimal("0"))
        if initial_stock < 0 and pharmacy_on:
            # P.14: eksportdagi minus qoldiq — yangi doriga yozilmaydi
            warnings.append({"row": row_num, "name": name,
                             "warning": f"Minus qoldiq ({initial_stock.normalize()}) yangi doriga yozilmadi — qoldiq 0"})
            initial_stock = Decimal("0")
        if initial_stock < 0:
            errors.append({"row": row_num, "name": name, "error": "Qoldiq manfiy bo'lishi mumkin emas"})
            continue
        if pharmacy_on:
            # P.1: qo'lda chakana narx yo'q bo'lsa — katta qadoq narxidan hisoblangan dona narxi
            if not sale_price and pack["unit_price"] is not None:
                sale_price = pack["unit_price"]
            # P.14: muddatsiz / muddati o'tgan qoldiq rad etilmaydi (ogohlantirish); P.5: seriya ixtiyoriy
            if initial_stock > 0 and new_lots is None:
                from app.services.batch_allocator import tashkent_today
                _expiry_warn(pack["expiry"], tashkent_today(), warnings, row_num, name)
        if pharmacy_on and initial_stock <= 0 and (pack["expiry"] is not None or pack["mfg"] is not None):
            # P.8: sanalar partiyada saqlanadi — qoldiqsiz qatorda saqlanmaydi (ogohlantirish)
            warnings.append({
                "row": row_num, "name": name,
                "warning": "Qoldiq kiritilmagan — yaroqlilik muddati va ishlab chiqarilgan sana partiya bilan saqlanadi: "
                           "\"Quti soni (qoldiq)\" ni kiriting yoki keyin kirim qiling",
            })
        if initial_stock > 0 and row_wh_id is None and new_lots is None:
            errors.append({"row": row_num, "name": name, "error": "Ombor aniqlanmadi — omborni tanlang, qoldiqli mahsulotni yuklab bo'lmaydi"})
            continue

        # ── Barkod tekshiruvi (DB + joriy sessiya) ─────────────────────
        if barcode and (barcode in db_barcodes or barcode in session_barcodes or barcode in extra_map):
            errors.append({
                "row": row_num, "name": name,
                "error": f"Barkod '{barcode}' allaqachon mavjud — o'tkazib yuborildi",
                "skipped": True,
            })
            continue
        # P.12: qolgan kodlar — qo'shimcha shtrix-kodlar (boshqa mahsulotniki bo'lsa qo'shilmaydi)
        extra_codes = [c for c in codes[1:] if not (c in db_barcodes or c in session_barcodes or c in extra_map)]
        if len(extra_codes) < len(codes[1:]):
            warnings.append({
                "row": row_num, "name": name,
                "warning": "Shtrix-kod boshqa mahsulotda bor, qo'shilmadi: "
                           + ", ".join(c for c in codes[1:] if c not in extra_codes),
            })

        unit       = str(row.get("O'lchov") or "dona").strip()
        brand      = str(row.get("Brand") or "").strip() or None
        status_val = STATUS_MAP.get(str(row.get("Holat") or "active").strip().lower(), "active")

        # ── SKU generatsiya ────────────────────────────────────────────
        sku_final = sku_val
        if not sku_final or sku_final in db_skus or sku_final in session_skus:
            while True:
                s = str(random.randint(10000, 99999))
                if s not in db_skus and s not in session_skus:
                    sku_final = s
                    break

        # ── Barkod generatsiya (bo'sh bo'lsa) ─────────────────────────
        if not barcode:
            while True:
                b = str(random.randint(10000000, 99999999))
                if b not in db_barcodes and b not in session_barcodes:
                    barcode = b
                    break

        barcode   = barcode[:50]
        sku_final = sku_final[:50]

        # ── Savepoint AVVAL, keyin db.add — to'g'ri tartib ────────────
        sp = db.begin_nested()
        try:
            product = Product(
                name=name[:255], barcode=barcode, sku=sku_final,
                product_code=product_code_val, unit=unit[:20] if unit else "dona",
                cost_price=cost_price, sale_price=sale_price,
                wholesale_price=wholesale_price, min_stock=min_stock_val,
                status=status_val, brand=brand[:100] if brand else None,
                company_id=current_user.company_id, images="[]",
                category_id=row_category_id,
                cost_currency=cost_cur,
                sale_currency=sale_cur,
                wholesale_currency=wholesale_cur,
                extra_barcodes=json.dumps(extra_codes) if extra_codes else None,
            )
            # P.4: dorixonada MXIK — ustundan, bo'lmasa shtrix-kod bo'yicha mahalliy katalogdan
            mxik_final = (extra["mxik"] or (catalog_mxik.get(codes[0]) if codes else None)) if pharmacy_on else None
            if mxik_final:
                product.mxik_code = mxik_final
            if rest_kind is not None:                       # restoran: tanlangan tur
                product.item_kind = rest_kind
                if rest_kind in NO_STOCK_KINDS:
                    product.product_type = "service"
                    initial_stock = Decimal("0")
                    new_lots = []
            # T3.12: kg/g mahsulotga tarozi PLU kodi avtomatik beriladi
            _assign_plu(db, current_user.company_id, product)
            db.add(product)
            db.flush()
            if new_lots:
                # P.12: har partiya o'z omboriga alohida kirim (IN) + Batch (muddat, seriya, ishlab chiqarilgan sana)
                for lt, qty in new_lots:
                    receive_stock(
                        db, product.id, qty, current_user.id,
                        reason="Excel import", reference_type="product_import", reference_id=None,
                        warehouse_id=lt["wh_id"], purchase_price=cost_price, company_id=current_user.company_id,
                        expiry_date=datetime.combine(lt["expiry"], datetime.min.time()) if lt["expiry"] else None,
                    )
                    if lt["lot"] or lt["mfg"]:
                        db.flush()
                        _stamp_initial_batch(db, product.id, lt["wh_id"], lt["lot"], lt["mfg"])
            elif initial_stock > 0:
                # Qoldiq tanlangan omborga kirim (IN) harakati + Batch bilan tushadi
                receive_stock(
                    db, product.id, initial_stock, current_user.id,
                    reason="Excel import", reference_type="product_import", reference_id=None,
                    warehouse_id=row_wh_id, purchase_price=cost_price,
                    company_id=current_user.company_id,
                    expiry_date=(datetime.combine(pack["expiry"], datetime.min.time())
                                 if pharmacy_on and pack["expiry"] else None),
                )
                if pharmacy_on and (pack["lot"] or pack["mfg"]):
                    db.flush()
                    _stamp_initial_batch(db, product.id, row_wh_id, pack["lot"], pack["mfg"])   # P.1/P.5
            if pharmacy_on and (pharma_fields or pharma_names):
                _apply_pharma(db, substance_resolver, current_user.company_id, product.id,
                              pharma_fields or {}, pharma_names)
            if pharmacy_on and pack["units"]:   # P.1
                from app.routers.products import _fill_pack_qty, _sync_units
                _sync_units(db, current_user.company_id, product.id, pack["units"])
                _fill_pack_qty(db, current_user.company_id, product.id, pack["units"])
            sp.commit()
            if substance_resolver:
                substance_resolver.commit_new()

            # Muvaffaqiyatli qo'shildi — in-memory map larni yangilash
            session_barcodes.add(barcode)
            session_skus.add(sku_final)
            name_map[name]       = product
            barcode_map[barcode] = product
            for c in extra_codes:
                extra_map[c] = product
            sku_map[sku_final]   = product
            created += 1   # P.14: MXIK majburiy emas — bo'sh bo'lsa ogohlantirish yo'q

        except Exception as exc:
            sp.rollback()  # Product va StockLevel avtomatik session dan o'chiriladi
            if substance_resolver:
                substance_resolver.discard_new()
            err_msg = str(exc)
            if "uq_products_barcode" in err_msg or "duplicate key" in err_msg.lower():
                user_msg = f"Barkod '{barcode}' allaqachon bazada mavjud — o'tkazib yuborildi"
            elif "uq_products_sku" in err_msg:
                user_msg = f"SKU '{sku_final}' allaqachon mavjud — o'tkazib yuborildi"
            else:
                user_msg = f"Saqlashda xato: {err_msg[:200]}"
            errors.append({
                "row": row_num, "name": name,
                "error": user_msg,
                "skipped": True,
            })

    # ── Oxirgi commit (barcha muvaffaqiyatli savepoint lar uchun) ──────
    try:
        db.commit()
    except Exception as exc:
        db.rollback()
        errors.append({"row": 0, "error": f"Yakuniy saqlashda xato: {str(exc)[:300]}"})
        created = updated = 0

    total_errors = len(errors)
    skipped = sum(1 for e in errors if e.get("skipped"))
    return {
        "created":        created,
        "updated":        updated,
        "skipped":        skipped,
        "errors":         errors[:200],
        "total_errors":   total_errors,
        "warehouse_id":   first_wh_id,
        "warehouse_name": first_wh_name,
        "warnings":       warnings[:200],
    }
