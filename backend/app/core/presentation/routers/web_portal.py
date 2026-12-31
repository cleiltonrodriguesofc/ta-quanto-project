"""Public site and independent admin portal."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import hashlib
import hmac
import secrets
from zoneinfo import ZoneInfo
from uuid import UUID

import bcrypt
from fastapi import APIRouter, Depends, Form, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse, Response, FileResponse
from jinja2 import Environment, FileSystemLoader, select_autoescape
from sqlalchemy import delete, distinct, func, literal, select, union_all, update
from app.core.application.regions import official_municipality
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.infrastructure.android_release import android_release_feed
from app.core.infrastructure.auth.rate_limit import limit_auth
from app.core.application.use_cases.users.delete_account import delete_account
from app.core.presentation.routers.auth import find_user, normalize_email, password_matches
from app.core.infrastructure.database.models import (
    AdminWebSession, AuthSessionModel, FeedbackModel, PriceModel, ProductModel,
    SavedBasketModel, UserModel, UserPresenceModel, SupermarketModel,
)
from app.core.infrastructure.database.session import get_db

router = APIRouter(include_in_schema=False)
ROOT = Path(__file__).resolve().parents[2] / "web"
templates = Environment(loader=FileSystemLoader(ROOT), autoescape=select_autoescape(["html"]))
# HTML and stylesheet releases must stay in sync across browser/deploy caches.
PORTAL_CSS = ROOT / "portal.css"
templates.globals["portal_css_version"] = hashlib.sha256(PORTAL_CSS.read_bytes()).hexdigest()[:16]
SESSION = "__Host-taquanto_admin"
CSRF = "__Host-taquanto_admin_csrf"
MAX_SESSION_SECONDS = 8 * 3600
TZ = ZoneInfo("America/Sao_Paulo")
HEADERS = {
    "Content-Security-Policy": "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-cache",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
}
# HTML form POSTs with no-referrer can send Origin: null even on the same site.
# same-origin preserves the expected Origin for our own forms, without sending
# referrer information to other sites. Keep the strict CSRF origin check.
PRIVATE_HEADERS = {**HEADERS, "Referrer-Policy": "same-origin",
                   "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow"}


def utc_now():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def fmt_date(value):
    return value.replace(tzinfo=timezone.utc).astimezone(TZ).strftime("%d/%m %H:%M") if value else "—"


def render(name, *, private=False, status=200, **context):
    return HTMLResponse(templates.get_template(name).render(**context), status_code=status,
                        headers=PRIVATE_HEADERS if private else HEADERS)


def admin_enabled():
    return bool(settings.admin_web_username.strip() and settings.admin_web_password_hash.startswith(("$2a$", "$2b$", "$2y$")))


def require_enabled():
    if not admin_enabled():
        raise HTTPException(404, "Painel indisponível")


def digest(token):
    # Changing either server secret or admin password invalidates previous browser sessions.
    key = (settings.jwt_secret_key + ":" + settings.admin_web_password_hash).encode()
    return hmac.new(key, token.encode(), hashlib.sha256).hexdigest()


def set_secure_cookie(response, name, token, age=MAX_SESSION_SECONDS):
    response.set_cookie(name, token, max_age=age, secure=True, httponly=True, samesite="strict", path="/")


def csrf_value(request):
    value = request.cookies.get(CSRF, "")
    return value if len(value) == 43 and value.isascii() else secrets.token_urlsafe(32)


def check_csrf(request, value):
    expected = request.cookies.get(CSRF, "")
    origin = request.headers.get("origin")
    if not expected or not expected.isascii() or not value.isascii() or not hmac.compare_digest(expected, value):
        raise HTTPException(403, "Formulário expirado")
    if origin and origin != settings.admin_web_origin.rstrip("/"):
        raise HTTPException(403, "Origem inválida")


def redirect(path):
    return RedirectResponse(path, status_code=303, headers=PRIVATE_HEADERS)


async def session_record(request, db):
    token = request.cookies.get(SESSION, "")
    if len(token) != 43 or not token.isascii():
        return None
    record = await db.get(AdminWebSession, digest(token))
    return record if record and record.expires_at > utc_now() else None


def login_form(request, *, error=None, status=200):
    csrf = csrf_value(request)
    response = render("login.html", private=True, status=status, csrf=csrf, error=error)
    set_secure_cookie(response, CSRF, csrf)
    return response


@router.get("/site", response_class=HTMLResponse)
async def landing():
    return render("landing.html", apk_release=await android_release_feed.current())


@router.get("/site/como-usar", response_class=HTMLResponse)
async def usage_guide():
    return render("guide.html", apk_release=await android_release_feed.current())


@router.get("/site/privacidade", response_class=HTMLResponse)
async def privacy():
    return render("privacy.html", support_email=settings.taquanto_support_email)


ACCOUNT_CSRF = "__Host-taquanto_delete_csrf"


def account_delete_form(request, *, error=None, status=200, done=False):
    csrf = secrets.token_urlsafe(32)
    response = render("delete_account.html", private=True, status=status, csrf=csrf, error=error, done=done, support_email=settings.taquanto_support_email)
    if done:
        response.delete_cookie(ACCOUNT_CSRF, path="/", secure=True, httponly=True, samesite="strict")
    else:
        set_secure_cookie(response, ACCOUNT_CSRF, csrf, age=900)
    return response


@router.get("/site/excluir-conta", response_class=HTMLResponse)
async def account_delete_page(request: Request):
    return account_delete_form(request)


@router.post("/site/excluir-conta", response_class=HTMLResponse)
async def account_delete_submit(request: Request, email: str = Form(max_length=255),
                                password: str = Form(max_length=255),
                                confirmation: str = Form(max_length=20),
                                csrf: str = Form(max_length=128),
                                db: AsyncSession = Depends(get_db)):
    expected = request.cookies.get(ACCOUNT_CSRF, "")
    origin = request.headers.get("origin")
    if (not expected or not expected.isascii() or not csrf.isascii()
            or not hmac.compare_digest(expected, csrf)
            or (origin and origin != settings.admin_web_origin.rstrip("/"))):
        raise HTTPException(403, "Formulário expirado ou origem inválida")
    address = normalize_email(email)
    limit_auth(request, "web-account-delete", address, 5)
    if confirmation != "EXCLUIR":
        return account_delete_form(request, error="Digite EXCLUIR para confirmar.", status=400)
    user = await find_user(db, address, lock=True)
    if not user or not password_matches(password, user.hashed_password):
        return account_delete_form(request, error="Credenciais inválidas.", status=401)
    await delete_account(db, user)
    return account_delete_form(request, done=True)


@router.get("/web-assets/portal.css")
async def stylesheet():
    return FileResponse(PORTAL_CSS, media_type="text/css",
                        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache"})


@router.get("/web-assets/guide/{name}")
async def guide_image(name: str):
    # Serve only known public documentation assets, never arbitrary file paths.
    if name not in {"inicio.webp", "produtos.webp", "supermercados.webp", "comparacao.webp", "ilustracoes.webp"}:
        raise HTTPException(404, "Imagem não encontrada")
    return FileResponse(ROOT / "guide" / name, media_type="image/webp",
                        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache"})


@router.get("/web-assets/logo.png")
async def brand_logo():
    return FileResponse(ROOT / "logo.png", media_type="image/png", headers={"X-Content-Type-Options": "nosniff"})


@router.get("/web-assets/icon.png")
async def icon():
    return FileResponse(ROOT / "icon.png", media_type="image/png", headers={"X-Content-Type-Options": "nosniff"})


@router.get("/admin/login", response_class=HTMLResponse)
async def admin_login(request: Request, db: AsyncSession = Depends(get_db)):
    require_enabled()
    if await session_record(request, db):
        return redirect("/admin")
    return login_form(request)


@router.post("/admin/login")
async def admin_sign_in(request: Request, username: str = Form(max_length=128),
                        password: str = Form(max_length=256), csrf: str = Form(max_length=128),
                        db: AsyncSession = Depends(get_db)):
    require_enabled()
    check_csrf(request, csrf)
    # Always share the account-level limiter even when a different username is attempted.
    limit_auth(request, "admin-web", "admin", limit=5, window=900)
    password_bytes = password.encode()
    try:
        valid_password = len(password_bytes) <= 72 and bcrypt.checkpw(password_bytes, settings.admin_web_password_hash.encode())
    except ValueError:
        valid_password = False
    valid_username = hmac.compare_digest(username.encode(), settings.admin_web_username.encode())
    if not (valid_username and valid_password):
        return login_form(request, error="Credenciais inválidas.", status=401)
    old = await session_record(request, db)
    if old:
        await db.delete(old)
    await db.execute(delete(AdminWebSession).where(AdminWebSession.expires_at <= utc_now()))
    token = secrets.token_urlsafe(32)
    db.add(AdminWebSession(digest=digest(token), expires_at=utc_now() + timedelta(seconds=MAX_SESSION_SECONDS)))
    await db.commit()
    response = redirect("/admin")
    set_secure_cookie(response, SESSION, token)
    set_secure_cookie(response, CSRF, secrets.token_urlsafe(32))
    return response


@router.post("/admin/logout")
async def admin_logout(request: Request, csrf: str = Form(max_length=128),
                       db: AsyncSession = Depends(get_db)):
    require_enabled()
    check_csrf(request, csrf)
    record = await session_record(request, db)
    if record:
        await db.delete(record)
        await db.commit()
    response = redirect("/admin/login")
    response.delete_cookie(SESSION, path="/", secure=True, httponly=True, samesite="strict")
    response.delete_cookie(CSRF, path="/", secure=True, httponly=True, samesite="strict")
    return response


def activity_query():
    """Derive operational activities from existing records; never expose their contents."""
    return union_all(
        select(UserModel.id.label("uid"), UserModel.created_at.label("at"), literal("Conta criada").label("action")),
        select(AuthSessionModel.user_id, AuthSessionModel.created_at, literal("Sessão iniciada")),
        select(PriceModel.user_id, PriceModel.created_at, literal("Preço registrado ou atualizado")).where(PriceModel.user_id.is_not(None)),
        select(SavedBasketModel.user_id, SavedBasketModel.updated_at, literal("Lista salva ou atualizada")),
        select(UserPresenceModel.user_id, UserPresenceModel.last_seen_at, literal("Presença no aplicativo")),
    ).subquery()


@router.get("/admin", response_class=HTMLResponse)
async def dashboard(request: Request, db: AsyncSession = Depends(get_db)):
    require_enabled()
    if not await session_record(request, db):
        return redirect("/admin/login")
    now = utc_now()
    events = activity_query()
    metrics = {}
    for label, model in (("users", UserModel), ("prices", PriceModel), ("products", ProductModel), ("baskets", SavedBasketModel), ("supermarkets", SupermarketModel)):
        metrics[label] = int(await db.scalar(select(func.count()).select_from(model)) or 0)
    metrics["active"] = int(await db.scalar(select(func.count(distinct(events.c.uid))).where(events.c.at >= now - timedelta(hours=24))) or 0)
    metrics["recent"] = int(await db.scalar(select(func.count()).select_from(UserPresenceModel).where(UserPresenceModel.last_seen_at >= now - timedelta(minutes=10))) or 0)
    latest_activity = select(events.c.uid, func.max(events.c.at).label("last_activity")).group_by(events.c.uid).subquery()
    user_list = (await db.execute(select(
        UserModel.name, UserModel.created_at, UserModel.is_active,
        latest_activity.c.last_activity,
        (select(func.count()).where(PriceModel.user_id == UserModel.id).correlate(UserModel).scalar_subquery()).label("prices"),
        (select(func.count()).where(SavedBasketModel.user_id == UserModel.id).correlate(UserModel).scalar_subquery()).label("baskets"),
    ).outerjoin(latest_activity, latest_activity.c.uid == UserModel.id)
      .order_by(func.coalesce(latest_activity.c.last_activity, UserModel.created_at).desc()).limit(50))).all()
    recent_events = (await db.execute(select(
        UserModel.name, events.c.at, events.c.action
    ).join(events, UserModel.id == events.c.uid).order_by(events.c.at.desc()).limit(40))).all()
    # Registered accounts per day, UTC. Dates are generated from a single bounded query.
    start = (now - timedelta(days=6)).replace(hour=0, minute=0, second=0, microsecond=0)
    days = (await db.execute(select(func.date(UserModel.created_at), func.count()).where(
        UserModel.created_at >= start).group_by(func.date(UserModel.created_at)))).all()
    daily = {str(day): int(count) for day, count in days}
    chart = [{"date": (start + timedelta(days=i)).strftime("%d/%m"),
              "count": daily.get((start + timedelta(days=i)).date().isoformat(), 0)} for i in range(7)]
    # HTML <meter> uses numeric attributes, not inline CSS; CSP remains strict.
    max_count = max(1, *(item["count"] for item in chart))
    markets = (await db.execute(select(SupermarketModel.id, SupermarketModel.name, SupermarketModel.address, SupermarketModel.city_name, SupermarketModel.state_code, SupermarketModel.municipality_code, SupermarketModel.latitude, SupermarketModel.longitude,
        (select(func.count()).where((PriceModel.supermarket_id == SupermarketModel.id) |
             (func.lower(func.trim(PriceModel.supermarket)) == func.lower(func.trim(SupermarketModel.name))))
             .correlate(SupermarketModel).scalar_subquery()).label("prices"),
        (select(func.count()).where(func.lower(func.trim(SavedBasketModel.supermarket)) ==
             func.lower(func.trim(SupermarketModel.name))).correlate(SupermarketModel).scalar_subquery()).label("lists")
    ).order_by(func.lower(SupermarketModel.name), SupermarketModel.id).limit(200))).all()
    feedback = (await db.execute(select(
        FeedbackModel.id, FeedbackModel.category, FeedbackModel.message,
        FeedbackModel.created_at, FeedbackModel.reviewed_at, UserModel.name,
    ).join(UserModel, UserModel.id == FeedbackModel.user_id)
      .order_by(FeedbackModel.reviewed_at.is_not(None), FeedbackModel.created_at.desc(), FeedbackModel.id).limit(100))).all()
    feedback_pending = int(await db.scalar(select(func.count()).select_from(FeedbackModel)
        .where(FeedbackModel.reviewed_at.is_(None))) or 0)
    csrf = csrf_value(request)
    response = render("admin.html", private=True, metrics=metrics, users=user_list, events=recent_events,
                      chart=chart, max_count=max_count, fmt_date=fmt_date, updated=fmt_date(now), csrf=csrf, markets=markets, feedback=feedback, feedback_pending=feedback_pending)
    set_secure_cookie(response, CSRF, csrf)
    return response


@router.post("/admin/feedback/{feedback_id}/review")
async def review_feedback(feedback_id: UUID, request: Request, csrf: str = Form(max_length=128),
                          db: AsyncSession = Depends(get_db)):
    require_enabled()
    if not await session_record(request, db):
        return redirect("/admin/login")
    check_csrf(request, csrf)
    row = await db.get(FeedbackModel, str(feedback_id), with_for_update=True)
    if row is None:
        raise HTTPException(404, "Mensagem não encontrada")
    if row.reviewed_at is None:
        row.reviewed_at = utc_now()
    await db.commit()
    return redirect("/admin#feedback")


@router.get("/admin/supermarkets/{market_id}/delete", response_class=HTMLResponse)
async def market_delete_form(market_id: UUID, request: Request, db: AsyncSession = Depends(get_db)):
    require_enabled()
    if not await session_record(request, db):
        return redirect("/admin/login")
    market = await db.get(SupermarketModel, str(market_id))
    if market is None:
        raise HTTPException(404, "Supermercado não encontrado")
    csrf = csrf_value(request)
    response = render("delete_market.html", private=True, market=market, csrf=csrf)
    set_secure_cookie(response, CSRF, csrf)
    return response


@router.post("/admin/supermarkets/{market_id}/delete")
async def market_delete(market_id: UUID, request: Request, confirm_name: str = Form(max_length=255),
                        csrf: str = Form(max_length=128), db: AsyncSession = Depends(get_db)):
    require_enabled()
    if not await session_record(request, db):
        return redirect("/admin/login")
    check_csrf(request, csrf)
    market = (await db.execute(select(SupermarketModel).where(SupermarketModel.id == str(market_id))
                               .with_for_update())).scalar_one_or_none()
    if market is None:
        raise HTTPException(404, "Supermercado não encontrado")
    if confirm_name != market.name:
        raise HTTPException(409, "Confirme o nome exato do supermercado")
    # Legacy reports and saved lists may refer to the name instead of the UUID.
    # Never silently delete or orphan their data.
    name = market.name.strip().lower()
    linked = await db.scalar(select(func.count()).select_from(PriceModel).where(
        (PriceModel.supermarket_id == market.id) | (func.lower(func.trim(PriceModel.supermarket)) == name)))
    lists = await db.scalar(select(func.count()).select_from(SavedBasketModel).where(
        func.lower(func.trim(SavedBasketModel.supermarket)) == name))
    if linked or lists:
        raise HTTPException(409, "Este supermercado possui preços ou listas. Use uma futura operação de mesclagem.")
    from app.core.infrastructure.database.models import OsmSupermarketSource
    from sqlalchemy import delete
    await db.execute(delete(OsmSupermarketSource).where(OsmSupermarketSource.supermarket_id == market.id))
    await db.delete(market)
    await db.commit()
    return redirect("/admin#supermercados")



@router.post("/admin/supermarkets/{market_id}/city")
async def market_city(market_id: UUID, request: Request, city: str = Form(max_length=120),
                      state: str = Form(max_length=2), csrf: str = Form(max_length=128),
                      migrate_legacy: bool = Form(False), latitude: str = Form(''), longitude: str = Form(''), db: AsyncSession = Depends(get_db)):
    require_enabled()
    if not await session_record(request, db):
        return redirect("/admin/login")
    check_csrf(request, csrf)
    official = await official_municipality(city, state)
    coords = None
    if latitude.strip() or longitude.strip():
        try:
            lat, lon = float(latitude.replace(",", ".")), float(longitude.replace(",", "."))
            if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                raise ValueError()
            coords = (lat, lon)
        except ValueError:
            raise HTTPException(422, "Informe latitude e longitude válidas.") from None
    market = await db.get(SupermarketModel, str(market_id), with_for_update=True)
    if not market:
        raise HTTPException(404, "Supermercado não encontrado")
    region = official['key']
    name = market.name.strip().lower()
    if migrate_legacy:
        count = await db.scalar(select(func.count()).select_from(SupermarketModel).where(
            func.lower(func.trim(SupermarketModel.name)) == name))
        if count != 1:
            raise HTTPException(409, "Nome duplicado: não é seguro vincular preços antigos automaticamente.")
        await db.execute(update(PriceModel).where(PriceModel.supermarket_id.is_(None),
            func.lower(func.trim(PriceModel.supermarket)) == name).values(supermarket_id=market.id))
    market.city_key = region
    market.city_name = official['name']
    market.state_code = official['uf']
    market.municipality_code = official['id']
    if coords:
        market.latitude, market.longitude = coords
    await db.commit()
    from app.core.presentation.routers.prices import _invalidate_stats
    _invalidate_stats()
    return redirect("/admin#supermercados")
