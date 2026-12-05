import json
from django.test import SimpleTestCase, override_settings

from .extraction_fallback import (
    FallbackDisabled, InvalidFallbackResult, ProviderUnavailable, _minimal_payload, run_fallback,
)


class FakeProvider:
    provider_id = 'test-only'
    model_version = 'synthetic-v1'
    last_cost = 0.0

    def __init__(self, response=None, failure=None):
        self.response = response
        self.failure = failure
        self.payload = None

    def extract(self, payload, schema):
        self.payload = payload
        if self.failure:
            raise self.failure
        return self.response


def candidate(text='Sum Assured: Rs. 10,00,000'):
    return {'normalized': [{
        'candidate_index': 0, 'name': 'Example Plan', 'number': 'LP12345678', 'cover': 1000000,
        'evidence': {
            'cover': {'value': 1000000, 'page': 2, 'text': text, 'source': 'label'},
            'name': {'value': 'Example Plan', 'page': 2, 'text': 'Plan Name: Example Plan', 'source': 'label'},
            'policyholder': {'value': 'Sample Person', 'page': 1, 'text': 'Policyholder: Sample Person', 'source': 'label'},
        },
    }]}


def grounded_response(value=1000000):
    text = 'Sum Assured: Rs. 10,00,000'
    return json.dumps({'records': [{
        'candidate_index': 0, 'fields': {'cover': value},
        'evidence': {'cover': {'page': 2, 'text': text}},
    }]})


@override_settings(
    DOCUMENT_AI_FALLBACK_ENABLED=True,
    DOCUMENT_AI_PRIVACY_APPROVED=True,
    DOCUMENT_AI_APPROVED_CATEGORIES=('Life Insurance',),
    DOCUMENT_AI_PROVIDER='test-only',
)
class ExtractionFallbackTests(SimpleTestCase):
    def test_ai_fallback_is_disabled_by_default(self):
        provider = FakeProvider(grounded_response())
        with override_settings(DOCUMENT_AI_FALLBACK_ENABLED=False):
            with self.assertRaises(FallbackDisabled):
                run_fallback(provider=provider, kind='policy', category='Life Insurance',
                             candidate=candidate(), deterministic_incomplete=True)
        self.assertIsNone(provider.payload)

    def test_provider_unavailable_preserves_manual_review_path(self):
        with self.assertRaises(ProviderUnavailable):
            run_fallback(provider=None, kind='policy', category='Life Insurance',
                         candidate=candidate(), deterministic_incomplete=True)
        provider = FakeProvider(failure=TimeoutError())
        with self.assertRaises(ProviderUnavailable):
            run_fallback(provider=provider, kind='policy', category='Life Insurance',
                         candidate=candidate(), deterministic_incomplete=True)

    def test_invalid_provider_json_is_rejected(self):
        with self.assertRaises(InvalidFallbackResult):
            run_fallback(provider=FakeProvider('{not-json'), kind='policy', category='Life Insurance',
                         candidate=candidate(), deterministic_incomplete=True)

    def test_values_not_grounded_in_source_are_rejected(self):
        with self.assertRaises(InvalidFallbackResult):
            run_fallback(provider=FakeProvider(grounded_response(1200000)), kind='policy', category='Life Insurance',
                         candidate=candidate(), deterministic_incomplete=True)

    def test_payload_excludes_sensitive_identity_and_rejects_unsafe_evidence(self):
        safe, _ = _minimal_payload('policy', 'Life Insurance', candidate())
        serialized = json.dumps(safe)
        self.assertNotIn('Sample Person', serialized)
        self.assertNotIn('LP12345678', serialized)
        self.assertNotIn('Policyholder:', serialized)
        with self.assertRaises(FallbackDisabled):
            _minimal_payload('policy', 'Life Insurance', candidate('Sum Assured 1000000 Asha Example'))

    def test_cas_is_never_eligible_and_category_requires_explicit_approval(self):
        provider = FakeProvider(grounded_response())
        with self.assertRaises(FallbackDisabled):
            run_fallback(provider=provider, kind='holding', category='Mutual Funds',
                         candidate=candidate(), deterministic_incomplete=True)
        with self.assertRaises(FallbackDisabled):
            run_fallback(provider=provider, kind='policy', category='Motor Insurance',
                         candidate=candidate(), deterministic_incomplete=True)

    def test_accepted_values_remain_unverified_and_metadata_is_recorded(self):
        result = run_fallback(provider=FakeProvider(grounded_response()), kind='policy', category='Life Insurance',
                              candidate=candidate(), deterministic_incomplete=True)
        self.assertEqual(result['records'][0]['status'], 'NEEDS_REVIEW')
        self.assertEqual(result['records'][0]['fields']['cover'], 1000000.0)
        self.assertEqual(result['metadata']['provider'], 'test-only')
        self.assertEqual(result['metadata']['model_version'], 'synthetic-v1')
        self.assertEqual(result['metadata']['processing_cost'], 0.0)
