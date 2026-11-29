"""Tezlik: katta jadvallarda indekssiz tashqi kalitlarga indeks (prod statistikasi: inventarizatsiya qatorlari,
mahsulot kategoriyasi, sotuv to'lovlari va partiyalari to'liq skanerlanardi).

CONCURRENTLY: do'konlar ishlab turganda jadvallar bloklanmaydi. IF NOT EXISTS: qayta ishga tushirish xavfsiz.

Revision ID: px_1
Revises: rs_1
"""
from alembic import op

revision = "px_1"
down_revision = "rs_1"
branch_labels = None
depends_on = None

IDX = [
    ("ix_inventory_count_items_count_id", "inventory_count_items", "count_id"),
    ("ix_inventory_count_items_product_id", "inventory_count_items", "product_id"),
    ("ix_products_category_id", "products", "category_id"),
    ("ix_sale_item_batches_sale_item_id", "sale_item_batches", "sale_item_id"),
    ("ix_sale_item_batches_batch_id", "sale_item_batches", "batch_id"),
    ("ix_sale_payments_sale_id", "sale_payments", "sale_id"),
    ("ix_kassa_movements_session_id", "kassa_movements", "session_id"),
    ("ix_batches_po_id", "batches", "po_id"),
]


def upgrade():
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        for name, table, col in IDX:
            op.execute(f"CREATE INDEX IF NOT EXISTS {name} ON {table} ({col})")
        return
    with op.get_context().autocommit_block():
        for name, table, col in IDX:
            op.execute(f"CREATE INDEX CONCURRENTLY IF NOT EXISTS {name} ON {table} ({col})")
        op.execute("ANALYZE inventory_count_items, products, sale_item_batches, sale_payments, kassa_movements, batches")


def downgrade():
    for name, _t, _c in IDX:
        op.execute(f"DROP INDEX IF EXISTS {name}")
