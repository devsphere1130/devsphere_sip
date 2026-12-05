"""Bounded Government of India rate schedules. Rates never carry forward past a published period."""
from datetime import date
from decimal import Decimal


PPF_RULE = 'https://www.nsiindia.gov.in/writereaddata/SchemeRules/PublicProvidentFundSchemeRule.pdf'
KVP_RULE = 'https://www.nsiindia.gov.in/writereaddata/SchemeRules/KisanVikasPatra.pdf'
NSC_RULE = 'https://www.nsiindia.gov.in/writereaddata/SchemeRules/NationalSavingsCertificatesRule.pdf'
DEBT_REPORT_2023 = (
    'https://www.dea.gov.in/files/public_debt_management_documents/Status%20Paper%20on%20Government%20Debt%20for%202022-23.pdf#page=109'
)
DEBT_REPORT_2024 = (
    'https://dea.gov.in/files/public_debt_management_documents/Status%20Paper%20on%20Government%20Debt%20for%20%202023-24.pdf#page=109'
)
DEBT_REPORT_2025 = 'https://dea.gov.in/files/public_debt_management_documents/StatusPaperonGovernmentDebtfor2024-25.pdf#page=111'
ANNUAL_REPORT_2026 = 'https://dea.gov.in/files/annual_reports_documents/FINAL%20ANNUAL%20REPORT%20ENGLISH%20with%20cover%20%282%29.pdf#page=25'
Q1_2026 = 'https://dea.gov.in/files/budget_division_documents/RoI_Q1_2627.pdf#page=1'
# The DEA index lists both orders. These copies reproduce the dated ministerial memoranda.
Q2_2026 = 'https://taxguru.in/finance/small-savings-schemes-interest-rates-july-september-2026.html'
Q3_2026 = 'https://www.staffnews.in/wp-content/uploads/2026/09/Small-Saving-Schemes-Interest-30-09-2026.pdf#page=1'

# Starts are inclusive, ends exclusive. NSC maturity is five years under the 2019 scheme.
# Columns: start, end, PPF rate, KVP rate, KVP maturity in months, NSC rate, bulletin.
PERIODS = (
    ('2019-12-12', '2020-04-01', '7.9', '7.6', 113, '7.9', None),
    ('2020-04-01', '2021-04-01', '7.1', '6.9', 124, '6.8', None),
    ('2021-04-01', '2022-10-01', '7.1', '6.9', 124, '6.8', DEBT_REPORT_2023),
    ('2022-10-01', '2023-01-01', '7.1', '7.0', 123, '6.8', DEBT_REPORT_2024),
    ('2023-01-01', '2023-04-01', '7.1', '7.2', 120, '7.0', DEBT_REPORT_2024),
    ('2023-04-01', '2024-04-01', '7.1', '7.5', 115, '7.7', DEBT_REPORT_2024),
    ('2024-04-01', '2025-04-01', '7.1', '7.5', 115, '7.7', DEBT_REPORT_2025),
    ('2025-04-01', '2026-04-01', '7.1', '7.5', 115, '7.7', ANNUAL_REPORT_2026),
    ('2026-04-01', '2026-07-01', '7.1', '7.5', 115, '7.7', Q1_2026),
    ('2026-07-01', '2026-10-01', '7.1', '7.5', 115, '7.7', Q2_2026),
    ('2026-10-01', '2027-01-01', '7.1', '7.5', 115, '7.7', Q3_2026),
)


def published_terms(product, day):
    for start, end, ppf, kvp, months, nsc, bulletin in PERIODS:
        if date.fromisoformat(start) <= day < date.fromisoformat(end):
            rule = {'PPF': PPF_RULE, 'KVP': KVP_RULE, 'NSC': NSC_RULE}[product]
            rate = {'PPF': ppf, 'KVP': kvp, 'NSC': nsc}[product]
            return Decimal(rate), months if product == 'KVP' else 60, bulletin or rule
    return None
