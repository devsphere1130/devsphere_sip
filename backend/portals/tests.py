import hashlib
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import check_password, make_password
from django.test import override_settings
from rest_framework.test import APITestCase

from .models import Category, PortalAccount, Record


@override_settings(SECRET_KEY='portal-test-signing-key-long-enough-for-hs256')
class PortalTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.password = 'Portal!Pass-456789'
        cls.admin = get_user_model().objects.create_superuser('administrator@example.test', cls.password)
        cls.family = PortalAccount.objects.create(
            role='family', name='Example Family', email='family@example.test', username='example-family',
            password=make_password(cls.password), permissions=['dashboard', 'mutual', 'insurance', 'upload', 'reports', 'investment'],
        )
        cls.first = cls.family.members.create(name='First Member', relationship='Head')
        cls.second = cls.family.members.create(name='Second Member', relationship='Spouse')
        cls.individual = PortalAccount.objects.create(
            role='client', name='Example Client', email='client@example.test', username='example-client',
            password=make_password(cls.password), permissions=['dashboard', 'investment'],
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

    def post(self, path, data):
        return self.client.post('/api/portal/' + path, data, format='json')

    def get(self, path):
        return self.client.get('/api/portal/' + path)

    def patch_account(self, account, changes):
        return self.client.patch(f'/api/portal/accounts/{account.id}/', changes, format='json')

    def test_sessions_permissions_and_advisor_api_are_isolated(self):
        family_token = self.login('family', self.family.username)
        self.request_as(family_token)
        self.assertEqual(self.get('session/').data['role'], 'family')
        self.assertEqual(self.get('accounts/').status_code, 403)
        self.assertEqual(self.get(f'accounts/{self.individual.id}/workspace/').status_code, 403)
        self.assertEqual(self.client.get('/api/clients/').status_code, 401)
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

    def test_admin_creates_family_and_preview_follows_permissions(self):
        tokens = self.login('admin', self.admin.email)
        self.request_as(tokens)
        self.assertEqual(self.client.get('/api/clients/').status_code, 200)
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
