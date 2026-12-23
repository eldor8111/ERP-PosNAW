"""O'zbekistonning barcha 14 viloyati va 174 tumani uchun koordinata va ob-havo servisi testlari."""
import pathlib
import re

from app.services.weather_service import _resolve_coords


def _load_frontend_regions():
    txt = pathlib.Path("frontend/src/constants/regions.js").read_text(encoding="utf-8")
    m = re.search(r"export const REGIONS = (\{.*?\n\})", txt, re.S)
    assert m is not None
    return eval(m.group(1))


def test_all_174_uzbekistan_districts_resolve_accurately():
    regions = _load_frontend_regions()
    assert len(regions) == 14
    total = 0
    for reg, dists in regions.items():
        for dist in dists:
            total += 1
            lat, lon, _, exact = _resolve_coords(reg, dist)
            assert exact is True, f"Topilmadi: {reg} | {dist}"
            assert 37.0 <= lat <= 46.0, f"Noto'g'ri lat ({lat}): {reg} | {dist}"
            assert 56.0 <= lon <= 73.5, f"Noto'g'ri lon ({lon}): {reg} | {dist}"
    assert total == 174


def test_disambiguates_homonymous_districts_and_apostrophes():
    lat_city, lon_city, _, exact1 = _resolve_coords("Toshkent shahri", "Olmazor")
    assert exact1 is True
    assert 41.30 <= lat_city <= 41.40
    assert 69.18 <= lon_city <= 69.30

    lat_yash, lon_yash, _, exact2 = _resolve_coords("Toshkent shahri", "Yashnobod")
    assert exact2 is True
    assert 41.25 <= lat_yash <= 41.35

    lat_tash_dist, _, _, exact3 = _resolve_coords("Toshkent viloyati", "Toshkent tumani")
    assert exact3 is True
    assert abs(lat_tash_dist - 41.4033) < 0.01

    lat_chir, lon_chir, _, exact4 = _resolve_coords("Qashqadaryo viloyati", "Chiroqchi tumani")
    assert exact4 is True
    assert 38.9 <= lat_chir <= 39.2

    lat_gij, _, _, exact5 = _resolve_coords("Buxoro viloyati", "G‘ijduvon")
    assert exact5 is True
    assert 40.0 <= lat_gij <= 40.3
