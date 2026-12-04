from django.contrib.auth import get_user_model
from rest_framework.test import APITestCase

from portals.models import PortalAccount

from .models import Client, ExpenseItem, FamilyMember, IncomeItem


def plan(**over):
    data = {
        'info': {'client_name': 'MR. AJAY', 'spouse_name': 'Asha', 'phone': '9876543210', 'email': 'A@x.com',
                 'address': 'Pune', 'plan_date': '2026-09-05', 'advisor_notes': 'n'},
        'income': [{'key': 'salary', 'label': 'Salary income', 'amount': '100000'}],
        'expenses': [{'key': 'household-0', 'label': 'House rent', 'amount': '30000', 'category': 'household'}],
        'investments': [{'key': 'sip', 'label': 'Mutual fund SIPs', 'amount': '5000'}],
        'assets': [{'key': 'liquid-0', 'label': 'Savings bank', 'amount': '900000', 'asset_class': 'liquid', 'purpose': 'Emergency'}],
        'liabilities': [{'key': 'home', 'label': 'Home loan', 'amount': '400000', 'purpose': ''}],
        'insurance': {'income_replacement_years': 40, 'existing_life_cover': '1000000', 'existing_health_cover': '0',
                      'auto_sum_from_family': False},
        'family': [{'name': 'Asha', 'relationship': 'Spouse', 'date_of_birth': None, 'age': 33, 'is_dependent': True}],
        'goals': [{'name': 'Car', 'cost_today': 1000000, 'years_to_goal': 5, 'inflation_rate': 6, 'expected_return': 10,
                   'current_savings': 0, 'monthly_sip': 5000, 'priority': 'High'}],
        'retirement': {'monthly_expense': 40000, 'existing_corpus': 900, 'current_age': 35, 'retirement_age': 60,
                       'life_expectancy': 85, 'inflation_rate': 6, 'return_before': 12, 'return_after': 8},
    }
    data.update(over)
    return data


class ClientPlanTests(APITestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(email='adv@x.com', password='pw')
        self.client_row = Client.objects.create(advisor=self.user, full_name='Ajay Gaikwad', plan_name='Gaikwad Plan')
        self.url = f'/api/clients/{self.client_row.id}/plan/'
        self.client.force_authenticate(self.user)

    def test_empty_plan(self):
        body = self.client.get(self.url).json()
        self.assertIsNone(body['info'])
        self.assertEqual(body['income'], [])

    def test_save_fills_child_tables_and_client_totals(self):
        res = self.client.put(self.url, plan(), format='json')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(IncomeItem.objects.get(client=self.client_row).amount, 100000)
        self.assertEqual(FamilyMember.objects.filter(client=self.client_row).count(), 1)
        self.client_row.refresh_from_db()
        self.assertEqual((self.client_row.net_worth, self.client_row.monthly_surplus, self.client_row.family_members), (500000, 65000, 1))
        self.assertEqual((self.client_row.mobile, self.client_row.email), ('9876543210', 'a@x.com'))
        body = self.client.get(self.url).json()
        self.assertEqual(body['assets'][0]['purpose'], 'Emergency')
        self.assertEqual((body['goals'][0]['name'], body['goals'][0]['priority']), ('Car', 'High'))
        self.assertEqual(body['retirement']['retirement_age'], 60)

    def test_update_replaces_rows(self):
        self.client.put(self.url, plan(), format='json')
        rows = [{'key': 'household-1', 'label': 'Society', 'amount': '2000', 'category': 'household'}]
        self.client.put(self.url, plan(expenses=rows, family=[]), format='json')
        self.assertEqual(list(ExpenseItem.objects.values_list('key', flat=True)), ['household-1'])
        self.assertEqual(FamilyMember.objects.count(), 0)

    def test_other_advisor_cannot_access(self):
        other = get_user_model().objects.create_user(email='o@x.com', password='pw')
        self.client.force_authenticate(other)
        self.assertEqual(self.client.get(self.url).status_code, 404)

    def test_bad_phone_rejected(self):
        info = dict(plan()['info'], phone='123')
        self.assertEqual(self.client.put(self.url, plan(info=info), format='json').status_code, 400)


class ReportOwnerTests(APITestCase):
    url = '/api/clients/from-account/'

    @classmethod
    def setUpTestData(cls):
        cls.admin = get_user_model().objects.create_superuser('report-admin@example.test', 'test-password')
        cls.advisor = get_user_model().objects.create_user('report-advisor@example.test', 'test-password', is_staff=True)
        cls.individual = PortalAccount.objects.create(
            role='client', name='Individual Client', username='individual', email='individual@example.test', password='!',
        )
        cls.family = PortalAccount.objects.create(
            role='family', name='First Family', username='first-family', email='family@example.test', password='!',
        )
        cls.first = cls.family.members.create(
            name='First Member', relationship='Head', email='member@example.test', phone='+91 98765 43210',
        )
        cls.second = cls.family.members.create(name='Second Member', relationship='Spouse')
        other_family = PortalAccount.objects.create(
            role='family', name='Other Family', username='other-family', email='other@example.test', password='!',
        )
        cls.other_member = other_family.members.create(name='Other Member', relationship='Head')

    def setUp(self):
        self.client.force_authenticate(self.admin)

    def create(self, account, member=None):
        return self.client.post(self.url, {'account_id': account.id, 'member_id': member.id if member else None}, format='json')

    def test_individual_creation_reuses_existing_report_and_keeps_legacy_plans(self):
        legacy = Client.objects.create(advisor=self.admin, full_name='Legacy Client', plan_name='Existing Report')
        first = self.create(self.individual)
        self.assertEqual(first.status_code, 201, first.data)
        self.assertEqual(first.data['full_name'], self.individual.name)
        self.assertEqual(first.data['portal_account'], self.individual.id)
        self.assertIsNone(first.data['portal_member'])

        report = Client.objects.get(pk=first.data['id'])
        report.profile.advisor_notes = 'Saved notes'
        report.profile.save()
        again = self.create(self.individual)
        self.assertEqual(again.status_code, 200, again.data)
        self.assertEqual(again.data['id'], report.id)
        report.profile.refresh_from_db()
        self.assertEqual(report.profile.advisor_notes, 'Saved notes')
        self.assertEqual(PortalAccount.objects.count(), 3)
        listing = self.client.get('/api/clients/').data
        self.assertEqual({row['id'] for row in listing}, {legacy.id, report.id})

    def test_family_reports_use_the_selected_member_and_reject_wrong_owners(self):
        self.assertEqual(self.create(self.family).status_code, 400)
        self.assertEqual(self.create(self.family, self.other_member).status_code, 400)
        self.assertEqual(self.create(self.individual, self.first).status_code, 400)
        first = self.create(self.family, self.first)
        second = self.create(self.family, self.second)
        self.assertEqual(first.status_code, 201, first.data)
        self.assertEqual(second.status_code, 201, second.data)
        self.assertNotEqual(first.data['id'], second.data['id'])
        self.assertEqual(first.data['portal_account_name'], self.family.name)
        self.assertEqual(first.data['portal_member'], self.first.id)
        profile = self.client.get(f"/api/clients/{first.data['id']}/plan/").data['info']
        self.assertEqual(profile['client_name'], self.first.name)
        self.assertEqual(profile['email'], self.first.email)
        self.assertEqual(profile['phone'], '9876543210')
        self.assertEqual(second.data['email'], '')
        again = self.create(self.family, self.first)
        self.assertEqual(again.status_code, 200)
        self.assertEqual(again.data['id'], first.data['id'])

    def test_non_admin_cannot_create_from_portal_account_or_read_another_advisors_report(self):
        first = self.create(self.individual)
        self.assertEqual(first.status_code, 201, first.data)
        self.client.force_authenticate(self.advisor)
        self.assertEqual(self.create(self.individual).status_code, 403)
        self.assertEqual(self.client.get(f"/api/clients/{first.data['id']}/plan/").status_code, 404)
