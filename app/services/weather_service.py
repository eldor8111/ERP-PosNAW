"""Kompaniya hududi bo'yicha jonli ob-havo ma'lumotlari (Open-Meteo + 15 daqiqalik kesh)."""
from __future__ import annotations

import time
from typing import Any, Dict, Optional, Tuple

import httpx

_CACHE_TTL_SEC = 900  # 15 daqiqa
_WEATHER_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}

# O'zbekiston viloyatlari va asosiy shahar/tumanlar koordinatalari (lat, lon)
_UZ_COORDS: Dict[str, Tuple[float, float, str]] = {
    "toshkent shahri": (41.2995, 69.2401, "Toshkent"),
    "toshkent viloyati": (41.1167, 69.4833, "Toshkent viloyati"),
    "andijon viloyati": (40.7821, 72.3442, "Andijon"),
    "farg'ona viloyati": (40.3842, 71.7843, "Farg'ona"),
    "fargona viloyati": (40.3842, 71.7843, "Farg'ona"),
    "namangan viloyati": (40.9983, 71.6726, "Namangan"),
    "samarqand viloyati": (39.6542, 66.9597, "Samarqand"),
    "buxoro viloyati": (39.7747, 64.4286, "Buxoro"),
    "navoiy viloyati": (40.0844, 65.3792, "Navoiy"),
    "qashqadaryo viloyati": (38.8606, 65.7891, "Qarshi"),
    "surxondaryo viloyati": (37.2242, 67.2783, "Termiz"),
    "jizzax viloyati": (40.1158, 67.8422, "Jizzax"),
    "sirdaryo viloyati": (40.4897, 68.7842, "Guliston"),
    "xorazm viloyati": (41.5500, 60.6333, "Urganch"),
    "qoraqalpog'iston respublikasi": (42.4531, 59.6103, "Nukus"),
    # Tuman / shahar aniqlashtiruvchilari
    "chiroqchi": (39.0336, 66.5722, "Chiroqchi"),
    "shahrisabz": (39.0578, 66.8342, "Shahrisabz"),
    "kitob": (39.0842, 66.8331, "Kitob"),
    "yakkabog'": (38.9833, 66.6833, "Yakkabog'"),
    "g'uzor": (38.6208, 66.2481, "G'uzor"),
    "muborak": (39.2553, 65.1528, "Muborak"),
    "urgut": (39.4022, 67.2431, "Urgut"),
    "kattaqo'rg'on": (39.8989, 66.2561, "Kattaqo'rg'on"),
    "g'ijduvon": (40.1000, 64.6833, "G'ijduvon"),
    "kogon": (39.7228, 64.5517, "Kogon"),
    "denov": (38.2667, 67.9000, "Denov"),
    "chirchiq": (41.4689, 69.5822, "Chirchiq"),
    "olmaliq": (40.8447, 69.5983, "Olmaliq"),
    "angren": (41.0167, 70.1436, "Angren"),
    "marg'ilon": (40.4711, 71.7247, "Marg'ilon"),
    "qo'qon": (40.5286, 70.9425, "Qo'qon"),
    "asaka": (40.6417, 72.2386, "Asaka"),
    "chortoq": (41.0692, 71.8233, "Chortoq"),
    "xiva": (41.3783, 60.3639, "Xiva"),
    "beruniy": (41.6911, 60.7525, "Beruniy"),
}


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


def _resolve_coords(region: Optional[str], district: Optional[str]) -> Tuple[float, float, str]:
    for raw in (district, region):
        key = (raw or "").strip().lower()
        if not key:
            continue
        if key in _UZ_COORDS:
            return _UZ_COORDS[key]
        for k, val in _UZ_COORDS.items():
            if k in key or key in k:
                return val
    return _UZ_COORDS["toshkent shahri"]


async def get_region_weather(region: Optional[str], district: Optional[str]) -> Dict[str, Any]:
    lat, lon, short_name = _resolve_coords(region, district)
    location_label = (
        f"{district}" if district and region else (region or district or short_name)
    )
    if region and district:
        reg_short = region.replace(" viloyati", "").replace(" shahri", "").replace(" Respublikasi", "").strip()
        location_label = f"{reg_short} · {district}"
    elif region:
        location_label = region.replace(" viloyati", "").replace(" shahri", "").replace(" Respublikasi", "").strip()

    cache_key = f"{lat:.2f},{lon:.2f}"
    now = time.time()
    cached = _WEATHER_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _CACHE_TTL_SEC:
        payload = dict(cached[1])
        payload["location_label"] = location_label
        payload["region"] = region
        payload["district"] = district
        return payload

    temp_c: Optional[float] = None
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
                    temp_c = round(float(cur["temperature_2m"]), 0)
                    wcode = cur.get("weather_code")
                    live = True
    except Exception:
        pass

    emoji, l_uz, l_ru, l_en = _wmo_info(wcode)
    result = {
        "region": region,
        "district": district,
        "location_label": location_label,
        "temp_c": int(temp_c) if temp_c is not None else None,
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
