"""Admin botga kassa ochilishi va yopilishi bo'yicha to'liq hisobot.

Ochilish: kim, qachon, qanday (qo'lda / smena bilan), boshlang'ich naqd, kassadagi qoldiq turlari bo'yicha,
oldingi yopilish (kim, qachon, sanalgan pul, farq).
Yopilish: kim ochdi/yopdi, davomiylik, sessiyadagi barcha kirim/chiqimlar turlari bo'yicha, sotuvlar soni va
summasi (qarzga, qaytarishlar), hisoblangan qoldiq, sanab topshirilgan pul, kamomad/ortiqcha, yopilgandan
keyingi qoldiq, smena ma'lumoti (smena bilan yopilgan bo'lsa).

Kassa yozilgandan (commit) KEYIN chaqiriladi: hisobot O'Z sessiyasida bazadan o'qiladi, xatolar yutiladi.
Vaqt: vaqt mintaqasisiz ustunlar Toshkent vaqtida saqlanadi (ulanish `SET TIME ZONE 'Asia/Tashkent'`).
"""
import logging
import re
from datetime import datetime
from decimal import Decimal
from typing import Optional

from app.utils.telegram_text import esc

logger = logging.getLogger(__name__)

PAY_NAMES = {"cash": "Naqd", "card": "Karta", "uzcard": "Uzcard", "humo": "Humo", "click": "Click", "payme": "Payme",
             "uzum": "Uzum", "bank": "Bank", "visa": "Visa", "keshbek": "Keshbek", "cashback": "Keshbek",
             "debt": "Qarz", "transfer": "O'tkazma"}

REF_NAMES = {
    "sale": "Sotuv", "sale_refund": "Qaytarish", "customer_payment": "Mijoz qarz to'lovi",
    "expense": "Xarajat", "chiqim": "Chiqim", "expense_void": "Xarajat bekor qilindi", "chiqim_revert": "Chiqim bekor qilindi",
    "transfer_in": "O'tkazma (kirim)", "transfer_out": "O'tkazma (chiqim)", "transfer_rejected": "Rad etilgan o'tkazma",
    "opening": "Boshlang'ich balans", "invest": "Investitsiya", "withdraw": "Pul olib chiqildi",
    "supplier_payment": "Ta'minotchiga to'lov", "purchase_order": "Xarid to'lovi", "purchase_order_delete": "Xarid bekor",
    "return_to_supplier": "Ta'minotchiga qaytarish", "delivery_fee": "Yetkazish haqi", "sale_delivery": "Yetkazib berish",
    "sale_delivery_cancel": "Yetkazish bekor", "sale_delete_revert": "Sotuv o'chirildi", "return_revert": "Qaytarish bekor",
    "restaurant_order": "Restoran buyurtma", "reservation_deposit": "Bron depoziti", "transaction_void": "Tranzaksiya bekor",
    "shift_shortage": "Smena kamomadi", "shift_surplus": "Smena ortiqchasi", "adjustment": "Tuzatish",
}
# Yopilishning o'z yozuvlari harakatlar ro'yxatida emas, alohida bo'limda ko'rsatiladi
CLOSING_REFS = ("closing_inkasso", "closing_adjustment")


def _sum(v) -> str:
    return f"{float(v or 0):,.0f}".replace(",", " ")


def _cur(c) -> str:
    c = (c or "UZS").upper()
    return "so'm" if c == "UZS" else esc(c)


def _local(dt) -> Optional[datetime]:
    """Bazadan o'qilgan vaqt: vaqt mintaqasisiz bo'lsa Toshkent vaqti (ulanish sozlamasi), aks holda o'giriladi."""
    if dt is None:
        return None
    from app.utils.report_utils import LOCAL_TZ
    if dt.tzinfo is None:
        return dt.replace(tzinfo=LOCAL_TZ)
    return dt.astimezone(LOCAL_TZ)


def _when(dt) -> str:
    d = _local(dt)
    return d.strftime("%d.%m.%Y %H:%M") if d else "-"


def _duration(a, b) -> str:
    a, b = _local(a), _local(b)
    if not a or not b:
        return ""
    mins = max(0, int((b - a).total_seconds() // 60))
    d, rem = divmod(mins, 1440)
    h, m = divmod(rem, 60)
    parts = ([f"{d} kun"] if d else []) + ([f"{h} soat"] if h else []) + [f"{m} daqiqa"]
    return " ".join(parts)


def _balance_lines(balances: dict, indent: str = "  ") -> list:
    """get_kassa_balances natijasi -> qatorlar (turlar bo'yicha, valyuta alohida)."""
    lines = []
    for ptype, items in (balances or {}).items():
        if ptype == "total" or not isinstance(items, list):
            continue
        for it in items:
            if abs(float(it.get("value") or 0)) < 0.005:
                continue
            lines.append(f"{indent}{esc(PAY_NAMES.get(ptype, ptype))}: <b>{_sum(it['value'])} {_cur(it.get('currency'))}</b>")
    return lines or [f"{indent}0 so'm"]


def _amount_map_lines(m: dict, indent: str = "  ", signed: bool = False) -> list:
    """{ptype: {currency: summa}} -> qatorlar. signed: farq (kamomad/ortiqcha)."""
    lines = []
    for ptype, by_cur in (m or {}).items():
        if not isinstance(by_cur, dict):
            by_cur = {"UZS": by_cur}
        for cur, v in by_cur.items():
            v = float(v or 0)
            if abs(v) < 0.005:
                continue
            name = esc(PAY_NAMES.get(ptype, ptype))
            if signed:
                # difference_summary: kutilgan - haqiqiy (> 0 -> kamomad)
                kind = "kamomad" if v > 0 else "ortiqcha"
                lines.append(f"{indent}{name}: <b>{kind} {_sum(abs(v))} {_cur(cur)}</b>")
            else:
                lines.append(f"{indent}{name}: <b>{_sum(v)} {_cur(cur)}</b>")
    return lines


def _user_name(db, uid) -> str:
    if not uid:
        return "-"
    from app.models.user import User
    u = db.query(User.name).filter(User.id == uid).first()
    return u[0] if u else f"#{uid}"


def _header(db, w) -> list:
    from app.models.branch import Branch
    lines = []
    if w.branch_id:
        b = db.query(Branch.name).filter(Branch.id == w.branch_id).first()
        if b:
            lines.append(f"🏪 Filial: {esc(b[0])}")
    lines.append(f"💼 Kassa: <b>{esc(w.name)}</b>")
    return lines


def _shift_id(note) -> Optional[int]:
    m = re.search(r"Smena #(\d+)", note or "")
    return int(m.group(1)) if m else None


def build_open_text(db, session_id: int) -> Optional[tuple]:
    """(company_id, branch_id, matn) yoki None."""
    from app.models.moliya import KassaSession, Wallet
    from app.routers.kassa import get_kassa_balances
    s = db.query(KassaSession).filter(KassaSession.id == session_id).first()
    if s is None:
        return None
    w = db.query(Wallet).filter(Wallet.id == s.wallet_id).first()
    if w is None:
        return None
    sid = _shift_id(s.note)
    lines = ["🔓 <b>Kassa ochildi</b>", *_header(db, w),
             f"👤 Ochdi: {esc(_user_name(db, s.opened_by))}", f"🕒 Vaqt: {_when(s.opened_at)}",
             "📌 Usul: " + (f"smena #{sid} bilan avtomatik" if sid else "qo'lda")]
    if float(s.opening_balance or 0) > 0:
        lines.append(f"💵 Boshlang'ich naqd (kiritildi): <b>{_sum(s.opening_balance)} so'm</b>")

    lines += ["", "<b>Kassadagi qoldiq (ochilishda):</b>", *_balance_lines(get_kassa_balances(w.id, db))]

    prev = db.query(KassaSession).filter(
        KassaSession.wallet_id == w.id, KassaSession.id != s.id, KassaSession.status == "closed",
    ).order_by(KassaSession.closed_at.desc().nullslast(), KassaSession.id.desc()).first()
    if prev is not None:
        lines += ["", "<b>Oldingi yopilish:</b>",
                  f"  {_when(prev.closed_at)}, yopdi: {esc(_user_name(db, prev.closed_by))}"]
        closing = prev.closing_summary or {}
        actual = closing.get("actual") if isinstance(closing, dict) else None
        if actual:
            lines += ["  Sanab topshirilgan:", *_amount_map_lines(actual, "    ")]
        diff = _amount_map_lines(prev.difference_summary or {}, "    ", signed=True)
        if diff:
            lines += ["  Farq:", *diff]
        elif actual:
            lines.append("  Farq yo'q")
    if s.note and not sid:
        lines += ["", f"📝 Izoh: {esc(s.note)}"]
    return w.company_id, w.branch_id, "\n".join(lines)


def _session_movements(db, s) -> list:
    """Sessiya kassa harakatlari: session_id bo'yicha + sessiyasiz yozilganlari ochilish-yopilish oralig'ida."""
    from sqlalchemy import and_, func, or_
    from app.models.moliya import KassaMovement
    cond = KassaMovement.session_id == s.id
    if s.opened_at is not None:
        window = [KassaMovement.session_id.is_(None), KassaMovement.created_at >= s.opened_at]
        if s.closed_at is not None:
            window.append(KassaMovement.created_at <= s.closed_at)
        cond = or_(cond, and_(*window))
    return db.query(
        KassaMovement.reference_type, KassaMovement.direction, KassaMovement.payment_type, KassaMovement.currency,
        func.count(KassaMovement.id), func.sum(KassaMovement.amount),
    ).filter(KassaMovement.wallet_id == s.wallet_id, cond).group_by(
        KassaMovement.reference_type, KassaMovement.direction, KassaMovement.payment_type, KassaMovement.currency,
    ).all()


def _sales_stats(db, s) -> Optional[dict]:
    from sqlalchemy import func
    from app.models.sale import Sale, SaleStatus
    if s.opened_at is None:
        return None
    q = db.query(Sale).filter(Sale.wallet_id == s.wallet_id, Sale.created_at >= s.opened_at)
    if s.closed_at is not None:
        q = q.filter(Sale.created_at <= s.closed_at)
    sales = q.filter(Sale.original_sale_id.is_(None), Sale.status != SaleStatus.cancelled).all()
    rets = q.filter(Sale.original_sale_id.isnot(None)).with_entities(func.count(Sale.id), func.sum(Sale.total_amount)).first()
    debt_n, debt_sum = 0, Decimal("0")
    for x in sales:
        d = sum(Decimal(str(v or 0)) for k, v in (x.debt_amounts or {}).items() if str(k).upper() == "UZS")
        if d > Decimal("0.009"):
            debt_n += 1
            debt_sum += d
    return {
        "count": len(sales), "total": sum(Decimal(str(x.total_amount or 0)) for x in sales),
        "debt_count": debt_n, "debt_sum": debt_sum,
        "ret_count": int(rets[0] or 0) if rets else 0, "ret_sum": Decimal(str(rets[1] or 0)) if rets else Decimal("0"),
    }


def build_close_text(db, session_id: int) -> Optional[tuple]:
    from app.models.moliya import KassaSession, Wallet
    from app.models.shift import Shift
    from app.routers.kassa import get_kassa_balances
    s = db.query(KassaSession).filter(KassaSession.id == session_id).first()
    if s is None:
        return None
    w = db.query(Wallet).filter(Wallet.id == s.wallet_id).first()
    if w is None:
        return None
    closing = s.closing_summary if isinstance(s.closing_summary, dict) else {}
    sid = _shift_id(closing.get("note") or s.note) if closing.get("source") == "shift" else None

    lines = ["🔒 <b>Kassa yopildi</b>", *_header(db, w),
             f"👤 Yopdi: {esc(_user_name(db, s.closed_by))}, {_when(s.closed_at)}",
             f"🔓 Ochgan: {esc(_user_name(db, s.opened_by))}, {_when(s.opened_at)}"]
    dur = _duration(s.opened_at, s.closed_at)
    if dur:
        lines.append(f"⏱ Ishlagan vaqt: {dur}")
    if sid:
        lines.append(f"📌 Smena #{sid} bilan birga yopildi")
    if float(s.opening_balance or 0) > 0:
        lines.append(f"💵 Boshlang'ich naqd: {_sum(s.opening_balance)} so'm")

    # Sessiya harakatlari (kirim / chiqim) turlar bo'yicha
    rows = [r for r in _session_movements(db, s) if r[0] not in CLOSING_REFS]
    tot_in, tot_out = {}, {}
    for title, direction, acc in (("Kirim", "in", tot_in), ("Chiqim", "out", tot_out)):
        part = sorted((r for r in rows if r[1] == direction), key=lambda r: -float(r[5] or 0))
        if not part:
            continue
        lines += ["", f"<b>{title}:</b>"]
        for ref, _d, ptype, cur, cnt, amount in part:
            name = REF_NAMES.get(ref or "", ref or "Boshqa")
            lines.append(f"  {esc(name)} ({esc(PAY_NAMES.get(ptype, ptype or '-'))}): <b>{_sum(amount)} {_cur(cur)}</b>"
                         + (f", {cnt} ta" if cnt and cnt > 1 else ""))
            key = (cur or "UZS").upper()
            acc[key] = acc.get(key, 0.0) + float(amount or 0)
    if tot_in or tot_out:
        lines.append("")
        for key in sorted(set(tot_in) | set(tot_out)):
            lines.append(f"Jami kirim: <b>{_sum(tot_in.get(key, 0))} {_cur(key)}</b>, "
                         f"jami chiqim: <b>{_sum(tot_out.get(key, 0))} {_cur(key)}</b>")
    else:
        lines += ["", "Sessiyada kirim-chiqim bo'lmadi"]

    st = _sales_stats(db, s)
    if st and (st["count"] or st["ret_count"]):
        lines += ["", f"🧾 Sotuvlar: <b>{st['count']} ta, {_sum(st['total'])} so'm</b>"]
        if st["debt_count"]:
            lines.append(f"  shundan qarzga: {st['debt_count']} ta, {_sum(st['debt_sum'])} so'm")
        if st["ret_count"]:
            lines.append(f"  qaytarishlar: {st['ret_count']} ta, {_sum(st['ret_sum'])} so'm")

    expected = s.expected_summary or closing.get("calculated") or {}
    lines += ["", "<b>Hisoblangan qoldiq (yopilishda):</b>", *_balance_lines(expected)]
    actual = closing.get("actual")
    if actual:
        lines += ["<b>Sanab topshirildi:</b>", *(_amount_map_lines(actual) or ["  0 so'm"])]
        diff = _amount_map_lines(s.difference_summary or {}, signed=True)
        lines += ["<b>Farq:</b>", *diff] if diff else ["✅ Farq yo'q"]

    if sid:
        sh = db.query(Shift).filter(Shift.id == sid).first()
        if sh is not None and sh.closing_cash is not None:
            lines += ["", f"<b>Smena #{sid} ({esc(_user_name(db, sh.cashier_id))}):</b>",
                      f"  Kutilgan naqd: {_sum(sh.expected_cash)} so'm",
                      f"  Sanalgan naqd: {_sum(sh.closing_cash)} so'm"]
            d = float(sh.cash_difference or 0)
            if abs(d) >= 0.01:
                lines.append(f"  {'Kamomad' if d < 0 else 'Ortiqcha'}: <b>{_sum(abs(d))} so'm</b>")
            else:
                lines.append("  Farq yo'q")
            if sh.handover_cash_amount:
                lines.append(f"  Topshirilgan naqd: {_sum(sh.handover_cash_amount)} so'm")

    lines += ["", "<b>Yopilgandan keyingi qoldiq:</b>", *_balance_lines(get_kassa_balances(w.id, db))]
    note = closing.get("note")
    if note and not sid:
        lines += ["", f"📝 Izoh: {esc(note)}"]
    return w.company_id, w.branch_id, "\n".join(lines)


def trigger_kassa_report(kind: str, session_id: Optional[int], db) -> None:
    """kind: "open" | "close". Commit'dan KEYIN shu so'rov sessiyasida matn tuziladi, Telegramga fonda yuboriladi
    (javobni kutdirmaydi). Bot sozlamasida moliya xabarlari yoqilgan bo'lsa yuboriladi. Xatolar yutiladi."""
    if not session_id:
        return
    try:
        built = (build_open_text if kind == "open" else build_close_text)(db, session_id)
        if not built:
            return
        company_id, branch_id, msg = built
        from app.admin_tg_bot.notifications import trigger_notification_with_db
        trigger_notification_with_db(db, company_id, msg, "finance", branch_id)
    except Exception as e:
        logger.error("Kassa %s hisobotini yuborib bo'lmadi (sessiya %s): %s", kind, session_id, e)
