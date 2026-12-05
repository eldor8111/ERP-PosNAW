from sqlalchemy import Column, DateTime, Integer, String  # type: ignore

from app.database import Base  # type: ignore


class OtpSession(Base):
    """Tasdiqlash kodi (OTP) sessiyasi. Bazada saqlanadi: backend bir nechta worker'da ishlaydi,
    kod yuborgan va tekshirgan so'rov turli worker'ga tushishi mumkin."""
    __tablename__ = "otp_sessions"

    id = Column(String(64), primary_key=True)          # mijozga beriladigan tasodifiy session-id
    phone = Column(String(30), nullable=False)
    otp = Column(String(10), nullable=False)
    purpose = Column(String(20), nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
    attempts = Column(Integer, nullable=False, default=0)
