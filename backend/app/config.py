from pydantic_settings import BaseSettings
from pydantic import ConfigDict

class Settings(BaseSettings):
    model_config = ConfigDict(env_file=".env", extra="ignore")

    supabase_url: str = ""
    supabase_secret_key: str = ""
    supabase_service_role_key: str = ""
    supabase_product_photo_bucket: str = "product-photos"
    push_notifications_enabled: bool = False
    expo_push_access_token: str = ""
    push_poll_seconds: int = 300
    database_url: str
    jwt_secret_key: str
    auth_require_email_verification: bool = False
    auth_require_policy_acceptance: bool = False
    google_sign_in_enabled: bool = False
    google_oauth_client_id: str = ""
    google_oauth_client_secret: str = ""
    google_oauth_redirect_uri: str = ""
    gmail_sender: str = ""
    gmail_client_id: str = ""
    gmail_client_secret: str = ""
    gmail_refresh_token: str = ""
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 30
    refresh_token_expire_days: int = 30
    cosmos_api_token: str = ""
    go_upc_api_key: str = ""
    oscbr_username: str = ""
    oscbr_password: str = ""
    si5_api_token: str = ""
    product_catalog_sync_enabled: bool = True
    product_catalog_sync_interval_seconds: int = 21600
    product_catalog_sync_start_delay_seconds: int = 60
    product_catalog_sync_retry_seconds: int = 900
    product_catalog_page_size: int = 25
    product_catalog_monthly_row_limit: int = 3000
    product_catalog_db_size_limit_mb: int = 300
    product_catalog_country: str = "en:brazil"
    product_catalog_categories: str = "en:rice,en:beans,en:sugars,en:coffee,en:soybean-oils,en:salts,en:pasta,en:cassava-flours,en:milks,en:wheat-flours,en:margarines,en:tomato-pastes,en:corn-flours,en:powdered-milks"
    product_catalog_prodbr_enabled: bool = True
    taquanto_support_email: str = ""
    taquanto_contact_url: str = "https://github.com/cleiltonrodriguesofc/ta-quanto-project"
    cosmos_api_url: str = "https://api.cosmos.bluesoft.com.br/gtins"
    host: str = "0.0.0.0"
    port: int = 8000
    environment: str = "development"
    api_docs_enabled: bool = False
    admin_web_username: str = ""
    admin_web_password_hash: str = ""
    admin_web_origin: str = "https://taquanto-jv0e.onrender.com"
    cors_allowed_origins: str = ""
    product_image_allowed_hosts: str = "images.openfoodfacts.org,cdn-cosmos.bluesoft.com.br"

settings = Settings()
