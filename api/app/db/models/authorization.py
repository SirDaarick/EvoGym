from uuid import UUID, uuid4

from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Index, Integer, String, UniqueConstraint, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column, validates

from app.db.base import Base


class Branch(Base):
    """Minimal active branch registry required for authorization scope."""

    __tablename__ = "branches"
    __table_args__ = (
        CheckConstraint("length(code) > 0 AND code = lower(trim(code))", name="ck_branches_code_normalized"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    code: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    timezone: Mapped[str] = mapped_column(
        String(64), nullable=False, default="America/Mexico_City", server_default="America/Mexico_City"
    )
    # People the branch holds at once. Unused while exits are not recorded; kept so configured values survive.
    gym_capacity: Mapped[int] = mapped_column(Integer, nullable=False, server_default="50")

    @validates("timezone")
    def validate_timezone(self, _key: str, value: str) -> str:
        if not isinstance(value, str) or not value.strip():
            raise ValueError("Branch timezone must be a valid IANA timezone.")
        normalized = value.strip()
        try:
            ZoneInfo(normalized)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError("Branch timezone must be a valid IANA timezone.") from exc
        return normalized


class RoleGrant(Base):
    """An explicitly scoped, server-owned assignment; callers cannot supply authority labels."""

    __tablename__ = "staff_role_grants"
    __table_args__ = (
        CheckConstraint(
            "(role = 'admin' AND scope_kind IN ('organization', 'branch')) OR "
            "(role = 'receptionist' AND scope_kind = 'branch')",
            name="ck_staff_role_grants_role_scope",
        ),
        CheckConstraint(
            "(scope_kind = 'organization' AND branch_id IS NULL) OR "
            "(scope_kind = 'branch' AND branch_id IS NOT NULL)",
            name="ck_staff_role_grants_branch_scope",
        ),
        UniqueConstraint("staff_id", "role", "scope_kind", "branch_id", name="uq_staff_role_grants_scope"),
        Index(
            "uq_staff_role_grants_org_admin",
            "staff_id",
            unique=True,
            postgresql_where=text("role = 'admin' AND scope_kind = 'organization'"),
            sqlite_where=text("role = 'admin' AND scope_kind = 'organization'"),
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    staff_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("staff_users.id", ondelete="CASCADE"), nullable=False)
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    scope_kind: Mapped[str] = mapped_column(String(16), nullable=False)
    branch_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("branches.id", ondelete="RESTRICT"))
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
