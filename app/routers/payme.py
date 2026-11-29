# -*- coding: utf-8 -*-
"""
Payme Merchant API - JSON-RPC 2.0 Webhook Handler
===================================================
Rasmiy hujjat: https://developer.help.paycom.uz/protokol-merchant-api/

TOG'IRLANGAN XATOLAR:
  1. Importlar yuqoriga kochirildi (fayl oxirida emas)
  2. amount float ham qabul qilinadi (Payme bazan float yuboradi)
  3. org_code None xatosi tuzatildi
  4. ERR_TXN_CANCELLED tog'ri kod: -31008
  5. _err data parameter Optional[str]
  6. p_time ozgaruvchi olib tashlandi (ishlatilmagan edi)
  7. PerformTransaction da try/except + rollback
  8. CheckPerformTransaction da keraksiz detail.receipt_type olib tashlandi
"""
import base64
import hmac
import os
import time
import logging
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Request  # type: ignore
from fastapi.responses import JSONResponse  # type: ignore
from pydantic import BaseModel  # type: ignore
from sqlalchemy.orm import Session  # type: ignore

from app.config import settings  # type: ignore
from app.core.dependencies import get_current_user_allow_expired  # type: ignore
from app.database import get_db  # type: ignore
from app.models.billing import BalanceLog  # type: ignore
from app.models.company import Company  # type: ignore
from app.models.payme_transaction import PaymeTransaction  # type: ignore
from app.models.user import User, UserStatus  # type: ignore

logger = logging.getLogger(__name__)

# T0.18: to'lov orqali ham faollashmaydigan agent holatlari
_AGENT_LOCKED_STATUSES = (UserStatus.blocked, UserStatus.inactive)


def _agent_is_locked(user: User) -> bool:
    st = user.status
    st_val = st.value if hasattr(st, "value") else str(st or "")
    return st_val in {s.value for s in _AGENT_LOCKED_STATUSES}


def _agent_days_for_amount(amount_tiyin: int) -> int:
    """Agent obunasi: to'lov summasi (tiyin) bo'yicha beriladigan kunlar."""
    if amount_tiyin >= 100000000:
        return 180  # 6 oy
    if amount_tiyin >= 55000000:
        return 90   # 3 oy
    if amount_tiyin >= 20000000:
        return 30   # 1 oy
    return max(1, int((amount_tiyin / 20000000) * 30))

router = APIRouter(prefix="/payme", tags=["Payme"])

# ─── Sozlamalar (settings dan - os.getenv EMAS!) ─────────────────────────────
# pydantic-settings .env ni os.environ ga YOZMAYDI, shuning uchun settings ishlatamiz
PAYME_MERCHANT_ID = settings.PAYME_MERCHANT_ID
PAYME_SECRET_KEY  = settings.PAYME_SECRET_KEY
PAYME_IS_TEST     = settings.PAYME_IS_TEST

# ─── Payme standart xato kodlari ─────────────────────────────────────────────
# https://developer.help.paycom.uz/protokol-merchant-api/#xato-kodlari
ERR_UNAUTHORIZED      = -32504   # Authorization xato
ERR_INVALID_REQUEST   = -32600   # JSON notogri
ERR_METHOD_NOT_FOUND  = -32601   # Metod topilmadi
ERR_INVALID_PARAMS    = -32602   # Parametrlar yetishmaydi
ERR_ORDER_NOT_FOUND   = -31050   # account (org_code) topilmadi
ERR_INVALID_AMOUNT    = -31001   # Summa notogri
ERR_TXN_NOT_FOUND     = -31003   # Tranzaksiya topilmadi
ERR_UNABLE_TO_PERFORM = -31008   # Bajarib bolmaydi (bekor qilingan txn ham)


# ─── Yordamchi funksiyalar ────────────────────────────────────────────────────

def _now_ms() -> int:
    """Joriy vaqt millisoniyalarda."""
    return int(time.time() * 1000)


def _ok(request_id: Any, result: dict) -> JSONResponse:
    """Muvaffaqiyatli JSON-RPC javobi (HTTP 200)."""
    return JSONResponse(content={"jsonrpc": "2.0", "id": request_id, "result": result})


from typing import Any, Optional, Union

def _err(request_id: Any, code: int, message: Union[str, dict], data: Optional[str] = None) -> JSONResponse:
    """
    Xato JSON-RPC javobi.
    Muhim: Payme talabi boyicha XATO BOLSA HAM HTTP 200 qaytariladi!
    message: dict bolsa {"ru": "", "uz": "", "en": ""} shaklida olinadi,
             str bolsa barcha tillarga bir xil qoyiladi.
    """
    if isinstance(message, dict):
        msg_dict = message
    else:
        msg_dict = {"ru": message, "uz": message, "en": message}

    err_body: dict = {
        "code": code,
        "message": msg_dict,
    }
    if data:
        err_body["data"] = data
    logger.warning("[Payme] xato %s: %s", code, message)
    return JSONResponse(content={"jsonrpc": "2.0", "id": request_id, "error": err_body})

def _verify_auth(request: Request) -> bool:
    """
    Authorization: Basic base64(username:password) tekshirish.

    Payme ikki xil username ishlatadi:
      - "Paycom"      -> Sandbox (test.paycom.uz) dan kelgan sorovlar
      - MERCHANT_ID   -> Production (checkout.paycom.uz) dan kelgan sorovlar

    Ikkalasini ham qabul qilamiz, lekin password (SECRET_KEY/TEST_KEY)
    har doim tog'ri bolishi shart.
    """
    if not PAYME_SECRET_KEY:
        logger.error("[Payme] PAYME_SECRET_KEY .env da yoq!")
        return False
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Basic "):
        return False
    try:
        decoded = base64.b64decode(auth[6:]).decode("utf-8")
        parts = decoded.split(":", 1)
        if len(parts) != 2:
            # T0.18: dekodlangan qiymat (login:parol bo'lishi mumkin) logga yozilmaydi
            logger.error("[Payme Auth] Format notogri (colon yoq), uzunlik=%d", len(decoded))
            return False
        username, password = parts[0], parts[1]

        # "Paycom" (sandbox) yoki MERCHANT_ID (production) - ikkalasi ham ok
        valid_user = username in ("Paycom", PAYME_MERCHANT_ID)
        # T0.18: doimiy vaqtli solishtirish; parol yoki kalit bo'laklari logga tushmaydi
        valid_pass = hmac.compare_digest(password.encode("utf-8"), PAYME_SECRET_KEY.encode("utf-8"))

        if not valid_user or not valid_pass:
            logger.error(
                "[Payme Auth] FAILED! User=%s (Valid:%s), PassLen=%d, KeyLen=%d, Pass matches:%s",
                username, valid_user, len(password), len(PAYME_SECRET_KEY), valid_pass
            )

        return valid_user and valid_pass
    except Exception as e:
        logger.error("[Payme Auth] Decode xatosi: %s", str(e))
        return False


def _to_amount_int(raw: Any) -> int:
    """
    FIX BUG #2: Payme amount ni int yoki float yuborishi mumkin.
    Har ikki holatda ham tog'ri int ga aylantiradi.
    """
    try:
        return int(raw)
    except (TypeError, ValueError):
        return 0


def _safe_str(val: Any) -> str:
    """FIX BUG #3 & #5: None yoki boshqa type ni xavfsiz str ga aylantiradi."""
    return str(val).strip() if val is not None else ""


def _txn_to_dict(txn: PaymeTransaction) -> dict:
    """Tranzaksiyani Payme standart formatida qaytaradi."""
    return {
        "id":           txn.payme_id,
        "time":         txn.create_time or 0,
        "amount":       txn.amount,
        "state":        txn.state,
        "reason":       txn.reason,
        "create_time":  txn.create_time or 0,
        "perform_time": txn.perform_time or 0,
        "cancel_time":  txn.cancel_time or 0,
        "transaction":  str(txn.id),
    }


# ─── Asosiy Webhook Endpoint ──────────────────────────────────────────────────

@router.post("/webhook")
async def payme_webhook(request: Request, db: Session = Depends(get_db)):
    """
    Payme serveridan barcha JSON-RPC sorovlarni qabul qiladi.
    Har doim HTTP 200 qaytariladi - Payme talabi!
    """
    # 1. JSON parse (id ni olish uchun auth dan oldin qilinadi)
    try:
        body = await request.json()
        req_id = body.get("id")
    except Exception:
        body = {}
        req_id = None

    # 2. Authorization
    if not _verify_auth(request):
        # T0.18: Authorization sarlavhasi (base64 login:parol) logga yozilmaydi
        logger.warning("[Payme] AUTH FAILED | IP=%s | Header=%s",
                       request.client.host if request.client else "?",
                       "bor" if request.headers.get("Authorization") else "yoq")
        return _err(req_id, ERR_UNAUTHORIZED, {
            "ru": "Неверная авторизация.",
            "uz": "Avtorizatsiya xatosi.",
            "en": "Authorization error."
        })

    method = body.get("method", "")
    params = body.get("params", {})

    # ── TEST LOGGING: barcha sorovlarni toliq korish ──
    import json as _json
    logger.info(
        "[Payme] --- KELGAN SOROV ---\n"
        "  Metod  : %s\n"
        "  ID     : %s\n"
        "  Params : %s",
        method, req_id,
        _json.dumps(params, ensure_ascii=False, indent=2)
    )

    # 3. Method dispatch
    dispatch = {
        "CheckPerformTransaction": _check_perform,
        "CreateTransaction":       _create_transaction,
        "PerformTransaction":      _perform_transaction,
        "CancelTransaction":       _cancel_transaction,
        "CheckTransaction":        _check_transaction,
        "GetStatement":            _get_statement,
    }
    handler = dispatch.get(method)
    if not handler:
        return _err(req_id, ERR_METHOD_NOT_FOUND, f"Metod topilmadi: {method}")

    response = handler(req_id, params, db)
    body_str = ""
    if hasattr(response, 'body'):
        try:
            body_str = bytes(response.body).decode("utf-8") # type: ignore
        except Exception:
            body_str = str(response.body)
    else:
        body_str = str(response)
        
    logger.info("[Payme] --- YUBORILGAN JAVOB ---\n  %s", body_str)
    return response


# ─── Metod 1: CheckPerformTransaction ────────────────────────────────────────

def _check_perform(req_id: Any, params: dict, db: Session) -> JSONResponse:
    account  = params.get("account") or {}
    org_code = _safe_str(account.get("org_code"))
    agent_phone = _safe_str(account.get("agent_phone"))
    amount   = _to_amount_int(params.get("amount", 0))

    # Agent tekshiruvi: agent_phone yoki org_code da kelgan telefon raqami
    phone_candidate = agent_phone
    if not phone_candidate and org_code:
        agent_match = db.query(User).filter(
            User.phone.in_([org_code, f"+{org_code}"]),
            User.role.in_(["marketplace_agent", "agent"])
        ).first()
        if agent_match:
            phone_candidate = agent_match.phone

    if phone_candidate:
        user = db.query(User).filter(User.phone == phone_candidate, User.role.in_(["marketplace_agent", "agent"])).first()
        if not user:
            return _err(req_id, ERR_ORDER_NOT_FOUND, {"uz": "Agent topilmadi", "ru": "Агент не найден", "en": "Agent not found"})
        # T0.18: bloklangan/nofaol agent to'lov qila olmaydi
        if _agent_is_locked(user):
            return _err(req_id, ERR_UNABLE_TO_PERFORM, {"uz": "Agent bloklangan", "ru": "Агент заблокирован", "en": "Agent is blocked"})
        # 1 oy: 200 000, 3 oy: 550 000, 6 oy: 1 000 000 UZS (tiyinda)
        VALID_AGENT_AMOUNTS = (20000000, 55000000, 60000000, 100000000, 120000000)
        if amount not in VALID_AGENT_AMOUNTS and amount < 20000000:
            return _err(req_id, ERR_INVALID_AMOUNT, {"ru": "Неверная сумма", "uz": "Summa noto'g'ri (1 oy: 200,000, 3 oy: 550,000, 6 oy: 1,000,000 UZS)", "en": "Invalid amount"})
        return _ok(req_id, {"allow": True})

    # 1. AVVAL org_code ni tekshir (bosh bolsa)
    if not org_code:
        return _err(req_id, ERR_ORDER_NOT_FOUND, {
            "uz": "Buyurtma topilmadi",
            "ru": "Заказ не найден",
            "en": "Order not found"
        })

    # 2. AVVAL kompaniyani DB dan topishga urinin
    company = db.query(Company).filter(
        Company.org_code == org_code,
        Company.is_active == True,
    ).first()

    # 3. Kompaniya topilmasa -> -31050 (summa qanday bolishidan qatiy nazar!)
    if not company:
        return _err(req_id, ERR_ORDER_NOT_FOUND, {
            "uz": "Buyurtma topilmadi",
            "ru": "Заказ не найден",
            "en": "Order not found"
        })

    # 4. Amount musbat bolishi kerak
    if amount <= 0:
        return _err(req_id, ERR_INVALID_AMOUNT, {
            "ru": "Неверная сумма",
            "uz": "Summa noto'g'ri",
            "en": "Invalid amount"
        })

    return _ok(req_id, {"allow": True})


# ─── Metod 2: CreateTransaction ──────────────────────────────────────────────

def _create_transaction(req_id: Any, params: dict, db: Session) -> JSONResponse:
    payme_id = _safe_str(params.get("id"))
    amount   = _to_amount_int(params.get("amount", 0))
    account  = params.get("account") or {}
    org_code = _safe_str(account.get("org_code"))
    agent_phone = _safe_str(account.get("agent_phone"))

    if not payme_id:
        return _err(req_id, ERR_INVALID_PARAMS, "id majburiy")
        
    if not org_code and not agent_phone:
        return _err(req_id, ERR_ORDER_NOT_FOUND, {
            "uz": "Buyurtma topilmadi",
            "ru": "Заказ не найден",
            "en": "Order not found"
        })

    # Idempotent tekshirish
    existing = db.query(PaymeTransaction).filter(
        PaymeTransaction.payme_id == payme_id
    ).first()

    if existing:
        if existing.state == -1:
            return _err(req_id, ERR_UNABLE_TO_PERFORM, "Tranzaksiya allaqachon bekor qilingan")
        if existing.amount != amount:
            return _err(req_id, ERR_INVALID_AMOUNT, "Summa mos kelmaydi")
        return _ok(req_id, {
            "create_time": existing.create_time,
            "transaction": str(existing.id),
            "state":       existing.state,
        })

    company_id = None  # T0.18: "or 1" zaxirasi yo'q — aniqlanmasa ERR_ORDER_NOT_FOUND

    phone_candidate = agent_phone
    if not phone_candidate and org_code:
        agent_match = db.query(User).filter(
            User.phone.in_([org_code, f"+{org_code}"]),
            User.role.in_(["marketplace_agent", "agent"])
        ).first()
        if agent_match:
            phone_candidate = agent_match.phone

    if phone_candidate:
        user = db.query(User).filter(User.phone == phone_candidate, User.role.in_(["marketplace_agent", "agent"])).first()
        if not user:
            return _err(req_id, ERR_ORDER_NOT_FOUND, {"uz": "Agent topilmadi", "ru": "Агент не найден"})
        # T0.18: bloklangan/nofaol agent uchun tranzaksiya ochilmaydi
        if _agent_is_locked(user):
            return _err(req_id, ERR_UNABLE_TO_PERFORM, {"uz": "Agent bloklangan", "ru": "Агент заблокирован", "en": "Agent is blocked"})
        company_id = user.company_id
        if not company_id:
            return _err(req_id, ERR_ORDER_NOT_FOUND, {"uz": "Agent korxonasi topilmadi", "ru": "Компания агента не найдена", "en": "Agent company not found"})
        account_identifier = phone_candidate
    else:
        # Korxona topish
        company = db.query(Company).filter(
            Company.org_code == org_code,
            Company.is_active == True,
        ).first()
        if not company:
            return _err(req_id, ERR_ORDER_NOT_FOUND, {
                "uz": "Buyurtma topilmadi",
                "ru": "Заказ не найден",
                "en": "Order not found"
            })
        company_id = company.id
        account_identifier = org_code

    # Payme qoidasi: 12 soatdan eski state=1 tranzaksiyalar avtomatik bekor qilinadi
    TIMEOUT_MS = 43_200_000  # 12 soat millisoniyada
    now_check = _now_ms()
    timed_out_txns = db.query(PaymeTransaction).filter(
        PaymeTransaction.company_id == company_id,
        PaymeTransaction.account_org_code == account_identifier,
        PaymeTransaction.state == 1,
        PaymeTransaction.create_time < (now_check - TIMEOUT_MS),
    ).all()
    for old_txn in timed_out_txns:
        old_txn.state = -1 # type: ignore
        old_txn.reason = 4 # type: ignore
        old_txn.cancel_time = now_check # type: ignore
        logger.info("[Payme] Timeout: txn %s avtomatik bekor qilindi", old_txn.payme_id)
    if timed_out_txns:
        db.commit()

    # Bitta aktiv (state=1) tranzaksiya allaqachon bor -> yangi yaratib bolmaydi
    active_txn = db.query(PaymeTransaction).filter(
        PaymeTransaction.company_id == company_id,
        PaymeTransaction.account_org_code == account_identifier,
        PaymeTransaction.state == 1,
    ).first()
    if active_txn:
        return _err(req_id, -31099, {
            "uz": "Buyurtma tolovi hozirda amalga oshirilmoqda",
            "ru": "Оплата заказа уже обрабатывается",
            "en": "Order payment is already being processed"
        })

    now_ms = _now_ms()
    txn = PaymeTransaction(
        payme_id         = payme_id,
        company_id       = company_id,
        amount           = amount,
        state            = 1,
        create_time      = now_ms,
        account_org_code = account_identifier,
    )
    db.add(txn)
    db.commit()
    db.refresh(txn)

    logger.info("[Payme] CreateTransaction: id=%s org/agent=%s amount=%s tiyin",
                payme_id, account_identifier, amount)

    return _ok(req_id, {
        "create_time": txn.create_time,
        "transaction": str(txn.id),
        "state":       txn.state,
    })


# ─── Metod 3: PerformTransaction ─────────────────────────────────────────────

def _perform_transaction(req_id: Any, params: dict, db: Session) -> JSONResponse:
    """
    Pul otkazildi - korxona balansini toldiramiz.
    FIX BUG #7: try/except + db.rollback() qoshildi.
    """
    payme_id = _safe_str(params.get("id"))
    if not payme_id:
        return _err(req_id, ERR_INVALID_PARAMS, "id majburiy")

    txn = db.query(PaymeTransaction).filter(
        PaymeTransaction.payme_id == payme_id
    ).with_for_update().first()
    if not txn:
        return _err(req_id, ERR_TXN_NOT_FOUND, "Tranzaksiya topilmadi")

    # Idempotent: allaqachon bajarilgan
    if txn.state == 2:
        return _ok(req_id, {
            "transaction":  str(txn.id),
            "perform_time": txn.perform_time,
            "state":        2,
        })

    if txn.state != 1:
        return _err(req_id, ERR_UNABLE_TO_PERFORM,
                    f"Bajarib bolmaydi, holat: state={txn.state}")

    amount_som = txn.amount / 100  # tiyindan somga

    try:
        is_agent_payment = False
        user = None
        if txn.account_org_code:
            user = db.query(User).filter(
                User.phone.in_([txn.account_org_code, f"+{txn.account_org_code}"]),
                User.role.in_(["marketplace_agent", "agent"])
            ).with_for_update().first()
            if user:
                is_agent_payment = True

        if is_agent_payment and user:
            from datetime import timedelta
            now_dt = datetime.now(timezone.utc)
            # Kunlar hisobi
            days = _agent_days_for_amount(txn.amount)

            cur_end = user.subscription_ends_at
            if cur_end and cur_end.tzinfo is None:
                cur_end = cur_end.replace(tzinfo=timezone.utc)
            if cur_end and cur_end > now_dt:
                user.subscription_ends_at = cur_end + timedelta(days=days)
            else:
                user.subscription_ends_at = now_dt + timedelta(days=days)

            # T0.18: faqat pending agent to'lov bilan faollashadi; blocked/inactive hech qachon o'zgarmaydi
            if not _agent_is_locked(user) and user.status != UserStatus.active:
                user.status = UserStatus.active
            user.is_trial = False
            user.paid_amount = (float(user.paid_amount) if user.paid_amount else 0.0) + amount_som
            now_ms = _now_ms()
            txn.state        = 2 # type: ignore
            txn.perform_time = now_ms # type: ignore
            db.commit()
            logger.info("[Payme] PerformTransaction: Agent faollashtirildi/uzaytirildi id=%s phone=%s +%.0f som (+%d kun)",
                        payme_id, user.phone, amount_som, days)
        else:
            company = db.query(Company).filter(Company.id == txn.company_id).with_for_update().first()
            if not company:
                return _err(req_id, ERR_UNABLE_TO_PERFORM, "Korxona topilmadi")

            company.balance = (float(company.balance) if company.balance else 0.0) + amount_som # type: ignore

            log = BalanceLog(
                company_id = company.id,
                amount     = amount_som,
                log_type   = "top_up",
                note       = (
                    f"Payme orqali toldirildi: +{amount_som:,.0f} som "
                    f"(txn: {payme_id})"
                ),
                created_at = datetime.now(timezone.utc),
            )
            db.add(log)
            db.flush()  # log.id olish uchun

            now_ms = _now_ms()
            txn.state        = 2 # type: ignore
            txn.perform_time = now_ms # type: ignore
            txn.log_id       = log.id # type: ignore

            db.commit()
            logger.info("[Payme] PerformTransaction: id=%s org=%s +%.0f som",
                        payme_id, txn.account_org_code, amount_som)

    except Exception as exc:
        db.rollback()
        logger.error("[Payme] PerformTransaction DB xato: %s", exc)
        return _err(req_id, -32400, "Server xatosi, qaytadan urining")

    return _ok(req_id, {
        "transaction":  str(txn.id),
        "perform_time": txn.perform_time,
        "state":        2,
    })


# ─── Metod 4: CancelTransaction ──────────────────────────────────────────────

def _cancel_transaction(req_id: Any, params: dict, db: Session) -> JSONResponse:
    """
    Tolovni bekor qiladi.
    state=1 -> bekor qilish mumkin (pul otmagan).
    state=2 -> balansdaan qaytarish (pul otgan).
    """
    payme_id = _safe_str(params.get("id"))
    reason   = params.get("reason", 0)

    if not payme_id:
        return _err(req_id, ERR_INVALID_PARAMS, "id majburiy")

    txn = db.query(PaymeTransaction).filter(
        PaymeTransaction.payme_id == payme_id
    ).with_for_update().first()
    if not txn:
        return _err(req_id, ERR_TXN_NOT_FOUND, "Tranzaksiya topilmadi")

    # Idempotent
    if txn.state in (-1, -2):
        return _ok(req_id, {
            "transaction": str(txn.id),
            "cancel_time": txn.cancel_time,
            "state":       txn.state,
        })

    now_ms = _now_ms()

    try:
        if txn.state == 1:
            # Pul otmagan - shunchaki bekor qilamiz
            txn.state       = -1 # type: ignore
            txn.reason      = reason # type: ignore
            txn.cancel_time = now_ms # type: ignore

        elif txn.state == 2:
            # Pul otgan - balansdan qaytaramiz
            is_agent_payment = False
            user = None
            if txn.account_org_code:
                user = db.query(User).filter(
                    User.phone.in_([txn.account_org_code, f"+{txn.account_org_code}"]),
                    User.role.in_(["marketplace_agent", "agent"])
                ).with_for_update().first()
                if user:
                    is_agent_payment = True

            if is_agent_payment and user:
                # T0.18: status o'zgarmaydi — berilgan kunlar va paid_amount qaytariladi
                from datetime import timedelta
                days = _agent_days_for_amount(txn.amount)
                amount_som = txn.amount / 100
                cur_end = user.subscription_ends_at
                if cur_end:
                    user.subscription_ends_at = cur_end - timedelta(days=days)
                user.paid_amount = max(0.0, (float(user.paid_amount) if user.paid_amount else 0.0) - amount_som)
                logger.info("[Payme] CancelTransaction: Agent obunasi qaytarildi id=%s phone=%s (-%d kun)", payme_id, user.phone, days)
            else:
                company = db.query(Company).filter(Company.id == txn.company_id).with_for_update().first()
                if company:
                    amount_som = txn.amount / 100 # type: ignore
                    new_balance = (float(company.balance) if company.balance else 0.0) - amount_som # type: ignore
                    company.balance = new_balance  # manfiy bolishi mumkin (toliq hisob)

                    refund_log = BalanceLog(
                        company_id = company.id,
                        amount     = -amount_som,
                        log_type   = "refund",
                        note       = (
                            f"Payme qaytarildi: -{amount_som:,.0f} som "
                            f"(txn: {payme_id}, sabab: {reason})"
                        ),
                        created_at = datetime.now(timezone.utc),
                    )
                    db.add(refund_log)

            txn.state       = -2 # type: ignore
            txn.reason      = reason # type: ignore
            txn.cancel_time = now_ms # type: ignore

        db.commit()

    except Exception as exc:
        db.rollback()
        logger.error("[Payme] CancelTransaction DB xato: %s", exc)
        return _err(req_id, -32400, "Server xatosi")

    logger.info("[Payme] CancelTransaction: id=%s reason=%s", payme_id, reason)

    return _ok(req_id, {
        "transaction": str(txn.id),
        "cancel_time": txn.cancel_time,
        "state":       txn.state,
    })


# ─── Metod 5: CheckTransaction ───────────────────────────────────────────────

def _check_transaction(req_id: Any, params: dict, db: Session) -> JSONResponse:
    """Tranzaksiya holatini qaytaradi."""
    payme_id = _safe_str(params.get("id"))
    if not payme_id:
        return _err(req_id, ERR_INVALID_PARAMS, "id majburiy")

    txn = db.query(PaymeTransaction).filter(
        PaymeTransaction.payme_id == payme_id
    ).first()
    if not txn:
        return _err(req_id, ERR_TXN_NOT_FOUND, "Tranzaksiya topilmadi")

    return _ok(req_id, _txn_to_dict(txn))


# ─── Metod 6: GetStatement ──────────────────────────────────────────────────

def _get_statement(req_id: Any, params: dict, db: Session) -> JSONResponse:
    """
    Berilgan vaqt oralig'idagi barcha tranzaksiyalarni qaytaradi.
    Payme audit/reconciliation uchun ishlatadi.

    Rasmiy hujjat:
    https://developer.help.paycom.uz/protokol-merchant-api/#getstatement

    Parametrlar:
      from  - boshlanish vaqti (millisoniya)
      to    - tugash vaqti    (millisoniya)

    Qaytaradi:
      { "transactions": [ { id, time, amount, account, create_time,
                             perform_time, cancel_time, transaction,
                             state, reason, receivers }, ... ] }
    """
    from_ms = params.get("from")
    to_ms   = params.get("to")

    # Parametrlar mavjudligini tekshirish
    if from_ms is None or to_ms is None:
        return _err(req_id, ERR_INVALID_PARAMS, {
            "uz": "'from' va 'to' parametrlari majburiy",
            "ru": "Параметры 'from' и 'to' обязательны",
            "en": "'from' and 'to' parameters are required",
        })

    # Turini tekshirish
    try:
        from_ms = int(from_ms)
        to_ms   = int(to_ms)
    except (TypeError, ValueError):
        return _err(req_id, ERR_INVALID_PARAMS, {
            "uz": "'from' va 'to' son (millisoniya) bo'lishi kerak",
            "ru": "'from' и 'to' должны быть числами (миллисекунды)",
            "en": "'from' and 'to' must be integers (milliseconds)",
        })

    # Mantiqiy tekshirish
    if from_ms > to_ms:
        return _err(req_id, ERR_INVALID_PARAMS, {
            "uz": "'from' qiymati 'to' dan kichik bo'lishi kerak",
            "ru": "'from' должен быть меньше 'to'",
            "en": "'from' must be less than 'to'",
        })

    # DB dan tranzaksiyalarni olib kelamiz
    txns = db.query(PaymeTransaction).filter(
        PaymeTransaction.create_time >= from_ms,
        PaymeTransaction.create_time <= to_ms,
    ).order_by(PaymeTransaction.create_time.asc()).all()

    result_list = []
    for txn in txns:
        result_list.append({
            "id":           txn.payme_id,
            "time":         txn.create_time or 0,
            "amount":       txn.amount,
            "account":      {"org_code": txn.account_org_code or ""},
            "create_time":  txn.create_time or 0,
            "perform_time": txn.perform_time or 0,
            "cancel_time":  txn.cancel_time or 0,
            "transaction":  str(txn.id),
            "state":        txn.state,
            "reason":       txn.reason,
            "receivers":    None,
        })

    logger.info(
        "[Payme] GetStatement: from=%s to=%s => %d ta tranzaksiya",
        from_ms, to_ms, len(result_list)
    )
    return _ok(req_id, {"transactions": result_list})


# ─── Checkout URL (Frontend uchun) ────────────────────────────────────────────

class PaymeCheckoutRequest(BaseModel):
    amount: float           # somda (masalan: 50000)
    org_code: Optional[str] = None  # ixtiyoriy: admin boshqa kompaniya uchun to'lasa


@router.get("/company-lookup")
def company_lookup(
    org_code: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user_allow_expired),
):
    """
    org_code bo'yicha kompaniyani topadi — frontend 'Keyingi' bosqichi uchun.
    Foydalanuvchi org_code kiritganda tashkilot nomi va kodini ko'rsatish uchun ishlatiladi.
    """
    code = (org_code or "").strip()
    if not code:
        raise HTTPException(status_code=400, detail="org_code bo'sh bo'lmasligi kerak")

    company = db.query(Company).filter(
        Company.org_code == code,
        Company.is_active == True,
    ).first()

    if not company:
        raise HTTPException(status_code=404, detail="Kompaniya topilmadi")

    logger.info("[Payme] company-lookup: org_code=%s => %s", code, company.name)
    return {
        "id":       company.id,
        "name":     company.name,
        "org_code": company.org_code,
    }


@router.post("/checkout-url")
def create_checkout_url(
    data: PaymeCheckoutRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user_allow_expired),
):
    """
    Frontend uchun Payme tolov sahifasi URL sini yaratadi.

    Agar data.org_code berilsa   → o'sha kompaniya uchun URL (admin flow).
    Agar data.org_code berilmasa → login qilgan user kompaniyasi uchun URL (billing flow).

    Obuna muddati tugagan korxona ham tolay olishi uchun
    get_current_user_allow_expired ishlatiladi.
    """
    if not PAYME_MERCHANT_ID:
        raise HTTPException(
            status_code=500,
            detail="Payme sozlanmagan. .env da PAYME_MERCHANT_ID yoq."
        )

    # --- Kompaniyani aniqlash ---
    if data.org_code:
        # Admin boshqa kompaniya uchun to'lov yaratmoqda
        target_code = data.org_code.strip()
        company = db.query(Company).filter(
            Company.org_code == target_code,
            Company.is_active == True,
        ).first()
        if not company:
            raise HTTPException(status_code=404, detail="Kompaniya topilmadi")
    else:
        # Oddiy foydalanuvchi o'z kompaniyasi uchun to'lamoqda
        if not user.company_id:
            raise HTTPException(status_code=400, detail="Korxonaga biriktirilmagan foydalanuvchi")
        company = db.query(Company).filter(
            Company.id == user.company_id,
            Company.is_active == True,
        ).first()
        if not company:
            raise HTTPException(status_code=404, detail="Korxona topilmadi")

    if not company.org_code:
        raise HTTPException(
            status_code=400,
            detail="Korxonada org_code belgilanmagan. Admin bilan boglaning."
        )

    if data.amount <= 0:
        raise HTTPException(status_code=400, detail="Summa musbat bolishi kerak")
    if data.amount < 1000:
        raise HTTPException(status_code=400, detail="Minimal summa 1 000 som")

    amount_tiyin = int(data.amount * 100)  # som -> tiyin

    # Payme checkout URL parametrlari
    # Format: m=MERCHANT_ID;ac.org_code=ORG_CODE;a=AMOUNT_TIYIN
    raw      = f"m={PAYME_MERCHANT_ID};ac.org_code={company.org_code};a={amount_tiyin}"
    encoded  = base64.b64encode(raw.encode()).decode()
    base_url = "https://checkout.test.paycom.uz" if PAYME_IS_TEST else "https://checkout.paycom.uz"
    checkout_url = f"{base_url}/{encoded}"

    logger.info("[Payme] checkout-url: org=%s amount=%.0f som test=%s",
                company.org_code, data.amount, PAYME_IS_TEST)

    return {
        "checkout_url":    checkout_url,
        "amount":          data.amount,
        "amount_tiyin":    amount_tiyin,
        "org_code":        company.org_code,
        "company_name":    company.name,
        "is_test":         PAYME_IS_TEST,
    }
