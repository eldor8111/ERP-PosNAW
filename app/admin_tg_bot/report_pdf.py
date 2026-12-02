"""Admin bot: to'liq sotuv hisoboti PDF (kunlik / oylik).

Tarkibi: xulosa (cheklar, sotuv, qaytarish, chegirma, to'lov turlari, qarzga), kassirlar, mijozlar, tovarlar
va har bir sotuv (vaqt, chek, kassir, mijoz, tovar qatorlari: nomi, soni, narxi, summasi).
Summalar UZS (Sale.total_amount); valyutadagi tovar qatorida valyuta kodi yoziladi.
"""
from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import Optional

from fpdf import FPDF
from sqlalchemy.orm import Session

from app.models.customer import Customer
from app.models.product import Product
from app.models.sale import Sale, SaleItem, SalePayment
from app.models.user import User
from app.utils.report_utils import LOCAL_TZ, is_return_doc, local_day_start, sale_branch_filter, sale_or_return_filter
from app.utils.sale_pdf import _FONT_BOLD_CANDIDATES, _FONT_REGULAR_CANDIDATES, _first_existing

PAY_NAMES = {"cash": "Naqd", "card": "Karta", "uzcard": "Uzcard", "humo": "Humo", "click": "Click", "payme": "Payme",
             "uzum": "Uzum", "cashback": "Keshbek", "transfer": "O'tkazma", "bank": "Bank", "visa": "Visa"}
MAX_DETAIL_SALES = 3000      # batafsil ro'yxatdagi cheklar (oylik katta korxonada fayl juda og'irlashmasin)
_CHUNK = 900


def money(v) -> str:
    return f"{float(v or 0):,.0f}".replace(",", " ")


def qty(v) -> str:
    return f"{float(v or 0):,.3f}".rstrip("0").rstrip(".").replace(",", " ")


def _local(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        # Vaqt mintaqasisiz ustunlar Toshkent vaqtida saqlanadi (ulanish `SET TIME ZONE 'Asia/Tashkent'`)
        return dt.replace(tzinfo=LOCAL_TZ)
    return dt.astimezone(LOCAL_TZ)


def period_bounds(kind: str, day: Optional[date] = None):
    """(boshi, oxiri, sarlavha, fayl qismi): kunlik — shu kun, oylik — shu oy (Toshkent)."""
    from app.utils.report_utils import local_today
    day = day or local_today()
    if kind == "monthly":
        first = day.replace(day=1)
        nxt = date(first.year + 1, 1, 1) if first.month == 12 else date(first.year, first.month + 1, 1)
        return local_day_start(first), local_day_start(nxt), f"Oylik hisobot: {first:%m.%Y}", f"{first:%Y-%m}"
    return local_day_start(day), local_day_start(day + timedelta(days=1)), f"Kunlik hisobot: {day:%d.%m.%Y}", f"{day:%Y-%m-%d}"


def collect(db: Session, company_id: int, start: datetime, end: datetime, branch_id: Optional[int] = None) -> dict:
    """Davrdagi sotuv va qaytarish hujjatlari bilan to'liq ma'lumot."""
    q = db.query(Sale).filter(Sale.company_id == company_id, Sale.created_at >= start, Sale.created_at < end,
                              sale_or_return_filter())
    flt = sale_branch_filter(branch_id, db, company_id)
    if flt is not None:
        q = q.filter(flt)
    sales = q.order_by(Sale.created_at, Sale.id).all()
    ids = [s.id for s in sales]
    ret_ids = {r[0] for r in db.query(Sale.id).filter(Sale.id.in_(ids or [0]), is_return_doc()).all()} if ids else set()

    items, pays = defaultdict(list), defaultdict(list)
    for i in range(0, len(ids), _CHUNK):
        part = ids[i:i + _CHUNK]
        for it in db.query(SaleItem).filter(SaleItem.sale_id.in_(part)).order_by(SaleItem.id).all():
            items[it.sale_id].append(it)
        for sid, t, a in db.query(SalePayment.sale_id, SalePayment.payment_type, SalePayment.amount).filter(
                SalePayment.sale_id.in_(part)).all():
            pays[sid].append((str(t), float(a or 0)))
    pids = {it.product_id for lst in items.values() for it in lst}
    pnames = {pid: n for pid, n in db.query(Product.id, Product.name).filter(Product.id.in_(pids or [0])).all()}
    unames = {uid: n for uid, n in db.query(User.id, User.name).filter(
        User.id.in_({s.cashier_id for s in sales} or {0})).all()}
    cnames = {cid: n for cid, n in db.query(Customer.id, Customer.name).filter(
        Customer.id.in_({s.customer_id for s in sales if s.customer_id} or {0})).all()}

    summary = {"count": 0, "gross": 0.0, "returns_count": 0, "returns": 0.0, "discount": 0.0, "debt": 0.0}
    by_pay = defaultdict(float)
    cashiers = defaultdict(lambda: {"count": 0, "amount": 0.0, "returns": 0.0})
    customers = defaultdict(lambda: {"count": 0, "amount": 0.0, "debt": 0.0})
    products = defaultdict(lambda: {"qty": 0.0, "amount": 0.0, "unit": ""})
    rows = []
    for s in sales:
        is_ret = s.id in ret_ids
        sign = -1 if is_ret else 1
        total = float(s.total_amount or 0)
        cashier = unames.get(s.cashier_id, "-")
        customer = cnames.get(s.customer_id) if s.customer_id else None
        debt = sum(float(v or 0) * (1 if k == "UZS" else 0) for k, v in (s.debt_amounts or {}).items()) if not is_ret else 0.0
        if is_ret:
            summary["returns_count"] += 1
            summary["returns"] += total
            cashiers[cashier]["returns"] += total
        else:
            summary["count"] += 1
            summary["gross"] += total
            summary["discount"] += float(s.discount_amount or 0)
            summary["debt"] += debt
            cashiers[cashier]["count"] += 1
            cashiers[cashier]["amount"] += total
            c = customers[customer or "Mijozsiz"]
            c["count"] += 1
            c["amount"] += total
            c["debt"] += debt
            for t, a in pays[s.id]:
                if t != "debt":
                    by_pay[PAY_NAMES.get(t, t)] += a
        lines = []
        for it in items[s.id]:
            name = pnames.get(it.product_id, f"#{it.product_id}")
            cur = (it.currency_code or "UZS").upper()
            rate = float(it.exchange_rate or 1) or 1.0
            p = products[name]
            p["qty"] += sign * float(it.quantity or 0)
            p["amount"] += sign * float(it.subtotal or 0) * (rate if cur != "UZS" else 1.0)
            p["unit"] = it.unit or "dona"
            lines.append({"name": name, "qty": float(it.quantity or 0), "unit": it.unit or "dona",
                          "price": float(it.unit_price or 0), "sum": float(it.subtotal or 0),
                          "discount": float(it.discount or 0), "cur": cur})
        rows.append({"time": _local(s.created_at), "number": s.number, "cashier": cashier, "customer": customer,
                     "total": total, "is_return": is_ret, "debt": debt,
                     "pays": [(PAY_NAMES.get(t, t), a) for t, a in pays[s.id] if t != "debt" and a > 0], "lines": lines})
    summary["net"] = summary["gross"] - summary["returns"]
    return {"summary": summary, "by_pay": dict(by_pay), "cashiers": dict(cashiers), "customers": dict(customers),
            "products": dict(products), "rows": rows}


class _PDF(FPDF):
    def __init__(self, footer_text: str):
        super().__init__(orientation="P", unit="mm", format="A4")
        self._footer_text = footer_text
        reg = _first_existing(_FONT_REGULAR_CANDIDATES)
        bold = _first_existing(_FONT_BOLD_CANDIDATES)
        if reg:
            self.add_font("U", "", reg)
            self.add_font("U", "B", bold or reg)
            self.fn = "U"
        else:   # shrift topilmasa (faqat lotin) — Helvetica
            self.fn = "Helvetica"
        self.set_auto_page_break(True, margin=14)
        self.set_margins(10, 10, 10)

    def footer(self):
        self.set_y(-10)
        self.set_font(self.fn, "", 7)
        self.set_text_color(120, 120, 120)
        self.cell(0, 4, f"{self._footer_text}   |   {self.page_no()}-bet", align="C")
        self.set_text_color(0, 0, 0)


def _fit(pdf: FPDF, text: str, width: float) -> str:
    text = str(text or "")
    if pdf.get_string_width(text) <= width - 1.5:
        return text
    while text and pdf.get_string_width(text + "...") > width - 1.5:
        text = text[:-1]
    return text + "..."


def _table(pdf: _PDF, headers, widths, rows, aligns=None, bold_last=False):
    aligns = aligns or ["L"] * len(widths)
    pdf.set_font(pdf.fn, "B", 8)
    pdf.set_fill_color(232, 238, 252)
    for h, w, a in zip(headers, widths, aligns):
        pdf.cell(w, 6, _fit(pdf, h, w), border=1, align=a, fill=True)
    pdf.ln()
    pdf.set_font(pdf.fn, "", 8)
    for n, r in enumerate(rows):
        if bold_last and n == len(rows) - 1:
            pdf.set_font(pdf.fn, "B", 8)
        for v, w, a in zip(r, widths, aligns):
            pdf.cell(w, 5.5, _fit(pdf, v, w), border=1, align=a)
        pdf.ln()
    pdf.ln(3)


def _h(pdf: _PDF, text: str):
    pdf.set_font(pdf.fn, "B", 11)
    pdf.cell(0, 7, text, new_x="LMARGIN", new_y="NEXT")


def build_pdf(data: dict, *, company: str, title: str, branch: Optional[str] = None) -> bytes:
    now = datetime.now(LOCAL_TZ).strftime("%d.%m.%Y %H:%M")
    pdf = _PDF(f"{company} | {title} | {now} | E-Code ERP")
    pdf.add_page()
    pdf.set_font(pdf.fn, "B", 15)
    pdf.cell(0, 8, company, new_x="LMARGIN", new_y="NEXT")
    pdf.set_font(pdf.fn, "", 10)
    pdf.cell(0, 6, title + (f"  |  Filial: {branch}" if branch else "  |  Barcha filiallar"), new_x="LMARGIN", new_y="NEXT")
    pdf.set_font(pdf.fn, "", 8)
    pdf.set_text_color(110, 110, 110)
    pdf.cell(0, 5, f"Tayyorlandi: {now}", new_x="LMARGIN", new_y="NEXT")
    pdf.set_text_color(0, 0, 0)
    pdf.ln(2)

    s = data["summary"]
    _h(pdf, "Xulosa")
    rows = [["Sotuvlar (cheklar)", f"{s['count']} ta"], ["Jami sotuv", f"{money(s['gross'])} so'm"]]
    if s["returns_count"]:
        rows.append(["Qaytarishlar", f"{s['returns_count']} ta, {money(s['returns'])} so'm"])
        rows.append(["Sof tushum", f"{money(s['net'])} so'm"])
    if s["discount"]:
        rows.append(["Chegirma", f"{money(s['discount'])} so'm"])
    for name, a in sorted(data["by_pay"].items(), key=lambda x: -x[1]):
        rows.append([f"To'lov: {name}", f"{money(a)} so'm"])
    if s["debt"]:
        rows.append(["Qarzga sotildi", f"{money(s['debt'])} so'm"])
    if s["count"]:
        rows.append(["O'rtacha chek", f"{money(s['gross'] / s['count'])} so'm"])
    _table(pdf, ["Ko'rsatkich", "Qiymat"], [95, 95], rows, ["L", "R"])

    if data["cashiers"]:
        _h(pdf, "Kassirlar (kim sotdi)")
        cs = sorted(data["cashiers"].items(), key=lambda x: -x[1]["amount"])
        _table(pdf, ["Kassir", "Cheklar", "Sotuv, so'm", "Qaytarish, so'm"], [80, 25, 45, 40],
               [[n, str(v["count"]), money(v["amount"]), money(v["returns"])] for n, v in cs], ["L", "R", "R", "R"])

    if data["customers"]:
        _h(pdf, "Mijozlar (kimga sotildi)")
        cs = sorted(data["customers"].items(), key=lambda x: -x[1]["amount"])
        _table(pdf, ["Mijoz", "Cheklar", "Summa, so'm", "Qarzga, so'm"], [80, 25, 45, 40],
               [[n, str(v["count"]), money(v["amount"]), money(v["debt"]) if v["debt"] else "-"] for n, v in cs],
               ["L", "R", "R", "R"])

    if data["products"]:
        _h(pdf, "Tovarlar (nima sotildi)")
        ps = sorted(data["products"].items(), key=lambda x: -x[1]["amount"])
        _table(pdf, ["Tovar", "Miqdor", "Summa, so'm"], [120, 35, 35],
               [[n, f"{qty(v['qty'])} {v['unit']}", money(v["amount"])] for n, v in ps], ["L", "R", "R"])

    rows = data["rows"]
    if rows:
        pdf.add_page()
        _h(pdf, f"Barcha sotuvlar ({len(rows)} ta chek)")
        for r in rows[:MAX_DETAIL_SALES]:
            if pdf.get_y() > 265:
                pdf.add_page()
            pdf.set_font(pdf.fn, "B", 8)
            pdf.set_fill_color(244, 246, 250)
            head = (f"{r['time']:%d.%m %H:%M}  #{r['number']}" if r["time"] else f"#{r['number']}") + \
                (" qaytarish" if r["is_return"] else "")
            who = f"Kassir: {r['cashier']}" + (f"   Mijoz: {r['customer']}" if r["customer"] else "")
            pdf.cell(78, 5.5, _fit(pdf, head, 78), border="LTB", fill=True)
            pdf.cell(77, 5.5, _fit(pdf, who, 77), border="TB", fill=True)
            pdf.cell(35, 5.5, f"{'-' if r['is_return'] else ''}{money(r['total'])} so'm", border="RTB", align="R",
                     fill=True, new_x="LMARGIN", new_y="NEXT")
            pdf.set_font(pdf.fn, "", 7.5)
            for ln in r["lines"]:
                cur = "" if ln["cur"] == "UZS" else f" {ln['cur']}"
                pdf.cell(6, 4.6, "")
                pdf.cell(94, 4.6, _fit(pdf, ln["name"], 94))
                pdf.cell(25, 4.6, f"{qty(ln['qty'])} {ln['unit']}", align="R")
                pdf.cell(30, 4.6, f"x {money(ln['price'])}{cur}", align="R")
                pdf.cell(35, 4.6, f"{money(ln['sum'])}{cur}" + (f" (-{money(ln['discount'])})" if ln["discount"] else ""),
                         align="R", new_x="LMARGIN", new_y="NEXT")
            tail = ", ".join(f"{n} {money(a)}" for n, a in r["pays"])
            if r["debt"]:
                tail = (tail + ", " if tail else "") + f"qarzga {money(r['debt'])}"
            if tail:
                pdf.set_text_color(90, 90, 90)
                pdf.cell(6, 4.4, "")
                pdf.cell(184, 4.4, _fit(pdf, "To'lov: " + tail, 184), new_x="LMARGIN", new_y="NEXT")
                pdf.set_text_color(0, 0, 0)
            pdf.ln(1.2)
        if len(rows) > MAX_DETAIL_SALES:
            pdf.set_font(pdf.fn, "B", 9)
            pdf.cell(0, 6, f"... va yana {len(rows) - MAX_DETAIL_SALES} ta chek (to'liq ro'yxat saytdagi Hisobotlar bo'limida)",
                     new_x="LMARGIN", new_y="NEXT")
    else:
        pdf.set_font(pdf.fn, "", 10)
        pdf.cell(0, 8, "Bu davrda sotuv bo'lmadi.", new_x="LMARGIN", new_y="NEXT")
    return bytes(pdf.output())


def make_report_pdf(db: Session, company_id: int, kind: str, branch_id: Optional[int] = None,
                    day: Optional[date] = None):
    """(fayl nomi, PDF bayt, ma'lumot) — kind: 'daily' yoki 'monthly'."""
    from app.models.branch import Branch
    from app.models.company import Company
    start, end, title, stamp = period_bounds(kind, day)
    company = db.query(Company.name).filter(Company.id == company_id).scalar() or "Korxona"
    branch = db.query(Branch.name).filter(Branch.id == branch_id, Branch.company_id == company_id).scalar() \
        if branch_id else None
    data = collect(db, company_id, start, end, branch_id)
    pdf = build_pdf(data, company=company, title=title, branch=branch)
    prefix = "kunlik" if kind == "daily" else "oylik"
    return f"{prefix}-hisobot-{stamp}{'-filial-' + str(branch_id) if branch_id else ''}.pdf", pdf, data


def cashier_lines(data: dict, limit: int = 10) -> str:
    """Bot xabari uchun qisqa "kim sotdi" qatorlari (HTML-xavfsiz)."""
    from app.utils.telegram_text import esc
    cs = sorted(data.get("cashiers", {}).items(), key=lambda x: -x[1]["amount"])[:limit]
    if not cs:
        return ""
    return "\n\n👤 <b>Kassirlar:</b>\n" + "\n".join(
        f"  {esc(n)}: {v['count']} ta chek, {money(v['amount'])} so'm" for n, v in cs)
