"""RFC 6238 TOTP (Google Authenticator), authenticated secret encryption, and backup codes."""

from __future__ import annotations

import base64
from datetime import datetime
import hashlib
import hmac
import secrets
import struct
from urllib.parse import quote


TOTP_PERIOD_SECONDS = 30
TOTP_DIGITS = 6
BACKUP_CODE_COUNT = 8
BACKUP_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"


def generate_secret() -> str:
    """Return a 160-bit Base32-encoded TOTP secret without padding."""
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")


def build_otpauth_uri(secret: str, account_name: str, issuer: str = "EvoGym") -> str:
    """Build an RFC-compliant otpauth://totp URI for QR provisioning."""
    label = f"{quote(issuer)}:{quote(account_name)}"
    return (
        f"otpauth://totp/{label}"
        f"?secret={secret}&issuer={quote(issuer)}&algorithm=SHA1&digits={TOTP_DIGITS}&period={TOTP_PERIOD_SECONDS}"
    )


def current_step(now: datetime) -> int:
    return int(now.timestamp()) // TOTP_PERIOD_SECONDS


def totp_code(secret: str, step: int) -> str:
    """Compute a 6-digit RFC 6238 TOTP code for the given step."""
    padded = secret.strip().upper()
    padded += "=" * ((8 - len(padded) % 8) % 8)
    key = base64.b32decode(padded, casefold=True)
    digest = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    binary = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return f"{binary % (10 ** TOTP_DIGITS):0{TOTP_DIGITS}d}"


def verify_totp_code(
    secret: str,
    code: str,
    *,
    now: datetime,
    last_used_step: int | None = None,
    window: int = 1,
) -> int | None:
    """Verify a 6-digit TOTP code with +/- window step tolerance and replay protection."""
    if not isinstance(code, str):
        return None
    normalized = code.strip()
    if len(normalized) != TOTP_DIGITS or not normalized.isascii() or not normalized.isdigit():
        return None
    base = current_step(now)
    for step in range(base - window, base + window + 1):
        if last_used_step is not None and step <= last_used_step:
            continue
        if hmac.compare_digest(totp_code(secret, step), normalized):
            return step
    return None


def _derive_keys(signing_secret: str) -> tuple[bytes, bytes]:
    raw = signing_secret.encode("utf-8")
    enc_key = hmac.new(raw, b"evogym:totp:enc:v1", hashlib.sha256).digest()
    mac_key = hmac.new(raw, b"evogym:totp:mac:v1", hashlib.sha256).digest()
    return enc_key, mac_key


def _ctr_xor(enc_key: bytes, nonce: bytes, data: bytes) -> bytes:
    out = bytearray(len(data))
    offset = 0
    counter = 0
    while offset < len(data):
        block = hashlib.sha256(enc_key + nonce + struct.pack(">I", counter)).digest()
        chunk = data[offset : offset + 32]
        for idx, b in enumerate(chunk):
            out[offset + idx] = b ^ block[idx]
        offset += len(chunk)
        counter += 1
    return bytes(out)


def encrypt_secret(secret: str, signing_secret: str) -> str:
    """Encrypt a TOTP secret using Encrypt-then-MAC (SHA-256 CTR + HMAC-SHA256)."""
    enc_key, mac_key = _derive_keys(signing_secret)
    nonce = secrets.token_bytes(16)
    ct = _ctr_xor(enc_key, nonce, secret.encode("utf-8"))
    tag = hmac.new(mac_key, b"v1" + nonce + ct, hashlib.sha256).digest()
    return "v1:" + base64.urlsafe_b64encode(nonce + tag + ct).decode("ascii")


def decrypt_secret(payload: str, signing_secret: str) -> str:
    """Verify MAC and decrypt a TOTP secret; raises ValueError on tampering."""
    if not isinstance(payload, str) or not payload.startswith("v1:"):
        raise ValueError("Invalid encrypted TOTP secret format")
    try:
        raw = base64.urlsafe_b64decode(payload[3:].encode("ascii"))
    except Exception as exc:
        raise ValueError("Invalid encrypted TOTP secret encoding") from exc
    if len(raw) < 16 + 32 + 1:
        raise ValueError("Invalid encrypted TOTP secret length")
    nonce, tag, ct = raw[:16], raw[16:48], raw[48:]
    enc_key, mac_key = _derive_keys(signing_secret)
    expected = hmac.new(mac_key, b"v1" + nonce + ct, hashlib.sha256).digest()
    if not hmac.compare_digest(expected, tag):
        raise ValueError("Encrypted TOTP secret failed integrity check")
    return _ctr_xor(enc_key, nonce, ct).decode("utf-8")


def generate_backup_codes(count: int = BACKUP_CODE_COUNT) -> list[str]:
    """Generate human-friendly XXXX-XXXX one-time backup codes."""
    codes: list[str] = []
    for _ in range(count):
        left = "".join(secrets.choice(BACKUP_ALPHABET) for _ in range(4))
        right = "".join(secrets.choice(BACKUP_ALPHABET) for _ in range(4))
        codes.append(f"{left}-{right}")
    return codes


def normalize_backup_code(code: str) -> str | None:
    if not isinstance(code, str):
        return None
    cleaned = code.strip().upper().replace("-", "").replace(" ", "")
    if len(cleaned) != 8 or any(ch not in BACKUP_ALPHABET for ch in cleaned):
        return None
    return cleaned


def hash_backup_code(code: str) -> str | None:
    normalized = normalize_backup_code(code)
    if normalized is None:
        return None
    return hashlib.sha256(f"evogym:totp:backup:v1:{normalized}".encode("ascii")).hexdigest()
