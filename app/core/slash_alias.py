"""Oxiridagi "/" farqi uchun 307 qayta yo'naltirishsiz ishlash.

Frontend va kassalar ba'zi yo'llarni "/" bilan, ba'zilarini "/" siz chaqiradi ("/api/sales" va "/api/sales/",
"/api/customers/" va "/api/customers"). Starlette bunda 307 qaytaradi va brauzer so'rovni ikkinchi marta
yuboradi: nginx jurnalida ikki kunda ~9900 ta, shu jumladan har bir sotuv (POST /api/sales). Bundan tashqari
yo'lning bir varianti boshqa metod bilan mavjud bo'lsa, Starlette 307 o'rniga 405 qaytaradi.

Middleware /api/ ostidagi so'rov uchun aniq mos yo'l topilmasa, "/" qo'shilgan yoki olib tashlangan variantni
tekshiradi va mos kelsa so'rovni ichkarida o'sha yo'lga uzatadi. Natija (metod, yo'l) bo'yicha keshlanadi.
"""
from starlette.routing import Match, Mount

_CACHE_MAX = 8192


class SlashAliasMiddleware:
    def __init__(self, app, routes_app=None, prefix: str = "/api/"):
        self.app = app
        self._routes_app = routes_app   # yo'llar ro'yxati shu ilovadan olinadi (FastAPI app)
        self._prefix = prefix
        self._cache: dict = {}

    def _routes(self):
        return [r for r in self._routes_app.router.routes if not isinstance(r, Mount)]

    def _full(self, scope) -> bool:
        for r in self._routes():
            if r.matches(scope)[0] == Match.FULL:
                return True
        return False

    def _resolve(self, scope):
        path = scope["path"]
        if self._full(scope):
            return None
        alt = path[:-1] if path.endswith("/") else path + "/"
        alt_scope = dict(scope, path=alt, raw_path=alt.encode())
        return alt if self._full(alt_scope) else None

    async def __call__(self, scope, receive, send):
        if scope.get("type") == "http" and scope.get("path", "").startswith(self._prefix):
            key = (scope.get("method"), scope["path"])
            if key in self._cache:
                alt = self._cache[key]
            else:
                alt = self._resolve(scope)
                if len(self._cache) >= _CACHE_MAX:
                    self._cache.clear()
                self._cache[key] = alt
            if alt:
                scope = dict(scope, path=alt, raw_path=alt.encode())
        await self.app(scope, receive, send)
