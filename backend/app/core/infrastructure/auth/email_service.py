"""Transactional account email using Gmail API over HTTPS (no SMTP ports)."""
import base64
import logging
from email.message import EmailMessage

import httpx
from app.config import settings

logger = logging.getLogger(__name__)


def email_configured() -> bool:
    return all((settings.gmail_sender, settings.gmail_client_id,
                settings.gmail_client_secret, settings.gmail_refresh_token))


async def send_account_code(recipient: str, purpose: str, code: str) -> None:
    message = EmailMessage()
    message["From"] = settings.gmail_sender
    message["To"] = recipient
    message["Subject"] = "TáQuanto? — Confirme seu e-mail" if purpose == "verify" else "TáQuanto? — Recuperar senha"
    message.set_content(
        f"Seu código TáQuanto? é: {code}\n\n"
        "Ele expira em 15 minutos. Não compartilhe este código. "
        "Se não solicitou, ignore esta mensagem."
    )
    try:
        async with httpx.AsyncClient(timeout=12) as client:
            token = await client.post("https://oauth2.googleapis.com/token", data={
                "client_id": settings.gmail_client_id,
                "client_secret": settings.gmail_client_secret,
                "refresh_token": settings.gmail_refresh_token,
                "grant_type": "refresh_token",
            })
            token.raise_for_status()
            response = await client.post(
                "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
                headers={"Authorization": f"Bearer {token.json()['access_token']}"},
                json={"raw": base64.urlsafe_b64encode(message.as_bytes()).decode("ascii")},
            )
            response.raise_for_status()
    except (httpx.HTTPError, KeyError, ValueError):
        # Do not log recipient, code, OAuth tokens or provider response.
        logger.warning("Account email delivery failed; check Gmail API configuration.")
