from django.db import migrations


DEFAULTS = {
    'goal': [
        ('Child Education', 'Education expenses and future studies'),
        ('Retirement', 'Long-term retirement planning'),
        ('Home Purchase', 'Property or housing purchase'),
        ('Marriage', 'Marriage and related expenses'),
        ('Emergency Fund', 'Emergency savings reserve'),
        ('Other', 'Other financial planning goals'),
    ],
    'investment': [
        ('Mutual Funds', 'Mutual fund scheme investments'),
        ('Fixed Deposit (FD)', 'Bank and financial institution fixed deposits'),
        ('Kisan Vikas Patra (KVP)', 'Post office Kisan Vikas Patra certificates'),
        ('Public Provident Fund (PPF)', 'Public Provident Fund accounts'),
        ('Pension Schemes', 'Pension and retirement scheme accounts'),
    ],
}


def seed_categories(apps, schema_editor):
    category = apps.get_model('portals', 'Category')
    for kind, rows in DEFAULTS.items():
        for name, description in rows:
            category.objects.using(schema_editor.connection.alias).get_or_create(
                kind=kind, normalized_name=name.casefold(),
                defaults={'name': name, 'description': description, 'active': True, 'system': True},
            )


class Migration(migrations.Migration):
    dependencies = [('portals', '0001_initial')]
    operations = [migrations.RunPython(seed_categories, migrations.RunPython.noop)]
