"""E-code AI tariflari: faqat oylik umumiy so'rovlar soni (kunlik/xodim limiti yo'q), AI faqat rahbar uchun.

Oylik so'rovlar soni ai_2 dagidek (80 dan boshlanadi). Narx API xarajatini qoplaydi: o'lchangan o'rtacha xarajat
~0.011 $ (~140 so'm) bir so'rovga; har tarifda bir so'rovga 285-375 so'm (~0.022-0.03 $) to'g'ri keladi.
Faqat ma'lumot (UPDATE/INSERT), sxema o'zgarmaydi.

Revision ID: ai_3
Revises: ai_2
"""
from alembic import op
import sqlalchemy as sa

revision = "ai_3"
down_revision = "ai_2"
branch_labels = None
depends_on = None

# code, nomi, narx (so'm/oy), oylik so'rovlar, rasm, tartib, tavsif
TIERS = [
    ("ai_assistant", "AI Start", 30000, 80, False, 101,
     "Oyiga 80 ta so'rov. Savdo, qoldiq, qarz va foyda bo'yicha javoblar."),
    ("ai_assistant_standart", "AI Standart", 60000, 180, True, 102,
     "Oyiga 180 ta so'rov. Nakladnoy rasmidan kirim tayyorlash."),
    ("ai_assistant_biznes", "AI Biznes", 100000, 320, True, 103,
     "Oyiga 320 ta so'rov. Har kuni faol ishlatadigan rahbar uchun."),
    ("ai_assistant_pro", "AI Pro", 150000, 500, True, 104,
     "Oyiga 500 ta so'rov. Filiallari bor korxona uchun."),
    ("ai_assistant_max", "AI Maksimal", 200000, 700, True, 105,
     "Oyiga 700 ta so'rov. Eng ko'p so'rov."),
]


def upgrade():
    bind = op.get_bind()
    for code, name, price, monthly, vision, order, desc in TIERS:
        params = {"c": code, "n": name, "d": desc, "p": price, "m": monthly, "v": vision, "o": order}
        if bind.execute(sa.text("SELECT 1 FROM feature_packages WHERE code = :c"), {"c": code}).first() is None:
            bind.execute(sa.text(
                "INSERT INTO feature_packages (code, name, description, price_per_month, is_active, sort_order, "
                "ai_monthly_limit, ai_daily_user_limit, ai_allow_actions, ai_allow_vision, created_at, updated_at) "
                "VALUES (:c, :n, :d, :p, true, :o, :m, 0, true, :v, now(), now())"), params)
        else:
            bind.execute(sa.text(
                "UPDATE feature_packages SET name = :n, description = :d, price_per_month = :p, is_active = true, "
                "sort_order = :o, ai_monthly_limit = :m, ai_daily_user_limit = 0, ai_allow_actions = true, "
                "ai_allow_vision = :v, bhm_percent = NULL, updated_at = now() WHERE code = :c"), params)


def downgrade():
    pass   # ai_2 qiymatlariga qaytarish shart emas (faqat narx/limit ma'lumoti)
