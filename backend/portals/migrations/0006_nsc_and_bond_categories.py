from django.db import migrations

CATEGORIES = [
    ('National Savings Certificate (NSC)', 'Post office National Savings Certificates'),
    ('Bonds', 'Bonds, debentures and NCDs'),
]


def add_categories(apps, schema_editor):
    """System investment categories with built-in extraction schemas. Existing names are left untouched."""
    category = apps.get_model('portals', 'Category')
    for name, description in CATEGORIES:
        category.objects.using(schema_editor.connection.alias).get_or_create(
            kind='investment', normalized_name=name.casefold(),
            defaults={'name': name, 'description': description, 'active': True, 'system': True},
        )


def remove_categories(apps, schema_editor):
    category = apps.get_model('portals', 'Category')
    category.objects.filter(kind='investment', system=True, normalized_name__in=[name.casefold() for name, _ in CATEGORIES],
                            record__isnull=True).delete()


class Migration(migrations.Migration):
    dependencies = [('portals', '0005_document_storage_and_extraction_attempts')]
    operations = [migrations.RunPython(add_categories, remove_categories)]
