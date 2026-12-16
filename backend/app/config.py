from pydantic_settings import BaseSettings
from pydantic import ConfigDict

class Settings(BaseSettings):
    model_config = ConfigDict(env_file=".env", extra="ignore")

    database_url: str
    jwt_secret_key: str
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 30
    refresh_token_expire_days: int = 30
    cosmos_api_token: str = ""
    go_upc_api_key: str = ""
    oscbr_username: str = ""
    oscbr_password: str = ""
    si5_api_token: str = ""
    product_catalog_sync_enabled: bool = True
    product_catalog_sync_interval_seconds: int = 86400
    product_catalog_sync_start_delay_seconds: int = 60
    product_catalog_sync_retry_seconds: int = 900
    cosmos_api_url: str = "https://api.cosmos.bluesoft.com.br/gtins"
    host: str = "0.0.0.0"
    port: int = 8000
    environment: str = "development"

settings = Settings()
