from datetime import datetime, timezone
from sqlalchemy import Column, DateTime, ForeignKey, Integer, Numeric, String, Boolean, Text, and_
from sqlalchemy.orm import relationship

from app.database import Base


class Category(Base):
    __tablename__ = "categories"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    parent_id = Column(Integer, ForeignKey("categories.id"), nullable=True)
    company_id = Column(Integer, ForeignKey("companies.id"), nullable=True)
    sort_order = Column(Integer, default=0)
    is_perishable = Column(Boolean, default=False)
    # D1.3: dorixona rejimida kirimda sotuv narxi ustamasi (foiz); NULL — korxona sozlamasi ishlatiladi
    markup_pct = Column(Numeric(6, 2), nullable=True)
    # R1.4: restoranda shu kategoriya taomlari yuboriladigan oshxona sexi
    station_id = Column(Integer, ForeignKey("kitchen_stations.id", ondelete="SET NULL"), nullable=True)
    # restoran: menyu bo'limi rasmi (kassa ilovasida bo'lim kartochkasi)
    image_url = Column(Text, nullable=True)
    is_deleted = Column(Boolean, default=False, index=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc),
                        onupdate=lambda: datetime.now(timezone.utc))

    parent = relationship("Category", remote_side=[id], back_populates="children")
    children = relationship("Category", back_populates="parent")
    products = relationship("Product", primaryjoin="(Category.id==Product.category_id) & (Product.is_deleted==False)", back_populates="category")

    @property
    def products_count(self):
        return len(self.products)
