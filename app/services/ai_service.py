"""
Mahalliy AI Tahlil Tizimi (Local Analytics Engine)
=====================================================
Hech qanday tashqi API (Google, Claude) ga bog'liq emas.
Ma'lumotlar bazasidagi raqamlarni tahlil qilib,
o'zbek tilida tayyor xulosalar, maslahatlar va javoblar beradi.
"""
import html
import re
from typing import Optional
from sqlalchemy.orm import Session
from sqlalchemy import func, desc
from datetime import date, timedelta, datetime

from app.models.sale import Sale, SaleItem
from app.models.product import Product
from app.models.customer import Customer
from app.models.inventory import StockLevel
from app.services.branch_daily_summary import branch_day_summary
from app.services.debt_scoring import categorize_customers
from app.services.ai_scope import (
    AIScope, scope_label, scope_sale_filter, company_branch_names,
)
from app.services.stock_report import low_stock_count_for_scope  # T2.3: yagona "kam qoldiq" ta'rifi
from app.utils.report_utils import (
    LOCAL_TZ, _date_range, local_today, day_sales_summary, sales_summary,
    sale_doc_filter, sale_or_return_filter, doc_sign, item_revenue_uzs,
)


# ─── Yordamchi funksiyalar ─────────────────────────────────────────────────

def _sf(v) -> float:
    """Safe float — None yoki noto'g'ri qiymatni 0.0 ga aylantiradi."""
    try:
        return float(v or 0)
    except (TypeError, ValueError):
        return 0.0


def _fmt(amount: float) -> str:
    """Raqamni chiroyli formatda yozadi: 1500000 → 1,500,000 so'm"""
    return f"{amount:,.0f} so'm"


def _pct_word(pct: float) -> str:
    if pct > 5:
        return f"🟢 +{abs(pct):.1f}% o'sish"
    elif pct < -5:
        return f"🔴 -{abs(pct):.1f}% pasayish"
    else:
        return f"⚪️ Barqaror ({pct:+.1f}%)"


# ─── Kontekst yig'uvchi ────────────────────────────────────────────────────

def build_daily_context(db: Session, company_id: int, scope: Optional[AIScope] = None) -> str:
    """Bugungi savdo haqida qisqacha matn kontekst. `scope` berilsa - faqat shu filial(lar) raqamlari."""
    today = local_today()
    sale_flt = scope_sale_filter(scope)
    s = day_sales_summary(db, company_id, today, sale_filter=sale_flt)
    start, end = _date_range(today, today)

    net_qty = func.sum(doc_sign() * SaleItem.quantity)
    top_q = (
        db.query(Product.name, net_qty.label("qty"))
        .join(SaleItem, SaleItem.product_id == Product.id)
        .join(Sale, Sale.id == SaleItem.sale_id)
        .filter(Sale.created_at >= start, Sale.created_at < end, Sale.company_id == company_id, sale_or_return_filter())
    )
    if sale_flt is not None:
        top_q = top_q.filter(sale_flt)
    top = top_q.group_by(Product.id, Product.name).order_by(net_qty.desc()).first()
    top_name = top[0] if top else "—"

    branch_line = ""
    if scope is None:
        branches = company_branch_names(db, company_id)
        if len(branches) > 1:
            branch_line = (
                f"Filiallar: {', '.join(branches)} — filial bo'yicha so'ralsa vositaning `branch` parametrini ishlating\n"
            )

    return (
        f"Hudud: {scope_label(scope)}\n"
        f"{branch_line}"
        f"Sana: {today}\n"
        f"Savdolar: {s['count']} ta\n"
        f"Jami tushum: {_fmt(s['gross'])}\n"
        f"Qaytarishlar: {s['returns_count']} ta, {_fmt(s['returns'])}\n"
        f"Sof tushum: {_fmt(s['net'])}\n"
        f"Naqd: {_fmt(s['cash'])}\n"
        f"Karta: {_fmt(s['card'])}\n"
        f"Nasiya (bugun): {_fmt(s['debt'])}\n"
        f"Eng ko'p sotilgan: {top_name}"
    )


# ─── Insights (3 ta karta) ────────────────────────────────────────────────

def get_insights(db: Session, company_id: int, scope: Optional[AIScope] = None) -> list:
    """Tahlil kartalarini qaytaradi — hech qanday API kerak emas.

    Savdo/zaxira `scope` bo'yicha; qarz hozircha filial bo'yicha emas - "butun korxona" yorlig'i bilan."""
    try:
        sale_flt = scope_sale_filter(scope)
        today = local_today()
        # Oxirgi 7 kun (bugun ham) va undan oldingi 7 kun — sof tushum (qaytarishlar ayirilgan)
        curr_start, _ = _date_range(today - timedelta(days=6), None)
        prev_start, _ = _date_range(today - timedelta(days=13), None)
        _, curr_end = _date_range(None, today)
        prev_sales = sales_summary(db, company_id, prev_start, curr_start, sale_filter=sale_flt)["net"]
        curr_sales = sales_summary(db, company_id, curr_start, curr_end, sale_filter=sale_flt)["net"]

        growth_pct = ((curr_sales - prev_sales) / prev_sales * 100) if prev_sales > 0 else 0.0
        trend_word = "o'sish" if growth_pct >= 0 else "pasayish"

        # Zaxira holati (mahsulotlar soni, doiradagi omborlar bo'yicha)
        low_stock = low_stock_count_for_scope(db, company_id, scope)

        # Qarz holati (T2.6 gacha filial bo'yicha emas - butun korxona)
        debt_data = categorize_customers(db, company_id)
        overdue = debt_data.get("overdue_count", 0)
        total_debt = debt_data.get("total_debt", 0)

        # Bugungi eng yaxshi soat
        peak_hour = _get_peak_hour(db, company_id, today, sale_flt)

        insights = [
            {
                "type": "growth",
                "icon": "📈" if growth_pct >= 0 else "📉",
                "title": "Haftalik tendensiya",
                "body": (
                    f"Hudud: {scope_label(scope)}. "
                    f"O'tgan haftaga nisbatan savdo {abs(growth_pct):.1f}% {trend_word} kuzatildi. "
                    f"Joriy hafta: {_fmt(curr_sales)}, o'tgan hafta: {_fmt(prev_sales)}."
                ),
                "color": "green" if growth_pct >= 0 else "red",
            },
            {
                "type": "warning",
                "icon": "⚠️",
                "title": "Zaxira va qarz holati",
                "body": (
                    f"{low_stock} ta mahsulot zaxirasi kam ({scope_label(scope)}). "
                    f"Umumiy nasiya qarzdorlik (butun korxona): {_fmt(total_debt)}. "
                    f"Muddati o'tgan (butun korxona): {overdue} ta mijoz."
                ),
                "color": "orange" if low_stock > 0 or overdue > 0 else "green",
            },
            {
                "type": "tip",
                "icon": "💡",
                "title": "Tavsiya",
                "body": _generate_tip(
                    growth_pct, low_stock, overdue, curr_sales, peak_hour
                ),
                "color": "blue",
            },
        ]
        return insights

    except Exception as e:
        import traceback
        print(f"[get_insights] xato: {traceback.format_exc()}")
        return [{
            "type": "warning", "icon": "⚠️",
            "title": "Yuklashda xatolik",
            "body": f"Ma'lumotni yuklashda xatolik: {str(e)}",
            "color": "red",
        }]


def _get_peak_hour(db: Session, company_id: int, today: date, sale_flt=None) -> int | None:
    """Bugungi eng gavjum soatni aniqlaydi (`sale_flt` - filial doirasi sharti)."""
    try:
        start, end = _date_range(today, today)
        q = (
            db.query(
                func.extract('hour', Sale.created_at).label("hr"),
                func.count(Sale.id).label("cnt")
            )
            .filter(
                Sale.created_at >= start,
                Sale.created_at < end,
                Sale.company_id == company_id,
                sale_doc_filter(),
            )
        )
        if sale_flt is not None:
            q = q.filter(sale_flt)
        result = (
            q.group_by(func.extract('hour', Sale.created_at))
            .order_by(desc("cnt"))
            .first()
        )
        return int(result[0]) if result else None
    except Exception:
        return None


def _generate_tip(growth_pct: float, low_stock: int, overdue: int,
                  curr_sales: float, peak_hour: int | None) -> str:
    """Vaziyatga qarab eng dolzarb maslahat beradi."""
    tips = []

    if overdue > 0:
        tips.append(f"Muddati o'tgan {overdue} ta qarzdorga Telegram orqali eslatma yuboring.")
    if low_stock > 0:
        tips.append(f"{low_stock} ta tovarni zudlik bilan buyurtma bering — zaxira tugab qolmoqda.")
    if growth_pct < -10:
        tips.append("Savdo pasaymoqda. Chegirmali aksiya yoki mijozlarga SMS jo'natishni o'ylab ko'ring.")
    elif growth_pct > 20:
        tips.append("Savdo yuqori sur'atda o'smoqda! Zaxirani oldindan to'ldirishni unutmang.")
    if peak_hour is not None:
        tips.append(f"Eng gavjum vaqt soat {peak_hour:02d}:00–{peak_hour+1:02d}:00. Bu vaqtda qo'shimcha kassir tayyor tursin.")

    if not tips:
        tips.append("Barcha ko'rsatkichlar me'yorda. Yaxshi ish davom ettirilsin!")

    return " ".join(tips[:2])  # Eng muhim 2 ta maslahat


# ─── Kunlik hisobot (Telegram uchun) ─────────────────────────────────────

MAX_BRANCH_LINES = 10   # Telegram 4096 belgi chegarasi uchun


def _branch_breakdown_lines(db: Session, company_id: int, day: date, scope: Optional[AIScope]) -> list:
    """`[ FILIALLAR KESIMI ]` bo'limi (T2.11). Bitta filialli korxona (yoki doira) uchun bo'sh ro'yxat."""
    if len(company_branch_names(db, company_id)) < 2:
        return []
    rows = branch_day_summary(db, company_id, day)
    if scope is not None:
        allowed = set(scope.branch_ids)
        rows = [r for r in rows if r["branch_id"] in allowed]
    if len(rows) < 2:
        return []
    rows.sort(key=lambda r: (-r["net"], r["name"]))
    lines = ["", "<b>[ FILIALLAR KESIMI ]</b>"]
    for r in rows[:MAX_BRANCH_LINES]:
        lines.append(f"🏬 <b>{html.escape(r['name'])}</b>")
        lines.append(f"    ▫️ Sof tushum: {_fmt(r['net'])}")
        lines.append(f"    ▫️ Xarajat: {_fmt(r['expense'])}")
        if r["shifts_closed"] > 0:
            lines.append(f"    ▫️ Yopilgan smenalar: {r['shifts_closed']} ta")
        if r["shortage"] > 0:
            lines.append(f"    ▫️ Kassa kamomadi: <b>{_fmt(r['shortage'])}</b>")
        if r["surplus"] > 0:
            lines.append(f"    ▫️ Kassa ortiqchasi: {_fmt(r['surplus'])}")
    rest = len(rows) - MAX_BRANCH_LINES
    if rest > 0:
        lines.append(f"…yana {rest} ta filial")
    return lines


def daily_report_data(db: Session, company_id: int, scope: Optional[AIScope] = None) -> dict:
    """Kunlik hisobot ko'rsatkichlari (Telegram matni va mobil ilova bildirishnomasi uchun yagona manba).
    Filial doirasida (`scope`) qarz bo'limi hisoblanmaydi (`debt_included=False`)."""
    today = local_today()
    yesterday = today - timedelta(days=1)
    sale_flt = scope_sale_filter(scope)

    # ── Bugungi savdolar (qisman/to'liq qaytarilganlari ham; qaytarishlar alohida) ──
    s = day_sales_summary(db, company_id, today, sale_filter=sale_flt)
    sales_count = s["count"]
    total = s["gross"]
    cash = s["cash"]
    card = s["card"]
    discount = s["discount"]
    debt_amount = s["debt"]
    refunds = s["returns_count"]
    refunds_amount = s["returns"]

    # ── Kechagi taqqoslash (sof tushum bo'yicha) ──
    yest_net = day_sales_summary(db, company_id, yesterday, sale_filter=sale_flt)["net"]
    diff_pct = ((s["net"] - yest_net) / yest_net * 100) if yest_net > 0 else 0.0

    # ── Top 3 mahsulot (UZS, qaytarishlar ayirilgan) ──
    start, end = _date_range(today, today)
    top_revenue = func.sum(doc_sign() * item_revenue_uzs())
    top_q = (
        db.query(Product.name, func.sum(doc_sign() * SaleItem.quantity).label("qty"),
                 top_revenue.label("rev"))
        .join(SaleItem, SaleItem.product_id == Product.id)
        .join(Sale, Sale.id == SaleItem.sale_id)
        .filter(
            Sale.created_at >= start,
            Sale.created_at < end,
            Sale.company_id == company_id,
            sale_or_return_filter(),
        )
    )
    if sale_flt is not None:
        top_q = top_q.filter(sale_flt)
    top_products = (
        top_q.group_by(Product.id, Product.name)
        .order_by(top_revenue.desc())
        .limit(3)
        .all()
    )

    # ── Zaxira holati (mahsulotlar soni, doiradagi omborlar bo'yicha) ──
    from app.models.company import Company
    stock_alert = db.query(Company.low_stock_alert).filter(Company.id == company_id).scalar() is not False
    low_stock = low_stock_count_for_scope(db, company_id, scope) if stock_alert else 0

    # ── Qarz holati (butun korxona; filial doirasida chiqarilmaydi) ──
    total_debtors = total_debt_all = overdue_count = 0
    if scope is None:
        try:
            debt_data = categorize_customers(db, company_id)
            total_debtors = debt_data.get("total_debtors", 0)
            total_debt_all = debt_data.get("total_debt", 0)
            overdue_count = debt_data.get("overdue_count", 0)
        except Exception:
            total_debtors = total_debt_all = overdue_count = 0

    peak = _get_peak_hour(db, company_id, today, sale_flt)
    return {
        "date": today, "sales_count": sales_count, "gross": total, "cash": cash, "card": card,
        "discount": discount, "debt": debt_amount, "refunds": refunds, "refunds_amount": refunds_amount,
        "net": s["net"], "yesterday_net": yest_net, "diff_pct": diff_pct,
        "top_products": [{"name": n, "qty": _sf(q), "revenue": _sf(r)} for n, q, r in top_products],
        "stock_alert": stock_alert, "low_stock": low_stock,
        "debt_included": scope is None, "debtors": total_debtors, "total_debt": total_debt_all,
        "overdue": overdue_count, "peak_hour": peak,
        "tip": _generate_tip(diff_pct, low_stock, overdue_count, total, peak),
    }


def build_daily_report(db: Session, company_id: int, company_name: str, scope: Optional[AIScope] = None,
                       include_branches: bool = True) -> str:
    """
    Kunlik to'liq hisobot matni (Telegram xabar uchun).
    Hech qanday AI API'siz — faqat matematik tahlil. `scope=None` - butun korxona (scheduler shunday chaqiradi).
    T3.16: `include_branches=False` (CompanyBot.report_by_branch o'chiq) — `[ FILIALLAR KESIMI ]` chiqmaydi;
    filial doirasidagi (`scope`) hisobotda qarz bo'limi YO'Q (filial kesimidagi qarz — T2.6); `Company.low_stock_alert`
    o'chiq bo'lsa zaxira bo'limi chiqmaydi.
    """
    d = daily_report_data(db, company_id, scope)
    today = d["date"]
    s = {"net": d["net"]}
    sales_count, total, cash, card = d["sales_count"], d["gross"], d["cash"], d["card"]
    discount, debt_amount, refunds, refunds_amount = d["discount"], d["debt"], d["refunds"], d["refunds_amount"]
    yest_net, diff_pct = d["yesterday_net"], d["diff_pct"]
    top_products = [(t["name"], t["qty"], t["revenue"]) for t in d["top_products"]]
    stock_alert, low_stock = d["stock_alert"], d["low_stock"]
    total_debtors, total_debt_all, overdue_count = d["debtors"], d["total_debt"], d["overdue"]

    # ── Matn yig'ish ──
    day_names = ["Dushanba", "Seshanba", "Chorshanba", "Payshanba", "Juma", "Shanba", "Yakshanba"]
    day_name = day_names[today.weekday()]

    lines = [
        f"🏢 <b>{company_name.upper()} | KUNLIK HISOBOT</b>",
        f"<i>Sana: {today.strftime('%d.%m.%Y')} | {day_name} | {datetime.now(LOCAL_TZ).strftime('%H:%M')} holatiga</i>",
        f"<i>Hudud: {scope_label(scope)}</i>",
        "➖➖➖➖➖➖➖➖➖➖➖➖➖",
        "",
        "<b>[ SAVDO KO'RSATKICHLARI ]</b>",
        f"▪️ Tranzaksiyalar soni: <b>{sales_count} ta</b>",
        f"▪️ Umumiy tushum: <b>{_fmt(total)}</b>",
        f"    ▫️ Naqd pul: {_fmt(cash)}",
        f"    ▫️ Karta orqali: {_fmt(card)}",
    ]

    if discount > 0:
        lines.append(f"    ▫️ Taqdim etilgan chegirma: {_fmt(discount)}")
    if debt_amount > 0:
        lines.append(f"    ▫️ Nasiyaga berilgan: {_fmt(debt_amount)}")
    if refunds > 0:
        lines.append(f"    ▫️ Qaytarilgan cheklar: {refunds} ta ({_fmt(refunds_amount)})")
        lines.append(f"▪️ Sof tushum: <b>{_fmt(s['net'])}</b>")

    # Kechagi bilan taqqoslash
    lines += [
        "",
        "<b>[ O'SISH DINAMIKASI ]</b>",
        f"▪️ Kechagiga nisbatan: <b>{_pct_word(diff_pct)}</b>",
        f"    ▫️ Kecha (sof): {_fmt(yest_net)}",
    ]

    # Filiallar kesimi (T2.11): faqat 2 va undan ortiq filial bo'lsa
    if include_branches:
        lines += _branch_breakdown_lines(db, company_id, today, scope)

    # Top mahsulotlar
    if top_products:
        lines += ["", "<b>[ TOP MAHSULOTLAR ]</b>"]
        for i, (name, qty, rev) in enumerate(top_products, 1):
            lines.append(f" {i}. {name} — {_sf(qty):.0f} dona ({_fmt(_sf(rev))})")

    # Zaxira (Company.low_stock_alert o'chiq bo'lsa bo'lim chiqmaydi)
    if stock_alert:
        lines += ["", "<b>[ ZAXIRA HOLATI ]</b>"]
        if low_stock > 0:
            lines.append(f" ⚠️ Diqqat: {low_stock} ta mahsulot zaxirasi kritik darajada!")
        else:
            lines.append(" ✔️ Ombor zaxiralari barqaror holatda.")

    # Qarz (filial hisobotida yo'q)
    if scope is None:
        lines += ["", "<b>[ MOLIYAVIY HOLAT (Nasiya) ]</b>"]
        if total_debtors > 0:
            lines.append(f"▪️ Faol qarzdorlar (butun korxona): <b>{total_debtors} ta</b>")
            lines.append(f"▪️ Umumiy nasiya (butun korxona): <b>{_fmt(total_debt_all)}</b>")
            if overdue_count > 0:
                lines.append(f" ❗️ Muddati o'tgan: <b>{overdue_count} ta mijoz</b>")
            else:
                lines.append(" ✔️ Muddati o'tgan qarzlar yo'q.")
        else:
            lines.append(" ✔️ Tizimda faol qarzdorlik mavjud emas.")

    # Umumiy baho va maslahat
    lines += ["", "➖➖➖➖➖➖➖➖➖➖➖➖➖", "<b>[ AI-TAHLIL VA TAVSIYALAR ]</b>"]
    lines.append(f"💡 <i>{d['tip']}</i>")

    lines += ["", "➖➖➖➖➖➖➖➖➖➖➖➖➖",
              "💼 <i>E-Code ERP tizimi orqali avtomatlashtirilgan</i>"]

    return "\n".join(lines)


# ─── Copilot (AI Chat) ───────────────────────────────────────────────────

def parse_copilot_intent(message: str, context: str = "") -> dict:
    """
    Foydalanuvchi xabaridan amalni aniqlaydi.
    Hech qanday AI API siz — regex va kalit so'zlar bilan ishlaydi.
    """
    msg = message.strip().lower()

    # ── Qarz to'lash ──
    debt_pay_patterns = [
        r"(.+?)\s+(?:qarz(?:ini)?|nasiya(?:sini)?)\s+(?:to'l|berdi|qaytard|to'ld|to'l[ao])",
        r"(.+?)\s+(\d[\d\s,.]*)\s*(?:so'm|sum)?\s*(?:to'ladi|berdi|qaytardi|to'ldi)",
        r"(\d[\d\s,.]*)\s*(?:so'm|sum)\s+(.+?)\s+(?:to'ladi|berdi|qaytardi)",
    ]

    for pat in debt_pay_patterns:
        m = re.search(pat, msg)
        if m:
            amount = _extract_amount(msg)
            name = _extract_name(msg, amount)
            if amount and name:
                return {"intent": "debt_payment", "customer_name": name, "amount": amount}

    # ── Qarz yozish / nasiya ──
    debt_add_patterns = [
        r"(.+?)\s+(?:nasiya|qarz(?:ga)?)\s+(?:oldi|yozd|olib ketdi)",
        r"(.+?)\s+(\d[\d\s,.]*)\s*(?:so'm|sum)?\s*(?:nasiya|qarz(?:ga)?)",
    ]
    for pat in debt_add_patterns:
        m = re.search(pat, msg)
        if m:
            amount = _extract_amount(msg)
            name = _extract_name(msg, amount)
            if amount and name:
                return {"intent": "add_debt", "customer_name": name, "amount": amount}

    # ── Savdo haqida savol ──
    if any(w in msg for w in ["bugun", "tushum", "sotuv", "savdo", "necha", "qancha", "jami"]):
        return {"intent": "query", "reply": _answer_from_context(msg, context)}

    # ── Salomlashish ──
    if any(w in msg for w in ["salom", "assalomu", "xayr", "ko'rishguncha", "rahmat"]):
        greetings = {
            "salom": "Salom! Men E-Code AI yordamchisiman. Savdo va qarz bo'yicha savollar bering.",
            "rahmat": "Iltifotingiz uchun rahmat! Yana yordam kerak bo'lsa, yozing.",
            "xayr": "Xayr! Muvaffaqiyatli savdolar tilayman! 🎯",
            "ko'rishguncha": "Ko'rishguncha! Sog' bo'ling! 👋",
        }
        for key, reply in greetings.items():
            if key in msg:
                return {"intent": "query", "reply": reply}

    # ── Zaxira so'rovi ──
    if any(w in msg for w in ["ombor", "zaxira", "qoldi", "stock", "mahsulot"]):
        return {
            "intent": "query",
            "reply": "Zaxira ma'lumotlari uchun ilovadagi «Ombor» bo'limiga o'ting yoki analitika sahifasini tekshiring."
        }

    # ── Umumiy javob ──
    return {
        "intent": "query",
        "reply": _answer_from_context(msg, context) or (
            "Kechirasiz, bu so'rovni tushunmadim. "
            "Masalan: «Ali 50000 so'm qarzini to'ladi» yoki «Bugungi savdo qancha?» deb yozing."
        )
    }


def _extract_amount(text: str) -> float | None:
    """Matndagi birinchi raqamni chiqarib oladi."""
    clean = re.sub(r"[,\s]", "", text)
    m = re.search(r"\d{3,}", clean)
    if m:
        return float(m.group())
    return None


def _extract_name(text: str, amount: float | None) -> str | None:
    """Matndagi ism qismini taxminiy chiqaradi."""
    # Raqamni olib tashlash
    clean = re.sub(r"\d[\d\s,.]*(?:so'm|sum)?", "", text)
    # Kalit so'zlarni olib tashlash
    stopwords = [
        "qarz", "nasiya", "to'ladi", "berdi", "qaytardi", "oldi", "yozdi",
        "olib", "ketdi", "to'ldi", "so'm", "sum", "ming", "mln"
    ]
    tokens = clean.strip().split()
    tokens = [t for t in tokens if t.lower() not in stopwords and len(t) > 1]
    name = " ".join(tokens[:2]).strip()
    return name if name else None


def _answer_from_context(msg: str, context: str) -> str:
    """Kontekst ma'lumotlaridan oddiy savolga javob beradi."""
    if not context:
        return ""

    lines = {line.split(":")[0].strip(): line.split(":", 1)[-1].strip()
             for line in context.splitlines() if ":" in line}

    if "bugun" in msg or "tushum" in msg or "jami" in msg:
        tushum = lines.get("Jami tushum", "")
        savdolar = lines.get("Savdolar", "")
        if tushum:
            return f"Bugun {savdolar} savdo qilindi, jami tushum: {tushum}."

    if "naqd" in msg or "cash" in msg:
        naqd = lines.get('Naqd', "ma'lumot yo'q")
        return f"Bugungi naqd pul tushumi: {naqd}."

    if "karta" in msg or "card" in msg:
        karta = lines.get('Karta', "ma'lumot yo'q")
        return f"Bugungi karta orqali tushum: {karta}."

    if "ko'p sotil" in msg or "top" in msg or "bestseller" in msg:
        val = lines.get("Eng ko'p sotilgan", "aniqlanmadi")
        return f"Bugun eng ko'p sotilgan mahsulot: {val}."

    return ""


# ─── Gemini fallback (agar kalit bo'lsa, sinab ko'radi) ─────────────────

def call_gemini(prompt: str, context: str = "") -> str:
    """
    Avval mahalliy AI ni ishlatadi.
    Agar GEMINI_API_KEY sozlangan bo'lsa va ishlasa — Gemini ni qo'shimcha sinaydi.
    Har doim biror javob qaytaradi.
    """
    local_result = _local_analyze(prompt, context)
    return local_result


def _local_analyze(prompt: str, context: str) -> str:
    """Mahalliy mantiq asosida savdo tahlilini qaytaradi."""
    ctx_lines = {}
    for line in context.splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            ctx_lines[k.strip()] = v.strip()

    tushum = ctx_lines.get("Jami tushum", "ma'lumot yo'q")
    savdolar = ctx_lines.get("Savdolar", "—")
    naqd = ctx_lines.get("Naqd", "—")
    karta = ctx_lines.get("Karta", "—")
    top = ctx_lines.get("Eng ko'p sotilgan", "—")
    nasiya = ctx_lines.get("Nasiya (bugun)", "")

    parts = [f"Bugun {savdolar} savdo amalga oshirildi, jami tushum {tushum}."]

    if naqd != "—" and karta != "—":
        parts.append(f"Naqd pul: {naqd}, karta: {karta}.")

    if nasiya and nasiya != "0 so'm":
        parts.append(f"Nasiyaga {nasiya} miqdorida tovar berildi.")

    if top and top != "—":
        parts.append(f"Bugungi eng ko'p sotilgan tovar: {top}.")

    return " ".join(parts)


# ─── Copilot action executor ─────────────────────────────────────────────


from sqlalchemy import or_
