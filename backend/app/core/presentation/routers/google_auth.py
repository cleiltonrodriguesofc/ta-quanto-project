"""Google OIDC authorization-code flow; only app proof may redeem a completed flow."""
import base64
from datetime import timedelta
import hashlib
import hmac
import secrets
from urllib.parse import urlencode

import httpx
from jose import JWTError, jwt
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field, EmailStr, ValidationError
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.infrastructure.auth.jwt_service import hash_password
from app.core.infrastructure.auth.rate_limit import limit_auth
from app.core.infrastructure.database.models import AuthAccountState, GoogleAuthFlow, GoogleIdentity, UserModel
from app.core.infrastructure.database.session import get_db
from app.core.presentation.routers.auth import POLICY_VERSION, TokenResponse, issue_tokens, normalize_email, now_utc

router = APIRouter(prefix="/api/v1/auth/google", tags=["auth"])
APP_RETURN = "taquanto://auth/google"


def ensure_enabled() -> None:
    if not (settings.google_sign_in_enabled and settings.google_oauth_client_id
            and settings.google_oauth_client_secret
            and settings.google_oauth_redirect_uri.startswith("https://")):
        raise HTTPException(503, "Login com Google ainda indisponível.")


class StartRequest(BaseModel):
    challenge: str = Field(pattern=r"^[a-f0-9]{64}$")
    accepted_policy: bool


class ExchangeRequest(BaseModel):
    state: str = Field(min_length=30, max_length=100)
    proof: str = Field(pattern=r"^[a-f0-9]{64}$")
    exchange_code: str = Field(min_length=30, max_length=100)


class GoogleClaims(BaseModel):
    sub: str = Field(min_length=1, max_length=255)
    email: EmailStr
    email_verified: bool
    name: str | None = None
    nonce: str


def google_pkce(verifier: str) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()


@router.post("/start")
async def start(body: StartRequest, request: Request, db: AsyncSession = Depends(get_db)):
    ensure_enabled()
    if not body.accepted_policy:
        raise HTTPException(400, "Leia os termos e o aviso de privacidade.")
    limit_auth(request, "google-start", body.challenge, 5)
    await db.execute(delete(GoogleAuthFlow).where(GoogleAuthFlow.expires_at <= now_utc()))
    flow = GoogleAuthFlow(
        state=secrets.token_urlsafe(32), app_challenge=body.challenge,
        google_verifier=secrets.token_urlsafe(48), nonce=secrets.token_urlsafe(32),
        expires_at=now_utc() + timedelta(minutes=10), accepted_policy=True,
    )
    db.add(flow)
    await db.commit()
    url = "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode({
        "client_id": settings.google_oauth_client_id,
        "redirect_uri": settings.google_oauth_redirect_uri,
        "response_type": "code",
        "scope": "openid email profile",
        "state": flow.state, "nonce": flow.nonce,
        "code_challenge_method": "S256", "code_challenge": google_pkce(flow.google_verifier),
        "prompt": "select_account",
    })
    return {"url": url, "state": flow.state}


async def fetch_google_claims(code: str, flow: GoogleAuthFlow) -> GoogleClaims:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.post("https://oauth2.googleapis.com/token", data={
            "client_id": settings.google_oauth_client_id,
            "client_secret": settings.google_oauth_client_secret,
            "redirect_uri": settings.google_oauth_redirect_uri,
            "grant_type": "authorization_code",
            "code": code,
            "code_verifier": flow.google_verifier,
        })
        response.raise_for_status()
        token = response.json()["id_token"]
        header = jwt.get_unverified_header(token)
        if header.get("alg") != "RS256":
            raise ValueError("Unexpected Google signature algorithm")
        jwks = await client.get("https://www.googleapis.com/oauth2/v3/certs")
        jwks.raise_for_status()
        key = next((item for item in jwks.json()["keys"] if item.get("kid") == header.get("kid")), None)
        if not key:
            raise ValueError("Unknown Google signing key")
        decoded = jwt.decode(token, key, algorithms=["RS256"],
                             audience=settings.google_oauth_client_id,
                             issuer=["https://accounts.google.com", "accounts.google.com"],
                             options={"require_exp": True, "require_iat": True, "require_aud": True,
                                      "require_iss": True, "require_sub": True, "verify_at_hash": False})
        claims = GoogleClaims.model_validate(decoded)
        if not claims.email_verified or not hmac.compare_digest(claims.nonce, flow.nonce):
            raise ValueError("Identity not verified")
        return claims


def app_redirect(state: str, outcome: str, exchange_code: str = "") -> RedirectResponse:
    return RedirectResponse(APP_RETURN + "?" + urlencode({"state": state, "result": outcome, "code": exchange_code}),
                            status_code=303, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})


@router.get("/callback")
async def callback(state: str = "", code: str = "", error: str = "", db: AsyncSession = Depends(get_db)):
    ensure_enabled()
    if not 30 <= len(state) <= 100:
        raise HTTPException(400, "Fluxo inválido")
    flow = await db.get(GoogleAuthFlow, state, with_for_update=True)
    if not flow or flow.expires_at <= now_utc() or flow.subject:
        raise HTTPException(400, "Fluxo expirado ou inválido")
    if error or not code or len(code) > 4096:
        await db.delete(flow)
        await db.commit()
        return app_redirect(state, "cancelled")
    try:
        claims = await fetch_google_claims(code, flow)
    except (httpx.HTTPError, JWTError, KeyError, ValueError, ValidationError):
        await db.delete(flow)
        await db.commit()
        return app_redirect(state, "error")
    flow.subject = claims.sub
    flow.email = normalize_email(claims.email)
    flow.name = (claims.name or flow.email.split("@")[0]).strip()[:255] or "Usuário"
    exchange_code = secrets.token_urlsafe(32)
    flow.exchange_digest = hashlib.sha256(exchange_code.encode()).hexdigest()
    await db.commit()
    return app_redirect(state, "ok", exchange_code)


@router.post("/exchange", response_model=TokenResponse)
async def exchange(body: ExchangeRequest, request: Request, db: AsyncSession = Depends(get_db)):
    ensure_enabled()
    limit_auth(request, "google-exchange", body.state, 8)
    flow = await db.get(GoogleAuthFlow, body.state, with_for_update=True)
    if (not flow or flow.expires_at <= now_utc() or not flow.subject or not flow.email or not flow.exchange_digest
            or not hmac.compare_digest(flow.exchange_digest, hashlib.sha256(body.exchange_code.encode()).hexdigest())
            or not hmac.compare_digest(flow.app_challenge, hashlib.sha256(body.proof.encode()).hexdigest())):
        raise HTTPException(400, "Fluxo inválido ou expirado.")
    identity = await db.get(GoogleIdentity, flow.subject)
    if identity:
        user = await db.get(UserModel, identity.user_id, with_for_update=True)
        if not user or not user.is_active:
            raise HTTPException(401, "Conta indisponível.")
    else:
        existing = await db.execute(select(UserModel.id).where(func.lower(UserModel.email) == flow.email).limit(1))
        if existing.scalar_one_or_none():
            # Never auto-link a Google identity to an existing password account by email.
            raise HTTPException(409, "Este e-mail já possui cadastro. Entre com sua senha ou recupere-a.")
        user = UserModel(email=flow.email, name=flow.name or "Usuário",
                         hashed_password=hash_password(secrets.token_urlsafe(48)), is_active=True)
        db.add(user)
        try:
            await db.flush()
        except IntegrityError:
            await db.rollback()
            raise HTTPException(409, "Este e-mail já possui cadastro. Entre novamente.")
        db.add(GoogleIdentity(subject=flow.subject, user_id=user.id))
        db.add(AuthAccountState(user_id=user.id, email_verified_at=now_utc(),
                                policy_version=POLICY_VERSION, policy_accepted_at=now_utc()))
    await db.delete(flow)
    try:
        return await issue_tokens(db, user)
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "Não foi possível concluir o cadastro. Tente novamente.")
