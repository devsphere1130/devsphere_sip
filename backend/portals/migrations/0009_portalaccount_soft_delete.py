from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('portals', '0008_investment_transactions'),
    ]

    operations = [
        migrations.AddField(
            model_name='portalaccount',
            name='deleted_at',
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AlterField(
            model_name='portalaccount',
            name='email',
            field=models.EmailField(max_length=254),
        ),
        migrations.AlterField(
            model_name='portalaccount',
            name='username',
            field=models.SlugField(max_length=80),
        ),
        migrations.AddConstraint(
            model_name='portalaccount',
            constraint=models.UniqueConstraint(
                condition=models.Q(('deleted_at__isnull', True)), fields=('email',), name='portalaccount_live_email'),
        ),
        migrations.AddConstraint(
            model_name='portalaccount',
            constraint=models.UniqueConstraint(
                condition=models.Q(('deleted_at__isnull', True)), fields=('username',), name='portalaccount_live_username'),
        ),
    ]
