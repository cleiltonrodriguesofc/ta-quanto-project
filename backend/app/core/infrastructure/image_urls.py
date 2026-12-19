"""Only serve HTTPS images from approved providers or our public product bucket."""
from urllib.parse import urlsplit
from app.config import settings


def safe_image_url(value: str | None) -> str | None:
    if not value or len(value) > 2048 or any(char.isspace() for char in value):
        return None
    try:
        parsed = urlsplit(value)
        if parsed.scheme != "https" or parsed.username or parsed.password or parsed.port not in (None, 443):
            return None
        if not parsed.hostname or "\\" in value:
            return None
        hosts = {host.strip().lower() for host in settings.product_image_allowed_hosts.split(",") if host.strip()}
        if parsed.hostname in hosts:
            return value
        if settings.supabase_url:
            base = urlsplit(settings.supabase_url)
            prefix = "/storage/v1/object/public/" + settings.supabase_product_photo_bucket + "/"
            if parsed.hostname == base.hostname and parsed.path.startswith(prefix):
                return value
    except ValueError:
        pass
    return None
