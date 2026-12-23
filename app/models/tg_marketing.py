"""Telegram AI savdo agenti (qoralama savatcha) va reklama kampaniyalari modellari."""
from datetime import datetime, timezone

from sqlalchemy import (  # type: ignore
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
)

from app.database import Base  # type: ignore


class TgOrderDraft(Base):
    """Mijoz Telegram chatda yozgan buyurtmaning tasdiqlanmagan qoralamasi."""
    __tablename__ = "tg_order_drafts"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    customer_id = Column(Integer, ForeignKey("customers.id", ondelete="CASCADE"), nullable=False, index=True)
    chat_id = Column(String(50), nullable=False, index=True)
    items_json = Column(JSON, nullable=False, default=list)
    notes = Column(String(500), nullable=True)
    # status: draft | confirmed | cancelled
    status = Column(String(20), nullable=False, default="draft", server_default="draft", index=True)
    order_group_id = Column(String(36), nullable=True)
    campaign_id = Column(Integer, ForeignKey("tg_campaigns.id", ondelete="SET NULL"), nullable=True, index=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(
        DateTime,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )


class TgCampaign(Base):
    """Mijozlarga Telegram va ixtiyoriy SMS orqali yuboriladigan 2 xil reklama kampaniyasi."""
    __tablename__ = "tg_campaigns"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # campaign_type: new_product | high_demand | promo
    campaign_type = Column(String(30), nullable=False, default="new_product", server_default="new_product")
    title = Column(String(200), nullable=False)
    message_text = Column(Text, nullable=False)
    image_url = Column(String(500), nullable=True)
    product_ids = Column(JSON, nullable=False, default=list)
    # Auditoriya segmenti va qo'lda tanlangan mijoz ID lari
    segment = Column(String(50), nullable=False, default="all", server_default="all")
    target_customer_ids = Column(JSON, nullable=True)
    cta_mode = Column(String(30), nullable=False, default="order_and_shop", server_default="order_and_shop")
    send_sms_unlinked = Column(Boolean, nullable=False, default=False, server_default="false")
    sms_text = Column(String(320), nullable=True)
    # status: draft | scheduled | sending | sent | failed | cancelled
    status = Column(String(20), nullable=False, default="draft", server_default="draft", index=True)
    scheduled_at = Column(DateTime, nullable=True, index=True)
    total_tg_targets = Column(Integer, nullable=False, default=0, server_default="0")
    sent_tg_count = Column(Integer, nullable=False, default=0, server_default="0")
    failed_tg_count = Column(Integer, nullable=False, default=0, server_default="0")
    total_sms_targets = Column(Integer, nullable=False, default=0, server_default="0")
    sent_sms_count = Column(Integer, nullable=False, default=0, server_default="0")
    failed_sms_count = Column(Integer, nullable=False, default=0, server_default="0")
    clicks_count = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    sent_at = Column(DateTime, nullable=True)


class TgCampaignDelivery(Base):
    """Kampaniya yuborish natijasi logi (har bir mijoz va kanal bo'yicha)."""
    __tablename__ = "tg_campaign_deliveries"

    id = Column(Integer, primary_key=True, index=True)
    campaign_id = Column(Integer, ForeignKey("tg_campaigns.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    customer_id = Column(Integer, ForeignKey("customers.id", ondelete="CASCADE"), nullable=False, index=True)
    # channel: telegram | sms
    channel = Column(String(20), nullable=False)
    # status: sent | failed | pending_bot_link
    status = Column(String(20), nullable=False)
    error = Column(String(300), nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
