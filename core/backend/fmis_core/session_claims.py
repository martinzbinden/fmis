"""Claims des fmis-Tokens (ohne schwere Importe, damit lokal testbar)."""

from datetime import datetime, timedelta


def session_claims(user_id: str, now: datetime, ttl_days: int, renew_after_days: int, sso: bool = False) -> dict:
    """sub, exp und renew_at (Unix-Sekunden, nie nach exp); bei Portal-Anmeldung sso_at.

    renew_at sagt der App, ab wann sie «Anmeldung erneuern» einblenden soll.
    """
    expire = now + timedelta(days=ttl_days)
    exp_ts = int(expire.timestamp())
    renew_at = min(int((now + timedelta(days=renew_after_days)).timestamp()), exp_ts)
    claims: dict = {"sub": str(user_id), "exp": expire, "renew_at": renew_at}
    if sso:
        claims["sso_at"] = int(now.timestamp())  # Zeitpunkt der letzten Portal-Prüfung
    return claims


def portal_fresh(sso_at: object, now_ts: float, sso_enabled: bool, max_age_hours: int) -> bool:
    """Liegt die letzte Portal-Prüfung des Tokens (Claim sso_at) höchstens max_age_hours zurück?

    Ohne Portal (sso_enabled False) oder ohne Frist (max_age_hours <= 0) gilt jedes Token als frisch.
    Mit Portal gilt ein Token ohne sso_at (Mail-Link, Testpasswort) als nicht frisch: Für die Verwaltung
    zählt dort nur eine Bestätigung über das Portal.
    """
    if not sso_enabled or max_age_hours <= 0:
        return True
    try:
        age = now_ts - float(sso_at)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return False
    # sso_at in der Zukunft (verstellte Uhr, gefälschter Wert) zählt nicht als frisch
    return 0 <= age <= max_age_hours * 3600
