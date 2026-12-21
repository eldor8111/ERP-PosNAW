"""Eskiz: raqam operator kodlari ro'yxati bilan cheklanmaydi (yangi 70 kodli raqamga ham SMS ketadi)."""
from app.services.eskiz_service import EskizService


def test_clean_phone_accepts_new_operator_codes():
    s = EskizService()
    assert s.clean_phone("+998702320900") == "998702320900"
    assert s.clean_phone("+998 (70) 232-09-00") == "998702320900"
    assert s.clean_phone("702320900") == "998702320900"
    assert s.clean_phone("998901234567") == "998901234567"
    assert s.clean_phone("") == "" and s.clean_phone("12345") == "" and s.clean_phone("+79161234567") == ""
