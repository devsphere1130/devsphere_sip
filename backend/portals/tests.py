import hashlib
from datetime import date
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import check_password, make_password
from django.core.cache import cache
from django.test import override_settings
from rest_framework.test import APITestCase

from .models import Category, Document, PortalAccount, Record


@override_settings(SECRET_KEY='portal-test-signing-key-long-enough-for-hs256')
class PortalTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.password = 'Portal!Pass-456789'
        cls.admin = get_user_model().objects.create_superuser('administrator@example.test', cls.password)
        cls.family = PortalAccount.objects.create(
            role='family', name='Example Family', email='family@example.test', username='example-family',
            password=make_password(cls.password), permissions=['dashboard', 'mutual', 'insurance', 'upload', 'reports', 'investment',
                         'investment_dashboard', 'investment_management', 'investment_goals'],
        )
        cls.first = cls.family.members.create(name='First Member', relationship='Head')
        cls.second = cls.family.members.create(name='Second Member', relationship='Spouse')
        cls.individual = PortalAccount.objects.create(
            role='client', name='Example Client', email='client@example.test', username='example-client',
            password=make_password(cls.password), permissions=['dashboard', 'investment', 'investment_dashboard', 'investment_management', 'investment_goals'],
        )
        cls.investment_category = Category.objects.get(kind='investment', name='Fixed Deposit (FD)')
        cls.goal_category = Category.objects.get(kind='goal', name='Retirement')

    def request_as(self, tokens):
        self.client.credentials(HTTP_AUTHORIZATION='Bearer ' + tokens['access'])

    def login(self, role, identifier):
        response = self.client.post('/api/portal/login/', {
            'role': role, 'identifier': identifier, 'password': self.password,
        }, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def test_sign_in_lock_is_per_visitor_behind_the_proxy(self):
        cache.clear()
        self.addCleanup(cache.clear)

        def attempt(visitor, password):
            return self.client.post('/api/portal/login/', {
                'role': 'client', 'identifier': self.individual.username, 'password': password,
            }, format='json', HTTP_X_FORWARDED_FOR=visitor).status_code

        for _ in range(3):
            attempt('203.0.113.1', 'wrong')
        self.assertEqual(attempt('203.0.113.1', self.password), 429)
        self.assertEqual(attempt('203.0.113.2', self.password), 200)

    def post(self, path, data):
        return self.client.post('/api/portal/' + path, data, format='json')

    def get(self, path):
        return self.client.get('/api/portal/' + path)

    def patch_account(self, account, changes):
        return self.client.patch(f'/api/portal/accounts/{account.id}/', changes, format='json')

    def test_deleting_an_account_is_soft_and_blocks_sign_in(self):
        client_token = self.login('client', self.individual.username)
        self.request_as(self.login('admin', self.admin.email))
        self.assertEqual(self.client.delete(f'/api/portal/accounts/{self.individual.id}/').status_code, 204)
        # Hidden from the admin list, but the row and its history remain.
        self.assertNotIn(self.individual.id, [row['id'] for row in self.get('accounts/').data])
        self.assertEqual(self.get(f'accounts/{self.individual.id}/workspace/').status_code, 404)
        stored = PortalAccount.objects.get(pk=self.individual.pk)
        self.assertIsNotNone(stored.deleted_at)
        self.assertFalse(stored.active)
        # The deleted client can no longer sign in, and an earlier session stops working.
        self.client.credentials()
        self.assertEqual(self.client.post('/api/portal/login/', {
            'role': 'client', 'identifier': self.individual.username, 'password': self.password,
        }, format='json').status_code, 401)
        self.request_as(client_token)
        self.assertEqual(self.get('session/').status_code, 401)
        # Its email and username can be used again for a new account.
        self.request_as(self.login('admin', self.admin.email))
        again = self.post('accounts/', {
            'name': 'Example Client Again', 'email': self.individual.email, 'username': self.individual.username,
            'password': 'Another!Pass-123', 'role': 'client', 'permissions': ['dashboard'],
        })
        self.assertEqual(again.status_code, 201, again.data)

    def test_a_database_behind_the_code_returns_json_not_a_crash_page(self):
        from django.db.utils import ProgrammingError
        self.request_as(self.login('admin', self.admin.email))
        with patch('portals.views.AccountList.get', side_effect=ProgrammingError('column deleted_at does not exist')):
            response = self.get('accounts/')
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response['Content-Type'], 'application/json')
        self.assertIn('migrations', response.data['detail'])
        self.assertNotIn('deleted_at', response.data['detail'])

    def test_sessions_and_portal_permissions_are_isolated(self):
        family_token = self.login('family', self.family.username)
        self.request_as(family_token)
        self.assertEqual(self.get('session/').data['role'], 'family')
        self.assertEqual(self.get('accounts/').status_code, 403)
        self.assertEqual(self.get(f'accounts/{self.individual.id}/workspace/').status_code, 403)
        self.assertEqual(self.post('refresh/', {'refresh': family_token['refresh']}).status_code, 200)

        self.request_as(self.login('admin', self.admin.email))
        self.assertEqual(self.patch_account(self.family, {'permissions': ['dashboard']}).status_code, 200)
        self.request_as(family_token)
        self.assertEqual(self.get('workspace/?module=mutual').status_code, 403)
        self.assertEqual(self.get('workspace/?module=dashboard').data['records'], [])

        self.request_as(self.login('admin', self.admin.email))
        self.assertEqual(self.patch_account(self.family, {'active': False}).status_code, 200)
        self.assertEqual(self.patch_account(self.family, {'active': True}).status_code, 200)
        self.request_as(family_token)
        self.assertEqual(self.get('session/').status_code, 401)
        self.assertEqual(self.post('refresh/', {'refresh': family_token['refresh']}).status_code, 401)

    def test_extraction_quality_is_admin_only_and_returns_aggregate_counts(self):
        self.request_as(self.login('family', self.family.email))
        response = self.post('extractions/', {
            'kind': 'policy', 'status': 'needs_review', 'member': self.first.id, 'file_name': 'private-statement.pdf',
            'extraction': {'suggested_type': 'UNKNOWN', 'method': 'ocr', 'pages_total': 2, 'pages_read': 2, 'pages_ocr': 1,
                           'source_evidence': 'page-level'},
            'candidate': {'normalized': [{'issues': [
                {'code': 'MISSING_FIELD', 'review': True}, {'code': 'DUPLICATE_RECORD', 'review': False},
            ]}]},
        })
        self.assertEqual(response.status_code, 201, response.data)
        failed = self.post('extractions/', {
            'kind': 'policy', 'status': 'failed', 'member': self.first.id, 'file_name': 'other-private.pdf',
        })
        self.assertEqual(failed.status_code, 201, failed.data)
        self.assertEqual(self.get('extraction-quality/').status_code, 403)

        self.request_as(self.login('admin', self.admin.email))
        report = self.get('extraction-quality/')
        self.assertEqual(report.status_code, 200, report.data)
        self.assertEqual(report.data['total_pdf_imports'], 2)
        self.assertEqual(report.data['successfully_extracted'], 0)
        self.assertEqual(report.data['requiring_review'], 1)
        self.assertEqual(report.data['failed_extractions'], 1)
        self.assertEqual(report.data['ocr_documents'], 1)
        self.assertEqual(report.data['ocr_pages'], 1)
        self.assertEqual(report.data['unknown_formats'], 1)
        self.assertEqual(report.data['validation_failures'], 1)
        self.assertEqual(report.data['duplicate_detections'], 1)
        self.assertEqual(report.data['ai_fallback_usage'], 0)
        self.assertEqual(report.data['category_processing'], [{
            'category': 'Policy', 'total': 2, 'successful': 0, 'needs_review': 1, 'failed': 1,
        }])
        self.assertNotIn('private-statement.pdf', str(report.data))
        self.assertNotIn('First Member', str(report.data))

    def test_admin_creates_family_and_preview_follows_permissions(self):
        tokens = self.login('admin', self.admin.email)
        self.request_as(tokens)
        self.assertEqual(self.post('refresh/', {'refresh': tokens['refresh']}).status_code, 200)
        response = self.post('accounts/', {
            'name': 'New Household', 'role': 'family', 'username': ' NEW-household ',
            'email': 'new@example.test', 'password': self.password, 'permissions': ['dashboard'],
            'members': [{'name': 'Household Head', 'relationship': 'Head'}],
        })
        self.assertEqual(response.status_code, 201, response.data)
        self.assertNotIn('password', response.data)
        row = PortalAccount.objects.get(pk=response.data['id'])
        self.assertTrue(check_password(self.password, row.password))
        self.assertEqual(row.username, 'new-household')
        self.assertEqual(len(response.data['members']), 1)
        self.assertEqual(self.get(f'accounts/{row.id}/workspace/?preview=1&module=mutual').status_code, 403)
        self.assertEqual(self.get(f'accounts/{row.id}/workspace/?preview=1&module=dashboard').status_code, 200)

    def test_existing_superuser_session_can_open_administration(self):
        user_model = get_user_model()
        advisor = user_model.objects.create_user('advisor@example.test', self.password)
        for user, expected in ((self.admin, 200), (advisor, 403)):
            response = self.client.post('/api/auth/login/', {
                'email': user.email, 'password': self.password,
            }, format='json')
            self.assertEqual(response.status_code, 200)
            self.request_as(response.data)
            self.assertEqual(self.get('session/').status_code, expected)
            self.assertEqual(self.get('accounts/').status_code, expected)

    def test_admin_can_add_an_investment_for_an_individual_client(self):
        path = f'accounts/{self.individual.id}/records/investment/'
        payload = {'category': self.investment_category.id, 'data': {'name': 'Manual deposit', 'invested': 50000}}
        self.request_as(self.login('admin', self.admin.email))
        self.assertEqual(self.patch_account(self.individual, {'permissions': ['dashboard']}).status_code, 200)

        created = self.post(path, payload)
        self.assertEqual(created.status_code, 201, created.data)
        self.assertEqual(created.data['account'], self.individual.id)
        self.assertIsNone(created.data['member'])
        self.assertEqual(created.data['data']['invested'], 50000)

        self.request_as(self.login('client', self.individual.email))
        self.assertEqual(self.post(path, payload).status_code, 403)
        self.assertEqual(self.post('records/investment/', payload).status_code, 403)
        self.assertEqual(self.get('workspace/?module=investment').status_code, 403)

    def test_admin_can_import_an_investment_statement_for_a_family_member(self):
        path = f'accounts/{self.family.id}/imports/investment/'
        payload = {
            'category': self.investment_category.id, 'name': 'Deposit statement.pdf',
            'fingerprint': hashlib.sha256(b'deposit statement').hexdigest(),
            'rows': [{'name': 'Imported deposit', 'value': 12000}],
        }
        self.request_as(self.login('admin', self.admin.email))
        self.assertEqual(self.patch_account(self.family, {'permissions': ['investment']}).status_code, 200)
        self.assertEqual(self.post(path, payload).status_code, 400)

        owned_payload = {**payload, 'member': self.first.id}
        imported = self.post(path, owned_payload)
        self.assertEqual(imported.status_code, 201, imported.data)
        self.assertEqual(self.post(path, owned_payload).status_code, 400)

        self.request_as(self.login('family', self.family.email))
        self.assertEqual(self.post(path, owned_payload).status_code, 403)
        self.assertEqual(self.post('imports/investment/', owned_payload).status_code, 403)
        workspace = self.get(f'workspace/?module=investment&member={self.first.id}').data
        self.assertEqual([row['document'] for row in workspace['records']], [imported.data['id']])
        self.assertEqual([row['member_id'] for row in workspace['documents']], [self.first.id])
        other_scope = self.get(f'workspace/?module=investment&member={self.second.id}').data
        self.assertEqual(other_scope['records'], [])
        self.assertEqual(other_scope['documents'], [])

    def test_cas_requires_member_scopes_rows_and_rejects_duplicates(self):
        self.request_as(self.login('family', self.family.email))
        payload = {
            'name': 'Statement.pdf', 'fingerprint': hashlib.sha256(b'statement').hexdigest(),
            'rows': [{'name': 'Example Fund', 'isin': 'INF000000001', 'units': 12.5, 'statement_nav': '15.50'}],
        }
        self.assertEqual(self.post('imports/holding/', payload).status_code, 400)
        for member in (self.first, self.second):
            response = self.post('imports/holding/', {**payload, 'member': member.id})
            self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(self.post('imports/holding/', {**payload, 'member': self.first.id}).status_code, 400)
        rows = self.get(f'workspace/?module=mutual&member={self.first.id}').data
        self.assertEqual([row['member'] for row in rows['records']], [self.first.id])
        self.assertEqual(len(rows['documents']), 1)
        self.assertEqual(rows['records'][0]['data']['statement_nav'], 15.5)
        self.assertIsNone(rows['records'][0]['data'].get('latest_nav'))
        self.assertEqual(self.post('records/holding/', {**payload, 'member': self.first.id}).status_code, 403)

    def holding_payload(self, label, **extra):
        return {
            'member': self.first.id, 'name': f'{label}.pdf', 'fingerprint': hashlib.sha256(label.encode()).hexdigest(),
            'rows': [{'name': f'{label} Fund - Direct Growth', 'isin': 'INF846K01CH7', 'units': 10.5}], **extra,
        }

    def test_import_records_extraction_metadata_without_claiming_a_stored_file(self):
        self.request_as(self.login('family', self.family.email))
        extraction = {
            'suggested_type': 'MF_CAS', 'suggestion_status': 'SUGGESTED', 'suggestion_confidence': 0.73,
            'method': 'mixed', 'extractor_version': 'browser-1.1.0', 'processed_at': '2025-06-01T10:00:00Z',
            'pages_total': 54, 'pages_read': 54, 'pages_ocr': 3, 'record_count': 1,
            'status': 'extracted_with_warnings', 'validation_errors': [],
            'warnings': ['Row 1 (Example): no statement NAV in the PDF.'], 'source_evidence': 'unavailable',
        }
        payload = self.holding_payload('Metadata', extraction=extraction)
        response = self.post('imports/holding/', payload)
        self.assertEqual(response.status_code, 201, response.data)
        document = Document.objects.get(pk=response.data['id'])
        self.assertEqual((document.kind, document.count, document.extracted_count), ('holding', 1, 1))
        self.assertEqual((document.suggested_type, document.suggestion_status), ('MF_CAS', 'SUGGESTED'))
        self.assertEqual((document.extraction_method, document.extractor_version), ('mixed', 'browser-1.1.0'))
        self.assertEqual((document.pages_total, document.pages_read, document.pages_ocr), (54, 54, 3))
        self.assertEqual(document.extraction_status, 'extracted_with_warnings')
        self.assertEqual(document.warnings, extraction['warnings'])
        self.assertEqual(document.source_evidence, 'unavailable')
        self.assertIsNotNone(document.processed_at)
        # Fingerprint behaviour is unchanged: the owner-scoped hash of the browser's file hash.
        expected = hashlib.sha256(f'{self.first.id}:{payload["fingerprint"]}'.encode()).hexdigest()
        self.assertEqual(document.fingerprint, expected)
        # Metadata alone never claims that the original was kept.
        self.assertIsNone(document.stored_file)

    def test_import_without_extraction_metadata_still_works(self):
        self.request_as(self.login('family', self.family.email))
        response = self.post('imports/holding/', self.holding_payload('Legacy'))
        self.assertEqual(response.status_code, 201, response.data)
        document = Document.objects.get(pk=response.data['id'])
        self.assertEqual((document.extraction_status, document.extraction_method, document.suggested_type), ('', '', ''))
        self.assertIsNone(document.extracted_count)
        self.assertEqual((document.validation_errors, document.warnings), ([], []))
        self.assertEqual(document.source_evidence, 'unavailable')

    def test_invalid_extraction_metadata_is_rejected_and_nothing_is_saved(self):
        self.request_as(self.login('family', self.family.email))
        invalid = [
            {'pages_total': 5, 'pages_read': 6},
            {'pages_read': 3, 'pages_ocr': 4},
            {'suggested_type': 'CRYPTO'},
            {'method': 'ai'},
            {'source_evidence': 'page 4'},
            {'processed_at': '2999-01-01T00:00:00Z'},
            {'warnings': ['x' * 501]},
            {'suggestion_confidence': 1.5},
        ]
        for index, extraction in enumerate(invalid):
            with self.subTest(extraction=extraction):
                response = self.post('imports/holding/', self.holding_payload(f'Bad{index}', extraction=extraction))
                self.assertEqual(response.status_code, 400)
        self.assertFalse(Document.objects.filter(name__startswith='Bad').exists())
        self.assertFalse(Record.objects.filter(data__name__startswith='Bad').exists())

    def test_reimport_fills_missing_statement_nav_for_the_same_document_and_member(self):
        self.request_as(self.login('family', self.family.email))
        payload = {
            'member': self.first.id, 'name': 'Statement.pdf', 'fingerprint': hashlib.sha256(b'statement').hexdigest(),
            'rows': [
                {'name': 'Example Fund', 'isin': 'INF000000001', 'units': 12.5},
                {'name': 'Another Fund', 'isin': 'INF000000002', 'units': 25, 'statement_nav': 20},
            ],
        }
        original = self.post('imports/holding/', payload)
        self.assertEqual(original.status_code, 201)
        self.assertEqual(self.post('imports/holding/', {**payload, 'member': self.second.id}).status_code, 201)
        quotes = [
            {**payload['rows'][0], 'statement_nav': 110.21},
            {**payload['rows'][1], 'statement_nav': 21},
        ]
        wrong_units = [{**quotes[0], 'units': 15}, quotes[1]]
        self.assertEqual(self.post('imports/holding/', {**payload, 'rows': wrong_units}).status_code, 400)
        refreshed = self.post('imports/holding/', {**payload, 'rows': quotes})
        self.assertEqual(refreshed.status_code, 200, refreshed.data)
        self.assertEqual(refreshed.data, {'id': original.data['id'], 'count': 1, 'updated': True})
        self.assertEqual(self.post('imports/holding/', {**payload, 'rows': quotes}).status_code, 400)
        for member, expected in ((self.first, 110.21), (self.second, None)):
            workspace = self.get(f'workspace/?module=mutual&member={member.id}').data
            navs = {row['data']['isin']: row['data'].get('statement_nav') for row in workspace['records']}
            self.assertEqual(navs, {'INF000000001': expected, 'INF000000002': 20})
            self.assertEqual(len(workspace['documents']), 1)

    @patch('portals.valuations.fetch_amfi_latest')
    def test_latest_nav_matches_exact_isin_without_replacing_cas_nav(self, latest):
        self.request_as(self.login('family', self.family.email))
        result = self.post('imports/holding/', {
            'member': self.first.id, 'name': 'Legacy CAS.pdf', 'fingerprint': hashlib.sha256(b'legacy').hexdigest(),
            'rows': [
                {'name': 'Example Regular Growth', 'isin': 'INF000000001', 'units': 20},
                {'name': 'Example Direct Growth', 'isin': 'INF000000099', 'units': 3},
                {'name': 'Example Equity Growth', 'isin': 'INF000000002', 'units': 4, 'statement_nav': 73.25},
            ],
        })
        self.assertEqual(result.status_code, 201, result.data)
        holding = Record.objects.get(account=self.family, data__isin='INF000000001')
        quoted = Record.objects.get(account=self.family, data__isin='INF000000002')
        latest.return_value = [
            {'scheme_code': '901', 'isin': 'INF000000001', 'nav': 110, 'date': '20-Nov-2026'},
            {'scheme_code': '902', 'isin': 'INF000000002', 'nav': 74.12, 'date': '20-Nov-2026'},
        ]
        self.assertEqual(self.post('holding-valuations/', {'member': self.second.id}).data['valuations'], {})
        valuations = self.post('holding-valuations/', {'member': self.first.id}).data['valuations']
        self.assertEqual(set(valuations), {holding.id, quoted.id})
        self.assertNotIn('statement_nav', valuations[holding.id])
        self.assertNotIn('statement_nav', valuations[quoted.id])
        self.assertEqual(valuations[holding.id]['latest_nav'], 110)
        self.assertEqual(valuations[quoted.id]['latest_nav'], 74.12)
        holding.refresh_from_db()
        self.assertIsNone(holding.data.get('statement_nav'))
        quoted.refresh_from_db()
        self.assertEqual(quoted.data['statement_nav'], 73.25)
        self.assertEqual(self.post(f'accounts/{self.individual.id}/holding-valuations/', {}).status_code, 403)

    def test_goal_cannot_reuse_investment_or_cross_family_members(self):
        self.request_as(self.login('family', self.family.email))
        investment = self.post('records/investment/', {
            'member': self.first.id, 'category': self.investment_category.id,
            'data': {'name': 'Example deposit', 'value': 600},
        })
        self.assertEqual(investment.status_code, 201, investment.data)
        investment_id = investment.data['id']
        goal = {
            'member': self.first.id, 'category': self.goal_category.id, 'investments': [investment_id],
            'data': {'name': 'Example goal', 'target': 2000, 'status': 'In Progress'},
        }
        result = self.post('records/goal/', goal)
        self.assertEqual(result.status_code, 201, result.data)
        self.assertEqual(self.post('records/goal/', goal).status_code, 400)
        self.assertEqual(self.post('records/goal/', {**goal, 'member': self.second.id}).status_code, 400)
        other_scope = self.get(f'workspace/?module=investment&member={self.second.id}')
        self.assertEqual(other_scope.data['records'], [])
        url = f'/api/portal/records/goal/{result.data["id"]}/investments/{investment_id}/'
        self.assertEqual(self.client.delete(url).status_code, 204)
        self.assertEqual(self.post('records/goal/', goal).status_code, 201)

    def test_assign_existing_investments_preserves_earlier_months(self):
        self.request_as(self.login('family', self.family.email))

        def deposit(name, member, balance):
            response = self.post('records/investment/', {
                'member': member.id, 'category': self.investment_category.id,
                'data': {'name': name, 'value': balance, 'details': {'Statement date': '2026-10-31'}},
            })
            self.assertEqual(response.status_code, 201, response.data)
            return response.data['id']

        with patch('portals.views.timezone.localdate', return_value=date(2026, 10, 1)):
            created = self.post('records/goal/', {
                'member': self.first.id, 'category': self.goal_category.id,
                'data': {'name': 'Home purchase', 'target': 2000, 'status': 'In Progress'},
            })
        self.assertEqual(created.status_code, 201, created.data)
        goal_id = created.data['id']
        path = f'records/goal/{goal_id}/investments/'
        with patch('portals.views.timezone.localdate', return_value=date(2026, 10, 31)):
            first_id = deposit('First deposit', self.first, 200)
            second_id = deposit('Second deposit', self.first, 600)
            other_id = deposit('Other member deposit', self.second, 500)
            self.assertEqual(self.post(path, {'investments': [first_id]}).status_code, 204)
            self.assertEqual(self.post(path, {'investments': [other_id]}).status_code, 400)
        with patch('portals.views.timezone.localdate', return_value=date(2026, 11, 30)):
            self.assertEqual(self.post(path, {'investments': [first_id, second_id]}).status_code, 204)
            self.assertEqual(Record.objects.filter(assigned_goal_id=goal_id).count(), 2)
            edited = self.post(f'records/goal/{goal_id}/', {
                'member': self.first.id, 'category': self.goal_category.id,
                'data': {'name': 'Home', 'target': 2000, 'status': 'In Progress'},
            })
            self.assertCountEqual(edited.data['investments'], [first_id, second_id])
            removed = self.client.delete(f'/api/portal/{path}{first_id}/')
            self.assertEqual(removed.status_code, 204)
            history = self.get(path)
        self.assertEqual(history.status_code, 200)
        november, october = history.data
        self.assertEqual(november['investment_count'], 1)
        # No November statement: the 31 October value is carried forward and counted as carried.
        self.assertEqual((november['missing_count'], november['carried_count']), (0, 1))
        self.assertEqual(november['statement_value'], '600.00')
        self.assertEqual(october['investment_count'], 1)
        self.assertEqual(october['statement_value'], '200.00')
        self.request_as(self.login('client', self.individual.email))
        self.assertEqual(self.get(path).status_code, 404)

    def test_admin_manages_goals_for_a_client_account(self):
        self.request_as(self.login('admin', self.admin.email))
        investment = self.post(f'accounts/{self.family.id}/records/investment/', {
            'member': self.first.id, 'category': self.investment_category.id, 'data': {'name': 'Admin deposit', 'value': 700},
        })
        self.assertEqual(investment.status_code, 201, investment.data)
        path = f'accounts/{self.family.id}/records/goal/'
        goal = {
            'member': self.first.id, 'category': self.goal_category.id, 'investments': [investment.data['id']],
            'data': {'name': 'Admin goal', 'target': 5000, 'status': 'In Progress'},
        }
        self.assertEqual(self.post('records/goal/', goal).status_code, 404)
        created = self.post(path, goal)
        self.assertEqual(created.status_code, 201, created.data)
        edited = self.post(path + f'{created.data["id"]}/', {**goal, 'data': {**goal['data'], 'target': 6000}})
        self.assertEqual(edited.status_code, 200, edited.data)
        unassign = f'/api/portal/accounts/{self.family.id}/records/goal/{created.data["id"]}/investments/{investment.data["id"]}/'
        self.assertEqual(self.client.delete(unassign).status_code, 204)
        self.assertEqual(self.client.delete(f'/api/portal/{path}{created.data["id"]}/').status_code, 204)

        self.request_as(self.login('family', self.family.email))
        self.assertEqual(self.post(path, goal).status_code, 403)

    def test_investment_pages_are_enabled_per_account(self):
        self.request_as(self.login('admin', self.admin.email))
        self.assertEqual(self.patch_account(self.individual, {'permissions': ['investment', 'investment_dashboard']}).status_code, 200)
        self.assertEqual(self.patch_account(self.individual, {'permissions': ['investment_unknown']}).status_code, 400)
        self.patch_account(self.individual, {'permissions': ['investment', 'investment_dashboard']})

        self.request_as(self.login('client', self.individual.email))
        self.assertEqual(self.get('workspace/?module=investment').status_code, 200)
        investment = {'category': self.investment_category.id, 'data': {'name': 'Hidden page deposit', 'value': 100}}
        goal = {'category': self.goal_category.id, 'data': {'name': 'Hidden page goal', 'target': 1000, 'status': 'Not Started'}}
        self.assertEqual(self.post('records/investment/', investment).status_code, 403)
        self.assertEqual(self.post('records/goal/', goal).status_code, 403)

        self.request_as(self.login('admin', self.admin.email))
        self.patch_account(self.individual, {'permissions': ['investment', 'investment_goals']})
        self.request_as(self.login('client', self.individual.email))
        self.assertEqual(self.post('records/goal/', goal).status_code, 201)
        self.assertEqual(self.post('records/investment/', investment).status_code, 403)

    def test_master_backup_and_deactivation_preserve_historical_category(self):
        self.request_as(self.login('admin', self.admin.email))
        backup = self.get('categories/backup/').data
        backup['goalCategories'].append({'name': 'New Goal', 'description': 'Custom', 'active': True})
        self.assertEqual(self.post('categories/backup/', backup).status_code, 200)
        row = Category.objects.get(kind='goal', name='New Goal')
        url = f'categories/{row.id}/'
        self.request_as(self.login('client', self.individual.email))
        self.assertIn(row.id, [category['id'] for category in self.get('categories/').data])
        goal = {'category': row.id, 'data': {'name': 'Custom goal', 'target': 420, 'status': 'Not Started'}}
        created = self.post('records/goal/', goal)
        self.assertEqual(created.status_code, 201, created.data)
        self.request_as(self.login('admin', self.admin.email))
        self.assertEqual(self.post(url, {'active': False}).status_code, 200)
        self.assertEqual(self.client.delete('/api/portal/' + url).status_code, 400)
        self.request_as(self.login('client', self.individual.email))
        self.assertNotIn(row.id, [category['id'] for category in self.get('categories/').data])
        self.assertEqual(self.post('records/goal/', goal).status_code, 400)
        self.assertEqual(self.post(f'records/goal/{created.data["id"]}/', goal).status_code, 200)
