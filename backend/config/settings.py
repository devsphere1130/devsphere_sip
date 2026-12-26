import os
import sys
from datetime import timedelta
from pathlib import Path

import dj_database_url
from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / '.env')

SECRET_KEY = os.getenv('DJANGO_SECRET_KEY', 'dev-insecure-key')
DEBUG = os.getenv('DJANGO_DEBUG', 'False') == 'True'
ALLOWED_HOSTS = [h.strip() for h in os.getenv('DJANGO_ALLOWED_HOSTS', 'localhost,127.0.0.1').split(',') if h.strip()]
TESTING = 'test' in sys.argv

# Refuse to start with unsafe settings instead of running a live site on development defaults.
if DEBUG and os.getenv('VERCEL'):
    raise ImproperlyConfigured('DJANGO_DEBUG must be False on Vercel.')
if not DEBUG and not TESTING:
    if SECRET_KEY in ('', 'dev-insecure-key', 'change-me-to-a-long-random-string'):
        raise ImproperlyConfigured('Set DJANGO_SECRET_KEY to a long random string.')
    if not os.getenv('DATABASE_URL'):
        raise ImproperlyConfigured('Set DATABASE_URL.')

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'corsheaders',
    'rest_framework',
    'accounts',
    'api',
    'portals',
]

MIDDLEWARE = [
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'whitenoise.middleware.WhiteNoiseMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'config.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'config.wsgi.application'

DATABASES = {
    'default': dj_database_url.config(
        default=os.getenv('DATABASE_URL', 'postgres://postgres:root@localhost:5432/mns_db'),
        conn_max_age=60,
        conn_health_checks=True,
    )
}
# A development machine must not change live data by accident, e.g. by running migrate with a copied address.
if DEBUG and not TESTING and os.getenv('ALLOW_REMOTE_DATABASE') != 'True':
    if (DATABASES['default'].get('HOST') or 'localhost') not in ('localhost', '127.0.0.1', '::1'):
        raise ImproperlyConfigured('DATABASE_URL is not a local database. Set ALLOW_REMOTE_DATABASE=True if you mean it.')
# Neon's pooled endpoint (PgBouncer, transaction mode) cannot keep a server-side cursor open between queries.
if '-pooler.' in (DATABASES['default'].get('HOST') or ''):
    DATABASES['default']['DISABLE_SERVER_SIDE_CURSORS'] = True

AUTH_USER_MODEL = 'accounts.User'

AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator'},
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator'},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]

LANGUAGE_CODE = 'en-us'
TIME_ZONE = 'Asia/Kolkata'
USE_I18N = True
USE_TZ = True

STATIC_URL = 'static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'
# Serve the admin's CSS and JS straight from the installed packages, so no collectstatic step is needed.
WHITENOISE_USE_FINDERS = True
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

CORS_ALLOWED_ORIGINS = [o.strip() for o in os.getenv('CORS_ALLOWED_ORIGINS', 'http://localhost:5173').split(',') if o.strip()]

REDIS_URL = os.getenv('REDIS_URL')
if REDIS_URL:
    CACHES = {
        'default': {
            'BACKEND': 'django_redis.cache.RedisCache',
            'LOCATION': REDIS_URL,
            'OPTIONS': {
                'CLIENT_CLASS': 'django_redis.client.DefaultClient',
                'CONNECTION_POOL_KWARGS': {'socket_connect_timeout': 1, 'socket_timeout': 1},
            },
            'KEY_PREFIX': 'mns',
            'TIMEOUT': 300,
        }
    }
else:
    CACHES = {
        'default': {
            'BACKEND': 'django.core.cache.backends.locmem.LocMemCache',
            'LOCATION': 'mns',
            'TIMEOUT': 300,
        }
    }

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': ('rest_framework_simplejwt.authentication.JWTAuthentication',),
    'DEFAULT_PERMISSION_CLASSES': ('rest_framework.permissions.IsAuthenticated',),
    'EXCEPTION_HANDLER': 'portals.errors.portal_exception_handler',
    'DEFAULT_THROTTLE_RATES': {
        'fund_read': '120/min',
        'fund_analysis': '30/min',
        'fund_import': '30/hour',
        'password_reset': '10/hour',
    },
}

# Security settings with DEBUG off. Vercel terminates HTTPS and forwards the scheme.
if not DEBUG and not TESTING:
    SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
    # Django's built-in development server speaks HTTP only.
    default_ssl_redirect = 'False' if sys.argv[1:2] == ['runserver'] else 'True'
    SECURE_SSL_REDIRECT = os.getenv('DJANGO_SECURE_SSL_REDIRECT', default_ssl_redirect) == 'True'
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = int(os.getenv('DJANGO_HSTS_SECONDS', '86400'))  # raise once HTTPS is confirmed everywhere
    SECURE_CONTENT_TYPE_NOSNIFF = True

# Django's default only prints errors when DEBUG is on. Always print them, so the host's logs show tracebacks.
LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'formatters': {'plain': {'format': '{asctime} {levelname} {name} {message}', 'style': '{'}},
    'handlers': {'console': {'class': 'logging.StreamHandler', 'formatter': 'plain'}},
    'root': {'handlers': ['console'], 'level': 'WARNING'},
    'loggers': {'django': {'handlers': ['console'], 'level': 'INFO', 'propagate': False}},
}

# Sign-in lock: this many wrong passwords from one IP for one email, then locked for LOGIN_LOCK_SECONDS.
LOGIN_MAX_ATTEMPTS = int(os.getenv('LOGIN_MAX_ATTEMPTS', '3'))
LOGIN_LOCK_SECONDS = int(os.getenv('LOGIN_LOCK_SECONDS', '300'))

# Secret typed in the login page's "Forgot password?" pop-up. Empty switches the feature off.
PASSWORD_RESET_KEY = os.getenv('PASSWORD_RESET_KEY', '')

SIMPLE_JWT = {
    'ACCESS_TOKEN_LIFETIME': timedelta(minutes=30),
    'REFRESH_TOKEN_LIFETIME': timedelta(days=7),
}

# Original-document storage (Phase 1b). Off unless configured. 'local' writes encrypted files to a persistent
# disk and is refused on Vercel; a cloud backend must be added before production can keep originals.
DOCUMENT_STORAGE_BACKEND = os.getenv('DOCUMENT_STORAGE_BACKEND', '').strip().lower()
DOCUMENT_STORAGE_DIR = os.getenv('DOCUMENT_STORAGE_DIR', '')
DOCUMENT_ENCRYPTION_KEY = os.getenv('DOCUMENT_ENCRYPTION_KEY', '')
DOCUMENT_MAX_BYTES = int(os.getenv('DOCUMENT_MAX_BYTES', str(50 * 1024 * 1024)))
DOCUMENT_MAX_PAGES = int(os.getenv('DOCUMENT_MAX_PAGES', '500'))
# Must be set explicitly (1-3650 days) to the client's approved period; there is no default and no 'keep forever'.
DOCUMENT_RETENTION_DAYS = os.getenv('DOCUMENT_RETENTION_DAYS', '').strip()
# Optional extraction fallback is fail-closed. Enabling it requires explicit privacy approval, an approved
# category allowlist and a configured adapter identifier. No adapter is supplied or configured by this project.
DOCUMENT_AI_FALLBACK_ENABLED = os.getenv('DOCUMENT_AI_FALLBACK_ENABLED', 'false').strip().lower() in ('1', 'true', 'yes', 'on')
DOCUMENT_AI_PRIVACY_APPROVED = os.getenv('DOCUMENT_AI_PRIVACY_APPROVED', 'false').strip().lower() in ('1', 'true', 'yes', 'on')
DOCUMENT_AI_APPROVED_CATEGORIES = tuple(value.strip() for value in os.getenv('DOCUMENT_AI_APPROVED_CATEGORIES', '').split(',') if value.strip())
DOCUMENT_AI_PROVIDER = os.getenv('DOCUMENT_AI_PROVIDER', '').strip()
# Optional operator-curated JSON snapshots. The valuation service makes no external quote requests.
PORTAL_VALUATION_QUOTES = os.getenv('PORTAL_VALUATION_QUOTES', '')
# Uploads are read in memory up to this size so the PDF checks can run; larger requests are refused.
DATA_UPLOAD_MAX_MEMORY_SIZE = max(DOCUMENT_MAX_BYTES + 1024 * 1024, 2_621_440)
FILE_UPLOAD_MAX_MEMORY_SIZE = DATA_UPLOAD_MAX_MEMORY_SIZE
