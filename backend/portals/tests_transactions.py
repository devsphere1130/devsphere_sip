"""Mutual fund transactions: manual entries, the units ledger, permissions and CAS import of transaction lines."""
import hashlib
from datetime import timedelta
from decimal import Decimal

from django.contrib.auth.hashers import make_password
from django.utils import timezone
from rest_framework.test import APITestCase

from .models import Category, InvestmentTransaction, PortalAccount, Record

ALL = ['dashboard', 'investment', 'upload', 'investment_dashboard', 'investment_management', 'investment_goals']


class InvestmentTransactionTests(APITestCase):
    password = 'Example-portal-pass-123'

    @classmethod
    def setUpTestData(cls):
        def account(email, username, permissions=ALL):
            return PortalAccount.objects.create(role='client', name=username, email=email, username=username,
                                                password=make_password(cls.password), permissions=permissions)
        cls.client_account = account('client@example.test', 'example-client')
        cls.other = account('other@example.test', 'other-client')
        cls.viewer = account('viewer@example.test', 'viewer-client',
                             ['dashboard', 'investment', 'investment_dashboard', 'investment_goals'])
        cls.funds = Category.objects.get(kind='investment', name='Mutual Funds')
        cls.fd = Category.objects.get(kind='investment', name='Fixed Deposit (FD)')

    def setUp(self):
        self.fund = Record.objects.create(account=self.client_account, kind='investment', category=self.funds, data={
            'name': 'Example Flexi Cap Fund', 'reference': '111/01', 'invested': 100000, 'value': 120000,
            'details': {'ISIN': 'INF846K01DP8', 'Units': '1000.000', 'Statement date': '2026-01-31'},
        })

    def sign_in(self, account):
        response = self.client.post('/api/portal/login/', {'role': account.role, 'identifier': account.email,
                                                           'password': self.password}, format='json')
        self.client.credentials(HTTP_AUTHORIZATION='Bearer ' + response.data['access'])

    def path(self, record=None):
        return f'/api/portal/records/investment/{(record or self.fund).id}/transactions/'

    def add(self, **values):
        entry = {'date': '2026-02-05', 'type': 'sip', 'amount': '10000.00', 'units': '100.0000', 'nav': '100.0000', **values}
        return self.client.post(self.path(), entry, format='json')

    def test_later_transactions_move_units_and_invested_from_the_statement_balance(self):
        self.sign_in(self.client_account)
        self.assertEqual(self.add().status_code, 201)
        before_statement = self.add(date='2026-01-05')
        self.assertEqual(before_statement.status_code, 201, before_statement.data)
        redeemed = self.add(date='2026-03-02', type='redemption', amount='5000.00', units='50.0000')
        self.assertEqual(redeemed.status_code, 201, redeemed.data)
        summary = redeemed.data['summary']
        # The January SIP is already in the 31 Jan closing units, so only February and March count.
        self.assertEqual(summary['units'], Decimal('1050.0000'))
        self.assertEqual(summary['invested'], Decimal('105000.00'))
        self.assertEqual(summary['later_count'], 2)
        self.assertEqual([row['date'].isoformat() for row in redeemed.data['transactions']],
                         ['2026-03-02', '2026-02-05', '2026-01-05'])
        self.assertEqual(redeemed.data['transactions'][0]['direction'], -1)

    def test_entries_are_validated(self):
        self.sign_in(self.client_account)
        self.assertEqual(self.add(amount='20000.00').status_code, 400)  # units x NAV disagrees with the amount
        future = (timezone.localdate() + timedelta(days=1)).isoformat()
        self.assertEqual(self.add(date=future).status_code, 400)
        oversold = self.add(type='redemption', amount='110000.00', units='1100.0000')
        self.assertEqual(oversold.status_code, 400)
        self.assertIn('fewer than zero units', str(oversold.data))
        self.assertFalse(InvestmentTransaction.objects.exists())

    def test_deleting_a_purchase_cannot_leave_negative_units(self):
        self.fund.data['details'] = {}
        self.fund.save()
        self.sign_in(self.client_account)
        bought = self.add().data['transactions'][0]['id']
        self.assertEqual(self.add(date='2026-02-10', type='redemption', amount='10000.00').status_code, 201)
        refused = self.client.delete(self.path() + f'{bought}/')
        self.assertEqual(refused.status_code, 400)
        self.assertEqual(InvestmentTransaction.objects.count(), 2)

    def test_manual_entries_can_be_edited_but_not_into_negative_units(self):
        self.sign_in(self.client_account)
        entry = self.add().data['transactions'][0]['id']
        changed = self.client.put(self.path() + f'{entry}/', {
            'date': '2026-02-06', 'type': 'purchase', 'amount': '20000.00', 'units': '200.0000', 'nav': '100.0000',
        }, format='json')
        self.assertEqual(changed.status_code, 200, changed.data)
        self.assertEqual((changed.data['summary']['units'], changed.data['transactions'][0]['type']),
                         (Decimal('1200.0000'), 'purchase'))
        oversold = self.client.put(self.path() + f'{entry}/', {
            'date': '2026-02-06', 'type': 'redemption', 'amount': '110000.00', 'units': '1100.0000', 'nav': '100.0000',
        }, format='json')
        self.assertEqual(oversold.status_code, 400)
        self.assertEqual(InvestmentTransaction.objects.get().type, 'purchase')

    def test_only_mutual_funds_and_own_accounts_with_management_access(self):
        deposit = Record.objects.create(account=self.client_account, kind='investment', category=self.fd,
                                        data={'name': 'Bank deposit'})
        self.sign_in(self.client_account)
        self.assertEqual(self.client.get(self.path(deposit)).status_code, 400)
        self.sign_in(self.other)
        self.assertEqual(self.client.get(self.path()).status_code, 404)
        self.sign_in(self.viewer)
        viewer_fund = Record.objects.create(account=self.viewer, kind='investment', category=self.funds,
                                            data={'name': 'Viewer Fund'})
        self.assertEqual(self.client.get(self.path(viewer_fund)).status_code, 200)
        self.assertEqual(self.client.post(self.path(viewer_fund), {}, format='json').status_code, 403)

    def test_cas_import_saves_new_lines_once_and_keeps_them_off_the_record(self):
        self.sign_in(self.client_account)
        lines = [
            {'date': '2026-02-05', 'type': 'sip', 'amount': 10000, 'units': 100, 'nav': 100, 'description': 'SIP Purchase'},
            {'date': '2026-02-06', 'type': 'purchase', 'amount': 99999, 'units': 1, 'nav': 1},  # fails units x NAV
        ]
        row = {'name': 'Example Flexi Cap Fund', 'reference': '111/01', 'invested': 110000, 'value': 132000,
               'details': {'ISIN': 'INF846K01DP8', 'Units': '1100.000', 'Statement date': '2026-02-28'},
               'transactions': lines, 'update_existing': True}

        def upload(label):
            return self.client.post('/api/portal/imports/investment/', {
                'category': self.funds.id, 'name': f'{label}.pdf', 'fingerprint': hashlib.sha256(label.encode()).hexdigest(),
                'rows': [row],
            }, format='json')

        first = upload('february')
        self.assertEqual((first.status_code, first.data['transactions'], first.data['transactions_skipped']), (201, 1, 1),
                         first.data)
        again = upload('february-again')
        self.assertEqual((again.status_code, again.data['transactions']), (201, 0), again.data)
        saved = InvestmentTransaction.objects.get()
        self.assertEqual((saved.investment_id, saved.source, saved.description), (self.fund.id, 'cas', 'SIP Purchase'))
        self.fund.refresh_from_db()
        self.assertNotIn('transactions', self.fund.data)
        removed = self.client.delete(self.path() + f'{saved.id}/')
        self.assertEqual(removed.status_code, 400)
