"""Lokal development uchun mijoz Telegram boti polling ko'prigi.

Productionda Telegram webhook ishlatiladi (SERVER_URL). Lokal kompyuterda
(ENV=development va TG_CUSTOMER_POLLING=true) Telegram serverlari localhost'ga
kira olmagani uchun getUpdates orqali xabarlarni olib lokal `/api/telegram/webhook/{token}` ga uzatadi.
"""
import asyncio
import logging
from typing import Dict, List

import httpx

from app.config import settings

logger = logging.getLogger(__name__)


def _active_customer_bot_tokens() -> List[str]:
    from app.database import SessionLocal
    from app.models.company import Company

    db = SessionLocal()
    try:
        rows = (
            db.query(Company.tg_bot_token)
            .filter(
                Company.is_active == True,  # noqa: E712
                Company.tg_bot_token.isnot(None),
                Company.tg_bot_token != "",
            )
            .all()
        )
        return [r[0].strip() for r in rows if r[0] and r[0].strip()]
    finally:
        db.close()


async def _poll_single_bot(token: str, local_base: str) -> None:
    tg_base = f"https://api.telegram.org/bot{token}"
    offset = 0
    async with httpx.AsyncClient(timeout=30) as tg_client, httpx.AsyncClient(timeout=15) as local_client:
        try:
            await tg_client.post(f"{tg_base}/deleteWebhook", json={"drop_pending_updates": False})
            logger.info("[TG Dev Poller] Webhook o'chirildi va lokal polling boshlandi.")
        except Exception as exc:
            logger.warning("[TG Dev Poller] deleteWebhook xato: %s", exc)

        while True:
            try:
                resp = await tg_client.get(
                    f"{tg_base}/getUpdates",
                    params={
                        "offset": offset,
                        "timeout": 20,
                        "allowed_updates": '["message","callback_query"]',
                    },
                )
                data = resp.json() if resp.content else {}
                if not data.get("ok"):
                    await asyncio.sleep(3)
                    continue
                for upd in data.get("result") or []:
                    upd_id = upd.get("update_id")
                    if isinstance(upd_id, int):
                        offset = max(offset, upd_id + 1)
                    try:
                        await local_client.post(
                            f"{local_base}/api/telegram/webhook/{token}",
                            json=upd,
                        )
                    except Exception as exc:
                        logger.warning("[TG Dev Poller] webhook forward xato: %s", exc)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.debug("[TG Dev Poller] getUpdates xato: %s", exc)
                await asyncio.sleep(3)


async def run_customer_bot_polling(local_base: str = "http://127.0.0.1:8000") -> None:
    """Faol mijoz botlari uchun polling tasklarini boshqaradi."""
    if not getattr(settings, "TG_CUSTOMER_POLLING", False):
        return
    if (getattr(settings, "ENV", "") or "").lower() != "development":
        return

    tasks: Dict[str, asyncio.Task] = {}
    try:
        while True:
            try:
                tokens = set(_active_customer_bot_tokens())
            except Exception as exc:
                logger.debug("[TG Dev Poller] DB o'qishda xato: %s", exc)
                tokens = set()

            for tok in list(tasks):
                if tok not in tokens or tasks[tok].done():
                    t = tasks.pop(tok)
                    if not t.done():
                        t.cancel()

            for tok in tokens:
                if tok not in tasks:
                    tasks[tok] = asyncio.create_task(_poll_single_bot(tok, local_base))

            await asyncio.sleep(15)
    except asyncio.CancelledError:
        for t in tasks.values():
            t.cancel()
        raise
