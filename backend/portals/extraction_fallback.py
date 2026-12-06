"""Fail-closed adapter boundary for optional structured document extraction.

No provider is configured or called by default. This module accepts only extracted field evidence, never PDF bytes.
Every accepted result remains unverified and requires the existing human approval flow.
"""
import json
import math
import re
from datetime import date, datetime

from django.conf import settings


class FallbackDisabled(Exception):
    pass


class ProviderUnavailable(Exception):
    pass


class InvalidFallbackResult(Exception):
    pass


class ExtractionProvider:
    """Provider adapter contract. Implementations must return a JSON string or JSON object."""
    provider_id = ''
    model_version = ''

    def extract(self, payload, schema):
        raise NotImplementedError


SCHEMAS = {
    'policy': {
        'fields': {'name', 'number', 'insurer', 'policy_type', 'cover', 'premium', 'frequency', 'start_date', 'maturity_date'},
        'numeric': {'cover', 'premium'}, 'dates': {'start_date', 'maturity_date'},
    },
    'investment': {
        'fields': {'name', 'reference', 'institution', 'invested', 'value', 'investment_date', 'maturity_date'},
        'numeric': {'invested', 'value'}, 'dates': {'investment_date', 'maturity_date'},
    },
}
PERSONAL_FIELDS = {'name', 'number', 'reference', 'folio', 'policyholder', 'insured members', 'nominee details'}
SENSITIVE_LINE = re.compile(
    r'\b(?:policyholder|insured|nominee|customer|client|investor|account holder|member name|email|e-mail|mobile|phone|address|'
    r'PAN|Aadhaar|UID|account number|policy number|certificate number|folio number|reference number)\b', re.I,
)
EMAIL = re.compile(r'\b[\w.+-]+@[\w.-]+\.[A-Z]{2,}\b', re.I)
PAN = re.compile(r'\b[A-Z]{5}\d{4}[A-Z]\b', re.I)
LONG_DIGITS = re.compile(r'(?<!\d)\d{8,}(?!\d)')
PHONE = re.compile(r'(?<!\d)(?:\+?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)')


def redact_evidence(text):
    """Return a safe evidence fragment or None when personal/identity content cannot be ruled out."""
    value = str(text or '').strip()
    if not value or '\t' in value or SENSITIVE_LINE.search(value):
        return None
    if EMAIL.search(value) or PAN.search(value) or PHONE.search(value) or LONG_DIGITS.search(value):
        return None
    # Reject free-form multiword proper-name-like lines; field labels and values should be explicit.
    words = re.findall(r'\b[A-Z][a-z]{2,}\b', value)
    if len(words) >= 3:
        return None
    return value


def _minimal_payload(kind, category, candidate):
    schema = SCHEMAS.get(kind)
    if schema is None:
        raise FallbackDisabled('This document kind is not supported by the fallback.')
    records = []
    for index, row in enumerate(candidate.get('normalized', [])):
        if not isinstance(row, dict):
            continue
        fields = {key: value for key, value in row.items() if key in schema['fields'] and key not in PERSONAL_FIELDS}
        evidence = {}
        for field, item in (row.get('evidence') or {}).items():
            if field in PERSONAL_FIELDS or field not in schema['fields'] or not isinstance(item, dict):
                continue
            safe_text = redact_evidence(item.get('text'))
            if safe_text:
                evidence[field] = {'page': item.get('page'), 'text': safe_text}
        if evidence:
            records.append({'candidate_index': row.get('candidate_index', index), 'fields': fields, 'evidence': evidence})
    if not records:
        raise FallbackDisabled('No evidence passed the privacy filter; use manual review.')
    return {'kind': kind, 'category': category, 'records': records}, schema


def _normal(value):
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return re.sub(r'[^a-z0-9]', '', str(value).casefold())


def _value_is_grounded(value, text, field):
    labels = {
        'cover': r'sum\s*(?:insured|assured)|cover|insured declared value|\bIDV\b',
        'premium': r'premium', 'invested': r'principal|deposit amount|purchase amount|investment amount',
        'value': r'closing balance|current value|statement balance|balance',
        'start_date': r'start date|commencement|inception|from', 'investment_date': r'deposit date|issue date|purchase date|start date',
        'maturity_date': r'maturity date|expiry date|redemption date|due date',
        'frequency': r'frequency|payment cycle|payment mode', 'policy_type': r'policy type|product type|plan type',
        'insurer': r'insurer|insurance company', 'institution': r'bank name|institution|post office',
        'name': r'plan name|scheme name|product name', 'number': r'policy number', 'reference': r'account number|certificate number|deposit ticket|fd number',
    }
    label = labels.get(field)
    if label and not re.search(label, text, re.I):
        return False
    if field in ('start_date', 'investment_date', 'maturity_date'):
        for token in re.findall(r'\b(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})\b', text):
            for pattern in ('%Y-%m-%d', '%d-%m-%Y', '%d/%m/%Y', '%d.%m.%Y', '%d-%m-%y', '%d/%m/%y'):
                try:
                    if datetime.strptime(token, pattern).date().isoformat() == str(value):
                        return True
                except ValueError:
                    pass
        return False
    if field in SCHEMAS['policy']['numeric'] | SCHEMAS['investment']['numeric']:
        try:
            expected = float(value)
            amounts = re.findall(r'(?<![\w/.-])(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?(?![\w/.-])', text)
            return math.isfinite(expected) and any(float(token.replace(',', '')) == expected for token in amounts)
        except (TypeError, ValueError):
            return False
    return _normal(value) in _normal(text)


def _validate_response(raw, payload, schema):
    try:
        data = json.loads(raw) if isinstance(raw, str) else raw
    except (TypeError, ValueError) as exc:
        raise InvalidFallbackResult('Provider returned invalid JSON.') from exc
    if not isinstance(data, dict) or set(data) != {'records'} or not isinstance(data['records'], list):
        raise InvalidFallbackResult('Provider JSON does not match the response schema.')
    source = {row['candidate_index']: row for row in payload['records']}
    accepted = []
    for row in data['records']:
        if not isinstance(row, dict) or set(row) != {'candidate_index', 'fields', 'evidence'}:
            raise InvalidFallbackResult('Provider record does not match the response schema.')
        candidate_index = row['candidate_index']
        if candidate_index not in source or not isinstance(row['fields'], dict) or not isinstance(row['evidence'], dict):
            raise InvalidFallbackResult('Provider returned an unknown candidate.')
        fields = {}
        evidence = {}
        for key, value in row['fields'].items():
            if key not in schema['fields'] or value is None or isinstance(value, (dict, list, bool)):
                raise InvalidFallbackResult('Provider returned a field outside the category schema.')
            proof = row['evidence'].get(key)
            safe_source = source[candidate_index]['evidence'].get(key)
            if not isinstance(proof, dict) or not isinstance(safe_source, dict) or proof.get('page') != safe_source.get('page'):
                raise InvalidFallbackResult('Provider evidence does not match the source page.')
            text = str(proof.get('text') or '')
            if text != safe_source['text'] or not _value_is_grounded(value, text, key):
                raise InvalidFallbackResult('Provider value is not present in its source evidence.')
            if key in schema['numeric']:
                try:
                    number = float(value)
                except (TypeError, ValueError) as exc:
                    raise InvalidFallbackResult('Provider returned an invalid financial amount.') from exc
                if not math.isfinite(number) or number < 0:
                    raise InvalidFallbackResult('Provider returned an invalid financial amount.')
                value = number
            if key in schema['dates']:
                try:
                    date.fromisoformat(str(value))
                except ValueError as exc:
                    raise InvalidFallbackResult('Provider returned an invalid date.') from exc
            fields[key] = value
            evidence[key] = {'page': safe_source['page'], 'text': text, 'source': 'ai_fallback_unverified'}
        if fields:
            accepted.append({'candidate_index': candidate_index, 'fields': fields, 'evidence': evidence, 'status': 'NEEDS_REVIEW'})
    return accepted


def run_fallback(*, provider, kind, category, candidate, deterministic_incomplete):
    """Call an injected approved adapter under explicit gates; never accepts model-only values."""
    if kind == 'holding' or not deterministic_incomplete:
        raise FallbackDisabled('Fallback is limited to incomplete non-CAS extractions.')
    if not getattr(settings, 'DOCUMENT_AI_FALLBACK_ENABLED', False):
        raise FallbackDisabled('AI extraction fallback is disabled.')
    if not getattr(settings, 'DOCUMENT_AI_PRIVACY_APPROVED', False):
        raise FallbackDisabled('Privacy approval is required before AI extraction.')
    approved = set(getattr(settings, 'DOCUMENT_AI_APPROVED_CATEGORIES', ()))
    if category not in approved:
        raise FallbackDisabled('This document category is not approved for AI extraction.')
    configured_provider = getattr(settings, 'DOCUMENT_AI_PROVIDER', '')
    if not configured_provider or not provider or provider.provider_id != configured_provider:
        raise ProviderUnavailable('The approved extraction provider is unavailable.')
    payload, schema = _minimal_payload(kind, category, candidate)
    try:
        raw = provider.extract(payload, schema=schema)
    except Exception as exc:
        raise ProviderUnavailable('The extraction provider could not process this request.') from exc
    records = _validate_response(raw, payload, schema)
    cost = getattr(provider, 'last_cost', None)
    if not isinstance(cost, (int, float)) or not math.isfinite(cost) or cost < 0:
        cost = None
    return {
        'records': records,
        'metadata': {
            'used': bool(records),
            'provider': provider.provider_id,
            'model_version': provider.model_version,
            'processing_cost': cost,
            'status': 'needs_review' if records else 'no_grounded_values',
        },
    }
