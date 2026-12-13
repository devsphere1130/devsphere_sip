from datetime import date
from types import SimpleNamespace
from unittest.mock import patch

from django.core.cache import cache
from django.test import SimpleTestCase
from rest_framework.test import APITestCase

from .amfi import ProviderError, fetch_amfi_latest
from .financial_valuation import BONDS, FD, KVP, NSC, PPF, value_record
from .models import Category, Document, PortalAccount, Record


TODAY = date(2025, 1, 1)


def evaluate(data, category=None, *, kind='investment', today=TODAY, **options):
    category_row = SimpleNamespace(name=category) if category else None
    record = SimpleNamespace(pk=10, kind=kind, category_id=1 if category else None, category=category_row,
                             document_id=2, document=SimpleNamespace(name='statement.pdf'), data=data)
    return value_record(record, today, **options)


class FinancialValuationTests(SimpleTestCase):
    def deposit(self, today=TODAY, **terms):
        return evaluate({
            'investment_date': '2024-01-02', 'maturity_date': '2026-01-02', 'invested': 100000,
            'value': 100000, 'details': {'Statement date': '2024-01-02', 'Issuer terms reference': 'Bank deposit advice',
                                      'Interest rate (%)': '8', 'Interest method': 'Simple',
                                      'Interest payout frequency': 'Cumulative', 'Day count convention': 'Actual/365 Fixed',
                                      **terms},
        }, FD, today=today)

    def test_simple_fd_calculates_gross_value_and_preserves_printed_maturity(self):
        result = self.deposit(**{'Maturity amount': '1,16,021.92'})
        self.assertEqual(result['status'], 'ESTIMATED')
        self.assertEqual(result['current_value'], '108000.00')
        self.assertEqual(result['comparison'], '8000.00')
        self.assertEqual(result['maturity']['stated_value'], '116021.92')
        self.assertEqual(result['maturity']['calculated_value'], '116021.92')
        self.assertEqual(result['source_document'], {'id': 2, 'name': 'statement.pdf'})

    def test_quarterly_compound_fd_at_anniversary(self):
        result = self.deposit(date(2025, 1, 2), **{'Interest method': 'Compound', 'Compounding frequency': 'Quarterly'})
        self.assertEqual(result['current_value'], '108243.22')
        self.assertEqual(result['maturity']['calculated_value'], '117165.94')

    def test_periodic_payout_fd_excludes_interest_paid_outside_deposit(self):
        result = self.deposit(**{'Interest payout frequency': 'Monthly'})
        self.assertEqual(result['current_value'], '100000.00')
        self.assertEqual(result['inputs']['contract_interest_over_term'], '16021.92')
        self.assertIsNone(result['comparison'])

    def test_missing_or_conflicting_terms_block_fd_estimate(self):
        missing = self.deposit(**{'Interest method': 'Compound'})
        self.assertIn('Compounding frequency', missing['missing_requirements'])
        self.assertEqual(missing['statement_value'], '100000.00')
        self.assertIsNone(missing['current_value'])
        conflicting = self.deposit(**{'Maturity amount': '150000'})
        self.assertEqual(conflicting['status'], 'NEEDS_REVIEW')
        self.assertIsNone(conflicting['current_value'])
        self.assertIsNone(self.deposit(date(2026, 1, 2))['current_value'])

    def test_invalid_dates_and_conflicting_statement_balances(self):
        bad_date = evaluate({'investment_date': '2024-03-01', 'maturity_date': '2024-02-30'}, FD)
        self.assertEqual(bad_date['status'], 'NEEDS_REVIEW')
        bad_balance = evaluate({'value': 100, 'details': {'Statement date': '2024-12-31', 'Current balance': '101'}}, PPF)
        self.assertEqual(bad_balance['status'], 'NEEDS_REVIEW')

    def test_ppf_uses_historical_month_rules_and_reconciles_actual_interest_credit(self):
        result = evaluate({
            'value': 13237,
            'details': {'Opening balance': '0', 'Opening balance date': '2020-01-01',
                        'Complete PPF ledger': 'Yes', 'Statement date': '2020-04-30'},
            'ppf_transactions': ('2020-01-05,contribution,12000\n2020-02-06,contribution,1000\n'
                                 '2020-03-31,interest,237'),
        }, PPF, today=date(2020, 5, 1))
        # Three months at 7.9%: eligible balances 12000, 12000, 13000 -> 243.58.
        self.assertEqual(result['status'], 'NEEDS_REVIEW')
        balanced = evaluate({
            'value': 13244,
            'details': {'Opening balance': '0', 'Opening balance date': '2020-01-01',
                        'Complete PPF ledger': 'Yes', 'Statement date': '2020-04-30'},
            'ppf_transactions': ('2020-01-05,contribution,12000\n2020-02-06,contribution,1000\n'
                                 '2020-03-31,interest,244'),
        }, PPF, today=date(2020, 5, 1))
        self.assertEqual(balanced['statement_value'], '13244.00')
        self.assertEqual(balanced['current_value'], '13322.36')
        self.assertEqual(set(balanced['inputs']['published_rates']), {'7.9', '7.1'})
        self.assertEqual(balanced['status'], 'STALE')

    def test_ppf_incomplete_ledger_shows_only_last_dated_balance(self):
        result = evaluate({'value': 15000, 'details': {'Statement date': '2024-03-31'}}, PPF)
        self.assertEqual(result['status'], 'STALE')
        self.assertEqual(result['statement_value'], '15000.00')
        self.assertIsNone(result['current_value'])

    def test_kvp_uses_issue_period_and_does_not_count_redemption_as_current(self):
        for issue, months, maturity in [('2022-09-30', '124', date(2033, 1, 30)),
                                        ('2022-10-01', '123', date(2033, 1, 1)),
                                        ('2023-04-01', '115', date(2032, 11, 1))]:
            with self.subTest(issue=issue):
                result = evaluate({'investment_date': issue, 'invested': 10000}, KVP)
                self.assertEqual(result['inputs']['maturity_months'], months)
                self.assertEqual(result['maturity'], {'date': maturity, 'stated_value': None, 'calculated_value': '20000.00',
                                                      'status': 'VERIFIED'})
                self.assertIsNone(result['current_value'])

    def test_latest_published_period_has_a_hard_cutoff(self):
        data = {'investment_date': '2026-12-31', 'invested': 10000}
        result = evaluate(data, KVP, today=date(2027, 1, 2))
        self.assertEqual(result['inputs']['maturity_months'], '115')
        future = evaluate({**data, 'investment_date': '2027-01-01'}, KVP, today=date(2027, 1, 2))
        self.assertIsNone(future['maturity']['calculated_value'])

    def test_nsc_keeps_historical_rule_factor_separate_from_newer_rate_estimates(self):
        old = evaluate({'investment_date': '2022-12-31', 'invested': 10000}, NSC)
        self.assertEqual(old['maturity']['calculated_value'], '13895.00')
        self.assertEqual(old['inputs']['annual_rate_percent'], '6.8')
        newer = evaluate({'investment_date': '2023-01-01', 'invested': 10000}, NSC)
        self.assertEqual(newer['maturity']['calculated_value'], '14026.00')
        self.assertEqual(newer['maturity']['status'], 'ESTIMATED')
        unknown = evaluate({'investment_date': '2010-01-01', 'invested': 10000}, NSC)
        self.assertIsNone(unknown['maturity']['calculated_value'])

    def test_stale_cas_uses_latest_matched_nav_with_decimal_rounding(self):
        result = evaluate({'isin': 'INF000000001', 'folio': '1/2', 'units': '10.005', 'statement_nav': '10',
                           'statement_date': '2024-10-01'}, kind='holding',
                          amfi_quote=(date(2024, 12, 31), {'scheme_code': 123, 'nav': 11.0}))
        self.assertEqual((result['statement_value'], result['current_value'], result['comparison']), ('100.05', '110.06', '10.01'))
        self.assertEqual(result['status'], 'STALE')

    def test_ulip_uses_exact_issued_fund_and_separates_policy_cover(self):
        data = {'policy_type': 'ULIP', 'insurer': 'Example Life', 'cover': 500000, 'premium': 10000,
                'details': {'ULIP fund name': 'Example Equity', 'Fund identifier (SFIN)': 'SFIN-1', 'Fund units': '50',
                            'Current NAV (₹)': '20', 'Fund value (₹)': '1000', 'NAV date': '2024-12-31'}}
        quote = {'kind': 'ulip', 'identifier': 'SFIN-1', 'issuer': 'Example Life', 'date': '2025-01-01', 'price': '21.13',
                 'source': 'Example Life NAV publication', 'url': 'https://example.test/nav', 'basis': 'nav', 'currency': 'INR'}
        result = evaluate(data, kind='policy', quotes=[quote])
        self.assertEqual((result['current_value'], result['policy']['cover']), ('1056.50', '500000.00'))
        self.assertEqual(result['statement_value'], '1000.00')
        other = evaluate(data, kind='policy', quotes=[{**quote, 'issuer': 'Other Life'}])
        self.assertIsNone(other['current_value'])
        self.assertEqual(other['policy']['status'], 'Status unconfirmed')
        data['details']['Fund value (₹)'] = '1200'
        self.assertEqual(evaluate(data, kind='policy', quotes=[quote])['status'], 'NEEDS_REVIEW')

    def test_bond_quote_and_coupon_accrual_stay_distinct_from_face_value(self):
        data = {'reference': 'INE000000001', 'maturity_date': '2028-01-01', 'details': {
            'Face value': '1000', 'Quantity': '5', 'Coupon rate (%)': '8', 'Statement date': '2025-01-01',
            'Maturity amount': '5100', 'Coupon frequency': 'Half-yearly', 'Last coupon date': '2024-10-01',
            'Next coupon date': '2025-04-01', 'Coupon day count': 'Actual/Actual (regular coupon)',
            'Issuer terms reference': 'Bond term sheet',
        }}
        result = evaluate(data, BONDS)
        self.assertIsNone(result['current_value'])
        self.assertEqual(result['maturity']['stated_value'], '5100.00')
        self.assertEqual(result['coupon']['accrued_interest'], '101.10')
        quote = {'kind': 'bond', 'identifier': data['reference'], 'date': '2025-01-01', 'price': '980',
                 'source': 'Exchange close', 'url': 'https://example.test/close', 'basis': 'clean', 'currency': 'INR'}
        self.assertEqual(evaluate(data, BONDS, quotes=[quote])['current_value'], '4900.00')
        self.assertEqual(evaluate(data, BONDS, quotes=[quote, {**quote, 'price': '990'}])['status'], 'NEEDS_REVIEW')

    def test_policy_reports_document_status_without_creating_an_investment_value(self):
        result = evaluate({'policy_type': 'Health', 'cover': 500000, 'premium': 12000, 'frequency': 'Yearly',
                           'start_date': '2023-01-01', 'maturity_date': '2024-01-01',
                           'details': {'Policy document date': '2023-01-01', 'Policy status on document': 'In force'}},
                          kind='policy')
        self.assertIsNone(result['current_value'])
        self.assertEqual(result['policy']['status'], 'Past stated maturity / expiry')
        self.assertEqual(result['policy']['cover'], '500000.00')


class ValuationWorkspaceTests(APITestCase):
    def test_workspace_scopes_results_and_reads_terms_saved_by_the_editor(self):
        account = PortalAccount.objects.create(role='family', name='Family', email='family@example.test', username='family',
                                               permissions=['investment', 'investment_management', 'mutual'])
        member = account.members.create(name='Owner', relationship='Head')
        sibling = account.members.create(name='Sibling', relationship='Spouse')
        other = PortalAccount.objects.create(role='client', name='Other', email='other@example.test', username='other')
        category = Category.objects.get(kind='investment', name=FD)
        Record.objects.create(account=account, member=sibling, category=category, kind='investment', data={'name': 'Sibling'})
        Record.objects.create(account=other, category=category, kind='investment', data={'name': 'Other'})
        self.client.force_authenticate(user=account, token={'role': 'family'})
        response = self.client.post('/api/portal/records/investment/', {
            'member': member.pk, 'category': category.pk, 'data': {'name': 'Deposit', 'investment_date': '2024-01-02',
                'maturity_date': '2026-01-02', 'invested': 100000, 'details': {
                    'Issuer terms reference': 'Deposit advice', 'Interest rate (%)': '8', 'Interest method': 'Simple',
                    'Interest payout frequency': 'Cumulative', 'Day count convention': 'Actual/365 Fixed',
                }},
        }, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        with patch('portals.views.timezone.localdate', return_value=TODAY):
            rows = self.client.get(f'/api/portal/workspace/?module=investment&member={member.pk}').data['records']
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['valuation']['current_value'], '108000.00')
        self.assertEqual(self.client.get(f'/api/portal/accounts/{other.pk}/workspace/?module=investment').status_code, 403)

    @patch('portals.valuations.fetch_amfi_latest')
    def test_amfi_endpoint_preserves_quote_and_returns_normalized_result(self, amfi):
        account = PortalAccount.objects.create(role='client', name='Client', email='mf@example.test', username='mf',
                                               permissions=['mutual'])
        doc = Document.objects.create(account=account, kind='holding', name='cas.pdf', count=1)
        holding = Record.objects.create(account=account, document=doc, kind='holding',
                                        data={'name': 'Fund', 'isin': 'INF000000001', 'units': 10, 'statement_nav': 8})
        amfi.return_value = [{'scheme_code': '100', 'isin': 'INF000000001', 'date': '31-Dec-2024', 'nav': 10.5}]
        self.client.force_authenticate(user=account, token={'role': 'client'})
        with patch('portals.valuations.timezone.localdate', return_value=TODAY):
            result = self.client.post('/api/portal/holding-valuations/', {}).data
        self.assertEqual(result['valuations'][holding.pk]['latest_nav'], 10.5)
        self.assertEqual(result['results'][holding.pk]['current_value'], '105.00')
        self.assertEqual(result['results'][holding.pk]['comparison'], '25.00')
        amfi.return_value[0]['nav'] = 11.5
        with patch('portals.valuations.timezone.localdate', return_value=TODAY):
            refreshed = self.client.post('/api/portal/holding-valuations/', {'refresh': True}).data
        amfi.assert_called_with(refresh=True)
        self.assertEqual(refreshed['results'][holding.pk]['current_value'], '115.00')

    @patch('portals.views.fetch_amfi_latest')
    def test_workspace_revalues_mutual_fund_goal_at_latest_nav(self, amfi):
        account = PortalAccount.objects.create(role='client', name='Client', email='investor@example.test',
                                               username='investor', permissions=['investment', 'investment_goals'])
        funds = Category.objects.get(kind='investment', name='Mutual Funds')
        goal_category = Category.objects.get(kind='goal', name='Retirement')
        goal = Record.objects.create(account=account, category=goal_category, kind='goal',
                                     data={'name': 'Retirement', 'target': 1000})
        fund = Record.objects.create(
            account=account, category=funds, kind='investment', assigned_goal=goal,
            data={'name': 'Fund', 'invested': 95, 'value': 100, 'details': {
                'ISIN': 'INF000000001', 'Units': '10.125', 'Statement NAV': '9.875', 'Statement date': '2024-12-30',
            }},
        )
        amfi.side_effect = [
            [{'scheme_code': '100', 'isin': 'INF000000001', 'date': '31-Dec-2024', 'nav': 10.5}],
            [{'scheme_code': '100', 'isin': 'INF000000001', 'date': '01-Jan-2025', 'nav': 11.5}],
            ProviderError('Feed unavailable'),
        ]
        self.client.force_authenticate(user=account, token={'role': 'client'})
        with patch('portals.views.timezone.localdate', return_value=TODAY):
            for expected, nav in [('106.31', '10.5'), ('116.44', '11.5'), ('100.00', None)]:
                payload = self.client.get('/api/portal/workspace/?module=investment').data
                valuation = next(row['valuation'] for row in payload['records'] if row['id'] == fund.pk)
                self.assertEqual(valuation['display_value'], expected)
                self.assertEqual(valuation['inputs'].get('latest_nav'), nav)
                self.assertEqual(valuation['statement_value'], '100.00')
                self.assertEqual(valuation['inputs']['statement_nav'], '9.875')
                self.assertEqual(payload['investment_summary']['goal_allocations'][goal.pk]['total_value'], expected)
        self.assertEqual(amfi.call_count, 3)
        fund.refresh_from_db()
        self.assertEqual(fund.data['value'], 100)

    def test_manual_nav_refresh_bypasses_cached_feed(self):
        with patch('portals.amfi.fetch_url') as fetch:
            cache.delete_many(['portal:amfi:latest', 'portal:amfi:latest:stale', 'portal:amfi:latest:refresh-lock'])
            self.addCleanup(cache.delete_many, ['portal:amfi:latest', 'portal:amfi:latest:stale', 'portal:amfi:latest:refresh-lock'])
            fetch.return_value.text = '100;INF000000001;-;Fund;10.5;31-Dec-2024'
            self.assertEqual(fetch_amfi_latest()[0]['nav'], 10.5)
            fetch.return_value.text = '100;INF000000001;-;Fund;11.5;01-Jan-2025'
            self.assertEqual(fetch_amfi_latest()[0]['nav'], 10.5)
            self.assertEqual(fetch_amfi_latest(refresh=True)[0]['nav'], 11.5)
            self.assertEqual(fetch_amfi_latest()[0]['nav'], 11.5)
            self.assertEqual(fetch.call_count, 2)
