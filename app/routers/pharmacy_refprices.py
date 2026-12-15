"""Dorixona: davlat referent narxlari (eng yuqori chakana narx) ro'yxatini import qilish.

Sog'liqni saqlash vazirligi portali (mpa.uz / pharm.gov.uz) retseptli dorilar uchun eng yuqori chakana narxni
QADOQ (quti) bo'yicha e'lon qiladi. Ro'yxatda bizdagi shtrix-kod yoki MXIK yo'q, shuning uchun moslashtirish nom
bo'yicha: brend so'zi (kirill/lotin farqisiz) va mahsulot nomidagi barcha raqamlar (doza, soni) ro'yxat qatorida
bo'lishi shart. Natijani foydalanuvchi ko'rib tasdiqlaydi, keyin `apply` saqlaydi.

POST /api/pharmacy/reference-prices/match — Excel qatorlari (brauzerda o'qilgan) -> moslashuvlar (hech narsa yozmaydi)
POST /api/pharmacy/reference-prices/apply — tanlanganlar: `product_pharma.max_retail_price` (1 asosiy birlik uchun
    = qadoq narxi / eng katta qadoq nisbati), bo'sh bo'lsa ro'yxat raqami ham yoziladi.

Faqat dorixona moduli yoqilgan korxonada (aks holda 403).
"""
import re
from decimal import ROUND_HALF_UP, Decimal
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.branch_context import get_branch_context
from app.core.dependencies import require_roles
from app.database import get_db
from app.models.product import Product
from app.models.product_pharma import ProductPharma
from app.models.product_units import ProductUnit
from app.models.user import User, UserRole
from app.services.pharmacy import pharmacy_enabled

router = APIRouter(prefix="/pharmacy/reference-prices", tags=["Pharmacy"], dependencies=[Depends(get_branch_context)])

ALLOWED = (UserRole.admin, UserRole.director, UserRole.manager)
PHARMACY_DISABLED = "Dorixona moduli yoqilmagan"
MAX_ROWS = 30000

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
    "flakoni", "pokritie", "pokritiie", "pokritie", "obolochkoi", "plenochnoi", "kishechnorastvorimoi",
    "mg", "ml", "mkg", "g", "gr", "me", "ed", "dona", "sht", "n", "no", "x", "i", "v", "s", "po", "na", "dlia",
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


def _numbers(text: str) -> set:
    out = set()
    for m in _NUM.findall(text or ""):
        whole, _, frac = m.replace(",", ".").partition(".")
        frac = frac.rstrip("0")
        whole = whole.lstrip("0") or "0"
        out.add(f"{whole}.{frac}" if frac else whole)
    out.discard("1")   # "№1", "1 мл" — ro'yxatda ko'pincha yozilmaydi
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
_TASNIF = re.compile(r"^\s*(?P<inn>[^:]+?)\s*-\s*[A-Z]\d{2}[A-Z0-9]{0,4}\s*:\s*(?P<rest>.+)$")
_PARENS = re.compile(r"\([^)]*\)")


def _parse_product(name: str, manufacturer: Optional[str]) -> dict:
    """{brands: [savdo nomi so'zi, modda so'zi], words, nums, mfr} — tasnif nomida ATX kodi va qavslar chetlanadi."""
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
    return {"brands": seen, "words": set(_words(body)), "nums": _numbers(body), "mfr": set(_words(mfr))}


# ── Sxemalar ───────────────────────────────────────────────────────────────────────────────────

class RefRow(BaseModel):
    name: str = Field(..., max_length=500)
    manufacturer: Optional[str] = Field(None, max_length=300)
    reg_number: Optional[str] = Field(None, max_length=100)
    retail: float = Field(..., gt=0)


class MatchIn(BaseModel):
    rows: List[RefRow] = Field(..., max_length=MAX_ROWS)


class ApplyItem(BaseModel):
    product_id: int
    max_pack_price: float = Field(..., gt=0)
    reg_number: Optional[str] = Field(None, max_length=100)


class ApplyIn(BaseModel):
    items: List[ApplyItem] = Field(..., max_length=MAX_ROWS)


def _guard(db: Session, user: User) -> int:
    cid = user.company_id
    if cid is None or not pharmacy_enabled(db, cid):
        raise HTTPException(status_code=403, detail=PHARMACY_DISABLED)
    return cid


def _pack_ratios(db: Session, cid: int, ids) -> Dict[int, tuple]:
    """{product_id: (eng katta qadoq nisbati, shu qadoq narxi yoki None)}; qadoqsiz -> (1, None)."""
    out: Dict[int, tuple] = {}
    for pid, ratio, price in db.query(ProductUnit.product_id, ProductUnit.ratio, ProductUnit.sale_price).filter(
        ProductUnit.company_id == cid, ProductUnit.product_id.in_(list(ids)),
    ):
        r = Decimal(str(ratio or 1))
        if r > out.get(pid, (Decimal(1), None))[0]:
            out[pid] = (r, Decimal(str(price)) if price is not None else None)
    return out


def _money(v: Decimal) -> float:
    return float(v.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


@router.post("/match")
def match_reference_prices(
    body: MatchIn,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*ALLOWED)),
):
    cid = _guard(db, user)
    rows = []
    by_word: Dict[str, List[int]] = {}
    by_stem: Dict[str, List[int]] = {}
    for i, r in enumerate(body.rows):
        words = set(_words(r.name))
        rows.append({"words": words, "nums": _numbers(r.name), "mfr": set(_words(r.manufacturer or ""))})
        for w in words:
            by_word.setdefault(w, []).append(i)
            if len(w) >= 6:
                by_stem.setdefault(w[:6], []).append(i)

    products = (
        db.query(Product, ProductPharma)
        .outerjoin(ProductPharma, ProductPharma.product_id == Product.id)
        .filter(Product.company_id == cid, Product.is_deleted.isnot(True))
        .all()
    )
    packs = _pack_ratios(db, cid, [p.id for p, _ in products])
    items = []
    for p, ph in products:
        info = _parse_product(p.name, ph.manufacturer if ph else None)
        if not info["brands"]:
            continue
        brand = info["brands"][0]   # savdo nomi (tasnifda) yoki nomning birinchi so'zi
        pwords, pnums, pmfr = info["words"], info["nums"], info["mfr"]
        cands = set()
        for b in info["brands"]:
            cands.update(by_word.get(b, []))
            if len(b) >= 6:   # imlo farqi (essentsiale/essenciale): boshi bir xil uzun so'z ham
                cands.update(by_stem.get(b[:6], []))
        best, best_score, tie_prices = None, None, set()
        for i in cands:
            row = rows[i]
            if pnums - row["nums"]:
                continue   # doza yoki soni boshqa
            score = (2 if brand in row["words"] else 1) + len(pnums & row["nums"])
            score += len(pwords & row["words"]) / max(1, len(pwords | row["words"]))
            if pmfr and pmfr & row["mfr"]:
                score += 1
            if best_score is None or score > best_score + 1e-9:
                best, best_score, tie_prices = i, score, {body.rows[i].retail}
            elif abs(score - best_score) <= 1e-9:
                tie_prices.add(body.rows[i].retail)
                if body.rows[i].retail < body.rows[best].retail:
                    best = i   # teng nomzodlardan arzonrog'i (ko'rib chiqishga belgilanadi)
        if best is None:
            continue
        ref = body.rows[best]
        ratio, unit_price = packs.get(p.id, (Decimal(1), None))
        pack_price = unit_price if unit_price is not None else Decimal(str(p.sale_price or 0)) * ratio
        cur_max = ph.max_retail_price if ph is not None else None
        items.append({
            "product_id": p.id,
            "product_name": p.name,
            "manufacturer": ph.manufacturer if ph else None,
            "ref_index": best,
            "ref_name": ref.name,
            "ref_manufacturer": ref.manufacturer,
            "ref_reg_number": ref.reg_number,
            "ref_retail": ref.retail,
            "pack_ratio": float(ratio),
            "pack_price": _money(pack_price),
            "current_max_pack": _money(Decimal(str(cur_max)) * ratio) if cur_max is not None else None,
            "over": float(pack_price) > ref.retail + 0.009,
            # ishonchli: brend aynan, nomda raqam bor va hammasi mos, teng nomzodlar narxi bir xil
            "confident": brand in rows[best]["words"] and bool(pnums) and len(tie_prices) == 1,
        })
    items.sort(key=lambda x: (not x["over"], not x["confident"], x["product_name"] or ""))
    return {"items": items, "matched": len(items), "total_products": len(products), "total_rows": len(rows)}


@router.post("/apply")
def apply_reference_prices(
    body: ApplyIn,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*ALLOWED)),
):
    cid = _guard(db, user)
    ids = {i.product_id for i in body.items}
    found = {p.id for p in db.query(Product.id).filter(
        Product.company_id == cid, Product.id.in_(list(ids)), Product.is_deleted.isnot(True))}
    missing = ids - found
    if missing:
        raise HTTPException(status_code=404, detail=f"Mahsulot topilmadi: {sorted(missing)[:10]}")
    packs = _pack_ratios(db, cid, ids)
    pharma = {ph.product_id: ph for ph in db.query(ProductPharma).filter(ProductPharma.product_id.in_(list(ids)))}
    updated = 0
    for it in body.items:
        ratio = packs.get(it.product_id, (Decimal(1), None))[0]
        per_unit = (Decimal(str(it.max_pack_price)) / ratio).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
        ph = pharma.get(it.product_id)
        if ph is None:
            ph = ProductPharma(product_id=it.product_id, company_id=cid)
            db.add(ph)
            pharma[it.product_id] = ph
        ph.max_retail_price = per_unit
        if it.reg_number and not (ph.reg_number or "").strip():
            ph.reg_number = it.reg_number.strip()[:100]
        updated += 1
    db.commit()
    return {"updated": updated}
