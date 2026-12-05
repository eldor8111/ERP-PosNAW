"""Qisman qaytarishni (`process_partial_return` yaratgan "R..." hujjat) to'liq bekor qilish.

Qaytarishning har bir ta'siri teskari qilinadi:
- qoldiq: qaytarishdagi har bir `sale_refund` kirimiga teskari `return_revert` chiqimi (korxonada minus qoldiqqa
  ruxsat bo'lsa qoldiq minusga tushishi mumkin; ruxsat yo'q bo'lsa va yetmasa 400), qaytarish partiyasi kamayadi;
- pul: qaytarishdagi tranzaksiya o'chiriladi, hamyon balansi tiklanadi, kassaga teskari "in" harakati yoziladi
  (asl kassa yozuvi o'chirilmaydi);
- qarz: qaytarishda kamaytirilgan mijoz qarzi va asl sotuvning to'lanmagan qismi tiklanadi;
- asl sotuv qatorlaridagi `returned_quantity`, sodiqlik (keshbek/ball/total_spent) va sotuv holati tiklanadi;
- qaytarish hujjati `cancelled` bo'ladi.
Hammasi bitta tranzaksiyada: biror tekshiruv o'tmasa hech narsa o'zgarmaydi.
"""
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.core.audit import log_action
from app.models.inventory import MovementType, StockMovement
from app.models.sale import Sale, SaleItem, SaleStatus
from app.models.user import User

PARTIAL_RETURN_NOTE = "Qisman qaytarish"
_D0 = Decimal("0")


def is_partial_return_doc(sale) -> bool:
    return bool(sale is not None and sale.original_sale_id and (sale.note or "").startswith(PARTIAL_RETURN_NOTE))


def revert_partial_return(db: Session, return_sale: Sale, current_user: User) -> dict:
    from app.models.batch import Batch
    from app.models.company import Company
    from app.models.customer import Customer
    from app.models.moliya import KassaMovement, KassaSession, Transaction, WalletBalance
    from app.services.inventory_service import get_or_create_stock
    from app.services.loyalty_service import get_loyalty_rules, reapply_sale_loyalty, returned_ratio
    from app.services.pharmacy import pharmacy_context
    from app.services.sale_helpers import refresh_original_sale_status
    from app.services.wallet_access import find_company_wallet

    cid = current_user.company_id
    if return_sale.company_id != cid or not is_partial_return_doc(return_sale):
        raise HTTPException(status_code=404, detail="Qaytarish hujjati topilmadi")
    if return_sale.status == SaleStatus.cancelled:
        raise HTTPException(status_code=400, detail="Qaytaruv allaqachon bekor qilingan")

    original = db.query(Sale).filter(Sale.id == return_sale.original_sale_id, Sale.company_id == cid) \
        .with_for_update().first()
    if original is None:
        raise HTTPException(status_code=404, detail="Asl sotuv topilmadi")

    ret_items = db.query(SaleItem).filter(SaleItem.sale_id == return_sale.id).all()
    # Dorixona partiyalari/markirovka kodlari asl partiyalarga yozilgan — ularni aniq qaytarib bo'lmaydi
    if pharmacy_context(db, cid)[0] or any(si.marking_codes for si in ret_items):
        raise HTTPException(status_code=400,
                            detail="Dorixona rejimidagi qaytarishni bekor qilib bo'lmaydi (partiya/markirovka)")

    # ── Tekshiruvlar (hech narsa yozilmasdan) ──
    movements = db.query(StockMovement).filter(
        StockMovement.reference_type == "sale_refund",
        StockMovement.reference_id == return_sale.id,
        StockMovement.type == MovementType.IN,
    ).all()
    company = db.get(Company, cid)
    allow_negative = company is None or company.pos_allow_negative_stock is not False
    stocks = []
    for m in movements:
        if not m.warehouse_id:
            raise HTTPException(status_code=400, detail="Qaytarish omborsiz yozilgan, bekor qilib bo'lmaydi")
        stock = get_or_create_stock(db, m.product_id, m.warehouse_id, m.variant_id)
        qty = Decimal(str(m.quantity or 0))
        if not allow_negative and Decimal(str(stock.quantity or 0)) < qty:
            raise HTTPException(status_code=400,
                                detail="Qoldiq yetarli emas: tovar allaqachon sotilgan, qaytarishni bekor qilib bo'lmaydi")
        stocks.append((m, stock, qty))

    txs = db.query(Transaction).filter(
        Transaction.reference_type == "sale_refund",
        Transaction.reference_id == return_sale.id,
        Transaction.company_id == cid,
    ).all()
    tx_wallets = {}
    for tx in txs:
        if tx.wallet_id:
            w = find_company_wallet(db, tx.wallet_id, cid)
            if not w:
                raise HTTPException(status_code=409, detail="Qaytarish kassasi topilmadi — bekor qilib bo'lmaydi")
            tx_wallets[tx.id] = w
    kassa_out = db.query(KassaMovement).filter(
        KassaMovement.reference_type == "sale_refund",
        KassaMovement.reference_id == return_sale.id,
        KassaMovement.company_id == cid,
        KassaMovement.direction == "out",
    ).all()

    customer = None
    if original.customer_id:
        customer = db.query(Customer).filter(Customer.id == original.customer_id, Customer.company_id == cid) \
            .with_for_update().first()

    # ── 1. Qoldiq va qaytarish partiyasi ──
    for m, stock, qty in stocks:
        before = stock.quantity
        stock.quantity = Decimal(str(before or 0)) - qty
        db.add(StockMovement(
            product_id=m.product_id, variant_id=m.variant_id, warehouse_id=m.warehouse_id,
            type=MovementType.OUT, qty_before=before, qty_after=stock.quantity, quantity=qty,
            reference_type="return_revert", reference_id=m.id, user_id=current_user.id,
            reason=f"Qaytaruv bekor qilindi ({return_sale.number})",
        ))
        m.reason = ((m.reason or "") + " [bekor qilingan]").strip()
        batch = db.query(Batch).filter(
            Batch.lot_number == f"sale_refund-{return_sale.id}", Batch.product_id == m.product_id,
            Batch.company_id == cid,
        ).first()
        if batch is not None:
            batch.quantity = max(_D0, Decimal(str(batch.quantity or 0)) - qty)

    # ── 2. Pul: tranzaksiya o'chiriladi, hamyon tiklanadi, kassaga teskari harakat ──
    sale_cur = (original.currency.code if original.currency else "UZS") or "UZS"
    money_back = _D0
    for tx in txs:
        amount = Decimal(str(tx.amount or 0))
        money_back += amount
        w = tx_wallets.get(tx.id)
        if w is not None and (tx.currency_code or "UZS").upper() == "UZS":
            w.balance = Decimal(str(w.balance or 0)) + amount
            wb = db.query(WalletBalance).filter(WalletBalance.wallet_id == w.id,
                                                WalletBalance.payment_type == tx.payment_type).first()
            if wb is not None:
                wb.balance = Decimal(str(wb.balance or 0)) + amount
        db.delete(tx)
    sessions = {}
    for km in kassa_out:
        if km.wallet_id not in sessions:
            ks = db.query(KassaSession).filter(KassaSession.wallet_id == km.wallet_id,
                                               KassaSession.status == "open").first()
            sessions[km.wallet_id] = ks.id if ks else None
        db.add(KassaMovement(
            wallet_id=km.wallet_id, company_id=cid, session_id=sessions[km.wallet_id],
            direction="in", payment_type=km.payment_type, amount=km.amount, currency=km.currency or "UZS",
            reference_type="sale_refund_revert", reference_id=return_sale.id,
            description=f"Qaytaruv bekor qilindi ({return_sale.number})", created_by=current_user.id,
        ))

    # ── 3. Qarz: qaytarishda kamaygan qism (sotuv valyutasida) ──
    exr = Decimal(str(original.exchange_rate or 1)) or Decimal("1")
    refund_total = Decimal(str(return_sale.total_amount or 0)) / exr
    debt_back = max(_D0, refund_total - Decimal(str(return_sale.paid_amount or 0)))
    if debt_back > 0 and customer is not None:
        customer.debt_balance = Decimal(str(customer.debt_balance or 0)) + debt_back * exr
        balances = dict(customer.debt_balances or {})
        balances[sale_cur] = float(Decimal(str(balances.get(sale_cur, 0) or 0)) + debt_back)
        customer.debt_balances = balances
        flag_modified(customer, "debt_balances")
        original.paid_amount = max(_D0, Decimal(str(original.paid_amount or 0)) - debt_back * exr)
        if original.debt_amounts and sale_cur in original.debt_amounts:
            original.debt_amounts[sale_cur] = float(Decimal(str(original.debt_amounts[sale_cur] or 0)) + debt_back)
            flag_modified(original, "debt_amounts")

    # ── 4. Asl sotuv qatorlari, sodiqlik, holat ──
    orig_items = db.query(SaleItem).filter(SaleItem.sale_id == original.id).with_for_update().all()
    ratio_before = returned_ratio(orig_items)
    for ri in ret_items:
        left = Decimal(str(ri.quantity or 0))
        for oi in orig_items:
            if left <= 0:
                break
            if oi.product_id != ri.product_id or oi.variant_id != ri.variant_id:
                continue
            take = min(left, Decimal(str(oi.returned_quantity or 0)))
            if take > 0:
                oi.returned_quantity = Decimal(str(oi.returned_quantity or 0)) - take
                left -= take
    db.flush()
    ratio_after = returned_ratio(orig_items)
    if customer is not None and ratio_after < ratio_before:
        rules = get_loyalty_rules(db, original.company_id, branch_id=original.branch_id,
                                  warehouse_id=original.warehouse_id)
        if rules.return_reverses_loyalty:
            reapply_sale_loyalty(customer, original, ratio_before, ratio_after)
    if any(Decimal(str(oi.returned_quantity or 0)) > 0 for oi in orig_items):
        refresh_original_sale_status(db, original, None)
    else:
        original.status = SaleStatus.completed

    return_sale.status = SaleStatus.cancelled
    return_sale.note = ((return_sale.note or "") + " [bekor qilingan]").strip()
    log_action(db, "RETURN_REVERT", "sale", return_sale.id, current_user.id, {
        "original_sale_id": original.id, "money_back": float(money_back), "debt_back": float(debt_back),
        "movements": [m.id for m, _, _ in stocks],
    })
    db.flush()
    return {"count": len(stocks), "money_back": money_back, "debt_back": debt_back}
