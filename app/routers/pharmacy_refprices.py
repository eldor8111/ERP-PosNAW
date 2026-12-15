"""Dorixona: davlat referent narxlari (P.16).

Sog'liqni saqlash vazirligi retseptli dorilar uchun eng yuqori chakana narxni QADOQ bo'yicha (so'm, QQS bilan)
e'lon qiladi. Ro'yxat serverda umumiy ma'lumotnoma (`pharma_ref_prices`) — uni super admin yuklaydi:
    PUT  /api/super-admin/pharma-ref-prices      — butun ro'yxatni almashtiradi (qatorlar brauzerda o'qiladi)
    GET  /api/super-admin/pharma-ref-prices      — holati (soni, yangilangan vaqt)
Dorixona o'z dorilarini shu ro'yxat bilan solishtiradi va narxini to'g'rilaydi:
    GET  /api/pharmacy/reference-prices/match    — moslashuvlar: bizdagi qadoq narxi va tavsiya (chegara) narx
    POST /api/pharmacy/reference-prices/apply    — tanlanganlar: chegara (`max_retail_price`, 1 asosiy birlik uchun)
         va ixtiyoriy yangi qadoq narxi (sotuv narxi; qadoq va dona narxlari qoidaga ko'ra, audit PRICE_CHANGE)

Moslashtirish nom bo'yicha (ro'yxatda shtrix-kod/MXIK yo'q): savdo nomi (kirill/lotin farqisiz) va mahsulot nomidagi
barcha raqamlar (doza, soni) ro'yxatdagi qadoq tavsifida bo'lishi shart. Faqat dorixona moduli yoqilgan korxonada.
"""
import re
from datetime import datetime, timezone
from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.audit import log_action
from app.core.branch_context import get_branch_context
from app.core.dependencies import require_roles
from app.database import get_db
from app.models.mxik import MxikReference
from app.models.pharma_ref_price import PharmaRefPrice
from app.models.product import Product
from app.models.product_pharma import ProductPharma
from app.models.product_units import ProductUnit
from app.models.user import User, UserRole
from app.services.pharmacy import pharmacy_context

router = APIRouter(prefix="/pharmacy/reference-prices", tags=["Pharmacy"], dependencies=[Depends(get_branch_context)])
admin_router = APIRouter(prefix="/super-admin/pharma-ref-prices", tags=["Super Admin"])

ALLOWED = (UserRole.admin, UserRole.director, UserRole.manager)
PHARMACY_DISABLED = "Dorixona moduli yoqilmagan"
MAX_ROWS = 50000

# ── Nomni solishtirish uchun bir xil ko'rinishga keltirish ──────────────────────────────────────

_CYR = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e", "ж": "j", "з": "z", "и": "i", "й": "i",
    "к": "k", "л": "l", "м": "m", "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f",
    "х": "h", "ц": "c", "ч": "ch", "ш": "sh", "щ": "sh", "ъ": "", "ы": "i", "ь": "", "э": "e", "ю": "iu", "я": "ia",
    "ў": "o", "қ": "k", "ғ": "g", "ҳ": "h", "і": "i", "ї": "i", "є": "e",
}
# Dori shakli, birlik va umumiy so'zlar — brend emas
_STOP = {
    "tabletka", "tabletki", "tablet", "tabletok", "tab", "tabl", "kapsula", "kapsuli", "kapsul", "caps", "kaps",
    "rastvor", "dlia", "inekcii", "ineksii", "inekci", "infuzii", "sirop", "sirup", "maz", "krem", "gel", "kapli",
    "sprei", "spray", "poroshok", "suspenzia", "suspenzii", "suppozitorii", "svechi", "ampula", "ampuli", "flakon",
    "flakoni", "pokritie", "obolochkoi", "plenochnoi", "kishechnorastvorimoi",
    "mg", "ml", "mkg", "g", "gr", "me", "ed", "dona", "sht", "n", "no", "x", "i", "v", "s", "po", "na",
    "forte", "plus", "retard", "rapid", "ultra", "mini", "maks", "max", "neo", "lr", "sr", "cr", "mr", "xr",
}


def _latin(s: str) -> str:
    s = (s or "").lower().replace("ʻ", "").replace("'", "").replace("`", "").replace("’", "")
    return "".join(_CYR.get(ch, ch) for ch in s)


def _canon(word: str) -> str:
    w = word.replace("ph", "f").replace("kh", "h").replace("x", "ks").replace("ck", "k").replace("q", "k")
    w = w.replace("w", "v").replace("y", "i").replace("ts", "c")
    # lotin "c" k deb o'qiladigan joyda (a/o/u/undoshdan oldin, so'z oxirida) — k
    w = re.sub(r"c(?=[aoulrtkmn]|$)", "k", w)
    return re.sub(r"(.)\1+", r"\1", w)   # qo'sh harflar: essentiale = esentiale


_NUM = re.compile(r"\d+(?:[.,]\d+)?")
_COUNT = re.compile(r"(?:№|\bN)\s*(\d+)")
_PACKING = re.compile(r"\(\s*\d+\s*[xх×*]\s*\d+\s*\)", re.I)


def _numbers(text: str) -> set:
    out = set()
    for m in _NUM.findall(text or ""):
        whole, _, frac = m.replace(",", ".").partition(".")
        frac = frac.rstrip("0")
        whole = whole.lstrip("0") or "0"
        out.add(f"{whole}.{frac}" if frac else whole)
    out.discard("1")   # "1 мл" — ro'yxatda ko'pincha yozilmaydi
    return out


def _dose_count(text: str):
    """(dozalar, qadoqdagi soni yoki None): "20 мг №30(3x10)" -> ({"20"}, "30")."""
    text = text or ""
    m = _COUNT.search(text)
    count = (m.group(1).lstrip("0") or "0") if m else None
    rest = _PACKING.sub(" ", _COUNT.sub(" ", text))
    return _numbers(rest), count


# Dori shakli: ikkalasida ham aniqlansa va umumiysi bo'lmasa — boshqa dori (gel tabletka emas)
_FORMS = (
    ("tab", ("tablet", "draje")), ("caps", ("kapsul", "caps")),
    ("sol", ("rastvor", "eritma", "inek", "infuz", "ampul", "koncentrat", "konsentrat")),
    ("gel", ("gel",)), ("oint", ("maz", "malham", "liniment")), ("cream", ("krem",)),
    ("syr", ("sirop", "sirup")), ("drops", ("kapli", "tomchi")), ("supp", ("suppoz", "svech")),
    ("powder", ("poroshok", "kukun", "liofil", "granul")), ("susp", ("suspenz",)),
    ("spray", ("sprei", "sprey", "spray", "aerozol")),
)


def _forms(text: str) -> set:
    out = set()
    for w in re.findall(r"[a-z]+", _latin(text)):
        for cls, prefixes in _FORMS:
            if (w == "gel" or w == "geli") if cls == "gel" else w.startswith(prefixes):
                out.add(cls)
    return out


def _words(text: str) -> List[str]:
    lat = _latin(text)
    return [_canon(w) for w in re.findall(r"[a-z]+", lat) if len(w) >= 2 and w not in _STOP]


def _brand(text: str) -> Optional[str]:
    for w in _words(text):
        if len(w) >= 3:
            return w
    return None


# Tasnif (MXIK) nomi: "Омепразол - A02BC01: Омепразол - Аджио (Agio Pharmaceuticals), Капсулалар 20 мг ... №30(3x10)"
_TASNIF = re.compile(r"^\s*(?P<inn>[^:]+?)(?:\s*-\s*[A-Z]\d{2}[A-Z0-9]{0,4})?\s*:\s*(?P<rest>.+)$")
_PARENS = re.compile(r"\([^)]*\)")


def _parse_product(name: str, manufacturer: Optional[str]) -> dict:
    """{brands: [savdo nomi so'zi, modda so'zi], words, doses, count, forms, mfr} — tasnif nomida ATX kodi va
    qavslar chetlanadi ("Modda - ATX: SAVDO NOMI (Ishlab chiqaruvchi), shakli ...", ATX kodi bo'lmasligi ham mumkin)."""
    name = name or ""
    m = _TASNIF.match(name)
    if m:
        rest = m.group("rest")
        trade = rest.split("(")[0].split(",")[0]
        mfr = (manufacturer or "") + " " + " ".join(x.strip("()") for x in _PARENS.findall(rest)[:1])
        body = _PARENS.sub(" ", rest)
        brands = [b for b in (_brand(trade), _brand(m.group("inn"))) if b]
    else:
        body = _PARENS.sub(" ", name)
        mfr = manufacturer or ""
        brands = [b for b in (_brand(name),) if b]
    seen = []
    for b in brands:
        if b not in seen:
            seen.append(b)
    doses, count = _dose_count(body)
    return {"brands": seen, "words": set(_words(body)), "doses": doses, "count": count, "forms": _forms(body),
            "mfr": set(_words(mfr))}


# ── Ma'lumotnoma indeksi (jarayon ichida kesh; ro'yxat almashtirilsa kalit o'zgaradi) ───────────

_INDEX: dict = {"key": None}


def _ref_index(db: Session) -> dict:
    key = db.query(func.count(PharmaRefPrice.id), func.max(PharmaRefPrice.id),
                   func.max(PharmaRefPrice.updated_at)).one()
    key = tuple(str(x) for x in key)
    if _INDEX.get("key") == key:
        return _INDEX
    rows, by_word, by_stem = [], {}, {}
    for r in db.query(PharmaRefPrice).order_by(PharmaRefPrice.id):
        trade = set(_words(r.trade_name))
        inn = set(_words(r.inn or ""))
        doses, count = _dose_count(r.package or "")
        i = len(rows)
        rows.append({
            "id": r.id, "trade": trade, "inn": inn, "words": trade | inn | set(_words(r.package or "")),
            "doses": doses | _numbers(r.trade_name), "count": count, "forms": _forms(r.package or ""),
            "mfr": set(_words(r.manufacturer or "")),
            "retail": float(r.retail_uzs), "trade_name": r.trade_name, "package": r.package,
            "manufacturer": r.manufacturer, "reg_number": r.reg_number,
        })
        for w in trade | inn:
            by_word.setdefault(w, []).append(i)
            if len(w) >= 6:
                by_stem.setdefault(w[:6], []).append(i)
    _INDEX.clear()
    _INDEX.update({"key": key, "rows": rows, "by_word": by_word, "by_stem": by_stem})
    return _INDEX


def _in_trade(word: str, trade: set) -> bool:
    return word in trade or (len(word) >= 6 and any(t[:6] == word[:6] for t in trade))


def _best_ref(idx: dict, info: dict) -> Optional[tuple]:
    """(qator, ishonchli) yoki None. Shartlar: nomdagi so'z ro'yxatdagi SAVDO nomida bo'lsin (faqat modda mos kelsa —
    boshqa brend, olinmaydi), dozalar ro'yxat qadog'ida bo'lsin, soni (№) teng, dori shakli to'qnashmasin."""
    rows = idx["rows"]
    brand = info["brands"][0]
    pdoses, pcount, pforms = info["doses"], info["count"], info["forms"]
    pwords, pmfr = info["words"], info["mfr"]
    cands = set()
    for b in info["brands"]:
        cands.update(idx["by_word"].get(b, []))
        if len(b) >= 6:   # imlo farqi (essentsiale/essenciale)
            cands.update(idx["by_stem"].get(b[:6], []))
    best, best_score, tie_prices = None, None, set()
    for i in cands:
        row = rows[i]
        if _in_trade(brand, row["trade"]):
            score = 3
        elif _in_trade(brand, row["inn"]) and any(_in_trade(b, row["trade"]) for b in info["brands"][1:]):
            score = 2   # bizdagi savdo nomi — modda nomining o'zi (generik), ro'yxatda ham generik nom bilan
        else:
            continue
        if pcount is not None and pcount != (row["count"] or "1"):
            continue   # qadoqdagi soni boshqa
        if pdoses - row["doses"] - {row["count"]}:
            continue   # doza boshqa
        if pforms and row["forms"] and not (pforms & row["forms"]):
            continue   # shakli boshqa
        score += len(pdoses & row["doses"]) + (1 if pcount is not None else 0)
        score += len(pwords & row["words"]) / max(1, len(pwords | row["words"]))
        if pmfr and pmfr & row["mfr"]:
            score += 1
        if best_score is None or score > best_score + 1e-9:
            best, best_score, tie_prices = i, score, {row["retail"]}
        elif abs(score - best_score) <= 1e-9:
            tie_prices.add(row["retail"])
            if row["retail"] < rows[best]["retail"]:
                best = i   # teng nomzodlardan arzonrog'i (ko'rib chiqishga belgilanadi)
    if best is None:
        return None
    confident = (_in_trade(brand, rows[best]["trade"]) and bool(pdoses or pcount) and len(tie_prices) == 1)
    return rows[best], confident, best_score


def _match_product(idx: dict, name: str, manufacturer: Optional[str], tasnif_name: Optional[str]):
    """Mahsulot nomi va tasnif (MXIK) nomi bo'yicha alohida qidiradi, yaxshirog'ini oladi. Tasnif nomi to'liq
    ("Modda - ATX: SAVDO NOMI (Ishlab chiqaruvchi), shakli, doza, №soni") — qisqartirilgan nomdan aniqroq."""
    best, by_mxik = None, False
    sources = [(name, manufacturer, False)]
    if tasnif_name and tasnif_name.strip() != (name or "").strip():
        sources.append((tasnif_name, manufacturer, True))
    for text, mfr, is_mxik in sources:
        info = _parse_product(text, mfr)
        if not info["brands"]:
            continue
        hit = _best_ref(idx, info)
        if hit is None:
            continue
        # teng bo'lsa tasnif nomi (ishlab chiqaruvchi, shakl, qadoq to'liq)
        if best is None or hit[2] > best[2] + 1e-9 or (is_mxik and abs(hit[2] - best[2]) <= 1e-9) \
                or (is_mxik and hit[1] and not best[1]):
            best, by_mxik = hit, is_mxik
    return (best[0], best[1], by_mxik) if best else None


# ── Sxemalar ───────────────────────────────────────────────────────────────────────────────────

class RefRowIn(BaseModel):
    package_id: Optional[int] = None
    pharm_id: Optional[int] = None
    trade_name: str = Field(..., min_length=1, max_length=300)
    inn: Optional[str] = Field(None, max_length=300)
    manufacturer: Optional[str] = Field(None, max_length=300)
    package: Optional[str] = Field(None, max_length=600)
    reg_number: Optional[str] = Field(None, max_length=100)
    currency: Optional[str] = Field(None, max_length=50)
    limit_price: Optional[float] = Field(None, ge=0)
    wholesale_uzs: Optional[float] = Field(None, ge=0)
    retail_uzs: float = Field(..., gt=0)


class RefUploadIn(BaseModel):
    rows: List[RefRowIn] = Field(..., min_length=1, max_length=MAX_ROWS)


class ApplyItem(BaseModel):
    product_id: int
    ref_id: int
    new_pack_price: Optional[float] = Field(None, gt=0)   # berilsa sotuv narxi o'zgaradi (1 qadoq uchun)


class ApplyIn(BaseModel):
    items: List[ApplyItem] = Field(..., max_length=MAX_ROWS)


# ── Yordamchilar ───────────────────────────────────────────────────────────────────────────────

def _guard(db: Session, user: User):
    cid = user.company_id
    enabled, settings = pharmacy_context(db, cid) if cid is not None else (False, {})
    if not enabled:
        raise HTTPException(status_code=403, detail=PHARMACY_DISABLED)
    return cid, settings


def _units_by_product(db: Session, cid: int, ids) -> Dict[int, list]:
    out: Dict[int, list] = {}
    for u in db.query(ProductUnit).filter(ProductUnit.company_id == cid, ProductUnit.product_id.in_(list(ids))):
        out.setdefault(u.product_id, []).append(u)
    return out


def _top(units: list):
    """Eng katta qadoq birligi yoki None (qadoqsiz dori)."""
    top = None
    for u in units:
        if Decimal(str(u.ratio or 1)) > 1 and (top is None or Decimal(str(u.ratio)) > Decimal(str(top.ratio))):
            top = u
    return top


def _pack_price(product, top) -> Decimal:
    if top is None:
        return Decimal(str(product.sale_price or 0))
    if top.sale_price is not None:
        return Decimal(str(top.sale_price))
    return Decimal(str(product.sale_price or 0)) * Decimal(str(top.ratio))


def _round_up(v: Decimal, step: int) -> Decimal:
    if step <= 0:
        return v.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return (v / step).to_integral_value(rounding=ROUND_CEILING) * step


def _money(v) -> Optional[float]:
    return None if v is None else float(Decimal(str(v)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


# ── Dorixona ───────────────────────────────────────────────────────────────────────────────────

@router.get("/match")
def match_reference_prices(
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*ALLOWED)),
):
    cid, _settings = _guard(db, user)
    idx = _ref_index(db)
    meta = db.query(func.count(PharmaRefPrice.id), func.max(PharmaRefPrice.updated_at)).one()
    products = (
        db.query(Product, ProductPharma)
        .outerjoin(ProductPharma, ProductPharma.product_id == Product.id)
        .filter(Product.company_id == cid, Product.is_deleted.isnot(True))
        .all()
    )
    units = _units_by_product(db, cid, [p.id for p, _ in products]) if idx["rows"] else {}
    # Tasnif nomi: bog'langan ma'lumotnoma, bo'lmasa MXIK kodi bo'yicha (ma'lumotnoma korxonalar uchun umumiy)
    tasnif: Dict[int, str] = {}
    if idx["rows"]:
        ref_ids = {p.mxik_reference_id for p, _ in products if p.mxik_reference_id}
        codes = {p.mxik_code for p, _ in products if p.mxik_code and not p.mxik_reference_id}
        by_id, by_code = {}, {}
        if ref_ids:
            by_id = dict(db.query(MxikReference.id, MxikReference.mxik_name).filter(MxikReference.id.in_(list(ref_ids))))
        if codes:
            by_code = dict(db.query(MxikReference.mxik_code, MxikReference.mxik_name)
                           .filter(MxikReference.mxik_code.in_(list(codes))))
        for p, _ in products:
            n = by_id.get(p.mxik_reference_id) if p.mxik_reference_id else by_code.get(p.mxik_code)
            if n and ":" in n:   # faqat dori tasnif ko'rinishi (modda - ATX: savdo nomi ...)
                tasnif[p.id] = n
    items = []
    for p, ph in products:
        if not idx["rows"]:
            break
        hit = _match_product(idx, p.name, ph.manufacturer if ph else None, tasnif.get(p.id))
        if hit is None:
            continue
        ref, confident, by_mxik = hit
        top = _top(units.get(p.id, []))
        ratio = Decimal(str(top.ratio)) if top is not None else Decimal(1)
        pack_price = _pack_price(p, top)
        cur_max = ph.max_retail_price if ph is not None else None
        items.append({
            "product_id": p.id,
            "product_name": p.name,
            "ref_id": ref["id"],
            "ref_trade_name": ref["trade_name"],
            "ref_package": ref["package"],
            "ref_manufacturer": ref["manufacturer"],
            "ref_retail": ref["retail"],
            "pack_ratio": float(ratio),
            "pack_name": top.name if top is not None else None,
            "pack_price": _money(pack_price),
            "current_max_pack": _money(Decimal(str(cur_max)) * ratio) if cur_max is not None else None,
            "over": float(pack_price) > ref["retail"] + 0.009,
            "confident": confident,
            "by_mxik": by_mxik,   # tasnif (MXIK) nomi bo'yicha topildi
        })
    items.sort(key=lambda x: (not x["over"], not x["confident"], x["product_name"] or ""))
    return {
        "items": items, "matched": len(items), "total_products": len(products),
        "ref_count": int(meta[0] or 0), "ref_updated_at": meta[1].isoformat() if meta[1] else None,
    }


@router.post("/apply")
def apply_reference_prices(
    body: ApplyIn,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*ALLOWED)),
):
    cid, settings = _guard(db, user)
    step = int(settings.get("price_round") or 0)
    ids = {i.product_id for i in body.items}
    products = {p.id: p for p in db.query(Product).filter(
        Product.company_id == cid, Product.id.in_(list(ids)), Product.is_deleted.isnot(True))}
    missing = ids - set(products)
    if missing:
        raise HTTPException(status_code=404, detail=f"Mahsulot topilmadi: {sorted(missing)[:10]}")
    refs = {r.id: r for r in db.query(PharmaRefPrice).filter(PharmaRefPrice.id.in_([i.ref_id for i in body.items]))}
    bad = {i.ref_id for i in body.items} - set(refs)
    if bad:
        raise HTTPException(status_code=404, detail=f"Referent narx topilmadi: {sorted(bad)[:10]}")
    units = _units_by_product(db, cid, ids)
    pharma = {ph.product_id: ph for ph in db.query(ProductPharma).filter(ProductPharma.product_id.in_(list(ids)))}
    limits = prices = 0
    for it in body.items:
        p, ref = products[it.product_id], refs[it.ref_id]
        plist = units.get(p.id, [])
        top = _top(plist)
        ratio = Decimal(str(top.ratio)) if top is not None else Decimal(1)
        ph = pharma.get(p.id)
        if ph is None:
            ph = ProductPharma(product_id=p.id, company_id=cid)
            db.add(ph)
            pharma[p.id] = ph
        ph.max_retail_price = (Decimal(str(ref.retail_uzs)) / ratio).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
        if ref.reg_number and not (ph.reg_number or "").strip():
            ph.reg_number = ref.reg_number[:100]
        limits += 1
        if it.new_pack_price is None:
            continue
        new_pack = Decimal(str(it.new_pack_price)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        old_pack = _pack_price(p, top)
        if new_pack == old_pack.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP):
            continue
        # Qoida (dori formasi bilan bir xil): eng katta qadoq narxi kiritiladi, kichik birliklar bo'linib yuqoriga
        # yaxlitlanadi; narxi saqlanmagan (NULL) birlik sotuvda quti narxidan o'zi hisoblanadi
        old = {"sale_price": str(p.sale_price),
               "units": {u.name: (str(u.sale_price) if u.sale_price is not None else None) for u in plist}}
        if top is None:
            p.sale_price = new_pack
        else:
            top.sale_price = new_pack
            p.sale_price = _round_up(new_pack / ratio, step)
            for u in plist:
                if u is not top and u.sale_price is not None:
                    u.sale_price = _round_up(new_pack * Decimal(str(u.ratio)) / ratio, step)
        log_action(
            db, "PRICE_CHANGE", "product", p.id, user.id, old_values=old,
            new_values={"sale_price": str(p.sale_price),
                        "units": {u.name: (str(u.sale_price) if u.sale_price is not None else None) for u in plist},
                        "source": "reference_price", "ref_id": ref.id},
            company_id=cid,
        )
        prices += 1
    db.commit()
    return {"updated": limits, "prices_changed": prices}


# ── Super admin: ro'yxatni yuklash ─────────────────────────────────────────────────────────────

@admin_router.get("")
def ref_prices_info(db: Session = Depends(get_db), user: User = Depends(require_roles(UserRole.super_admin))):
    cnt, upd = db.query(func.count(PharmaRefPrice.id), func.max(PharmaRefPrice.updated_at)).one()
    return {"count": int(cnt or 0), "updated_at": upd.isoformat() if upd else None}


def replace_reference_prices(db: Session, rows: List[RefRowIn]) -> int:
    """Butun ro'yxatni almashtiradi (eski qatorlar o'chiriladi). Takror `package_id` — oxirgisi qoladi."""
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    seen: Dict[int, dict] = {}
    plain: list = []
    for r in rows:
        d = r.model_dump()
        d["updated_at"] = now
        if d["package_id"] is not None:
            seen[d["package_id"]] = d
        else:
            plain.append(d)
    db.query(PharmaRefPrice).delete(synchronize_session=False)
    data = list(seen.values()) + plain
    db.bulk_insert_mappings(PharmaRefPrice, data)
    db.commit()
    _INDEX["key"] = None
    return len(data)


@admin_router.put("")
def upload_ref_prices(body: RefUploadIn, db: Session = Depends(get_db),
                      user: User = Depends(require_roles(UserRole.super_admin))):
    n = replace_reference_prices(db, body.rows)
    return {"count": n}
