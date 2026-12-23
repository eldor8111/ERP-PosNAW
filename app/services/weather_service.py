"""Kompaniya hududi bo'yicha jonli ob-havo ma'lumotlari (Open-Meteo + 10 daqiqalik kesh)."""
from __future__ import annotations

import re
import time
from typing import Any, Dict, Optional, Tuple

import httpx

from app.services.uz_coords import UZ_DISTRICTS, UZ_REGIONS

_CACHE_TTL_SEC = 600  # 10 daqiqa
_WEATHER_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_GEO_CACHE: Dict[str, Optional[Tuple[float, float]]] = {}

_APOSTROPHES_RE = re.compile(r"[’‘ʻʼ`´]")


def _norm(value: Optional[str]) -> str:
    s = _APOSTROPHES_RE.sub("'", (value or "").strip().lower())
    return re.sub(r"\s+", " ", s)


def _strip_suffix(value: str) -> str:
    for suf in (" tumani", " shahri", " viloyati", " respublikasi"):
        if value.endswith(suf):
            return value[: -len(suf)].strip()
    return value


def _wmo_info(code: Optional[int]) -> Tuple[str, str, str, str]:
    c = int(code) if code is not None else -1
    if c == 0:
        return "☀️", "Ochiq havo", "Ясно", "Clear"
    if c in (1, 2):
        return "⛅", "Biroz bulutli", "Малооблачно", "Partly cloudy"
    if c == 3:
        return "☁️", "Bulutli", "Пасмурно", "Overcast"
    if c in (45, 48):
        return "🌫️", "Tuman", "Туман", "Fog"
    if c in (51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82):
        return "🌧️", "Yomg'ir", "Дождь", "Rain"
    if c in (71, 73, 75, 77, 85, 86):
        return "❄️", "Qor yog'moqda", "Снег", "Snow"
    if c in (95, 96, 99):
        return "⛈️", "Momaqaldiroq", "Гроза", "Thunderstorm"
    return "❄️", "Qishki havo", "Зимняя погода", "Winter"


def _match_region_key(region_norm: str) -> Optional[str]:
    if not region_norm:
        return None
    if region_norm in UZ_REGIONS:
        return region_norm
    reg_base = _strip_suffix(region_norm)
    for rk in UZ_REGIONS:
        if reg_base and (reg_base == _strip_suffix(rk) or reg_base in rk or rk in region_norm):
            return rk
    return None


def _resolve_coords(region: Optional[str], district: Optional[str]) -> Tuple[float, float, str, bool]:
    """(lat, lon, short_name, exact_district_matched) qaytaradi."""
    reg_norm = _norm(region)
    dist_norm = _norm(district)
    reg_key = _match_region_key(reg_norm)

    if dist_norm:
        dist_base = _strip_suffix(dist_norm)
        # 1. Aniq (viloyat, tuman) juftligi
        if reg_key and (reg_key, dist_norm) in UZ_DISTRICTS:
            lat, lon = UZ_DISTRICTS[(reg_key, dist_norm)]
            return lat, lon, district or dist_norm, True
        # 2. Viloyat ichida qo'shimchalarsiz qidirish ("Chiroqchi tumani" -> "chiroqchi")
        if reg_key:
            for (rk, dk), (lat, lon) in UZ_DISTRICTS.items():
                if rk == reg_key and (dk == dist_base or _strip_suffix(dk) == dist_base):
                    return lat, lon, district or dk, True
        # 3. Viloyat berilmagan/topilmagan bo'lsa, barcha tumanlar ichidan izlash
        for (rk, dk), (lat, lon) in UZ_DISTRICTS.items():
            if dk == dist_norm or (dist_base and _strip_suffix(dk) == dist_base):
                return lat, lon, district or dk, True

    if reg_key:
        lat, lon, short = UZ_REGIONS[reg_key]
        return lat, lon, short, False

    lat, lon, short = UZ_REGIONS["toshkent shahri"]
    return lat, lon, short, False


async def _geocode_uz(client: httpx.AsyncClient, district: str) -> Optional[Tuple[float, float]]:
    q = _strip_suffix(_norm(district))
    if not q:
        return None
    if q in _GEO_CACHE:
        return _GEO_CACHE[q]
    try:
        r = await client.get(
            "https://geocoding-api.open-meteo.com/v1/search",
            params={"name": q, "count": 3, "countryCode": "UZ"},
        )
        if r.is_success:
            results = (r.json() or {}).get("results") or []
            if results:
                coords = (round(float(results[0]["latitude"]), 4), round(float(results[0]["longitude"]), 4))
                _GEO_CACHE[q] = coords
                return coords
    except Exception:
        pass
    _GEO_CACHE[q] = None
    return None


async def get_region_weather(region: Optional[str], district: Optional[str]) -> Dict[str, Any]:
    lat, lon, short_name, exact_match = _resolve_coords(region, district)
    location_label = (
        f"{district}" if district and region else (region or district or short_name)
    )
    if region and district:
        reg_short = region.replace(" viloyati", "").replace(" shahri", "").replace(" Respublikasi", "").strip()
        location_label = f"{reg_short} · {district}"
    elif region:
        location_label = region.replace(" viloyati", "").replace(" shahri", "").replace(" Respublikasi", "").strip()

    if district and not exact_match:
        async with httpx.AsyncClient(timeout=3.0) as geo_client:
            geo = await _geocode_uz(geo_client, district)
            if geo:
                lat, lon = geo

    cache_key = f"{lat:.4f},{lon:.4f}"
    now = time.time()
    cached = _WEATHER_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _CACHE_TTL_SEC:
        payload = dict(cached[1])
        payload["location_label"] = location_label
        payload["region"] = region
        payload["district"] = district
        return payload

    temp_c: Optional[float] = None
    temp_exact: Optional[float] = None
    wcode: Optional[int] = None
    live = False
    try:
        async with httpx.AsyncClient(timeout=3.5) as client:
            resp = await client.get(
                "https://api.open-meteo.com/v1/forecast",
                params={
                    "latitude": lat,
                    "longitude": lon,
                    "current": "temperature_2m,weather_code,is_day",
                    "timezone": "Asia/Tashkent",
                },
            )
            if resp.is_success:
                cur = (resp.json() or {}).get("current") or {}
                if cur.get("temperature_2m") is not None:
                    raw_t = float(cur["temperature_2m"])
                    temp_exact = round(raw_t, 1)
                    temp_c = round(raw_t, 0)
                    wcode = cur.get("weather_code")
                    live = True
    except Exception:
        pass

    emoji, l_uz, l_ru, l_en = _wmo_info(wcode)
    result = {
        "region": region,
        "district": district,
        "location_label": location_label,
        "lat": lat,
        "lon": lon,
        "temp_c": int(temp_c) if temp_c is not None else None,
        "temp_exact": temp_exact,
        "weather_code": wcode,
        "emoji": emoji,
        "label_uz": l_uz,
        "label_ru": l_ru,
        "label_en": l_en,
        "live": live,
    }
    if live:
        _WEATHER_CACHE[cache_key] = (now, result)
    return result
