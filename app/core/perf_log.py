"""Sekin so'rovlar jurnali: logs/slow.log (aylanma, 5 MB x 3 fayl).

- REQ: SLOW_REQUEST_MS (standart 700 ms) dan uzoq API so'rovlari: vaqt, holat, metod, yo'l (raqamli id -> {id},
  so'rov parametrlarining faqat nomlari; qiymatlar yozilmaydi).
- SQL: SLOW_SQL_MS (standart 300 ms) dan uzoq SQL: vaqt, qaysi API ichida, SQL matni (parametrlarsiz).
- STAT: har 10 daqiqada eng ko'p vaqt olgan yo'llar (so'rovlar soni, jami va o'rtacha ms) - kassa sinxronlashi
  kabi tez-tez keladigan so'rovlar serverga qancha yuk berayotganini ko'rish uchun.

Har bir gunicorn worker o'z hisobini yuritadi. Testlarda (pytest) faylga yozilmaydi.
"""
import contextvars
import logging
import os
import re
import sys
import threading
import time
from logging.handlers import RotatingFileHandler

from sqlalchemy import event

SLOW_REQ_MS = float(os.getenv("SLOW_REQUEST_MS", "700"))
SLOW_SQL_MS = float(os.getenv("SLOW_SQL_MS", "300"))
STAT_EVERY_S = 600

_log = logging.getLogger("ecode.slow")
_log.propagate = False
_current = contextvars.ContextVar("ecode_perf_path", default="-")
_stats: dict = {}
_stats_lock = threading.Lock()
_stats_since = time.time()
_ID = re.compile(r"/\d+(?=/|$)")


def _setup() -> None:
    if _log.handlers:
        return
    if "pytest" in sys.modules:
        _log.addHandler(logging.NullHandler())
        return
    try:
        os.makedirs("logs", exist_ok=True)
        h = RotatingFileHandler("logs/slow.log", maxBytes=5 * 1024 * 1024, backupCount=3, encoding="utf-8")
        h.setFormatter(logging.Formatter("%(asctime)s pid=%(process)d %(message)s"))
        _log.addHandler(h)
        _log.setLevel(logging.INFO)
    except Exception:  # jurnal yozilmasa ham ilova ishlashi kerak
        _log.addHandler(logging.NullHandler())


def _norm(path: str) -> str:
    return _ID.sub("/{id}", path)


def _record(key: str, ms: float) -> None:
    global _stats_since
    dump = None
    with _stats_lock:
        s = _stats.setdefault(key, [0, 0.0])
        s[0] += 1
        s[1] += ms
        if time.time() - _stats_since >= STAT_EVERY_S:
            dump, period = sorted(_stats.items(), key=lambda kv: -kv[1][1])[:20], time.time() - _stats_since
            _stats.clear()
            _stats_since = time.time()
    if dump:
        total = sum(v[0] for _, v in dump)
        _log.info("STAT %.0f s, top %d yo'l, %d so'rov", period, len(dump), total)
        for k, (n, t) in dump:
            _log.info("STAT %6d ta %9.0f ms jami %7.0f ms o'rtacha  %s", n, t, t / n, k)


class SlowRequestMiddleware:
    """Toza ASGI middleware (BaseHTTPMiddleware'siz, javobni buferlamaydi)."""

    def __init__(self, app):
        self.app = app
        _setup()

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            return await self.app(scope, receive, send)
        t0 = time.perf_counter()
        status = {"code": 0}
        key = f"{scope.get('method', '')} {_norm(scope.get('path', ''))}"
        token = _current.set(key)

        async def _send(msg):
            if msg.get("type") == "http.response.start":
                status["code"] = msg.get("status", 0)
            await send(msg)

        try:
            await self.app(scope, receive, _send)
        finally:
            ms = (time.perf_counter() - t0) * 1000
            _current.reset(token)
            _record(key, ms)
            if ms >= SLOW_REQ_MS:
                qs = scope.get("query_string", b"").decode("latin-1")
                keys = ",".join(sorted({p.split("=", 1)[0] for p in qs.split("&") if p}))
                _log.info("REQ %7.0f ms %s %s%s", ms, status["code"], key, f" ?{keys}" if keys else "")


def install_sql_timing(engine) -> None:
    _setup()

    @event.listens_for(engine, "before_cursor_execute")
    def _before(conn, cursor, statement, parameters, context, executemany):
        conn.info.setdefault("_ecode_qt", []).append(time.perf_counter())

    @event.listens_for(engine, "after_cursor_execute")
    def _after(conn, cursor, statement, parameters, context, executemany):
        stack = conn.info.get("_ecode_qt")
        if not stack:
            return
        ms = (time.perf_counter() - stack.pop()) * 1000
        if ms >= SLOW_SQL_MS:
            _log.info("SQL %7.0f ms [%s] %s", ms, _current.get(), " ".join(str(statement).split())[:2000])
