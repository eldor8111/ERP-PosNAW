"""Fon olib tashlash: model maskasini tozalash (dog'lar, xira teshiklar, haqiqiy bo'shliq, yumshoq chet)."""
import os
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from app.services.bg_removal_worker import refine_mask  # noqa: E402


def _mask():
    a = np.zeros((200, 200), dtype=np.uint8)
    a[40:160, 40:160] = 255          # mahsulot
    a[80:100, 80:100] = 60           # model xira ko'rgan ichki joy (qadoq) -> to'ldiriladi
    a[120:140, 120:140] = 0          # haqiqiy bo'shliq (tutqich ichi) -> qoladi
    a[5:9, 5:9] = 255                # uzoqdagi mayda dog' -> olib tashlanadi
    a[39, 60:140] = 120              # chetdagi yumshoq alfa -> saqlanadi
    return Image.fromarray(a, "L")


def test_refine_mask_cleans_specks_and_fills_faint_holes():
    out = np.asarray(refine_mask(_mask()))
    assert out[7, 7] == 0                  # dog' yo'q
    assert out[90, 90] > 240               # xira teshik to'ldirildi
    assert out[130, 130] < 15              # haqiqiy bo'shliq qoldi
    assert out[100, 50] > 240              # mahsulotning o'zi
    assert 20 < out[39, 100] < 240         # chet yumshoq (qirqilmagan)
    assert out[0, 199] == 0


def test_refine_mask_empty():
    out = refine_mask(Image.new("L", (50, 50), 10))
    assert out.getbbox() is None
