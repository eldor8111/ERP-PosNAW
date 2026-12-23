"""Admin Telegram bot uchun rahbar savol-javob (AI Yordamchi) moduli.

Barcha hisob-kitoblar to'g'ridan-to'g'ri DB dan (company_id va branch_id doirasida)
olinadi — AI faqat berilgan raqamlar asosida tushunarli javob tuzadi.
"""
import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from sqlalchemy import func  # type: ignore
from sqlalchemy.orm import Session  # type: ignore

from app.ai.providers.router import get_llm_router
from app.models.customer import Customer
from app.models.inventory import StockLevel
from app.models.order import Order, OrderStatus
from app.models.product import Product, ProductStatus
from app.models.sale import Sale, SaleItem
from app.models.tg_marketing import TgCampaign
from app.models.warehouse import Warehouse
from app.utils.report_utils import day_sales_summary, local_today, sale_branch_filter
from app.utils.telegram_text import esc

logger = logging.getLogger(__name__)


def _money(v: Any) -> str:
    return f"{float(v or 0):,.0f}".replace(",", " ")


def collect_owner_snapshot(db: Session, company_id: int, branch_id: Optional[int] = None) -> Dict[str, Any]:
    """Korxonaning joriy savdo, qarz, ombor, buyurtma va reklama ko'rsatkichlari."""
    today = local_today()
    flt = sale_branch_filter(branch_id, db, company_id)
    today_sum = day_sales_summary(db, company_id, today, sale_filter=flt)

    # Top qarzdorlar
    debt_q = db.query(Customer).filter(
        Customer.company_id == company_id,
        Customer.is_active == True,  # noqa: E712
        Customer.debt_balance > 0,
    )
    if branch_id is not None:
        debt_q = debt_q.filter(Customer.branch_id == branch_id)
    total_debt = float(
        debt_q.with_entities(func.coalesce(func.sum(Customer.debt_balance), 0)).scalar() or 0
    )
    top_debtors = [
        {"name": c.name, "phone": c.phone or "", "debt": float(c.debt_balance or 0)}
        for c in debt_q.order_by(Customer.debt_balance.desc()).limit(5).all()
    ]

    # Omborda kam qolgan mahsulotlar
    st_q = (
        db.query(Product.id, Product.name, func.coalesce(func.sum(StockLevel.quantity), 0).label("qty"))
        .join(StockLevel, StockLevel.product_id == Product.id)
        .join(Warehouse, Warehouse.id == StockLevel.warehouse_id)
        .filter(
            Product.company_id == company_id,
            Product.is_deleted == False,  # noqa: E712
            Product.status == ProductStatus.active,
        )
    )
    if branch_id is not None:
        st_q = st_q.filter(Warehouse.branch_id == branch_id)
    low_stock = [
        {"name": name, "qty": float(qty or 0)}
        for _pid, name, qty in (
            st_q.group_by(Product.id, Product.name)
            .having(func.coalesce(func.sum(StockLevel.quantity), 0) <= 10)
            .order_by(func.coalesce(func.sum(StockLevel.quantity), 0).asc())
            .limit(5)
            .all()
        )
    ]

    # Oxirgi 7 kundagi TOP-5 xadavoy tovarlar
    since_7 = datetime.now(timezone.utc) - timedelta(days=7)
    top_q = (
        db.query(Product.name, func.coalesce(func.sum(SaleItem.quantity), 0).label("qty"))
        .join(SaleItem, SaleItem.product_id == Product.id)
        .join(Sale, Sale.id == SaleItem.sale_id)
        .filter(Sale.company_id == company_id, Sale.created_at >= since_7)
    )
    if branch_id is not None:
        top_q = top_q.filter(Sale.branch_id == branch_id)
    top_products = [
        {"name": name, "qty": float(qty or 0)}
        for name, qty in top_q.group_by(Product.name).order_by(func.sum(SaleItem.quantity).desc()).limit(5).all()
    ]

    # Kutilayotgan buyurtmalar
    ord_q = db.query(Order).filter(
        Order.company_id == company_id,
        Order.status == OrderStatus.pending,
    )
    if branch_id is not None:
        ord_q = ord_q.filter(Order.branch_id == branch_id)
    pending_orders_count = ord_q.count()
    pending_orders_sum = float(
        ord_q.with_entities(func.coalesce(func.sum(Order.total_amount), 0)).scalar() or 0
    )

    # Telegram reklama ROI (oxirgi 30 kun)
    since_30 = datetime.now(timezone.utc) - timedelta(days=30)
    camps = (
        db.query(TgCampaign)
        .filter(TgCampaign.company_id == company_id, TgCampaign.created_at >= since_30)
        .all()
    )
    camp_orders = (
        db.query(
            func.count(func.distinct(func.coalesce(Order.order_group_id, func.cast(Order.id, Order.order_group_id.type)))),
            func.coalesce(func.sum(Order.total_amount), 0),
        )
        .filter(
            Order.company_id == company_id,
            Order.campaign_id.isnot(None),
            Order.created_at >= since_30,
            Order.status != OrderStatus.cancelled,
        )
        .first()
    )

    return {
        "today_date": today.strftime("%d.%m.%Y"),
        "today_sales_count": int(today_sum.get("count") or 0),
        "today_sales_total": float(today_sum.get("total") or 0),
        "today_net_total": float(today_sum.get("net_amount", today_sum.get("total")) or 0),
        "total_debt": total_debt,
        "top_debtors": top_debtors,
        "low_stock": low_stock,
        "top_products_7d": top_products,
        "pending_orders_count": pending_orders_count,
        "pending_orders_sum": pending_orders_sum,
        "campaigns_30d": len(camps),
        "campaign_sent_tg": sum(int(c.sent_tg_count or 0) for c in camps),
        "campaign_clicks": sum(int(getattr(c, "clicks_count", 0) or 0) for c in camps),
        "campaign_orders": int((camp_orders[0] if camp_orders else 0) or 0),
        "campaign_revenue": float((camp_orders[1] if camp_orders else 0) or 0),
    }


def _fallback_answer(snap: Dict[str, Any], question: str) -> str:
    q = (question or "").lower()
    if any(k in q for k in ("qarz", "qarzdor", "dolg")):
        lines = [f"💰 <b>Jami mijozlar qarzdorligi:</b> {_money(snap['total_debt'])} so'm"]
        if snap["top_debtors"]:
            lines.append("\n<b>Eng ko'p qarzdorlar:</b>")
            for i, d in enumerate(snap["top_debtors"], 1):
                lines.append(f"{i}. {esc(d['name'])} — <b>{_money(d['debt'])} so'm</b>")
        else:
            lines.append("\n✅ Hozircha qarzdor mijoz yo'q.")
        return "\n".join(lines)

    if any(k in q for k in ("ombor", "qoldiq", "kam", "tugay", "tovar")):
        lines = []
        if snap["low_stock"]:
            lines.append("⚠️ <b>Omborda kam qolgan mahsulotlar (<=10):</b>")
            for it in snap["low_stock"]:
                lines.append(f"• {esc(it['name'])}: <b>{it['qty']:g}</b>")
        else:
            lines.append("✅ Hozircha kam qolgan mahsulot aniqlanmadi.")
        if snap["top_products_7d"]:
            lines.append("\n🔥 <b>Oxirgi 7 kunda eng ko'p sotilganlar:</b>")
            for p in snap["top_products_7d"]:
                lines.append(f"• {esc(p['name'])}: <b>{p['qty']:g}</b>")
        return "\n".join(lines)

    if any(k in q for k in ("reklama", "kampaniya", "bot", "marketing")):
        return (
            "📣 <b>Telegram reklama natijalari (30 kun):</b>\n\n"
            f"• Kampaniyalar: <b>{snap['campaigns_30d']} ta</b>\n"
            f"• Yetkazilgan xabarlar: <b>{snap['campaign_sent_tg']}</b>\n"
            f"• Tugma bosishlar: <b>{snap['campaign_clicks']}</b>\n"
            f"• Reklamadan buyurtmalar: <b>{snap['campaign_orders']} ta</b>\n"
            f"• Reklamadan tushum: <b>{_money(snap['campaign_revenue'])} so'm</b>"
        )

    if any(k in q for k in ("buyurtma", "zakaz", "kutil")):
        return (
            "🛒 <b>Kutilayotgan onlayn buyurtmalar:</b>\n\n"
            f"• Soni: <b>{snap['pending_orders_count']} ta</b>\n"
            f"• Jami summa: <b>{_money(snap['pending_orders_sum'])} so'm</b>"
        )

    return (
        f"📊 <b>Qisqacha biznes holati ({snap['today_date']}):</b>\n\n"
        f"• Bugungi savdo: <b>{snap['today_sales_count']} ta</b> — <b>{_money(snap['today_sales_total'])} so'm</b>\n"
        f"• Kutilayotgan buyurtmalar: <b>{snap['pending_orders_count']} ta</b> ({_money(snap['pending_orders_sum'])} so'm)\n"
        f"• Jami qarzdorlik: <b>{_money(snap['total_debt'])} so'm</b>\n"
        f"• Kam qolgan mahsulotlar: <b>{len(snap['low_stock'])} xil</b>\n"
        f"• Reklama tushumi (30 kun): <b>{_money(snap['campaign_revenue'])} so'm</b>"
    )


def answer_owner_question(
    db: Session,
    company_id: int,
    question: str,
    branch_id: Optional[int] = None,
) -> str:
    """Rahbar savoliga real DB ma'lumotlari asosida javob qaytaradi."""
    snap = collect_owner_snapshot(db, company_id, branch_id)
    try:
        router = get_llm_router()
        chain = router.get_fallback_chain()
        if chain and chain != ["mock"]:
            resp = router.chat(
                system=(
                    "Sen E-Code ERP tizimining biznes tahlilchisisan. Rahbar savoliga FAQAT berilgan "
                    "JSON ma'lumotlariga asoslanib o'zbek tilida, Telegram HTML formatida (<b>, <i>) qisqa "
                    "va aniq javob ber. Raqamlarni o'zingdan to'qib chiqarma."
                ),
                messages=[{
                    "role": "user",
                    "content": f"Ma'lumotlar:\n{json.dumps(snap, ensure_ascii=False)}\n\nSavol: {question}",
                }],
                task_type="fast",
                max_tokens=450,
                temperature=0.2,
                allow_local_fallback=False,
                db=db,
                company_id=company_id,
            )
            txt = (resp.content or "").strip()
            if txt and len(txt) > 10 and not txt.startswith("[MOCK"):
                return txt
    except Exception as exc:
        logger.debug("admin ai_qa fallback: %s", exc)
    return _fallback_answer(snap, question)


def find_churning_regular_customers(
    db: Session,
    company_id: int,
    inactive_days: int = 10,
    max_days: int = 45,
) -> list:
    """Kamida 2 marta xarid qilgan, lekin `inactive_days` kundan beri buyurtma bermagan doimiy mijozlar."""
    now = datetime.now(timezone.utc)
    recent_cut = now - timedelta(days=inactive_days)
    old_cut = now - timedelta(days=max_days)

    rows = (
        db.query(
            Customer.id,
            Customer.name,
            Customer.phone,
            func.count(Sale.id).label("cnt"),
            func.max(Sale.created_at).label("last_at"),
        )
        .join(Sale, Sale.customer_id == Customer.id)
        .filter(
            Customer.company_id == company_id,
            Customer.is_active == True,  # noqa: E712
            Sale.company_id == company_id,
        )
        .group_by(Customer.id, Customer.name, Customer.phone)
        .having(func.count(Sale.id) >= 2)
        .all()
    )
    out = []
    for cid, cname, phone, cnt, last_at in rows:
        if not last_at:
            continue
        if last_at.tzinfo is None:
            last_at = last_at.replace(tzinfo=timezone.utc)
        if old_cut <= last_at < recent_cut:
            days_ago = max(1, (now - last_at).days)
            out.append({
                "id": cid,
                "name": cname,
                "phone": phone or "-",
                "orders_count": int(cnt),
                "days_ago": days_ago,
            })
    out.sort(key=lambda r: r["days_ago"], reverse=True)
    return out[:10]


async def notify_churning_customers_tick(db: Session, now_local: datetime) -> int:
    """Har kuni 10:15 da tanaffus qilgan doimiy mijozlar haqida Admin botga eslatma yuboradi."""
    from app.admin_tg_bot.models import CompanyBot
    from app.admin_tg_bot.notifications import prepare_send_with_db, send_prepared
    from app.models.scheduler_run import SchedulerRun

    now_mins = now_local.hour * 60 + now_local.minute
    if not (10 * 60 + 15 <= now_mins <= 10 * 60 + 30):
        return 0
    today = now_local.date()
    sent = 0
    bots = db.query(CompanyBot).filter(CompanyBot.bot_type == "admin", CompanyBot.is_active == True).all()  # noqa: E712
    for b in bots:
        scope = f"company:{b.company_id}"
        already = db.query(SchedulerRun).filter(
            SchedulerRun.job == "admin_churn_alert",
            SchedulerRun.scope == scope,
            SchedulerRun.run_date == today,
        ).first()
        if already:
            continue
        churn = find_churning_regular_customers(db, b.company_id)
        if not churn:
            continue
        prep = prepare_send_with_db(db, b.company_id, "sale", None)
        if not prep:
            continue
        lines = [
            "📉 <b>Qayta buyurtma vaqti kelgan doimiy mijozlar:</b>\n",
            *[
                f"• <b>{esc(r['name'])}</b> ({esc(r['phone'])}) — oxirgi xarid {r['days_ago']} kun oldin ({r['orders_count']} marta olgan)"
                for r in churn[:8]
            ],
            "\n💡 Mijoz bilan bog'lanib yangi mahsulotlar taklif qiling.",
        ]
        db.add(SchedulerRun(job="admin_churn_alert", scope=scope, run_date=today, status="done"))
        db.commit()
        await send_prepared(prep[0], prep[1], "\n".join(lines))
        sent += 1
    return sent

