import asyncio
import logging
import threading
from aiogram import Bot
from aiogram.client.session.aiohttp import AiohttpSession
from aiogram.exceptions import TelegramBadRequest
from aiogram.enums import ParseMode
from aiogram.client.default import DefaultBotProperties
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup
from app.database import SessionLocal
from app.admin_tg_bot.models import CompanyBot
from app.admin_tg_bot.message_utils import describe_location
from app.admin_tg_bot.recipients import resolve_recipients
from app.utils.telegram_text import esc, split_html_message, strip_tags

logger = logging.getLogger(__name__)

# Telegram so'rovi uchun umumiy timeout (soniya): sekin javob chekni uzoq ushlab turmasin
BOT_REQUEST_TIMEOUT = 10


def _prepare_send(company_id: int, notif_type: str, branch_id=None):
    """DB qismi (sinxron, `asyncio.to_thread` ichida): (bot_token, [chat_id]) yoki None."""
    db = SessionLocal()
    try:
        return prepare_send_with_db(db, company_id, notif_type, branch_id)
    finally:
        db.close()


def prepare_send_with_db(db, company_id: int, notif_type: str, branch_id=None):
    """`_prepare_send` ning o'zi, berilgan sessiyada (so'rov ichida chaqirish uchun)."""
    admin_bot = db.query(CompanyBot).filter(
        CompanyBot.company_id == company_id,
        CompanyBot.bot_type == "admin",
        CompanyBot.is_active == True
    ).first()

    if not admin_bot:
        return None

    # Check settings (T4.6: 'approval' — tasdiq so'rovi har doim yuboriladi, sozlama talab qilinmaydi;
    # D4.2: 'recall' — dori seriyasini qaytarib olish xabari ham har doim yuboriladi)
    if notif_type == 'sale' and not admin_bot.notify_instant_sales:
        return None
    if notif_type == 'finance' and not admin_bot.notify_instant_finance:
        return None

    # Admin/direktorlar + (yoqilgan bo'lsa) shu filial menejerlari; faqat faol a'zolar (T0.16, T3.16)
    # T4.6: tasdiq so'rovi — admin/director va so'rov filiali menejeri ("finance" qabul qiluvchilari qoidasi)
    eff_kind = "finance" if notif_type in ("approval", "recall") else ("sale" if notif_type == "order" else notif_type)
    recipients = resolve_recipients(db, company_id, branch_id=branch_id, kind=eff_kind)
    chat_ids = [u.tg_chat_id for u in recipients]
    if not chat_ids:
        return None
    return admin_bot.bot_token, chat_ids


def approval_keyboard(request_id: int) -> InlineKeyboardMarkup:
    """T4.6: tasdiq so'rovi tugmalari: `appr:ok:<id>` va `appr:no:<id>` (bot_manager.handle_approval_callback)."""
    return InlineKeyboardMarkup(inline_keyboard=[[
        InlineKeyboardButton(text="✅ Tasdiqlash", callback_data=f"appr:ok:{request_id}"),
        InlineKeyboardButton(text="❌ Rad etish", callback_data=f"appr:no:{request_id}"),
    ]])


def shop_order_keyboard(order_group_id: str) -> InlineKeyboardMarkup:
    """Mini App / AI bot buyurtmasini admin botda 1 bosishda tasdiqlash/bekor qilish tugmalari."""
    return InlineKeyboardMarkup(inline_keyboard=[[
        InlineKeyboardButton(text="✅ Tasdiqlash", callback_data=f"ord:confirm:{order_group_id}"),
        InlineKeyboardButton(text="❌ Bekor qilish", callback_data=f"ord:cancel:{order_group_id}"),
    ]])


async def _send_to_chat(bot: Bot, chat_id: str, chunks: list, reply_markup=None) -> None:
    for i, chunk in enumerate(chunks):
        # Tugmalar faqat oxirgi bo'lakda
        extra = {"reply_markup": reply_markup} if (reply_markup is not None and i == len(chunks) - 1) else {}
        try:
            await bot.send_message(chat_id=chat_id, text=chunk, **extra)
        except TelegramBadRequest as e:
            # "can't parse entities" — teglarsiz bir marta qayta urinamiz
            if "can't parse entities" in str(e).lower():
                try:
                    await bot.send_message(chat_id=chat_id, text=strip_tags(chunk), parse_mode=None, **extra)
                    continue
                except Exception as e2:
                    e = e2
            logger.error("Telegram xabari yuborilmadi (chat %s): %s", chat_id, e)
        except Exception as e:
            logger.error("Telegram xabari yuborilmadi (chat %s): %s", chat_id, e)


async def send_prepared(token: str, chat_ids: list, message_text: str, reply_markup=None) -> None:
    """Tayyor (token, chat_ids) ga yuborish — bazaga tegmaydi."""
    bot = Bot(
        token=token,
        session=AiohttpSession(timeout=BOT_REQUEST_TIMEOUT),
        default=DefaultBotProperties(parse_mode=ParseMode.HTML)
    )
    try:
        chunks = split_html_message(message_text) or [message_text]
        await asyncio.gather(
            *(_send_to_chat(bot, cid, chunks, *((reply_markup,) if reply_markup is not None else ())) for cid in chat_ids),
            return_exceptions=True,
        )
    finally:
        await bot.session.close()


def trigger_notification_with_db(db, company_id: int, message_text: str, notif_type: str, branch_id=None) -> None:
    """Qabul qiluvchilar shu so'rov sessiyasida aniqlanadi, Telegramga fonda yuboriladi (fon oqimi bazaga
    tegmaydi). Javobni kutdirmaydi."""
    prepared = prepare_send_with_db(db, company_id, notif_type, branch_id)
    if not prepared:
        return
    coro = send_prepared(prepared[0], prepared[1], message_text)
    try:
        asyncio.get_running_loop().create_task(coro)
    except RuntimeError:
        threading.Thread(target=asyncio.run, args=(coro,), daemon=True).start()


async def send_instant_notification(company_id: int, message_text: str, notif_type: str, branch_id=None,
                                    reply_markup=None):
    """
    notif_type: 'sale', 'finance', 'approval' (T4.6: tasdiq so'rovi) yoki 'recall' (D4.2: seriyani qaytarib olish) —
    oxirgi ikkisi sozlamadan qat'i nazar yuboriladi
    branch_id: xabar filiali — shu filial menejerlari ham oladi (notify_branch_managers yoqilgan bo'lsa).
    reply_markup: inline tugmalar (masalan `approval_keyboard`).
    """
    # Sinxron DB so'rovlari event loop'ni bloklamasin
    try:
        prepared = await asyncio.to_thread(_prepare_send, company_id, notif_type, branch_id)
    except Exception as e:
        # fon vazifasi: bazadagi xato javobga/ishga ta'sir qilmasin
        logger.error("Telegram xabari tayyorlanmadi (korxona %s): %s", company_id, e)
        return
    if not prepared:
        return
    token, chat_ids = prepared
    # 4096 belgidan uzun xabar bo'laklanadi (T2.10), oluvchilarga parallel
    await send_prepared(token, chat_ids, message_text, reply_markup)


_ORDER_TYPES = {"dine_in": "Zalda", "takeaway": "Olib ketish", "delivery": "Yetkazish"}
_SOURCES = {"telegram": "Telegram", "qr": "QR menyu", "kiosk": "Kiosk"}


def _money(v) -> str:
    return f"{float(v or 0):,.0f}".replace(",", " ")


def _restaurant_sale_text(db, sale, cashier, cust_name, location):
    """Restoran cheki to'langan bo'lsa: stol, ofitsiant, mehmonlar, xizmat haqi bilan xabar. Do'kon sotuvi uchun None."""
    from app.models.restaurant import RestaurantTable
    from app.models.restaurant_order import RestaurantOrder
    from app.models.user import User

    o = db.query(RestaurantOrder).filter(RestaurantOrder.sale_id == sale.id).first()
    if o is None:
        return None
    msg = "🍽 <b>Chek to'landi</b>\n"
    if location:
        msg += f"{location}\n"
    head = f"🧾 Chek: #{o.daily_no} ({_ORDER_TYPES.get(o.order_type, o.order_type)}"
    if o.source in _SOURCES:
        head += f", {_SOURCES[o.source]}"
    msg += head + ")\n"
    if o.table_id:
        t = db.get(RestaurantTable, o.table_id)
        if t is not None:
            msg += f"🪑 Stol: {esc(t.name)}, mehmonlar: {o.guests}\n"
    if o.waiter_id:
        w = db.get(User, o.waiter_id)
        if w is not None:
            msg += f"🧑‍🍳 Ofitsiant: {esc(w.name)}\n"
    msg += f"👤 Kassir: {esc(cashier.name if cashier else '—')}\n"
    if cust_name:
        msg += f"🤝 Mijoz: {esc(cust_name)}\n"
    if float(o.discount_amount or 0) > 0:
        msg += f"🏷 Chegirma: {_money(o.discount_amount)} UZS\n"
    if float(o.service_amount or 0) > 0:
        msg += f"🛎 Xizmat haqi: {_money(o.service_amount)} UZS\n"
    if float(o.tips_amount or 0) > 0:
        msg += f"💝 Choy puli: {_money(o.tips_amount)} UZS\n"
    msg += f"💰 Summa: {_money(sale.total_amount)} UZS"
    return msg


def _build_online_order_notification(order_id: int):
    """Telegram'dan kelgan yetkazish/olib ketish buyurtmasi: (company_id, branch_id, matn) yoki None."""
    from app.models.restaurant_order import RestaurantOrder

    db = SessionLocal()
    try:
        o = db.get(RestaurantOrder, order_id)
        if o is None:
            return None
        location = describe_location(db, branch_id=o.branch_id)
        msg = "🛵 <b>Yangi onlayn buyurtma</b>\n"
        if location:
            msg += f"{location}\n"
        msg += f"🧾 #{o.daily_no} ({_ORDER_TYPES.get(o.order_type, o.order_type)})\n"
        if o.contact_phone:
            msg += f"📞 {esc(o.contact_phone)}\n"
        if o.order_type == "delivery" and o.delivery_address:
            msg += f"📍 {esc(o.delivery_address)}\n"
        items = [it for it in o.items if it.status != "cancelled"]
        for it in items[:10]:
            q = float(it.quantity)
            msg += f"• {esc(it.name)} x {int(q) if q == int(q) else q:g}\n"
        if len(items) > 10:
            msg += f"• ... yana {len(items) - 10} ta\n"
        if float(o.delivery_fee or 0) > 0:
            msg += f"🚚 Yetkazish: {_money(o.delivery_fee)} UZS\n"
        msg += f"💰 Jami: {_money(o.total)} UZS\n"
        msg += ("✅ Oshxonaga yuborildi" if o.delivery_status == "accepted"
                else "⏳ Qabul qilish kerak: Restoran > Yetkazish")
        return o.company_id, o.branch_id, msg
    finally:
        db.close()


async def notify_online_order(order_id: int):
    """Yangi onlayn buyurtma xabari (sotuv xabarnomasi turida: "sale" yoqilgan rahbarlarga)."""
    try:
        built = await asyncio.to_thread(_build_online_order_notification, order_id)
        if not built:
            return
        company_id, branch_id, msg = built
        await send_instant_notification(company_id, msg, "sale", branch_id)
    except Exception as e:
        logger.error("Onlayn buyurtma xabarini yuborib bo'lmadi (buyurtma %s): %s", order_id, e)


def _build_shop_order_notification(order_group_id: str, title: str = "Yangi Mini App buyurtma"):
    """Do'kon / Mini App guruh buyurtmasi uchun (company_id, branch_id, html_msg) tuzadi."""
    from app.models.customer import Customer
    from app.models.order import Order
    from app.models.product import Product

    db = SessionLocal()
    try:
        orders = db.query(Order).filter(Order.order_group_id == order_group_id).order_by(Order.id).all()
        if not orders:
            return None
        first = orders[0]
        cust = db.query(Customer).filter(Customer.id == first.customer_id).first()
        prod_ids = {o.product_id for o in orders}
        pnames = {pid: n for pid, n in db.query(Product.id, Product.name).filter(Product.id.in_(prod_ids)).all()} if prod_ids else {}
        location = describe_location(db, branch_id=first.branch_id)
        msg = f"🛒 <b>{esc(title)}</b> (№ {first.id})\n"
        if location:
            msg += f"{location}\n"
        if cust:
            msg += f"👤 Mijoz: <b>{esc(cust.name)}</b> ({esc(first.contact_phone or cust.phone or '-')})\n"
        if (first.delivery_type or "pickup") == "delivery":
            msg += f"🚚 Yetkazib berish{': ' + esc(first.delivery_address) if first.delivery_address else ''}\n"
        else:
            msg += "🏬 Olib ketish\n"
        msg += "\n"
        total = 0.0
        for o in orders[:12]:
            line_sum = float(o.total_amount or 0)
            total += line_sum
            msg += f"• {esc(pnames.get(o.product_id, 'Mahsulot'))} × {o.quantity} = {_money(line_sum)} UZS\n"
        if len(orders) > 12:
            msg += f"• ... yana {len(orders) - 12} ta mahsulot\n"
        msg += f"\n💰 Jami: <b>{_money(total)} UZS</b>"
        return first.company_id, first.branch_id, msg
    finally:
        db.close()


async def notify_shop_order_group(order_group_id: str, title: str = "Yangi Mini App buyurtma"):
    """Mini App buyurtmasi tushganda admin botga 1 bosishda tasdiqlash tugmasi bilan xabar yuboradi."""
    try:
        built = await asyncio.to_thread(_build_shop_order_notification, order_group_id, title)
        if not built:
            return
        company_id, branch_id, msg = built
        await send_instant_notification(
            company_id, msg, "order", branch_id, reply_markup=shop_order_keyboard(order_group_id)
        )
    except Exception as e:
        logger.error("Mini App buyurtma xabarini yuborib bo'lmadi (%s): %s", order_group_id, e)


def _build_sale_notification(sale_id: int):
    """DB qismi (sinxron): (company_id, branch_id, matn) yoki None. O'z sessiyasida ishlaydi."""
    from app.models.customer import Customer
    from app.models.sale import Sale
    from app.models.user import User

    db = SessionLocal()
    try:
        sale = db.get(Sale, sale_id)
        if sale is None or not sale.company_id:
            return None
        cashier = db.get(User, sale.cashier_id) if sale.cashier_id else None
        cust_name = None
        if sale.customer_id:
            cust_name = db.query(Customer.name).filter(
                Customer.id == sale.customer_id, Customer.company_id == sale.company_id,
            ).scalar()
        location = describe_location(db, warehouse_id=sale.warehouse_id, branch_id=sale.branch_id)

        rest = _restaurant_sale_text(db, sale, cashier, cust_name, location)
        if rest:
            return sale.company_id, sale.branch_id, rest

        return sale.company_id, sale.branch_id, _shop_sale_text(db, sale, cashier, cust_name, location)
    finally:
        db.close()


_PAY_NAMES = {"cash": "Naqd", "card": "Karta", "uzcard": "Uzcard", "humo": "Humo", "click": "Click", "payme": "Payme",
              "uzum": "Uzum", "cashback": "Keshbek", "transfer": "O'tkazma", "bank": "Bank", "visa": "Visa",
              "debt": "Qarz"}
SOM = "so'm"
MAX_SALE_LINES = 60  # juda katta chekda qolgan qatorlar soni bilan ko'rsatiladi (xabar baribir bo'laklanadi)


def _sum(v) -> str:
    return f"{float(v or 0):,.0f}".replace(",", " ")


def _qty(v) -> str:
    q = float(v or 0)
    return f"{q:,.3f}".rstrip("0").rstrip(".").replace(",", " ")


def _shop_sale_text(db, sale, cashier, cust_name, location) -> str:
    """Do'kon sotuvi: kim, qachon, har bir tovar (nomi, soni, narxi, summasi), chegirma, to'lov turlari, qarz."""
    from app.models.product import Product
    from app.models.product_units import SaleItemUnit
    from app.models.sale import SaleItem, SalePayment

    items = db.query(SaleItem).filter(SaleItem.sale_id == sale.id).order_by(SaleItem.id).all()
    names = {pid: n for pid, n in db.query(Product.id, Product.name).filter(
        Product.id.in_([i.product_id for i in items] or [0])).all()}
    units = {u.sale_item_id: u for u in db.query(SaleItemUnit).filter(
        SaleItemUnit.sale_item_id.in_([i.id for i in items] or [0])).all()}

    from app.admin_tg_bot.kassa_report import _when
    when = _when(sale.created_at) if sale.created_at else ""   # bazadagi vaqt Toshkent vaqtida

    msg = "🛒 <b>Yangi sotuv</b>\n"
    if location:
        msg += f"{location}\n"
    msg += f"🧾 Chek: #{esc(sale.number)}\n"
    if when:
        msg += f"🕒 Vaqt: {when}\n"
    msg += f"👤 Kassir: {esc(cashier.name if cashier else '-')}\n"
    if cust_name:
        msg += f"🤝 Mijoz: {esc(cust_name)}\n"

    msg += f"\n<b>Tovarlar ({len(items)}):</b>\n"
    for n, it in enumerate(items[:MAX_SALE_LINES], 1):
        cur = (it.currency_code or "UZS").upper()
        cur_s = "" if cur == "UZS" else f" {esc(cur)}"
        su = units.get(it.id)
        if su is not None and su.unit_price is not None:
            qty_txt = f"{_qty(su.unit_qty)} {esc(su.unit_name)} ({_qty(it.quantity)} {esc(it.unit or 'dona')})"
            price_txt = _sum(su.unit_price)
        else:
            qty_txt = f"{_qty(it.quantity)} {esc(it.unit or 'dona')}"
            price_txt = _sum(it.unit_price)
        line = f"{n}. {esc(names.get(it.product_id, '#' + str(it.product_id)))}: {qty_txt} x {price_txt}{cur_s} = " \
               f"<b>{_sum(it.subtotal)}{cur_s}</b>"
        if float(it.discount or 0) > 0:
            line += f" (chegirma {_sum(it.discount)})"
        msg += line + "\n"
    if len(items) > MAX_SALE_LINES:
        msg += f"... va yana {len(items) - MAX_SALE_LINES} ta tovar\n"

    msg += "\n"
    if float(sale.discount_amount or 0) > 0:
        msg += f"🏷 Chegirma: {_sum(sale.discount_amount)} so'm\n"
    msg += f"💰 <b>Jami: {_sum(sale.total_amount)} so'm</b>\n"
    pays = db.query(SalePayment.payment_type, SalePayment.amount).filter(SalePayment.sale_id == sale.id).all()
    pay_parts = [f"{_PAY_NAMES.get(str(t), str(t))} {_sum(a)}" for t, a in pays if float(a or 0) > 0 and str(t) != "debt"]
    if pay_parts:
        msg += f"💳 To'lov: {esc(', '.join(pay_parts))}\n"
    debts = {k: v for k, v in (sale.debt_amounts or {}).items() if float(v or 0) > 0.009}
    if debts:
        msg += "📒 Qarzga: " + ", ".join(f"{_sum(v)} {SOM if k == 'UZS' else esc(k)}" for k, v in debts.items()) + "\n"
    return msg.rstrip("\n")



async def notify_new_sale(sale_id: int):
    """Yangi sotuv xabari: sotuv, ombor, filial, kassir va mijozni O'Z sessiyasida yuklab yuboradi.

    `background_tasks.add_task(notify_new_sale, sale.id)` — javob qaytgandan keyin event loop'da ishlaydi.
    Xatolar yutiladi (sotuv allaqachon saqlangan)."""
    try:
        built = await asyncio.to_thread(_build_sale_notification, sale_id)
        if not built:
            return
        company_id, branch_id, msg = built
        await send_instant_notification(company_id, msg, "sale", branch_id)
    except Exception as e:
        logger.error("Yangi sotuv xabarini yuborib bo'lmadi (sotuv %s): %s", sale_id, e)


def _pay_value(v) -> str:
    return str(v.value if hasattr(v, "value") else v or "")


def _build_return_notification(return_id: int, note=None):
    """Qaytarish (vozvrat) xabarlari, O'Z sessiyasida: {company_id, branch_id, admin, customer: (token, chat, matn)|None}.

    Admin uchun: qaysi chekdan, nima qaytdi (nomi, soni, summasi), kimdan (mijoz), qayerga (filial/ombor),
    kim qaytarib oldi, kim sotgan edi, pul qanday qaytdi (to'lov turi, kassa) yoki qarzdan ayirildi, sabab.
    Mijoz uchun (korxona botida tg_chat_id bo'lsa): shu ma'lumotning qisqasi va joriy qarzi."""
    from app.models.company import Company
    from app.models.customer import Customer
    from app.models.moliya import Wallet
    from app.models.product import Product
    from app.models.sale import Sale, SaleItem
    from app.models.user import User
    from app.admin_tg_bot.kassa_report import _when

    db = SessionLocal()
    try:
        r = db.get(Sale, return_id) if return_id else None
        if r is None or not r.company_id:
            return None
        orig = db.get(Sale, r.original_sale_id) if r.original_sale_id else None
        if orig is not None and orig.company_id != r.company_id:
            orig = None
        items = db.query(SaleItem).filter(SaleItem.sale_id == r.id).order_by(SaleItem.id).all()
        names = {pid: n for pid, n in db.query(Product.id, Product.name).filter(
            Product.id.in_([i.product_id for i in items] or [0])).all()}
        who = db.get(User, r.cashier_id) if r.cashier_id else None
        seller = db.get(User, orig.cashier_id) if orig is not None and orig.cashier_id else None
        cust = None
        if r.customer_id:
            cust = db.query(Customer).filter(Customer.id == r.customer_id, Customer.company_id == r.company_id).first()
        wallet = db.get(Wallet, r.wallet_id) if r.wallet_id else None
        if wallet is not None and wallet.company_id != r.company_id:
            wallet = None
        branch_id = r.branch_id or (orig.branch_id if orig is not None else None)
        location = describe_location(db, warehouse_id=r.warehouse_id, branch_id=branch_id)

        total = float(r.total_amount or 0)
        money = float(r.paid_amount or 0)
        from_debt = max(0.0, total - money)
        pay = _PAY_NAMES.get(_pay_value(r.payment_type), _pay_value(r.payment_type))
        reason = (note or "").strip()[:300]

        lines = []
        for n, it in enumerate(items[:MAX_SALE_LINES], 1):
            cur = (it.currency_code or "UZS").upper()
            cur_s = "" if cur == "UZS" else f" {esc(cur)}"
            lines.append(f"{n}. {esc(names.get(it.product_id, '#' + str(it.product_id)))}: "
                         f"{_qty(it.quantity)} {esc(it.unit or 'dona')} x {_sum(it.unit_price)}{cur_s} = "
                         f"<b>{_sum(it.subtotal)}{cur_s}</b>")
        if len(items) > MAX_SALE_LINES:
            lines.append(f"... va yana {len(items) - MAX_SALE_LINES} ta tovar")

        msg = "↩️ <b>Qaytarish (vozvrat)</b>\n"
        if location:
            msg += f"{location}\n"
        msg += f"🧾 Qaytarish hujjati: #{esc(r.number)}\n"
        if orig is not None:
            msg += f"🧾 Qaysi chekdan: #{esc(orig.number)}" + (f" ({_when(orig.created_at)})" if orig.created_at else "") + "\n"
        if r.created_at:
            msg += f"🕒 Vaqt: {_when(r.created_at)}\n"
        msg += f"👤 Qaytarib oldi: {esc(who.name if who else '-')}\n"
        if seller is not None:
            msg += f"🛒 Sotgan: {esc(seller.name)}\n"
        no_cust = "mijoz ko'rsatilmagan"
        msg += f"🤝 Kimdan: {esc(cust.name) if cust else no_cust}" + \
               (f" ({esc(cust.phone)})" if cust is not None and cust.phone else "") + "\n"
        msg += f"\n<b>Qaytgan tovarlar ({len(items)}):</b>\n" + "\n".join(lines) + "\n\n"
        msg += f"💰 <b>Jami qaytarildi: {_sum(total)} so'm</b>\n"
        if money > 0:
            msg += f"💵 Pul qaytarildi: {esc(pay)} {_sum(money)} so'm" + (f" ({esc(wallet.name)} kassasidan)" if wallet else "") + "\n"
        if from_debt > 0.009:
            msg += f"📒 Mijoz qarzidan ayirildi: {_sum(from_debt)} so'm\n"
        if reason:
            msg += f"📝 Sabab: {esc(reason)}\n"

        customer = None
        company = db.get(Company, r.company_id)
        token = getattr(company, "tg_bot_token", None) if company is not None else None
        if cust is not None and cust.tg_chat_id and token:
            cm = "↩️ <b>Tovar qaytarildi</b>\n"
            cm += f"Hurmatli {esc(cust.name)}!\n"
            cm += f"{esc(company.name)}" + (f" #{esc(orig.number)} chekdan" if orig is not None else "") + \
                  " quyidagi tovarlar qaytarib olindi:\n\n" + "\n".join(lines) + "\n\n"
            cm += f"💰 <b>Jami: {_sum(total)} so'm</b>\n"
            if money > 0:
                cm += f"💵 Sizga qaytarildi: {esc(pay)} {_sum(money)} so'm\n"
            if from_debt > 0.009:
                cm += f"📒 Qarzingizdan ayirildi: {_sum(from_debt)} so'm\n"
            cm += f"📌 Joriy qarzingiz: {_sum(cust.debt_balance)} so'm\n"
            if r.created_at:
                cm += f"🕒 {_when(r.created_at)}\n"
            cm += f"👤 Qaytarib oldi: {esc(who.name if who else '-')}"
            customer = (str(token), str(cust.tg_chat_id), cm)
        return {"company_id": r.company_id, "branch_id": branch_id, "admin": msg.rstrip("\n"), "customer": customer}
    finally:
        db.close()


async def notify_sale_return(return_id, note=None):
    """Qaytarish xabari: admin botga (sotuv xabarlari yoqilgan bo'lsa) va mijozga korxona boti orqali.
    `background_tasks.add_task(notify_sale_return, return_id, note)`; xatolar yutiladi (qaytarish saqlangan)."""
    try:
        built = await asyncio.to_thread(_build_return_notification, return_id, note)
        if not built:
            return
        await send_instant_notification(built["company_id"], built["admin"], "sale", built["branch_id"])
        if built["customer"]:
            from app.services.scheduler import send_tg_msg_async
            token, chat_id, text = built["customer"]
            await send_tg_msg_async(token, chat_id, text)
    except Exception as e:
        logger.error("Qaytarish xabarini yuborib bo'lmadi (hujjat %s): %s", return_id, e)


def trigger_instant_notification(company_id: int, message_text: str, notif_type: str, branch_id=None,
                                 reply_markup=None):
    """
    Helper to run the async send_instant_notification from sync code.
    If already in an event loop, create a task. Otherwise (threadpool) — alohida daemon thread'da
    ishga tushiradi: chaqiruvchi Telegram javobini KUTMAYDI.
    """
    coro = send_instant_notification(company_id, message_text, notif_type, branch_id,
                                     *((reply_markup,) if reply_markup is not None else ()))
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(coro)
    except RuntimeError:
        threading.Thread(target=asyncio.run, args=(coro,), daemon=True).start()


def build_recall_message(lot: str, product_names, reason: str, user_name: str, batches_count: int,
                         remaining_qty, customers_count: int, sales_count: int) -> str:
    """D4.2: dori seriyasi qaytarib olingani haqida xabar matni. Barcha dinamik qiymatlar HTML-escape qilinadi."""
    names = [str(n) for n in (product_names or []) if n]
    shown = ", ".join(esc(n) for n in names[:5]) + (f" va yana {len(names) - 5} ta" if len(names) > 5 else "")
    qty = float(remaining_qty or 0)
    msg = "⚠️ <b>Dori seriyasi qaytarib olindi</b>\n"
    msg += f"🔖 Seriya: <b>{esc(lot)}</b>\n"
    if shown:
        msg += f"💊 Mahsulot: {shown}\n"
    msg += f"📦 Bloklangan partiyalar: {int(batches_count)} ta, qoldiq: {qty:g}\n"
    msg += f"👥 Sotilgan: {int(sales_count)} ta sotuv, {int(customers_count)} ta mijoz\n"
    msg += f"📝 Sabab: {esc(reason)}\n"
    msg += f"👤 Bloklagan: {esc(user_name)}"
    return msg


def trigger_batch_recalled(company_id: int, *, lot: str, product_names, reason: str, user_name: str,
                           batches_count: int, remaining_qty, customers_count: int, sales_count: int) -> None:
    """D4.2: seriya bloklangani haqida admin/direktorlarga Telegram xabari (fon rejimida, kutmaydi)."""
    msg = build_recall_message(lot, product_names, reason, user_name, batches_count,
                               remaining_qty, customers_count, sales_count)
    trigger_instant_notification(company_id, msg, "recall")
