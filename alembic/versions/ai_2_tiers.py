"""E-code AI: 5 ta tarif (30 000 - 200 000 so'm/oy), "Qo'shimcha paketlar"da alohida bo'lim.

Har tarifda oylik so'rov limiti. Narx API xarajatini qoplaydi: o'lchangan o'rtacha xarajat ~0.011 $ (~140 so'm)
bir so'rovga, rasmli so'rov qimmatroq; limitlar har so'rovga ~0.022 $ gacha xarajatni ham qoplaydigan qilib olingan. Faqat ma'lumot (INSERT/UPDATE), sxema o'zgarmaydi.
Mavjud "ai_assistant" qatori "AI Start" ga aylanadi (agar super admin narx qo'ymagan bo'lsa: narx 0).

Revision ID: ai_2
Revises: rc_1
"""
from alembic import op
import sqlalchemy as sa

revision = "ai_2"
down_revision = "rc_1"
branch_labels = None
depends_on = None

# code, nomi, narx, oylik so'rov, xodimga kunlik, rasm, tartib, tavsif
TIERS = [
    ("ai_assistant", "AI Start", 30000, 80, 10, False, 101,
     "Kichik do'kon uchun: oyiga 80 ta savol, xodimga kuniga 10 ta. Savdo, qoldiq, qarz bo'yicha javoblar."),
    ("ai_assistant_standart", "AI Standart", 60000, 180, 20, True, 102,
     "Oyiga 180 ta savol, xodimga kuniga 20 ta. Nakladnoy rasmidan kirim tayyorlash."),
    ("ai_assistant_biznes", "AI Biznes", 100000, 320, 30, True, 103,
     "Oyiga 320 ta savol, xodimga kuniga 30 ta. Bir nechta xodim faol ishlatadigan korxona uchun."),
    ("ai_assistant_pro", "AI Pro", 150000, 500, 50, True, 104,
     "Oyiga 500 ta savol, xodimga kuniga 50 ta. Filiallari bor korxona uchun."),
    ("ai_assistant_max", "AI Maksimal", 200000, 700, 80, True, 105,
     "Oyiga 700 ta savol, xodimga kuniga 80 ta. Eng ko'p so'rov."),
]


def upgrade():
    bind = op.get_bind()
    for code, name, price, monthly, daily, vision, order, desc in TIERS:
        exists = bind.execute(sa.text("SELECT price_per_month FROM feature_packages WHERE code = :c"), {"c": code}).first()
        params = {"c": code, "n": name, "d": desc, "p": price, "m": monthly, "u": daily, "v": vision, "o": order}
        if exists is None:
            bind.execute(sa.text(
                "INSERT INTO feature_packages (code, name, description, price_per_month, is_active, sort_order, "
                "ai_monthly_limit, ai_daily_user_limit, ai_allow_actions, ai_allow_vision, created_at, updated_at) "
                "VALUES (:c, :n, :d, :p, true, :o, :m, :u, true, :v, now(), now())"), params)
        elif not float(exists[0] or 0):
            # super admin hali sozlamagan (narx 0) qator — tarif qiymatlari bilan to'ldiriladi
            bind.execute(sa.text(
                "UPDATE feature_packages SET name = :n, description = :d, price_per_month = :p, is_active = true, "
                "sort_order = :o, ai_monthly_limit = :m, ai_daily_user_limit = :u, ai_allow_actions = true, "
                "ai_allow_vision = :v, bhm_percent = NULL, updated_at = now() WHERE code = :c"), params)


def downgrade():
    op.execute("DELETE FROM feature_packages WHERE code IN ('ai_assistant_standart', 'ai_assistant_biznes', "
               "'ai_assistant_pro', 'ai_assistant_max')")
    op.execute("UPDATE feature_packages SET is_active = false WHERE code = 'ai_assistant'")
