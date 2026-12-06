"""Phase 2: multi-record imports, per-record approval, statement updates with history, and retention settings."""
import hashlib

from cryptography.fernet import Fernet
from django.contrib.auth.hashers import make_password
from django.test import override_settings
from rest_framework.test import APITestCase

from .models import Category, Document, ExtractionAttempt, PortalAccount, Record
from .storage import retention_days, storage_available

ALL = ['dashboard', 'mutual', 'insurance', 'upload', 'reports', 'investment',
       'investment_dashboard', 'investment_management', 'investment_goals']


def policy(number, name, premium=12000, **extra):
    return {'name': name, 'number': number, 'insurer': 'Example Life Insurance Company Limited', 'policy_type': 'Life',
            'cover': 1000000, 'premium': premium, 'frequency': 'Yearly', **extra}


def candidate(values, status='OK'):
    return {'values': values, 'status': status, 'issues': [], 'evidence': {'premium': {'value': values.get('premium'), 'page': 2, 'text': 'Annual Premium: x', 'source': 'label'}}}


class RecordImportTests(APITestCase):
    password = 'Example-portal-pass-123'

    @classmethod
    def setUpTestData(cls):
        def account(role, email, username):
            return PortalAccount.objects.create(role=role, name=username, email=email, username=username,
                                                password=make_password(cls.password), permissions=ALL)
        cls.family = account('family', 'family@example.test', 'example-family')
        cls.first = cls.family.members.create(name='First Member', relationship='Head')
        cls.other = account('family', 'other@example.test', 'other-family')
        cls.other_member = cls.other.members.create(name='Other Member', relationship='Head')
        cls.individual = account('client', 'client@example.test', 'example-client')
        cls.fd = Category.objects.get(kind='investment', name='Fixed Deposit (FD)')
        cls.ppf = Category.objects.get(kind='investment', name='Public Provident Fund (PPF)')

    def sign_in(self, account):
        response = self.client.post('/api/portal/login/', {'role': account.role, 'identifier': account.email, 'password': self.password}, format='json')
        self.client.credentials(HTTP_AUTHORIZATION='Bearer ' + response.data['access'])

    def post(self, path, data):
        return self.client.post('/api/portal/' + path, data, format='json')

    def attempt(self, kind, candidates, member=None, category=None):
        response = self.post('extractions/', {
            'kind': kind, 'status': 'needs_review', 'member': member, 'category': category, 'file_name': 'pack.pdf',
            'fingerprint': hashlib.sha256(b'pack').hexdigest(), 'schema_version': 'records-v1', 'candidate': {'normalized': candidates},
        })
        self.assertEqual(response.status_code, 201, response.data)
        return response.data['id']

    def import_rows(self, kind, rows, attempt=None, member=None, category=None, label='pack'):
        return self.post(f'imports/{kind}/', {
            'member': member, 'category': category, 'name': f'{label}.pdf', 'fingerprint': hashlib.sha256(label.encode()).hexdigest(),
            'rows': rows, 'attempt': attempt,
        })

    def test_records_from_one_pdf_are_approved_separately(self):
        self.sign_in(self.family)
        first, second = policy('LP-1', 'Term Plan'), policy('LP-2', 'Endowment Plan', premium=48000)
        third = policy('LP-3', 'Whole Life Plan', premium=30000)
        attempt_id = self.attempt('policy', [candidate(first), candidate(second), candidate({**third, 'premium': 3000}, 'NEEDS_REVIEW')], member=self.first.id)

        # The two clean records go in first; the flagged one waits.
        batch = self.import_rows('policy', [{**first, 'candidate_index': 0}, {**second, 'candidate_index': 1}], attempt_id, self.first.id)
        self.assertEqual(batch.status_code, 201, batch.data)
        attempt = ExtractionAttempt.objects.get(pk=attempt_id)
        self.assertEqual(attempt.status, 'needs_review')
        self.assertEqual(Record.objects.filter(kind='policy').count(), 2)

        # The flagged record must be confirmed; its correction is recorded.
        unconfirmed = self.import_rows('policy', [{**third, 'candidate_index': 2}], attempt_id, self.first.id)
        self.assertEqual(unconfirmed.status_code, 400)
        confirmed = self.import_rows('policy', [{**third, 'candidate_index': 2, 'review_status': 'confirmed'}], attempt_id, self.first.id)
        self.assertEqual(confirmed.status_code, 201, confirmed.data)
        attempt.refresh_from_db()
        self.assertEqual(attempt.status, 'approved')
        self.assertEqual(attempt.candidate['review'], {'0': 'approved', '1': 'approved', '2': 'approved'})
        self.assertEqual(attempt.corrections, [{'row': 2, 'field': 'premium', 'extracted': 3000, 'approved': 30000}])
        document = Document.objects.get(pk=batch.data['id'])
        self.assertEqual((confirmed.data['id'], document.count), (document.id, 3))
        self.assertEqual(Record.objects.filter(document=document).count(), 3)

    def test_a_value_supplied_for_a_missing_field_is_recorded_as_a_correction(self):
        self.sign_in(self.family)
        missing = {key: value for key, value in policy('LP-7', 'Whole Life Plan').items() if key != 'premium'}
        attempt_id = self.attempt('policy', [candidate(missing, 'NEEDS_REVIEW')], member=self.first.id)
        response = self.import_rows('policy', [{**missing, 'premium': 30000, 'candidate_index': 0, 'review_status': 'confirmed'}], attempt_id, self.first.id)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(ExtractionAttempt.objects.get(pk=attempt_id).corrections, [{'row': 0, 'field': 'premium', 'extracted': None, 'approved': 30000}])

    def test_category_specific_detail_corrections_are_recorded(self):
        self.sign_in(self.family)
        extracted = policy('LP-8', 'Whole Life Plan', details={'Nominee details': 'Old Name'})
        attempt_id = self.attempt('policy', [candidate(extracted, 'NEEDS_REVIEW')], member=self.first.id)
        approved = {**extracted, 'details': {'Nominee details': 'Correct Name', 'Riders': 'Accidental death'},
                    'candidate_index': 0, 'review_status': 'confirmed'}
        response = self.import_rows('policy', [approved], attempt_id, self.first.id)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(ExtractionAttempt.objects.get(pk=attempt_id).corrections, [
            {'row': 0, 'field': 'details.Nominee details', 'extracted': 'Old Name', 'approved': 'Correct Name'},
            {'row': 0, 'field': 'details.Riders', 'extracted': None, 'approved': 'Accidental death'},
        ])

    def test_candidate_indexes_are_checked(self):
        self.sign_in(self.family)
        attempt_id = self.attempt('policy', [candidate(policy('LP-1', 'A')), candidate(policy('LP-2', 'B'))], member=self.first.id)
        cases = [
            [{**policy('LP-1', 'A'), 'candidate_index': 5}],
            [{**policy('LP-1', 'A'), 'candidate_index': 0}, {**policy('LP-2', 'B'), 'candidate_index': 0}],
            [{**policy('LP-1', 'A'), 'candidate_index': 'x'}],
        ]
        for rows in cases:
            with self.subTest(rows=rows):
                self.assertEqual(self.import_rows('policy', rows, attempt_id, self.first.id).status_code, 400)
        self.assertEqual(self.import_rows('policy', [{**policy('LP-1', 'A'), 'candidate_index': 0}], attempt_id, self.first.id).status_code, 201)
        self.assertEqual(self.import_rows('policy', [{**policy('LP-1', 'A'), 'candidate_index': 0}], attempt_id, self.first.id).status_code, 400)
        self.assertEqual(self.import_rows('policy', [{**policy('LP-1', 'A'), 'candidate_index': 0}], None, self.first.id).status_code, 400)

    def test_an_updated_statement_updates_the_policy_and_keeps_history(self):
        self.sign_in(self.family)
        self.assertEqual(self.import_rows('policy', [policy('LP-9', 'Term Plan', premium=12000)], member=self.first.id, label='2025').status_code, 201)
        newer = policy('lp 9', 'Term Plan', premium=12500, renewal='2027-06-15')
        refused = self.import_rows('policy', [newer], member=self.first.id, label='2026')
        self.assertEqual(refused.status_code, 400)
        self.assertIn('already in the portfolio', str(refused.data))
        updated = self.import_rows('policy', [{**newer, 'update_existing': True}], member=self.first.id, label='2026')
        self.assertEqual((updated.status_code, updated.data['created'], updated.data['updated']), (201, 0, 1))
        record = Record.objects.get(kind='policy')
        self.assertEqual((record.data['premium'], record.data['renewal']), (12500, '2027-06-15'))
        self.assertEqual(record.data['history'][0]['data']['premium'], 12000)
        self.assertEqual(record.document_id, updated.data['id'])
        # History survives a later manual edit.
        edit = self.post(f'records/policy/{record.id}/', {'member': self.first.id, 'data': {**newer, 'number': 'LP-9', 'premium': 13000}})
        self.assertEqual(edit.status_code, 200, edit.data)
        record.refresh_from_db()
        self.assertEqual((record.data['premium'], len(record.data['history'])), (13000, 1))

    def test_the_same_policy_pdf_again_updates_instead_of_duplicating(self):
        self.sign_in(self.family)
        first = self.import_rows('policy', [policy('LP-5', 'Health Plan')], member=self.first.id, label='same')
        self.assertEqual(first.status_code, 201, first.data)
        # Same PDF while the policy exists: refused unless the client chose to update it; never a duplicate.
        refused = self.import_rows('policy', [policy('LP-5', 'Health Plan')], member=self.first.id, label='same')
        self.assertEqual(refused.status_code, 400)
        self.assertIn('already in the portfolio', str(refused.data))
        same = self.import_rows('policy', [{**policy('LP-5', 'Health Plan'), 'update_existing': True}], member=self.first.id, label='same')
        self.assertEqual((same.status_code, same.data['created'], same.data['updated']), (201, 0, 1), same.data)
        record = Record.objects.get(kind='policy')
        self.assertNotIn('history', record.data)  # nothing changed, so no history entry
        # A policy that was not in the portfolio yet, from the same PDF, is added.
        other = self.import_rows('policy', [policy('LP-6', 'Other Plan')], member=self.first.id, label='same')
        self.assertEqual(other.status_code, 201, other.data)
        # After deleting, the same PDF imports again as new.
        for row in Record.objects.filter(kind='policy'):
            self.assertEqual(self.client.delete(f'/api/portal/records/policy/{row.id}/').status_code, 204)
        again = self.import_rows('policy', [policy('LP-5', 'Health Plan')], member=self.first.id, label='same')
        self.assertEqual((again.status_code, again.data['created']), (201, 1), again.data)
        self.assertEqual(Record.objects.filter(kind='policy').count(), 1)
        self.assertEqual(Document.objects.filter(kind='policy').count(), 1)

    def test_investment_identity_uses_category_and_account_number(self):
        self.sign_in(self.individual)
        deposit = lambda ref, amount: {'name': 'Fixed Deposit', 'reference': ref, 'invested': amount}  # noqa: E731
        both = self.import_rows('investment', [deposit('4001', 100000), deposit('4002', 50000)], category=self.fd.id, label='fds')
        self.assertEqual(both.status_code, 201, both.data)
        again = self.import_rows('investment', [deposit('40-01', 100000)], category=self.fd.id, label='fds-again')
        self.assertEqual(again.status_code, 400)
        other_category = self.import_rows('investment', [{'name': 'PPF', 'reference': '4001', 'value': 10}], category=self.ppf.id, label='ppf')
        self.assertEqual(other_category.status_code, 201, other_category.data)
        self.assertEqual(Record.objects.filter(kind='investment').count(), 3)

    def test_mutual_fund_investments_use_scheme_and_folio(self):
        self.sign_in(self.individual)
        category = Category.objects.get(kind='investment', name='Mutual Funds')
        first = {'name': 'Example Mid Cap Fund', 'reference': '123/01', 'details': {'ISIN': 'INF123456789'}, 'value': 1000}
        another_folio = {**first, 'reference': '123/02'}
        another_scheme = {**first, 'name': 'Example Flexi Cap Fund', 'details': {'ISIN': 'INF987654321'}}
        imported = self.import_rows('investment', [first, another_folio, another_scheme], category=category.pk)
        self.assertEqual((imported.status_code, imported.data.get('created')), (201, 3), imported.data)

        duplicate = self.import_rows('investment', [first, {**first, 'reference': '123 / 01'}], category=category.pk)
        self.assertEqual(duplicate.status_code, 400)
        self.assertIn('folio', str(duplicate.data))
        self.assertEqual(Record.objects.filter(category=category).count(), 3)

        updated = self.import_rows('investment', [{**first, 'name': 'Renamed Scheme', 'value': 1200, 'update_existing': True}],
                                   category=category.pk, label='new-statement')
        self.assertEqual((updated.status_code, updated.data.get('updated')), (201, 1), updated.data)
        records = {record.data['name']: record.data for record in Record.objects.filter(category=category)}
        self.assertEqual(records['Renamed Scheme']['value'], 1200)
        self.assertEqual(records['Example Mid Cap Fund']['value'], 1000)
        self.assertEqual(records['Example Flexi Cap Fund']['value'], 1000)

        missing_folio = {**first, 'reference': '', 'update_existing': True}
        refused = self.import_rows('investment', [missing_folio], category=category.pk, label='missing-folio')
        self.assertEqual(refused.status_code, 400)
        self.assertIn('could match an existing investment', str(refused.data))

    def test_mutual_fund_import_can_match_a_legacy_folio_detail(self):
        self.sign_in(self.individual)
        category = Category.objects.get(kind='investment', name='Mutual Funds')
        legacy = Record.objects.create(account=self.individual, kind='investment', category=category, data={
            'name': 'Example Fund', 'details': {'Folio': '456 / 01', 'ISIN': 'INF123456789'}, 'value': 1000,
        })
        updated = self.import_rows('investment', [{
            'name': 'Example Fund', 'reference': '456/01', 'details': {'ISIN': 'INF123456789'},
            'value': 1250, 'update_existing': True,
        }], category=category.pk)
        self.assertEqual((updated.status_code, updated.data.get('updated')), (201, 1), updated.data)
        legacy.refresh_from_db()
        self.assertEqual(legacy.data['value'], 1250)
        self.assertEqual(Record.objects.filter(category=category).count(), 1)

    def test_extraction_attempt_cannot_be_approved_under_another_category(self):
        self.sign_in(self.individual)
        deposit = {'name': 'Fixed Deposit 4001', 'reference': '4001', 'invested': 100000}
        attempt_id = self.attempt('investment', [candidate(deposit)], category=self.fd.id)
        response = self.import_rows('investment', [{**deposit, 'candidate_index': 0}], attempt_id,
                                    category=self.ppf.id)
        self.assertEqual(response.status_code, 400)
        self.assertIn('different category', str(response.data))
        self.assertFalse(Record.objects.exists())

    def test_imports_cannot_cross_accounts_or_families(self):
        self.sign_in(self.family)
        attempt_id = self.attempt('policy', [candidate(policy('LP-1', 'A'))], member=self.first.id)
        self.sign_in(self.other)
        stolen = self.import_rows('policy', [{**policy('LP-1', 'A'), 'candidate_index': 0}], attempt_id, self.other_member.id)
        self.assertEqual(stolen.status_code, 400)
        self.assertEqual(self.import_rows('policy', [policy('LP-1', 'A')], member=self.first.id).status_code, 404)
        self.assertEqual(self.post(f'accounts/{self.family.id}/imports/policy/', {'rows': []}).status_code, 403)
        self.sign_in(self.individual)
        self.assertEqual(self.import_rows('policy', [policy('LP-1', 'A')], member=self.first.id).status_code, 400)
        self.assertFalse(Record.objects.exists())

    def test_nsc_and_bond_categories_exist_as_system_categories(self):
        names = set(Category.objects.filter(kind='investment', system=True).values_list('name', flat=True))
        self.assertTrue({'National Savings Certificate (NSC)', 'Bonds'} <= names)

    def test_document_storage_needs_an_explicit_retention_period(self):
        base = {'DOCUMENT_STORAGE_BACKEND': 'local', 'DOCUMENT_STORAGE_DIR': 'unused', 'DOCUMENT_ENCRYPTION_KEY': Fernet.generate_key().decode()}
        for value, expected in (('', None), ('0', None), ('5000', None), ('forever', None), ('365', 365), ('3650', 3650)):
            with self.subTest(value=value), override_settings(**base, DOCUMENT_RETENTION_DAYS=value):
                self.assertEqual(retention_days(), expected)
                self.assertEqual(storage_available(), expected is not None)
        with override_settings(**base, DOCUMENT_RETENTION_DAYS='365'):
            self.sign_in(self.individual)
            self.assertEqual(self.client.get('/api/portal/session/').data['document_retention_days'], 365)
