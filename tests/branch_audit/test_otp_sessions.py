"""OTP sessiyasi bazada saqlanadi: yuborish va tekshirish turli worker'larga tushsa ham ishlaydi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_otp_sessions.py -q -p no:cacheprovider
"""
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

from app.models.otp_session import OtpSession
from app.routers import auth

PHONE = "998901234567"


def _code(e):
    return e.value.status_code


def test_session_lives_in_db_not_process_memory(db):
    sid = auth._create_otp_session(PHONE, "1234", "register")
    row = db.get(OtpSession, sid)
    assert row is not None and row.otp == "1234" and row.attempts == 0
    assert not hasattr(auth, "_otp_store")                       # boshqa worker ham shu qatorni ko'radi


def test_wrong_then_right_code_and_single_use(db):
    sid = auth._create_otp_session(PHONE, "1234", "register")
    with pytest.raises(HTTPException) as e:
        auth._verify_otp_session(sid, PHONE, "0000")
    assert _code(e) == 400 and "noto'g'ri" in e.value.detail
    assert db.get(OtpSession, sid).attempts == 1
    auth._verify_otp_session(sid, PHONE, "1234")                 # to'g'ri kod — xatosiz
    db.expire_all()
    assert db.get(OtpSession, sid) is None                       # bir martalik
    with pytest.raises(HTTPException):
        auth._verify_otp_session(sid, PHONE, "1234")


def test_attempt_limit_phone_purpose_and_expiry(db):
    sid = auth._create_otp_session(PHONE, "1234", "login")
    with pytest.raises(HTTPException):
        auth._verify_otp_session(sid, "998900000000", "1234")    # boshqa telefon
    with pytest.raises(HTTPException):
        auth._verify_otp_session(sid, PHONE, "1234", required_purpose="reset")
    for _ in range(auth.MAX_OTP_ATTEMPTS):
        with pytest.raises(HTTPException):
            auth._verify_otp_session(sid, PHONE, "9999")
    with pytest.raises(HTTPException) as e:
        auth._verify_otp_session(sid, PHONE, "1234")             # limit tugagan: to'g'ri kod ham o'tmaydi
    assert _code(e) == 429

    old = auth._create_otp_session(PHONE, "5555", "register")
    db.get(OtpSession, old).expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    db.flush()
    with pytest.raises(HTTPException) as e:
        auth._verify_otp_session(old, PHONE, "5555")
    assert "muddati" in e.value.detail


def test_send_and_verify_endpoints(client, db, monkeypatch):
    from app.services.eskiz_service import eskiz_service
    sent = []

    async def fake_sms(phone, message):
        sent.append(message)
        return {"success": True}

    monkeypatch.setattr(eskiz_service, "send_sms", fake_sms)
    r = client.post("/api/auth/send-otp", json={"phone": "+998 90 777 66 55", "purpose": "register"})
    assert r.status_code == 200, r.text
    sid = r.json()["otp_session"]
    code = sent[0].split("kodi: ")[1][:4]
    assert db.get(OtpSession, sid).otp == code
    r = client.post("/api/auth/verify-otp", json={"phone": "+998 90 777 66 55", "otp": code, "otp_session": sid})
    assert r.status_code == 200, r.text
    assert r.json()["verified"] is True and r.json()["verified_token"]
