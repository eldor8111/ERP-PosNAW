"""Davlat referent narxlari (P.16): Sog'liqni saqlash vazirligi e'lon qilgan retseptli dorilarning eng yuqori narxlari.

Umumiy ma'lumotnoma (korxonaga bog'lanmagan): super admin Excel ro'yxatni yuklaydi, har bir dorixona o'z dorilarini
shu ro'yxat bilan solishtiradi. Narxlar 1 QADOQ uchun, so'mda (QQS bilan).
"""
from datetime import datetime, timezone

from sqlalchemy import Column, DateTime, Integer, Numeric, String

from app.database import Base


class PharmaRefPrice(Base):
    __tablename__ = "pharma_ref_prices"

    id = Column(Integer, primary_key=True, index=True)
    package_id = Column(Integer, nullable=True, unique=True)      # "ИД упаковки" (ro'yxatda noyob)
    pharm_id = Column(Integer, nullable=True, index=True)         # "Pharm ID"
    trade_name = Column(String(300), nullable=False)              # "Торговая марка"
    inn = Column(String(300), nullable=True)                      # "МНН"
    manufacturer = Column(String(300), nullable=True)
    package = Column(String(600), nullable=True)                  # "Упаковка ЛП": shakl, doza, soni
    reg_number = Column(String(100), nullable=True)
    currency = Column(String(50), nullable=True)                  # chegara narx valyutasi
    limit_price = Column(Numeric(18, 4), nullable=True)           # "Предельная цена" (shu valyutada)
    wholesale_uzs = Column(Numeric(18, 2), nullable=True)         # ulgurji, so'm, QQS bilan
    retail_uzs = Column(Numeric(18, 2), nullable=False)           # chakana, so'm, QQS bilan — chegara
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
