from django.db import migrations


PAGES = ['investment_dashboard', 'investment_management', 'investment_goals']


def grant_existing_pages(apps, schema_editor):
    """Accounts that already had Investment Portfolio keep every page inside it."""
    PortalAccount = apps.get_model('portals', 'PortalAccount')
    for account in PortalAccount.objects.all():
        if 'investment' in account.permissions:
            account.permissions = list(dict.fromkeys([*account.permissions, *PAGES]))
            account.save(update_fields=['permissions'])


def remove_pages(apps, schema_editor):
    PortalAccount = apps.get_model('portals', 'PortalAccount')
    for account in PortalAccount.objects.all():
        account.permissions = [item for item in account.permissions if item not in PAGES]
        account.save(update_fields=['permissions'])


class Migration(migrations.Migration):
    dependencies = [('portals', '0002_default_categories')]

    operations = [migrations.RunPython(grant_existing_pages, remove_pages)]
