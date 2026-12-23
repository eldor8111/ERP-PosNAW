"""Telegram AI reklama kampaniyalari (2 xil shablon + ro'yxatdan o'tmaganlarga SMS taklif)."""
import asyncio
import html
import json
import logging
import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx
from sqlalchemy import func  # type: ignore
from sqlalchemy.orm import Session  # type: ignore

from app.ai.providers.router import get_llm_router
from app.config import settings
from app.models.company import Company
from app.models.customer import Customer
from app.models.product import Product, ProductStatus
from app.models.sale import Sale, SaleItem
from app.models.tg_marketing import TgCampaign, TgCampaignDelivery
from app.services.eskiz_service import eskiz_service

logger = logging.getLogger(__name__)

DEFAULT_AUTO_ADS_SETTINGS: Dict[str, Any] = {
    "new_product_enabled": False,
    "new_product_hour": 10,
    "new_product_minute": 0,
    "high_demand_enabled": False,
    "high_demand_days": [0, 3],
    "high_demand_hour": 11,
    "high_demand_minute": 0,
    "high_demand_min_stock": 20,
    "inactive_enabled": False,
    "inactive_days": 14,
    "inactive_hour": 12,
    "inactive_minute": 0,
    "daily_cap": 1,
}


def normalize_auto_ads_settings(raw: Optional[dict]) -> Dict[str, Any]:
    """Kompaniyaning avtomatik reklama sozlamalarini xavfsiz standartlar bilan birlashtiradi."""
    out = dict(DEFAULT_AUTO_ADS_SETTINGS)
    if isinstance(raw, dict):
        for k in DEFAULT_AUTO_ADS_SETTINGS:
            if k in raw and raw[k] is not None:
                out[k] = raw[k]
    for hk in ("new_product_hour", "high_demand_hour", "inactive_hour"):
        try:
            out[hk] = max(0, min(23, int(out[hk])))
        except (TypeError, ValueError):
            out[hk] = DEFAULT_AUTO_ADS_SETTINGS[hk]
    for mk_key in ("new_product_minute", "high_demand_minute", "inactive_minute"):
        try:
            out[mk_key] = max(0, min(59, int(out[mk_key])))
        except (TypeError, ValueError):
            out[mk_key] = 0
    return out


def _is_time_due(now_local: datetime, cfg: Dict[str, Any], hour_key: str, min_key: str) -> bool:
    """Belgilangan soat va daqiqa yetib kelganini (15 daqiqalik oyna ichida) tekshiradi."""
    now_mins = now_local.hour * 60 + now_local.minute
    target_mins = int(cfg.get(hour_key, 0)) * 60 + int(cfg.get(min_key, 0))
    return 0 <= (now_mins - target_mins) <= 15


def _h(v: Any) -> str:
    return html.escape(str(v if v is not None else ""), quote=False)


def _fmt_price(v: Any) -> str:
    try:
        num = float(v or 0)
    except (TypeError, ValueError):
        num = 0.0
    return f"{num:,.0f}".replace(",", " ") + " so'm"


def get_audience_stats(db: Session, company_id: int) -> Dict[str, Any]:
    """Telegram ulangan, opt-out qilgan va faqat telefoni bor mijozlar soni."""
    base = db.query(Customer).filter(
        Customer.company_id == company_id,
        Customer.is_active == True,  # noqa: E712
    )
    tg_linked = base.filter(
        Customer.tg_chat_id.isnot(None),
        Customer.tg_chat_id != "",
        Customer.tg_promo_opt_out == False,  # noqa: E712
    ).count()
    tg_opted_out = base.filter(
        Customer.tg_chat_id.isnot(None),
        Customer.tg_chat_id != "",
        Customer.tg_promo_opt_out == True,  # noqa: E712
    ).count()
    sms_unlinked = base.filter(
        (Customer.tg_chat_id.is_(None)) | (Customer.tg_chat_id == ""),
        Customer.phone.isnot(None),
        Customer.phone != "",
    ).count()
    company = db.query(Company).filter(Company.id == company_id).first()
    from app.models.branch import Branch  # type: ignore
    branches = (
        db.query(Branch.id, Branch.name)
        .filter(Branch.company_id == company_id, Branch.is_active == True)  # noqa: E712
        .order_by(Branch.name.asc())
        .all()
    )
    return {
        "tg_linked_count": tg_linked,
        "tg_opted_out_count": tg_opted_out,
        "sms_unlinked_count": sms_unlinked,
        "bot_connected": bool(company and company.tg_bot_token),
        "bot_username": company.tg_bot_username if company else None,
        "sms_configured": bool(settings.ESKIZ_EMAIL and settings.ESKIZ_PASSWORD),
        "branches": [{"id": bid, "name": bname} for bid, bname in branches],
    }


def _render_personalized_text(template: str, company_name: str, customer: Optional[Customer] = None) -> str:
    """Xabar ichidagi {ism}/{name}/{kompaniya} teglarini xavfsiz HTML bilan almashtiradi."""
    text = str(template or "")
    raw_name = (getattr(customer, "name", None) or "").strip()
    safe_name = html.escape(raw_name, quote=False) if raw_name else "Hurmatli mijoz"
    safe_comp = html.escape(str(company_name or ""), quote=False)
    for token in ("{ism}", "{name}", "{{ism}}", "{{name}}"):
        if token in text:
            text = text.replace(token, safe_name)
    for token in ("{kompaniya}", "{company}", "{{kompaniya}}"):
        if token in text:
            text = text.replace(token, safe_comp)
    return text


def resolve_segment_audience(
    db: Session,
    company_id: int,
    segment: str = "all",
    target_customer_ids: Optional[List[int]] = None,
    preview_limit: int = 25,
) -> Dict[str, Any]:
    """Tanlangan segment bo'yicha faol Telegram mijozlar ID lari va qisqa ro'yxatini qaytaradi."""
    from app.models.branch import Branch  # type: ignore

    seg = (segment or "all").strip().lower()
    q = db.query(Customer).filter(
        Customer.company_id == company_id,
        Customer.is_active == True,  # noqa: E712
        Customer.tg_chat_id.isnot(None),
        Customer.tg_chat_id != "",
        Customer.tg_promo_opt_out == False,  # noqa: E712
    )

    if seg == "manual":
        ids = [int(x) for x in (target_customer_ids or []) if x]
        q = q.filter(Customer.id.in_(ids)) if ids else q.filter(False)
    elif seg == "no_debt":
        q = q.filter((Customer.debt_balance.is_(None)) | (Customer.debt_balance <= 0))
    elif seg == "with_debt":
        q = q.filter(Customer.debt_balance > 0)
    elif seg.startswith("branch:"):
        try:
            bid = int(seg.split(":", 1)[1])
            q = q.filter(Customer.branch_id == bid)
        except ValueError:
            q = q.filter(False)

    candidates = q.order_by(Customer.id.desc()).all()

    now = datetime.now(timezone.utc)
    since_30 = now - timedelta(days=30)
    since_14 = now - timedelta(days=14)
    cand_ids = [c.id for c in candidates]

    sales_30_cnt: Dict[int, int] = {}
    last_sale_map: Dict[int, datetime] = {}
    if cand_ids and seg in ("vip", "churning", "all") or cand_ids:
        agg_rows = (
            db.query(
                Sale.customer_id,
                func.count(Sale.id),
                func.max(Sale.created_at),
            )
            .filter(Sale.company_id == company_id, Sale.customer_id.in_(cand_ids))
            .group_by(Sale.customer_id)
            .all()
        )
        for cid, _, last_dt in agg_rows:
            if last_dt is not None:
                if last_dt.tzinfo is None:
                    last_dt = last_dt.replace(tzinfo=timezone.utc)
                last_sale_map[int(cid)] = last_dt

        recent_rows = (
            db.query(Sale.customer_id, func.count(Sale.id))
            .filter(
                Sale.company_id == company_id,
                Sale.customer_id.in_(cand_ids),
                Sale.created_at >= since_30,
            )
            .group_by(Sale.customer_id)
            .all()
        )
        sales_30_cnt = {int(cid): int(cnt or 0) for cid, cnt in recent_rows}

    if seg == "vip":
        filtered = [c for c in candidates if sales_30_cnt.get(c.id, 0) >= 2]
    elif seg == "churning":
        filtered = [
            c for c in candidates
            if c.id in last_sale_map and last_sale_map[c.id] < since_14
        ]
    else:
        filtered = candidates

    branch_names = dict(
        db.query(Branch.id, Branch.name).filter(Branch.company_id == company_id).all()
    )
    preview = []
    for c in filtered[:preview_limit]:
        last_dt = last_sale_map.get(c.id)
        days_ago = max(0, (now - last_dt).days) if last_dt else None
        preview.append({
            "id": c.id,
            "name": c.name,
            "phone": c.phone,
            "branch_name": branch_names.get(c.branch_id),
            "debt_balance": float(c.debt_balance or 0),
            "sales_30d": sales_30_cnt.get(c.id, 0),
            "last_sale_days": days_ago,
        })

    return {
        "segment": seg,
        "count": len(filtered),
        "customer_ids": [c.id for c in filtered],
        "preview": preview,
    }


def suggest_high_demand_products(db: Session, company_id: int, limit: int = 8) -> List[Dict[str, Any]]:
    """Oxirgi 30 kunda eng ko'p sotilgan (talab yuqori) mahsulotlarni topadi."""
    since = datetime.now(timezone.utc) - timedelta(days=30)
    rows = (
        db.query(
            Product.id,
            Product.name,
            Product.wholesale_price,
            Product.sale_price,
            Product.unit,
            Product.image_url,
            func.coalesce(func.sum(SaleItem.quantity), 0).label("sold_qty"),
        )
        .join(SaleItem, SaleItem.product_id == Product.id)
        .join(Sale, Sale.id == SaleItem.sale_id)
        .filter(
            Product.company_id == company_id,
            Product.is_deleted == False,  # noqa: E712
            Product.status == ProductStatus.active,
            Sale.company_id == company_id,
            Sale.created_at >= since,
        )
        .group_by(Product.id)
        .order_by(func.sum(SaleItem.quantity).desc())
        .limit(limit)
        .all()
    )
    if rows:
        return [
            {
                "id": r.id,
                "name": r.name,
                "wholesale_price": float(r.wholesale_price or 0),
                "sale_price": float(r.sale_price or 0),
                "unit": r.unit or "dona",
                "image_url": r.image_url,
                "sold_qty": float(r.sold_qty or 0),
            }
            for r in rows
        ]

    # Agar oxirgi 30 kunda sotuv bo'lmasa — faol mahsulotlardan namuna qaytaradi
    prods = (
        db.query(Product)
        .filter(
            Product.company_id == company_id,
            Product.is_deleted == False,  # noqa: E712
            Product.status == ProductStatus.active,
        )
        .order_by(Product.id.desc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": p.id,
            "name": p.name,
            "wholesale_price": float(p.wholesale_price or 0),
            "sale_price": float(p.sale_price or 0),
            "unit": p.unit or "dona",
            "image_url": p.image_url,
            "sold_qty": 0.0,
        }
        for p in prods
    ]


def _default_campaign_copy(
    company_name: str,
    campaign_type: str,
    products: List[Product],
    bot_username: Optional[str],
    custom_note: Optional[str] = None,
) -> Tuple[str, str, str]:
    lines = []
    for p in products:
        price = p.wholesale_price if (p.wholesale_price and float(p.wholesale_price) > 0) else p.sale_price
        lines.append(f"• <b>{_h(p.name)}</b> — {_fmt_price(price)} / {_h(p.unit or 'dona')}")
    items_block = "\n".join(lines) if lines else "• Yangi ulgurji mahsulotlar to'plami"
    note_line = f"\n\n📝 {_h(custom_note)}" if custom_note else ""

    if campaign_type == "promo":
        title = "🎁 Maxsus aksiya va ulgurji chegirma!"
        msg = (
            f"🎁 <b>Hurmatli {{ism}}, siz uchun maxsus aksiya!</b>\n\n"
            f"<b>{_h(company_name)}</b> mijozlari uchun cheklangan muddatli ulgurji taklif:\n\n"
            f"{items_block}{note_line}\n\n"
            f"⚡ Aksiya tugashidan oldin katalogdan ko'ring yoki pastdagi tugma orqali buyurtma bering!"
        )
    elif campaign_type == "high_demand":
        title = "🔥 Talab yuqori mahsulotlar yana sotuvda!"
        msg = (
            f"🔥 <b>Hozirgi kunda talab yuqori mahsulotlar sotuvda mavjud!</b>\n\n"
            f"Assalomu alaykum, {{ism}}! <b>{_h(company_name)}</b> omboriga xaridorlar ko'p so'rayotgan "
            f"eng talabgir mahsulotlar keldi:\n\n"
            f"{items_block}{note_line}\n\n"
            f"⏳ Zaxira tugamasidan hoziroq buyurtma bering — pastdagi tugmani bosing yoki botga sonini yozing!"
        )
    else:
        title = "🆕 Yangi mahsulot — do'koningiz rastalarida bo'lishi kerak!"
        msg = (
            f"🆕 <b>Bizda yangi mahsulot keldi!</b>\n\n"
            f"Assalomu alaykum, {{ism}}! <b>{_h(company_name)}</b> katalogiga yangi mahsulotlar qo'shildi — "
            f"bu mahsulot sizning do'koningiz rastalarida ham bo'lishi kerak:\n\n"
            f"{items_block}{note_line}\n\n"
            f"👇 Sinab ko'rish va buyurtma berish uchun tugmani bosing yoki shunchaki sonini yozib yuboring!"
        )

    bot_link = f"https://t.me/{bot_username}" if bot_username else "Telegram botimiz"
    first_name = products[0].name if products else "Yangi mahsulotlar"
    if campaign_type == "promo":
        sms = f"{company_name}: Aksiya ({first_name}) boshlandi! Katalog: {bot_link}"
    elif campaign_type == "high_demand":
        sms = f"{company_name}: Talab yuqori {first_name} sotuvda! Buyurtma uchun botimiz: {bot_link}"
    else:
        sms = f"{company_name}: Yangi mahsulot ({first_name}) keldi! Katalog va buyurtma: {bot_link}"
    return title, msg, sms[:160]


def generate_campaign_copy(
    db: Session,
    company: Company,
    campaign_type: str,
    products: List[Product],
    custom_note: Optional[str] = None,
) -> Tuple[str, str, str]:
    """2 xil reklama matni yaratadi (LLM + deterministik zaxira shablon)."""
    default_title, default_msg, default_sms = _default_campaign_copy(
        company.name, campaign_type, products, company.tg_bot_username, custom_note
    )
    if not products:
        return default_title, default_msg, default_sms

    prod_summary = ", ".join(
        f"{p.name} ({_fmt_price(p.wholesale_price or p.sale_price)})" for p in products[:5]
    )
    if campaign_type == "promo":
        style_hint = (
            "3-tur: 'Maxsus aksiya va ulgurji chegirma / bonus taklif' "
            "ma'nosida do'kon egalarini darhol buyurtma berishga undaydigan jozibador B2B aksiya matni yoz."
        )
    elif campaign_type == "new_product":
        style_hint = (
            "1-tur: 'Bizda yangi mahsulot keldi, bu mahsulot sizning do'koningiz rastalarida ham bo'lishi kerak' "
            "ma'nosida do'kon egalari uchun jozibador B2B reklama matni yoz."
        )
    else:
        style_hint = (
            "2-tur: 'Falon mahsulot bizda sotuvda mavjud, hozirgi kunda talab juda yuqori' "
            "ma'nosida shoshilinch buyurtmaga undaydigan B2B reklama matni yoz."
        )
    prompt = (
        f"Kompaniya: {company.name}\n"
        f"Mahsulotlar: {prod_summary}\n"
        f"Qo'shimcha izoh: {custom_note or '-'}\n"
        f"Uslub: {style_hint}\n"
        "Faqat Telegram HTML teglari (<b>, <i>) bilan chiroyli, qisqa (6-10 qator) o'zbekcha matn yoz. "
        "Narxlarni aynan berilganidek qoldir, o'zingdan narx to'qima."
    )
    try:
        router = get_llm_router()
        # Mock provayder bo'lsa chiroyli deterministik shablon afzal
        chain = router.get_fallback_chain()
        if not chain or chain == ["mock"]:
            return default_title, default_msg, default_sms
        resp = router.chat(
            system="Sen O'zbekiston ulgurji savdo kompaniyasi marketing yordamchisisisan.",
            messages=[{"role": "user", "content": prompt}],
            task_type="fast",
            max_tokens=450,
            temperature=0.4,
            allow_local_fallback=False,
            db=db,
            company_id=company.id,
        )
        content = (resp.content or "").strip()
        if content and len(content) > 25 and not content.startswith("[MOCK"):
            return default_title, content, default_sms
    except Exception as exc:
        logger.debug("generate_campaign_copy fallback: %s", exc)
    return default_title, default_msg, default_sms


async def send_campaign_async(campaign_id: int) -> None:
    """Kampaniyani Telegram (ulanganlarga) va ixtiyoriy Eskiz SMS (ulanmaganlarga) orqali yuboradi."""
    from app.database import SessionLocal
    db = SessionLocal()
    try:
        camp = db.query(TgCampaign).filter(TgCampaign.id == campaign_id).first()
        if not camp:
            return
        company = db.query(Company).filter(Company.id == camp.company_id).first()
        if not company:
            camp.status = "failed"
            db.commit()
            return

        await execute_campaign_send(db, company, camp)
    finally:
        db.close()


def _resolve_local_static_image(image_url: Optional[str]) -> Optional[bytes]:
    """Lokal `/static/...` rasmni xavfsiz o'qib oladi (path traversal'siz)."""
    if not image_url or not isinstance(image_url, str):
        return None
    raw = image_url.strip()
    if not raw.startswith("/static/"):
        return None
    static_root = os.path.realpath("static")
    rel = raw[len("/static/"):].lstrip("/\\")
    target = os.path.realpath(os.path.join(static_root, rel))
    if not target.startswith(static_root + os.sep) and target != static_root:
        return None
    if os.path.isfile(target):
        try:
            with open(target, "rb") as f:
                return f.read()
        except OSError:
            return None
    return None


async def _send_campaign_tg_message(
    client: httpx.AsyncClient,
    bot_token: str,
    chat_id: str,
    camp: TgCampaign,
    reply_markup: dict,
    photo_bytes: Optional[bytes] = None,
    text_override: Optional[str] = None,
) -> Tuple[bool, Optional[str]]:
    """Rasm bo'lsa `sendPhoto` (lokal fayl yoki URL), aks holda `sendMessage` yuboradi."""
    base = f"https://api.telegram.org/bot{bot_token}"
    text = text_override if text_override is not None else (camp.message_text or "")
    img_url = (getattr(camp, "image_url", None) or "").strip()

    try:
        if photo_bytes or (img_url.startswith(("http://", "https://"))):
            # Telegram sendPhoto caption limiti 1024 belgi
            if len(text) <= 1000:
                if photo_bytes:
                    resp = await client.post(
                        f"{base}/sendPhoto",
                        data={
                            "chat_id": chat_id,
                            "caption": text,
                            "parse_mode": "HTML",
                            "reply_markup": json.dumps(reply_markup),
                        },
                        files={"photo": ("promo.jpg", photo_bytes, "image/jpeg")},
                    )
                else:
                    resp = await client.post(
                        f"{base}/sendPhoto",
                        json={
                            "chat_id": chat_id,
                            "photo": img_url,
                            "caption": text,
                            "parse_mode": "HTML",
                            "reply_markup": reply_markup,
                        },
                    )
                data = resp.json() if resp.content else {}
                ok = resp.is_success and bool(data.get("ok"))
                return ok, None if ok else str(data.get("description") or f"HTTP {resp.status_code}")[:280]

            # Uzun matnda rasm alohida + matn tugmalar bilan alohida ketadi
            if photo_bytes:
                await client.post(
                    f"{base}/sendPhoto",
                    data={"chat_id": chat_id, "caption": f"<b>{_h(camp.title)}</b>", "parse_mode": "HTML"},
                    files={"photo": ("promo.jpg", photo_bytes, "image/jpeg")},
                )
            else:
                await client.post(
                    f"{base}/sendPhoto",
                    json={"chat_id": chat_id, "photo": img_url, "caption": f"<b>{_h(camp.title)}</b>", "parse_mode": "HTML"},
                )

        resp = await client.post(
            f"{base}/sendMessage",
            json={
                "chat_id": chat_id,
                "text": text,
                "parse_mode": "HTML",
                "reply_markup": reply_markup,
            },
        )
        data = resp.json() if resp.content else {}
        ok = resp.is_success and bool(data.get("ok"))
        return ok, None if ok else str(data.get("description") or f"HTTP {resp.status_code}")[:280]
    except Exception as exc:
        return False, str(exc)[:280]


def build_campaign_reply_markup(company: Company, camp: TgCampaign, chat_id: Optional[str] = None) -> dict:
    """Kampaniya xabari ostidagi inline tugmalar (buyurtma, Mini App katalog va opt-out bilan)."""
    kb_rows = []
    orders_on = getattr(company, "tg_orders_enabled", True) is not False
    cta_mode = (getattr(camp, "cta_mode", None) or "order_and_shop").strip()
    if orders_on and camp.product_ids and cta_mode in ("order_and_shop", "order_only"):
        kb_rows.append([{
            "text": "🛒 Buyurtma berish",
            "callback_data": f"tg_order:start_product:{camp.product_ids[0]}:{camp.id or 0}",
        }])
    if (
        cta_mode in ("order_and_shop", "shop_only")
        and chat_id
        and getattr(company, "id", None)
        and getattr(company, "tg_bot_token", None)
    ):
        try:
            from app.routers.telegram import _shop_base_url, _generate_shop_token
            tok = _generate_shop_token(str(chat_id), company.tg_bot_token)
            camp_q = f"&camp={camp.id}" if getattr(camp, "id", None) else ""
            shop_url = f"{_shop_base_url()}?c={company.id}&u={chat_id}&t={tok}{camp_q}"
            kb_rows.append([{"text": "🛍 Katalogda ochish", "web_app": {"url": shop_url}}])
        except Exception:
            pass
    kb_rows.append([{"text": "🔕 Reklamalarni o'chirish", "callback_data": "tg_promo:opt_out"}])
    return {"inline_keyboard": kb_rows}


async def send_single_campaign_message(
    bot_token: str,
    chat_id: str,
    company: Company,
    camp: TgCampaign,
    customer: Optional[Customer] = None,
) -> Tuple[bool, Optional[str]]:
    """Bitta mijozga kampaniya xabarini (rasm bo'lsa sendPhoto bilan) yuboradi."""
    reply_markup = build_campaign_reply_markup(company, camp, chat_id=chat_id)
    photo_bytes = _resolve_local_static_image(getattr(camp, "image_url", None))
    text_override = _render_personalized_text(camp.message_text or "", company.name, customer)
    async with httpx.AsyncClient(timeout=15) as client:
        return await _send_campaign_tg_message(
            client, bot_token, chat_id, camp, reply_markup, photo_bytes, text_override=text_override
        )


async def send_test_campaign_message(
    db: Session,
    company: Company,
    *,
    title: str,
    message_text: str,
    image_url: Optional[str],
    product_ids: List[int],
    cta_mode: str = "order_and_shop",
    target_customer_id: Optional[int] = None,
) -> Dict[str, Any]:
    """Kampaniyani ommaviy tarqatishdan oldin bitta sinov qabul qiluvchiga (mijoz yoki admin bot) yuboradi."""
    temp_camp = TgCampaign(
        id=0,
        company_id=company.id,
        title=title,
        message_text=message_text,
        image_url=image_url,
        product_ids=product_ids or [],
        cta_mode=cta_mode or "order_and_shop",
    )

    cust = None
    if target_customer_id:
        cust = (
            db.query(Customer)
            .filter(
                Customer.id == int(target_customer_id),
                Customer.company_id == company.id,
                Customer.tg_chat_id.isnot(None),
                Customer.tg_chat_id != "",
            )
            .first()
        )
        if not cust:
            return {"ok": False, "error": "Tanlangan mijozda Telegram ulanmagan"}

    if cust and company.tg_bot_token:
        ok, err = await send_single_campaign_message(
            company.tg_bot_token, str(cust.tg_chat_id), company, temp_camp, customer=cust
        )
        return {
            "ok": ok,
            "channel": "customer_bot",
            "target_name": cust.name,
            "error": err,
        }

    # Mijoz tanlanmagan bo'lsa Admin Bot orqali rahbar/admin Telegramiga preview yuboramiz
    from app.admin_tg_bot.notifications import prepare_send_with_db

    prepared = prepare_send_with_db(db, company.id, "sale")
    if prepared:
        admin_token, chat_ids = prepared
        sample_cust = (
            db.query(Customer)
            .filter(
                Customer.company_id == company.id,
                Customer.is_active == True,  # noqa: E712
                Customer.tg_chat_id.isnot(None),
                Customer.tg_chat_id != "",
            )
            .first()
        )
        rendered = _render_personalized_text(message_text, company.name, sample_cust)
        test_text = f"🧪 <b>TEST REKLAMA KO'RINISHI</b>\n\n{rendered}"
        photo_bytes = _resolve_local_static_image(image_url)
        markup = {"inline_keyboard": [[{"text": "🛒 Buyurtma berish (Namuna)", "callback_data": "noop"}]]}
        sent_cnt = 0
        last_err = None
        async with httpx.AsyncClient(timeout=15) as client:
            for cid in chat_ids[:5]:
                ok, err = await _send_campaign_tg_message(
                    client, admin_token, str(cid), temp_camp, markup, photo_bytes, text_override=test_text
                )
                if ok:
                    sent_cnt += 1
                else:
                    last_err = err
        return {
            "ok": sent_cnt > 0,
            "channel": "admin_bot",
            "sent_count": sent_cnt,
            "error": None if sent_cnt > 0 else (last_err or "Admin botiga yuborilmadi"),
        }

    return {
        "ok": False,
        "error": "Test yuborish uchun Admin boti ulanmagan yoki sinov mijozini tanlang",
    }


async def execute_campaign_send(
    db: Session,
    company: Company,
    camp: TgCampaign,
    target_customer_ids: Optional[List[int]] = None,
) -> TgCampaign:
    """Testlarda ham to'g'ridan-to'g'ri chaqirish mumkin bo'lgan asosiy yuborish funksiyasi."""
    camp.status = "sending"
    db.commit()

    if target_customer_ids is None:
        seg_val = (getattr(camp, "segment", None) or "all").strip().lower()
        seg_manual_ids = getattr(camp, "target_customer_ids", None)
        if seg_val != "all" or seg_manual_ids:
            resolved = resolve_segment_audience(
                db, company.id, segment=seg_val, target_customer_ids=seg_manual_ids, preview_limit=0
            )
            effective_ids = resolved["customer_ids"]
        else:
            effective_ids = None
    else:
        effective_ids = target_customer_ids

    tg_q = db.query(Customer).filter(
        Customer.company_id == company.id,
        Customer.is_active == True,  # noqa: E712
        Customer.tg_chat_id.isnot(None),
        Customer.tg_chat_id != "",
        Customer.tg_promo_opt_out == False,  # noqa: E712
    )
    if effective_ids is not None:
        tg_q = tg_q.filter(Customer.id.in_(effective_ids)) if effective_ids else tg_q.filter(False)
    tg_targets = tg_q.all()

    sms_targets = []
    if camp.send_sms_unlinked and effective_ids is None:
        sms_targets = (
            db.query(Customer)
            .filter(
                Customer.company_id == company.id,
                Customer.is_active == True,  # noqa: E712
                (Customer.tg_chat_id.is_(None)) | (Customer.tg_chat_id == ""),
                Customer.phone.isnot(None),
                Customer.phone != "",
            )
            .all()
        )

    camp.total_tg_targets = len(tg_targets)
    camp.total_sms_targets = len(sms_targets)
    camp.sent_tg_count = 0
    camp.failed_tg_count = 0
    camp.sent_sms_count = 0
    camp.failed_sms_count = 0
    db.commit()

    photo_bytes = _resolve_local_static_image(getattr(camp, "image_url", None))

    if company.tg_bot_token and tg_targets:
        async with httpx.AsyncClient(timeout=15) as client:
            for cust in tg_targets:
                reply_markup = build_campaign_reply_markup(company, camp, chat_id=str(cust.tg_chat_id))
                personalized_txt = _render_personalized_text(camp.message_text or "", company.name, cust)
                ok, err_msg = await _send_campaign_tg_message(
                    client,
                    company.tg_bot_token,
                    str(cust.tg_chat_id),
                    camp,
                    reply_markup,
                    photo_bytes,
                    text_override=personalized_txt,
                )
                if ok:
                    camp.sent_tg_count += 1
                    st = "sent"
                else:
                    camp.failed_tg_count += 1
                    st = "failed"
                db.add(TgCampaignDelivery(
                    campaign_id=camp.id,
                    company_id=company.id,
                    customer_id=cust.id,
                    channel="telegram",
                    status=st,
                    error=err_msg,
                ))
                await asyncio.sleep(0.05)  # Telegram rate limit (~20 msg/sec)

    if camp.send_sms_unlinked and sms_targets:
        bot_deep_link = (
            f"https://t.me/{company.tg_bot_username}?start=c_{camp.id}"
            if company.tg_bot_username
            else ""
        )
        base_sms = (camp.sms_text or "").strip()
        if bot_deep_link and bot_deep_link not in base_sms:
            if company.tg_bot_username and f"https://t.me/{company.tg_bot_username}" in base_sms:
                sms_body = base_sms.replace(f"https://t.me/{company.tg_bot_username}", bot_deep_link)
            else:
                sms_body = f"{base_sms} {bot_deep_link}".strip()
        else:
            sms_body = base_sms or f"{company.name}: Yangi mahsulotlar botimizda! {bot_deep_link}".strip()

        for cust in sms_targets:
            res = await eskiz_service.send_sms(str(cust.phone), sms_body[:160])
            if res.get("success"):
                camp.sent_sms_count += 1
                st = "sent"
                err_msg = None
            else:
                camp.failed_sms_count += 1
                st = "failed"
                err_msg = str(res.get("error") or "SMS xato")[:280]
            db.add(TgCampaignDelivery(
                campaign_id=camp.id,
                company_id=company.id,
                customer_id=cust.id,
                channel="sms",
                status=st,
                error=err_msg,
            ))

    camp.status = "sent"
    camp.sent_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(camp)
    return camp


def _eligible_customers_for_auto(db: Session, company_id: int, daily_cap: int, today_start_utc: datetime) -> List[int]:
    """Bugungi kunlik reklama limitidan oshmagan faol Telegram mijozlarini qaytaradi."""
    custs = (
        db.query(Customer.id)
        .filter(
            Customer.company_id == company_id,
            Customer.is_active == True,  # noqa: E712
            Customer.tg_chat_id.isnot(None),
            Customer.tg_chat_id != "",
            Customer.tg_promo_opt_out == False,  # noqa: E712
        )
        .all()
    )
    if not custs:
        return []
    cap = max(1, int(daily_cap or 1))
    counts = dict(
        db.query(TgCampaignDelivery.customer_id, func.count(TgCampaignDelivery.id))
        .filter(
            TgCampaignDelivery.company_id == company_id,
            TgCampaignDelivery.channel == "telegram",
            TgCampaignDelivery.status == "sent",
            TgCampaignDelivery.created_at >= today_start_utc,
        )
        .group_by(TgCampaignDelivery.customer_id)
        .all()
    )
    return [cid for (cid,) in custs if int(counts.get(cid, 0)) < cap]


async def run_auto_ads_tick(db: Session, now_local: datetime) -> int:
    """Avtomatik reklama qoidalarini tekshiradi va vaqti kelgan kampaniyalarni yuboradi."""
    from app.models.inventory import StockLevel
    from app.models.scheduler_run import SchedulerRun

    today = now_local.date()
    today_start_utc = datetime(today.year, today.month, today.day, tzinfo=timezone.utc) - timedelta(hours=5)
    companies = (
        db.query(Company)
        .filter(
            Company.is_active == True,  # noqa: E712
            Company.tg_bot_token.isnot(None),
            Company.tg_bot_token != "",
        )
        .all()
    )
    sent_campaigns = 0

    async def _dispatch_auto(
        company: Company,
        job_key: str,
        campaign_type: str,
        prods: List[Product],
        target_ids: List[int],
        custom_note: Optional[str] = None,
        override_title: Optional[str] = None,
    ) -> bool:
        if not target_ids:
            return False
        title, msg, sms = generate_campaign_copy(db, company, campaign_type, prods, custom_note=custom_note)
        first_img = next((p.image_url for p in prods if getattr(p, "image_url", None)), None)
        camp = TgCampaign(
            company_id=company.id,
            campaign_type=campaign_type,
            title=override_title or title,
            message_text=msg,
            image_url=first_img,
            product_ids=[p.id for p in prods],
            send_sms_unlinked=False,
            sms_text=sms,
            status="draft",
        )
        db.add(camp)
        db.add(SchedulerRun(job=job_key, scope=f"company:{company.id}", run_date=today, status="done"))
        db.commit()
        await execute_campaign_send(db, company, camp, target_customer_ids=target_ids)
        return True

    for company in companies:
        cfg = normalize_auto_ads_settings(getattr(company, "tg_auto_ads_settings", None))
        if not (cfg["new_product_enabled"] or cfg["high_demand_enabled"] or cfg["inactive_enabled"]):
            continue
        scope = f"company:{company.id}"
        daily_cap = cfg["daily_cap"]

        # 1. Yangi mahsulot kelganda (har kuni belgilangan soat va daqiqada, oxirgi 24 soatda qo'shilganlar)
        if cfg["new_product_enabled"] and _is_time_due(now_local, cfg, "new_product_hour", "new_product_minute"):
            job_key = "auto_ad_new_product"
            already = db.query(SchedulerRun).filter(
                SchedulerRun.job == job_key, SchedulerRun.scope == scope, SchedulerRun.run_date == today
            ).first()
            if not already:
                eligible_ids = _eligible_customers_for_auto(db, company.id, daily_cap, today_start_utc)
                since = datetime.now(timezone.utc) - timedelta(hours=24)
                new_prods = (
                    db.query(Product)
                    .filter(
                        Product.company_id == company.id,
                        Product.is_deleted == False,  # noqa: E712
                        Product.status == ProductStatus.active,
                        Product.created_at >= since,
                    )
                    .order_by(Product.id.desc())
                    .limit(5)
                    .all()
                )
                if new_prods and await _dispatch_auto(company, job_key, "new_product", new_prods, eligible_ids):
                    sent_campaigns += 1

        # 2. Talab yuqori tovarlar (haftalik tanlangan kunlarda)
        days = cfg["high_demand_days"] if isinstance(cfg["high_demand_days"], list) else [0, 3]
        if (
            cfg["high_demand_enabled"]
            and now_local.weekday() in days
            and _is_time_due(now_local, cfg, "high_demand_hour", "high_demand_minute")
        ):
            job_key = "auto_ad_high_demand"
            already = db.query(SchedulerRun).filter(
                SchedulerRun.job == job_key, SchedulerRun.scope == scope, SchedulerRun.run_date == today
            ).first()
            if not already:
                eligible_ids = _eligible_customers_for_auto(db, company.id, daily_cap, today_start_utc)
                top_rows = suggest_high_demand_products(db, company.id, limit=8)
                min_stock = float(cfg.get("high_demand_min_stock") or 0)
                picked_ids = []
                for row in top_rows:
                    if len(picked_ids) >= 3:
                        break
                    if min_stock > 0:
                        total_qty = sum(
                            float(s.quantity or 0)
                            for s in db.query(StockLevel).filter(StockLevel.product_id == row["id"]).all()
                        )
                        if total_qty < min_stock:
                            continue
                    picked_ids.append(row["id"])
                if picked_ids and eligible_ids:
                    prods = db.query(Product).filter(Product.id.in_(picked_ids)).all()
                    if await _dispatch_auto(company, job_key, "high_demand", prods, eligible_ids):
                        sent_campaigns += 1

        # 3. Faoliyatsiz mijozlarni qaytarish (tanlangan soat va daqiqada)
        if cfg["inactive_enabled"] and _is_time_due(now_local, cfg, "inactive_hour", "inactive_minute"):
            job_key = "auto_ad_inactive"
            already = db.query(SchedulerRun).filter(
                SchedulerRun.job == job_key, SchedulerRun.scope == scope, SchedulerRun.run_date == today
            ).first()
            if not already:
                eligible_ids = _eligible_customers_for_auto(db, company.id, daily_cap, today_start_utc)
                cutoff = datetime.now(timezone.utc) - timedelta(days=max(3, int(cfg.get("inactive_days") or 14)))
                recent_buyers = {
                    r[0] for r in db.query(Sale.customer_id).filter(
                        Sale.company_id == company.id,
                        Sale.customer_id.isnot(None),
                        Sale.created_at >= cutoff,
                    ).distinct().all()
                }
                inactive_ids = [cid for cid in eligible_ids if cid not in recent_buyers]
                if inactive_ids:
                    top_rows = suggest_high_demand_products(db, company.id, limit=3)
                    prods = db.query(Product).filter(Product.id.in_([r["id"] for r in top_rows])).all() if top_rows else []
                    if await _dispatch_auto(
                        company,
                        job_key,
                        "high_demand",
                        prods,
                        inactive_ids,
                        custom_note="Siz bilan yana hamkorlik qilishdan mamnunmiz — yangi partiyadan ulgurji narxda buyurtma bering.",
                        override_title="🔔 Faoliyatsiz mijozlarga eslatma",
                    ):
                        sent_campaigns += 1

    return sent_campaigns


async def run_scheduled_campaigns_tick(db: Session, now_utc: datetime) -> int:
    """Rejalashtirilgan (scheduled_at <= now_utc) reklama kampaniyalarini ishga tushiradi."""
    due = (
        db.query(TgCampaign)
        .filter(
            TgCampaign.status == "scheduled",
            TgCampaign.scheduled_at.isnot(None),
            TgCampaign.scheduled_at <= now_utc,
        )
        .order_by(TgCampaign.scheduled_at.asc())
        .all()
    )
    launched = 0
    for camp in due:
        claimed = (
            db.query(TgCampaign)
            .filter(TgCampaign.id == camp.id, TgCampaign.status == "scheduled")
            .update({"status": "sending"}, synchronize_session=False)
        )
        db.commit()
        if not claimed:
            continue
        db.refresh(camp)
        company = db.query(Company).filter(Company.id == camp.company_id).first()
        if not company:
            camp.status = "failed"
            db.commit()
            continue
        try:
            await execute_campaign_send(db, company, camp)
            launched += 1
        except Exception as exc:
            logger.error("[Scheduler] Rejalashtirilgan kampaniya #%s xatosi: %s", camp.id, exc)
            camp.status = "failed"
            db.commit()
    return launched
