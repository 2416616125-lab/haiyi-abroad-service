"""模型通用字段。

软删除：记录不真正删除，只标记 is_deleted，后台默认过滤、可恢复。
"""

from datetime import datetime

from sqlalchemy import Boolean, DateTime, text
from sqlalchemy.orm import Mapped, mapped_column


class SoftDeleteMixin:
    """为业务表提供软删除标记列；查询时默认只看未删除记录。"""

    is_deleted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("0"), index=True
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime)
