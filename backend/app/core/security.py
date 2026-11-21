"""密码哈希与不透明登录令牌工具，仅使用 Python 标准库。"""

import hashlib
import hmac
import secrets

_PASSWORD_ITERATIONS = 600_000


def hash_password(password: str) -> str:
    """将明文密码转换为可验证的哈希字符串。

    返回值由算法名、迭代次数、随机盐和密码摘要组成；数据库保存该字符串，
    后续登录时可用 :func:`verify_password` 验证，但不能从中还原明文密码。
    """
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, _PASSWORD_ITERATIONS)
    return f"pbkdf2_sha256${_PASSWORD_ITERATIONS}${salt.hex()}${digest.hex()}"


def verify_password(password: str, encoded_hash: str) -> bool:
    """验证用户输入的密码是否与已存哈希匹配。

    返回 ``True`` 表示密码正确，``False`` 表示密码不匹配或哈希格式无效。
    使用固定时间比较，避免比较过程泄露摘要内容。
    """
    try:
        algorithm, iterations_text, salt_hex, digest_hex = encoded_hash.split("$", 3)
        if algorithm != "pbkdf2_sha256":
            return False
        calculated = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), int(iterations_text)
        ).hex()
        return hmac.compare_digest(calculated, digest_hex)
    except (ValueError, TypeError):
        return False


def create_session_token() -> str:
    """生成登录成功后交给客户端使用的一次性随机会话令牌。

    返回 URL 安全的随机字符串。调用方只应把它返回给客户端一次，并将
    :func:`hash_session_token` 生成的摘要存入数据库。
    """
    return secrets.token_urlsafe(32)


def hash_session_token(token: str) -> str:
    """将客户端会话令牌转换为数据库可保存和查询的 SHA-256 摘要。

    返回固定长度的十六进制字符串；数据库用它定位会话，不直接保存可登录的原始令牌。
    """
    return hashlib.sha256(token.encode("utf-8")).hexdigest()
