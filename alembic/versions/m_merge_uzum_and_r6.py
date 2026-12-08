"""merge uzum/agent bonus (agent_1) and restoran printers (r6_7) heads

Revision ID: m_uzum_r6
Revises: agent_1, r6_7
"""
from typing import Sequence, Union

revision: str = "m_uzum_r6"
down_revision: Union[str, Sequence[str], None] = ("agent_1", "r6_7")
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
