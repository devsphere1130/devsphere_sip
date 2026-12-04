import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ('clients', '0003_goals_and_retirement'),
        ('portals', '0001_initial'),
    ]

    operations = [
        migrations.AddField(
            model_name='client', name='portal_account',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, to='portals.portalaccount'),
        ),
        migrations.AddField(
            model_name='client', name='portal_member',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, to='portals.portalmember'),
        ),
        migrations.AlterField(
            model_name='client', name='title',
            field=models.CharField(blank=True, choices=[('Mr', 'Mr.'), ('Mrs', 'Mrs.'), ('Ms', 'Ms.'), ('Dr', 'Dr.')], default='Mr', max_length=3),
        ),
        migrations.AlterField(model_name='client', name='full_name', field=models.CharField(max_length=160)),
        migrations.AlterField(model_name='clientprofile', name='client_name', field=models.CharField(blank=True, max_length=160)),
        migrations.AddConstraint(
            model_name='client',
            constraint=models.UniqueConstraint(
                fields=('advisor', 'portal_account'),
                condition=models.Q(portal_account__isnull=False, portal_member__isnull=True),
                name='unique_advisor_individual_report',
            ),
        ),
        migrations.AddConstraint(
            model_name='client',
            constraint=models.UniqueConstraint(
                fields=('advisor', 'portal_member'), condition=models.Q(portal_member__isnull=False),
                name='unique_advisor_family_member_report',
            ),
        ),
    ]
