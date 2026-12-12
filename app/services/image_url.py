"""Rasm manzilini tekshirish (kategoriya rasmi va boshqalar)."""
from typing import Optional

from fastapi import HTTPException


def clean_image_url(value) -> Optional[str]:
    """Rasm manzili: yuklangan fayl (/static/...) yoki https havola; bo'sh qiymat rasmni olib tashlaydi."""
    url = (value or "").strip()
    if not url:
        return None
    if len(url) > 1000 or not (url.startswith("/static/") or url.startswith("https://")):
        raise HTTPException(status_code=400, detail="Rasm manzili noto'g'ri")
    return url
