"""Delete account-owned data atomically; never accept a target supplied by another user."""
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.infrastructure.database import models as m


async def delete_account(db: AsyncSession, user: m.UserModel) -> None:
    owner = user.id
    # Serialize against login and contribution writes.
    locked = await db.scalar(select(m.UserModel).where(m.UserModel.id == owner).with_for_update())
    if locked is None:
        return
    session_ids = select(m.AuthSessionModel.id).where(m.AuthSessionModel.user_id == owner)
    tokens = select(m.PushSubscription.token).where(m.PushSubscription.user_id == owner)
    baskets = select(m.SavedBasketModel.id).where(m.SavedBasketModel.user_id == owner)
    identities = select(m.GoogleIdentity.subject).where(m.GoogleIdentity.user_id == owner)
    # Explicit dependent deletes also work in SQLite tests, where FK cascades may be disabled.
    await db.execute(delete(m.PushTicket).where(
        (m.PushTicket.token.in_(tokens)) | (m.PushTicket.session_id.in_(session_ids))))
    await db.execute(delete(m.PushWatchState).where(m.PushWatchState.token.in_(tokens)))
    await db.execute(delete(m.SavedBasketItemModel).where(m.SavedBasketItemModel.basket_id.in_(baskets)))
    await db.execute(delete(m.GoogleAuthFlow).where(
        (m.GoogleAuthFlow.email == user.email) | (m.GoogleAuthFlow.subject.in_(identities))))
    await db.execute(delete(m.GameView).where(
        (m.GameView.viewer_id == owner) | (m.GameView.author_id == owner)))
    await db.execute(update(m.GameEvent).where(m.GameEvent.helped_user_id == owner).values(helped_user_id=None))
    # Product catalog facts are shared independently; remove the entire account's price history.
    for model in (m.FeedbackModel, m.ShoppingPurchaseModel, m.ShoppingQuoteModel, m.PushSubscription, m.AuthEmailChallenge, m.AuthAccountState,
                  m.RefreshTokenModel, m.GoogleIdentity, m.GameEvent, m.GamePreferences,
                  m.GameWatch, m.UserPresenceModel, m.SavedBasketModel, m.PriceContributionModel, m.PriceModel, m.AuthSessionModel):
        await db.execute(delete(model).where(model.user_id == owner))
    await db.execute(delete(m.UserModel).where(m.UserModel.id == owner))
    await db.commit()
    # Import locally to avoid coupling the application module to router initialization.
    from app.core.presentation.routers.prices import _invalidate_stats
    _invalidate_stats()
