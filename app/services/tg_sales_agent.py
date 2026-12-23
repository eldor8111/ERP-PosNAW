"""Telegram AI Savdo Agenti — mijozning erkin matn/so'rovini tushunib,
korxona katalogi va real ombor qoldig'i asosida buyurtma qoralamasini yig'adi.

Qat'iy xavfsizlik qoidalari:
- AI hech qachon narx, chegirma yoki ombor qoldig'ini o'zi o'ylab topmaydi.
- AI hech qachon bazaga to'g'ridan-to'g'ri buyurtma yozmaydi — faqat backend
  qoralama savatcha yaratadi va mijoz "✅ Tasdiqlash" tugmasini bosganda
  `Order` yozuvlari Python tranzaksiyasi orqali yaratiladi.
"""
import html
import json
import logging
import re
import uuid
from decimal import Decimal
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import or_  # type: ignore
from sqlalchemy.orm import Session  # type: ignore

from app.ai.providers.router import get_llm_router
from app.models.customer import Customer
from app.models.customer_prices import CustomerPrice
from app.models.inventory import StockLevel
from app.models.order import Order, OrderStatus
from app.models.product import Product, ProductStatus
from app.models.product_variant import ProductVariant
from app.models.tg_marketing import TgOrderDraft
from app.services.ai_tools_registry import _transliterate_to_cyrillic, _transliterate_to_latin
from app.services.shop_branch import pick_fulfillment_warehouse, resolve_order_branch, shop_warehouses

logger = logging.getLogger(__name__)

_SYSTEM_PROMPT = """Sen O'zbekiston ulgurji/chakana savdo kompaniyasining Telegram AI savdo yordamchisisan.
Mijoz xabarini tahlil qilib FAQAT sof JSON qaytar (boshqa matn yozma).

JSON formati:
{
  "action": "add_items" | "ask_price" | "show_cart" | "confirm_cart" | "clear_cart" | "chat",
  "items": [{"query": "mahsulot nomi", "qty": 1}],
  "reply": "agar action='chat' bo'lsa mijozga qisqa o'zbek/rus tilida javob"
}

Qoidalar:
- Mijoz mahsulot va son aytsa (masalan: "10 ta kola, 5 ta fanta"): action="add_items".
- Mijoz faqat narx/qoldiq so'rasa ("kola bormi, narxi qancha?"): action="ask_price", items=[{"query": "kola", "qty": 1}].
- Mijoz savatni ko'rmoqchi bo'lsa: action="show_cart".
- Mijoz "tasdiqlayman", "buyurtmani rasmiylashtiring" desa: action="confirm_cart".
- Mijoz "bekor qiling", "savatni tozalang" desa: action="clear_cart".
- Boshqa umumiy salom/savol bo'lsa: action="chat", reply="..." (narx yoki qoldiqni o'zingdan to'qima!).
"""

_CONFIRM_WORDS = ("tasdiq", "rasmiylashtir", "подтверд", "оформ")
_CANCEL_WORDS = ("bekor", "tozala", "отмен", "очист")
_CART_WORDS = ("savat", "savatcha", "korzin", "корзин")
_PRICE_WORDS = ("narx", "qancha", "bormi", "qoldiq", "цена", "сколько", "есть")


def _fmt_money(v: Decimal) -> str:
    return f"{float(v or 0):,.0f}".replace(",", " ") + " so'm"


def _h(value: Any) -> str:
    return html.escape(str(value if value is not None else ""), quote=False)


def _extract_json(raw: str) -> Optional[dict]:
    if not raw:
        return None
    s = raw.strip()
    if s.startswith("```"):
        s = re.sub(r"^```(?:json)?\s*", "", s)
        s = re.sub(r"\s*```$", "", s)
    try:
        obj = json.loads(s)
        return obj if isinstance(obj, dict) else None
    except Exception:
        m = re.search(r"\{.*\}", s, flags=re.DOTALL)
        if not m:
            return None
        try:
            obj = json.loads(m.group(0))
            return obj if isinstance(obj, dict) else None
        except Exception:
            return None


def _parse_local_intent(text: str) -> dict:
    """LLM ishlamasa yoki mock rejimda matndan deterministik intent ajratadi."""
    low = (text or "").strip().lower()
    if any(w in low for w in _CONFIRM_WORDS):
        return {"action": "confirm_cart", "items": []}
    if any(w in low for w in _CANCEL_WORDS):
        return {"action": "clear_cart", "items": []}
    if any(w in low for w in _CART_WORDS):
        return {"action": "show_cart", "items": []}

    parts = [p.strip() for p in re.split(r"[,;\n]+|\s+va\s+|\s+hamda\s+", text, flags=re.IGNORECASE) if p.strip()]
    items: List[Dict[str, Any]] = []
    for part in parts:
        # "10 ta kola", "10x kola", "10 kola"
        m1 = re.match(r"^(\d+)\s*(?:ta|dona|quti|pachka|kg|l|litr|x)?\s+(.+)$", part, flags=re.IGNORECASE)
        # "kola 10 ta", "kola 10"
        m2 = re.match(r"^(.+?)\s+(\d+)\s*(?:ta|dona|quti|pachka|kg|l|litr)?$", part, flags=re.IGNORECASE)
        if m1:
            qty = max(1, int(m1.group(1)))
            q = m1.group(2).strip()
            if q:
                items.append({"query": q, "qty": qty})
        elif m2 and not any(w in m2.group(1).lower() for w in ("narx", "bormi", "nechta")):
            qty = max(1, int(m2.group(2)))
            q = m2.group(1).strip()
            if q:
                items.append({"query": q, "qty": qty})

    if items:
        return {"action": "add_items", "items": items}

    if any(w in low for w in _PRICE_WORDS):
        cleaned = re.sub(
            r"\b(narxi|narx|qancha|bormi|qoldiq|qoldig'i|kerak|sotuvda|nechta|цена|сколько|есть)\b",
            " ",
            low,
        )
        cleaned = " ".join(cleaned.split()).strip(" ?!.")
        if cleaned:
            return {"action": "ask_price", "items": [{"query": cleaned, "qty": 1}]}

    # Agar oddiy mahsulot nomi yozilgan bo'lsa — qidirib ko'ramiz
    cleaned = " ".join(low.split()).strip(" ?!.")
    if 2 <= len(cleaned) <= 60:
        return {"action": "ask_price", "items": [{"query": cleaned, "qty": 1}]}

    return {
        "action": "chat",
        "items": [],
        "reply": "Buyurtma berish uchun mahsulot nomi va sonini yozing. Masalan: <b>10 ta kola, 5 ta fanta</b>",
    }


def _parse_intent(db: Session, company_id: int, text: str) -> dict:
    """Avval LLMRouter orqali intent oladi, xato/bo'sh bo'lsa local parserga tushadi."""
    try:
        router = get_llm_router()
        resp = router.chat(
            system=_SYSTEM_PROMPT,
            messages=[{"role": "user", "content": text}],
            task_type="fast",
            max_tokens=300,
            temperature=0.0,
            allow_local_fallback=True,
            db=db,
            company_id=company_id,
        )
        parsed = _extract_json(resp.content or "")
        if parsed and parsed.get("action"):
            return parsed
    except Exception as exc:
        logger.debug("tg_sales_agent LLM parse fallback: %s", exc)
    return _parse_local_intent(text)


def _company_shop_warehouse_ids(db: Session, company_id: int, branch_id: Optional[int]) -> List[int]:
    whs = shop_warehouses(db, company_id, branch_id)
    if not whs and branch_id is not None:
        whs = shop_warehouses(db, company_id, None)
    return [w.id for w in whs]


def _product_stock(db: Session, warehouse_ids: List[int], product_id: int, variant_id: Optional[int] = None) -> float:
    if not warehouse_ids:
        return 0.0
    q = db.query(StockLevel).filter(
        StockLevel.warehouse_id.in_(warehouse_ids),
        StockLevel.product_id == product_id,
    )
    if variant_id is not None:
        q = q.filter(StockLevel.variant_id == variant_id)
    return sum(float(s.quantity or 0) for s in q.all())


def _resolve_unit_price(
    db: Session,
    company,
    customer: Customer,
    product: Product,
    variant: Optional[ProductVariant] = None,
) -> Decimal:
    """Authoritative backend narxi: mijoz shaxsiy narxi -> ulgurji narx -> chakana narx."""
    if variant is None:
        cp = db.query(CustomerPrice).filter(
            CustomerPrice.company_id == company.id,
            CustomerPrice.customer_id == customer.id,
            CustomerPrice.product_id == product.id,
        ).first()
        if cp and cp.price is not None:
            return Decimal(str(cp.price))

    is_wholesale = (
        getattr(customer, "price_type", "sale") == "wholesale"
        or getattr(customer, "customer_type", "retail") == "distributor"
        or bool(getattr(company, "wholesale_mode_enabled", False))
    )
    if variant is not None:
        if is_wholesale and getattr(variant, "wholesale_price", None) not in (None, 0):
            return Decimal(str(variant.wholesale_price))
        if variant.sale_price is not None:
            return Decimal(str(variant.sale_price))

    if is_wholesale and getattr(product, "wholesale_price", None) not in (None, 0):
        return Decimal(str(product.wholesale_price))
    return Decimal(str(product.sale_price or 0))


def _search_products(db: Session, company_id: int, query_text: str, limit: int = 5) -> List[Product]:
    q_clean = (query_text or "").strip()
    if not q_clean:
        return []
    candidates = {q_clean, _transliterate_to_cyrillic(q_clean), _transliterate_to_latin(q_clean)}
    filters = []
    for term in candidates:
        t = term.strip()
        if t:
            filters.append(Product.name.ilike(f"%{t}%"))
            filters.append(Product.barcode.ilike(f"%{t}%"))
    if not filters:
        return []
    return (
        db.query(Product)
        .filter(
            Product.company_id == company_id,
            Product.is_deleted == False,  # noqa: E712
            Product.status == ProductStatus.active,
            or_(*filters),
        )
        .order_by(Product.name.asc())
        .limit(limit)
        .all()
    )


def _get_active_draft(db: Session, company_id: int, customer_id: int, chat_id: str) -> Optional[TgOrderDraft]:
    return (
        db.query(TgOrderDraft)
        .filter(
            TgOrderDraft.company_id == company_id,
            TgOrderDraft.customer_id == customer_id,
            TgOrderDraft.chat_id == str(chat_id),
            TgOrderDraft.status == "draft",
        )
        .order_by(TgOrderDraft.id.desc())
        .first()
    )


def _draft_keyboard(draft_id: int) -> dict:
    return {
        "inline_keyboard": [
            [
                {"text": "✅ Buyurtmani tasdiqlash", "callback_data": f"tg_order:confirm:{draft_id}"},
                {"text": "❌ Bekor qilish", "callback_data": f"tg_order:cancel:{draft_id}"},
            ]
        ]
    }


def _render_cart_text(draft: TgOrderDraft, warnings: Optional[List[str]] = None) -> str:
    items = list(draft.items_json or [])
    if not items:
        return "🛒 Savatchangiz hozircha bo'sh."
    total = Decimal("0")
    lines = ["🛒 <b>Buyurtma qoralamasi:</b>\n"]
    for idx, it in enumerate(items, 1):
        line_total = Decimal(str(it.get("line_total", 0)))
        total += line_total
        lines.append(
            f"{idx}. <b>{_h(it['name'])}</b>\n"
            f"   {it['qty']} {_h(it.get('unit') or 'dona')} × {_fmt_money(Decimal(str(it['unit_price'])))} = "
            f"<b>{_fmt_money(line_total)}</b>"
        )
    lines.append(f"\n💰 <b>Jami: {_fmt_money(total)}</b>")
    if warnings:
        lines.append("\n⚠️ " + "\n⚠️ ".join(_h(w) for w in warnings))
    lines.append("\nTasdiqlash uchun tugmani bosing yoki yana mahsulot yozib qo'shing.")
    return "\n".join(lines)


def _merge_items_into_draft(
    db: Session,
    company,
    customer: Customer,
    chat_id: str,
    resolved_items: List[Dict[str, Any]],
    campaign_id: Optional[int] = None,
) -> TgOrderDraft:
    draft = _get_active_draft(db, company.id, customer.id, chat_id)
    if not draft:
        draft = TgOrderDraft(
            company_id=company.id,
            customer_id=customer.id,
            chat_id=str(chat_id),
            items_json=[],
            status="draft",
            campaign_id=campaign_id,
        )
        db.add(draft)
        db.flush()
    elif campaign_id and not draft.campaign_id:
        draft.campaign_id = campaign_id

    existing = {
        (int(it["product_id"]), it.get("variant_id")): dict(it)
        for it in (draft.items_json or [])
    }
    for it in resolved_items:
        key = (int(it["product_id"]), it.get("variant_id"))
        if key in existing:
            existing[key]["qty"] = int(existing[key]["qty"]) + int(it["qty"])
            existing[key]["unit_price"] = str(it["unit_price"])
            existing[key]["line_total"] = str(Decimal(str(it["unit_price"])) * existing[key]["qty"])
        else:
            existing[key] = it

    draft.items_json = list(existing.values())
    db.commit()
    db.refresh(draft)
    return draft


def add_product_to_draft_by_id(
    db: Session,
    company,
    customer: Customer,
    chat_id: str,
    product_id: int,
    qty: int,
    campaign_id: Optional[int] = None,
) -> Tuple[str, Optional[dict]]:
    """Reklama tugmasidan tanlangan aniq mahsulotni savatchaga qo'shadi."""
    if qty <= 0:
        return "⚠️ Miqdor kamida 1 bo'lishi kerak.", None
    product = db.query(Product).filter(
        Product.id == product_id,
        Product.company_id == company.id,
        Product.is_deleted == False,  # noqa: E712
        Product.status == ProductStatus.active,
    ).first()
    if not product:
        return "❌ Bu mahsulot hozir sotuvda topilmadi.", None

    branch_id = resolve_order_branch(db, company, customer, None)
    wh_ids = _company_shop_warehouse_ids(db, company.id, branch_id)
    allow_oos = company.shop_allow_out_of_stock_orders is not False
    available = _product_stock(db, wh_ids, product.id)
    warnings: List[str] = []
    if not allow_oos and available < qty:
        return (
            f"⚠️ <b>{_h(product.name)}</b> omborda yetarli emas (mavjud: {int(max(0, available))} { _h(product.unit or 'dona')}).",
            None,
        )
    if available < qty:
        warnings.append(f"{product.name}: omborda {int(max(0, available))} ta bor (qolgani menejer tasdig'i bilan).")

    unit_price = _resolve_unit_price(db, company, customer, product)
    draft = _merge_items_into_draft(
        db,
        company,
        customer,
        chat_id,
        [{
            "product_id": product.id,
            "variant_id": None,
            "name": product.name,
            "unit": product.unit or "dona",
            "qty": int(qty),
            "unit_price": str(unit_price),
            "line_total": str(unit_price * int(qty)),
        }],
        campaign_id=campaign_id,
    )
    return _render_cart_text(draft, warnings), _draft_keyboard(draft.id)


def handle_customer_message(
    db: Session,
    company,
    customer: Customer,
    chat_id: str,
    text: str,
) -> Tuple[str, Optional[dict]]:
    """Mijozning erkin matn xabarini qayta ishlaydi (AI qidiruv + savatcha)."""
    intent = _parse_intent(db, company.id, text)
    action = intent.get("action") or "chat"

    if action == "show_cart":
        draft = _get_active_draft(db, company.id, customer.id, chat_id)
        if not draft or not draft.items_json:
            return "🛒 Savatchangiz bo'sh. Mahsulot nomi va sonini yozing (masalan: <i>10 ta kola</i>).", None
        return _render_cart_text(draft), _draft_keyboard(draft.id)

    if action == "clear_cart":
        draft = _get_active_draft(db, company.id, customer.id, chat_id)
        if draft:
            draft.status = "cancelled"
            db.commit()
        return "🗑 Savatchangiz tozalandi.", None

    if action == "confirm_cart":
        draft = _get_active_draft(db, company.id, customer.id, chat_id)
        if not draft or not draft.items_json:
            return "🛒 Tasdiqlash uchun savatchada mahsulot yo'q.", None
        reply, _, _ = confirm_draft(db, company, customer, draft.id)
        return reply, None

    branch_id = resolve_order_branch(db, company, customer, None)
    wh_ids = _company_shop_warehouse_ids(db, company.id, branch_id)
    allow_oos = company.shop_allow_out_of_stock_orders is not False

    if action == "ask_price":
        items = intent.get("items") or []
        if not items:
            return "🔍 Qaysi mahsulot narxini bilmoqchisiz? Nomini yozing.", None
        lines: List[str] = []
        found_any = False
        first_product = None
        for it in items[:5]:
            matches = _search_products(db, company.id, str(it.get("query") or ""), limit=3)
            for p in matches:
                found_any = True
                if first_product is None:
                    first_product = p
                price = _resolve_unit_price(db, company, customer, p)
                stock = _product_stock(db, wh_ids, p.id)
                stock_txt = f"{int(stock)} {p.unit or 'dona'}" if stock > 0 else "tugagan"
                lines.append(f"• <b>{_h(p.name)}</b> — {_fmt_money(price)} (qoldiq: {stock_txt})")
        if not found_any:
            return "🔎 Afsuski, bunday mahsulot katalogda topilmadi. Boshqa nom bilan yozib ko'ring.", None
        kb = None
        if first_product is not None:
            kb = {
                "inline_keyboard": [[
                    {"text": f"🛒 {first_product.name[:24]} buyurtma berish", "callback_data": f"tg_order:start_product:{first_product.id}"}
                ]]
            }
        return "📦 <b>Topilgan mahsulotlar:</b>\n\n" + "\n".join(lines), kb

    if action == "add_items":
        raw_items = intent.get("items") or []
        resolved: List[Dict[str, Any]] = []
        warnings: List[str] = []
        not_found: List[str] = []

        for it in raw_items[:15]:
            q_str = str(it.get("query") or "").strip()
            try:
                qty = max(1, int(it.get("qty") or 1))
            except (TypeError, ValueError):
                qty = 1
            matches = _search_products(db, company.id, q_str, limit=3)
            if not matches:
                not_found.append(q_str)
                continue

            product = matches[0]
            variant = db.query(ProductVariant).filter(ProductVariant.product_id == product.id).first()
            available = _product_stock(db, wh_ids, product.id, variant.id if variant else None)
            if not allow_oos and available < qty:
                warnings.append(f"{product.name}: omborda faqat {int(max(0, available))} ta bor (qo'shilmadi).")
                continue
            if available < qty:
                warnings.append(f"{product.name}: omborda {int(max(0, available))} ta bor.")

            unit_price = _resolve_unit_price(db, company, customer, product, variant)
            name = f"{product.name} ({variant.name})" if variant else product.name
            resolved.append({
                "product_id": product.id,
                "variant_id": variant.id if variant else None,
                "name": name,
                "unit": product.unit or "dona",
                "qty": qty,
                "unit_price": str(unit_price),
                "line_total": str(unit_price * qty),
            })

        if not resolved:
            msg_parts = []
            if not_found:
                msg_parts.append(f"🔎 Topilmadi: <b>{_h(', '.join(not_found))}</b>")
            if warnings:
                msg_parts.extend(f"⚠️ {_h(w)}" for w in warnings)
            if not msg_parts:
                msg_parts.append("Buyurtma uchun mahsulot nomi va sonini yozing (masalan: <i>10 ta kola</i>).")
            return "\n".join(msg_parts), None

        if not_found:
            warnings.append(f"Topilmagan mahsulotlar: {', '.join(not_found)}")
        draft = _merge_items_into_draft(db, company, customer, chat_id, resolved)
        return _render_cart_text(draft, warnings), _draft_keyboard(draft.id)

    reply = (intent.get("reply") or "").strip()
    if not reply:
        reply = (
            "Assalomu alaykum! Buyurtma berish uchun mahsulot nomi va sonini yozing.\n"
            "Masalan: <b>10 ta kola, 5 ta fanta</b>"
        )
    return _h(reply), None


def confirm_draft(
    db: Session,
    company,
    customer: Customer,
    draft_id: int,
) -> Tuple[str, List[Order], Optional[Tuple[str, List[str], str]]]:
    """Mijoz tasdiqlagan qoralamani real `Order` yozuvlariga aylantiradi."""
    draft = db.query(TgOrderDraft).filter(
        TgOrderDraft.id == draft_id,
        TgOrderDraft.company_id == company.id,
        TgOrderDraft.customer_id == customer.id,
    ).first()
    if not draft or draft.status != "draft" or not draft.items_json:
        return "ℹ️ Bu buyurtma qoralamasi allaqachon yakunlangan yoki topilmadi.", [], None

    branch_id = resolve_order_branch(db, company, customer, None)
    wh = pick_fulfillment_warehouse(db, company.id, branch_id)
    if not wh:
        return "❌ Buyurtmani qabul qilish uchun faol ombor topilmadi.", [], None

    wh_ids = _company_shop_warehouse_ids(db, company.id, branch_id)
    allow_oos = company.shop_allow_out_of_stock_orders is not False
    order_group_id = str(uuid.uuid4())
    created: List[Order] = []
    total_sum = Decimal("0")

    for it in draft.items_json:
        qty = int(it.get("qty") or 0)
        if qty <= 0:
            continue
        product = db.query(Product).filter(
            Product.id == int(it["product_id"]),
            Product.company_id == company.id,
            Product.is_deleted == False,  # noqa: E712
        ).first()
        if not product:
            continue
        variant = None
        if it.get("variant_id"):
            variant = db.query(ProductVariant).filter(
                ProductVariant.id == int(it["variant_id"]),
                ProductVariant.product_id == product.id,
            ).first()
        if not allow_oos:
            avail = _product_stock(db, wh_ids, product.id, variant.id if variant else None)
            if avail < qty:
                return (
                    f"⚠️ <b>{_h(product.name)}</b> qoldig'i yetarli emas ({int(max(0, avail))} ta bor).",
                    [],
                    None,
                )

        unit_price = _resolve_unit_price(db, company, customer, product, variant)
        line_total = unit_price * qty
        total_sum += line_total
        order = Order(
            order_group_id=order_group_id,
            company_id=company.id,
            customer_id=customer.id,
            branch_id=branch_id,
            warehouse_id=wh.id,
            product_id=product.id,
            variant_id=variant.id if variant else None,
            quantity=qty,
            unit_price=unit_price,
            total_amount=line_total,
            status=OrderStatus.pending,
            payment_type="cash",
            notes="Telegram AI savdo agenti orqali",
            delivery_type="delivery" if (customer.address or customer.lat) else "pickup",
            delivery_address=customer.address,
            delivery_lat=customer.lat,
            delivery_lng=customer.lng,
            contact_phone=customer.phone,
            campaign_id=getattr(draft, "campaign_id", None),
        )
        db.add(order)
        created.append(order)

    if not created:
        return "❌ Buyurtma yaratilmadi (mahsulotlar topilmadi).", [], None

    draft.status = "confirmed"
    draft.order_group_id = order_group_id
    db.commit()
    for o in created:
        db.refresh(o)

    first_id = created[0].id
    summary_lines = [
        f"✅ <b>Buyurtmangiz qabul qilindi!</b> (№ {first_id})\n",
        f"📦 Mahsulotlar: {len(created)} xil",
        f"💰 Jami summa: <b>{_fmt_money(total_sum)}</b>",
        "\nMenejer tez orada tasdiqlaydi.",
    ]

    admin_notify = None
    try:
        from app.admin_tg_bot.notifications import prepare_send_with_db
        prep = prepare_send_with_db(db, company.id, "order", branch_id)
        if prep:
            bot_token, chat_ids = prep
            items_txt = "\n".join(
                f"• {_h(it['name'])} × {it['qty']} = {_fmt_money(Decimal(str(it['line_total'])))}"
                for it in draft.items_json
            )
            admin_msg = (
                f"🤖 <b>Yangi Telegram AI buyurtma!</b> (№ {first_id})\n"
                f"👤 Mijoz: <b>{_h(customer.name)}</b> ({_h(customer.phone or '-')})\n\n"
                f"{items_txt}\n\n"
                f"💰 Jami: <b>{_fmt_money(total_sum)}</b>"
            )
            admin_notify = (bot_token, chat_ids, admin_msg)
    except Exception as exc:
        logger.debug("admin notification skipped: %s", exc)

    return "\n".join(summary_lines), created, admin_notify


def cancel_draft(db: Session, company_id: int, customer_id: int, draft_id: int) -> str:
    draft = db.query(TgOrderDraft).filter(
        TgOrderDraft.id == draft_id,
        TgOrderDraft.company_id == company_id,
        TgOrderDraft.customer_id == customer_id,
    ).first()
    if draft and draft.status == "draft":
        draft.status = "cancelled"
        db.commit()
    return "❌ Buyurtma qoralamasi bekor qilindi."
