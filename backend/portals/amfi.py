from __future__ import annotations

import logging
import re
from datetime import datetime
from functools import lru_cache
from math import isfinite
from threading import BoundedSemaphore
from time import perf_counter
from typing import Any
from urllib.parse import urlsplit

import requests
from django.core.cache import cache

logger = logging.getLogger(__name__)

AMFI_NAV_URL = 'https://portal.amfiindia.com/spages/NAVAll.txt'
HEADERS = {'User-Agent': 'MNS-Portal/1.0', 'Accept': '*/*'}
CONNECT_TIMEOUT_SECONDS = 2
READ_TIMEOUT_SECONDS = 8
MAX_PROVIDER_ATTEMPTS = 2
MAX_CONCURRENT_PROVIDER_REQUESTS = 4
_provider_request_slots = BoundedSemaphore(MAX_CONCURRENT_PROVIDER_REQUESTS)

class ProviderError(RuntimeError):
    pass


def fetch_url(url: str, *, params: dict[str, Any] | None = None, timeout: tuple[int, int] = (CONNECT_TIMEOUT_SECONDS, READ_TIMEOUT_SECONDS), attempts: int = MAX_PROVIDER_ATTEMPTS) -> requests.Response:
    last_error: Exception | None = None
    for attempt in range(attempts):
        started = perf_counter()
        try:
            with _provider_request_slots:
                response = requests.get(url, params=params, headers=HEADERS, timeout=timeout)
            response.raise_for_status()
            logger.info('AMFI NAV provider %s succeeded in %.2fs (attempt %d)', urlsplit(url).netloc, perf_counter() - started, attempt + 1)
            return response
        except (requests.RequestException, ValueError) as exc:
            last_error = exc
            logger.warning('AMFI NAV provider %s failed in %.2fs (attempt %d/%d): %s', urlsplit(url).netloc, perf_counter() - started, attempt + 1, attempts, exc)
            if attempt + 1 < attempts:
                continue
    raise ProviderError(str(last_error) if last_error else 'Provider request failed')


def _cached_provider_value(key: str, loader, *, ttl: int, stale_ttl: int, refresh=False) -> Any:
    """Use shared cached provider data and fall back to stale data on outages."""
    stale_key = f'{key}:stale'
    lock_key = f'{key}:refresh-lock'
    try:
        value = None if refresh else cache.get(key)
        if value is not None:
            return value
    except Exception:
        logger.exception('AMFI NAV cache read failed for %s', key)

    owns_refresh = False
    try:
        owns_refresh = cache.add(lock_key, True, timeout=30)
        if not owns_refresh:
            stale_value = cache.get(stale_key)
            if stale_value is not None:
                logger.info('Serving cached AMFI NAV data during refresh for %s', key)
                return stale_value
    except Exception:
        logger.exception('AMFI NAV cache refresh lock failed for %s', key)

    try:
        value = loader()
    except ProviderError:
        try:
            stale_value = cache.get(stale_key)
            if stale_value is not None:
                logger.warning('Serving stale AMFI NAV provider data for %s', key)
                return stale_value
        except Exception:
            logger.exception('AMFI NAV stale cache read failed for %s', key)
        raise
    finally:
        if owns_refresh:
            try:
                cache.delete(lock_key)
            except Exception:
                logger.exception('AMFI NAV cache refresh lock cleanup failed for %s', key)

    try:
        cache.set(key, value, timeout=ttl)
        cache.set(stale_key, value, timeout=stale_ttl)
    except Exception:
        logger.exception('AMFI NAV cache write failed for %s', key)
    return value


def _clean(value: Any) -> str | None:
    value = str(value or '').strip()
    return value if value and value != '-' else None


def _category_from_header(value: str) -> tuple[str | None, str | None]:
    match = re.match(r'(?P<type>Open|Close|Interval)\s+Ended\s+Schemes?\s*\(\s*(?P<category>.*?)\s*\)', value, re.I)
    if not match:
        return None, None
    return match.group('type').title(), match.group('category') or None


def parse_amfi_text_data(text: str) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    amc: str | None = None
    scheme_type: str | None = None
    category: str | None = None
    for raw in text.splitlines():
        line = raw.strip().lstrip('\ufeff')
        if not line:
            continue
        fields = [field.strip() for field in line.split(';')]
        if len(fields) == 1:
            next_type, next_category = _category_from_header(line)
            if next_type:
                scheme_type, category = next_type, next_category
            elif not line.lower().startswith(('scheme code', 'net asset value')):
                amc = line
            continue
        if not fields[0].isdigit():
            continue
        try:
            if len(fields) >= 8:
                code, isin_growth, isin_reinvest, name, plan, option, nav, nav_date = fields[:8]
            elif len(fields) == 6:
                code, isin_growth, isin_reinvest, name, nav, nav_date = fields
                plan = option = ''
            else:
                continue
            value = float(nav.replace(',', ''))
            if value <= 0:
                continue
            records.append({
                'scheme_code': code, 'isin': _clean(isin_growth) or _clean(isin_reinvest), 'isin_reinvest': _clean(isin_reinvest),
                'scheme_name': name, 'plan': _clean(plan), 'option': _clean(option), 'nav': value,
                'date': nav_date, 'amc': amc, 'scheme_type': scheme_type, 'category': category,
            })
        except (TypeError, ValueError):
            continue
    if not records:
        raise ProviderError('AMFI NAV data was empty or invalid')
    return records


@lru_cache(maxsize=4096)  # The AMFI file has 14,000+ rows but only a few different dates.
def nav_date(value):
    for pattern in ('%Y-%m-%d', '%d-%b-%Y', '%d-%m-%Y'):
        try:
            return datetime.strptime(str(value).strip(), pattern).date()
        except ValueError:
            continue
    return None


def matched_schemes(records):
    codes_by_isin = {}
    latest_by_code = {}
    for row in records:
        code = str(row['scheme_code'])
        for isin in (row.get('isin'), row.get('isin_reinvest')):
            if isin:
                codes_by_isin.setdefault(isin.strip().upper(), set()).add(code)
        reported = nav_date(row.get('date'))
        value = row.get('nav')
        if reported and isinstance(value, (int, float)) and isfinite(value) and value > 0:
            if code not in latest_by_code or reported > latest_by_code[code][0]:
                latest_by_code[code] = (reported, row)
    return {
        isin: latest_by_code[code]
        for isin, codes in codes_by_isin.items() if len(codes) == 1
        for code in codes if code in latest_by_code
    }


def fetch_amfi_latest(*, refresh=False) -> list[dict[str, Any]]:
    def load() -> list[dict[str, Any]]:
        response = fetch_url(AMFI_NAV_URL)
        return parse_amfi_text_data(response.text)

    return _cached_provider_value('portal:amfi:latest', load, ttl=1800, stale_ttl=86400, refresh=refresh)
